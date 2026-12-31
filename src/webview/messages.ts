// Shared message types between the extension host and webview scripts.
// This file is compiled by both tsconfig.json (extension host) and
// src/webview/tsconfig.json (webview scripts).

import type { GroupingMode } from "../fresh-files/groupingMode";
import type { DateFormat } from "../utils/dateDisplay";
import type { DiffMode, FileIconStyle } from "../branch-compare/branchCompareConstants";
import type {
  BenchmarkColumnSpec,
  BenchmarkInputSpec,
  BenchmarkInputValues,
  BenchmarkOutputRow,
  BenchmarkOutputSpec,
} from "../benchmark/benchmark";

// ── Branch Compare settings panel ───────────────────────────────────────────

export interface SavedComparisonDTO {
  id: string;
  repoFullPath: string;
  source: string;
  target: string;
  label?: string;
  active: boolean;
  isHeatmapBaseline?: boolean;
  groupingMode: GroupingMode;
  diffMode: DiffMode;
  /** Hide files marked reviewed (per-comparison — see the "reviewed" checkbox on file/folder rows). */
  hideReviewed?: boolean;
  /** Auto-follow row (managed by AutoFollowController). Editing adopts it; deleting dismisses it. */
  auto?: boolean;
}

export interface RepoDTO {
  /** Normalized absolute path — used as the value when writing back. */
  fullPath: string;
  /** Display name for the picker — basename or workspace-folder name. */
  name: string;
  /** Current HEAD branch, if known. */
  currentBranch?: string;
}

export interface RefDTO {
  name: string;
  /** Human-readable relative committer date, e.g. "2 days ago". */
  relativeDate: string;
}

export interface RefValidationResult {
  /** Git resolved the ref. Includes the abbreviated SHA so the UI can hint what it pointed at. */
  valid: boolean;
  /** When valid: short SHA the ref resolves to. Useful as a tooltip hint. */
  resolvedSha?: string;
  /** When invalid: the stderr line from `git rev-parse`. */
  message?: string;
  /** When valid but degraded, e.g. an `X~N` past the first commit that falls back to all of history. */
  warning?: string;
}

/**
 * Heatmap controls surfaced in the settings panel. The mode is workspace-state,
 * the two booleans are user-config — but they're a single coherent block to the
 * user, so the panel treats them uniformly.
 */
export interface HeatmapSettingsDTO {
  enabled: boolean;
  autoApply: boolean;
  /** `absolute` = age tint; `branch` = diff vs the heatmap baseline comparison. */
  mode: "absolute" | "branch";
}

export type BranchCompareSettingsToWebview =
  | { command: "state"; repos: RepoDTO[]; comparisons: SavedComparisonDTO[]; autoFollow: boolean; fileIcons: FileIconStyle }
  | { command: "refs"; repoFullPath: string; branches: RefDTO[] }
  | {
      command: "refValidation";
      repoFullPath: string;
      ref: string;
      result: RefValidationResult;
    }
  | { command: "heatmapState"; settings: HeatmapSettingsDTO };

export type BranchCompareSettingsFromWebview =
  | { command: "ready" }
  | {
      command: "add";
      repoFullPath: string;
      source: string;
      target: string;
      label?: string;
    }
  | { command: "addCommit" }
  | {
      command: "update";
      id: string;
      patch: Partial<Omit<SavedComparisonDTO, "id">>;
    }
  | { command: "delete"; id: string }
  | { command: "move"; id: string; delta: number }
  | { command: "moveTo"; id: string; targetIndex: number }
  | { command: "setHeatmapBaseline"; id: string | undefined }
  | { command: "setAllGroupingMode"; mode: GroupingMode }
  | { command: "setFileIcons"; style: FileIconStyle }
  | { command: "keepAutoFollow"; id: string }
  | { command: "showTree" }
  | { command: "requestRefs"; repoFullPath: string }
  | { command: "validateRef"; repoFullPath: string; ref: string }
  | { command: "refreshRefs" }
  | { command: "updateHeatmap"; patch: Partial<HeatmapSettingsDTO> }
  | { command: "setAutoFollow"; enabled: boolean }
  | { command: "openHeatmapHelp" };

// ── Git Log -L panel ─────────────────────────────────────────────────────────

export interface CommitData {
  hash: string;
  shortHash: string;
  author: string;
  date: string; // ISO 8601
  message: string;
  hunk: string | null;
  added: number;
  removed: number;
  /** Non-null when the file had a different path at this commit (rename detected) */
  filePathAtCommit: string | null;
  /** The nearest tag that contains this commit, null while none does; unset when the repo has no tags. */
  nearestTag?: string | null;
}

