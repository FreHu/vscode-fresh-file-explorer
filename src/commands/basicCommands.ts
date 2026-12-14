import * as vscode from "vscode";
import * as fs from "fs";
import * as path from "path";

import { FreshFileItem, FreshFilesTreeItem } from "../fresh-files/freshFileTreeItems";
import { FreshFileProvider } from "../fresh-files/freshFileProvider";
import { BranchCompareProvider } from "../branch-compare/branchCompareProvider";
import { log, showInfo, showOutputChannel } from "../extension/logger";
import { expandItemRecursively } from "../utils/treeUtils";
import { createTimeWindowQuickPick } from "../utils/quickPick";
import { GROUPING_MODE_OPTIONS, GroupingMode } from "../fresh-files/groupingMode";
import { SortOrder } from "../types";
import { findRepoForAbsolutePath } from "../utils/pathUtils";
import { pickCurrentOption, refreshPendingForFiles, resolveCommandSelection, runQuickPickPromise } from "./commandUtils";
import { execGitWithArgs } from "../git/gitOperations";
import { ConfigService } from "../config/configService";
import { normalizePath } from "../utils";
import { nearestExistingPath } from "../utils/nearestExistingPath";
import { Commands } from "./commandConstants";
import { asNormalizedRepoPath } from "../pathTypes";

export function handleRefresh(freshFileProvider: FreshFileProvider): void {
  log("Refresh command triggered");
  // An explicit refresh is the opt-in that ends manual-scan dormancy.
  const armingFromDormant = freshFileProvider.isScanDormant;
  freshFileProvider.armScan();

  if (armingFromDormant) {
    // Activation already discovered the repos, so re-walking the workspace here
    // would also re-fire onReposReady and make branch compare reload every
    // comparison for nothing. refresh() falls back to a hard one if discovery
    // never actually completed.
    freshFileProvider.refresh();
    return;
  }
  freshFileProvider.hardRefresh();
}

export async function handleSetTimeWindow(freshFileProvider: FreshFileProvider): Promise<void> {
  log("Set time window command triggered");
  const originalTimeWindow = freshFileProvider.currentTimeWindow;
  const quickPick = createTimeWindowQuickPick(freshFileProvider.timeWindows, freshFileProvider.currentTimeWindow);

  // Moving through the list previews each window; dismissing restores the original.
  quickPick.onDidChangeActive(items => {
    const item = items[0];
    if (item && item.timeWindow !== freshFileProvider.currentTimeWindow) {
      freshFileProvider.setTimeWindow(item.timeWindow);
    }
  });

  const accepted = await runQuickPickPromise(quickPick, () => { /* the previewed window stays */ });
  if (!accepted) {
    freshFileProvider.setTimeWindow(originalTimeWindow);
  }
}

export async function handleSetGroupingMode(freshFileProvider: FreshFileProvider): Promise<boolean> {
  log("Set grouping mode command triggered");

  return pickCurrentOption<GroupingMode>({
    title: "Select Grouping Mode",
    placeholder: "Choose how to organize files in the tree",
    options: GROUPING_MODE_OPTIONS.map(option => ({
      label: `${option.icon} ${option.label}`,
      description: option.description,
      value: option.mode,
    })),
    getCurrent: () => freshFileProvider.groupingMode,
    onSelect: (mode) => freshFileProvider.setGroupingMode(mode),
  });
}

/** Group By submenu: menu entries can't carry arguments, so each mode has its own command. */
export const GROUP_BY_COMMANDS: Record<GroupingMode, string> = {
  "File Structure": Commands.GROUP_BY_FILE_STRUCTURE,
  "Flat List": Commands.GROUP_BY_FLAT_LIST,
  "Author": Commands.GROUP_BY_AUTHOR,
  "Commit Hash": Commands.GROUP_BY_COMMIT_HASH,
  "Moon Phase": Commands.GROUP_BY_MOON_PHASE,
};

/** From a repo row: that repo's override. From the view title (no item): the whole view. */
export function handleGroupBy(item: FreshFileItem | undefined, mode: GroupingMode, freshFileProvider: FreshFileProvider): void {
  if (item instanceof FreshFileItem) {
    freshFileProvider.setRepoGroupingMode(asNormalizedRepoPath(item.resourceUri.fsPath), mode);
  } else {
    freshFileProvider.setGroupingMode(mode);
  }
}

