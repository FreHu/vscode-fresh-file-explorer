/**
 * Shared SVG chart rendering primitives.
 * Pure functions — no DOM access, no side effects.
 * Used by both stonksPanel and gitLogLPanel webviews.
 */

import { html } from "../utils/templateHelpers";

export interface ChartPadding {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

// ── Y-axis helpers ────────────────────────────────────────────────────────────

/**
 * Round-numbered tick values within [min, max], about `count` of them. A range
 * with whole-number ends (counts) gets whole-number ticks; a fractional one
 * (averages, percentages) gets ticks rounded to the step, never past `max`.
 * `minStep` is the finest step the axis's formatter can show apart (0.1 for one decimal).
 */
export function buildYLabels(min: number, max: number, count: number, minStep = 0): number[] {
  if (min === max) { return [min]; }
  const integral = Number.isInteger(min) && Number.isInteger(max);
  const step = Math.max(niceStep((max - min) / count), minStep, integral ? 1 : 0);
  const decimals = Math.max(0, -Math.floor(Math.log10(step)));
  const start = Math.ceil(min / step - 1e-9) * step;
  const labels: number[] = [];
  for (let i = 0; ; i++) {
    const v = Number((start + i * step).toFixed(decimals));
    if (v > max + step * 1e-9) { break; }
    labels.push(v);
  }
  return labels;
}

export function niceStep(raw: number): number {
  const exp = Math.floor(Math.log10(raw));
  const frac = raw / Math.pow(10, exp);
  let nice: number;
  if (frac <= 1.5) { nice = 1; }
  else if (frac <= 3) { nice = 2; }
  else if (frac <= 7) { nice = 5; }
  else { nice = 10; }
  return nice * Math.pow(10, exp);
}

export function renderYAxisFromRange(
  min: number, max: number, top: number, bandH: number, plotW: number,
  count: number, pad: ChartPadding, format?: (v: number) => string, minStep = 0,
): string {
  const range = max - min || 1;
  const labels = buildYLabels(min, max, count, minStep);
  const fmt = format ?? ((v: number) => String(v));
  let out = "";
  for (const val of labels) {
    const y = top + bandH - ((val - min) / range) * bandH;
    out += `<text x="${pad.left - 10}" y="${y + 4}" text-anchor="end" fill="var(--vscode-descriptionForeground)" font-size="10">${fmt(val)}</text>`;
    out += `<text x="${pad.left + plotW + 10}" y="${y + 4}" text-anchor="start" fill="var(--vscode-descriptionForeground)" font-size="10">${fmt(val)}</text>`;
    out += `<line x1="${pad.left}" y1="${y}" x2="${pad.left + plotW}" y2="${y}" stroke="var(--vscode-editorWidget-border, var(--vscode-widget-border))" stroke-dasharray="2,4" opacity="0.3"/>`;
  }
  return out;
}

export function renderYAxis(
  values: number[], top: number, bandH: number, plotW: number,
  count: number, pad: ChartPadding, format?: (v: number) => string, minStep = 0,
): string {
  const min = Math.min(...values);
  const max = Math.max(...values);
  return renderYAxisFromRange(min, max, top, bandH, plotW, count, pad, format, minStep);
}

// ── Line / area paths ─────────────────────────────────────────────────────────

/** Builds the SVG path data ("M x,y L x,y …") through the first `n` values, scaled to the band. */
function linePathData(
  values: number[], top: number, bandH: number, n: number, xStep: number,
  min: number, max: number, pad: ChartPadding,
): string {
  const range = max - min || 1;
  let path = "";
  for (let i = 0; i < n; i++) {
    const x = pad.left + i * xStep;
    const y = top + bandH - ((values[i] - min) / range) * bandH;
    path += (i === 0 ? "M" : "L") + `${x},${y}`;
  }
  return path;
}

export function renderLinePathScaled(
  values: number[], top: number, bandH: number, _plotW: number,
  n: number, xStep: number, color: string, min: number, max: number,
  pad: ChartPadding,
): string {
  const path = linePathData(values, top, bandH, n, xStep, min, max, pad);
  return `<path d="${path}" fill="none" stroke="${color}" stroke-width="1.5"/>`;
}

export function renderLinePath(
  values: number[], top: number, bandH: number, plotW: number,
  n: number, xStep: number, color: string, pad: ChartPadding,
): string {
  const min = Math.min(...values);
  const max = Math.max(...values);
  return renderLinePathScaled(values, top, bandH, plotW, n, xStep, color, min, max, pad);
}

export function renderLineArea(
  values: number[], top: number, bandH: number, _plotW: number,
  n: number, xStep: number, color: string, useGradient: boolean,
  pad: ChartPadding,
): string {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const linePath = linePathData(values, top, bandH, n, xStep, min, max, pad);
  let areaPath = linePath;
  areaPath += `L${pad.left + (n - 1) * xStep},${top + bandH}`;
  areaPath += `L${pad.left},${top + bandH}Z`;
  const fill = useGradient ? "url(#areaGrad)" : "none";
  return `<path d="${areaPath}" fill="${fill}"/><path d="${linePath}" fill="none" stroke="${color}" stroke-width="1.5"/>`;
}

// ── Stacked added/removed bar chart ──────────────────────────────────────────

export interface AddedRemovedPoint {
  added: number;
  removed: number;
}

export const ADDED_FILL = "var(--vscode-gitDecoration-addedResourceForeground, #73c991)";
export const DELETED_FILL = "var(--vscode-gitDecoration-deletedResourceForeground, #c74e39)";

/** One translucent bar centred on point `i`, standing on `baseY`; 60% of the point spacing wide, 1–12px. */
export function renderBar(
  i: number, xStep: number, pad: ChartPadding, baseY: number, height: number, fill: string,
): string {
  const width = Math.max(1, Math.min(xStep * 0.6, 12));
  const x = pad.left + i * xStep - width / 2;
  return `<rect x="${x}" y="${baseY - height}" width="${width}" height="${height}" fill="${fill}" opacity="0.7"/>`;
}

/**
 * Picks the top of a bar chart's scale: the tallest bar, unless a few would flatten 20 or more others.
 * Then it's twice the 95th percentile, and the bars above it are cut off.
 */
export function barScaleMax(totals: readonly number[]): number {
  const nonZero = totals.filter(t => t > 0).sort((a, b) => a - b);
  const tallest = nonZero.at(-1) ?? 1;
  const limit = 2 * (nonZero[Math.ceil((nonZero.length - 1) * 0.95)] ?? 1);
  // A bar only slightly over the limit isn't worth cutting.
  return tallest > limit * 1.5 ? limit : tallest;
}

/**
 * Renders stacked bars: green (added) stands on the baseline, red (removed) on top of it. A bar taller
 * than `maxTotal` fills the band, keeps its proportions and gets an arrow above.
 */
export function renderAddedRemovedBars(
  data: AddedRemovedPoint[], top: number, bandH: number,
  _plotW: number, n: number, xStep: number, pad: ChartPadding,
  maxTotal = Math.max(...data.map(d => d.added + d.removed), 1),
): string {
  const baseY = top + bandH;
  let bars = "";
  for (let i = 0; i < n; i++) {
    const { added, removed } = data[i];
    const total = added + removed;
    const scale = bandH / Math.max(maxTotal, total);
    // Not one behind the other: the bars are translucent, and the colours would mix.
    if (added > 0) { bars += renderBar(i, xStep, pad, baseY, added * scale, ADDED_FILL); }
    if (removed > 0) { bars += renderBar(i, xStep, pad, baseY - added * scale, removed * scale, DELETED_FILL); }
    if (total > maxTotal) {
      const x = pad.left + i * xStep;
      bars += `<path class="cut-off" d="M${x - 4},${top - 2}L${x + 4},${top - 2}L${x},${top - 8}Z" fill="var(--vscode-foreground)"/>`;
    }
  }
  return bars;
}

// ── Candlesticks ─────────────────────────────────────────────────────────────

/**
 * Renders one candle per span: the body from open to close, green when it rose or stayed and red when
 * it fell, the wick from low to high. A missing span leaves a gap.
 */
export function renderCandles(
  spans: readonly ({ open: number; close: number; high: number; low: number } | undefined)[],
  top: number, bandH: number, xStep: number, min: number, max: number, pad: ChartPadding,
): string {
  const y = (v: number) => top + bandH - ((v - min) / (max - min || 1)) * bandH;
  const width = Math.max(1, Math.min(xStep * 0.6, 12));
  return spans.map((s, i) => {
    if (!s) { return ""; }
    const x = pad.left + i * xStep;
    const color = s.close >= s.open ? ADDED_FILL : DELETED_FILL;
    const bodyTop = y(Math.max(s.open, s.close));
    // At least a pixel, so a bucket that ends where it began still shows.
    const bodyH = Math.max(1, y(Math.min(s.open, s.close)) - bodyTop);
    return `<line x1="${x}" y1="${y(s.high)}" x2="${x}" y2="${y(s.low)}" stroke="${color}" stroke-width="1"/>`
      + `<rect x="${x - width / 2}" y="${bodyTop}" width="${width}" height="${bodyH}" fill="${color}"/>`;
  }).join("");
}

// ── X-axis labels ─────────────────────────────────────────────────────────────

/**
 * Which of `n` points get an x-axis label: every `step`th from the first,
 * plus the last when it is more than half a step past the previous label.
 */
export function xAxisLabelIndices(n: number, step: number): number[] {
  const indices: number[] = [];
  for (let i = 0; i < n; i += step) { indices.push(i); }
  const lastIdx = indices[indices.length - 1];
  if (lastIdx !== n - 1 && (n - 1) - lastIdx > step * 0.5) {
    indices.push(n - 1);
  }
  return indices;
}

/**
 * Short date labels at height `labelY` for the points {@link xAxisLabelIndices}
 * picks; the first label is anchored at its start, the last at its end.
 */
export function renderDateXAxis(
  dates: string[], n: number, xStep: number, labelY: number,
  pad: ChartPadding, step: number,
): string {
  let out = "";
  for (const i of xAxisLabelIndices(n, step)) {
    const x = pad.left + i * xStep;
    const date = new Date(dates[i]);
    const label = date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
    const anchor = i === 0 ? "start" : i === n - 1 ? "end" : "middle";
    out += `<text x="${x}" y="${labelY}" text-anchor="${anchor}" fill="var(--vscode-descriptionForeground)" font-size="10">${label}</text>`;
  }
  return out;
}

// ── Hover tooltip ─────────────────────────────────────────────────────────────

/** Date as shown in chart tooltips, e.g. "Mar 5, 2026". */
export function formatTooltipDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

/** The hash, message and "author · date" lines that open a commit's tooltip. */
export function renderCommitTooltipHeader(hash: string, message: string, author: string, dateStr: string): string {
  return html`<div class="hash">${hash}</div>` +
    html`<div class="message">${message}</div>` +
    html`<div class="author">${author} · ${dateStr}</div>`;
}
