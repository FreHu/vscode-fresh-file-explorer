import * as path from "path";
import { AbsolutePath, asAbsolutePath, asNormalizedRepoPath, NormalizedRepoPath } from "../pathTypes";
import { WorkspaceFolderInfo } from "../types";

/**
 * A git repository discovered in the workspace, expanded from the
 * `(workspaceFolder, repoRel)` pair into the path forms callers actually use.
 */
export interface WorkspaceRepoInfo {
  /** Display name — the workspace-folder name for a root repo, else the basename. */
  name: string;
  /** Absolute path to the repo root. */
  repoFullPath: AbsolutePath;
  /** Normalized form of `repoFullPath`, suitable as a map / workspace-state key. */
  normalizedPath: NormalizedRepoPath;
  /** Repo path relative to its workspace folder; `""` when the folder root is the repo. */
  repoRel: string;
  /** The workspace folder the repo was found in. */
  folder: WorkspaceFolderInfo;
}

/**
 * Expands every workspace folder's `gitRepos` into {@link WorkspaceRepoInfo}.
 * Does no git work. The git core imports it, so it must not import `vscode`.
 */
export function listWorkspaceRepos(workspaceFolders: readonly WorkspaceFolderInfo[]): WorkspaceRepoInfo[] {
  const out: WorkspaceRepoInfo[] = [];
  for (const folder of workspaceFolders) {
    for (const repoRel of folder.gitRepos) {
      const repoFullPath = repoRel === ""
        ? asAbsolutePath(folder.path)
        : asAbsolutePath(path.join(folder.path, repoRel));
      out.push({
        name: repoRel === "" ? folder.name : path.basename(repoFullPath),
        repoFullPath,
        normalizedPath: asNormalizedRepoPath(repoFullPath),
        repoRel,
        folder,
      });
    }
  }
  return out;
}

/**
 * Finds the innermost repo that contains `folderPath` or is rooted at it.
 * Unlike `findRepoForFile`, a nested repo's own root belongs to the nested repo:
 * for a folder, that is the repo you are looking at.
 */
export function findRepoForFolderPath(
  workspaceFolders: readonly WorkspaceFolderInfo[],
  folderPath: string,
): WorkspaceRepoInfo | undefined {
  const folder = asNormalizedRepoPath(folderPath);
  let best: WorkspaceRepoInfo | undefined;
  for (const repo of listWorkspaceRepos(workspaceFolders)) {
    const contains = folder === repo.normalizedPath || folder.startsWith(repo.normalizedPath + "/");
    if (contains && (!best || repo.normalizedPath.length > best.normalizedPath.length)) {
      best = repo;
    }
  }
  return best;
}
