import type { StonksDataPoint } from "./messages";
import {
  renderLinePath,
  renderLinePathScaled,
  renderLineArea,
  renderYAxis,
  renderYAxisFromRange,
  renderDateXAxis,
  barScaleMax,
  renderBar,
  renderCandles,
  renderAddedRemovedBars,
  ADDED_FILL,
  DELETED_FILL,
} from "./svgChartPrimitives";
import type { ComparedSection, CompareLine } from "./stonksCompare";
import { Band, DATES_Y, FIRST_TITLE_Y, PADDING, SECTION_GAP, SECTION_LABEL_OFFSET, TIMELESS_SECTIONS } from "./stonksLayout";
import type { DerivedSeries } from "./stonksDerivedSeries";
import { Hotspot, renderHotspots } from "./stonksHotspots";
import { HeatmapOptions, renderActivityHeatmap } from "./stonksHeatmap";

/** Draws the repo's size: candles per bucket, a line per commit, where every candle would be all body. */
function renderRepoLines(data: StonksDataPoint[], perCommit: boolean, { top, height }: Band, { plotW, n, xStep }: PlotGeometry): string {
  const spans = data.map(d => d.repoLines);
  const known = spans.filter(s => s !== undefined);
  if (known.length === 0) { return ""; }
  const min = Math.min(...known.map(s => s.low));
  const max = Math.max(...known.map(s => s.high));
  const axis = renderYAxisFromRange(min, max, top, height, plotW, 8, PADDING, COMPACT.text, compactStep(max));
  if (!perCommit) { return renderCandles(spans, top, height, xStep, min, max, PADDING) + axis; }
  // Counted newest first, so what's missing is always at the start.
  const pad = { ...PADDING, left: PADDING.left + (n - known.length) * xStep };
  return renderLinePathScaled(known.map(s => s.close), top, height, plotW, known.length, xStep, "var(--vscode-charts-blue, #339af0)", min, max, pad) + axis;
}

/** Draws percentages on a full 0–100 scale: bars per bucket, a line per commit that breaks where a value is missing. */
function renderShare(shares: (number | undefined)[], color: string, perCommit: boolean, { top, height }: Band, { xStep }: PlotGeometry): string {
  if (!perCommit) {
    // The full-height track tells 0% from no lines at all.
    const bar = (i: number, share: number, fill: string) => renderBar(i, xStep, PADDING, top + height, (share / 100) * height, fill);
    return shares.map((s, i) => s === undefined ? "" : bar(i, 100, "var(--vscode-editorWidget-border, #444)") + bar(i, s, color)).join("");
  }
  const path = shares.map((s, i) => s === undefined ? ""
    : `${shares[i - 1] === undefined ? "M" : "L"}${PADDING.left + i * xStep},${top + height - (s / 100) * height}`).join("");
  return `<path d="${path}" fill="none" stroke="${color}" stroke-width="1.5"/>`;
}

/** Draws a line through the points that have a value. Dots tell those from the line between two of them. */
function renderSparseLine(values: (number | undefined)[], color: string, { top, height }: Band, { n, xStep }: PlotGeometry, min: number, max: number, className = ""): string {
  const points = values.flatMap((v, i) =>
    v === undefined ? [] : [{ x: PADDING.left + i * xStep, y: top + height - ((v - min) / (max - min || 1)) * height }]);
  if (points.length === 0) { return ""; }
  const dots = n > 80 ? "" : points.map(p => `<circle cx="${p.x}" cy="${p.y}" r="2.5" fill="${color}"/>`).join("");
  return `<path class="${className}" d="M${points.map(p => `${p.x},${p.y}`).join("L")}" fill="none" stroke="${color}" stroke-width="1.5"/>${dots}`;
}

/** Draws a line per repo on one shared scale. */
function renderCompared(section: ComparedSection, d: SectionInputs, band: Band, geometry: PlotGeometry, min: number, max: number): string {
  return d.compareLines.map(({ repoPath, values }) => renderSparseLine(values[section], d.colorForRepo(repoPath), band, geometry, min, max, "compared")).join("");
}

/** Finds the finest step that compact numbers with one decimal still print apart: 0.1K above a thousand, 0.1M above a million. */
function compactStep(max: number): number {
  return max >= 1_000_000 ? 100_000 : max >= 1_000 ? 100 : 1;
}

