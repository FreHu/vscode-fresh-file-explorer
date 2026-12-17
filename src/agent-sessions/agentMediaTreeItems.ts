import * as vscode from "vscode";
import * as path from "path";

import { AgentMediaFile } from "./agentMediaEntries";
import { AgentMediaPreview } from "./agentMediaService";
import { BranchCompareContextValues } from "../branch-compare/branchCompareConstants";
import { Commands } from "../commands/commandConstants";
import { collapseEpochSuffix } from "../branch-compare/branchCompareTreeItems";
import { formatRelativeDate } from "../utils/formatUtils";
import { formatExactDateTime } from "../utils/dateDisplay";
import { plural } from "../utils/plural";

const VERBS: Record<AgentMediaFile["labelAction"], string> = { write: "written", read: "read", paste: "pasted" };

/** Says, for the row's tooltip, what its start and end times are (e.g. "this comparison's base commit"). */
export interface MediaWindowLabels {
  since: string;
  until: string;
}

/**
 * "Agent screenshots" row: under a Branch Compare section or a Fresh Files repo, media agents read or
 * wrote in that checkout; at the top (`outsideRepos`), media in the workspace folders outside every shown checkout.
 */
export class AgentMediaGroupItem extends vscode.TreeItem {
  readonly kind = "agentMediaGroup" as const;
  /**
   * @param comparisonId names the group within its view (a comparison id, or a Fresh Files repo); the Show More command routes by it.
   */
  constructor(
    public readonly comparisonId: string,
    public readonly files: AgentMediaFile[],
    { since, until, labels, outsideRepos = false, collapseEpoch = 0 }:
      { since?: number; until?: number; labels: MediaWindowLabels; outsideRepos?: boolean; collapseEpoch?: number },
  ) {
    super(outsideRepos ? "Agent screenshots outside repos" : "Agent screenshots", vscode.TreeItemCollapsibleState.Collapsed);
    this.id = `agentMedia:${comparisonId}${collapseEpochSuffix(collapseEpoch)}`;
    this.description = `(${files.length})`;
    this.iconPath = new vscode.ThemeIcon("device-camera");
    const where = outsideRepos ? "in the workspace folders but outside every repo shown" : "in this checkout";
    const from = since === undefined ? "" : `, since ${formatExactDateTime(new Date(since))} (${labels.since})`;
    const to = until === undefined ? "" : ` until ${formatExactDateTime(new Date(until))} (${labels.until})`;
    const agents = [...new Set(files.flatMap(f => f.sightings.map(s => s.agent)))].join(", ");
    this.tooltip = `${plural(files.length, "file")} ${agents} read or wrote ${where}${from}${to}. Images, SVG, HTML and video, newest first.`;
    this.contextValue = BranchCompareContextValues.AGENT_MEDIA_GROUP;
  }
}

/** Last row of a capped list: loads the next page. The id carries the shown count so each page renders fresh. */
export class AgentMediaMoreItem extends vscode.TreeItem {
  readonly kind = "agentMediaMore" as const;
  constructor(comparisonId: string, shown: number, remaining: number, pageSize: number) {
    super(`Show ${Math.min(pageSize, remaining)} more`, vscode.TreeItemCollapsibleState.None);
    this.id = `agentMediaMore:${comparisonId}:${shown}`;
    this.description = `${remaining} left`;
    this.iconPath = new vscode.ThemeIcon("ellipsis");
    this.command = { command: Commands.SHOW_MORE_AGENT_SCREENSHOTS, title: "Show More", arguments: [comparisonId] };
    this.contextValue = BranchCompareContextValues.MESSAGE;
  }
}

/** One media file, or a pasted image. The icon is the image itself; clicking opens it (or the newest snapshot if the file is gone). */
export class AgentMediaFileItem extends vscode.TreeItem {
  readonly kind = "agentMediaFile" as const;
  constructor(
    comparisonId: string,
    public readonly file: AgentMediaFile,
    preview: AgentMediaPreview | undefined,
  ) {
    super(file.name, vscode.TreeItemCollapsibleState.None);
    this.id = `agentMediaFile:${comparisonId}:${file.key}`;
    const seen = file.labelTime ? ` ${formatRelativeDate(new Date(file.labelTime))}` : "";
    const verb = VERBS[file.labelAction];
    // A paste only ever shows its snapshot: marking it would say nothing.
    const gone = !preview ? " · missing" : preview.fromSnapshot && file.path ? " · snapshot" : "";
    this.description = `${verb}${seen}${gone}`;

    const previewUri = preview ? vscode.Uri.file(preview.path) : undefined;
    const isImage = file.kind === "image" || file.kind === "svg";
    this.iconPath = previewUri && isImage ? previewUri : new vscode.ThemeIcon(file.kind === "html" ? "globe" : file.kind === "video" ? "device-camera-video" : "file-media");
    if (previewUri) {
      this.resourceUri = previewUri;
      this.command = { command: "vscode.open", title: "Open", arguments: [previewUri, { preview: true }] };
    }

    const agents = [...new Set(file.sightings.map(s => s.agent))].join(", ");
    const lines = file.path
      ? [`**${path.relative(file.root, file.path) || file.path}**`, `${verb}${seen} by ${agents}`]
      : [`**${file.name}**`, `pasted${seen} into a ${agents} session`];
    if (preview?.fromSnapshot && file.path) { lines.push("The file is gone; this is the last version an agent saw."); }
    if (file.snapshots.length > 1) { lines.push(`${plural(file.snapshots.length, "snapshot")} in the transcripts`); }
    const urls = [...new Set(file.sightings.flatMap((s) => s.sessionUrls))];
    if (urls.length) { lines.push(urls.map((u) => `[session](${u})`).join(" · ")); }
    const md = new vscode.MarkdownString(lines.join("\n\n"));
    if (previewUri && isImage) { md.appendMarkdown(`\n\n![preview](${previewUri.toString()}|height=200)`); }
    this.tooltip = md;
    this.contextValue = BranchCompareContextValues.AGENT_MEDIA_FILE;
  }
}
