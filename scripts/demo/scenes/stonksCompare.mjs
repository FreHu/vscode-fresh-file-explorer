import { hoverChart, openStonks, shootPanel, showCharts, STONKS_SCENE } from "../stonksScene.mjs";

/** Three repos in the same charts, with the sidebar that picks them → docs/img/codestonks-compare.png */
export default {
  ...STONKS_SCENE,
  output: "codestonks-compare.png",
  window: { width: 1300, height: 800 },
  async capture(page) {
    const frame = await openStonks(page);
    await showCharts(page, frame, {
      repo: "storefront", axis: "month", sections: ["AiShare", "TestShare", "Velocity"], compare: ["storefront", "payments-api", "admin-app"],
    });
    await hoverChart(page, frame, 0.64);
    return shootPanel(page);
  },
};
