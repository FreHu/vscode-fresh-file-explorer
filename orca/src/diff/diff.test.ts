import assert from 'node:assert/strict'
import { test } from 'node:test'
import { diffStats, parseUnifiedDiff, wholeFileRows } from './parse'
import { grammarFor, highlightLines } from './highlight'

const DIFF = [
  'diff --git a/src/a.ts b/src/a.ts',
  'index 1111111..2222222 100644',
  '--- a/src/a.ts',
  '+++ b/src/a.ts',
  '@@ -1,3 +1,3 @@ function top()',
  ' one',
  '-two',
  '+TWO',
  ' three',
  '@@ -10,2 +10,3 @@',
  ' ten',
  '+ten and a half',
  ' eleven',
  '\\ No newline at end of file',
  '',
].join('\n')

test('rows carry both sides\' line numbers across hunks', () => {
  assert.deepEqual(parseUnifiedDiff(DIFF), [
    { kind: 'hunk', header: 'function top()' },
    { kind: 'context', oldLine: 1, newLine: 1 },
    { kind: 'deleted', oldLine: 2 },
    { kind: 'added', newLine: 2 },
    { kind: 'context', oldLine: 3, newLine: 3 },
    { kind: 'hunk', header: '' },
    { kind: 'context', oldLine: 10, newLine: 10 },
    { kind: 'added', newLine: 11 },
    { kind: 'context', oldLine: 11, newLine: 12 },
  ])
  assert.deepEqual(diffStats(parseUnifiedDiff(DIFF)), { added: 2, deleted: 1 })
})

test('a new or removed file lists every line on one side', () => {
  assert.deepEqual(wholeFileRows(2, 'added').slice(1), [{ kind: 'added', newLine: 1 }, { kind: 'added', newLine: 2 }])
  assert.deepEqual(diffStats(wholeFileRows(3, 'deleted')), { added: 0, deleted: 3 })
})

test('a block comment spanning lines colours each of its lines', () => {
  const lines = highlightLines('/* one\ntwo */\nconst x = 1\n', 'a.ts')
  assert.equal(lines.length, 4)
  assert.equal(lines[1].replace(/<span class="tk-comment">([^<]*)<\/span>/g, "$1"), "two */")
  assert.match(lines[2], /<span class="tk-keyword">const<\/span>/)
})

test('text is escaped, and a file with no grammar is only escaped', () => {
  assert.deepEqual(highlightLines('a <b> & c', 'notes.unknown'), ['a &lt;b&gt; &amp; c'])
  assert.ok(!highlightLines('const s = "<x>"', 'a.ts').join('').includes('<x>'))
  assert.equal(grammarFor('Dockerfile') !== undefined, true)
  assert.equal(grammarFor('README'), undefined)
  assert.ok(grammarFor('.env.local'), '.env files use the dotenv grammar')
  assert.ok(grammarFor('fix.patch'))
  assert.ok(grammarFor('api.http'))
  assert.match(highlightLines('public class A { }', 'Program.cs')[0], /tk-keyword">public</)
  const project = highlightLines('<?xml version="1.0"?>\n<!-- one\ntwo -->\n<Project Sdk="Microsoft.NET.Sdk">', 'Api.csproj')
  assert.match(project[2], /tk-comment">two/)
  assert.match(project[3], /tk-tag_name">Project</)
})
