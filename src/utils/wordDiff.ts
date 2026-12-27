// Compares changed lines: which removed line became which added one, and which words differ.

/** Marks [start, end) of a line's text. */
export interface Span {
  start: number;
  end: number;
}

/** The largest table `align` fills; past it (a minified line, a rewritten file) it isn't worth the wait. */
const MAX_CELLS = 250_000;

/** Two lines sharing less than this part of the longer one's text are different lines, not one that was edited. */
const SAME_LINE = 0.5;

/** Added for an equal indent: enough to choose between lines equally alike, not to outweigh a word. */
const SAME_INDENT = 0.01;

/**
 * Matches items of two lists in order, for the highest total `score` (0: never match). Returns the
 * matched index pairs, or undefined when the lists are too long to compare.
 */
function align(n: number, m: number, score: (i: number, j: number) => number): [number, number][] | undefined {
  if (n * m > MAX_CELLS) { return undefined; }
  const width = m + 1;
  // best[i, j]: the highest total for the items from i and j on.
  const best = new Float64Array((n + 1) * width);
  const scores = new Float64Array(n * m);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      const s = (scores[i * m + j] = score(i, j));
      const skip = Math.max(best[(i + 1) * width + j], best[i * width + j + 1]);
      best[i * width + j] = s > 0 ? Math.max(skip, s + best[(i + 1) * width + j + 1]) : skip;
    }
  }
  const pairs: [number, number][] = [];
  for (let i = 0, j = 0; i < n && j < m; ) {
    const here = best[i * width + j];
    const s = scores[i * m + j];
    if (s > 0 && here === s + best[(i + 1) * width + j + 1]) { pairs.push([i++, j++]); }
    else if (here === best[(i + 1) * width + j]) { i++; }
    else { j++; }
  }
  return pairs;
}

/** Splits a line into words, runs of whitespace and single symbols. */
function tokens(line: string): string[] {
  return line.match(/[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu) ?? [];
}

/** Counts a line's tokens other than whitespace, and the characters they hold. */
function countTokens(line: string): { counts: Map<string, number>; length: number; indent: string } {
  const counts = new Map<string, number>();
  let length = 0;
  for (const token of tokens(line)) {
    if (!token.trim()) { continue; }
    counts.set(token, (counts.get(token) ?? 0) + 1);
    length += token.length;
  }
  return { counts, length, indent: /^\s*/.exec(line)![0] };
}

/**
 * Pairs the removed lines of one change with the added lines they became, in order. Lines with too
 * little in common stay unpaired.
 */
export function pairLines(removed: readonly string[], added: readonly string[]): [number, number][] {
  const old = removed.map(countTokens);
  const now = added.map(countTokens);
  const likeness = (i: number, j: number): number => {
    // Against the longer line, so swapping a word costs no more than dropping it.
    const longer = Math.max(old[i].length, now[j].length);
    // Lines this different in length can't share enough: skip counting.
    if (longer === 0 || Math.min(old[i].length, now[j].length) / longer < SAME_LINE) { return 0; }
    let shared = 0;
    for (const [token, count] of old[i].counts) { shared += token.length * Math.min(count, now[j].counts.get(token) ?? 0); }
    const part = shared / longer;
    return part < SAME_LINE ? 0 : old[i].indent === now[j].indent ? part + SAME_INDENT : part;
  };
  return align(old.length, now.length, likeness)
    ?? old.slice(0, now.length).flatMap((_, i): [number, number][] => (likeness(i, i) > 0 ? [[i, i]] : []));
}

/** Finds the words that differ between two versions of a line, as spans of each one's text. */
export function changedWords(oldLine: string, newLine: string): { old: Span[]; new: Span[] } {
  const old = tokens(oldLine);
  const now = tokens(newLine);
  let head = 0;
  while (head < old.length && head < now.length && old[head] === now[head]) { head++; }
  let tail = 0;
  while (tail < Math.min(old.length, now.length) - head && old[old.length - 1 - tail] === now[now.length - 1 - tail]) { tail++; }
  const kept = align(old.length - head - tail, now.length - head - tail, (i, j) => (old[head + i] === now[head + j] ? old[head + i].length : 0)) ?? [];
  return {
    old: unmatched(old, head, tail, new Set(kept.map(([i]) => head + i))),
    new: unmatched(now, head, tail, new Set(kept.map(([, j]) => head + j))),
  };
}

/** Spans the tokens between `head` and `tail` that aren't kept, joined over whitespace so a changed phrase is one mark. */
function unmatched(all: readonly string[], head: number, tail: number, kept: ReadonlySet<number>): Span[] {
  const spans: Span[] = [];
  let at = 0;
  let onlySpaceSince = false;
  all.forEach((token, i) => {
    const end = at + token.length;
    if (i >= head && i < all.length - tail && !kept.has(i)) {
      const last = spans.at(-1);
      if (last && onlySpaceSince) { last.end = end; }
      else { spans.push({ start: at, end }); }
      onlySpaceSince = true;
    } else if (token.trim()) {
      onlySpaceSince = false;
    }
    at = end;
  });
  return spans;
}
