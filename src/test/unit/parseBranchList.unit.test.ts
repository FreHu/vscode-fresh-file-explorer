import * as assert from "assert";
import { parseBranchList } from "../../git/gitCommitQueries";

suite("parseBranchList", () => {
  const output = [
    "main\trefs/heads/main\t2 hours ago\t1700000000",
    "origin\trefs/remotes/origin/HEAD\t3 days ago\t1699700000",
    "origin/main\trefs/remotes/origin/main\t3 days ago\t1699700000",
    "upstream/HEAD\trefs/remotes/upstream/HEAD\t4 days ago\t1699600000",
    "v1.0\trefs/tags/v1.0\t5 days ago\t1699500000",
    "",
  ].join("\n");

  test("skips each remote's HEAD, whether git shortens it to the remote's name or not", () => {
    assert.deepStrictEqual(parseBranchList(output).map(b => b.name), ["main", "origin/main", "v1.0"]);
  });

  test("keeps a local branch named like a remote's HEAD", () => {
    assert.deepStrictEqual(parseBranchList("HEAD-fix\trefs/heads/HEAD-fix\tnow\t1").map(b => b.name), ["HEAD-fix"]);
  });

  test("marks tags and turns the unix date into epoch ms", () => {
    const tag = parseBranchList(output).find(b => b.name === "v1.0");
    assert.deepStrictEqual(tag, { name: "v1.0", relativeDate: "tag · 5 days ago", date: 1699500000000, isTag: true });
  });
});
