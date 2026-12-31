// What the Compare fields' dropdown offers: recent commits on HEAD and the workspace's branches and
// tags, narrowed by what was typed. A comparison can run in every repo, so a branch is listed once
// with how many repos have it.
import type { RepoRefs } from 'orca'
import { searchTerms } from './search'

export interface CommitChoice {
  kind: 'commit'
  /** Short hash: what picking the row puts in the field. */
  value: string
  hash: string
  /** N in `HEAD~N`, offered as the moving alternative to the hash. */
  back: number
  subject: string
  /** Tags on the commit, e.g. the release it is. */
  tags: string[]
  author: string
  date: number
  /** The commit's repo, when the workspace has several. */
  repo?: string
}

export interface RefChoice {
  kind: 'ref'
  value: string
  tag: boolean
  /** Newest commit date among the repos that have this ref. */
  date: number
  /** How many repos have it, when not all of them do. */
  inRepos?: number
  /** N in `HEAD~N` for a tag on HEAD's line, in a workspace of one repo. */
  back?: number
}

export type Choice = CommitChoice | RefChoice

/** Holds how many commits show before anything is typed, so branches stay in view below them. */
export const UNFILTERED_COMMITS = 15

/** Lists the choices that hold every typed word; `limit` caps each section. */
export function refChoices(repos: readonly RepoRefs[], text: string, limit = 50): { commits: CommitChoice[]; refs: RefChoice[] } {
  const terms = searchTerms(text)
  const holds = (...fields: string[]) => {
    const haystack = fields.join('\n').toLowerCase()
    return terms.every(t => haystack.includes(t))
  }
  const several = repos.length > 1

  const commits: CommitChoice[] = []
  // Worktrees of one repository list the same commits: the first one's row stands for all.
  const listed = new Set<string>()
  for (const r of repos) {
    for (const c of r.commits) {
      if (listed.has(c.hash)) continue
      if (holds(c.subject, c.hash, c.author, `HEAD~${c.back}`, ...c.tags)) {
        listed.add(c.hash)
        commits.push({ kind: 'commit', value: c.hash.slice(0, 12), hash: c.hash, back: c.back, subject: c.subject, author: c.author, date: c.date, tags: c.tags, ...(several ? { repo: r.repo } : {}) })
      }
    }
  }
  // Several repos' commits are merged by date, so the limit cuts off the oldest, not the last repos.
  if (several) commits.sort((a, b) => b.date - a.date)

  const byName = new Map<string, RefChoice & { count: number }>()
  for (const r of repos) {
    for (const ref of r.refs) {
      const seen = byName.get(ref.name)
      if (seen) {
        seen.count++
        seen.date = Math.max(seen.date, ref.date)
      } else if (holds(ref.name)) {
        byName.set(ref.name, { kind: 'ref', value: ref.name, tag: ref.tag, date: ref.date, count: 1, ...(!several && ref.back !== undefined ? { back: ref.back } : {}) })
      }
    }
  }
  const refs = [...byName.values()]
    .sort((a, b) => b.date - a.date)
    .slice(0, limit)
    .map(({ count, ...ref }): RefChoice => (several && count < repos.length ? { ...ref, inRepos: count } : ref))

  return { commits: commits.slice(0, terms.length ? limit : Math.min(limit, UNFILTERED_COMMITS)), refs }
}
