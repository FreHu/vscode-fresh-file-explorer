// Copy Contents is on every file row: an image goes on the clipboard as a picture, a text file as its text.

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { png } from "../demo/scenes/agentScreenshots.mjs";
import { pane, runMenuItem, selectTimeWindow, setPaneExpanded } from "../demo/vscodeActions.mjs";
import { withVSCode } from "./harness.mjs";

const rowIn = (page, paneTitle, text) => pane(page, paneTitle).locator(".monaco-list-row", { hasText: text }).first();

/** The fixture repo plus two uncommitted files in `docs/`: an image and a text file. */
function withDocs({ stateDir, buildFixtureRepo }) {
  const repo = buildFixtureRepo(join(stateDir, "orbit-shop"));
  mkdirSync(join(repo, "docs"), { recursive: true });
  writeFileSync(join(repo, "docs", "checkout.png"), png(32, [30, 120, 200]));
  writeFileSync(join(repo, "docs", "notes.md"), "Copy me: čaj ☕\n");
  return repo;
}

const SETTINGS = {
  "freshFileExplorer.defaultGroupingMode": "Flat List",
  "freshFileExplorer.flatList.labelStyle": "filename",
};

async function pendingFreshFiles(page) {
  for (const title of ["orbit-shop", "Outline", "Timeline", "Pinned Items", "Branch Compare"]) {
    await setPaneExpanded(page, title, false);
  }
  await setPaneExpanded(page, "Fresh Files", true);
  await selectTimeWindow(page, "Pending changes");
  // The repo row gains its branch once the git extension has read HEAD, and that redraws the whole
  // tree. A redraw drops every row handle in the extension host until the rows are fetched again,
  // so a menu entry run during it gets no item. Waiting for the branch puts the menu after it.
  await rowIn(page, "Fresh Files", "orbit-shop").filter({ hasText: "main" }).waitFor({ timeout: 20000 });
}

test("CC1: an image row in Fresh Files offers Copy Contents next to the usual file entries", async () => {
  await withVSCode("cc1-image-row-menu", { settings: SETTINGS, workspace: withDocs }, async page => {
    await pendingFreshFiles(page);
    const row = rowIn(page, "Fresh Files", "checkout.png");
    await row.waitFor({ timeout: 20000 });
    await row.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Copy Contents" }).waitFor({ timeout: 5000 });
    await page.getByRole("menuitem", { name: "Open in Default App" }).waitFor({ timeout: 5000 });
    await page.keyboard.press("Escape");
  });
});

test("CC2: Copy Contents on a text file puts its text on the clipboard", async () => {
  await withVSCode("cc2-copy-text", { settings: SETTINGS, workspace: withDocs }, async page => {
    await pendingFreshFiles(page);
    const row = rowIn(page, "Fresh Files", "notes.md");
    await row.waitFor({ timeout: 20000 });
    await row.click({ button: "right" });
    await runMenuItem(page, "Copy Contents");
    // The status bar confirms the copy ran; without it the paste below reads an empty clipboard.
    await page.locator(".statusbar", { hasText: "Copied the text of notes.md" }).waitFor({ timeout: 5000 });

    // Paste into a new untitled editor and read it back.
    await page.keyboard.press("Control+N");
    const editor = page.locator(".editor-instance .monaco-editor").first();
    await editor.waitFor({ timeout: 5000 });
    await page.keyboard.press("Control+V");
    await page.waitForTimeout(500);
    // The editor renders spaces as non-breaking ones.
    const pasted = (await editor.locator(".view-lines").innerText()).replace(/\u00a0/g, " ");
    assert.match(pasted, /Copy me: čaj ☕/);
  });
});
