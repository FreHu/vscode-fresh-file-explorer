// Line counts of committed files: counted after the tree has drawn, for the commits whose rows show.

import { join } from "node:path";
import { test } from "node:test";
import { pane, rowIn, runContextMenu, showOnlyPane } from "../demo/vscodeActions.mjs";
import { git, withVSCode } from "./harness.mjs";
import { mkdirSync, writeFileSync } from "node:fs";

const lines = (n, word) => Array.from({ length: n }, (_, i) => `${word} ${i}\n`).join("");

test("L1: files and commits' files show their own line counts, in Branch Compare and Fresh Files", async () => {
  await withVSCode("l1-line-counts", {
    settings: {
      "freshFileExplorer.branchCompare.autoFollow": true,
      "freshFileExplorer.autoExpandDepth": 3,
    },
    workspace({ stateDir, buildFixtureRepo }) {
      const repo = buildFixtureRepo(join(stateDir, "orbit-shop"));
      git(repo, "checkout", "-q", "-b", "feature/counts");
      const commit = (content, message) => {
        writeFileSync(join(repo, "audit", "tally.txt"), content);
        git(repo, "add", "audit");
        git(repo, "-c", "user.name=Ada Okafor", "-c", "user.email=ada@example.com", "commit", "-q", "-m", message);
      };
      mkdirSync(join(repo, "audit"));
      commit(lines(30, "row"), "Start the tally");
      commit(lines(30, "row") + lines(4, "extra"), "Extend the tally");
      return repo;
    },
  }, async page => {
    // Fresh Files: the newest change. The folder's sum shows once its files are counted.
    await showOnlyPane(page, "Fresh Files");
    await rowIn(page, "Fresh Files", "tally.txt").filter({ hasText: /\+4(?!\d)/ }).waitFor({ timeout: 30000 });
    await rowIn(page, "Fresh Files", "audit").filter({ hasText: /\+4(?!\d)/ }).first().waitFor({ timeout: 10000 });

    // Branch Compare: the whole range, then each commit's own.
    await showOnlyPane(page, "Branch Compare");
    const section = rowIn(page, "Branch Compare", "feature/counts");
    await section.waitFor({ timeout: 30000 });
    await rowIn(page, "Branch Compare", "tally.txt").filter({ hasText: "+34" }).waitFor({ timeout: 20000 });
    await runContextMenu(page, section, ["Group By", "Commit Hash"]);
    await rowIn(page, "Branch Compare", "tally.txt").filter({ hasText: /\+4(?!\d)/ }).waitFor({ timeout: 20000 });
    await pane(page, "Branch Compare").locator(".monaco-list-row", { hasText: /tally\.txt.*\+30/ }).waitFor({ timeout: 20000 });
    // A commit's row sums its files: the first one also has the fixture's staged server.ts.
    await rowIn(page, "Branch Compare", "Extend the tally").filter({ hasText: /\+4(?!\d)/ }).waitFor({ timeout: 10000 });
    await rowIn(page, "Branch Compare", "Start the tally").filter({ hasText: "+33 -1" }).waitFor({ timeout: 10000 });
    if (process.env.LINES_SHOT) await page.screenshot({ path: process.env.LINES_SHOT });
  });
});
