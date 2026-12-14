import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";

import { clampAncestorRef, describeSourceRef, getMergeBase } from "../git/gitCommitQueries";
import { fetchCommittedDiff } from "../branch-compare/branchCompareData";
import { createTempRepo, TempGitRepo } from "./helpers/tempGitRepo";

const EMPTY_TREE_SHA1 = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

/** `HEAD~N` in a repo with N or fewer commits means "all of history". */
suite("HEAD~N past the root commit", () => {
  let repo: TempGitRepo;
  let tmpDir: string;

  suiteSetup(() => {
    repo = createTempRepo("ffe-headoffset-");
    tmpDir = repo.dir;
    const git = repo.git;
    for (const n of [1, 2, 3]) {
      fs.writeFileSync(path.join(tmpDir, `f${n}.txt`), String(n));
      git("add", ".");
      git("commit", "-q", "-m", `c${n}`);
    }
  });

  suiteTeardown(() => repo.dispose());

  test("HEAD~N beyond the root clamps to the empty tree", async () => {
    assert.deepStrictEqual(await clampAncestorRef(tmpDir, "HEAD~10"), { ref: EMPTY_TREE_SHA1, availableCommits: 3 });
    assert.deepStrictEqual(await clampAncestorRef(tmpDir, "HEAD~3"), { ref: EMPTY_TREE_SHA1, availableCommits: 3 });
  });

  test("a HEAD~N that resolves, and other refs, are left alone", async () => {
    assert.deepStrictEqual(await clampAncestorRef(tmpDir, "HEAD~2"), { ref: "HEAD~2" });
    assert.deepStrictEqual(await clampAncestorRef(tmpDir, "no-such-branch"), { ref: "no-such-branch" });
  });

  test("the root commit's parent clamps to the empty tree, so its own change shows", async () => {
    const root = repo.git("rev-list", "--max-parents=0", "HEAD").trim();
    assert.deepStrictEqual(await clampAncestorRef(tmpDir, `${root}^`), { ref: EMPTY_TREE_SHA1, availableCommits: 1 });
    const base = await getMergeBase(tmpDir, root, `${root}^`);
    const files = (await fetchCommittedDiff(tmpDir, base, root)).map(f => `${f.status} ${f.pathInRepo}`);
    assert.deepStrictEqual(files, ["A f1.txt"]);
  });

  test("describeSourceRef: a branch by name, a SHA, tag or X~N as a fixed commit with its time", async () => {
    repo.git("branch", "feat");
    repo.git("tag", "v1", "HEAD~1");
    assert.deepStrictEqual(await describeSourceRef(tmpDir, "feat"), { branch: "feat" });
    const time = Number(repo.git("log", "-1", "--format=%ct", "HEAD~1").trim()) * 1000;
    const sha = repo.git("rev-parse", "HEAD~1").trim();
    for (const ref of [sha, sha.slice(0, 7), "v1", "HEAD~1"]) {
      assert.deepStrictEqual(await describeSourceRef(tmpDir, ref), { fixedAt: time }, ref);
    }
  });

  test("merge-base and diff against a clamped ref cover every commit", async () => {
    const base = await getMergeBase(tmpDir, "HEAD", "HEAD~10");
    assert.strictEqual(base, EMPTY_TREE_SHA1);
    const files = (await fetchCommittedDiff(tmpDir, base, "HEAD")).map(f => `${f.status} ${f.pathInRepo}`);
    assert.deepStrictEqual(files.sort(), ["A f1.txt", "A f2.txt", "A f3.txt"]);
  });
});
