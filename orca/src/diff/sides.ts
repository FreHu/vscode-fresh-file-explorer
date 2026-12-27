// Lays a diff's rows out side by side, old on the left and new on the right.
import type { DiffRow } from './parse'
import { changedWords, pairLines, type Span } from './wordDiff'

/** Holds one line of the side-by-side view, as indexes into the diff's rows. An unchanged line is the same row on both sides. */
export type SideRow =
  | { hunk: number }
  | { hunk?: undefined; old?: number; new?: number; /** The two are versions of one line. */ edited?: boolean }

/**
 * Puts each removed line beside the added line it became, and the lines in between beside each
 * other as they come, leaving a side empty where it has fewer.
 */
export function sideRows(rows: readonly DiffRow[], texts: readonly string[]): SideRow[] {
  const out: SideRow[] = []
  let i = 0
  const run = (kind: DiffRow['kind']): number[] => {
    const found: number[] = []
    while (i < rows.length && rows[i].kind === kind) found.push(i++)
    return found
  }
  while (i < rows.length) {
    const { kind } = rows[i]
    if (kind === 'hunk') {
      out.push({ hunk: i++ })
      continue
    }
    if (kind === 'context') {
      out.push({ old: i, new: i })
      i++
      continue
    }
    const removed = run('deleted')
    const added = run('added')
    let o = 0
    let n = 0
    const fillTo = (oldEnd: number, newEnd: number) => {
      while (o < oldEnd || n < newEnd) {
        out.push({ ...(o < oldEnd ? { old: removed[o++] } : {}), ...(n < newEnd ? { new: added[n++] } : {}) })
      }
    }
    for (const [oldAt, newAt] of pairLines(removed.map(r => texts[r]), added.map(r => texts[r]))) {
      fillTo(oldAt, newAt)
      out.push({ old: removed[o++], new: added[n++], edited: true })
    }
    fillTo(removed.length, added.length)
  }
  return out
}

/** Finds the changed words of every edited line, by row. */
export function editedWords(sides: readonly SideRow[], texts: readonly string[]): Map<number, Span[]> {
  const words = new Map<number, Span[]>()
  for (const side of sides) {
    if (side.hunk !== undefined || !side.edited || side.old === undefined || side.new === undefined) continue
    const changed = changedWords(texts[side.old], texts[side.new])
    words.set(side.old, changed.old)
    words.set(side.new, changed.new)
  }
  return words
}
