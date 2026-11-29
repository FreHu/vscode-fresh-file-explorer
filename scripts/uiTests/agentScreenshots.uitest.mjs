// Branch Compare's "Agent screenshots" row, fed by synthetic Claude Code transcripts.

import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { pane, setPaneExpanded } from "../demo/vscodeActions.mjs";
import { png, writeTranscript } from "../demo/scenes/agentScreenshots.mjs";
import { git, withVSCode } from "./harness.mjs";

const rowIn = (page, paneTitle, text) => pane(page, paneTitle).locator(".monaco-list-row", { hasText: text }).first();

test("A1: a screenshot an agent reads while VS Code runs appears without a refresh", async () => {
  let repo;
  let transcript;
  let shot;
  const bytes = png(48, [180, 140, 30]);
  await withVSCode("a1-agent-screenshots-live", {
    settings: { "freshFileExplorer.branchCompare.autoFollow": true },
    workspace({ stateDir, buildFixtureRepo }) {
      repo = buildFixtureRepo(join(stateDir, "orbit-shop"));
      git(repo, "checkout", "-q", "-b", "feature/checkout");
      transcript = writeTranscript(join(stateDir, "claude"), repo, "feature/checkout");
      // Ignored and written up front: as a pending change, the file would get a Branch Compare
      // row of its own and refresh the view through git, both without the transcript watcher.
      appendFileSync(join(repo, ".git", "info", "exclude"), "docs/shots/\n");
      shot = join(repo, "docs", "shots", "live-update.png");
      writeFileSync(shot, bytes);
      return repo;
    },
  }, async page => {
    for (const title of ["orbit-shop", "Outline", "Timeline", "Fresh Files", "Pinned Items"]) {
      await setPaneExpanded(page, title, false);
    }
    await setPaneExpanded(page, "Branch Compare", true);
    const group = rowIn(page, "Branch Compare", "Agent screenshots");
    await group.waitFor({ timeout: 30000 });
    if ((await group.getAttribute("aria-expanded")) !== "true") { await group.locator(".monaco-tl-twistie").click(); }
    await rowIn(page, "Branch Compare", "checkout-after.png").waitFor({ timeout: 10000 });
    // Startup runs several scans (repo discovery, auto-follow); one still queued would read the append too.
    await page.waitForTimeout(3000);

    const base = { isSidechain: false, sessionId: "00000000-0000-4000-8000-0000000000de", cwd: repo, gitBranch: "feature/checkout", timestamp: new Date().toISOString() };
    const lines = [
      { ...base, type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "toolu_live", name: "Read", input: { file_path: shot } }] } },
      { ...base, type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_live", content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: bytes.toString("base64") } }] }] } },
    ];
    appendFileSync(transcript, lines.map(l => JSON.stringify(l)).join("\n") + "\n");

    // Nothing else refreshes Branch Compare here: only the transcript watcher can bring the row in.
    await rowIn(page, "Branch Compare", "live-update.png").waitFor({ timeout: 15000 });
  });
});
