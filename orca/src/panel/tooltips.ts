// The rows' tooltips, in the extension's words: its own formatters, fed from the panel's rows.
import type { FileRow } from 'orca'
import { formatCommitTooltip, formatFileTooltip } from '../../../src/utils/formatUtils'
import { asCommitHash, DEFAULT_DESCRIPTION_FORMAT, type CommitAuthor, type CommitMessage } from '../../../src/types'

/** Names a commit across repos, as the messages cache keys it. */
export function messageKey(repo: string, commit: string): string {
  return `${repo}\u0000${commit}`
}

/**
 * Describes a commit group as the extension's commit headers do: hash, author, date, file count and
 * the whole message once `fullMessage` has loaded (the subject until then).
 */
export function commitTooltip(row: FileRow, fileCount: number, fullMessage: string | undefined): string {
  return formatCommitTooltip({
    hash: row.commit ?? '',
    author: row.author,
    date: new Date(row.date ?? 0),
    fileCount,
    message: fullMessage ?? row.message,
  })
}

/** Describes a file row: its path (the row shows only the name), then the extension's file tooltip. */
export function fileTooltip(row: FileRow): string {
  // The extension's file rows show the subject; the whole message is on the commit's own row.
  const subject = row.message?.split('\n')[0]
  const details = formatFileTooltip({
    status: row.status,
    ...(row.date !== undefined ? { date: new Date(row.date) } : {}),
    ...(row.author ? { author: row.author as CommitAuthor } : {}),
    ...(row.commit ? { commitHash: asCommitHash(row.commit) } : {}),
    ...(subject ? { commitMessage: subject as CommitMessage } : {}),
  }, { ...DEFAULT_DESCRIPTION_FORMAT, showLineChanges: false })
  return details ? `${row.path}\n${details}` : row.path
}
