import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseLineLog } from './repoData'

const line = (hash: string, subject: string, decorations = '') => [hash, '1700000000', 'Ann', subject, decorations].join('\u001f')

test('lists the first commits with their tags, and finds tags further back too', () => {
  const log = [
    line('c3', 'Search box'),
    line('c2', 'Release 1.1', 'tag: v1.1, tag: v1.1-final'),
    line('c1', 'Release 1.0', 'tag: v1.0'),
    '',
  ].join('\n')
  const { commits, tagBack } = parseLineLog(log, 2)
  assert.deepEqual(commits.map(c => [c.hash, c.back, c.tags, c.date]), [['c3', 0, [], 1700000000000], ['c2', 1, ['v1.1', 'v1.1-final'], 1700000000000]])
  assert.deepEqual([...tagBack], [['v1.1', 1], ['v1.1-final', 1], ['v1.0', 2]])
})

test('the list reaches back to the newest tag when that lies further back', () => {
  const log = [line('c3', 'Work'), line('c2', 'More work'), line('c1', 'Release', 'tag: v1.0'), line('c0', 'Start')].join('\n')
  assert.deepEqual(parseLineLog(log, 1).commits.map(c => c.hash), ['c3', 'c2', 'c1'])
  assert.deepEqual(parseLineLog(log.replace('tag: v1.0', ''), 1).commits.map(c => c.hash), ['c3'])
})

test('a subject holding a comma or "tag: " text is not read as a tag', () => {
  const { commits } = parseLineLog(line('c1', 'Fix tag: parsing, again'), 1)
  assert.deepEqual(commits[0].tags, [])
  assert.equal(commits[0].subject, 'Fix tag: parsing, again')
})
