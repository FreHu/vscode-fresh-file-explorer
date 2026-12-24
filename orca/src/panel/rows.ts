// The panel's tree as plain data: which rows exist, which are visible given the collapsed folders,
// and where the arrow keys move. The Svelte components only draw what this returns.
import type { FileRow, RepoFiles } from 'orca'
import type { FileNesting } from '../../../src/fresh-files/fileNesting'
import type { GroupingMode } from '../../../src/fresh-files/groupingMode'
import { getMoonPhase, MOON_PHASE_ORDER } from '../../../src/fresh-files/moonPhase'
import { computeHeatmapBucket } from '../../../src/heatmap/heatmapUtils'

/** Names the icon of a group row: who, which commit, uncommitted, or a moon phase (its emoji is in the label). */
export type GroupIcon = 'author' | 'commit' | 'pending' | 'moon'

export type TreeNode =
  | { kind: 'repo'; key: string; label: string; error?: string; count: number; children: TreeNode[] }
  | { kind: 'folder'; key: string; label: string; count: number; children: TreeNode[] }
  | { kind: 'group'; key: string; label: string; icon: GroupIcon; description?: string; count: number; commit?: FileRow; children: TreeNode[] }
  /** A file's children are the files nested under it; most have none. */
  | { kind: 'file'; key: string; row: FileRow; showFolder: boolean; children: TreeNode[] }

export type VisibleRow =
  | { kind: 'repo' | 'folder'; key: string; depth: number; label: string; count: number; expanded: boolean; error?: string }
  | { kind: 'group'; key: string; depth: number; label: string; icon: GroupIcon; description?: string; count: number; commit?: FileRow; expanded: boolean }
  /** `expanded` is there only on a file with others nested under it. */
  | { kind: 'file'; key: string; depth: number; row: FileRow; showFolder: boolean; expanded?: boolean }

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

function fileNode(row: FileRow, showFolder: boolean, children: TreeNode[] = []): TreeNode {
  return { kind: 'file', key: `f:${row.key}`, row, showFolder, children }
}

/**
 * Lists files newest first, with related files nested; a file goes by the newest one in its nest.
 * `showFolder` is for a list without folder rows; a nested file is in its parent's folder, so it never shows it.
 */
function fileNodes(rows: readonly FileRow[], showFolder: boolean, nesting: FileNesting | undefined): TreeNode[] {
  const sorted = [...rows].sort(byRecency)
  const nests = nesting?.nestAcrossFolders(sorted, r => `${r.repo}/${r.path}`, [], true) ?? sorted.map(file => ({ file, nested: [] }))
  return nests.map(({ file, nested }) => fileNode(file, showFolder, nested.map(n => fileNode(n, false))))
}

/** Lists a folder's subfolders, newest first, then its files; a chain of lone subfolders becomes one `a/b` node. */
function folderNodes(folder: Folder, repo: string, prefix: string, nesting: FileNesting | undefined): TreeNode[] {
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
      return { kind: 'folder', key: `d:${repo}\u0000${folderPath}`, label, count: node.count, children: folderNodes(node, repo, folderPath, nesting) }
    })
  return [...folders, ...fileNodes(folder.files, false, nesting)]
}

const PENDING_GROUP = 'Pending changes'

/** Says which group a file belongs to; uncommitted files share one group in every mode, as in the extension. */
function groupOf(row: FileRow, mode: GroupingMode): { key: string; label: string; icon: GroupIcon; description?: string } {
  if (row.pending || !row.commit) {
    return { key: PENDING_GROUP, label: PENDING_GROUP, icon: 'pending' }
  }
  switch (mode) {
    case 'Author':
      return { key: row.author ?? '(unknown)', label: row.author ?? '(unknown)', icon: 'author' }
    case 'Moon Phase': {
      const phase = getMoonPhase(new Date(row.date ?? 0))
      return { key: phase.name, label: `${phase.emoji} ${phase.name}`, icon: 'moon' }
    }
    case 'Commit Hash':
    case 'File Structure':
    case 'Flat List': {
      // The subject is what people recognize; the hash goes beside it, as in the extension's headers.
      const subject = row.message?.split('\n')[0].trim()
      return { key: row.commit, label: subject || row.commit.slice(0, 8), icon: 'commit', description: subject ? row.commit.slice(0, 8) : undefined }
    }
  }
}

/**
 * Groups a repo's files as the mode asks: by folder, flat, or under one node per author, commit or
 * moon phase. Pending changes come first; moon phases follow the lunar cycle; other groups put the
 * most recently changed first. Every mode but the flat list nests related files.
 */
