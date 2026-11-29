// Which Claude Code transcripts can hold media for which repos, and which repo a media path belongs to.
import * as path from "path";

/** Where Claude Code keeps transcripts: `$CLAUDE_CONFIG_DIR/projects`, else `~/.claude/projects`. */
export function claudeProjectsRoot(env: Record<string, string | undefined>, homeDir: string): string {
  return path.join(env.CLAUDE_CONFIG_DIR || path.join(homeDir, ".claude"), "projects");
}

/** Claude Code's folder name for a working directory under ~/.claude/projects (lossy: every non-alphanumeric becomes `-`). */
export function encodeProjectDir(cwd: string): string {
  return cwd.replace(/[^a-zA-Z0-9]/g, "-");
}

/**
 * Forward slashes, no trailing slash. Lower-cased where the file system usually ignores case:
 * Windows drive paths, and everything on macOS (APFS and HFS+ are case-insensitive by default).
 */
export function comparablePath(p: string, platform: string = process.platform): string {
  const fwd = p.replace(/\\/g, "/").replace(/\/+$/, "");
  return /^[a-zA-Z]:/.test(fwd) || platform === "darwin" ? fwd.toLowerCase() : fwd;
}

export function isSameOrInside(p: string, root: string, platform: string = process.platform): boolean {
  const a = comparablePath(p, platform);
  const r = comparablePath(root, platform);
  return a === r || a.startsWith(r + "/");
}

function isFileSystemRoot(comparable: string): boolean {
  return comparable === "" || comparable === "/" || /^[a-z]:\/?$/.test(comparable);
}

/**
 * Folders strictly above `p` that still say something about it. The home directory and file
 * system roots don't: sessions started there (common on Linux and macOS) span every project.
 */
function meaningfulAncestors(p: string, homeDir: string): string[] {
  const home = comparablePath(homeDir);
  const parts = comparablePath(p).split("/");
  const out: string[] = [];
  for (let i = parts.length - 1; i > 0; i--) {
    const a = parts.slice(0, i).join("/");
    if (isFileSystemRoot(a) || a === home) { break; }
    out.push(a);
  }
  return out;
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

/** A session matters to a repo when it worked inside it, or in a meaningful folder above it. */
export function isSessionRelevant(cwds: readonly string[], repoRoots: readonly string[], homeDir: string): boolean {
  return cwds.some((cwd) => repoRoots.some((root) =>
    isSameOrInside(cwd, root) || meaningfulAncestors(root, homeDir).includes(comparablePath(cwd))));
}

/** `~` and `~/…` (as a shell would expand them) against the given home directory. */
export function expandHome(p: string, home: string): string {
  if (p === "~") { return home; }
  if (!/^~[\\/]/.test(p)) { return p; }
  const sep = /^[a-zA-Z]:\\/.test(home) ? "\\" : "/";
  return home.replace(/[\\/]+$/, "") + sep + p.slice(2).replace(/[\\/]/g, sep);
}

/** The innermost root containing the path (nested repos and worktrees inside a repo pick the deeper one). */
export function owningRoot<T extends string>(path: string, roots: readonly T[]): T | undefined {
  let best: T | undefined;
  for (const root of roots) {
    if (isSameOrInside(path, root) && (best === undefined || comparablePath(root).length > comparablePath(best).length)) { best = root; }
  }
  return best;
}
