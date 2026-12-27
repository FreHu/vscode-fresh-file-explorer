import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FileRow, RepoFiles } from 'orca'
import { packRepoFiles, unpackRepoFiles } from './wire'

const row = (path: string, over: Partial<FileRow> = {}): FileRow => ({ key: `product\u0000${path}`, repo: 'product', path, status: 'M', pending: false, ...over })
const fix = { commit: 'a'.repeat(40), message: 'Fix the cart\n\nLonger body', author: 'Ada', date: 1000 }
const repo: RepoFiles = {
  repo: 'product',
  base: 'b'.repeat(40),
  commits: { total: 3, firstParent: 2 },
  files: [
    row('src/a.ts', { status: 'U', pending: true, date: 5000, author: 'Me', lines: [9, 4] }),
    row('src/b.ts', fix),
    row('src/c.ts', { ...fix, status: 'R', oldPath: 'src/old-c.ts' }),
    row('src/d.ts', { ...fix, date: 2000 }),
    row('docs/e.md', { commit: 'c'.repeat(40), message: 'Docs', author: 'Bo', date: 900, status: 'D' }),
  ],
}

test('commit rows travel packed too, and come back exactly', () => {
  const older = { commit: 'c'.repeat(40), message: 'Docs', author: 'Bo', date: 900 }
  const commitRow = (path: string, over: Partial<FileRow>) => { const r = row(path, over); return { ...r, key: `${r.key}\u0000${r.commit}` } }
  const withCommits: RepoFiles = { ...repo, commitRows: [
    row('src/a.ts', { status: 'U', pending: true, date: 5000, author: 'Me', lines: [1, 0] }),
    commitRow('src/b.ts', fix),
    commitRow('src/c.ts', { ...fix, status: 'R', oldPath: 'src/old-c.ts' }),
    commitRow('src/b.ts', { ...older, status: 'A', superseded: true }),
    commitRow('gone.ts', { ...older, status: 'D' }),
  ] }
  const packed = packRepoFiles(withCommits)
  assert.deepEqual(packed.commitRows!.map(r => ('file' in r ? r.file : r.path)), ['src/a.ts', 1, 2, 1, 'gone.ts'])
  assert.deepEqual(unpackRepoFiles(JSON.parse(JSON.stringify(packed))), withCommits)
})

test('packing and unpacking gives back every row exactly', () => {
  assert.deepEqual(unpackRepoFiles(JSON.parse(JSON.stringify(packRepoFiles(repo)))), repo)
})

test('each commit travels once, and rows drop what their repo and commit say', () => {
  const packed = packRepoFiles(repo)
  assert.deepEqual(packed.commitTable.map(c => c.hash[0]), ['a', 'c'])
  const [pending, b, , d] = packed.files
  assert.deepEqual(b, { path: 'src/b.ts', status: 'M', commit: 0 })
  assert.equal(d.date, 2000, 'a date that differs from the commit stays on the row')
  assert.deepEqual(pending, { path: 'src/a.ts', status: 'U', pending: true, date: 5000, author: 'Me', lines: [9, 4] })
  assert.ok(JSON.stringify(packed).length < JSON.stringify(repo).length)
})

test('a repo that comes whole, from before the packing, passes through', () => {
  assert.equal(unpackRepoFiles(repo), repo)
})
