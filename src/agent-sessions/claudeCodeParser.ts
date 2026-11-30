// Reads Claude Code session transcripts (~/.claude/projects/<encoded cwd>/<session>.jsonl).
// The format is undocumented: anything unrecognised is skipped, never thrown.

import { commandCwd, MediaEvent, mediaKindFromPath, mediaPathsInCommand, resolveTranscriptPath, TranscriptSummary, utf8OffsetOf } from "./transcriptMedia";
import { TranscriptLineParser } from "./transcriptSource";

const WRITE_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);
/** Browser MCP screenshot tools (Playwright's `browser_take_screenshot`, Chrome DevTools' `take_screenshot`), under any server name. */
const SCREENSHOT_TOOL = /^mcp__.+__(?:browser_)?take_screenshot$/;
/** Playwright MCP's code runners: their `code` is read like a shell command (`page.screenshot({ path })`). */
const RUN_CODE_TOOL = /^mcp__.+__browser_run_code(?:_unsafe)?$/;
/** A markdown link to a media file in a tool's text result: `[Screenshot of viewport](shots\a.png)`. */
const RESULT_MEDIA_LINK = /\]\(([^)\n]+\.(?:png|jpe?g|webp))\)/i;

/** Substrings without which a line can't contribute anything: lets the reader skip JSON.parse. */
const INTERESTING = ['"tool_use"', '"tool_result"', '"imagePasteIds"', '"remote_session_change"', '"bridge-session"'];

export function mightBeInteresting(line: string): boolean {
  return INTERESTING.some((s) => line.includes(s));
}

export interface PendingUse {
  tool: string;
  path?: string;
  command?: string;
  cwd?: string;
  gitBranch?: string;
  timestamp?: string;
}

/**
 * Bump whenever parsing rules change what a transcript yields: saved parser states from an
 * older version are discarded and their transcripts read again from the start.
 */
export const CLAUDE_CODE_PARSER_VERSION = 4;

/**
 * Reads a transcript's `gitBranch`, or undefined when it names no branch. Claude Code writes
 * "HEAD" then: a session started outside any repo (a folder holding several), or a detached HEAD.
 */
function branchName(value: unknown): string | undefined {
  const branch = str(value);
  return branch === "HEAD" ? undefined : branch;
}

/** Everything a parser carries between lines, as plain JSON: lets a later session resume mid-file. */
export interface ClaudeCodeParserState {
  pending: [string, PendingUse][];
  urls: string[];
  cwds: string[];
  sessionId?: string;
  events: MediaEvent[];
  stats: TranscriptSummary["stats"];
}

/** Stateful: pairs each tool_use with its tool_result across lines. Feed lines in file order. */
export class ClaudeCodeParser implements TranscriptLineParser {
  private readonly pending: Map<string, PendingUse>;
  private readonly urls: Set<string>;
  private readonly cwds: Set<string>;
  private sessionId: string | undefined;
  private readonly events: MediaEvent[];
  private readonly stats: TranscriptSummary["stats"];
  private readonly prefilter: boolean;

  /** @param prefilter skips JSON.parse on lines that can't matter (same output, cheaper); off only to test that. */
  constructor(state?: ClaudeCodeParserState, { prefilter = true }: { prefilter?: boolean } = {}) {
    this.prefilter = prefilter;
    this.pending = new Map(state?.pending);
    this.urls = new Set(state?.urls);
    this.cwds = new Set(state?.cwds);
    this.sessionId = state?.sessionId;
    this.events = state?.events.slice() ?? [];
    this.stats = state ? { ...state.stats } : { lines: 0, parsedLines: 0, badJson: 0, toolResults: 0 };
  }

  state(): ClaudeCodeParserState {
    return { pending: [...this.pending], urls: [...this.urls], cwds: [...this.cwds], sessionId: this.sessionId, events: this.events.slice(), stats: { ...this.stats } };
  }

