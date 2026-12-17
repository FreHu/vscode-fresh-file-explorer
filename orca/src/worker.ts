// The plugin's worker: runs git through Fresh File Explorer's own core (../../src), bundled into
// dist/worker.mjs by build.mjs. That core must stay free of `vscode` imports; the build fails if
// one sneaks in, since there is nothing to resolve it to.
import type { OrcaWorkerApi } from 'orca/worker'
import type { FileRow, RepoFiles } from 'orca'
import { createHash } from 'node:crypto'
import * as fs from 'node:fs'
import * as fsp from 'node:fs/promises'
import * as path from 'node:path'
import './protocol'

import { log, setLogSink } from '../../src/utils/log'
import { DataCollector, RepoInfo } from '../../src/fresh-files/dataCollector'
import { AbsolutePath, asAbsolutePath, normalizePath } from '../../src/pathTypes'
import { FileMetadata, DatedFileMetadata } from '../../src/types'
import { fetchComparisonFiles, HEAD_SOURCE, resolveComparisonBase } from '../../src/branch-compare/comparisonFiles'
import { readFileHistory, toCommitData } from '../../src/logL/fileHistoryData'
import { formatGitCommand } from '../../src/utils/formatUtils'
import { WorkspaceWatch } from './repoWatch'
import { displayOptions } from './displaySettings'

interface Workspace {
  id: string
  name: string
  /** Workspace folder, forward slashes. */
  root: AbsolutePath
  repos: RepoInfo[]
}

/** Remembers the last discovery per workspace, so a compare or fresh load doesn't rescan folders. */
const discovered = new Map<string, Workspace>()

async function focusedWorkspace(orca: OrcaWorkerApi, rediscover: boolean): Promise<Workspace | { error: string }> {
  const context = await orca.host.call('workspace.readContext')
  if (!context?.workspaceId) {
    return { error: 'No workspace is focused.' }
  }
  const cached = discovered.get(context.workspaceId)
  if (cached && !rediscover) {
    await ensureWatch(orca, cached, false)
    return cached
  }
  const { workspaces } = await orca.host.call('workspace.list')
  const row = workspaces.find(w => w.id === context.workspaceId)
  if (!row) {
    return { error: 'Orca did not list the focused workspace.' }
  }
  if (row.hostId !== null && row.hostId !== 'local') {
    return { error: 'This workspace is on another machine. The plugin reads repositories on this computer only.' }
  }
  const root = asAbsolutePath(row.path)
  const { repos } = await DataCollector.discoverAllRepos([{ path: root, name: row.name, gitRepos: [] }])
  // A worktree workspace's own name is its branch; the folder says which checkout it is.
  const folder = path.posix.basename(root)
  const name = row.kind === 'worktree' && row.branch ? `${folder} · ${row.branch}` : row.name
  const workspace: Workspace = { id: context.workspaceId, name, root, repos: repos.filter(r => !r.isUninitialized) }
  discovered.set(workspace.id, workspace)
  await ensureWatch(orca, workspace, true)
  return workspace
}

/** Watches only the focused workspace; the panel shows nothing else. */
let watch: WorkspaceWatch | undefined

/** Starts watching `ws` unless it already is; `restart` picks up repos a rediscovery found. */
async function ensureWatch(orca: OrcaWorkerApi, ws: Workspace, restart: boolean): Promise<void> {
  if (watch?.workspaceId === ws.id && !restart) {
    return
  }
  watch?.dispose()
  watch = await WorkspaceWatch.start(ws.id, ws.repos, change => {
    log(`Repos changed${change.head ? ' (HEAD moved)' : ''}, telling the panel`)
    orca.panels.post('repos.changed', change)
  })
}

async function requireWorkspace(orca: OrcaWorkerApi): Promise<Workspace> {
  const ws = await focusedWorkspace(orca, false)
  if ('error' in ws) {
    throw Object.assign(new Error(ws.error), { code: 'unavailable' })
  }
  return ws
}

function findRepo(ws: Workspace, repo: string): RepoInfo {
  const info = ws.repos.find(r => repoKey(r) === repo)
  if (!info) {
    throw Object.assign(new Error(`No repository "${repo}" in this workspace.`), { code: 'invalid_params' })
  }
  return info
}

