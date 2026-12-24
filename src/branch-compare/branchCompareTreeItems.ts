import * as vscode from "vscode";
import * as path from "path";

import { ChangedFile, ChangeStatus, FolderNode } from "./branchCompareData";
import { Commands } from "../commands/commandConstants";
import { AbsolutePath } from "../pathTypes";
import { BranchCompareContextValues, DEFAULT_FILE_ICON_STYLE, DiffMode, FileIconStyle } from "./branchCompareConstants";
import { changeTypeIcon } from "./changeTypeIcon";
import { formatLineChanges } from "../utils/formatUtils";
import { RepoKind, repoKindIcon, repoKindLabel } from "../git/repoKind";
import { plural } from "../utils/plural";

/** Single-letter status badge shown in the description column. */
function statusBadge(status: ChangeStatus): string {
  switch (status) {
    case "A": return "A";
    case "M": return "M";
    case "D": return "D";
    case "R": return "R";
    case "T": return "T";
    case "U": return "U";
  }
}

function statusTooltip(status: ChangeStatus, isPending: boolean): string {
  const verb = (() => {
    switch (status) {
      case "A": return "added";
      case "M": return "modified";
      case "D": return "deleted";
      case "R": return "renamed";
      case "T": return "type changed";
      case "U": return "untracked";
    }
  })();
  return isPending ? `${verb} (working tree)` : verb;
}

/**
 * VS Code has no API to collapse a node's descendants, and it pins
 * `collapsibleState` to an item id on first render. Collapsing a section
 * therefore re-issues its folders / groups under new ids, rendered collapsed.
 */
export function collapseEpochSuffix(collapseEpoch: number): string {
  return collapseEpoch > 0 ? `#c${collapseEpoch}` : "";
}

/**
 * Tree item representing a section in the Branch Compare view. One per
 * **active saved comparison** — multiple sections can share the same repo
 * (one per comparison id). The header label is the user-given comparison
 * name, falling back to `repoName · source..target`.
 */
export class RepoSectionItem extends vscode.TreeItem {
  readonly kind = "repoSection" as const;
  constructor(
    public readonly repoFullPath: AbsolutePath,
    public readonly repoName: string,
    public readonly targetRef: string,
    public readonly fileCount: number,
    expanded: boolean,
    /** Current HEAD branch name. Optional — undefined when git API hasn't reported it yet. */
    public readonly currentBranch?: string,
    /** Persisted comparison id (from SavedComparisonsService) — used by the provider to look up state. */
    public readonly comparisonId?: string,
    /** Total vs first-parent commit counts. Set when the cone fans out via merges — surfaces a tooltip hint. */
    mergeCone?: { total: number; firstParent: number },
    /** Diff mode of this comparison. `full` is surfaced so same-ref sections that differ only by mode stay distinguishable. */
    diffMode: DiffMode = "merge",
    /** True for auto-follow sections — distinct icon + contextValue (carries "Stop following"). */
    auto = false,
    /** Whether reviewed files are hidden for this comparison — surfaced as a tooltip hint. */
    hideReviewed = false,
    /** How many of `fileCount` are marked reviewed. Only surfaced when `hideReviewed` is on — otherwise the plain count is unambiguous. */
    reviewedCount = 0,
    /** Plain repo / linked worktree / submodule — picks the icon the Source Control view uses. */
    kind: RepoKind = "repo",
    /** Set when an `X~N` target reaches past the root commit: how many commits the diff covers instead. */
    availableCommits?: number,
  ) {
    // Always expandable — even an empty section renders a "No changes / Loading…"
    // message child, which is meaningful to show. More importantly, VS Code's
    // TreeView locks in collapsibleState on first render by item id; using
    // `None` while data is still loading would freeze the section closed even
    // after data arrives.
    super(
      repoName,
      expanded
        ? vscode.TreeItemCollapsibleState.Expanded
        : vscode.TreeItemCollapsibleState.Collapsed,
    );
    // Section id incorporates the comparison id when one is provided so VS
    // Code's TreeView treats multiple comparisons for the same repo as
    // distinct items.
    this.id = comparisonId
      ? `branchCompare:section:${comparisonId}`
      : `branchCompare:repo:${repoFullPath}`;
    // `full` is the non-default mode, so flag it in the description; that also
    // keeps two same-ref sections (one merge, one full) visually distinct.
    const modeSuffix = diffMode === "full" ? " · full" : "";
    // Hiding reviewed files makes the tree show fewer rows than `fileCount` - surface the reviewed count too
    const showReviewedCount = hideReviewed && reviewedCount > 0;
    const changes = plural(fileCount, "change");
    // Empty: the section's own message row says why, so the header doesn't repeat it.
    const changesText = fileCount === 0
      ? ""
      : showReviewedCount
        ? ` · ${changes}, ${reviewedCount} reviewed`
        : ` · ${changes}`;
    const shortHistory = availableCommits !== undefined
      ? ` · ⚠ only ${plural(availableCommits, "commit")}`
      : "";
    this.description = `${changesText}${modeSuffix}${shortHistory}`;
    const tooltipLines = [repoName];
    if (currentBranch) {
      tooltipLines.push(`Current branch: ${currentBranch}`);
    }
    tooltipLines.push(
      showReviewedCount
        ? `${plural(fileCount, "changed file")}, ${reviewedCount} reviewed`
        : `${plural(fileCount, "changed file")}`,
    );
    if (diffMode === "full") {
      tooltipLines.push("Full diff (against the target ref, not the merge-base)");
    }
    if (availableCommits !== undefined) {
      tooltipLines.push(`${targetRef} reaches past the first commit; showing all ${plural(availableCommits, "commit")}`);
    }
    if (mergeCone && mergeCone.total > mergeCone.firstParent) {
      const broughtIn = mergeCone.total - mergeCone.firstParent;
      tooltipLines.push(
        `${plural(mergeCone.firstParent, "commit")} on this line, ${broughtIn} brought in via merges`,
      );
    }
    if (auto) {
      tooltipLines.push("Auto-following this branch — diff updates live");
    }
    if (hideReviewed) {
      tooltipLines.push("Hiding reviewed files");
    }
    const kindLabel = repoKindLabel(kind);
    if (kindLabel) {
      tooltipLines.push(kindLabel);
    }
    this.tooltip = tooltipLines.join("\n");
    // Auto-follow sections get the "eye" (watching) icon and a distinct
    // contextValue so the "Stop following" action can target only them.
    this.iconPath = new vscode.ThemeIcon(auto ? "eye" : repoKindIcon(kind));
    this.contextValue = auto
      ? BranchCompareContextValues.AUTO_REPO_SECTION
      : BranchCompareContextValues.REPO_SECTION;
  }
}

