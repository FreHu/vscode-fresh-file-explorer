// The Compare tab's list of comparisons, as plain data: what's saved, and each one's tree. Every
// key in a comparison's tree carries the comparison's id, so the same file in two comparisons is
// two rows, and a row says which comparison it belongs to.
import type { MissingRef, RepoFiles } from 'orca'
import type { FileNesting } from '../../../src/fresh-files/fileNesting'
import type { GroupingMode } from '../../../src/fresh-files/groupingMode'
import { plural } from '../../../src/utils/plural'
import { buildTree, type TreeNode } from './rows'

export interface Comparison {
  id: string
  /** Empty means HEAD: the checked-out commit plus pending changes. */
  source: string
  target: string
  /** Names what a one-commit comparison shows: the commit's subject. Changing the refs drops it. */
  label?: string
  /** Path of the one repo it runs in; unset, it runs in every repo that has both refs. */
  repo?: string
}

/** Holds what a comparison's files are: still loading, failed, or loaded. */
export type ComparisonLoad = { state: 'idle' } | { state: 'loading' } | { state: 'done'; repos: RepoFiles[]; missing?: MissingRef[]; same?: string[] } | { state: 'failed'; message: string }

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
 * its first parent, named by its subject and tied to its repo when the recent commits list it. A
 * prefix that fits several commits names none of them.
 */
export function commitComparison(picked: string, commits: readonly { hash: string; subject: string; repo?: string }[]): Omit<Comparison, 'id'> {
  const ref = picked.trim()
  const fits = ref.length >= 4 ? commits.filter(c => c.hash.startsWith(ref.toLowerCase())) : []
  const known = fits.every(c => c.hash === fits[0].hash) ? fits[0] : undefined
  return { source: ref, target: `${ref}^`, ...(known ? { label: known.subject } : {}), ...(known?.repo ? { repo: known.repo } : {}) }
}

/**
 * Finds the repo a comparison someone just typed belongs to: the only one that has its refs, when
 * others don't. Undefined when it runs in several, or in all there are.
 */
export function onlyRepoOf(answer: { repos: readonly RepoFiles[]; missing?: readonly MissingRef[] }): string | undefined {
  return answer.repos.length === 1 && !answer.repos[0].error && answer.missing?.length ? answer.repos[0].repo : undefined
}

/** Lists the names given, or counts them past three. */
function named(repos: readonly string[], noun: string): string {
  return repos.length > 3 ? plural(repos.length, noun) : repos.map(r => r || '(root)').join(', ')
}

/**
 * Words what a comparison leaves out: `problem` when no repo has its refs, `note` when only some
 * do or worktrees repeat each other. `detail` lists every repo left out.
 */
export function leftOut({ repos, missing = [], same = [] }: { repos: readonly RepoFiles[]; missing?: readonly MissingRef[]; same?: readonly string[] }): { problem?: string; note?: string; detail?: string } {
  if (missing.length && !repos.length) {
    const refs = [...new Set(missing.map(m => m.ref))].map(r => `“${r}”`).join(' or ')
    return { problem: missing.length === 1 ? `${missing[0].repo || 'This repo'} has no ${refs}.` : `No repo here has ${refs}.` }
  }
  const notes: string[] = []
  if (missing.length) notes.push(repos.length === 1 ? `Only in ${repos[0].repo || '(root)'}` : `Not in ${named(missing.map(m => m.repo), 'other repo')}`)
  if (same.length) notes.push(`Same in ${named(same, 'other worktree')}`)
  if (!notes.length) return {}
  const detail = [...missing.map(m => `${m.repo || '(root)'} has no ${m.ref}`), ...same.map(r => `${r || '(root)'} is a worktree with the same commits`)]
  return { note: notes.join(' · '), detail: detail.join('\n') }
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
        .map(({ id, source, target, label, repo }) => ({
          id, source, target,
          ...(typeof label === 'string' && label ? { label } : {}),
          ...(typeof repo === 'string' && repo ? { repo } : {}),
        }))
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
