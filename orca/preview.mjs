// Screenshots the built panel (build/dist/panel.html) in headless Edge, with a stand-in window.orca that
// answers each request from a JSON file. Use it to look at panel states Orca's own `plugin shot`
// can't reach while its window is on screen: other tabs, groupings, settings.
//
//   node orca/preview.mjs --data <dir> --out <png> [--width 420] [--height 900]
//        [--storage key=value ...] [--setting key=value ...] [--titles] [--hover <label text>]
//
// <dir> holds one file per request, named after it (`workspace.current.json`, `compare.load.json`,
// `fresh.load.json`), each either the answer itself or `orca plugin dev request --json` output.
// --storage seeds the panel's localStorage (without its `ffe.` prefix): tab, grouping.compare, ...
// --titles prints every row's tooltip, which a screenshot can't show. --hover shows the card of the first commit row
// whose label holds the text; commit.messages.json feeds the full messages.
import { chromium } from "playwright-core";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { installStubOrca } from "./listing/stubOrca.mjs";

const { values } = parseArgs({
  options: {
    data: { type: "string" },
    out: { type: "string" },
    width: { type: "string", default: "420" },
    height: { type: "string", default: "900" },
    storage: { type: "string", multiple: true, default: [] },
    setting: { type: "string", multiple: true, default: [] },
    titles: { type: "boolean", default: false },
    hover: { type: "string" },
  },
});
if (!values.data || !values.out) {
  console.error("usage: node orca/preview.mjs --data <dir> --out <png> [--storage key=value] [--setting key=value]");
  process.exit(2);
}

const here = fileURLToPath(new URL(".", import.meta.url));
const pairs = list => Object.fromEntries(list.map(p => [p.slice(0, p.indexOf("=")), p.slice(p.indexOf("=") + 1)]));

/** Reads a request's answer, unwrapping `orca plugin dev request --json` output. */
function answer(name) {
  const file = join(values.data, `${name}.json`);
  if (!existsSync(file)) return undefined;
  const json = JSON.parse(readFileSync(file, "utf8"));
  const result = json?.result?.result ?? json;
  // A paged answer (paging.ts) saved from the worker is its text; the stub pages it again itself.
  if (typeof result?.text === "string" && Object.keys(result).every(k => k === "text" || k === "more")) {
    if (result.more) throw new Error(`${name}.json holds the first of ${result.more.parts} parts: save a smaller answer`);
    return JSON.parse(result.text);
  }
  return result;
}

const answers = {};
for (const name of ["workspace.current", "compare.load", "fresh.load", "watch.ensure", "commit.messages", "commit.lines", "refs.list"]) {
  answers[name] = answer(name);
}
answers["watch.ensure"] ??= { watching: true };

// Orca hands the panel every declared setting, at its default until changed.
const manifest = JSON.parse(readFileSync(join(here, "build", "orca-plugin.json"), "utf8"));
const settings = {
  ...Object.fromEntries(manifest.contributes.settings.map(s => [s.key, s.default])),
  ...Object.fromEntries(Object.entries(pairs(values.setting)).map(([k, v]) => [k, v === "true" ? true : v === "false" ? false : v])),
};
const storage = pairs(values.storage);

const browser = await chromium.launch({ channel: "msedge", headless: true });
const page = await browser.newPage({ viewport: { width: Number(values.width), height: Number(values.height) } });
page.on("pageerror", error => console.error(`page error: ${error.message}`));
page.on("console", message => { if (message.type() === "error" || message.type() === "warning") console.error(`console ${message.type()}: ${message.text()}`); });
await page.addInitScript(installStubOrca, { answers, settings, storage });

await page.goto(pathToFileURL(join(here, "build", "dist", "panel.html")).href);
await page.waitForFunction(() => !document.body.innerText.includes("Reading git"), undefined, { timeout: 5000 }).catch(() => undefined);
if (values.hover) {
  await page.locator(".tree .row .label", { hasText: values.hover }).first().hover();
  await page.locator('[role="tooltip"]').waitFor({ timeout: 3000 });
}
await page.screenshot({ path: values.out });
if (values.titles) {
  // Tooltips never show in a headless screenshot: print each row label's instead. Commit rows have a hover card (--hover).
  await page.waitForTimeout(300);
  for (const title of await page.locator(".tree .row .label[title]").evaluateAll(els => els.map(e => e.title))) console.log(`--- ${title}`);
}
await browser.close();
console.log(`Saved ${values.out}`);
