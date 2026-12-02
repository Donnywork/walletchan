import path from "node:path";
import { minify } from "terser";
import type { Plugin } from "vite";

/** Shorten local variable bindings in first-party service-worker modules after TS transpilation. */
export function compactWorkerLocals(sourceRoot: string): Plugin {
  const prefix = path.resolve(sourceRoot) + path.sep;
  return {
    name: "compact-worker-locals",
    enforce: "post",
    apply: "build",
    async transform(code, id) {
      if (!id.startsWith(prefix) || !id.endsWith(".ts")) return null;
      const output = await minify(code, {
        module: false,
        compress: false,
        mangle: { toplevel: false, properties: false, keep_fnames: true, keep_classnames: true },
        // Rollup still needs pure-call annotations for tree shaking.
        format: { comments: "all", preserve_annotations: true },
      });
      if (!output.code) return null;
      return { code: output.code, map: null };
    },
  };
}
