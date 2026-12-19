import * as path from "path";
import { AbsolutePath, asAbsolutePath, NormalizedRepoPath, asNormalizedRepoPath } from "../pathTypes";
import { CommitStats, DatedFileMetadata, FileMetadata, WorkspaceFolderInfo } from "../types";
import { normalizePath } from "../pathTypes";
import { log } from "../utils/log";
import { collectHistoricalChanges } from "../git/gitLogStream";
import { collectPendingChanges } from "../git/gitPendingChanges";
import { discoverGitReposInSubdirs, isGitRepository, isGitRepositoryRoot, probeGitDirs, readGitModulesSubmodulePaths } from "../git/gitRepoDiscovery";
import { plural } from "../utils/plural";
import { listWorkspaceRepos } from "../utils/workspaceRepos";

/** Names a repo whose `git status` failed during a pending refresh, with git's message. */
export interface PendingFailure {
  normalizedPath: NormalizedRepoPath;
  folder: WorkspaceFolderInfo;
  repoRelPath: string;
  error: string;
}

/** Fully-resolved information about a single Git repository within a workspace folder. */
export interface RepoInfo {
  folder: WorkspaceFolderInfo;
  repoRelPath: string;
  repoFullPath: string;
  normalizedRepoPath: NormalizedRepoPath;
  /** True when this repo was discovered as a git submodule of another repo. */
  isSubmodule?: boolean;
  /**
   * True when this is a submodule declared in .gitmodules but not checked out
   * (empty working dir). Such entries must NOT be scanned — git would resolve
   * the empty dir to the superproject — so they are kept only for display.
   */
  isUninitialized?: boolean;
  /** True for a linked worktree (`git worktree add`) — its `.git` is a file pointing into the main checkout. */
  isWorktree?: boolean;
  /** Git dir (normalized): `<root>/.git`, or `<common>/worktrees/<name>` for a linked worktree. Unset for submodules. */
  gitDir?: string;
  /** Git common dir (normalized). Shared by a main checkout and its linked worktrees; unset for submodules. */
  commonDir?: string;
}

/**
 * Handles Git data collection for the Fresh File Explorer.
 * Discovers repositories and collects file metadata from Git.
 */
export class DataCollector {
  /**
   * Discover all Git repositories across workspace folders.
   * Populates `folder.gitRepos` for each folder without loading any files.
   *
   * Also returns `brokenWorktrees`: absolute paths of directories that look like git worktrees
   * but whose gitdir pointer git no longer accepts (typically after the working tree was moved).
   * They don't load as repos; the caller surfaces them so the degraded setup isn't silent.
   */
  static async discoverAllRepos(workspaceFolders: WorkspaceFolderInfo[]): Promise<{ repos: RepoInfo[]; brokenWorktrees: AbsolutePath[] }> {
    const result: RepoInfo[] = [];
    const brokenWorktrees: AbsolutePath[] = [];
    for (const folder of workspaceFolders) {
      const rootIsGit = await isGitRepository(folder.path);
      const discovered = rootIsGit
        ? { repos: [""], brokenWorktrees: [] }
        : await discoverGitReposInSubdirs(folder.path);
      for (const brokenRelPath of discovered.brokenWorktrees) {
        brokenWorktrees.push(asAbsolutePath(path.join(folder.path, brokenRelPath)));
      }
      for (const repoRelPath of discovered.repos) {
        const repoFullPath = repoRelPath ? path.join(folder.path, repoRelPath) : folder.path;
        const dirs = await probeGitDirs(repoFullPath);
        result.push({
          folder, repoRelPath, repoFullPath, normalizedRepoPath: asNormalizedRepoPath(repoFullPath),
          isWorktree: dirs?.isWorktree ?? false,
          gitDir: dirs?.gitDir,
          commonDir: dirs?.commonDir,
        });
        await DataCollector.collectSubmoduleRepos(folder, repoFullPath, repoRelPath, result);
      }
    }
    return { repos: result, brokenWorktrees };
  }