export async function handleSetSortOrder(freshFileProvider: FreshFileProvider, branchCompareProvider?: BranchCompareProvider): Promise<boolean> {
  log("Set sort order command triggered");

  return pickCurrentOption<SortOrder>({
    title: "Select Sort Order",
    placeholder: "Choose how to sort files within folders",
    options: [
      { label: "$(symbol-text) Name (A-Z)", description: "Sort alphabetically by filename", value: "name" },
      { label: "$(calendar) Date (Newest First)", description: "Sort by commit date, most recent first", value: "date" },
      { label: "$(person) Author (A-Z)", description: "Sort alphabetically by commit author", value: "author" },
    ],
    getCurrent: () => freshFileProvider.sortOrder,
    onSelect: (order) => {
      freshFileProvider.setSortOrder(order);
      branchCompareProvider?.rerender();
    },
  });
}

export function handleShowOutput(): void {
  showOutputChannel();
}

/** Open VS Code's Settings UI filtered to this extension's section. */
export function handleOpenSettings(): void {
  void vscode.commands.executeCommand("workbench.action.openSettings", "@ext:frehu.fresh-file-explorer");
}

export async function handleExpandAll(
  freshFileProvider: FreshFileProvider,
  treeView: vscode.TreeView<FreshFilesTreeItem>,
): Promise<void> {
  log("Expand all command triggered");
  const rootItems = await freshFileProvider.getChildren();
  for (const item of rootItems) {
    if (item instanceof FreshFileItem && item.isDirectory) {
      await expandItemRecursively(treeView, freshFileProvider, item);
    }
  }
}

export async function handleExpandSubtree(
  item: FreshFileItem,
  treeView: vscode.TreeView<FreshFilesTreeItem>,
  freshFileProvider: FreshFileProvider,
): Promise<void> {
  if (!item || !item.isDirectory) {
    return;
  }
  log(`Expand subtree command triggered for: ${item.resourceUri.fsPath}`);
  try {
    await expandItemRecursively(treeView, freshFileProvider, item);
  } catch (error) {
    log(`Expand subtree encountered an error: ${error}`, "warn");
  }
}

export async function handleRevealInExplorer(item: FreshFileItem, selectedItems?: FreshFileItem[]): Promise<void> {
  const target = item || selectedItems?.[0];
  if (target && target.resourceUri) {
    const uri = await revealableUri(target.resourceUri);
    log(`Revealing in explorer: ${uri.fsPath}`);
    await vscode.commands.executeCommand("revealInExplorer", uri);
  }
}

/** A deleted file's URI becomes its nearest existing folder: revealing a missing path does nothing. */
async function revealableUri(uri: vscode.Uri): Promise<vscode.Uri> {
  const exists = (p: string) => fs.promises.access(p).then(() => true, () => false);
  const nearest = await nearestExistingPath(uri.fsPath, exists);
  if (!nearest || nearest === uri.fsPath) { return uri; }
  const name = path.basename(uri.fsPath);
  showInfo(nearest === path.dirname(uri.fsPath)
    ? `${name} no longer exists, so the folder it was in is shown.`
    : `${name} and its folder no longer exist, so the nearest folder that does is shown.`);
  return vscode.Uri.file(nearest);
}

// Only needs a resourceUri, so it stays type-agnostic about the tree item —
// works across fresh files, pinned items, and branch compare (whose items are
// not FreshFileItem but do expose resourceUri).
export async function handleRevealFileInOS(
  item: vscode.TreeItem | undefined,
  selectedItems?: vscode.TreeItem[],
  treeViews?: ReadonlyArray<Pick<vscode.TreeView<vscode.TreeItem>, "selection">>,
): Promise<void> {
  // Keybinding path: item and selectedItems are undefined — fall back to the
  // focused tree view's current selection.
  let target = item || selectedItems?.[0];
  if (!target) {
    for (const tv of treeViews ?? []) {
      const sel = tv.selection.filter((i) => !!i.resourceUri);
      if (sel.length > 0) {
        target = sel[0];
        break;
      }
    }
  }
  if (target?.resourceUri) {
    const uri = await revealableUri(target.resourceUri);
    log(`Revealing in OS file explorer: ${uri.fsPath}`);
    await vscode.commands.executeCommand("revealFileInOS", uri);
  }
}

/**
 * Open files with the OS's default app for their type, like a double-click in the
 * OS file manager. Called with a Uri (Explorer, editor tab) or a tree item; with
 * neither (keybinding, palette), uses the focused tree's selection, then the active editor.
 */
