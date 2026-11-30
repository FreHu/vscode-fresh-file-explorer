import * as assert from "assert";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { suite, test } from "mocha";
import { parseTranscript } from "../../agent-sessions/claudeCodeParser";
import { candidateProjectDirs, claudeCodeSource, claudeProjectsRoot, encodeProjectDir } from "../../agent-sessions/claudeCodeSource";
import { expandHome, isSameOrInside, isSessionRelevant, owningRoot } from "../../agent-sessions/transcriptIndex";
import { IncrementalTranscripts } from "../../agent-sessions/transcriptReader";
import { scanRepoMedia } from "../../agent-sessions/transcriptScanner";

const WIN_HOME = "C:\\Users\\x";

suite("transcript index — project folders", () => {
  const dirs = ["D--lab", "d--lab-repo", "D--lab-repo-wt", "D--lab-repo-docs", "D--lab-other", "D--", "C--Users-x"];

  test("encoding matches Claude Code's folder names", () => {
    assert.strictEqual(encodeProjectDir("D:\\lab\\repo"), "D--lab-repo");
    assert.strictEqual(encodeProjectDir("/home/u/my_app"), "-home-u-my-app");
  });

  test("the repo, folders below it, and ancestors; drive-letter case ignored", () => {
    assert.deepStrictEqual(candidateProjectDirs(dirs, ["D:\\lab\\repo"], WIN_HOME), ["D--lab", "d--lab-repo", "D--lab-repo-wt", "D--lab-repo-docs"]);
  });

  test("a sibling repo is not a candidate", () => {
    assert.ok(!candidateProjectDirs(dirs, ["D:/lab/repo"], WIN_HOME).includes("D--lab-other"));
  });

  test("home and file system roots are never ancestors (sessions there span every project)", () => {
    const posix = ["-", "-home", "-home-u", "-home-u-code", "-home-u-code-app", "-home-u-code-app-wt"];
    assert.deepStrictEqual(candidateProjectDirs(posix, ["/home/u/code/app"], "/home/u"), ["-home-u-code", "-home-u-code-app", "-home-u-code-app-wt"]);
    assert.deepStrictEqual(candidateProjectDirs(["C--Users-x", "C--Users-x-app"], ["C:\\Users\\x\\app"], WIN_HOME), ["C--Users-x-app"]);
  });
});

suite("transcript index — relevance and ownership", () => {
  test("session inside, above, or unrelated to the repo", () => {
    assert.ok(isSessionRelevant(["D:\\lab\\repo\\src"], ["d:/lab/repo"], WIN_HOME));
    assert.ok(isSessionRelevant(["D:\\lab"], ["d:/lab/repo"], WIN_HOME));
    assert.ok(!isSessionRelevant(["D:\\lab\\repo-old"], ["d:/lab/repo"], WIN_HOME));
  });

  test("a session in the home directory or a drive root is not relevant by position alone", () => {
    assert.ok(!isSessionRelevant(["/home/u"], ["/home/u/code/app"], "/home/u"));
    assert.ok(!isSessionRelevant(["D:\\"], ["D:\\lab\\repo"], WIN_HOME));
    assert.ok(isSessionRelevant(["/home/u", "/home/u/code/app"], ["/home/u/code/app"], "/home/u"), "it is once it cds into the repo");
  });

  test("case: folded for drive paths and on macOS, kept on Linux", () => {
    assert.ok(isSameOrInside("D:\\Lab\\Repo\\a.png", "d:/lab/repo", "linux"));
    assert.ok(isSameOrInside("/Users/u/Repo/a.png", "/Users/u/repo", "darwin"));
    assert.ok(!isSameOrInside("/home/u/Repo/a.png", "/home/u/repo", "linux"));
  });

  test("projects folder honours CLAUDE_CONFIG_DIR", () => {
    assert.strictEqual(claudeProjectsRoot({ CLAUDE_CONFIG_DIR: path.join("cfg", "claude") }, "home"), path.join("cfg", "claude", "projects"));
    assert.strictEqual(claudeProjectsRoot({}, "home"), path.join("home", ".claude", "projects"));
  });

  test("~ expands against the home dir, in its separator style", () => {
    assert.strictEqual(expandHome("~/shots/a.png", "/home/u"), "/home/u/shots/a.png");
    assert.strictEqual(expandHome("~/shots/a.png", "C:\\Users\\u"), "C:\\Users\\u\\shots\\a.png");
    assert.strictEqual(expandHome("~other/a.png", "/home/u"), "~other/a.png");
  });

  test("innermost root wins (worktree inside the repo)", () => {
    const roots = ["D:/lab/repo", "D:/lab/repo/.wt/feature"];
    assert.strictEqual(owningRoot("D:\\lab\\repo\\.wt\\feature\\a.png", roots), "D:/lab/repo/.wt/feature");
    assert.strictEqual(owningRoot("D:\\lab\\repo\\a.png", roots), "D:/lab/repo");
    assert.strictEqual(owningRoot("D:\\lab\\elsewhere\\a.png", roots), undefined);
  });
});