  /**
   * Recursively discover submodules within a repo and append them as
   * top-level RepoInfo entries. Uninitialized (not-checked-out) submodules are
   * recorded with `isUninitialized: true` so the UI can show they exist, but
   * are never scanned — see RepoInfo.isUninitialized.
   */
  private static async collectSubmoduleRepos(
    folder: WorkspaceFolderInfo,
    repoFullPath: string,
    repoRelPath: string,
    result: RepoInfo[],
  ): Promise<void> {
    const submodulePaths = await readGitModulesSubmodulePaths(repoFullPath);
    for (const submoduleRelPath of submodulePaths) {
      const submoduleFullPath = path.join(repoFullPath, submoduleRelPath);
      const submoduleRepoRelPath = repoRelPath ? `${repoRelPath}/${submoduleRelPath}` : submoduleRelPath;
      const isInitialized = await isGitRepositoryRoot(submoduleFullPath);
      if (!isInitialized) {
        // Record for display only; do not scan and do not recurse (no .git to read).
        log(`Uninitialized submodule (display only): ${submoduleRepoRelPath}`);
        result.push({
          folder,
          repoRelPath: submoduleRepoRelPath,
          repoFullPath: submoduleFullPath,
          normalizedRepoPath: asNormalizedRepoPath(submoduleFullPath),
          isSubmodule: true,
          isUninitialized: true,
        });
        continue;
      }
      result.push({
        folder,
        repoRelPath: submoduleRepoRelPath,
        repoFullPath: submoduleFullPath,
        normalizedRepoPath: asNormalizedRepoPath(submoduleFullPath),
        isSubmodule: true,
      });

      // Recurse to discover nested submodules
      await DataCollector.collectSubmoduleRepos(folder, submoduleFullPath, submoduleRepoRelPath, result);
    }
  }

  /**
   * Collect only the pending (uncommitted) changes for a single repository.
   * Returns the raw git error when the read fails, so callers can surface a corrupt-index
   * repo instead of silently showing "no pending changes" for one that actually has some.
   */
  static async collectPendingForRepo(
    folder: WorkspaceFolderInfo,
    repoRelativePath: string,
    targetMap: Map<AbsolutePath, FileMetadata>,
  ): Promise<string | undefined> {
    const repoFullPath = repoRelativePath ? path.join(folder.path, repoRelativePath) : folder.path;
    try {
      const { files } = await collectPendingChanges(repoRelativePath, repoFullPath, folder.path);
      DataCollector.addFilesToMap(folder, files, targetMap);
      return undefined;
    } catch (error) {
      const message = String(error);
      log(`Failed to get pending changes from ${folder.name}/${repoRelativePath || "root"}: ${message}`, "warn");
      return message;
    }
  }

  /**
   * Collect only the historical (committed) changes for a single repository.
   *
   * @param maxDays          The maximum number of days to load from git log.
   * @param thresholds       Optional sorted-ascending day values at which incremental
   *                         tree updates should fire via `onThresholdCrossed`.
   * @param onThresholdCrossed Called with a partial AbsolutePath-keyed map each time
   *                           the git log stream crosses a threshold boundary.
   */
  static async collectHistoricalForRepo(
    folder: WorkspaceFolderInfo,
    repoRelativePath: string,
    maxDays: number,
    targetMap: Map<AbsolutePath, FileMetadata>,
    historicalTargetMap: Map<AbsolutePath, DatedFileMetadata>,
    histDays: number,
    pathspec?: string,
    thresholds?: number[],
    onThresholdCrossed?: (days: number, partial: Map<AbsolutePath, DatedFileMetadata>) => void,
    commitStatsMap?: Map<string, CommitStats>,
  ): Promise<{ error: { message: string; isPathspecError: boolean } | undefined; fullData: Map<AbsolutePath, DatedFileMetadata> }> {
    const repoFullPath = repoRelativePath ? path.join(folder.path, repoRelativePath) : folder.path;

    // Wrap the caller's onThresholdCrossed to convert workspace-relative paths to AbsolutePaths.
    const wrappedOnThreshold = onThresholdCrossed
      ? (days: number, partial: Map<string, DatedFileMetadata>) => {
          const absoluteMap = new Map<AbsolutePath, DatedFileMetadata>();
          for (const [filePath, metadata] of partial) {
            absoluteMap.set(asAbsolutePath(normalizePath(path.join(folder.path, filePath))), metadata);
          }
          onThresholdCrossed(days, absoluteMap);
        }
      : undefined;

    try {
      const historicalFiles = await collectHistoricalChanges(
        repoRelativePath,
        repoFullPath,
        folder.path,
        maxDays,
        pathspec,
        thresholds,
        wrappedOnThreshold,
        commitStatsMap,
      );
      // Cache map gets the full maxDays window (instant time-window switches).
      DataCollector.addFilesToMap(folder, historicalFiles, historicalTargetMap);
      // Display map gets only the currently-selected window — 
      // otherwise newFiles accumulates every repo's full maxDays history, ballooning the tree the provider renders
      const displayCutoff = histDays < maxDays ? new Date(Date.now() - histDays * 24 * 60 * 60 * 1000) : undefined;
      DataCollector.addFilesToMap(folder, historicalFiles, targetMap, displayCutoff);

      // Build the per-repo AbsolutePath-keyed map for caching.
      const fullData = new Map<AbsolutePath, DatedFileMetadata>();
      for (const [filePath, metadata] of historicalFiles) {
        fullData.set(asAbsolutePath(normalizePath(path.join(folder.path, filePath))), metadata);
      }
      return { error: undefined, fullData };
    } catch (error) {
      const errorMessage = String(error);
      // no commits is fine - we'll end up showing "no fresh files" (or there might be pending changes)
      if (!errorMessage.includes("does not have any commits yet")) {
        log(
          `Failed to get historical changes from ${folder.name}/${repoRelativePath || "root"}: ${errorMessage}`,
          "warn",
        );
        return {
          error: { message: `Git error: ${errorMessage}`, isPathspecError: pathspec !== undefined },
          fullData: new Map(),
        };
      }
    }
    return { error: undefined, fullData: new Map() };
  }

