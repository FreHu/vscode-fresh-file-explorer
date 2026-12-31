import * as vscode from "vscode";
import * as path from "path";
import { execGitWithArgs } from "../git/gitOperations";
import { openCommitByHash } from "../commands/openCommitCommand";
import { buildStonksData, commitsInWindow } from "./stonksDataCollector";
import { countCommitLines, countRepoLines, listRepoFiles } from "./stonksLineCounts";
import { counted } from "../fresh-files/lazyLineCounts";
import { handlegitLogFile } from "../commands/gitLogLCommand";
import { getWebviewHtml } from "./stonksPanelUI";
import { log } from "../extension/logger";
import { ConfigService } from "../config/configService";
import type { FreshFileProvider } from "../fresh-files/freshFileProvider";
import type { NormalizedRepoPath } from "../pathTypes";
import type { StonksDataPoint, StonksFromWebview, StonksRepoSeries, StonksRepoTicker, StonksTimeWindowOption, StonksToWebview } from "../webview/messages";
import { WorkspaceStateManager } from "../extension/workspaceStateManager";
import { getWebviewAssetUris, webviewOptions } from "../utils/webviewPanelOptions";

export class StonksPanel {
  private static currentPanel: StonksPanel | undefined;
  private readonly _panel: vscode.WebviewPanel;
  private readonly _extensionUri: vscode.Uri;
  private readonly _provider: FreshFileProvider;
  private _disposables: vscode.Disposable[] = [];
  private _selectedRepo: NormalizedRepoPath | undefined;
  private _selectedDays: number | undefined; // undefined = pending; decoupled from provider
  /** The commits on the chart, newest first. */
  private _charted: { repoPath: NormalizedRepoPath; hashes: string[] } | undefined;
  /** Changes when the chart's commits do or the lines section is hidden, which ends the count in progress. */
  private _lineCountRun = 0;
  /** Settles when the last count has stopped: one git call at a time. */
  private _lineCountDone: Promise<void> = Promise.resolve();
  /** Each repo's lines at the HEAD they were counted for. */
  private readonly _repoLines = new Map<NormalizedRepoPath, { head: string; lines: Promise<number> }>();
  /** What the last comparison was sent: each repo's commits, newest first, and their summary. */
  private _compared: { commits: string; hashes: Map<string, string[]> } | undefined;
  private _refreshTimer: ReturnType<typeof setTimeout> | undefined;
  // False until the webview's "ready" handshake has configured the panel
  // (time window, persisted config). Data must not be pushed before that:
  // an undefined _selectedDays would chart the entire history unfiltered.
  private _webviewReady = false;

  public static createOrShow(
    extensionUri: vscode.Uri,
    provider: FreshFileProvider,
  ) {
    const column = vscode.window.activeTextEditor?.viewColumn;

    if (StonksPanel.currentPanel) {
      StonksPanel.currentPanel._panel.reveal(column);
      return;
    }

    const panel = vscode.window.createWebviewPanel(
      "stonksPanel",
      "CodeStonks",
      column || vscode.ViewColumn.One,
      {
        ...webviewOptions(extensionUri),
        retainContextWhenHidden: true,
        enableFindWidget: true,
      },
    );

    StonksPanel.currentPanel = new StonksPanel(panel, extensionUri, provider);
  }

