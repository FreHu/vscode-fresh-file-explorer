import * as assert from "assert";
import { FilesByCommitCache, filesByCommit } from "../../fresh-files/commitTouches";
import { asAbsolutePath, AbsolutePath } from "../../pathTypes";
import { asCommitAuthor, asCommitHash, asCommitMessage, CommitTouch, FileMetadata } from "../../types";

const day = (n: number) => new Date(Date.UTC(2026, 10, n));
const touch = (hash: string, n: number, status = "M"): CommitTouch =>
  ({ status, commit: { hash: asCommitHash(hash), author: asCommitAuthor("Ada"), message: asCommitMessage(hash), date: day(n) } });
const committed = (hash: string, n: number, earlier?: CommitTouch[]): FileMetadata =>
  ({ status: "M", date: day(n), commitHash: asCommitHash(hash), isPending: false, isDeleted: false, ...(earlier ? { earlier } : {}) });
const at = (p: string) => asAbsolutePath(`/repo/${p}`);
const shape = (m: ReturnType<typeof filesByCommit>) =>
  Object.fromEntries([...m].map(([hash, entries]) => [hash, entries.map(([p, meta]) => `${meta.status} ${p.slice(p.lastIndexOf("/") + 1)}`)]));

suite("files by commit", () => {
  test("a file is under every commit that changed it, with that commit's status and date", () => {
    const files = new Map<AbsolutePath, FileMetadata>([
      [at("a.ts"), committed("c3", 3, [touch("c2", 2), touch("c1", 1, "A")])],
      [at("b.ts"), committed("c2", 2)],
    ]);
    const out = filesByCommit(files, files);
    assert.deepStrictEqual(shape(out), { c3: ["M a.ts"], c2: ["M a.ts", "M b.ts"], c1: ["A a.ts"] });
    assert.deepStrictEqual(out.get(asCommitHash("c1"))![0][1].date, day(1));
  });

  test("an uncommitted change doesn't take the file out of its commits", () => {
    const history = new Map([[at("a.ts"), committed("c2", 2, [touch("c1", 1)])]]);
    const files = new Map<AbsolutePath, FileMetadata>([
      [at("a.ts"), { isPending: true, status: "M", date: day(9) }],
      [at("new.ts"), { isPending: true, status: "??", date: day(9) }],
    ]);
    assert.deepStrictEqual(shape(filesByCommit(files, history)), { c2: ["M a.ts"], c1: ["M a.ts"] });
  });

  test("commits older than the time window are left out", () => {
    const files = new Map([[at("a.ts"), committed("c3", 3, [touch("c2", 2), touch("c1", 1)])]]);
    assert.deepStrictEqual(Object.keys(shape(filesByCommit(files, files, day(2)))), ["c3", "c2"]);
  });

  test("the cache reads a repo once, until the files or the window change", () => {
    const cache = new FilesByCommitCache();
    const files = new Map([[at("a.ts"), committed("c1", 1)]]);
    let reads = 0;
    const get = (f: typeof files, days: number | undefined) => cache.get("r", f, f, days, () => { reads++; return f; });
    get(files, undefined);
    get(files, undefined);
    assert.strictEqual(reads, 1);
    get(files, 7);
    get(new Map(files), 7);
    assert.strictEqual(reads, 3);
  });
});
