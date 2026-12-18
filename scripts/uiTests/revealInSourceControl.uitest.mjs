// Reveal in Source Control View switches to that view only for a file it lists: one with uncommitted changes.

import assert from "node:assert/strict";
import { test } from "node:test";
import { pane, runMenuItem, selectTimeWindow, setPaneExpanded } from "../demo/vscodeActions.mjs";
import { withVSCode } from "./harness.mjs";

const rowIn = (page, paneTitle, text) => pane(page, paneTitle).locator(".monaco-list-row", { hasText: text }).first();
const sidebarTitle = page => page.locator(".part.sidebar .composite.title").first();

async function reveal(page, paneTitle, fileName) {
  const row = rowIn(page, paneTitle, fileName);
  await row.waitFor({ timeout: 20000 });
  await row.click({ button: "right" });
  await runMenuItem(page, "Reveal in Source Control View");
}

test("SC1: an unchanged file says so and stays in the Explorer; a changed one opens Source Control", async () => {
  await withVSCode("r1-reveal-in-scm", {
    settings: {
      "freshFileExplorer.defaultGroupingMode": "Flat List",
      "freshFileExplorer.flatList.labelStyle": "filename",
    },
  }, async page => {
    for (const title of ["Outline", "Timeline", "Pinned Items", "Branch Compare"]) {
      await setPaneExpanded(page, title, false);
    }
    await setPaneExpanded(page, "orbit-shop", true);
    await setPaneExpanded(page, "Fresh Files", true);
    await selectTimeWindow(page, "Pending changes");
    // The menu entry in the Explorer needs the git extension to have opened the repo. The repo row
    // gains its branch once it has, and that redraws the tree, so the right-click comes after it.
    await rowIn(page, "Fresh Files", "payment.ts").waitFor({ timeout: 20000 });
    await rowIn(page, "Fresh Files", "orbit-shop").filter({ hasText: "main" }).waitFor({ timeout: 20000 });

    await reveal(page, "orbit-shop", "package.json");
    await page.locator(".notifications-toasts", { hasText: "package.json has no uncommitted changes" }).waitFor({ timeout: 10000 });
    assert.match(await sidebarTitle(page).innerText(), /explorer/i, "still in the Explorer");

    await reveal(page, "Fresh Files", "payment.ts");
    await page.waitForFunction(() => /source control/i.test(document.querySelector(".part.sidebar .composite.title")?.textContent ?? ""), null, { timeout: 10000 });
  });
});
