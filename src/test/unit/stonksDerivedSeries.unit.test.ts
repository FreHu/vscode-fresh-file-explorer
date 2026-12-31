import * as assert from "assert";
import { computeDerivedSeries } from "../../webview/stonksDerivedSeries";
import { aggregateStonksData } from "../../webview/stonksBucketing";
import type { StonksDataPoint } from "../../webview/messages";

function point(author: string, date: string, filesChanged: number, cumulativeFileCount = 10, commitCount = 1): StonksDataPoint {
  return { author, date, filesChanged, filesAdded: 0, filesDeleted: 0, cumulativeFileCount, commitCount };
}

const OPTS = { authorWindow: 3, topX: 1, commitSizeWindow: 2, commitSizeUnit: "files" as const };

suite("computeDerivedSeries", () => {
  const commits = [
    point("ada", "2026-01-01T10:00:00Z", 2),
    point("bo", "2026-01-01T12:00:00Z", 4),
    point("ada", "2026-01-02T09:00:00Z", 6),
    point("cy", "2026-01-03T09:00:00Z", 1, 0),
  ];

  test("unique authors count the rolling window, which shrinks at the start", () => {
    assert.deepStrictEqual(computeDerivedSeries(commits, "commit", OPTS).authorCounts, [1, 2, 2, 3]);
  });

  test("author concentration is the busiest author's share of the window", () => {
    const { authorConcentration } = computeDerivedSeries(commits, "commit", OPTS);
    assert.deepStrictEqual(authorConcentration.map(v => Math.round(v)), [100, 50, 67, 33]);
  });

  test("velocity counts commits on the same calendar day in commit mode", () => {
    assert.deepStrictEqual(computeDerivedSeries(commits, "commit", OPTS).velocity, [2, 2, 1, 1]);
  });

  test("churn is files changed over repo size, 0 for an empty repo", () => {
    assert.deepStrictEqual(computeDerivedSeries(commits, "commit", OPTS).churn, [20, 40, 60, 0]);
  });

  test("commit size is a rolling average of files changed", () => {
    assert.deepStrictEqual(computeDerivedSeries(commits, "commit", OPTS).commitSize, [2, 3, 5, 3.5]);
  });

  test("commit size in lines: one huge commit doesn't move the median, one without counted lines has no size", () => {
    const sized = (linesAdded?: number) => ({ ...point("ada", "2026-01-01T10:00:00Z", 1), linesAdded, linesDeleted: linesAdded === undefined ? undefined : 0 });
    const points = [sized(10), sized(9000), sized(20), sized(0), sized()];
    const opts = { ...OPTS, commitSizeUnit: "lines" as const, commitSizeWindow: 3 };
    assert.deepStrictEqual(computeDerivedSeries(points, "commit", opts).commitSize, [10, 4505, 20, 4510, 20]);
    assert.deepStrictEqual(computeDerivedSeries(aggregateStonksData(points, "day"), "day", opts).commitSize, [20]);
  });

  test("AI share weighs commits by their lines, and has no value without any", () => {
    const lines = (aiLines: number | undefined, linesAdded?: number) => ({ ...point("ada", "2026-01-01T10:00:00Z", 1), aiLines, linesAdded, linesDeleted: linesAdded === undefined ? undefined : 0 });
    const points = [lines(undefined), lines(0, 0), lines(0, 100), lines(300, 300), lines(undefined)];
    assert.deepStrictEqual(computeDerivedSeries(points, "commit", OPTS).aiShare, [undefined, undefined, 0, 75, 75]);
    assert.deepStrictEqual(computeDerivedSeries(points, "day", OPTS).aiShare, [undefined, undefined, 0, 100, undefined]);
  });

  test("tests' share is of code lines, not of all lines", () => {
    const commit = { ...point("ada", "2026-01-01T10:00:00Z", 1), linesAdded: 1000, linesDeleted: 0, codeLines: 40, testLines: 10 };
    assert.deepStrictEqual(computeDerivedSeries([commit, { ...commit, codeLines: 0, testLines: 0 }], "day", OPTS).testShare, [25, undefined]);
  });

  test("aggregated modes: no author series, per-bucket velocity and average size", () => {
    const buckets = [point("", "2026-01-01", 6, 10, 3), point("", "2026-01-02", 0, 10, 0)];
    const series = computeDerivedSeries(buckets.map(b => ({ ...b, fileSizes: b.commitCount ? [1, 4, 1] : [] })), "day", OPTS);
    assert.deepStrictEqual(series.authorCounts, []);
    assert.deepStrictEqual(series.authorConcentration, []);
    assert.deepStrictEqual(series.velocity, [3, 0]);
    assert.deepStrictEqual(series.commitSize, [1, undefined]);
  });
});
