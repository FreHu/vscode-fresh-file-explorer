import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import { CommitLineCounts } from "../../git/lineCounts";
import { countCommitLines, countRepoLines, isLockfile, listRepoFiles } from "../../stonks/stonksLineCounts";
import type { StonksLineCounts } from "../../webview/messages";
import { createTempRepo, type TempGitRepo } from "../helpers/tempGitRepo";

suite("CodeStonks line counts", () => {
  let repo: TempGitRepo;
  let first = "", second = "", third = "";
  const commit = (files: Record<string, string>): string => {
    for (const [name, content] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(repo.dir, name)), { recursive: true });
      fs.writeFileSync(path.join(repo.dir, name), content);
    }
    repo.git("add", "-A");
    repo.git("commit", "-qm", "change");
    return repo.git("rev-parse", "--short", "HEAD").trim();
  };

  suiteSetup(() => {
    repo = createTempRepo("ffe-stonks-lines-");
    first = commit({ "a.ts": "1\n2\n3\n", "web/package-lock.json": "x\n".repeat(500), ".gitattributes": "gen/** linguist-generated\n", "gen/api.ts": "y\n".repeat(400) });
    second = commit({ "a.ts": "1\n2\nthree\nfour\n" });
    third = commit({ "a.ts": "1\n2\nthree\n", "a.test.ts": "x\n".repeat(6), "tests/a.snap": "s\n".repeat(50) });
  });
  suiteTeardown(() => repo.dispose());

  const count = async (hashes: string[], counts = new CommitLineCounts(), isLive = () => true, perFile = false) => {
    const updates: StonksLineCounts[] = [];
    await countCommitLines(repo.dir, hashes, counts, perFile, isLive, u => updates.push(u));
    return updates;
  };

  test("lockfiles are told by name, in any folder", () => {
    assert.deepStrictEqual(["go.sum", "web/yarn.lock", "src/lock.ts"].map(isLockfile), [true, true, false]);
  });

  test("a commit's lines leave out lockfiles and generated files", async () => {
    // a.ts and .gitattributes
    assert.deepStrictEqual(await count([second, first]), [{ lines: { [second]: [2, 1, 3, 0], [first]: [4, 0, 3, 0] }, left: 0, failed: 0 }]);
  });

  test("asked for files, it sends the written ones too", async () => {
    const [update] = await count([second], undefined, undefined, true);
    assert.deepStrictEqual(update.files, { [second]: [["a.ts", 2, 1]] });
    assert.ok((await listRepoFiles(repo.dir, "HEAD")).includes("gen/api.ts"));
  });

  test("the repo's size leaves them out too, and the commits add up to it", async () => {
    assert.strictEqual(await countRepoLines(repo.dir, second), 5);
    assert.strictEqual(await countRepoLines(repo.dir, first), 4);
  });

  test("test lines are told apart from other code; a snapshot is neither", async () => {
    const [{ lines }] = await count([third]);
    assert.deepStrictEqual(lines[third], [56, 1, 7, 6]);
  });

  test("commits counted before come first, on their own", async () => {
    const counts = new CommitLineCounts();
    await count([first], counts);
    const updates = await count([second, first], counts);
    assert.deepStrictEqual(updates.map(u => [Object.keys(u.lines), u.left]), [[[first], 1], [[second], 0]]);
  });

  test("a commit git can't read is reported, also when asked again", async () => {
    const counts = new CommitLineCounts();
    for (let i = 0; i < 2; i++) {
      assert.deepStrictEqual((await count(["deadbeef"], counts)).at(-1), { lines: {}, left: 0, failed: 1 });
    }
  });

  test("a chart that moved on gets nothing", async () => {
    assert.deepStrictEqual(await count([first], undefined, () => false), []);
  });
});
