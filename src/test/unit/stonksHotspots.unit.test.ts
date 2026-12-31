import * as assert from "assert";
import type { StonksDataPoint, StonksFileLines } from "../../webview/messages";
import { commitsBehind, findHotspots, logTicks, renderHotspots } from "../../webview/stonksHotspots";

const find = (commits: [string, StonksFileLines[]][], existing: string[], inRange = commits.map(([h]) => h)) =>
  findHotspots(commits.map(([h]) => h), new Map(commits), new Set(inRange), new Set(existing));

suite("CodeStonks hotspots", () => {
  test("most rewritten first; files changed once or gone are left out", () => {
    const spots = find([
      ["1", [["often.ts", 5, 0], ["big.ts", 400, 0], ["gone.ts", 9, 9], ["once.ts", 900, 0]]],
      ["2", [["often.ts", 5, 5], ["big.ts", 100, 100], ["gone.ts", 9, 9]]],
      ["3", [["often.ts", 1, 1]]],
    ], ["often.ts", "big.ts", "once.ts"]);
    assert.deepStrictEqual(spots, [
      { path: "big.ts", commits: 2, added: 500, deleted: 100 },
      { path: "often.ts", commits: 3, added: 11, deleted: 6 },
    ]);
  });

  test("a file renamed twice counts under its current name", () => {
    const spots = find([
      ["1", [["a.ts", 10, 0]]], ["2", [["b.ts", 1, 0, "a.ts"]]], ["3", [["b.ts", 2, 0]]], ["4", [["c.ts", 0, 0, "b.ts"]]], ["5", [["c.ts", 4, 0]]],
    ], ["c.ts"]);
    // The pure rename changed no lines.
    assert.deepStrictEqual(spots, [{ path: "c.ts", commits: 4, added: 17, deleted: 0 }]);
  });

  test("a new file under a renamed file's old name is its own", () => {
    const spots = find([
      ["1", [["a.ts", 10, 0]]], ["2", [["b.ts", 1, 0, "a.ts"]]], ["3", [["a.ts", 50, 0]]], ["4", [["a.ts", 50, 0]]],
    ], ["a.ts", "b.ts"]);
    assert.deepStrictEqual(spots.map(s => [s.path, s.commits, s.added]), [["a.ts", 2, 100], ["b.ts", 2, 11]]);
  });

  test("only the visible range counts, but a later rename still names the file", () => {
    const commits: [string, StonksFileLines[]][] = [["1", [["a.ts", 1, 0]]], ["2", [["a.ts", 1, 0]]], ["3", [["b.ts", 5, 0, "a.ts"]]]];
    assert.deepStrictEqual(find(commits, ["b.ts"], ["1", "2"]), [{ path: "b.ts", commits: 2, added: 2, deleted: 0 }]);
  });

  test("a visible bucket stands for all its commits", () => {
    const at = (hash: string, date: string) => ({ hash, date }) as StonksDataPoint;
    const raw = [at("1", "2026-03-01T08:00:00Z"), at("2", "2026-03-01T20:00:00Z"), at("3", "2026-03-02T08:00:00Z")];
    assert.deepStrictEqual([...commitsBehind([{ date: "2026-03-01T00:00:00Z" } as StonksDataPoint], raw, "day")], ["1", "2"]);
    assert.deepStrictEqual([...commitsBehind([raw[2]], raw, "commit")], ["3"]);
  });

  test("log ticks are 1-2-5 steps within the range", () => {
    assert.deepStrictEqual(logTicks(1.7, 60), [2, 5, 10, 20, 50]);
  });

  test("a name never covers another hot dot: it moves to the other side, above or below, or is left out", () => {
    const spot = (path: string, commits: number) => ({ path, commits, added: 1000, deleted: 0 });
    // b sits right of a, c right of b, all on one line: only b has no free side, and goes above.
    const svg = renderHotspots([spot("aaaaaaaa.ts", 300), spot("bbbbbbbb.ts", 352), spot("cccccccc.ts", 413), spot("far.ts", 2), spot("edge.ts", 5000)], 0, 300, 800, { top: 0, right: 0, bottom: 0, left: 40 });
    assert.deepStrictEqual([...svg.matchAll(/text-anchor="(\w+)"[^>]+pointer-events="none">([^<]+)</g)].map(m => [m[1], m[2]]),
      [["end", "aaaaaaaa.ts"], ["middle", "bbbbbbbb.ts"], ["start", "cccccccc.ts"], ["start", "far.ts"], ["end", "edge.ts"]]);
  });

  test("files sharing a name are labelled with their folder, and paths are escaped", () => {
    const spot = (path: string, commits: number, added: number) => ({ path, commits, added, deleted: 0 });
    const svg = renderHotspots([spot("a/index.ts", 50, 5000), spot("b/index.ts", 5, 300), spot("c/<x>.ts", 2, 10)], 0, 300, 800, { top: 0, right: 0, bottom: 0, left: 40 });
    const labels = [...svg.matchAll(/pointer-events="none">([^<]+)</g)].map(m => m[1]);
    assert.deepStrictEqual(labels, ["a/index.ts", "b/index.ts", "&lt;x&gt;.ts"]);
    assert.ok(!svg.includes("<x>"));
    assert.ok(!svg.includes("NaN"));
  });
});