/**
 * Says where the File History editor's request file for `filePath` goes. Orca opens a plugin
 * editor only on a file, so the worker writes `{ repo, path }` there, opens it, and deletes it once
 * the editor has read it: the open tab keeps its content in Orca's buffer. It goes in the repo's git
 * dir, where git and Orca's file tree don't look; a linked worktree's git dir lies outside the
 * workspace, so there it goes in a folder the repo's `info/exclude` hides from git. One folder per
 * file keeps the tab titled by the file's name.
 */
function historyRequestLocation(ws: Workspace, repo: RepoInfo, filePath: string): { base: string; dir: string; file: string; insideGitDir: boolean } {
  const id = createHash('sha256').update(`${repoKey(repo)}\u0000${filePath}`).digest('hex').slice(0, 12)
  const gitDir = normalizePath(repo.gitDir ?? `${repo.repoFullPath}/.git`)
  const insideGitDir = gitDir.toLowerCase().startsWith(`${ws.root.toLowerCase()}/`) && fs.statSync(gitDir, { throwIfNoEntry: false })?.isDirectory() === true
  const base = insideGitDir ? `${gitDir}/fresh-file-explorer` : `${normalizePath(repo.repoFullPath)}/${HIDDEN_FOLDER}`
  const dir = `${base}/${id}`
  return { base, dir, file: `${dir}/${path.posix.basename(filePath)}${HISTORY_SUFFIX}`, insideGitDir }
}

/** Writes the request file and returns its path relative to the workspace. */
async function writeHistoryRequest(ws: Workspace, repo: RepoInfo, filePath: string): Promise<string> {
  const { dir, file, insideGitDir } = historyRequestLocation(ws, repo, filePath)
  if (!insideGitDir) {
    await excludeFromGit(normalizePath(repo.commonDir ?? repo.gitDir ?? `${repo.repoFullPath}/.git`), `/${HIDDEN_FOLDER}/`)
  }
  await fsp.mkdir(dir, { recursive: true })
  await fsp.writeFile(file, `${JSON.stringify({ repo: repoKey(repo), path: filePath })}\n`)
  return path.posix.relative(ws.root, file)
}

/** Waits this long after the editor read its request before deleting it, so Orca has finished opening the tab. */
const REQUEST_CLEANUP_MS = 2_000

/** Deletes a read request file's folder, and the request folder too once it's empty. */
function deleteHistoryRequest(ws: Workspace, repo: RepoInfo, filePath: string): void {
  const { base, dir } = historyRequestLocation(ws, repo, filePath)
  setTimeout(() => {
    void fsp.rm(dir, { recursive: true, force: true })
      .then(() => fsp.rmdir(base))
      .catch(() => undefined)
  }, REQUEST_CLEANUP_MS)
}

const HISTORY_SUFFIX = '.ffehistory'
const HIDDEN_FOLDER = '.fresh-file-explorer'

/** Adds `pattern` to the repo's `info/exclude` (local, never committed) unless it's there. */
async function excludeFromGit(commonDir: string, pattern: string): Promise<void> {
  const exclude = `${commonDir}/info/exclude`
  const current = await fsp.readFile(exclude, 'utf8').catch(() => '')
  if (current.split(/\r?\n/).includes(pattern)) {
    return
  }
  await fsp.mkdir(`${commonDir}/info`, { recursive: true })
  await fsp.appendFile(exclude, `${current === '' || current.endsWith('\n') ? '' : '\n'}${pattern}\n`)
}

function repoKey(repo: RepoInfo): string {
  return normalizePath(repo.repoRelPath)
}

function rowKey(repo: string, filePath: string): string {
  return `${repo}\u0000${filePath}`
}

/** Drops `undefined` fields at any depth: Orca refuses an answer that holds one as not JSON. */
function plainJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function errorText(error: unknown): string {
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

/** Turns DataCollector's absolute-path map into rows relative to the repo, pending first, newest first. */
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
  return rows.sort((a, b) => Number(b.pending) - Number(a.pending) || (b.date ?? 0) - (a.date ?? 0))
}

