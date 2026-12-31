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
      git(repo, "-c", "user.name=Ada Okafor", "-c", "user.email=ada@example.com", "commit", "-q", "-m", "Start the tally");
      return repo;
    },
  }, async page => {
    await runCommand(page, "CodeStonks");
    const frame = page.frameLocator("iframe.webview.ready").frameLocator("#active-frame");
    const label = frame.locator("#chart text", { hasText: /^Lines changed$/ });
    // The newest commit is the last point, at the right edge.
    const newestTooltip = async (text = "Lines: +37 -0") => {
      const box = await frame.locator("#chart #hitArea").boundingBox();
      await page.mouse.move(box.x + box.width - 4, box.y + box.height / 3);
      await page.mouse.move(box.x + box.width - 2, box.y + box.height / 3);
      await frame.locator("#tooltip", { hasText: text }).waitFor({ timeout: 10000 });
    };
    await frame.locator("#chart #hitArea").waitFor({ timeout: 30000 });
    await frame.locator("#toggleLinesChanged").check({ force: true });
    await label.waitFor({ timeout: 15000 });
    await newestTooltip();

    // Candles need the repo's size as well, and a time-based axis.
    await frame.locator("#toggleRepoLines").check({ force: true });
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
