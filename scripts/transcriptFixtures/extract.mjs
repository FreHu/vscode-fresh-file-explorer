// Turns a Claude Code transcript from a throwaway lab repo into a test fixture.
//   node scripts/transcriptFixtures/extract.mjs <session.jsonl> <labRepoPath> <out.jsonl>
//
// Keeps only the fields claudeCodeParser.ts reads (allowlist): system prompts, CLAUDE.md,
// environment and prompt text never reach the fixture. Paths under the lab repo's parent
// become D:\lab\…, and the claude.ai session id is replaced with a fixed fake.
import fs from "node:fs";
import path from "node:path";

const [, , input, labRepo, out] = process.argv;
if (!input || !labRepo || !out) {
  console.error("usage: extract.mjs <session.jsonl> <labRepoPath> <out.jsonl>");
  process.exit(1);
}

const labParent = path.dirname(path.resolve(labRepo));
const FAKE_ID = "01FixtureSessionIdAAAAAAA";

function scrub(s) {
  if (typeof s !== "string") { return s; }
  const variants = [labParent, labParent.replace(/\\/g, "/"), "/" + labParent[0].toLowerCase() + labParent.slice(2).replace(/\\/g, "/")];
  let r = s;
  for (const v of variants) { r = r.split(v).join(v.includes("\\") ? "D:\\lab" : v.startsWith("/") && v[2] === "/" ? "/d/lab" : "D:/lab"); }
  return r.replace(/(session_|cse_)[A-Za-z0-9]{20,}/g, `$1${FAKE_ID}`);
}

function block(b) {
  if (b?.type === "tool_use") {
    const input = {};
    for (const k of ["file_path", "command"]) { if (typeof b.input?.[k] === "string") { input[k] = scrub(b.input[k]); } }
    return { type: "tool_use", id: b.id, name: b.name, input };
  }
  if (b?.type === "tool_result") {
    const content = Array.isArray(b.content)
      ? b.content.map((x) => (x?.type === "image" ? x : x?.type === "text" ? { type: "text", text: scrub(String(x.text).slice(0, 200)) } : undefined)).filter(Boolean)
      : typeof b.content === "string" ? scrub(b.content.slice(0, 200)) : undefined;
    return { type: "tool_result", tool_use_id: b.tool_use_id, ...(b.is_error ? { is_error: true } : {}), content };
  }
  return undefined;
}

const kept = [];
for (const line of fs.readFileSync(input, "utf8").split("\n")) {
  if (!line.trim()) { continue; }
  const d = JSON.parse(line);
  const base = {
    type: d.type,
    ...(typeof d.isSidechain === "boolean" ? { isSidechain: d.isSidechain } : {}),
    sessionId: "00000000-0000-4000-8000-000000000001",
    ...(d.timestamp ? { timestamp: d.timestamp } : {}),
    ...(d.cwd ? { cwd: scrub(d.cwd) } : {}),
    ...(d.gitBranch ? { gitBranch: d.gitBranch } : {}),
  };
  if (d.type === "bridge-session") {
    kept.push({ ...base, bridgeSessionId: scrub(d.bridgeSessionId) });
  } else if (d.attachment?.type === "remote_session_change") {
    kept.push({ ...base, attachment: { type: d.attachment.type, url: scrub(d.attachment.url) } });
  } else if (Array.isArray(d.message?.content)) {
    const content = d.message.content.map(block).filter(Boolean);
    if (content.length) { kept.push({ ...base, message: { role: d.message.role, content } }); }
  }
}
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, kept.map((o) => JSON.stringify(o)).join("\n") + "\n");
console.log(`${kept.length} lines → ${out}`);