  private constructor(
    panel: vscode.WebviewPanel,
    extensionUri: vscode.Uri,
    provider: FreshFileProvider,
  ) {
    this._panel = panel;
    this._extensionUri = extensionUri;
    this._provider = provider;

    this._update();

    this._panel.onDidDispose(() => this.dispose(), null, this._disposables);
    this._panel.webview.onDidReceiveMessage(
      async (msg) => this._handleMessage(msg),
      null,
      this._disposables,
    );

    // Re-push data when the provider refreshes (time window change, git status, etc.).
    // Also covers the panel opening before any history exists — the repo list arrives
    // with discovery and the stats with the load, so re-bootstrap rather than bail on
    // a still-unset selection.
    this._provider.onDidChangeTreeData(() => {
      clearTimeout(this._refreshTimer);
      this._refreshTimer = setTimeout(() => {
        if (!this._webviewReady) { return; } // "ready" pushes the initial state itself
        this._bootstrapRepos();
        // Most refreshes come from saved files. Reloading the same commits would undo the zoom and restart the line counts.
        if (this._selectedRepo && !this._showsCurrentCommits(this._selectedRepo)) {
          this._loadRepoData(this._selectedRepo);
        } else if (this._compared && this._comparedCommits() !== this._compared.commits) {
          void this._loadAllReposData();
        }
      }, 500);
    }, null, this._disposables);
  }

  private _post(msg: StonksToWebview): void {
    this._panel.webview.postMessage(msg);
  }

  private _sendRepoTickers(): void {
    const repos = this._provider.getRepoList();
    const tickers: StonksRepoTicker[] = repos.map(r => {
      const ticker: StonksRepoTicker = { name: r.name, path: r.path };
      const stats = this._provider.getCommitStats(r.path);
      if (stats && stats.size > 0) {
        const arr = Array.from(stats.values());
        // Git lists newest first, so of two commits in the same second the first one is newer.
        const latest = arr.reduce((a, b) => a.commit.date >= b.commit.date ? a : b);
        ticker.lastCommitHash = latest.commit.hash.substring(0, 7);
        ticker.lastCommitMessage = latest.commit.message;
        ticker.lastCommitDate = latest.commit.date.toISOString();
        ticker.lastCommitFilesChanged = latest.added + latest.deleted + latest.modified;
        ticker.lastCommitFilesAdded = latest.added;
        ticker.lastCommitFilesDeleted = latest.deleted;
      }
      return ticker;
    });
    this._post({ command: "setRepos", repos: tickers, selectedPath: this._selectedRepo });
  }

  /** Sync the selection to the current repo list, then push the tickers (which carry it). */
  private _bootstrapRepos(): void {
    const repos = this._provider.getRepoList();
    // Covers both first bootstrap (nothing selected) and a selected repo that
    // vanished from the workspace (hard refresh after a folder change).
    if (!this._selectedRepo || !repos.some(r => r.path === this._selectedRepo)) {
      this._selectedRepo = repos[0]?.path;
    }
    this._sendRepoTickers();
  }

