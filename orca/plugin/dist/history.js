"use strict";
(() => {
  // orca/src/history/shim.ts
  var orcaFrame = window.orca;
  var shown;
  function showError(text) {
    const subtitle = document.getElementById("subtitle");
    if (subtitle) {
      subtitle.textContent = text;
    }
    const timeline = document.getElementById("timeline");
    if (timeline) {
      timeline.textContent = "";
    }
  }
  async function load() {
    try {
      const doc = await orcaFrame.document.get();
      const text = doc.content.kind === "text" ? doc.content.text : "";
      const request = JSON.parse(text);
      const { paths, ...answer } = await orcaFrame.plugin.request("history.load", request);
      shown = { ...request, order: answer.commits.map((c) => c.hash), paths };
      window.postMessage({ command: "setCommits", ...answer }, "*");
    } catch (error) {
      showError(`Couldn't read the history: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  function pathAt(hash) {
    return shown?.paths[hash] ?? shown?.path ?? "";
  }
  function openDiff(from, to, path, oldPath) {
    if (!shown) {
      return;
    }
    const request = { repo: shown.repo, path, ...oldPath !== path ? { oldPath } : {}, from, to };
    void orcaFrame.plugin.request("diff.open", request);
  }
  function openCommitDiff(hash) {
    const older = shown ? shown.order[shown.order.indexOf(hash) + 1] : void 0;
    openDiff(`${hash}^`, hash, pathAt(hash), older ? pathAt(older) : pathAt(hash));
  }
  var api = {
    postMessage(msg) {
      switch (msg.command) {
        case "ready":
          void load();
          return;
        case "compare":
          openDiff(msg.hashA, msg.hashB, pathAt(msg.hashB), pathAt(msg.hashA));
          return;
        case "openCommit":
        case "openFileDiff":
          openCommitDiff(msg.hash);
          return;
        case "openSingle":
          return;
      }
    },
    getState: () => void 0,
    setState: () => void 0
  };
  globalThis.acquireVsCodeApi = () => api;

  // src/utils/templateHelpers.ts
  var RAW = /* @__PURE__ */ Symbol("raw");
  function raw(value) {
    return { [RAW]: value };
  }
  function html(strings, ...values) {
    let result = strings[0];
    for (let i = 0; i < values.length; i++) {
      const val = values[i];
      result += val && typeof val === "object" && RAW in val ? String(val[RAW]) : escapeHtml(String(val));
      result += strings[i + 1];
    }
    return result;
  }
  function escapeHtml(str) {
    const map = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#039;"
    };
    return str.replace(/[&<>"']/g, (char) => map[char]);
  }

  // src/webview/svgChartPrimitives.ts
  function buildYLabels(min, max, count, minStep = 0) {
    if (min === max) {
      return [min];
    }
    const integral = Number.isInteger(min) && Number.isInteger(max);
    const step = Math.max(niceStep((max - min) / count), minStep, integral ? 1 : 0);
    const decimals = Math.max(0, -Math.floor(Math.log10(step)));
    const start = Math.ceil(min / step - 1e-9) * step;
    const labels = [];
    for (let i = 0; ; i++) {
      const v = Number((start + i * step).toFixed(decimals));
      if (v > max + step * 1e-9) {
        break;
      }
      labels.push(v);
    }
    return labels;
  }
  function niceStep(raw2) {
    const exp = Math.floor(Math.log10(raw2));
    const frac = raw2 / Math.pow(10, exp);
    let nice;
    if (frac <= 1.5) {
      nice = 1;
    } else if (frac <= 3) {
      nice = 2;
    } else if (frac <= 7) {
      nice = 5;
    } else {
      nice = 10;
    }
    return nice * Math.pow(10, exp);
  }
  function renderYAxisFromRange(min, max, top, bandH, plotW, count, pad, format, minStep = 0) {
    const range = max - min || 1;
    const labels = buildYLabels(min, max, count, minStep);
    const fmt = format ?? ((v) => String(v));
    let out = "";
    for (const val of labels) {
      const y = top + bandH - (val - min) / range * bandH;
      out += `<text x="${pad.left - 10}" y="${y + 4}" text-anchor="end" fill="var(--vscode-descriptionForeground)" font-size="10">${fmt(val)}</text>`;
      out += `<text x="${pad.left + plotW + 10}" y="${y + 4}" text-anchor="start" fill="var(--vscode-descriptionForeground)" font-size="10">${fmt(val)}</text>`;
      out += `<line x1="${pad.left}" y1="${y}" x2="${pad.left + plotW}" y2="${y}" stroke="var(--vscode-editorWidget-border, var(--vscode-widget-border))" stroke-dasharray="2,4" opacity="0.3"/>`;
    }
    return out;
  }
  var ADDED_FILL = "var(--vscode-gitDecoration-addedResourceForeground, #73c991)";
  var DELETED_FILL = "var(--vscode-gitDecoration-deletedResourceForeground, #c74e39)";
  function renderBar(i, xStep, pad, baseY, height, fill) {
    const width = Math.max(1, Math.min(xStep * 0.6, 12));
    const x = pad.left + i * xStep - width / 2;
    return `<rect x="${x}" y="${baseY - height}" width="${width}" height="${height}" fill="${fill}" opacity="0.7"/>`;
  }
  function renderAddedRemovedBars(data, top, bandH, _plotW, n, xStep, pad) {
    const maxTotal = Math.max(...data.map((d) => d.added + d.removed), 1);
    let bars = "";
    for (let i = 0; i < n; i++) {
      const total = data[i].added + data[i].removed;
      if (data[i].removed > 0) {
        bars += renderBar(i, xStep, pad, top + bandH, total / maxTotal * bandH, DELETED_FILL);
      }
      if (data[i].added > 0) {
        bars += renderBar(i, xStep, pad, top + bandH, data[i].added / maxTotal * bandH, ADDED_FILL);
      }
    }
    return bars;
  }
  function xAxisLabelIndices(n, step) {
    const indices = [];
    for (let i = 0; i < n; i += step) {
      indices.push(i);
    }
    const lastIdx = indices[indices.length - 1];
    if (lastIdx !== n - 1 && n - 1 - lastIdx > step * 0.5) {
      indices.push(n - 1);
    }
    return indices;
  }
  function renderDateXAxis(dates, n, xStep, labelY, pad, step) {
    let out = "";
    for (const i of xAxisLabelIndices(n, step)) {
      const x = pad.left + i * xStep;
      const date = new Date(dates[i]);
      const label = date.toLocaleDateString(void 0, { month: "short", day: "numeric" });
      const anchor = i === 0 ? "start" : i === n - 1 ? "end" : "middle";
      out += `<text x="${x}" y="${labelY}" text-anchor="${anchor}" fill="var(--vscode-descriptionForeground)" font-size="10">${label}</text>`;
    }
    return out;
  }
  function renderCommitTooltipHeader(hash, message, author, dateStr) {
    return html`<div class="hash">${hash}</div>` + html`<div class="message">${message}</div>` + html`<div class="author">${author} · ${dateStr}</div>`;
  }

  // src/webview/commitDisplay.ts
  function authorName(author) {
    return author.replace(/\s*<[^>]*>\s*$/, "") || author;
  }

  // src/utils/plural.ts
  function plural(count, singular, pluralForm = `${singular}s`) {
    return `${count} ${count === 1 ? singular : pluralForm}`;
  }

  // src/utils/dateDisplay.ts
  function relativeAge(date, now = /* @__PURE__ */ new Date()) {
    const diffMs = now.getTime() - date.getTime();
    const diffSeconds = Math.floor(diffMs / 1e3);
    const diffMinutes = Math.floor(diffMs / (1e3 * 60));
    const diffHours = Math.floor(diffMs / (1e3 * 60 * 60));
    const diffDays = Math.floor(diffMs / (1e3 * 60 * 60 * 24));
    const diffMonths = Math.floor(diffDays / 30);
    if (diffSeconds < 60) {
      return { unit: "now", count: 0 };
    }
    if (diffMinutes < 60) {
      return { unit: "minute", count: diffMinutes };
    }
    if (diffHours < 24) {
      return { unit: "hour", count: diffHours };
    }
    if (diffDays < 7) {
      return { unit: "day", count: diffDays };
    }
    if (diffDays < 30) {
      return { unit: "week", count: Math.floor(diffDays / 7) };
    }
    if (diffMonths < 12) {
      return { unit: "month", count: diffMonths };
    }
    return { unit: "year", count: Math.floor(diffDays / 365) };
  }
  var SHORT_AGE_SUFFIX = {
    minute: "m",
    hour: "h",
    day: "d",
    week: "w",
    month: "mo",
    year: "y"
  };
  function formatRelativeDate(date) {
    const { unit, count } = relativeAge(date);
    return unit === "now" ? "now" : `${count}${SHORT_AGE_SUFFIX[unit]}`;
  }
  function formatExactDateTime(date) {
    const pad = (n) => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }
  function formatDisplayDate(date, format) {
    return format === "exact" ? formatExactDateTime(date) : formatRelativeDate(date);
  }

  // src/webview/panController.ts
  var PanController = class {
    constructor(scrollbar, thumb, wheelTarget, onPan, getDataLength, getMaxTicks) {
      this.scrollbar = scrollbar;
      this.thumb = thumb;
      this.wheelTarget = wheelTarget;
      this.onPan = onPan;
      this.getDataLength = getDataLength;
      this.getMaxTicks = getMaxTicks;
      this.thumb.addEventListener("mousedown", (e) => {
        e.preventDefault();
        e.stopPropagation();
        this._dragStart = { x: e.clientX, offset: this._offset };
      });
      document.addEventListener("mousemove", (e) => {
        if (!this._dragStart) {
          return;
        }
        const trackW = this.scrollbar.clientWidth;
        const total = this.getDataLength();
        const maxTicks = this.getMaxTicks();
        const ratio = maxTicks / total;
        const thumbW = Math.max(20, Math.round(ratio * trackW));
        const maxThumbLeft = trackW - thumbW;
        const maxOff = total - maxTicks;
        if (maxOff <= 0 || maxThumbLeft <= 0) {
          return;
        }
        const dx = e.clientX - this._dragStart.x;
        this._offset = Math.round(this._dragStart.offset + dx / maxThumbLeft * maxOff);
        this.onPan();
      });
      document.addEventListener("mouseup", () => {
        this._dragStart = null;
      });
      this.scrollbar.addEventListener("mousedown", (e) => {
        if (e.target === this.thumb) {
          return;
        }
        const rect = this.scrollbar.getBoundingClientRect();
        const clickX = e.clientX - rect.left;
        const trackW = rect.width;
        const total = this.getDataLength();
        const maxOff = total - this.getMaxTicks();
        if (maxOff <= 0) {
          return;
        }
        this._offset = Math.round(clickX / trackW * maxOff);
        this.onPan();
      });
      this.wheelTarget.addEventListener("wheel", (e) => {
        const maxTicks = this.getMaxTicks();
        if (this.getDataLength() <= maxTicks) {
          return;
        }
        const delta = e.deltaX || (e.shiftKey ? e.deltaY : 0);
        if (delta === 0) {
          return;
        }
        e.preventDefault();
        const step = Math.max(1, Math.round(maxTicks * 0.05));
        this._offset += delta > 0 ? step : -step;
        this.onPan();
      }, { passive: false });
    }
    scrollbar;
    thumb;
    wheelTarget;
    onPan;
    getDataLength;
    getMaxTicks;
    _offset = Number.MAX_SAFE_INTEGER;
    // MAX = scroll to end (newest)
    _dragStart = null;
    get offset() {
      return this._offset;
    }
    set offset(v) {
      this._offset = v;
    }
    /** Clamp offset and update scrollbar thumb position. Returns the clamped page start index. */
    update(totalDataLength) {
      const maxTicks = this.getMaxTicks();
      if (totalDataLength <= maxTicks) {
        this.scrollbar.style.display = "none";
        return 0;
      }
      const maxOffset = Math.max(0, totalDataLength - maxTicks);
      this._offset = Math.max(0, Math.min(this._offset, maxOffset));
      this.scrollbar.style.display = "block";
      const trackW = this.scrollbar.clientWidth;
      const ratio = maxTicks / totalDataLength;
      const thumbW = Math.max(20, Math.round(ratio * trackW));
      const maxThumbLeft = trackW - thumbW;
      const thumbLeft = maxOffset > 0 ? Math.round(this._offset / maxOffset * maxThumbLeft) : 0;
      this.thumb.style.width = thumbW + "px";
      this.thumb.style.left = thumbLeft + "px";
      return this._offset;
    }
  };

  // src/webview/webviewUtils.ts
  function positionTooltip(tooltip, container, clientX, clientY) {
    tooltip.style.display = "block";
    const cRect = container.getBoundingClientRect();
    const tooltipW = tooltip.offsetWidth;
    let tooltipX = clientX - cRect.left + 12;
    if (tooltipX + tooltipW > cRect.width) {
      tooltipX = clientX - cRect.left - tooltipW - 12;
    }
    tooltip.style.left = tooltipX + "px";
    tooltip.style.top = clientY - cRect.top - tooltip.offsetHeight - 8 + "px";
  }
  function showCrosshair(id, x) {
    const line = document.getElementById(id);
    if (line) {
      line.setAttribute("x1", String(x));
      line.setAttribute("x2", String(x));
      line.style.display = "";
    }
  }
  function hideCrosshair(id) {
    const line = document.getElementById(id);
    if (line) {
      line.style.display = "none";
    }
  }

  // src/webview/logLSearch.ts
  var EMPTY = { matches: [], totalMatches: 0, commitCount: 0, error: null };
  function escapeRegex(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  function compileMatcher(query) {
    if (!query.text) {
      return null;
    }
    const source = query.isRegex ? query.text : escapeRegex(query.text);
    const flags = query.caseSensitive ? "g" : "gi";
    try {
      return new RegExp(source, flags);
    } catch (e) {
      return e instanceof Error ? e : new Error(String(e));
    }
  }
  function findRanges(text, re) {
    const ranges = [];
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      ranges.push([m.index, m.index + m[0].length]);
      if (m[0].length === 0) {
        re.lastIndex++;
      }
    }
    return ranges;
  }
  function searchCommits(commits2, query) {
    const matcher = compileMatcher(query);
    if (matcher === null) {
      return EMPTY;
    }
    if (matcher instanceof Error) {
      return { ...EMPTY, error: matcher.message };
    }
    const searchMessage = query.scope !== "diff";
    const searchDiff = query.scope !== "message";
    const matches = [];
    let totalMatches = 0;
    commits2.forEach((commit, index) => {
      const messageRanges = searchMessage ? findRanges(commit.message, matcher) : [];
      const hunkLines = [];
      if (searchDiff && commit.hunk) {
        commit.hunk.split("\n").forEach((line, lineIdx) => {
          const ranges = findRanges(line, matcher);
          if (ranges.length > 0) {
            hunkLines.push({ line: lineIdx, ranges });
          }
        });
      }
      const count = messageRanges.length + hunkLines.reduce((n, l) => n + l.ranges.length, 0);
      if (count === 0) {
        return;
      }
      matches.push({ hash: commit.hash, index, messageRanges, hunkLines, count });
      totalMatches += count;
    });
    return { matches, totalMatches, commitCount: matches.length, error: null };
  }
  function describeResult(result) {
    if (result.error) {
      return "Invalid regex";
    }
    if (result.totalMatches === 0) {
      return "No matches";
    }
    const m = result.totalMatches === 1 ? "1 match" : `${result.totalMatches} matches`;
    const c = result.commitCount === 1 ? "1 commit" : `${result.commitCount} commits`;
    return `${m} in ${c}`;
  }
  function splitByRanges(text, ranges) {
    if (ranges.length === 0) {
      return text ? [{ text, hit: false }] : [];
    }
    const sorted = [...ranges].filter(([s, e]) => e > s).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const segments = [];
    let cursor = 0;
    for (const [start, end] of sorted) {
      if (end <= cursor) {
        continue;
      }
      const from = Math.max(start, cursor);
      if (from > cursor) {
        segments.push({ text: text.slice(cursor, from), hit: false });
      }
      segments.push({ text: text.slice(from, end), hit: true });
      cursor = end;
    }
    if (cursor < text.length) {
      segments.push({ text: text.slice(cursor), hit: false });
    }
    return segments;
  }

  // src/webview/commitMessageMarkup.ts
  var PATTERNS = [
    ["code", /`[^`\n]+`/g],
    ["link", /\bhttps?:\/\/[^\s<>()]+[^\s<>().,;:!?'"]/g],
    ["trailer", /^(?:[A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)+|Refs?|See|Issue|Bug)(?=:\s)|^(?:fix(?:e[sd])?|close[sd]?|resolve[sd]?)(?=:?\s)/gim],
    ["email", /<[^<>\s]+@[^<>\s]+>/g],
    ["issue", /(?<![\w/])(?:[\w.-]+\/[\w.-]+)?#\d+\b/g],
    ["hash", /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/g]
  ];
  function tokenizeCommitMessage(text) {
    const tokens = [];
    for (const [kind, re] of PATTERNS) {
      for (const m of text.matchAll(re)) {
        const start = m.index;
        const end = start + m[0].length;
        if (!tokens.some((t) => start < t.end && end > t.start)) {
          tokens.push({ start, end, kind });
        }
      }
    }
    return tokens.sort((a, b) => a.start - b.start);
  }
  function splitCommitMessage(message) {
    const newline = message.indexOf("\n");
    if (newline < 0) {
      return { subject: message, bodyStart: -1 };
    }
    const rest = message.slice(newline).search(/\S/);
    return { subject: message.slice(0, newline), bodyStart: rest < 0 ? -1 : newline + rest };
  }
  function renderMessageSlice(message, from, to, searchRanges = []) {
    const tokens = tokenizeCommitMessage(message).filter((t) => t.end > from && t.start < to);
    const ranges = searchRanges.filter(([s, e]) => e > from && s < to && e > s);
    const cuts = /* @__PURE__ */ new Set([from, to]);
    for (const t of tokens) {
      cuts.add(Math.max(t.start, from));
      cuts.add(Math.min(t.end, to));
    }
    for (const [s, e] of ranges) {
      cuts.add(Math.max(s, from));
      cuts.add(Math.min(e, to));
    }
    const points = [...cuts].sort((a, b) => a - b);
    let out = "";
    for (let i = 0; i < points.length - 1; i++) {
      const [s, e] = [points[i], points[i + 1]];
      const token = tokens.find((t) => t.start <= s && e <= t.end);
      const hit = ranges.some(([rs, re]) => rs <= s && e <= re);
      let piece = html`${message.slice(s, e)}`;
      if (hit) {
        piece = `<mark class="hl">${piece}</mark>`;
      }
      if (token?.kind === "link") {
        piece = html`<a class="cm-link" href="${message.slice(token.start, token.end)}">` + piece + "</a>";
      } else if (token) {
        piece = `<span class="cm-${token.kind}">${piece}</span>`;
      }
      out += piece;
    }
    return out;
  }

  // src/webview/gitLogLPanel.ts
  var vscode = acquireVsCodeApi();
  var commits = [];
  var display = { showAuthor: true, showDate: true, dateFormat: "relative", showGitCommand: false };
  var selectedA = null;
  var selectedB = null;
  var focusedIndex = -1;
  var timelineEl = document.getElementById("timeline");
  var compareBtn = document.getElementById("compareBtn");
  var clearBtn = document.getElementById("clearBtn");
  var prevBtn = document.getElementById("prevBtn");
  var nextBtn = document.getElementById("nextBtn");
  var expandAllBtn = document.getElementById("expandAllBtn");
  var collapseAllBtn = document.getElementById("collapseAllBtn");
  var selectionInfoEl = document.getElementById("selectionInfo");
  var titleEl = document.getElementById("title");
  var subtitleEl = document.getElementById("subtitle");
  var gitCommandEl = document.getElementById("gitCommand");
  var chartContainer = document.getElementById("chartContainer");
  var chartSection = document.getElementById("chartSection");
  var chartTooltip = document.getElementById("chartTooltip");
  var panScrollbar = document.getElementById("panScrollbar");
  var panThumb = document.getElementById("panThumb");
  var searchInput = document.getElementById("searchInput");
  var regexBtn = document.getElementById("regexBtn");
  var caseBtn = document.getElementById("caseBtn");
  var scopeSel = document.getElementById("scopeSel");
  var prevMatchBtn = document.getElementById("prevMatchBtn");
  var nextMatchBtn = document.getElementById("nextMatchBtn");
  var onlyMatchesChk = document.getElementById("onlyMatchesChk");
  var searchInfoEl = document.getElementById("searchInfo");
  function postMessage(msg) {
    vscode.postMessage(msg);
  }
  compareBtn.addEventListener("click", () => {
    if (selectedA && selectedB) {
      postMessage({ command: "compare", hashA: selectedA, hashB: selectedB });
    }
  });
  clearBtn.addEventListener("click", () => {
    selectedA = null;
    selectedB = null;
    updateSelectionInfo();
    refreshBadges();
  });
  prevBtn.addEventListener("click", () => navigate(-1));
  nextBtn.addEventListener("click", () => navigate(1));
  expandAllBtn.addEventListener("click", () => {
    timelineEl.querySelectorAll(".commit-row").forEach((r) => {
      r.classList.add("expanded");
      updateChevron(r);
    });
  });
  collapseAllBtn.addEventListener("click", () => {
    timelineEl.querySelectorAll(".commit-row").forEach((r) => {
      r.classList.remove("expanded");
      updateChevron(r);
    });
  });
  document.addEventListener("keydown", (e) => {
    if (e.ctrlKey && (e.key === "f" || e.key === "F")) {
      e.preventDefault();
      searchInput.focus();
      searchInput.select();
      return;
    }
    const tag = e.target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") {
      return;
    }
    if (e.ctrlKey && e.key === "ArrowLeft") {
      e.preventDefault();
      navigate(-1);
    } else if (e.ctrlKey && e.key === "ArrowRight") {
      e.preventDefault();
      navigate(1);
    } else if (e.ctrlKey && e.key === "/") {
      e.preventDefault();
      timelineEl.querySelectorAll(".commit-row").forEach((r) => {
        r.classList.remove("expanded");
        updateChevron(r);
      });
    } else if (e.ctrlKey && e.key === "*") {
      e.preventDefault();
      timelineEl.querySelectorAll(".commit-row").forEach((r) => {
        r.classList.add("expanded");
        updateChevron(r);
      });
    }
  });
  window.addEventListener("message", (event) => {
    const msg = event.data;
    console.log("[gitLogL] received message:", msg.command, msg);
    switch (msg.command) {
      case "setCommits":
        commits = msg.commits;
        focusedIndex = commits.length > 0 ? 0 : -1;
        titleEl.textContent = (msg.mode === "fileHistory" ? "File History: " : "Git Log -L: ") + msg.label;
        document.body.classList.toggle("no-diff", msg.canDiff === false);
        subtitleEl.textContent = plural(commits.length, "commit") + (msg.canDiff === false ? "" : " \u2014 click a commit to select A / B for comparison");
        display = msg.display;
        gitCommandEl.textContent = msg.gitCommand ?? "";
        gitCommandEl.hidden = !display.showGitCommand || !msg.gitCommand;
        subtitleEl.title = display.showGitCommand ? "" : msg.gitCommand ?? "";
        renderTimeline();
        renderChart();
        window.focus();
        break;
    }
  });
  function renderTimeline() {
    if (commits.length === 0) {
      timelineEl.innerHTML = '<div class="empty-state">No commits found for this range.</div>';
      prevBtn.disabled = true;
      nextBtn.disabled = true;
      return;
    }
    prevBtn.disabled = false;
    nextBtn.disabled = false;
    timelineEl.innerHTML = "";
    rowEls = [];
    highlightedRows = /* @__PURE__ */ new Set();
    commits.forEach((commit, idx) => {
      const row = document.createElement("div");
      row.className = "commit-row";
      row.dataset.hash = commit.hash;
      row.dataset.idx = String(idx);
      const metaText = [
        display.showAuthor ? authorName(commit.author) : "",
        display.showDate ? formatDisplayDate(new Date(commit.date), display.dateFormat) : ""
      ].filter(Boolean).join(" \xB7 ");
      const header = document.createElement("div");
      header.className = "commit-header";
      const statHtml = commit.added || commit.removed ? html`<span class="stat"><span class="stat-add">+${commit.added}</span> <span class="stat-del">-${commit.removed}</span></span>` : html`<span class="stat"><span class="stat-add"></span> <span class="stat-del"></span></span>`;
      const renameHtml = commit.filePathAtCommit ? html`<span class="rename" title="File was at ${commit.filePathAtCommit} in this commit">↪ ${commit.filePathAtCommit}</span>` : "";
      header.innerHTML = html`
      <button class="ab-btn" data-action="ab" title="Mark as A or B for comparison">·</button>
      <i class="chevron codicon codicon-chevron-right"></i>
      <button class="diff-btn" data-action="openFileDiff" title="Open this file's change as a diff to the side"><i class="codicon codicon-diff-single"></i></button>
      ${raw(statHtml)}
      <span class="hash" data-action="openCommit" title="Open commit in multi-diff editor">${commit.shortHash}</span>
      <span class="message">${raw(subjectHtml(commit.message))}</span>
      ${raw(renameHtml)}
      <span class="meta" title="${commit.author}">${metaText}</span>`;
      const hunkEl = document.createElement("div");
      hunkEl.className = "hunk";
      hunkEl.innerHTML = `<div class="commit-body">${bodyHtml(commit.message)}</div><pre class="diff">${renderHunk(commit.hunk)}</pre>`;
      row.appendChild(header);
      row.appendChild(hunkEl);
      header.querySelector('[data-action="ab"]').addEventListener("click", (e) => {
        e.stopPropagation();
        onAbClick(commit.hash);
      });
      header.querySelector('[data-action="openCommit"]').addEventListener("click", (e) => {
        e.stopPropagation();
        postMessage({ command: "openCommit", hash: commit.hash });
      });
      header.querySelector('[data-action="openFileDiff"]').addEventListener("click", (e) => {
        e.stopPropagation();
        postMessage({ command: "openFileDiff", hash: commit.hash });
      });
      header.addEventListener("click", (e) => {
        if (e.target.closest('[data-action="ab"]')) {
          return;
        }
        if (e.target.closest('[data-action="openCommit"]')) {
          return;
        }
        if (e.target.closest('[data-action="openFileDiff"]')) {
          return;
        }
        row.classList.toggle("expanded");
        updateChevron(row);
      });
      timelineEl.appendChild(row);
      rowEls.push(row);
    });
    updateSelectionInfo();
    if (searchInput.value) {
      runSearch();
    }
  }
  function onAbClick(hash) {
    if (selectedA === hash) {
      selectedA = null;
    } else if (selectedB === hash) {
      selectedB = null;
    } else if (!selectedA) {
      selectedA = hash;
    } else if (!selectedB) {
      selectedB = hash;
    } else {
      selectedB = hash;
    }
    updateSelectionInfo();
    refreshBadges();
  }
  function refreshBadges() {
    timelineEl.querySelectorAll(".commit-row").forEach((row) => {
      const hash = row.dataset.hash;
      const btn = row.querySelector('[data-action="ab"]');
      if (!btn) {
        return;
      }
      if (hash === selectedA) {
        btn.className = "ab-btn sel-a";
        btn.textContent = "A";
      } else if (hash === selectedB) {
        btn.className = "ab-btn sel-b";
        btn.textContent = "B";
      } else {
        btn.className = "ab-btn";
        btn.textContent = "\xB7";
      }
    });
  }
  function navigate(dir) {
    const next = focusedIndex + dir;
    if (next < 0 || next >= commits.length) {
      return;
    }
    navigateTo(next, true);
  }
  function navigateTo(idx, expand) {
    focusedIndex = idx;
    const rows = timelineEl.querySelectorAll(".commit-row");
    rows.forEach((r, i) => {
      r.classList.toggle("focused", i === idx);
      if (i === idx && expand) {
        r.classList.add("expanded");
        updateChevron(r);
        const stickyHeader = document.querySelector(".sticky-header");
        const headerHeight = stickyHeader ? stickyHeader.getBoundingClientRect().height : 0;
        const rowTop = r.getBoundingClientRect().top + window.scrollY;
        const scrollTarget = rowTop - headerHeight - 4;
        window.scrollTo({ top: scrollTarget, behavior: "smooth" });
      }
    });
  }
  function updateChevron(row) {
    const ch = row.querySelector(".chevron");
    if (!ch) {
      return;
    }
    const expanded = row.classList.contains("expanded");
    ch.classList.toggle("codicon-chevron-down", expanded);
    ch.classList.toggle("codicon-chevron-right", !expanded);
  }
  function updateSelectionInfo() {
    const a = selectedA ? commits.find((c) => c.hash === selectedA) : null;
    const b = selectedB ? commits.find((c) => c.hash === selectedB) : null;
    if (a && b) {
      selectionInfoEl.textContent = "A: " + a.shortHash + "  B: " + b.shortHash;
      compareBtn.disabled = false;
    } else if (a) {
      selectionInfoEl.textContent = "A: " + a.shortHash + "  \u2014 pick B";
      compareBtn.disabled = true;
    } else {
      selectionInfoEl.textContent = "";
      compareBtn.disabled = true;
    }
  }
  function renderHunk(hunk, hunkLines = []) {
    if (!hunk) {
      return '<span style="opacity:0.4">(no diff \u2014 file added or rename only)</span>';
    }
    const rangesByLine = new Map(hunkLines.map((l) => [l.line, l.ranges]));
    return hunk.split("\n").map((line, idx) => {
      const ranges = rangesByLine.get(idx);
      const body = ranges ? highlightSegments(line, ranges) : html`${line}`;
      if (line.startsWith("@@")) {
        return `<span class="diff-hunk-header">${body}</span>`;
      }
      if (line.startsWith("+")) {
        return `<span class="diff-add">${body}</span>`;
      }
      if (line.startsWith("-")) {
        return `<span class="diff-del">${body}</span>`;
      }
      return `<span class="diff-ctx">${body}</span>`;
    }).join("\n");
  }
  var rowEls = [];
  var searchResult = { matches: [], totalMatches: 0, commitCount: 0, error: null };
  var highlightedRows = /* @__PURE__ */ new Set();
  var currentMatch = -1;
  var searchDebounce = 0;
  function currentQuery() {
    return {
      text: searchInput.value,
      isRegex: regexBtn.classList.contains("active"),
      caseSensitive: caseBtn.classList.contains("active"),
      scope: scopeSel.value
    };
  }
  function runSearch() {
    const query = currentQuery();
    searchResult = searchCommits(commits, query);
    searchInput.classList.toggle("invalid", searchResult.error !== null);
    searchInfoEl.textContent = query.text ? describeResult(searchResult) : "";
    applyHighlights();
    const hasMatches = searchResult.matches.length > 0;
    prevMatchBtn.disabled = !hasMatches;
    nextMatchBtn.disabled = !hasMatches;
    currentMatch = -1;
    if (hasMatches) {
      revealMatch(0);
    }
  }
  function applyHighlights() {
    const matchedRows = new Set(searchResult.matches.map((m) => m.index));
    for (const idx of highlightedRows) {
      if (!matchedRows.has(idx)) {
        renderRowContent(idx, null);
      }
    }
    for (const match of searchResult.matches) {
      renderRowContent(match.index, match);
    }
    highlightedRows = matchedRows;
    rowEls.forEach((row, idx) => row.classList.toggle("match", matchedRows.has(idx)));
    document.body.classList.toggle("filter-matches", onlyMatchesChk.checked && searchInput.value !== "");
  }
  function subjectHtml(message, ranges = []) {
    if (!message) {
      return "(no message)";
    }
    const { subject, bodyStart } = splitCommitMessage(message);
    const marker = bodyStart >= 0 ? '<span class="body-marker" aria-hidden="true">\u22EF</span>' : "";
    return renderMessageSlice(message, 0, subject.length, ranges) + marker;
  }
  function bodyHtml(message, ranges = []) {
    const { bodyStart } = splitCommitMessage(message);
    return bodyStart < 0 ? "" : renderMessageSlice(message, bodyStart, message.length, ranges);
  }
  function renderRowContent(idx, highlight) {
    const row = rowEls[idx];
    const commit = commits[idx];
    if (!row || !commit) {
      return;
    }
    const msgEl = row.querySelector(".message");
    const bodyEl = row.querySelector(".commit-body");
    const preEl = row.querySelector("pre.diff");
    const ranges = highlight ? highlight.messageRanges : [];
    if (msgEl) {
      msgEl.innerHTML = subjectHtml(commit.message, ranges);
    }
    if (bodyEl) {
      bodyEl.innerHTML = bodyHtml(commit.message, ranges);
    }
    if (preEl) {
      preEl.innerHTML = renderHunk(commit.hunk, highlight ? highlight.hunkLines : []);
    }
  }
  function highlightSegments(text, ranges) {
    return splitByRanges(text, ranges).map((seg) => seg.hit ? html`<mark class="hl">${seg.text}</mark>` : html`${seg.text}`).join("");
  }
  function revealMatch(matchIdx) {
    const match = searchResult.matches[matchIdx];
    if (!match) {
      return;
    }
    const previous = currentMatch >= 0 ? searchResult.matches[currentMatch] : null;
    if (previous) {
      rowEls[previous.index]?.querySelectorAll("mark.hl.current").forEach((m) => m.classList.remove("current"));
    }
    currentMatch = matchIdx;
    navigateTo(match.index, true);
    rowEls[match.index]?.querySelector("mark.hl")?.classList.add("current");
    searchInfoEl.textContent = describeResult(searchResult) + " \u2014 " + (matchIdx + 1) + "/" + searchResult.matches.length;
  }
  function stepMatch(dir) {
    const n = searchResult.matches.length;
    if (n === 0) {
      return;
    }
    revealMatch((currentMatch + dir + n) % n);
  }
  function scheduleSearch() {
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(runSearch, 150);
  }
  searchInput.addEventListener("input", scheduleSearch);
  scopeSel.addEventListener("change", runSearch);
  onlyMatchesChk.addEventListener("change", applyHighlights);
  [regexBtn, caseBtn].forEach((btn) => btn.addEventListener("click", () => {
    btn.classList.toggle("active");
    runSearch();
  }));
  prevMatchBtn.addEventListener("click", () => stepMatch(-1));
  nextMatchBtn.addEventListener("click", () => stepMatch(1));
  searchInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      stepMatch(e.shiftKey ? -1 : 1);
    } else if (e.key === "Escape") {
      e.preventDefault();
      searchInput.value = "";
      runSearch();
      searchInput.blur();
    }
  });
  var CHART_PAD = { top: 20, right: 40, bottom: 20, left: 40 };
  var CHART_BAND_H = 100;
  var MAX_VISIBLE_TICKS = 100;
  var chartChronological = [];
  var chartXStep = 0;
  var chartSvgEl = null;
  var chartPageStart = 0;
  var chartPageCount = 0;
  var panCtrl = new PanController(
    panScrollbar,
    panThumb,
    chartContainer,
    () => renderChart(),
    () => chartChronological.length,
    () => MAX_VISIBLE_TICKS
  );
  function renderChart() {
    const hasLineData = commits.some((c) => c.added > 0 || c.removed > 0);
    if (!hasLineData || commits.length < 2) {
      chartSection.style.display = "none";
      panCtrl.update(0);
      return;
    }
    chartSection.style.display = "";
    chartChronological = [...commits].reverse();
    const totalN = chartChronological.length;
    chartPageStart = panCtrl.update(totalN);
    chartPageCount = Math.min(MAX_VISIBLE_TICKS, totalN);
    const pageCommits = chartChronological.slice(chartPageStart, chartPageStart + chartPageCount);
    const n = pageCommits.length;
    const containerWidth = chartContainer.clientWidth || 600;
    const svgW = Math.max(containerWidth, 200);
    const plotW = svgW - CHART_PAD.left - CHART_PAD.right;
    chartXStep = n > 1 ? plotW / (n - 1) : plotW;
    const svgH = CHART_PAD.top + CHART_BAND_H + CHART_PAD.bottom;
    const data = pageCommits.map((c) => ({ added: c.added, removed: c.removed }));
    const maxTotal = Math.max(...data.map((d) => d.added + d.removed), 1);
    let svg = `<svg viewBox="0 0 ${svgW} ${svgH}" xmlns="http://www.w3.org/2000/svg">`;
    svg += renderAddedRemovedBars(data, CHART_PAD.top, CHART_BAND_H, plotW, n, chartXStep, CHART_PAD);
    svg += renderYAxisFromRange(0, maxTotal, CHART_PAD.top, CHART_BAND_H, plotW, 3, CHART_PAD);
    svg += renderDateXAxis(
      pageCommits.map((c) => c.date),
      n,
      chartXStep,
      svgH - 4,
      CHART_PAD,
      Math.max(1, Math.floor(n / 8))
    );
    svg += `<line id="chartCrosshair" x1="0" y1="${CHART_PAD.top}" x2="0" y2="${CHART_PAD.top + CHART_BAND_H}" stroke="var(--vscode-foreground)" stroke-width="0.5" opacity="0.5" style="display:none"/>`;
    svg += `<rect id="chartHitArea" x="${CHART_PAD.left}" y="${CHART_PAD.top}" width="${plotW}" height="${CHART_BAND_H}" fill="transparent" style="cursor:crosshair"/>`;
    svg += "</svg>";
    chartContainer.querySelector("svg")?.remove();
    chartContainer.insertAdjacentHTML("afterbegin", svg);
    chartSvgEl = chartContainer.querySelector("svg");
    if (chartSvgEl) {
      chartSvgEl.addEventListener("mousemove", onChartMouseMove);
      chartSvgEl.addEventListener("mouseleave", onChartMouseLeave);
      chartSvgEl.addEventListener("click", onChartClick);
    }
  }
  function chartXToIdx(clientX) {
    if (!chartSvgEl || chartPageCount === 0) {
      return -1;
    }
    const rect = chartSvgEl.getBoundingClientRect();
    const svgX = (clientX - rect.left) / rect.width * chartSvgEl.viewBox.baseVal.width;
    const dataX = svgX - CHART_PAD.left;
    const localIdx = Math.round(dataX / chartXStep);
    if (localIdx < 0 || localIdx >= chartPageCount) {
      return -1;
    }
    return chartPageStart + localIdx;
  }
  function onChartMouseMove(e) {
    const me = e;
    const target = me.target;
    if (target.id !== "chartHitArea") {
      return;
    }
    const idx = chartXToIdx(me.clientX);
    if (idx < 0 || idx >= chartChronological.length) {
      return;
    }
    const c = chartChronological[idx];
    const localIdx = idx - chartPageStart;
    const x = CHART_PAD.left + localIdx * chartXStep;
    showCrosshair("chartCrosshair", x);
    chartTooltip.innerHTML = renderCommitTooltipHeader(c.shortHash, c.message || "(no message)", authorName(c.author), formatExactDateTime(new Date(c.date))) + html`<div class="stat"><span class="added">+${c.added}</span> <span class="deleted">-${c.removed}</span></div>`;
    positionTooltip(chartTooltip, chartContainer, me.clientX, me.clientY);
  }
  function onChartMouseLeave() {
    hideCrosshair("chartCrosshair");
    chartTooltip.style.display = "none";
  }
  function onChartClick(e) {
    const me = e;
    const target = me.target;
    if (target.id !== "chartHitArea") {
      return;
    }
    const idx = chartXToIdx(me.clientX);
    if (idx < 0 || idx >= chartChronological.length) {
      return;
    }
    const hash = chartChronological[idx].hash;
    const timelineIdx = commits.findIndex((c) => c.hash === hash);
    if (timelineIdx >= 0) {
      navigateTo(timelineIdx, true);
    }
  }
  var chartResizeObserver = new ResizeObserver(() => {
    if (commits.length > 0) {
      renderChart();
    }
  });
  chartResizeObserver.observe(chartContainer);
  postMessage({ command: "ready" });
  console.log("[gitLogL] sent ready message");
})();
