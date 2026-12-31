import type { CommitSizeUnit, StonksDataPoint, StonksRepoSeries, XAxisMode } from "./messages";
import { aggregateStonksData } from "./stonksBucketing";
import { computeDerivedSeries } from "./stonksDerivedSeries";
import type { SectionKey } from "./stonksLayout";

/** Lists the sections that can draw several repos: one number per day, week or month, with the same meaning in each. */
export const COMPARED_SECTIONS = ["fileCount", "aiShare", "testShare", "velocity", "churn", "commitSize"] as const satisfies readonly SectionKey[];
export type ComparedSection = (typeof COMPARED_SECTIONS)[number];

/** Holds one repo's line in each section; undefined where it has nothing to say, such as a share of no lines. */
export interface CompareLine {
  repoName: string;
  repoPath: string;
  values: Record<ComparedSection, (number | undefined)[]>;
}

/**
 * Adds a point for each date (a bucket's start) that has none: no commits, and the repo as large as
 * before. The dates may come in any order and repeat; the result is in order.
 */
export function fillBuckets(points: StonksDataPoint[], dates: Iterable<string>): StonksDataPoint[] {
  const own = new Map(points.map(p => [p.date, p]));
  const first = points.at(0);
  let files = first ? first.cumulativeFileCount - first.filesAdded + first.filesDeleted : 0;
  let lines = first?.repoLines?.open;
  return [...new Set([...own.keys(), ...dates])].sort().map(date => {
    const point = own.get(date);
    if (point) {
      files = point.cumulativeFileCount;
      lines = point.repoLines?.close;
      return point;
    }
    return {
      date, filesChanged: 0, filesAdded: 0, filesDeleted: 0, linesAdded: 0, linesDeleted: 0, codeLines: 0, testLines: 0,
      fileSizes: [], lineSizes: [], aiCommits: 0, aiLines: 0, cumulativeFileCount: files, commitCount: 0,
      repoLines: lines === undefined ? undefined : { open: lines, close: lines, high: lines, low: lines },
    };
  });
}

/** Reads each repo's values at the visible buckets. */
export function alignCompareSeries(visibleData: StonksDataPoint[], series: StonksRepoSeries[], mode: XAxisMode, commitSizeUnit: CommitSizeUnit): CompareLine[] {
  const visible = new Set(visibleData.map(d => d.date));
  return series.map(({ repoName, repoPath, data }) => {
    const points = fillBuckets(aggregateStonksData(data, mode), visible).filter(p => visible.has(p.date));
    const derived = computeDerivedSeries(points, mode, { authorWindow: 1, topX: 1, commitSizeWindow: 1, commitSizeUnit });
    return {
      repoName, repoPath,
      values: {
        fileCount: points.map(p => p.cumulativeFileCount),
        velocity: derived.velocity,
        churn: derived.churn,
        commitSize: derived.commitSize,
        aiShare: derived.aiShare,
        testShare: derived.testShare,
      },
    };
  });
}
