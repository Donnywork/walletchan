import type { Plugin } from "vite";

const packagePath = "@scopelift/stealth-address-sdk/";
const senderModules = new Set([
  "dist/utils/crypto/generateStealthAddress.js",
  "dist/utils/crypto/types/index.js",
  "dist/utils/helpers/buildMetadata.js",
]);

export function stealthSdkBoundary(background = false): Plugin {
  return {
    name: "stealth-sdk-module-boundary",
    apply: "build",
    generateBundle(_options, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== "chunk") continue;
        for (const [id, entry] of Object.entries(chunk.modules)) {
          if (!entry.renderedLength) continue;
          const path = id.replaceAll("\\", "/").split("?")[0];
          const modulePath = path.split("/node_modules/").at(-1) ?? "";
          if (
            modulePath.startsWith(packagePath) &&
            (!background || !senderModules.has(modulePath.slice(packagePath.length)))
          ) {
            this.error(`Unreviewed stealth SDK code in ${chunk.fileName}: ${id}`);
          }
          if (path.includes("/node_modules/graphql-request/")) {
            this.error(`Unexpected GraphQL client in ${chunk.fileName}: ${id}`);
          }
        }
      }
    },
  };
}
