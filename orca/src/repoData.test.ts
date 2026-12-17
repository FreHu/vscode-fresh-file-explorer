import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { buildFixtureRepo, buildSubmoduleWorkspace } from '../../scripts/demo/fixtureRepo.mjs'
import { asAbsolutePath } from '../../src/pathTypes'
import { discoverRepos, HEAD_SOURCE, loadCompare, loadFresh, loadHistory, repoKey, type RepoInfo } from './repoData'

let dir = ''
let repo: RepoInfo

function git(cwd: string, args: string[]): string[] {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).split('\n').filter(Boolean)
}

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ffe-orca-'))
  buildFixtureRepo(join(dir, 'shop'))
  ;[repo] = await discoverRepos(asAbsolutePath(join(dir, 'shop')), 'shop')
})

after(() => rmSync(dir, { recursive: true, force: true }))

test('compare lists what git diff lists from the merge base, plus pending files when the source is HEAD', async () => {
  const shop = join(dir, 'shop')
  const answer = await loadCompare(repo, HEAD_SOURCE, 'HEAD~3')
  const committed = git(shop, ['diff', '--name-only', 'HEAD~3', 'HEAD'])
  const pending = git(shop, ['status', '--porcelain', '-uall']).map(line => line.slice(3))
  const expected = new Set([...committed, ...pending])
  assert.deepEqual(new Set(answer.files.map(f => f.path)), expected)
  assert.ok(answer.files.some(f => f.pending), 'the fixture has pending changes')
  assert.equal(answer.commits?.total, 3)
})

test('compare from another ref leaves pending changes out', async () => {
  const answer = await loadCompare(repo, 'HEAD~1', 'HEAD~2')
  assert.deepEqual(answer.files.map(f => f.path).sort(), git(join(dir, 'shop'), ['diff', '--name-only', 'HEAD~2', 'HEAD~1']).sort())
  assert.ok(answer.files.every(f => !f.pending))
})

test('a bad ref is this repo\'s error, not a thrown one', async () => {
  const answer = await loadCompare(repo, HEAD_SOURCE, 'no-such-branch')
  assert.equal(answer.files.length, 0)
  assert.ok(answer.error)
})

test('fresh with days 0 lists pending changes only', async () => {
  const pendingOnly = await loadFresh(repo, 0)
  assert.ok(pendingOnly.files.length > 0)
  assert.ok(pendingOnly.files.every(f => f.pending))
  const week = await loadFresh(repo, 7)
  assert.ok(week.files.length > pendingOnly.files.length)
  assert.ok(week.files.every(f => f.pending || f.commit), 'committed rows carry their commit')
})

test('history lists what git log --follow lists for the file', async () => {
  const history = await loadHistory(repo, 'README.md')
  const expected = git(join(dir, 'shop'), ['log', '--follow', '--format=%H', '--', 'README.md'])
  assert.deepEqual(history.commits.map(c => c.hash), expected)
  assert.equal(history.label, 'README.md')
})

test('a workspace folder with a submodule yields both repos', async () => {
  const root = join(dir, 'with-submodule')
  buildSubmoduleWorkspace(root)
  const repos = await discoverRepos(asAbsolutePath(root), 'with-submodule')
  assert.ok(repos.length >= 2, `found ${repos.map(repoKey).join(', ')}`)
})
