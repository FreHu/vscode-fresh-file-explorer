import * as vscode from "vscode";
import * as path from "path";

import { AgentMediaFile } from "../agent-sessions/agentMediaEntries";
import { AgentMediaPreview } from "../agent-sessions/agentMediaService";
import { BranchCompareContextValues } from "./branchCompareConstants";
import { Commands } from "../commands/commandConstants";
import { collapseEpochSuffix } from "./branchCompareTreeItems";
import { formatRelativeDate } from "../utils/formatUtils";
import { withImageMark } from "../utils/imageContextValue";
import { plural } from "../utils/plural";

const VERBS: Record<AgentMediaFile["labelAction"], string> = { write: "written", read: "read", paste: "pasted" };

/** Stands in for a comparison id on the top row, which belongs to no comparison. */
export const WORKSPACE_MEDIA_ID = "workspace";

/**
 * "Agent screenshots" row: under a comparison section, media agents read or wrote in that checkout;
 * at the top (`outsideRepos`), media in the workspace folders outside every compared checkout.
 */
export class AgentMediaGroupItem extends vscode.TreeItem {
  readonly kind = "agentMediaGroup" as const;
  constructor(
    public readonly comparisonId: string,
    public readonly files: AgentMediaFile[],
    { since, until, outsideRepos = false, collapseEpoch = 0 }: { since?: number; until?: number; outsideRepos?: boolean; collapseEpoch?: number } = {},
  ) {
    super(outsideRepos ? "Agent screenshots outside repos" : "Agent screenshots", vscode.TreeItemCollapsibleState.Collapsed);
    this.id = `branchCompare:agentMedia:${comparisonId}${collapseEpochSuffix(collapseEpoch)}`;
    this.description = `(${files.length})`;
    this.iconPath = new vscode.ThemeIcon("device-camera");
    const where = outsideRepos ? "in the workspace folders but outside every compared repo" : "in this checkout";
    const from = since === undefined
      ? ""
      : `, since ${new Date(since).toLocaleString()} (${outsideRepos ? "the oldest comparison's base commit" : "this comparison's base commit"})`;
    const to = until === undefined
      ? ""
      : ` until ${new Date(until).toLocaleString()} (${outsideRepos ? "the newest comparison's source commit" : "this comparison's source commit"})`;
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
    this.id = `branchCompare:agentMediaMore:${comparisonId}:${shown}`;
    this.description = `${remaining} left`;
    this.iconPath = new vscode.ThemeIcon("ellipsis");
    this.command = { command: Commands.BRANCH_COMPARE_SHOW_MORE_AGENT_SCREENSHOTS, title: "Show More", arguments: [comparisonId] };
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
    this.id = `branchCompare:agentMediaFile:${comparisonId}:${file.key}`;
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
    this.contextValue = withImageMark(BranchCompareContextValues.AGENT_MEDIA_FILE, preview?.path);
  }
}
