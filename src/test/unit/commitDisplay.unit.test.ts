import * as assert from "assert";
import { authorName, formatCommitDateTime, hasSeveralAuthors } from "../../webview/commitDisplay";

suite("commitDisplay", () => {
  test("authorName drops the email", () => {
    assert.strictEqual(authorName("FreHu <frederik@example.com>"), "FreHu");
    assert.strictEqual(authorName("Ada Lovelace"), "Ada Lovelace");
    assert.strictEqual(authorName("<only@example.com>"), "<only@example.com>");
  });

  test("one author under two emails counts as one", () => {
    assert.strictEqual(hasSeveralAuthors(["FreHu <a@x.com>", "FreHu <b@x.com>"]), false);
    assert.strictEqual(hasSeveralAuthors(["FreHu <a@x.com>", "Claude <c@x.com>"]), true);
    assert.strictEqual(hasSeveralAuthors([]), false);
  });

  test("formatCommitDateTime shows local date and time to the minute", () => {
    const local = new Date(2026, 11, 14, 9, 5, 59);
    assert.strictEqual(formatCommitDateTime(local.toISOString()), "2026-12-14 09:05");
  });
});
