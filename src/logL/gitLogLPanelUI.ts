import { html, css, raw } from "../utils/templateHelpers";
import { PRIMARY_BUTTON, INPUT_CONTROL, SELECT_CONTROL, FOCUS_OUTLINE } from "../utils/webviewBaseStyles";
import { getNonce, webviewHead } from "../utils/webviewUtils";

export function getGitLogLPanelHtml(cspSource: string, scriptUri: string, codiconCssUri: string): string {
  const nonce = getNonce();

  const styles = css`
    * { box-sizing: border-box; }
    body {
      padding: 16px 20px;
      font-family: var(--vscode-font-family);
      font-size: var(--vscode-font-size);
      color: var(--vscode-foreground);
      margin: 0;
    }
    h2 {
      margin: 0 0 4px 0;
      font-size: 1.1em;
    }
    .subtitle {
      color: var(--vscode-descriptionForeground);
      font-size: 0.9em;
      margin-bottom: 6px;
    }
    .git-command {
      font-family: var(--vscode-editor-font-family, monospace);
      font-size: 0.82em;
      color: var(--vscode-textPreformat-foreground);
      background: var(--vscode-textPreformat-background, var(--vscode-editor-background));
      border: 1px solid var(--vscode-panel-border);
      border-radius: 3px;
      padding: 2px 8px;
      display: inline-block;
      margin-bottom: 10px;
      user-select: text;
    }
    .git-command[hidden] {
      display: none;
    }
    .sticky-header {
      position: sticky;
      top: 0;
      z-index: 10;
      background: var(--vscode-sideBar-background, var(--vscode-editor-background));
      padding-bottom: 10px;
      margin: -16px -20px 0;
      padding: 16px 20px 10px;
      border-bottom: 1px solid var(--vscode-panel-border);
      margin-bottom: 12px;
    }
    .toolbar {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }
    .toolbar-sep {
      width: 1px;
      height: 20px;
      background: var(--vscode-panel-border);
      margin: 0 2px;
    }
    button {
      padding: 5px 12px;
      ${PRIMARY_BUTTON}
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }
    button:hover { background: var(--vscode-button-hoverBackground); }
    button:disabled { opacity: 0.45; cursor: not-allowed; }
    button.secondary {
      background: var(--vscode-button-secondaryBackground);
      color: var(--vscode-button-secondaryForeground);
    }
    button.secondary:hover { background: var(--vscode-button-secondaryHoverBackground); }
    .search-bar {
      margin-top: 8px;
    }
    .search-bar input[type="text"] {
      flex: 1;
      ${INPUT_CONTROL}
      min-width: 160px;
      max-width: 420px;
    }
    .search-bar input[type="text"]:focus {
      ${FOCUS_OUTLINE}
    }
    .search-bar input.invalid { border-color: var(--vscode-inputValidation-errorBorder, #f85149); }
    button.toggle {
      background: transparent;
      color: var(--vscode-foreground);
      border: 1px solid transparent;
      padding: 3px 6px;
      font-family: var(--vscode-editor-font-family, monospace);
      font-weight: 600;
      opacity: 0.7;
    }
    button.toggle:hover { background: var(--vscode-toolbar-hoverBackground, var(--vscode-list-hoverBackground)); }
    button.toggle.active {
      opacity: 1;
      background: var(--vscode-inputOption-activeBackground, transparent);
      border-color: var(--vscode-inputOption-activeBorder, var(--vscode-focusBorder));
      color: var(--vscode-inputOption-activeForeground, var(--vscode-foreground));
    }
    .search-bar select {
      ${SELECT_CONTROL}
    }
    .search-bar select:focus { ${FOCUS_OUTLINE} }
    .search-bar label {
      display: flex;
      align-items: center;
      gap: 4px;
      font-size: 0.85em;
      color: var(--vscode-descriptionForeground);
      user-select: none;
      cursor: pointer;
    }
    mark.hl {
      background: var(--vscode-editor-findMatchHighlightBackground, rgba(234,92,0,0.33));
      color: inherit;
      border-radius: 2px;
    }
    mark.hl.current {
      background: var(--vscode-editor-findMatchBackground, rgba(234,92,0,0.6));
      outline: 1px solid var(--vscode-editor-findMatchBorder, transparent);
    }
    .commit-row.match > .commit-header { border-left: 2px solid var(--vscode-editor-findMatchHighlightBackground, #ea5c00); }
    body.filter-matches .commit-row:not(.match) { display: none; }
    .hint {
      font-size: 0.85em;
      color: var(--vscode-descriptionForeground);
    }
    /* ── timeline ─────────────────────────────────── */
    .timeline {
      display: flex;
      flex-direction: column;
      gap: 0;
    }
    .commit-row {
      display: flex;
      flex-direction: column;
      border: 1px solid var(--vscode-panel-border);
      border-bottom: none;
    }
    .commit-row:last-child { border-bottom: 1px solid var(--vscode-panel-border); }
    .commit-row.focused > .commit-header { background: var(--vscode-list-activeSelectionBackground); color: var(--vscode-list-activeSelectionForeground); }
    .commit-header {
      display: flex;
      align-items: center;
      gap: 8px;
      user-select: none;
      padding: 4px 10px 4px 4px;
      flex-wrap: nowrap;
      cursor: pointer;
      min-width: 0;
    }
    .commit-header:hover { background: var(--vscode-list-hoverBackground); }
    .chevron {
      flex-shrink: 0;
      width: 16px;
      text-align: center;
      opacity: 0.7;
      pointer-events: none;
    }
    .ab-btn {
      flex-shrink: 0;
      width: 24px;
      height: 20px;
      font-size: 0.72em;
      font-weight: 700;
      border-radius: 3px;
      border: 1px solid var(--vscode-panel-border);
      background: var(--vscode-button-secondaryBackground);
      color: var(--vscode-button-secondaryForeground);
      cursor: pointer;
      padding: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      letter-spacing: 0.04em;
    }
    .ab-btn:hover { background: var(--vscode-button-secondaryHoverBackground); }
    .diff-btn {
      flex-shrink: 0;
      width: 20px;
      height: 20px;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 0;
      border: none;
      border-radius: 3px;
      background: transparent;
      color: var(--vscode-icon-foreground, var(--vscode-foreground));
      opacity: 0.7;
      cursor: pointer;
    }
    .diff-btn:hover {
      opacity: 1;
      background: var(--vscode-toolbar-hoverBackground);
    }
    .ab-btn.sel-a {
      background: var(--vscode-gitDecoration-addedResourceForeground, #2ea043);
      color: #fff;
      border-color: transparent;
    }
    .ab-btn.sel-b {
      background: var(--vscode-gitDecoration-deletedResourceForeground, #f85149);
      color: #fff;
      border-color: transparent;
    }
    .hash {
      font-family: var(--vscode-editor-font-family, monospace);
      font-size: 0.88em;
      color: var(--vscode-textLink-foreground);
      flex-shrink: 0;
      cursor: pointer;
      text-decoration: underline;
      text-underline-offset: 2px;
    }
    .hash:hover { color: var(--vscode-textLink-activeForeground); }
    .message {
      flex: 1;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      min-width: 0;
    }
    .meta {
      font-size: 0.82em;
      color: var(--vscode-descriptionForeground);
      white-space: nowrap;
      flex-shrink: 0;
    }
    .stat {
      font-family: var(--vscode-editor-font-family, monospace);
      font-size: 0.82em;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .stat-add {
      color: var(--vscode-gitDecoration-addedResourceForeground, #2ea043);
      display: inline-block;
      min-width: 4ch;
      text-align: right;
    }
    .stat-del {
      color: var(--vscode-gitDecoration-deletedResourceForeground, #f85149);
      display: inline-block;
      min-width: 4ch;
      text-align: right;
    }
    .rename {
      font-size: 0.78em;
      color: var(--vscode-gitDecoration-renamedResourceForeground, var(--vscode-descriptionForeground));
      white-space: nowrap;
      flex-shrink: 1;
      overflow: hidden;
      text-overflow: ellipsis;
      min-width: 0;
      cursor: default;
    }
    /* The tag that first contains a run of commits, on the newest of them. */
    .tag {
      flex-shrink: 0;
      display: inline-flex;
      align-items: center;
      gap: 2px;
      padding: 0 6px;
      border: 1px solid var(--vscode-gitDecoration-addedResourceForeground, #2ea043);
      border-radius: 9px;
      font-size: 0.78em;
      line-height: 1.5;
      color: var(--vscode-gitDecoration-addedResourceForeground, #2ea043);
      white-space: nowrap;
      cursor: default;
    }
    .tag .codicon {
      font-size: 12px;
    }
    .hunk {
      display: none;
      padding: 0 12px 10px 46px;
      overflow-x: auto;
    }
    .commit-row.expanded .hunk { display: block; }
    .commit-body:empty { display: none; }
    .commit-body {
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      margin: 0 0 8px;
      padding: 6px 10px;
      border-left: 2px solid var(--vscode-textBlockQuote-border, var(--vscode-panel-border));
      background: var(--vscode-textBlockQuote-background, transparent);
      line-height: 1.45;
    }
    .body-marker {
      margin-left: 6px;
      color: var(--vscode-descriptionForeground);
    }
    .cm-trailer { color: var(--vscode-symbolIcon-classForeground, var(--vscode-textPreformat-foreground)); }
    .cm-email { color: var(--vscode-descriptionForeground); }
    .cm-code {
      font-family: var(--vscode-editor-font-family, monospace);
      color: var(--vscode-textPreformat-foreground);
      background: var(--vscode-textPreformat-background, transparent);
      border-radius: 3px;
      padding: 0 2px;
    }
    .cm-link { color: var(--vscode-textLink-foreground); }
    .cm-link:hover { color: var(--vscode-textLink-activeForeground); }
    .cm-issue, .cm-hash { color: var(--vscode-textLink-foreground); }
    .cm-hash { font-family: var(--vscode-editor-font-family, monospace); font-size: 0.95em; }
    pre.diff {
      margin: 0;
      font-family: var(--vscode-editor-font-family, monospace);
      font-size: var(--vscode-editor-font-size, 12px);
      line-height: 1.4;
      white-space: pre;
      /* As wide as the longest line, so a tint doesn't stop where the scrolling starts. */
      width: max-content;
      min-width: 100%;
    }
    .diff-hunk-header { color: var(--vscode-gitDecoration-modifiedResourceForeground, #d4a017); }
    /* The row's tint says added or removed, in the theme's diff editor colours; the code keeps its own. */
    .diff-line { padding: 0 4px; }
    .diff-add { background: var(--vscode-diffEditor-insertedLineBackground, rgba(46, 160, 67, 0.15)); }
    .diff-del { background: var(--vscode-diffEditor-removedLineBackground, rgba(248, 81, 73, 0.15)); }
    .diff-add .diff-sign { color: var(--vscode-gitDecoration-addedResourceForeground, #2ea043); }
    .diff-del .diff-sign { color: var(--vscode-gitDecoration-deletedResourceForeground, #f85149); }
    ::highlight(ffe-word-added) { background-color: var(--vscode-diffEditor-insertedTextBackground, var(--ffe-diff-word-added, rgba(46, 160, 67, 0.45))); }
    ::highlight(ffe-word-deleted) { background-color: var(--vscode-diffEditor-removedTextBackground, var(--ffe-diff-word-deleted, rgba(248, 81, 73, 0.45))); }
    .empty-state {
      padding: 32px 0;
      text-align: center;
      color: var(--vscode-descriptionForeground);
    }
    /* ── line changes chart ────────────────────── */
    .chart-section {
      margin-bottom: 12px;
      border: 1px solid var(--vscode-panel-border);
      border-radius: 3px;
    }
    .chart-section summary {
      cursor: pointer;
      padding: 6px 10px;
      font-size: 0.85em;
      font-weight: 600;
      color: var(--vscode-descriptionForeground);
      user-select: none;
      list-style: none;
    }
    .chart-section summary::before {
      content: "▶ ";
      font-size: 0.7em;
    }
    .chart-section[open] summary::before {
      content: "▼ ";
    }
    .chart-section summary::-webkit-details-marker { display: none; }
    .chart-container {
      padding: 0 4px 4px;
      position: relative;
    }
    .chart-container svg {
      display: block;
      width: 100%;
    }
    .chart-tooltip {
      display: none;
      position: absolute;
      pointer-events: none;
      background: var(--vscode-editorWidget-background);
      border: 1px solid var(--vscode-editorWidget-border, var(--vscode-widget-border));
      padding: 6px 10px;
      font-size: 12px;
      line-height: 1.5;
      z-index: 10;
      max-width: 320px;
      white-space: nowrap;
    }
    .chart-tooltip .hash {
      color: var(--vscode-textLink-foreground);
      font-family: var(--vscode-editor-font-family, monospace);
    }
    .chart-tooltip .author {
      color: var(--vscode-descriptionForeground);
    }
    .chart-tooltip .message {
      color: var(--vscode-foreground);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: 280px;
    }
    .chart-tooltip .stat {
      color: var(--vscode-descriptionForeground);
    }
    .chart-tooltip .stat .added { color: var(--vscode-gitDecoration-addedResourceForeground, #2ea043); }
    .chart-tooltip .stat .deleted { color: var(--vscode-gitDecoration-deletedResourceForeground, #f85149); }
    .pan-scrollbar {
      display: none;
      position: relative;
      height: 12px;
      margin: 4px 40px 0 40px;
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
${raw(webviewHead({ cspSource, nonce, styles, title: "Git Log -L", codiconCssUri }))}
<body>
  <div class="sticky-header">
    <h2 id="title">Git Log -L</h2>
    <p class="subtitle" id="subtitle">Loading...</p>
    <code class="git-command" id="gitCommand" hidden></code>
    <div class="toolbar">
      <button id="compareBtn" disabled>Compare A → B</button>
      <button id="clearBtn" class="secondary">Clear</button>
      <span id="selectionInfo" class="hint"></span>
      <div class="toolbar-sep"></div>
      <button id="prevBtn" class="secondary" disabled title="Previous commit (Ctrl+Left)"><i class="codicon codicon-arrow-left"></i>Prev</button>
      <button id="nextBtn" class="secondary" disabled title="Next commit (Ctrl+Right)">Next<i class="codicon codicon-arrow-right"></i></button>
      <div class="toolbar-sep"></div>
      <button id="expandAllBtn" class="secondary" title="Expand all (Ctrl+*)"><i class="codicon codicon-expand-all"></i>Expand All</button>
      <button id="collapseAllBtn" class="secondary" title="Collapse all (Ctrl+/)"><i class="codicon codicon-collapse-all"></i>Collapse All</button>
    </div>
    <div class="toolbar search-bar">
      <input id="searchInput" type="text" placeholder="Search messages and diffs (Ctrl+F)" spellcheck="false">
      <button id="regexBtn" class="toggle" title="Use regular expression">.*</button>
      <button id="caseBtn" class="toggle" title="Match case">Aa</button>
      <select id="scopeSel" title="Where to search">
        <option value="all">Message + diff</option>
        <option value="message">Message only</option>
        <option value="diff">Diff only</option>
      </select>
      <button id="prevMatchBtn" class="secondary" disabled title="Previous match (Shift+Enter)" aria-label="Previous match"><i class="codicon codicon-arrow-up"></i></button>
      <button id="nextMatchBtn" class="secondary" disabled title="Next match (Enter)" aria-label="Next match"><i class="codicon codicon-arrow-down"></i></button>
      <label><input type="checkbox" id="onlyMatchesChk"> Only matches</label>
      <span id="searchInfo" class="hint"></span>
    </div>
  </div>

  <details id="chartSection" class="chart-section" open>
    <summary>Line Changes</summary>
    <div id="chartContainer" class="chart-container">
      <div id="chartTooltip" class="chart-tooltip"></div>
    </div>
    <div class="pan-scrollbar" id="panScrollbar"><div class="pan-thumb" id="panThumb"></div></div>
  </details>

  <div id="timeline" class="timeline">
    <div class="empty-state">Loading commits...</div>
  </div>

  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
}

