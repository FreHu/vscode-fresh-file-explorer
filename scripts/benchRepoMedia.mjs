// Times finding agent media for a set of repo roots across all local Claude Code transcripts.
// Run after `npm run compile`:  node scripts/benchRepoMedia.mjs <root> [root...]
// Example (a repo plus its worktrees):  node scripts/benchRepoMedia.mjs $(git worktree list --porcelain | sed -n 's/^worktree //p')
//
// "first" parses every candidate transcript from byte 0 (what activation would cost);
// "again" reuses the parsers and reads only appended bytes (what a later refresh costs).
import { createRequire } from "node:module";
import { performance } from "node:perf_hooks";

const require = createRequire(import.meta.url);
const { scanRepoMedia } = require("../out/agent-sessions/transcriptScanner.js");
const { IncrementalTranscripts } = require("../out/agent-sessions/transcriptReader.js");
const { claudeCodeSource } = require("../out/agent-sessions/claudeCodeSource.js");

const roots = process.argv.slice(2);
if (!roots.length) { console.error("usage: benchRepoMedia.mjs <root> [root...]"); process.exit(1); }

let store = new IncrementalTranscripts(claudeCodeSource());
for (const label of ["first", "again", "restored"]) {
  if (label === "restored") {
    // A new session: the index is saved as JSON, then read back into a fresh store.
    const t = performance.now();
    const json = JSON.stringify(store.save());
    const tSave = performance.now() - t;
    const t1 = performance.now();
    store = new IncrementalTranscripts(claudeCodeSource());
    store.restore(JSON.parse(json));
    console.log(`index: ${(json.length / 1048576).toFixed(1)} MB, stringify ${tSave.toFixed(0)} ms, parse+restore ${(performance.now() - t1).toFixed(0)} ms`);
  }
  const t0 = performance.now();
  const { items, stats } = await scanRepoMedia(roots, store);
  const ms = performance.now() - t0;
  const perRoot = {};
  for (const it of items) {
    const r = (perRoot[it.root] ??= { events: 0, embedded: 0, sessions: new Set() });
    r.events++;
    if (it.event.source === "embedded-image") { r.embedded++; }
    r.sessions.add(it.transcript);
  }
  console.log(`${label}: ${ms.toFixed(0)} ms (unthrottled) — ${stats.dirs} project dirs, ${stats.transcripts} transcripts, ${(stats.bytes / 1048576).toFixed(0)} MB, ${stats.relevant} relevant`);
  if (label === "first") {
    console.table(Object.fromEntries(Object.entries(perRoot).map(([k, v]) => [k, { events: v.events, embedded: v.embedded, sessions: v.sessions.size }])));
  }
}
