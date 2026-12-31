// Generates git repos with a long, believable, made-up history, for screenshots of charts over
// time. The same seed gives the same history, dated back from today.
// Usage: node scripts/demo/generatedHistory.mjs [targetDir]

import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const DAY_MS = 86_400_000;
const AI_TRAILER = "Co-Authored-By: Claude <noreply@anthropic.com>";

const PEOPLE = {
  ada: { name: "Ada Okafor", email: "ada@example.com", offset: "+0100" },
  bo: { name: "Bo Lindqvist", email: "bo@example.com", offset: "+0100" },
  carmen: { name: "Carmen Reyes", email: "carmen@example.com", offset: "-0500" },
};

/** Rises from `from` to `to` around `middle`, all in 0–1 of the history's length. */
const rise = (from, to, middle, steepness = 14) => t => from + (to - from) / (1 + Math.exp(-steepness * (t - middle)));

/**
 * Describes the repos of the made-up "orbit" shop. Curves take the time as 0 (a year ago) to 1 (today).
 *
 * @typedef {object} Story
 * @property {number} seed
 * @property {Record<string, number>} team how often each person commits, relative to the others
 * @property {string[]} areas folders under src/, busiest first
 * @property {number} startLines size of the repo when the history starts
 * @property {(t: number) => number} commitsPerWeek
 * @property {(t: number) => number} aiShare chance that a commit has an AI co-author
 * @property {(t: number) => number} testShare test lines as a part of a commit's code lines
 * @property {(t: number) => number} medianLines size of the typical commit
 * @property {{ at: number, message: string, area: string, lines: number, undoAfterDays?: number }[]} [events]
 *   a big addition, taken out again after `undoAfterDays` if given; negative `lines` delete a folder's files
 */

/** @type {Record<string, Story>} */
export const ORBIT = {
  storefront: {
    seed: 7,
    team: { ada: 5, carmen: 4, bo: 1 },
    areas: ["checkout", "catalog", "cart", "search", "account", "legacy"],
    startLines: 14_000,
    commitsPerWeek: rise(11, 24, 0.6),
    aiShare: rise(0.02, 0.9, 0.55),
    testShare: () => 0.12,
    medianLines: rise(34, 46, 0.6),
    events: [
      { at: 0.24, message: "Try the new page builder", area: "builder", lines: 4200, undoAfterDays: 4 },
      { at: 0.46, message: "Remove the legacy storefront", area: "legacy", lines: -1 },
      { at: 0.79, message: "Vendor the icon set", area: "icons", lines: 3100, undoAfterDays: 3 },
    ],
  },
  "payments-api": {
    seed: 21,
    team: { bo: 6, ada: 2 },
    areas: ["payments", "refunds", "ledger", "webhooks", "auth"],
    startLines: 9_000,
    commitsPerWeek: rise(8, 17, 0.65),
    aiShare: rise(0, 0.95, 0.62),
    testShare: rise(0.08, 0.46, 0.6),
    medianLines: rise(40, 95, 0.62),
    events: [{ at: 0.36, message: "Generate clients for every gateway", area: "gateways", lines: 2600, undoAfterDays: 5 }],
  },
  "admin-app": {
    seed: 42,
    team: { carmen: 5, bo: 2 },
    areas: ["orders", "reports", "users", "settings"],
    startLines: 5_000,
    commitsPerWeek: t => 7 + 4 * Math.sin(t * 9),
    aiShare: rise(0, 0.55, 0.8),
    testShare: rise(0.3, 0.2, 0.5),
    medianLines: () => 38,
  },
};

const NOUNS = ["totals", "limits", "filters", "retries", "labels", "routes", "rules", "forms", "queue", "cache", "events", "dates", "errors", "status", "summary"];
const VERBS = ["Add", "Fix", "Simplify", "Rework", "Speed up", "Validate", "Clean up", "Extend", "Split"];

