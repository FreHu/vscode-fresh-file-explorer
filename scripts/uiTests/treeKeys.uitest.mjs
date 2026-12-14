// Fresh Files' file shortcuts (Delete, F2, Ctrl+C/X/V) act on rows, never on text typed into the tree's find box.

import assert from "node:assert/strict";
import { test } from "node:test";
import { pane, selectTimeWindow, setPaneExpanded } from "../demo/vscodeActions.mjs";
import { withVSCode } from "./harness.mjs";

test("K1: Delete while typing in the Fresh Files find box edits the text, not the selected file", async () => {
  await withVSCode("k1-find-box-delete", {}, async page => {
    for (const title of ["orbit-shop", "Outline", "Timeline", "Pinned Items", "Branch Compare"]) {
      await setPaneExpanded(page, title, false);
    }
    await setPaneExpanded(page, "Fresh Files", true);
    await selectTimeWindow(page, "Pending changes");
    const row = pane(page, "Fresh Files").locator(".monaco-list-row").last();
    await row.waitFor({ timeout: 20000 });
    await row.click();

    await page.keyboard.press("Control+Alt+F");
    const findInput = pane(page, "Fresh Files").locator(".monaco-tree-type-filter input, .monaco-findInput input").first();
    await findInput.waitFor({ timeout: 5000 });
    await page.keyboard.type("ab");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Delete");
    await page.waitForTimeout(1500);

    assert.equal(await page.locator(".monaco-dialog-box").count(), 0, "no delete confirmation opened");
    assert.equal(await findInput.inputValue(), "a", "Delete removed the character after the cursor");
  });
});
