import * as vscode from "vscode";

import { ChangedFile, changeDate, sumLineChanges } from "./branchCompareData";
import { DescriptionFormat, SortOrder } from "../types";
import { GroupingMode } from "../fresh-files/groupingMode";
import { getMoonPhase, MOON_PHASE_ORDER, type MoonPhase } from "../fresh-files/moonPhase";
import { formatRelativeDate, formatCommitTooltip, formatCommitGroupHeader, formatGroupDescription, formatTooltipLineChanges } from "../utils/formatUtils";
import { deferCommitTooltip } from "../utils/lazyCommitTooltip";
import { BranchCompareContextValues, PENDING_GROUP_KEY } from "./branchCompareConstants";
import { collapseEpochSuffix } from "./branchCompareTreeItems";
import { plural } from "../utils/plural";

/**
 * Tree item for a group header in the Branch Compare view.
 */
export class BranchCompareGroupItem extends vscode.TreeItem {
  readonly kind = "group" as const;
  readonly isDirectory = true;
  constructor(
    /** Stable identifier of the group within its comparison (e.g. author name, commit hash). */
    public readonly groupKey: string,
    /** Repo this group belongs to. */
    public readonly repoFullPath: string,
    /** The comparison this group belongs to — used to look up the baseline target ref. */
    public readonly comparisonId: string,
    /** Group items so the tree provider can hand back the right list. */
    public readonly files: ChangedFile[],
    label: string,
    description: string,
    tooltip: string,
    icon: string,
    /** Precomputed by the builder — pending / commit / generic group (see {@link buildGroupedItems}). */
    contextValue: string,
    /** Section's collapse epoch: above 0 renders collapsed under a fresh id. */
    collapseEpoch = 0,
  ) {
    super(
      label,
      collapseEpoch === 0 ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed,
    );
    // Distinct id prefix per comparison so VS Code's tree-state cache doesn't
    // fold groups across different comparisons that happen to share a label.
    this.id = `branchCompare:group:${comparisonId}:${groupKey}${collapseEpochSuffix(collapseEpoch)}`;
    this.description = description;
    this.tooltip = tooltip;
    this.iconPath = new vscode.ThemeIcon(icon);
    this.contextValue = contextValue;
  }
}

/**
 * Group key extractor for non-File-Structure modes. Returns the group label
 * a file should land under, plus an icon hint for the eventual header.
 */
function groupKeyFor(file: ChangedFile, mode: GroupingMode): { key: string; label: string; icon: string } {
  if (file.isPending || !file.commit) {
    // Any non-File-Structure mode buckets uncommitted / unattributed entries
    // together — none of the grouping keys (author/hash/date) are defined for
    // them.
    return { key: PENDING_GROUP_KEY, label: PENDING_GROUP_KEY, icon: "edit" };
  }

  switch (mode) {
    case "Author":
      return { key: file.commit.author, label: file.commit.author, icon: "person" };
    case "Commit Hash":
      return { key: file.commit.hash, label: file.commit.hash, icon: "git-commit" };
    case "Moon Phase": {
      const phase = getMoonPhase(file.commit.date);
      const label = `${phase.emoji} ${phase.name}`;
      return { key: phase.name, label, icon: "circle-filled" };
    }
    case "File Structure":
    case "Flat List":
      // Not called for these: they don't group by key.
      return { key: "", label: "", icon: "folder" };
  }
}

/**
 * Group changed files by the chosen mode and return ready-to-render group
 * items. Sorted so the most-recently-active group appears first (most
 * recent commit date in that group).
 *
 * Pure-ish — only side effect is constructing TreeItem instances, which the
 * provider hands back from `getChildren`.
 */
