import type { LineSpan, StonksDataPoint } from "./messages";

/**
 * Sets each commit's `repoLines` by walking back from the repo's size now, newest commit first.
 * While commits are still being counted it stops at the first uncounted one: everything before it
 * would be off. Once `counted`, an uncounted commit is one git failed on, taken as no change.
 */
export function fillRepoLines(points: StonksDataPoint[], linesNow: number, counted: boolean): void {
  let close: number | undefined = linesNow;
  for (let i = points.length - 1; i >= 0; i--) {
    const point = points[i];
    if (point.linesAdded === undefined && !counted) { close = undefined; }
    if (close === undefined) {
      point.repoLines = undefined;
      continue;
    }
    const open: number = close - (point.linesAdded ?? 0) + (point.linesDeleted ?? 0);
    point.repoLines = { open, close, high: Math.max(open, close), low: Math.min(open, close) };
    close = open;
  }
}

/** Joins two spans, `a` before `b`. */
export function joinSpans(a: LineSpan | undefined, b: LineSpan | undefined): LineSpan | undefined {
  if (!a || !b) { return a ?? b; }
  return { open: a.open, close: b.close, high: Math.max(a.high, b.high), low: Math.min(a.low, b.low) };
}
