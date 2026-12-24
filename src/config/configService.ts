import * as vscode from "vscode";
import { DescriptionFormat, DEFAULT_DESCRIPTION_FORMAT, SortOrder } from "../types";
import { DATE_FORMATS, DateFormat } from "../utils/dateDisplay";
import type { CommitDisplayOptions } from "../webview/messages";
import { DEFAULT_TIME_WINDOWS, TimeWindowValue } from "../fresh-files/timeWindowUtils";
import { ConfigKeys } from "./configKeyConstants";
import { resolveColorOverride, type ColorCustomizations } from "./themeColorOverrides";
import { GroupingMode } from "../fresh-files/groupingMode";
import { ChangeLevel } from "../extension/versionGate";
import { DEFAULT_FILE_ICON_STYLE, FileIconStyle } from "../branch-compare/branchCompareConstants";

/** Default color resolved from `contributes.colors` in the extension's own
 *  package.json — single source of truth, no duplicated hex tables. */
interface ContributedColor { id: string; defaults: Record<string, string> }

function pickDefault(defaults: Record<string, string>): string {
  switch (vscode.window.activeColorTheme.kind) {
    case vscode.ColorThemeKind.Light:             return defaults.light ?? defaults.dark ?? "#000000";
    case vscode.ColorThemeKind.HighContrast:      return defaults.highContrast ?? defaults.dark ?? "#000000";
    case vscode.ColorThemeKind.HighContrastLight: return defaults.highContrastLight ?? defaults.light ?? "#000000";
    // VS Code's enum, so a kind added in a later VS Code falls back to dark.
    case vscode.ColorThemeKind.Dark:
    default:                                       return defaults.dark ?? "#000000";
  }
}

function getContributedColors(): ContributedColor[] {
  const ext = vscode.extensions.getExtension("frehu.fresh-file-explorer");
  return (ext?.packageJSON?.contributes?.colors as ContributedColor[] | undefined) ?? [];
}

/**
 * Names the active color theme as `"[Theme Name]"` sections in `workbench.colorCustomizations` match it.
 * VS Code has no API for it: this reads `workbench.colorTheme`, or with `window.autoDetectColorScheme`
 * the preferred theme for the active kind. Same rule as VS Code's `ThemeConfiguration.colorTheme`.
 */
function activeThemeName(): string | undefined {
  const workbench = vscode.workspace.getConfiguration("workbench");
  const window = vscode.workspace.getConfiguration("window");
  const kind = vscode.window.activeColorTheme.kind;
  const highContrast = kind === vscode.ColorThemeKind.HighContrast || kind === vscode.ColorThemeKind.HighContrastLight;
  if (highContrast && window.get<boolean>("autoDetectHighContrast", true)) {
    const preferred = workbench.get<string>(
      kind === vscode.ColorThemeKind.HighContrast ? "preferredHighContrastColorTheme" : "preferredHighContrastLightColorTheme",
    );
    if (preferred) { return preferred; }
  }
  if (!highContrast && window.get<boolean>("autoDetectColorScheme", false)) {
    const preferred = workbench.get<string>(
      kind === vscode.ColorThemeKind.Light ? "preferredLightColorTheme" : "preferredDarkColorTheme",
    );
    if (preferred) { return preferred; }
  }
  return workbench.get<string>("colorTheme");
}

/** Resolve the 8-bucket palette for an `age` or `added` ID prefix, applying
 *  `workbench.colorCustomizations` overrides (the active theme's section first) over the registered defaults. */
function resolvePalette(prefix: "age" | "added"): string[] {
  const customizations = vscode.workspace.getConfiguration("workbench").get<ColorCustomizations>("colorCustomizations", {});
  const themeName = activeThemeName();
  const contributed = getContributedColors();
  return Array.from({ length: 8 }, (_, i) => {
    const id = `freshFileExplorer.heatmap.${prefix}${i + 1}`;
    const override = resolveColorOverride(customizations, themeName, id);
    if (override) { return override; }
    const entry = contributed.find(c => c.id === id);
    return entry ? pickDefault(entry.defaults) : "#000000";
  });
}

export type FreshFileLoadingMode = "startup" | "manual";

/**
 * Centralized configuration service for Fresh File Explorer settings
 */
export class ConfigService {
  
