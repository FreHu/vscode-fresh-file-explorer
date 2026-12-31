// Shared by the CodeStonks scenes: opens the panel on the generated repos and sets it up.

import { join } from "node:path";
import { buildGeneratedRepos } from "./generatedHistory.mjs";
import { runCommand } from "./vscodeActions.mjs";

const SECTIONS = ["FileCount", "RepoLines", "FilesChanged", "LinesChanged", "AiShare", "TestShare", "Authors", "AuthorConcentration", "Velocity", "Churn", "CommitSize", "ActivityHeatmap", "Hotspots"];

/** What every CodeStonks scene shares: the made-up repos, and a time window that covers their year. */
export const STONKS_SCENE = {
  settings: { "workbench.activityBar.location": "hidden", "freshFileExplorer.timeWindows": ["1mo", "1y"] },
  workspace: ({ stateDir }) => buildGeneratedRepos(join(stateDir, "orbit")),
};

/** Opens CodeStonks over the whole year. Returns the panel's frame. */
export async function openStonks(page) {
  await runCommand(page, "View: Close Primary Side Bar");
  await runCommand(page, "CodeStonks");
  const frame = page.frameLocator("iframe.webview.ready").frameLocator("#active-frame");
  await frame.locator("#chart #hitArea").waitFor({ timeout: 40000 });
  await frame.locator(".watchlist-row .commit-hash").nth(2).waitFor({ timeout: 20000 });
  await frame.locator("#timeWindowSelect").selectOption({ label: "1 year" });
  return frame;
}

/** Charts one repo with exactly these sections, and waits until its lines are counted. */
export async function showCharts(page, frame, { repo, axis, sections, compare = [] }) {
  await frame.locator(".watchlist-row", { hasText: repo }).locator(".repo-name").click();
  await frame.locator("#xAxisSelect").selectOption(axis);
  await frame.locator("#toggleCompareRepos").setChecked(compare.length > 0, { force: true }).catch(() => { /* Off already, and disabled per commit. */ });
  for (const name of compare) { await frame.locator(".watchlist-row", { hasText: name }).locator(".compare-cb").check(); }
  // On first, then off: with none left the panel would show its empty state in between.
  for (const on of [true, false]) {
    for (const name of SECTIONS.filter(s => sections.includes(s) === on)) {
      const toggle = frame.locator(`#toggle${name}`);
      if (await toggle.isChecked() !== on) { await toggle.setChecked(on, { force: true }); }
    }
  }
  await frame.locator("#chart .section-max, #chart text").first().waitFor();
  await frame.locator("#chart text", { hasText: /counting/ }).first().waitFor({ state: "detached", timeout: 60000 });
  // The sidebar can be taller than the window, and ticking a box scrolls to it.
  await frame.locator("body").evaluate(body => body.ownerDocument.defaultView.scrollTo(0, 0));
  await page.waitForTimeout(400);
}

/** Moves the mouse to a place on the time axis, 0–1, so the tooltip shows. */
export async function hoverChart(page, frame, at, y = 40) {
  const box = await frame.locator("#chart #hitArea").boundingBox();
  await page.mouse.move(box.x + box.width * at - 3, box.y + y);
  await page.mouse.move(box.x + box.width * at, box.y + y);
  await frame.locator("#tooltip").waitFor();
  await page.waitForTimeout(200);
}

/** Screenshots the panel without its sidebar. */
export async function shootCharts(page, frame) {
  const body = await frame.locator("body").boundingBox();
  const charts = await frame.locator(".chart-area").boundingBox();
  const bottom = Math.min(charts.y + charts.height, body.y + body.height);
  return page.screenshot({ clip: { x: body.x, y: body.y, width: charts.x + charts.width - body.x, height: bottom - body.y } });
}

/** Screenshots the whole panel, sidebar included, always at the same size. */
export async function shootPanel(page) {
  return page.screenshot({ clip: await page.locator("iframe.webview.ready").boundingBox() });
}
