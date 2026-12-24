// The compact form Fresh and Compare answers travel in. A file row repeats its commit's message,
// author and date, and carries a key and repo it can rebuild; over months of a large workspace
// that was half the answer. Here each commit goes once per repo and rows point at it by index.
import type { FileRow, RepoFiles } from 'orca'

/** One commit that files of the repo last changed in. */
export interface WireCommit {
  hash: string
  message?: string
  author?: string
  date?: number
}

/** A file row without what the repo and its commit already say. */
export interface WireRow {
  path: string
  status: string
  pending?: true
  /** Index into the repo's `commitTable`. */
  commit?: number
  /** Set only when it differs from the commit's date (a pending file's mtime, say). */
  date?: number
  /** Only on a row without a commit; a committed row takes its commit's. */
  author?: string
  message?: string
  oldPath?: string
}

/** A `commitRows` row: its path by index into `files` where the file is listed there. */
export interface WireCommitRow {
  file: number | string
  status: string
  commit: number
  oldPath?: string
  superseded?: true
}

export type WireRepoFiles = Omit<RepoFiles, 'files' | 'commitRows'> & { files: WireRow[]; commitRows?: WireCommitRow[]; commitTable: WireCommit[] }

/** Packs a repo's rows: each commit once, rows by index, no key or repo. */
export function packRepoFiles(repo: RepoFiles): WireRepoFiles {
  const { files, commitRows, ...rest } = repo
  const commitTable: WireCommit[] = []
  const indexOf = new Map<string, number>()
  const commitIndex = (f: FileRow & { commit: string }): number => {
    let commit = indexOf.get(f.commit)
    if (commit === undefined) {
      commit = commitTable.length
      indexOf.set(f.commit, commit)
      commitTable.push({ hash: f.commit, message: f.message, author: f.author, date: f.date })
    }
    return commit
  }
  const hasCommit = (f: FileRow): f is FileRow & { commit: string } => Boolean(f.commit)
  const rows = files.map((f): WireRow => {
    const commit = hasCommit(f) ? commitIndex(f) : undefined
    const shared = commit === undefined ? undefined : commitTable[commit]
    return {
      path: f.path,
      status: f.status,
      ...(f.pending ? { pending: true as const } : {}),
      ...(commit !== undefined ? { commit } : {}),
      ...(f.date !== undefined && f.date !== shared?.date ? { date: f.date } : {}),
      ...(!shared && f.author !== undefined ? { author: f.author } : {}),
      ...(!shared && f.message !== undefined ? { message: f.message } : {}),
      ...(f.oldPath ? { oldPath: f.oldPath } : {}),
    }
  })
  const fileIndex = new Map(files.map((f, i) => [f.path, i]))
  const packedCommitRows = commitRows?.filter(hasCommit).map((f): WireCommitRow => ({
    file: fileIndex.get(f.path) ?? f.path,
    status: f.status,
    commit: commitIndex(f),
    ...(f.oldPath ? { oldPath: f.oldPath } : {}),
    ...(f.superseded ? { superseded: true as const } : {}),
  }))
  return { ...rest, files: rows, ...(packedCommitRows ? { commitRows: packedCommitRows } : {}), commitTable }
}

/**
 * Rebuilds a repo's full rows from the packed form. A repo that comes whole (a saved answer from
 * before the packing) passes through unchanged.
 */
export function unpackRepoFiles(repo: WireRepoFiles | RepoFiles): RepoFiles {
  if (!('commitTable' in repo)) return repo
  const { files, commitRows, commitTable, ...rest } = repo
  return {
    ...rest,
    ...(commitRows ? {
      commitRows: commitRows.map(({ file, commit, ...row }): FileRow => {
        const { hash, ...shared } = commitTable[commit]
        const path = typeof file === 'number' ? files[file].path : file
        return { key: `${rest.repo}\u0000${path}\u0000${hash}`, repo: rest.repo, path, pending: false, ...shared, commit: hash, ...row }
      }),
    } : {}),
    files: files.map((row): FileRow => {
      const shared = row.commit === undefined ? undefined : commitTable[row.commit]
      const date = row.date ?? shared?.date
      const author = shared ? shared.author : row.author
      const message = shared ? shared.message : row.message
      return {
        key: `${rest.repo}\u0000${row.path}`,
        repo: rest.repo,
        path: row.path,
        status: row.status,
        pending: row.pending === true,
        ...(date !== undefined ? { date } : {}),
        ...(author !== undefined ? { author } : {}),
        ...(message !== undefined ? { message } : {}),
        ...(shared ? { commit: shared.hash } : {}),
        ...(row.oldPath ? { oldPath: row.oldPath } : {}),
      }
    }),
  }
}