async function loadFresh(repo: RepoInfo, days: number): Promise<RepoFiles> {
  const pending = new Map<AbsolutePath, FileMetadata>()
  const shown = new Map<AbsolutePath, FileMetadata>()
  const history = new Map<AbsolutePath, DatedFileMetadata>()
  const pendingError = await DataCollector.collectPendingForRepo(repo.folder, repo.repoRelPath, pending)
  // days 0 is the Pending changes window: no history to read.
  const { error } = days > 0
    ? await DataCollector.collectHistoricalForRepo(repo.folder, repo.repoRelPath, days, shown, history, days)
    : { error: undefined }
  // A pending change is newer than any commit of the same file.
  for (const [file, meta] of pending) {
    shown.set(file, meta)
  }
  return { repo: repoKey(repo), files: freshRows(repo, shown), error: pendingError ?? error?.message }
}

async function loadCompare(repo: RepoInfo, source: string, target: string): Promise<RepoFiles> {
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
    rows.sort((a, b) => Number(b.pending) - Number(a.pending) || (b.date ?? 0) - (a.date ?? 0))
    return { repo: key, files: rows, commits: mergeCone }
  } catch (error) {
    return { repo: key, files: [], error: errorText(error) }
  }
}

export default function activate(orca: OrcaWorkerApi): void {
  setLogSink((level, line) => orca.log(level === 'info' ? line : `[${level}] ${line}`))

  orca.panels.handle('workspace.current', async () => {
    const ws = await focusedWorkspace(orca, true)
    if ('error' in ws) {
      return ws
    }
    return { name: ws.name, root: ws.root, repos: ws.repos.map(repoKey) }
  })

  orca.panels.handle('history.open', async ({ repo, path: filePath }) => {
    const ws = await requireWorkspace(orca)
    const info = findRepo(ws, repo)
    try {
      const requestFile = await writeHistoryRequest(ws, info, filePath)
      await orca.host.call('editor.open', { workspaceId: ws.id, path: requestFile })
      return { opened: true }
    } catch (error) {
      orca.log(`[warn] history.open ${repo}/${filePath}: ${errorText(error)}`)
      return { opened: false, reason: errorText(error) || 'unknown error' }
    }
  })

  orca.panels.handle('history.load', async ({ repo, path: filePath }) => {
    const ws = await requireWorkspace(orca)
    const info = findRepo(ws, repo)
    const { commits, args } = await readFileHistory(info.repoFullPath, filePath)
    deleteHistoryRequest(ws, info, filePath)
    return plainJson({
      commits: toCommitData(commits, filePath),
      label: path.posix.basename(filePath),
      gitCommand: formatGitCommand(args),
      mode: 'fileHistory' as const,
      display: displayOptions(await orca.settings.get()),
    })
  })

  orca.panels.handle('watch.ensure', async () => {
    const ws = await focusedWorkspace(orca, false)
    return { watching: !('error' in ws) }
  })

  orca.panels.handle('compare.load', async ({ source, target }) => {
    const ws = await requireWorkspace(orca)
    const from = source?.trim() || HEAD_SOURCE
    return plainJson({ repos: await Promise.all(ws.repos.map(r => loadCompare(r, from, target.trim() || 'HEAD~10'))) })
  })

  orca.panels.handle('fresh.load', async ({ days }) => {
    const ws = await requireWorkspace(orca)
    return plainJson({ repos: await Promise.all(ws.repos.map(r => loadFresh(r, days))) })
  })

  orca.panels.handle('file.open', async ({ repo, path: filePath }) => {
    const ws = await requireWorkspace(orca)
    const inWorkspace = repo ? `${repo}/${filePath}` : filePath
    try {
      await orca.host.call('editor.open', { workspaceId: ws.id, path: inWorkspace })
      return { opened: true }
    } catch (error) {
      orca.log(`[warn] editor.open ${inWorkspace}: ${errorText(error)}`)
      return { opened: false, reason: errorText(error) || 'unknown error' }
    }
  })
}
