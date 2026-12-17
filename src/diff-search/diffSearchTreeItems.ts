import * as vscode from "vscode";
import * as path from "path";
import { AbsolutePath } from "../pathTypes";
import { CommitHash } from "../types";
import { Commands } from "../commands/commandConstants";
import { shortSha } from "../utils/formatUtils";
import { formatDisplayDate, formatTooltipDateTime } from "../utils/dateDisplay";
import { ConfigService } from "../config/configService";
import { DiffSearchContextValues } from "./diffSearchConstants";
import { RepoKind, repoKindIcon } from "../git/repoKind";
import { plural } from "../utils/plural";

/**
 * Tree item representing a file with diff matches
 */
export class DiffSearchFileItem extends vscode.TreeItem {
  constructor(
    public readonly filePath: AbsolutePath,
    public readonly matchCount: number,
    public readonly commitHash?: CommitHash, // Undefined for pending changes
    public readonly repoName?: string,
  ) {
    const fileName = path.basename(filePath);
    const dirName = path.dirname(filePath);
    
    // Uniqueness lives in this.id (set below); the label stays human-readable.
    const label = commitHash
      ? `${fileName} (${dirName}) [${shortSha(commitHash)}]`
      : `${fileName} (${dirName}) [pending]`;
    
    super(label, vscode.TreeItemCollapsibleState.Collapsed);

    this.description = plural(matchCount, "match", "matches");
    this.tooltip = new vscode.MarkdownString(
      `**${fileName}**\n\n${dirName}\n\n${plural(matchCount, "match", "matches")} found`,
    );

    // Use file icon (don't set resourceUri to avoid conflicts when same file appears in multiple commits)
    this.iconPath = vscode.ThemeIcon.File;

    // Stable id scoped by commit — the same file under two commits is two distinct nodes
    // (the original reason this used a random id), but expansion now survives refreshes and
    // TreeView.reveal can address it.
    this.id = `${commitHash ?? "pending"}::file::${filePath}`;

    // Set context value for context menu
    this.contextValue = DiffSearchContextValues.FILE;
  }
}

/**
 * Tree item representing a single diff match (added or removed line)
 */
export class DiffSearchMatchItem extends vscode.TreeItem {
  constructor(
    public readonly filePath: AbsolutePath,
    public readonly lineNumber: number,
    public readonly lineContent: string,
    public readonly changeType: "added" | "removed",
    public readonly commitHash?: CommitHash,
    public readonly commitMessage?: string,
    public readonly isStaged?: boolean,
    public readonly fileAdded?: boolean,
  ) {
    super(lineContent, vscode.TreeItemCollapsibleState.None);

    // Create label with line number and preview
    const truncatedContent = lineContent.length > 80 ? lineContent.substring(0, 77) + "..." : lineContent;
    this.label = `L${lineNumber}: ${truncatedContent}`;

    // Stable id: scope + line + change type uniquely identify a matched line.
    const scope = commitHash ?? (isStaged ? "staged" : "unstaged");
    this.id = `${scope}::match::${changeType}::${lineNumber}::${filePath}`;

    // Use appropriate icon based on change type
    if (changeType === "added") {
      this.iconPath = new vscode.ThemeIcon("add", new vscode.ThemeColor("gitDecoration.addedResourceForeground"));
    } else {
      this.iconPath = new vscode.ThemeIcon("remove", new vscode.ThemeColor("gitDecoration.deletedResourceForeground"));
    }

    // Build tooltip with more context
    const tooltipLines: string[] = [`**Line ${lineNumber}**`, "", truncatedContent !== lineContent ? lineContent : ""];

    if (commitHash) {
      tooltipLines.push("", `Commit: ${shortSha(commitHash)}`);
      if (commitMessage) {
        tooltipLines.push(`Message: ${commitMessage}`);
      }
    } else if (isStaged !== undefined) {
      tooltipLines.push("", isStaged ? "Staged change" : "Unstaged change");
    }

    this.tooltip = new vscode.MarkdownString(tooltipLines.filter(l => l !== "").join("\n"));

    // Set context value
    this.contextValue = DiffSearchContextValues.MATCH;

    // Set command to open diff at this line
    this.command = {
      command: Commands.OPEN_DIFF_MATCH,
      title: "Open Diff",
      arguments: [this],
    };
  }
}

/**
 * Tree item for repo grouping in multi-repo workspaces
 */
export class DiffSearchRepoItem extends vscode.TreeItem {
  constructor(
    public readonly repoName: string,
    public readonly matchCount: number,
    kind: RepoKind = "repo",
  ) {
    super(repoName, matchCount > 0 ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.None);

    this.id = `repo::${repoName}`;
    this.description = plural(matchCount, "match", "matches");
    this.iconPath = new vscode.ThemeIcon(repoKindIcon(kind));
    this.contextValue = DiffSearchContextValues.REPO;
  }
}

/**
 * Tree item for commit grouping
 */
export class DiffSearchCommitItem extends vscode.TreeItem {
  constructor(
    public readonly commitHash: CommitHash,
    public readonly commitMessage: string,
    public readonly commitDate: Date,
    public readonly fileCount: number,
    public readonly matchCount: number,
  ) {
    super(commitMessage, vscode.TreeItemCollapsibleState.Collapsed);

    const commitShort = shortSha(commitHash);
    this.label = `${commitShort} - ${commitMessage}`;
    const format = ConfigService.getDescriptionFormat();
    const datePart = format.showDate ? `${formatDisplayDate(commitDate, format.dateFormat)} · ` : "";
    this.description = `${datePart}${plural(fileCount, "file")}, ${plural(matchCount, "match", "matches")}`;
    
    this.tooltip = new vscode.MarkdownString(
      `**${commitShort}** - ${commitMessage}\n\n${formatTooltipDateTime(commitDate)}\n\n${plural(fileCount, "file")} with ${plural(matchCount, "match", "matches")}`,
    );

    this.iconPath = new vscode.ThemeIcon("git-commit");
    this.contextValue = DiffSearchContextValues.COMMIT;
    this.id = `commit::${commitHash}`;

    // Auto-expand if few files
    if (fileCount <= 3) {
      this.collapsibleState = vscode.TreeItemCollapsibleState.Expanded;
    }
  }
}

/**
 * Tree item for pending changes group
 */
export class DiffSearchPendingItem extends vscode.TreeItem {
  constructor(
    public readonly fileCount: number,
    public readonly matchCount: number,
    public readonly repoName?: string,
  ) {
    super("Pending Changes", vscode.TreeItemCollapsibleState.Expanded);

    this.description = `${plural(fileCount, "file")}, ${plural(matchCount, "match", "matches")}`;
    this.tooltip = new vscode.MarkdownString(
      `Uncommitted changes (staged + unstaged)\n\n${plural(fileCount, "file")} with ${plural(matchCount, "match", "matches")}`,
    );
    this.iconPath = new vscode.ThemeIcon("git-branch");
    this.contextValue = DiffSearchContextValues.PENDING;
    this.id = `pending::${repoName ?? ""}`;
  }
}

/** An info line in place of results ("No matches found"). */
export class DiffSearchMessageItem extends vscode.TreeItem {
  constructor(label: string) {
    super(label);
    this.iconPath = new vscode.ThemeIcon("info");
  }
}

/**
 * Union type for all diff search tree items
 */
export type DiffSearchTreeItem =
  | DiffSearchFileItem
  | DiffSearchMatchItem
  | DiffSearchRepoItem
  | DiffSearchCommitItem
  | DiffSearchPendingItem
  | DiffSearchMessageItem;