  /**
   * Cached default-scope configuration snapshot.
   *
   * `vscode.workspace.getConfiguration()` builds a merged snapshot on every
   * call — cheap once, but can turn ugly in hot paths, so we hold one snapshot and rebuild it only when
   * configuration actually changes. Only the default (no-arg) scope is cached; section- or
   * resource-scoped reads (`getConfiguration("files", uri)`) stay direct.
   *
   * Invalidation is driven by the central `onDidChangeConfiguration` handler in extension.ts
   */
  private static _cfg: vscode.WorkspaceConfiguration | undefined;

  /** Drop the cached config snapshot. */
  static invalidate(): void {
    ConfigService._cfg = undefined;
  }

  private static cfg(): vscode.WorkspaceConfiguration {
    if (!ConfigService._cfg) {
      ConfigService._cfg = vscode.workspace.getConfiguration();
    }
    return ConfigService._cfg;
  }

  /** Every setting the extension writes goes to user (Global) scope. */
  private static setGlobal(key: string, value: unknown): Thenable<void> {
    return vscode.workspace.getConfiguration().update(key, value, vscode.ConfigurationTarget.Global);
  }

  /**
   * Get the description format configuration
   */
  static getDescriptionFormat(): DescriptionFormat {
    return {
      showDate: ConfigService.getRenamed(ConfigKeys.SHOW_DATE, ConfigKeys.DESCRIPTION_SHOW_DATE, DEFAULT_DESCRIPTION_FORMAT.showDate),
      showAuthor: ConfigService.getRenamed(ConfigKeys.SHOW_AUTHOR, ConfigKeys.DESCRIPTION_SHOW_AUTHOR, DEFAULT_DESCRIPTION_FORMAT.showAuthor),
      dateFormat: ConfigService.getDateFormat(),
      showCommitHash: ConfigService.cfg().get<boolean>(ConfigKeys.DESCRIPTION_SHOW_COMMIT_HASH, DEFAULT_DESCRIPTION_FORMAT.showCommitHash),
      showCommitMessage: ConfigService.cfg().get<boolean>(ConfigKeys.DESCRIPTION_SHOW_COMMIT_MESSAGE, DEFAULT_DESCRIPTION_FORMAT.showCommitMessage),
      showStatus: ConfigService.cfg().get<boolean>(ConfigKeys.DESCRIPTION_SHOW_STATUS, DEFAULT_DESCRIPTION_FORMAT.showStatus),
      showLineChanges: ConfigService.cfg().get<boolean>(ConfigKeys.DESCRIPTION_SHOW_LINE_CHANGES, DEFAULT_DESCRIPTION_FORMAT.showLineChanges),
    };
  }

  /**
   * Reads a setting that was renamed: the new key when the user set it at any scope, else the
   * old key's value, so settings written under the old name keep working.
   */
  private static getRenamed<T>(key: string, oldKey: string, fallback: T): T {
    const set = (k: string) => {
      const i = ConfigService.cfg().inspect<T>(k);
      return i?.workspaceFolderValue ?? i?.workspaceValue ?? i?.globalValue;
    };
    return set(key) ?? set(oldKey) ?? fallback;
  }

  /** `relative` (`2h`) or `exact` (`2026-12-14 14:47`) for every commit and file date on screen. */
  static getDateFormat(): DateFormat {
    const value = ConfigService.cfg().get<string>(ConfigKeys.DATE_FORMAT, "relative");
    return (DATE_FORMATS as readonly string[]).includes(value) ? value as DateFormat : "relative";
  }

  /** The settings a page needs to show commits: author, date and how, and the git command. */
  static getCommitDisplayOptions(): CommitDisplayOptions {
    const { showAuthor, showDate, dateFormat } = ConfigService.getDescriptionFormat();
    return { showAuthor, showDate, dateFormat, showGitCommand: ConfigService.getShowGitCommand() };
  }

  /** Whether the history and diff search pages show the git command they ran. */
  static getShowGitCommand(): boolean {
    return ConfigService.cfg().get<boolean>(ConfigKeys.SHOW_GIT_COMMAND, false);
  }

  /**
   * Get the auto-expand depth setting
   */
  static getAutoExpandDepth(): number {
    return ConfigService.cfg().get<number>(ConfigKeys.AUTO_EXPAND_DEPTH, 2);
  }

  /** Deepest heading level shown under a pinned outline file (markdown, Org-mode, AsciiDoc); 0 shows none. */
  static getPinnedHeadingDepth(): number {
    return ConfigService.cfg().get<number>(ConfigKeys.PINNED_HEADING_DEPTH, 3);
  }

