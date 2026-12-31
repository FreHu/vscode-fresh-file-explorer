import type { StonksRepoTicker, StonksTimeWindowOption } from "./messages";
import { formatTooltipDate } from "./svgChartPrimitives";

/** Says why the chart is empty, and which longer time window would show something. */
export interface EmptyState {
  title: string;
  detail: string;
  window?: StonksTimeWindowOption;
}

const DAY_MS = 86_400_000;

/** Explains a time window without commits, and finds the shortest one that reaches the repo's newest commit. */
export function describeNoCommits(
  repo: Pick<StonksRepoTicker, "name" | "lastCommitDate"> | undefined,
  windows: readonly StonksTimeWindowOption[],
  selectedDays: number,
  now: Date,
): EmptyState {
  const label = windows.find(w => w.days === selectedDays)?.label;
  const title = `No commits${repo ? ` in ${repo.name}` : ""}${label ? ` within ${label}` : ""}`;
  if (!repo?.lastCommitDate) {
    return { title, detail: "Its history is still loading, or its newest commit is older than your longest time window." };
  }
  const age = (now.getTime() - new Date(repo.lastCommitDate).getTime()) / DAY_MS;
  const window = windows
    .filter(w => w.days !== undefined && w.days > Math.max(age, selectedDays))
    .sort((a, b) => a.days! - b.days!)[0];
  return { title, detail: `The newest one is from ${formatTooltipDate(repo.lastCommitDate)}.`, ...(window ? { window } : {}) };
}
