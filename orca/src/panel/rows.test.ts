import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FileRow, RepoFiles } from 'orca'
import { age, buildTree, treeKeyAction, visibleRows } from './rows.ts'

function file(repo: string, path: string, date: number, pending = false): FileRow {
  return { key: `${repo}\u0000${path}`, repo, path, status: 'M', pending, date }
}

const oneRepo: RepoFiles[] = [{
  repo: '',
  files: [
    file('', 'src/a/deep/x.ts', 1),
    file('', 'src/b.ts', 3),
    file('', 'README.md', 2),
  ],
}]

test('a lone folder chain shows as one row, newest folder first', () => {
  const rows = visibleRows(buildTree(oneRepo), new Set())
  assert.deepEqual(rows.map(r => (r.kind === 'file' ? r.row.path : `${r.kind}:${r.label}`)), [
    'folder:src',
    'folder:a/deep',
    'src/a/deep/x.ts',
    'src/b.ts',
    'README.md',
  ])
})

test('a collapsed folder hides what is below it', () => {
  const tree = buildTree(oneRepo)
  const rows = visibleRows(tree, new Set(['d:\u0000src']))
  assert.deepEqual(rows.map(r => r.key), ['d:\u0000src', 'f:\u0000README.md'])
})

test('several repos get a node each; a repo with no files and no error is left out', () => {
  const repos: RepoFiles[] = [
    { repo: 'product', files: [file('product', 'a.ts', 1)] },
    { repo: 'empty', files: [] },
    { repo: 'broken', files: [], error: 'bad ref' },
  ]
  const rows = visibleRows(buildTree(repos), new Set())
  assert.deepEqual(rows.map(r => r.key), ['r:product', 'f:product\u0000a.ts', 'r:broken'])
})

test('arrow keys move, open, close and step to the parent', () => {
  const tree = buildTree(oneRepo)
  const open = visibleRows(tree, new Set())
  assert.deepEqual(treeKeyAction(open, undefined, 'ArrowDown'), { select: 'd:\u0000src' })
  assert.deepEqual(treeKeyAction(open, 'd:\u0000src', 'ArrowRight'), { select: 'd:\u0000src/a/deep' })
  assert.deepEqual(treeKeyAction(open, 'd:\u0000src', 'ArrowLeft'), { toggle: 'd:\u0000src' })
  assert.deepEqual(treeKeyAction(open, 'f:\u0000src/b.ts', 'ArrowLeft'), { select: 'd:\u0000src' })
  const closed = visibleRows(tree, new Set(['d:\u0000src']))
  assert.deepEqual(treeKeyAction(closed, 'd:\u0000src', 'ArrowRight'), { toggle: 'd:\u0000src' })
  assert.deepEqual(treeKeyAction(closed, 'f:\u0000README.md', 'ArrowDown'), { select: 'f:\u0000README.md' })
})

test('age uses the largest whole unit', () => {
  const now = 10 * 24 * 3_600_000
  assert.equal(age(now - 5 * 60_000, now), '5m')
  assert.equal(age(now - 3 * 3_600_000, now), '3h')
  assert.equal(age(now - 3 * 24 * 3_600_000, now), '3d')
  assert.equal(age(undefined, now), '')
})