  /** Levels of a pinned outline file's tree that start expanded (0 = the file itself is collapsed). */
  static getPinnedHeadingExpandDepth(): number {
    return ConfigService.cfg().get<number>(ConfigKeys.PINNED_HEADING_EXPAND_DEPTH, 1);
  }

  /**
   * Get the git timeout in milliseconds
   */
  static getGitTimeoutMs(): number {
    const timeoutSeconds = ConfigService.cfg().get<number>(ConfigKeys.GIT_TIMEOUT, 30);
    return timeoutSeconds * 1000; // Convert to milliseconds
  }

  /**
   * Get the configured time window values. Entries are either bare numbers
   * (legacy — interpreted as days) or duration tokens like "6h"/"1w".
   * Parsing/sorting is handled by buildTimeWindows.
   */
  static getTimeWindows(): TimeWindowValue[] {
    return ConfigService.cfg().get<TimeWindowValue[]>(ConfigKeys.TIME_WINDOWS, DEFAULT_TIME_WINDOWS);
  }

  /**
   * Get whether to show current branch sync status
   */
  static getShowCurrentBranchSync(): boolean {
    return ConfigService.cfg().get<boolean>(ConfigKeys.SHOW_CURRENT_BRANCH_SYNC, true);
  }

  /**
   * Get whether to show base branch sync status
   */
  static getShowBaseBranchSync(): boolean {
    return ConfigService.cfg().get<boolean>(ConfigKeys.SHOW_BASE_BRANCH_SYNC, true);
  }

  /**
   * Whether to auto-create a live branch-compare section for each repo/worktree
   * whose HEAD has diverged from its default branch.
   */
  static getAutoFollow(): boolean {
    return ConfigService.cfg().get<boolean>(ConfigKeys.AUTO_FOLLOW, false);
  }

  /**
   * Get the maximum length for search include patterns
   */
  static getSearchPatternMaxLength(): number {
    return ConfigService.cfg().get<number>(ConfigKeys.SEARCH_PATTERN_MAX_LENGTH, 4000);
  }

  /**
   * Get whether to open search in editor instead of view
   */
  static getOpenSearchInEditor(): boolean {
    return ConfigService.cfg().get<boolean>(ConfigKeys.OPEN_SEARCH_IN_EDITOR, false);
  }

  static getCodeTelescopeIntegration(): boolean {
    return ConfigService.cfg().get<boolean>(ConfigKeys.CODE_TELESCOPE_INTEGRATION, false);
  }

  /**
   * Get whether to progressively update the tree at each time window threshold during history loading
   */
  static getincrementalTreeLoading(): boolean {
    return ConfigService.cfg().get<boolean>(ConfigKeys.INCREMENTAL_TREE_LOADING, true);
  }

  /**
   * Get whether heatmap coloring is enabled
   */
  static isHeatmapEnabled(): boolean {
    return ConfigService.cfg().get<boolean>(ConfigKeys.HEATMAP_ENABLED, false);
  }

  /**
   * Get whether the blame heatmap should auto-apply the last used mode when
   * switching to a new editor tab.
   */
  static getBlameHeatmapAutoApply(): boolean {
    return ConfigService.cfg().get<boolean>(ConfigKeys.BLAME_HEATMAP_AUTO_APPLY, true);
  }

  static setBlameHeatmapAutoApply(value: boolean): Thenable<void> {
    return ConfigService.setGlobal(ConfigKeys.BLAME_HEATMAP_AUTO_APPLY, value);
  }

  static setHeatmapEnabled(value: boolean): Thenable<void> {
    return ConfigService.setGlobal(ConfigKeys.HEATMAP_ENABLED, value);
  }

  static setAutoFollow(value: boolean): Thenable<void> {
    return ConfigService.setGlobal(ConfigKeys.AUTO_FOLLOW, value);
  }

  static setBranchCompareEnableDirDiffTool(value: boolean): Thenable<void> {
    return ConfigService.setGlobal(ConfigKeys.BRANCH_COMPARE_ENABLE_DIR_DIFFTOOL, value);
  }

  static getBlameHeatmapBackgroundOpacity(): number {
    return ConfigService.cfg().get<number>(ConfigKeys.BLAME_HEATMAP_BG_OPACITY, 0.15);
  }

  static getBlameHeatmapMaxLines(): number {
    return ConfigService.cfg().get<number>(ConfigKeys.BLAME_HEATMAP_MAX_LINES, 1500);
  }

  static getBlameHeatmapAgeColors(): string[] {
    return resolvePalette("age");
  }

