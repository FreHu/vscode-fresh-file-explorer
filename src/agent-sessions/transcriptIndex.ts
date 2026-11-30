// Which sessions can matter to which repos, and which repo a media path belongs to.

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
export function meaningfulAncestors(p: string, homeDir: string): string[] {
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