  /** @param byteOffset where the line starts in the file, so embedded images can be re-read later. */
  addLine(line: string, byteOffset = 0): void {
    this.stats.lines++;
    if (this.prefilter && !mightBeInteresting(line)) { return; }
    let d: Raw;
    try {
      d = asRaw(JSON.parse(line));
    } catch {
      this.stats.badJson++;
      return;
    }
    this.stats.parsedLines++;
    const sessionId = str(d.sessionId);
    if (sessionId) { this.sessionId ??= sessionId; }
    const bridge = d.type === "bridge-session" ? /^cse_(\w+)$/.exec(str(d.bridgeSessionId) ?? "") : null;
    if (bridge) { this.urls.add(`https://claude.ai/code/session_${bridge[1]}`); }
    const attachment = asRaw(d.attachment);
    const url = attachment.type === "remote_session_change" ? str(attachment.url) : undefined;
    if (url) { this.urls.add(url); }
    // Other line types (`api-request-blob`, …) replay messages already seen.
    if (d.type !== "user" && d.type !== "assistant") { return; }
    const content = asRaw(d.message).content;
    if (!Array.isArray(content)) { return; }
    const ctx = { timestamp: str(d.timestamp), cwd: str(d.cwd), gitBranch: branchName(d.gitBranch), sidechain: d.isSidechain === true ? true : undefined };
    if (ctx.cwd) { this.cwds.add(ctx.cwd); }
    // Claude Code numbers a session's pastes; the same number names its copy in Temp (`images\4.png`).
    const pasteIds = Array.isArray(d.imagePasteIds) ? d.imagePasteIds : [];
    let pasted = 0;
    for (const item of content) {
      const block = asRaw(item);
      const toolUseId = str(block.id);
      const resultFor = str(block.tool_use_id);
      if (block.type === "tool_use" && toolUseId) {
        this.onToolUse(toolUseId, block, ctx);
      } else if (block.type === "tool_result" && resultFor) {
        this.onToolResult(resultFor, block, ctx, line, byteOffset);
      } else if (block.type === "image" && d.type === "user") {
        this.onPaste(asRaw(block.source), pasteIds[pasted], str(d.uuid) ?? String(byteOffset), pasted++, ctx, line, byteOffset);
      }
    }
  }

  /** An image the user pasted into their message: no file path, attributed by the session's cwd. */
  private onPaste(source: Raw, pasteId: unknown, lineId: string, index: number, ctx: { timestamp?: string; cwd?: string; gitBranch?: string; sidechain?: boolean }, line: string, byteOffset: number): void {
    const data = str(source.data);
    if (source.type !== "base64" || !data) { return; }
    const mediaType = str(source.media_type) ?? "image/png";
    const number = typeof pasteId === "number" ? pasteId : index + 1;
    this.events.push({
      ...ctx,
      id: `${lineId}#paste${index}`,
      kind: "image",
      action: "paste",
      source: "embedded-image",
      tool: "paste",
      name: `pasted image ${number}.${mediaType.split("/")[1] ?? "png"}`,
      image: { mediaType, byteOffset: byteOffset + utf8OffsetOf(line, data), base64Length: data.length },
    });
  }

  summary(): TranscriptSummary {
    return { sessionId: this.sessionId, sessionUrls: [...this.urls], cwds: [...this.cwds], events: this.events.slice(), stats: { ...this.stats } };
  }

  private onToolUse(id: string, block: Raw, ctx: { timestamp?: string; cwd?: string; gitBranch?: string }): void {
    const tool = str(block.name) ?? "";
    const input = asRaw(block.input);
    const screenshot = SCREENSHOT_TOOL.test(tool);
    this.pending.set(id, {
      tool,
      path: str(input.file_path) ?? (screenshot ? str(input.filename) ?? str(input.filePath) : undefined),
      // JS source escapes its backslashes ('a\\b.png'); unescaped, the paths read like a shell's.
      command: tool === "Bash" ? str(input.command) : RUN_CODE_TOOL.test(tool) ? str(input.code)?.replace(/\\\\/g, "\\") : undefined,
      ...ctx,
    });
  }

