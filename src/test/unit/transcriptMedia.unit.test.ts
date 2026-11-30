import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import { suite, test } from "mocha";
import { ClaudeCodeParser, parseTranscript } from "../../agent-sessions/claudeCodeParser";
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
    assert.deepStrictEqual(await readTranscript(sessionFile, new ClaudeCodeParser()), summary);
  });

  test("subagent transcript: events marked as sidechain", () => {
    const sub = parseTranscript(subagent);
    assert.deepStrictEqual(sub.events.map((e) => [e.source, e.path?.replace(LAB, ""), e.sidechain]), [
      ["command", "ffe-transcript-lab\\shots\\sub.png", true],
      ["embedded-image", "ffe-transcript-lab\\shots\\sub.png", true],
    ]);
  });
});

suite("transcript media — browser MCP tools", () => {
  const CWD = "D:\\lab\\repo";
  /** A tool call and its text-only result, shaped like Playwright MCP's in Claude Code transcripts. */
  function call(name: string, input: Record<string, unknown>, resultText: string): string {
    const base = { isSidechain: false, sessionId: "s", cwd: CWD, gitBranch: "main", timestamp: "2026-01-01T10:00:00Z" };
    return [
      { ...base, type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "toolu_1", name, input }] } },
      { ...base, type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content: [{ type: "text", text: resultText }] }] } },
    ].map((l) => JSON.stringify(l)).join("\n") + "\n";
  }
  const events = (text: string) => parseTranscript(text).events.map((e) => [e.action, e.source, e.path]);

  test("a screenshot tool's filename is a file it wrote, under either server name", () => {
    for (const server of ["playwright", "plugin_playwright_playwright"]) {
      const text = call(`mcp__${server}__browser_take_screenshot`, { type: "png", filename: ".scratch/claude/tooltip.png" },
        "### Result\n- [Screenshot of viewport](.scratch\\claude\\tooltip.png)");
      assert.deepStrictEqual(events(text), [["write", "file-tool", "D:\\lab\\repo\\.scratch\\claude\\tooltip.png"]]);
    }
  });

  test("without a filename, the path comes from the result's link", () => {
    const text = call("mcp__playwright__browser_take_screenshot", { type: "png" },
      "### Result\n- [Screenshot of viewport](.playwright-mcp\\page-2026-01-01T10-00-00-000Z.png)");
    assert.deepStrictEqual(events(text), [["write", "file-tool", "D:\\lab\\repo\\.playwright-mcp\\page-2026-01-01T10-00-00-000Z.png"]]);
  });

  test("page.screenshot in run_code reads like a command, escaped backslashes included", () => {
    const text = call("mcp__playwright__browser_run_code_unsafe", { code: "async (page) => { await page.screenshot({ path: 'shots\\\\runs.png' }); }" }, "### Result\nundefined");
    assert.deepStrictEqual(events(text), [["write", "command", "D:\\lab\\repo\\shots\\runs.png"]]);
  });

  test("an image the user pasted is a paste with no path, named by its paste number, its bytes found at the offset", () => {
    const data = Buffer.from("fake png bytes").toString("base64");
    const line = JSON.stringify({
      type: "user", uuid: "u1", cwd: CWD, gitBranch: "main", timestamp: "2026-01-01T10:00:00Z", imagePasteIds: [3],
      message: { role: "user", content: [{ type: "image", source: { type: "base64", media_type: "image/png", data } }, { type: "text", text: "look" }] },
    });
    const text = `${line}\n`;
    const [paste, ...rest] = parseTranscript(text).events;
    assert.deepStrictEqual(rest, []);
    assert.deepStrictEqual([paste.action, paste.path, paste.name, paste.cwd], ["paste", undefined, "pasted image 3.png", CWD]);
    const at = paste.image!.byteOffset;
    assert.strictEqual(Buffer.from(text).subarray(at, at + paste.image!.base64Length).toString(), data);
  });

  test("other MCP tools with a media path aren't writes", () => {
    assert.deepStrictEqual(events(call("mcp__playwright__browser_file_upload", { paths: ["D:\\lab\\repo\\a.png"] }, "ok")), []);
  });
});
