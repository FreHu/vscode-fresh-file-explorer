import type { StonksDataPoint, StonksFileLines, XAxisMode } from "./messages";
import { bucketKey } from "./stonksBucketing";
import { html } from "../utils/templateHelpers";
import { plural } from "../utils/plural";
import type { ChartPadding } from "./svgChartPrimitives";

/** Counts how often a file changed, and by how many lines. */
export interface Hotspot {
  path: string;
  commits: number;
  added: number;
  deleted: number;
}

/** Finds the hashes of the commits behind the visible points: the points themselves, or the commits in their buckets. */
export function commitsBehind(visible: StonksDataPoint[], raw: StonksDataPoint[], mode: XAxisMode): Set<string> {
  if (mode === "commit") { return new Set(visible.flatMap(d => d.hash ?? [])); }
  const keys = new Set(visible.map(d => bucketKey(d.date, mode)));
  return new Set(raw.filter(d => keys.has(bucketKey(d.date, mode))).flatMap(d => d.hash ?? []));
}

/**
 * Totals the changes of each file that still exists, under its current name, most rewritten first.
 * Files changed only once are left out.
 * @param hashes every charted commit, oldest first: a rename outside `inRange` still says what a file is called now
 */
export function findHotspots(
  hashes: readonly string[],
  filesOf: ReadonlyMap<string, readonly StonksFileLines[]>,
  inRange: ReadonlySet<string>,
  existing: ReadonlySet<string>,
): Hotspot[] {
  const nameNow = new Map<string, string>();
  const spots = new Map<string, Hotspot>();
  for (let i = hashes.length - 1; i >= 0; i--) {
    const files = filesOf.get(hashes[i]) ?? [];
    const renames: [from: string, to: string, now: string][] = [];
    for (const [path, added, deleted, from] of files) {
      const now = nameNow.get(path) ?? path;
      if (from !== undefined) { renames.push([from, path, now]); }
      if (!inRange.has(hashes[i]) || !existing.has(now) || added + deleted === 0) { continue; }
      const spot = spots.get(now) ?? { path: now, commits: 0, added: 0, deleted: 0 };
      spots.set(now, { ...spot, commits: spot.commits + 1, added: spot.added + added, deleted: spot.deleted + deleted });
    }
    // From here back, the old name means this file, and the new name isn't it.
    for (const [, to] of renames) { nameNow.delete(to); }
    for (const [from, , now] of renames) { nameNow.set(from, now); }
  }
  return [...spots.values()].filter(s => s.commits > 1).sort((a, b) => heat(b) - heat(a));
}

function lineTotal(spot: Hotspot): number {
  return spot.added + spot.deleted;
}

function heat(spot: Hotspot): number {
  return spot.commits * lineTotal(spot);
}

/** Lists 1, 2, 5, 10, 20, 50… within a range. */
export function logTicks(min: number, max: number): number[] {
  const ticks: number[] = [];
  for (let decade = 1; decade <= max; decade *= 10) {
    ticks.push(...[1, 2, 5].map(m => m * decade).filter(t => t >= min && t <= max));
  }
  return ticks;
}

const LABELLED = 12;
const MAX_DOTS = 1500;
const CHAR_WIDTH = 5.6;
const LABEL_HEIGHT = 12;
const COMPACT = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

/**
 * Draws one dot per file: commits to the right, lines upwards, both on a log scale. The hottest files
 * are red and named, as far as their names fit.
 */
