// Turns `git diff` output for one file into the rows the diff editor draws, with each side's line
// numbers. Pure, so it's tested on its own.

export type DiffRow =
  | { kind: 'hunk'; header: string }
  | { kind: 'context'; oldLine: number; newLine: number }
  | { kind: 'deleted'; oldLine: number }
  | { kind: 'added'; newLine: number }

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/

/**
 * Reads the hunks of a one-file unified diff. Rows carry line numbers, not text: the editor takes
 * each line from the highlighted old or new file, so a hunk that starts inside a comment still
 * colours right. Lines before the first hunk (headers) and "\ No newline" markers are skipped.
 */
export function parseUnifiedDiff(diff: string): DiffRow[] {
  const rows: DiffRow[] = []
  let oldLine = 0
  let newLine = 0
  let inHunk = false
  for (const line of diff.split('\n')) {
    const hunk = HUNK.exec(line)
    if (hunk) {
      oldLine = Number(hunk[1])
      newLine = Number(hunk[2])
      inHunk = true
      rows.push({ kind: 'hunk', header: hunk[3].trim() })
      continue
    }
    if (!inHunk || line.startsWith('\\')) {
      continue
    }
    const sign = line.charAt(0)
    if (sign === ' ') {
      rows.push({ kind: 'context', oldLine: oldLine++, newLine: newLine++ })
    } else if (sign === '-') {
      rows.push({ kind: 'deleted', oldLine: oldLine++ })
    } else if (sign === '+') {
      rows.push({ kind: 'added', newLine: newLine++ })
    } else if (line.startsWith('diff --git')) {
      inHunk = false
    }
  }
  return rows
}

/** Lists a whole file as added (a new file) or deleted (a removed one), with no diff to read. */
export function wholeFileRows(lineCount: number, kind: 'added' | 'deleted'): DiffRow[] {
  const rows: DiffRow[] = [{ kind: 'hunk', header: '' }]
  for (let n = 1; n <= lineCount; n++) {
    rows.push(kind === 'added' ? { kind, newLine: n } : { kind, oldLine: n })
  }
  return rows
}

/** Counts added and deleted lines. */
export function diffStats(rows: readonly DiffRow[]): { added: number; deleted: number } {
  let added = 0
  let deleted = 0
  for (const row of rows) {
    if (row.kind === 'added') added++
    else if (row.kind === 'deleted') deleted++
  }
  return { added, deleted }
}
