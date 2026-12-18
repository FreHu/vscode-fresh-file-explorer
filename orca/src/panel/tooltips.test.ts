import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FileRow, RepoFiles } from 'orca'
import { buildTree, visibleRows } from './rows'
import { commitTooltip, fileTooltip } from './tooltips'

const HASH = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678'
const row: FileRow = {
  key: '\u0000src/cart.ts', repo: '', path: 'src/cart.ts', status: 'M', pending: false,
  date: Date.UTC(2026, 0, 2, 10, 0), author: 'Ada Okafor', message: 'Fix the cart', commit: HASH,
}

test('a commit row shows the whole message once it has loaded, the subject before', () => {
  const before = commitTooltip(row, 2, undefined)
  assert.match(before, new RegExp(`^Commit: ${HASH}\nAuthor: Ada Okafor\nDate: .+\nFiles: 2\n`))
  assert.match(before, /Message:\nFix the cart$/)
  const after = commitTooltip(row, 2, 'Fix the cart\n\nThe total ignored coupons.')
  assert.match(after, /Message:\nFix the cart\n\nThe total ignored coupons\.$/)
})

test('a file row names its path, then status, date, author, commit and subject', () => {
  const tip = fileTooltip({ ...row, message: 'Fix the cart\n\nbody' })
  assert.match(tip, new RegExp(`^src/cart\\.ts\nStatus: modified\nModified: .+\nAuthor: Ada Okafor\nCommit: ${HASH}\nMessage: Fix the cart$`))
})

test('a pending file has no commit lines', () => {
  assert.equal(fileTooltip({ key: '\u0000a.ts', repo: '', path: 'a.ts', status: 'M', pending: true }), 'a.ts\nStatus: modified')
})

test('only commit groups carry the row their tooltip reads', () => {
  const repos: RepoFiles[] = [{ repo: '', files: [row, { ...row, key: '\u0000b.ts', path: 'b.ts', pending: true, commit: undefined }] }]
  const groups = visibleRows(buildTree(repos, 'Commit Hash'), new Set()).filter(r => r.kind === 'group')
  assert.deepEqual(groups.map(g => g.kind === 'group' ? g.commit?.commit : null), [undefined, HASH])
})