/** Returns random numbers in 0–1 that are the same for the same seed (mulberry32). */
function seededRandom(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Plays one story, and writes it as a `git fast-import` stream. */
function historyStream(/** @type {Story} */ story, days, today) {
  const random = seededRandom(story.seed);
  const pick = list => list[Math.floor(random() * list.length)];
  const weighted = entries => {
    let left = random() * entries.reduce((sum, [, w]) => sum + w, 0);
    return (entries.find(([, w]) => (left -= w) <= 0) ?? entries.at(-1))[0];
  };
  const normal = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());

  /** @type {Map<string, { lines: string[], touches: number }>} */
  const files = new Map();
  const out = [];
  let lineCount = 0;

  const isTest = path => path.endsWith(".test.ts");
  const code = () => `  const ${pick(NOUNS)}${++lineCount} = ${pick(NOUNS)}.${pick(["map", "filter", "find", "sort"])}(${Math.floor(random() * 1000)});`;
  const edit = (path, added, deleted) => {
    const file = files.get(path) ?? { lines: [], touches: 0 };
    files.set(path, file);
    file.touches++;
    const removed = Math.min(deleted, file.lines.length);
    file.lines.splice(Math.floor(random() * (file.lines.length - removed + 1)), removed);
    file.lines.splice(Math.floor(random() * (file.lines.length + 1)), 0, ...Array.from({ length: added }, code));
    return path;
  };
  const commit = (date, person, message, changed, deleted = []) => {
    const { name, email, offset } = PEOPLE[person];
    const who = `${name} <${email}> ${Math.floor(date / 1000)} ${offset}`;
    const data = text => `data ${Buffer.byteLength(text)}\n${text}\n`;
    out.push(`commit refs/heads/main\nauthor ${who}\ncommitter ${who}\n${data(message)}`);
    for (const path of new Set(changed)) { out.push(`M 100644 inline ${path}\n${data(files.get(path).lines.join("\n") + "\n")}`); }
    for (const path of deleted) { out.push(`D ${path}\n`); }
    out.push("\n");
  };
  const newFile = area => `src/${area}/${pick(NOUNS)}${pick(["", "", "Service", "View", "Store"])}.ts`;

  // Where the repo stands when the history begins: outside the charted year.
  const start = today - days * DAY_MS;
  const initial = [];
  while ([...files.values()].reduce((sum, f) => sum + f.lines.length, 0) < story.startLines) {
    const path = newFile(weighted(story.areas.map((a, i) => [a, story.areas.length - i])));
    initial.push(edit(path, 40 + Math.floor(random() * 200), 0));
    if (random() < story.testShare(0) * 2) { initial.push(edit(path.replace(".ts", ".test.ts"), 20 + Math.floor(random() * 120), 0)); }
  }
  commit(start - 20 * DAY_MS, Object.keys(story.team)[0], "Move the shop into its own repository", initial);

  const events = (story.events ?? []).flatMap(e => {
    const day = Math.floor(e.at * days);
    return [{ ...e, day }, ...(e.undoAfterDays ? [{ ...e, day: day + e.undoAfterDays, message: `Revert "${e.message}"`, lines: -1 }] : [])];
  });

  for (let day = 0; day < days; day++) {
    const t = day / days;
    const midnight = start + day * DAY_MS;
    const weekday = new Date(midnight).getUTCDay();
    const weekend = weekday === 0 || weekday === 6;
    // A slow week now and then, and hardly anything on weekends.
    const pace = (story.commitsPerWeek(t) / 5) * (weekend ? 0.08 : 1) * (0.6 + 0.8 * Math.abs(Math.sin(day / 11 + story.seed)));
    const count = Math.floor(pace + random());
    const times = Array.from({ length: count }, () => 8 + Math.abs(normal()) * 2.2 + random() * 6).sort((a, b) => a - b);

    for (const localHour of times) {
      const person = weighted(Object.entries(story.team));
      const hour = localHour - Number(PEOPLE[person].offset) / 100;
      const area = weighted(story.areas.filter(a => a !== "legacy" || t < 0.4).map((a, i) => [a, 1 / (i + 1)]));
      const size = Math.max(1, Math.round(story.medianLines(t) * Math.exp(normal() * 1.1)));
      const testLines = Math.round(size * story.testShare(t) * (0.5 + random()));
      const changed = [];
      // Files that changed often change more often: that's what makes hotspots.
      const known = [...files].filter(([p]) => p.startsWith(`src/${area}/`) && !isTest(p));
      const parts = 1 + Math.floor(random() * 3);
      for (let i = 0; i < parts; i++) {
        const path = known.length === 0 || random() < 0.07 ? newFile(area) : weighted(known.map(([p, f]) => [p, f.touches ** 1.3]));
        const lines = Math.max(1, Math.round((size - testLines) / parts));
        const deleted = Math.round(lines * (0.2 + random() * 0.35));
        changed.push(edit(path, Math.max(1, lines - deleted), deleted));
      }
      // Now and then a rename or a formatting change touches files all over.
      if (random() < 0.05) {
        for (const path of [...files.keys()].filter(() => random() < 0.09)) { changed.push(edit(path, 1, 1)); }
      }
      if (testLines > 0) {
        const deleted = Math.round(testLines * 0.25);
        changed.push(edit(changed[0].replace(".ts", ".test.ts"), testLines - deleted, deleted));
      }
      const message = `${pick(VERBS)} ${area} ${pick(NOUNS)}${random() < story.aiShare(t) ? `\n\n${AI_TRAILER}` : ""}`;
      commit(midnight + hour * 3_600_000, person, message, changed);
    }

    for (const event of events.filter(e => e.day === day)) {
      const inArea = [...files.keys()].filter(p => p.startsWith(`src/${event.area}/`));
      const person = Object.keys(story.team)[0];
      if (event.lines < 0) {
        inArea.forEach(p => files.delete(p));
        commit(midnight + 19 * 3_600_000, person, event.message, [], inArea);
      } else {
        const paths = Array.from({ length: 12 }, (_, i) => edit(`src/${event.area}/part${i + 1}.ts`, Math.round(event.lines / 12), 0));
        commit(midnight + 19 * 3_600_000, person, event.message, paths);
      }
    }
  }
  return out.join("");
}

/** Writes one repo per story under `rootDir`, replacing what's there, and returns `rootDir`. */
export function buildGeneratedRepos(rootDir, stories = ORBIT, { days = 364, now = Date.now() } = {}) {
  rmSync(rootDir, { recursive: true, force: true });
  const today = Math.floor(now / DAY_MS) * DAY_MS;
  for (const [name, story] of Object.entries(stories)) {
    const dir = join(rootDir, name);
    mkdirSync(dir, { recursive: true });
    const git = (args, input) => execFileSync("git", args, { cwd: dir, input, stdio: ["pipe", "ignore", "inherit"], maxBuffer: 1 << 28 });
    git(["init", "-q", "-b", "main"]);
    git(["config", "core.autocrlf", "false"]);
    git(["config", "user.name", PEOPLE.ada.name]);
    git(["config", "user.email", PEOPLE.ada.email]);
    git(["fast-import", "--quiet"], historyStream(story, days, today));
    git(["reset", "-q", "--hard"]);
  }
  return rootDir;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  console.log(buildGeneratedRepos(resolve(process.argv[2] ?? ".scratch/claude/demo/orbit")));
}