  private async _handleMessage(message: StonksFromWebview) {
    switch (message.command) {
      case "ready": {
        this._webviewReady = true;
        // Send persisted config first so webview can apply before rendering
        const savedConfig = WorkspaceStateManager.getStonksConfig();
        if (savedConfig) {
          this._post({ command: "setConfig", config: savedConfig });
        }

        // Send time window options, excluding pending (not meaningful for stonks)
        const historicalWindows = this._provider.timeWindows.filter(
          (w): w is { type: "historical"; label: string; days: number } => w.type === "historical",
        );
        const options: StonksTimeWindowOption[] = historicalWindows.map(w => ({
          label: w.label,
          days: w.days,
        }));
        // Use persisted days if available, else derive from provider
        const tw = this._provider.currentTimeWindow;
        this._selectedDays = savedConfig?.selectedDays
          ?? (tw.type === "historical" ? tw.days : undefined)
          ?? historicalWindows[historicalWindows.length - 1]?.days
          ?? 30;
        this._post({ command: "setTimeWindows", options, selectedDays: this._selectedDays });

        // Commit stats only exist after a scan. Opening this panel is an explicit
        // request for them, so load rather than render empty tickers; the
        // onDidChangeTreeData handler pushes the data once it lands.
        void this._provider.ensureDataLoaded();

        this._bootstrapRepos();
        if (this._selectedRepo) {
          this._loadRepoData(this._selectedRepo);
        }
        break;
      }
      case "selectRepo":
        this._selectedRepo = message.repoPath as NormalizedRepoPath;
        this._loadRepoData(this._selectedRepo);
        break;
      case "selectTimeWindow":
        this._selectedDays = message.days;
        if (this._selectedRepo) {
          this._loadRepoData(this._selectedRepo);
        }
        break;
      case "openCommit":
        if (this._selectedRepo) {
          void openCommitByHash(message.hash, this._selectedRepo);
        }
        break;
      case "updateConfig":
        WorkspaceStateManager.setStonksConfig(message.config);
        break;
      case "requestCompareData":
        void this._loadAllReposData();
        break;
      case "countLines":
        this._lineCountRun++;
        if (message.on) { this._countLines(message.files, message.compare); }
        if (message.repoSize) { void this._sendRepoLines(); }
        if (message.files) { void this._sendRepoFiles(); }
        break;
      case "openFileHistory":
        if (this._charted) {
          void handlegitLogFile(this._extensionUri, vscode.Uri.file(path.join(this._charted.repoPath, message.path)));
        }
        break;
      case "openHelp": {
        const docPath = vscode.Uri.joinPath(this._extensionUri, "docs", "codestonks.md");
        vscode.commands.executeCommand("markdown.showPreview", docPath);
        break;
      }
      case "exportSvg": {
        const uri = await vscode.window.showSaveDialog({
          defaultUri: vscode.Uri.file("codestonks.svg"),
          filters: { "SVG": ["svg"] },
        });
        if (uri) {
          await vscode.workspace.fs.writeFile(uri, Buffer.from(message.svg, "utf-8"));
          vscode.window.showInformationMessage(`Chart exported to ${path.basename(uri.fsPath)}`);
        }
        break;
      }
    }
  }

  /** Sends the charted repo's lines at HEAD, counted once per HEAD. */
  private async _sendRepoLines(): Promise<void> {
    const run = this._lineCountRun;
    const repoPath = this._charted?.repoPath;
    if (!repoPath) { return; }
    let lines: number | undefined;
    try {
      const head = (await execGitWithArgs(["rev-parse", "HEAD"], repoPath, { timeout: ConfigService.getGitTimeoutMs() })).trim();
      let known = this._repoLines.get(repoPath);
      if (known?.head !== head) {
        known = { head, lines: countRepoLines(repoPath, head) };
        this._repoLines.set(repoPath, known);
      }
      lines = await known.lines;
    } catch (error) {
      this._repoLines.delete(repoPath);
      log(`[Stonks] Counting the lines of ${repoPath} failed: ${String(error)}`, "warn");
    }
    if (run === this._lineCountRun) { this._post({ command: "setRepoLines", lines }); }
  }

  /** Sends the paths of the charted repo's files at HEAD. */
  private async _sendRepoFiles(): Promise<void> {
    const run = this._lineCountRun;
    const repoPath = this._charted?.repoPath;
    if (!repoPath) { return; }
    try {
      const paths = await listRepoFiles(repoPath, "HEAD");
      if (run === this._lineCountRun) { this._post({ command: "setRepoFiles", paths }); }
    } catch (error) {
      log(`[Stonks] Listing the files of ${repoPath} failed: ${String(error)}`, "warn");
    }
  }

  /** Counts the charted commits' lines and sends them batch by batch, after an earlier count has stopped. */
  private _countLines(perFile: boolean, compare: readonly string[]): void {
    const run = this._lineCountRun;
    const charted = this._charted;
    if (!charted) { return; }
    const count = (repoPath: string, hashes: readonly string[], files: boolean) => countCommitLines(
      repoPath, hashes, counted, files,
      () => run === this._lineCountRun,
      counts => this._post({ command: "setLineCounts", repoPath, counts }),
    );
    this._lineCountDone = this._lineCountDone.then(async () => {
      await count(charted.repoPath, charted.hashes, perFile);
      for (const repoPath of compare) { await count(repoPath, this._compared?.hashes.get(repoPath) ?? [], false); }
    }).catch(error => log(`[Stonks] Counting lines failed: ${String(error)}`, "warn"));
  }

