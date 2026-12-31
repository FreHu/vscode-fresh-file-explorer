import type { LineSpan, StonksDataPoint, XAxisMode } from "./messages";
import { formatTooltipDate, renderCommitTooltipHeader } from "./svgChartPrimitives";
import type { DerivedSeries } from "./stonksDerivedSeries";
import { SHARE_WINDOW, type CompareLine, type SectionKey } from "./stonksLayout";
import { html } from "../utils/templateHelpers";
import { formatExactDateTime } from "../utils/dateDisplay";
import { plural } from "../utils/plural";

/** What the last render drew, sliced to the visible page; the mouse handlers read it. */
export interface RenderedFrame extends DerivedSeries {
  visibleData: StonksDataPoint[];
  /** Whole zoom range, for the heatmap's copy-hashes click. */
  allVisible: StonksDataPoint[];
  compareLines: CompareLine[];
}

export const EMPTY_FRAME: RenderedFrame = {
  visibleData: [], allVisible: [], authorCounts: [], authorConcentration: [],
  velocity: [], churn: [], commitSize: [], aiShare: [], testShare: [], compareLines: [],
};

export interface TooltipSettings {
  mode: XAxisMode;
  sections: Record<SectionKey, boolean>;
  authorWindow: number;
  topX: number;
  colorForRepo: (repoPath: string) => string;
}

/** Writes a commit's resulting size, or a bucket's start and end, with the extremes it didn't start or end at. */
function describeSpan(span: LineSpan | undefined, perCommit: boolean): string {
  if (!span) { return "not counted"; }
  const n = (v: number) => v.toLocaleString("en");
  if (perCommit) { return n(span.close); }
  const extremes = [
    ...(span.high > Math.max(span.open, span.close) ? [`high ${n(span.high)}`] : []),
    ...(span.low < Math.min(span.open, span.close) ? [`low ${n(span.low)}`] : []),
  ];
  return `${n(span.open)} → ${n(span.close)}${extremes.length > 0 ? ` (${extremes.join(", ")})` : ""}`;
}

/** Hover tooltip for point `idx`: the commit (or bucket) header, then one line per enabled section. */
export function renderStonksTooltip(frame: RenderedFrame, idx: number, s: TooltipSettings): string {
  const d = frame.visibleData[idx];
  const perCommit = s.mode === "commit";
  // A commit gets its minute; a bucket of commits spans days, so its day is enough.
  const dateStr = perCommit ? formatExactDateTime(new Date(d.date)) : formatTooltipDate(d.date);

  let out = perCommit
    ? renderCommitTooltipHeader(d.hash!, d.message!, d.author!, dateStr)
    : `<div class="author">${dateStr} · ${plural(d.commitCount, "commit")}</div>`;
  out += `<div class="stat">`;
  if (s.sections.fileCount) {
    out += `Files in repo: ${d.cumulativeFileCount}<br>`;
    for (const line of frame.compareLines) {
      out += html`<span style="color:${s.colorForRepo(line.repoPath)}">● ${line.repoName}: ${line.values[idx]}</span><br>`;
    }
  }
  if (s.sections.repoLines) { out += `Lines in repo: ${describeSpan(d.repoLines, perCommit)}<br>`; }
  if (s.sections.filesChanged) {
    out += `Changed: ${d.filesChanged} (<span class="added">+${d.filesAdded}</span> <span class="deleted">-${d.filesDeleted}</span>)<br>`;
  }
  if (s.sections.linesChanged) {
    out += d.linesAdded === undefined
      ? "Lines: not counted<br>"
      : `Lines: <span class="added">+${d.linesAdded}</span> <span class="deleted">-${d.linesDeleted ?? 0}</span><br>`;
  }
  if (s.sections.aiShare) {
    const share = frame.aiShare[idx];
    const percent = share === undefined ? "not counted" : `${share.toFixed(0)}% of lines`;
    out += perCommit
      ? `AI-assisted: ${d.aiCommits ? "yes" : "no"} (last ${SHARE_WINDOW} commits: ${percent})<br>`
      : `AI-assisted: ${percent}, ${d.aiCommits ?? 0} of ${plural(d.commitCount, "commit")}<br>`;
  }
  if (s.sections.testShare) {
    const share = frame.testShare[idx];
    const percent = share === undefined ? "none" : `${share.toFixed(0)}%`;
    out += d.codeLines === undefined ? "Tests: not counted<br>"
      : `Tests: ${d.testLines ?? 0} of ${plural(d.codeLines, "code line")} (${perCommit ? `last ${SHARE_WINDOW} commits: ` : ""}${percent})<br>`;
  }
  if (s.sections.authors && perCommit) { out += `Authors (${s.authorWindow}): ${frame.authorCounts[idx]}<br>`; }
  if (s.sections.authorConcentration && perCommit) { out += `Top-${s.topX}: ${frame.authorConcentration[idx].toFixed(0)}%<br>`; }
  if (s.sections.velocity) { out += `Commits/${perCommit ? "day" : s.mode}: ${frame.velocity[idx]}<br>`; }
  if (s.sections.churn) { out += `Churn: ${frame.churn[idx].toFixed(1)}%<br>`; }
  if (s.sections.commitSize) { out += `Avg size: ${frame.commitSize[idx].toFixed(1)} files<br>`; }
  return out + `</div>`;
}
