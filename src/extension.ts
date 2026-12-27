import * as vscode from "vscode";

import { initializeLogger, log } from "./extension/logger";
import { FreshFileItem, FreshFilesTreeItem, OutlineHeadingItem, NoteTreeItem } from "./fresh-files/freshFileTreeItems";
import { handleClearFilters, handleFilterAiAuthored, handleFilterByAuthor, handleFilterByCommit } from "./commands/filterCommands";
import {
  handleDeleteFile,
  handleRenameFile,
  handleExpandAll,
  handleExpandSubtree,
  handleOpenFile,
  handleOpenToSide,
  handleRefresh,
  handleRevealInExplorer,
  handleRevealFileInOS,
  handleOpenInDefaultApp,
  handleRevealInSourceControl,
  handleSetTimeWindow,
  handleSetGroupingMode,
  handleGroupBy,
  GROUP_BY_COMMANDS,
  handleSetSortOrder,
  handleOpenSettings,
  handleShowOutput,
  handleSetOpenMode,
  handleToggleHeatmap,
} from "./commands/basicCommands";
import { handleCopyContents } from "./commands/copyContentsCommand";
import { handleExhume, handleResurrect } from "./commands/deletedFileCommands";
import { FreshFileProvider } from "./fresh-files/freshFileProvider";
import { setupGitExtensionListener } from "./git/gitExecutionListener";
import { WorktreeWatcher } from "./git/worktreeWatcher";
import { UnopenedRepoWatcher } from "./git/unopenedRepoWatcher";
import { handleDiscardChanges } from "./commands/discardChangesCommand";
import { handleCreateFileNextTo, handleCreateFileInside } from "./commands/fileCreationCommand";
import { handleOpenChanges } from "./commands/openChangesCommand";
import { handleOpenCommit, handleOpenCommitGroup, handleOpenPendingGroup, openCommitByHash } from "./commands/openCommitCommand";
import { handleSearchInFreshFiles, handlesearchInFoundFiles, handleOpenAllFoundFiles, handleCopyPathsFromSearchResults } from "./commands/searchCommand";
import { handleQuickPickFile } from "./commands/quickPickCommand";
import { showBlameHeatmapPicker } from "./commands/heatmapQuickPickCommand";
import { handlePinFile, handleUnpinFile } from "./commands/pinCommands";
import { handleAddNote, handleEditNote, handleDeleteNote, handleClearAllPinned, handleClearCompleted } from "./commands/noteCommands";
import { handleViewOptions } from "./commands/viewOptionsCommand";
import { handleCopyAbsolutePath, handleCopyRelativePath, handleCopyFilename, handleCopySubtreeStructure } from "./commands/copyPathCommands";
import { handleCopyFile, handleCutFile, handlePasteFile } from "./commands/copyPasteCommands";
import { handleCopyRemoteUrl } from "./commands/copyRemoteUrlCommand";
import { handleCompareSelected, CompareContentProvider } from "./commands/compareFilesCommand";
import { CommitMessageContentProvider } from "./commands/commitMessageDocument";
import { registerCodeTelescopeFinder, openFreshFilesTelescope } from "./code-telescope/codeTelescopeIntegration";
import { handleSetRepoPathspec, handleScopeToFolder, handleClearFolderScope } from "./commands/pathspecCommand";
import { findRepoForAbsolutePath } from "./utils/pathUtils";
import { normalizePath } from "./utils";
import { NormalizedRepoPath, asAbsolutePath } from "./pathTypes";
import { Commands } from "./commands/commandConstants";
import { GROUPING_MODE_OPTIONS } from "./fresh-files/groupingMode";
import { ConfigKeys } from "./config/configKeyConstants";
import { createFreshFilesDragAndDropController, createPinnedDragAndDropController } from "./commands/dragDropController";
import { HeatmapDecorationProvider } from "./heatmap/heatmapDecorationProvider";
import { BlameHeatmapController } from "./heatmap/blameHeatmapController";
import { FreshFilesStatusBar } from "./fresh-files/freshFilesStatusBar";
import { DiffSearchResultProvider } from "./diff-search/diffSearchResultProvider";
import { DiffSearchTreeItem } from "./diff-search/diffSearchTreeItems";
import { DiffSearchPanel } from "./diff-search/diffSearchPanel";
import { handleOpenDiffMatch, handleClearDiffSearch, handleGitPickaxe, handleCopyDiffCommitSha, handleCopyDiffMatchLine, handleCopyDiffPath, handleDiffSearchExpandAll } from "./commands/diffSearchCommand";
import { handleGitLogL, handlegitLogFile } from "./commands/gitLogLCommand";
import { GitLogLContentProvider } from "./logL/gitLogLPanel";
import { ContextManager } from "./extension/contextManager";
import { WorkspaceStateManager } from "./extension/workspaceStateManager";
import { PerfBenchmarkPanel } from "./benchmark/perfBenchmarkPanel";
import { StonksPanel } from "./stonks/stonksPanel";
import { PinnedItemsProvider } from "./fresh-files/pinnedItemsProvider";
import { ConfigService } from "./config/configService";
import { setCoreSettings } from "./config/coreSettings";
import { checkForUpdate } from "./extension/updateNotifier";
import { BaselineService } from "./baseline/baselineService";
import { SavedComparisonsService } from "./branch-compare/savedComparisonsService";
import { BranchCompareProvider } from "./branch-compare/branchCompareProvider";
import { AgentMediaService } from "./agent-sessions/agentMediaService";
import { AgentMediaHub } from "./agent-sessions/agentMediaHub";
import { FRESH_FILES_MEDIA_PREFIX, FreshFilesAgentMedia } from "./fresh-files/freshFilesAgentMedia";
import * as path from "path";
import { BranchCompareGroupItem } from "./branch-compare/branchCompareGroupingBuilder";
import { BranchCompareSettingsPanel } from "./branch-compare/branchCompareSettingsPanel";
import { explorerFileNesting } from "./fresh-files/explorerFileNesting";
import { BranchCompareFileItem, BranchCompareFolderItem, RepoSectionItem } from "./branch-compare/branchCompareTreeItems";
import { DiffSearchCommitItem, DiffSearchFileItem, DiffSearchMatchItem, DiffSearchRepoItem } from "./diff-search/diffSearchTreeItems";
import { collectFilesIn } from "./branch-compare/branchCompareData";
import {
  handleBranchCompareOpen,
  handleBranchCompareOpenFile,
  handleBranchCompareOpenToSide,
  handleBranchCompareOpenAtBaseline,
  handleBranchCompareRefresh,
  handleShowBranchCompareTree,
  handleBranchCompareFocusSourceControl,
  handleBranchCompareOpenCommit,
  handleBranchCompareOpenPendingChanges,
  handleBranchCompareRefreshRepo,
  handleBranchCompareCollapseSection,
  handleSetBaseline,
  handleClearBaseline,
  handleBranchCompareOpenAll,
  handleBranchCompareRestoreFromBaseline,
  handleBranchCompareCopySubtreeStructure,
  handleBranchCompareRevealInFreshFiles,
  handleBranchCompareToggleActive,
  handleBranchCompareSwapSides,
  handleBranchCompareToggleHideReviewed,
  handleBranchCompareSetGroupingMode,
  BRANCH_COMPARE_GROUP_BY_COMMANDS,
  handleBranchCompareDismissAutoFollow,
  handleBranchCompareOpenDifftool,
  handleBranchCompareOpenDirDifftool,
} from "./branch-compare/branchCompareCommands";
import { AutoFollowController } from "./branch-compare/autoFollowController";
import { freshLineCounts } from "./fresh-files/lazyLineCounts";

