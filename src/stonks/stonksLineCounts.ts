import { findGenerated } from "../git/generatedFiles";
import { treeLineCounts, type CommitLineCounts, type LineCounts } from "../git/lineCounts";
import { log } from "../utils/log";
import type { StonksLineCounts } from "../webview/messages";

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

/** Counts the lines of a commit's whole tree, lockfiles and generated files left out. */
export async function countRepoLines(repoPath: string, rev: string): Promise<number> {
  const { [rev]: [added] } = await sumWritten(repoPath, new Map([[rev, await treeLineCounts(repoPath, rev)]]));
  return added;
}

/** Caps the commits per git call, so the chart fills in while the rest are counted. */
const COMMITS_PER_CALL = 100;

/**
 * Counts each commit's lines, lockfiles and generated files left out. `hashes` are counted in the
 * order given. `onCounts` gets the already counted commits first, then each batch, until `isLive`
 * says the chart no longer wants them.
 */
export async function countCommitLines(
  repoPath: string,
  hashes: readonly string[],
  counts: CommitLineCounts,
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
    const lines = await sumWritten(repoPath, files);
    if (!isLive()) { return; }
    if (batch !== known) { left -= batch.length; }
    failed += batch.length - files.size;
    onCounts({ lines, left, failed });
  }
}

/** Sums each commit's files, except lockfiles and those .gitattributes marks generated. */
async function sumWritten(repoPath: string, commits: ReadonlyMap<string, ReadonlyMap<string, LineCounts>>): Promise<StonksLineCounts["lines"]> {
  const paths = new Set([...commits.values()].flatMap(files => [...files.keys()]).filter(p => !isLockfile(p)));
  const generated = await findGenerated(repoPath, [...paths]).catch(error => {
    log(`[Stonks] check-attr failed in ${repoPath}: ${String(error)}`, "warn");
    return new Set<string>();
  });
  return Object.fromEntries([...commits].map(([hash, files]) => {
    let added = 0, deleted = 0;
    for (const [path, lines] of files) {
      if (!paths.has(path) || generated.has(path)) { continue; }
      added += lines.added;
      deleted += lines.deleted;
    }
    return [hash, [added, deleted]];
  }));
}
