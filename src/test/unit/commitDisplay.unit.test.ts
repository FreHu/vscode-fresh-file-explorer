import * as assert from "assert";
import { authorName } from "../../webview/commitDisplay";
import { formatExactDateTime, formatDisplayDate } from "../../utils/dateDisplay";

suite("commit display", () => {
  test("authorName drops the email", () => {
    assert.strictEqual(authorName("FreHu <frederik@example.com>"), "FreHu");
    assert.strictEqual(authorName("Ada Lovelace"), "Ada Lovelace");
    assert.strictEqual(authorName("<only@example.com>"), "<only@example.com>");
  });

  test("exact dates show local date and time to the minute", () => {
    assert.strictEqual(formatExactDateTime(new Date(2026, 11, 14, 9, 5, 59)), "2026-12-14 09:05");
  });

  test("the dateFormat setting picks relative or exact", () => {
    const twoHoursAgo = new Date(Date.now() - 2 * 3_600_000);
    assert.strictEqual(formatDisplayDate(twoHoursAgo, "relative"), "2h");
    assert.strictEqual(formatDisplayDate(twoHoursAgo, "exact"), formatExactDateTime(twoHoursAgo));
  });
});
