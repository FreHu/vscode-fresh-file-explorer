import * as vscode from "vscode";

import { ConfigService } from "../config/configService";
import { log } from "../extension/logger";
import { AgentMediaService } from "./agentMediaService";
import { TranscriptWatcher } from "./transcriptWatcher";

/** A view that shows agent media: says which checkouts it needs, and re-renders when they change. */
export interface AgentMediaConsumer {
  roots(): readonly string[];
  onMediaChanged(): void;
}

/**
 * Keeps one scan and one transcript watcher for every view that shows agent media, over the
 * union of their checkouts. Views read the result with `AgentMediaService.filesFor`, so a
 * checkout both Fresh Files and Branch Compare show is read once.
 */
export class AgentMediaHub implements vscode.Disposable {
  private readonly consumers = new Set<AgentMediaConsumer>();
  private readonly watcher: TranscriptWatcher;
  private running: Promise<void> | undefined;
  /** Collects requests made while a scan runs; `changed` undefined means a full scan. */
  private queued: { changed: Set<string> | undefined; done: Promise<void> } | undefined;

  constructor(readonly media: AgentMediaService) {
    this.watcher = new TranscriptWatcher(media.sources, changed => void this.refresh(changed));
  }

  get enabled(): boolean {
    return ConfigService.getAgentScreenshots();
  }

  register(consumer: AgentMediaConsumer): vscode.Disposable {
    this.consumers.add(consumer);
    return new vscode.Disposable(() => this.consumers.delete(consumer));
  }

  /**
   * Rescans transcripts for every consumer's checkouts and tells them when something changed.
   * A request made during a scan waits for it and merges with the other waiting requests.
   * @param changedTranscripts limits the disk reads to these transcripts (from the watcher).
   */
  refresh(changedTranscripts?: ReadonlySet<string>): Promise<void> {
    if (!this.running) {
      this.running = this.scan(changedTranscripts).finally(() => { this.running = undefined; });
      return this.running;
    }
    if (!this.queued) {
      const queued: { changed: Set<string> | undefined; done: Promise<void> } = {
        changed: changedTranscripts ? new Set(changedTranscripts) : undefined,
        done: this.running.then(() => {
          this.queued = undefined;
          return this.refresh(queued.changed);
        }),
      };
      this.queued = queued;
    } else if (this.queued.changed) {
      if (changedTranscripts) {
        for (const t of changedTranscripts) { this.queued.changed.add(t); }
      } else {
        this.queued.changed = undefined;
      }
    }
    return this.queued.done;
  }

  private async scan(changedTranscripts: ReadonlySet<string> | undefined): Promise<void> {
    if (!this.enabled) {
      this.watcher.watch([]);
      return;
    }
    const roots = [...new Set([...this.consumers].flatMap(c => c.roots()))];
    this.watcher.watch(roots);
    try {
      if (await this.media.refresh(roots, changedTranscripts)) {
        for (const c of this.consumers) { c.onMediaChanged(); }
      }
    } catch (error) {
      log(`agent screenshots scan failed: ${error instanceof Error ? error.message : String(error)}`, "warn");
    }
  }

  dispose(): void {
    this.watcher.dispose();
    this.consumers.clear();
  }
}
