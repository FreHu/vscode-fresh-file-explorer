const FIELD_SEP = "\x1f";

/** Pretty format whose lines {@link parseCommitLog} reads: full hash, short hash, subject, author, relative date. */
export const COMMIT_LOG_FORMAT = ["%H", "%h", "%s", "%an", "%ar"].join("%x1f");

/** One commit as a picker shows it. */
export interface LoggedCommit {
  hash: string;
  shortHash: string;
  subject: string;
  author: string;
  relativeDate: string;
}

/** Reads `git log --format=<COMMIT_LOG_FORMAT>` output, skipping lines that don't have every field. */
export function parseCommitLog(output: string): LoggedCommit[] {
  const commits: LoggedCommit[] = [];
  for (const line of output.split("\n")) {
    const fields = line.replace(/\r$/, "").split(FIELD_SEP);
    if (fields.length < 5 || !fields[0]) { continue; }
    const [hash, shortHash, subject, author, relativeDate] = fields;
    commits.push({ hash, shortHash, subject, author, relativeDate });
  }
  return commits;
}

/** Keeps the commits of `found` that `loaded` lacks, each once, in order. */
export function commitsNotIn(found: LoggedCommit[], loaded: ReadonlySet<string>): LoggedCommit[] {
  const seen = new Set<string>();
  return found.filter(c => {
    if (loaded.has(c.hash) || seen.has(c.hash)) { return false; }
    seen.add(c.hash);
    return true;
  });
}
