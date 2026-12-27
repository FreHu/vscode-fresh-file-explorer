// What a diff tab shows, and how the panel and File History ask for one. Pure, so it's tested.
import type { FileRow } from 'orca'
import { FULL_HASH } from '../../../src/git/commitHash'

/** Names the working tree as a diff side: the files on disk, uncommitted changes included. */
export const WORKTREE = 'WORKTREE'

/** Describes one file's diff: `from` (null: the file didn't exist) against `to` (a rev, or WORKTREE). */
export interface DiffRequest {
  repo: string
  path: string
  /** The file's path on the `from` side, when it was renamed. */
  oldPath?: string
  from: string | null
  to: string
  /** The repo's folder on disk, set by the worker: names which shared tab a request is for. */
  scope?: string
}

/**
 * Says what a click on a panel row diffs. In Compare: the comparison's base against its source, or
 * against the working tree for a file with uncommitted changes. In Fresh: an uncommitted file
 * against HEAD (an untracked one against nothing), a committed one as its commit's change. Compare
 * asks for `fresh` when grouped by commit: each row there is one commit's change.
 */
export function diffRequestFor(row: FileRow, view: { tab: 'compare'; base: string; source: string } | { tab: 'fresh' }): DiffRequest {
  const sides = view.tab === 'compare'
    ? { from: view.base, to: row.pending ? WORKTREE : view.source }
    : row.pending
      ? { from: row.status === 'U' || row.status === 'A' ? null : 'HEAD', to: WORKTREE }
      : { from: `${row.commit}^`, to: row.commit ?? 'HEAD' }
  return { repo: row.repo, path: row.path, ...(row.oldPath ? { oldPath: row.oldPath } : {}), ...sides }
}

/** Names a diff side for the tab's header: a short hash, `working tree` or `none`. */
export function sideLabel(side: string | null): string {
  if (side === null) {
    return 'none'
  }
  if (side === WORKTREE) {
    return 'working tree'
  }
  return new RegExp(`^${FULL_HASH}\\^?$`, 'i').test(side) ? `${side.slice(0, 8)}${side.endsWith('^') ? '^' : ''}` : side
}