/** Folder node inside a repo section. */
export class BranchCompareFolderItem extends vscode.TreeItem {
  readonly kind = "folder" as const;
  /** Mirrors `FreshFileItem.isDirectory` so commands that branch on this property work uniformly. */
  readonly isDirectory = true;
  constructor(
    public readonly repoFullPath: AbsolutePath,
    public readonly node: FolderNode,
    public readonly fileCount: number,
    /** The comparison this folder belongs to — needed to route commands to the right baseline when multiple comparisons exist in the same repo. */
    public readonly comparisonId: string,
    /** True when every file under this folder is marked reviewed */
    reviewed = false,
    /** Section's collapse epoch (see `collapseSection`): above 0 renders collapsed under a fresh id. */
    collapseEpoch = 0,
  ) {
    const expanded = collapseEpoch === 0;
    const folderUri = vscode.Uri.file(path.join(repoFullPath, node.pathInRepo));
    super(
      folderUri,
      expanded
        ? vscode.TreeItemCollapsibleState.Expanded
        : vscode.TreeItemCollapsibleState.Collapsed,
    );
    // Scope the id to the comparison so VS Code's TreeView tracks expansion
    // state separately when the same repo path appears under multiple
    // comparisons.
    this.id = `branchCompare:folder:${comparisonId}:${node.pathInRepo}${collapseEpochSuffix(collapseEpoch)}`;
    this.label = node.name;
    if (fileCount > 0) {
      this.description = `(${fileCount})`;
    }
    this.contextValue = BranchCompareContextValues.FOLDER;
    this.resourceUri = folderUri;
    this.checkboxState = reviewed
      ? vscode.TreeItemCheckboxState.Checked
      : vscode.TreeItemCheckboxState.Unchecked;
  }
}

