// Reads Claude Code session transcripts (~/.claude/projects/<encoded cwd>/<session>.jsonl).
// The format is undocumented: anything unrecognised is skipped, never thrown.

export type MediaKind = "image" | "svg" | "html" | "video";

export type MediaSource =
  /** Read/Write/Edit with a `file_path`. */
  | "file-tool"
  /** A tool result carrying the image itself (base64): survives the file being overwritten. */
  | "embedded-image"
  /** A path in a Bash command: may be a mere mention, see `isPlausibleCommandOutput`. */
  | "command";

export interface MediaEvent {
  /** tool_use id, suffixed when one tool call yields several events. */
  id: string;
  kind: MediaKind;
  action: "read" | "write";
  source: MediaSource;
  tool: string;
  /** Absolute when the transcript gave enough to resolve it; as written otherwise. */
  path?: string;
  /** For embedded images: where to re-read the bytes, so the parser never holds base64. */
  image?: { mediaType: string; byteOffset: number; base64Length: number };
  /** When the tool was called. */
  timestamp?: string;
  /** When the result arrived. */
  doneAt?: string;
  failed?: boolean;
  cwd?: string;
  gitBranch?: string;
  sidechain?: boolean;
}

export interface TranscriptSummary {
  sessionId?: string;
  /** `https://claude.ai/code/session_…` links this session announced (the commit trailer). */
  sessionUrls: string[];
  /** Distinct working directories on tool-call lines (a session can `cd` elsewhere). */
  cwds: string[];
  events: MediaEvent[];
  stats: { lines: number; parsedLines: number; badJson: number; toolResults: number };
}

const EXTENSIONS: Record<string, MediaKind> = {
  png: "image", jpg: "image", jpeg: "image", gif: "image", webp: "image", avif: "image", bmp: "image",
  svg: "svg",
  html: "html", htm: "html",
  mp4: "video", webm: "video", mov: "video",
};

export function mediaKindFromPath(p: string): MediaKind | undefined {
  const m = /\.([a-z0-9]+)$/i.exec(p);
  return m ? EXTENSIONS[m[1].toLowerCase()] : undefined;
}

const WRITE_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);
/** Browser MCP screenshot tools (Playwright's `browser_take_screenshot`, Chrome DevTools' `take_screenshot`), under any server name. */
const SCREENSHOT_TOOL = /^mcp__.+__(?:browser_)?take_screenshot$/;
/** Playwright MCP's code runners: their `code` is read like a shell command (`page.screenshot({ path })`). */
const RUN_CODE_TOOL = /^mcp__.+__browser_run_code(?:_unsafe)?$/;
/** A markdown link to a media file in a tool's text result: `[Screenshot of viewport](shots\a.png)`. */
const RESULT_MEDIA_LINK = /\]\(([^)\n]+\.(?:png|jpe?g|webp))\)/i;
const EXT_GROUP = Object.keys(EXTENSIONS).join("|");
const QUOTED_PATH = new RegExp(`(["'])([^"'\\n]*?\\.(?:${EXT_GROUP}))\\1`, "gi");
// `\ ` is a POSIX shell's escaped space; any other backslash stays literal (a Windows separator).
const BARE_PATH = new RegExp(`(?:^|[\\s=(>])((?:[a-zA-Z]:[\\\\/]|[~./\\w$])(?:\\\\ |[^\\s"'<>|;&()])*\\.(?:${EXT_GROUP}))(?=$|[\\s<>|;&)])`, "gi");

const PWD_PREFIX = /^(?:\$\(pwd\)|\$PWD|\$\{PWD\})[\\/]/;

/** A path the shell won't rewrite: no URL, glob or variable (a leading `$(pwd)/` / `$PWD/` is resolved later). */
function isLiteralPath(p: string): boolean {
  return !/^[a-z][a-z0-9+.-]*:\//i.test(p) && !p.includes("*") && !p.replace(PWD_PREFIX, "").includes("$");
}

/** Media paths in a shell command, as written (quoted ones first, unquoted after). */
export function mediaPathsInCommand(command: string): string[] {
  const found = new Set<string>();
  const unquoted = command.replace(QUOTED_PATH, (_all, _q, p: string) => {
    if (isLiteralPath(p)) { found.add(p); }
    return " ";
  });
  for (const m of unquoted.matchAll(BARE_PATH)) {
    if (isLiteralPath(m[1])) { found.add(m[1].replace(/\\ /g, " ")); }
  }
  return [...found];
}

const LEADING_CD = /^\s*cd\s+(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))\s*(?:&&|;)/;

/** The directory a command's paths are relative to: the cwd, moved by any leading `cd x &&` / `cd x;`. */
export function commandCwd(command: string, cwd: string | undefined): string | undefined {
  let rest = command;
  let dir = cwd;
  for (let m = LEADING_CD.exec(rest); m; m = LEADING_CD.exec(rest)) {
    const target = m[1] ?? m[2] ?? m[3];
    if (target.includes("$") || target === "-" || target === "~" || target.startsWith("~")) { return dir; }
    dir = resolveTranscriptPath(target, dir);
    rest = rest.slice(m[0].length);
  }
  return dir;
}

