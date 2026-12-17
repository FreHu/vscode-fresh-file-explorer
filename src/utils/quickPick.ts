import * as vscode from "vscode";
import { isPendingChangesMode, TimeWindow } from "../fresh-files/timeWindowUtils";
import { AuthorData, CommitDataWithFileCount, CommitHash, DEFAULT_DESCRIPTION_FORMAT, DescriptionFormat } from "../types";
import { ConfigService } from "../config/configService";
import { commitMetaParts, dotsDots } from "./formatUtils";
import { plural } from "./plural";

export interface CommitQuickPickItem extends vscode.QuickPickItem {
  hash: CommitHash;
}

export function buildCommitItems(
  commits: CommitDataWithFileCount[],
  excludedCommits: Set<CommitHash> = new Set(),
  format: Pick<DescriptionFormat, "showAuthor" | "showDate" | "dateFormat"> = DEFAULT_DESCRIPTION_FORMAT,
): CommitQuickPickItem[] {
  return commits.map(c => {
    const repoPart = c.repoName ? `[${c.repoName}] ` : "";
    const isPicked = !excludedCommits.has(c.hash);
    return {
      label: `$(git-commit) ${c.hash}`,
      description: repoPart + [plural(c.fileCount, "file"), ...commitMetaParts(c, format)].join(" • "),
      detail: dotsDots(c.message),
      picked: isPicked,
      hash: c.hash,
    };
  });
}

export function createCommitQuickPick(
  commits: CommitDataWithFileCount[],
  excludedCommits: Set<CommitHash> = new Set()
): vscode.QuickPick<CommitQuickPickItem> {
  const items = buildCommitItems(commits, excludedCommits, ConfigService.getDescriptionFormat());

  const quickPick = vscode.window.createQuickPick<CommitQuickPickItem>();
  quickPick.items = items;
  quickPick.selectedItems = items.filter(item => item.picked);
  quickPick.canSelectMany = true;
  quickPick.placeholder = "Select commits to show (uncheck to hide)";
  quickPick.title = "Filter by Commit";

  quickPick.onDidHide(() => {
    quickPick.dispose();
  });
  return quickPick;
}

export interface AuthorPickItem extends vscode.QuickPickItem {
  author: string;
}

export function buildAuthorItems(
  authors: AuthorData[],
  excludedAuthors: Set<string> = new Set(),
): AuthorPickItem[] {
  return authors.map(a => {
    const isPicked = !excludedAuthors.has(a.author);
    return {
      label: a.author,
      description: `${plural(a.fileCount, "file")}`,
      picked: isPicked,
      author: a.author,
    };
  });
}

export function createAuthorQuickPick(
  authors: AuthorData[],
  excludedAuthors: Set<string> = new Set()
): vscode.QuickPick<AuthorPickItem> {
  const items = buildAuthorItems(authors, excludedAuthors);

  const quickPick = vscode.window.createQuickPick<AuthorPickItem>();
  quickPick.items = items;
  quickPick.selectedItems = items.filter(item => item.picked);
  quickPick.canSelectMany = true;
  quickPick.placeholder = "Select authors to show (uncheck to hide)";
  quickPick.title = "Filter by Author";

  quickPick.onDidHide(() => {
    quickPick.dispose();
  });

  return quickPick;
}

export interface TimeWindowPickItem extends vscode.QuickPickItem {
  timeWindow: TimeWindow;
}

export function buildTimeWindowItems(
  timeWindows: TimeWindow[],
  currentTimeWindow: TimeWindow,
): TimeWindowPickItem[] {
  const isCurrent = (tw: TimeWindow) => {
    if (tw.type === "pending" && currentTimeWindow.type === "pending") {
      return true;
    }
    return tw.type === "historical" && currentTimeWindow.type === "historical" && tw.days === currentTimeWindow.days;
  };

  // Raw magnitude shown beside the friendly label (e.g. label "1 month" → "Last 30 days").
  // Sub-day windows render in hours since "Last 0.25 days" is meaningless.
  const historicalDescription = (days: number): string => {
    if (days < 1) {
      const hours = Math.round(days * 24);
      return `Last ${plural(hours, "hour")}`;
    }
    return `Last ${plural(days, "day")}`;
  };

  return timeWindows.map(tw => ({
    description: isCurrent(tw)
      ? "(current)"
      : isPendingChangesMode(tw)
        ? "Uncommitted changes"
        : historicalDescription(tw.days),
    picked: isCurrent(tw),
    timeWindow: tw,
    label: tw.label,
  }));
}

export function createTimeWindowQuickPick(
  timeWindows: TimeWindow[],
  currentTimeWindow: TimeWindow,
): vscode.QuickPick<TimeWindowPickItem> {
  const items = buildTimeWindowItems(timeWindows, currentTimeWindow);

  const quickPick = vscode.window.createQuickPick<TimeWindowPickItem>();
  quickPick.items = items;
  quickPick.canSelectMany = false;
  quickPick.placeholder = "Select time window for fresh files";

  const currentItem = items.find(i => i.description === "(current)");
  if (currentItem) {
    quickPick.activeItems = [currentItem];
  }

  return quickPick;
}

export type PathFormat = "absolute" | "relative" | "filename";

interface PathFormatPickItem extends vscode.QuickPickItem {
  value: PathFormat;
}

/**
 * Shows a quick pick asking the user which path format to copy.
 * Returns the chosen format, or undefined if dismissed.
 */
export async function showPathFormatQuickPick(placeHolder?: string)
  : Promise<PathFormat | undefined> {
  const choice = await vscode.window.showQuickPick<PathFormatPickItem>(
    [
      {
        label: "Filename",
        description: "e.g., file.ts",
        value: "filename",
      },
      {
        label: "Absolute path",
        description: "e.g., C:/workspace/project/src/file.ts",
        value: "absolute",
      },
      {
        label: "Relative path",
        description: "e.g., src/commands/file.ts",
        value: "relative",
      },
    ],
    { placeHolder: placeHolder ?? "Choose path format for clipboard" },
  );
  return choice?.value;
}