/** File node — clicking opens the diff (vs baseline). */
export class BranchCompareFileItem extends vscode.TreeItem {
  readonly kind = "file" as const;
  /** Mirrors `FreshFileItem.isDirectory` so commands that branch on this property work uniformly. */
  readonly isDirectory = false;
  constructor(
    public readonly file: ChangedFile,
    /** The "source" side of the comparison — `"HEAD"` means working tree, anything else is a specific ref's content. */
    public readonly sourceRef: string,
    public readonly targetRef: string,
    /** The comparison this file belongs to — needed so the same path under two comparisons stays distinguishable. */
    public readonly comparisonId: string,
    /** Diff mode of the owning comparison — decides whether the open path diffs vs the merge-base or the target ref. */
    public readonly diffMode: DiffMode = "merge",
    /** Left-click mode: `true` opens the diff, `false` opens the working-tree file. */
    openChangesMode: boolean = true,
    /** Whether this file is marked reviewed for this comparison — drives the checkbox. */
    reviewed = false,
    /** `changeType` swaps the theme's file icon for one per change kind. */
    iconStyle: FileIconStyle = DEFAULT_FILE_ICON_STYLE,
    /** Files nested under this one, as rows (see fileNesting.ts). */
    public readonly nested: BranchCompareFileItem[] = [],
    /** Section's collapse epoch (see `collapseSection`): above 0 renders nested files collapsed under a fresh id. */
    collapseEpoch = 0,
  ) {
    const uri = vscode.Uri.file(file.absolutePath);
    super(uri, nested.length === 0
      ? vscode.TreeItemCollapsibleState.None
      : collapseEpoch === 0
        ? vscode.TreeItemCollapsibleState.Expanded
        : vscode.TreeItemCollapsibleState.Collapsed);
    // Its own id with nested files: VS Code keeps an id's first collapsibleState, so a file
    // that gains its first nested file would stay a leaf.
    const nestSuffix = nested.length > 0 ? `#nest${collapseEpochSuffix(collapseEpoch)}` : "";
    // A file grouped by commit has a row under each commit that changed it.
    const touchSuffix = file.touch ? `@${file.touch}` : "";
    this.id = `branchCompare:file:${comparisonId}:${file.absolutePath}${touchSuffix}${nestSuffix}`;
    this.resourceUri = uri;
    this.checkboxState = reviewed
      ? vscode.TreeItemCheckboxState.Checked
      : vscode.TreeItemCheckboxState.Unchecked;

    // Skipped for pending entries (VS Code's native git decoration already
    // badges them) and when the change-type icon already says it.
    const badge = file.isPending || iconStyle === "changeType" ? "" : statusBadge(file.status);
    // Line deltas exist only for pending entries (tracked working-tree changes).
    const lineChanges = formatLineChanges(file.linesAdded, file.linesDeleted);
    // Leads the line counts; with none to lead (e.g. a pure rename) it would stand alone.
    const pendingMark = file.isPending && lineChanges ? "•" : "";
    this.description = `${file.generated ? "generated " : ""}${badge}${pendingMark}${lineChanges ? ` ${lineChanges}` : ""}`;
    this.tooltip = `${file.pathInRepo}\n${statusTooltip(file.status, file.isPending)}`
      + (lineChanges ? `\n${lineChanges}` : "")
      + (file.renameSource ? `\nfrom: ${file.renameSource}` : "")
      + `\nbaseline: ${targetRef}`;

    if (file.status === "D") {
      // Only the newest deletion can be restored: after an older one, the file came back.
      this.contextValue = file.superseded ? BranchCompareContextValues.FILE : BranchCompareContextValues.FILE_DELETED;
      this.iconPath = new vscode.ThemeIcon("trash", new vscode.ThemeColor("errorForeground"));
      // Deleted file: clicking opens the baseline content (read-only).
      this.command = {
        command: Commands.BRANCH_COMPARE_OPEN,
        title: "Open Baseline",
        arguments: [this],
      };
    } else {
      this.contextValue = BranchCompareContextValues.FILE;
      // Open mode decides the click target: the diff vs baseline, or the file.
      this.command = openChangesMode
        ? { command: Commands.BRANCH_COMPARE_OPEN, title: "Open Changes", arguments: [this] }
        : { command: Commands.BRANCH_COMPARE_OPEN_FILE, title: "Open File", arguments: [this] };
    }

    if (iconStyle === "changeType") {
      const { icon, color } = changeTypeIcon(file.status);
      this.iconPath = new vscode.ThemeIcon(icon, new vscode.ThemeColor(color));
    } else if (nested.length > 0 && file.status !== "D") {
      // VS Code draws an expandable row as a folder unless its icon says it's a file.
      this.iconPath = vscode.ThemeIcon.File;
    }
  }
}

/** Lightweight informational row, e.g. when a repo has zero changes. */
export class BranchCompareMessageItem extends vscode.TreeItem {
  readonly kind = "message" as const;
  constructor(message: string, icon?: string, tooltip?: string) {
    super(message, vscode.TreeItemCollapsibleState.None);
    this.contextValue = BranchCompareContextValues.MESSAGE;
    this.tooltip = tooltip;
    if (icon) {
      this.iconPath = new vscode.ThemeIcon(icon);
    }
  }
}

// Group items live in a separate file (branchCompareGroupingBuilder.ts) but
// participate in the same tree. We declare them here as a structural slot so
// the provider's `BranchCompareTreeItem` union covers them without forcing a
// circular import.
export interface BranchCompareGroupItemLike extends vscode.TreeItem {
  readonly kind: "group";
}

/** Same structural slot for the agent media rows (agentMediaTreeItems.ts imports from here). */
export interface AgentMediaItemLike extends vscode.TreeItem {
  readonly kind: "agentMediaGroup" | "agentMediaFile" | "agentMediaMore";
}

export type BranchCompareTreeItem =
  | RepoSectionItem
  | BranchCompareFolderItem
  | BranchCompareFileItem
  | BranchCompareMessageItem
  | BranchCompareGroupItemLike
  | AgentMediaItemLike;
