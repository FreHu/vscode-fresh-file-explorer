import { hoverChart, openStonks, shootCharts, showCharts, STONKS_SCENE } from "../stonksScene.mjs";

/** Candlesticks of the repo's size over its changed lines → docs/img/codestonks-lines.png */
export default {
  ...STONKS_SCENE,
  output: "codestonks-lines.png",
  window: { width: 1300, height: 760 },
  async capture(page) {
    const frame = await openStonks(page);
    await showCharts(page, frame, { repo: "storefront", axis: "week", sections: ["RepoLines", "LinesChanged"] });
    await hoverChart(page, frame, 0.25, 250);
    return shootCharts(page, frame);
  },
};
