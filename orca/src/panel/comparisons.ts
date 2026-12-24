// The Compare tab's list of comparisons, as plain data: what's saved, and each one's tree. Every
// key in a comparison's tree carries the comparison's id, so the same file in two comparisons is
// two rows, and a row says which comparison it belongs to.
import type { RepoFiles } from 'orca'
import type { FileNesting } from '../../../src/fresh-files/fileNesting'
import type { GroupingMode } from '../../../src/fresh-files/groupingMode'
import { buildTree, type TreeNode } from './rows'

export interface Comparison {
  id: string
  /** Empty means HEAD: the checked-out commit plus pending changes. */
  source: string
  target: string
  /** Names what a one-commit comparison shows: the commit's subject. Changing the refs drops it. */
  label?: string
}

/** Holds what a comparison's files are: still loading, failed, or loaded. */
export type ComparisonLoad = { state: 'idle' } | { state: 'loading' } | { state: 'done'; repos: RepoFiles[] } | { state: 'failed'; message: string }

const SCOPE = '\u0001'

/** Puts a comparison's id in front of a key from its tree. */
export function scopedKey(id: string, key: string): string {
  return `${id}${SCOPE}${key}`
}

/** Splits a key into its comparison's id and the key inside that comparison's tree. */
export function splitScope(key: string): { id?: string; key: string } {
  const at = key.indexOf(SCOPE)
  return at < 0 ? { key } : { id: key.slice(0, at), key: key.slice(at + 1) }
}

function scopeTree(nodes: readonly TreeNode[], id: string): TreeNode[] {
  return nodes.map(node => ({ ...node, key: scopedKey(id, node.key), children: scopeTree(node.children, id) }))
}

/**
 * Turns what was picked or typed for Add commit into that commit's own change: the commit against
 * its first parent, named by its subject when the recent commits list it.
 */
export function commitComparison(picked: string, commits: readonly { hash: string; subject: string }[]): Omit<Comparison, 'id'> {
  const ref = picked.trim()
  const known = ref.length >= 4 ? commits.find(c => c.hash.startsWith(ref.toLowerCase())) : undefined
  return { source: ref, target: `${ref}^`, ...(known ? { label: known.subject } : {}) }
}

/** Makes a short id that no comparison in `taken` has. */
export function newComparisonId(taken: readonly Comparison[], random: () => number = Math.random): string {
  for (;;) {
    const id = random().toString(36).slice(2, 8)
    if (id && !taken.some(c => c.id === id)) return id
  }
}

/** Names the storage key of a workspace's comparisons, by its folder. */
export function comparisonsKey(root: string): string {
  return `ffe.comparisons:${root}`
}

/**
 * Reads the saved list. A workspace with none (or one unreadable) starts from the comparison an
 * earlier version saved as two fields, after "what this branch adds" (`HEAD ⇄ base`) when the
 * workspace is on a branch forked from `base`.
 */
export function readComparisons(saved: string | null, legacy: { source: string; target: string }, base?: string): Comparison[] {
  try {
    const list: unknown = saved ? JSON.parse(saved) : null
    if (Array.isArray(list)) {
      const valid = list
        .filter((c): c is Comparison =>
          typeof c?.id === 'string' && c.id !== '' && typeof c.source === 'string' && typeof c.target === 'string' && c.target !== '')
        .map(({ id, source, target, label }) => ({ id, source, target, ...(typeof label === 'string' && label ? { label } : {}) }))
      if (valid.length) return valid
    }
  } catch {
    // Falls through to the legacy pair.
  }
  const rolling: Comparison = { id: 'main', source: legacy.source, target: legacy.target || 'HEAD~10' }
  const branch: Comparison | undefined = base ? { id: 'branch', source: '', target: base } : undefined
  return branch && !(rolling.source === '' && rolling.target === base) ? [branch, rolling] : [rolling]
}

/** Builds one comparison's tree, every key carrying the comparison's id; empty until it has loaded. */
export function comparisonTree(id: string, load: ComparisonLoad | undefined, mode: GroupingMode, nesting?: FileNesting): TreeNode[] {
  return load?.state === 'done' ? scopeTree(buildTree(load.repos, mode, nesting), id) : []
}
