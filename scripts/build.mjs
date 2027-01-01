// Bundles the desktop app into build/: the main process, the preload bridge,
// and one script per window, plus the static pages and images.
import { build } from "esbuild";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "build");
const rendererSrc = path.join(root, "app", "renderer");
const rendererOut = path.join(out, "renderer");

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(rendererOut, { recursive: true });

const common = { bundle: true, logLevel: "info", legalComments: "none", absWorkingDir: root };

await build({
  ...common,
  entryPoints: ["app/main.ts"],
  outfile: "build/main.cjs",
  platform: "node",
  format: "cjs",
  // The regular build ships only the Saykite relay client.
  define: { __SAYKITE_PERSONAL__: "false" },
  target: "node22",
  // electron is provided by the runtime. pdf-parse loads its PDF engine by a
  // computed path, so it has to stay a real package on disk.
  external: ["electron", "pdf-parse-debugging-disabled"],
});

await build({
  ...common,
  entryPoints: ["app/preload.ts"],
  outfile: "build/preload.cjs",
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["electron"],
});

await build({
  ...common,
  entryPoints: ["app/renderer/overlay.ts"],
  outdir: "build/renderer",
  platform: "browser",
  format: "iife",
  target: "chrome130",
  minify: true,
});

for (const name of fs.readdirSync(rendererSrc)) {
  if (/\.(html|css)$/.test(name) || name === "pcm-worklet.js") {
    fs.copyFileSync(path.join(rendererSrc, name), path.join(rendererOut, name));
  }
}
fs.cpSync(path.join(root, "app", "assets"), path.join(out, "assets"), { recursive: true });
for (const file of ["manrope-latin.woff2", "manrope-LICENSE.txt"]) {
  fs.copyFileSync(path.join(root, "docs", "assets", file), path.join(out, "assets", file));
}

console.log("build complete");
