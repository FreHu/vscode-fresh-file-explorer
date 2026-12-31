import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import { suite, suiteSetup, suiteTeardown, test } from "mocha";
import { fetchComparisonFiles } from "../../branch-compare/comparisonFiles";
import { HEAD_SOURCE } from "../../branch-compare/comparisonFiles";
import { FreshLineCounts, LazyLineCounts, holdRedraws } from "../../fresh-files/lazyLineCounts";
import { CommitLineCounts, diffLineCounts, parseNumstatZ, untrackedLineCounts } from "../../git/lineCounts";
import { asAbsolutePath, normalizePath } from "../../pathTypes";
import { asCommitHash, type FileMetadata } from "../../types";
import { createTempRepo, type TempGitRepo } from "../helpers/tempGitRepo";

suite("line counts", () => {
  let repo: TempGitRepo;
  const write = (name: string, content: string | Buffer) => fs.writeFileSync(path.join(repo.dir, name), content);
  const lines = (n: number, prefix = "line") => Array.from({ length: n }, (_, i) => `${prefix} ${i}\n`).join("");
  const commit = (message: string): string => {
    repo.git("add", "-A");
    repo.git("commit", "-qm", message);
    return repo.git("rev-parse", "--short", "HEAD").trim();
  };
  let first = "", second = "", third = "";

  suiteSetup(() => {
    repo = createTempRepo("ffe-lines-");
    write("a.txt", lines(10));
    write("old name.txt", lines(20));
    write("image.bin", Buffer.from([1, 0, 2]));
    first = commit("first");
    write("a.txt", lines(12));
    repo.git("mv", "old name.txt", "žltý.txt");
    write("žltý.txt", `${lines(20)}more\n`);
    second = commit("second");
    write("a.txt", lines(7));
    write("image.bin", Buffer.from([1, 0, 3]));
    third = commit("third");
  });
  suiteTeardown(() => repo.dispose());

  test("a rename is under its new path, a binary file has no counts", () => {
    const seen: unknown[] = [];
    parseNumstatZ("3\t1\ta b.ts\0-\t-\tx.png\0" + "2\t0\t\0old.ts\0new.ts\0" + "1\t1\tz.ts\0", (p, c) => seen.push([p, c.added, c.deleted]));
    assert.deepStrictEqual(seen, [["a b.ts", 3, 1], ["new.ts", 2, 0], ["z.ts", 1, 1]]);
  });

  test("each commit's counts are its own, asked by short hash, renames and first commit included", async () => {
    const counts = new CommitLineCounts();
    assert.strictEqual(counts.get(repo.dir, first, "a.txt"), undefined);
    await counts.load(repo.dir, [third, first, second]);
    assert.deepStrictEqual(counts.get(repo.dir, first, "a.txt"), { added: 10, deleted: 0 });
    assert.deepStrictEqual(counts.get(repo.dir, second, "a.txt"), { added: 2, deleted: 0 });
    assert.deepStrictEqual(counts.get(repo.dir, second, "žltý.txt"), { added: 1, deleted: 0, renamedFrom: "old name.txt" });
    assert.deepStrictEqual(counts.get(repo.dir, third, "a.txt"), { added: 0, deleted: 5 });
    assert.deepStrictEqual(counts.get(repo.dir, third, "image.bin"), { added: 0, deleted: 0 });
  });

  test("a commit git can't read isn't asked for again", async () => {
    const counts = new CommitLineCounts();
    await counts.load(repo.dir, ["deadbeef"]);
    assert.strictEqual(counts.get(repo.dir, "deadbeef", "a.txt"), undefined);
    assert.strictEqual(counts.isMissing(repo.dir, "deadbeef"), false);
  });

  test("a Fresh Files row fills in once its commit is counted, and the tree draws again", async () => {
    const fresh = new FreshLineCounts();
    const file = asAbsolutePath(path.join(repo.dir, "a.txt"));
    const metadata: FileMetadata = { commitHash: asCommitHash(second), isPending: false };
    await new Promise<void>(resolve => {
      fresh.connect(() => [normalizePath(repo.dir)], resolve);
      assert.strictEqual(fresh.fill(file, metadata, true), false);
    });
    // Another object for the same change, as a filter makes: the counts are kept, not asked for.
    const again: FileMetadata = { commitHash: asCommitHash(second), isPending: false };
    assert.strictEqual(fresh.fill(file, again, false), true);
    assert.deepStrictEqual([again.linesAdded, again.linesDeleted], [2, 0]);
  });

  test("the tree isn't drawn again while a row is being revealed", async () => {
    const events: string[] = [];
    const drawn = new Promise<void>(resolve => {
      const lazy = new LazyLineCounts(() => { events.push("drawn"); resolve(); }, new CommitLineCounts());
      void holdRedraws(async () => {
        lazy.read(repo.dir, first, "a.txt", true);
        await new Promise(done => setTimeout(done, 400));
        events.push("revealed");
      });
    });
    await drawn;
    assert.deepStrictEqual(events, ["revealed", "drawn"]);
  });

  test("pending changes: a rename has counts, and a new file counts as git would", async () => {
    repo.git("mv", "a.txt", "b.txt");
    write("b.txt", lines(9));
    write("new.txt", "one\ntwo\n");
    write("open.txt", "one\ntwo");
    write("new.bin", Buffer.from([0, 10, 10]));
    try {
      assert.deepStrictEqual((await diffLineCounts(repo.dir, "HEAD")).get("b.txt"), { added: 2, deleted: 0, renamedFrom: "a.txt" });
      assert.deepStrictEqual(await untrackedLineCounts(path.join(repo.dir, "new.txt")), { added: 2, deleted: 0 });
      assert.deepStrictEqual(await untrackedLineCounts(path.join(repo.dir, "open.txt")), { added: 2, deleted: 0 });
      assert.strictEqual(await untrackedLineCounts(path.join(repo.dir, "new.bin")), undefined);

      // The comparison's rows count the diff they open: from the base to the working tree.
      const { files, commitFiles } = await fetchComparisonFiles(asAbsolutePath(repo.dir), first, HEAD_SOURCE, { withCommitInfo: true });
      const of = (rows: typeof files, p: string, touch?: string) => {
        const row = rows.find(f => f.pathInRepo === p && f.touch === touch);
        return row && [row.linesAdded, row.linesDeleted];
      };
      assert.deepStrictEqual(of(files, "b.txt"), [0, 1]);
      assert.deepStrictEqual(of(files, "žltý.txt"), [1, 0]);
      assert.deepStrictEqual(of(files, "new.txt"), [2, 0]);
      assert.deepStrictEqual(of(commitFiles!, "b.txt", "pending"), [2, 0]);
      assert.deepStrictEqual(of(commitFiles!, "new.txt", "pending"), [2, 0]);
    } finally {
      repo.git("reset", "-q", "--hard");
      repo.git("clean", "-qfd");
    }
  });
});
