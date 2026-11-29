// Branch Compare grouped by commit: a file row opens the change its commit made, not the whole range.

import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { pane, setPaneExpanded } from "../demo/vscodeActions.mjs";
import { git, withVSCode } from "./harness.mjs";

const rowIn = (page, paneTitle, text) => pane(page, paneTitle).locator(".monaco-list-row", { hasText: text }).first();

function commit(repo, message) {
  git(repo, "-c", "user.name=Ada Okafor", "-c", "user.email=ada@example.com", "commit", "-q", "-am", message);
}

test("C1: grouped by commit, a file opens its commit's diff against the commit's parent", async () => {
  await withVSCode("c1-branch-compare-commit-diff", {
    settings: { "freshFileExplorer.branchCompare.autoFollow": true },
    workspace({ stateDir, buildFixtureRepo }) {
      const repo = buildFixtureRepo(join(stateDir, "orbit-shop"));
      git(repo, "checkout", "-q", "-b", "feature/checkout");
      appendFileSync(join(repo, "README.md"), "\nfirst branch change\n");
      commit(repo, "First README change");
      appendFileSync(join(repo, "README.md"), "\nsecond branch change\n");
      commit(repo, "Second README change");
      return repo;
    },
  }, async page => {
    for (const title of ["orbit-shop", "Outline", "Timeline", "Fresh Files", "Pinned Items"]) {
      await setPaneExpanded(page, title, false);
    }
    await setPaneExpanded(page, "Branch Compare", true);
    const section = rowIn(page, "Branch Compare", "feature/checkout");
    await section.waitFor({ timeout: 30000 });
    await rowIn(page, "Branch Compare", "README.md").waitFor({ timeout: 20000 });

    await section.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Group By" }).click();
    // A mouse click inside the submenu doesn't register here; hovering focuses the entry, Enter runs it.
    await page.getByRole("menuitem", { name: "Commit Hash" }).hover();
    await page.keyboard.press("Enter");
    await rowIn(page, "Branch Compare", "Second README change").waitFor({ timeout: 20000 });

    await rowIn(page, "Branch Compare", "README.md").click();
    const original = page.locator(".monaco-diff-editor .editor.original .view-lines").first();
    await original.waitFor({ timeout: 20000 });
    // The parent of "Second README change" already has the first change; the comparison's base doesn't.
    await assert.doesNotReject(() => original.getByText("first branch change").waitFor({ timeout: 10000 }));
    const modified = page.locator(".monaco-diff-editor .editor.modified .view-lines").first();
    await modified.getByText("second branch change").waitFor({ timeout: 10000 });
    const tab = await page.locator(".tabs-container .tab.active").first().innerText();
    assert.match(tab, /\^/, `tab title should name the commit's parent: ${tab}`);
  });
});
