import {
  WorkspaceFolderInfo,
  FileMetadata,
  AuthorData,
  CommitHash,
  CommitAuthor,
  CommitDataWithFileCount,
  asCommitAuthor,
  asCommitMessage,
} from "../types";
import { AbsolutePath } from "../pathTypes";

/**
 * Pure aggregations over the flat fresh-files map, used to populate the
 * filter quick-picks. Extracted from FreshFileProvider so they're testable in
 * isolation (no tree/provider state involved).
 */

/** Unique authors with how many files each changed, sorted by that count descending. A file may be listed once per change. */
export function aggregateAuthors(changes: Iterable<readonly [AbsolutePath, FileMetadata]>): AuthorData[] {
  const filesOf = new Map<CommitAuthor, Set<AbsolutePath>>();
  for (const [filePath, metadata] of changes) {
    const author = asCommitAuthor(metadata.author || "(unknown)");
    const files = filesOf.get(author);
    if (files) { files.add(filePath); } else { filesOf.set(author, new Set([filePath])); }
  }
  return Array.from(filesOf.entries())
    .map(([author, files]) => ({ author, fileCount: files.size }))
    .sort((a, b) => b.fileCount - a.fileCount); // Sort by file count descending
}

/**
 * Unique commits among the given files (pending files, which have no commit
 * hash, are skipped), each with its file count and owning repo name, sorted
 * newest-first.
 */
export function aggregateCommits(
  freshFiles: Iterable<readonly [AbsolutePath, FileMetadata]>,
  workspaceFolders: WorkspaceFolderInfo[],
): CommitDataWithFileCount[] {
  const commitInfo = new Map<CommitHash, CommitDataWithFileCount>();
  for (const [filePath, metadata] of freshFiles) {
    const hash = metadata.commitHash;
    const date = metadata.date;
    if (!hash || !date) {
      continue;
    }

    if (commitInfo.has(hash)) {
      commitInfo.get(hash)!.fileCount++;
    } else {
      // Find which repo this file belongs to
      let repoName: string | undefined;
      for (const folder of workspaceFolders) {
        if (filePath.startsWith(folder.path)) {
          // For multi-repo workspaces, find the specific repo
          if (folder.gitRepos.length > 1) {
            const relativePath = filePath.substring(folder.path.length + 1);
            for (const repoRelPath of folder.gitRepos) {
              if (repoRelPath === "" || relativePath.startsWith(repoRelPath + "/")) {
                repoName = repoRelPath === "" ? folder.name : repoRelPath.split("/").pop();
                break;
              }
            }
          } else {
            repoName = folder.name;
          }
          break;
        }
      }

      commitInfo.set(hash, {
        message: asCommitMessage(metadata.commitMessage || "(no message)"),
        author: asCommitAuthor(metadata.author || "(unknown)"),
        date,
        fileCount: 1,
        hash: hash,
        repoName,
      });
    }
  }
  return Array.from(commitInfo.entries())
    .map(([_, info]) => ({ ...info }))
    .sort((a, b) => b.date.getTime() - a.date.getTime()); // Sort by date descending (newest first)
}
