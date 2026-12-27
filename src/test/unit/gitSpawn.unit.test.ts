import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import { FULL_HASH } from "../../git/commitHash";
import { GitError, GIT_TIMEOUT_SETTING, spawnGitSettled } from "../../git/gitSpawn";
import { parseGitLogL } from "../../git/gitLogLParser";
import { spawnGitLines } from "../../git/gitLogStream";
import { execGitWithArgs } from "../../git/gitOperations";
import { createTempRepo, TempGitRepo } from "../helpers/tempGitRepo";

// Spawns real `git` against a throwaway repo. These are the regression guards
// for two defects the old per-file spawn wrappers shared: a timeout kill
// reported as "exited with code null", and rejections that were bare strings
// (so `error.message` rendered the literal "undefined" in user-facing toasts).

let tempRepo: TempGitRepo;
let repo: string;

function collect(): { onStdout(c: Buffer): void; onSuccess(): string } {
  let out = "";
  return {
    onStdout: c => {
      out += c.toString();
    },
    onSuccess: () => out,
  };
}

suite("spawnGitSettled", () => {
  suiteSetup(() => {
    tempRepo = createTempRepo("ffe-gitspawn-");
    repo = tempRepo.dir;
    fs.writeFileSync(path.join(repo, "a.txt"), "hello\n");
    tempRepo.git("add", "a.txt");
    tempRepo.git("commit", "-qm", "first");
  });

  suiteTeardown(() => tempRepo.dispose());

  test("resolves with accumulated stdout on exit 0", async () => {
    const out = await spawnGitSettled(["rev-parse", "--is-inside-work-tree"], repo, undefined, collect());
    assert.strictEqual(out.trim(), "true");
  });

  test("rejects with a GitError carrying stderr and exit code", async () => {
    await assert.rejects(
      () => spawnGitSettled(["cat-file", "-p", "deadbeefdeadbeefdeadbeefdeadbeefdeadbeef"], repo, undefined, collect()),
      (err: unknown) => {
        assert.ok(err instanceof GitError, "should be a GitError");
        assert.ok(err instanceof Error, "GitError must be an Error");
        assert.notStrictEqual(err.exitCode, 0);
        assert.strictEqual(err.signal, null);
        assert.strictEqual(err.timedOut, false);
        assert.ok(err.message.length > 0, "message must not be empty");
        return true;
      },
    );
  });

  // The old wrappers rejected with strings, so `error.message` was undefined
  // and toasts rendered the literal text "undefined".
  test("a rejected git call always yields a usable .message", async () => {
    await assert.rejects(
      () => spawnGitSettled(["cat-file", "-p", "nope"], repo, undefined, collect()),
      (err: unknown) => {
        const rendered = err instanceof Error ? err.message : String(err);
        assert.ok(!rendered.includes("undefined"), `rendered message leaked "undefined": ${rendered}`);
        return true;
      },
    );
  });

  // Every pre-existing call site renders git failures via String(err) or
  // `${err}`. Node's default would prefix "Error: "; the toString override
  // keeps those sites byte-identical.
  test("String(err) yields the bare message, not \"Error: ...\"", () => {
    const err = new GitError("boom", { args: ["status"], cwd: "/tmp" });
    assert.strictEqual(String(err), "boom");
    assert.strictEqual(`${err}`, "boom");
    assert.strictEqual(err.message, "boom");
  });

  test("a timeout kill reports actionable timeout text, not 'exited with code null'", async function () {
    this.timeout(20000);
    await assert.rejects(
      // Deterministic hang: `hash-object --stdin` reads until EOF, and spawn
      // leaves stdin an open pipe nobody closes — so the timeout always wins.
      // (A short timeout on a normal git call races the process and flakes.)
      () => spawnGitSettled(["hash-object", "--stdin"], repo, 250, collect()),
      (err: unknown) => {
        assert.ok(err instanceof GitError);
        // Timing-dependent: if git beat the 1ms timer the call resolves and
        // assert.rejects fails loudly instead of silently passing.
        assert.strictEqual(err.timedOut, true);
        assert.notStrictEqual(err.signal, null, "a killed child must report its signal");
        assert.ok(
          !err.message.includes("code null"),
          `timeout must not surface as an exit code: ${err.message}`,
        );
        assert.ok(
          err.message.includes(GIT_TIMEOUT_SETTING),
          `timeout message must name the setting to raise: ${err.message}`,
        );
        return true;
      },
    );
  });

  test("a missing git binary rejects as GitError, preserving the cause", async () => {
    await assert.rejects(
      () => spawnGitSettled(["status"], path.join(repo, "does-not-exist"), undefined, collect()),
      (err: unknown) => {
        assert.ok(err instanceof GitError, "spawn failures must be GitErrors too");
        assert.ok(err.cause !== undefined, "the underlying spawn error must be preserved");
        return true;
      },
    );
  });

  test("onFinish runs before the exit status is judged, so trailing output is not lost", async () => {
    let finished = false;
    await assert.rejects(
      () =>
        spawnGitSettled(["cat-file", "-p", "nope"], repo, undefined, {
          onStdout: () => undefined,
          onFinish: () => {
            finished = true;
          },
          onSuccess: () => undefined,
        }),
      () => true,
    );
    assert.strictEqual(finished, true, "onFinish must fire even when git exits non-zero");
  });
});

