import assert from "node:assert/strict";
import test from "node:test";
import { readMeasuredLimits } from "../../scripts/sa1-gas-policy.mjs";
import { keccak256 } from "viem";
import { readFileSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const runtime = JSON.parse(readFileSync(new URL("./sepolia-runtime.json", import.meta.url)));
function sample() {
  return {
    chainId: 11155111,
    snapshot: { number: 9_000_000, hash: "0x" + "01".repeat(32), timestamp: 1800000000 },
    codeHashes: { announcer: keccak256(runtime.announcer), registry: keccak256(runtime.registry) },
    measurement: "eth_simulateV1 execution gas on a finalized Sepolia snapshot",
    ceilingReplayPassed: true,
    gas: {
      registration: 120001,
      tokenFresh: 80001,
      tokenExisting: 45678,
      eth: 21000,
      announce: 31520,
    },
    proposedLimits: {
      REGISTER_GAS_CEILING: 144002,
      STEALTH_WITHDRAW_GAS_CEILING: 96002,
      WITHDRAW_GAS: 96002,
    },
  };
}
test("gas policy derives checked limits from the five operations, with upward rounding", () => {
  const report = sample();
  assert.deepEqual(readMeasuredLimits(report), report.proposedLimits);
  for (const change of [
    (r) => {
      r.chainId = 1;
    },
    (r) => {
      r.ceilingReplayPassed = false;
    },
    (r) => {
      r.codeHashes.registry = r.codeHashes.announcer;
    },
    (r) => {
      delete r.gas.announce;
    },
    (r) => {
      r.proposedLimits.WITHDRAW_GAS++;
    },
    (r) => {
      r.measurement = "example";
    },
    (r) => {
      r.snapshot.timestamp = 1791294815;
    },
    (r) => {
      delete r.snapshot.timestamp;
    },
  ]) {
    const invalid = sample();
    change(invalid);
    assert.throws(() => readMeasuredLimits(invalid));
  }
});
test("receipt evidence requires each individual verified sample at or before the snapshot", () => {
  const report = sample();
  report.measurement = "gasUsed from confirmed Sepolia receipts";
  report.receipts = Object.fromEntries(
    Object.entries(report.gas).map(([op, gasUsed], i) => [
      op,
      { hash: "0x" + String(i + 1).padStart(64, "0"), block: report.snapshot.number - 1, gasUsed },
    ]),
  );
  delete report.gas;
  assert.deepEqual(readMeasuredLimits(report), report.proposedLimits);
  report.receipts.eth.hash = report.receipts.tokenExisting.hash;
  assert.throws(() => readMeasuredLimits(report));
});

test("the policy CLI previews, then installs matching limits into both sibling builds", async (t) => {
  const workspace = await mkdtemp(join(tmpdir(), "sa1-policy-test-"));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const app = join(workspace, "walletchan/apps/extension");
  const scripts = join(app, "scripts");
  const cli = join(scripts, "sa1-gas-policy.mjs");
  const go = join(workspace, "localvault/internal/signer/gas_policy.go");
  const ts = join(app, "src/chrome/stealth/gasPolicy.ts");
  await Promise.all(
    [scripts, dirname(go), dirname(ts)].map((dir) => mkdir(dir, { recursive: true })),
  );
  await symlink(
    fileURLToPath(new URL("../../node_modules/", import.meta.url)),
    join(app, "node_modules"),
    "dir",
  );
  for (const name of ["sa1-gas-policy.mjs", "sa1-spike-gas.mjs"]) {
    await cp(new URL("../../scripts/" + name, import.meta.url), join(scripts, name));
  }
  await writeFile(go, "original Go limits");
  await writeFile(ts, "original extension limit");
  const file = join(workspace, "fixture-report.json");
  const report = sample();
  await writeFile(file, JSON.stringify(report));
  const run = (...args) =>
    execFileSync(process.execPath, [cli, file, ...args], { cwd: workspace, encoding: "utf8" });
  assert.deepEqual(JSON.parse(run()), report.proposedLimits);
  assert.equal(await readFile(go, "utf8"), "original Go limits");
  assert.equal(await readFile(ts, "utf8"), "original extension limit");
  const interrupted = join(workspace, "fail-ts-install.mjs");
  await writeFile(
    interrupted,
    `
    import fs from "node:fs/promises";
    import { syncBuiltinESMExports } from "node:module";
    import { basename } from "node:path";
    const rename = fs.rename;
    fs.rename = (from, to) => {
      if (basename(to) === "gasPolicy.ts") throw new Error("simulated failure installing extension policy");
      return rename(from, to);
    };
    syncBuiltinESMExports();
  `,
  );
  assert.throws(
    () =>
      execFileSync(process.execPath, ["--import", interrupted, cli, file, "--write"], {
        cwd: workspace,
        stdio: "pipe",
      }),
    /simulated failure installing extension policy/,
  );
  assert.equal(await readFile(go, "utf8"), "original Go limits");
  assert.equal(await readFile(ts, "utf8"), "original extension limit");
  run("--write");
  const goOutput = await readFile(go, "utf8");
  const tsOutput = await readFile(ts, "utf8");
  assert.ok(goOutput.includes(report.snapshot.hash) && tsOutput.includes(report.snapshot.hash));
  assert.match(goOutput, /registerGasCeiling uint64 = 144002/);
  assert.match(goOutput, /stealthWithdrawGasCeiling uint64 = 96002/);
  assert.match(tsOutput, /REGISTER_GAS_CEILING: bigint = 144002n/);
  assert.match(tsOutput, /STEALTH_WITHDRAW_GAS_CEILING: bigint = 96002n/);
  assert.match(tsOutput, /WITHDRAW_GAS: bigint = 96002n/);
});
