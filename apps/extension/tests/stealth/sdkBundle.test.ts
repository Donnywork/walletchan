import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import { build } from "vite";
import { stealthSdkBoundary } from "../../scripts/stealth-sdk-boundary";
import { compactWorkerLocals } from "../../scripts/compact-worker-locals";

function compile(background: boolean) {
  return build({
    configFile: false,
    logLevel: "silent",
    plugins: [stealthSdkBoundary(background)],
    build: {
      lib: { entry: resolve("src/chrome/stealth/sdk.ts"), formats: ["es"] },
      minify: false,
      write: false,
    },
  });
}

test("Vite includes the reviewed SDK sender code without a network client", async () => {
  const result = await compile(true);
  const outputs = Array.isArray(result) ? result : [result];
  const ids = outputs.flatMap((bundle) =>
    "output" in bundle
      ? bundle.output.flatMap((file) =>
          file.type === "chunk"
            ? Object.entries(file.modules)
                .filter(([, info]) => info.renderedLength > 0)
                .map(([id]) => id)
            : [],
        )
      : [],
  );
  assert(ids.some((id) => id.endsWith("/dist/utils/crypto/generateStealthAddress.js")));
  assert(ids.some((id) => id.endsWith("/dist/utils/helpers/buildMetadata.js")));
  assert(!ids.some((id) => id.includes("/graphql-request/")));
});
test("renderer build rejects an accidental SDK import", async () => {
  await assert.rejects(compile(false), /Unreviewed stealth SDK code/);
});

test("production worker compaction preserves exported names, public properties and behavior", async () => {
  const root = resolve("src/chrome");
  const entry = resolve(root, "fixture.ts");
  const vendor = resolve("node_modules/fixture/vendor.ts");
  const result = await build({
    configFile: false,
    logLevel: "silent",
    plugins: [
      {
        name: "worker-test-inputs",
        resolveId: (id) => (id === entry || id === vendor ? id : null),
        load(id) {
          if (id === entry)
            return `import { vendor } from ${JSON.stringify(vendor)};
            export class WorkerStatus {
              describe(unusuallyLongLocalArgument) {
                return { publicStatus: vendor(unusuallyLongLocalArgument) };
              }
            }`;
          if (id === vendor)
            return "export function vendor(thirdPartyArgument) { return thirdPartyArgument * 2; }";
          return null;
        },
      },
      compactWorkerLocals(root),
    ],
    build: { lib: { entry, formats: ["es"] }, minify: false, write: false },
  });
  const [bundle] = Array.isArray(result) ? result : [result];
  assert.ok("output" in bundle);
  const chunk = bundle.output.find((file) => file.type === "chunk");
  assert.ok(chunk && chunk.type === "chunk");
  assert.doesNotMatch(chunk.code, /unusuallyLongLocalArgument/);
  assert.match(chunk.code, /thirdPartyArgument/);
  const { WorkerStatus } = await import(
    `data:text/javascript;base64,${Buffer.from(chunk.code).toString("base64")}`
  );
  assert.equal(WorkerStatus.name, "WorkerStatus");
  assert.deepEqual(new WorkerStatus().describe(21), { publicStatus: 42 });
});
