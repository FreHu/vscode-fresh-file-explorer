// Orca refuses a worker answer over 1 MiB (or with too many objects), and a Fresh list over months,
// a long file history or a large file's diff goes past it. So those answers travel as JSON text in
// parts: the worker serializes once and holds the rest, the page asks for each part and joins them.

/** An answer as the worker sends it: the first part of its JSON text, and how to fetch the rest. */
export interface PagedText {
  text: string
  more?: { id: string; parts: number }
}

/** Holds how many characters a part carries: at most 3 bytes each in UTF-8, so a part stays under Orca's 1 MiB. */
export const PART_CHARS = 300_000

/** Holds how long the worker keeps the parts of an answer nobody has finished fetching. */
export const HOLD_MS = 120_000

/** Cuts text into parts of at most `size` characters, never between the two halves of a surrogate pair. */
export function splitText(text: string, size = PART_CHARS): string[] {
  const parts: string[] = []
  for (let at = 0; at < text.length;) {
    let end = Math.min(at + size, text.length)
    const last = text.charCodeAt(end - 1)
    // Ending on the first half of a pair: stop before it, or take the pair whole when that would leave the part empty.
    if (end < text.length && last >= 0xd800 && last <= 0xdbff) end = end - 1 > at ? end - 1 : end + 1
    parts.push(text.slice(at, end))
    at = end
  }
  return parts.length ? parts : ['']
}

/** Keeps the worker's answers that need more than one part, until the page has fetched them. */
export class AnswerPages {
  private readonly held = new Map<string, { parts: string[]; fetched: number; at: number }>()
  private next = 0

  constructor(private readonly size = PART_CHARS, private readonly now: () => number = Date.now) {}

  /** Serializes `value` and returns its first part; the rest waits under an id for `part`. */
  page(value: unknown): PagedText {
    this.sweep()
    const parts = splitText(JSON.stringify(value), this.size)
    if (parts.length === 1) return { text: parts[0] }
    const id = `a${++this.next}`
    this.held.set(id, { parts, fetched: 1, at: this.now() })
    return { text: parts[0], more: { id, parts: parts.length } }
  }

  /** Returns one later part; the answer is let go once its last part is fetched. */
  part(id: string, index: number): string {
    const entry = this.held.get(id)
    if (!entry || index < 1 || index >= entry.parts.length) {
      throw Object.assign(new Error(`No part ${index} of answer ${id}: it was fetched or expired; load again.`), { code: 'not_found' })
    }
    entry.fetched++
    if (entry.fetched >= entry.parts.length) this.held.delete(id)
    return entry.parts[index]
  }

  /** Drops answers held longer than {@link HOLD_MS}, such as one a closed page never finished. */
  private sweep(): void {
    for (const [id, entry] of this.held) {
      if (this.now() - entry.at > HOLD_MS) this.held.delete(id)
    }
  }

  /** Counts the answers held, for tests. */
  get size_(): number {
    return this.held.size
  }
}

/** Joins a paged answer back into its value, fetching every later part in order. */
export async function readPaged<T>(first: PagedText, part: (id: string, index: number) => Promise<{ text: string }>): Promise<T> {
  if (!first.more) return JSON.parse(first.text) as T
  const texts = [first.text]
  for (let index = 1; index < first.more.parts; index++) {
    texts.push((await part(first.more.id, index)).text)
  }
  return JSON.parse(texts.join('')) as T
}
