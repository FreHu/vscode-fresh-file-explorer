import * as vscode from "vscode";
import { ConfigService } from "../config/configService";
import { DiffSearchResultProvider } from "./diffSearchResultProvider";
import { DiffMatch, DiffSearchPatternError, searchHistoricalDiffs, searchPendingDiffs } from "./diffSearchParser";
import { discoverReposInWorkspace } from "../git/gitRepoDiscovery";
import { AbsolutePath } from "../pathTypes";
import { log, showError, showWarning } from "../extension/logger";
import { formatGitCommand, escapeRegex } from "../utils/formatUtils";
import { getWebviewHtml } from "../diff-search/diffSearchPanelUI";
import { DiffSearchHistoryEntry, DiffSearchToWebview, DiffSearchFromWebview } from "../webview/messages";
import { WorkspaceStateManager } from "../extension/workspaceStateManager";
import { parseTimeWindowValue } from "../fresh-files/timeWindowUtils";
import { getWebviewAssetUris, webviewOptions } from "../utils/webviewPanelOptions";
import { plural } from "../utils/plural";
const MAX_HISTORY = 25;

/** The `search` request variant of the inbound message union. */
type SearchRequest = Extract<DiffSearchFromWebview, { command: "search" }>;

export class DiffSearchPanel {
  private static currentPanel: DiffSearchPanel | undefined;
  private readonly _panel: vscode.WebviewPanel;
  private readonly _extensionUri: vscode.Uri;
  private readonly _resultProvider: DiffSearchResultProvider;
  private readonly _workspaceFolders: readonly vscode.WorkspaceFolder[];
  private _disposables: vscode.Disposable[] = [];

  public static createOrShow(
    extensionUri: vscode.Uri,
    resultProvider: DiffSearchResultProvider,
    workspaceFolders: readonly vscode.WorkspaceFolder[],
    prefillPattern?: string,
  ) {
    const column = vscode.window.activeTextEditor ? vscode.window.activeTextEditor.viewColumn : undefined;

    // If we already have a panel, show it
    if (DiffSearchPanel.currentPanel) {
      DiffSearchPanel.currentPanel._panel.reveal(column);
      if (prefillPattern) {
        DiffSearchPanel.currentPanel._sendPrefill(prefillPattern);
      }
      return;
    }

    // Otherwise, create a new panel
    const panel = vscode.window.createWebviewPanel(
      "diffSearchPanel",
      "Diff Search",
      column || vscode.ViewColumn.One,
      {
        ...webviewOptions(extensionUri),
        retainContextWhenHidden: true,
        enableFindWidget: true,
      },
    );

    DiffSearchPanel.currentPanel = new DiffSearchPanel(panel, extensionUri, resultProvider, workspaceFolders, prefillPattern);
  }

  private constructor(
    panel: vscode.WebviewPanel,
    extensionUri: vscode.Uri,
    resultProvider: DiffSearchResultProvider,
    workspaceFolders: readonly vscode.WorkspaceFolder[],
    private readonly _prefillPattern?: string,
  ) {
    this._panel = panel;
    this._extensionUri = extensionUri;
    this._resultProvider = resultProvider;
    this._workspaceFolders = workspaceFolders;

    // Set the webview's initial html content
    this._update();

    // Listen for when the panel is disposed
    this._panel.onDidDispose(() => this.dispose(), null, this._disposables);

    // Handle messages from the webview
    this._panel.webview.onDidReceiveMessage(
      async (message) => {
        await this._handleMessage(message);
      },
      null,
      this._disposables,
    );
  }

  /** Typed outbound channel — every host→webview message goes through here. */
  private _post(msg: DiffSearchToWebview): void {
    void this._panel.webview.postMessage(msg);
  }

  private async _handleMessage(message: DiffSearchFromWebview) {
    switch (message.command) {
      case "search":
        await this._executeSearch(message);
        break;
      case "ready": {
        // Webview is ready, send initial data
        // Restore persisted params (overridden by prefill if present)
        const saved = WorkspaceStateManager.getDiffSearchParams();
        if (saved) {
          this._post({ command: "prefillParams", params: saved });
        }
        if (this._prefillPattern) {
          this._sendPrefill(this._prefillPattern);
        }
        // Send history
        this._sendHistory();
        break;
      }

      case "clearHistory":
        WorkspaceStateManager.setDiffSearchHistory([]);
        this._sendHistory();
        break;
    }
  }

  private _sendPrefill(pattern: string) {
    this._post({ command: "prefill", pattern });
  }

  private _sendHistory(): void {
    const entries = WorkspaceStateManager.getDiffSearchHistory();
    this._post({ command: "setHistory", entries });
  }

