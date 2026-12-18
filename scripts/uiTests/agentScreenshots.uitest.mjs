// Branch Compare's "Agent screenshots" row, fed by synthetic Claude Code transcripts.

import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { pane, runMenuItem, selectTimeWindow, setPaneExpanded } from "../demo/vscodeActions.mjs";
import { png, writeTranscript } from "../demo/scenes/agentScreenshots.mjs";
import { git, withVSCode } from "./harness.mjs";

const rowIn = (page, paneTitle, text) => pane(page, paneTitle).locator(".monaco-list-row", { hasText: text }).first();
// Matches an agent screenshot row by its "read 5m" description. writeTranscript also leaves each shot
// in docs/shots/ as a pending file, whose row has the same name, and the list reuses row elements,
// so .first() on the name alone picks either one.
const shotRow = (page, paneTitle, name) => pane(page, paneTitle)
  .locator(".monaco-list-row", { hasText: new RegExp(`${name.replace(/\./g, "\\.")}\\s*(read|written|pasted)\\b`) }).first();

test("A4: Fresh Files lists a repo's agent screenshots under the repo, over the time window", async () => {
  await withVSCode("a4-agent-screenshots-fresh-files", {
    workspace({ stateDir, buildFixtureRepo }) {
      const repo = buildFixtureRepo(join(stateDir, "orbit-shop"));
      writeTranscript(join(stateDir, "claude"), repo, git(repo, "branch", "--show-current").trim());
      return repo;
    },
  }, async page => {
    for (const title of ["orbit-shop", "Outline", "Timeline", "Pinned Items", "Branch Compare"]) {
      await setPaneExpanded(page, title, false);
    }
    await setPaneExpanded(page, "Fresh Files", true);
    // Pending changes start at the HEAD commit, days before the screenshots.
    await selectTimeWindow(page, "Pending changes");
    const group = rowIn(page, "Fresh Files", "Agent screenshots");
    await group.waitFor({ timeout: 30000 });
    if ((await group.getAttribute("aria-expanded")) !== "true") { await group.locator(".monaco-tl-twistie").click(); }
    await shotRow(page, "Fresh Files", "cart-empty.png").waitFor({ timeout: 30000 });
  });
});

test("A2: a screenshot outside every repo shows in the top row, from a session that started above the repo", async () => {
  await withVSCode("a2-agent-screenshots-outside-repos", {
    settings: { "freshFileExplorer.branchCompare.autoFollow": true },
    workspace({ stateDir, buildFixtureRepo }) {
      // The workspace folder holds the repo and a scratch folder next to it, and isn't a repo itself.
      const folder = join(stateDir, "workspace");
      const repo = buildFixtureRepo(join(folder, "orbit-shop"));
      git(repo, "checkout", "-q", "-b", "feature/checkout");
      const shot = join(folder, ".scratch", "outside-shot.png");
      mkdirSync(join(folder, ".scratch"), { recursive: true });
      const bytes = png(48, [90, 40, 160]);
      writeFileSync(shot, bytes);
      // Claude Code records "HEAD" as the branch of a session started outside any repo.
      const base = { isSidechain: false, sessionId: "00000000-0000-4000-8000-0000000000a2", cwd: folder, gitBranch: "HEAD", timestamp: new Date().toISOString() };
      const lines = [
        { ...base, type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "toolu_a2", name: "Read", input: { file_path: shot } }] } },
        { ...base, type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_a2", content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: bytes.toString("base64") } }] }] } },
      ];
      const dir = join(stateDir, "claude", "projects", folder.replace(/[^a-zA-Z0-9]/g, "-"));
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "00000000-0000-4000-8000-0000000000a2.jsonl"), lines.map(l => JSON.stringify(l)).join("\n") + "\n");
      return folder;
    },
  }, async page => {
    for (const title of ["workspace", "Outline", "Timeline", "Fresh Files", "Pinned Items"]) {
      await setPaneExpanded(page, title, false);
    }
    await setPaneExpanded(page, "Branch Compare", true);
    const group = rowIn(page, "Branch Compare", "Agent screenshots outside repos");
    await group.waitFor({ timeout: 30000 });
    if ((await group.getAttribute("aria-expanded")) !== "true") { await group.locator(".monaco-tl-twistie").click(); }
    const row = shotRow(page, "Branch Compare", "outside-shot.png");
    await row.waitFor({ timeout: 10000 });
    // Copy Contents is on every agent screenshot row.
    await row.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Copy Contents" }).waitFor({ timeout: 5000 });
    await page.keyboard.press("Escape");
  });
});

test("A3: two selected agent screenshots open side by side with Compare Selected", async () => {
  await withVSCode("a3-agent-screenshots-compare", {
    settings: { "freshFileExplorer.branchCompare.autoFollow": true },
    workspace({ stateDir, buildFixtureRepo }) {
      const repo = buildFixtureRepo(join(stateDir, "orbit-shop"));
      git(repo, "checkout", "-q", "-b", "feature/checkout");
      writeTranscript(join(stateDir, "claude"), repo, "feature/checkout");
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
    const after = shotRow(page, "Branch Compare", "checkout-after.png");
    const empty = shotRow(page, "Branch Compare", "cart-empty.png");
    await after.waitFor({ timeout: 10000 });
    await after.click();
    await empty.click({ modifiers: ["Control"] });
    await empty.click({ button: "right" });
    await runMenuItem(page, "Compare Selected");
    await page.locator(".tabs-container .tab.active", { hasText: "↔" }).waitFor({ timeout: 10000 });
  });
});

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
    await shotRow(page, "Branch Compare", "checkout-after.png").waitFor({ timeout: 10000 });
    // Startup runs several scans (repo discovery, auto-follow); one still queued would read the append too.
    await page.waitForTimeout(3000);

    const base = { isSidechain: false, sessionId: "00000000-0000-4000-8000-0000000000de", cwd: repo, gitBranch: "feature/checkout", timestamp: new Date().toISOString() };
    const lines = [
      { ...base, type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "toolu_live", name: "Read", input: { file_path: shot } }] } },
      { ...base, type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_live", content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: bytes.toString("base64") } }] }] } },
    ];
    appendFileSync(transcript, lines.map(l => JSON.stringify(l)).join("\n") + "\n");

    // Nothing else refreshes Branch Compare here: only the transcript watcher can bring the row in.
    await shotRow(page, "Branch Compare", "live-update.png").waitFor({ timeout: 15000 });
  });
});
