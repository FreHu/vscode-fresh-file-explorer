// Find in the diff editor, as plain data: each row's text, and where a query matches in it. The
// view paints the matches over its coloured lines without changing their markup.
import type { DiffRow } from './parse'

export interface FindMatch {
  /** Index into the diff's rows. */
  row: number
  start: number
  end: number
}

/** Gives each row's code as text, the way the row shows it; a hunk header has none to search. */
export function rowTexts(rows: readonly DiffRow[], oldLines: readonly string[], newLines: readonly string[]): string[] {
  return rows.map(row => {
    if (row.kind === 'hunk') return ''
    return (row.kind === 'deleted' ? oldLines[row.oldLine - 1] : newLines[row.newLine - 1]) ?? ''
  })
}

/** Lists every place `query` appears, row by row, ignoring case unless `matchCase`; empty for an empty query. */
export function findMatches(texts: readonly string[], query: string, matchCase = false): FindMatch[] {
  if (!query) return []
  const needle = matchCase ? query : query.toLowerCase()
  const matches: FindMatch[] = []
  texts.forEach((text, row) => {
    const hay = matchCase ? text : text.toLowerCase()
    for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + needle.length)) {
      matches.push({ row, start: at, end: at + needle.length })
    }
  })
  return matches
}

/** Picks the match to show first: the first at or after `row` (where you were reading), else the first. */
export function firstMatchFrom(matches: readonly FindMatch[], row: number): number {
  const at = matches.findIndex(m => m.row >= row)
  return matches.length === 0 ? -1 : at < 0 ? 0 : at
}
