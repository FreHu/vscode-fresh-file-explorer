import * as path from "path";
import * as vscode from "vscode";

import { ConfigService } from "../config/configService";
import { log } from "../extension/logger";
import { FreshFileProvider } from "../fresh-files/freshFileProvider";
import { COMMIT_LOG_FORMAT, commitsNotIn, LoggedCommit, parseCommitLog } from "../git/commitLogFormat";
import { execGitWithArgs } from "../git/gitOperations";
import { DescriptionFormat } from "../types";
import { commitMetaParts } from "../utils/formatUtils";
import { pickWorkspaceRepo } from "./branchCompareCommands";
import { SavedComparisonsService } from "./savedComparisonsService";

/** How many of HEAD's commits the picker lists up front; older ones are reached by search or a pasted SHA. */
const LOADED_COMMITS = 5000;
/** How many older matches a message search adds. */
const SEARCH_MATCHES = 50;
const SEARCH_DEBOUNCE_MS = 300;

interface CommitPickItem extends vscode.QuickPickItem {
  commit: LoggedCommit;
}

function commitPickDescription(commit: LoggedCommit, format: DescriptionFormat): string {
  return [commit.shortHash, ...commitMetaParts(commit, format)].join(" · ");
}

function toItem(commit: LoggedCommit, found: boolean): CommitPickItem {
  return {
    label: `$(git-commit) ${commit.subject}`,
    description: commitPickDescription(commit, ConfigService.getDescriptionFormat()),
    // Found by a search the quick pick can't see: keep it visible whatever the filter says.
    alwaysShow: found,
    commit,
  };
}

/** Runs `git log` in the picker's format; a failure finds nothing, and is logged unless `expectFailure`. */
async function gitLog(repoFullPath: string, args: string[], expectFailure = false): Promise<LoggedCommit[]> {
  try {
    const out = await execGitWithArgs(
      ["log", `--format=${COMMIT_LOG_FORMAT}`, ...args],
      repoFullPath,
      { timeout: ConfigService.getGitTimeoutMs() },
    );
    return parseCommitLog(out);
  } catch (err) {
    if (!expectFailure) {
      log(`addCommit: git log ${args.join(" ")} failed — ${err instanceof Error ? err.message : String(err)}`, "warn");
    }
    return [];
  }
}

/**
 * Finds commits the loaded list may lack for `query`: the commit it names, when it
 * is a SHA or ref, and older commits whose message contains it.
 */
async function searchCommits(repoFullPath: string, query: string, searchHistory: boolean): Promise<LoggedCommit[]> {
  const named = /\s/.test(query)
    ? Promise.resolve([])
    // Most queries are words, not revisions: git rejects those, which is expected.
    : gitLog(repoFullPath, ["-1", "--end-of-options", query, "--"], true);
  const byMessage = searchHistory
    ? gitLog(repoFullPath, ["-n", String(SEARCH_MATCHES), "-i", "-F", `--grep=${query}`, "HEAD", "--"])
    : Promise.resolve([]);
  return [...await named, ...await byMessage];
}

/**
 * Asks for one commit of `repoFullPath`: HEAD's recent history to filter, plus
 * older commits found by message, and any SHA or ref typed in.
 */
function pickCommit(repoFullPath: string, repoName: string): Promise<LoggedCommit | undefined> {
  const qp = vscode.window.createQuickPick<CommitPickItem>();
  qp.title = `Branch Compare: Add Commit (${repoName})`;
  qp.placeholder = "Search by message, author or SHA, or paste any SHA or ref";
  qp.matchOnDescription = true;
  qp.busy = true;

  let loaded: LoggedCommit[] = [];
  let loadedHashes = new Set<string>();
  let searchGeneration = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const showResults = (found: LoggedCommit[]): void => {
    qp.items = [...commitsNotIn(found, loadedHashes).map(c => toItem(c, true)), ...loaded.map(c => toItem(c, false))];
  };

  void gitLog(repoFullPath, ["-n", String(LOADED_COMMITS), "HEAD", "--"]).then(commits => {
    loaded = commits;
    loadedHashes = new Set(commits.map(c => c.hash));
    showResults([]);
    qp.busy = false;
  });

  qp.onDidChangeValue(value => {
    if (timer) { clearTimeout(timer); }
    const query = value.trim();
    const generation = ++searchGeneration;
    if (!query) { showResults([]); return; }
    timer = setTimeout(() => {
      // Message search only helps once history is longer than what's loaded.
      const searchHistory = loaded.length >= LOADED_COMMITS;
      void searchCommits(repoFullPath, query, searchHistory).then(found => {
        if (generation === searchGeneration) { showResults(found); }
      });
    }, SEARCH_DEBOUNCE_MS);
  });

  return new Promise(resolve => {
    qp.onDidAccept(() => {
      resolve(qp.selectedItems[0]?.commit);
      qp.hide();
    });
    qp.onDidHide(() => {
      if (timer) { clearTimeout(timer); }
      resolve(undefined);
      qp.dispose();
    });
    qp.show();
  });
}

/**
 * Adds a comparison showing one commit's own change: the commit against its
 * first parent. A root commit compares against an empty tree.
 */
export async function addCommitComparison(
  freshFileProvider: FreshFileProvider,
  service: SavedComparisonsService,
): Promise<void> {
  const repoFullPath = await pickWorkspaceRepo(freshFileProvider);
  if (!repoFullPath) { return; }
  const commit = await pickCommit(repoFullPath, path.basename(repoFullPath));
  if (!commit) { return; }
  service.add({
    repoFullPath,
    source: commit.shortHash,
    target: `${commit.shortHash}^`,
    label: commit.subject,
  });
}
