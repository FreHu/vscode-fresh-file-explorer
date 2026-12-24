import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FileRow, RepoFiles } from 'orca'
import { filesUnder, folderOfKey, menuFor, subtreeKeys } from './menu'
import { buildTree, type VisibleRow } from './rows'

function fileRow(over: Partial<FileRow>): VisibleRow {
  return { kind: 'file', key: 'f:x', depth: 0, showFolder: false, row: { key: 'x', repo: '', path: 'a.ts', status: 'M', pending: false, ...over } }
}
const actions = (row: VisibleRow, tab: 'compare' | 'fresh' = 'fresh', hasBase = true) => menuFor(row, { tab, hasBase }).map(i => i.action)

test('an older deletion offers no restore: the file came back since', () => {
  const row = { key: 'f', repo: '', path: 'a.ts', status: 'D', pending: false, commit: 'c1' }
  const labels = (superseded?: true) => menuFor({ kind: 'file', key: 'f', depth: 0, showFolder: false, row: { ...row, ...(superseded ? { superseded } : {}) } }, { tab: 'compare', hasBase: true }).map(i => i.action)
  assert.ok(labels().includes('restoreBase'))
  assert.ok(!labels(true).includes('restoreBase'))
  assert.ok(labels(true).includes('open'))
})

test('an uncommitted file can be discarded, a committed one opened as its commit', () => {
  assert.ok(actions(fileRow({ pending: true })).includes('discard'))
  assert.ok(!actions(fileRow({ pending: true })).includes('openCommit'))
  assert.ok(actions(fileRow({ commit: 'c1' })).includes('openCommit'))
  assert.ok(!actions(fileRow({ commit: 'c1' })).includes('discard'))
})

test('a deleted file is restored from the baseline in Compare and resurrected in Fresh', () => {
  const deleted = fileRow({ status: 'D', commit: 'c1' })
  assert.ok(actions(deleted, 'compare').includes('restoreBase'))
  assert.ok(!actions(deleted, 'compare').includes('resurrect'))
  assert.ok(actions(deleted, 'fresh').includes('resurrect'))
  assert.ok(!actions(deleted, 'fresh').includes('open'), "a deleted file can't be opened or revealed")
  assert.ok(!actions(deleted, 'fresh').includes('reveal'))
})

test('folders copy and reveal; groups only expand and collapse', () => {
  const folder: VisibleRow = { kind: 'folder', key: 'd:\u0000src', depth: 0, label: 'src', count: 1, expanded: true }
  assert.deepEqual(actions(folder), ['expand', 'collapse', 'copyRelative', 'copyAbsolute', 'copyUrl', 'reveal'])
  const group: VisibleRow = { kind: 'group', key: 'g:x', depth: 0, label: 'Ada', icon: 'author', count: 1, expanded: true }
  assert.deepEqual(actions(group), ['expand', 'collapse'])
})

test('the Pending changes group can discard all its files, and says it changes files on disk', () => {
  const pending: VisibleRow = { kind: 'group', key: 'g:p', depth: 0, label: 'Pending changes', icon: 'pending', count: 2, expanded: true }
  const items = menuFor(pending, { tab: 'fresh', hasBase: false })
  assert.deepEqual(items.map(i => i.action), ['expand', 'collapse', 'discardAll'])
  assert.equal(items[2].danger, true)
})

test("a group's files are the ones below it, and only those", () => {
  const file = (path: string, pending: boolean): FileRow => ({ key: `\u0000${path}`, repo: '', path, status: 'M', pending, date: 1, ...(pending ? {} : { commit: 'c1' }) })
  const repos: RepoFiles[] = [{ repo: '', files: [file('a.ts', true), file('b.ts', true), file('c.ts', false)] }]
  const tree = buildTree(repos, 'Commit Hash')
  const pendingKey = tree.find(n => n.kind === 'group' && n.icon === 'pending')!.key
  assert.deepEqual(filesUnder(tree, pendingKey).map(f => f.path).sort(), ['a.ts', 'b.ts'])
  assert.deepEqual(filesUnder(tree, 'g:nothing'), [])
})

test('folder keys give back their repo and path', () => {
  assert.deepEqual(folderOfKey('d:product\u0000src/a'), { repo: 'product', path: 'src/a' })
  assert.deepEqual(folderOfKey('r:product'), { repo: 'product', path: '' })
  assert.equal(folderOfKey('g:x'), undefined)
})

test('a subtree lists its own key and every folder below it', () => {
  const file = (path: string): FileRow => ({ key: `\u0000${path}`, repo: '', path, status: 'M', pending: false, date: 1 })
  const repos: RepoFiles[] = [{ repo: '', files: [file('src/a/x.ts'), file('src/b/y.ts'), file('top.ts')] }]
  assert.deepEqual(subtreeKeys(buildTree(repos), 'd:\u0000src').sort(), ['d:\u0000src', 'd:\u0000src/a', 'd:\u0000src/b'])
  assert.deepEqual(subtreeKeys(buildTree(repos), 'f:\u0000top.ts'), [])
})
