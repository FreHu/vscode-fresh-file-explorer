// File nesting in File Structure trees, following the Explorer's explorer.fileNesting settings.

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { openFile, pane, rowIn, runContextMenu, showOnlyPane } from "../demo/vscodeActions.mjs";
import { git, treeRows, withVSCode } from "./harness.mjs";

const NESTING = {
  "explorer.fileNesting.enabled": true,
  "explorer.fileNesting.patterns": { "*.ts": "${capture}.spec.ts, ${capture}.test.ts" },
};

function workspace({ stateDir, buildFixtureRepo }) {
  const repo = buildFixtureRepo(join(stateDir, "orbit-shop"));
  git(repo, "checkout", "-q", "-b", "feature/quotes");
  mkdirSync(join(repo, "src/quotes"));
  for (const name of ["quote.ts", "quote.spec.ts", "quote.test.ts", "lonely.spec.ts"]) {
    writeFileSync(join(repo, "src/quotes", name), `export const name = "${name}";\n`);
  }
  return repo;
}

const checkbox = row => row.locator(".custom-view-tree-node-item-checkbox");

/** Opens a collapsed row. A click that lands during a re-render is lost, so it tries again. */
async function expand(row) {
  for (let attempt = 0; attempt < 5; attempt++) {
    await row.waitFor({ timeout: 10000 });
    if ((await row.getAttribute("aria-expanded")) === "true") { return; }
    await row.locator(".monaco-tl-twistie").click();
    await new Promise(r => setTimeout(r, 700));
  }
  throw new Error("the row didn't expand");
}

async function waitForChecked(row, checked, what) {
  await assert.doesNotReject(async () => {
    const deadline = Date.now() + 10000;
    while ((await checkbox(row).getAttribute("aria-checked")) !== String(checked)) {
      if (Date.now() > deadline) { throw new Error("timed out"); }
      await new Promise(r => setTimeout(r, 100));
    }
  }, `${what} should be ${checked ? "reviewed" : "not reviewed"}`);
}

test("N1: Branch Compare nests specs, and reviewing a file and its specs stays separate", async () => {
  await withVSCode("n1-nesting-branch-compare", {
    settings: { ...NESTING, "freshFileExplorer.branchCompare.autoFollow": true },
    workspace,
  }, async page => {
    await showOnlyPane(page, "Branch Compare");
    const row = text => rowIn(page, "Branch Compare", text);
    await row("quote.spec.ts").waitFor({ timeout: 30000 });

    const rows = await treeRows(page, "Branch Compare");
    const byLabel = label => rows.find(r => r.label === label);
    const parent = byLabel("quote.ts");
    assert.equal(parent.expanded, "true");
    assert.equal(byLabel("quote.spec.ts").level, parent.level + 1);
    assert.equal(byLabel("quote.test.ts").level, parent.level + 1);
    assert.equal(byLabel("lonely.spec.ts").level, parent.level);
    assert.equal(await row("quote.ts").locator(".file-icon").count(), 1, "a file with nested files keeps its file icon");

    // Every nested file reviewed: the parent isn't.
    await checkbox(row("quote.spec.ts")).click();
    await waitForChecked(row("quote.spec.ts"), true, "quote.spec.ts");
    await checkbox(row("quote.test.ts")).click();
    await waitForChecked(row("quote.test.ts"), true, "quote.test.ts");
    await page.waitForTimeout(500);
    await waitForChecked(row("quote.ts"), false, "quote.ts");

    // The parent reviewed: a nested file isn't.
    await checkbox(row("quote.spec.ts")).click();
    await waitForChecked(row("quote.spec.ts"), false, "quote.spec.ts");
    await checkbox(row("quote.ts")).click();
    await waitForChecked(row("quote.ts"), true, "quote.ts");
    await page.waitForTimeout(500);
    await waitForChecked(row("quote.spec.ts"), false, "quote.spec.ts");

    // A folder still covers every file under it, nested ones included, both ways.
    const folder = row(/^quotes/);
    await checkbox(folder).click();
    for (const name of ["quote.ts", "quote.spec.ts", "quote.test.ts", "lonely.spec.ts"]) { await waitForChecked(row(name), true, name); }
    await checkbox(row("quote.spec.ts")).click();
    await waitForChecked(folder, false, "the folder");
    await checkbox(row("quote.spec.ts")).click();
    await waitForChecked(folder, true, "the folder");

    // Collapse All reaches nested files too.
    await runContextMenu(page, row("feature/quotes"), ["Collapse All"]);
    await row("quote.ts").waitFor({ state: "detached", timeout: 10000 });
    await expand(row(/^src/));
    await expand(folder);
    await row("quote.ts").waitFor({ timeout: 10000 });
    assert.equal((await treeRows(page, "Branch Compare")).find(r => r.label === "quote.ts").expanded, "false");
  });
});

test("N2: Fresh Files nests specs, reveals a nested file, and nests a spec created later", async () => {
  await withVSCode("n2-nesting-fresh-files", {
    settings: { ...NESTING, "freshFileExplorer.autoExpandDepth": 0 },
    workspace,
  }, async (page, { stateDir }) => {
    await showOnlyPane(page, "Fresh Files");
    const row = text => rowIn(page, "Fresh Files", text);
    const selected = text => pane(page, "Fresh Files").locator(".monaco-list-row.selected", { hasText: text });
    await row("orbit-shop").waitFor({ timeout: 30000 });

    // Auto-reveal opens the folders down to the nested row, and its parent.
    await page.waitForTimeout(3000); // a reveal during the startup refreshes is dropped
    const reveal = async name => {
      await openFile(page, name);
      await selected(name).waitFor({ timeout: 10000 });
    };
    await reveal("quote.spec.ts");
    await reveal("quote.ts");

    let rows = await treeRows(page, "Fresh Files");
    const level = label => rows.find(r => r.label === label)?.level;
    assert.equal(level("quote.spec.ts"), level("quote.ts") + 1);
    assert.equal(level("lonely.spec.ts"), level("quote.ts"));

    // A row already shown as a leaf expands once it gains a nested file.
    await reveal("tax.ts");
    assert.equal((await treeRows(page, "Fresh Files")).find(r => r.label === "tax.ts").expanded, null);
    writeFileSync(join(stateDir, "orbit-shop/src/cart/tax.spec.ts"), "export {};\n");
    await row("tax.spec.ts").waitFor({ timeout: 15000 });
    rows = await treeRows(page, "Fresh Files");
    assert.equal(level("tax.spec.ts"), level("tax.ts") + 1);
  });
});