export function renderHotspots(spots: readonly Hotspot[], top: number, bandH: number, plotW: number, pad: ChartPadding): string {
  if (spots.length === 0) { return ""; }
  const scale = (values: number[], from: number, to: number) => {
    // Room around the outermost dots.
    const min = Math.min(...values) / 1.15, max = Math.max(...values) * 1.15;
    return { min, max, at: (v: number) => from + (Math.log(v / min) / Math.log(max / min)) * (to - from) };
  };
  const shown = spots.slice(0, MAX_DOTS);
  const x = scale(shown.map(s => s.commits), pad.left, pad.left + plotW);
  const y = scale(shown.map(lineTotal), top + bandH, top);

  const text = (tx: number, ty: number, anchor: string, content: string) =>
    `<text x="${tx.toFixed(1)}" y="${ty.toFixed(1)}" text-anchor="${anchor}" fill="var(--vscode-descriptionForeground)" font-size="10">${content}</text>`;
  let out = "";
  for (const tick of logTicks(y.min, y.max)) {
    const ty = y.at(tick);
    out += `<line x1="${pad.left}" y1="${ty}" x2="${pad.left + plotW}" y2="${ty}" stroke="var(--vscode-editorWidget-border, #444)" stroke-width="0.5" stroke-dasharray="2,4" opacity="0.5"/>`
      + text(pad.left - 10, ty + 3, "end", COMPACT.format(tick));
  }
  for (const tick of logTicks(x.min, x.max)) { out += text(x.at(tick), top + bandH + 12, "middle", COMPACT.format(tick)); }

  // Hottest last, so they're drawn over the rest.
  out += shown.map((spot, i) => {
    const hot = i < LABELLED;
    const color = hot ? "var(--vscode-charts-red, #ff6b6b)" : "var(--vscode-charts-orange, #ffa94d)";
    return html`<circle class="hotspot" data-path="${spot.path}" cx="${x.at(spot.commits).toFixed(1)}" cy="${y.at(lineTotal(spot)).toFixed(1)}" r="${hot ? 4.5 : 3}"`
      + ` fill="${color}" opacity="${hot ? 0.9 : 0.4}" style="cursor:pointer"/>`;
  }).reverse().join("");

  // What a name may not cover: the other hot dots, then the names placed before it.
  const taken = shown.slice(0, LABELLED).map(s => {
    const cx = x.at(s.commits);
    return { left: cx - 5, right: cx + 5, y: y.at(lineTotal(s)) + 3, path: s.path };
  });
  const names = shown.map(s => s.path.slice(s.path.lastIndexOf("/") + 1));
  for (const [i, spot] of shown.slice(0, LABELLED).entries()) {
    // A name several files have (index.ts) needs its folder.
    const name = names.indexOf(names[i]) !== names.lastIndexOf(names[i]) ? spot.path.split("/").slice(-2).join("/") : names[i];
    const dotX = x.at(spot.commits), dotY = y.at(lineTotal(spot)), width = name.length * CHAR_WIDTH;
    // Right of the dot, left of it, above, below: the first place where the name fits.
    const place = [
      { x: dotX + 8, y: dotY + 3, left: dotX + 8, anchor: "start" },
      { x: dotX - 8, y: dotY + 3, left: dotX - 8 - width, anchor: "end" },
      { x: dotX, y: dotY - 9, left: dotX - width / 2, anchor: "middle" },
      { x: dotX, y: dotY + 16, left: dotX - width / 2, anchor: "middle" },
    ].find(({ left, y: labelY }) =>
      left >= pad.left && left + width <= pad.left + plotW
      && taken.every(p => p.path === spot.path || left > p.right || left + width < p.left || Math.abs(p.y - labelY) >= LABEL_HEIGHT));
    if (!place) { continue; }
    taken.push({ left: place.left, right: place.left + width, y: place.y, path: "" });
    out += html`<text x="${place.x.toFixed(1)}" y="${place.y.toFixed(1)}" text-anchor="${place.anchor}" fill="var(--vscode-foreground)" font-size="10" pointer-events="none">${name}</text>`;
  }
  return out;
}

export function renderHotspotTooltip(spot: Hotspot): string {
  return html`<div class="message">${spot.path}</div>`
    + `<div class="stat">${plural(spot.commits, "commit")}<br>Lines: <span class="added">+${spot.added}</span> <span class="deleted">-${spot.deleted}</span><br>Click for its history</div>`;
}
