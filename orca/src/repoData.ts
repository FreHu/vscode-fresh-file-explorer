// The worker's git reads, free of Orca's API, so tests and the listing's screenshots run them on a
// fixture repo. Each answer is plain JSON, as `plugin.request` needs.
import type { FileRow, RepoFiles, RepoRefs } from 'orca'
import type { CommitData } from '../../src/webview/messages'
import { readFile } from 'node:fs/promises'
import * as path from 'node:path'
import { coreSettings } from '../../src/config/coreSettings'
import { execGitWithArgs, gitProbeSucceeds } from '../../src/git/gitOperations'
import { WORKTREE, type DiffRequest } from './diff/request'

import { DataCollector, type RepoInfo as CoreRepoInfo } from '../../src/fresh-files/dataCollector'
import { AbsolutePath, asAbsolutePath, normalizePath } from '../../src/pathTypes'
import { FileMetadata, DatedFileMetadata } from '../../src/types'
import type { ChangedFile } from '../../src/branch-compare/branchCompareData'
import { everyChange } from '../../src/fresh-files/commitTouches'
import { fetchComparisonFiles, HEAD_SOURCE, resolveComparisonBase } from '../../src/branch-compare/comparisonFiles'
import { readFileHistory, toCommitData } from '../../src/logL/fileHistoryData'
import { formatGitCommand } from '../../src/utils/formatUtils'
import { getAvailableBranches } from '../../src/git/gitCommitQueries'
import { CommitLineCounts } from '../../src/git/lineCounts'

export { HEAD_SOURCE }

export interface RepoInfo extends CoreRepoInfo {
  /** Says which workspace holds the repo, and what to call it, when it isn't the focused one: a bot's view lists its projects' repos. */
  home?: { name: string; workspaceId: string; root: AbsolutePath }
}

/** Finds the git repos in a workspace folder (nested checkouts, submodules, or the folder itself). */
export async function discoverRepos(root: AbsolutePath, name: string): Promise<RepoInfo[]> {
  return (await findWorkspaceRepos(root, name)).repos
}

/**
 * Finds the git repos in a workspace folder and, when there are none, says why: no repository in
 * the folder or below it (a plain folder), a checkout git refuses, or git
 * itself failing. Without the reason, every tab would read an empty folder as "no changes".
 */
export async function findWorkspaceRepos(root: AbsolutePath, name: string): Promise<{ repos: RepoInfo[]; error?: string }> {
  const { repos, brokenWorktrees } = await DataCollector.discoverAllRepos([{ path: root, name, gitRepos: [] }])
  const readable = repos.filter(r => !r.isUninitialized)
  if (readable.length > 0) {
    return { repos: readable }
  }
  if (brokenWorktrees.length > 0) {
    const where = brokenWorktrees.map(p => normalizePath(p)).join(', ')
    return { repos: [], error: `Git doesn't recognise the checkout in ${where}: its .git points to a folder that's gone. Run \`git worktree repair\` there.` }
  }
  try {
    // Discovery reads every failed probe as "not a repo": ask git once more, so a missing or failing git says so.
    await execGitWithArgs(['rev-parse', '--git-dir'], root, { timeout: coreSettings().gitTimeoutMs() })
    return { repos: [], error: `Git found no repository to read in ${root}.` }
  } catch (error) {
    return /not a git repository/i.test(errorText(error))
      ? { repos: [], error: `Not a Git repository: no repository in ${root} or below it.` }
      : { repos: [], error: `Git failed in ${root}: ${errorText(error)}` }
  }
}

/** Names a repo by its path relative to the workspace folder, '' for the folder itself; in a bot's view, by its own name. */
export function repoKey(repo: RepoInfo): string {
  return repo.home?.name ?? normalizePath(repo.repoRelPath)
}

