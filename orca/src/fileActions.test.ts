import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, beforeEach, test } from 'node:test'
import { buildFixtureRepo } from '../../scripts/demo/fixtureRepo.mjs'
import { asAbsolutePath } from '../../src/pathTypes'
import { clipboardCommand, discard, discardMany, filePaths, osCommand, restoreFromBase, resurrect } from './fileActions'
import { discoverRepos, type RepoInfo } from './repoData'

const dir = mkdtempSync(join(tmpdir(), 'ffe-actions-'))
const shop = join(dir, 'shop')
let repo: RepoInfo

function git(args: string[]): string {
  return execFileSync('git', args, { cwd: shop, encoding: 'utf8' }).trim()
}

beforeEach(async () => {
  buildFixtureRepo(shop)
  ;[repo] = await discoverRepos(asAbsolutePath(shop), 'shop')
})

after(() => rmSync(dir, { recursive: true, force: true }))

test('discard undoes a modified, a staged and an untracked file', async () => {
  await discard(repo, { path: 'src/checkout/payment.ts', status: 'M' })
  await discard(repo, { path: 'src/server.ts', status: 'M' })
  await discard(repo, { path: 'src/cart/giftCards.ts', status: 'U' })
  const left = git(['status', '--porcelain', '-uall']).split('\n').map(l => l.slice(3))
  assert.deepEqual(left.filter(p => ['src/checkout/payment.ts', 'src/server.ts', 'src/cart/giftCards.ts'].includes(p)), [])
  assert.ok(!existsSync(join(shop, 'src/cart/giftCards.ts')))
})

test('discard of a staged new file unstages and deletes it', async () => {
  writeFileSync(join(shop, 'brand-new.ts'), 'x\n')
  git(['add', 'brand-new.ts'])
  await discard(repo, { path: 'brand-new.ts', status: 'A' })
  assert.ok(!existsSync(join(shop, 'brand-new.ts')))
  assert.equal(git(['status', '--porcelain', '--', 'brand-new.ts']), '')
})

test('discarding many undoes each file, and one that fails stops none of the others', async () => {
  const failed = await discardMany(repo, [
    { path: 'src/checkout/payment.ts', status: 'M' },
    { path: 'no/such/file.ts', status: 'M' },
    { path: 'src/cart/giftCards.ts', status: 'U' },
  ])
  assert.deepEqual(failed.map(f => f.path), ['no/such/file.ts'])
  assert.ok(failed[0].reason.length > 0)
  const left = git(['status', '--porcelain', '-uall']).split('\n').map(l => l.slice(3))
  assert.ok(!left.includes('src/checkout/payment.ts'))
  assert.ok(!existsSync(join(shop, 'src/cart/giftCards.ts')))
})

test('resurrect writes back a deleted file as it was before the deleting commit', async () => {
  const deleting = git(['log', '--diff-filter=D', '--format=%H', '-1', '--', 'src/checkout/legacyCheckout.ts'])
  await resurrect(repo, deleting, 'src/checkout/legacyCheckout.ts')
  assert.equal(readFileSync(join(shop, 'src/checkout/legacyCheckout.ts'), 'utf8'), git(['show', `${deleting}^:src/checkout/legacyCheckout.ts`]) + '\n')
  await assert.rejects(resurrect(repo, deleting, 'src/checkout/legacyCheckout.ts'), /already exists/)
})

test('restore from base brings back a file deleted since the base', async () => {
  unlinkSync(join(shop, 'README.md'))
  await restoreFromBase(repo, 'HEAD~3', 'README.md')
  assert.ok(existsSync(join(shop, 'README.md')))
})

test('paths and OS commands are built per platform', () => {
  const { relative } = filePaths('/w', 'sub', 'a/b.ts')
  assert.equal(relative, 'sub/a/b.ts')
  assert.equal(filePaths('/w', '', 'a.ts').relative, 'a.ts')
  assert.deepEqual(osCommand('win32', 'reveal', 'D:\\w\\a.ts'), { command: 'explorer.exe', args: ['/select,"D:\\w\\a.ts"'], verbatim: true })
  assert.deepEqual(osCommand('darwin', 'open', '/w/a.ts'), { command: 'open', args: ['/w/a.ts'] })
  assert.deepEqual(osCommand('linux', 'reveal', '/w/x/a.ts').args, ['/w/x'])
  const clip = clipboardCommand('win32')
  assert.equal(clip.command, 'clip.exe')
  assert.deepEqual([...clip.encode('é').subarray(0, 2)], [0xff, 0xfe], 'UTF-16 with its byte order mark')
})
