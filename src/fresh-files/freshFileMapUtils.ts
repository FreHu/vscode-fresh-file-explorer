import * as path from "path";

import { normalizePath, type AbsolutePath } from "../pathTypes";
import type { WorkspaceFolderInfo } from "../types";

/** Checks whether one of the target repos owns the file, as {@link fileBelongsToRepo} decides. */
export function fileInTargetRepo(normalizedFilePath: string, targetRepoPaths: string[], nestedRepoRoots: ReadonlySet<string>): boolean {
  return targetRepoPaths.some(rp => fileBelongsToRepo(normalizedFilePath, rp, nestedRepoRoots));
}

/**
 * Returns a copy of `map` with all entries whose path belongs to any of
 * `targetRepoPaths` removed. Used to strip a repo's stale data before reload.
 */
export function fileMapExcludingRepos<V>(
  map: Map<AbsolutePath, V>,
  targetRepoPaths: string[],
  nestedRepoRoots: ReadonlySet<string>,
): Map<AbsolutePath, V> {
  const result = new Map<AbsolutePath, V>();
  for (const [absPath, value] of map) {
    if (!fileInTargetRepo(absPath, targetRepoPaths, nestedRepoRoots)) {
      result.set(absPath, value);
    }
  }
  return result;
}

/**
 * Returns a filtered copy of `workspaceFolders` that contains only the repos
 * present in `targetRepoPaths`. Folders with no matching repos are excluded.
 */
export function buildTargetWorkspaceFolders(
  workspaceFolders: WorkspaceFolderInfo[],
  targetRepoPaths: string[],
): WorkspaceFolderInfo[] {
  const result: WorkspaceFolderInfo[] = [];
  for (const folder of workspaceFolders) {
    const filteredRepos = folder.gitRepos.filter(repoRelPath => {
      const repoFullPath = repoRelPath ? path.join(folder.path, repoRelPath) : folder.path;
      return targetRepoPaths.includes(normalizePath(repoFullPath));
    });
    if (filteredRepos.length > 0) {
      result.push({ ...folder, gitRepos: filteredRepos });
    }
  }
  return result;
}

/**
 * Rebuild the fresh-file map after a pending (git status) update.
 *
 * The historical map is the baseline — this restores entries whose pending
 * changes were reverted. With `targetRepoPaths`, only those repos are reset to
 * baseline and every other repo keeps its current entry. New pending entries
 * override the baseline; `removedPaths` (old sides of renames) are dropped last.
 * Repos in `failedRepoPaths` (their `git status` failed) keep their current entries,
 * so a failure doesn't read as "no pending changes".
 */
export function mergePendingFiles<V>(opts: {
  historicalFiles: Map<AbsolutePath, V>;
  currentFiles: Map<AbsolutePath, V>;
  pendingFiles: Map<AbsolutePath, V>;
  removedPaths: AbsolutePath[];
  /** Repo roots (submodules) that may sit inside other repos. */
  nestedRepoRoots: ReadonlySet<string>;
  targetRepoPaths?: string[];
  failedRepoPaths?: string[];
}): Map<AbsolutePath, V> {
  const { historicalFiles, currentFiles, pendingFiles, removedPaths, nestedRepoRoots, targetRepoPaths, failedRepoPaths = [] } = opts;
  const isReset = (absPath: string) =>
    (!targetRepoPaths || fileInTargetRepo(absPath, targetRepoPaths, nestedRepoRoots)) && !fileInTargetRepo(absPath, failedRepoPaths, nestedRepoRoots);
  const merged = new Map<AbsolutePath, V>();
  for (const [absPath, metadata] of historicalFiles) {
    if (isReset(absPath)) { merged.set(absPath, metadata); }
  }
  for (const [absPath, metadata] of currentFiles) {
    if (!isReset(absPath)) { merged.set(absPath, metadata); }
  }
  for (const [absPath, metadata] of pendingFiles) { merged.set(absPath, metadata); }
  for (const removed of removedPaths) { merged.delete(removed); }
  return merged;
}

/**
 * The maximum historical window to load from git in one pass, plus the day
 * thresholds at which incremental tree updates should fire. Pending-only
 * windows need neither (returns no thresholds); disabling incremental
 * loading collapses the threshold list to just the selected window.
 */
export function computeHistoricalLoadPlan(
  historicalWindows: { days: number }[],
  histDays: number,
  pendingOnly: boolean,
  incrementalLoading: boolean,
): { maxDays: number; thresholds: number[] } {
  const maxDays = historicalWindows.length > 0
    ? historicalWindows[historicalWindows.length - 1].days
    : histDays;
  const thresholds = pendingOnly
    ? []
    : incrementalLoading
      ? historicalWindows.map(tw => tw.days).filter(d => d <= histDays)
      : [histDays];
  return { maxDays, thresholds };
}

/**
 * The display file map (files.exclude applied by owner) narrowed to one repo,
 * or the whole map when no scope is given. Used to build a repo's grouped
 * children and to resolve a group header's children/actions to that repo.
 */
export function scopeFilesByRepo<V>(
  source: Map<AbsolutePath, V>,
  repoScope?: string,
  nestedRepoRoots: ReadonlySet<string> = new Set(),
): Map<AbsolutePath, V> {
  if (!repoScope) { return source; }
  const repo = repoScope.endsWith("/") ? repoScope.slice(0, -1) : repoScope;
  const scoped = new Map<AbsolutePath, V>();
  for (const [p, m] of source) {
    if (fileBelongsToRepo(p, repo, nestedRepoRoots)) { scoped.set(p, m); }
  }
  return scoped;
}

/**
 * Whether a file belongs to the repo at `repoPath`: the deepest repo containing it.
 * A submodule's files belong to the submodule, not the repo it's nested in, while
 * the submodule's own path (the parent's "submodule changed" entry) belongs to the
 * parent. `nestedRepoRoots` are the repo roots (submodules) that may sit inside others.
 */
export function fileBelongsToRepo(filePath: string, repoPath: string, nestedRepoRoots: ReadonlySet<string>): boolean {
  if (!filePath.startsWith(repoPath + "/")) { return false; }
  for (const root of nestedRepoRoots) {
    if (root !== repoPath && root.startsWith(repoPath + "/") && filePath.startsWith(root + "/")) { return false; }
  }
  return true;
}