/** Pairs a repo's name with its path, which tells two repos of the same name apart. */
export function repoPath(repo: RepoInfo): { name: string; path: string } {
  return { name: repoKey(repo), path: repo.normalizedRepoPath }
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

/** Pairs a change's line counts for its row; undefined when there are none. */
function linesOf(change: { linesAdded?: number; linesDeleted?: number }): [number, number] | undefined {
  return change.linesAdded === undefined ? undefined : [change.linesAdded, change.linesDeleted ?? 0]
}

const commitLines = new CommitLineCounts()

/** Reads the lines of files' changes in commits, in the order asked. */
export async function loadCommitLines(repo: RepoInfo, files: readonly { commit: string; path: string }[]): Promise<([number, number] | null)[]> {
  await commitLines.load(repo.repoFullPath, files.map(f => f.commit))
  return files.map(f => {
    const counts = commitLines.get(repo.repoFullPath, f.commit, f.path)
    return counts ? [counts.added, counts.deleted] : null
  })
}

/** Turns one entry of DataCollector's absolute-path map into a row relative to the repo. */
function freshRow(repo: RepoInfo, absolute: AbsolutePath, meta: FileMetadata): FileRow {
  const filePath = path.posix.relative(normalizePath(repo.repoFullPath), absolute)
  return {
    key: rowKey(repoKey(repo), filePath),
    repo: repoKey(repo),
    path: filePath,
    status: statusLetter(meta),
    pending: meta.isPending === true,
    date: meta.date?.getTime(),
    author: meta.author,
    message: meta.commitMessage,
    commit: meta.commitHash,
    oldPath: meta.renameSource,
    lines: linesOf(meta),
  }
}

/** Gives a commit's row its own key: the file has a row under each commit that changed it. A pending row keeps its own. */
function commitRow(row: FileRow, superseded: boolean): FileRow {
  if (row.pending) return row
  return { ...row, key: `${row.key}\u0000${row.commit}`, ...(superseded ? { superseded } : {}) }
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
  const commitRows = everyChange(shown, history).map(([file, meta]) => commitRow(freshRow(repo, file, meta), shown.get(file)?.commitHash !== meta.commitHash))
  const files = [...shown].map(([file, meta]) => freshRow(repo, file, meta)).sort(byPendingThenDate)
  return plainJson({ repo: repoKey(repo), files, commitRows, error: pendingError ?? error?.message })
}

/** Lists the files changed between `target` and `source` (pending changes too when `source` is HEAD). */
export async function loadCompare(repo: RepoInfo, source: string, target: string): Promise<RepoFiles> {
  const key = repoKey(repo)
  try {
    const { base } = await resolveComparisonBase(repo.repoFullPath, target, source, 'merge')
    const { files, commitFiles, mergeCone } = await fetchComparisonFiles(asAbsolutePath(repo.repoFullPath), base, source, { withCommitInfo: true })
    const row = (f: ChangedFile): FileRow => ({
      key: rowKey(key, f.pathInRepo),
      repo: key,
      path: f.pathInRepo,
      status: f.status,
      pending: f.isPending,
      date: (f.commit?.date ?? f.modifiedAt)?.getTime(),
      author: f.commit?.author,
      message: f.commit?.message,
      commit: f.commit?.hash,
      oldPath: f.renameSource,
      lines: linesOf(f),
    })
    const commitRows = commitFiles?.map(f => commitRow(row(f), f.superseded === true))
    return plainJson({ repo: key, files: files.map(row).sort(byPendingThenDate), commitRows, commits: mergeCone, base, source })
  } catch (error) {
    return { repo: key, files: [], error: errorText(error) }
  }
}

/** Reads one file's commits, newest first, as the history page draws them. */
export async function loadHistory(repo: RepoInfo, filePath: string): Promise<{ commits: CommitData[]; label: string; gitCommand: string; paths: Record<string, string> }> {
  const { commits, args } = await readFileHistory(repo.repoFullPath, filePath)
  // The file's path at each commit, so a diff of a renamed file reads both sides at their own paths.
  const paths = Object.fromEntries(commits.map(c => [c.hash, c.filePathAtCommit ?? filePath]))
  return plainJson({ commits: toCommitData(commits, filePath), label: path.posix.basename(filePath), gitCommand: formatGitCommand(args), paths })
}

/** Holds how many commits back from HEAD the ref picker lists. */
export const RECENT_COMMITS = 40
/** Holds how far back HEAD's line is searched for tags, so a release older than the listed commits still shows its HEAD~N. */
export const TAG_SCAN_COMMITS = 1000

/** The `git log` format `parseLineLog` reads: hash, committer date, author, subject, tags. */
export const LINE_LOG_FORMAT = '%H%x1f%ct%x1f%an%x1f%s%x1f%D'

/** Holds the most commits listed when the newest tag lies further back than `RECENT_COMMITS`. */
export const MAX_COMMITS_TO_TAG = 200

/**
 * Reads `git log --first-parent --decorate-refs=refs/tags` output in `LINE_LOG_FORMAT`: the commits
 * back to the newest tag (at least `listed`, at most `MAX_COMMITS_TO_TAG`), each with its tags, and
 * how many commits back each tag on the line sits.
 */
export function parseLineLog(log: string, listed: number): { commits: RepoRefs['commits']; tagBack: Map<string, number> } {
  const all: RepoRefs['commits'] = []
  const tagBack = new Map<string, number>()
  log.split('\n').filter(Boolean).forEach((line, back) => {
    const [hash, seconds, author, subject, decorations = ''] = line.split('\u001f')
    const tags = decorations.split(', ').filter(d => d.startsWith('tag: ')).map(d => d.slice('tag: '.length))
    for (const tag of tags) tagBack.set(tag, back)
    all.push({ hash, date: Number(seconds) * 1000, author, subject, back, tags })
  })
  const newestTag = all.findIndex(c => c.tags.length > 0)
  const count = newestTag < 0 ? listed : Math.min(Math.max(listed, newestTag + 1), MAX_COMMITS_TO_TAG)
  return { commits: all.slice(0, count), tagBack }
}

/** Lists a repo's branches and tags, newest first, and the latest commits on HEAD's first-parent line. */
export async function loadRefs(repo: RepoInfo): Promise<RepoRefs> {
  const key = repoKey(repo)
  const opts = { timeout: coreSettings().gitTimeoutMs() }
  try {
    const [branches, log] = await Promise.all([
      getAvailableBranches(repo.repoFullPath),
      // An unborn branch has no HEAD to read: list no commits rather than fail the repo. Any other failure fails it.
      execGitWithArgs(['log', '--first-parent', `-n${TAG_SCAN_COMMITS}`, '--decorate-refs=refs/tags', `--format=${LINE_LOG_FORMAT}`, 'HEAD', '--'], repo.repoFullPath, opts)
        .catch(async error => {
          if (await gitProbeSucceeds(['rev-parse', '--verify', '-q', 'HEAD'], repo.repoFullPath)) throw error
          return ''
        }),
    ])
    const { commits, tagBack } = parseLineLog(log, RECENT_COMMITS)
    const refs = branches.map(b => ({ name: b.name, date: b.date, tag: b.isTag, back: b.isTag ? tagBack.get(b.name) : undefined }))
    return plainJson({ repo: key, refs, commits })
  } catch (error) {
    return { repo: key, refs: [], commits: [], error: errorText(error) }
  }
}

/** Reads a file at a rev, or null when it doesn't exist there. */
async function fileAt(repoPath: string, rev: string, filePath: string): Promise<string | null> {
  try {
    return await execGitWithArgs(['show', `${rev}:${filePath}`], repoPath, { timeout: coreSettings().gitTimeoutMs() })
  } catch {
    return null
  }
}

/** Reads a file in the working tree, or null when it isn't there. */
async function fileOnDisk(repoPath: string, filePath: string): Promise<string | null> {
  try {
    return await readFile(path.join(repoPath, filePath), 'utf8')
  } catch {
    return null
  }
}

/**
 * Reads one file's diff: both versions and git's unified diff of them. A `from` that doesn't resolve
 * (a root commit's parent) counts as no file. When either side is missing, the diff is empty and
 * the editor lists the other side's lines whole.
 */
export async function loadDiff(repo: RepoInfo, request: DiffRequest): Promise<{ oldText: string | null; newText: string | null; diff: string; binary: boolean }> {
  const repoPath = repo.repoFullPath
  const from = request.from && await gitProbeSucceeds(['rev-parse', '--verify', '-q', `${request.from}^{commit}`], repoPath) ? request.from : null
  const oldPath = request.oldPath ?? request.path
  const [oldText, newText] = await Promise.all([
    from ? fileAt(repoPath, from, oldPath) : Promise.resolve(null),
    request.to === WORKTREE ? fileOnDisk(repoPath, request.path) : fileAt(repoPath, request.to, request.path),
  ])
  const binary = [oldText, newText].some(text => text !== null && text.slice(0, 8000).includes('\u0000'))
  let diff = ''
  if (oldText !== null && newText !== null && !binary) {
    const paths = request.oldPath && request.oldPath !== request.path ? [request.oldPath, request.path] : [request.path]
    const revs = request.to === WORKTREE ? [from!] : [from!, request.to]
    diff = await execGitWithArgs(['diff', '--no-color', '--no-ext-diff', '-M', '-U3', ...revs, '--', ...paths], repoPath, { timeout: coreSettings().gitTimeoutMs() })
  }
  return plainJson({ oldText: binary ? null : oldText, newText: binary ? null : newText, diff, binary })
}
