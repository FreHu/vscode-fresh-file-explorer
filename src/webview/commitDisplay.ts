// How the history page shows a commit's author; webview-safe (no DOM, no vscode).

/** Drops the `<email>` git's `%an <%ae>` style adds, keeping the name. */
export function authorName(author: string): string {
  return author.replace(/\s*<[^>]*>\s*$/, "") || author;
}
