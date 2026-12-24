// The panel's search box: which files match a query, and which parts of a name to highlight.
import type { FileRow, RepoFiles } from 'orca'

/** Splits a query into lower-case words; a file matches when its path holds every word. */
export function searchTerms(query: string): string[] {
  return query.toLowerCase().split(/\s+/).filter(Boolean)
}

/** Says whether a file's path, or the path it was renamed from, holds every term. */
export function fileMatches(row: FileRow, terms: readonly string[]): boolean {
  const path = row.path.toLowerCase()
  const oldPath = row.oldPath?.toLowerCase()
  return terms.every(t => path.includes(t) || Boolean(oldPath?.includes(t)))
}

/** Keeps each repo's matching files; a repo that failed keeps its error, so it still shows. */
export function filterRepos(repos: readonly RepoFiles[], terms: readonly string[]): RepoFiles[] {
  if (terms.length === 0) {
    return [...repos]
  }
  return repos.map(r => ({ ...r, files: r.files.filter(f => fileMatches(f, terms)), ...(r.commitRows ? { commitRows: r.commitRows.filter(f => fileMatches(f, terms)) } : {}) }))
}

/** Cuts `text` into runs, marking the ones any term covers, for highlighting. */
export function highlightParts(text: string, terms: readonly string[]): { text: string; hit: boolean }[] {
  const lower = text.toLowerCase()
  const hit = new Array<boolean>(text.length).fill(false)
  for (const term of terms) {
    for (let at = lower.indexOf(term); at >= 0; at = lower.indexOf(term, at + 1)) {
      hit.fill(true, at, at + term.length)
    }
  }
  const parts: { text: string; hit: boolean }[] = []
  for (let i = 0; i < text.length; i++) {
    const last = parts[parts.length - 1]
    if (last && last.hit === hit[i]) last.text += text[i]
    else parts.push({ text: text[i], hit: hit[i] })
  }
  return parts
}
