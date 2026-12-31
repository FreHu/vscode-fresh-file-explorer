import { findGenerated } from "../git/generatedFiles";
import { treeLineCounts, type CommitLineCounts, type LineCounts } from "../git/lineCounts";
import { coreSettings } from "../config/coreSettings";
import { execGitWithArgs } from "../git/gitOperations";
import { normalizePath } from "../pathTypes";
import { log } from "../utils/log";
import type { StonksFileLines, StonksLineCounts } from "../webview/messages";
import { kindOfFile } from "./testFiles";

/** Lists lockfiles by name: tools write them, and one update outweighs weeks of hand-written lines. */
const LOCKFILES = new Set([
  "package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "pnpm-lock.yaml", "bun.lock", "deno.lock",
  "Cargo.lock", "composer.lock", "Gemfile.lock", "poetry.lock", "uv.lock", "pdm.lock", "Pipfile.lock", "go.sum",
  "packages.lock.json", "Podfile.lock", "Package.resolved", "pubspec.lock", "mix.lock", "gradle.lockfile", "flake.lock",
  ".terraform.lock.hcl",
]);

export function isLockfile(pathInRepo: string): boolean {
  return LOCKFILES.has(pathInRepo.slice(pathInRepo.lastIndexOf("/") + 1));
}

/** Lists the paths of every file in a commit. */
export async function listRepoFiles(repoPath: string, rev: string): Promise<string[]> {
  const output = await execGitWithArgs(["ls-tree", "-r", "--name-only", "-z", rev], repoPath, { timeout: coreSettings().gitTimeoutMs() });
  return output.split("\0").filter(p => p !== "").map(p => normalizePath(p));
}

/** Counts the lines of a commit's whole tree, lockfiles and generated files left out. */
export async function countRepoLines(repoPath: string, rev: string): Promise<number> {
  const { lines } = sumLines(await writtenFiles(repoPath, new Map([[rev, await treeLineCounts(repoPath, rev)]])), false);
  return lines[rev][0];
}

/** Caps the commits per git call, so the chart fills in while the rest are counted. */
const COMMITS_PER_CALL = 100;

/**
 * Counts each commit's lines, lockfiles and generated files left out. `hashes` are counted in the
 * order given. `onCounts` gets the already counted commits first, then each batch, until `isLive`
 * says the chart no longer wants them. `perFile` adds each file's lines.
 */
export async function countCommitLines(
  repoPath: string,
  hashes: readonly string[],
  counts: CommitLineCounts,
  perFile: boolean,
  isLive: () => boolean,
  onCounts: (update: StonksLineCounts) => void,
): Promise<void> {
  const known = hashes.filter(h => counts.files(repoPath, h));
  const missing = hashes.filter(h => counts.isMissing(repoPath, h));
  const batches = known.length > 0 || missing.length === 0 ? [known] : [];
  for (let i = 0; i < missing.length; i += COMMITS_PER_CALL) { batches.push(missing.slice(i, i + COMMITS_PER_CALL)); }

  let left = missing.length;
  let failed = hashes.length - known.length - missing.length;
  for (const batch of batches) {
    if (!isLive()) { return; }
    await counts.load(repoPath, batch);
    const files = new Map(batch.flatMap(h => {
      const ofCommit = counts.files(repoPath, h);
      return ofCommit ? [[h, ofCommit] as const] : [];
    }));
    const written = await writtenFiles(repoPath, files);
    if (!isLive()) { return; }
    if (batch !== known) { left -= batch.length; }
    failed += batch.length - files.size;
    onCounts({ ...sumLines(written, perFile), left, failed });
  }
}

/** Lists each commit's files, except lockfiles and those .gitattributes marks generated. */
async function writtenFiles(repoPath: string, commits: ReadonlyMap<string, ReadonlyMap<string, LineCounts>>): Promise<Map<string, StonksFileLines[]>> {
  const paths = new Set([...commits.values()].flatMap(files => [...files.keys()]).filter(p => !isLockfile(p)));
  const generated = await findGenerated(repoPath, [...paths]).catch(error => {
    log(`[Stonks] check-attr failed in ${repoPath}: ${String(error)}`, "warn");
    return new Set<string>();
  });
  return new Map([...commits].map(([hash, files]) => [hash, [...files]
    .filter(([path]) => paths.has(path) && !generated.has(path))
    .map(([path, { added, deleted, renamedFrom }]): StonksFileLines =>
      renamedFrom === undefined ? [path, added, deleted] : [path, added, deleted, renamedFrom])]));
}

/** Sums each commit's files, and keeps them when `perFile` asks for them. */
function sumLines(commits: ReadonlyMap<string, StonksFileLines[]>, perFile: boolean): Pick<StonksLineCounts, "lines" | "files"> {
  const lines: StonksLineCounts["lines"] = {};
  for (const [hash, files] of commits) {
    const total: StonksLineCounts["lines"][string] = [0, 0, 0, 0];
    for (const [path, added, deleted] of files) {
      const kind = kindOfFile(path);
      total[0] += added;
      total[1] += deleted;
      if (kind) { total[2] += added + deleted; }
      if (kind === "test") { total[3] += added + deleted; }
    }
    lines[hash] = total;
  }
  return perFile ? { lines, files: Object.fromEntries(commits) } : { lines };
}
