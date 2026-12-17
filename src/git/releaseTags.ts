// Loaded by the Orca worker as well as the extension: no `vscode` import here.
import { coreSettings } from "../config/coreSettings";
import { execGitWithArgs } from "./gitOperations";
import { log } from "../utils/log";

/** Holds how many hashes one `git name-rev` call takes, well inside Windows' command-line limit. */
const NAME_REV_BATCH = 300;

/**
 * Reads `git name-rev --tags --name-only` output, one line per commit: the tag a commit is named
 * after (`v1.2.0~3` → `v1.2.0`), or null for `undefined`, which no tag contains.
 */
export function parseNameRev(output: string): (string | null)[] {
  return output
    .split("\n")
    .map(line => line.trim())
    .filter(Boolean)
    .map(name => (name === "undefined" ? null : name.replace(/^tags\//, "").replace(/[~^].*$/, "")));
}

/**
 * Sets each commit's `release`: the tag `name-rev` names it after, which on a linear history is
 * the first release that shipped it, or null when no tag contains it yet. Leaves commits as they
 * are when the repo has no tags, or when git fails: the release is a hint, not worth failing for.
 * On a history with release branches, the nearest tag may be a later release than the first.
 */
export async function annotateReleases(repoRoot: string, commits: { hash: string; release?: string | null }[]): Promise<void> {
  if (commits.length === 0) { return; }
  const opts = { timeout: coreSettings().gitTimeoutMs() };
  try {
    const anyTag = await execGitWithArgs(["for-each-ref", "--count=1", "--format=%(refname)", "refs/tags"], repoRoot, opts);
    if (!anyTag.trim()) { return; }
    const names: (string | null)[] = [];
    for (let start = 0; start < commits.length; start += NAME_REV_BATCH) {
      const batch = commits.slice(start, start + NAME_REV_BATCH).map(c => c.hash);
      names.push(...parseNameRev(await execGitWithArgs(["name-rev", "--tags", "--name-only", ...batch], repoRoot, opts)));
    }
    // All or none: a commit without a release would read as "no tags in this repo".
    if (names.length !== commits.length) { return; }
    commits.forEach((c, i) => { c.release = names[i]; });
  } catch (error) {
    log(`annotateReleases: ${error instanceof Error ? error.message : String(error)}`, "warn");
  }
}
