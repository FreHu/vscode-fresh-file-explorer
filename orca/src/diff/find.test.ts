import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findMatches, firstMatchFrom, rowTexts } from './find'
import type { DiffRow } from './parse'

const rows: DiffRow[] = [
  { kind: 'hunk', header: '@@ -1,2 +1,2 @@' },
  { kind: 'context', oldLine: 1, newLine: 1 },
  { kind: 'deleted', oldLine: 2 },
  { kind: 'added', newLine: 2 },
]

test("a row's text is its side's line: removed rows from the old file, the rest from the new", () => {
  assert.deepEqual(rowTexts(rows, ['const a', 'old Total'], ['const a', 'new total total']), ['', 'const a', 'old Total', 'new total total'])
})

test('matches ignore case unless asked, and every occurrence in a row counts', () => {
  const texts = ['', 'const a', 'old Total', 'new total total']
  assert.deepEqual(findMatches(texts, 'total').map(m => [m.row, m.start]), [[2, 4], [3, 4], [3, 10]])
  assert.deepEqual(findMatches(texts, 'Total', true).map(m => [m.row, m.start]), [[2, 4]])
  assert.deepEqual(findMatches(texts, ''), [])
})

test('the first match shown is the first at or after where you were, else the first', () => {
  const matches = findMatches(['x', '', 'x', 'x'], 'x')
  assert.equal(firstMatchFrom(matches, 1), 1)
  assert.equal(firstMatchFrom(matches, 9), 0)
  assert.equal(firstMatchFrom([], 0), -1)
})
