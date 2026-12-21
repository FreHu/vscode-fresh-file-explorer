// Bundled into the Orca panel too: no `vscode` import.
import { Marked, type Tokens } from "marked";
import { escapeHtml } from "./templateHelpers";

/**
 * Says what a link in a message becomes: `text` shows its text with the URL on hover, `open` makes
 * http(s) and mailto links clickable (other schemes still show as text).
 */
export type CommitLinks = "text" | "open";

const OPENABLE = /^(https?:|mailto:)/i;

/**
 * Builds a renderer for commit messages, which come from anyone who can push: raw HTML shows as
 * text, and images as their alt text, so hovering a commit never loads a remote file.
 */
function renderer(links: CommitLinks): Marked {
  return new Marked({
    gfm: true,
    breaks: false,
    renderer: {
      html: ({ text }: Tokens.HTML | Tokens.Tag) => escapeHtml(text),
      link({ tokens, href }: Tokens.Link) {
        const text = this.parser.parseInline(tokens);
        return links === "open" && OPENABLE.test(href)
          ? `<a href="${escapeHtml(href)}">${text}</a>`
          : `<span class="link" title="${escapeHtml(href)}">${text}</span>`;
      },
      image: ({ text }: Tokens.Image) => escapeHtml(text),
    },
  });
}

const renderers: Record<CommitLinks, Marked> = { text: renderer("text"), open: renderer("open") };

const TRAILER = /^[A-Za-z][\w-]*: \S/;

/**
 * Keeps the line breaks of a closing trailer block (`Co-authored-by: …`, `Fixes #42` beside one):
 * markdown would join its lines into one, where the body's hard-wrapped paragraphs should join.
 */
function keepTrailerLines(body: string): string {
  const start = body.lastIndexOf("\n\n") + 1;
  const last = body.slice(start).replace(/^\n/, "");
  const lines = last.split("\n");
  if (lines.length < 2 || !lines.some(line => TRAILER.test(line))) { return body; }
  return body.slice(0, start) + (start > 0 ? "\n" : "") + lines.join("  \n");
}

/** Renders a commit message as HTML: the subject inline, the body as GitHub-flavoured markdown. */
export function commitMessageHtml(message: string, links: CommitLinks = "text"): { subject: string; body: string } {
  const marked = renderers[links];
  const newline = message.indexOf("\n");
  const subject = newline === -1 ? message : message.slice(0, newline);
  const body = newline === -1 ? "" : message.slice(newline + 1).trim();
  return {
    subject: marked.parseInline(subject, { async: false }),
    body: body ? marked.parse(keepTrailerLines(body), { async: false }) : "",
  };
}

/**
 * Builds a commit tooltip as one HTML block for a VS Code `MarkdownString` with `supportHtml`:
 * the plain `header` lines, then the message rendered. Every newline becomes `&#10;`, so a blank
 * line in a code block can't end the HTML block and send the rest back through markdown.
 */
export function commitTooltipHtml(header: string, message: string | undefined): string {
  const parts = [`<p>${escapeHtml(header).replace(/\n/g, "<br>")}</p>`];
  if (message) {
    const { subject, body } = commitMessageHtml(message, "open");
    parts.push(`<p><strong>${subject}</strong></p>`, body);
  }
  return `<div>${parts.join("").replace(/\n/g, "&#10;")}</div>`;
}
