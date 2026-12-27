// Bundled into webviews and the Orca plugin too: no `vscode` import here.

/**
 * Matches a full object hash inside a larger pattern: 64 hex digits in a SHA-256 repository, 40 in a
 * SHA-1 one. The longer comes first, or the shorter would match its first 40.
 */
export const FULL_HASH = "(?:[0-9a-f]{64}|[0-9a-f]{40})";

/** Says whether a blamed line's hash is the all-zero one git gives lines that aren't committed yet. */
export function isUncommittedSha(sha: string): boolean {
  return /^0+$/.test(sha);
}
