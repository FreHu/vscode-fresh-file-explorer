import * as vscode from "vscode";

import { AgentMediaFile } from "../agent-sessions/agentMediaEntries";
import { AgentMediaService } from "../agent-sessions/agentMediaService";
import { isSameOrInside } from "../agent-sessions/transcriptIndex";
import { TranscriptWatcher } from "../agent-sessions/transcriptWatcher";
import { ConfigService } from "../config/configService";
import { log } from "../extension/logger";
import { AgentMediaFileItem, AgentMediaGroupItem, AgentMediaMoreItem, WORKSPACE_MEDIA_ID } from "./agentMediaTreeItems";

const PAGE = 30;

/** What a comparison contributes to the agent media rows. */
export interface MediaComparison {
  id: string;
  repoFullPath: string;
  /** The comparison's base commit time (ms); undefined when the base isn't a commit. */
  baseTime: number | undefined;
  /** The source commit's time (ms) when the source is fixed (a SHA or tag); undefined for HEAD or a branch, which can still move. */
  sourceTime: number | undefined;
}

/**
 * Builds Branch Compare's "Agent screenshots" rows: one per comparison section, for its checkout
 * since its base commit, and one at the top for files in the workspace folders but outside every
 * compared checkout (a scratch folder next to the repos).
 */
export class AgentMediaRows implements vscode.Disposable {
  private readonly watcher: TranscriptWatcher;
  /** How many rows each group shows; see `showMore`. Keyed by comparison id, or WORKSPACE_MEDIA_ID. */
  private readonly limits = new Map<string, number>();
  /** Workspace folders that aren't inside a compared checkout, as of the last refresh. */
  private workspaceRoots: string[] = [];

  constructor(
    private readonly media: AgentMediaService,
    private readonly comparisons: () => Iterable<MediaComparison>,
    private readonly onChanged: () => void,
  ) {
    this.watcher = new TranscriptWatcher(media.sources, changed => void this.refresh(changed));
  }

  private get enabled(): boolean {
    return ConfigService.getBranchCompareAgentScreenshots();
  }

  /**
   * Rescans coding agents' transcripts for the checkouts on screen; re-renders only when something changed.
   * @param changedTranscripts limits the disk reads to these transcripts (from the watcher).
   */
  async refresh(changedTranscripts?: ReadonlySet<string>): Promise<void> {
    if (!this.enabled) {
      this.watcher.watch([]);
      return;
    }
    const checkouts = [...new Set([...this.comparisons()].map(c => c.repoFullPath))];
    // A folder inside a checkout would claim that checkout's files: only folders outside every one.
    this.workspaceRoots = checkouts.length === 0 ? [] : (vscode.workspace.workspaceFolders ?? [])
      .map(f => f.uri.fsPath)
      .filter(f => !checkouts.some(c => isSameOrInside(f, c)));
    const roots = [...checkouts, ...this.workspaceRoots];
    this.watcher.watch(roots);
    try {
      if (await this.media.refresh(roots, changedTranscripts)) { this.onChanged(); }
    } catch (error) {
      log(`branchCompare: agent screenshots scan failed: ${error instanceof Error ? error.message : String(error)}`, "warn");
    }
  }

  /** Builds the row under one comparison section, or undefined when it would be empty. */
  sectionGroup(cmp: MediaComparison, branch: string | undefined, collapseEpoch?: number): AgentMediaGroupItem | undefined {
    if (!this.enabled) { return undefined; }
    const window = { since: cmp.baseTime, until: cmp.sourceTime };
    const files = this.media.filesFor(cmp.repoFullPath, branch, window);
    return files.length ? new AgentMediaGroupItem(cmp.id, files, { ...window, collapseEpoch }) : undefined;
  }

  /** Builds the top row for files outside every compared checkout, over the time every comparison on screen covers. */
  workspaceGroup(): AgentMediaGroupItem | undefined {
    if (!this.enabled || this.workspaceRoots.length === 0) { return undefined; }
    const comparisons = [...this.comparisons()];
    const window = { since: oldestBase(comparisons), until: newestEnd(comparisons) };
    const files = this.workspaceRoots
      .flatMap(root => this.media.filesFor(root, undefined, window))
      .sort((a, b) => seenAt(b) - seenAt(a));
    return files.length ? new AgentMediaGroupItem(WORKSPACE_MEDIA_ID, files, { ...window, outsideRepos: true }) : undefined;
  }

  /** Newest first, a page at a time: each row resolves a preview, which can mean copying a snapshot out of a transcript. */
  async children(group: AgentMediaGroupItem): Promise<(AgentMediaFileItem | AgentMediaMoreItem)[]> {
    const id = group.comparisonId;
    const limit = this.limits.get(id) ?? PAGE;
    const shown = group.files.slice(0, limit);
    const rows: (AgentMediaFileItem | AgentMediaMoreItem)[] = await Promise.all(
      shown.map(async f => new AgentMediaFileItem(id, f, await this.media.preview(f))));
    const remaining = group.files.length - shown.length;
    if (remaining > 0) { rows.push(new AgentMediaMoreItem(id, shown.length, remaining, PAGE)); }
    return rows;
  }

  /** Shows the next page of one group (kept until reload). */
  showMore(id: string): void {
    this.limits.set(id, (this.limits.get(id) ?? PAGE) + PAGE);
    this.onChanged();
  }

  dispose(): void {
    this.watcher.dispose();
  }
}

/** Picks the earliest base among comparisons; undefined (no bound) when any has no base commit. */
function oldestBase(comparisons: readonly MediaComparison[]): number | undefined {
  if (comparisons.length === 0 || comparisons.some(c => c.baseTime === undefined)) { return undefined; }
  return Math.min(...comparisons.map(c => c.baseTime!));
}

/** Picks the latest end among comparisons; undefined (no bound) when any runs to now. */
function newestEnd(comparisons: readonly MediaComparison[]): number | undefined {
  if (comparisons.length === 0 || comparisons.some(c => c.sourceTime === undefined)) { return undefined; }
  return Math.max(...comparisons.map(c => c.sourceTime!));
}

function seenAt(file: AgentMediaFile): number {
  const t = Date.parse(file.labelTime ?? "");
  return Number.isNaN(t) ? 0 : t;
}
