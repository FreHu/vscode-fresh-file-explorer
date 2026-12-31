import { html, css, raw } from "../utils/templateHelpers";
import { FOCUS_OUTLINE, SELECT_CONTROL } from "../utils/webviewBaseStyles";
import { getNonce, webviewHead } from "../utils/webviewUtils";

export function getWebviewHtml(cspSource: string, scriptUri: string, codiconCssUri: string): string {
  const nonce = getNonce();

  const styles = css`
    body {
      padding: 12px;
      font-family: var(--vscode-font-family);
      font-size: var(--vscode-font-size);
      color: var(--vscode-foreground);
      overflow-y: auto;
      overflow-x: hidden;
    }
    /* ── Main layout ──────────────────────────────────────────── */
    .main-layout {
      display: flex;
      gap: 0;
      align-items: flex-start;
    }
    .chart-area {
      flex: 1;
      min-width: 0;
    }
    .header {
      display: flex;
      align-items: center;
      gap: 16px;
      margin-bottom: 8px;
      flex-wrap: wrap;
    }
    .header h2 {
      margin: 0;
      font-size: 1.2em;
      white-space: nowrap;
    }
    .icon-btn {
      background: none;
      border: none;
      color: var(--vscode-descriptionForeground);
      cursor: pointer;
      font-size: 14px;
      padding: 2px 4px;
      border-radius: 4px;
      line-height: 1;
    }
    .icon-btn:hover {
      background: var(--vscode-toolbar-hoverBackground);
      color: var(--vscode-foreground);
    }
    select {
      ${SELECT_CONTROL}
      min-width: 100px;
    }
    select:focus { ${FOCUS_OUTLINE} }
    #zoomSelect {
      display: none;
      min-width: 100px;
    }
    /* ── Watchlist (right sidebar) ──────────────────────────── */
    .watchlist {
      flex-shrink: 0;
      width: 280px;
      border: 1px solid var(--vscode-editorWidget-border, var(--vscode-widget-border));
      border-radius: 4px;
      overflow: hidden;
      font-size: 12px;
    }
    .watchlist-title {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 6px 8px;
      font-size: 12px;
      font-weight: 600;
      border-bottom: 1px solid var(--vscode-editorWidget-border, var(--vscode-widget-border));
      color: var(--vscode-foreground);
      user-select: none;
    }
    .watchlist-title-actions {
      display: flex;
      gap: 2px;
      align-items: center;
    }
    .watchlist-controls {
      display: flex;
      gap: 4px;
      padding: 6px 8px;
      border-bottom: 1px solid var(--vscode-editorWidget-border, var(--vscode-widget-border));
    }
    .watchlist-controls select {
      flex: 1;
      min-width: 0;
    }
    .watchlist-header {
      display: grid;
      grid-template-columns: 1fr 80px;
      gap: 0;
      padding: 3px 8px;
      font-size: 10px;
      color: var(--vscode-descriptionForeground);
      border-bottom: 1px solid var(--vscode-editorWidget-border, var(--vscode-widget-border));
      user-select: none;
    }
    .watchlist-header span:last-child {
      text-align: right;
    }
    .watchlist-row {
      display: grid;
      grid-template-columns: 1fr 80px;
      gap: 0;
      padding: 4px 8px;
      cursor: pointer;
      transition: background 0.1s;
      border-left: 3px solid transparent;
    }
    .watchlist-row:not(:last-child) {
      border-bottom: 1px solid var(--vscode-editorWidget-border, var(--vscode-widget-border));
    }
    .watchlist-row:hover {
      background: var(--vscode-list-hoverBackground);
    }
    .watchlist-row.selected {
      background: var(--vscode-list-activeSelectionBackground);
      color: var(--vscode-list-activeSelectionForeground);
      border-left-color: var(--vscode-focusBorder);
    }
    .watchlist-row .repo-info {
      min-width: 0;
    }
    .watchlist-row .repo-name {
      font-weight: 600;
      font-size: 12px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      display: flex;
      align-items: center;
      gap: 4px;
    }
    .watchlist-row .repo-name .compare-cb {
      flex-shrink: 0;
      accent-color: var(--vscode-focusBorder);
    }
    .watchlist-row .last-commit {
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      display: flex;
      align-items: center;
      gap: 4px;
      font-size: 11px;
    }
    .watchlist-row .last-commit .commit-hash {
      color: var(--vscode-textLink-foreground);
      font-family: var(--vscode-editor-font-family, monospace);
      font-size: 10px;
      cursor: pointer;
      flex-shrink: 0;
    }
    .watchlist-row .last-commit .commit-hash:hover {
      text-decoration: underline;
    }
    .watchlist-row .last-commit .commit-msg {
      overflow: hidden;
      text-overflow: ellipsis;
      color: var(--vscode-descriptionForeground);
    }
    .watchlist-row.selected .last-commit .commit-msg {
      color: var(--vscode-list-activeSelectionForeground);
      opacity: 0.8;
    }
    .watchlist-row .files-changed {
      text-align: right;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      font-size: 11px;
      align-self: center;
    }
    .watchlist-row .files-changed .added {
      color: var(--vscode-gitDecoration-addedResourceForeground, #73c991);
    }
    .watchlist-row .files-changed .modified {
      color: var(--vscode-gitDecoration-modifiedResourceForeground, #e2c08d);
    }
    .watchlist-row .files-changed .deleted {
      color: var(--vscode-gitDecoration-deletedResourceForeground, #c74e39);
    }
    .watchlist-row .files-changed.zero {
      color: var(--vscode-descriptionForeground);
    }
    .toggles {
      display: flex;
      flex-direction: column;
      gap: 4px;
      padding: 6px 8px;
      border-top: 1px solid var(--vscode-editorWidget-border, var(--vscode-widget-border));
    }
    .section-toggle {
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .section-toggle > label {
      display: flex;
      align-items: center;
      gap: 4px;
      color: var(--vscode-descriptionForeground);
      font-size: 12px;
      cursor: pointer;
      white-space: nowrap;
    }
    .section-options {
      display: none;
      padding-left: 20px;
      font-size: 11px;
      color: var(--vscode-descriptionForeground);
    }
    #compareHint {
      white-space: normal;
    }
    .section-options input[type="number"] {
      width: 44px;
      box-sizing: border-box;
    }
    #commitSizeUnit {
      width: 62px;
    }
    .section-options.visible {
      display: flex;
      align-items: center;
      gap: 4px;
    }
    .section-toggle.disabled > label {
      opacity: 0.4;
      pointer-events: none;
    }
    .section-toggle.disabled .section-options {
      display: none !important;
    }
    /* Activity heatmap options need vertical stacking (workday row + author chips) */
    .section-options.heatmap-options.visible {
      flex-direction: column;
      align-items: stretch;
      gap: 4px;
    }
    .heatmap-workday {
      display: flex;
      align-items: center;
      gap: 4px;
    }
    .heatmap-authors-wrap {
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .heatmap-authors-header {
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 11px;
      color: var(--vscode-descriptionForeground);
    }
    .heatmap-authors-header button {
      background: none;
      border: none;
      color: var(--vscode-textLink-foreground);
      cursor: pointer;
      padding: 0;
      font: inherit;
      text-decoration: underline;
    }
    .heatmap-authors-header button:hover {
      color: var(--vscode-textLink-activeForeground, var(--vscode-textLink-foreground));
    }
    #heatmapAuthors {
      display: flex;
      flex-wrap: wrap;
      gap: 2px 8px;
      max-height: 120px;
      overflow-y: auto;
    }
    #heatmapAuthors:empty { display: none; }
    .heatmap-author {
      font-size: 10px;
      white-space: nowrap;
      display: inline-flex;
      align-items: center;
      gap: 3px;
      cursor: pointer;
    }
    .heatmap-author input { margin: 0; }
    .toggles label {
      display: flex;
      align-items: center;
      gap: 4px;
      color: var(--vscode-descriptionForeground);
      font-size: 12px;
      cursor: pointer;
      white-space: nowrap;
    }
    .toggles input[type="checkbox"] {
      accent-color: var(--vscode-focusBorder);
    }
    .toggles input[type="number"] {
      background: var(--vscode-input-background);
      color: var(--vscode-input-foreground);
      border: 1px solid var(--vscode-input-border, transparent);
      padding: 2px 4px;
      font-family: var(--vscode-font-family);
      font-size: var(--vscode-font-size);
    }
    .loading {
      color: var(--vscode-descriptionForeground);
      font-style: italic;
      padding: 40px 0;
    }
    .chart-container {
      position: relative;
      width: 100%;
      user-select: none;
    }
    svg {
      width: 100%;
      display: block;
    }
    .tooltip svg {
      display: inline-block;
      width: 8px;
      height: 8px;
    }
    .tooltip {
      display: none;
      position: absolute;
      pointer-events: none;
      background: var(--vscode-editorWidget-background);
      border: 1px solid var(--vscode-editorWidget-border, var(--vscode-widget-border));
      padding: 8px 12px;
      font-size: 12px;
      line-height: 1.5;
      z-index: 10;
      max-width: 350px;
      white-space: nowrap;
    }
    #stonksToast {
      position: fixed;
      bottom: 24px;
      left: 50%;
      transform: translateX(-50%);
      background: var(--vscode-editorWidget-background);
      border: 1px solid var(--vscode-editorWidget-border, var(--vscode-widget-border));
      color: var(--vscode-foreground);
      padding: 6px 14px;
      font-size: 12px;
      border-radius: 4px;
      pointer-events: none;
      opacity: 0;
      transition: opacity 0.2s ease;
      z-index: 100;
      white-space: nowrap;
    }
    .tooltip .hash {
      color: var(--vscode-textLink-foreground);
      font-family: var(--vscode-editor-font-family, monospace);
    }
    .tooltip .author {
      color: var(--vscode-descriptionForeground);
    }
    .tooltip .message {
      color: var(--vscode-foreground);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: 320px;
    }
    .tooltip .stat {
      color: var(--vscode-descriptionForeground);
      line-height: 1.6;
    }
    .tooltip .stat .added { color: var(--vscode-gitDecoration-addedResourceForeground, #73c991); }
    .tooltip .stat .deleted { color: var(--vscode-gitDecoration-deletedResourceForeground, #c74e39); }
    .empty {
      color: var(--vscode-descriptionForeground);
      padding: 40px 0;
      text-align: center;
    }
    .empty-title {
      color: var(--vscode-foreground);
      font-size: 14px;
      margin-bottom: 6px;
    }
    .empty-action {
      margin-top: 14px;
      padding: 4px 12px;
      border: none;
      border-radius: 2px;
      cursor: pointer;
      color: var(--vscode-button-foreground);
      background: var(--vscode-button-background);
    }
    .empty-action:hover {
      background: var(--vscode-button-hoverBackground);
    }
    .controls-help {
      color: var(--vscode-descriptionForeground);
      font-size: 11px;
      margin-bottom: 10px;
      opacity: 0.8;
    }
    .controls-help kbd {
      display: inline-block;
      padding: 0px 4px;
      font-family: var(--vscode-editor-font-family, monospace);
      font-size: 10px;
      background: var(--vscode-keybindingLabel-background, rgba(128,128,128,0.17));
      color: var(--vscode-keybindingLabel-foreground, var(--vscode-foreground));
      border: 1px solid var(--vscode-keybindingLabel-border, rgba(51,51,51,0.6));
      border-bottom-color: var(--vscode-keybindingLabel-bottomBorder, rgba(68,68,68,0.6));
      border-radius: 3px;
    }
    .pan-scrollbar {
      display: none;
      position: relative;
      height: 12px;
      margin: 4px 60px 0 60px;
      background: var(--vscode-scrollbar-shadow, rgba(0,0,0,0.1));
      border-radius: 6px;
      cursor: pointer;
    }
    .pan-thumb {
      position: absolute;
      top: 1px;
      height: 10px;
      min-width: 20px;
      background: var(--vscode-scrollbarSlider-background, rgba(121,121,121,0.4));
      border-radius: 5px;
      cursor: grab;
    }
    .pan-thumb:hover {
      background: var(--vscode-scrollbarSlider-hoverBackground, rgba(121,121,121,0.7));
    }
    .pan-thumb:active {
      background: var(--vscode-scrollbarSlider-activeBackground, rgba(121,121,121,0.9));
      cursor: grabbing;
    }
  `;

  return html`<!DOCTYPE html>
<html lang="en">
${raw(webviewHead({ cspSource, nonce, styles, codiconCssUri, inlineStyles: false }))}
<body>
  <div class="header">
    <h2>📈 CodeStonks</h2>
    <select id="zoomSelect"></select>
  </div>
  <div class="main-layout">
    <div class="chart-area">
      <div class="controls-help">
        <kbd>drag</kbd> select range to zoom in · <kbd>dblclick</kbd> zoom out one level · <kbd>Shift</kbd>+<kbd>scroll</kbd> pan horizontally
      </div>
      <div id="loading" class="loading" style="display:none">Loading chart data…</div>
      <div id="empty" class="empty" style="display:none"></div>
      <div class="chart-container" id="chartContainer" style="display:none">
        <svg id="chart"></svg>
        <div class="pan-scrollbar" id="panScrollbar"><div class="pan-thumb" id="panThumb"></div></div>
        <div class="tooltip" id="tooltip"></div>
      </div>
    </div>
    <div class="watchlist" id="watchlist">
      <div class="watchlist-title">
        <span>Watchlist</span>
        <span class="watchlist-title-actions">
          <button id="exportBtn" class="icon-btn" title="Export chart as SVG"><i class="codicon codicon-save"></i></button>
          <button id="helpBtn" class="icon-btn" title="Open documentation"><i class="codicon codicon-question"></i></button>
        </span>
      </div>
      <div class="watchlist-controls">
        <select id="timeWindowSelect">
          <option>Loading…</option>
        </select>
        <select id="xAxisSelect">
          <option value="commit">Per commit</option>
          <option value="day">Per day</option>
          <option value="week">Per week</option>
          <option value="month">Per month</option>
        </select>
      </div>
      <div class="watchlist-header">
        <span>Repo</span>
        <span>Δ Files</span>
      </div>
      <div id="watchlistBody"></div>
      <div class="toggles">
        <div class="section-toggle"><label title="Draw several repos in one chart, per day, week or month: Files in repo, AI-assisted share, Tests' share, Commit velocity, Churn rate and Commit size. Tick the repos in the list above"><input type="checkbox" id="toggleCompareRepos"> Compare repos</label>
          <div class="section-options" id="compareHint">None of the ticked charts can compare. Tick Files in repo, AI-assisted share, Tests' share, Commit velocity, Churn rate or Commit size.</div></div>
        <div class="section-toggle"><label title="Cumulative number of files in the repository at each commit"><input type="checkbox" id="toggleFileCount" checked> Files in repo</label></div>
        <div class="section-toggle"><label title="Number of lines in the repository, without lockfiles and generated files. Per day, week or month it's a candlestick: the body runs from the first commit's start to the last one's end, the wick shows how far it went in between"><input type="checkbox" id="toggleRepoLines"> Lines in repo</label></div>
        <div class="section-toggle"><label title="Files added, modified, or deleted per commit. Green = net additions, red = net deletions"><input type="checkbox" id="toggleFilesChanged" checked> Files changed</label></div>
        <div class="section-toggle"><label title="Lines added (green) and deleted (red) per commit, without lockfiles and generated files. Counted while shown, newest commits first: a long history takes a while"><input type="checkbox" id="toggleLinesChanged"> Lines changed</label></div>
        <div class="section-toggle"><label title="Percent of the changed lines that came in commits with an AI agent as co-author. Commits by an agent that leaves no Co-authored-by trailer count as not assisted, so it's a lower bound. Add in-house agents in freshFileExplorer.aiCoAuthorEmails"><input type="checkbox" id="toggleAiShare"> AI-assisted share</label></div>
        <div class="section-toggle"><label title="Percent of the lines changed in code files that were in tests, told by file and folder names (cart.test.ts, test_cart.py, CartTests.cs, tests/). Docs, data and snapshots don't count on either side"><input type="checkbox" id="toggleTestShare"> Tests' share</label></div>
        <div class="section-toggle" id="sectionAuthors">
          <label title="Distinct commit authors in a rolling window (commit mode only)"><input type="checkbox" id="toggleAuthors"> Unique authors</label>
          <div class="section-options" id="optionsAuthors">Window: <input type="number" id="authorWindowSize" value="10" min="2" max="100" style="width: 50px"> commits</div>
        </div>
        <div class="section-toggle" id="sectionAuthorConcentration">
          <label title="Share of commits by the top X most active authors (commit mode only)"><input type="checkbox" id="toggleAuthorConcentration"> Author concentration</label>
          <div class="section-options" id="optionsAuthorConcentration">Top <input type="number" id="authorTopX" value="1" min="1" max="10" style="width: 40px"> author(s)</div>
        </div>
        <div class="section-toggle"><label title="Number of commits sharing the same calendar day"><input type="checkbox" id="toggleVelocity"> Commit velocity</label></div>
        <div class="section-toggle"><label title="Files changed as a percentage of total files in the repository"><input type="checkbox" id="toggleChurn"> Churn rate</label></div>
        <div class="section-toggle">
          <label title="Size of the typical commit: the median, so one huge commit doesn't move it. Lines leave out lockfiles and generated files, and commits that changed nothing else"><input type="checkbox" id="toggleCommitSize"> Commit size</label>
          <div class="section-options" id="optionsCommitSize"><select id="commitSizeUnit"><option value="lines">lines</option><option value="files">files</option></select> Window: <input type="number" id="commitSizeWindowSize" value="10" min="2" max="100" style="width: 50px"> commits</div>
        </div>
        <div class="section-toggle" id="sectionActivityHeatmap">
          <label title="Grid heatmap of commits by day of week and hour of day in the committer's local time — reveals crunch patterns and weekend work (commit mode only)"><input type="checkbox" id="toggleActivityHeatmap"> Activity heatmap</label>
          <div class="section-options heatmap-options" id="optionsActivityHeatmap">
            <div class="heatmap-workday" title="Outline marks Mon–Fri × these hours on the heatmap. Cells outside it are off-hours commits.">Workday: <input type="number" id="heatmapWorkdayStart" value="8" min="0" max="23" style="width:40px"> – <input type="number" id="heatmapWorkdayEnd" value="16" min="1" max="24" style="width:40px"></div>
            <div class="heatmap-authors-wrap">
              <div class="heatmap-authors-header">
                <span>Authors:</span>
                <button type="button" id="heatmapAuthorsAll" title="Select all authors">all</button>
                <button type="button" id="heatmapAuthorsNone" title="Clear selection (heatmap becomes empty until you re-check authors)">none</button>
              </div>
              <div id="heatmapAuthors"></div>
            </div>
          </div>
        </div>
        <div class="section-toggle"><label title="Files that keep being rewritten: one dot per file changed at least twice in the visible range, further right the more commits, higher the more lines. Click one for its history. Lockfiles, generated and deleted files are left out"><input type="checkbox" id="toggleHotspots"> Hotspots</label></div>
        <label class="section-toggle" title="Maximum commits rendered at once before panning kicks in. Lower values improve responsiveness." style="flex-direction:row;gap:4px">Max ticks: <input type="number" id="maxTicks" value="1000" min="100" max="10000" step="100" style="width: 60px"></label>
      </div>
    </div>
  </div>
  <script nonce="${nonce}" src="${raw(scriptUri)}"></script>
  <div id="stonksToast"></div>
</body>
</html>`;
}
