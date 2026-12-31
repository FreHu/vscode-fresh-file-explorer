import * as assert from "assert";
import { EMPTY_FRAME, renderStonksTooltip, RenderedFrame } from "../../webview/stonksTooltip";
import type { StonksDataPoint } from "../../webview/messages";
import { ALL_SECTIONS } from "../helpers/stonksSections";

const point: StonksDataPoint = {
  hash: "abc1234", message: "Fix it", author: "Ada", date: "2026-01-02T10:00:00Z",
  filesChanged: 3, filesAdded: 2, filesDeleted: 1, linesAdded: 12, linesDeleted: 5, cumulativeFileCount: 40, commitCount: 2,
};
const frame: RenderedFrame = {
  ...EMPTY_FRAME, visibleData: [point], authorCounts: [2], authorConcentration: [66.6],
  velocity: [4], churn: [7.5], commitSize: [1.25],
};
const settings = { mode: "commit" as const, sections: ALL_SECTIONS, authorWindow: 10, topX: 1, commitSizeWindow: 10, commitSizeUnit: "lines" as const, colorForRepo: () => "red" };

suite("renderStonksTooltip", () => {
  test("per commit: commit header, then one line per enabled section", () => {
    const out = renderStonksTooltip(frame, 0, settings);
    assert.ok(out.includes("abc1234") && out.includes("Fix it"));
    for (const line of ["Files in repo: 40", "Changed: 3", "Authors (10): 2", "Top-1: 67%", "Commits/day: 4", "Churn: 7.5%", "Commit size: median 1.3 lines (last 10 commits)"]) {
      assert.ok(out.includes(line), `missing "${line}"`);
    }
  });

  test("lines: both counts, or that they aren't counted yet", () => {
    assert.match(renderStonksTooltip(frame, 0, settings), /Lines: .*\+12.*-5/);
    const uncounted = { ...frame, visibleData: [{ ...point, linesAdded: undefined, linesDeleted: undefined }] };
    assert.ok(renderStonksTooltip(uncounted, 0, settings).includes("Lines: not counted"));
  });

  test("lines in repo: a commit's result, a bucket's start and end with the extremes in between", () => {
    const at = (repoLines: StonksDataPoint["repoLines"], mode: "commit" | "day") =>
      renderStonksTooltip({ ...frame, visibleData: [{ ...point, repoLines }] }, 0, { ...settings, mode });
    assert.ok(at({ open: 1000, close: 1200, high: 1200, low: 1000 }, "commit").includes("Lines in repo: 1,200<br>"));
    assert.ok(at({ open: 1000, close: 1200, high: 4000, low: 1000 }, "day").includes("Lines in repo: 1,000 → 1,200 (high 4,000)<br>"));
    assert.ok(at(undefined, "day").includes("Lines in repo: not counted"));
  });

  test("AI share: a commit's own answer with the recent share, a bucket's lines and commits", () => {
    const ai = { ...frame, aiShare: [61.7], visibleData: [{ ...point, aiCommits: 1 }] };
    assert.ok(renderStonksTooltip(ai, 0, settings).includes("AI-assisted: yes (last 50 commits: 62% of lines)"));
    assert.ok(renderStonksTooltip(ai, 0, { ...settings, mode: "month" }).includes("AI-assisted: 62% of lines, 1 of 2 commits"));
    assert.ok(renderStonksTooltip({ ...ai, aiShare: [undefined] }, 0, { ...settings, mode: "month" }).includes("AI-assisted: not counted"));
  });

  test("tests: the point's own lines, and the share", () => {
    const tests = { ...frame, testShare: [25], visibleData: [{ ...point, codeLines: 40, testLines: 10 }] };
    assert.ok(renderStonksTooltip(tests, 0, settings).includes("Tests: 10 of 40 code lines (last 50 commits: 25%)"));
    assert.ok(renderStonksTooltip(tests, 0, { ...settings, mode: "month" }).includes("Tests: 10 of 40 code lines (25%)"));
  });

  test("per bucket: commit count header, no author lines", () => {
    const out = renderStonksTooltip(frame, 0, { ...settings, mode: "week" });
    assert.ok(out.includes("2 commits"));
    assert.ok(out.includes("Commits/week: 4"));
    assert.ok(!out.includes("Authors ("));
  });

  test("disabled sections are left out; compare repos follow the file count", () => {
    const withCompare = { ...frame, compareLines: [{ repoName: "other", repoPath: "/o", values: { fileCount: [12], velocity: [7], churn: [1], commitSize: [undefined], aiShare: [80.4], testShare: [undefined] } }] };
    const out = renderStonksTooltip(withCompare, 0, { ...settings, mode: "day", sections: { ...ALL_SECTIONS, churn: false } });
    const text = out.replaceAll("<br>", "\n").replace(/<[^>]+>/g, "");
    assert.match(text, /other\n/);
    for (const line of ["Files in repo:  12", "AI-assisted:  80%", "Tests:  –", "Commits/day:  7", "Commit size:  –"]) {
      assert.ok(text.includes(`${line}\n`), `missing "${line}" in ${text}`);
    }
    assert.ok(!out.includes("Churn"));
  });
});
