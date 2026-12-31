import type { CommitSizeUnit, StonksDataPoint, XAxisMode } from "./messages";
import { joinSpans } from "./stonksCandles";

/**
 * Time-bucket helpers for stonks data. Lives in the webview/ tree because both
 * the extension host (`stonksDataCollector`) and the chart webview (`stonksPanel`)
 * need byte-identical bucketing — duplicating it invited drift.
 *
 * All bucketing is UTC. That keeps axis labels stable across viewers regardless
 * of their local timezone; per-committer wall-clock charts (e.g. the activity
 * heatmap) take the committer's offset into account separately.
 */

/** Returns midnight UTC of the Monday that starts `d`'s ISO week. */
function weekStartUTC(d: Date): Date {
  const day = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dow = day.getUTCDay() || 7; // Sunday=7 for ISO week (Monday-based)
  day.setUTCDate(day.getUTCDate() - dow + 1);
  return day;
}

export function bucketKey(iso: string, mode: XAxisMode): string {
  if (mode === "day") { return iso.substring(0, 10); }
  const d = new Date(iso);
  if (mode === "week") { return weekStartUTC(d).toISOString().substring(0, 10); }
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function bucketStartISO(iso: string, mode: XAxisMode): string {
  const d = new Date(iso);
  if (mode === "day") {
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())).toISOString();
  }
  if (mode === "week") { return weekStartUTC(d).toISOString(); }
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString();
}

/** Returns a commit's size by itself, or none: uncounted, or it changed nothing that's counted. */
export function sizesOf(d: StonksDataPoint, unit: CommitSizeUnit): number[] {
  const sizes = unit === "lines" ? d.lineSizes : d.fileSizes;
  if (sizes) { return sizes; }
  const size = unit === "files" ? d.filesChanged : (d.linesAdded ?? 0) + (d.linesDeleted ?? 0);
  return size > 0 ? [size] : [];
}

/**
 * Aggregate per-commit data points into time-based buckets.
 * "commit" mode returns the data unchanged (no aggregation).
 *
 * Note: `tzOffsetMinutes` is intentionally dropped — a bucket spans many
 * commits with potentially different offsets, so no single value is correct.
 * Charts that need committer-local time must operate on commit-mode data.
 */
export function aggregateStonksData(data: StonksDataPoint[], mode: XAxisMode): StonksDataPoint[] {
  if (mode === "commit") { return data; }
  const buckets = new Map<string, StonksDataPoint>();
  for (const d of data) {
    const key = bucketKey(d.date, mode);
    const existing = buckets.get(key);
    if (existing) {
      existing.fileSizes!.push(...sizesOf(d, "files"));
      existing.lineSizes!.push(...sizesOf(d, "lines"));
      existing.filesChanged += d.filesChanged;
      existing.filesAdded += d.filesAdded;
      existing.filesDeleted += d.filesDeleted;
      if (d.linesAdded !== undefined) {
        existing.linesAdded = (existing.linesAdded ?? 0) + d.linesAdded;
        existing.linesDeleted = (existing.linesDeleted ?? 0) + (d.linesDeleted ?? 0);
      }
      existing.aiCommits = (existing.aiCommits ?? 0) + (d.aiCommits ?? 0);
      if (d.aiLines !== undefined) { existing.aiLines = (existing.aiLines ?? 0) + d.aiLines; }
      if (d.codeLines !== undefined) {
        existing.codeLines = (existing.codeLines ?? 0) + d.codeLines;
        existing.testLines = (existing.testLines ?? 0) + (d.testLines ?? 0);
      }
      existing.repoLines = joinSpans(existing.repoLines, d.repoLines);
      existing.cumulativeFileCount = d.cumulativeFileCount; // last value wins (running total)
      existing.commitCount += d.commitCount;
    } else {
      buckets.set(key, {
        date: bucketStartISO(d.date, mode),
        fileSizes: [...sizesOf(d, "files")],
        lineSizes: [...sizesOf(d, "lines")],
        filesChanged: d.filesChanged,
        filesAdded: d.filesAdded,
        filesDeleted: d.filesDeleted,
        linesAdded: d.linesAdded,
        linesDeleted: d.linesDeleted,
        aiCommits: d.aiCommits,
        aiLines: d.aiLines,
        codeLines: d.codeLines,
        testLines: d.testLines,
        repoLines: d.repoLines,
        cumulativeFileCount: d.cumulativeFileCount,
        commitCount: d.commitCount,
      });
    }
  }
  return [...buckets.values()];
}
