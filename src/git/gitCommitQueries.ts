import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { log } from "../utils/log";
import { coreSettings } from "../config/coreSettings";
import { execGitWithArgs, execGitWithArgsBuffer, gitProbeSucceeds } from "./gitOperations";
import { branchOfFullRef, parseAncestorRef } from "./refSyntax";
import { DiffStatus, toDiffStatus } from "./diffStatus";

/**
 * Get the content of a file from git history as a Buffer (for binary/non-UTF8 files)
 * @param repoFullPath Full filesystem path to the repository
 * @param filePath Path to the file relative to the repository
 * @param commitHash Optional commit hash (defaults to HEAD)
 * @returns The file content as a Buffer
 */
export async function getFileFromHistoryAsBuffer(
  repoFullPath: string,
  filePath: string,
  commitHash?: string,
): Promise<Buffer> {
  const ref = commitHash || "HEAD";
  // Use execGitWithArgsBuffer to safely handle filenames with special characters
  const args = ["show", `${ref}:${filePath}`];
  log(`Exhuming file from history (binary): git ${args.join(" ")}`);

  return await execGitWithArgsBuffer(args, repoFullPath, { timeout: coreSettings().gitTimeoutMs() });
}

/**
 * Returns true if the file has changes staged in the index (X position of XY porcelain code).
 * Examples: "M ", "MM", "A ", "AM", "D ", "MD", "R ", "RM"
 *
 * @internal Kept here for use by fileExistsAtRef — callers should use gitStatusPredicates.ts
 */

/**
 * Returns true if `fileRelativePath` exists in the tree at `ref`.
 *
 * Uses `git cat-file -e {ref}:{path}`, which exits 0 if the blob exists and
 * non-zero otherwise. Cheaper than `ls-tree` when the answer is yes/no.
 */
export async function fileExistsAtRef(
  repoFullPath: string, ref: string, fileRelativePath: string,
): Promise<boolean> {
  return gitProbeSucceeds(["cat-file", "-e", `${ref}:${fileRelativePath}`], repoFullPath);
}


export interface CommitChange {
  status: DiffStatus;
  filePath: string;
  /** For renames/copies, the original file path */
  originalFilePath?: string;
}

/**
 * Get the list of files changed in a commit relative to its parent.
 * Uses `git diff-tree` with --name-status to also get change types.
 * For the root commit (no parent), uses --root flag.
 * @param repoFullPath Full filesystem path to the repository
 * @param commitHash The commit hash to inspect
 * @returns Array of changed files with their status
 */
export async function getCommitChanges(repoFullPath: string, commitHash: string): Promise<CommitChange[]> {
  // -r: recurse into subtrees, --no-commit-id: omit commit hash line,
  // --name-status: show status + file paths, -z: NUL-delimited output for safe parsing,
  // -M: detect renames — diff-tree is plumbing and ignores `diff.renames`, so without
  // this a rename arrives as a D/A pair and the R/C branches below never fire.
  const args = ["diff-tree", "-r", "-M", "--no-commit-id", "--name-status", "--root", "-z", commitHash];
  log(`Getting commit changes: git ${args.join(" ")}`);

  const output = await execGitWithArgs(args, repoFullPath, { timeout: coreSettings().gitTimeoutMs() });
  if (!output.trim()) {
    return [];
  }

  // With -z, fields are NUL-separated: status\0path[\0originalPath]\0status\0path...
  const parts = output.split("\0").filter(p => p !== "");
  const changes: CommitChange[] = [];

  let i = 0;
  while (i < parts.length) {
    const statusField = parts[i];
    // Status can be e.g. "M", "A", "D", "R100", "C100"
    const statusChar = toDiffStatus(statusField);

    if (statusChar === "R" || statusChar === "C") {
      // Rename/copy: status, original path, new path
      if (i + 2 < parts.length) {
        changes.push({
          status: statusChar,
          originalFilePath: parts[i + 1],
          filePath: parts[i + 2],
        });
        i += 3;
      } else {
        break;
      }
    } else {
      // Regular: status, path
      if (i + 1 < parts.length) {
        changes.push({
          status: statusChar,
          filePath: parts[i + 1],
        });
        i += 2;
      } else {
        break;
      }
    }
  }

  return changes;
}

