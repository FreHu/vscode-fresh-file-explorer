import { openStonks, shootCharts, showCharts, STONKS_SCENE } from "../stonksScene.mjs";

/** When commits land, by weekday and hour → docs/img/activity-heatmap-chart.png */
export default {
  ...STONKS_SCENE,
  output: "activity-heatmap-chart.png",
  window: { width: 1300, height: 620 },
  async capture(page) {
    const frame = await openStonks(page);
    await showCharts(page, frame, { repo: "storefront", axis: "commit", sections: ["ActivityHeatmap"] });
    return shootCharts(page, frame);
  },
};
