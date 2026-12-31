import { openStonks, shootCharts, showCharts, STONKS_SCENE } from "../stonksScene.mjs";

/** The files that keep being rewritten → docs/img/codestonks-hotspots.png */
export default {
  ...STONKS_SCENE,
  output: "codestonks-hotspots.png",
  window: { width: 1300, height: 700 },
  async capture(page) {
    const frame = await openStonks(page);
    await showCharts(page, frame, { repo: "storefront", axis: "week", sections: ["Hotspots"] });
    // Drawn last, so it's the hottest.
    await frame.locator(".hotspot").last().hover();
    await page.waitForTimeout(200);
    return shootCharts(page, frame);
  },
};
