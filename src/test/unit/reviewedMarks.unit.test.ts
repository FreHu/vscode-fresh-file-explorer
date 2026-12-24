import * as assert from "assert";
import { byPath, isMarked, markKey, parseMarkKey, ReviewedMarks, setMarked } from "../../branch-compare/reviewedMarks";

const file = { pathInRepo: "a.ts", touch: undefined };
const older = { pathInRepo: "a.ts", touch: "c1" };
const newer = { pathInRepo: "a.ts", touch: "c2" };
const known = byPath([newer, older]);

suite("reviewed marks", () => {
  let marks: ReviewedMarks;
  setup(() => { marks = new Map(); });

  test("a change is marked on its own, and the file once all its changes are", () => {
    setMarked(marks, [newer], true, known);
    assert.deepStrictEqual([newer, older, file].map(c => isMarked(marks, c)), [true, false, false]);
    setMarked(marks, [older], true, known);
    assert.strictEqual(isMarked(marks, file), true);
  });

  test("marking the file marks every change, and clearing it clears them", () => {
    setMarked(marks, [file], true, known);
    assert.ok(isMarked(marks, older) && isMarked(marks, newer));
    setMarked(marks, [file], false, known);
    assert.strictEqual(marks.size, 0);
  });

  test("clearing one change keeps the others, also when the file was marked before its commits were loaded", () => {
    setMarked(marks, [file], true, new Map());
    assert.deepStrictEqual([...marks.keys()], ["a.ts"]);
    setMarked(marks, [newer], false, known);
    assert.deepStrictEqual([newer, older, file].map(c => isMarked(marks, c)), [false, true, false]);
  });

  test("when an edit drops the file's mark, its reviewed commits stay reviewed", () => {
    setMarked(marks, [file], true, known);
    marks.delete("a.ts"); // what a refresh does once the file's mtime moved
    assert.deepStrictEqual([newer, older, file].map(c => isMarked(marks, c)), [true, true, false]);
  });

  test("keys split back into what they name", () => {
    assert.deepStrictEqual(parseMarkKey(markKey(older)), older);
    assert.deepStrictEqual(parseMarkKey("a.ts"), { pathInRepo: "a.ts" });
  });
});
