// Runs the worker's git reads on a fixture workspace and returns the answers the panel and File
// History ask for, so listing.mjs can draw them without Orca. Bundled and imported by listing.mjs.
import { asAbsolutePath } from '../../src/pathTypes'
import { buildTimeWindows, DEFAULT_TIME_WINDOWS } from '../../src/fresh-files/timeWindowUtils'
import { discoverRepos, loadCompare, loadDiff, loadFresh, loadHistory, HEAD_SOURCE, repoKey } from '../src/repoData'
import { WORKTREE, type DiffRequest } from '../src/diff/request'

export interface ListingData {
  workspace: { name: string; root: string; repos: string[] }
  compare: { repos: unknown[] }
  /** A second comparison, against `opts.release`, for the shots that show several. */
  releaseCompare: { repos: unknown[] }
  fresh: { repos: unknown[] }
  history: unknown
  diff: unknown
  diffRequest: DiffRequest
  /** The label of the Fresh window `fresh` was loaded for, which the panel's picker shows. */
  freshWindow: string
}

export async function collect(root: string, name: string, opts: { target: string; release: string; days: number; historyRepo: string; historyPath: string }): Promise<ListingData> {
  const repos = await discoverRepos(asAbsolutePath(root), name)
  const compare = await Promise.all(repos.map(r => loadCompare(r, HEAD_SOURCE, opts.target)))
  const releaseCompare = await Promise.all(repos.map(r => loadCompare(r, HEAD_SOURCE, opts.release)))
  const fresh = await Promise.all(repos.map(r => loadFresh(r, opts.days)))
  const historyRepo = repos.find(r => repoKey(r) === opts.historyRepo)
  if (!historyRepo) {
    throw new Error(`no repo ${opts.historyRepo} in ${repos.map(repoKey).join(', ')}`)
  }
  const history = await loadHistory(historyRepo, opts.historyPath)
  // The history file's uncommitted change against the comparison's base, as a Compare click opens it.
  const base = (compare.find(c => c.repo === opts.historyRepo) as { base?: string } | undefined)?.base ?? 'HEAD'
  const diffRequest: DiffRequest = { repo: opts.historyRepo, path: opts.historyPath, from: base, to: WORKTREE }
  const diff = { ...(await loadDiff(historyRepo, diffRequest)), request: diffRequest }
  const window = buildTimeWindows(DEFAULT_TIME_WINDOWS).find(w => w.type === 'historical' && w.days === opts.days)
  return {
    workspace: { name, root, repos: repos.map(repoKey) },
    compare: { repos: compare },
    releaseCompare: { repos: releaseCompare },
    fresh: { repos: fresh },
    history,
    diff,
    diffRequest,
    freshWindow: window?.label ?? '',
  }
}
