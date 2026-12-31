import type { CommitSizeUnit, StonksDataPoint, XAxisMode } from "./messages";
import { sizesOf } from "./stonksBucketing";
import { SHARE_WINDOW } from "./stonksLayout";

export interface DerivedSeriesOptions {
  /** Commits in the rolling window for unique authors and author concentration. */
  authorWindow: number;
  /** How many of the busiest authors author concentration counts. */
  topX: number;
  /** Commits in the rolling window for commit size, and what the size counts. */
  commitSizeWindow: number;
  commitSizeUnit: CommitSizeUnit;
}

/** One value per data point, for the sections computed from the raw points. */
export interface DerivedSeries {
  /** Distinct authors in the rolling window (commit mode only; empty otherwise). */
  authorCounts: number[];
  /** Percent of the window's commits made by its `topX` busiest authors (commit mode only; empty otherwise). */
  authorConcentration: number[];
  /** Commit mode: commits on the same calendar day. Aggregated modes: commits in the bucket. */
  velocity: number[];
  /** Files changed as a percent of the files in the repo at that point. */
  churn: number[];
  /** Median size of the commits in the rolling window, or in the bucket. Undefined when none has a size. */
  commitSize: (number | undefined)[];
  /**
   * Percent of the changed lines that came in commits with an AI co-author: of the last
   * `SHARE_WINDOW` commits in commit mode, of the bucket otherwise. Undefined without counted lines.
   */
  aiShare: (number | undefined)[];
  /** Percent of the lines changed in code files that were in tests, over the same commits. */
  testShare: (number | undefined)[];
}

/** Finds the middle value, or the mean of the middle two. */
function median(values: number[]): number | undefined {
  if (values.length === 0) { return undefined; }
  const sorted = values.sort((a, b) => a - b);
  return (sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2;
}

/** Cuts every series to the points from `start` up to `end`. */
export function sliceSeries(s: DerivedSeries, start: number, end: number): DerivedSeries {
  return {
    authorCounts: s.authorCounts.slice(start, end),
    authorConcentration: s.authorConcentration.slice(start, end),
    velocity: s.velocity.slice(start, end),
    churn: s.churn.slice(start, end),
    commitSize: s.commitSize.slice(start, end),
    aiShare: s.aiShare.slice(start, end),
    testShare: s.testShare.slice(start, end),
  };
}

/** The derived CodeStonks series for `data`. Rolling windows end at each point and shrink at the start. */
export function computeDerivedSeries(data: StonksDataPoint[], mode: XAxisMode, opts: DerivedSeriesOptions): DerivedSeries {
  const perCommit = mode === "commit";
  const authorCounts: number[] = [];
  const authorConcentration: number[] = [];
  if (perCommit) {
    for (let i = 0; i < data.length; i++) {
      const start = Math.max(0, i - opts.authorWindow + 1);
      const authorCommits = new Map<string, number>();
      for (let j = start; j <= i; j++) {
        const a = data[j].author!;
        authorCommits.set(a, (authorCommits.get(a) ?? 0) + 1);
      }
      authorCounts.push(authorCommits.size);
      const sorted = [...authorCommits.values()].sort((a, b) => b - a);
      const topXSum = sorted.slice(0, opts.topX).reduce((s, v) => s + v, 0);
      authorConcentration.push((topXSum / (i - start + 1)) * 100);
    }
  }

  let velocity: number[];
  if (perCommit) {
    const dayMap = new Map<string, number>();
    for (const d of data) {
      const dayKey = d.date.substring(0, 10);
      dayMap.set(dayKey, (dayMap.get(dayKey) ?? 0) + 1);
    }
    velocity = data.map(d => dayMap.get(d.date.substring(0, 10)) ?? 0);
  } else {
    velocity = data.map(d => d.commitCount);
  }

  const churn = data.map(d => d.cumulativeFileCount > 0 ? (d.filesChanged / d.cumulativeFileCount) * 100 : 0);

  const commitSize = data.map((_, i) =>
    median(data.slice(perCommit ? Math.max(0, i - opts.commitSizeWindow + 1) : i, i + 1).flatMap(d => sizesOf(d, opts.commitSizeUnit))));

  const share = (part: (d: StonksDataPoint) => number | undefined, whole: (d: StonksDataPoint) => number) => data.map((_, i) => {
    let parts = 0, all = 0;
    for (let j = perCommit ? Math.max(0, i - SHARE_WINDOW + 1) : i; j <= i; j++) {
      parts += part(data[j]) ?? 0;
      all += whole(data[j]);
    }
    return all > 0 ? (parts / all) * 100 : undefined;
  });
  const aiShare = share(d => d.aiLines, d => (d.linesAdded ?? 0) + (d.linesDeleted ?? 0));
  const testShare = share(d => d.testLines, d => d.codeLines ?? 0);

  return { authorCounts, authorConcentration, velocity, churn, commitSize, aiShare, testShare };
}
