import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FileRow, RepoFiles } from 'orca'
import { commitComparison, comparisonTree, leftOut, newComparisonId, onlyRepoOf, readComparisons, splitScope, type Comparison } from './comparisons'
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

test('a new workspace on a branch starts with what the branch adds, then the rolling comparison', () => {
  assert.deepEqual(readComparisons(null, { source: '', target: '' }, 'origin/main'), [
    { id: 'branch', source: '', target: 'origin/main' },
    { id: 'main', source: '', target: 'HEAD~10' },
  ])
  // The same comparison twice would be one row twice.
  assert.deepEqual(readComparisons(null, { source: '', target: 'main' }, 'main'), [{ id: 'main', source: '', target: 'main' }])
  // A saved list wins: the base only shapes a workspace's first visit.
  assert.deepEqual(readComparisons(JSON.stringify([rolling]), { source: '', target: '' }, 'origin/main'), [rolling])
})

test('a blank row someone added and never filled in is not restored', () => {
  assert.deepEqual(readComparisons(JSON.stringify([rolling, { id: 'new', source: '', target: '' }]), { source: '', target: '' }), [rolling])
})

test("a picked commit becomes its own change, named by its subject when it's known", () => {
  const commits = [{ hash: 'abcdef1234567890', subject: 'Search box' }]
  assert.deepEqual(commitComparison('abcdef123456', commits), { source: 'abcdef123456', target: 'abcdef123456^', label: 'Search box' })
  assert.deepEqual(commitComparison(' 9999999 ', commits), { source: '9999999', target: '9999999^' })
  assert.deepEqual(commitComparison('main', commits), { source: 'main', target: 'main^' })
})

test('a label is kept when saved, and dropped when not text', () => {
  const saved = JSON.stringify([{ ...rolling, label: 'Search box' }, { ...branch, label: 7 }])
  assert.deepEqual(readComparisons(saved, { source: '', target: '' }), [{ ...rolling, label: 'Search box' }, branch])
})

test('a new id differs from every taken one', () => {
  const values = [0.123456789, 0.123456789, 0.987654321]
  const id = newComparisonId([{ id: (0.123456789).toString(36).slice(2, 8), source: '', target: 'x' }], () => values.shift()!)
  assert.equal(id, (0.987654321).toString(36).slice(2, 8))
})

test('a known commit brings its repo; a prefix that fits two commits brings nothing', () => {
  const commits = [{ hash: 'abcd111111', subject: 'Search box', repo: 'd:/api' }, { hash: 'abcd222222', subject: 'Other', repo: 'd:/ui' }]
  assert.deepEqual(commitComparison('abcd1111', commits), { source: 'abcd1111', target: 'abcd1111^', label: 'Search box', repo: 'd:/api' })
  assert.deepEqual(commitComparison('abcd', commits), { source: 'abcd', target: 'abcd^' })
})

test("a comparison's repo is kept when saved", () => {
  assert.deepEqual(readComparisons(JSON.stringify([{ ...branch, repo: 'd:/api' }, { ...rolling, repo: 3 }]), { source: '', target: '' }), [{ ...branch, repo: 'd:/api' }, rolling])
})

const found = (repo: string): RepoFiles => ({ repo, files: [] })
const lacks = (...names: string[]) => names.map(repo => ({ repo, ref: 'v2' }))

test('refs only one repo has tie the comparison to it', () => {
  assert.equal(onlyRepoOf({ repos: [found('api')], missing: lacks('ui') }), 'api')
  assert.equal(onlyRepoOf({ repos: [found('api')], missing: [] }), undefined)
  assert.equal(onlyRepoOf({ repos: [found('api'), found('ui')], missing: lacks('docs') }), undefined)
  assert.equal(onlyRepoOf({ repos: [], missing: lacks('ui') }), undefined)
})

test('what a comparison leaves out is one line, and a problem only when no repo has the ref', () => {
  assert.deepEqual(leftOut({ repos: [found('api')], missing: [], same: [] }), {})
  assert.equal(leftOut({ repos: [found('api')], missing: lacks('ui', 'docs') }).note, 'Only in api')
  assert.equal(leftOut({ repos: [found('api'), found('web')], missing: lacks('ui', 'docs'), same: ['api-2'] }).note, 'Not in ui, docs · Same in api-2')
  assert.equal(leftOut({ repos: [found('api'), found('web')], missing: lacks('a', 'b', 'c', 'd') }).note, 'Not in 4 other repos')
  assert.equal(leftOut({ repos: [], missing: lacks('ui', 'docs') }).problem, 'No repo here has “v2”.')
  assert.equal(leftOut({ repos: [], missing: lacks('api') }).problem, 'api has no “v2”.')
  assert.equal(leftOut({ repos: [], missing: lacks('') }).problem, 'This repo has no “v2”.')
})