/** Everything the sections draw, already sliced to the visible page. */
export interface SectionInputs extends DerivedSeries {
  visibleData: StonksDataPoint[];
  /** One point per commit; otherwise per day, week or month. */
  perCommit: boolean;
  /** Whole zoom range, not just the page: the heatmap counts all of it. */
  allVisible: StonksDataPoint[];
  counts: number[];
  volumes: number[];
  /** The repos drawn instead of the charted one, in the sections that can compare; empty when not comparing. */
  compareLines: CompareLine[];
  colorForRepo: (repoPath: string) => string;
  heatmap: HeatmapOptions;
  hotspots: Hotspot[];
}

export interface PlotGeometry {
  plotW: number;
  n: number;
  xStep: number;
}

/** Draws up to 10 date labels between the first section's title and its chart. */
export function renderXAxis(data: StonksDataPoint[], { n, xStep }: PlotGeometry): string {
  if (n < 2) { return ""; }
  const MAX_LABELS = 10;
  const step = Math.max(1, Math.floor((n - 1) / (MAX_LABELS - 1)));
  return renderDateXAxis(data.map(d => d.date), n, xStep, DATES_Y, PADDING, step);
}

/**
 * Draws each band's title with the button that maximizes it, or shows the others again. Goes on top of
 * the hit area, which would take the clicks. A lone section has no button.
 */
export function renderSectionTitles(bands: Band[], maximized: boolean): string {
  const button = maximized || bands.length > 1;
  return bands.map(({ key, label, top }) => {
    // Above the dates, which only a section on the time axis has.
    const y = top === bands[0].top && !TIMELESS_SECTIONS.has(key) ? FIRST_TITLE_Y : top + SECTION_LABEL_OFFSET;
    const icon = button
      ? `<text class="section-max-icon" x="${PADDING.left}" y="${y + 2}" fill="var(--vscode-descriptionForeground)" font-size="13" font-family="codicon">${maximized ? "&#xeb4d;" : "&#xeb4c;"}</text>`
      : "";
    const text = `<text x="${PADDING.left + (button ? 18 : 0)}" y="${y}" fill="var(--vscode-descriptionForeground)" font-size="11" font-weight="600">${label}</text>`;
    return button
      ? `<g class="section-max" data-section="${key}" style="cursor:pointer"><title>${maximized ? "Show all sections (Esc)" : "Maximize this section"}</title>${icon}${text}</g>`
      : text;
  }).join("");
}

/** Draws the splitter above all bands but the first, and each band's chart. */
export function renderBands(bands: Band[], inputs: SectionInputs, geometry: PlotGeometry): string {
  let out = "";
  for (const band of bands) {
    if (band !== bands[0]) {
      const splitterY = band.top - SECTION_GAP / 2 - 2;
      out += `<line x1="${PADDING.left}" y1="${splitterY}" x2="${PADDING.left + geometry.plotW}" y2="${splitterY}" stroke="var(--vscode-editorWidget-border, var(--vscode-widget-border))" stroke-width="1" opacity="0.4"/>`;
    }
    out += renderSection(band, inputs, geometry);
  }
  return out;
}

/** How an axis prints its ticks, and the finest step that still prints them apart. */
interface AxisFormat {
  text: (v: number) => string;
  minStep: number;
}
const WHOLE_PERCENT: AxisFormat = { text: v => `${v.toFixed(0)}%`, minStep: 1 };
const ONE_DECIMAL_PERCENT: AxisFormat = { text: v => `${v.toFixed(1)}%`, minStep: 0.1 };
const COMPACT_NUMBER = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const COMPACT: AxisFormat = { text: v => COMPACT_NUMBER.format(v), minStep: 1 };

