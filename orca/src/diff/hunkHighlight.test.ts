import assert from 'node:assert/strict'
import { test } from 'node:test'
import { highlightHunk } from './hunkHighlight'

const hunk = [
  '@@ -1,3 +1,3 @@',
  ' const a = 1',
  '-const b = "old"',
  '+const b = "new"',
  ' // done',
].join('\n')

const ENTITIES: Record<string, string> = { '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#039;': "'", '&amp;': '&' }
const text = (html: string) => html.replace(/<[^>]+>/g, '').replace(/&(lt|gt|quot|#039|amp);/g, e => ENTITIES[e] ?? e)

test('every line keeps its text and sign, in the hunk order', () => {
  const lines = highlightHunk(hunk, 'src/x.ts')!
  assert.deepEqual(lines.map(text), ['@@ -1,3 +1,3 @@', ' const a = 1', '-const b = "old"', '+const b = "new"', ' // done'])
})

test("each side is coloured by the file's grammar: removed lines from the old side, added from the new", () => {
  const lines = highlightHunk(hunk, 'src/x.ts')!
  assert.match(lines[2], /<span class="tk-string">&quot;old&quot;<\/span>/)
  assert.match(lines[3], /<span class="tk-string">&quot;new&quot;<\/span>/)
  assert.match(lines[4], /tk-comment/)
  assert.doesNotMatch(lines[0], /tk-/, 'the @@ header stays plain')
})

test('a string opened in removed lines does not run into added ones', () => {
  const lines = highlightHunk(['@@ -1 +1 @@', '-const s = `open', '+const s = 1'].join('\n'), 'a.ts')!
  assert.match(lines[2], /tk-number/)
})

test('a file without a grammar gives nothing, so the page keeps its plain lines', () => {
  assert.equal(highlightHunk(hunk, 'notes.unknown-ext'), undefined)
})