  private _saveParams(searchData: SearchRequest): void {
    const { command: _command, ...params } = searchData;
    WorkspaceStateManager.setDiffSearchParams(params);

    // Build human-readable label
    const flags: string[] = [];
    if (searchData.isRegex) { flags.push("regex"); }
    if (searchData.caseInsensitive) { flags.push("ci"); }
    if (searchData.pendingOnly) {
      flags.push("pending only");
    } else if (searchData.window.trim()) {
      flags.push(searchData.window.trim());
    } else {
      flags.push("all history");
    }
    if (!searchData.pendingOnly && searchData.includeMerges) { flags.push("+merges"); }
    if (searchData.includePattern) { flags.push("+" + searchData.includePattern); }
    if (searchData.excludePattern) { flags.push("-" + searchData.excludePattern); }
    const label = `"${searchData.pattern}"` + (flags.length ? "  ·  " + flags.join("  ·  ") : "");

    // Prepend to history, dedup by label, trim to max
    const existing = WorkspaceStateManager.getDiffSearchHistory();
    const filtered = existing.filter(e => e.label !== label);
    const updated: DiffSearchHistoryEntry[] = [
      { params, label, timestamp: Date.now() },
      ...filtered,
    ].slice(0, MAX_HISTORY);
    WorkspaceStateManager.setDiffSearchHistory(updated);
  }

