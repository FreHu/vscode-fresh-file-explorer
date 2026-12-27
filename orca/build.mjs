// Builds the installable plugin folder, orca/build/, from the extension's own code:
// - orca-plugin.json (from plugin-source.json), README.md, LICENSE, THIRD-PARTY-NOTICES.txt, assets/
// - dist/worker.mjs: the worker with the git core it imports from ../src (the manifest's `main`)
// - dist/panel.html, panel.js: the sidebar panel, a Svelte app compiled and bundled here
// - dist/diff.html, diff.js: the diff editor, a Svelte page with twinkleplop's syntax colours
// - dist/history.html, history.js: File History, the extension's history page with a shim for VS
//   Code's webview API; codicon.css/.woff2 (converted from the TTF) and orca-theme.css serve both pages
// Nothing is external, so a `vscode` import anywhere in the core fails this build.
// `npm run release:orca` copies this folder to orca/plugin/, which Orca installs from.
import * as esbuild from "esbuild";
import sveltePlugin from "esbuild-svelte";
import wawoff2 from "wawoff2";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { copyFile, cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const repoRoot = join(here, "..");
const watching = process.argv.includes("--watch");
const installed = join(here, "build");
// Orca rereads a dev-loaded folder as soon as it changes, and lists the plugin as invalid when a file
// is missing. So a build is made beside it and copied over whole; a failed one leaves it as it was.
const build = watching ? installed : join(here, "build-next");
const dist = join(build, "dist");
const codicons = join(repoRoot, "node_modules", "@vscode", "codicons");

const worker = {
  entryPoints: [join(here, "src", "worker.ts")],
  bundle: true,
  outfile: join(dist, "worker.mjs"),
  platform: "node",
  format: "esm",
  target: "node22",
  // Maps stack traces to the TypeScript lines without shipping the sources a second time.
  sourcemap: "inline",
  sourcesContent: false,
  metafile: true,
  logLevel: "warning",
};

const historyScript = {
  entryPoints: [join(here, "src", "history", "main.ts")],
  bundle: true,
  outfile: join(dist, "history.js"),
  platform: "browser",
  format: "iife",
  metafile: true,
  logLevel: "warning",
};

const panelScript = {
  entryPoints: [join(here, "src", "panel", "main.ts")],
  bundle: true,
  outfile: join(dist, "panel.js"),
  platform: "browser",
  format: "iife",
  mainFields: ["svelte", "browser", "module", "main"],
  // `production` picks Svelte's production build; without it esm-env falls back to dev checks.
  conditions: ["svelte", "browser", "production"],
  minify: true,
  metafile: true,
  plugins: [sveltePlugin({ compilerOptions: { css: "injected", dev: false } })],
  logLevel: "warning",
};

const diffScript = {
  ...panelScript,
  entryPoints: [join(here, "src", "diff", "main.ts")],
  outfile: join(dist, "diff.js"),
};

/** Renders the page from the extension's template, which is TypeScript: bundled to a module and imported. */
async function writeHistoryPage() {
  const { outputFiles } = await esbuild.build({
    entryPoints: [join(here, "src", "history", "page.ts")],
    bundle: true,
    write: false,
    platform: "node",
    format: "esm",
    logLevel: "warning",
  });
  const module = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString("base64")}`);
  await writeFile(join(dist, "history.html"), module.historyPageHtml());
}

async function copyFiles() {
  await copyFile(join(here, "plugin-source.json"), join(build, "orca-plugin.json"));
  await copyFile(join(here, "README.md"), join(build, "README.md"));
  await copyFile(join(repoRoot, "LICENSE"), join(build, "LICENSE"));
  await cp(join(here, "assets"), join(build, "assets"), { recursive: true });
  await writeCodiconFont();
  await copyFile(join(here, "src", "orca-theme.css"), join(dist, "orca-theme.css"));
  await copyFile(join(here, "src", "panel", "panel.html"), join(dist, "panel.html"));
  await copyFile(join(here, "src", "diff", "diff.html"), join(dist, "diff.html"));
}

/**
 * Writes the codicon font as WOFF2, and its stylesheet pointing at it. Codicons ships a TTF, which
 * Orca's community directory refuses ("TTF and OTF fonts are not" fine; WOFF2 is).
 */
async function writeCodiconFont() {
  const ttf = await readFile(join(codicons, "dist", "codicon.ttf"));
  await writeFile(join(dist, "codicon.woff2"), await wawoff2.compress(ttf));
  const css = await readFile(join(codicons, "dist", "codicon.css"), "utf8");
  const pointed = css.replace(/url\("\.\/codicon\.ttf(\?[^"]*)?"\) format\("truetype"\)/, 'url("./codicon.woff2") format("woff2")');
  if (pointed === css) throw new Error("codicon.css no longer names codicon.ttf the way the build expects; update writeCodiconFont");
  await writeFile(join(dist, "codicon.css"), pointed);
}

/** Brings the loaded folder up to date with the finished build: new files over the old, then what's gone removed. */
async function install() {
  await cp(build, installed, { recursive: true });
  for (const entry of readdirSync(installed, { recursive: true })) {
    if (!existsSync(join(build, entry))) await rm(join(installed, entry), { recursive: true, force: true });
  }
  await rm(build, { recursive: true, force: true });
}

/** Finds the package folder a bundled input comes from: the deepest `node_modules/<name>` in its path. */
function packageDirOf(input) {
  const parts = input.split(/[\\/]/);
  const at = parts.lastIndexOf("node_modules");
  if (at === -1) return undefined;
  const nameParts = parts[at + 1]?.startsWith("@") ? 2 : 1;
  return join(repoRoot, ...parts.slice(0, at + 1 + nameParts));
}

/** Reads a package's licence texts: every LICENSE* or LICENCE* file at its root. */
function licenceTexts(dir) {
  return readdirSync(dir)
    .filter(name => /^licen[cs]e/i.test(name))
    .sort()
    .map(name => readFileSync(join(dir, name), "utf8").replace(/\r\n/g, "\n").trim());
}

/**
 * Writes THIRD-PARTY-NOTICES.txt from what the bundles actually contain, plus the codicon font the
 * build copies, so the notices can't fall behind the dependencies.
 */
async function writeNotices(metafiles) {
  const dirs = new Set([codicons]);
  for (const metafile of metafiles) {
    for (const input of Object.keys(metafile.inputs)) {
      const dir = packageDirOf(input);
      if (dir) dirs.add(dir);
    }
  }
  const sections = [...dirs]
    .map(dir => ({ dir, pkg: JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) }))
    .sort((a, b) => a.pkg.name.localeCompare(b.pkg.name))
    .map(({ dir, pkg }) => [
      `${pkg.name} ${pkg.version} (${pkg.license})`,
      typeof pkg.repository === "string" ? pkg.repository : pkg.repository?.url ?? pkg.homepage ?? "",
      "",
      ...licenceTexts(dir),
    ].join("\n"));
  const header = "Fresh File Explorer for Orca bundles the following packages. Their licences follow.";
  await writeFile(join(build, "THIRD-PARTY-NOTICES.txt"), [header, ...sections].join(`\n\n${"-".repeat(72)}\n\n`) + "\n");
}

await rm(build, { recursive: true, force: true });
await mkdir(dist, { recursive: true });
if (watching) {
  await Promise.all([writeHistoryPage(), copyFiles()]);
  for (const options of [worker, historyScript, panelScript, diffScript]) {
    await (await esbuild.context(options)).watch();
  }
} else {
  const [w, h, p, d] = await Promise.all([esbuild.build(worker), esbuild.build(historyScript), esbuild.build(panelScript), esbuild.build(diffScript), writeHistoryPage(), copyFiles()]);
  await writeNotices([w.metafile, h.metafile, p.metafile, d.metafile]);
  // A Svelte deprecation or a11y warning is migrated or fixed when it appears, not left to pile up.
  const warnings = [w, h, p, d].reduce((n, r) => n + r.warnings.length, 0);
  if (warnings > 0) throw new Error(`the Orca build has ${warnings} warning(s), printed above: fix them`);
  if (!existsSync(join(build, "orca-plugin.json"))) throw new Error("build has no manifest");
  await install();
  console.log(`Built ${relative(repoRoot, installed)}`);
}
