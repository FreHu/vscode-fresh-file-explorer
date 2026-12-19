import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import { getBranchFileDeletedHunks, runGitBlamePorcelain } from "../../git/gitCommitQueries";
import { parseBranchHunks, parseGitBlamePorcelain } from "../../git/blameDiffParsers";
import { UNCOMMITTED_SHA } from "../../heatmap/blameHeatmapCompute";
import { createTempRepo, type TempGitRepo } from "../helpers/tempGitRepo";

/** An editor buffer with two unsaved lines typed above a committed file, which is unchanged on disk. */
suite("blame heatmap reads the editor buffer", () => {
  let repo: TempGitRepo;
  let base: string;
  const buffer = "typed 1\ntyped 2\none\ntwo\nfour\n";

  setup(() => {
    repo = createTempRepo("ffe-blame-buffer-");
    fs.writeFileSync(path.join(repo.dir, "f.txt"), "one\ntwo\n");
    repo.git("add", "f.txt");
    repo.git("commit", "-qm", "base");
    base = repo.git("rev-parse", "HEAD").trim();
    fs.writeFileSync(path.join(repo.dir, "f.txt"), "one\ntwo\nthree\nfour\n");
    repo.git("commit", "-qam", "branch");
  });

  teardown(() => repo.dispose());

  test("blame gives the typed lines to no commit and keeps the committed lines below them", async () => {
    const lines = parseGitBlamePorcelain(await runGitBlamePorcelain(repo.dir, "f.txt", buffer));
    const byLine = new Map(lines.map(l => [l.lineIndex, l.sha]));
    assert.strictEqual(lines.length, 5);
    assert.strictEqual(byLine.get(0), UNCOMMITTED_SHA);
    assert.strictEqual(byLine.get(1), UNCOMMITTED_SHA);
    assert.notStrictEqual(byLine.get(2), UNCOMMITTED_SHA);
    assert.notStrictEqual(byLine.get(4), UNCOMMITTED_SHA);
  });

  test("the baseline diff numbers added and deleted lines as the buffer has them", async () => {
    const hunks = parseBranchHunks(await getBranchFileDeletedHunks(repo.dir, base, "f.txt", buffer));
    assert.deepStrictEqual([...hunks.addedLines].sort(), [1, 2, 5]);
    assert.deepStrictEqual(hunks.deletions, []);
  });

  test("a buffer with CRLF line endings diffs like the same text with LF", async () => {
    const hunks = parseBranchHunks(await getBranchFileDeletedHunks(repo.dir, base, "f.txt", buffer.replace(/\n/g, "\r\n")));
    assert.deepStrictEqual([...hunks.addedLines].sort(), [1, 2, 5]);
  });

  test("a file missing at the baseline diffs as all additions", async () => {
    fs.writeFileSync(path.join(repo.dir, "g.txt"), "a\n");
    repo.git("add", "g.txt");
    repo.git("commit", "-qm", "add g");
    const hunks = parseBranchHunks(await getBranchFileDeletedHunks(repo.dir, base, "g.txt", "a\nb\n"));
    assert.deepStrictEqual([...hunks.addedLines].sort(), [1, 2]);
  });
});
