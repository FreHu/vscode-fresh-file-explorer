import * as vscode from "vscode";
import * as path from "path";

import { FreshFileItem, FreshFilesTreeItem } from "./freshFileTreeItems";
import { findFileRow, findRow, TreeBuildContext } from "./treeStructureBuilder";
import { WorkspaceFolderInfo } from "../types";
import { asAbsolutePath, asNormalizedRepoPath, NormalizedRepoPath } from "../pathTypes";
import { GroupingMode } from "./groupingMode";
import { holdRedraws } from "./lazyLineCounts";
import { findWorkspaceFolderForPath, findRepoForFile } from "../utils/pathUtils";
import { normalizePath } from "../utils";
import { log } from "../extension/logger";

export interface ParentLookupContext {
  workspaceFolders: WorkspaceFolderInfo[];
  groupingModeFor(repo: NormalizedRepoPath): GroupingMode;
  openChangesMode: boolean;
  /** Cached repo root items from the last render — reveal/getParent must hand VS Code the registered instances. */
  repoItemCache: ReadonlyMap<string, FreshFileItem>;
  countFilesInDirectory(dirPath: string): number;
}

/** Finds the most specific repo that contains `fsPath`, and the path inside it. */
function locateInRepo(fsPath: string, workspaceFolders: WorkspaceFolderInfo[]) {
  const folder = findWorkspaceFolderForPath(asAbsolutePath(fsPath), workspaceFolders);
  return folder && findRepoForFile(folder, normalizePath(path.relative(folder.path, fsPath)));
}

/** `TreeDataProvider.getParent` logic — resolves a file/directory item's parent node. */
export function findParentItem(element: FreshFilesTreeItem, ctx: ParentLookupContext): FreshFilesTreeItem | undefined {
  if (!(element instanceof FreshFileItem)) {
    return undefined;
  }

  if (element.parentRow) { return element.parentRow; }

  // Repo root nodes are root-level items — they have no parent in our tree.
  if (element.id?.startsWith("repo:")) {
    return undefined;
  }

  const repoLocation = locateInRepo(element.resourceUri.fsPath, ctx.workspaceFolders);
  if (!repoLocation) {
    return undefined;
  }

  // filePathInRepo is the path from the repo root to this item (normalized).
  const filePathInRepo = repoLocation.filePathInRepo;
  const lastSlash = filePathInRepo.lastIndexOf("/");

  // In flat list mode all files are direct children of the repo root — no directory nodes exist.
  if (ctx.groupingModeFor(asNormalizedRepoPath(repoLocation.repoFullPath)) === "Flat List" || lastSlash === -1) {
    const repoFsPath = vscode.Uri.file(repoLocation.repoFullPath).fsPath;
    return ctx.repoItemCache.get(`repo:${repoFsPath}`);
  }

  // This item is nested inside a subdirectory — return the immediate parent directory.
  const parentPathInRepo = filePathInRepo.substring(0, lastSlash);
  const parentFullPath = path.join(repoLocation.repoFullPath, parentPathInRepo);
  const parentUri = vscode.Uri.file(parentFullPath);
  return FreshFileItem.forDirectory(
    parentUri,
    ctx.openChangesMode,
    ctx.countFilesInDirectory(parentUri.fsPath),
    false,
  );
}

export interface RevealContext {
  treeView: vscode.TreeView<FreshFilesTreeItem> | undefined;
  dataLoaded: boolean;
  groupingModeFor(repo: NormalizedRepoPath): GroupingMode;
  tree: TreeBuildContext;
  repoItemCache: ReadonlyMap<string, FreshFileItem>;
  childrenOf(item: FreshFileItem): Promise<FreshFilesTreeItem[]>;
}

/** Finds a file's row, with its id and parents, as the repo's grouping renders it; undefined when it isn't rendered. */
async function findRenderedRow(uri: vscode.Uri, repoFullPath: string, ctx: RevealContext): Promise<FreshFileItem | undefined> {
  const mode = ctx.groupingModeFor(asNormalizedRepoPath(repoFullPath));
  if (mode === "File Structure") { return findFileRow(uri, ctx.tree); }
  const repoItem = ctx.repoItemCache.get(`repo:${vscode.Uri.file(repoFullPath).fsPath}`);
  if (mode === "Flat List" || !repoItem) { return undefined; }
  for (const group of await ctx.childrenOf(repoItem)) {
    if (!(group instanceof FreshFileItem)) { continue; }
    const row = findRow(uri, await ctx.childrenOf(group));
    if (row) {
      group.parentRow = repoItem;
      (row.parentRow ?? row).parentRow = group;
      return row;
    }
  }
  return undefined;
}

/**
 * Reveal a specific file URI in the Fresh Files tree.
 *
 * Skips when the view isn't visible *and* the caller isn't asking for
 * focus — auto-reveal shouldn't pop the view open uninvited. Explicit
 * user invocations (focus=true) always reveal.
 *
 * Returns true if the reveal succeeded; false when the file isn't
 * currently in the tree (filtered out, outside time window, deleted, etc.)
 */
export function revealFileInTree(uri: vscode.Uri, focus: boolean, ctx: RevealContext): Promise<boolean> {
  return holdRedraws(() => revealFile(uri, focus, ctx));
}

async function revealFile(uri: vscode.Uri, focus: boolean, ctx: RevealContext): Promise<boolean> {
  if (!ctx.treeView || !ctx.dataLoaded) { return false; }
  if (!focus && !ctx.treeView.visible) { return false; }
  if (uri.scheme !== "file") { return false; }

  const normalizedPath = asAbsolutePath(normalizePath(uri.fsPath));
  const metadata = ctx.tree.freshFiles.get(normalizedPath);
  if (!metadata || metadata.isDeleted) { return false; }

  const repo = locateInRepo(uri.fsPath, ctx.tree.workspaceFolders);
  const item = (repo && await findRenderedRow(uri, repo.repoFullPath, ctx))
    ?? FreshFileItem.forFile(uri, ctx.tree.openChangesMode, metadata);
  try {
    await ctx.treeView.reveal(item, { select: true, focus, expand: true });
    return true;
  } catch (e) {
    log(`revealFileInTree: could not reveal ${uri.fsPath}: ${e}`, "warn");
    return false;
  }
}
