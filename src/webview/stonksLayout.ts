import type { CommitSizeUnit, XAxisMode } from "./messages";
import { plural } from "../utils/plural";

/** Holds the first section's title, the dates under it, and the arrows of bars that are cut off. */
export const PADDING = { top: 46, right: 48, bottom: 32, left: 48 };
/** Gap between sections, label space included. */
export const SECTION_GAP = 28;
/** Y offset of a section's label above its band. */
export const SECTION_LABEL_OFFSET = -6;
/** Baselines of the first section's title and of the dates between it and the chart. */
export const FIRST_TITLE_Y = 12;
export const DATES_Y = 30;
const MIN_BAND_HEIGHT = 60;

export type SectionKey =
  | "fileCount" | "repoLines" | "filesChanged" | "linesChanged" | "aiShare" | "testShare" | "authors" | "authorConcentration"
  | "velocity" | "churn" | "commitSize" | "activityHeatmap" | "hotspots";

/** Sections that don't share the time axis: no crosshair, no drag to zoom. */
export const TIMELESS_SECTIONS: ReadonlySet<SectionKey> = new Set(["activityHeatmap", "hotspots"]);

const LINE_SECTIONS: ReadonlySet<SectionKey> = new Set(["linesChanged", "aiShare", "testShare", "repoLines", "hotspots"]);

/** Says whether a section needs every commit's lines counted. */
export function needsLines(key: SectionKey, commitSizeUnit: CommitSizeUnit): boolean {
  return LINE_SECTIONS.has(key) || (key === "commitSize" && commitSizeUnit === "lines");
}

/** Commits the per-commit shares look back over: a single commit is often all or nothing. */
export const SHARE_WINDOW = 50;

/** Share of the height each section gets, relative to the others shown. */
const SECTION_WEIGHTS: Record<SectionKey, number> = {
  fileCount: 3,
  repoLines: 3,
  filesChanged: 1.5,
  linesChanged: 1.5,
  aiShare: 1.5,
  testShare: 1.5,
  authors: 1.5,
  authorConcentration: 1.5,
  velocity: 1.5,
  churn: 1.5,
  commitSize: 1.5,
  activityHeatmap: 3,
  hotspots: 4,
};

export interface Band {
  key: SectionKey;
  label: string;
  top: number;
  height: number;
}

export interface BandLabelOptions {
  authorWindow: number;
  topX: number;
  commitSizeWindow: number;
  commitSizeUnit: CommitSizeUnit;
  /** Commits whose lines are still being counted, and those git couldn't count. */
  linesLeft: number;
  linesFailed: number;
  /** Commits of the compared repos still being counted. */
  comparedLinesLeft: number;
  /** Whether the repo's lines at HEAD are counted. */
  repoSize: "counting" | "known" | "failed";
}

/** Adds the progress of counting lines to a section's name. */
function linesLabel(name: string, { linesLeft, linesFailed }: BandLabelOptions): string {
  const notes = [
    ...(linesLeft > 0 ? [`counting, ${plural(linesLeft, "commit")} left`] : []),
    ...(linesFailed > 0 ? [`${plural(linesFailed, "commit")} couldn't be counted`] : []),
  ];
  return `${name}${notes.length > 0 ? ` (${notes.join("; ")})` : ""}`;
}

function repoLinesLabel(options: BandLabelOptions): string {
  if (options.repoSize === "failed") { return "Lines in repo (git couldn't count them)"; }
  // With every commit counted, the size at HEAD can still be missing.
  if (options.repoSize === "counting" && options.linesLeft === 0) { return "Lines in repo (counting)"; }
  return linesLabel("Lines in repo", options);
}

/**
 * Vertical layout of the enabled sections, top to bottom. Author and heatmap
 * sections exist only per commit. Bands share the height by weight but never
 * drop below a minimum, so the chart grows taller instead.
 */
export function computeBands(
  availableHeight: number,
  enabled: Record<SectionKey, boolean>,
  mode: XAxisMode,
  labels: BandLabelOptions,
): Band[] {
  const modeLabel: Record<XAxisMode, string> = { commit: "day", day: "day", week: "week", month: "month" };
  const perCommit = mode === "commit";
  const shares = { ...labels, linesLeft: labels.linesLeft + labels.comparedLinesLeft };
  const rolling = perCommit ? `, rolling ${SHARE_WINDOW} commits` : "";
  const sizeLabel = `Commit size: median ${labels.commitSizeUnit}${perCommit ? `, rolling ${labels.commitSizeWindow} commits` : ""}`;
  const defs: { key: SectionKey; label: string }[] = [
    { key: "fileCount", label: "Files in repo" },
    { key: "repoLines", label: repoLinesLabel(labels) },
    { key: "filesChanged", label: "Files changed" },
    { key: "linesChanged", label: linesLabel("Lines changed", labels) },
    { key: "aiShare", label: linesLabel(`AI-assisted share of lines${rolling}`, shares) },
    { key: "testShare", label: linesLabel(`Tests' share of code lines${rolling}`, shares) },
    ...(perCommit ? [{ key: "authors" as const, label: `Unique authors (rolling ${labels.authorWindow} commits)` }] : []),
    ...(perCommit ? [{ key: "authorConcentration" as const, label: `Author concentration (top ${labels.topX})` }] : []),
    { key: "velocity", label: `Commits per ${modeLabel[mode]}` },
    { key: "churn", label: "Churn rate (changed / repo size)" },
    { key: "commitSize", label: labels.commitSizeUnit === "lines" ? linesLabel(sizeLabel, shares) : sizeLabel },
    ...(perCommit ? [{ key: "activityHeatmap" as const, label: "Activity heatmap (day × hour, committer-local time)" }] : []),
    { key: "hotspots", label: linesLabel("Hotspots: commits → × lines changed ↑ per file", labels) },
  ];

  const visible = defs.filter(d => enabled[d.key]);
  if (visible.length === 0) { return []; }

  const totalWeight = visible.reduce((s, d) => s + SECTION_WEIGHTS[d.key], 0);
  const gapSpace = (visible.length - 1) * SECTION_GAP;
  const usable = Math.max(visible.length * MIN_BAND_HEIGHT, availableHeight - PADDING.top - PADDING.bottom - gapSpace);

  const bands: Band[] = [];
  let y = PADDING.top;
  for (const def of visible) {
    const h = Math.max(MIN_BAND_HEIGHT, Math.round((SECTION_WEIGHTS[def.key] / totalWeight) * usable));
    bands.push({ key: def.key, label: def.label, top: y, height: h });
    y += h + SECTION_GAP;
  }
  return bands;
}
