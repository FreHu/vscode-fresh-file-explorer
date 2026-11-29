import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as vscode from "vscode";

import { log } from "../extension/logger";
import { plural } from "../utils/plural";
import { candidateProjectDirs, claudeProjectsRoot } from "./transcriptIndex";

/**
 * Batches transcript writes: a running session appends on every message, so a rescan runs at most
 * this long after the first write it has not seen yet. Each rescan only reads appended bytes.
 */
const RESCAN_DELAY_MS = 1500;

/**
 * Notices Claude Code writing to the transcripts that can hold media for the watched checkouts,
 * so new screenshots appear without a Branch Compare refresh.
 */
export class TranscriptWatcher implements vscode.Disposable {
  private readonly projectsRoot = claudeProjectsRoot(process.env, os.homedir());
  private rootsKey = "";
  private roots: readonly string[] = [];
  /** Watches the projects folder itself, for project folders created after `watch` (a session started in a new subfolder). */
  private rootWatcher: vscode.FileSystemWatcher | undefined;
  private readonly dirWatchers = new Map<string, vscode.FileSystemWatcher>();
  private timer: NodeJS.Timeout | undefined;
  /** Collects the transcripts changed since the batch started; "all" when the batch needs a full scan. */
  private pending: Set<string> | "all" | undefined;

  /** @param onTranscriptsChanged gets the changed transcripts, or undefined when only a full scan is right. */
  constructor(private readonly onTranscriptsChanged: (changed: ReadonlySet<string> | undefined) => void) {}

  /** Watches the transcript folders for these checkout roots; an empty list stops watching. */
  watch(roots: readonly string[]): void {
    const key = [...roots].sort().join("\n");
    if (key === this.rootsKey) { return; }
    this.rootsKey = key;
    this.roots = roots;
    if (roots.length === 0) {
      this.disposeWatchers();
      return;
    }
    if (!this.rootWatcher) {
      this.rootWatcher = vscode.workspace.createFileSystemWatcher(
        new vscode.RelativePattern(vscode.Uri.file(this.projectsRoot), "*"), false, true, true);
      // A new project folder isn't in the last full scan, so it needs another.
      this.rootWatcher.onDidCreate(() => void this.syncDirs().then(() => this.schedule()));
    }
    void this.syncDirs();
  }

  private async syncDirs(): Promise<void> {
    const names = await fs.promises.readdir(this.projectsRoot).catch(() => [] as string[]);
    const wanted = new Set(candidateProjectDirs(names, this.roots, os.homedir()));
    for (const [dir, watcher] of this.dirWatchers) {
      if (!wanted.has(dir)) {
        watcher.dispose();
        this.dirWatchers.delete(dir);
      }
    }
    for (const dir of wanted) {
      if (this.dirWatchers.has(dir)) { continue; }
      // Same layout scanRepoMedia reads: session transcripts, and subagent transcripts one folder down.
      const dirPath = path.join(this.projectsRoot, dir);
      const watcher = vscode.workspace.createFileSystemWatcher(
        new vscode.RelativePattern(vscode.Uri.file(dirPath), "{*.jsonl,*/subagents/*.jsonl}"));
      // Rebuilt on dirPath: the scanner keys transcripts by the path it lists, and Uri.fsPath
      // lower-cases the Windows drive letter, so the raw event path wouldn't match.
      const onEvent = (uri: vscode.Uri) => this.schedule(path.join(dirPath, path.relative(dirPath, uri.fsPath)));
      watcher.onDidCreate(onEvent);
      watcher.onDidChange(onEvent);
      watcher.onDidDelete(onEvent);
      this.dirWatchers.set(dir, watcher);
    }
    if (wanted.size) { log(`Agent screenshots: watching ${plural(wanted.size, "transcript folder")} under ${this.projectsRoot}`); }
  }

  /**
   * Fires once per batch, counted from the first write, so a session that writes constantly still updates.
   * @param transcript the transcript that changed; without one the whole batch becomes a full scan.
   */
  private schedule(transcript?: string): void {
    if (!transcript || this.pending === "all") {
      this.pending = "all";
    } else {
      this.pending = (this.pending ?? new Set<string>()).add(transcript);
    }
    if (this.timer) { return; }
    this.timer = setTimeout(() => {
      const batch = this.pending;
      this.timer = undefined;
      this.pending = undefined;
      this.onTranscriptsChanged(batch instanceof Set ? batch : undefined);
    }, RESCAN_DELAY_MS);
  }

  private disposeWatchers(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.pending = undefined;
    this.rootWatcher?.dispose();
    this.rootWatcher = undefined;
    for (const w of this.dirWatchers.values()) { w.dispose(); }
    this.dirWatchers.clear();
  }

  dispose(): void {
    this.rootsKey = "";
    this.disposeWatchers();
  }
}
