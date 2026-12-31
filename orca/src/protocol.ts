// The panel <-> worker contract, declared once: the panel (src/panel/) and src/worker.ts both read it.
import type { CommitData, CommitDisplayOptions } from '../../src/webview/messages'
import type { DiffRequest } from './diff/request'
import type { PagedText } from './paging'
import type { WireRepoFiles } from './wire'
export {}

declare module 'orca' {
  /** One changed file, JSON-safe for `plugin.request`. */
  interface FileRow {
    /** Unique across repos: `<repo>\u0000<path>`, and `\u0000<commit>` after it on a commit's row in `commitRows`. */
    key: string
    /** The repo's path relative to the workspace root, '' for the root itself; in a bot's workspace, its name. */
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
    /** The file's earlier path, when it was renamed. */
    oldPath?: string
    /** On a `commitRows` row that isn't the file's newest change: its status says nothing about the file now. */
    superseded?: true
    /** Lines added and deleted. Unset for a binary file, and for a commit's change until `commit.lines` answers. */
    lines?: [added: number, deleted: number]
  }

  /** Names a repo of the workspace. */
  interface RepoPath {
    /** The name its rows carry as `repo`. In a bot's view it can change as projects come and go. */
    name: string
    path: string
  }

  interface RepoFiles {
    repo: string
    files: FileRow[]
    /**
     * All the rows of the Commit Hash grouping: every file under every commit that changed it, and the
     * pending changes. A pending row can differ from its one in `files`: here its lines are the
     * uncommitted ones, there the whole comparison's.
     */
    commitRows?: FileRow[]
    /** Set when git failed for this repo, e.g. a branch name only other repos have. */
    error?: string
    /** Commits in the compared range; `firstParent` lower than `total` means merged-in commits. */
    commits?: { total: number; firstParent: number }
    /** Compare only: the commit the comparison diffs against, and its source ref. */
    base?: string
    source?: string
  }

  /** Names a repo a comparison leaves out, and the ref it doesn't have. */
  interface MissingRef {
    repo: string
    ref: string
  }

  /** What one comparison found, before packing. */
  interface CompareAnswer {
    /** The repos that have both refs. */
    repos: RepoFiles[]
    missing: MissingRef[]
    /** Names the worktrees left out because another one of the same repository gives the same files. */
    same: string[]
  }

  /** What the Compare fields' picker offers for one repo. */
  interface RepoRefs {
    repo: string
    /**
     * Branches, remote branches and tags, newest commit first; `date` is epoch ms. A tag on HEAD's
     * first-parent line has `back`, N in `HEAD~N`.
     */
    refs: { name: string; date: number; tag: boolean; back?: number }[]
    /** The latest commits on HEAD's first-parent line, with the tags on each; `back` is N in `HEAD~N`. */
    commits: { hash: string; date: number; author: string; subject: string; back: number; tags: string[] }[]
    error?: string
  }

  /** One workspace the header's picker offers. */
  interface WorkspaceChoice {
    id: string
    /** Names it as the header does: a worktree by its folder. */
    title: string
    kind: 'worktree' | 'folder'
    branch?: string
    project?: string
    /** On another machine: shown, not pickable, since the plugin reads this computer's repos only. */
    remote: boolean
    current: boolean
  }

  /** One right-click action on a file or folder of the focused workspace. */
  type FileAct =
    | { action: 'paths'; repo: string; path: string }
    | { action: 'remoteUrl'; repo: string; path: string; isDirectory: boolean }
    | { action: 'reveal' | 'openDefault'; repo: string; path: string }
    | { action: 'discard'; repo: string; path: string; status: string; oldPath?: string }
    /** Discards every listed file of one repo; `failed` in the answer names the ones that stayed. */
    | { action: 'discardMany'; repo: string; files: { path: string; status: string; oldPath?: string }[] }
    | { action: 'restoreBase'; repo: string; path: string; base: string }
    | { action: 'resurrect'; repo: string; path: string; commit: string }
    | { action: 'clipboard'; text: string }

  /**
   * What the paged requests answer once their parts are joined: they can outgrow Orca's 1 MiB cap,
   * so they travel as text in parts (paging.ts). Read one with `requestPaged`.
   */
  interface PagedAnswers {
    'compare.load': Omit<CompareAnswer, 'repos'> & { repos: WireRepoFiles[] }
    'fresh.load': { repos: WireRepoFiles[] }
    'history.load': { commits: CommitData[]; label: string; gitCommand: string; mode: 'fileHistory'; display: CommitDisplayOptions; paths: Record<string, string> }
    'diff.load': { request: DiffRequest; oldText: string | null; newText: string | null; diff: string; binary: boolean; display: CommitDisplayOptions }
  }

  /** Which projects a bot's view shows: `all`, later ones too, or those with these ids. */
  type BotProjects = 'all' | string[]

  interface ProjectChoice {
    id: string
    name: string
    /** Folder of the project's first workspace. */
    path: string
  }

