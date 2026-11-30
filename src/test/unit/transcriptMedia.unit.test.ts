import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import { suite, test } from "mocha";
import { parseTranscript } from "../../agent-sessions/transcriptMedia";
import { readTranscript } from "../../agent-sessions/transcriptReader";

// Recorded from a Claude Code session following scripts/transcriptFixtures/SCRIPT.md in a throwaway
// repo, then reduced by scripts/transcriptFixtures/extract.mjs. Copied into out/ by `npm run copy:fixtures`.
const dir = path.join(__dirname, "..", "fixtures", "transcripts");
const sessionFile = path.join(dir, "lab-session.jsonl");
const session = fs.readFileSync(sessionFile, "utf8");
const subagent = fs.readFileSync(path.join(dir, "lab-subagent.jsonl"), "utf8");
const LAB = "D:\\lab\\";

suite("transcript media — recorded lab session", () => {
  const summary = parseTranscript(session);

  test("every media event, in order", () => {
    const rows = summary.events.map((e) => [e.source, e.action, e.tool, e.path?.replace(LAB, ""), e.failed === true]);
    assert.deepStrictEqual(rows, [
      ["command", "write", "Bash", "ffe-transcript-lab\\shots\\red.png", false],
      ["embedded-image", "read", "Read", "ffe-transcript-lab\\shots\\red.png", false],
      ["command", "write", "Bash", "ffe-transcript-lab\\shots\\red.png", false], // "$(pwd)/shots/red.png"
      ["embedded-image", "read", "Read", "ffe-transcript-lab\\shots\\red.png", false],
      ["file-tool", "write", "Write", "ffe-transcript-lab\\shots\\logo.svg", false],
      ["file-tool", "write", "Edit", "ffe-transcript-lab\\shots\\logo.svg", false],
      ["file-tool", "write", "Write", "ffe-transcript-lab\\pages\\index.html", false],
      // `ls shots/*.png` is a glob: no event.
      ["command", "write", "Bash", "ffe-transcript-lab\\shots\\with space.png", false],
      ["embedded-image", "read", "Read", "ffe-transcript-lab\\shots\\with space.png", false],
      ["command", "write", "Bash", "ffe-transcript-lab-wt\\shots\\wt.png", false],
      ["embedded-image", "read", "Read", "ffe-transcript-lab-wt\\shots\\wt.png", false],
      // `… && false`: the command failed after writing the file, so it still counts.
      ["command", "write", "Bash", "ffe-transcript-lab\\shots\\fail.png", true],
      // The final Read of red.png on main failed (the file only exists on feature/screens): no event.
    ]);
  });

  test("api-request-blob replaying a whole tool call (use and result) doesn't duplicate it", () => {
    // Long real sessions replay both halves; the lab session only replayed one. Rewrap a recorded pair.
    const lines = session.split("\n").filter(Boolean);
    const toolUseId = summary.events[0].id.replace(/[~#]\d+$/, "");
    const pair = lines.filter((l) => l.includes(`"${toolUseId}"`) &&/^\{"type":"(assistant|user)"/.test(l));
    assert.strictEqual(pair.length, 2);
    const replay = pair.map((l) => l.replace(/^\{"type":"(assistant|user)"/, '{"type":"api-request-blob"'));
    const replayed = parseTranscript([...lines, ...replay].join("\n"));
    assert.deepStrictEqual(replayed.events, summary.events);
  });

  test("session id and the claude.ai link from the commit trailer", () => {
    assert.strictEqual(summary.sessionId, "00000000-0000-4000-8000-000000000001");
    assert.deepStrictEqual(summary.sessionUrls, ["https://claude.ai/code/session_01FixtureSessionIdAAAAAAA"]);
  });

  test("gitBranch is the session checkout's branch, not the file's worktree", () => {
    const wt = summary.events.find((e) => e.path?.endsWith("wt.png"))!;
    assert.strictEqual(wt.gitBranch, "feature/screens");
    assert.deepStrictEqual([...new Set(summary.events.map((e) => e.gitBranch))], ["main", "feature/screens"]);
  });

  test("a gitBranch of \"HEAD\" (session outside any repo, or detached) names no branch", () => {
    const headOnly = parseTranscript(session.replace(/"gitBranch":"[^"]*"/g, "\"gitBranch\":\"HEAD\""));
    assert.ok(headOnly.events.length > 0);
    assert.deepStrictEqual([...new Set(headOnly.events.map((e) => e.gitBranch))], [undefined]);
  });

  test("embedded image offsets point at the PNG's base64 in the file", () => {
    const bytes = fs.readFileSync(sessionFile);
    for (const e of summary.events.filter((x) => x.image)) {
      const b64 = bytes.toString("ascii", e.image!.byteOffset, e.image!.byteOffset + e.image!.base64Length);
      assert.ok(Buffer.from(b64, "base64").subarray(1, 4).toString("ascii") === "PNG", `${e.id} at ${e.image!.byteOffset}`);
      assert.strictEqual(e.image!.mediaType, "image/png");
    }
  });

  test("prefilter changes nothing", () => {
    assert.deepStrictEqual(parseTranscript(session, false), summary);
  });

  test("streaming reader matches the in-memory parse, offsets included", async () => {
    assert.deepStrictEqual(await readTranscript(sessionFile), summary);
  });

  test("subagent transcript: events marked as sidechain", () => {
    const sub = parseTranscript(subagent);
    assert.deepStrictEqual(sub.events.map((e) => [e.source, e.path?.replace(LAB, ""), e.sidechain]), [
      ["command", "ffe-transcript-lab\\shots\\sub.png", true],
      ["embedded-image", "ffe-transcript-lab\\shots\\sub.png", true],
    ]);
  });
});
