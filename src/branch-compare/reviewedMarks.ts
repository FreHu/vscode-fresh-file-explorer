import type { ChangedFile } from "./branchCompareData";

/**
 * Holds one comparison's review marks: a repo-relative path for a whole file, or a path and a
 * commit (or "pending") for that one change of it. The value is the file's mtime when it was
 * marked, or 0 where that doesn't matter.
 *
 * Marking a whole file marks each of its known changes too, so when a later edit drops the
 * file's mark, the commits already reviewed stay reviewed.
 */
export type ReviewedMarks = Map<string, number>;

type Change = Pick<ChangedFile, "pathInRepo" | "touch">;

const SEPARATOR = "\0";

/** Names a mark: the file's, or that of the one change a commit-grouped row shows. */
export function markKey(change: Change): string {
  return change.touch === undefined ? change.pathInRepo : `${change.pathInRepo}${SEPARATOR}${change.touch}`;
}

/** Splits a mark's key; `touch` is undefined for a whole file. */
export function parseMarkKey(key: string): Change {
  const at = key.indexOf(SEPARATOR);
  return at < 0 ? { pathInRepo: key } : { pathInRepo: key.slice(0, at), touch: key.slice(at + 1) };
}

export function isMarked(marks: ReviewedMarks | undefined, change: Change): boolean {
  return marks !== undefined && (marks.has(change.pathInRepo) || marks.has(markKey(change)));
}

/**
 * Marks files or single changes as reviewed, or clears them. A file counts as reviewed once all its
 * changes are. `changesByPath` lists each file's known changes; empty while no commits are loaded.
 */
export function setMarked(
  marks: ReviewedMarks,
  changes: readonly Change[],
  reviewed: boolean,
  changesByPath: ReadonlyMap<string, readonly Change[]>,
): void {
  for (const change of changes) {
    const siblings = changesByPath.get(change.pathInRepo) ?? [];
    if (change.touch === undefined) {
      for (const sibling of siblings) {
        if (reviewed) { marks.set(markKey(sibling), 0); } else { marks.delete(markKey(sibling)); }
      }
      if (reviewed) { marks.set(change.pathInRepo, 0); } else { marks.delete(change.pathInRepo); }
      continue;
    }
    if (reviewed) {
      marks.set(markKey(change), 0);
      if (siblings.every(s => isMarked(marks, s))) { marks.set(change.pathInRepo, 0); }
      continue;
    }
    // A file marked before its commits were loaded has no marks per change: write them out first.
    if (marks.has(change.pathInRepo)) {
      for (const sibling of siblings) { marks.set(markKey(sibling), 0); }
      marks.delete(change.pathInRepo);
    }
    marks.delete(markKey(change));
  }
}

/** Groups changes by their file. */
export function byPath<T extends Change>(changes: readonly T[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const change of changes) {
    const list = out.get(change.pathInRepo);
    if (list) { list.push(change); } else { out.set(change.pathInRepo, [change]); }
  }
  return out;
}
