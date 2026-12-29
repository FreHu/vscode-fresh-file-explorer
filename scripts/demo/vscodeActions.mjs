// Small UI helpers shared by scenes.

/**
 * A step logger for multi-step scenes: `step("git worktree add")` prints the step and
 * the seconds since the scene started, so a failure shows where it hung and how long
 * the steps before it took.
 */
export function stepLogger(sceneName) {
  const start = performance.now();
  return label => console.log(`  [${sceneName} +${((performance.now() - start) / 1000).toFixed(1)}s] ${label}`);
}

/** Runs a command by its exact palette label, e.g. "Set Grouping Mode". */
export async function runCommand(page, label) {
  await page.keyboard.press("F1");
  const input = page.locator(".quick-input-widget input");
  await input.waitFor();
  await input.fill(`>${label}`);
  // Click the row itself: Enter would run whichever result is ranked first.
  await page.locator(".quick-input-list .monaco-list-row", { has: page.getByText(label, { exact: true }) }).first().click();
}

/**
 * Settings for a terminal that shows only `$ ` as its prompt: no user name, host or
 * local path in a published image. Git Bash, so the same commands work everywhere.
 */
export const PLAIN_TERMINAL_SETTINGS = {
  "terminal.integrated.profiles.windows": {
    demo: { path: "C:\\Program Files\\Git\\bin\\bash.exe", args: ["--noprofile", "--norc"], env: { PS1: "$ " } },
  },
  "terminal.integrated.defaultProfile.windows": "demo",
  "terminal.integrated.fontSize": 13,
  "terminal.integrated.shellIntegration.enabled": false,
  "terminal.integrated.enablePersistentSessions": false,
  // DOM rendering, not GPU canvas: failure diagnostics read the terminal's text from the page.
  "terminal.integrated.gpuAcceleration": "off",
  // No "terminate the running process?" prompt: it held up closing the window for a minute.
  "terminal.integrated.confirmOnExit": "never",
  "terminal.integrated.confirmOnKill": "never",
};

/** Types a command into the integrated terminal (opening it if needed) and runs it. */
export async function runInTerminal(page, command) {
  const terminal = page.locator(".terminal-wrapper.active .xterm");
  if (!(await terminal.isVisible())) {
    // Not "Terminal: Create New Terminal": that one registers only once the terminal
    // support has loaded, a few seconds after launch, and a fast scene got there first.
    // Focus on Terminal View is listed from the start and creates a terminal if none exists.
    await runCommand(page, "Terminal: Focus on Terminal View");
    await terminal.waitFor();
    await page.waitForTimeout(1000); // shell start-up
  }
  await terminal.click();
  await page.keyboard.type(command);
  await page.keyboard.press("Enter");
}

/** Returns the open context menu and a lookup for its entries by exact label. */
export function contextMenu(page) {
  const menu = page.locator(".monaco-menu").first();
  return { menu, entry: label => menu.locator(".action-item", { has: page.getByText(label, { exact: true }) }) };
}

/**
 * Runs the entry `name` of the open context menu. A mouse click on a menu entry doesn't register
 * on Linux (xvfb, CI); hovering focuses the entry and Enter runs it, on every platform.
 */
export async function runMenuItem(page, name) {
  const item = page.getByRole("menuitem", { name });
  await item.hover();
  // Enter goes to the element with keyboard focus. The `.focused` class follows the hover at once,
  // but in a submenu the keyboard focus can still sit in the parent menu, whose Enter reopens the submenu.
  await item.and(page.locator(":focus")).waitFor({ timeout: 5000 });
  await page.keyboard.press("Enter");
  await item.waitFor({ state: "hidden", timeout: 5000 }).catch(() => {
    throw new Error(`the context menu stayed open after Enter on "${name}"`);
  });
}

/**
 * Right-clicks `target` and runs the menu entry at `path` (submenus first, e.g. ["Group By", "Commit Hash"]).
 * Starts over when the menu closes on its own before the entry runs: VS Code closes a context menu
 * when the window loses focus, which a test can't prevent.
 */
export async function runContextMenu(page, target, path, attempts = 3) {
  for (let attempt = 1; ; attempt++) {
    try {
      await target.click({ button: "right" });
      for (const submenu of path.slice(0, -1)) {
        await page.getByRole("menuitem", { name: submenu }).hover();
      }
      await runMenuItem(page, path[path.length - 1]);
      return;
    } catch (error) {
      if (attempt >= attempts) { throw error; }
      console.log(`context menu ${path.join(" > ")}: attempt ${attempt} failed (${error.message.split("\n")[0]}), retrying`);
      await page.keyboard.press("Escape");
    }
  }
}

/** Clicks the row of the open quick pick whose label is exactly `label` (descriptions can mention other labels). */
export async function pickQuickInput(page, label) {
  await page.locator(".quick-input-widget .monaco-list-row", { has: page.getByText(label, { exact: true }) }).first().click();
}

