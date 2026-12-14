// Pure, vscode-free: also bundled into the settings webview.

/**
 * `N` for a `HEAD~N` ref (`HEAD~` alone counts as 1), otherwise undefined.
 * Only the first-parent `~` form: it is the one that means "the last N commits".
 */
export function parseHeadOffset(ref: string): number | undefined {
  const m = /^HEAD~(\d*)$/.exec(ref.trim());
  if (!m) { return undefined; }
  return m[1] === "" ? 1 : Number(m[1]);
}

/**
 * Splits a first-parent ancestor ref into its base and how far back it goes:
 * `X~N`, `X~` and `X^` (all first parent). Returns undefined for anything else,
 * including `X^2`, which names a second parent rather than an ancestor N steps back.
 */
export function parseAncestorRef(ref: string): { base: string; offset: number } | undefined {
  const m = /^(.+?)(?:~(\d*)|\^)$/.exec(ref.trim());
  if (!m) { return undefined; }
  return { base: m[1], offset: m[2] === undefined || m[2] === "" ? 1 : Number(m[2]) };
}

/**
 * Reads the branch name a `git rev-parse --symbolic-full-name` result points at:
 * `refs/heads/feature/x` and `refs/remotes/origin/feature/x` both give `feature/x`.
 * Returns undefined for anything that isn't a branch (a tag, a SHA, `X~2`).
 */
export function branchOfFullRef(fullName: string): string | undefined {
  const name = fullName.trim();
  if (name.startsWith("refs/heads/")) { return name.slice("refs/heads/".length) || undefined; }
  const remote = /^refs\/remotes\/[^/]+\/(.+)$/.exec(name);
  return remote && remote[1] !== "HEAD" ? remote[1] : undefined;
}

/** Tells whether `target` names `source`'s first parent, which makes the comparison that one commit's change. */
export function isSingleCommitComparison(source: string, target: string): boolean {
  const parsed = parseAncestorRef(target);
  return parsed !== undefined && parsed.offset === 1 && parsed.base === source.trim();
}
