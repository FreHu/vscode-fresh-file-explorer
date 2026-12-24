import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { buildFixtureRepo, buildSubmoduleWorkspace } from '../../scripts/demo/fixtureRepo.mjs'
import { asAbsolutePath } from '../../src/pathTypes'
import { discoverRepos, findWorkspaceRepos, HEAD_SOURCE, loadCompare, loadFresh, loadHistory, loadRefs, repoKey, type RepoInfo } from './repoData'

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

/** Lists what each commit changed as git itself says, one commit at a time. */
function filesOfCommits(cwd: string, range: string[]): Record<string, string[]> {
  return Object.fromEntries(git(cwd, ['log', '--format=%h', ...range])
    .map(hash => [hash, git(cwd, ['diff-tree', '-r', '--root', '--no-commit-id', '--name-only', hash]).sort()]))
}

function rowsByCommit(rows: { commit?: string; path: string }[] = []): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  for (const r of rows) (out[r.commit!] ??= []).push(r.path)
  for (const paths of Object.values(out)) paths.sort()
  return out
}

test('commit rows list every file of every commit, in Compare and Fresh, uncommitted changes or not', async () => {
  const shop = join(dir, 'shop')
  const compare = await loadCompare(repo, HEAD_SOURCE, 'HEAD~8')
  assert.deepEqual(rowsByCommit(compare.commitRows), filesOfCommits(shop, ['HEAD~8..HEAD']))
  const rows = compare.commitRows!
  assert.equal(new Set(rows.map(r => r.key)).size, rows.length, 'every row has its own key')
  // payment.ts has an uncommitted change and several commits.
  const payment = rows.filter(r => r.path === 'src/checkout/payment.ts')
  assert.ok(payment.length > 1)
  assert.ok(payment.every(r => r.superseded), 'the uncommitted change is the newest')

  const fresh = await loadFresh(repo, 15)
  assert.deepEqual(rowsByCommit(fresh.commitRows), filesOfCommits(shop, [`--since=${new Date(Date.now() - 15 * 86_400_000).toISOString()}`]))
})

test('a file added and deleted again, or renamed, still shows in the commits that changed it', async () => {
  const cwd = join(dir, 'churn')
  mkdirSync(cwd)
  const commit = (message: string) => { git(cwd, ['add', '-A']); git(cwd, ['-c', 'user.name=Ada', '-c', 'user.email=ada@example.com', 'commit', '-q', '-m', message]) }
  git(cwd, ['init', '-q', '-b', 'main'])
  writeFileSync(join(cwd, 'keep.txt'), 'one\ntwo\nthree\n')
  commit('base')
  writeFileSync(join(cwd, 'temp.txt'), 'x\n')
  commit('add temp')
  rmSync(join(cwd, 'temp.txt'))
  git(cwd, ['mv', 'keep.txt', 'kept.txt'])
  commit('drop temp, rename keep')
  const [found] = await discoverRepos(asAbsolutePath(cwd), 'churn')
  const answer = await loadCompare(found, HEAD_SOURCE, 'HEAD~2')
  assert.deepEqual(answer.files.map(f => f.path), ['kept.txt'])
  assert.deepEqual(answer.commitRows!.map(r => [r.message, r.status, r.path, r.oldPath, r.superseded]), [
    ['drop temp, rename keep', 'R', 'kept.txt', 'keep.txt', undefined],
    ['drop temp, rename keep', 'D', 'temp.txt', undefined, undefined],
    ['add temp', 'A', 'temp.txt', undefined, true],
  ])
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

test('a folder with no repository says so instead of reading as no changes', async () => {
  // An Orca bot's home: a few files, no .git at or above it.
  const home = join(dir, 'bot-home')
  mkdirSync(join(home, 'memory'), { recursive: true })
  writeFileSync(join(home, 'SOUL.md'), 'hi\n')
  const found = await findWorkspaceRepos(asAbsolutePath(home), 'Bot')
  assert.deepEqual(found.repos, [])
  assert.match(found.error ?? '', /^Not a Git repository: no repository in .*bot-home or below it\.$/)
})

test('a folder holding several repos reads each of them, with no error', async () => {
  const root = join(dir, 'several')
  buildFixtureRepo(join(root, 'product'))
  buildFixtureRepo(join(root, 'research'))
  const found = await findWorkspaceRepos(asAbsolutePath(root), 'several')
  assert.equal(found.error, undefined)
  assert.deepEqual(found.repos.map(repoKey).sort(), ['product', 'research'])
})

test('a folder whose only checkout git refuses names it, rather than reading as empty', async () => {
  const root = join(dir, 'moved')
  mkdirSync(join(root, 'feature'), { recursive: true })
  writeFileSync(join(root, 'feature', '.git'), `gitdir: ${join(dir, 'gone', '.git', 'worktrees', 'feature')}\n`)
  const found = await findWorkspaceRepos(asAbsolutePath(root), 'moved')
  assert.deepEqual(found.repos, [])
  assert.match(found.error ?? '', /feature.*git worktree repair/)
})

test('refs of a repo with no commits yet list nothing, without an error', async () => {
  const root = join(dir, 'unborn')
  mkdirSync(root)
  git(root, ['init', '-q'])
  const [unborn] = await discoverRepos(asAbsolutePath(root), 'unborn')
  const refs = await loadRefs(unborn)
  assert.equal(refs.error, undefined)
  assert.deepEqual(refs.commits, [])
})

test('a workspace folder with a submodule yields both repos', async () => {
  const root = join(dir, 'with-submodule')
  buildSubmoduleWorkspace(root)
  const repos = await discoverRepos(asAbsolutePath(root), 'with-submodule')
  assert.ok(repos.length >= 2, `found ${repos.map(repoKey).join(', ')}`)
})
