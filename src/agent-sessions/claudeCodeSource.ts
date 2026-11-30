// Where Claude Code keeps its session transcripts and how it names their folders.
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { CLAUDE_CODE_PARSER_VERSION, ClaudeCodeParser, ClaudeCodeParserState } from "./claudeCodeParser";
import { comparablePath, meaningfulAncestors } from "./transcriptIndex";
import { TranscriptSource } from "./transcriptSource";

/** Where Claude Code keeps transcripts: `$CLAUDE_CONFIG_DIR/projects`, else `~/.claude/projects`. */
export function claudeProjectsRoot(env: Record<string, string | undefined>, homeDir: string): string {
  return path.join(env.CLAUDE_CONFIG_DIR || path.join(homeDir, ".claude"), "projects");
}

/** Claude Code's folder name for a working directory under ~/.claude/projects (lossy: every non-alphanumeric becomes `-`). */
export function encodeProjectDir(cwd: string): string {
  return cwd.replace(/[^a-zA-Z0-9]/g, "-");
}

/**
 * Project folders whose sessions started inside a repo root, or in one of its meaningful ancestors
 * (a session in `D:\work` that edits `D:\work\app`). The encoding is lossy, so this only
 * narrows the set; `isSessionRelevant` decides on the real cwd.
 */
export function candidateProjectDirs(dirNames: readonly string[], repoRoots: readonly string[], homeDir: string): string[] {
  const exact = new Set<string>();
  const prefixes: string[] = [];
  for (const root of repoRoots) {
    const self = encodeProjectDir(comparablePath(root)).toLowerCase();
    exact.add(self);
    prefixes.push(self + "-");
    for (const a of meaningfulAncestors(root, homeDir)) { exact.add(encodeProjectDir(a).toLowerCase()); }
  }
  return dirNames.filter((name) => {
    const n = name.toLowerCase();
    return exact.has(n) || prefixes.some((p) => n.startsWith(p));
  });
}

/** Lists a project folder's session transcripts, and its sessions' subagent transcripts (`<session>/subagents/*.jsonl`). */
async function listProjectTranscripts(dir: string): Promise<string[]> {
  const out: string[] = [];
  const entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const e of entries) {
    if (e.isFile() && e.name.endsWith(".jsonl")) {
      out.push(path.join(dir, e.name));
    } else if (e.isDirectory()) {
      const sub = path.join(dir, e.name, "subagents");
      for (const s of await fs.promises.readdir(sub).catch(() => [])) {
        if (s.endsWith(".jsonl")) { out.push(path.join(sub, s)); }
      }
    }
  }
  return out;
}

/** Claude Code's transcripts. `projectsRoot` overrides where they are (tests); by default it follows `CLAUDE_CONFIG_DIR`. */
export function claudeCodeSource(
  { env = process.env, homeDir = os.homedir(), projectsRoot }: { env?: Record<string, string | undefined>; homeDir?: string; projectsRoot?: string } = {},
): TranscriptSource {
  return {
    id: "claude-code",
    agentName: "Claude Code",
    parserVersion: CLAUDE_CODE_PARSER_VERSION,
    createParser: (saved) => new ClaudeCodeParser(saved as ClaudeCodeParserState | undefined),
    transcriptsRoot: projectsRoot ?? claudeProjectsRoot(env, homeDir),
    candidateDirs: candidateProjectDirs,
    transcriptGlob: "{*.jsonl,*/subagents/*.jsonl}",
    listTranscripts: listProjectTranscripts,
  };
}
