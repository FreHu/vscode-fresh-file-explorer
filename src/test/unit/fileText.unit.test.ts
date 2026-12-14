import * as assert from "assert";
import { suite, test } from "mocha";
import { decodeFileText } from "../../utils/fileText";

const bytes = (...b: number[]) => new Uint8Array(b);

suite("decodeFileText", () => {
  test("reads UTF-8, dropping a byte order mark", () => {
    assert.strictEqual(decodeFileText(new TextEncoder().encode("čaj ☕\n")), "čaj ☕\n");
    assert.strictEqual(decodeFileText(bytes(0xef, 0xbb, 0xbf, 0x61)), "a");
  });

  test("reads UTF-16 with a byte order mark, NUL bytes and all", () => {
    assert.strictEqual(decodeFileText(bytes(0xff, 0xfe, 0x61, 0x00, 0x62, 0x00)), "ab");
    assert.strictEqual(decodeFileText(bytes(0xfe, 0xff, 0x00, 0x61)), "a");
  });

  test("a NUL byte near the start marks a binary file", () => {
    assert.strictEqual(decodeFileText(bytes(0x50, 0x4b, 0x03, 0x04, 0x00)), undefined);
  });

  test("an empty file is empty text", () => {
    assert.strictEqual(decodeFileText(bytes()), "");
  });
});
