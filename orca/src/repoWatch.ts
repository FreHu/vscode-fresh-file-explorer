// Watches the focused workspace's repos with Node's fs.watch and reports when HEAD moved or
// uncommitted state may differ, after events settle. The classification is the extension's own
// (classifyRepoChange), so both hosts agree on which file changes matter.
import * as fs from 'node:fs'
import * as path from 'node:path'

import { RepoInfo } from '../../src/fresh-files/dataCollector'
import { coreSettings } from '../../src/config/coreSettings'
import { execGitWithArgs } from '../../src/git/gitOperations'
import { probeGitDirs } from '../../src/git/gitRepoDiscovery'
import { branchFromHeadFile, classifyRepoChange, RepoChangeKind, WatchedRepoDirs } from '../../src/git/repoChangeKind'
import { normalizePath } from '../../src/pathTypes'
import { log } from '../../src/utils/log'

const SETTLE_MS = 500
const caseInsensitive = process.platform === 'win32' || process.platform === 'darwin'

/** Skips dependency folders: an install writes thousands of files that never show in git status. */
function isDependencyPath(p: string): boolean {
  return p.includes('/node_modules/')
}

function readBranch(gitDir: string): string | undefined {
  try {
    return branchFromHeadFile(fs.readFileSync(`${gitDir}/HEAD`, 'utf8'))
  } catch {
    return undefined
  }
}

export class WorkspaceWatch {
  /** Holds the open watchers per repo root. */
  private readonly watchers = new Map<string, fs.FSWatcher[]>()
  /** Kinds of change seen per repo root since the last flush. */
  private readonly changed = new Map<string, Set<RepoChangeKind>>()
  /** `git status` output per repo root at the last check, to tell real changes from ignored files. */
  private readonly lastStatus = new Map<string, string>()
  private timer: ReturnType<typeof setTimeout> | undefined

  private constructor(
    readonly workspaceId: string,
    private readonly onChange: (change: { head: boolean }) => void,
  ) {}

  /** Starts one recursive watch per repo root, plus its common git dir when that lies outside the root (a linked worktree). */
  static async start(workspaceId: string, repos: RepoInfo[], onChange: (change: { head: boolean }) => void): Promise<WorkspaceWatch> {
    const watch = new WorkspaceWatch(workspaceId, onChange)
    for (const repo of repos) {
      void watch.statusChanged(normalizePath(repo.repoFullPath))
      const root = normalizePath(repo.repoFullPath)
      const probed = repo.gitDir && repo.commonDir ? undefined : await probeGitDirs(root)
      const gitDir = normalizePath(repo.gitDir ?? probed?.gitDir ?? `${root}/.git`)
      const commonDir = normalizePath(repo.commonDir ?? probed?.commonDir ?? gitDir)
      watch.watchers.set(root, [])
      const dirs: WatchedRepoDirs = { root, gitDir, commonDir, branch: readBranch(gitDir) }
      const bases = [root, gitDir, commonDir].filter((base, i, all) =>
        all.indexOf(base) === i && !all.some(other => other !== base && base.startsWith(`${other}/`)))
      for (const base of bases) {
        watch.watch(base, dirs)
      }
    }
    log(`Watching ${repos.length} repos of workspace ${workspaceId}`)
    return watch
  }

  private watch(base: string, dirs: WatchedRepoDirs): void {
    try {
      const watcher = fs.watch(base, { recursive: true }, (_event, file) => {
        if (!file) {
          return
        }
        const changed = normalizePath(path.join(base, file.toString()))
        if (isDependencyPath(changed)) {
          return
        }
        const kind = classifyRepoChange(changed, dirs, caseInsensitive)
        if (kind === 'head') {
          dirs.branch = readBranch(dirs.gitDir)
        }
        if (kind !== 'ignore') {
          const kinds = this.changed.get(dirs.root) ?? new Set()
          kinds.add(kind)
          this.changed.set(dirs.root, kinds)
          clearTimeout(this.timer)
          this.timer = setTimeout(() => void this.flush(), SETTLE_MS)
        }
      })
      watcher.on('error', error => log(`Watch on ${base} stopped: ${String(error)}`, 'warn'))
      this.watchers.get(dirs.root)?.push(watcher)
    } catch (error) {
      log(`Can't watch ${base}: ${String(error)}`, 'warn')
    }
  }

  /**
   * Reports the settled changes. A moved HEAD always counts; a working-tree event counts only
   * when `git status` reads differently, since most writes (build output, logs) are ignored files.
   */
  private async flush(): Promise<void> {
    this.timer = undefined
    const changed = [...this.changed]
    this.changed.clear()
    const head = changed.some(([, kinds]) => kinds.has('head'))
    const statuses = await Promise.all(changed.map(([root]) => this.statusChanged(root)))
    if (head || statuses.some(Boolean)) {
      this.onChange({ head })
    }
  }

  /** Records the repo's `git status` and says whether it differs from the last one. */
  private async statusChanged(root: string): Promise<boolean> {
    try {
      const status = await execGitWithArgs(['status', '--porcelain=v1', '-z', '--untracked-files=all'], root, { timeout: coreSettings().gitTimeoutMs() })
      const before = this.lastStatus.get(root)
      this.lastStatus.set(root, status)
      return status !== before
    } catch (error) {
      log(`git status in ${root} failed: ${String(error)}`, 'warn')
      return true
    }
  }

  /** Stops watching every repo but `repos`. Says false, changing nothing, when one of those isn't watched yet. */
  narrowTo(repos: readonly RepoInfo[]): boolean {
    const keep = new Set(repos.map(r => normalizePath(r.repoFullPath)))
    if ([...keep].some(root => !this.watchers.has(root))) {
      return false
    }
    for (const root of [...this.watchers.keys()].filter(r => !keep.has(r))) {
      this.close(root)
    }
    return true
  }

  private close(root: string): void {
    this.watchers.get(root)?.forEach(w => w.close())
    this.watchers.delete(root)
    this.changed.delete(root)
    this.lastStatus.delete(root)
  }

  dispose(): void {
    clearTimeout(this.timer)
    for (const root of [...this.watchers.keys()]) {
      this.close(root)
    }
  }
}