export async function activate(context: vscode.ExtensionContext) {
  initializeLogger(context);
  setCoreSettings({
    gitTimeoutMs: () => ConfigService.getGitTimeoutMs(),
    aiCoAuthorEmails: () => ConfigService.getAiCoAuthorEmails(),
    showLineChanges: () => ConfigService.getDescriptionFormat().showLineChanges,
  });
  log("Fresh File Explorer activating");
  void checkForUpdate(context);

  WorkspaceStateManager.initialize(context);

  let telescopeRegistration: vscode.Disposable | undefined;
  context.subscriptions.push({ dispose: () => telescopeRegistration?.dispose() });

  const freshFileProvider = new FreshFileProvider();
  freshLineCounts.connect(() => freshFileProvider.getDiscoveredRepos().map(r => r.normalizedRepoPath), () => freshFileProvider.refreshTreeOnly());
  freshFileProvider.initialize();

  const pinnedItemsProvider = new PinnedItemsProvider(freshFileProvider);
  pinnedItemsProvider.initialize();

  const treeView = createFreshFileTreeView(freshFileProvider, context);
  freshFileProvider.setTreeView(treeView);

  // Create Pinned Items tree view
  context.subscriptions.push(pinnedItemsProvider);
  const pinnedItemsTreeView = vscode.window.createTreeView("pinnedItems", {
    treeDataProvider: pinnedItemsProvider,
    // Pinned outline files (markdown, Org-mode, AsciiDoc) expand into their headings.
    showCollapseAll: true,
    canSelectMany: true,
    dragAndDropController: createPinnedDragAndDropController(pinnedItemsProvider),
  });
  context.subscriptions.push(pinnedItemsTreeView);

  // Native checkbox drives the "completed" (todo-done) state for both pinned
  // files and notes — id is the file's absolute path or the note's id.
  context.subscriptions.push(
    pinnedItemsTreeView.onDidChangeCheckboxState(e => {
      for (const [element] of e.items) {
        if (element instanceof NoteTreeItem) {
          pinnedItemsProvider.pinnedItemsManager.toggleItemCompleted(element.noteId);
        } else if (element instanceof FreshFileItem) {
          pinnedItemsProvider.pinnedItemsManager.toggleItemCompleted(asAbsolutePath(element.resourceUri.fsPath));
        }
      }
    }),
  );

  // Create and register heatmap decoration provider
  const heatmapProvider = new HeatmapDecorationProvider(freshFileProvider);
  context.subscriptions.push(vscode.window.registerFileDecorationProvider(heatmapProvider));
  
  // Wire the heatmap provider to the fresh file provider
  freshFileProvider.heatmapProvider = heatmapProvider;

  // SavedComparisonsService owns the persisted list of (source, target) pairs
  // shown in the Branch Compare view. BaselineService projects a single
  // per-repo baseline ref out of that list for the blame heatmap.
  const savedComparisons = new SavedComparisonsService();
  context.subscriptions.push(savedComparisons);
  const baselineService = new BaselineService(savedComparisons);
  context.subscriptions.push(baselineService);

  // Create blame heatmap controller (per-line editor decorations)
  const blameHeatmapController = new BlameHeatmapController(freshFileProvider, baselineService);
  context.subscriptions.push(blameHeatmapController);

  // The index is per workspace: two windows sharing one file would overwrite each other's progress.
  // One scan and one watcher serve both views' agent screenshots rows.
  const agentMedia = new AgentMediaHub(new AgentMediaService(
    path.join(context.globalStorageUri.fsPath, "agent-media"),
    context.storageUri?.fsPath,
  ));
  context.subscriptions.push(agentMedia);
  const freshFilesAgentMedia = new FreshFilesAgentMedia(agentMedia, freshFileProvider, () => freshFileProvider.refreshTreeOnly());
  freshFileProvider.agentMedia = freshFilesAgentMedia;
  context.subscriptions.push(freshFilesAgentMedia, freshFileProvider.onReposReady(() => void freshFilesAgentMedia.refresh()));
  if (freshFileProvider.areReposReady) { void freshFilesAgentMedia.refresh(); }
  const branchCompareProvider = new BranchCompareProvider(baselineService, freshFileProvider, savedComparisons, agentMedia);
  context.subscriptions.push(branchCompareProvider);
  const branchCompareTreeView = vscode.window.createTreeView("freshFileExplorer.branchCompare", {
    treeDataProvider: branchCompareProvider,
    showCollapseAll: true,
    // Compare Selected, and the commands written for a selection (restore deleted files).
    canSelectMany: true,
    // VS Code's own cascade would mark a file reviewed when its nested files are, and the other
    // way round. Folder checkboxes come from the files under them on each render instead.
    manageCheckboxStateManually: true,
  });
  context.subscriptions.push(branchCompareTreeView);

  // Native checkbox drives the "reviewed" state. Checking a folder marks every
  // file currently under it — the folder checkbox is a pure rollup, so this is
  // the only way it can be toggled meaningfully.
  context.subscriptions.push(
    branchCompareTreeView.onDidChangeCheckboxState(e => {
      for (const [element, state] of e.items) {
        const reviewed = state === vscode.TreeItemCheckboxState.Checked;
        if (element instanceof BranchCompareFileItem) {
          branchCompareProvider.setFileReviewed(element.comparisonId, element.file, reviewed);
        } else if (element instanceof BranchCompareFolderItem) {
          branchCompareProvider.setFilesReviewed(element.comparisonId, collectFilesIn(element.node), reviewed);
        }
      }
    }),
  );

  // Discover repos up front rather than leaving it to the first Fresh Files render.
  // Branch compare, auto-follow and the blame heatmap all wait on onReposReady, and
  // with manualScan on (or the view hidden) nothing else would ever trigger it.
  context.subscriptions.push(new WorktreeWatcher({
    onReposReady: freshFileProvider.onReposReady,
    areReposReady: () => freshFileProvider.areReposReady,
    getRepos: () => freshFileProvider.getDiscoveredRepos(),
    getWorkspaceRoots: () => freshFileProvider.getWorkspaceFolderPaths(),
    scheduleRediscovery: reason => freshFileProvider.scheduleRediscovery(reason),
  }));
  void freshFileProvider.ensureReposDiscovered();

  // Initial load — fire after a tick so VS Code finishes constructing the view.
  void branchCompareProvider.refreshAll();

  // Auto-follow: maintain a live branch-compare section per diverged repo/worktree. In-memory only.
  const autoFollowController = new AutoFollowController(savedComparisons, freshFileProvider);
  context.subscriptions.push(autoFollowController);

  // Steady status-bar indicator for Fresh Files loading progress.
  context.subscriptions.push(new FreshFilesStatusBar(freshFileProvider));

  // Create and register diff search result provider
  const diffSearchResultProvider = new DiffSearchResultProvider();
  const diffSearchTreeView = vscode.window.createTreeView("diffSearchResults", {
    treeDataProvider: diffSearchResultProvider,
    showCollapseAll: true,
  });
  context.subscriptions.push(diffSearchTreeView);

  // Set initial context for diff search view visibility
  ContextManager.setDiffSearchHasResults(false);

  // Register virtual document provider for git log -L diff views
  context.subscriptions.push(
    vscode.workspace.registerTextDocumentContentProvider(
      GitLogLContentProvider.scheme,
      GitLogLContentProvider.instance,
    ),
  );

  // Register virtual document provider for multi-file compare
  context.subscriptions.push(
    vscode.workspace.registerTextDocumentContentProvider(
      CompareContentProvider.scheme,
      new CompareContentProvider(),
    ),
    vscode.workspace.registerTextDocumentContentProvider(
      CommitMessageContentProvider.scheme,
      new CommitMessageContentProvider(),
    ),
  );

  registerCommands(
    context,
    freshFileProvider,
    pinnedItemsProvider,
    treeView,
    pinnedItemsTreeView,
    diffSearchResultProvider,
    diffSearchTreeView,
    blameHeatmapController,
    baselineService,
    branchCompareProvider,
    branchCompareTreeView,
    savedComparisons,
  );
  telescopeRegistration = await registerCodeTelescopeFinder(freshFileProvider);

  // Listen for workspace folder changes
  context.subscriptions.push(
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      log("Workspace folders changed, re-initializing");
      freshFileProvider.initializeWorkspaceFolders();
      freshFileProvider.hardRefresh();
      // Repo set may have changed → drop merge-base caches and re-render the compare view.
      baselineService.invalidateAllMergeBaseCaches();
      void branchCompareProvider.refreshAll();
    }),
  );

  // Listen for configuration changes
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration(async e => {
      // Drop ConfigService's cached config snapshot first, so every read below sees post-change values, not the stale snapshot.
      ConfigService.invalidate();

      // VS Code's own files.exclude lives outside our namespace — when it
      // changes, recompute the exclude-filtered tree (display-only, no git).
      // No-op when the feature is off, so it stays inert for users who don't use it.
      if (e.affectsConfiguration("files.exclude") && ConfigService.getRespectFilesExclude()) {
        freshFileProvider.applyFilesExcludeChange();
        branchCompareProvider.applyFileFilterChange();
      }

      if (e.affectsConfiguration("explorer.fileNesting") && ConfigService.getRespectFileNesting()) {
        explorerFileNesting.invalidate();
        freshFileProvider.refreshTreeOnly();
        branchCompareProvider.rerender();
      }

      if (e.affectsConfiguration("git.ignoredRepositories")) {
        log("git.ignoredRepositories changed, re-discovering repositories");
        freshFileProvider.hardRefresh();
      }

      if (e.affectsConfiguration("freshFileExplorer")) {
        freshFileProvider.onConfigurationChanged(e);

        // Display-only Branch Compare settings (sort order, description format, file icons, nesting) — re-render on change.
        if (
          e.affectsConfiguration("freshFileExplorer.defaultSortOrder") ||
          e.affectsConfiguration("freshFileExplorer.description") ||
          e.affectsConfiguration(ConfigKeys.BRANCH_COMPARE_FILE_ICONS) ||
          e.affectsConfiguration(ConfigKeys.RESPECT_FILE_NESTING)
        ) {
          explorerFileNesting.invalidate();
          branchCompareProvider.rerender();
        }

        if (e.affectsConfiguration(ConfigKeys.AGENT_SCREENSHOTS)) {
          branchCompareProvider.rerender();
          void branchCompareProvider.refreshAgentMedia(); // one scan, shared with Fresh Files
        }

        // Branch Compare shares the display filters (files.exclude, generated files) — recompute its view too.
        if (e.affectsConfiguration(ConfigKeys.RESPECT_FILES_EXCLUDE) || e.affectsConfiguration(ConfigKeys.HIDE_GENERATED_FILES)) {
          branchCompareProvider.applyFileFilterChange();
        }

        // If heatmap setting changed, refresh decorations
        if (e.affectsConfiguration("freshFileExplorer.heatmap.enabled")) {
          heatmapProvider.fireDidChange();
        }

        if (e.affectsConfiguration("freshFileExplorer.branchCompare.autoFollow")) {
          autoFollowController.onConfigChanged();
        }

        if (e.affectsConfiguration("freshFileExplorer.codeTelescopeIntegration")) {
          telescopeRegistration?.dispose();
          telescopeRegistration = await registerCodeTelescopeFinder(freshFileProvider);
        }
      }
    }),
  );

  // Listen for file saves to auto-refresh (updates pending changes)
  // the git listener picks up the change anyway, 
  // but the delay is extremely noticeable (1-2s)
  // this is pretty much instant
  context.subscriptions.push(
    vscode.workspace.onDidSaveTextDocument((document) => {
      log("File saved, refreshing pending changes");
      const result = findRepoForAbsolutePath(freshFileProvider.workspaceFolders, document.uri.fsPath);
      const targetRepoPaths = result ? [normalizePath(result.repoFullPath) as NormalizedRepoPath] : undefined;
      void freshFileProvider.refreshPending(targetRepoPaths);
      // Branch compare cares about working-tree changes too — re-run the cheap path.
      void branchCompareProvider.refreshWorkingTree(targetRepoPaths?.[0]);
    }),
  );


  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor(() => {
      if (ConfigService.getAutoReveal()) {
        void freshFileProvider.revealActiveFile(false);
      }
    }),
  );

  // Listen for git state changes (commits, checkouts, etc.)
  // The git extension exposes an API we can use
  // Repos the git extension hasn't opened get the same refreshes from our own watcher.
  const unopenedRepoWatcher = new UnopenedRepoWatcher({
    onReposReady: freshFileProvider.onReposReady,
    getRepos: () => freshFileProvider.getDiscoveredRepos(),
    onHeadChanged: (repoPath, branch) => {
      freshFileProvider.refresh({ targetRepoPaths: [repoPath] });
      baselineService.invalidateMergeBaseCache(repoPath);
      if (branch.from !== branch.to) {
        void blameHeatmapController.handleBranchSwitch(repoPath, branch.from, branch.to);
      }
    },
    onPendingChanged: repoPath => {
      void freshFileProvider.refreshPending([repoPath]);
      baselineService.invalidateMergeBaseCache(repoPath);
    },
  });
  context.subscriptions.push(unopenedRepoWatcher);
  void setupGitExtensionListener(context, freshFileProvider, api => {
    baselineService.connectGitApi(api);
    blameHeatmapController.connectGitApi(api);
    unopenedRepoWatcher.connect(api);
  }).then(() => unopenedRepoWatcher.connect(undefined)); // no-op once connected; covers a missing git extension

  log("Fresh File Explorer activated");
}

