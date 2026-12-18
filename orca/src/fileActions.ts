// What the panel's right-click menu does on disk and in git. Reuses the extension's discard and
// remote-URL code; the OS commands (reveal, open, clipboard) are chosen per platform.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import * as path from 'node:path'
import { coreSettings } from '../../src/config/coreSettings'
import { execGitWithArgs } from '../../src/git/gitOperations'
import { discardAllFileChanges, discardFileChanges, discardRename, unstageFile } from '../../src/git/gitMutations'
import { buildRemoteFileUrl, normalizeRemoteUrl } from '../../src/git/remoteUrl'
import type { RepoInfo } from './repoData'

function git(repo: RepoInfo, args: string[]): Promise<string> {
  return execGitWithArgs(args, repo.repoFullPath, { timeout: coreSettings().gitTimeoutMs() })
}

/** Gives a file's path on disk in the OS's own form, and relative to the workspace folder with `/`. */
export function filePaths(workspaceRoot: string, repoKey: string, filePath: string): { absolute: string; relative: string } {
  const relative = [repoKey, filePath].filter(Boolean).join('/')
  return { absolute: path.resolve(workspaceRoot, relative), relative }
}

/** Builds the web link to a file or folder on the current branch of the repo's `origin`. */
export async function remoteUrl(repo: RepoInfo, filePath: string, isDirectory: boolean): Promise<string> {
  const [remote, branch] = await Promise.all([
    git(repo, ['remote', 'get-url', 'origin']).catch(() => ''),
    git(repo, ['rev-parse', '--abbrev-ref', 'HEAD']),
  ])
  if (!remote.trim()) {
    throw new Error('The repository has no origin remote.')
  }
  const url = buildRemoteFileUrl(normalizeRemoteUrl(remote), branch.trim(), filePath, isDirectory)
  if (!url) {
    throw new Error(`Links to ${normalizeRemoteUrl(remote)} aren't supported: only GitHub, GitLab, Bitbucket and Azure DevOps.`)
  }
  return url
}

/**
 * Throws away a file's uncommitted change, staged or not, as the extension's Discard Changes does:
 * an untracked file is deleted, a staged new file unstaged and deleted, a rename undone.
 */
export async function discard(repo: RepoInfo, file: { path: string; status: string; oldPath?: string }): Promise<void> {
  if (file.status === 'U') {
    await discardFileChanges(repo.repoFullPath, file.path, true)
  } else if (file.status === 'A') {
    await unstageFile(repo.repoFullPath, file.path)
    await discardFileChanges(repo.repoFullPath, file.path, true)
  } else if (file.status === 'R' && file.oldPath) {
    await discardRename(repo.repoFullPath, file.path, file.oldPath)
  } else {
    await discardAllFileChanges(repo.repoFullPath, file.path)
  }
}

/**
 * Discards each file in turn, as Discard Changes does for one. A file that fails doesn't stop
 * the rest: the answer lists the ones that kept their changes, and why.
 */
export async function discardMany(repo: RepoInfo, files: readonly { path: string; status: string; oldPath?: string }[]): Promise<{ path: string; reason: string }[]> {
  const failed: { path: string; reason: string }[] = []
  for (const file of files) {
    try {
      await discard(repo, file)
    } catch (error) {
      failed.push({ path: file.path, reason: error instanceof Error ? error.message : String(error) })
    }
  }
  return failed
}

/** Brings back a file the compared branch deleted, from the comparison's base, as the extension does. */
export async function restoreFromBase(repo: RepoInfo, base: string, filePath: string): Promise<void> {
  await git(repo, ['restore', `--source=${base}`, '--', filePath])
}

/** Writes back a file a commit deleted, as it was before that commit; refuses to overwrite one. */
export async function resurrect(repo: RepoInfo, deletingCommit: string, filePath: string): Promise<void> {
  const target = path.join(repo.repoFullPath, filePath)
  if (existsSync(target)) {
    throw new Error(`${filePath} already exists.`)
  }
  const content = await git(repo, ['show', `${deletingCommit}^:${filePath}`])
  await mkdir(path.dirname(target), { recursive: true })
  await writeFile(target, content)
}

/** Names the OS command that shows a file in the file manager, or opens it in its default app. */
export function osCommand(platform: NodeJS.Platform, action: 'reveal' | 'open', absolute: string): { command: string; args: string[]; verbatim?: boolean } {
  if (platform === 'win32') {
    // explorer wants `/select,"path"` as one argument, quoted inside: passed verbatim.
    return action === 'reveal'
      ? { command: 'explorer.exe', args: [`/select,"${absolute}"`], verbatim: true }
      : { command: 'explorer.exe', args: [`"${absolute}"`], verbatim: true }
  }
  if (platform === 'darwin') {
    return { command: 'open', args: action === 'reveal' ? ['-R', absolute] : [absolute] }
  }
  return { command: 'xdg-open', args: [action === 'reveal' ? path.dirname(absolute) : absolute] }
}

/** Starts a desktop program and lets it run on its own; explorer.exe's exit code means nothing. */
export function launch(spec: { command: string; args: string[]; verbatim?: boolean }): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(spec.command, spec.args, { detached: true, stdio: 'ignore', windowsVerbatimArguments: spec.verbatim })
    child.once('error', reject)
    child.once('spawn', () => {
      child.unref()
      resolve()
    })
  })
}

/** Names the command that reads text on stdin into the clipboard, per platform. */
export function clipboardCommand(platform: NodeJS.Platform): { command: string; args: string[]; encode: (text: string) => Buffer } {
  if (platform === 'win32') {
    // clip.exe reads UTF-16 when the input starts with its byte order mark; otherwise a code page.
    return { command: 'clip.exe', args: [], encode: text => Buffer.from(`\uFEFF${text}`, 'utf16le') }
  }
  if (platform === 'darwin') {
    return { command: 'pbcopy', args: [], encode: text => Buffer.from(text, 'utf8') }
  }
  // Orca withholds the display variables from workers, so on Linux this works only where Orca allows them.
  return process.env.WAYLAND_DISPLAY
    ? { command: 'wl-copy', args: [], encode: text => Buffer.from(text, 'utf8') }
    : { command: 'xclip', args: ['-selection', 'clipboard'], encode: text => Buffer.from(text, 'utf8') }
}

/** Puts text on the clipboard through the OS, for when the panel's own clipboard is refused. */
export function writeClipboard(text: string): Promise<void> {
  const spec = clipboardCommand(process.platform)
  return new Promise((resolve, reject) => {
    const child = spawn(spec.command, spec.args, { stdio: ['pipe', 'ignore', 'pipe'] })
    let stderr = ''
    child.stderr.on('data', chunk => (stderr += String(chunk)))
    child.once('error', reject)
    child.once('close', code => (code === 0 ? resolve() : reject(new Error(`${spec.command} failed: ${stderr.trim() || `exit ${code}`}`))))
    child.stdin.end(spec.encode(text))
  })
}
