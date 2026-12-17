// The worker's git reads, free of Orca's API, so tests and the listing's screenshots run them on a
// fixture repo. Each answer is plain JSON, as `plugin.request` needs.
import type { FileRow, RepoFiles } from 'orca'
import type { CommitData } from '../../src/webview/messages'
import * as path from 'node:path'

import { DataCollector, RepoInfo } from '../../src/fresh-files/dataCollector'
import { AbsolutePath, asAbsolutePath, normalizePath } from '../../src/pathTypes'
import { FileMetadata, DatedFileMetadata } from '../../src/types'
import { fetchComparisonFiles, HEAD_SOURCE, resolveComparisonBase } from '../../src/branch-compare/comparisonFiles'
import { readFileHistory, toCommitData } from '../../src/logL/fileHistoryData'
import { formatGitCommand } from '../../src/utils/formatUtils'

export { HEAD_SOURCE }
export type { RepoInfo }

/** Finds the git repos in a workspace folder (nested checkouts, submodules, or the folder itself). */
export async function discoverRepos(root: AbsolutePath, name: string): Promise<RepoInfo[]> {
  const { repos } = await DataCollector.discoverAllRepos([{ path: root, name, gitRepos: [] }])
  return repos.filter(r => !r.isUninitialized)
}

/** Names a repo by its path relative to the workspace folder, '' for the folder itself. */
export function repoKey(repo: RepoInfo): string {
  return normalizePath(repo.repoRelPath)
}

function rowKey(repo: string, filePath: string): string {
  return `${repo}\u0000${filePath}`
}

/** Drops `undefined` fields at any depth: Orca refuses an answer that holds one as not JSON. */
export function plainJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Reduces git's two-column porcelain code (` M`, `A `, `??`) to the one letter Compare shows too. */
function statusLetter(meta: FileMetadata): string {
  const code = (meta.status ?? '').trim()
  if (code === '??') {
    return 'U'
  }
  return code.charAt(0) || (meta.isDeleted ? 'D' : 'M')
}

/** Orders rows pending first, then newest first. */
function byPendingThenDate(a: FileRow, b: FileRow): number {
  return Number(b.pending) - Number(a.pending) || (b.date ?? 0) - (a.date ?? 0)
}

/** Turns DataCollector's absolute-path map into rows relative to the repo. */
function freshRows(repo: RepoInfo, files: Map<AbsolutePath, FileMetadata>): FileRow[] {
  const repoRoot = normalizePath(repo.repoFullPath)
  const rows: FileRow[] = []
  for (const [absolute, meta] of files) {
    const filePath = path.posix.relative(repoRoot, absolute)
    rows.push({
      key: rowKey(repoKey(repo), filePath),
      repo: repoKey(repo),
      path: filePath,
      status: statusLetter(meta),
      pending: meta.isPending === true,
      date: meta.date?.getTime(),
      author: meta.author,
      message: meta.commitMessage,
      commit: meta.commitHash,
    })
  }
  return rows.sort(byPendingThenDate)
}

/** Lists the files changed in the last `days` days (0: pending changes only), pending first. */
export async function loadFresh(repo: RepoInfo, days: number): Promise<RepoFiles> {
  const pending = new Map<AbsolutePath, FileMetadata>()
  const shown = new Map<AbsolutePath, FileMetadata>()
  const history = new Map<AbsolutePath, DatedFileMetadata>()
  const pendingError = await DataCollector.collectPendingForRepo(repo.folder, repo.repoRelPath, pending)
  const { error } = days > 0
    ? await DataCollector.collectHistoricalForRepo(repo.folder, repo.repoRelPath, days, shown, history, days)
    : { error: undefined }
  // A pending change is newer than any commit of the same file.
  for (const [file, meta] of pending) {
    shown.set(file, meta)
  }
  return plainJson({ repo: repoKey(repo), files: freshRows(repo, shown), error: pendingError ?? error?.message })
}

/** Lists the files changed between `target` and `source` (pending changes too when `source` is HEAD). */
export async function loadCompare(repo: RepoInfo, source: string, target: string): Promise<RepoFiles> {
  const key = repoKey(repo)
  try {
    const { base } = await resolveComparisonBase(repo.repoFullPath, target, source, 'merge')
    const { files, mergeCone } = await fetchComparisonFiles(asAbsolutePath(repo.repoFullPath), base, source, { withCommitInfo: true })
    const rows: FileRow[] = files.map(f => ({
      key: rowKey(key, f.pathInRepo),
      repo: key,
      path: f.pathInRepo,
      status: f.status,
      pending: f.isPending,
      date: (f.commit?.date ?? f.modifiedAt)?.getTime(),
      author: f.commit?.author,
      message: f.commit?.message,
      commit: f.commit?.hash,
    }))
    return plainJson({ repo: key, files: rows.sort(byPendingThenDate), commits: mergeCone })
  } catch (error) {
    return { repo: key, files: [], error: errorText(error) }
  }
}

/** Reads one file's commits, newest first, as the history page draws them. */
export async function loadHistory(repo: RepoInfo, filePath: string): Promise<{ commits: CommitData[]; label: string; gitCommand: string }> {
  const { commits, args } = await readFileHistory(repo.repoFullPath, filePath)
  return plainJson({ commits: toCommitData(commits, filePath), label: path.posix.basename(filePath), gitCommand: formatGitCommand(args) })
}