/** The `showAuthor`, `showDate`, `dateFormat` and `showGitCommand` settings, as a page needs them. */
export interface CommitDisplayOptions {
  showAuthor: boolean;
  showDate: boolean;
  dateFormat: DateFormat;
  showGitCommand: boolean;
}

export type GitLogLToWebview =
  | {
      command: "setCommits"; commits: CommitData[]; label: string; gitCommand?: string; mode: "logL" | "fileHistory";
      display: CommitDisplayOptions;
      /** Says what a click on a commit's hash does, for a host where it isn't VS Code's multi-diff editor (Orca). */
      openCommitTitle?: string;
    };

export type GitLogLFromWebview =
  | { command: "ready" }
  | { command: "compare"; hashA: string; hashB: string }
  | { command: "openCommit"; hash: string }
  | { command: "openFileDiff"; hash: string }
  | { command: "openSingle"; hash: string };

// ── Diff Search panel ─────────────────────────────────────────────────────────

export interface DiffSearchParams {
  pattern: string;
  isRegex: boolean;
  caseInsensitive: boolean;
  includePattern: string;
  excludePattern: string;
  pendingOnly: boolean;
  /**
   * Time window as a duration token ("6h", "2w", "1mo") or bare day number;
   * empty string means full history. Parsed by `parseTimeWindowValue`.
   */
  window: string;
  /** Include merge commits (their first-parent diff) in the history search. */
  includeMerges: boolean;
}

export interface DiffSearchHistoryEntry {
  params: DiffSearchParams;
  label: string;      // human-readable summary
  timestamp: number;  // Date.now()
}

export type DiffSearchToWebview =
  | { command: "prefill"; pattern: string }
  | { command: "prefillParams"; params: DiffSearchParams }
  | { command: "setHistory"; entries: DiffSearchHistoryEntry[] }
  | { command: "reposStarted"; repoCount: number; repoNames: string[] }
  | { command: "repoProgress"; repoIndex: number; status: string }
  | { command: "repoComplete"; repoIndex: number; commits: number; matches: number; pendingMatches: number; elapsedMs?: number }
  | { command: "searchComplete"; message: string; count: number; gitCommand?: string };

export type DiffSearchFromWebview =
  | { command: "ready" }
  | { command: "clearHistory" }
  | ({ command: "search" } & DiffSearchParams);

// ── Stonks panel ──────────────────────────────────────────────────────────────

/** What a commit's size is measured in. */
export type CommitSizeUnit = "lines" | "files";

export type XAxisMode = "commit" | "day" | "week" | "month";

/** Tracks the repo's line total over a commit or bucket: before, after, and its extremes between commits. */
export interface LineSpan {
  open: number;
  close: number;
  high: number;
  low: number;
}

export interface StonksDataPoint {
  hash?: string;
  author?: string;
  date: string; // ISO 8601
  /** Committer's timezone offset in minutes east of UTC. Only set in commit mode. */
  tzOffsetMinutes?: number;
  message?: string;
  filesChanged: number;
  filesAdded: number;
  filesDeleted: number;
  /** Unset until the commit's lines are counted (see StonksLineCounts); a bucket sums its counted commits. */
  linesAdded?: number;
  linesDeleted?: number;
  /** Commits with an AI agent among their co-authors, and the lines of the counted ones. */
  aiCommits?: number;
  aiLines?: number;
  /** Lines changed in code files, and in tests among them. */
  codeLines?: number;
  testLines?: number;
  /** Each commit's files and counted lines, in a bucket: a median can't be read from their sums. */
  fileSizes?: number[];
  lineSizes?: number[];
  /** Set by the webview once the repo's size and every newer commit's lines are known. */
  repoLines?: LineSpan;
  cumulativeFileCount: number;
  commitCount: number;
}

export interface StonksTimeWindowOption {
  label: string;
  /** undefined = pending changes mode */
  days: number | undefined;
}

export interface StonksConfig {
  sections: { fileCount: boolean; repoLines: boolean; filesChanged: boolean; linesChanged: boolean; authors: boolean; velocity: boolean; churn: boolean; authorConcentration: boolean; commitSize: boolean; activityHeatmap: boolean; hotspots: boolean; aiShare: boolean; testShare: boolean };
  sectionOptions?: {
    authors?: { windowSize: number };
    authorConcentration?: { topX: number };
    commitSize?: { windowSize: number; unit?: CommitSizeUnit };
    activityHeatmap?: {
      workdayStart: number; // hour 0–23
      workdayEnd: number;   // hour 1–24
      /** Author whitelist. `undefined` = no filter (show all). */
      selectedAuthors?: string[];
    };
  };
  compareRepos?: boolean;
  maxVisibleTicks: number;
  selectedDays: number;
  xAxisMode: XAxisMode;
}

