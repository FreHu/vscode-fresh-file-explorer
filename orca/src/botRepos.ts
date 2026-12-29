// An Orca bot works across your projects from a home folder with no repository in it, so its
// workspace shows the repos of the projects chosen for it instead. Free of Orca's API, so tests run it.
import * as fsp from 'node:fs/promises'
import type { BotProjects, ProjectChoice } from 'orca'
import type { RepoInfo } from './repoData'
import { workspaceTitle, type OrcaWorkspaceRow } from './workspaceList'
import { DataCollector, type RepoInfo as CoreRepoInfo } from '../../src/fresh-files/dataCollector'
import { asAbsolutePath, normalizePath } from '../../src/pathTypes'
import { log } from '../../src/utils/log'

/** Says whether a workspace is a bot's home, `~/.orca/bots/<bot>`: Orca's list doesn't mark them. */
export function isBotHome(row: Pick<OrcaWorkspaceRow, 'kind' | 'path'>): boolean {
  return row.kind === 'folder' && /\/\.orca\/bots\/[^/]+\/?$/.test(normalizePath(row.path))
}

/** Names the file in a bot's home that holds its chosen projects: outside the request folder, which is swept. */
const CHOICE_FILE = '.fresh-file-explorer.json'

/** Reads the projects chosen for a bot. Until someone chooses there are none, so a computer full of projects isn't read unasked. */
export async function readBotProjects(home: string): Promise<BotProjects> {
  const file = `${home}/${CHOICE_FILE}`
  try {
    const { projects } = JSON.parse(await fsp.readFile(file, 'utf8')) as { projects?: unknown }
    return projects === 'all' ? 'all' : Array.isArray(projects) ? projects.filter(p => typeof p === 'string') : []
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      log(`Can't read ${file}: ${String(error)}`, 'warn')
    }
    return []
  }
}

/** Saves the projects chosen for a bot, in its home, so each bot has its own. */
export async function writeBotProjects(home: string, projects: BotProjects): Promise<void> {
  await fsp.writeFile(`${home}/${CHOICE_FILE}`, `${JSON.stringify({ projects }, null, 2)}\n`)
}

/** Identifies a workspace's project: a repo's worktrees share one, a folder is its own. */
function projectOf(row: OrcaWorkspaceRow): string {
  return row.kind === 'worktree' && row.projectId ? row.projectId : normalizePath(row.path)
}

/** Lists the projects to choose from, by name, each with the folder of its first workspace. */
export function projectChoices(rows: readonly OrcaWorkspaceRow[], hiddenProjects: ReadonlySet<string>): ProjectChoice[] {
  const choices = new Map<string, ProjectChoice>()
  for (const row of botWorkspaces(rows, hiddenProjects, 'all')) {
    const id = projectOf(row)
    if (!choices.has(id)) {
      choices.set(id, { id, name: (row.kind === 'worktree' && row.project) || workspaceTitle(row), path: normalizePath(row.path) })
    }
  }
  return [...choices.values()].sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * Picks the workspaces a bot's view reads: the chosen projects' on this computer, without hidden
 * projects (as in the sidebar) and bots' homes. Worktrees come before folders, so a repo that is both a
 * workspace and inside a folder one opens its files in its own.
 */
export function botWorkspaces<T extends OrcaWorkspaceRow>(rows: readonly T[], hiddenProjects: ReadonlySet<string>, chosen: BotProjects): T[] {
  const shown = rows.filter(row =>
    (row.hostId === null || row.hostId === 'local')
    && !(row.projectId && hiddenProjects.has(row.projectId))
    && !isBotHome(row)
    && (chosen === 'all' || chosen.includes(projectOf(row))))
  return [...shown.filter(row => row.kind === 'worktree'), ...shown.filter(row => row.kind === 'folder')]
}

/**
 * Names each repo by the end of its path: its folder's name, preceded by as many parent folders as
 * it takes to tell it from the others. A repo inside a workspace keeps its path from that folder.
 */
export function repoNames(repos: readonly { path: string; relPath: string }[]): string[] {
  const parts = repos.map(r => normalizePath(r.path).split('/').filter(Boolean))
  const tail = (i: number, depth: number) => parts[i].slice(-depth).join('/')
  return repos.map((repo, i) => {
    let depth = 1 + normalizePath(repo.relPath).split('/').filter(Boolean).length
    while (depth < parts[i].length && parts.some((_, j) => j !== i && tail(j, depth).toLowerCase() === tail(i, depth).toLowerCase())) {
      depth++
    }
    return tail(i, depth)
  })
}

/** Holds the repos found in each workspace, by its id. */
export type FoundRepos = Map<string, CoreRepoInfo[]>

/**
 * Finds the repos in the given workspaces, each one once, and records which workspace holds it.
 * A workspace in `known` isn't searched again; the others are added to it.
 */
export async function findBotRepos(workspaces: readonly OrcaWorkspaceRow[], known: FoundRepos = new Map()): Promise<RepoInfo[]> {
  const found = await Promise.all(workspaces.map(async row => {
    const root = asAbsolutePath(row.path)
    const here = (repos: CoreRepoInfo[]) => repos.map(repo => ({ repo, workspaceId: row.id, root }))
    const before = known.get(row.id)
    if (before) return here(before)
    try {
      const { repos } = await DataCollector.discoverAllRepos([{ path: root, name: row.name, gitRepos: [] }])
      const readable = repos.filter(r => !r.isUninitialized)
      known.set(row.id, readable)
      return here(readable)
    } catch (error) {
      // One project whose folder is gone must not take the others down with it.
      log(`Can't look for repos in ${root}: ${String(error)}`, 'warn')
      return []
    }
  }))
  const unique = [...new Map(found.flat().reverse().map(f => [f.repo.normalizedRepoPath, f])).values()].reverse()
  const names = repoNames(unique.map(({ repo }) => ({ path: repo.repoFullPath, relPath: repo.repoRelPath })))
  return unique
    .map(({ repo, workspaceId, root }, i) => ({ ...repo, home: { name: names[i], workspaceId, root } }))
    .sort((a, b) => a.home.name.localeCompare(b.home.name))
}