function renderSection(band: Band, d: SectionInputs, { plotW, n, xStep }: PlotGeometry): string {
  const { top, height: bandH } = band;
  const line = (values: number[], color: string) => renderLinePath(values, top, bandH, plotW, n, xStep, color, PADDING);
  const axis = (values: number[], count: number, format?: AxisFormat) =>
    renderYAxis(values, top, bandH, plotW, count, PADDING, format?.text, format?.minStep);
  const axisRange = (min: number, max: number, count: number, format?: AxisFormat) =>
    renderYAxisFromRange(min, max, top, bandH, plotW, count, PADDING, format?.text, format?.minStep);

  const comparing = d.compareLines.length > 0;
  const compared = (section: ComparedSection, count: number, format?: AxisFormat, range?: { min?: number; max?: number }) => {
    const values = d.compareLines.flatMap(l => l.values[section]).filter(v => v !== undefined);
    const min = range?.min ?? Math.min(...values);
    const max = range?.max ?? Math.max(...values, min + (format?.minStep ?? 1));
    return renderCompared(section, d, band, { plotW, n, xStep }, min, max) + axisRange(min, max, count, format);
  };

  switch (band.key) {
    case "fileCount":
      if (comparing) { return compared("fileCount", 8); }
      return renderLineArea(d.counts, top, bandH, plotW, n, xStep, "var(--vscode-charts-blue, #339af0)", true, PADDING)
        + axis(d.counts, 8);
    case "repoLines":
      return renderRepoLines(d.visibleData, d.perCommit, band, { plotW, n, xStep });
    case "filesChanged": {
      const maxVol = Math.max(...d.volumes, 1);
      let bars = "";
      for (let i = 0; i < n; i++) {
        const netAdd = d.visibleData[i].filesAdded - d.visibleData[i].filesDeleted;
        bars += renderBar(i, xStep, PADDING, top + bandH, (d.volumes[i] / maxVol) * bandH, netAdd >= 0 ? ADDED_FILL : DELETED_FILL);
      }
      return bars + axisRange(0, maxVol, 3);
    }
    case "linesChanged": {
      const lines = d.visibleData.map(p => ({ added: p.linesAdded ?? 0, removed: p.linesDeleted ?? 0 }));
      const max = barScaleMax(lines.map(l => l.added + l.removed));
      return renderAddedRemovedBars(lines, top, bandH, plotW, n, xStep, PADDING, max)
        + axisRange(0, max, 3, COMPACT);
    }
    case "aiShare":
      if (comparing) { return compared("aiShare", 3, WHOLE_PERCENT, { min: 0, max: 100 }); }
      return renderShare(d.aiShare, "var(--vscode-charts-purple, #b197fc)", d.perCommit, band, { plotW, n, xStep }) + axisRange(0, 100, 3, WHOLE_PERCENT);
    case "testShare":
      if (comparing) { return compared("testShare", 3, WHOLE_PERCENT, { min: 0, max: 100 }); }
      return renderShare(d.testShare, "var(--vscode-charts-blue, #339af0)", d.perCommit, band, { plotW, n, xStep }) + axisRange(0, 100, 3, WHOLE_PERCENT);
    case "authors":
      return line(d.authorCounts, "var(--vscode-charts-orange, #ffa94d)") + axis(d.authorCounts, 3);
    case "authorConcentration":
      return line(d.authorConcentration, "var(--vscode-charts-purple, #b197fc)")
        + axisRange(0, Math.max(...d.authorConcentration, 1), 3, WHOLE_PERCENT);
    case "velocity":
      if (comparing) { return compared("velocity", 3, undefined, { min: 0 }); }
      return line(d.velocity, "var(--vscode-charts-green, #51cf66)") + axis(d.velocity, 3);
    case "churn":
      if (comparing) { return compared("churn", 3, ONE_DECIMAL_PERCENT, { min: 0 }); }
      return line(d.churn, "var(--vscode-charts-red, #ff6b6b)")
        + axisRange(0, Math.max(...d.churn, 0.1), 3, ONE_DECIMAL_PERCENT);
    case "commitSize": {
      if (comparing) { return compared("commitSize", 3, COMPACT, { min: 0 }); }
      const max = Math.max(...d.commitSize.filter(v => v !== undefined), 1);
      return renderSparseLine(d.commitSize, "var(--vscode-charts-yellow, #ffd43b)", band, { plotW, n, xStep }, 0, max) + axisRange(0, max, 3, COMPACT);
    }
    case "hotspots":
      return renderHotspots(d.hotspots, top, bandH, plotW, PADDING);
    case "activityHeatmap":
      return renderActivityHeatmap(d.allVisible, top, bandH, plotW, PADDING, d.heatmap);
  }
}
