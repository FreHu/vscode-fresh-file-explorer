import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sniffDelimiter } from './csvGrammar'
import { highlightLines } from './highlight'

/** Reads each line back as the column numbers of its coloured pieces, delimiters as `|`. */
function columns(line: string): string {
  return [...line.matchAll(/<span class="tk-(column\d|delimiter)">/g)].map(m => (m[1] === 'delimiter' ? '|' : m[1].slice(-1))).join('')
}

test('each column of a row takes the next colour, delimiters apart', () => {
  const [header, row] = highlightLines('id,name,city\n1,Ada,Bratislava\n', 'people.csv')
  assert.equal(columns(header), '0|1|2')
  assert.equal(columns(row), '0|1|2')
})

test('a quoted field keeps its delimiters and line breaks in one column', () => {
  const lines = highlightLines('a,"b, still b\nand b",c\n', 'x.csv')
  assert.equal(columns(lines[0]), '0|1')
  assert.equal(columns(lines[1]), '1|2', 'the second line continues column 1, then column 2')
})

test('the delimiter comes from the first line; .tsv uses tabs', () => {
  assert.equal(sniffDelimiter('a;b;c\n1,2;3'), ';')
  assert.equal(sniffDelimiter('a|b\n'), '|')
  assert.equal(sniffDelimiter('single'), ',')
  assert.equal(columns(highlightLines('a\tb\n', 'x.tsv')[0]), '0|1')
})
