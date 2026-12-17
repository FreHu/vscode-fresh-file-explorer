// Runs the plugin's *.test.ts under node --test. They import the extension's core from ../src,
// which `orca plugin test` refuses (it allows only files inside the plugin), so each test is
// bundled first, the same way build.mjs bundles the worker. Needs no Orca install: CI runs it.
import * as esbuild from "esbuild";
import { spawnSync } from "node:child_process";
import { readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const out = join(here, "dist", "test");
const tests = readdirSync(join(here, "src"), { recursive: true })
  .map(String)
  .filter(file => file.endsWith(".test.ts"))
  .map(file => join(here, "src", file));

rmSync(out, { recursive: true, force: true });
const { metafile } = await esbuild.build({
  entryPoints: tests,
  bundle: true,
  outdir: out,
  outbase: join(here, "src"),
  outExtension: { ".js": ".mjs" },
  platform: "node",
  format: "esm",
  target: "node22",
  metafile: true,
  logLevel: "warning",
});
const outputs = Object.keys(metafile.outputs).filter(file => file.endsWith(".mjs"));
const run = spawnSync(process.execPath, ["--test", ...outputs], { stdio: "inherit" });
process.exit(run.status ?? 1);