  /**
   * Palette for "added in this branch" lines — visually distinct from the age
   * palette so users can distinguish brand-new code from modified code.
   */
  static getBlameHeatmapAddedColors(): string[] {
    return resolvePalette("added");
  }

  /**
   * Get whether the tree should automatically reveal the active editor's file
   */
  static getAutoReveal(): boolean {
    return ConfigService.cfg().get<boolean>(ConfigKeys.AUTO_REVEAL, false);
  }

  /**
   * Get the default grouping mode (used when no workspace state is persisted yet)
   */
  static getDefaultGroupingMode(): GroupingMode {
    return ConfigService.cfg().get<GroupingMode>(
      ConfigKeys.DEFAULT_GROUPING_MODE,
      "File Structure",
    );
  }

  /**
   * Get the default sort order (used when no workspace state is persisted yet)
   */
  static getDefaultSortOrder(): SortOrder {
    return ConfigService.cfg().get<SortOrder>(
      ConfigKeys.DEFAULT_SORT_ORDER,
      "name",
    );
  }

  /**
   * Get the default open-changes mode (used when no workspace state is persisted yet)
   */
  static getDefaultOpenChangesMode(): boolean {
    return ConfigService.cfg().get<boolean>(
      ConfigKeys.DEFAULT_OPEN_CHANGES_MODE,
      false,
    );
  }

  /**
   * Get the flat list label style.
   * "path" (default): repo-relative path is the label.
   * "filename": basename is the label; directory path is prepended to the description.
   */
  static getFlatListLabelStyle(): "path" | "filename" {
    return ConfigService.cfg().get<"path" | "filename">(
      ConfigKeys.FLAT_LIST_LABEL_STYLE,
      "path",
    );
  }

  /**
   * Smallest version bump worth an update notification. Defaults to `minor`,
   * so patch releases stay silent.
   */
  static getUpdateNotifyThreshold(): ChangeLevel {
    return ConfigService.cfg().get<ChangeLevel>(
      ConfigKeys.NOTIFY_ON,
      "minor",
    );
  }

  /**
   * Get whether to use git mv for renames (auto-stages the rename)
   */
  static getAutoStageRename(): boolean {
    return ConfigService.cfg().get<boolean>(ConfigKeys.AUTO_STAGE_RENAME, true);
  }

  /**
   * Get which side of the diff editor the working tree appears on for the
   * Branch Compare view. Default `"right"` matches VS Code's git Open Changes
   * convention (baseline left, current right).
   */
  static getBranchCompareWorkingTreeSide(): "left" | "right" {
    return ConfigService.cfg().get<"left" | "right">(
      ConfigKeys.BRANCH_COMPARE_WORKING_TREE_SIDE,
      "right",
    );
  }

  /** Branch Compare file row icons: theme file-type icons, or one per change kind. */
  static getBranchCompareFileIcons(): FileIconStyle {
    const value = ConfigService.cfg().get<string>(ConfigKeys.BRANCH_COMPARE_FILE_ICONS, DEFAULT_FILE_ICON_STYLE);
    return value === "changeType" ? "changeType" : "fileType";
  }

  static setBranchCompareFileIcons(value: FileIconStyle): Thenable<void> {
    return ConfigService.setGlobal(ConfigKeys.BRANCH_COMPARE_FILE_ICONS, value);
  }

  /** Whether Branch Compare sections list media Claude Code read or wrote in their checkout. */
  static getAgentScreenshots(): boolean {
    return ConfigService.cfg().get<boolean>(ConfigKeys.AGENT_SCREENSHOTS, true);
  }

  /** Whether the multi-file "Open in External Diff Tool" (`git difftool --dir-diff`) action is enabled. */
  static getBranchCompareEnableDirDiffTool(): boolean {
    return ConfigService.cfg().get<boolean>(ConfigKeys.BRANCH_COMPARE_ENABLE_DIR_DIFFTOOL, false);
  }

  /**
   * File-count threshold above which bulk actions (Open All Changes, Open All
   * Found Files, etc.) prompt for confirmation.
   */
  static getBulkActionConfirmThreshold(): number {
    return ConfigService.cfg().get<number>(
      ConfigKeys.BULK_ACTION_CONFIRM_THRESHOLD,
      15,
    );
  }

  /**
   * When the fresh-files scan reads git history. "manual" waits for an explicit
   * Refresh; repo discovery still runs, so branch compare and the blame heatmap
   * keep working. An enum rather than a boolean so a future mode doesn't need a
   * settings migration.
   */
  static getFreshFileLoadingMode(): FreshFileLoadingMode {
    return ConfigService.cfg().get<FreshFileLoadingMode>(ConfigKeys.FRESH_FILE_LOADING, "startup");
  }

