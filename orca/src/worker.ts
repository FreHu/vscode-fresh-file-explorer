// The plugin's worker: runs git through Fresh File Explorer's own core (../../src), bundled into
// dist/worker.mjs by build.mjs. That core must stay free of `vscode` imports; the build fails if
// one sneaks in, since there is nothing to resolve it to.
import type { OrcaWorkerApi } from 'orca/worker'
import * as path from 'node:path'
import './protocol'

import { log, setLogSink } from '../../src/utils/log'
import { AnswerPages } from './paging'
import { packRepoFiles } from './wire'
import { getCommitMessages, getCurrentBranch, getDefaultBranch } from '../../src/git/gitCommitQueries'
import { botWorkspaces, findBotRepos, type FoundRepos, isBotHome, projectChoices, readBotProjects, writeBotProjects } from './botRepos'
import { isSameBranch, workspaceChoices, workspaceTitle, type OrcaWorkspaceRow } from './workspaceList'
import { AbsolutePath, asAbsolutePath, normalizePath } from '../../src/pathTypes'
import { errorText, findWorkspaceRepos, HEAD_SOURCE, loadCommitLines, loadDiff, loadFresh, loadHistory, loadRefs, plainJson, repoKey, repoPath, type RepoInfo } from './repoData'
import { compareRepos } from './compareRepos'
import { DIFF_SUFFIX, HISTORY_SUFFIX, writeRequest } from './requestFiles'
import { WorkspaceWatch } from './repoWatch'
import { displayOptions, showsLineChanges } from './displaySettings'
import { coreSettings, setCoreSettings } from '../../src/config/coreSettings'
import { discard, discardMany, filePaths, launch, osCommand, remoteUrl, restoreFromBase, resurrect, writeClipboard } from './fileActions'

interface Workspace {
  id: string
  name: string
  /** Workspace folder, forward slashes. */
  root: AbsolutePath
  repos: RepoInfo[]
  /** Set for a bot's home, whose repos are those of the projects chosen for it: their names, or `all`. */
  bot?: { projects: 'all' | string[] }
}

/** Remembers the last discovery per workspace, so a compare or fresh load doesn't rescan folders. */
const discovered = new Map<string, Workspace>()

/** Remembers the repos found in the projects of the bot shown last, so a changed choice searches only new ones. */
let foundForBot: FoundRepos = new Map()

/** Holds the later parts of answers too large for one Orca message, until the page fetches them. */
const pages = new AnswerPages()

/**
 * Reads the focused workspace and its repos. A workspace with no repo to read answers its reason,
 * and its name so the header's picker stays; it isn't remembered, so a `git init` shows on Refresh.
 * `read` says how much to look up again: nothing, only a bot's newly chosen projects, or everything.
 */
async function focusedWorkspace(orca: OrcaWorkerApi, read: 'cached' | 'new' | 'all'): Promise<Workspace | { error: string; name?: string }> {
  const context = await orca.host.call('workspace.readContext')
  if (!context?.workspaceId) {
    return { error: 'No workspace is focused.' }
  }
  const cached = discovered.get(context.workspaceId)
  if (cached && read === 'cached') {
    await ensureWatch(orca, cached, 'keep')
    return cached
  }
  const { workspaces } = await orca.host.call('workspace.list')
  const row = workspaces.find(w => w.id === context.workspaceId)
  if (!row) {
    return { error: 'Orca did not list the focused workspace.' }
  }
  const name = workspaceTitle(row)
  if (row.hostId !== null && row.hostId !== 'local') {
    return { error: 'This workspace is on another machine. The plugin reads repositories on this computer only.', name }
  }
  const root = asAbsolutePath(row.path)
  if (read !== 'new') {
    foundForBot = new Map()
  }
  const { repos, error, bot }: Pick<Workspace, 'repos' | 'bot'> & { error?: string } = isBotHome(row)
    ? await chosenProjects(workspaces, await hiddenProjects(orca), root)
    : await findWorkspaceRepos(root, row.name)
  if (error) {
    watch?.dispose()
    watch = undefined
    return { error, name }
  }
  const workspace: Workspace = { id: context.workspaceId, name, root, repos, ...(bot ? { bot } : {}) }
  discovered.set(workspace.id, workspace)
  await ensureWatch(orca, workspace, read === 'new' ? 'narrow' : 'restart')
  return workspace
}

