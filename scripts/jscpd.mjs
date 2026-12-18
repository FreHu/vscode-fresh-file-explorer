// Runs jscpd (config in .jscpd.json) and fails on a copied block that
// .jscpd-baseline.json doesn't list. Quiet when passing; on failure it prints
// only the new clones, which jscpd's own reporters bury among the listed ones.
// Refresh the baseline after removing a clone: npx jscpd --update-baseline

import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const bin = createRequire(import.meta.url).resolve("jscpd/run-jscpd.js");
const outDir = mkdtempSync(join(tmpdir(), "jscpd-"));

try {
  const run = spawnSync(process.execPath, [bin, "--silent", "--no-tips", "--reporters", "json", "--output", outDir], {
    encoding: "utf8",
  });
  if (run.status === 0) {
    process.exit(0);
  }

  let fresh = [];
  try {
    const report = JSON.parse(readFileSync(join(outDir, "jscpd-report.json"), "utf8"));
    fresh = report.duplicates.filter((d) => d.isNew);
  } catch {
    // No report: jscpd failed before scanning. Its own output says why.
  }
  if (fresh.length === 0) {
    process.stdout.write(run.stdout);
    process.stderr.write(run.stderr);
    process.exit(run.status ?? 1);
  }

  const where = (f) => `${f.name.replace(/\\/g, "/")}:${f.start}-${f.end}`;
  console.error(`jscpd: ${fresh.length} copied block(s) not in .jscpd-baseline.json:`);
  for (const d of fresh) {
    console.error(`  ${d.lines} lines  ${where(d.firstFile)}  ~  ${where(d.secondFile)}`);
  }
  console.error("Move the copy into one shared function rather than listing it in the baseline.");
  process.exit(1);
} finally {
  rmSync(outDir, { recursive: true, force: true });
}
