import * as assert from "assert";
import { suite, test } from "mocha";
import { parseGitBlamePorcelain } from "../../git/blameDiffParsers";
import { isUncommittedSha } from "../../git/commitHash";
import { parseGitLogL } from "../../git/gitLogLParser";
import { tokenizeCommitMessage } from "../../webview/commitMessageMarkup";

suite("full hashes of SHA-1 and SHA-256 repositories", () => {
  for (const digits of [40, 64]) {
    const hash = "a1".repeat(digits / 2);
    const zeros = "0".repeat(digits);

    test(`${digits} digits: blame reads committed and uncommitted lines`, () => {
      const blame = [`${hash} 1 1 1`, "author Ada", "author-time 1700000000", "summary First", "\tone",
        `${zeros} 2 2 1`, "author Not Committed Yet", "author-time 1700000001", "summary x", "\ttwo", ""].join("\n");
      const lines = parseGitBlamePorcelain(blame);
      assert.deepStrictEqual(lines.map(l => [l.lineIndex, l.sha]), [[0, hash], [1, zeros]]);
      assert.deepStrictEqual(lines.map(l => isUncommittedSha(l.sha)), [false, true]);
    });

    test(`${digits} digits: history and commit messages keep the whole hash`, () => {
      const log = `commit ${hash}\nAuthor: Ada <a@example.com>\nDate:   Tue Nov 14 22:13:20 2023 +0000\n\n    First\n`;
      assert.deepStrictEqual(parseGitLogL(log).map(c => c.hash), [hash]);
      assert.deepStrictEqual(tokenizeCommitMessage(`Reverts ${hash}.`), [{ start: 8, end: 8 + digits, kind: "hash" }]);
    });
  }
});
