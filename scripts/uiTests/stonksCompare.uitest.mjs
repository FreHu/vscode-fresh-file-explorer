// CodeStonks over two repos: comparing them, and the message for a time window without commits.

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { runCommand } from "../demo/vscodeActions.mjs";
import { git, withVSCode } from "./harness.mjs";

test("S3: a quiet repo offers a longer time window, and is compared on its own days too", async () => {
  await withVSCode("s3-stonks-compare", {
    window: { width: 1300, height: 950 },
    settings: { "freshFileExplorer.timeWindows": ["1d", "1w", "1mo"] },
    workspace({ stateDir }) {
      const root = join(stateDir, "shop");
      rmSync(root, { recursive: true, force: true });
      const repo = (name, commits) => {
        const dir = join(root, name);
        mkdirSync(dir, { recursive: true });
        git(dir, "init", "-q", "-b", "main");
        for (const [daysAgo, file, lines, trailer] of commits) {
          writeFileSync(join(dir, file), "row\n".repeat(lines));
          git(dir, "add", "-A");
          git(dir, "-c", "user.name=Ada Okafor", "-c", "user.email=ada@example.com", "commit", "-q", "-m", `Add ${file}`,
            ...(trailer ? ["-m", trailer] : []), "--date", new Date(Date.now() - daysAgo * 86_400_000).toISOString());
        }
      };
      repo("alpha", [[0, "a.ts", 10]]);
      repo("quiet", [[5, "b.ts", 30], [3, "c.ts", 10, "Co-Authored-By: Claude <noreply@anthropic.com>"]]);
      return root;
    },
  }, async page => {
    await runCommand(page, "CodeStonks");
    const frame = page.frameLocator("iframe.webview.ready").frameLocator("#active-frame");
    const row = name => frame.locator(".watchlist-row", { hasText: name });
    await row("quiet").waitFor({ timeout: 30000 });
    await frame.locator("#timeWindowSelect").selectOption({ label: "1 day" });
    await row("quiet").locator(".repo-name").click();
    await frame.locator("#empty", { hasText: /No commits in .*quiet within 1 day.*newest one is from/s }).waitFor({ timeout: 10000 });
    await frame.locator("#empty button", { hasText: "Show 1 week" }).click();
    await frame.locator("#chart #hitArea").waitFor({ timeout: 10000 });

    // alpha has one day, quiet two others: the axis has all three.
    await row("alpha").locator(".repo-name").click();
    await frame.locator("#xAxisSelect").selectOption("day");
    await frame.locator("#toggleCompareRepos").check();
    await row("quiet").locator(".compare-cb").check();
    await frame.locator("#toggleAiShare").check();
    const compared = frame.locator("#chart path.compared");
    await frame.locator("#chart path.compared").nth(3).waitFor({ state: "attached", timeout: 10000 });
    const box = await frame.locator("#chart #hitArea").boundingBox();
    await page.mouse.move(box.x + box.width / 2 - 3, box.y + 30);
    await page.mouse.move(box.x + box.width / 2, box.y + 30);
    await frame.locator("#tooltip", { hasText: /alpha.*quiet.*AI-assisted:\s*–\s*100%/s }).waitFor({ timeout: 5000 });

    // Only charts that can't compare: a hint says so. None at all: the chart says so.
    await frame.locator("#toggleAiShare").uncheck();
    await frame.locator("#toggleFileCount").uncheck();
    await frame.locator("#compareHint").waitFor({ timeout: 5000 });
    if (await compared.count() > 0) { throw new Error("still comparing"); }
    await frame.locator("#toggleFilesChanged").uncheck();
    await frame.locator("#empty", { hasText: "No chart is ticked" }).waitFor({ timeout: 5000 });
  });
});
