import * as assert from "assert";
import { defaultComparisonLabel, emptyComparisonMessage, shortHistoryWarning } from "../../branch-compare/comparisonLabel";
import { branchOfFullRef, isSingleCommitComparison, parseAncestorRef, parseHeadOffset } from "../../git/refSyntax";

suite("comparisonLabel", () => {
  test("parseHeadOffset reads HEAD~N and bare HEAD~", () => {
    assert.strictEqual(parseHeadOffset("HEAD~10"), 10);
    assert.strictEqual(parseHeadOffset("HEAD~"), 1);
    assert.strictEqual(parseHeadOffset(" HEAD~3 "), 3);
  });

  test("parseHeadOffset ignores other refs", () => {
    for (const ref of ["HEAD", "main", "HEAD^", "HEAD~2^", "origin/HEAD~2", "head~2", ""]) {
      assert.strictEqual(parseHeadOffset(ref), undefined, ref);
    }
  });

  test("parseAncestorRef reads X~N, X~ and X^ for any base", () => {
    assert.deepStrictEqual(parseAncestorRef("HEAD~10"), { base: "HEAD", offset: 10 });
    assert.deepStrictEqual(parseAncestorRef("4a5b452^"), { base: "4a5b452", offset: 1 });
    assert.deepStrictEqual(parseAncestorRef("origin/main~"), { base: "origin/main", offset: 1 });
    assert.deepStrictEqual(parseAncestorRef("HEAD~2^"), { base: "HEAD~2", offset: 1 });
  });

  test("parseAncestorRef ignores refs that aren't an N-th first-parent ancestor", () => {
    for (const ref of ["HEAD", "main", "abc^2", "~3", "^", ""]) {
      assert.strictEqual(parseAncestorRef(ref), undefined, ref);
    }
  });

  test("branchOfFullRef names local and remote-tracking branches, nothing else", () => {
    assert.strictEqual(branchOfFullRef("refs/heads/feature/x\n"), "feature/x");
    assert.strictEqual(branchOfFullRef("refs/remotes/origin/feature/x"), "feature/x");
    for (const name of ["refs/tags/v1.0.0", "refs/remotes/origin/HEAD", "", "\n"]) {
      assert.strictEqual(branchOfFullRef(name), undefined, JSON.stringify(name));
    }
  });

  test("a commit against its first parent is a single-commit comparison", () => {
    assert.ok(isSingleCommitComparison("4a5b452", "4a5b452^"));
    assert.ok(isSingleCommitComparison("4a5b452", "4a5b452~1"));
    assert.ok(!isSingleCommitComparison("4a5b452", "4a5b452~2"));
    assert.ok(!isSingleCommitComparison("main", "4a5b452^"));
  });

  test("a single commit is named after the commit", () => {
    assert.strictEqual(defaultComparisonLabel("repo", "4a5b452", "4a5b452^"), "repo · commit 4a5b452");
  });

  test("shortHistoryWarning: HEAD keeps 'so far', a first commit says what it shows", () => {
    assert.strictEqual(shortHistoryWarning("HEAD~10", 3), "Only 3 commits so far — the comparison shows all of them");
    assert.strictEqual(shortHistoryWarning("abc^", 1), "abc is the first commit — the comparison shows everything it added");
    assert.strictEqual(shortHistoryWarning("abc~5", 2), "abc has only 2 commits of history — the comparison shows all of them");
  });

  test("HEAD vs HEAD~N is named after the commit count", () => {
    assert.strictEqual(defaultComparisonLabel("repo", "HEAD", "HEAD~10"), "repo · last 10 commits");
    assert.strictEqual(defaultComparisonLabel("repo", "HEAD", "HEAD~1"), "repo · last 1 commit");
  });

  test("other comparisons keep the source..target name", () => {
    assert.strictEqual(defaultComparisonLabel("repo", "HEAD", "main"), "repo · HEAD..main");
    assert.strictEqual(defaultComparisonLabel("repo", "feature", "HEAD~2"), "repo · feature..HEAD~2");
    assert.strictEqual(defaultComparisonLabel("repo", "HEAD", ""), "repo · HEAD..?");
  });

  suite("emptyComparisonMessage", () => {
    test("same commit: no swap hint, since swapping shows nothing either", () => {
      const m = emptyComparisonMessage("HEAD", "main", 0);
      assert.strictEqual(m.label, "No commits beyond main yet");
      assert.ok(!m.tooltip?.includes("Swap"));
    });

    test("target ahead: says by how much, and only then suggests swapping", () => {
      assert.deepStrictEqual(emptyComparisonMessage("HEAD", "main", 3), {
        label: "Nothing new vs main · main is 3 commits ahead",
        tooltip: "Swap source and target to see what main adds.",
      });
      assert.strictEqual(emptyComparisonMessage("HEAD", "main", 1).label, "Nothing new vs main · main is 1 commit ahead");
    });

    test("unknown count: plain message, no claim either way", () => {
      assert.deepStrictEqual(emptyComparisonMessage("HEAD", "main", undefined), { label: "Nothing new vs main" });
    });
  });
});
