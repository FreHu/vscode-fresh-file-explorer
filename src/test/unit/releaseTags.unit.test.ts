import * as assert from "assert";
import { parseNameRev } from "../../git/releaseTags";

suite("parseNameRev", () => {
  test("names the tag a commit is reached from, or null when no tag contains it", () => {
    const output = ["undefined", "v1.19.0~10", "v1.19.0", "tags/v1.2.0^0", "v2.0.0-rc.1~3^2~1", ""].join("\n");
    assert.deepStrictEqual(parseNameRev(output), [null, "v1.19.0", "v1.19.0", "v1.2.0", "v2.0.0-rc.1"]);
  });
});
