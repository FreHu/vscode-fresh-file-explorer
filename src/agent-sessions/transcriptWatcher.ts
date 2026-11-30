import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as vscode from "vscode";

import { log } from "../extension/logger";
import { plural } from "../utils/plural";
import { TranscriptSource } from "./transcriptSource";

/**
 * Batches transcript writes: a running session appends on every message, so a rescan runs at most
 * this long after the first write it has not seen yet. Each rescan only reads appended bytes.
 */
const RESCAN_DELAY_MS = 1500;

/** One source's watchers: its transcripts root (for new folders), and each candidate folder's transcripts. */
interface SourceWatchers {
  root: vscode.FileSystemWatcher;
  dirs: Map<string, vscode.FileSystemWatcher>;
}

/**
 * Notices coding agents writing to the transcripts that can hold media for the watched checkouts,
 * so new screenshots appear without a Branch Compare refresh.
 */
export class TranscriptWatcher implements vscode.Disposable {
  private rootsKey = "";
  private roots: readonly string[] = [];
  private readonly watchers = new Map<TranscriptSource, SourceWatchers>();
  private timer: NodeJS.Timeout | undefined;
  /** Collects the transcripts changed since the batch started; "all" when the batch needs a full scan. */
  private pending: Set<string> | "all" | undefined;

  /** @param onTranscriptsChanged gets the changed transcripts, or undefined when only a full scan is right. */
  constructor(
    private readonly sources: readonly TranscriptSource[],
    private readonly onTranscriptsChanged: (changed: ReadonlySet<string> | undefined) => void,
  ) {}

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
    for (const source of this.sources) {
      if (!this.watchers.has(source)) {
        const root = vscode.workspace.createFileSystemWatcher(
          new vscode.RelativePattern(vscode.Uri.file(source.transcriptsRoot), "*"), false, true, true);
        // A new folder isn't in the last full scan, so it needs another.
        root.onDidCreate(() => void this.syncDirs(source).then(() => this.schedule()));
        this.watchers.set(source, { root, dirs: new Map() });
      }
      void this.syncDirs(source);
    }
  }

  private async syncDirs(source: TranscriptSource): Promise<void> {
    const watchers = this.watchers.get(source);
    if (!watchers) { return; }
    const names = await fs.promises.readdir(source.transcriptsRoot).catch(() => [] as string[]);
    const wanted = new Set(source.candidateDirs(names, this.roots, os.homedir()));
    for (const [dir, watcher] of watchers.dirs) {
      if (!wanted.has(dir)) {
        watcher.dispose();
        watchers.dirs.delete(dir);
      }
    }
    for (const dir of wanted) {
      if (watchers.dirs.has(dir)) { continue; }
      const dirPath = path.join(source.transcriptsRoot, dir);
      const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(dirPath), source.transcriptGlob));
      // Rebuilt on dirPath: the scanner keys transcripts by the path it lists, and Uri.fsPath
      // lower-cases the Windows drive letter, so the raw event path wouldn't match.
      const onEvent = (uri: vscode.Uri) => this.schedule(path.join(dirPath, path.relative(dirPath, uri.fsPath)));
      watcher.onDidCreate(onEvent);
      watcher.onDidChange(onEvent);
      watcher.onDidDelete(onEvent);
      watchers.dirs.set(dir, watcher);
    }
    if (wanted.size) { log(`Agent screenshots: watching ${plural(wanted.size, `${source.agentName} transcript folder`)} under ${source.transcriptsRoot}`); }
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
    for (const { root, dirs } of this.watchers.values()) {
      root.dispose();
      for (const w of dirs.values()) { w.dispose(); }
    }
    this.watchers.clear();
  }

  dispose(): void {
    this.rootsKey = "";
    this.disposeWatchers();
  }
}
