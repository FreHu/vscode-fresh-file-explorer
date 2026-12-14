import * as assert from "assert";
import { suite, test } from "mocha";
import { agentMediaForCheckout } from "../../agent-sessions/agentMediaEntries";
import { MediaEvent } from "../../agent-sessions/transcriptMedia";
import { RepoMediaItem } from "../../agent-sessions/transcriptScanner";

const ROOT = "D:/lab/repo";
const WT = "D:/lab/repo-wt";
const at = (minute: number, second = 0) => Date.parse(`2026-01-01T10:${String(minute).padStart(2, "0")}:${String(second).padStart(2, "0")}Z`);
/** Every file exists, last modified at 10:02:30. */
const present = () => at(2, 30);
const gone = () => undefined;

function item(path: string, minute: number, extra: Partial<MediaEvent> = {}, root = ROOT): RepoMediaItem {
  const timestamp = `2026-01-01T10:${String(minute).padStart(2, "0")}:00Z`;
  return {
    root,
    transcript: "t.jsonl",
    agent: "Claude Code",
    sessionUrls: [],
    event: { id: `${path}@${minute}`, kind: "image", action: "read", source: "file-tool", tool: "Read", path, timestamp, cwd: "D:\\lab\\repo", gitBranch: "feature", ...extra },
  };
}

suite("agent media — per checkout", () => {
  test("one entry per file, newest file first, sightings newest first", () => {
    const files = agentMediaForCheckout([
      item("D:\\lab\\repo\\a.png", 1),
      item("D:\\lab\\repo\\b.png", 2),
      item("D:\\lab\\repo\\a.png", 3, { action: "write" }),
    ], ROOT, "feature", present);
    assert.deepStrictEqual(files.map((f) => [f.path, f.sightings.length, f.labelAction]), [
      ["D:\\lab\\repo\\a.png", 2, "write"],
      ["D:\\lab\\repo\\b.png", 1, "read"],
    ]);
  });

  test("snapshots are the sightings that embed the image", () => {
    const [f] = agentMediaForCheckout([
      item("D:\\lab\\repo\\a.png", 1, { source: "embedded-image", image: { mediaType: "image/png", byteOffset: 10, base64Length: 4 } }),
      item("D:\\lab\\repo\\a.png", 2, { source: "command", action: "write" }),
    ], ROOT, "feature", present);
    assert.strictEqual(f.snapshots.length, 1);
  });

  test("a command path counts only if the file changed around the command", () => {
    const written = item("D:\\lab\\repo\\a.png", 2, { source: "command", action: "write", tool: "Bash" });
    const mentioned = item("D:\\lab\\repo\\old.png", 20, { source: "command", action: "write", tool: "Bash" });
    assert.deepStrictEqual(agentMediaForCheckout([written, mentioned], ROOT, "feature", present).map((f) => f.path), ["D:\\lab\\repo\\a.png"]);
  });

  test("a gone file stays only when a snapshot of it exists", () => {
    const snap = item("D:\\lab\\repo\\a.png", 1, { source: "embedded-image", image: { mediaType: "image/png", byteOffset: 10, base64Length: 4 } });
    const plain = item("D:\\lab\\repo\\report.html", 2, { kind: "html", action: "write", tool: "Write" });
    assert.deepStrictEqual(agentMediaForCheckout([snap, plain], ROOT, "feature", gone).map((f) => f.path), ["D:\\lab\\repo\\a.png"]);
  });

  test("other checkouts' media stays out", () => {
    assert.deepStrictEqual(agentMediaForCheckout([item("D:\\lab\\repo-wt\\a.png", 1, {}, WT)], ROOT, "feature", present), []);
  });

  test("a session inside this checkout on another branch is dropped", () => {
    assert.deepStrictEqual(agentMediaForCheckout([item("D:\\lab\\repo\\a.png", 1, { gitBranch: "main" })], ROOT, "feature", present), []);
  });

  test("a session writing in from another checkout keeps its sightings, whatever its own branch", () => {
    const files = agentMediaForCheckout([item("D:\\lab\\repo-wt\\a.png", 1, { cwd: "D:\\lab\\repo", gitBranch: "main" }, WT)], WT, "feature/wt", present);
    assert.strictEqual(files.length, 1);
  });

  test("a screenshot read right after it was taken is labelled and sorted by the write", () => {
    const files = agentMediaForCheckout([
      item("D:\\lab\\repo\\taken.png", 1, { action: "write" }),
      item("D:\\lab\\repo\\taken.png", 4),
      item("D:\\lab\\repo\\other.png", 2, { action: "write" }),
    ], ROOT, "feature", present);
    assert.deepStrictEqual(files.map((f) => [f.path, f.labelAction, f.labelTime]), [
      ["D:\\lab\\repo\\other.png", "write", "2026-01-01T10:02:00Z"],
      ["D:\\lab\\repo\\taken.png", "write", "2026-01-01T10:01:00Z"],
    ]);
  });

  test("since drops sightings before it, and files left with none", () => {
    const files = agentMediaForCheckout([
      item("D:\\lab\\repo\\old.png", 1),
      item("D:\\lab\\repo\\both.png", 1),
      item("D:\\lab\\repo\\both.png", 4),
      item("D:\\lab\\repo\\new.png", 5),
    ], ROOT, "feature", present, { since: at(3) });
    assert.deepStrictEqual(files.map(f => [f.path, f.sightings.length]), [["D:\\lab\\repo\\new.png", 1], ["D:\\lab\\repo\\both.png", 1]]);
  });

  test("until drops sightings after it: a fixed commit's work ends at its commit time", () => {
    const files = agentMediaForCheckout([
      item("D:\\lab\\repo\\before.png", 1),
      item("D:\\lab\\repo\\during.png", 3),
      item("D:\\lab\\repo\\after.png", 5),
    ], ROOT, undefined, present, { since: at(2), until: at(4) });
    assert.deepStrictEqual(files.map(f => f.path), ["D:\\lab\\repo\\during.png"]);
  });

  test("a session that recorded no branch is kept", () => {
    assert.strictEqual(agentMediaForCheckout([item("D:\\lab\\repo\\a.png", 1, { gitBranch: undefined })], ROOT, "feature", present).length, 1);
  });

  test("unknown current branch keeps everything in the checkout", () => {
    assert.strictEqual(agentMediaForCheckout([item("D:\\lab\\repo\\a.png", 1, { gitBranch: "main" })], ROOT, undefined, present).length, 1);
  });
});
