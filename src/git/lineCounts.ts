// Loaded by the Orca worker as well as the extension: no `vscode` import here.
import * as fs from "fs";
import { coreSettings } from "../config/coreSettings";
import { normalizePath } from "../pathTypes";
import { log } from "../utils/log";
import { execGitWithArgs } from "./gitOperations";

/** Lines a change added to a file and deleted from it. */
export interface LineCounts {
  added: number;
  deleted: number;
  /** The file's old path, if the change renamed it. */
  renamedFrom?: string;
}

const COMMIT_MARK = "__COMMIT__";

/**
 * Reads `--numstat -z` output, calling `onFile` for each text file under its new path. With commit
 * headers in it (`COMMIT_MARK` and the hash), `commit` names the one the file is under. Binary files
 * have no counts and are left out.
 */
export function parseNumstatZ(output: string, onFile: (path: string, counts: LineCounts, commit: string) => void): void {
  const fields = output.split("\0");
  let commit = "";
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i].replace(/^\n+/, "");
    if (field.startsWith(COMMIT_MARK)) {
      commit = field.slice(COMMIT_MARK.length).trim();
      continue;
    }
    const entry = /^(\d+|-)\t(\d+|-)\t([^]*)$/.exec(field);
    if (!entry) { continue; }
    // A rename leaves the path empty and puts the old and new ones in the next two fields.
    const renamedFrom = entry[3] ? undefined : fields[i + 1];
    const path = entry[3] || fields[i += 2];
    if (path && entry[1] !== "-") {
      const counts = { added: Number(entry[1]), deleted: Number(entry[2]) };
      onFile(normalizePath(path), renamedFrom ? { ...counts, renamedFrom: normalizePath(renamedFrom) } : counts, commit);
    }
  }
}

/** Counts lines per file of a `git diff`: `revs` is one rev (against the working tree) or a range. Untracked files aren't in it. */
export async function diffLineCounts(repoFullPath: string, revs: string): Promise<Map<string, LineCounts>> {
  const out = new Map<string, LineCounts>();
  const output = await execGitWithArgs(["diff", "--numstat", "-z", revs, "--"], repoFullPath, { timeout: coreSettings().gitTimeoutMs() });
  parseNumstatZ(output, (path, counts) => out.set(path, counts));
  return out;
}

/** Counts the lines of every text file in a commit's tree. */
export async function treeLineCounts(repoFullPath: string, rev: string): Promise<Map<string, LineCounts>> {
  const options = { timeout: coreSettings().gitTimeoutMs() };
  // Asked for, not a constant: the empty tree's hash differs in a SHA-256 repo.
  const emptyTree = (await execGitWithArgs(["hash-object", "-t", "tree", "--stdin"], repoFullPath, { ...options, stdin: "" })).trim();
  const out = new Map<string, LineCounts>();
  parseNumstatZ(await execGitWithArgs(["diff", "--numstat", "-z", emptyTree, rev, "--"], repoFullPath, options), (path, counts) => out.set(path, counts));
  return out;
}

/** Skips counting an untracked file larger than this: it has to be read whole. */
const MAX_UNTRACKED_BYTES = 5_000_000;

/** Counts an untracked file's lines as git would once it's added; undefined for a binary, huge or unreadable one. */
export async function untrackedLineCounts(fullPath: string): Promise<LineCounts | undefined> {
  try {
    if ((await fs.promises.stat(fullPath)).size > MAX_UNTRACKED_BYTES) { return undefined; }
    const content = await fs.promises.readFile(fullPath);
    // Git's own test for a binary file: a NUL in the first 8000 bytes.
    if (content.subarray(0, 8000).includes(0)) { return undefined; }
    let added = content.length > 0 && content[content.length - 1] !== 10 ? 1 : 0;
    for (const byte of content) { if (byte === 10) { added++; } }
    return { added, deleted: 0 };
  } catch (error) {
    log(`Could not count lines of ${fullPath}: ${String(error)}`, "warn");
    return undefined;
  }
}

const NO_LINES: LineCounts = { added: 0, deleted: 0 };

/**
 * Counts lines per commit and file, each commit once: a commit never changes. Counting makes git diff
 * every file's contents, which over a long history takes many times longer than listing the files, so
 * ask only for the commits on screen.
 */
export class CommitLineCounts {
  /** By `<repo>\0<hash>`; the inner map is by path in the repo. */
  private readonly byCommit = new Map<string, Map<string, LineCounts>>();
  /** Commits git failed on, so a tree that redraws doesn't ask for them forever. */
  private readonly failed = new Set<string>();

  /** Returns a counted commit's lines for one file (none for a binary one), or undefined while the commit isn't counted. */
  get(repoFullPath: string, hash: string, pathInRepo: string): LineCounts | undefined {
    const commit = this.byCommit.get(`${repoFullPath}\0${hash}`);
    return commit && (commit.get(pathInRepo) ?? NO_LINES);
  }

  /** Returns a counted commit's lines by path in the repo (binary files left out), or undefined while the commit isn't counted. */
  files(repoFullPath: string, hash: string): ReadonlyMap<string, LineCounts> | undefined {
    return this.byCommit.get(`${repoFullPath}\0${hash}`);
  }

  /** Says whether `load` would ask git about the commit. */
  isMissing(repoFullPath: string, hash: string): boolean {
    const key = `${repoFullPath}\0${hash}`;
    return !this.byCommit.has(key) && !this.failed.has(key);
  }

  /** Counts the given commits (full or short hashes) not counted yet, in one git call. */
  async load(repoFullPath: string, hashes: Iterable<string>): Promise<void> {
    const missing = [...new Set(hashes)].filter(h => /^[0-9a-f]{4,64}$/.test(h) && this.isMissing(repoFullPath, h));
    if (missing.length === 0) { return; }
    try {
      const output = await execGitWithArgs(
        ["log", "--no-walk=unsorted", "--root", "-M", "--numstat", "-z", `--format=${COMMIT_MARK}%H`, ...missing, "--"],
        repoFullPath, { timeout: coreSettings().gitTimeoutMs() });
      const found = new Map<string, Map<string, LineCounts>>();
      parseNumstatZ(output, (path, counts, commit) => {
        const files = found.get(commit) ?? new Map<string, LineCounts>();
        found.set(commit, files.set(path, counts));
      });
      const full = [...found.keys()];
      for (const hash of missing) {
        const match = found.has(hash) ? hash : full.find(h => h.startsWith(hash));
        this.byCommit.set(`${repoFullPath}\0${hash}`, (match && found.get(match)) || new Map());
      }
    } catch (error) {
      log(`Could not count lines of ${missing.length} commits in ${repoFullPath}: ${String(error)}`, "warn");
      for (const hash of missing) { this.failed.add(`${repoFullPath}\0${hash}`); }
    }
  }
}
