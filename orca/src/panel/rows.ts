// The panel's tree as plain data: which rows exist, which are visible given the collapsed folders,
// and where the arrow keys move. The Svelte components only draw what this returns.
import type { FileRow, RepoFiles } from 'orca'

export type TreeNode =
  | { kind: 'repo'; key: string; label: string; error?: string; count: number; children: TreeNode[] }
  | { kind: 'folder'; key: string; label: string; count: number; children: TreeNode[] }
  | { kind: 'file'; key: string; row: FileRow }

export type VisibleRow =
  | { kind: 'repo' | 'folder'; key: string; depth: number; label: string; count: number; expanded: boolean; error?: string }
  | { kind: 'file'; key: string; depth: number; row: FileRow }

interface Folder {
  folders: Map<string, Folder>
  files: FileRow[]
  /** Newest change below this folder; orders sibling folders. */
  newest: number
  count: number
}

function emptyFolder(): Folder {
  return { folders: new Map(), files: [], newest: 0, count: 0 }
}

/** Orders files newest first, pending before committed at the same time. */
export function byRecency(a: FileRow, b: FileRow): number {
  return (b.date ?? 0) - (a.date ?? 0) || Number(b.pending) - Number(a.pending)
}

function folderTree(rows: readonly FileRow[]): Folder {
  const root = emptyFolder()
  for (const row of rows) {
    const segments = row.path.split('/')
    segments.pop()
    let folder = root
    const touch = (f: Folder) => {
      f.newest = Math.max(f.newest, row.date ?? 0)
      f.count++
    }
    touch(folder)
    for (const segment of segments) {
      let next = folder.folders.get(segment)
      if (!next) {
        next = emptyFolder()
        folder.folders.set(segment, next)
      }
      folder = next
      touch(folder)
    }
    folder.files.push(row)
  }
  return root
}

/** Lists a folder's subfolders, newest first, then its files; a chain of lone subfolders becomes one `a/b` node. */
function folderNodes(folder: Folder, repo: string, prefix: string): TreeNode[] {
  const folders = [...folder.folders]
    .sort(([, a], [, b]) => b.newest - a.newest)
    .map(([name, sub]): TreeNode => {
      let label = name
      let node = sub
      while (node.files.length === 0 && node.folders.size === 1) {
        const [[childName, child]] = node.folders
        label = `${label}/${childName}`
        node = child
      }
      const folderPath = prefix ? `${prefix}/${label}` : label
      return { kind: 'folder', key: `d:${repo}\u0000${folderPath}`, label, count: node.count, children: folderNodes(node, repo, folderPath) }
    })
  const files = [...folder.files].sort(byRecency).map((row): TreeNode => ({ kind: 'file', key: `f:${row.key}`, row }))
  return [...folders, ...files]
}

/** Builds one node per repo, or the repo's folders alone when the workspace is one repo. Repos with nothing to show are left out. */
export function buildTree(repos: readonly RepoFiles[]): TreeNode[] {
  if (repos.length === 1 && !repos[0].error) {
    return folderNodes(folderTree(repos[0].files), repos[0].repo, '')
  }
  return repos
    .filter(r => r.files.length > 0 || r.error)
    .map((r): TreeNode => ({
      kind: 'repo',
      key: `r:${r.repo}`,
      label: r.repo || '(root)',
      error: r.error,
      count: r.files.length,
      children: folderNodes(folderTree(r.files), r.repo, ''),
    }))
}

/** Flattens the tree into the rows on screen: everything not below a collapsed node. */
export function visibleRows(nodes: readonly TreeNode[], collapsed: ReadonlySet<string>, depth = 0, out: VisibleRow[] = []): VisibleRow[] {
  for (const node of nodes) {
    if (node.kind === 'file') {
      out.push({ kind: 'file', key: node.key, depth, row: node.row })
      continue
    }
    const expanded = !collapsed.has(node.key)
    out.push({ kind: node.kind, key: node.key, depth, label: node.label, count: node.count, expanded, error: node.kind === 'repo' ? node.error : undefined })
    if (expanded) {
      visibleRows(node.children, collapsed, depth + 1, out)
    }
  }
  return out
}

export type TreeKey = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight' | 'Home' | 'End'

/**
 * Says what an arrow key does on the selected row, as VS Code's trees do: up and down move,
 * right opens a closed folder or steps into an open one, left closes an open folder or steps to
 * the parent.
 */
export function treeKeyAction(
  rows: readonly VisibleRow[],
  selected: string | undefined,
  key: TreeKey,
): { select: string } | { toggle: string } | undefined {
  if (rows.length === 0) {
    return undefined
  }
  const index = rows.findIndex(r => r.key === selected)
  if (index === -1 || key === 'Home') {
    return { select: rows[0].key }
  }
  if (key === 'End') {
    return { select: rows[rows.length - 1].key }
  }
  const row = rows[index]
  switch (key) {
    case 'ArrowUp':
      return { select: rows[Math.max(0, index - 1)].key }
    case 'ArrowDown':
      return { select: rows[Math.min(rows.length - 1, index + 1)].key }
    case 'ArrowRight':
      if (row.kind === 'file') {
        return undefined
      }
      return row.expanded ? (rows[index + 1] && rows[index + 1].depth > row.depth ? { select: rows[index + 1].key } : undefined) : { toggle: row.key }
    case 'ArrowLeft': {
      if (row.kind !== 'file' && row.expanded) {
        return { toggle: row.key }
      }
      for (let i = index - 1; i >= 0; i--) {
        if (rows[i].depth < row.depth) {
          return { select: rows[i].key }
        }
      }
      return undefined
    }
  }
}

/** Shows a date as the time since it, in the largest whole unit: `5m`, `3h`, `2d`. */
export function age(at: number | undefined, now = Date.now()): string {
  if (at === undefined) {
    return ''
  }
  const minutes = Math.max(0, Math.round((now - at) / 60_000))
  if (minutes < 60) {
    return `${minutes}m`
  }
  const hours = Math.round(minutes / 60)
  return hours < 48 ? `${hours}h` : `${Math.round(hours / 24)}d`
}
