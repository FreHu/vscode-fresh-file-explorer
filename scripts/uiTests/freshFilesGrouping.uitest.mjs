// Fresh Files grouped and filtered by author: each file is listed once, opening one reveals it, and filters look past hidden commits.

import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { openFile, pane, rowIn, runCommand, showOnlyPane } from "../demo/vscodeActions.mjs";
import { git, treeRows, withVSCode } from "./harness.mjs";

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

test("FG2: hiding an author shows a file by the newest change below theirs, and the list still offers them", async () => {
  await withVSCode("fg2-filter-looks-past", {
    settings: { "freshFileExplorer.autoExpandDepth": 3 },
    workspace({ stateDir, buildFixtureRepo }) {
      const repo = buildFixtureRepo(join(stateDir, "orbit-shop"));
      // Bo reformats Ada's file last.
      appendFileSync(join(repo, "src/cart/tax.ts"), "\n");
      git(repo, "-c", "user.name=Bo Lindqvist", "-c", "user.email=bo@example.com", "commit", "-q", "-m", "Reformat", "--", "src/cart/tax.ts");
      return repo;
    },
  }, async page => {
    await showOnlyPane(page, "Fresh Files");
    const tax = rowIn(page, "Fresh Files", "tax.ts");
    await tax.filter({ hasText: "Bo Lindqvist" }).waitFor({ timeout: 30000 });
    await rowIn(page, "Fresh Files", "retry.ts").waitFor({ timeout: 10000 });
    await page.waitForTimeout(2000); // startup refreshes redraw the tree

    const bo = page.locator(".quick-input-list .monaco-list-row", { hasText: "Bo Lindqvist" });
    await runCommand(page, "Fresh File Explorer: Filter by Author");
    await bo.locator("[role=checkbox], .quick-input-list-checkbox").first().click();
    await page.locator(".quick-input-widget .monaco-button", { hasText: "OK" }).click();
    await tax.filter({ hasText: "Ada Okafor" }).waitFor({ timeout: 10000 });
    await rowIn(page, "Fresh Files", "retry.ts").waitFor({ state: "detached", timeout: 10000 }); // only Bo changed it

    await runCommand(page, "Fresh File Explorer: Filter by Author");
    await bo.waitFor({ timeout: 10000 });
  });
});
