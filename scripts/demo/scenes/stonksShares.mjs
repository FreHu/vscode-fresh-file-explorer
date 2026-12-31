import { parkMouse } from "../vscodeActions.mjs";
import { openStonks, shootCharts, showCharts, STONKS_SCENE } from "../stonksScene.mjs";

/** AI-assisted share, tests' share and commit size → docs/img/codestonks-shares.png */
export default {
  ...STONKS_SCENE,
  output: "codestonks-shares.png",
  window: { width: 1300, height: 760 },
  async capture(page) {
    const frame = await openStonks(page);
    await showCharts(page, frame, { repo: "payments-api", axis: "month", sections: ["AiShare", "TestShare", "CommitSize"] });
    await parkMouse(page);
    return shootCharts(page, frame);
  },
};
