import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import type { FileRow } from 'orca'
import { buildFixtureRepo } from '../../../scripts/demo/fixtureRepo.mjs'
import { asAbsolutePath } from '../../../src/pathTypes'
import { discoverRepos, loadDiff, type RepoInfo } from '../repoData'
import { KEEP_MS, sweep } from '../requestFiles'
import { diffStats, parseUnifiedDiff } from './parse'
import { diffRequestFor, sideLabel, WORKTREE } from './request'

let dir = ''
let shop = ''
let repo: RepoInfo

function git(args: string[]): string {
  return execFileSync('git', args, { cwd: shop, encoding: 'utf8' }).trim()
}

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ffe-diff-'))
  shop = join(dir, 'shop')
  buildFixtureRepo(shop)
  ;[repo] = await discoverRepos(asAbsolutePath(shop), 'shop')
})

after(() => rmSync(dir, { recursive: true, force: true }))

test('a modified file diffs HEAD against the working tree, and the rows match git\'s counts', async () => {
  const answer = await loadDiff(repo, { repo: '', path: 'src/checkout/payment.ts', from: 'HEAD', to: WORKTREE })
  assert.equal(answer.oldText, git(['show', 'HEAD:src/checkout/payment.ts']) + '\n')
  const [added, deleted] = git(['diff', '--numstat', 'HEAD', '--', 'src/checkout/payment.ts']).split('\t').map(Number)
  assert.deepEqual(diffStats(parseUnifiedDiff(answer.diff)), { added, deleted })
})

test('an untracked file has no old side and no diff to read', async () => {
  const answer = await loadDiff(repo, { repo: '', path: 'src/cart/giftCards.ts', from: null, to: WORKTREE })
  assert.equal(answer.oldText, null)
  assert.ok(answer.newText)
  assert.equal(answer.diff, '')
})

test('a commit diffs against its parent; the first commit\'s missing parent counts as no file', async () => {
  const commits = git(['log', '--format=%H', '--', 'README.md']).split('\n')
  const newest = await loadDiff(repo, { repo: '', path: 'README.md', from: `${commits[0]}^`, to: commits[0] })
  assert.ok(newest.diff.includes('@@'))
  const first = await loadDiff(repo, { repo: '', path: 'README.md', from: `${commits.at(-1)}^`, to: commits.at(-1)! })
  assert.equal(first.oldText, null)
  assert.ok(first.newText)
})

test('panel rows ask for the diff a click should show', () => {
  const row = (over: Partial<FileRow>): FileRow => ({ key: '', repo: 'r', path: 'a.ts', status: 'M', pending: false, ...over })
  assert.deepEqual(diffRequestFor(row({ pending: true }), { tab: 'compare', base: 'abc', source: 'HEAD' }), { repo: 'r', path: 'a.ts', from: 'abc', to: WORKTREE })
  assert.deepEqual(diffRequestFor(row({ oldPath: 'old.ts' }), { tab: 'compare', base: 'abc', source: 'HEAD' }), { repo: 'r', path: 'a.ts', oldPath: 'old.ts', from: 'abc', to: 'HEAD' })
  assert.deepEqual(diffRequestFor(row({ pending: true, status: 'U' }), { tab: 'fresh' }), { repo: 'r', path: 'a.ts', from: null, to: WORKTREE })
  assert.deepEqual(diffRequestFor(row({ commit: 'c1' }), { tab: 'fresh' }), { repo: 'r', path: 'a.ts', from: 'c1^', to: 'c1' })
  assert.equal(sideLabel('0123456789abcdef0123456789abcdef01234567^'), '01234567^')
  assert.equal(sideLabel(WORKTREE), 'working tree')
})

test('the sweep deletes request files older than two days and keeps newer ones', async () => {
  const base = join(dir, 'requests')
  mkdirSync(join(base, 'old-folder'), { recursive: true })
  writeFileSync(join(base, 'old.ffediff'), '{}')
  writeFileSync(join(base, 'new.ffediff'), '{}')
  const old = new Date(Date.now() - KEEP_MS - 60_000)
  utimesSync(join(base, 'old.ffediff'), old, old)
  utimesSync(join(base, 'old-folder'), old, old)
  await sweep(base.replace(/\\/g, '/'))
  assert.deepEqual([existsSync(join(base, 'old.ffediff')), existsSync(join(base, 'old-folder')), existsSync(join(base, 'new.ffediff'))], [false, false, true])
})
