import { hoverChart, openStonks, shootPanel, showCharts, STONKS_SCENE } from "../stonksScene.mjs";
import { parkMouse } from "../vscodeActions.mjs";

/** README: a tour of CodeStonks → docs/img/codeStonks.gif */
export default {
  ...STONKS_SCENE,
  output: "codeStonks.gif",
  window: { width: 1180, height: 760 },
  async capture(page) {
    const frame = await openStonks(page);
    const frames = [];
    const show = async (charts, hover, holdMs = 3000) => {
      await showCharts(page, frame, charts);
      if (hover) { await hoverChart(page, frame, ...hover); } else { await parkMouse(page); }
      frames.push({ png: await shootPanel(page), holdMs });
    };
    await show({ repo: "storefront", axis: "commit", sections: ["FileCount", "FilesChanged"] }, [0.7, 200]);
    await show({ repo: "storefront", axis: "week", sections: ["RepoLines", "LinesChanged"] }, [0.25, 200]);
    await show({ repo: "storefront", axis: "week", sections: ["LinesChanged", "Hotspots"] });
    await show({ repo: "payments-api", axis: "month", sections: ["AiShare", "TestShare", "CommitSize"] });
    await show({
      repo: "storefront", axis: "month", sections: ["AiShare", "TestShare", "Velocity"], compare: ["storefront", "payments-api", "admin-app"],
    }, [0.64, 40], 4000);
    return frames;
  },
};
