import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FileRow, RepoFiles } from 'orca'
import manifest from '../../plugin-source.json' with { type: 'json' }
import { fileNesting } from '../displaySettings'
import { comparisonTree, scopedKey } from './comparisons'
import { filesUnder, subtreeKeys } from './menu'
import { buildTree, treeKeyAction, visibleRows, type VisibleRow } from './rows'

function file(path: string, date: number): FileRow {
  return { key: `\u0000${path}`, repo: '', path, status: 'M', pending: false, date }
}

const repos: RepoFiles[] = [{ repo: '', files: [file('src/a.ts', 1), file('src/a.spec.ts', 9), file('src/b.ts', 5), file('src/lone.spec.ts', 3)] }]
const setting = (key: string) => manifest.contributes.settings.find((s: { key: string }) => s.key === key)?.default
const defaults = { nestFiles: setting('nestFiles')!, nestingPatterns: setting('nestingPatterns')! }
const { nesting, problems } = fileNesting(defaults, false)
const outline = (rows: VisibleRow[]) => rows.map(r => `${'  '.repeat(r.depth)}${r.kind === 'file' ? r.row.path.slice(r.row.path.lastIndexOf('/') + 1) : r.label}`)
const key = (path: string) => `f:\u0000${path}`

test('the default patterns nest a spec, and a file goes by the newest one in its nest', () => {
  assert.deepEqual(problems, [])
  assert.deepEqual(outline(visibleRows(buildTree(repos, 'File Structure', nesting), new Set())), [
    'src', '  a.ts', '    a.spec.ts', '  b.ts', '  lone.spec.ts',
  ])
})

test('grouped by commit, files nest within their commit only', () => {
  const at = (path: string, date: number, commit: string): FileRow => ({ ...file(path, date), commit, message: commit })
  const files = [at('src/a.ts', 9, 'new'), at('src/a.spec.ts', 9, 'new'), at('lib/a.spec.ts', 9, 'new'), at('src/b.spec.ts', 9, 'new'), at('src/b.ts', 1, 'old')]
  const rows = visibleRows(buildTree([{ repo: '', files }], 'Commit Hash', nesting), new Set())
  assert.deepEqual(rows.map(r => `${'  '.repeat(r.depth)}${r.kind === 'file' ? r.row.path : r.label}`), [
    'new', '  src/a.ts', '    src/a.spec.ts', '  lib/a.spec.ts', '  src/b.spec.ts', 'old', '  src/b.ts',
  ])
  assert.equal(rows[0].kind === 'group' && rows[0].count, 4)
})

test('the flat list never nests, and nothing does with the setting off', () => {
  assert.ok(buildTree(repos, 'Flat List', nesting).every(n => n.children.length === 0))
  assert.equal(fileNesting({ ...defaults, nestFiles: false }, false).nesting, undefined)
})

test('a file folds its nested files, by key and with the arrows; a leaf has nothing to fold', () => {
  const tree = buildTree(repos, 'File Structure', nesting)
  const open = visibleRows(tree, new Set())
  assert.deepEqual(open.map(r => r.expanded), [true, true, undefined, undefined, undefined])
  assert.deepEqual(outline(visibleRows(tree, new Set([key('src/a.ts')]))), ['src', '  a.ts', '  b.ts', '  lone.spec.ts'])
  assert.deepEqual(treeKeyAction(open, key('src/a.ts'), 'ArrowLeft'), { toggle: key('src/a.ts') })
  assert.deepEqual(treeKeyAction(open, key('src/a.ts'), 'ArrowRight'), { select: key('src/a.spec.ts') })
  assert.deepEqual(treeKeyAction(open, key('src/a.spec.ts'), 'ArrowLeft'), { select: key('src/a.ts') })
  assert.equal(treeKeyAction(open, key('src/b.ts'), 'ArrowRight'), undefined)
})

test('a folder still covers nested files, and Collapse All folds them', () => {
  const tree = buildTree(repos, 'File Structure', nesting)
  assert.equal(filesUnder(tree, 'd:\u0000src').length, 4)
  assert.deepEqual(subtreeKeys(tree, 'd:\u0000src'), ['d:\u0000src', key('src/a.ts')])
})

test("a nested file's key carries its comparison, so its diff opens against the right base", () => {
  const rows = visibleRows(comparisonTree('main', { state: 'done', repos }, 'File Structure', nesting), new Set())
  assert.equal(rows[2].key, scopedKey('main', key('src/a.spec.ts')))
})
