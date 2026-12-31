import type { SectionKey } from "../../webview/stonksLayout";

export const ALL_SECTIONS: Record<SectionKey, boolean> = {
  fileCount: true, repoLines: true, filesChanged: true, linesChanged: true, aiShare: true, testShare: true, authors: true, authorConcentration: true,
  velocity: true, churn: true, commitSize: true, activityHeatmap: true, hotspots: true,
};