/** Finds the repos of the projects chosen for a bot. None is no error: the panel then asks for a choice. */
async function chosenProjects(rows: readonly OrcaWorkspaceRow[], hidden: ReadonlySet<string>, home: string): Promise<Required<Pick<Workspace, 'repos' | 'bot'>>> {
  const chosen = await readBotProjects(home)
  const names = chosen === 'all' ? chosen : projectChoices(rows, hidden).filter(p => chosen.includes(p.id)).map(p => p.name)
  return { repos: await findBotRepos(botWorkspaces(rows, hidden, chosen), foundForBot), bot: { projects: names } }
}

/** Finds a bot's workspace in Orca's list by its id, and refuses any other: the choice is written in its folder. */
function botRow(rows: readonly OrcaWorkspaceRow[], id: string | undefined): OrcaWorkspaceRow {
  const row = rows.find(r => r.id === id)
  if (!row || !isBotHome(row) || (row.hostId !== null && row.hostId !== 'local')) {
    throw Object.assign(new Error("This isn't a bot's workspace on this computer."), { code: 'invalid_params' })
  }
  return row
}

/** Lists the projects hidden from Orca's sidebar; an Orca too old to say hides none. */
async function hiddenProjects(orca: OrcaWorkerApi): Promise<Set<string>> {
  const { projects } = await orca.host.call('project.list').catch(() => ({ projects: [] as { id: string; hidden?: boolean }[] }))
  return new Set(projects.filter(p => p.hidden).map(p => p.id))
}

/** Gives the workspace a repo's files open in, and the repo's path inside it. */
function homeOf(ws: Workspace, repo: RepoInfo): { workspaceId: string; root: AbsolutePath; relPath: string } {
  return { workspaceId: repo.home?.workspaceId ?? ws.id, root: repo.home?.root ?? ws.root, relPath: normalizePath(repo.repoRelPath) }
}

/** Finds the repo that speaks for the workspace: its root repo, or its only one. A folder of several checkouts has none. */
function mainRepo(ws: Workspace): RepoInfo | undefined {
  return ws.repos.find(r => repoKey(r) === '') ?? (ws.repos.length === 1 ? ws.repos[0] : undefined)
}

/** Reads the branch the workspace has checked out; a detached HEAD has none. */
async function workspaceBranch(ws: Workspace): Promise<string | undefined> {
  const repo = mainRepo(ws)
  return repo ? getCurrentBranch(repo.repoFullPath) : undefined
}

/** Names the branch the workspace's branch most likely forked from, when it's on another one. */
async function workspaceBase(ws: Workspace, branch: string | undefined): Promise<string | undefined> {
  const repo = mainRepo(ws)
  const base = branch && repo ? await getDefaultBranch(repo.repoFullPath) : undefined
  return base && !isSameBranch(base, branch!) ? base : undefined
}

/** Holds how long a commit File History asked to show waits for a panel to take it. */
const COMMIT_WAIT_MS = 10 * 60_000

/** Holds the commit File History asked the panel to show, until a panel of its workspace takes it. */
let waitingCommit: { sha: string; label?: string; repo?: string; root: string; at: number } | undefined

/** Watches only the focused workspace; the panel shows nothing else. */
let watch: WorkspaceWatch | undefined

/**
 * Starts watching `ws` unless it already is. `restart` picks up repos a rediscovery found; `narrow`
 * drops the repos that left, and restarts only when one joined.
 */
async function ensureWatch(orca: OrcaWorkerApi, ws: Workspace, how: 'keep' | 'narrow' | 'restart'): Promise<void> {
  if (watch?.workspaceId === ws.id && (how === 'keep' || (how === 'narrow' && watch.narrowTo(ws.repos)))) {
    return
  }
  watch?.dispose()
  watch = await WorkspaceWatch.start(ws.id, ws.repos, change => {
    log(`Repos changed${change.head ? ' (HEAD moved)' : ''}, telling the panel`)
    // A checkout moves HEAD: send the branch along, so the panel's header follows it.
    if (!change.head) {
      orca.panels.post('repos.changed', change)
      return
    }
    void workspaceBranch(discovered.get(ws.id) ?? ws).then(branch => orca.panels.post('repos.changed', plainJson({ ...change, branch })))
  })
}

