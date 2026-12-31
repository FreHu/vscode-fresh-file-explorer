// CodeStonks' lines-changed section: counted only once it's switched on, and again after the data reloads.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { runCommand } from "../demo/vscodeActions.mjs";
import { git, withVSCode } from "./harness.mjs";

test("S1: the lines-changed section fills in when switched on, without lockfiles, and survives a time window change", async () => {
  await withVSCode("s1-stonks-lines", {
    window: { width: 1300, height: 900 },
    workspace({ stateDir, buildFixtureRepo }) {
      const repo = buildFixtureRepo(join(stateDir, "orbit-shop"));
      git(repo, "stash", "-q", "--include-untracked");
      mkdirSync(join(repo, "audit"));
      writeFileSync(join(repo, "audit", "tally.txt"), "row\n".repeat(37));
      writeFileSync(join(repo, "audit", "yarn.lock"), "dep\n".repeat(900));
      git(repo, "add", "audit");
      git(repo, "-c", "user.name=Ada Okafor", "-c", "user.email=ada@example.com", "commit", "-q", "-m", "Start the tally", "-m", "Co-Authored-By: Claude <noreply@anthropic.com>");
      return repo;
    },
  }, async page => {
    await runCommand(page, "CodeStonks");
    const frame = page.frameLocator("iframe.webview.ready").frameLocator("#active-frame");
    const label = frame.locator("#chart text", { hasText: /^Lines changed$/ });
    // The newest commit is the last point, at the right edge.
    const newestTooltip = async (text = "Lines: +37 -0") => {
      const tooltip = frame.locator("#tooltip", { hasText: text });
      // Hovers until it shows: a reload hides the chart for a moment.
      for (let tries = 0; tries < 20; tries++) {
        const box = await frame.locator("#chart #hitArea").boundingBox();
        if (box) {
          await page.mouse.move(box.x + box.width - 4, box.y + box.height / 3);
          await page.mouse.move(box.x + box.width - 2, box.y + box.height / 3);
          if (await tooltip.isVisible()) { return; }
        }
        await page.waitForTimeout(500);
      }
      throw new Error(`no tooltip with ${text}`);
    };
    await frame.locator("#chart #hitArea").waitFor({ timeout: 30000 });
    await frame.locator("#toggleLinesChanged").check();
    await label.waitFor({ timeout: 15000 });
    await newestTooltip();

    await frame.locator("#toggleAiShare").check();
    await newestTooltip(/AI-assisted: yes \(last 50 commits: \d+% of lines\)/);
    await frame.locator("#toggleTestShare").check();
    await newestTooltip(/Tests: 0 of 0 code lines/);

    await frame.locator("#toggleCommitSize").check();
    await frame.locator("#commitSizeWindowSize").fill("2");
    await frame.locator("#commitSizeWindowSize").press("Enter");
    await newestTooltip(/Commit size: median [\d.]+ lines \(last 2 commits\)/);
    await frame.locator("#commitSizeUnit").selectOption("files");
    await newestTooltip(/Commit size: median 2 files \(last 2 commits\)/);
    await frame.locator("#toggleCommitSize").uncheck();

    // Candles need the repo's size as well, and a time-based axis.
    await frame.locator("#toggleRepoLines").check();
    await frame.locator("#xAxisSelect").selectOption("day");
    await newestTooltip(/Lines in repo: [\d,]+ → [\d,]+/);
    await frame.locator("#xAxisSelect").selectOption("commit");

    const windows = frame.locator("#timeWindowSelect");
    const other = await windows.locator("option:not(:checked)").last().getAttribute("value");
    await windows.selectOption(other);
    await label.waitFor({ timeout: 15000 });
    await newestTooltip();
  });
});

test("S2: a hotspot dot shows its numbers and opens the file's history, with no other section on", async () => {
  await withVSCode("s2-stonks-hotspots", {
    window: { width: 1300, height: 900 },
    workspace({ stateDir, buildFixtureRepo }) {
      const repo = buildFixtureRepo(join(stateDir, "orbit-shop"));
      git(repo, "stash", "-q", "--include-untracked");
      for (const [i, name] of ["ledger.txt", "ledger.txt", "accounts.txt"].entries()) {
        if (name === "accounts.txt") { git(repo, "mv", "ledger.txt", name); }
        writeFileSync(join(repo, name), Array.from({ length: 40 * (i + 1) }, (_, n) => `row ${n}\n`).join(""));
        git(repo, "add", "-A");
        git(repo, "-c", "user.name=Ada Okafor", "-c", "user.email=ada@example.com", "commit", "-q", "-m", `Ledger ${i}`);
      }
      return repo;
    },
  }, async (page, { stateDir }) => {
    await runCommand(page, "CodeStonks");
    const frame = page.frameLocator("iframe.webview.ready").frameLocator("#active-frame");
    await frame.locator("#chart #hitArea").waitFor({ timeout: 30000 });
    await frame.locator("#toggleHotspots").check();

    // Zoomed into the days before the ledger, it isn't a hotspot; zoomed out again, it is.
    const dot = frame.locator('.hotspot[data-path="accounts.txt"]');
    await dot.waitFor({ timeout: 15000 });
    const box = await frame.locator("#chart #hitArea").boundingBox();
    await page.mouse.move(box.x + 2, box.y + 40);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.55, box.y + 40, { steps: 8 });
    await page.mouse.up();
    await dot.waitFor({ state: "detached", timeout: 5000 });
    // A saved file refreshes the panel, but the commits are the same: the zoom stays.
    writeFileSync(join(stateDir, "orbit-shop", "README.md"), "changed\n");
    await page.locator(".explorer-folders-view .monaco-list-row", { hasText: "README.md" }).filter({ hasText: "M" }).waitFor();
    await page.waitForTimeout(3000);
    if (await dot.count() > 0) { throw new Error("saving a file reset the zoom"); }
    await frame.locator("#zoomSelect").selectOption("0");
    await dot.waitFor({ timeout: 5000 });

    // Its title maximizes it, the other sections come back with Esc or when one is switched on.
    const titles = frame.locator("#chart .section-max");
    const maximizeHotspots = async () => {
      await titles.filter({ hasText: "Hotspots" }).click();
      await frame.locator("#chart #hitArea[height='0']").waitFor({ state: "attached", timeout: 5000 });
      if (await titles.count() !== 1 || !(await dot.isVisible())) { throw new Error("not maximized"); }
    };
    await maximizeHotspots();
    await page.keyboard.press("Escape");
    await titles.nth(2).waitFor({ timeout: 5000 });
    await maximizeHotspots();
    await frame.locator("#toggleLinesChanged").check();
    await titles.nth(3).waitFor({ timeout: 5000 });
    await frame.locator("#toggleLinesChanged").uncheck();
    // A title between two sections, where the drag-to-zoom area reaches.
    await titles.filter({ hasText: "Files changed" }).click();
    await frame.locator("#chart .section-max title", { hasText: "Show all" }).waitFor({ state: "attached", timeout: 5000 });
    await titles.first().click();
    await titles.nth(2).waitFor({ timeout: 5000 });

    for (const other of ["FileCount", "FilesChanged"]) { await frame.locator(`#toggle${other}`).uncheck(); }
    // Not forced: something drawn over the dots would take the click.
    await dot.hover();
    await frame.locator("#tooltip", { hasText: /accounts\.txt.*3 commits.*\+120 -0/s }).waitFor({ timeout: 5000 });
    await dot.click();
    await page.locator(".tab", { hasText: "History: accounts.txt" }).waitFor({ timeout: 15000 });
  });
});