  /** Offer a commit-graph when a repo's history load was slow and none exists. */
  static getWarnMissingCommitGraph(): boolean {
    return ConfigService.cfg().get<boolean>(ConfigKeys.WARN_MISSING_COMMIT_GRAPH, true);
  }

  /** "Don't ask again" on the commit-graph toast — global, like the toast's advice. */
  static setWarnMissingCommitGraph(value: boolean): Thenable<void> {
    return ConfigService.setGlobal(ConfigKeys.WARN_MISSING_COMMIT_GRAPH, value);
  }

  /** Show the Fresh Files loading-progress status-bar entry. */
  static getStatusBarLoadingEnabled(): boolean {
    return ConfigService.cfg().get<boolean>(ConfigKeys.STATUS_BAR_LOADING, true);
  }

  /** Show the blame-heatmap status-bar entry. */
  static getStatusBarHeatmapEnabled(): boolean {
    return ConfigService.cfg().get<boolean>(ConfigKeys.STATUS_BAR_HEATMAP, true);
  }

  /**
   * VS Code's own `workbench.editor.revealIfOpen` preference. Not a Fresh File
   * Explorer setting, but read here so the diff-open helper mirrors the user's
   * "reveal vs always-new-tab" choice without bypassing the config facade.
   */
  static getWorkbenchRevealIfOpen(): boolean {
    return vscode.workspace.getConfiguration("workbench.editor").get<boolean>("revealIfOpen", false);
  }

  /** VS Code's `git.ignoredRepositories`: repo roots, absolute or relative to a workspace folder. */
  static getGitIgnoredRepositories(): string[] {
    return vscode.workspace.getConfiguration("git").get<string[]>("ignoredRepositories", []);
  }

  /**
   * Whether the tree should hide files matching each workspace folder's
   * `files.exclude` setting (mirrors the VS Code Explorer). Default on.
   */
  static getRespectFilesExclude(): boolean {
    return ConfigService.cfg().get<boolean>(ConfigKeys.RESPECT_FILES_EXCLUDE, true);
  }

  /** Whether File Structure trees nest files as the Explorer does, where `explorer.fileNesting.enabled` is on. Default on. */
  static getRespectFileNesting(): boolean {
    return ConfigService.cfg().get<boolean>(ConfigKeys.RESPECT_FILE_NESTING, true);
  }

  /** VS Code's own `explorer.fileNesting` settings, resolved at the given folder's scope. */
  static getExplorerFileNesting(folderUri: vscode.Uri | undefined): { enabled: boolean; patterns: Record<string, unknown> } {
    const config = vscode.workspace.getConfiguration("explorer.fileNesting", folderUri);
    return {
      enabled: config.get<boolean>("enabled", false),
      patterns: config.get<Record<string, unknown>>("patterns", {}),
    };
  }

  /** Hide files .gitattributes marks generated (they're labelled either way). Default off. */
  static getHideGeneratedFiles(): boolean {
    return ConfigService.cfg().get<boolean>(ConfigKeys.HIDE_GENERATED_FILES, false);
  }

  static setHideGeneratedFiles(value: boolean): Thenable<void> {
    return ConfigService.setGlobal(ConfigKeys.HIDE_GENERATED_FILES, value);
  }

  /**
   * VS Code's own `files.exclude` expression, resolved at the given folder's
   * scope (so per-folder `.vscode/settings.json` overrides are honored). Read
   * here rather than in the provider so all config access stays behind the
   * facade. Returns the raw `{ [glob]: boolean | { when } }` map.
   */
  static getFilesExcludeExpression(folderUri: vscode.Uri): Record<string, unknown> {
    return vscode.workspace.getConfiguration("files", folderUri).get<Record<string, unknown>>("exclude", {});
  }

  /**
   * Additional `Co-authored-by` emails to treat as AI agents, for in-house or
   * custom agents not in the built-in table. Returned lowercased + trimmed as a
   * Set for case-insensitive exact-match lookup by the co-author detector.
   */
  static getAiCoAuthorEmails(): ReadonlySet<string> {
    const raw = ConfigService.cfg().get<string[]>(ConfigKeys.AI_COAUTHOR_EMAILS, []);
    return new Set(raw.map(e => e.trim().toLowerCase()).filter(e => e.length > 0));
  }

}
