import type { CommitSizeUnit, LineSpan, StonksDataPoint, XAxisMode } from "./messages";
import { formatTooltipDate, renderCommitTooltipHeader } from "./svgChartPrimitives";
import type { DerivedSeries } from "./stonksDerivedSeries";
import type { ComparedSection, CompareLine } from "./stonksCompare";
import { SHARE_WINDOW, type SectionKey } from "./stonksLayout";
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
  commitSizeWindow: number;
  commitSizeUnit: CommitSizeUnit;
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

  // An SVG attribute: the page's security policy blocks inline styles.
  const dot = (line: CompareLine) => html`<svg width="8" height="8"><circle cx="4" cy="4" r="4" fill="${s.colorForRepo(line.repoPath)}"/></svg> `;
  const comparing = frame.compareLines.length > 0;
  // While comparing, a section that can has every repo's value on one line, instead of the charted repo's.
  const stat = (section: ComparedSection, name: string, format: (v: number) => string, own: string) => comparing
    ? `${name}: ${frame.compareLines.map(line => {
      const value = line.values[section][idx];
      return dot(line) + (value === undefined ? "–" : format(value));
    }).join(" &nbsp;")}<br>`
    : `${name}: ${own}<br>`;
  const wholePercent = (v: number) => `${v.toFixed(0)}%`;

  let out = perCommit
    ? renderCommitTooltipHeader(d.hash!, d.message!, d.author!, dateStr)
    : `<div class="author">${dateStr}${comparing ? "" : ` · ${plural(d.commitCount, "commit")}`}</div>`
      + frame.compareLines.map(line => dot(line) + html`${line.repoName}<br>`).join("");
  out += `<div class="stat">`;
  if (s.sections.fileCount) { out += stat("fileCount", "Files in repo", v => String(v), String(d.cumulativeFileCount)); }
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
    out += stat("aiShare", "AI-assisted", wholePercent, perCommit
      ? `${d.aiCommits ? "yes" : "no"} (last ${SHARE_WINDOW} commits: ${percent})`
      : `${percent}, ${d.aiCommits ?? 0} of ${plural(d.commitCount, "commit")}`);
  }
  if (s.sections.testShare) {
    const share = frame.testShare[idx];
    const percent = share === undefined ? "none" : `${share.toFixed(0)}%`;
    out += stat("testShare", "Tests", wholePercent, d.codeLines === undefined ? "not counted"
      : `${d.testLines ?? 0} of ${plural(d.codeLines, "code line")} (${perCommit ? `last ${SHARE_WINDOW} commits: ` : ""}${percent})`);
  }
  if (s.sections.authors && perCommit) { out += `Authors (${s.authorWindow}): ${frame.authorCounts[idx]}<br>`; }
  if (s.sections.authorConcentration && perCommit) { out += `Top-${s.topX}: ${frame.authorConcentration[idx].toFixed(0)}%<br>`; }
  if (s.sections.velocity) { out += stat("velocity", `Commits/${perCommit ? "day" : s.mode}`, v => String(v), String(frame.velocity[idx])); }
  if (s.sections.churn) { out += stat("churn", "Churn", v => `${v.toFixed(1)}%`, `${frame.churn[idx].toFixed(1)}%`); }
  if (s.sections.commitSize) {
    const median = frame.commitSize[idx];
    const round = (v: number) => v.toLocaleString("en", { maximumFractionDigits: 1 });
    const own = median === undefined ? "none" : `${round(median)} ${s.commitSizeUnit}`;
    out += stat("commitSize", "Commit size", round, `median ${own}${perCommit ? ` (last ${s.commitSizeWindow} commits)` : ""}`);
  }
  return out + `</div>`;
}
