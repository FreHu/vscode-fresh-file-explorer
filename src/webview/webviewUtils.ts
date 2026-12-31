/**
 * Shared utilities for webview panels.
 */

/**
 * Shows a tooltip element and positions it relative to a container,
 * flipping horizontally when it would overflow the right edge.
 * Call after setting tooltip innerHTML.
 */
export function positionTooltip(
  tooltip: HTMLElement,
  container: HTMLElement,
  clientX: number,
  clientY: number,
): void {
  tooltip.style.display = "block";
  const cRect = container.getBoundingClientRect();
  const tooltipW = tooltip.offsetWidth;
  let tooltipX = clientX - cRect.left + 12;
  if (tooltipX + tooltipW > cRect.width) {
    tooltipX = clientX - cRect.left - tooltipW - 12;
  }
  tooltip.style.left = tooltipX + "px";
  // Above the mouse, but never past the top of the page, where a tall one would be cut off.
  tooltip.style.top = (Math.max(4, clientY - tooltip.offsetHeight - 8) - cRect.top) + "px";
}

/** Show a status message in `el`, coloured for info or error. */
export function showStatusFor(el: HTMLElement, message: string, type: "info" | "error"): void {
  el.textContent = message;
  el.style.color = type === "error" ? "var(--vscode-errorForeground)" : "var(--vscode-descriptionForeground)";
  el.style.display = "";
}

/** Hide a status element. */
export function hideStatusFor(el: HTMLElement): void {
  el.style.display = "none";
}

/** Move the chart's vertical crosshair line (`<line id=...>`) to `x` and show it. */
export function showCrosshair(id: string, x: number): void {
  const line = document.getElementById(id);
  if (line) {
    line.setAttribute("x1", String(x));
    line.setAttribute("x2", String(x));
    line.style.display = "";
  }
}

/** Hide the chart's crosshair line. */
export function hideCrosshair(id: string): void {
  const line = document.getElementById(id);
  if (line) { line.style.display = "none"; }
}