export async function handleOpenInDefaultApp(
  arg: vscode.Uri | vscode.TreeItem | undefined,
  selected: ReadonlyArray<vscode.Uri | vscode.TreeItem> | undefined,
  treeViews: ReadonlyArray<Pick<vscode.TreeView<vscode.TreeItem>, "selection">>,
): Promise<void> {
  const toUri = (x: vscode.Uri | vscode.TreeItem) => x instanceof vscode.Uri ? x : x.resourceUri;
  let uris = (selected?.length ? selected : arg ? [arg] : []).map(toUri);
  if (uris.length === 0) {
    uris = treeViews.map(tv => tv.selection.map(i => i.resourceUri)).find(sel => sel.some(u => u)) ?? [];
  }
  if (uris.length === 0) {
    uris = [vscode.window.activeTextEditor?.document.uri];
  }
  for (const uri of uris) {
    if (uri?.scheme !== "file") { continue; }
    if (!fs.existsSync(uri.fsPath)) {
      void vscode.window.showWarningMessage(`${path.basename(uri.fsPath)} no longer exists.`);
      continue;
    }
    log(`Opening in the default app: ${uri.fsPath}`);
    await vscode.env.openExternal(uri);
  }
}

export async function handleOpenFile(
  item: FreshFileItem,
  selectedItems?: FreshFileItem[],
  options?: { preserveFocus?: boolean },
): Promise<void> {
  const items = resolveCommandSelection(item, selectedItems);
  const preserveFocus = options?.preserveFocus ?? false;
  for (const fileItem of items.filter(isPossibleToOpen)) {
    await vscode.commands.executeCommand("vscode.open", fileItem.resourceUri, {
      preserveFocus,
      preview: preserveFocus,
    });
  }
}

/**
 * Set the Fresh Files left-click open mode: `true` opens diffs, `false` opens
 * files. The two view-title buttons each call this with a fixed value (only the
 * button for the *other* mode is visible), so the icon alternates by state.
 */
export function handleSetOpenMode(freshFileProvider: FreshFileProvider, value: boolean): void {
  freshFileProvider.setOpenMode(value);
}

export async function handleOpenToSide(item: FreshFileItem, selectedItems?: FreshFileItem[]): Promise<void> {
  const items = resolveCommandSelection(item, selectedItems);
  for (const fileItem of items.filter(isPossibleToOpen)) {
    await vscode.commands.executeCommand("vscode.open", fileItem.resourceUri, vscode.ViewColumn.Beside);
  }
}

export function isPossibleToOpen(item: FreshFileItem) {
  return item && item.resourceUri && !item.isDirectory;
}

/**
 * Asks git whether a file has uncommitted changes (staged, unstaged, untracked, or deleted).
 * Returns undefined when git can't answer, e.g. the file isn't in a repository.
 */
async function hasUncommittedChanges(filePath: string): Promise<boolean | undefined> {
  const exists = (p: string) => fs.promises.access(p).then(() => true, () => false);
  // A deleted file's folder may be gone too: run git from the nearest folder that exists.
  const cwd = await nearestExistingPath(path.dirname(filePath), exists);
  if (!cwd) { return undefined; }
  try {
    const out = await execGitWithArgs(
      ["status", "--porcelain=v1", "--untracked-files=all", "--", filePath],
      cwd,
      { timeout: ConfigService.getGitTimeoutMs() },
    );
    return out.trim().length > 0;
  } catch {
    return undefined;
  }
}

/**
 * Shows a file in the Source Control view: focuses the view and opens the file, which the
 * view's auto-reveal (`scm.autoReveal`) then selects. A file without changes isn't in that
 * view, so it only says so instead of switching views.
 */
export async function handleRevealInSourceControl(
  arg?: FreshFileItem | vscode.Uri,
  selectedItems?: FreshFileItem[],
): Promise<void> {
  const targetUri = arg instanceof vscode.Uri
    ? arg
    : (arg ?? selectedItems?.[0])?.resourceUri;
  if (!targetUri) {
    return;
  }
  const name = path.basename(targetUri.fsPath);
  const changed = await hasUncommittedChanges(targetUri.fsPath);
  if (changed === false) {
    showInfo(`${name} has no uncommitted changes, so it isn't in the Source Control view.`);
    return;
  }
  log(`Revealing in source control: ${targetUri.fsPath}${changed === undefined ? " (git couldn't tell whether it changed)" : ""}`);
  await vscode.commands.executeCommand("workbench.view.scm");
  await vscode.commands.executeCommand("git.openFile", targetUri);
}

