// Which right-click entries a row gets. Pure, so it's tested; ContextMenu.svelte only draws them.
import type { FileRow } from 'orca'
import type { TreeNode, VisibleRow } from './rows'
import { splitScope } from './comparisons'

export type MenuAction =
  | 'diff' | 'open' | 'history' | 'openCommit'
  | 'copyRelative' | 'copyAbsolute' | 'copyName' | 'copyUrl'
  | 'reveal' | 'openDefault'
  | 'discard' | 'discardAll' | 'restoreBase' | 'resurrect'
  | 'expand' | 'collapse'

export interface MenuItem {
  action: MenuAction
  label: string
  /** Starts a new section: a line above it. */
  separator?: boolean
  /** Changes files on disk: shown in red, and asks first when it can't be undone. */
  danger?: boolean
}

const LABELS: Record<MenuAction, string> = {
  diff: 'Open Changes',
  open: 'Open File',
  history: 'File History',
  openCommit: 'Open Commit',
  copyRelative: 'Copy Relative Path',
  copyAbsolute: 'Copy Absolute Path',
  copyName: 'Copy Filename',
  copyUrl: 'Copy Remote URL',
  reveal: 'Reveal in File Explorer',
  openDefault: 'Open in Default App',
  discard: 'Discard Changes',
  discardAll: 'Discard All Changes',
  restoreBase: 'Restore from Baseline',
  resurrect: 'Resurrect Deleted File',
  expand: 'Expand Subtree',
  collapse: 'Collapse All',
}

function item(action: MenuAction, extra: Partial<MenuItem> = {}): MenuItem {
  return { action, label: LABELS[action], ...extra }
}

/**
 * Lists a row's entries. Files get opening, copying, revealing, and what fits their state:
 * Discard for an uncommitted change, Restore from Baseline for a file the compared branch deleted,
 * Resurrect for a file a commit deleted. Folders and repos get expanding, copying and revealing;
 * groups expanding, and Pending changes discarding them all.
 */
export function menuFor(row: VisibleRow, view: { tab: 'compare' | 'fresh'; hasBase: boolean }): MenuItem[] {
  if (row.kind === 'group') {
    return row.icon === 'pending'
      ? [item('expand'), item('collapse'), item('discardAll', { separator: true, danger: true })]
      : [item('expand'), item('collapse')]
  }
  if (row.kind !== 'file') {
    return [
      item('expand'), item('collapse'),
      item('copyRelative', { separator: true }), item('copyAbsolute'), item('copyUrl'),
      item('reveal', { separator: true }),
    ]
  }
  const file: FileRow = row.row
  // An older deletion says nothing about the file now: it came back since.
  const deleted = file.status === 'D' && !file.superseded
  const items: MenuItem[] = [item('diff'), ...(deleted ? [] : [item('open')]), item('history')]
  if (!file.pending && file.commit) {
    items.push(item('openCommit'))
  }
  items.push(item('copyRelative', { separator: true }), item('copyAbsolute'), item('copyName'), item('copyUrl'))
  if (!deleted) {
    items.push(item('reveal', { separator: true }), item('openDefault'))
  }
  const changes: MenuItem[] = []
  if (file.pending) {
    changes.push(item('discard', { danger: true }))
  }
  if (deleted && !file.pending && view.tab === 'compare' && view.hasBase) {
    changes.push(item('restoreBase'))
  }
  if (deleted && !file.pending && view.tab === 'fresh' && file.commit) {
    changes.push(item('resurrect'))
  }
  if (changes.length) {
    changes[0] = { ...changes[0], separator: true }
  }
  return [...items, ...changes]
}

/** Reads a folder's or repo's repo and path from its row key; files carry theirs, groups have none. */
export function folderOfKey(scoped: string): { repo: string; path: string } | undefined {
  const { key } = splitScope(scoped)
  if (key.startsWith('r:')) {
    return { repo: key.slice(2), path: '' }
  }
  if (key.startsWith('d:')) {
    const [repo, path] = key.slice(2).split('\u0000')
    return { repo, path }
  }
  return undefined
}

/** Lists the files below a node (a group's, for Discard All Changes), however deep; none when it isn't there. */
export function filesUnder(nodes: readonly TreeNode[], key: string): FileRow[] {
  const collect = (node: TreeNode): FileRow[] =>
    [...(node.kind === 'file' ? [node.row] : []), ...node.children.flatMap(collect)]
  for (const node of nodes) {
    if (node.key === key) return collect(node)
    const found = filesUnder(node.children, key)
    if (found.length) return found
  }
  return []
}

/** Lists the keys of a node and of everything below it that folds, for Expand Subtree and Collapse All. */
export function subtreeKeys(nodes: readonly TreeNode[], key: string): string[] {
  const collect = (node: TreeNode): string[] =>
    node.kind === 'file' && node.children.length === 0 ? [] : [node.key, ...node.children.flatMap(collect)]
  for (const node of nodes) {
    if (node.key === key) {
      return collect(node)
    }
    const found = subtreeKeys(node.children, key)
    if (found.length) {
      return found
    }
  }
  return []
}
