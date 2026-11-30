// What agents read and wrote, as found in their session transcripts: the events every
// transcript source produces, and helpers for reading paths out of shell commands.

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
  /** "paste": the user pasted the image into the session; it has no path, only `name` and the snapshot. */
  action: "read" | "write" | "paste";
  source: MediaSource;
  tool: string;
  /**
   * Absolute when the transcript gave enough to resolve it; as written otherwise. Decides which
   * checkout the event belongs to. Without one (a paste), the session's `cwd` decides.
   */
  path?: string;
  /** Names an event that has no path ("pasted image 4.png"). */
  name?: string;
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

/** Byte offset (UTF-8) of the first occurrence of `needle` in `line`; base64 is ASCII so its JSON form is itself. */
export function utf8OffsetOf(line: string, needle: string): number {
  const at = line.indexOf(needle);
  return at < 0 ? 0 : Buffer.byteLength(line.slice(0, at), "utf8");
}
