import * as assert from "assert";
import { commitsNotIn, LoggedCommit, parseCommitLog } from "../../git/commitLogFormat";

const SEP = "\x1f";

function commit(hash: string): LoggedCommit {
  return { hash, shortHash: hash.slice(0, 7), subject: `s ${hash}`, author: "a", date: new Date("2026-12-15T10:00:00Z") };
}

suite("commitLogFormat", () => {
  test("parseCommitLog reads every field, CRLF included, and skips partial lines", () => {
    const out = [
      ["aaaaaaaa1", "aaaaaaa", "Fix: a | b", "Ann", "2023-12-14T09:05:00+01:00"].join(SEP),
      "",
      "garbage",
      ["bbbbbbbb2", "bbbbbbb", "", "Bo", "2026-12-16T18:30:00Z"].join(SEP) + "\r",
    ].join("\n");
    assert.deepStrictEqual(parseCommitLog(out), [
      { hash: "aaaaaaaa1", shortHash: "aaaaaaa", subject: "Fix: a | b", author: "Ann", date: new Date("2023-12-14T09:05:00+01:00") },
      { hash: "bbbbbbbb2", shortHash: "bbbbbbb", subject: "", author: "Bo", date: new Date("2026-12-16T18:30:00Z") },
    ]);
  });

  test("commitsNotIn drops loaded commits and repeats, keeping order", () => {
    const found = [commit("c3"), commit("c1"), commit("c3"), commit("c4")];
    assert.deepStrictEqual(commitsNotIn(found, new Set(["c1"])).map(c => c.hash), ["c3", "c4"]);
  });
});
