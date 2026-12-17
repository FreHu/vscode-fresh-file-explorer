// Screenshots the built panel (dist/panel.html) in headless Edge, with a stand-in window.orca that
// answers each request from a JSON file. Use it to look at panel states Orca's own `plugin shot`
// can't reach while its window is on screen: other tabs, groupings, settings.
//
//   node orca/preview.mjs --data <dir> --out <png> [--width 420] [--height 900]
//        [--storage key=value ...] [--setting key=value ...]
//
// <dir> holds one file per request, named after it (`workspace.current.json`, `compare.load.json`,
// `fresh.load.json`), each either the answer itself or `orca plugin dev request --json` output.
// --storage seeds the panel's localStorage (without its `ffe.` prefix): tab, grouping.compare, ...
import { chromium } from "playwright-core";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    data: { type: "string" },
    out: { type: "string" },
    width: { type: "string", default: "420" },
    height: { type: "string", default: "900" },
    storage: { type: "string", multiple: true, default: [] },
    setting: { type: "string", multiple: true, default: [] },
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
  return json?.result?.result ?? json;
}

const answers = {};
for (const name of ["workspace.current", "compare.load", "fresh.load", "watch.ensure"]) {
  answers[name] = answer(name);
}
answers["watch.ensure"] ??= { watching: true };

const settings = Object.fromEntries(Object.entries(pairs(values.setting)).map(([k, v]) => [k, v === "true" ? true : v === "false" ? false : v]));
const storage = pairs(values.storage);

const browser = await chromium.launch({ channel: "msedge", headless: true });
const page = await browser.newPage({ viewport: { width: Number(values.width), height: Number(values.height) } });
page.on("pageerror", error => console.error(`page error: ${error.message}`));
page.on("console", message => { if (message.type() === "error" || message.type() === "warning") console.error(`console ${message.type()}: ${message.text()}`); });
await page.addInitScript(({ answers, settings, storage }) => {
  for (const [key, value] of Object.entries(storage)) localStorage.setItem(`ffe.${key}`, value);
  // Orca's frame shell sets these; the values approximate its default dark theme.
  document.addEventListener("DOMContentLoaded", () => {
    document.documentElement.classList.add("dark");
    const style = document.createElement("style");
    style.textContent = `:root {
      --orca-background: #0a0a0a; --orca-foreground: #e5e5e5; --orca-card: #171717;
      --orca-muted: #262626; --orca-muted-foreground: #a3a3a3; --orca-accent: #262626;
      --orca-border: #262626; --orca-input: #333333; --orca-ring: #737373;
      --orca-secondary: #262626; --orca-secondary-foreground: #e5e5e5;
      --orca-primary: #e5e5e5; --orca-primary-foreground: #171717;
      --orca-font-sans: "Segoe UI", system-ui, sans-serif; --orca-font-mono: Consolas, monospace;
    }`;
    document.head.prepend(style);
  });
  const disposable = { dispose() {} };
  window.orca = {
    plugin: {
      request: async name => {
        if (!(name in answers) || answers[name] === undefined) throw new Error(`preview has no answer for ${name}`);
        return answers[name];
      },
      on: () => disposable,
    },
    // Orca sends the current context to each new subscriber right away.
    on: (event, handler) => { if (event === "workspace.changed") setTimeout(() => handler({ context: {} }), 0); return disposable; },
    settings: { get: async () => settings, onDidChange: () => disposable },
  };
}, { answers, settings, storage });

await page.goto(pathToFileURL(join(here, "dist", "panel.html")).href);
await page.waitForFunction(() => !document.body.innerText.includes("Reading git"), undefined, { timeout: 5000 }).catch(() => undefined);
await page.screenshot({ path: values.out });
await browser.close();
console.log(`Saved ${values.out}`);