export async function handleDeleteFile(
  item: FreshFileItem,
  selectedItems: FreshFileItem[] | undefined,
  freshFileProvider: FreshFileProvider,
  treeView?: vscode.TreeView<FreshFilesTreeItem>,
): Promise<void> {
  // When triggered via keybinding, item and selectedItems are undefined.
  // Fall back to the tree view's current selection.
  const treeSelection = treeView?.selection.filter((i): i is FreshFileItem => i instanceof FreshFileItem);
  const allItems = resolveCommandSelection(item, selectedItems, treeSelection);
  // Only delete actual on-disk files — skip deleted files (they don't exist) and directories
  const targets = allItems.filter(i => i && i.resourceUri && !i.isDeleted && !i.isDirectory);

  if (targets.length === 0) {
    return;
  }

  const fileNames = targets.map(i => path.basename(i.resourceUri.fsPath));

  const message =
    targets.length === 1
      ? `Are you sure you want to delete this file?`
      : `Are you sure you want to delete ${targets.length} files?`;

  const fileList = fileNames.map(name => `  • ${name}`).join("\n");
  const detail = `${fileList}\n\nThe file(s) will be moved to the trash.`;

  const confirm = await vscode.window.showWarningMessage(
    message,
    { modal: true, detail },
    "Delete",
  );

  if (confirm !== "Delete") {
    return;
  }

  const errors: string[] = [];
  let successCount = 0;

  for (const fileItem of targets) {
    try {
      log(`Deleting file: ${fileItem.resourceUri.fsPath}`);
      await vscode.workspace.fs.delete(fileItem.resourceUri, { useTrash: true });
      successCount++;
    } catch (error) {
      const fileName = path.basename(fileItem.resourceUri.fsPath);
      log(`Failed to delete ${fileName}: ${error}`, "error");
      errors.push(fileName);
    }
  }

  if (errors.length > 0) {
    vscode.window.showErrorMessage(`Failed to delete: ${errors.join(", ")}`);
  }
  if (successCount > 0) {
    void refreshPendingForFiles(freshFileProvider, targets.map(i => i.resourceUri.fsPath));
  }
}

export async function handleRenameFile(
  item: FreshFileItem,
  _selectedItems: FreshFileItem[] | undefined,
  freshFileProvider: FreshFileProvider,
  treeView?: vscode.TreeView<FreshFilesTreeItem>,
): Promise<void> {
  // Keybinding case: item is undefined, fall back to tree selection
  const treeSelection = treeView?.selection.filter((i): i is FreshFileItem => i instanceof FreshFileItem);
  const target = item ?? treeSelection?.[0];

  if (!target?.resourceUri || target.isDeleted) {
    return;
  }

  const oldPath = target.resourceUri.fsPath;
  const oldName = path.basename(oldPath);
  const parentDir = path.dirname(oldPath);

  // Pre-select name without extension for files, full name for folders
  const dotIndex = oldName.lastIndexOf(".");
  const selectionEnd = !target.isDirectory && dotIndex > 0 ? dotIndex : oldName.length;

  const newName = await vscode.window.showInputBox({
    prompt: "Enter new name",
    value: oldName,
    valueSelection: [0, selectionEnd],
    validateInput: (value) => {
      if (!value || value.trim().length === 0) {
        return "Name cannot be empty";
      }
      if (value.includes("/") || value.includes("\\")) {
        return "Name cannot contain path separators";
      }
      if (value === oldName) {
        return "Name is unchanged";
      }
      return undefined;
    },
  });

  if (!newName) {
    return;
  }

  const newPath = path.join(parentDir, newName);

  try {
    const repoResult = findRepoForAbsolutePath(freshFileProvider.workspaceFolders, oldPath);

    if (ConfigService.getAutoStageRename() && repoResult) {
      // git mv: paths relative to repo root
      const repoRoot = repoResult.repoFullPath;
      const oldRelative = normalizePath(oldPath).substring(normalizePath(repoRoot).length + 1);
      const newRelative = normalizePath(newPath).substring(normalizePath(repoRoot).length + 1);
      await execGitWithArgs(["mv", oldRelative, newRelative], repoRoot);
    } else {
      // Plain filesystem rename
      const oldUri = vscode.Uri.file(oldPath);
      const newUri = vscode.Uri.file(newPath);
      await vscode.workspace.fs.rename(oldUri, newUri, { overwrite: false });
    }

    log(`Renamed: ${oldName} → ${newName}`);
    void refreshPendingForFiles(freshFileProvider, [oldPath, newPath]);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log(`Rename failed: ${message}`, "error");
    vscode.window.showErrorMessage(`Failed to rename: ${message}`);
  }
}

export async function handleToggleHeatmap(freshFileProvider: FreshFileProvider): Promise<void> {
  const newValue = !ConfigService.isHeatmapEnabled();

  await ConfigService.setHeatmapEnabled(newValue);

  log(`Heatmap ${newValue ? "enabled" : "disabled"}`);

  if (newValue && !freshFileProvider.isDataLoaded) {
    // The colors come from the scan, so enabling this with no data loaded would do
    // nothing visible at all. Unlike the decoration provider's own polling, this is
    // a user action — load, and let the load's completion refresh the decorations.
    void freshFileProvider.ensureDataLoaded();
  }

  // Notify the heatmap provider to refresh decorations
  freshFileProvider.heatmapProvider?.fireDidChange();
}