/**
 * Get the parent commit hash of a given commit.
 * Returns undefined for root commits (no parent).
 * @param repoFullPath Full filesystem path to the repository
 * @param commitHash The commit hash
 * @returns The parent commit hash, or undefined for root commits
 */
export async function getCommitParent(repoFullPath: string, commitHash: string): Promise<string | undefined> {
  try {
    const args = ["rev-parse", `${commitHash}^`];
    const output = await execGitWithArgs(args, repoFullPath, { timeout: 5000 });
    const parent = output.trim();
    return parent || undefined;
  } catch {
    // Root commit has no parent - rev-parse will fail
    return undefined;
  }
}

/** What a comparison's source ref is: a branch, which can still move, or a fixed commit, which ends the work it covers. */
export type SourceRefKind = { branch: string } | { fixedAt: number | undefined };

/** Tells a branch (local or remote-tracking, by its branch name) from a fixed commit: a tag, a SHA, `X~2`. */
export async function describeSourceRef(repoFullPath: string, ref: string): Promise<SourceRefKind> {
  let fullName = "";
  // Without `--verify`, rev-parse echoes `--end-of-options` back instead of honouring it,
  // so a ref that would read as a flag is skipped here: git rejects it as a ref anyway.
  if (!ref.startsWith("-")) {
    try {
      fullName = await execGitWithArgs(
        ["rev-parse", "--symbolic-full-name", ref],
        repoFullPath,
        { timeout: coreSettings().gitTimeoutMs() },
      );
    } catch {
      // Not a ref at all: the diff itself reports that.
    }
  }
  const branch = branchOfFullRef(fullName);
  return branch !== undefined ? { branch } : { fixedAt: await getCommitTime(repoFullPath, ref) };
}

/** Reads a commit's committer time in ms, or undefined when `ref` isn't a commit (e.g. the empty tree). */
export async function getCommitTime(repoFullPath: string, ref: string): Promise<number | undefined> {
  try {
    const output = await execGitWithArgs(["log", "-1", "--format=%ct", ref, "--"], repoFullPath, { timeout: coreSettings().gitTimeoutMs() });
    const seconds = parseInt(output.trim(), 10);
    return Number.isNaN(seconds) ? undefined : seconds * 1000;
  } catch {
    return undefined;
  }
}

/**
 * Get the short commit message (first line) for a commit.
 */
export async function getCommitSubject(repoFullPath: string, commitHash: string): Promise<string> {
  const args = ["log", "-1", "--format=%s", commitHash];
  const output = await execGitWithArgs(args, repoFullPath, { timeout: coreSettings().gitTimeoutMs() });
  return output.trim();
}

/** Full commit message: subject, body and trailers. */
export async function getCommitMessage(repoFullPath: string, commitHash: string): Promise<string> {
  const args = ["log", "-1", "--format=%B", commitHash];
  const output = await execGitWithArgs(args, repoFullPath, { timeout: coreSettings().gitTimeoutMs() });
  return output.trim();
}

/** Caps the hashes per git call, well inside Windows' command line limit. */
const MESSAGES_PER_CALL = 100;

/**
 * Reads the full messages of several commits, keyed by hash, with one git call per hundred.
 * Anything that isn't a hex object id is left out, so input can't pass git an option.
 */
export async function getCommitMessages(repoFullPath: string, hashes: readonly string[]): Promise<Map<string, string>> {
  const ids = [...new Set(hashes.filter(h => /^[0-9a-f]{4,64}$/i.test(h)))];
  const messages = new Map<string, string>();
  for (let i = 0; i < ids.length; i += MESSAGES_PER_CALL) {
    const args = ["show", "-s", "--no-color", "--format=%H%x00%B%x1e", ...ids.slice(i, i + MESSAGES_PER_CALL)];
    const output = await execGitWithArgs(args, repoFullPath, { timeout: coreSettings().gitTimeoutMs() });
    const byFullHash = new Map<string, string>();
    for (const record of output.split("\x1e")) {
      const nul = record.indexOf("\0");
      if (nul < 0) { continue; }
      byFullHash.set(record.slice(0, nul).trim(), record.slice(nul + 1).trim());
    }
    // Keyed as asked: a short hash finds the full one it starts.
    for (const id of ids.slice(i, i + MESSAGES_PER_CALL)) {
      const full = [...byFullHash.keys()].find(h => h.startsWith(id.toLowerCase()));
      if (full !== undefined) { messages.set(id, byFullHash.get(full)!); }
    }
  }
  return messages;
}

