import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { asAbsolutePath } from '../../src/pathTypes'
import { compareRepos } from './compareRepos'
import { discoverRepos, HEAD_SOURCE, repoKey, type RepoInfo } from './repoData'

// A folder of checkouts: `api`, a worktree of it, and `ui`, which shares no commit with them.
let dir = ''
let repos: RepoInfo[] = []
let apiCommit = ''

function git(repo: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=Ann', '-c', 'user.email=ann@example.com', ...args], { cwd: join(dir, repo), encoding: 'utf8' }).trim()
}

function commit(repo: string, file: string): void {
  writeFileSync(join(dir, repo, file), `${repo} ${file}\n`)
  git(repo, 'add', '.')
  git(repo, 'commit', '-qm', `Add ${file}`)
}

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ffe-compare-'))
  for (const repo of ['api', 'ui']) {
    mkdirSync(join(dir, repo))
    git(repo, 'init', '-q', '-b', 'main')
    commit(repo, 'first.txt')
    commit(repo, 'second.txt')
  }
  apiCommit = git('api', 'rev-parse', '--short=12', 'HEAD')
  git('api', 'worktree', 'add', '-q', '-b', 'feature', join(dir, 'api-feature'))
  commit('api-feature', 'third.txt')
  repos = (await discoverRepos(asAbsolutePath(dir), 'all')).sort((a, b) => repoKey(a).localeCompare(repoKey(b)))
})

after(() => rmSync(dir, { recursive: true, force: true }))

test("a commit runs in its own repository, once for all its worktrees, and isn't an error elsewhere", async () => {
  const answer = await compareRepos(repos, apiCommit, `${apiCommit}^`)
  assert.deepEqual(answer.repos.map(r => [r.repo, r.error, r.files.map(f => f.path)]), [['api', undefined, ['second.txt']]])
  assert.deepEqual(answer.same, ['api-feature'])
  assert.deepEqual(answer.missing, [{ repo: 'ui', ref: apiCommit }])
})

test('with HEAD as the source, every worktree that has the ref answers for itself', async () => {
  const answer = await compareRepos(repos, HEAD_SOURCE, 'feature')
  assert.deepEqual(answer.repos.map(r => r.repo), ['api', 'api-feature'])
  assert.deepEqual([answer.same, answer.missing], [[], [{ repo: 'ui', ref: 'feature' }]])
})

test('worktrees whose refs name different commits are both read', async () => {
  const answer = await compareRepos(repos, 'HEAD~0', 'HEAD~1')
  assert.deepEqual(answer.repos.map(r => [r.repo, r.files.map(f => f.path)]), [['api', ['second.txt']], ['api-feature', ['third.txt']], ['ui', ['second.txt']]])
  assert.deepEqual(answer.same, [])
})

test('HEAD~N past the first commit is all of history, not a missing ref', async () => {
  const answer = await compareRepos(repos, HEAD_SOURCE, 'HEAD~50')
  assert.deepEqual(answer.missing, [])
  assert.deepEqual(answer.repos.map(r => [r.error, r.files.length]), [[undefined, 2], [undefined, 3], [undefined, 2]])
})

test('a ref no repo has leaves all of them out', async () => {
  const answer = await compareRepos(repos, HEAD_SOURCE, 'no-such-branch')
  assert.deepEqual(answer.repos, [])
  assert.deepEqual(answer.missing.map(m => m.ref), ['no-such-branch', 'no-such-branch', 'no-such-branch'])
})
