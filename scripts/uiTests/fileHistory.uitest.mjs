// File History's diffs: the words that changed within an edited line are marked.

import assert from "node:assert/strict";
import { test } from "node:test";
import { HISTORY_SETTINGS, openFileHistory } from "../demo/scenes/fileHistory.mjs";
import { withVSCode } from "./harness.mjs";

test("H1: an opened commit marks the words that changed, and keeps them through a search", async () => {
  await withVSCode("h1-word-marks", { settings: HISTORY_SETTINGS }, async page => {
    const frame = await openFileHistory(page);
    const marked = () => frame.locator("body").evaluate(() =>
      ["ffe-word-deleted", "ffe-word-added"].map(name => [...CSS.highlights.get(name)].map(String)));
    assert.deepEqual(await marked(), [[], []], "nothing is marked before a commit is opened");

    const row = frame.locator(".commit-row", { hasText: "Retry failed payments" });
    await row.locator(".commit-header").click();
    await row.locator(".diff-add").first().waitFor();
    assert.deepEqual(await marked(), [["const"], ["let"]]);
    if (process.env.HISTORY_SHOT) await row.locator(".hunk").evaluate(el => el.scrollIntoView({ block: "end" }));
    if (process.env.HISTORY_SHOT) await page.screenshot({ path: process.env.HISTORY_SHOT });

    await frame.locator("#searchInput").fill("gateway.charge");
    await row.locator("mark.hl").first().waitFor();
    const [deleted, added] = await marked();
    assert.ok(deleted.includes("const") && added.includes("let"), `marks after a search: ${deleted} / ${added}`);
  });
});