  /**
   * Collect only pending (uncommitted) changes for all known repositories.
   * Skips repository discovery — requires gitRepos to already be populated on each folder
   * from a prior discoverAllRepos() call.
   * Returns pending files, absolute paths that should be removed (rename sources), the repos
   * that read, and the ones whose `git status` failed, so the caller can keep their last files
   * and show the error.
   */
  static async collectPendingFiles(
    workspaceFolders: WorkspaceFolderInfo[],
  ): Promise<{ files: Map<AbsolutePath, FileMetadata>; removedPaths: AbsolutePath[]; succeeded: NormalizedRepoPath[]; failed: PendingFailure[] }> {
    const newFiles = new Map<AbsolutePath, FileMetadata>();
    const allRemovedPaths: AbsolutePath[] = [];
    const succeeded: NormalizedRepoPath[] = [];
    const failed: PendingFailure[] = [];
    for (const { folder, repoRel: repoRelativePath, repoFullPath, normalizedPath } of listWorkspaceRepos(workspaceFolders)) {
      try {
        const { files, removedPaths } = await collectPendingChanges(repoRelativePath, repoFullPath, folder.path);
        for (const [filePath, metadata] of files) {
          const absolutePath = asAbsolutePath(normalizePath(path.join(folder.path, filePath)));
          newFiles.set(absolutePath, metadata);
        }
        for (const removedPath of removedPaths) {
          allRemovedPaths.push(asAbsolutePath(normalizePath(path.join(folder.path, removedPath))));
        }
        succeeded.push(normalizedPath);
        log(`Collected ${plural(files.size, "pending file")} from ${folder.name}/${repoRelativePath || "root"}`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        log(`Failed to get pending changes from ${folder.name}/${repoRelativePath || "root"}: ${message}`, "warn");
        failed.push({ normalizedPath, folder, repoRelPath: repoRelativePath, error: message });
      }
    }
    return { files: newFiles, removedPaths: allRemovedPaths, succeeded, failed };
  }

  /**
   * Add files from a collection to target map, avoiding duplicates
   */
  private static addFilesToMap<M extends FileMetadata>(
    folder: WorkspaceFolderInfo,
    files: Map<string, M>,
    targetMap: Map<AbsolutePath, M>,
    minDate?: Date,
  ): void {
    for (const [filePath, metadata] of files) {
      // When a cutoff is given, keep only files within the display window. The
      // wide (maxDays) set still flows to the cache map and fullData unfiltered.
      if (minDate && metadata.date && metadata.date < minDate) {
        continue;
      }
      const absolutePath = asAbsolutePath(normalizePath(path.join(folder.path, filePath)));
      if (!targetMap.has(absolutePath)) {
        targetMap.set(absolutePath, metadata);
      }
    }
  }
}
