// Times transcript scanning on the largest local Claude Code transcripts.
// Run after `npm run compile`:  node scripts/benchTranscriptMedia.mjs [fileCount=5] [runs=3]
//
// Modes per file (each a control for the next):
//   io        stream + split lines, no parsing (floor)
//   parseAll  JSON.parse every line
//   prefilter JSON.parse only lines that can hold a tool call or session link (what ships)
//   head256k  prefilter over the first 256 KB only (enough for the session link?)
import { createRequire } from "node:module";
import { performance } from "node:perf_hooks";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const { forEachTranscriptLine } = require("../out/agent-sessions/transcriptReader.js");
const { TranscriptMediaParser } = require("../out/agent-sessions/transcriptMedia.js");

const fileCount = Number(process.argv[2] ?? 5);
const runs = Number(process.argv[3] ?? 3);
const root = path.join(process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), ".claude"), "projects");

function allTranscripts(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { out.push(...allTranscripts(p)); } else if (e.name.endsWith(".jsonl")) { out.push({ p, size: fs.statSync(p).size }); }
  }
  return out;
}

const files = allTranscripts(root).sort((a, b) => b.size - a.size).slice(0, fileCount);

async function run(mode, file) {
  const parser = new TranscriptMediaParser();
  const t0 = performance.now();
  if (mode === "io") {
    await forEachTranscriptLine(file, () => {});
  } else if (mode === "head256k") {
    await forEachTranscriptLine(file, (l, o) => parser.addLine(l, o, true), 256 * 1024);
  } else {
    await forEachTranscriptLine(file, (l, o) => parser.addLine(l, o, mode === "prefilter"));
  }
  return { ms: performance.now() - t0, summary: parser.summary() };
}

const modes = ["io", "parseAll", "prefilter", "head256k"];
const rows = [];
for (const { p, size } of files) {
  const row = { file: path.basename(path.dirname(p)).slice(0, 28) + "/" + path.basename(p).slice(0, 8), MB: (size / 1048576).toFixed(1) };
  let ref;
  for (const mode of modes) {
    const times = [];
    let summary;
    for (let i = 0; i < runs; i++) { const r = await run(mode, p); times.push(r.ms); summary = r.summary; }
    row[mode] = Math.min(...times).toFixed(0);
    if (mode === "parseAll") { ref = summary; }
    if (mode === "prefilter") {
      row.events = summary.events.length;
      row.images = summary.events.filter((e) => e.source === "embedded-image").length;
      row.same = JSON.stringify(summary.events) === JSON.stringify(ref.events) && JSON.stringify(summary.sessionUrls) === JSON.stringify(ref.sessionUrls);
      row.urls = summary.sessionUrls.length;
    }
    if (mode === "head256k") { row.headUrls = summary.sessionUrls.length; }
  }
  rows.push(row);
}
console.log(`min of ${runs} runs, ms (unthrottled, warm OS cache after the first run)`);
console.table(rows);
