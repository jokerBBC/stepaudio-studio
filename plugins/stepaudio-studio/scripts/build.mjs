import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { mkdir } from "node:fs/promises";
import path from "node:path";

const root = fileURLToPath(new URL("../", import.meta.url));
const outdir = path.join(root, "dist");
await mkdir(path.join(outdir, "mcp"), { recursive: true });
await mkdir(path.join(outdir, "webui"), { recursive: true });

const shared = {
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  sourcemap: false,
  minify: false,
  banner: {
    js: "import { createRequire as __stepaudioCreateRequire } from 'node:module'; const require = __stepaudioCreateRequire(import.meta.url);",
  },
};

await build({
  ...shared,
  entryPoints: [path.join(root, "src/mcp/main.ts")],
  outfile: path.join(outdir, "mcp/server.mjs"),
});

await build({
  ...shared,
  entryPoints: [path.join(root, "src/webui/main.ts")],
  outfile: path.join(outdir, "webui/server.mjs"),
});

console.log("Server bundles written to dist/");