/**
 * Resolves a path from a command or tool input against the session's cwd, in the cwd's own
 * separator style. Git Bash's `/c/x` becomes `C:\x` when the cwd is a Windows path.
 * `$(pwd)/` and `$PWD/` prefixes resolve to the cwd. `~` is left alone (no home dir here).
 */
export function resolveTranscriptPath(p: string, cwd: string | undefined): string {
  const win = cwd !== undefined && /^[a-zA-Z]:\\/.test(cwd);
  let rel = p.replace(PWD_PREFIX, "./");
  const gitBash = /^\/([a-zA-Z])\/(.*)$/.exec(rel);
  if (win && gitBash) { rel = `${gitBash[1].toUpperCase()}:\\${gitBash[2]}`; }
  if (/^(?:[a-zA-Z]:[\\/]|[\\/]|~)/.test(rel) || !cwd) { return win ? rel.replace(/\//g, "\\") : rel; }
  const sep = win ? "\\" : "/";
  const parts = cwd.replace(/[\\/]+$/, "").split(/[\\/]/);
  for (const seg of rel.split(/[\\/]/)) {
    if (seg === "" || seg === ".") { continue; }
    if (seg === "..") { if (parts.length > 1) { parts.pop(); } continue; }
    parts.push(seg);
  }
  return parts.join(sep);
}

/**
 * A command can mention a file without producing it (`ls shots/*.png`, an input image).
 * Keep a command path only if the file was modified around the command.
 */
export function isPlausibleCommandOutput(event: MediaEvent, fileMtimeMs: number | undefined): boolean {
  if (event.source !== "command") { return true; }
  if (fileMtimeMs === undefined || !event.timestamp) { return false; }
  const start = Date.parse(event.timestamp);
  const done = event.doneAt ? Date.parse(event.doneAt) : start;
  return fileMtimeMs >= start - 2_000 && fileMtimeMs <= Math.max(start, done) + 10 * 60_000;
}

/** Substrings without which a line can't contribute anything: lets the reader skip JSON.parse. */
const INTERESTING = ['"tool_use"', '"tool_result"', '"remote_session_change"', '"bridge-session"'];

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
export const TRANSCRIPT_PARSER_VERSION = 3;

/**
 * Reads a transcript's `gitBranch`, or undefined when it names no branch. Claude Code writes
 * "HEAD" then: a session started outside any repo (a folder holding several), or a detached HEAD.
 */
function branchName(value: unknown): string | undefined {
  const branch = str(value);
  return branch === "HEAD" ? undefined : branch;
}

/** Everything a parser carries between lines, as plain JSON: lets a later session resume mid-file. */
export interface TranscriptParserState {
  pending: [string, PendingUse][];
  urls: string[];
  cwds: string[];
  sessionId?: string;
  events: MediaEvent[];
  stats: TranscriptSummary["stats"];
}

/** Stateful: pairs each tool_use with its tool_result across lines. Feed lines in file order. */
export class TranscriptMediaParser {
  private readonly pending: Map<string, PendingUse>;
  private readonly urls: Set<string>;
  private readonly cwds: Set<string>;
  private sessionId: string | undefined;
  private readonly events: MediaEvent[];
  private readonly stats: TranscriptSummary["stats"];

  constructor(state?: TranscriptParserState) {
    this.pending = new Map(state?.pending);
    this.urls = new Set(state?.urls);
    this.cwds = new Set(state?.cwds);
    this.sessionId = state?.sessionId;
    this.events = state?.events.slice() ?? [];
    this.stats = state ? { ...state.stats } : { lines: 0, parsedLines: 0, badJson: 0, toolResults: 0 };
  }

  state(): TranscriptParserState {
    return { pending: [...this.pending], urls: [...this.urls], cwds: [...this.cwds], sessionId: this.sessionId, events: this.events.slice(), stats: { ...this.stats } };
  }

  /**
   * @param byteOffset where the line starts in the file, so embedded images can be re-read later.
   * @param prefilter skip JSON.parse on lines that can't matter (same output, cheaper).
   */
  addLine(line: string, byteOffset = 0, prefilter = true): void {
    this.stats.lines++;
    if (prefilter && !mightBeInteresting(line)) { return; }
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
    for (const item of content) {
      const block = asRaw(item);
      const toolUseId = str(block.id);
      const resultFor = str(block.tool_use_id);
      if (block.type === "tool_use" && toolUseId) {
        this.onToolUse(toolUseId, block, ctx);
      } else if (block.type === "tool_result" && resultFor) {
        this.onToolResult(resultFor, block, ctx, line, byteOffset);
      }
    }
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

/** Byte offset (UTF-8) of the first occurrence of `needle` in `line`; base64 is ASCII so its JSON form is itself. */
function utf8OffsetOf(line: string, needle: string): number {
  const at = line.indexOf(needle);
  return at < 0 ? 0 : Buffer.byteLength(line.slice(0, at), "utf8");
}

/** Parses a whole transcript held in memory (tests, small files). */
export function parseTranscript(text: string, prefilter = true): TranscriptSummary {
  const parser = new TranscriptMediaParser();
  let offset = 0;
  for (const line of text.split("\n")) {
    if (line.trim()) { parser.addLine(line, offset, prefilter); }
    offset += Buffer.byteLength(line, "utf8") + 1;
  }
  return parser.summary();
}
