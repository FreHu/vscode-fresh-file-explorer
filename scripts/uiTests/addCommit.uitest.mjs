// Branch Compare's "+ Add commit": pick one commit, however old, and see its own change.

import assert from "node:assert/strict";
import { test } from "node:test";
import { pane, setPaneExpanded } from "../demo/vscodeActions.mjs";
import { openComparisonsPanel } from "../demo/scenes/branchCompareSettings.mjs";
import { withVSCode } from "./harness.mjs";

const rowIn = (page, paneTitle, text) => pane(page, paneTitle).locator(".monaco-list-row", { hasText: text }).first();

test("A1: Add commit on the first commit adds <sha> vs <sha>^ and lists the files it added", async () => {
  await withVSCode("a1-add-commit", {
    settings: { "freshFileExplorer.branchCompare.autoFollow": false },
  }, async page => {
    for (const title of ["orbit-shop", "Outline", "Timeline", "Fresh Files", "Pinned Items"]) {
      await setPaneExpanded(page, title, false);
    }
    await setPaneExpanded(page, "Branch Compare", true);
    const frame = await openComparisonsPanel(page);

    await frame.locator("#addCommitBtn").click();
    const quickInput = page.locator(".quick-input-widget");
    await quickInput.locator(".monaco-list-row").first().waitFor({ timeout: 20000 });
    await page.keyboard.type("Initial project layout");
    const row = quickInput.locator(".monaco-list-row", { hasText: "Initial project layout" }).first();
    await row.waitFor({ timeout: 10000 });
    await row.click();

    const source = frame.locator("tr:not(.draft-row) .ref-input[data-field='source']").last();
    await source.waitFor({ timeout: 10000 });
    const sha = await source.inputValue();
    assert.match(sha, /^[0-9a-f]{7,}$/, "source is the picked commit's SHA");
    assert.equal(await frame.locator("tr:not(.draft-row) .ref-input[data-field='target']").last().inputValue(), `${sha}^`);

    // Removed later in history, so it only shows if the diff is the first commit's own change.
    await rowIn(page, "Branch Compare", "legacyCheckout.ts").waitFor({ timeout: 20000 });
    const section = rowIn(page, "Branch Compare", "Initial project layout");
    await section.waitFor({ timeout: 5000 });
    await frame.locator(".ref-status.valid").nth(1).waitFor({ timeout: 10000 });
    assert.equal(await frame.locator(".ref-status.warning, .ref-status.invalid").count(), 0, "neither side is flagged");
    assert.doesNotMatch(await section.innerText(), /only 1 commit/, "the first commit's own change isn't flagged as short history");
  });
});
