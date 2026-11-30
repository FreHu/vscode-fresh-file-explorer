import * as assert from "assert";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { suite, test } from "mocha";
import { AgentMediaService } from "../../agent-sessions/agentMediaService";
import { claudeCodeSource, encodeProjectDir } from "../../agent-sessions/claudeCodeSource";
import { MediaEvent, TranscriptSummary } from "../../agent-sessions/transcriptMedia";
import { TranscriptLineParser, TranscriptSource } from "../../agent-sessions/transcriptSource";

/** A made-up agent: one folder of `<session>.jsonl` files, one `{ cwd, path, action, at }` object per line. */
function toyAgentSource(transcriptsRoot: string): TranscriptSource {
  class ToyParser implements TranscriptLineParser {
    private readonly events: MediaEvent[];
    private readonly cwds: Set<string>;
    constructor(saved?: { events: MediaEvent[]; cwds: string[] }) {
      this.events = saved?.events.slice() ?? [];
      this.cwds = new Set(saved?.cwds);
    }
    addLine(line: string): void {
      const d = JSON.parse(line) as { cwd: string; path: string; action: "read" | "write"; at: string };
      this.cwds.add(d.cwd);
      this.events.push({ id: `${d.path}@${d.at}`, kind: "image", action: d.action, source: "file-tool", tool: "toy", path: d.path, timestamp: d.at, cwd: d.cwd });
    }
    summary(): TranscriptSummary {
      return { sessionUrls: [], cwds: [...this.cwds], events: this.events.slice(), stats: { lines: 0, parsedLines: 0, badJson: 0, toolResults: 0 } };
    }
    state(): unknown {
      return { events: this.events, cwds: [...this.cwds] };
    }
  }
  return {
    id: "toy-agent",
    agentName: "Toy Agent",
    parserVersion: 1,
    createParser: (saved) => new ToyParser(saved as { events: MediaEvent[]; cwds: string[] } | undefined),
    transcriptsRoot,
    candidateDirs: (names) => names.filter((n) => n === "sessions"),
    transcriptGlob: "*.jsonl",
    listTranscripts: async (dir) => (await fs.promises.readdir(dir)).filter((n) => n.endsWith(".jsonl")).map((n) => path.join(dir, n)),
  };
}

suite("agent media — several transcript sources", () => {
  test("files from each agent land in the checkout, named by agent, with an index per source", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ffe-sources-"));
    try {
      const repo = path.join(tmp, "repo");
      const homeDir = path.join(tmp, "home");
      fs.mkdirSync(path.join(repo, "shots"), { recursive: true });
      const claudeShot = path.join(repo, "shots", "claude.png");
      const toyShot = path.join(repo, "shots", "toy.png");
      fs.writeFileSync(claudeShot, "png");
      fs.writeFileSync(toyShot, "png");

      // Claude Code: a Read of claude.png in a session working in the repo.
      const projectsRoot = path.join(tmp, "claude-projects");
      const projectDir = path.join(projectsRoot, encodeProjectDir(repo));
      fs.mkdirSync(projectDir, { recursive: true });
      const base = { isSidechain: false, sessionId: "s", cwd: repo, gitBranch: "main", timestamp: "2026-01-01T10:00:00Z" };
      fs.writeFileSync(path.join(projectDir, "s.jsonl"), [
        { ...base, type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "Read", input: { file_path: claudeShot } }] } },
        { ...base, type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }] } },
        // A pasted image: no path, so it belongs to the checkout the session worked in.
        { ...base, cwd: path.join(repo, "shots"), timestamp: "2026-01-01T10:02:00Z", type: "user", imagePasteIds: [1],
          message: { role: "user", content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: Buffer.from("pasted").toString("base64") } }] } },
      ].map((l) => JSON.stringify(l)).join("\n") + "\n");

      // The toy agent: a write of toy.png.
      const toyRoot = path.join(tmp, "toy");
      fs.mkdirSync(path.join(toyRoot, "sessions"), { recursive: true });
      fs.writeFileSync(path.join(toyRoot, "sessions", "a.jsonl"), JSON.stringify({ cwd: repo, path: toyShot, action: "write", at: "2026-01-01T10:05:00Z" }) + "\n");

      const indexDir = path.join(tmp, "index");
      const service = new AgentMediaService(path.join(tmp, "snapshots"), indexDir, [claudeCodeSource({ homeDir, projectsRoot }), toyAgentSource(toyRoot)]);
      assert.ok(await service.refresh([repo]));

      const files = service.filesFor(repo, "main");
      assert.deepStrictEqual(files.map((f) => [f.name, f.labelAction, f.sightings[0].agent]), [
        ["toy.png", "write", "Toy Agent"],
        ["pasted image 1.png", "paste", "Claude Code"],
        ["claude.png", "read", "Claude Code"],
      ]);
      const pasted = await service.preview(files[1]);
      assert.ok(pasted?.fromSnapshot);
      assert.strictEqual(fs.readFileSync(pasted.path, "utf8"), "pasted");
      assert.deepStrictEqual(fs.readdirSync(indexDir).sort(), ["agent-media-index.claude-code.json", "agent-media-index.toy-agent.json"]);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
