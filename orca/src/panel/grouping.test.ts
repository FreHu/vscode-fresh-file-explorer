import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FileRow, RepoFiles } from 'orca'
import { buildTree, visibleRows } from './rows'

const DAY = 86_400_000

function file(path: string, opts: { date: number; author?: string; commit?: string; message?: string; pending?: boolean }): FileRow {
  return { key: `\u0000${path}`, repo: '', path, status: 'M', pending: opts.pending ?? false, date: opts.date, author: opts.author, commit: opts.commit, message: opts.message }
}

const repo: RepoFiles[] = [{
  repo: '',
  files: [
    file('src/a.ts', { date: 3 * DAY, author: 'Ada', commit: 'aaaaaaaa1', message: 'Add a\n\nbody' }),
    file('src/b.ts', { date: 2 * DAY, author: 'Bo', commit: 'bbbbbbbb2', message: 'Add b' }),
    file('README.md', { date: 1 * DAY, author: 'Ada', commit: 'aaaaaaaa1', message: 'Add a' }),
    file('wip.ts', { date: 4 * DAY, author: 'Me', pending: true }),
  ],
}]

function shape(mode: Parameters<typeof buildTree>[1]): string[] {
  return visibleRows(buildTree(repo, mode), new Set()).map(r =>
    r.kind === 'file' ? `  ${r.row.path}${r.showFolder ? ' +folder' : ''}` : `${r.label} (${r.count})${r.kind === 'group' && r.description ? ` ${r.description}` : ''}`)
}

test('Flat List: every file newest first, each showing its folder', () => {
  assert.deepEqual(shape('Flat List'), ['  wip.ts +folder', '  src/a.ts +folder', '  src/b.ts +folder', '  README.md +folder'])
})

test('Author: pending changes first, then authors by their newest change', () => {
  assert.deepEqual(shape('Author'), [
    'Pending changes (1)', '  wip.ts +folder',
    'Ada (2)', '  src/a.ts +folder', '  README.md +folder',
    'Bo (1)', '  src/b.ts +folder',
  ])
})

test('Commit Hash: the subject is the label, the short hash beside it', () => {
  assert.deepEqual(shape('Commit Hash'), [
    'Pending changes (1)', '  wip.ts +folder',
    'Add a (2) aaaaaaaa', '  src/a.ts +folder', '  README.md +folder',
    'Add b (1) bbbbbbbb', '  src/b.ts +folder',
  ])
})

test('Commit Hash: a file is under every commit that changed it, and Pending keeps its own', () => {
  const row = (path: string, commit: string, date: number): FileRow => ({ ...file(path, { date, commit, message: commit }), key: `\u0000${path}\u0000${commit}` })
  const files = [file('src/a.ts', { date: 9, pending: true }), file('src/b.ts', { date: 3, commit: 'new', message: 'new' })]
  const commitRows = [files[0], row('src/b.ts', 'new', 3), row('src/b.ts', 'old', 1), row('src/a.ts', 'old', 1)]
  const rows = visibleRows(buildTree([{ repo: '', files, commitRows }], 'Commit Hash'), new Set())
  assert.deepEqual(rows.map(r => (r.kind === 'file' ? r.row.path : `${r.label} ${r.kind === 'group' ? r.count : ''}`)), [
    'Pending changes 1', 'src/a.ts', 'new 1', 'src/b.ts', 'old 2', 'src/b.ts', 'src/a.ts',
  ])
  assert.equal(new Set(rows.map(r => r.key)).size, rows.length)
})

test('Moon Phase: groups follow the lunar cycle, not recency', () => {
  const labels = visibleRows(buildTree(repo, 'Moon Phase'), new Set()).filter(r => r.kind === 'group').map(r => r.kind === 'group' ? r.label : '')
  assert.equal(labels[0], 'Pending changes')
  const order = ['New Moon', 'Waxing Crescent', 'First Quarter', 'Waxing Gibbous', 'Full Moon', 'Waning Gibbous', 'Last Quarter', 'Waning Crescent']
  const ranks = labels.slice(1).map(l => order.findIndex(name => l.endsWith(name)))
  assert.deepEqual(ranks, [...ranks].sort((a, b) => a - b))
})

test('File Structure stays the default', () => {
  assert.deepEqual(shape(undefined), ['src (2)', '  src/a.ts', '  src/b.ts', '  wip.ts', '  README.md'])
})