/** The empty tree's object id, per repository object format. */
const EMPTY_TREE: Record<string, string> = {
  sha1: "4b825dc642cb6eb9a060e54bf8d69288fbee4904",
  sha256: "6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321",
};

export interface ClampedRef {
  /** The ref to diff against: the input, or the empty tree when `X~N` reaches past the root commit. */
  ref: string;
  /** Set only when clamped: how many first-parent commits `X` actually has, itself included. */
  availableCommits?: number;
}

/**
 * Makes `X~N` (or `X^`) usable when `X` has N or fewer first-parent commits: it
 * then means "all of history up to X", so return the empty tree, which `git diff`
 * and `git rev-list` accept as a base. This covers `HEAD~N` in a young repo and
 * `<root commit>^` in a single-commit comparison. Any other ref, or one that
 * resolves, comes back unchanged. `merge-base` and `show <tree>:<path>` reject the empty tree, so
 * callers must skip the merge-base step for a clamped ref.
 */
export async function clampAncestorRef(repoFullPath: string, ref: string): Promise<ClampedRef> {
  const ancestor = parseAncestorRef(ref);
  if (ancestor === undefined) { return { ref }; }
  if (await gitProbeSucceeds(["rev-parse", "--verify", "-q", `${ref.trim()}^{commit}`], repoFullPath)) {
    return { ref };
  }
  try {
    const opts = { timeout: coreSettings().gitTimeoutMs() };
    const [count, format] = await Promise.all([
      execGitWithArgs(["rev-list", "--count", "--first-parent", "--end-of-options", ancestor.base], repoFullPath, opts),
      execGitWithArgs(["rev-parse", "--show-object-format"], repoFullPath, opts),
    ]);
    const available = parseInt(count.trim(), 10);
    const emptyTree = EMPTY_TREE[format.trim()];
    if (emptyTree && !Number.isNaN(available) && ancestor.offset >= available) {
      return { ref: emptyTree, availableCommits: available };
    }
  } catch {
    // Unknown base, unborn HEAD or unknown format: leave the ref for the caller's git call to report.
  }
  return { ref };
}

/**
 * Get the merge-base commit (common ancestor) between two refs. An `X~N`
 * past the root commit yields the empty tree (see {@link clampAncestorRef}).
 */
export async function getMergeBase(repoFullPath: string, ref1: string, ref2: string): Promise<string> {
  for (const ref of [ref1, ref2]) {
    const clamped = await clampAncestorRef(repoFullPath, ref);
    if (clamped.availableCommits !== undefined) { return clamped.ref; }
  }
  const output = await execGitWithArgs(["merge-base", ref1, ref2], repoFullPath, { timeout: coreSettings().gitTimeoutMs() });
  return output.trim();
}

/**
 * The repo's current HEAD branch (short name), or `undefined` when detached.
 * Resolved straight from git so it works for any repo FFE discovered, not only
 * those the VS Code git extension happens to have opened.
 */
export async function getCurrentBranch(repoFullPath: string): Promise<string | undefined> {
  try {
    const out = await execGitWithArgs(
      ["rev-parse", "--abbrev-ref", "HEAD"],
      repoFullPath,
      { timeout: coreSettings().gitTimeoutMs() },
    );
    const name = out.trim();
    return name && name !== "HEAD" ? name : undefined; // "HEAD" means detached
  } catch {
    return undefined;
  }
}

/**
 * Resolve the repo's default/base branch — what a feature branch or worktree
 * most likely forked from. Tries, in order:
 *  1. the `origin/HEAD` symref (the remote's default, e.g. `origin/main`) — returned verbatim
 *  2. a local `main`, then `master`
 *
 * Returns `undefined` when none resolve, in which case the caller skips
 * auto-follow for that repo. Cheap (one or two ref lookups) and the result is
 * stable per repo, so callers cache it.
 */
