import * as assert from "assert";
import { computeBands, PADDING, SECTION_GAP, SectionKey } from "../../webview/stonksLayout";
import { ALL_SECTIONS } from "../helpers/stonksSections";

const LABELS = { authorWindow: 10, topX: 2, commitSizeWindow: 5, commitSizeUnit: "files" as const, linesLeft: 0, linesFailed: 0, comparedLinesLeft: 0, repoSize: "known" as const };

suite("computeBands", () => {
  test("author and heatmap sections exist only per commit", () => {
    assert.deepStrictEqual(computeBands(2000, ALL_SECTIONS, "commit", LABELS).map(b => b.key),
      ["fileCount", "repoLines", "filesChanged", "linesChanged", "aiShare", "testShare", "authors", "authorConcentration", "velocity", "churn", "commitSize", "activityHeatmap", "hotspots"]);
    assert.deepStrictEqual(computeBands(2000, ALL_SECTIONS, "week", LABELS).map(b => b.key),
      ["fileCount", "repoLines", "filesChanged", "linesChanged", "aiShare", "testShare", "velocity", "churn", "commitSize", "hotspots"]);
  });

  test("labels carry the window settings and the bucket size", () => {
    const labels = computeBands(2000, ALL_SECTIONS, "commit", LABELS).map(b => b.label);
    assert.ok(labels.includes("Unique authors (rolling 10 commits)"));
    assert.ok(labels.includes("Author concentration (top 2)"));
    assert.ok(computeBands(2000, ALL_SECTIONS, "month", LABELS).some(b => b.label === "Commit size: median files"));
  });

  test("the lines label says what isn't counted", () => {
    const label = (left: number, failed: number) =>
      computeBands(2000, ALL_SECTIONS, "commit", { ...LABELS, linesLeft: left, linesFailed: failed }).find(b => b.key === "linesChanged")!.label;
    assert.strictEqual(label(0, 0), "Lines changed");
    assert.strictEqual(label(200, 0), "Lines changed (counting, 200 commits left)");
    assert.strictEqual(label(0, 1), "Lines changed (1 commit couldn't be counted)");
    const commitSize = (unit: "lines" | "files") =>
      computeBands(2000, ALL_SECTIONS, "commit", { ...LABELS, linesLeft: 200, commitSizeUnit: unit }).find(b => b.key === "commitSize")!.label;
    assert.strictEqual(commitSize("lines"), "Commit size: median lines, rolling 5 commits (counting, 200 commits left)");
    assert.strictEqual(commitSize("files"), "Commit size: median files, rolling 5 commits");
    const sizeLabel = (repoSize: "counting" | "known" | "failed") =>
      computeBands(2000, ALL_SECTIONS, "day", { ...LABELS, repoSize }).find(b => b.key === "repoLines")!.label;
    assert.deepStrictEqual((["known", "counting", "failed"] as const).map(sizeLabel),
      ["Lines in repo", "Lines in repo (counting)", "Lines in repo (git couldn't count them)"]);
  });

  test("bands stack from the top padding with a gap between them, heavier sections taller", () => {
    const bands = computeBands(1000, { ...ALL_SECTIONS, authors: false, authorConcentration: false, activityHeatmap: false }, "commit", LABELS);
    assert.strictEqual(bands[0].top, PADDING.top);
    for (let i = 1; i < bands.length; i++) {
      assert.strictEqual(bands[i].top, bands[i - 1].top + bands[i - 1].height + SECTION_GAP);
    }
    assert.ok(bands[0].height > bands[2].height, "file count weighs double");
  });

  test("a short viewport keeps the minimum band height instead of squashing", () => {
    assert.ok(computeBands(100, ALL_SECTIONS, "commit", LABELS).every(b => b.height >= 60));
  });

  test("no enabled sections, no bands", () => {
    const none = Object.fromEntries(Object.keys(ALL_SECTIONS).map(k => [k, false])) as Record<SectionKey, boolean>;
    assert.deepStrictEqual(computeBands(1000, none, "commit", LABELS), []);
  });
});