// A user's git config changes git's default output; every parser expects the defaults.
suite("spawnGitSettled ignores git config that would break parsing", () => {
  let hostile: TempGitRepo;

  suiteSetup(() => {
    hostile = createTempRepo("ffe-gitconfig-");
    fs.writeFileSync(path.join(hostile.dir, "a.txt"), "one\n");
    hostile.git("add", "a.txt");
    hostile.git("commit", "-qm", "first");
    fs.writeFileSync(path.join(hostile.dir, "a.txt"), "two\n");
    hostile.git("commit", "-qam", "second");
    for (const [key, value] of [
      ["log.abbrevCommit", "true"],
      ["format.pretty", "oneline"],
      ["log.date", "relative"],
      ["log.decorate", "full"],
      ["diff.noprefix", "true"],
      ["color.ui", "always"],
    ]) {
      hostile.git("config", key, value);
    }
  });

  suiteTeardown(() => hostile.dispose());

  const run = (...args: string[]) => spawnGitSettled(args, hostile.dir, undefined, collect());

  test("git log keeps full-hash headers, absolute dates, no decorations or colour", async () => {
    const out = await run("log", "-1");
    assert.match(out, new RegExp(`^commit ${FULL_HASH}\\n`));
    assert.match(out, /^Date: {3}\w{3} \w{3} \d+ /m);
    assert.doesNotMatch(out, /\x1b\[|\(HEAD|ago/);
  });

  test("git log -L output parses into every commit", async () => {
    const out = await run("log", "--use-mailmap", "-L", "1,1:a.txt");
    const commits = parseGitLogL(out);
    assert.deepStrictEqual(commits.map(c => c.message.trim()), ["second", "first"]);
    assert.ok(commits.every(c => new RegExp(`^${FULL_HASH}$`).test(c.hash) && !Number.isNaN(c.date.getTime())));
  });

  test("git diff keeps the a/ and b/ prefixes", async () => {
    const out = await run("diff", "HEAD~1", "HEAD");
    assert.match(out, /^diff --git a\/a\.txt b\/a\.txt$/m);
  });
});

suite("git output keeps UTF-8 characters split between stdout chunks", () => {
  // Two-byte characters after one ASCII byte: pipe chunks end at even sizes, so
  // each chunk edge cuts a character in half.
  const line = "x" + "č".repeat(300_000);
  let utf8Repo: TempGitRepo;

  suiteSetup(() => {
    utf8Repo = createTempRepo("ffe-utf8-");
    fs.writeFileSync(path.join(utf8Repo.dir, "big.txt"), `${line}\nlast\n`);
    utf8Repo.git("add", "big.txt");
    utf8Repo.git("commit", "-qm", "big");
  });

  suiteTeardown(() => utf8Repo.dispose());

  test("execGitWithArgs", async () => {
    const out = await execGitWithArgs(["show", "HEAD:big.txt"], utf8Repo.dir);
    assert.strictEqual(out, `${line}\nlast\n`);
  });

  test("spawnGitLines", async () => {
    const lines: string[] = [];
    await spawnGitLines(["show", "HEAD:big.txt"], utf8Repo.dir, undefined, l => lines.push(l));
    assert.deepStrictEqual(lines, [line, "last"]);
  });
});