export async function getDefaultBranch(repoFullPath: string): Promise<string | undefined> {
  try {
    const out = await execGitWithArgs(
      ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"],
      repoFullPath,
      { timeout: coreSettings().gitTimeoutMs() },
    );
    const ref = out.trim();
    if (ref) { return ref; } // e.g. "origin/main"
  } catch { /* no remote, or origin/HEAD unset on this worktree — fall through */ }

  for (const candidate of ["main", "master"]) {
    try {
      await execGitWithArgs(
        ["rev-parse", "--verify", "--quiet", `refs/heads/${candidate}`],
        repoFullPath,
        { timeout: coreSettings().gitTimeoutMs() },
      );
      return candidate;
    } catch { /* not present — try the next candidate */ }
  }
  return undefined;
}

/** A ref's position relative to HEAD: `ahead` = commits only on the ref, `behind` = commits only on HEAD. */
export interface RefDistance {
  ref: string;
  ahead: number;
  behind: number;
}

/**
 * Ahead/behind counts vs HEAD for every local branch plus `extraRefs`
 * (remote refs like `origin/main`), in one `for-each-ref` call. Needs git ≥ 2.41
 * (`%(ahead-behind:)`); returns `undefined` on older git or any failure.
 */
export async function getRefDistancesFromHead(
  repoFullPath: string,
  extraRefs: string[] = [],
): Promise<RefDistance[] | undefined> {
  try {
    const out = await execGitWithArgs(
      [
        "for-each-ref",
        "--format=%(refname:short) %(ahead-behind:HEAD)",
        "refs/heads",
        ...extraRefs.map(r => `refs/remotes/${r}`),
      ],
      repoFullPath,
      { timeout: coreSettings().gitTimeoutMs() },
    );
    const rows: RefDistance[] = [];
    for (const line of out.split("\n")) {
      const [ref, ahead, behind] = line.trim().split(" ");
      if (!ref || ahead === undefined || behind === undefined) { continue; }
      rows.push({ ref, ahead: Number(ahead), behind: Number(behind) });
    }
    return rows;
  } catch {
    return undefined;
  }
}

/**
 * Get the set of commit SHAs reachable from `toInclusive` but not from `fromExclusive`.
 * Equivalent to `git log --format=%H fromExclusive..toInclusive`.
 */
export async function getCommitSHAsInRange(repoFullPath: string, fromExclusive: string, toInclusive: string): Promise<Set<string>> {
  const output = await execGitWithArgs(
    ["log", "--format=%H", `${fromExclusive}..${toInclusive}`],
    repoFullPath,
    { timeout: coreSettings().gitTimeoutMs() },
  );
  return new Set(output.split("\n").map(s => s.trim()).filter(Boolean));
}

export interface BranchInfo {
  /** Short ref name, e.g. "main" or "origin/release/1.0". */
  name: string;
  /** Human-readable relative committer date, e.g. "2 days ago". */
  relativeDate: string;
  /** Committer date of the ref's commit, epoch ms. */
  date: number;
  isTag: boolean;
}

/**
 * Return the raw `git diff --unified=0` output for a single file between
 * `mergeBaseSha` and the **working tree** (intentionally not HEAD). The output
 * is intended to be parsed by `parseDeletedHunks` in `blameHeatmapController.ts`.
 *
 * Comparing to the working tree (rather than HEAD) means the user's "Restore
 * deleted lines" action — which inserts into the working tree without committing
 * — actually makes the deletion stop appearing in the diff. With a HEAD compare,
 * the marker would re-stamp itself on the next debounced re-apply because HEAD
 * still didn't have the lines, and the user could "restore" the same hunk
 * repeatedly, accumulating duplicates.
 *
 * A file missing at the merge base diffs as all additions (or, untracked, as
 * nothing), so git succeeds there; a failure rejects rather than reading as
 * "no deleted lines".
 *
 * Given `bufferText` (an editor with unsaved changes), diffs against that text
 * instead, so line numbers match the editor. `git diff` can't take one side from
 * stdin, so the merge base's copy goes to a temp file for `diff --no-index`.
 */