  /** Sums up which commits a comparison would show, to tell when one changed. */
  private _comparedCommits(): string {
    return this._provider.getRepoList().map(({ path: repoPath }) => {
      const range = commitsInWindow(this._provider.getCommitStats(repoPath)?.values() ?? [], this._selectedDays);
      return [repoPath, ...(range?.stats.map(s => s.commit.hash) ?? [])].join(" ");
    }).join("\n");
  }

  /** Says whether the chart already has exactly the commits a reload would give it. */
  private _showsCurrentCommits(repoPath: NormalizedRepoPath): boolean {
    if (this._charted?.repoPath !== repoPath) { return false; }
    const current = commitsInWindow(this._provider.getCommitStats(repoPath)?.values() ?? [], this._selectedDays);
    const charted = new Set(this._charted.hashes);
    return current?.stats.length === charted.size && current.stats.every(s => charted.has(s.commit.hash));
  }

  private _loadRepoData(repoPath: NormalizedRepoPath) {
    this._lineCountRun++;
    this._charted = undefined;
    const commitStatsMap = this._provider.getCommitStats(repoPath);
    if (!commitStatsMap || commitStatsMap.size === 0) {
      log(`[Stonks] No cached commit stats for ${repoPath}`, "warn");
      this._post({ command: "setData", data: [] });
      return;
    }
    this._post({ command: "setLoading", loading: true });

    // The panel's own time window, decoupled from the provider's.
    const range = commitsInWindow(commitStatsMap.values(), this._selectedDays);
    if (!range) {
      this._post({ command: "setData", data: [] });
      this._post({ command: "setLoading", loading: false });
      return;
    }

    void StonksPanel._seriesData(repoPath, range).then(data => {
      this._charted = { repoPath, hashes: data.flatMap(d => d.hash ?? []).reverse() };
      this._post({ command: "setData", data });
      this._post({ command: "setLoading", loading: false });
    });
  }

  /** Chart data on top of the file count at the parent of the window's oldest commit. */
  private static async _seriesData(
    repoPath: string,
    range: NonNullable<ReturnType<typeof commitsInWindow>>,
  ): Promise<StonksDataPoint[]> {
    let baseline = 0;
    try {
      const output = await execGitWithArgs(["ls-tree", "-r", "--name-only", `${range.oldest.commit.hash}~1`], repoPath, { timeout: ConfigService.getGitTimeoutMs() });
      baseline = output.trim() ? output.trim().split("\n").length : 0;
    } catch { /* no parent = initial commit, baseline 0 */ }
    return buildStonksData(range.stats, baseline);
  }

  private async _loadAllReposData() {
    const repos = this._provider.getRepoList();
    if (repos.length === 0) { return; }

    const commits = this._comparedCommits();
    const series = (await Promise.all(repos.map(async (repo): Promise<StonksRepoSeries[]> => {
      const range = commitsInWindow(this._provider.getCommitStats(repo.path)?.values() ?? [], this._selectedDays);
      return range ? [{ repoName: repo.name, repoPath: repo.path, data: await StonksPanel._seriesData(repo.path, range) }] : [];
    }))).flat();

    this._compared = { commits, hashes: new Map(series.map(s => [s.repoPath, s.data.flatMap(d => d.hash ?? []).reverse()])) };
    this._post({ command: "setCompareData", series });
  }

  private _update() {
    const webview = this._panel.webview;
    const { scriptUri, codiconCssUri } = getWebviewAssetUris(webview, this._extensionUri, "stonksPanel.js");
    webview.html = getWebviewHtml(webview.cspSource, scriptUri, codiconCssUri);
  }

  public dispose() {
    StonksPanel.currentPanel = undefined;
    this._lineCountRun++;
    clearTimeout(this._refreshTimer);
    this._panel.dispose();
    while (this._disposables.length) {
      this._disposables.pop()?.dispose();
    }
  }
}