  private async _executeSearch(searchData: SearchRequest) {
    this._saveParams(searchData);
    this._sendHistory();
    const { pattern, isRegex, caseInsensitive, includePattern, excludePattern, pendingOnly, window, includeMerges } = searchData;

    if (!pattern.trim()) {
      showWarning("Please enter a search pattern");
      return;
    }

    // Resolve the time window token → fractional days (-1 = unlimited). Empty = unlimited.
    // Only relevant to history search; pendingOnly ignores it (the field is hidden).
    let sinceDays = -1;
    const windowText = window.trim();
    if (!pendingOnly && windowText) {
      const parsed = parseTimeWindowValue(windowText);
      if (parsed === null) {
        showError(`Invalid time window: "${windowText}" (use e.g. 6h, 2w, 1mo, or a day count)`);
        return;
      }
      sinceDays = parsed;
    }

    // Validate regex if needed
    if (isRegex) {
      try {
        new RegExp(pattern);
      } catch (error) {
        showError(`Invalid regex: ${error instanceof Error ? error.message : String(error)}`);
        return;
      }
    }

    try {
      let totalMatchCount = 0;
      let allMatches: DiffMatch[] = [];

      // Execute search with commit tracking (no progress notification, only webview updates)
      const reposToSearch = this._workspaceFolders;

      const totalFolders = reposToSearch.length;

      const actualRepos = await discoverReposInWorkspace(reposToSearch, totalFolders);

      const totalRepos = actualRepos.length;
      
      // Build repo names map from actual discovered repositories
      const repoNames = new Map<AbsolutePath, string>();
      const worktreeRepos = new Set<AbsolutePath>();
      for (const repo of actualRepos) {
        repoNames.set(repo.path, repo.name);
        if (repo.isWorktree) { worktreeRepos.add(repo.path); }
      }
      log(`Diff search across ${totalRepos} git repositories in ${totalFolders} workspace folders`, "info");

      // Notify UI that search is starting (works for 1 or many repos)
      this._post({
        command: "reposStarted",
        repoCount: totalRepos,
        repoNames: actualRepos.map(r => r.name),
      });

      // Track state per repo
      const repoStates = new Map<string, { commits: number; matches: number; status: string }>();

      // Search all repos in parallel
      const repoPromises = actualRepos.map(async (repo, index) => {
        const repoName = repo.name;
        const repoPath = repo.path;
        const repoIndex = index + 1;

        // Initialize repo state
        repoStates.set(repoName, { commits: 0, matches: 0, status: "Searching..." });
        const repoStartTime = Date.now();

        // Send initial status
        this._post({
          command: "repoProgress",
          repoIndex: repoIndex,
          status: "Searching...",
        });

        let repoMatches: DiffMatch[] = [];

        // Search historical diffs
        if (!pendingOnly) {
          const matches = await searchHistoricalDiffs(
            repoPath,
            pattern,
            isRegex,
            caseInsensitive,
            includePattern,
            excludePattern,
            sinceDays,
            includeMerges
          );
          repoMatches = repoMatches.concat(matches);
        }

        // Search pending diffs
        const pendingMatches = await searchPendingDiffs(
          repoPath,
          pattern,
          isRegex,
          caseInsensitive,
          includePattern,
          excludePattern
        );
        repoMatches = repoMatches.concat(pendingMatches);

        // Count unique commits (only for historical matches with commitHash)
        const uniqueCommits = countUniqueCommits(repoMatches);

        // Update state
        const state = repoStates.get(repoName)!;
        state.commits = uniqueCommits;
        state.matches = repoMatches.length;
        state.status = "Complete";

        // Send final results for this repo
        this._post({
          command: "repoComplete",
          repoIndex: repoIndex,
          commits: uniqueCommits,
          matches: repoMatches.length,
          pendingMatches: pendingMatches.length,
          elapsedMs: Date.now() - repoStartTime,
        });

        return repoMatches;
      });

      // Wait for all repos to complete
      const results = await Promise.allSettled(repoPromises);

      // A bad regex fails identically across every repo. Surface git's message once
      // instead of letting all repos reject and reporting a misleading "No matches".
      const patternError = results.find(
        (r): r is PromiseRejectedResult =>
          r.status === "rejected" && r.reason instanceof DiffSearchPatternError,
      );
      if (patternError) {
        const reason = (patternError.reason as DiffSearchPatternError).message;
        showError(`Invalid search pattern: ${reason}`);
        this._post({ command: "searchComplete", message: `Invalid pattern: ${reason}`, count: 0 });
        return;
      }

      // Aggregate results. A repo whose git failed says so on its row and in the summary,
      // so it doesn't count as a repo with no matches.
      const failures: string[] = [];
      results.forEach((result, index) => {
        if (result.status === "fulfilled") {
          allMatches = allMatches.concat(result.value);
          totalMatchCount += result.value.length;
          return;
        }
        const reason = result.reason instanceof Error ? result.reason.message : String(result.reason);
        failures.push(`${actualRepos[index].name}: ${reason}`);
        this._post({ command: "repoProgress", repoIndex: index + 1, status: `Failed: ${reason}` });
      });
      if (failures.length > 0) {
        showError(`Diff search failed in ${plural(failures.length, "repository", "repositories")}: ${failures.join("; ")}`);
      }
      const failedNote = failures.length > 0 ? ` (failed in ${plural(failures.length, "repository", "repositories")})` : "";

      // Now update tree view once with all results
      this._resultProvider.showResults(pattern, allMatches, repoNames, worktreeRepos);

      // Focus the diff search results view
      await vscode.commands.executeCommand("diffSearchResults.focus");

      // Report completion through the webview only — the panel's status line and
      // aggregate stats already convey the result, so no toast notification.
      if (totalMatchCount === 0) {
        this._post({
          command: "searchComplete",
          message: `No matches found${failedNote}`,
          count: 0,
          gitCommand: ConfigService.getShowGitCommand() ? buildSearchGitCommand(searchData) : undefined,
        });
      } else {
        this._post({
          command: "searchComplete",
          message: `Search complete${failedNote}`,
          count: totalMatchCount,
          gitCommand: ConfigService.getShowGitCommand() ? buildSearchGitCommand(searchData) : undefined,
        });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      showError(`Search failed: ${message}`, `Diff search error: ${String(error)}`);
      this._post({
        command: "searchComplete",
        message: `Error: ${message}`,
        count: 0,
      });
    }
  }

  private _update() {
    const webview = this._panel.webview;
    const { scriptUri } = getWebviewAssetUris(webview, this._extensionUri, "diffSearchPanel.js");
    webview.html = getWebviewHtml(webview.cspSource, scriptUri);
  }

  public dispose() {
    DiffSearchPanel.currentPanel = undefined;

    this._panel.dispose();

    while (this._disposables.length) {
      const disposable = this._disposables.pop();
      if (disposable) {
        disposable.dispose();
      }
    }
  }
}

/**
 * Build a representative git command string from the search parameters,
 * mirroring what searchHistoricalDiffs / searchPendingDiffs actually run.
 */
function buildSearchGitCommand(search: SearchRequest): string {
  if (search.pendingOnly) {
    const args = ["diff"];
    const pathspecs = buildPathspecsForDisplay(search.includePattern, search.excludePattern);
    if (pathspecs.length > 0) {
      args.push("--", ...pathspecs);
    }
    return formatGitCommand(args);
  }

  const args: string[] = ["log", "-p"];
  if (search.includeMerges) {
    args.push("--diff-merges=first-parent");
  }
  if (search.caseInsensitive) {
    args.push("-i");
  }
  args.push("-G", search.isRegex ? search.pattern : escapeRegex(search.pattern));
  const days = parseTimeWindowValue(search.window.trim());
  if (days !== null) {
    args.push(`--since=${new Date(Date.now() - days * 86400000).toISOString()}`);
  }
  const pathspecs = buildPathspecsForDisplay(search.includePattern, search.excludePattern);
  if (pathspecs.length > 0) {
    args.push("--", ...pathspecs);
  }
  return formatGitCommand(args);
}

/** Reconstruct pathspec array from include/exclude pattern strings (mirrors gitDiffSearch logic). */
function buildPathspecsForDisplay(includePattern: string, excludePattern: string): string[] {
  const specs: string[] = [];
  if (includePattern) {
    includePattern.split(",").map(p => p.trim()).filter(Boolean).forEach(p => specs.push(p));
  }
  if (excludePattern) {
    excludePattern.split(",").map(p => p.trim()).filter(Boolean).forEach(p => specs.push(`:!${p}`));
  }
  return specs;
}

/**
 * Count the number of distinct commit hashes present in a set of matches.
 * Pending matches (no commitHash) are ignored.
 */
function countUniqueCommits(matches: DiffMatch[]): number {
  const seen = new Set<string>();
  for (const match of matches) {
    if (match.commitHash) {
      seen.add(match.commitHash);
    }
  }
  return seen.size;
}