export async function getBranchFileDeletedHunks(
  repoFullPath: string,
  mergeBaseSha: string,
  fileRelativePath: string,
  bufferText?: string,
): Promise<string> {
  const timeout = coreSettings().gitTimeoutMs();
  if (bufferText === undefined) {
    return execGitWithArgs(["diff", "--unified=0", mergeBaseSha, "--", fileRelativePath], repoFullPath, { timeout });
  }
  const atMergeBase = await fileExistsAtRef(repoFullPath, mergeBaseSha, fileRelativePath)
    ? await execGitWithArgs(["cat-file", "blob", `${mergeBaseSha}:${fileRelativePath}`], repoFullPath, { timeout })
    : "";
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "ffe-baseline-"));
  try {
    const baseFile = path.join(dir, "base");
    // Both sides in LF: a plain `git diff` applies the repo's line-ending conversion, `--no-index` doesn't.
    await fs.promises.writeFile(baseFile, toLf(atMergeBase));
    return await execGitWithArgs(
      ["diff", "--no-index", "--unified=0", "--", baseFile, "-"],
      repoFullPath,
      { timeout, stdin: toLf(bufferText), okExitCodes: [1] },
    );
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
}

function toLf(text: string): string {
  return text.replace(/\r\n/g, "\n");
}

/**
 * List all local branches, remote-tracking branches, and tags sorted by
 * most-recently-committed first. A remote's `HEAD` is excluded (symref, not a real branch).
 * Tags get "tag · " before their date to distinguish them visually.
 */
export async function getAvailableBranches(repoFullPath: string): Promise<BranchInfo[]> {
  const output = await execGitWithArgs(
    ["for-each-ref", "--sort=-committerdate", `--format=${BRANCH_LIST_FORMAT}`, "refs/heads", "refs/remotes", "refs/tags"],
    repoFullPath,
    { timeout: coreSettings().gitTimeoutMs() },
  );
  return parseBranchList(output);
}

export const BRANCH_LIST_FORMAT = "%(refname:short)\t%(refname)\t%(committerdate:relative)\t%(committerdate:unix)";

/**
 * Parses `for-each-ref` output in `BRANCH_LIST_FORMAT`. Skips each remote's `HEAD` by its full
 * name: recent git shortens `refs/remotes/origin/HEAD` to plain `origin`.
 */
export function parseBranchList(output: string): BranchInfo[] {
  return output
    .split("\n")
    .map(line => line.trim())
    .filter(Boolean)
    .map(line => line.split("\t"))
    .filter(([name, fullName]) => name && !(fullName?.startsWith("refs/remotes/") && fullName.endsWith("/HEAD")))
    .map(([name, fullName, relativeDate = "", seconds = "0"]) => {
      const isTag = fullName?.startsWith("refs/tags/") ?? false;
      return { name, relativeDate: isTag ? `tag · ${relativeDate}` : relativeDate, date: Number(seconds) * 1000, isTag };
    });
}

/**
 * Returns true if the file is tracked by git (i.e. not untracked).
 * Uses `git ls-files --error-unmatch` — throws if the file is not tracked.
 */
export async function isFileTracked(repoFullPath: string, filePathInRepo: string): Promise<boolean> {
  return gitProbeSucceeds(["ls-files", "--error-unmatch", "--", filePathInRepo], repoFullPath);
}

/**
 * Run `git blame --porcelain` for the given file and return the raw output.
 * Given `bufferText` (an editor with unsaved changes), blames that text instead
 * of the file on disk, so line numbers match the editor.
 * Throws if git blame fails (e.g. empty repo or git error).
 */
export async function runGitBlamePorcelain(repoFullPath: string, filePathInRepo: string, bufferText?: string): Promise<string> {
  const contents = bufferText === undefined ? [] : ["--contents", "-"];
  return execGitWithArgs(
    ["blame", "--porcelain", ...contents, "--", filePathInRepo],
    repoFullPath,
    { timeout: coreSettings().gitTimeoutMs(), stdin: bufferText },
  );
}

