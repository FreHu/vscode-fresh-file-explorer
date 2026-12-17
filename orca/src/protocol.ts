// The panel <-> worker contract, declared once: the panel (src/panel/) and src/worker.ts both read it.
import type { CommitData, CommitDisplayOptions } from '../../src/webview/messages'
export {}

declare module 'orca' {
  /** One changed file, JSON-safe for `plugin.request`. */
  interface FileRow {
    /** Unique across repos: `<repo>\u0000<path>`. */
    key: string
    /** The repo's path relative to the workspace root, '' for the root itself. */
    repo: string
    /** Path inside the repo, forward slashes. */
    path: string
    /** A, M, D, R, T, U (untracked), or git's porcelain code for pending files. */
    status: string
    pending: boolean
    /** Commit date, or a pending file's mtime; epoch ms. */
    date?: number
    author?: string
    /** Message of the newest commit that touched the file. */
    message?: string
    /** Hash of that commit; unset for pending files. */
    commit?: string
  }

  interface RepoFiles {
    repo: string
    files: FileRow[]
    /** Set when git failed for this repo, e.g. a branch name only other repos have. */
    error?: string
    /** Commits in the compared range; `firstParent` lower than `total` means merged-in commits. */
    commits?: { total: number; firstParent: number }
  }

  interface PluginRequests {
    /** The focused workspace and the git repos found in it. */
    'workspace.current': {
      output: { name: string; root: string; repos: string[] } | { error: string }
    }
    /** Files changed between `target` and HEAD, plus pending changes, per repo. */
    /** `source` defaults to HEAD; only HEAD adds pending changes, since another ref's files aren't on disk. */
    'compare.load': { input: { source?: string; target: string }; output: { repos: RepoFiles[] } }
    /** Files changed in the last `days` days (fractions for hours; 0 for pending only), pending first, per repo. */
    'fresh.load': { input: { days: number }; output: { repos: RepoFiles[] } }
    /** Opens a file of the focused workspace in an Orca editor tab. */
    'file.open': { input: { repo: string; path: string }; output: { opened: boolean; reason?: string } }
    /** Opens the File History editor for one file of the focused workspace. */
    'history.open': { input: { repo: string; path: string }; output: { opened: boolean; reason?: string } }
    /** The file's commits, newest first, as the history page draws them. */
    'history.load': {
      input: { repo: string; path: string }
      output: { commits: CommitData[]; label: string; gitCommand: string; mode: 'fileHistory'; display: CommitDisplayOptions }
    }
    /** Starts watching the focused workspace again if the worker restarted since. */
    'watch.ensure': { output: { watching: boolean } }
  }

  interface PluginPanelEvents {
    /** A watched repo's files or HEAD changed; `head` when a commit, checkout or reset moved it. */
    'repos.changed': { head: boolean }
  }
}
