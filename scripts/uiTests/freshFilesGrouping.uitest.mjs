// Fresh Files grouped by author: each file is listed once, and opening a file reveals its row.

import assert from "node:assert/strict";
import { test } from "node:test";
import { openFile, pane, rowIn, showOnlyPane } from "../demo/vscodeActions.mjs";
import { treeRows, withVSCode } from "./harness.mjs";

test("FG1: grouped by author, a pending file shows once, and opening a file reveals it in its group", async () => {
  await withVSCode("fg1-fresh-files-grouping", {
    settings: { "freshFileExplorer.defaultGroupingMode": "Author", "freshFileExplorer.autoExpandDepth": 3 },
  }, async page => {
    await showOnlyPane(page, "Fresh Files");
    await rowIn(page, "Fresh Files", "giftCards.ts").waitFor({ timeout: 30000 });
    await rowIn(page, "Fresh Files", "tax.ts").waitFor({ timeout: 30000 });
    await page.waitForTimeout(3000); // a reveal during the startup refreshes is dropped

    const labels = (await treeRows(page, "Fresh Files")).map(r => r.label);
    assert.deepEqual(labels.filter(l => labels.indexOf(l) !== labels.lastIndexOf(l)), [], "no file is listed twice");

    // Committed, then pending: rows of two different groups.
    for (const name of ["tax.ts", "giftCards.ts"]) {
      await openFile(page, name);
      await pane(page, "Fresh Files").locator(".monaco-list-row.selected", { hasText: name }).waitFor({ timeout: 10000 });
    }
  });
});
