import * as vscode from "vscode";

import { AgentMediaFile } from "./agentMediaEntries";
import { AgentMediaConsumer, AgentMediaHub } from "./agentMediaHub";
import { isSameOrInside } from "./transcriptIndex";
import { AgentMediaFileItem, AgentMediaGroupItem, AgentMediaMoreItem, MediaWindowLabels } from "./agentMediaTreeItems";

const PAGE = 30;

/** One checkout a view shows agent media for, over the time its work covers. */
export interface MediaSpan {
  /** Names the row; unique among the spans of one view. */
  id: string;
  repoFullPath: string;
  /** Start (ms) of the time covered; undefined for no bound. */
  baseTime: number | undefined;
  /** End (ms) of the time covered; undefined when it runs to now. */
  sourceTime: number | undefined;
}


/**
 * Builds one view's "Agent screenshots" rows: one per span (a Branch Compare section, a Fresh Files
 * repo), and one at the top for files in the workspace folders but outside every shown checkout (a
 * scratch folder next to the repos). The scan itself is shared through the hub.
 */
export class AgentMediaRows implements AgentMediaConsumer, vscode.Disposable {
  /** How many rows each group shows; see `showMore`. Keyed by span id, or `workspaceId`. */
  private readonly limits = new Map<string, number>();
  /** Workspace folders that aren't inside a shown checkout, as of the last scan. */
  private workspaceRoots: string[] = [];
  private readonly registration: vscode.Disposable;

  /**
   * @param workspaceId the id of the top row; carries the view's id prefix, so the Show More command finds the view.
   * @param labels the tooltip's words for a span's start and end, and for those of the top row.
   */
  constructor(
    private readonly hub: AgentMediaHub,
    private readonly spans: () => Iterable<MediaSpan>,
    private readonly onChanged: () => void,
    readonly workspaceId: string,
    private readonly labels: { span: MediaWindowLabels; outside: MediaWindowLabels },
  ) {
    this.registration = hub.register(this);
  }

  /** Lists the shown checkouts and the workspace folders outside them, for the hub's scan. */
  roots(): readonly string[] {
    const checkouts = [...new Set([...this.spans()].map(c => c.repoFullPath))];
    // A folder inside a checkout would claim that checkout's files: only folders outside every one.
    this.workspaceRoots = checkouts.length === 0 ? [] : (vscode.workspace.workspaceFolders ?? [])
      .map(f => f.uri.fsPath)
      .filter(f => !checkouts.some(c => isSameOrInside(f, c)));
    return [...checkouts, ...this.workspaceRoots];
  }

  onMediaChanged(): void {
    this.onChanged();
  }

  /** Rescans transcripts (shared with every other view); re-renders only when something changed. */
  refresh(): Promise<void> {
    return this.hub.refresh();
  }

  /** Tells whether agents read or wrote anything in this checkout, at any time on any branch. */
  hasMedia(repoFullPath: string): boolean {
    return this.hub.enabled && this.hub.media.filesFor(repoFullPath, undefined).length > 0;
  }

  /** Builds the row for one span, or undefined when it would be empty. */
  spanGroup(span: MediaSpan, branch: string | undefined, collapseEpoch?: number): AgentMediaGroupItem | undefined {
    if (!this.hub.enabled) { return undefined; }
    const window = { since: span.baseTime, until: span.sourceTime };
    const files = this.hub.media.filesFor(span.repoFullPath, branch, window);
    return files.length ? new AgentMediaGroupItem(span.id, files, { ...window, labels: this.labels.span, collapseEpoch }) : undefined;
  }

  /** Builds the top row for files outside every shown checkout, over the time every span covers. */
  workspaceGroup(): AgentMediaGroupItem | undefined {
    if (!this.hub.enabled || this.workspaceRoots.length === 0) { return undefined; }
    const spans = [...this.spans()];
    const window = { since: oldestBase(spans), until: newestEnd(spans) };
    const files = this.workspaceRoots
      .flatMap(root => this.hub.media.filesFor(root, undefined, window))
      .sort((a, b) => seenAt(b) - seenAt(a));
    return files.length
      ? new AgentMediaGroupItem(this.workspaceId, files, { ...window, labels: this.labels.outside, outsideRepos: true })
      : undefined;
  }

  /** Newest first, a page at a time: each row resolves a preview, which can mean copying a snapshot out of a transcript. */
  async children(group: AgentMediaGroupItem): Promise<(AgentMediaFileItem | AgentMediaMoreItem)[]> {
    const id = group.comparisonId;
    const limit = this.limits.get(id) ?? PAGE;
    const shown = group.files.slice(0, limit);
    const rows: (AgentMediaFileItem | AgentMediaMoreItem)[] = await Promise.all(
      shown.map(async f => new AgentMediaFileItem(id, f, await this.hub.media.preview(f))));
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
    this.registration.dispose();
  }
}

/** Picks the earliest start among spans; undefined (no bound) when any has none. */
function oldestBase(spans: readonly MediaSpan[]): number | undefined {
  if (spans.length === 0 || spans.some(c => c.baseTime === undefined)) { return undefined; }
  return Math.min(...spans.map(c => c.baseTime!));
}

/** Picks the latest end among spans; undefined (no bound) when any runs to now. */
function newestEnd(spans: readonly MediaSpan[]): number | undefined {
  if (spans.length === 0 || spans.some(c => c.sourceTime === undefined)) { return undefined; }
  return Math.max(...spans.map(c => c.sourceTime!));
}

function seenAt(file: AgentMediaFile): number {
  const t = Date.parse(file.labelTime ?? "");
  return Number.isNaN(t) ? 0 : t;
}
