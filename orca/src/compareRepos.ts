// Runs one comparison over a workspace's repos: which of them have its refs, and which would only
// repeat another's answer.
import type { CompareAnswer, MissingRef, RepoFiles } from 'orca'
import { coreSettings } from '../../src/config/coreSettings'
import { clampAncestorRef } from '../../src/git/gitCommitQueries'
import { execGitWithArgs } from '../../src/git/gitOperations'
import { GitError } from '../../src/git/gitSpawn'
import { HEAD_SOURCE, loadCompare, repoKey, type RepoInfo } from './repoData'

/** Finds the commit a ref names, or undefined when the repo has no such ref. Any other failure of git throws. */
async function commitOf(repo: RepoInfo, ref: string): Promise<string | undefined> {
  const clamped = await clampAncestorRef(repo.repoFullPath, ref)
  // Past the first commit: the ref stands for all of history.
  if (clamped.availableCommits !== undefined) return clamped.ref
  try {
    const out = await execGitWithArgs(['rev-parse', '--verify', '-q', '--end-of-options', `${ref}^{commit}`], repo.repoFullPath, { timeout: coreSettings().gitTimeoutMs() })
    return out.trim()
  } catch (error) {
    if (error instanceof GitError && error.exitCode === 1) return undefined
    throw error
  }
}

/** Says whether a ref counts from the checkout's own HEAD, which every repo has. */
function isHeadRef(ref: string): boolean {
  return /^(HEAD|@)(?![\w/-])/.test(ref)
}

type Resolved = { kind: 'missing'; ref: string } | { kind: 'found'; commits?: string }

/** Looks up both refs of a comparison in one repo. */
async function resolveRefs(repo: RepoInfo, source: string, target: string): Promise<Resolved> {
  try {
    const [from, to] = await Promise.all([commitOf(repo, source), commitOf(repo, target)])
    // A HEAD that doesn't resolve is a repo with no commits yet, which the comparison itself reports.
    if (!from && !isHeadRef(source)) return { kind: 'missing', ref: source }
    if (!to && !isHeadRef(target)) return { kind: 'missing', ref: target }
    return from && to ? { kind: 'found', commits: `${from} ${to}` } : { kind: 'found' }
  } catch {
    // Git itself failed: the comparison runs into the same failure and says why.
    return { kind: 'found' }
  }
}

/**
 * Compares `target` with `source` in every repo that has both. Worktrees of one repository share its
 * commits, so between the same two commits each would list the same files: only the first is read,
 * and the others are named in `same`. With HEAD as the source, each has pending changes of its own.
 */
export async function compareRepos(repos: readonly RepoInfo[], source: string, target: string): Promise<CompareAnswer> {
  const resolved = await Promise.all(repos.map(r => resolveRefs(r, source, target)))
  const missing: MissingRef[] = []
  const same: string[] = []
  const reads: Promise<RepoFiles>[] = []
  const seen = new Set<string>()
  repos.forEach((repo, i) => {
    const found = resolved[i]
    if (found.kind === 'missing') {
      missing.push({ repo: repoKey(repo), ref: found.ref })
      return
    }
    if (source !== HEAD_SOURCE && repo.commonDir && found.commits) {
      const key = `${repo.commonDir}\u0000${found.commits}`
      if (seen.has(key)) {
        same.push(repoKey(repo))
        return
      }
      seen.add(key)
    }
    reads.push(loadCompare(repo, source, target))
  })
  return { repos: await Promise.all(reads), missing, same }
}
