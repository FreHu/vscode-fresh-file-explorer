import { Marked, type Tokens } from 'marked'

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, c => ESCAPES[c] ?? c)
}

// Commit messages come from anyone who can push: raw HTML shows as text, links and images as
// their text only. A link would need Orca's shell capability to open from the panel's frame.
const marked = new Marked({
  gfm: true,
  breaks: false,
  renderer: {
    html: ({ text }: Tokens.HTML | Tokens.Tag) => escapeHtml(text),
    link({ tokens, href }: Tokens.Link) {
      return `<span class="link" title="${escapeHtml(href)}">${this.parser.parseInline(tokens)}</span>`
    },
    image: ({ text }: Tokens.Image) => escapeHtml(text),
  },
})

/** Renders a commit message as HTML: the subject on its own, the body as GitHub-flavoured markdown. */
export function commitMessageHtml(message: string): { subject: string; body: string } {
  const newline = message.indexOf('\n')
  const subject = newline === -1 ? message : message.slice(0, newline)
  const body = newline === -1 ? '' : message.slice(newline + 1).trim()
  return {
    subject: marked.parseInline(subject, { async: false }),
    body: body ? marked.parse(body, { async: false }) : '',
  }
}
