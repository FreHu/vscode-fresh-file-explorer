// How the history page shows a commit's author and date; webview-safe (no DOM, no vscode).

/** Drops the `<email>` git's `%an <%ae>` style adds, keeping the name. */
export function authorName(author: string): string {
  return author.replace(/\s*<[^>]*>\s*$/, "") || author;
}

/** True when the commits have more than one author, so naming each one tells the reader something. */
export function hasSeveralAuthors(authors: readonly string[]): boolean {
  return new Set(authors.map(authorName)).size > 1;
}

/** Formats a date as `YYYY-MM-DD HH:mm` in local time: a solo project commits many times a day. */
export function formatCommitDateTime(iso: string): string {
  const date = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
