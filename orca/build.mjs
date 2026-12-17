// Bundles the worker, with the git core it imports from ../src, into dist/worker.mjs (the
// manifest's `main`). The panel needs no build: Orca compiles src/panel.tsx itself.
// Nothing is external, so a `vscode` import anywhere in the core fails this build.
import * as esbuild from "esbuild";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));

const options = {
  entryPoints: [`${here}src/worker.ts`],
  bundle: true,
  outfile: `${here}dist/worker.mjs`,
  platform: "node",
  format: "esm",
  target: "node22",
  sourcemap: "inline",
  logLevel: "warning",
};

if (process.argv.includes("--watch")) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
} else {
  await esbuild.build(options);
}
