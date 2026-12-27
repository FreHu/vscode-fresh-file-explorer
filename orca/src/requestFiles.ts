// Orca opens a plugin editor only on a file, so File History and the diff editor each open a small
// JSON request file the worker writes. They go in the repo's git dir, where git and Orca's file tree
// don't look; a linked worktree's git dir lies outside the workspace, so there they go in a folder
// the repo's `info/exclude` hides from git. A bot's view shows repos outside its own folder: their
// requests go in the bot's folder, since Orca opens only files inside the workspace. Files are kept, so a tab Orca restores after a restart
// still opens, and swept once they're two days old.
import { createHash } from 'node:crypto'
import * as fs from 'node:fs'
import * as fsp from 'node:fs/promises'
import * as path from 'node:path'
import { normalizePath } from '../../src/pathTypes'
import type { RepoInfo } from './repoData'

const FOLDER = 'fresh-file-explorer'
const HIDDEN_FOLDER = '.fresh-file-explorer'
export const HISTORY_SUFFIX = '.ffehistory'
export const DIFF_SUFFIX = '.ffediff'
/** Keeps request files this long, so restored tabs open; sweeping on each write keeps the folder small. */
export const KEEP_MS = 2 * 24 * 3_600_000

/** Finds the folder a repo's request files go in, and whether git must be told to ignore it. */
function requestFolder(workspaceRoot: string, repo: RepoInfo): { base: string; exclude: boolean } {
  if (repo.home && repo.home.root !== workspaceRoot) {
    return { base: `${workspaceRoot}/${HIDDEN_FOLDER}`, exclude: false }
  }
  const gitDir = normalizePath(repo.gitDir ?? `${repo.repoFullPath}/.git`)
  const insideGitDir = gitDir.toLowerCase().startsWith(`${workspaceRoot.toLowerCase()}/`)
    && fs.statSync(gitDir, { throwIfNoEntry: false })?.isDirectory() === true
  return { base: insideGitDir ? `${gitDir}/${FOLDER}` : `${normalizePath(repo.repoFullPath)}/${HIDDEN_FOLDER}`, exclude: !insideGitDir }
}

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

/** Deletes request files and folders older than {@link KEEP_MS}; nothing else lives in the folder. */
export async function sweep(base: string, now = Date.now()): Promise<void> {
  for (const entry of await fsp.readdir(base).catch(() => [] as string[])) {
    const full = `${base}/${entry}`
    const stat = await fsp.stat(full).catch(() => undefined)
    if (stat && now - stat.mtimeMs > KEEP_MS) {
      await fsp.rm(full, { recursive: true, force: true }).catch(() => undefined)
    }
  }
}

/**
 * Writes a request file and returns its path relative to the workspace. `name` is the tab's title;
 * `folderKey`, when given, puts it in a folder of its own, so two files of the same name get two
 * tabs. Without it the file is overwritten, and an open tab on it shows the new request.
 */
export async function writeRequest(workspaceRoot: string, repo: RepoInfo, name: string, body: object, folderKey?: string): Promise<string> {
  const { base, exclude } = requestFolder(workspaceRoot, repo)
  if (exclude) {
    await excludeFromGit(normalizePath(repo.commonDir ?? repo.gitDir ?? `${repo.repoFullPath}/.git`), `/${HIDDEN_FOLDER}/`)
  }
  await sweep(base)
  const dir = folderKey ? `${base}/${createHash('sha256').update(folderKey).digest('hex').slice(0, 12)}` : base
  await fsp.mkdir(dir, { recursive: true })
  const file = `${dir}/${name}`
  await fsp.writeFile(file, `${JSON.stringify(body)}\n`)
  // Rewriting a file leaves its folder's time alone, and the sweep goes by the folder's.
  await fsp.utimes(dir, new Date(), new Date())
  return path.posix.relative(workspaceRoot, file)
}