/** Moves the quick pick's keyboard focus (the bright highlight) to the row labelled `label`. */
export async function focusQuickInputRow(page, label) {
  const focused = page.locator(".quick-input-widget .monaco-list-row.focused");
  for (let i = 0; i < 50; i++) {
    if ((await focused.getByText(label, { exact: true }).count()) > 0) { return; }
    await page.keyboard.press("ArrowDown");
  }
  throw new Error(`quick pick row "${label}" not reachable`);
}

/** Opens a workspace file through Quick Open and waits for its editor. */
export async function openFile(page, fileName) {
  await page.keyboard.press("Control+P");
  const input = page.locator(".quick-input-widget input");
  await input.waitFor();
  await input.fill(fileName);
  await page.locator(".quick-input-list .monaco-list-row", { hasText: fileName }).first().click();
  await page.locator(".tab.active", { hasText: fileName }).waitFor();
}

/** Expands or collapses a sidebar section (pane) by its header title, e.g. "Fresh Files". */
export async function setPaneExpanded(page, title, expanded) {
  const header = page.locator(".pane-header", { has: page.locator(".title", { hasText: new RegExp(`^${escapeRegExp(title)}$`, "i") }) }).first();
  await header.waitFor();
  if ((await header.getAttribute("aria-expanded")) !== String(expanded)) {
    // The title, not the header's middle: in a narrow sidebar the toolbar's buttons reach that far.
    await header.locator(".title").click({ position: { x: 5, y: 5 } });
  }
}

/** Drags the sash on the sidebar's right edge so the sidebar is `width` pixels wide. */
export async function setSidebarWidth(page, width) {
  const box = await page.locator(".part.sidebar").boundingBox();
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width, y);
  await page.mouse.down();
  await page.mouse.move(box.x + width, y, { steps: 5 });
  await page.mouse.up();
}

/** The pane (header + body) of a sidebar section, for cropping. */
export function pane(page, title) {
  return page.locator(".pane", { has: page.locator(".pane-header .title", { hasText: new RegExp(`^${escapeRegExp(title)}$`, "i") }) }).first();
}

/** Finds the first row in a sidebar section whose text contains `text`. */
export function rowIn(page, paneTitle, text) {
  return pane(page, paneTitle).locator(".monaco-list-row", { hasText: text }).first();
}

/**
 * Expands one Explorer section (`keep`, e.g. "Fresh Files" or "Branch Compare") and
 * collapses the others, including the workspace folder's section `folderSection`.
 */
export async function showOnlyPane(page, keep, folderSection = "orbit-shop") {
  for (const title of [folderSection, "Outline", "Timeline", "Fresh Files", "Pinned Items", "Branch Compare"]) {
    if (title !== keep) { await setPaneExpanded(page, title, false); }
  }
  await setPaneExpanded(page, keep, true);
}

/** Collapses every Explorer section except Fresh Files and waits for its tree to load. */
export async function showOnlyFreshFiles(page, loadedLabel) {
  await showOnlyPane(page, "Fresh Files");
  await waitForFreshFile(page, loadedLabel);
}

/** Opens the time-window picker from the Fresh Files title bar. */
export async function openTimeWindowPicker(page) {
  // View title buttons show only while the view is focused or hovered.
  await page.locator(".pane-header", { has: page.locator(".title", { hasText: /^Fresh Files$/i }) }).hover();
  await page.locator('[id="workbench.view.explorer"] .action-label[aria-label^="Set Time Window"]').click();
  await page.locator(".quick-input-widget .monaco-list-row").first().waitFor();
}

/** Switches Fresh Files to a time window by its picker label, e.g. "3 months". */
export async function selectTimeWindow(page, label) {
  await openTimeWindowPicker(page);
  await pickQuickInput(page, label);
}

/**
 * Switches Fresh Files to "Pending changes" and waits until the tree shows it. Pending files are in
 * the longer window too, so their rows are there before the switch: a right-click on one during the
 * redraw runs the menu entry with no item. The fixture's `discounts.ts`, committed and not pending,
 * must be on screen before the call; once it's gone, the redraw is done.
 */
export async function selectPendingChanges(page) {
  await rowIn(page, "Fresh Files", "discounts.ts").waitFor({ timeout: 20000 });
  await selectTimeWindow(page, "Pending changes");
  await rowIn(page, "Fresh Files", "discounts.ts").waitFor({ state: "detached", timeout: 20000 });
}

/** Crop of a sidebar section from its header down to its last rendered row. */
export async function paneClip(page, title, padding = 6) {
  const p = pane(page, title);
  const header = await p.locator(".pane-header").boundingBox();
  const bottoms = await p.locator(".monaco-list-row").evaluateAll(els => els.map(e => e.getBoundingClientRect().bottom));
  return { x: header.x, y: header.y, width: header.width, height: Math.max(...bottoms) + padding - header.y };
}

/** Waits until the Fresh Files tree shows a row with this label, i.e. history has loaded. */
export async function waitForFreshFile(page, label, timeout = 30000) {
  await page.locator('[id="workbench.view.explorer"] .monaco-list-row', { hasText: label }).first().waitFor({ timeout });
}

/** Parks the mouse where it can't put hover styling or tooltips into a shot. */
export async function parkMouse(page) {
  await page.mouse.move(1, 1);
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
