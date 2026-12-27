// Paints marks over text with the CSS highlight API, which leaves the text's own markup alone.

/** Makes a range over [start, end) of an element's text, across the token spans that colour it. */
export function textRange(el: Element, start: number, end: number): Range | undefined {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let at = 0;
  let started = false;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const length = node.textContent?.length ?? 0;
    if (!started && start < at + length) {
      range.setStart(node, start - at);
      started = true;
    }
    if (started && end <= at + length) {
      range.setEnd(node, end - at);
      return range;
    }
    at += length;
  }
  return undefined;
}

/** Registers an empty set of ranges drawn as `::highlight(name)`; undefined in a browser without the API. */
export function highlightSet(name: string, priority: number): Highlight | undefined {
  const registry = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights;
  if (!registry || typeof Highlight === "undefined") { return undefined; }
  const highlight = new Highlight();
  highlight.priority = priority;
  registry.set(name, highlight);
  return highlight;
}

/**
 * Paints ranges in the style of `::highlight(name)`, over those of a lower `priority`. Returns what
 * clears them. Does nothing in a browser without the API.
 */
export function paint(name: string, ranges: readonly Range[], priority: number): () => void {
  const highlight = highlightSet(name, priority);
  ranges.forEach(range => highlight?.add(range));
  return () => {
    const registry = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights;
    if (highlight && registry?.get(name) === highlight) { registry.delete(name); }
  };
}
