// Makes the plugin's listing images (orca/assets/cover.png, screenshot-*.png) from the built plugin
// and the demo's fixture workspace, whose authors are made up: no real name or repo shows. Needs
// `npm run build:orca` first and Microsoft Edge (Playwright drives it headless).
//
//   node orca/listing/listing.mjs
import * as esbuild from "esbuild";
import { chromium } from "playwright-core";
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildSubmoduleWorkspace } from "../../scripts/demo/fixtureRepo.mjs";
import { installStubOrca } from "./stubOrca.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));
const dist = join(here, "..", "build", "dist");
const assets = join(here, "..", "assets");
const WIDTH = 1280;
const HEIGHT = 800;
const PANEL_WIDTH = 420;

/** Bundles data.ts (TypeScript, importing the extension's core) and imports it. */
async function loadCollector() {
  const { outputFiles } = await esbuild.build({
    entryPoints: [join(here, "data.ts")],
    bundle: true,
    write: false,
    platform: "node",
    format: "esm",
    logLevel: "warning",
  });
  return import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString("base64")}`);
}

const root = mkdtempSync(join(tmpdir(), "ffe-listing-"));
const workspace = join(root, "shop-workspace");
buildSubmoduleWorkspace(workspace);
const { collect } = await loadCollector();
const data = await collect(workspace, "shop-workspace", {
  target: "HEAD~5",
  release: "v1.0.0",
  days: 7,
  historyRepo: "orbit-shop",
  historyPath: "src/checkout/payment.ts",
});
rmSync(root, { recursive: true, force: true });

const answers = {
  "workspace.current": data.workspace,
  "compare.load": data.compare,
  [`compare.load ${JSON.stringify({ source: "", target: "v1.0.0" })}`]: data.releaseCompare,
  "fresh.load": data.fresh,
  "watch.ensure": { watching: true },
};
const display = { showAuthor: true, showDate: true, dateFormat: "relative", showGitCommand: false };
const historyAnswer = { ...data.history, mode: "fileHistory", display };

/** Lays out Orca's window as the listing shows it: File History as the editor, the panel in the right sidebar. */
function windowPage({ left }) {
  const panel = pathToFileURL(join(dist, "panel.html")).href;
  const history = pathToFileURL(join(dist, "history.html")).href;
  const diff = pathToFileURL(join(dist, "diff.html")).href;
  const editor = left === "diff"
    ? `<div class="tab">Diff.ffediff</div><iframe id="diff" src="${diff}"></iframe>`
    : left === "history"
    ? `<div class="tab">payment.ts.ffehistory</div><iframe id="history" src="${history}"></iframe>`
    : `<div class="hero"><h1>Fresh File Explorer</h1><p>See what you and your agents changed, across every repo.</p>
       <ul><li>Everything since a branch, tag or commit, or in the last few days</li><li>Updates live as agents edit</li><li>In a bot's workspace, shows the projects you pick for it</li><li>Diffs and full history, one click away</li></ul></div>`;
  return `<!DOCTYPE html><html><head><style>
    body { margin: 0; background: #0a0a0a; color: #e5e5e5; font-family: "Segoe UI", system-ui, sans-serif; display: flex; height: ${HEIGHT}px; width: ${WIDTH}px; overflow: hidden; }
    .editor { flex: 1; display: flex; flex-direction: column; min-width: 0; }
    .tab { padding: 8px 16px; font-size: 13px; color: #a3a3a3; border-bottom: 1px solid #262626; }
    iframe { border: 0; flex: 1; width: 100%; background: #0a0a0a; }
    #panel { flex: 0 0 ${PANEL_WIDTH}px; border-left: 1px solid #262626; }
    .hero { margin: auto 64px; }
    .hero h1 { font-size: 52px; margin: 0 0 16px; font-weight: 600; }
    .hero p { font-size: 22px; color: #a3a3a3; margin: 0 0 28px; max-width: 640px; line-height: 1.4; }
    .hero ul { font-size: 19px; line-height: 1.9; margin: 0; padding-left: 22px; color: #d4d4d4; }
  </style></head><body><div class="editor">${editor}</div><iframe id="panel" src="${panel}"></iframe></body></html>`;
}

// The Compare shots keep two comparisons, "since the release" folded above the rolling HEAD~5,
// saved under the fixture workspace's folder as the panel saves them.
const twoComparisons = {
  [`comparisons:${data.workspace.root}`]: JSON.stringify([
    { id: "release", source: "", target: "v1.0.0" },
    { id: "main", source: "", target: "HEAD~5" },
  ]),
};
const SHOTS = [
  {
    file: "cover.png",
    left: "hero",
    storage: { tab: "compare", ...twoComparisons, "grouping.compare": "File Structure", heatmap: "true" },
    foldFirst: true,
  },
  {
    file: "screenshot-1.png",
    left: "diff",
    storage: { tab: "compare", ...twoComparisons, "grouping.compare": "File Structure", heatmap: "false" },
    foldFirst: true,
  },
  {
    file: "screenshot-2.png",
    left: "history",
    storage: { tab: "fresh", window: data.freshWindow, "grouping.fresh": "Commit Hash", heatmap: "true" },
  },
  {
    file: "screenshot-3.png",
    left: "diff",
    storage: { tab: "fresh", window: data.freshWindow, "grouping.fresh": "Author", heatmap: "false" },
    settings: { sideBySideDiffs: true },
  },
];

const layoutFile = join(dist, "..", "listing-window.html");
const browser = await chromium.launch({ channel: "msedge", headless: true });
for (const shot of SHOTS) {
  const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } });
  page.on("pageerror", error => console.error(`${shot.file}: ${error.message}`));
  await page.addInitScript(installStubOrca, {
    answers: { ...answers, "history.load": { ...historyAnswer, display: { ...display, ...shot.settings } }, "diff.load": { ...data.diff, display } },
    commitLines: data.commitLines,
    diffRequest: data.diffRequest,
    settings: shot.settings ?? {},
    storage: shot.storage,
    historyRequest: { repo: "orbit-shop", path: "src/checkout/payment.ts" },
  });
  // Only a file URL page can frame the plugin's file URL pages; the init script runs in each frame.
  writeFileSync(layoutFile, windowPage(shot));
  await page.goto(pathToFileURL(layoutFile).href);
  const panel = page.frameLocator("#panel");
  await panel.locator(".row").first().waitFor({ timeout: 10_000 });
  if (shot.foldFirst) {
    const section = panel.locator("section.comparison-section").first();
    await section.getByRole("button", { name: "Fold" }).click();
  }
  if (shot.left === "diff") {
    await page.frameLocator("#diff").locator(".added").first().waitFor({ timeout: 10_000 });
  }
  if (shot.left === "history") {
    const history = page.frameLocator("#history");
    await history.locator(".commit-row").first().waitFor({ timeout: 10_000 });
    // Open the newest commit's change, as a reader would.
    await history.locator(".commit-row .commit-header").nth(0).click();
  }
  await page.waitForTimeout(300);
  const out = join(assets, shot.file);
  await page.screenshot({ path: out });
  console.log(`${shot.file}: ${Math.round(statSync(out).size / 1024)} KB`);
  await page.close();
}
await browser.close();
rmSync(layoutFile, { force: true });
