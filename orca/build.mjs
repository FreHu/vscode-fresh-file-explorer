// Builds the plugin's dist/ from the extension's own code:
// - worker.mjs: the worker with the git core it imports from ../src (the manifest's `main`)
// - history.html, history.js, codicon.css/.ttf, orca-theme.css: the File History editor, which is
//   the extension's history page with a shim for VS Code's webview API
// - panel.html, panel.js: the sidebar panel, a Svelte app compiled and bundled here
// Nothing is external, so a `vscode` import anywhere in the core fails this build.
import * as esbuild from "esbuild";
import sveltePlugin from "esbuild-svelte";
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

const panelScript = {
  entryPoints: [`${here}src/panel/main.ts`],
  bundle: true,
  outfile: `${dist}/panel.js`,
  platform: "browser",
  format: "iife",
  mainFields: ["svelte", "browser", "module", "main"],
  // `production` picks Svelte's production build; without it esm-env falls back to dev checks.
  conditions: ["svelte", "browser", "production"],
  minify: true,
  plugins: [sveltePlugin({ compilerOptions: { css: "injected", dev: false } })],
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
  await copyFile(`${here}src/orca-theme.css`, `${dist}/orca-theme.css`);
  await copyFile(`${here}src/panel/panel.html`, `${dist}/panel.html`);
}

await mkdir(dist, { recursive: true });
if (process.argv.includes("--watch")) {
  await Promise.all([writeHistoryPage(), copyAssets()]);
  for (const options of [worker, historyScript, panelScript]) {
    await (await esbuild.context(options)).watch();
  }
} else {
  await Promise.all([
    esbuild.build(worker),
    esbuild.build(historyScript),
    esbuild.build(panelScript),
    writeHistoryPage(),
    copyAssets(),
  ]);
}
