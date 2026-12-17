import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FileRow, RepoFiles } from 'orca'
import { comparisonTree, newComparisonId, readComparisons, splitScope, type Comparison } from './comparisons'
import { folderOfKey } from './menu'
import { visibleRows } from './rows'

function file(path: string): FileRow {
  return { key: `\u0000${path}`, repo: '', path, status: 'M', pending: false, date: 1 }
}
const repos: RepoFiles[] = [{ repo: '', files: [file('src/a.ts'), file('b.ts')] }]
const rolling: Comparison = { id: 'one', source: '', target: 'HEAD~10' }
const branch: Comparison = { id: 'two', source: '', target: 'main' }

test("a comparison's tree carries its id in every key, and folder keys still read back", () => {
  const rows = visibleRows(comparisonTree('one', { state: 'done', repos }, 'File Structure'), new Set())
  assert.deepEqual(rows.map(r => r.kind), ['folder', 'file', 'file'])
  assert.ok(rows.every(r => splitScope(r.key).id === 'one'))
  assert.deepEqual(folderOfKey(rows[0].key), { repo: '', path: 'src' })
})

test('the same file under two comparisons is two distinct rows', () => {
  const keys = ['one', 'two'].flatMap(id => visibleRows(comparisonTree(id, { state: 'done', repos }, 'Flat List'), new Set()).map(r => r.key))
  assert.equal(keys.length, 4)
  assert.equal(new Set(keys).size, 4)
})

test('a comparison has no tree until it has loaded', () => {
  assert.deepEqual(comparisonTree('one', { state: 'loading' }, 'Flat List'), [])
  assert.deepEqual(comparisonTree('one', undefined, 'Flat List'), [])
})

test('the saved list is read back; nothing saved, or junk, gives the earlier single comparison', () => {
  assert.deepEqual(readComparisons(JSON.stringify([rolling, branch]), { source: '', target: 'x' }), [rolling, branch])
  assert.deepEqual(readComparisons(null, { source: 'feature', target: 'main' }), [{ id: 'main', source: 'feature', target: 'main' }])
  assert.deepEqual(readComparisons('{not json', { source: '', target: '' }), [{ id: 'main', source: '', target: 'HEAD~10' }])
  assert.deepEqual(readComparisons(JSON.stringify([{ id: 'x' }]), { source: '', target: 'HEAD~3' }), [{ id: 'main', source: '', target: 'HEAD~3' }])
})

test('a blank row someone added and never filled in is not restored', () => {
  assert.deepEqual(readComparisons(JSON.stringify([rolling, { id: 'new', source: '', target: '' }]), { source: '', target: '' }), [rolling])
})

test('a new id differs from every taken one', () => {
  const values = [0.123456789, 0.123456789, 0.987654321]
  const id = newComparisonId([{ id: (0.123456789).toString(36).slice(2, 8), source: '', target: 'x' }], () => values.shift()!)
  assert.equal(id, (0.987654321).toString(36).slice(2, 8))
})
