import * as assert from "assert";
import { commitsNotIn, LoggedCommit, parseCommitLog } from "../../git/commitLogFormat";

const SEP = "\x1f";

function commit(hash: string): LoggedCommit {
  return { hash, shortHash: hash.slice(0, 7), subject: `s ${hash}`, author: "a", relativeDate: "2 days ago" };
}

suite("commitLogFormat", () => {
  test("parseCommitLog reads every field, CRLF included, and skips partial lines", () => {
    const out = [
      ["aaaaaaaa1", "aaaaaaa", "Fix: a | b", "Ann", "3 years ago"].join(SEP),
      "",
      "garbage",
      ["bbbbbbbb2", "bbbbbbb", "", "Bo", "1 day ago"].join(SEP) + "\r",
    ].join("\n");
    assert.deepStrictEqual(parseCommitLog(out), [
      { hash: "aaaaaaaa1", shortHash: "aaaaaaa", subject: "Fix: a | b", author: "Ann", relativeDate: "3 years ago" },
      { hash: "bbbbbbbb2", shortHash: "bbbbbbb", subject: "", author: "Bo", relativeDate: "1 day ago" },
    ]);
  });

  test("commitsNotIn drops loaded commits and repeats, keeping order", () => {
    const found = [commit("c3"), commit("c1"), commit("c3"), commit("c4")];
    assert.deepStrictEqual(commitsNotIn(found, new Set(["c1"])).map(c => c.hash), ["c3", "c4"]);
  });
});
