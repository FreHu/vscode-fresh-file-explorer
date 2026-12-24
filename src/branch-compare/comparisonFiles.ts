// Loaded by the Orca worker as well as the extension: no `vscode` import here.
import { AbsolutePath } from "../pathTypes";
import { log } from "../utils/log";
import { ClampedRef, clampAncestorRef, getMergeBase } from "../git/gitCommitQueries";
import {
  ChangedFile,
  buildChangedFiles,
  buildCommitFiles,
  fetchTouchesInRange,
  newestCommits,
  fetchCommittedDiff,
  fetchMergeConeStats,
  fetchWorkingTreeNumstat,
  fetchWorkingTreeStatus,
  stampPendingMtimes,
} from "./branchCompareData";

/** Names the ref a comparison's working-tree overlay applies to: only a checked-out HEAD has one. */
export const HEAD_SOURCE = "HEAD";

export type MergeBaseLookup = (repoFullPath: string, target: string, source: string) => Promise<string>;

/**
 * Finds the commit a comparison diffs against. `full` mode diffs the target ref directly (exact
 * target..source delta); `merge` mode diffs against the merge-base (PR-style: what source adds
 * since diverging) and costs one more git call. An `X~N` past the root commit diffs against the
 * empty tree in either mode.
 */
export async function resolveComparisonBase(
  repoFullPath: string,
  target: string,
  source: string,
  diffMode: "merge" | "full",
  mergeBase: MergeBaseLookup = getMergeBase,
): Promise<{ base: string; clamped: ClampedRef }> {
  const clamped = await clampAncestorRef(repoFullPath, target);
  const base = diffMode === "full" || clamped.availableCommits !== undefined
    ? clamped.ref
    : await mergeBase(repoFullPath, target, source);
  return { base, clamped };
}

/**
 * Lists the files changed between `base` and `source`, with pending changes on top when `source`
 * is HEAD (another ref isn't necessarily checked out, so the working tree isn't its). Also counts
 * the commits in the range, total and first-parent. `commitFiles` has the rows of the Commit Hash
 * grouping (see `buildCommitFiles`); undefined without `withCommitInfo`, or when git failed there.
 */
export async function fetchComparisonFiles(
  repoFullPath: AbsolutePath,
  base: string,
  source: string,
  opts: { withCommitInfo: boolean },
): Promise<{ files: ChangedFile[]; commitFiles: ChangedFile[] | undefined; mergeCone: { total: number; firstParent: number } | undefined }> {
  const includeWorkingTree = source === HEAD_SOURCE;
  const [committed, workingTree, workingTreeNumstat, touches, mergeCone] = await Promise.all([
    fetchCommittedDiff(repoFullPath, base, source),
    includeWorkingTree ? fetchWorkingTreeStatus(repoFullPath) : Promise.resolve([]),
    // Cheap working-tree line counts for pending entries (HEAD diff only).
    includeWorkingTree
      ? fetchWorkingTreeNumstat(repoFullPath).catch(err => {
          log(`branchCompare: working-tree numstat failed (${repoFullPath}) — ${err}`, "warn");
          return undefined;
        })
      : Promise.resolve(undefined),
    opts.withCommitInfo
      ? fetchTouchesInRange(repoFullPath, base, source).catch(err => {
          log(`branchCompare: commit-info fetch failed (${repoFullPath}) — ${err}`, "warn");
          return undefined;
        })
      : Promise.resolve(undefined),
    fetchMergeConeStats(repoFullPath, base, source),
  ]);
  const files = buildChangedFiles(repoFullPath, committed, workingTree, touches && newestCommits(touches), workingTreeNumstat);
  await stampPendingMtimes(files);
  return { files, commitFiles: touches && buildCommitFiles(repoFullPath, touches, files), mergeCone };
}