  private onToolResult(toolUseId: string, block: Raw, ctx: { timestamp?: string; cwd?: string; gitBranch?: string; sidechain?: boolean }, line: string, byteOffset: number): void {
    this.stats.toolResults++;
    const use = this.pending.get(toolUseId);
    this.pending.delete(toolUseId);
    if (!use) { return; }
    const failed = block.is_error === true ? true : undefined;
    const base = {
      tool: use.tool,
      timestamp: use.timestamp ?? ctx.timestamp,
      doneAt: ctx.timestamp,
      cwd: use.cwd ?? ctx.cwd,
      gitBranch: use.gitBranch ?? ctx.gitBranch,
      sidechain: ctx.sidechain,
      failed,
    };
    const screenshot = SCREENSHOT_TOOL.test(use.tool);
    // Without a filename, the screenshot tool names the file it saved in its text result.
    const named = use.path ?? (screenshot ? resultMediaLink(block.content) : undefined);
    const path = named ? resolveTranscriptPath(named, base.cwd) : undefined;

    const images = (Array.isArray(block.content) ? block.content : [])
      .map((x) => asRaw(x))
      .filter((x) => x.type === "image")
      .map((x) => asRaw(x.source))
      .flatMap((s) => {
        const data = str(s.data);
        return s.type === "base64" && data ? [{ data, mediaType: str(s.media_type) ?? "image/png" }] : [];
      });
    if (images.length) {
      images.forEach((img, i) => {
        this.events.push({
          ...base,
          id: images.length > 1 ? `${toolUseId}#${i}` : toolUseId,
          kind: "image",
          action: use.tool.startsWith("mcp__") ? "write" : "read",
          source: "embedded-image",
          path,
          image: { mediaType: img.mediaType, byteOffset: byteOffset + utf8OffsetOf(line, img.data), base64Length: img.data.length },
        });
      });
      return;
    }

    if (use.command !== undefined) {
      // A command that fails after writing (`… && false`) still produced the file.
      const dir = commandCwd(use.command, base.cwd);
      mediaPathsInCommand(use.command).forEach((p, i) => {
        this.events.push({ ...base, id: `${toolUseId}~${i}`, kind: mediaKindFromPath(p)!, action: "write", source: "command", path: resolveTranscriptPath(p, dir) });
      });
      return;
    }

    if (path && !failed) {
      const kind = mediaKindFromPath(path);
      const action = WRITE_TOOLS.has(use.tool) || screenshot ? "write" : use.tool === "Read" ? "read" : undefined;
      if (kind && action) {
        this.events.push({ ...base, id: toolUseId, kind, action, source: "file-tool", path });
      }
    }
  }
}

type Raw = Record<string, unknown>;

/** Finds the first media file a tool result's text links to. */
function resultMediaLink(content: unknown): string | undefined {
  const texts = typeof content === "string" ? [content] : (Array.isArray(content) ? content : []).map((x) => str(asRaw(x).text) ?? "");
  for (const text of texts) {
    const m = RESULT_MEDIA_LINK.exec(text);
    if (m) { return m[1]; }
  }
  return undefined;
}

function asRaw(v: unknown): Raw {
  return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : {};
}

function str(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}

/** Parses a whole Claude Code transcript held in memory (tests, small files). */
export function parseTranscript(text: string, prefilter = true): TranscriptSummary {
  const parser = new ClaudeCodeParser(undefined, { prefilter });
  let offset = 0;
  for (const line of text.split("\n")) {
    if (line.trim()) { parser.addLine(line, offset); }
    offset += Buffer.byteLength(line, "utf8") + 1;
  }
  return parser.summary();
}
