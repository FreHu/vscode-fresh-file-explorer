import * as assert from "assert";
import type { StonksDataPoint } from "../../webview/messages";
import { alignCompareSeries, fillBuckets } from "../../webview/stonksCompare";
import { describeNoCommits } from "../../webview/stonksEmpty";

const day = (n: number) => `2026-01-0${n}T00:00:00.000Z`;
function commit(n: number, files: number, more: Partial<StonksDataPoint> = {}): StonksDataPoint {
  return { date: day(n), cumulativeFileCount: files, filesChanged: 2, filesAdded: 1, filesDeleted: 0, commitCount: 1, ...more };
}

suite("CodeStonks comparison", () => {
  test("a date without commits keeps the repo's size, before its first commit too", () => {
    const filled = fillBuckets([commit(2, 5), commit(4, 9, { filesAdded: 4 })], [day(5), day(3), day(1), day(3)]);
    assert.deepStrictEqual(filled.map(p => [p.date, p.cumulativeFileCount, p.commitCount]),
      [[day(1), 4, 0], [day(2), 5, 1], [day(3), 5, 0], [day(4), 9, 1], [day(5), 9, 0]]);
  });

  test("each repo's values at the visible dates; a share or size of nothing is missing, not 0", () => {
    const visible = [1, 2, 3].map(n => commit(n, 1));
    const data = [
      commit(1, 10, { linesAdded: 80, linesDeleted: 20, aiCommits: 1, aiLines: 75, codeLines: 40, testLines: 10 }),
      commit(3, 20, { filesChanged: 6 }), commit(3, 20, { filesChanged: 4 }),
    ];
    const [line] = alignCompareSeries(visible, [{ repoName: "other", repoPath: "/other", data }], "day", "files");
    assert.deepStrictEqual(line, {
      repoName: "other", repoPath: "/other",
      values: { fileCount: [10, 10, 20], velocity: [1, 0, 2], churn: [20, 0, 50], commitSize: [2, undefined, 5], aiShare: [75, undefined, undefined], testShare: [25, undefined, undefined] },
    });
  });
});

suite("CodeStonks without commits", () => {
  const windows = [{ label: "1 day", days: 1 }, { label: "1 month", days: 30 }, { label: "1 week", days: 7 }];
  const now = new Date("2026-01-10T12:00:00Z");

  test("names the repo and window, and offers the shortest window that reaches the newest commit", () => {
    const empty = describeNoCommits({ name: "api", lastCommitDate: "2026-01-06T12:00:00Z" }, windows, 1, now);
    assert.strictEqual(empty.title, "No commits in api within 1 day");
    assert.match(empty.detail, /newest one is from .*2026/);
    assert.strictEqual(empty.window?.label, "1 week");
  });

  test("offers nothing when no window reaches it, or the history isn't there", () => {
    assert.strictEqual(describeNoCommits({ name: "api", lastCommitDate: "2025-01-06T12:00:00Z" }, windows, 1, now).window, undefined);
    assert.match(describeNoCommits({ name: "api" }, windows, 1, now).detail, /still loading/);
  });
});
