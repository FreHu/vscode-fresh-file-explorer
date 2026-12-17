// Loaded by the Orca worker as well as the extension: no `vscode` import here.
import { coreSettings } from "../config/coreSettings";
import { execGitWithArgs } from "../git/gitOperations";
import { GitLogLCommit, parseGitLogL } from "../git/gitLogLParser";
import { annotateNearestTags } from "../git/nearestTag";
import type { CommitData } from "../webview/messages";

/** Runs `git log --follow -p` for one file and parses each commit's hunk and the first tag that contains it. */
export async function readFileHistory(repoRoot: string, relativePath: string): Promise<{ commits: GitLogLCommit[]; args: string[] }> {
  const args = ["log", "--use-mailmap", "--follow", "-p", "--", relativePath];
  const raw = await execGitWithArgs(args, repoRoot, { timeout: coreSettings().gitTimeoutMs() });
  const commits = parseGitLogL(raw);
  await annotateNearestTags(repoRoot, commits);
  return { commits, args };
}

/**
 * Converts parsed commits (newest first) into what the history page draws. A commit shows its
 * path only where it differs from the newer neighbour's, so the rename badge marks the boundary.
 */
export function toCommitData(commits: GitLogLCommit[], currentRelative: string): CommitData[] {
  return commits.map((c, i): CommitData => {
    const newerPath = i === 0 ? currentRelative : (commits[i - 1].filePathAtCommit ?? currentRelative);
    const thisPath = c.filePathAtCommit ?? currentRelative;
    return {
      hash: c.hash,
      shortHash: c.shortHash,
      author: c.author,
      date: c.date.toISOString(),
      message: c.message,
      hunk: c.hunk,
      added: c.added,
      removed: c.removed,
      filePathAtCommit: thisPath !== newerPath ? thisPath : null,
      ...(c.nearestTag !== undefined ? { nearestTag: c.nearestTag } : {}),
    };
  });
}
