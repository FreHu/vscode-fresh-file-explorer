// Builds the plugin's dist/ from the extension's own code:
// - worker.mjs: the worker with the git core it imports from ../src (the manifest's `main`)
// - history.html, history.js, codicon.css/.ttf, orca-theme.css: the File History editor, which is
//   the extension's history page with a shim for VS Code's webview API
// The panel needs no build: Orca compiles src/panel.tsx itself.
// Nothing is external, so a `vscode` import anywhere in the core fails this build.
import * as esbuild from "esbuild";
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const dist = `${here}dist`;
const codicons = `${here}../node_modules/@vscode/codicons/dist`;

const worker = {
  entryPoints: [`${here}src/worker.ts`],
  bundle: true,
  outfile: `${dist}/worker.mjs`,
  platform: "node",
  format: "esm",
  target: "node22",
  sourcemap: "inline",
  logLevel: "warning",
};

const historyScript = {
  entryPoints: [`${here}src/history/main.ts`],
  bundle: true,
  outfile: `${dist}/history.js`,
  platform: "browser",
  format: "iife",
  logLevel: "warning",
};

/** Renders the page from the extension's template, which is TypeScript: bundled to a module and imported. */
async function writeHistoryPage() {
  const { outputFiles } = await esbuild.build({
    entryPoints: [`${here}src/history/page.ts`],
    bundle: true,
    write: false,
    platform: "node",
    format: "esm",
    logLevel: "warning",
  });
  const module = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString("base64")}`);
  await writeFile(`${dist}/history.html`, module.historyPageHtml());
}

async function copyAssets() {
  await copyFile(`${codicons}/codicon.css`, `${dist}/codicon.css`);
  await copyFile(`${codicons}/codicon.ttf`, `${dist}/codicon.ttf`);
  await copyFile(`${here}src/history/orca-theme.css`, `${dist}/orca-theme.css`);
}

await mkdir(dist, { recursive: true });
if (process.argv.includes("--watch")) {
  await Promise.all([writeHistoryPage(), copyAssets()]);
  for (const options of [worker, historyScript]) {
    await (await esbuild.context(options)).watch();
  }
} else {
  await Promise.all([esbuild.build(worker), esbuild.build(historyScript), writeHistoryPage(), copyAssets()]);
}