async function requireWorkspace(orca: OrcaWorkerApi): Promise<Workspace> {
  const ws = await focusedWorkspace(orca, 'cached')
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

export default function activate(orca: OrcaWorkerApi): void {
  /** Holds the setting as of the last load: the core asks for it synchronously. */
  let lineChanges = true
  setCoreSettings({ ...coreSettings(), showLineChanges: () => lineChanges })
  setLogSink((level, line) => orca.log(level === 'info' ? line : `[${level}] ${line}`))

  orca.panels.handle('workspace.current', async input => {
    const ws = await focusedWorkspace(orca, input?.reuse ? 'new' : 'all')
    if ('error' in ws) {
      return ws
    }
    const branch = await workspaceBranch(ws)
    return plainJson({ name: ws.name, branch, base: await workspaceBase(ws, branch), root: ws.root, repos: ws.repos.map(repoPath), bot: ws.bot })
  })

  orca.panels.handle('bot.projects', async () => {
    const [{ workspaces }, hidden, context] = await Promise.all([
      orca.host.call('workspace.list'),
      hiddenProjects(orca),
      orca.host.call('workspace.readContext'),
    ])
    const row = botRow(workspaces, context?.workspaceId)
    return plainJson({ bot: row.id, chosen: await readBotProjects(row.path), projects: projectChoices(workspaces, hidden) })
  })

  orca.panels.handle('bot.choose', async ({ bot, chosen }) => {
    const { workspaces } = await orca.host.call('workspace.list')
    await writeBotProjects(botRow(workspaces, bot).path, chosen)
    discovered.delete(bot)
    return { saved: true as const }
  })

  orca.panels.handle('workspace.list', async () => {
    const [{ workspaces }, hidden, context] = await Promise.all([
      orca.host.call('workspace.list'),
      hiddenProjects(orca),
      orca.host.call('workspace.readContext'),
    ])
    return plainJson({ workspaces: workspaceChoices(workspaces, hidden, context?.workspaceId) })
  })

  orca.panels.handle('workspace.open', async ({ id }) => {
    try {
      await orca.host.call('workspace.open', { workspaceId: id })
      return { opened: true }
    } catch (error) {
      orca.log(`[warn] workspace.open ${id}: ${errorText(error)}`)
      return { opened: false, reason: errorText(error) || 'unknown error' }
    }
  })

  orca.panels.handle('history.open', async ({ repo, path: filePath }) => {
    const ws = await requireWorkspace(orca)
    const info = findRepo(ws, repo)
    try {
      // One folder per file, so each file's history gets a tab titled by its name.
      const requestFile = await writeRequest(ws.root, info, `${path.posix.basename(filePath)}${HISTORY_SUFFIX}`, { repo, path: filePath }, `${repo}\u0000${filePath}`)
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
    const history = await loadHistory(info, filePath)
    return pages.page({ ...history, mode: 'fileHistory' as const, display: displayOptions(await orca.settings.get()) })
  })

  orca.panels.handle('diff.open', async request => {
    const ws = await requireWorkspace(orca)
    const info = findRepo(ws, request.repo)
    try {
      // One shared file per repo: clicking file after file reuses one tab. Orca doesn't tell an open
      // tab that its file in .git changed, so the tab hears the new request from this post instead.
      const scope = normalizePath(info.repoFullPath)
      const shared = { ...request, scope }
      // A bot's requests share one folder, so the repo's name tells its tabs apart.
      const title = info.home ? `Diff ${info.home.name.replaceAll('/', ' ')}` : 'Diff'
      const requestFile = await writeRequest(ws.root, info, `${title}${DIFF_SUFFIX}`, shared)
      await orca.host.call('editor.open', { workspaceId: ws.id, path: requestFile })
      orca.panels.post('diff.shared', { scope, request: shared })
      return { opened: true }
    } catch (error) {
      orca.log(`[warn] diff.open ${request.repo}/${request.path}: ${errorText(error)}`)
      return { opened: false, reason: errorText(error) || 'unknown error' }
    }
  })

  orca.panels.handle('diff.load', async request => {
    const ws = await requireWorkspace(orca)
    const diff = await loadDiff(findRepo(ws, request.repo), request)
    return pages.page({ ...diff, request, display: displayOptions(await orca.settings.get()) })
  })

  orca.panels.handle('file.act', async act => {
    try {
      if (act.action === 'clipboard') {
        await writeClipboard(act.text)
        return { ok: true }
      }
      const ws = await requireWorkspace(orca)
      const info = findRepo(ws, act.repo)
      const { root, relPath } = homeOf(ws, info)
      switch (act.action) {
        case 'paths':
          return { ok: true, ...filePaths(root, relPath, act.path) }
        case 'remoteUrl':
          return { ok: true, url: await remoteUrl(info, act.path, act.isDirectory) }
        case 'reveal':
        case 'openDefault':
          await launch(osCommand(process.platform, act.action === 'reveal' ? 'reveal' : 'open', filePaths(root, relPath, act.path).absolute))
          return { ok: true }
        case 'discard':
          await discard(info, act)
          return { ok: true }
        case 'discardMany': {
          const failed = await discardMany(info, act.files)
          for (const { path: file, reason } of failed) orca.log(`[warn] discard ${file}: ${reason}`)
          return failed.length
            ? { ok: false, reason: failed.map(f => `${f.path}: ${f.reason}`).join('; '), failed: failed.map(f => f.path) }
            : { ok: true }
        }
        case 'restoreBase':
          await restoreFromBase(info, act.base, act.path)
          return { ok: true }
        case 'resurrect':
          await resurrect(info, act.commit, act.path)
          return { ok: true }
      }
    } catch (error) {
      orca.log(`[warn] file.act ${act.action}: ${errorText(error)}`)
      return { ok: false, reason: errorText(error) || 'unknown error' }
    }
  })

  orca.panels.handle('commit.show', async ({ sha, label, repo }) => {
    const ws = await requireWorkspace(orca)
    const repoFolder = ws.repos.find(r => repoKey(r) === repo)?.normalizedRepoPath
    waitingCommit = { sha, ...(label ? { label } : {}), ...(repoFolder ? { repo: repoFolder } : {}), root: ws.root, at: Date.now() }
    orca.panels.post('commit.waiting', {})
    return { held: true as const }
  })

  orca.panels.handle('commit.take', async () => {
    const ws = await focusedWorkspace(orca, 'cached')
    const waiting = waitingCommit
    if (!waiting || 'error' in ws || waiting.root !== ws.root || Date.now() - waiting.at > COMMIT_WAIT_MS) {
      return {}
    }
    waitingCommit = undefined
    return plainJson({ commit: { sha: waiting.sha, label: waiting.label, repo: waiting.repo } })
  })

  orca.panels.handle('answer.part', ({ id, index }) => ({ text: pages.part(id, index) }))

  orca.panels.handle('watch.ensure', async () => {
    const ws = await focusedWorkspace(orca, 'cached')
    return { watching: !('error' in ws) }
  })

  orca.panels.handle('compare.load', async ({ source, target, repo }) => {
    const ws = await requireWorkspace(orca)
    const from = source?.trim() || HEAD_SOURCE
    const repos = repo ? ws.repos.filter(r => r.normalizedRepoPath === repo) : ws.repos
    const answer = await compareRepos(repos, from, target.trim() || 'HEAD~10')
    return pages.page({ ...answer, repos: answer.repos.map(packRepoFiles) })
  })

  orca.panels.handle('commit.messages', async ({ repo, commits }) => {
    const info = findRepo(await requireWorkspace(orca), repo)
    return { messages: Object.fromEntries(await getCommitMessages(info.repoFullPath, commits)) }
  })

  orca.panels.handle('commit.lines', async ({ repo, files }) => {
    const info = findRepo(await requireWorkspace(orca), repo)
    return { lines: await loadCommitLines(info, files) }
  })

  orca.panels.handle('refs.list', async () => {
    const ws = await requireWorkspace(orca)
    return { repos: await Promise.all(ws.repos.map(loadRefs)) }
  })

  orca.panels.handle('fresh.load', async ({ days }) => {
    const ws = await requireWorkspace(orca)
    lineChanges = showsLineChanges(await orca.settings.get())
    return pages.page({ repos: (await Promise.all(ws.repos.map(r => loadFresh(r, days)))).map(packRepoFiles) })
  })

  orca.panels.handle('file.open', async ({ repo, path: filePath }) => {
    const ws = await requireWorkspace(orca)
    const { workspaceId, relPath } = homeOf(ws, findRepo(ws, repo))
    const inWorkspace = relPath ? `${relPath}/${filePath}` : filePath
    try {
      await orca.host.call('editor.open', { workspaceId, path: inWorkspace })
      if (workspaceId !== ws.id) {
        // The tab is in the project's own workspace: Orca opens no file outside the one it's in.
        await orca.host.call('workspace.open', { workspaceId })
      }
      return { opened: true }
    } catch (error) {
      orca.log(`[warn] editor.open ${inWorkspace}: ${errorText(error)}`)
      return { opened: false, reason: errorText(error) || 'unknown error' }
    }
  })
}
