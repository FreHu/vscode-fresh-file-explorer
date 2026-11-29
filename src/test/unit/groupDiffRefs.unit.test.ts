import * as assert from "assert";
import { suite, test } from "mocha";
import { PENDING_GROUP_KEY } from "../../branch-compare/branchCompareConstants";
import { groupDiffRefs } from "../../branch-compare/groupDiffRefs";

suite("groupDiffRefs", () => {
  const comparison = { sourceRef: "HEAD", baseRef: "HEAD~10", diffMode: "merge" as const };
  const hash = "3f2a9c0d1e4b5a6978c0d1e2f3a4b5c6d7e8f901";

  test("grouped by commit, a commit group's rows diff that commit against its parent", () => {
    assert.deepStrictEqual(groupDiffRefs("Commit Hash", hash, comparison), { sourceRef: hash, baseRef: `${hash}^`, diffMode: "full" });
  });

  test("grouped by commit, the Pending bucket's rows diff the HEAD commit against the working tree", () => {
    assert.deepStrictEqual(groupDiffRefs("Commit Hash", PENDING_GROUP_KEY, comparison), { sourceRef: "HEAD", baseRef: "HEAD", diffMode: "full" });
  });

  test("groups that span several commits keep the whole comparison", () => {
    for (const mode of ["Author", "Moon Phase"] as const) {
      assert.strictEqual(groupDiffRefs(mode, "Ada Okafor", comparison), comparison);
      assert.strictEqual(groupDiffRefs(mode, PENDING_GROUP_KEY, comparison), comparison);
    }
  });
});
