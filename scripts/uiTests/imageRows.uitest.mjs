// Image file rows carry the `:image` context-value mark: Copy Image shows on them, and the menu entries
// every file row has still show.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { png } from "../demo/scenes/agentScreenshots.mjs";
import { pane, selectTimeWindow, setPaneExpanded } from "../demo/vscodeActions.mjs";
import { withVSCode } from "./harness.mjs";

const rowIn = (page, paneTitle, text) => pane(page, paneTitle).locator(".monaco-list-row", { hasText: text }).first();

test("I1: an image row in Fresh Files offers Copy Image next to the usual file entries", async () => {
  await withVSCode("i1-image-row-menu", {
    settings: {
      "freshFileExplorer.defaultGroupingMode": "Flat List",
      "freshFileExplorer.flatList.labelStyle": "filename",
    },
    workspace({ stateDir, buildFixtureRepo }) {
      const repo = buildFixtureRepo(join(stateDir, "orbit-shop"));
      mkdirSync(join(repo, "docs"), { recursive: true });
      writeFileSync(join(repo, "docs", "checkout.png"), png(32, [30, 120, 200]));
      return repo;
    },
  }, async page => {
    for (const title of ["orbit-shop", "Outline", "Timeline", "Pinned Items", "Branch Compare"]) {
      await setPaneExpanded(page, title, false);
    }
    await setPaneExpanded(page, "Fresh Files", true);
    await selectTimeWindow(page, "Pending changes");
    const row = rowIn(page, "Fresh Files", "checkout.png");
    await row.waitFor({ timeout: 20000 });
    await row.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Copy Image" }).waitFor({ timeout: 5000 });
    await page.getByRole("menuitem", { name: "Open in Default App" }).waitFor({ timeout: 5000 });
    await page.keyboard.press("Escape");
  });
});
