import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { pane, paneClip, parkMouse, setPaneExpanded, setSidebarWidth } from "../vscodeActions.mjs";
import { addComparisons, BRANCH_COMPARE_SETTINGS, openComparisonsPanel } from "./branchCompareSettings.mjs";

/** Branch Compare's "Agent screenshots" row, fed by a synthetic Claude Code transcript → agent-screenshots.png */
export default {
  output: "agent-screenshots.png",
  settings: {
    ...BRANCH_COMPARE_SETTINGS,
    "workbench.panel.opensMaximized": "never",
  },
  async diagnose(page) {
    const rows = await pane(page, "Branch Compare").locator(".monaco-list-row").allInnerTexts().catch(() => []);
    return ["Branch Compare rows:", rows.map(r => r.replace(/\s+/g, " ")).join("\n") || "(none)"].join("\n");
  },
  workspace({ stateDir, buildFixtureRepo }) {
    const repo = buildFixtureRepo(join(stateDir, "agent-shots", "orbit-shop"));
    writeTranscript(join(stateDir, "claude"), repo);
    return repo;
  },
  async capture(page) {
    await setSidebarWidth(page, 440);
    for (const title of ["orbit-shop", "Outline", "Timeline", "Fresh Files", "Pinned Items"]) {
      await setPaneExpanded(page, title, false);
    }
    await setPaneExpanded(page, "Branch Compare", true);
    const frame = await openComparisonsPanel(page);
    await addComparisons(page, frame, ["v1.0.0"]);
    const compare = pane(page, "Branch Compare");
    const group = compare.locator(".monaco-list-row", { hasText: "Agent screenshots" }).first();
    await group.waitFor();
    if ((await group.getAttribute("aria-expanded")) !== "true") { await group.locator(".monaco-tl-twistie").click(); }
    await compare.locator(".monaco-list-row", { hasText: "checkout-before.png" }).first().waitFor();
    await page.keyboard.press("Control+1");
    await parkMouse(page);
    await page.waitForTimeout(600);
    return page.screenshot({ clip: await paneClip(page, "Branch Compare") });
  },
};

/** A solid-colour RGB PNG with a lighter band, so the icons are told apart. */
export function png(size, [r, g, b]) {
  const row = (y) => {
    const light = y > size / 3 && y < (2 * size) / 3;
    const px = light ? [Math.min(255, r + 90), Math.min(255, g + 90), Math.min(255, b + 90)] : [r, g, b];
    return Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: size }, () => px).flat())]);
  };
  const raw = Buffer.concat(Array.from({ length: size }, (_, y) => row(y)));
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) { c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; } return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const byte of buf) { c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8); } return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/**
 * A session on `main` that writes screenshots with a Bash command and looks at them with Read.
 * checkout-before.png is overwritten afterwards: only the transcript's snapshot keeps the version the agent saw.
 */
export function writeTranscript(configDir, repo, branch = "main") {
  const shots = join(repo, "docs", "shots");
  mkdirSync(shots, { recursive: true });
  const files = { "checkout-before.png": [200, 60, 60], "checkout-after.png": [40, 150, 70], "cart-empty.png": [60, 90, 200] };
  const lines = [];
  const now = Date.now();
  let minute = 30;
  const at = () => new Date(now - minute-- * 60_000).toISOString();
  const base = (extra) => ({ isSidechain: false, sessionId: "00000000-0000-4000-8000-0000000000de", cwd: repo, gitBranch: branch, ...extra });
  let n = 0;
  for (const [name, colour] of Object.entries(files)) {
    const bytes = png(48, colour);
    writeFileSync(join(shots, name), bytes);
    const write = `toolu_w${++n}`;
    const read = `toolu_r${n}`;
    lines.push(base({ type: "assistant", timestamp: at(), message: { role: "assistant", content: [{ type: "tool_use", id: write, name: "Bash", input: { command: `npx playwright screenshot http://localhost:5173/ docs/shots/${name}` } }] } }));
    lines.push(base({ type: "user", timestamp: at(), message: { role: "user", content: [{ type: "tool_result", tool_use_id: write, content: "ok" }] } }));
    lines.push(base({ type: "assistant", timestamp: at(), message: { role: "assistant", content: [{ type: "tool_use", id: read, name: "Read", input: { file_path: join(shots, name) } }] } }));
    lines.push(base({ type: "user", timestamp: at(), message: { role: "user", content: [{ type: "tool_result", tool_use_id: read, content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: bytes.toString("base64") } }] }] } }));
  }
  rmSync(join(shots, "checkout-before.png"));
  const dir = join(configDir, "projects", repo.replace(/[^a-zA-Z0-9]/g, "-"));
  mkdirSync(dir, { recursive: true });
  const transcript = join(dir, "00000000-0000-4000-8000-0000000000de.jsonl");
  writeFileSync(transcript, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  return transcript;
}