export function deactivate() {
  log("Fresh File Explorer deactivating");
}

function registerCommands(
  context: vscode.ExtensionContext,
  freshFileProvider: FreshFileProvider,
  pinnedItemsProvider: PinnedItemsProvider,
  treeView: vscode.TreeView<FreshFilesTreeItem>,
  pinnedItemsTreeView: vscode.TreeView<FreshFilesTreeItem>,
  diffSearchResultProvider: DiffSearchResultProvider,
  diffSearchTreeView: vscode.TreeView<DiffSearchTreeItem>,
  blameHeatmapController: BlameHeatmapController,
  baselineService: BaselineService,
  branchCompareProvider: BranchCompareProvider,
  branchCompareTreeView: vscode.TreeView<vscode.TreeItem>,
  savedComparisons: SavedComparisonsService,
): void {
  // VS Code passes untyped arguments; each handler declares what its menus pass it.
  function register<A extends unknown[]>(name: string, handler: (...args: A) => unknown) {
    context.subscriptions.push(vscode.commands.registerCommand(name, handler as (...args: unknown[]) => unknown));
  }

  register(Commands.REFRESH, () => handleRefresh(freshFileProvider));

  register(Commands.SET_TIME_WINDOW, () => handleSetTimeWindow(freshFileProvider));

  register(Commands.VIEW_OPTIONS, () => handleViewOptions(freshFileProvider));

  register(Commands.SET_GROUPING_MODE, () => handleSetGroupingMode(freshFileProvider));
  for (const { mode } of GROUPING_MODE_OPTIONS) {
    register(GROUP_BY_COMMANDS[mode], (item: FreshFileItem | undefined) => handleGroupBy(item, mode, freshFileProvider));
  }

  register(Commands.SET_SORT_ORDER, () => handleSetSortOrder(freshFileProvider, branchCompareProvider));

  register(Commands.FILTER_BY_AUTHOR, () => handleFilterByAuthor(freshFileProvider));

  register(Commands.FILTER_BY_COMMIT, () => handleFilterByCommit(freshFileProvider));

  register(Commands.FILTER_AI_AUTHORED, () => handleFilterAiAuthored(freshFileProvider));

  register(Commands.CLEAR_FILTERS, () => handleClearFilters(freshFileProvider.filterManager));

  register(Commands.SEARCH_IN_FRESH_FILES, () => handleSearchInFreshFiles(freshFileProvider));

  register(Commands.SEARCH_IN_FOUND_FILES, () => handlesearchInFoundFiles());

  register(Commands.OPEN_ALL_FOUND_FILES, () => handleOpenAllFoundFiles());

  register(Commands.COPY_PATHS_FROM_SEARCH_RESULTS, () => handleCopyPathsFromSearchResults());

  register(Commands.QUICK_PICK_FILE, async () => {
    const handledWithTelescope = await openFreshFilesTelescope();
    if (!handledWithTelescope) {
      // either the integration is not installed or it failed - fall back to our quick pick
      await handleQuickPickFile(freshFileProvider);
    }
  });

  register(Commands.EXHUME, (item: FreshFileItem) => handleExhume(item, freshFileProvider));

  register(Commands.RESURRECT, (item: FreshFileItem, selectedItems?: FreshFileItem[]) =>
    handleResurrect(item, selectedItems, freshFileProvider),
  );

  register(Commands.SHOW_OUTPUT, handleShowOutput);
  register(Commands.OPEN_SETTINGS, handleOpenSettings);

  register(Commands.EXPAND_ALL, () => handleExpandAll(freshFileProvider, treeView));

  register(Commands.EXPAND_SUBTREE, (item: FreshFileItem) => handleExpandSubtree(item, treeView, freshFileProvider));

  register(Commands.REVEAL_IN_EXPLORER, handleRevealInExplorer);

  register(Commands.REVEAL_FILE_IN_OS, (item: vscode.TreeItem, selectedItems?: vscode.TreeItem[]) =>
    handleRevealFileInOS(item, selectedItems, [treeView, pinnedItemsTreeView, branchCompareTreeView]),
  );

  register(Commands.TOGGLE_GENERATED_FILES, () => ConfigService.setHideGeneratedFiles(!ConfigService.getHideGeneratedFiles()));

  register(Commands.OPEN_IN_DEFAULT_APP, (arg?: vscode.Uri | vscode.TreeItem, selected?: (vscode.Uri | vscode.TreeItem)[]) =>
    handleOpenInDefaultApp(arg, selected, [treeView, pinnedItemsTreeView, branchCompareTreeView]),
  );

  register(Commands.COPY_CONTENTS, (arg?: vscode.Uri | vscode.TreeItem) =>
    handleCopyContents(arg, [treeView, pinnedItemsTreeView, branchCompareTreeView]),
  );

  register(
    Commands.OPEN_FILE,
    (item: FreshFileItem, selectedItems?: FreshFileItem[], options?: { preserveFocus?: boolean }) =>
      handleOpenFile(item, selectedItems, options),
  );

  register(Commands.FOCUS_SUBMODULE_REPO, (fsPath: string) => freshFileProvider.revealSubmoduleRepo(fsPath));

  register(Commands.REVEAL_ACTIVE_FILE, () => freshFileProvider.revealActiveFile(true));

  register(
    Commands.OPEN_CHANGES,
    (item: FreshFileItem, selectedItems?: FreshFileItem[], options?: { preserveFocus?: boolean }) =>
      handleOpenChanges(item, selectedItems, options),
  );

  register(Commands.OPEN_MODE_CHANGES, () => handleSetOpenMode(freshFileProvider, true));
  register(Commands.OPEN_MODE_FILE, () => handleSetOpenMode(freshFileProvider, false));

  register(Commands.OPEN_TO_SIDE, (item: FreshFileItem, selectedItems?: FreshFileItem[]) =>
    handleOpenToSide(item, selectedItems),
  );

  register(Commands.DISCARD_CHANGES, (item: FreshFileItem, selectedItems?: FreshFileItem[]) =>
    handleDiscardChanges(item, selectedItems, freshFileProvider),
  );

  register(Commands.DELETE_FILE, (item: FreshFileItem, selectedItems?: FreshFileItem[]) =>
    handleDeleteFile(item, selectedItems, freshFileProvider, treeView),
  );

  register(Commands.RENAME_FILE, (item: FreshFileItem, selectedItems?: FreshFileItem[]) =>
    handleRenameFile(item, selectedItems, freshFileProvider, treeView),
  );

  register(Commands.CREATE_FILE_NEXT_TO, (item: FreshFileItem, selectedItems?: FreshFileItem[]) =>
    handleCreateFileNextTo(item, selectedItems, freshFileProvider),
  );

  register(Commands.CREATE_FILE_INSIDE, (item: FreshFileItem, selectedItems?: FreshFileItem[]) =>
    handleCreateFileInside(item, selectedItems, freshFileProvider),
  );

  register(Commands.PIN_FILE, (item: FreshFileItem | vscode.Uri, selectedItems?: (FreshFileItem | vscode.Uri)[]) =>
    handlePinFile(item, selectedItems, pinnedItemsProvider),
  );

  register(Commands.UNPIN_FILE, (item: FreshFileItem, selectedItems?: FreshFileItem[]) =>
    handleUnpinFile(item, selectedItems, pinnedItemsProvider),
  );

  register(Commands.GO_TO_HEADING, async (item: unknown) => {
    if (item instanceof OutlineHeadingItem) { await item.goTo(); }
  });

  register(Commands.ADD_NOTE, () => handleAddNote(pinnedItemsProvider));

  register(Commands.EDIT_NOTE, (item: NoteTreeItem) => handleEditNote(item, pinnedItemsProvider));

  register(Commands.DELETE_NOTE, (item: NoteTreeItem) => handleDeleteNote(item, pinnedItemsProvider));

  register(Commands.CLEAR_ALL_PINNED, () => handleClearAllPinned(pinnedItemsProvider));

  register(Commands.CLEAR_COMPLETED, () => handleClearCompleted(pinnedItemsProvider));

  register(Commands.REVEAL_IN_SOURCE_CONTROL, handleRevealInSourceControl);

  register(Commands.OPEN_COMMIT, (item: FreshFileItem) => handleOpenCommit(item, freshFileProvider));
  register(Commands.OPEN_COMMIT_GROUP, (item: FreshFileItem) => handleOpenCommitGroup(item));
  register(Commands.OPEN_PENDING_GROUP, (item: FreshFileItem) => handleOpenPendingGroup(item, freshFileProvider));
  register(Commands.OPEN_COMMIT_FROM_BLAME, (commitHash: string, repoRoot: string) => openCommitByHash(commitHash, repoRoot));

  // Gutter right-click menu paths — receive `{ lineNumber, uri }` from the
  // editor/lineNumber/context menu (line numbers are 1-based).
  register(Commands.RESTORE_DELETED_LINES_AT, (arg: { lineNumber: number; uri: vscode.Uri }) => {
    if (!arg) { return; }
    return blameHeatmapController.restoreDeletionAt(arg.uri, arg.lineNumber);
  });
  register(Commands.COPY_DELETED_LINES_AT, (arg: { lineNumber: number; uri: vscode.Uri }) => {
    if (!arg) { return; }
    return blameHeatmapController.copyDeletionAt(arg.uri, arg.lineNumber);
  });

  register(Commands.TOGGLE_HEATMAP, () => handleToggleHeatmap(freshFileProvider));

  register(Commands.BLAME_HEATMAP_PICKER, () => showBlameHeatmapPicker(blameHeatmapController));

  // Two command IDs share a handler — they exist only to give the editor's
  // right-click menu two different titles depending on whether a baseline ref
  // is already saved. Visibility is gated by the freshFileExplorer.blameHeatmap.hasBaseRef
  // context key set by the controller.
  const baselineDiffHandler = () => {
    const editor = vscode.window.activeTextEditor;
    if (editor) { void blameHeatmapController.openBaselineDiff(editor); }
  };
  register(Commands.BLAME_DIFF_BASELINE, baselineDiffHandler);
  register(Commands.BLAME_DIFF_BASELINE_CONFIGURED, baselineDiffHandler);

  // Direct heatmap actions used by the gutter submenu — bypass the picker.
  // Each acts on the active editor and reuses controller methods.
  const onActiveEditor = (fn: (editor: vscode.TextEditor) => void | Promise<void>) => () => {
    const editor = vscode.window.activeTextEditor;
    if (editor) { return fn(editor); }
  };
  const applyAge = onActiveEditor(e => blameHeatmapController.applyMode(e, "absolute"));
  const applyBaseline = onActiveEditor(e => blameHeatmapController.applyMode(e, "branch"));
  register(Commands.BLAME_APPLY_AGE, applyAge);
  register(Commands.BLAME_APPLY_AGE_CHECKED, applyAge);
  register(Commands.BLAME_APPLY_BRANCH_SAVED, applyBaseline);
  register(Commands.BLAME_APPLY_BRANCH_SAVED_CHECKED, applyBaseline);
  register(Commands.BLAME_PICK_BRANCH, onActiveEditor(e => blameHeatmapController.selectBranchMode(e)));
  register(Commands.BLAME_TURN_OFF, onActiveEditor(e => blameHeatmapController.turnOff(e)));
  // Already off — the checked twin exists only to show the "✓".
  register(Commands.BLAME_TURN_OFF_CHECKED, () => {});
  register(Commands.BLAME_CLEAR_BASELINE, onActiveEditor(e => blameHeatmapController.clearSavedBaseRef(e)));
  register(Commands.BLAME_TOGGLE_AUTO_APPLY, () => ConfigService.setBlameHeatmapAutoApply(!ConfigService.getBlameHeatmapAutoApply()));

  // Diff search commands
  register(Commands.OPEN_DIFF_SEARCH_PANEL, () => 
    DiffSearchPanel.createOrShow(context.extensionUri, diffSearchResultProvider, vscode.workspace.workspaceFolders || [])
  );

  register(Commands.OPEN_DIFF_MATCH, (item: DiffSearchMatchItem) => handleOpenDiffMatch(item));

  register(Commands.CLEAR_DIFF_SEARCH, () => handleClearDiffSearch(diffSearchResultProvider));

  // Results-side change-type filter — cycles all → added → removed → all (display-only, no git).
  register(Commands.DIFF_SEARCH_SHOWING_ALL, () => diffSearchResultProvider.setChangeFilter("added"));
  register(Commands.DIFF_SEARCH_SHOWING_ADDED, () => diffSearchResultProvider.setChangeFilter("removed"));
  register(Commands.DIFF_SEARCH_SHOWING_REMOVED, () => diffSearchResultProvider.setChangeFilter("all"));

  // Result-item context-menu copies.
  register(Commands.DIFF_SEARCH_COPY_COMMIT_SHA, (item: DiffSearchCommitItem) => handleCopyDiffCommitSha(item));
  register(Commands.DIFF_SEARCH_COPY_LINE, (item: DiffSearchMatchItem) => handleCopyDiffMatchLine(item));
  register(Commands.DIFF_SEARCH_COPY_PATH, (item: DiffSearchFileItem | DiffSearchMatchItem) => handleCopyDiffPath(item));
  register(Commands.DIFF_SEARCH_EXPAND_ALL, (item: DiffSearchRepoItem | DiffSearchCommitItem) => handleDiffSearchExpandAll(diffSearchTreeView, item));

  register(Commands.GIT_PICKAXE, () =>
    handleGitPickaxe(context.extensionUri, diffSearchResultProvider, vscode.workspace.workspaceFolders || [])
  );

  // Git log -L
  register(Commands.GIT_LOG_L, () => handleGitLogL(context.extensionUri));
  register(Commands.GIT_LOG_FILE, (arg?: FreshFileItem | vscode.Uri) => handlegitLogFile(context.extensionUri, arg));

  // Performance benchmark
  register(Commands.PERF_BENCHMARK, () =>
    PerfBenchmarkPanel.createOrShow(
      context.extensionUri,
      vscode.workspace.workspaceFolders || [],
      () => freshFileProvider.getCacheStats(),
    )
  );

  // Stonks panel
  register(Commands.OPEN_STONKS_PANEL, () =>
    StonksPanel.createOrShow(context.extensionUri, freshFileProvider)
  );

  // File copy/cut/paste
  register(Commands.COPY_FILE, (item: FreshFileItem, selectedItems?: FreshFileItem[]) =>
    handleCopyFile(item, selectedItems, treeView),
  );

  register(Commands.CUT_FILE, (item: FreshFileItem, selectedItems?: FreshFileItem[]) =>
    handleCutFile(item, selectedItems, treeView),
  );

  register(Commands.PASTE_FILE, (item: FreshFileItem, selectedItems?: FreshFileItem[]) =>
    handlePasteFile(item, selectedItems, freshFileProvider, treeView),
  );

  // Copy path commands
  register(Commands.COPY_ABSOLUTE_PATH, (item: FreshFileItem, selectedItems?: FreshFileItem[]) =>
    handleCopyAbsolutePath(item, selectedItems),
  );

  register(Commands.COPY_RELATIVE_PATH, (item: FreshFileItem, selectedItems?: FreshFileItem[]) =>
    handleCopyRelativePath(item, selectedItems),
  );

  register(Commands.COPY_FILENAME, (item: FreshFileItem, selectedItems?: FreshFileItem[]) =>
    handleCopyFilename(item, selectedItems),
  );

  register(Commands.COPY_SUBTREE_STRUCTURE, (arg: FreshFileItem | vscode.Uri) =>
    handleCopySubtreeStructure(arg, freshFileProvider),
  );

  register(Commands.COPY_REMOTE_URL, (arg: FreshFileItem | vscode.Uri | undefined, rest?: FreshFileItem[] | vscode.Uri[]) =>
    handleCopyRemoteUrl(arg, rest, freshFileProvider),
  );

  register(Commands.SET_REPO_PATHSPEC, (item: FreshFileItem) =>
    handleSetRepoPathspec(item, freshFileProvider),
  );

  register(Commands.SCOPE_TO_FOLDER, (item: FreshFileItem) =>
    handleScopeToFolder(item, freshFileProvider, treeView),
  );

  register(Commands.CLEAR_FOLDER_SCOPE, (item: FreshFileItem) =>
    handleClearFolderScope(item, freshFileProvider),
  );

  register(Commands.COMPARE_SELECTED, (item?: vscode.TreeItem, selectedItems?: vscode.TreeItem[]) =>
    handleCompareSelected(item, selectedItems, [treeView, pinnedItemsTreeView, branchCompareTreeView]),
  );

  // Branch compare commands
  register(Commands.BRANCH_COMPARE_OPEN, (item: BranchCompareFileItem | undefined) => handleBranchCompareOpen(item));
  register(Commands.BRANCH_COMPARE_OPEN_FILE, (item: BranchCompareFileItem | undefined) => handleBranchCompareOpenFile(item));
  register(Commands.BRANCH_COMPARE_OPEN_TO_SIDE, (item: BranchCompareFileItem | undefined) => handleBranchCompareOpenToSide(item));
  register(Commands.BRANCH_COMPARE_OPEN_AT_BASELINE, (item: BranchCompareFileItem | undefined) => handleBranchCompareOpenAtBaseline(item));
  register(Commands.BRANCH_COMPARE_REFRESH, () => handleBranchCompareRefresh(branchCompareProvider));
  register(Commands.BRANCH_COMPARE_REFRESH_REPO, (arg: RepoSectionItem | undefined) =>
    handleBranchCompareRefreshRepo(arg, branchCompareProvider),
  );
  register(Commands.BRANCH_COMPARE_COLLAPSE_SECTION, (arg: RepoSectionItem | undefined) =>
    handleBranchCompareCollapseSection(arg, branchCompareProvider),
  );
  register(Commands.SHOW_MORE_AGENT_SCREENSHOTS, (comparisonId: unknown) => {
    if (typeof comparisonId !== "string") { return; }
    if (comparisonId.startsWith(FRESH_FILES_MEDIA_PREFIX)) { freshFileProvider.agentMedia?.showMore(comparisonId); } else { branchCompareProvider.showMoreAgentMedia(comparisonId); }
  });
  register(Commands.BRANCH_COMPARE_SET_BASELINE, (arg: RepoSectionItem | undefined) =>
    handleSetBaseline(arg, baselineService, freshFileProvider, savedComparisons),
  );
  register(Commands.BRANCH_COMPARE_CLEAR_BASELINE, (arg: RepoSectionItem | undefined) =>
    handleClearBaseline(arg, baselineService, freshFileProvider),
  );
  register(Commands.BRANCH_COMPARE_OPEN_ALL, (arg: RepoSectionItem | BranchCompareFolderItem | undefined) =>
    handleBranchCompareOpenAll(arg, branchCompareProvider),
  );
  register(Commands.BRANCH_COMPARE_RESTORE_FROM_BASELINE, (item: BranchCompareFileItem | undefined, selectedItems: BranchCompareFileItem[] | undefined) =>
    handleBranchCompareRestoreFromBaseline(item, selectedItems, branchCompareProvider, baselineService),
  );
  register(Commands.BRANCH_COMPARE_COPY_SUBTREE_STRUCTURE, (arg: BranchCompareFolderItem | RepoSectionItem | undefined) =>
    handleBranchCompareCopySubtreeStructure(arg, branchCompareProvider),
  );
  register(Commands.BRANCH_COMPARE_REVEAL_IN_FRESH_FILES, (item: BranchCompareFileItem | undefined) =>
    handleBranchCompareRevealInFreshFiles(item, freshFileProvider),
  );
  context.subscriptions.push(
    BranchCompareSettingsPanel.register(
      context.extensionUri, savedComparisons, freshFileProvider,
      autoApply => blameHeatmapController.applyDefaultToOpenEditors(autoApply),
      () => handleShowBranchCompareTree(branchCompareTreeView, branchCompareProvider),
    ),
  );
  register(Commands.BRANCH_COMPARE_OPEN_SETTINGS, () => BranchCompareSettingsPanel.show());
  register(Commands.BRANCH_COMPARE_TOGGLE_ACTIVE, (arg: RepoSectionItem | undefined) =>
    handleBranchCompareToggleActive(arg, savedComparisons),
  );
  register(Commands.BRANCH_COMPARE_SWAP_SIDES, (arg: RepoSectionItem | undefined) =>
    handleBranchCompareSwapSides(arg, savedComparisons),
  );
  register(Commands.BRANCH_COMPARE_TOGGLE_HIDE_REVIEWED, (arg: RepoSectionItem | undefined) =>
    handleBranchCompareToggleHideReviewed(arg, savedComparisons),
  );
  for (const { mode } of GROUPING_MODE_OPTIONS) {
    register(BRANCH_COMPARE_GROUP_BY_COMMANDS[mode], (arg: RepoSectionItem | undefined) =>
      handleBranchCompareSetGroupingMode(arg, mode, savedComparisons));
  }
  register(Commands.BRANCH_COMPARE_FOCUS_SOURCE_CONTROL, () => handleBranchCompareFocusSourceControl());
  register(Commands.BRANCH_COMPARE_OPEN_COMMIT, (item: BranchCompareGroupItem) => handleBranchCompareOpenCommit(item));
  register(Commands.BRANCH_COMPARE_OPEN_PENDING_CHANGES, (item: BranchCompareGroupItem) => handleBranchCompareOpenPendingChanges(item));
  register(Commands.BRANCH_COMPARE_OPEN_MODE_CHANGES, () => branchCompareProvider.setOpenMode(true));
  register(Commands.BRANCH_COMPARE_OPEN_MODE_FILE, () => branchCompareProvider.setOpenMode(false));
  register(Commands.BRANCH_COMPARE_DISMISS_AUTO_FOLLOW, (arg: RepoSectionItem | undefined) =>
    handleBranchCompareDismissAutoFollow(arg, savedComparisons),
  );
  register(Commands.BRANCH_COMPARE_OPEN_DIFFTOOL, (item: BranchCompareFileItem | undefined) => handleBranchCompareOpenDifftool(item));
  register(Commands.BRANCH_COMPARE_OPEN_DIR_DIFFTOOL, (arg: RepoSectionItem | BranchCompareFolderItem | BranchCompareGroupItem | undefined) =>
    handleBranchCompareOpenDirDifftool(arg, branchCompareProvider),
  );
}

function createFreshFileTreeView(freshFileProvider: FreshFileProvider, context: vscode.ExtensionContext) {
  const treeView = vscode.window.createTreeView("freshFileExplorer", {
    treeDataProvider: freshFileProvider,
    showCollapseAll: true,
    canSelectMany: true,
    dragAndDropController: createFreshFilesDragAndDropController(freshFileProvider),
  });
  context.subscriptions.push(treeView);

  // Set explorer-like context when selection changes so other extensions' commands work
  context.subscriptions.push(
    treeView.onDidChangeSelection(e => {
      const selectedItems = e.selection.filter((item): item is FreshFileItem => item instanceof FreshFileItem);
      if (selectedItems.length > 0) {
        const firstItem = selectedItems[0];
        // Set contexts that other extensions may check
        ContextManager.setSelectedFile(firstItem.resourceUri.fsPath);
        ContextManager.setExplorerResourceIsFolder(firstItem.isDirectory);
      }
    }),
  );
  return treeView;
}
