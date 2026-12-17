// Runs the worker's git reads on a fixture workspace and returns the answers the panel and File
// History ask for, so listing.mjs can draw them without Orca. Bundled and imported by listing.mjs.
import { asAbsolutePath } from '../../src/pathTypes'
import { buildTimeWindows, DEFAULT_TIME_WINDOWS } from '../../src/fresh-files/timeWindowUtils'
import { discoverRepos, loadCompare, loadFresh, loadHistory, HEAD_SOURCE, repoKey } from '../src/repoData'

export interface ListingData {
  workspace: { name: string; root: string; repos: string[] }
  compare: { repos: unknown[] }
  fresh: { repos: unknown[] }
  history: unknown
  /** The label of the Fresh window `fresh` was loaded for, which the panel's picker shows. */
  freshWindow: string
}

export async function collect(root: string, name: string, opts: { target: string; days: number; historyRepo: string; historyPath: string }): Promise<ListingData> {
  const repos = await discoverRepos(asAbsolutePath(root), name)
  const compare = await Promise.all(repos.map(r => loadCompare(r, HEAD_SOURCE, opts.target)))
  const fresh = await Promise.all(repos.map(r => loadFresh(r, opts.days)))
  const historyRepo = repos.find(r => repoKey(r) === opts.historyRepo)
  if (!historyRepo) {
    throw new Error(`no repo ${opts.historyRepo} in ${repos.map(repoKey).join(', ')}`)
  }
  const history = await loadHistory(historyRepo, opts.historyPath)
  const window = buildTimeWindows(DEFAULT_TIME_WINDOWS).find(w => w.type === 'historical' && w.days === opts.days)
  return {
    workspace: { name, root, repos: repos.map(repoKey) },
    compare: { repos: compare },
    fresh: { repos: fresh },
    history,
    freshWindow: window?.label ?? '',
  }
}