/** One file's lines in a commit, and its old path if the commit renamed it. */
export type StonksFileLines = [path: string, added: number, deleted: number, renamedFrom?: string];

/** Carries one batch of commits' line counts, lockfiles and generated files left out. */
export interface StonksLineCounts {
  /** Lines by commit hash: added and deleted, then those changed in code files, and in tests among them. */
  lines: Record<string, [added: number, deleted: number, code: number, tests: number]>;
  /** The files behind them, by commit hash, when they were asked for. */
  files?: Record<string, StonksFileLines[]>;
  /** Commits still to be counted. */
  left: number;
  /** Commits git couldn't count. */
  failed: number;
}

export interface StonksRepoSeries {
  repoName: string;
  repoPath: string;
  data: StonksDataPoint[];
}

export interface StonksRepoTicker {
  name: string;
  path: string;
  totalFiles?: number;
  lastCommitHash?: string;
  lastCommitMessage?: string;
  lastCommitDate?: string; // ISO 8601
  lastCommitFilesChanged?: number;
  lastCommitFilesAdded?: number;
  lastCommitFilesDeleted?: number;
}

export type StonksToWebview =
  // selectedPath: the host's current selection — the webview adopts it so a
  // recreated webview (moved panel, restored context) doesn't highlight the
  // first repo while the host keeps charting another one.
  | { command: "setRepos"; repos: StonksRepoTicker[]; selectedPath?: string }
  | { command: "setData"; data: StonksDataPoint[] }
  | { command: "setCompareData"; series: StonksRepoSeries[] }
  | { command: "setLineCounts"; repoPath: string; counts: StonksLineCounts }
  // The repo's lines at HEAD, lockfiles and generated files left out; undefined when git failed.
  | { command: "setRepoLines"; lines: number | undefined }
  // Every file at HEAD, to leave deleted ones out of the hotspots.
  | { command: "setRepoFiles"; paths: string[] }
  | { command: "setLoading"; loading: boolean }
  | { command: "setTimeWindows"; options: StonksTimeWindowOption[]; selectedDays: number | undefined }
  | { command: "setConfig"; config: StonksConfig };

export type StonksFromWebview =
  | { command: "ready" }
  | { command: "selectRepo"; repoPath: string }
  | { command: "openCommit"; hash: string }
  | { command: "selectTimeWindow"; days: number | undefined }
  | { command: "updateConfig"; config: StonksConfig }
  | { command: "requestCompareData" }
  // Counting makes git diff every commit in the window, so it runs only while a section shows
  // that needs it. repoSize: also count the repo's lines at HEAD. files: also send each file's lines.
  // compare: other repos to count after the charted one.
  | { command: "countLines"; on: boolean; repoSize: boolean; files: boolean; compare: string[] }
  | { command: "openFileHistory"; path: string }
  | { command: "openHelp" }
  | { command: "exportSvg"; svg: string };

// ── Perf Benchmark panel ──────────────────────────────────────────────────────

export interface SerializableBenchmark {
  name: string;
  inputSpec: BenchmarkInputSpec;
  outputSpec: BenchmarkOutputSpec;
}

export interface RepoStats {
  repoLabel: string;
  repoPath: string;
  commitCount: number | null;
  oldestCommitDate: string | null;
  authorCount: number | null;
  currentBranch: string | null;
  hasCommitGraph: boolean;
  commitGraphPath: string;
  error?: string;
}

export interface CacheRepoStats {
  repoLabel: string;
  repoPath: string;
  entryCount: number;
  sizeBytes: number;
}

export type PerfBenchmarkToWebview =
  | { command: "benchmarks"; benchmarks: SerializableBenchmark[] }
  | { command: "results"; columns: BenchmarkColumnSpec[]; rows: BenchmarkOutputRow[] }
  | { command: "error"; message: string }
  | { command: "stats"; stats: RepoStats[] }
  | { command: "statsError"; message: string }
  | { command: "cacheStats"; stats: CacheRepoStats[] }
  | { command: "cacheStatsError"; message: string };

export type PerfBenchmarkFromWebview =
  | { command: "ready" }
  | { command: "run"; benchmarkName: string; inputs: BenchmarkInputValues }
  | { command: "getStats" }
  | { command: "getCacheStats" };
