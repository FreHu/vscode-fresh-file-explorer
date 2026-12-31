import * as assert from "assert";
import type { StonksDataPoint } from "../../webview/messages";
import { aggregateStonksData } from "../../webview/stonksBucketing";
import { fillRepoLines } from "../../webview/stonksCandles";
import { renderCandles } from "../../webview/svgChartPrimitives";

const commit = (date: string, lines?: [number, number]): StonksDataPoint => ({
  date, linesAdded: lines?.[0], linesDeleted: lines?.[1], filesChanged: 1, filesAdded: 0, filesDeleted: 0, cumulativeFileCount: 1, commitCount: 1,
});

suite("CodeStonks candles", () => {
  test("a day that wrote and removed 3000 lines has a long wick and a small body", () => {
    const points = [
      commit("2026-03-01T10:00:00Z", [100, 0]),
      commit("2026-03-02T09:00:00Z", [3000, 0]), commit("2026-03-02T12:00:00Z", [0, 2990]),
      commit("2026-03-03T10:00:00Z", [0, 60]),
    ];
    fillRepoLines(points, 1050, true);
    assert.deepStrictEqual(aggregateStonksData(points, "day").map(d => d.repoLines), [
      { open: 1000, close: 1100, high: 1100, low: 1000 },
      { open: 1100, close: 1110, high: 4100, low: 1100 },
      { open: 1110, close: 1050, high: 1110, low: 1050 },
    ]);
  });

  test("while counting, commits before the first uncounted one have no size", () => {
    const points = [commit("2026-03-01T10:00:00Z", [5, 0]), commit("2026-03-02T10:00:00Z"), commit("2026-03-03T10:00:00Z", [10, 0])];
    fillRepoLines(points, 100, false);
    assert.deepStrictEqual(points.map(p => p.repoLines?.close), [undefined, undefined, 100]);
    // Done counting: the one without counts failed, and is passed over.
    fillRepoLines(points, 100, true);
    assert.deepStrictEqual(points.map(p => p.repoLines?.close), [90, 90, 100]);
  });

  test("a candle's body spans open to close, its wick low to high; a missing one leaves a gap", () => {
    const svg = renderCandles([undefined, { open: 20, close: 60, high: 100, low: 0 }], 0, 100, 10, 0, 100, { top: 0, right: 0, bottom: 0, left: 0 });
    assert.match(svg, /^<line x1="10" y1="0" x2="10" y2="100" [^>]+><rect x="7" y="40" width="6" height="40" [^>]+>$/);
  });
});