function repoNodes(r: RepoFiles, mode: GroupingMode, nesting: FileNesting | undefined): TreeNode[] {
  if (mode === 'File Structure') {
    return folderNodes(folderTree(r.files), r.repo, '', nesting)
  }
  if (mode === 'Flat List') {
    return fileNodes(r.files, true, undefined)
  }
  const groups = new Map<string, { info: ReturnType<typeof groupOf>; rows: FileRow[]; newest: number }>()
  // Grouped by commit, a file is under every commit that changed it; elsewhere, in one place.
  const files = mode === 'Commit Hash' && r.commitRows ? [...r.files.filter(f => f.pending), ...r.commitRows] : r.files
  for (const row of files) {
    const info = groupOf(row, mode)
    const group = groups.get(info.key) ?? { info, rows: [], newest: 0 }
    group.rows.push(row)
    group.newest = Math.max(group.newest, row.date ?? 0)
    groups.set(info.key, group)
  }
  const rank = (key: string) => (key === PENDING_GROUP ? -1 : mode === 'Moon Phase' ? MOON_PHASE_ORDER.indexOf(key as never) : 0)
  return [...groups.values()]
    .sort((a, b) => rank(a.info.key) - rank(b.info.key) || b.newest - a.newest)
    .map(({ info, rows }): TreeNode => ({
      kind: 'group',
      key: `g:${r.repo}\u0000${mode}\u0000${info.key}`,
      label: info.label,
      icon: info.icon,
      description: info.description,
      count: rows.length,
      // A commit's group keeps one of its rows: the commit's tooltip reads its hash, author and date.
      ...(info.icon === 'commit' ? { commit: rows[0] } : {}),
      children: fileNodes(rows, true, nesting),
    }))
}

/** Builds one node per repo, or the repo's groups alone when the workspace is one repo. Repos with nothing to show are left out. */
export function buildTree(repos: readonly RepoFiles[], mode: GroupingMode = 'File Structure', nesting?: FileNesting): TreeNode[] {
  if (repos.length === 1 && !repos[0].error) {
    return repoNodes(repos[0], mode, nesting)
  }
  return repos
    .filter(r => r.files.length > 0 || r.error)
    .map((r): TreeNode => ({
      kind: 'repo',
      key: `r:${r.repo}`,
      label: r.repo || '(root)',
      error: r.error,
      count: r.files.length,
      children: repoNodes(r, mode, nesting),
    }))
}

/** Flattens the tree into the rows on screen: everything not below a collapsed node. */
export function visibleRows(nodes: readonly TreeNode[], collapsed: ReadonlySet<string>, depth = 0, out: VisibleRow[] = []): VisibleRow[] {
  for (const node of nodes) {
    const expanded = !collapsed.has(node.key)
    if (node.kind === 'file') {
      out.push({ kind: 'file', key: node.key, depth, row: node.row, showFolder: node.showFolder, ...(node.children.length ? { expanded } : {}) })
    } else if (node.kind === 'group') {
      out.push({ kind: 'group', key: node.key, depth, label: node.label, icon: node.icon, description: node.description, count: node.count, expanded, ...(node.commit ? { commit: node.commit } : {}) })
    } else {
      out.push({ kind: node.kind, key: node.key, depth, label: node.label, count: node.count, expanded, error: node.kind === 'repo' ? node.error : undefined })
    }
    if (expanded) {
      visibleRows(node.children, collapsed, depth + 1, out)
    }
  }
  return out
}

/** Every row's height in pixels; FileTree.svelte draws only the rows on screen and places them by it. */
export const ROW_HEIGHT = 22

/**
 * Says which rows to draw, as a slice: the ones on screen and some around them, so a fast scroll
 * shows no gap. `treeTop` is where the tree starts, relative to the top of the screen.
 */
export function rowsInView(treeTop: number, screenHeight: number, count: number, around = 30): { start: number; end: number } {
  const start = Math.min(count, Math.max(0, Math.floor(-treeTop / ROW_HEIGHT) - around))
  return { start, end: Math.max(start, Math.min(count, Math.ceil((screenHeight - treeTop) / ROW_HEIGHT) + around)) }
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
      if (row.expanded === undefined) {
        return undefined
      }
      return row.expanded ? (rows[index + 1] && rows[index + 1].depth > row.depth ? { select: rows[index + 1].key } : undefined) : { toggle: row.key }
    case 'ArrowLeft': {
      if (row.expanded) {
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

/**
 * Says which of the heatmap's age colours (1 freshest … 7) a file gets, scaled over `windowDays`
 * with the extension's own curve. Undefined when the file has no date or the window is empty.
 */
export function heatLevel(date: number | undefined, windowDays: number, now = Date.now()): number | undefined {
  if (date === undefined || !(windowDays > 0)) {
    return undefined
  }
  return computeHeatmapBucket(new Date(date), windowDays, now) + 1
}

/** Spans the heatmap from now back to the oldest dated file, for a list with no time window of its own. */
export function spanDays(repos: readonly RepoFiles[], now = Date.now()): number {
  const oldest = Math.min(...repos.flatMap(r => r.files.map(f => f.date ?? now)))
  return Number.isFinite(oldest) ? Math.max(0, (now - oldest) / 86_400_000) : 0
}
