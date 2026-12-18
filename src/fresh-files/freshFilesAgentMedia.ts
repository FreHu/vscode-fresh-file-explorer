import * as vscode from "vscode";

import { AgentMediaHub } from "../agent-sessions/agentMediaHub";
import { AgentMediaRows, MediaSpan } from "../agent-sessions/agentMediaRows";
import { AgentMediaFileItem, AgentMediaGroupItem, AgentMediaMoreItem } from "../agent-sessions/agentMediaTreeItems";
import { getCommitTime } from "../git/gitCommitQueries";
import { NormalizedRepoPath } from "../pathTypes";
import { normalizePath } from "../utils";
import { listWorkspaceRepos } from "../utils/workspaceRepos";
import { WorkspaceFolderInfo } from "../types";
import { TimeWindow } from "./timeWindowUtils";

/** Prefixes every Fresh Files agent media id, so the Show More command can tell the views apart. */
export const FRESH_FILES_MEDIA_PREFIX = "freshFiles:";

/** How long a repo's HEAD commit time is reused before asking git again. */
const HEAD_TIME_TTL_MS = 10_000;

/** The parts of the Fresh Files provider its agent screenshots rows read. */
export interface FreshFilesMediaSource {
  readonly workspaceFolders: WorkspaceFolderInfo[];
  readonly currentTimeWindow: TimeWindow;
  getRepoBranch(repo: NormalizedRepoPath): string | undefined;
}

/**
 * Builds Fresh Files' "Agent screenshots" rows: one under each repo node, over the time window (for
 * pending changes, since the repo's HEAD commit), and one at the top for workspace folders outside
 * every repo. The scan is shared with Branch Compare through the hub.
 */
export class FreshFilesAgentMedia implements vscode.Disposable {
  private readonly rows: AgentMediaRows;
  private readonly headTimes = new Map<string, { time: number | undefined; at: number }>();

  constructor(hub: AgentMediaHub, private readonly source: FreshFilesMediaSource, onChanged: () => void) {
    this.rows = new AgentMediaRows(
      hub,
      () => this.spans(),
      onChanged,
      `${FRESH_FILES_MEDIA_PREFIX}workspace`,
      {
        span: { since: "the start of the time window, or the last commit for pending changes", until: "now" },
        outside: { since: "the start of the time window", until: "now" },
      },
    );
  }

  /** Builds the row under one repo node, or undefined when it would be empty. */
  async repoGroup(repoFsPath: string): Promise<AgentMediaGroupItem | undefined> {
    const repo = normalizePath(repoFsPath) as NormalizedRepoPath;
    // Without any agent media in the checkout (no transcripts at all, for most), skip the git call for HEAD.
    if (!this.rows.hasMedia(repoFsPath)) { return undefined; }
    if (this.source.currentTimeWindow.type === "pending") { await this.refreshHeadTime(repoFsPath); }
    return this.rows.spanGroup(this.span(repoFsPath), this.source.getRepoBranch(repo));
  }

  workspaceGroup(): AgentMediaGroupItem | undefined {
    return this.rows.workspaceGroup();
  }

  children(group: AgentMediaGroupItem): Promise<(AgentMediaFileItem | AgentMediaMoreItem)[]> {
    return this.rows.children(group);
  }

  showMore(id: string): void {
    this.rows.showMore(id);
  }

  /** Rescans transcripts once the repos are known (shared with Branch Compare). */
  refresh(): Promise<void> {
    return this.rows.refresh();
  }

  private spans(): MediaSpan[] {
    return listWorkspaceRepos(this.source.workspaceFolders).map(r => this.span(r.repoFullPath));
  }

  private span(repoFsPath: string): MediaSpan {
    const tw = this.source.currentTimeWindow;
    const baseTime = tw.type === "pending"
      ? this.headTimes.get(normalizePath(repoFsPath))?.time
      : Date.now() - tw.days * 24 * 60 * 60 * 1000;
    return { id: `${FRESH_FILES_MEDIA_PREFIX}${normalizePath(repoFsPath)}`, repoFullPath: repoFsPath, baseTime, sourceTime: undefined };
  }

  private async refreshHeadTime(repoFsPath: string): Promise<void> {
    const key = normalizePath(repoFsPath);
    const cached = this.headTimes.get(key);
    if (cached && Date.now() - cached.at < HEAD_TIME_TTL_MS) { return; }
    this.headTimes.set(key, { time: await getCommitTime(repoFsPath, "HEAD"), at: Date.now() });
  }

  dispose(): void {
    this.rows.dispose();
  }
}
