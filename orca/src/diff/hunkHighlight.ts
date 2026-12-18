// Colours a unified diff hunk by the file's grammar, as File History shows a commit's change. A
// hunk is pieces of two files, so each side is highlighted on its own (context plus removed lines,
// context plus added lines) and the lines are put back in the hunk's order.
import { highlightLines } from './highlight'

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/**
 * Returns each line of `hunk` as HTML: a code line as its sign (`+`, `-` or a space) in a
 * `diff-sign` span, then its code coloured; `@@` headers and git's notes escaped as they are.
 * Undefined when the file has no grammar, so the caller keeps its plain lines.
 */
export function highlightHunk(hunk: string, path: string): string[] | undefined {
  const lines = hunk.split('\n')
  const isCode = (line: string) => line.length > 0 && ' +-'.includes(line[0]) && !line.startsWith('+++') && !line.startsWith('---')
  const oldSide: string[] = []
  const newSide: string[] = []
  for (const line of lines) {
    if (!isCode(line)) continue
    if (line[0] !== '+') oldSide.push(line.slice(1))
    if (line[0] !== '-') newSide.push(line.slice(1))
  }
  const oldLit = highlightLines(oldSide.join('\n'), path)
  const newLit = highlightLines(newSide.join('\n'), path)
  // highlightLines only escapes text it has no grammar for: then there's nothing to add.
  if (oldLit.join('\n') === escapeHtml(oldSide.join('\n')) && newLit.join('\n') === escapeHtml(newSide.join('\n'))) {
    return undefined
  }
  let o = 0
  let n = 0
  return lines.map(line => {
    if (!isCode(line)) return escapeHtml(line)
    const sign = `<span class="diff-sign">${line[0] === ' ' ? ' ' : line[0]}</span>`
    if (line[0] === '+') return sign + newLit[n++]
    if (line[0] === '-') return sign + oldLit[o++]
    o++
    return sign + newLit[n++]
  })
}
