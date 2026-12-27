import { strict as assert } from "assert";
import { suite, test } from "mocha";
import { editedWords, hunkWords, sideRows, type DiffLineKind } from "../../utils/diffSides";
import { changedWords, pairLines } from "../../utils/wordDiff";

/** Reads a drawn diff (`-old`, `+new`, ` same`, `@`) into rows and their texts. */
function drawn(...lines: string[]): { rows: { kind: DiffLineKind }[]; texts: string[] } {
  const kinds: Record<string, DiffLineKind> = { "-": "deleted", "+": "added", "@": "hunk", " ": "context" };
  return { rows: lines.map(line => ({ kind: kinds[line[0]] })), texts: lines.map(line => line.slice(1)) };
}

/** Gives the changed words themselves. */
function words(oldLine: string, newLine: string): [string[], string[]] {
  const changed = changedWords(oldLine, newLine);
  return [changed.old.map(s => oldLine.slice(s.start, s.end)), changed.new.map(s => newLine.slice(s.start, s.end))];
}

suite("changed words", () => {
  test("only the words that differ are marked, whole", () => {
    assert.deepEqual(words("const total = sum(a, b)", "const totals = sum(a, c)"), [["total", "b"], ["totals", "c"]]);
    assert.deepEqual(words("same", "same"), [[], []]);
    assert.deepEqual(words("return x", "return await x"), [[], ["await "]]);
    assert.deepEqual(words("žltý kôň", "žltá kôň"), [["žltý"], ["žltá"]]);
  });

  test("a changed phrase is one mark, and a changed indent is marked", () => {
    assert.deepEqual(words("// reads one file.", "// writes two rows."), [["reads one file"], ["writes two rows"]]);
    assert.deepEqual(words("  go()", "\tgo()"), [["  "], ["\t"]]);
  });

  test("a line too long to compare is marked between its common ends", () => {
    const long = (word: string) => Array.from({ length: 600 }, (_, i) => word + i).join(" ");
    assert.deepEqual(words(`a ${long("x")} z`, `a ${long("y")} z`), [[long("x")], [long("y")]]);
  });

  test("a removed line pairs with the added line it became, not the one at the same place", () => {
    assert.deepEqual(pairLines(["const a = load(path)"], ["// a new comment", "const a = await load(path)"]), [[0, 1]]);
    assert.deepEqual(pairLines(['import fs from "fs"'], ["return 1"]), []);
    assert.deepEqual(pairLines([""], [""]), []);
  });

  test("a line with a word swapped beats a later one that only lacks it", () => {
    const removed = ["  const response = await gateway.charge(order.id)"];
    assert.deepEqual(pairLines(removed, ["  let response = await gateway.charge(order.id)", "    response = await gateway.charge(order.id)"]), [[0, 0]]);
    assert.deepEqual(pairLines(removed, ["    response = await gateway.charge(order.id)", "  let response = await gateway.charge(order.id)"]), [[0, 1]]);
  });

  test("changes too big to align pair by place, where the lines are alike", () => {
    const lines = (tail: string) => Array.from({ length: 600 }, (_, i) => `const value${i} = ${tail}`);
    const pairs = pairLines(lines("1"), lines("2"));
    assert.equal(pairs.length, 600);
    assert.deepEqual(pairs[599], [599, 599]);
  });

  test("side by side, edited lines face each other and the shorter side has gaps", () => {
    const { rows, texts } = drawn("@", " top", "-const a = load(path)", "+// a new comment", "+const a = await load(path)", " end", "-gone");
    const sides = sideRows(rows, texts);
    assert.deepEqual(sides, [{ hunk: 0 }, { old: 1, new: 1 }, { new: 3 }, { old: 2, new: 4, edited: true }, { old: 5, new: 5 }, { old: 6 }]);
    assert.deepEqual([...editedWords(sides, texts)], [[2, []], [4, [{ start: 10, end: 16 }]]]);
  });

  test("unlike lines sit beside each other with no words marked", () => {
    const { rows, texts } = drawn('-import fs from "fs"', "+return 1", "+}");
    const sides = sideRows(rows, texts);
    assert.deepEqual(sides, [{ old: 0, new: 1 }, { new: 2 }]);
    assert.equal(editedWords(sides, texts).size, 0);
  });

  test("every row shows up once, in order on its side", () => {
    const { rows, texts } = drawn("-a b c", "-d e f", "-g h i", "+g h i j", "+a b c k", "+x", " same");
    const sides = sideRows(rows, texts);
    assert.deepEqual(sides.flatMap(s => (s.hunk === undefined && s.old !== undefined ? [s.old] : [])), [0, 1, 2, 6]);
    assert.deepEqual(sides.flatMap(s => (s.hunk === undefined && s.new !== undefined ? [s.new] : [])), [3, 4, 5, 6]);
  });

  test("a hunk's words are found by line, past the sign and git's no-newline note", () => {
    const hunk = ["@@ -1,2 +1,2 @@ function f()", " same", "-return x", "\\ No newline at end of file", "+return await x"].join("\n");
    assert.deepEqual([...hunkWords(hunk)], [[2, []], [4, [{ start: 8, end: 14 }]]]);
  });
});
