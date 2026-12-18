import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { buildFixtureRepo } from '../../scripts/demo/fixtureRepo.mjs'
import { getCurrentBranch } from '../../src/git/gitCommitQueries'
import { asAbsolutePath, normalizePath } from '../../src/pathTypes'
import { discoverRepos, HEAD_SOURCE, loadCompare, loadFresh, loadRefs, repoKey, type RepoInfo } from './repoData'
import { WorkspaceWatch } from './repoWatch'
import { writeRequest } from './requestFiles'

// A linked worktree keeps its git dir in the main checkout (`.git/worktrees/<name>`), outside its
// own folder: the places that differ from a plain clone are discovery, request files and the watch.
let dir = ''
let main = ''
let linked = ''
let repo: RepoInfo

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
}

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ffe-worktree-'))
  main = join(dir, 'shop')
  linked = join(dir, 'shop-feature')
  buildFixtureRepo(main)
  git(main, ['stash', '--include-untracked'])
  git(main, ['worktree', 'add', '-b', 'feature', linked])
  writeFileSync(join(linked, 'feature.md'), 'new on the feature branch\n')
  ;[repo] = await discoverRepos(asAbsolutePath(linked), 'shop-feature')
})

after(() => rmSync(dir, { recursive: true, force: true }))

test("a linked worktree is one repo, with its own git dir in the main checkout's", () => {
  assert.ok(repo, 'found a repo')
  assert.equal(repoKey(repo), '')
  assert.equal(normalizePath(repo.repoFullPath).toLowerCase(), normalizePath(linked).toLowerCase())
  assert.match(normalizePath(repo.gitDir ?? ''), /\/shop\/\.git\/worktrees\/shop-feature$/i)
  assert.match(normalizePath(repo.commonDir ?? ''), /\/shop\/\.git$/i)
})

test('a folder holding the main checkout and its linked worktree finds both', async () => {
  const repos = await discoverRepos(asAbsolutePath(dir), 'all')
  assert.deepEqual(repos.map(repoKey).sort(), ['shop', 'shop-feature'])
})

test("the worktree's branch, pending files, comparison and refs read from the worktree", async () => {
  assert.equal(await getCurrentBranch(repo.repoFullPath), 'feature')
  const fresh = await loadFresh(repo, 0)
  assert.deepEqual(fresh.files.map(f => f.path), ['feature.md'])
  const mainBranch = git(main, ['branch', '--show-current'])
  const compare = await loadCompare(repo, HEAD_SOURCE, mainBranch)
  assert.equal(compare.error, undefined)
  assert.deepEqual(compare.files.map(f => f.path), ['feature.md'])
  const refs = await loadRefs(repo)
  assert.ok(refs.refs.some(r => r.name === 'feature') && refs.refs.some(r => r.name === mainBranch))
  assert.ok(refs.commits.length > 0)
})

test("request files go in a folder git ignores, inside the worktree, since its git dir isn't", async () => {
  const relative = await writeRequest(normalizePath(linked), repo, 'Diff.ffediff', { repo: '', path: 'feature.md' })
  assert.equal(relative, '.fresh-file-explorer/Diff.ffediff')
  assert.ok(existsSync(join(linked, relative)))
  assert.match(readFileSync(join(main, '.git', 'info', 'exclude'), 'utf8'), /^\/\.fresh-file-explorer\/$/m)
  assert.equal(git(linked, ['status', '--porcelain', '--', '.fresh-file-explorer']), '')
})

test('a commit in the linked worktree reaches the watch as a moved HEAD', async () => {
  const changes: { head: boolean }[] = []
  const watch = await WorkspaceWatch.start('ws', [repo], change => changes.push(change))
  try {
    await new Promise(resolve => setTimeout(resolve, 300))
    git(linked, ['add', 'feature.md'])
    git(linked, ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'Feature file'])
    for (let waited = 0; waited < 5000 && !changes.some(c => c.head); waited += 100) {
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    assert.ok(changes.some(c => c.head), `saw ${JSON.stringify(changes)}`)
  } finally {
    watch.dispose()
  }
})