suite("transcript reader — incremental reads", () => {
  const fixture = fs.readFileSync(path.join(__dirname, "..", "fixtures", "transcripts", "lab-session.jsonl"));

  test("reading a growing file in pieces equals one full parse, even when cut mid-line and mid-character", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ffe-transcript-"));
    const file = path.join(dir, "s.jsonl");
    try {
      const store = new IncrementalTranscripts(claudeCodeSource());
      const multiByte = fixture.findIndex((b) => b >= 0x80);
      assert.ok(multiByte > 0, "fixture needs a multi-byte character for this test");
      const cuts = [0, 1000, 1001, multiByte + 1, Math.floor(fixture.length / 2), fixture.length - 3, fixture.length].sort((a, b) => a - b);
      for (let i = 1; i < cuts.length; i++) {
        fs.appendFileSync(file, fixture.subarray(cuts[i - 1], cuts[i]));
        await store.read(file, cuts[i]);
      }
      assert.deepStrictEqual(await store.read(file, fixture.length), parseTranscript(fixture.toString("utf8")));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a file that shrank is parsed from the start", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ffe-transcript-"));
    const file = path.join(dir, "s.jsonl");
    try {
      const store = new IncrementalTranscripts(claudeCodeSource());
      fs.writeFileSync(file, fixture);
      await store.read(file, fixture.length);
      const firstLines = fixture.subarray(0, fixture.indexOf(0x0a, 5000) + 1);
      fs.writeFileSync(file, firstLines);
      assert.deepStrictEqual(await store.read(file, firstLines.length), parseTranscript(firstLines.toString("utf8")));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test("saved state resumes in a new store, through JSON, mid tool call", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ffe-transcript-"));
    const file = path.join(dir, "s.jsonl");
    try {
      // Cut right after the tool_use behind the first media event: its result comes after the cut,
      // so the event exists only if the pending call survives the save.
      const toolUseId = parseTranscript(fixture.toString("utf8")).events[0].id.replace(/[~#]\d+$/, "");
      const cut = fixture.indexOf(0x0a, fixture.indexOf(Buffer.from(`"id":"${toolUseId}"`))) + 1;
      fs.writeFileSync(file, fixture.subarray(0, cut));
      const first = new IncrementalTranscripts(claudeCodeSource());
      await first.read(file, cut);
      assert.ok(first.hasUnsavedChanges);
      const saved = JSON.parse(JSON.stringify(first.save()));
      assert.ok(!first.hasUnsavedChanges);

      fs.appendFileSync(file, fixture.subarray(cut));
      const second = new IncrementalTranscripts(claudeCodeSource());
      assert.ok(second.restore(saved));
      assert.deepStrictEqual(await second.read(file, fixture.length), parseTranscript(fixture.toString("utf8")));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test("state saved by another parser version, or another source, is ignored", () => {
    const source = claudeCodeSource();
    assert.ok(!new IncrementalTranscripts(source).restore({ source: source.id, version: -1, files: {} }));
    assert.ok(!new IncrementalTranscripts(source).restore({ source: "other-agent", version: source.parserVersion, files: {} }));
    assert.ok(new IncrementalTranscripts(source).restore({ source: source.id, version: source.parserVersion, files: {} }));
    assert.ok(!new IncrementalTranscripts(claudeCodeSource()).restore("garbage"));
  });
});

suite("transcript scanner — rescanning only changed transcripts", () => {
  const fixture = fs.readFileSync(path.join(__dirname, "..", "fixtures", "transcripts", "lab-session.jsonl"));
  const full = parseTranscript(fixture.toString("utf8"));
  const root = full.cwds[0];
  const half = fixture.indexOf(0x0a, Math.floor(fixture.length / 2)) + 1;
  const eventIds = (items: { event: { id: string }; transcript: string }[]) => items.map(i => `${path.basename(i.transcript)}:${i.event.id}`).sort();

  test("reads the changed and new transcripts, and leaves the others as last read", async () => {
    const projectsRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ffe-projects-"));
    const dir = path.join(projectsRoot, encodeProjectDir(root));
    const homeDir = path.join(projectsRoot, "home");
    const opts = { homeDir };
    const source = claudeCodeSource({ homeDir, projectsRoot });
    const a = path.join(dir, "a.jsonl");
    const b = path.join(dir, "b.jsonl");
    const c = path.join(dir, "c", "subagents", "agent-1.jsonl");
    try {
      fs.mkdirSync(path.dirname(c), { recursive: true });
      fs.writeFileSync(a, fixture.subarray(0, half));
      fs.writeFileSync(b, fixture.subarray(0, half));
      const store = new IncrementalTranscripts(source);
      await scanRepoMedia([root], store, opts);

      fs.appendFileSync(a, fixture.subarray(half));
      fs.appendFileSync(b, fixture.subarray(half));
      fs.writeFileSync(c, fixture);
      const targeted = await scanRepoMedia([root], store, { ...opts, changed: new Set([b, c]) });

      // What a full scan would see if a.jsonl had not grown.
      fs.writeFileSync(a, fixture.subarray(0, half));
      const expected = await scanRepoMedia([root], new IncrementalTranscripts(source), opts);
      assert.ok(expected.items.some(i => i.transcript === c), "fixture needs media events for this test");
      assert.ok(parseTranscript(fixture.subarray(0, half).toString("utf8")).events.length < full.events.length,
        "fixture needs media events after the cut, or skipping a.jsonl would go unnoticed");
      assert.deepStrictEqual(eventIds(targeted.items), eventIds(expected.items));
    } finally {
      fs.rmSync(projectsRoot, { recursive: true, force: true });
    }
  });
});