  interface PluginRequests {
    /** Runs one right-click action; `paths` and `remoteUrl` answer with text to copy. */
    'file.act': { input: FileAct; output: { ok: boolean; reason?: string; absolute?: string; relative?: string; url?: string; failed?: string[] } }
    /** The focused workspace and the git repos found in it. */
    'workspace.current': {
      /** `reuse` keeps the repos already found in a bot's projects, and looks only in newly chosen ones. */
      input: { reuse: boolean } | undefined
      /**
       * `branch` is the root repo's (or the only repo's) checked-out branch; unset when detached or
       * there's no one repo. `base` is the branch it most likely forked from (`origin/main`, `main`),
       * set only when it's on another branch. An error names the workspace when there is one, such
       * as a folder with no git repository, so the header can still offer the picker. `bot` marks a
       * bot's workspace and names the projects chosen for it, whose repos it shows; none until
       * someone chooses.
       */
      output: { name: string; branch?: string; base?: string; root: string; repos: RepoPath[]; bot?: { projects: 'all' | string[] } } | { error: string; name?: string }
    }
    /** Lists the projects the focused bot's view can show, and its choice. `bot` is its workspace's id, for `bot.choose`. */
    'bot.projects': { output: { bot: string; chosen: BotProjects; projects: ProjectChoice[] } }
    /** Saves which projects a bot's view shows. */
    'bot.choose': { input: { bot: string; chosen: BotProjects }; output: { saved: true } }
    /** Lists Orca's workspaces for the header's picker. */
    'workspace.list': { output: { workspaces: WorkspaceChoice[] } }
    /** Shows another workspace in Orca, as clicking it in the sidebar does; the panel follows. */
    'workspace.open': { input: { id: string }; output: { opened: boolean; reason?: string } }
    /**
     * Files changed between `target` and `source`, per repo; paged (PagedAnswers). `source` defaults to
     * HEAD; only HEAD adds pending changes, since another ref's files aren't on disk. `repo` is the path
     * of the one repo to read; without it, every repo that has both refs.
     */
    'compare.load': { input: { source?: string; target: string; repo?: string }; output: PagedText }
    /** Full messages (body and trailers) of commits in one repo, keyed by the hash asked for, for tooltips. */
    'commit.messages': { input: { repo: string; commits: string[] }; output: { messages: Record<string, string> } }
    /**
     * Lines each file's change in a commit added and deleted, in the order asked; null when git can't
     * say. Asked for the rows on screen only: git diffs every file of the commit to count them.
     */
    'commit.lines': { input: { repo: string; files: { commit: string; path: string }[] }; output: { lines: ([added: number, deleted: number] | null)[] } }
    /** Branches, tags and recent commits per repo, for the Compare fields' picker. */
    'refs.list': { output: { repos: RepoRefs[] } }
    /** Files changed in the last `days` days (fractions for hours; 0 for pending only), pending first, per repo; paged. */
    'fresh.load': { input: { days: number }; output: PagedText }
    /** One later part of a paged answer (see paging.ts). */
    'answer.part': { input: { id: string; index: number }; output: { text: string } }
    /** Opens a file in an Orca editor tab; from a bot's workspace, in the project's own, which Orca then shows. */
    'file.open': { input: { repo: string; path: string }; output: { opened: boolean; reason?: string } }
    /** Opens the File History editor for one file of the focused workspace. */
    'history.open': { input: { repo: string; path: string }; output: { opened: boolean; reason?: string } }
    /** The file's commits, newest first, as the history page draws them; paged. */
    'history.load': { input: { repo: string; path: string }; output: PagedText }
    /** Opens the diff editor's tab (one per repo, reused) on one file's diff. */
    'diff.open': { input: DiffRequest; output: { opened: boolean; reason?: string } }
    /** Both versions of the file and git's diff of them, for the diff editor to draw; paged. */
    'diff.load': { input: DiffRequest; output: PagedText }
    /** Starts watching the focused workspace again if the worker restarted since. */
    'watch.ensure': { output: { watching: boolean } }
    /**
     * Asks the panel to show one commit's own change as a comparison: File History's hash. The
     * worker holds it until a panel takes it, since Orca can't open the panel, and nudges open ones.
     */
    'commit.show': { input: { sha: string; label?: string; repo?: string }; output: { held: true } }
    /** Hands the panel the commit File History asked to show, if one is waiting for its workspace. */
    'commit.take': { output: { commit?: { sha: string; label?: string; repo?: string } } }
  }

  interface PluginPanelEvents {
    /**
     * A watched repo's files or HEAD changed; `head` when a commit, checkout or reset moved it, and
     * then `branch` is the workspace's branch, as `workspace.current` gives it.
     */
    'repos.changed': { head: boolean; branch?: string }
    /** The shared diff tab of the repo at `scope` should show `request` now. */
    'diff.shared': { scope: string; request: DiffRequest }
    /** File History asked to show a commit: the panel takes it with `commit.take`. */
    'commit.waiting': Record<string, never>
  }
}