export function buildGroupedItems(
  comparisonId: string,
  repoFullPath: string,
  files: ChangedFile[],
  mode: GroupingMode,
  sortOrder: SortOrder,
  descriptionFormat: Pick<DescriptionFormat, "showAuthor" | "showDate" | "showCommitMessage" | "dateFormat">,
  collapseEpoch = 0,
): BranchCompareGroupItem[] {
  if (mode === "File Structure" || mode === "Flat List") {
    return [];
  }

  const groups = new Map<string, { files: ChangedFile[]; label: string; icon: string; mostRecent: Date }>();
  for (const file of files) {
    const { key, label, icon } = groupKeyFor(file, mode);
    const date = file.commit?.date ?? new Date(0);
    const existing = groups.get(key);
    if (existing) {
      existing.files.push(file);
      if (date > existing.mostRecent) { existing.mostRecent = date; }
    } else {
      groups.set(key, { files: [file], label, icon, mostRecent: date });
    }
  }

  // Same group order as Fresh Files: Pending on top, Moon Phase by the lunar
  // cycle, Author alphabetical unless sorting by date, commits newest first.
  const phaseIndex = (key: string) => MOON_PHASE_ORDER.indexOf(key as MoonPhase);
  const sorted = [...groups.entries()].sort((a, b) => {
    if (a[0] === PENDING_GROUP_KEY) { return -1; }
    if (b[0] === PENDING_GROUP_KEY) { return 1; }
    if (mode === "Moon Phase") { return phaseIndex(a[0]) - phaseIndex(b[0]); }
    if (mode === "Author" && sortOrder !== "date") { return a[0].localeCompare(b[0]); }
    return b[1].mostRecent.getTime() - a[1].mostRecent.getTime();
  });

  const items: BranchCompareGroupItem[] = [];
  for (const [key, group] of sorted) {
    const fileCount = group.files.length;
    let label = group.label;
    let description: string;
    let tooltip = "";
    let commitTooltip: Parameters<typeof formatCommitTooltip>[0] | undefined;

    if (mode === "Commit Hash") {
      // Commit hash groups carry rich metadata when the first file's commit
      // is known. Pending bucket falls back to a count-only description.
      const firstCommit = group.files.find(f => f.commit)?.commit;
      const lines = sumLineChanges(group.files);
      if (firstCommit) {
        // The file rows carry only name + status; the header carries the rest.
        ({ label, description } = formatCommitGroupHeader({ fileCount, linesAdded: lines?.added, linesDeleted: lines?.deleted, ...firstCommit }, descriptionFormat));
        commitTooltip = {
          hash: firstCommit.hash,
          author: firstCommit.author,
          date: firstCommit.date,
          fileCount,
          lineChanges: formatTooltipLineChanges(lines?.added, lines?.deleted),
          aiCoAuthored: firstCommit.aiCoAuthored,
          aiTools: firstCommit.aiTools,
          message: firstCommit.message,
        };
      } else {
        description = formatGroupDescription(fileCount, lines?.added, lines?.deleted);
        tooltip = `Pending changes\n${plural(fileCount, "file")}`;
      }
    } else {
      description = `(${fileCount})`;
      const dateLabel = group.mostRecent.getTime() > 0
        ? `\nMost recent: ${formatRelativeDate(group.mostRecent)}`
        : "";
      tooltip = `${group.label}\n${plural(fileCount, "file")}${dateLabel}`;
    }

    // Pending bucket carries working-tree actions; a real commit-hash group
    // carries "open commit"
    const contextValue = key === PENDING_GROUP_KEY
      ? BranchCompareContextValues.GROUP_PENDING
      : mode === "Commit Hash"
        ? BranchCompareContextValues.GROUP_COMMIT
        : BranchCompareContextValues.GROUP;

    const item = new BranchCompareGroupItem(key, repoFullPath, comparisonId, group.files, label, description, tooltip, group.icon, contextValue, collapseEpoch);
    if (commitTooltip) { deferCommitTooltip(item, commitTooltip); }
    items.push(item);
  }

  return items;
}

/**
 * Sort a file list by the active sort order — mirrors Fresh Files'
 * `sortFilesList` so both trees order file rows identically. Basename is the tiebreaker.
 */
export function sortFilesForGrouping(files: ChangedFile[], sortOrder: SortOrder): ChangedFile[] {
  const basename = (p: string) => p.substring(p.lastIndexOf("/") + 1);
  return files.slice().sort((a, b) => {
    switch (sortOrder) {
      case "name":
        return basename(a.pathInRepo).localeCompare(basename(b.pathInRepo));
      case "author": {
        const cmp = (a.commit?.author ?? "").localeCompare(b.commit?.author ?? "");
        return cmp !== 0 ? cmp : basename(a.pathInRepo).localeCompare(basename(b.pathInRepo));
      }
      case "date":
      default: {
        const da = changeDate(a)?.getTime() ?? 0;
        const db = changeDate(b)?.getTime() ?? 0;
        return da !== db ? db - da : basename(a.pathInRepo).localeCompare(basename(b.pathInRepo));
      }
    }
  });
}
