import { rowIn, setSidebarWidth, showOnlyFreshFiles } from "../vscodeActions.mjs";

/** A commit group's hover in Fresh Files, its message rendered as markdown. */
export default {
  output: "commit-tooltip.png",
  settings: {
    "freshFileExplorer.defaultGroupingMode": "Commit Hash",
    "workbench.hover.delay": 100,
  },
  async capture(page) {
    await setSidebarWidth(page, 420);
    await showOnlyFreshFiles(page, "Discount codes");
    const label = rowIn(page, "Fresh Files", "Discount codes").locator(".label-name");
    // Startup's last refreshes redraw the rows, which closes an open hover.
    await page.waitForTimeout(3000);
    const box0 = await label.boundingBox();
    // Several small moves: VS Code's tree hover starts on mouseover and waits for the pointer to rest.
    for (let i = 0; i < 4; i++) { await page.mouse.move(box0.x + 10 + i * 4, box0.y + box0.height / 2); }
    const hover = page.locator(".workbench-hover, .monaco-hover").filter({ hasText: "Discount codes" }).last();
    await hover.getByText("applyDiscount()").waitFor({ timeout: 10000 });
    const box = await hover.boundingBox();
    const row = await rowIn(page, "Fresh Files", "Discount codes").boundingBox();
    await page.waitForTimeout(400); // the hover fades in
    const top = Math.min(box.y, row.y) - 6;
    const bottom = Math.max(box.y + box.height, row.y + row.height) + 6;
    return page.screenshot({ clip: { x: 0, y: top, width: Math.max(box.x + box.width, row.x + row.width) + 6, height: bottom - top } });
  },
  async diagnose(page) {
    return page.evaluate(() => [...document.querySelectorAll(".workbench-hover, .monaco-hover, .hover-contents")]
      .map(e => `${e.className} visible=${e.getBoundingClientRect().height > 0}: ${e.innerHTML.slice(0, 600)}`).join("\n") || "no hover element");
  },
};
