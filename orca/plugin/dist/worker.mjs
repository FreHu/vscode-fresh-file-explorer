// orca/src/worker.ts
import * as path11 from "node:path";

// src/extension/deltaTimer.ts
var DeltaTracker = class {
  last;
  /** Record `now` and return ms since the previous tick. The first tick has
   *  no predecessor, so it reports 0 (renders as "+0ms"). */
  tick(now) {
    if (this.last === void 0) {
      this.last = now;
      return 0;
    }
    const delta = now - this.last;
    this.last = now;
    return delta;
  }
  reset() {
    this.last = void 0;
  }
};
function formatDelta(deltaMs, width = 8) {
  return `+${deltaMs}ms`.padStart(width);
}

// src/utils/log.ts
var sink;
var deltas = new DeltaTracker();
function setLogSink(next) {
  sink = next;
}
function log(message, level = "info", now = Date.now()) {
  if (!sink) {
    return;
  }
  sink(level, `(${formatDelta(deltas.tick(now))}) ${message}`);
}

// orca/src/paging.ts
var PART_CHARS = 3e5;
var HOLD_MS = 12e4;
function splitText(text, size = PART_CHARS) {
  const parts = [];
  for (let at = 0; at < text.length; ) {
    let end = Math.min(at + size, text.length);
    const last = text.charCodeAt(end - 1);
    if (end < text.length && last >= 55296 && last <= 56319) end = end - 1 > at ? end - 1 : end + 1;
    parts.push(text.slice(at, end));
    at = end;
  }
  return parts.length ? parts : [""];
}
var AnswerPages = class {
  constructor(size = PART_CHARS, now = Date.now) {
    this.size = size;
    this.now = now;
  }
  size;
  now;
  held = /* @__PURE__ */ new Map();
  next = 0;
  /** Serializes `value` and returns its first part; the rest waits under an id for `part`. */
  page(value) {
    this.sweep();
    const parts = splitText(JSON.stringify(value), this.size);
    if (parts.length === 1) return { text: parts[0] };
    const id = `a${++this.next}`;
    this.held.set(id, { parts, fetched: 1, at: this.now() });
    return { text: parts[0], more: { id, parts: parts.length } };
  }
  /** Returns one later part; the answer is let go once its last part is fetched. */
  part(id, index) {
    const entry = this.held.get(id);
    if (!entry || index < 1 || index >= entry.parts.length) {
      throw Object.assign(new Error(`No part ${index} of answer ${id}: it was fetched or expired; load again.`), { code: "not_found" });
    }
    entry.fetched++;
    if (entry.fetched >= entry.parts.length) this.held.delete(id);
    return entry.parts[index];
  }
  /** Drops answers held longer than {@link HOLD_MS}, such as one a closed page never finished. */
  sweep() {
    for (const [id, entry] of this.held) {
      if (this.now() - entry.at > HOLD_MS) this.held.delete(id);
    }
  }
  /** Counts the answers held, for tests. */
  get size_() {
    return this.held.size;
  }
};

// orca/src/wire.ts
function packRepoFiles(repo) {
  const { files, commitRows, ...rest } = repo;
  const commitTable = [];
  const indexOf = /* @__PURE__ */ new Map();
  const commitIndex = (f) => {
    let commit = indexOf.get(f.commit);
    if (commit === void 0) {
      commit = commitTable.length;
      indexOf.set(f.commit, commit);
      commitTable.push({ hash: f.commit, message: f.message, author: f.author, date: f.date });
    }
    return commit;
  };
  const hasCommit = (f) => Boolean(f.commit);
  const rows = files.map((f) => {
    const commit = hasCommit(f) ? commitIndex(f) : void 0;
    const shared = commit === void 0 ? void 0 : commitTable[commit];
    return {
      path: f.path,
      status: f.status,
      ...f.pending ? { pending: true } : {},
      ...commit !== void 0 ? { commit } : {},
      ...f.date !== void 0 && f.date !== shared?.date ? { date: f.date } : {},
      ...!shared && f.author !== void 0 ? { author: f.author } : {},
      ...!shared && f.message !== void 0 ? { message: f.message } : {},
      ...f.oldPath ? { oldPath: f.oldPath } : {}
    };
  });
  const fileIndex = new Map(files.map((f, i) => [f.path, i]));
  const packedCommitRows = commitRows?.filter(hasCommit).map((f) => ({
    file: fileIndex.get(f.path) ?? f.path,
    status: f.status,
    commit: commitIndex(f),
    ...f.oldPath ? { oldPath: f.oldPath } : {},
    ...f.superseded ? { superseded: true } : {}
  }));
  return { ...rest, files: rows, ...packedCommitRows ? { commitRows: packedCommitRows } : {}, commitTable };
}

// src/config/coreSettings.ts
var DEFAULT_CORE_SETTINGS = {
  gitTimeoutMs: () => 3e4,
  aiCoAuthorEmails: () => /* @__PURE__ */ new Set(),
  showLineChanges: () => false
};
var current = DEFAULT_CORE_SETTINGS;
function coreSettings() {
  return current;
}

// src/git/gitOperations.ts
import * as fs from "fs";

// src/git/gitSpawn.ts
import * as cp from "child_process";
var GIT_TIMEOUT_SETTING = "freshFileExplorer.gitTimeout";
var GIT_OUTPUT_CONFIG = [
  "log.abbrevCommit=false",
  "format.pretty=medium",
  "log.date=default",
  "log.decorate=no",
  "log.showSignature=false",
  "diff.noprefix=false",
  "diff.mnemonicPrefix=false",
  "color.ui=never",
  "log.follow=false"
].flatMap((setting) => ["-c", setting]);
var GitError = class extends Error {
  stderr;
  exitCode;
  signal;
  timedOut;
  args;
  cwd;
  constructor(message, details) {
    super(message);
    this.name = "GitError";
    this.stderr = details.stderr ?? "";
    this.exitCode = details.exitCode ?? null;
    this.signal = details.signal ?? null;
    this.timedOut = details.timedOut ?? false;
    this.args = details.args;
    this.cwd = details.cwd;
    if (details.cause !== void 0) {
      this.cause = details.cause;
    }
  }
  toString() {
    return this.message;
  }
};
function spawnGitSettled(args, cwd, timeout, handlers) {
  return new Promise((resolve2, reject) => {
    const child = cp.spawn("git", [...GIT_OUTPUT_CONFIG, ...args], { cwd, timeout });
    let stderr = "";
    if (handlers.stdin !== void 0) {
      child.stdin.on("error", () => {
      });
      child.stdin.end(handlers.stdin);
    }
    child.stdout.on("data", (data) => handlers.onStdout(data));
    child.stderr.on("data", (data) => {
      stderr += data.toString();
    });
    child.on("error", (error) => {
      reject(
        new GitError(error.message, {
          stderr,
          args,
          cwd,
          cause: error
        })
      );
    });
    child.on("close", (code, signal) => {
      handlers.onFinish?.();
      if (signal !== null) {
        const timedOut = timeout !== void 0;
        const message = timedOut ? `git timed out after ${timeout}ms \u2014 increase \`${GIT_TIMEOUT_SETTING}\` if this repository is large (git ${args[0] ?? ""})` : `git was terminated by ${signal} (git ${args[0] ?? ""})`;
        reject(new GitError(message, { stderr, exitCode: code, signal, timedOut, args, cwd }));
        return;
      }
      if (code !== 0 && !(code !== null && handlers.okExitCodes?.includes(code))) {
        reject(
          new GitError(stderr || `git exited with code ${code}`, {
            stderr,
            exitCode: code,
            args,
            cwd
          })
        );
        return;
      }
      resolve2(handlers.onSuccess());
    });
  });
}

// src/git/gitOperations.ts
var gitPathDecoder = new TextDecoder("utf-8");
var gitPathEncoder = new TextEncoder();
function execGitWithArgs(args, cwd, options = {}) {
  const decoder = new TextDecoder("utf-8");
  let stdout = "";
  return spawnGitSettled(args, cwd, options.timeout, {
    onStdout: (data) => {
      stdout += decoder.decode(data, { stream: true });
    },
    onSuccess: () => stdout + decoder.decode(),
    stdin: options.stdin,
    okExitCodes: options.okExitCodes
  });
}
function decodeGitPath(gitPath) {
  if (gitPath.startsWith('"') && gitPath.endsWith('"')) {
    gitPath = gitPath.slice(1, -1);
  }
  if (!gitPath.includes("\\")) {
    return gitPath;
  }
  const bytes = [];
  let i = 0;
  while (i < gitPath.length) {
    if (gitPath[i] === "\\" && i + 3 < gitPath.length) {
      const octal = gitPath.substring(i + 1, i + 4);
      if (/^[0-7]{3}$/.test(octal)) {
        bytes.push(parseInt(octal, 8));
        i += 4;
        continue;
      }
    }
    const char = gitPath.charCodeAt(i);
    if (char < 128) {
      bytes.push(char);
    } else {
      const encoded = gitPathEncoder.encode(gitPath[i]);
      bytes.push(...encoded);
    }
    i++;
  }
  return gitPathDecoder.decode(new Uint8Array(bytes));
}
async function gitProbeSucceeds(args, cwd) {
  try {
    await execGitWithArgs(args, cwd, { timeout: coreSettings().gitTimeoutMs() });
    return true;
  } catch {
    return false;
  }
}
function fileExists(filePath) {
  return new Promise((resolve2) => {
    fs.access(filePath, fs.constants.F_OK, (err) => {
      resolve2(!err);
    });
  });
}

// src/git/refSyntax.ts
function parseAncestorRef(ref) {
  const m = /^(.+?)(?:~(\d*)|\^)$/.exec(ref.trim());
  if (!m) {
    return void 0;
  }
  return { base: m[1], offset: m[2] === void 0 || m[2] === "" ? 1 : Number(m[2]) };
}

// src/git/gitCommitQueries.ts
var MESSAGES_PER_CALL = 100;
async function getCommitMessages(repoFullPath, hashes) {
  const ids = [...new Set(hashes.filter((h) => /^[0-9a-f]{4,64}$/i.test(h)))];
  const messages = /* @__PURE__ */ new Map();
  for (let i = 0; i < ids.length; i += MESSAGES_PER_CALL) {
    const args = ["show", "-s", "--no-color", "--format=%H%x00%B%x1e", ...ids.slice(i, i + MESSAGES_PER_CALL)];
    const output = await execGitWithArgs(args, repoFullPath, { timeout: coreSettings().gitTimeoutMs() });
    const byFullHash = /* @__PURE__ */ new Map();
    for (const record of output.split("")) {
      const nul = record.indexOf("\0");
      if (nul < 0) {
        continue;
      }
      byFullHash.set(record.slice(0, nul).trim(), record.slice(nul + 1).trim());
    }
    for (const id of ids.slice(i, i + MESSAGES_PER_CALL)) {
      const full = [...byFullHash.keys()].find((h) => h.startsWith(id.toLowerCase()));
      if (full !== void 0) {
        messages.set(id, byFullHash.get(full));
      }
    }
  }
  return messages;
}
var EMPTY_TREE = {
  sha1: "4b825dc642cb6eb9a060e54bf8d69288fbee4904",
  sha256: "6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321"
};
async function clampAncestorRef(repoFullPath, ref) {
  const ancestor = parseAncestorRef(ref);
  if (ancestor === void 0) {
    return { ref };
  }
  if (await gitProbeSucceeds(["rev-parse", "--verify", "-q", `${ref.trim()}^{commit}`], repoFullPath)) {
    return { ref };
  }
  try {
    const opts = { timeout: coreSettings().gitTimeoutMs() };
    const [count, format] = await Promise.all([
      execGitWithArgs(["rev-list", "--count", "--first-parent", "--end-of-options", ancestor.base], repoFullPath, opts),
      execGitWithArgs(["rev-parse", "--show-object-format"], repoFullPath, opts)
    ]);
    const available = parseInt(count.trim(), 10);
    const emptyTree = EMPTY_TREE[format.trim()];
    if (emptyTree && !Number.isNaN(available) && ancestor.offset >= available) {
      return { ref: emptyTree, availableCommits: available };
    }
  } catch {
  }
  return { ref };
}
async function getMergeBase(repoFullPath, ref1, ref2) {
  for (const ref of [ref1, ref2]) {
    const clamped = await clampAncestorRef(repoFullPath, ref);
    if (clamped.availableCommits !== void 0) {
      return clamped.ref;
    }
  }
  const output = await execGitWithArgs(["merge-base", ref1, ref2], repoFullPath, { timeout: coreSettings().gitTimeoutMs() });
  return output.trim();
}
async function getCurrentBranch(repoFullPath) {
  try {
    const out = await execGitWithArgs(
      ["rev-parse", "--abbrev-ref", "HEAD"],
      repoFullPath,
      { timeout: coreSettings().gitTimeoutMs() }
    );
    const name = out.trim();
    return name && name !== "HEAD" ? name : void 0;
  } catch {
    return void 0;
  }
}
async function getDefaultBranch(repoFullPath) {
  try {
    const out = await execGitWithArgs(
      ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"],
      repoFullPath,
      { timeout: coreSettings().gitTimeoutMs() }
    );
    const ref = out.trim();
    if (ref) {
      return ref;
    }
  } catch {
  }
  for (const candidate of ["main", "master"]) {
    try {
      await execGitWithArgs(
        ["rev-parse", "--verify", "--quiet", `refs/heads/${candidate}`],
        repoFullPath,
        { timeout: coreSettings().gitTimeoutMs() }
      );
      return candidate;
    } catch {
    }
  }
  return void 0;
}
async function getAvailableBranches(repoFullPath) {
  const output = await execGitWithArgs(
    ["for-each-ref", "--sort=-committerdate", `--format=${BRANCH_LIST_FORMAT}`, "refs/heads", "refs/remotes", "refs/tags"],
    repoFullPath,
    { timeout: coreSettings().gitTimeoutMs() }
  );
  return parseBranchList(output);
}
var BRANCH_LIST_FORMAT = "%(refname:short)	%(refname)	%(committerdate:relative)	%(committerdate:unix)";
function parseBranchList(output) {
  return output.split("\n").map((line) => line.trim()).filter(Boolean).map((line) => line.split("	")).filter(([name, fullName]) => name && !(fullName?.startsWith("refs/remotes/") && fullName.endsWith("/HEAD"))).map(([name, fullName, relativeDate = "", seconds = "0"]) => {
    const isTag = fullName?.startsWith("refs/tags/") ?? false;
    return { name, relativeDate: isTag ? `tag \xB7 ${relativeDate}` : relativeDate, date: Number(seconds) * 1e3, isTag };
  });
}

// orca/src/workspaceList.ts
function isSameBranch(base, branch) {
  return base === branch || base.slice(base.indexOf("/") + 1) === branch;
}
function workspaceTitle(row) {
  return row.kind === "worktree" ? row.path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || row.name : row.name;
}
function workspaceChoices(rows, hiddenProjects, currentId) {
  return rows.filter((row) => !(row.projectId && hiddenProjects.has(row.projectId))).map((row) => ({
    id: row.id,
    title: workspaceTitle(row),
    kind: row.kind,
    ...row.branch ? { branch: row.branch } : {},
    ...row.project ? { project: row.project } : {},
    remote: row.hostId !== null && row.hostId !== "local",
    current: row.id === currentId
  }));
}

// src/pathTypes.ts
function normalizePath(path12) {
  return path12.replace(/\\/g, "/");
}
function asAbsolutePath(path12) {
  return normalizePath(path12);
}
function asNormalizedRepoPath(path12) {
  return normalizePath(path12);
}

// orca/src/repoData.ts
import { readFile } from "node:fs/promises";
import * as path7 from "node:path";

// orca/src/diff/request.ts
var WORKTREE = "WORKTREE";

// src/fresh-files/dataCollector.ts
import * as path5 from "path";

// src/git/gitLogStream.ts
import * as path from "path";

// src/types.ts
function asCommitHash(value) {
  return value;
}
function asCommitMessage(value) {
  return value;
}
function asCommitAuthor(value) {
  return value;
}

// src/git/gitDateUtils.ts
function parseCommitDate(iso) {
  const date = new Date(iso);
  if (iso.endsWith("Z")) {
    return { date, tzOffsetMinutes: 0 };
  }
  const m = iso.match(/([+-])(\d{2}):?(\d{2})$/);
  if (!m) {
    return { date, tzOffsetMinutes: 0 };
  }
  const sign = m[1] === "+" ? 1 : -1;
  const tzOffsetMinutes = sign * (parseInt(m[2], 10) * 60 + parseInt(m[3], 10));
  return { date, tzOffsetMinutes };
}

// src/fresh-files/aiCoAuthor.ts
var AI_TRAILER_SEPARATOR = "";
var NONE = { aiCoAuthored: false, tools: [] };
var KNOWN_AGENTS = [
  { tool: "Claude", matches: (a) => a.email.endsWith("@anthropic.com") },
  { tool: "GitHub Copilot", matches: (a) => a.name.includes("copilot") },
  { tool: "Cursor", matches: (a) => a.email.includes("cursor.com") || a.name === "cursor" || a.name === "cursor agent" },
  { tool: "aider", matches: (a) => a.name === "aider" || a.email.includes("aider") },
  { tool: "Devin", matches: (a) => a.name.includes("devin") || a.email.includes("devin-ai-integration") },
  { tool: "Codex", matches: (a) => a.name === "codex" || a.name.includes("openai codex") }
];
function parseCoAuthor(raw) {
  const m = /^(.*?)\s*<([^>]*)>\s*$/.exec(raw);
  const displayName = (m ? m[1] : raw).trim();
  return {
    displayName,
    name: displayName.toLowerCase(),
    email: (m ? m[2] : "").trim().toLowerCase()
  };
}
function detectAiCoAuthors(trailerField, extraEmails = /* @__PURE__ */ new Set()) {
  if (!trailerField) {
    return NONE;
  }
  const tools = [];
  const seen = /* @__PURE__ */ new Set();
  const addTool = (tool) => {
    if (!seen.has(tool)) {
      seen.add(tool);
      tools.push(tool);
    }
  };
  for (const value of trailerField.split(AI_TRAILER_SEPARATOR)) {
    const trimmed = value.trim();
    if (!trimmed) {
      continue;
    }
    const author = parseCoAuthor(trimmed);
    if (author.email && extraEmails.has(author.email)) {
      addTool(author.displayName || author.email);
      continue;
    }
    const known = KNOWN_AGENTS.find((agent) => agent.matches(author));
    if (known) {
      addTool(known.tool);
    }
  }
  return { aiCoAuthored: tools.length > 0, tools };
}

// src/git/gitLogStream.ts
function accumulateCommitStats(commitStatsMap, status, commit) {
  let entry = commitStatsMap.get(commit.hash);
  if (!entry) {
    entry = { commit, added: 0, deleted: 0, modified: 0 };
    commitStatsMap.set(commit.hash, entry);
  }
  if (status === "A") {
    entry.added++;
  } else if (status === "D") {
    entry.deleted++;
  } else {
    entry.modified++;
  }
}
var COMMIT_NAME_STATUS_PRETTY = "--pretty=format:__COMMIT__%h|%aN|%aI|%(trailers:key=Co-authored-by,valueonly,separator=%x1f)|%s";
function createNameStatusLineProcessor(repoRelativePath, onFileEntry, aiCoAuthorEmails = /* @__PURE__ */ new Set()) {
  let currentCommit = null;
  return function processLine(rawLine) {
    const line = rawLine.trim();
    if (line.startsWith("__COMMIT__")) {
      const parts = line.substring("__COMMIT__".length).split("|");
      if (parts.length >= 5) {
        const { date, tzOffsetMinutes } = parseCommitDate(parts[2]);
        const { aiCoAuthored, tools } = detectAiCoAuthors(parts[3], aiCoAuthorEmails);
        currentCommit = {
          hash: asCommitHash(parts[0]),
          author: asCommitAuthor(parts[1]),
          date,
          tzOffsetMinutes,
          message: asCommitMessage(parts.slice(4).join("|")),
          aiCoAuthored,
          aiTools: tools.length > 0 ? tools : void 0
        };
      }
      return;
    }
    if (line.length === 0 || !currentCommit) {
      return;
    }
    const tabIndex = line.indexOf("	");
    if (tabIndex === -1) {
      return;
    }
    const status = line.substring(0, tabIndex);
    let fileName;
    let renameSource;
    if (status.startsWith("R") || status.startsWith("C")) {
      const rest = line.substring(tabIndex + 1);
      const secondTab = rest.indexOf("	");
      if (secondTab !== -1 && status.startsWith("R")) {
        renameSource = decodeGitPath(rest.substring(0, secondTab));
      }
      fileName = secondTab !== -1 ? decodeGitPath(rest.substring(secondTab + 1)) : decodeGitPath(rest);
    } else {
      fileName = decodeGitPath(line.substring(tabIndex + 1));
    }
    const fileRelativePath = repoRelativePath ? repoRelativePath + "/" + fileName : fileName;
    onFileEntry(fileRelativePath, status, currentCommit, renameSource);
  };
}
function spawnGitLines(args, cwd, timeout, onLine, onFinish) {
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  return spawnGitSettled(args, cwd, timeout, {
    onStdout: (data) => {
      buffer += decoder.decode(data, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const line of lines) {
        onLine(line);
      }
    },
    onFinish: () => {
      buffer += decoder.decode();
      if (buffer.trim()) {
        onLine(buffer);
      }
      onFinish?.();
    },
    onSuccess: () => void 0
  });
}
function recordTouch(touches, relativePath, status, commit) {
  const newest = touches.get(relativePath);
  if (!newest) {
    touches.set(relativePath, { status, commit });
  } else {
    (newest.earlier ??= []).push({ status, commit });
  }
}
function streamGitLogNameStatus(args, cwd, repoRelativePath, timeout, commitStatsMap, aiCoAuthorEmails) {
  const fileStatusMap = /* @__PURE__ */ new Map();
  const processLine = createNameStatusLineProcessor(repoRelativePath, (relativePath, status, commit) => {
    recordTouch(fileStatusMap, relativePath, status, commit);
    if (commitStatsMap) {
      accumulateCommitStats(commitStatsMap, status, commit);
    }
  }, aiCoAuthorEmails);
  return spawnGitLines(args, cwd, timeout, processLine).then(() => fileStatusMap);
}
function streamGitLogNameStatusWithProgress(args, cwd, repoRelativePath, timeout, thresholds, now, onThresholdCrossed, commitStatsMap, aiCoAuthorEmails) {
  const fileStatusMap = /* @__PURE__ */ new Map();
  const remaining = [...thresholds].sort((a, b) => a - b);
  const baseProcessLine = createNameStatusLineProcessor(repoRelativePath, (relativePath, status, commit) => {
    recordTouch(fileStatusMap, relativePath, status, commit);
    if (commitStatsMap) {
      accumulateCommitStats(commitStatsMap, status, commit);
    }
  }, aiCoAuthorEmails);
  const processLine = (rawLine) => {
    const line = rawLine.trim();
    if (line.startsWith("__COMMIT__") && remaining.length > 0) {
      const parts = line.substring("__COMMIT__".length).split("|");
      if (parts.length >= 3) {
        const commitDate = new Date(parts[2]);
        while (remaining.length > 0) {
          const days = remaining[0];
          const cutoff = new Date(now.getTime() - days * 24 * 60 * 60 * 1e3);
          if (commitDate < cutoff) {
            remaining.shift();
            onThresholdCrossed(days, new Map(fileStatusMap));
          } else {
            break;
          }
        }
      }
    }
    baseProcessLine(rawLine);
  };
  return spawnGitLines(args, cwd, timeout, processLine).then(() => {
    for (const days of remaining) {
      onThresholdCrossed(days, new Map(fileStatusMap));
    }
    return fileStatusMap;
  });
}
function createDiffNumstatLineProcessor(onEntry) {
  return function processLine(rawLine) {
    const line = rawLine.trim();
    if (!line) {
      return;
    }
    const parts = line.split("	");
    if (parts.length !== 3) {
      return;
    }
    const [additions, deletions, filePath] = parts;
    if (additions === "-" || deletions === "-") {
      return;
    }
    const added = parseInt(additions, 10);
    const deleted = parseInt(deletions, 10);
    if (isNaN(added) || isNaN(deleted)) {
      return;
    }
    const fileName = decodeGitPath(filePath);
    onEntry(fileName, added, deleted);
  };
}
function streamGitDiffNumstat(args, cwd, timeout) {
  const map = /* @__PURE__ */ new Map();
  const processLine = createDiffNumstatLineProcessor((fileName, added, deleted) => {
    if (!map.has(fileName)) {
      map.set(fileName, { added, deleted });
    }
  });
  return spawnGitLines(args, cwd, timeout, processLine).then(() => map);
}
async function buildPartialMetadataMap(snapshot, workspaceRoot) {
  const entries = Array.from(snapshot.entries());
  const existsResults = await Promise.all(
    entries.map(([fileRelativePath]) => fileExists(path.join(workspaceRoot, fileRelativePath)))
  );
  const result = /* @__PURE__ */ new Map();
  for (let i = 0; i < entries.length; i++) {
    const [fileRelativePath, statusInfo] = entries[i];
    const existsOnDisk = existsResults[i];
    const isDeleted = statusInfo.status === "D";
    if (existsOnDisk || isDeleted) {
      result.set(fileRelativePath, {
        date: statusInfo.commit.date,
        author: statusInfo.commit.author,
        commitHash: statusInfo.commit.hash,
        commitMessage: statusInfo.commit.message,
        status: statusInfo.status,
        isDeleted: !existsOnDisk,
        isPending: false,
        aiCoAuthored: statusInfo.commit.aiCoAuthored,
        aiTools: statusInfo.commit.aiTools,
        ...statusInfo.earlier ? { earlier: statusInfo.earlier } : {}
      });
    }
  }
  return result;
}
async function collectHistoricalChanges(repoRelativePath, repoFullPath, workspaceRoot, days, pathspec, thresholds, onThresholdCrossed, commitStatsMap) {
  const now = /* @__PURE__ */ new Date();
  const sinceDate = new Date(now.getTime() - days * 24 * 60 * 60 * 1e3).toISOString();
  const pathspecSuffix = pathspec ? ["--", pathspec] : [];
  const statusArgs = ["log", `--since=${sinceDate}`, "--author-date-order", "--name-status", COMMIT_NAME_STATUS_PRETTY, ...pathspecSuffix];
  log(`Executing git command for status in ${repoRelativePath || "root"}: git ${statusArgs.join(" ")}`);
  const aiCoAuthorEmails = coreSettings().aiCoAuthorEmails();
  let fileStatusMap;
  if (thresholds && thresholds.length > 0 && onThresholdCrossed) {
    fileStatusMap = await streamGitLogNameStatusWithProgress(
      statusArgs,
      repoFullPath,
      repoRelativePath,
      coreSettings().gitTimeoutMs(),
      thresholds,
      now,
      (thresholdDays, snapshot) => {
        buildPartialMetadataMap(snapshot, workspaceRoot).then((partial) => {
          onThresholdCrossed(thresholdDays, partial);
        }).catch(() => {
        });
      },
      commitStatsMap,
      aiCoAuthorEmails
    );
  } else {
    fileStatusMap = await streamGitLogNameStatus(statusArgs, repoFullPath, repoRelativePath, coreSettings().gitTimeoutMs(), commitStatsMap, aiCoAuthorEmails);
  }
  return buildPartialMetadataMap(fileStatusMap, workspaceRoot);
}

// src/git/gitPendingChanges.ts
import * as path2 from "path";
import * as fs2 from "fs";

// src/git/statusPorcelainZ.ts
var STATUS_Z_ARGS = ["status", "--porcelain=v1", "-z", "-uall"];
function parseStatusZ(output) {
  const fields = output.split("\0");
  const out = [];
  let i = 0;
  while (i < fields.length) {
    const entry = fields[i++];
    if (entry.length < 4) continue;
    const xy = entry.slice(0, 2);
    const pathInRepo = entry.slice(3);
    const renamed = /[RC]/.test(xy) && xy !== "??";
    const renameSource = renamed ? fields[i++] || void 0 : void 0;
    if (xy === "!!") continue;
    out.push(renameSource ? { xy, pathInRepo, renameSource } : { xy, pathInRepo });
  }
  return out;
}

// src/git/gitPendingChanges.ts
async function collectPendingChanges(repoRelativePath, repoFullPath, workspaceRoot) {
  const files = /* @__PURE__ */ new Map();
  const removedPaths = [];
  let currentUserName;
  try {
    const userNameOutput = await execGitWithArgs(["config", "user.name"], repoFullPath, { timeout: 1e3 });
    currentUserName = userNameOutput.trim() || void 0;
  } catch (error) {
    log(`Could not get git user.name for pending changes: ${error}`);
  }
  log(`Executing git status in ${repoRelativePath || "root"}`);
  const output = await execGitWithArgs(STATUS_Z_ARGS, repoFullPath, { timeout: coreSettings().gitTimeoutMs() });
  const now = /* @__PURE__ */ new Date();
  const trackedFiles = [];
  const filePathMap = /* @__PURE__ */ new Map();
  for (const { xy: statusCode, pathInRepo: filePath, renameSource } of parseStatusZ(output)) {
    if (filePath === "." || filePath === "./" || filePath === "") {
      continue;
    }
    if (statusCode === "??" && filePath.endsWith("/")) {
      continue;
    }
    const renameSourceInRepo = statusCode.startsWith("R") ? renameSource : void 0;
    if (renameSourceInRepo !== void 0) {
      removedPaths.push(repoRelativePath ? repoRelativePath + "/" + renameSourceInRepo : renameSourceInRepo);
    }
    const fileRelativePath = repoRelativePath ? repoRelativePath + "/" + filePath : filePath;
    const isDeleted = statusCode.includes("D");
    const isUntracked = statusCode === "??";
    filePathMap.set(filePath, { status: statusCode, relativePath: fileRelativePath, renameSourceInRepo });
    if (!isDeleted && !isUntracked) {
      trackedFiles.push(filePath);
    }
  }
  const showLineChanges = coreSettings().showLineChanges();
  let numstatMap = /* @__PURE__ */ new Map();
  if (showLineChanges && trackedFiles.length > 0) {
    try {
      log(`Getting numstat for pending changes in ${repoRelativePath || "root"}`);
      numstatMap = await streamGitDiffNumstat(["diff", "--numstat", "HEAD"], repoFullPath, coreSettings().gitTimeoutMs());
    } catch (error) {
      log(`Could not get numstat for pending changes: ${error}`, "warn");
    }
  }
  for (const [filePath, fileInfo] of filePathMap) {
    const { status, relativePath, renameSourceInRepo: renameSource } = fileInfo;
    if (!files.has(relativePath)) {
      const isDeleted = status.includes("D");
      const isUntracked = status === "??";
      if (isDeleted) {
        files.set(relativePath, {
          author: currentUserName ? asCommitAuthor(currentUserName) : void 0,
          status,
          isDeleted: true,
          isPending: true
        });
      } else {
        const fullPath = path2.join(workspaceRoot, relativePath);
        if (await fileExists(fullPath)) {
          let fileDate = now;
          try {
            const stats = await fs2.promises.stat(fullPath);
            fileDate = stats.mtime;
          } catch (error) {
            log(`Could not get mtime for ${relativePath}, using current time. Error: ${error}`, "warn");
          }
          let linesAdded;
          let linesDeleted;
          if (showLineChanges && isUntracked) {
            try {
              const content = await fs2.promises.readFile(fullPath, "utf-8");
              const lineCount = content.split("\n").length;
              linesAdded = lineCount;
              linesDeleted = 0;
            } catch (error) {
              log(`Could not count lines for untracked file ${relativePath}. Error: ${error}`, "warn");
            }
          } else {
            const lineCounts = numstatMap.get(filePath);
            linesAdded = lineCounts?.added;
            linesDeleted = lineCounts?.deleted;
          }
          files.set(relativePath, {
            date: fileDate,
            author: currentUserName ? asCommitAuthor(currentUserName) : void 0,
            status,
            isDeleted: false,
            isPending: true,
            linesAdded,
            linesDeleted,
            renameSource
          });
        }
      }
    }
  }
  return { files, removedPaths };
}

// src/git/gitRepoDiscovery.ts
import * as path3 from "path";
import * as fs3 from "fs";

// src/utils/plural.ts
function plural(count, singular, pluralForm = `${singular}s`) {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

// src/git/gitRepoDiscovery.ts
async function isGitRepository(dirPath) {
  return gitProbeSucceeds(["rev-parse", "--git-dir"], dirPath);
}
async function isGitRepositoryRoot(dirPath) {
  try {
    const prefix = await execGitWithArgs(["rev-parse", "--show-prefix"], dirPath, { timeout: coreSettings().gitTimeoutMs() });
    return prefix.trim() === "";
  } catch {
    return false;
  }
}
async function readGitModulesSubmodulePaths(repoPath) {
  const gitModulesPath = path3.join(repoPath, ".gitmodules");
  let content;
  try {
    content = await fs3.promises.readFile(gitModulesPath, "utf-8");
  } catch {
    return [];
  }
  const paths = [];
  for (const line of content.split(/\r?\n/)) {
    const match = line.match(/^\s*path\s*=\s*(.+)\s*$/);
    if (match) {
      paths.push(match[1].trim());
    }
  }
  log(`Found ${plural(paths.length, "submodule")} in ${repoPath}: ${paths.join(", ")}`);
  return paths;
}
function classifyDiscoveryEntry(opts) {
  const { isDirectory, name, hasGitEntry, gitRecognizesRepo } = opts;
  if (!isDirectory || name.startsWith(".") || name === "node_modules") {
    return "skip";
  }
  if (hasGitEntry) {
    return gitRecognizesRepo ? "add" : "skip-broken";
  }
  return "recurse";
}
async function discoverGitReposInSubdirs(rootPath, relativePrefix = "") {
  const repos = [];
  const brokenWorktrees = [];
  try {
    const entries = await fs3.promises.readdir(rootPath, { withFileTypes: true });
    for (const entry of entries) {
      const isDirectory = entry.isDirectory();
      const subDirPath = path3.join(rootPath, entry.name);
      const hasGitEntry = isDirectory && !entry.name.startsWith(".") && entry.name !== "node_modules" ? await fileExists(path3.join(subDirPath, ".git")) : false;
      const gitRecognizesRepo = hasGitEntry ? await isGitRepository(subDirPath) : false;
      const relativePath = relativePrefix ? `${relativePrefix}/${entry.name}` : entry.name;
      const action = classifyDiscoveryEntry({ isDirectory, name: entry.name, hasGitEntry, gitRecognizesRepo });
      switch (action) {
        case "add":
          log(`Found Git repository in subdirectory: ${relativePath}`);
          repos.push(relativePath);
          break;
        case "skip-broken":
          log(
            `Skipping ${relativePath}: it has a .git entry but git does not recognize it as a repository (e.g. a worktree whose gitdir pointer is stale after being moved). Not recursing into it.`,
            "warn"
          );
          brokenWorktrees.push(relativePath);
          break;
        case "recurse": {
          const nested = await discoverGitReposInSubdirs(subDirPath, relativePath);
          repos.push(...nested.repos);
          brokenWorktrees.push(...nested.brokenWorktrees);
          break;
        }
        case "skip":
          break;
      }
    }
  } catch (error) {
    log(`Error scanning subdirectories: ${error}`, "error");
  }
  return { repos, brokenWorktrees };
}
function parseGitDirsProbe(output) {
  const [gitDir, commonDir] = output.split(/\r?\n/).map((l) => normalizePath(l.trim()));
  if (!gitDir || !commonDir) {
    return void 0;
  }
  return { gitDir, commonDir };
}
async function probeGitDirs(dirPath) {
  try {
    const out = await execGitWithArgs(
      ["rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir"],
      dirPath,
      { timeout: coreSettings().gitTimeoutMs() }
    );
    const dirs = parseGitDirsProbe(out);
    return dirs && { isWorktree: dirs.gitDir !== dirs.commonDir, ...dirs };
  } catch {
    return void 0;
  }
}

// src/utils/workspaceRepos.ts
import * as path4 from "path";
function listWorkspaceRepos(workspaceFolders) {
  const out = [];
  for (const folder of workspaceFolders) {
    for (const repoRel of folder.gitRepos) {
      const repoFullPath = repoRel === "" ? asAbsolutePath(folder.path) : asAbsolutePath(path4.join(folder.path, repoRel));
      out.push({
        name: repoRel === "" ? folder.name : path4.basename(repoFullPath),
        repoFullPath,
        normalizedPath: asNormalizedRepoPath(repoFullPath),
        repoRel,
        folder
      });
    }
  }
  return out;
}

// src/fresh-files/dataCollector.ts
var DataCollector = class _DataCollector {
  /**
   * Discover all Git repositories across workspace folders.
   * Populates `folder.gitRepos` for each folder without loading any files.
   *
   * Also returns `brokenWorktrees`: absolute paths of directories that look like git worktrees
   * but whose gitdir pointer git no longer accepts (typically after the working tree was moved).
   * They don't load as repos; the caller surfaces them so the degraded setup isn't silent.
   */
  static async discoverAllRepos(workspaceFolders) {
    const result = [];
    const brokenWorktrees = [];
    for (const folder of workspaceFolders) {
      const rootIsGit = await isGitRepository(folder.path);
      const discovered2 = rootIsGit ? { repos: [""], brokenWorktrees: [] } : await discoverGitReposInSubdirs(folder.path);
      for (const brokenRelPath of discovered2.brokenWorktrees) {
        brokenWorktrees.push(asAbsolutePath(path5.join(folder.path, brokenRelPath)));
      }
      for (const repoRelPath of discovered2.repos) {
        const repoFullPath = repoRelPath ? path5.join(folder.path, repoRelPath) : folder.path;
        const dirs = await probeGitDirs(repoFullPath);
        result.push({
          folder,
          repoRelPath,
          repoFullPath,
          normalizedRepoPath: asNormalizedRepoPath(repoFullPath),
          isWorktree: dirs?.isWorktree ?? false,
          gitDir: dirs?.gitDir,
          commonDir: dirs?.commonDir
        });
        await _DataCollector.collectSubmoduleRepos(folder, repoFullPath, repoRelPath, result);
      }
    }
    return { repos: result, brokenWorktrees };
  }
  /**
   * Recursively discover submodules within a repo and append them as
   * top-level RepoInfo entries. Uninitialized (not-checked-out) submodules are
   * recorded with `isUninitialized: true` so the UI can show they exist, but
   * are never scanned — see RepoInfo.isUninitialized.
   */
  static async collectSubmoduleRepos(folder, repoFullPath, repoRelPath, result) {
    const submodulePaths = await readGitModulesSubmodulePaths(repoFullPath);
    for (const submoduleRelPath of submodulePaths) {
      const submoduleFullPath = path5.join(repoFullPath, submoduleRelPath);
      const submoduleRepoRelPath = repoRelPath ? `${repoRelPath}/${submoduleRelPath}` : submoduleRelPath;
      const isInitialized = await isGitRepositoryRoot(submoduleFullPath);
      if (!isInitialized) {
        log(`Uninitialized submodule (display only): ${submoduleRepoRelPath}`);
        result.push({
          folder,
          repoRelPath: submoduleRepoRelPath,
          repoFullPath: submoduleFullPath,
          normalizedRepoPath: asNormalizedRepoPath(submoduleFullPath),
          isSubmodule: true,
          isUninitialized: true
        });
        continue;
      }
      result.push({
        folder,
        repoRelPath: submoduleRepoRelPath,
        repoFullPath: submoduleFullPath,
        normalizedRepoPath: asNormalizedRepoPath(submoduleFullPath),
        isSubmodule: true
      });
      await _DataCollector.collectSubmoduleRepos(folder, submoduleFullPath, submoduleRepoRelPath, result);
    }
  }
  /**
   * Collect only the pending (uncommitted) changes for a single repository.
   * Returns the raw git error when the read fails, so callers can surface a corrupt-index
   * repo instead of silently showing "no pending changes" for one that actually has some.
   */
  static async collectPendingForRepo(folder, repoRelativePath, targetMap) {
    const repoFullPath = repoRelativePath ? path5.join(folder.path, repoRelativePath) : folder.path;
    try {
      const { files } = await collectPendingChanges(repoRelativePath, repoFullPath, folder.path);
      _DataCollector.addFilesToMap(folder, files, targetMap);
      return void 0;
    } catch (error) {
      const message = String(error);
      log(`Failed to get pending changes from ${folder.name}/${repoRelativePath || "root"}: ${message}`, "warn");
      return message;
    }
  }
  /**
   * Collect only the historical (committed) changes for a single repository.
   *
   * @param maxDays          The maximum number of days to load from git log.
   * @param thresholds       Optional sorted-ascending day values at which incremental
   *                         tree updates should fire via `onThresholdCrossed`.
   * @param onThresholdCrossed Called with a partial AbsolutePath-keyed map each time
   *                           the git log stream crosses a threshold boundary.
   */
  static async collectHistoricalForRepo(folder, repoRelativePath, maxDays, targetMap, historicalTargetMap, histDays, pathspec, thresholds, onThresholdCrossed, commitStatsMap) {
    const repoFullPath = repoRelativePath ? path5.join(folder.path, repoRelativePath) : folder.path;
    const wrappedOnThreshold = onThresholdCrossed ? (days, partial) => {
      const absoluteMap = /* @__PURE__ */ new Map();
      for (const [filePath, metadata] of partial) {
        absoluteMap.set(asAbsolutePath(normalizePath(path5.join(folder.path, filePath))), metadata);
      }
      onThresholdCrossed(days, absoluteMap);
    } : void 0;
    try {
      const historicalFiles = await collectHistoricalChanges(
        repoRelativePath,
        repoFullPath,
        folder.path,
        maxDays,
        pathspec,
        thresholds,
        wrappedOnThreshold,
        commitStatsMap
      );
      _DataCollector.addFilesToMap(folder, historicalFiles, historicalTargetMap);
      const displayCutoff = histDays < maxDays ? new Date(Date.now() - histDays * 24 * 60 * 60 * 1e3) : void 0;
      _DataCollector.addFilesToMap(folder, historicalFiles, targetMap, displayCutoff);
      const fullData = /* @__PURE__ */ new Map();
      for (const [filePath, metadata] of historicalFiles) {
        fullData.set(asAbsolutePath(normalizePath(path5.join(folder.path, filePath))), metadata);
      }
      return { error: void 0, fullData };
    } catch (error) {
      const errorMessage = String(error);
      if (!errorMessage.includes("does not have any commits yet")) {
        log(
          `Failed to get historical changes from ${folder.name}/${repoRelativePath || "root"}: ${errorMessage}`,
          "warn"
        );
        return {
          error: { message: `Git error: ${errorMessage}`, isPathspecError: pathspec !== void 0 },
          fullData: /* @__PURE__ */ new Map()
        };
      }
    }
    return { error: void 0, fullData: /* @__PURE__ */ new Map() };
  }
  /**
   * Collect only pending (uncommitted) changes for all known repositories.
   * Skips repository discovery — requires gitRepos to already be populated on each folder
   * from a prior discoverAllRepos() call.
   * Returns pending files, absolute paths that should be removed (rename sources), the repos
   * that read, and the ones whose `git status` failed, so the caller can keep their last files
   * and show the error.
   */
  static async collectPendingFiles(workspaceFolders) {
    const newFiles = /* @__PURE__ */ new Map();
    const allRemovedPaths = [];
    const succeeded = [];
    const failed = [];
    for (const { folder, repoRel: repoRelativePath, repoFullPath, normalizedPath } of listWorkspaceRepos(workspaceFolders)) {
      try {
        const { files, removedPaths } = await collectPendingChanges(repoRelativePath, repoFullPath, folder.path);
        for (const [filePath, metadata] of files) {
          const absolutePath = asAbsolutePath(normalizePath(path5.join(folder.path, filePath)));
          newFiles.set(absolutePath, metadata);
        }
        for (const removedPath of removedPaths) {
          allRemovedPaths.push(asAbsolutePath(normalizePath(path5.join(folder.path, removedPath))));
        }
        succeeded.push(normalizedPath);
        log(`Collected ${plural(files.size, "pending file")} from ${folder.name}/${repoRelativePath || "root"}`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        log(`Failed to get pending changes from ${folder.name}/${repoRelativePath || "root"}: ${message}`, "warn");
        failed.push({ normalizedPath, folder, repoRelPath: repoRelativePath, error: message });
      }
    }
    return { files: newFiles, removedPaths: allRemovedPaths, succeeded, failed };
  }
  /**
   * Add files from a collection to target map, avoiding duplicates
   */
  static addFilesToMap(folder, files, targetMap, minDate) {
    for (const [filePath, metadata] of files) {
      if (minDate && metadata.date && metadata.date < minDate) {
        continue;
      }
      const absolutePath = asAbsolutePath(normalizePath(path5.join(folder.path, filePath)));
      if (!targetMap.has(absolutePath)) {
        targetMap.set(absolutePath, metadata);
      }
    }
  }
};

// src/fresh-files/commitTouches.ts
function touchMetadata({ status, commit }, file) {
  return {
    date: commit.date,
    author: commit.author,
    commitHash: commit.hash,
    commitMessage: commit.message,
    aiCoAuthored: commit.aiCoAuthored,
    aiTools: commit.aiTools,
    status,
    isDeleted: file.isDeleted,
    isPending: false,
    generated: file.generated
  };
}
function filesByCommit(files, committed, since) {
  const out = /* @__PURE__ */ new Map();
  const add = (filePath, metadata) => {
    if (!metadata.commitHash || since && metadata.date && metadata.date < since) {
      return;
    }
    const entries = out.get(metadata.commitHash);
    if (entries) {
      entries.push([filePath, metadata]);
    } else {
      out.set(metadata.commitHash, [[filePath, metadata]]);
    }
  };
  for (const [filePath, metadata] of files) {
    const newest = metadata.isPending ? committed.get(filePath) : metadata;
    if (!newest) {
      continue;
    }
    add(filePath, newest);
    for (const touch of newest.earlier ?? []) {
      add(filePath, touchMetadata(touch, newest));
    }
  }
  return out;
}

// src/branch-compare/branchCompareData.ts
import * as path6 from "path";
import * as fs4 from "fs";
var PENDING_TOUCH = "pending";
function parseDiffStatusLetter(raw) {
  if (!raw) return void 0;
  const letter = raw[0];
  switch (letter) {
    case "A":
    case "M":
    case "D":
    case "T":
      return letter;
    case "R":
    case "C":
      return "R";
    // treat copies as renames for display purposes
    default:
      return void 0;
  }
}
function parseDiffNameStatusZ(output) {
  if (!output) return [];
  const fields = output.endsWith("\0") ? output.slice(0, -1).split("\0") : output.split("\0");
  const out = [];
  let i = 0;
  while (i < fields.length) {
    const raw = fields[i++];
    if (!raw) continue;
    const status = parseDiffStatusLetter(raw);
    if (!status) {
      if (i < fields.length) {
        i++;
      }
      continue;
    }
    if (status === "R") {
      const src = fields[i++];
      const dst = fields[i++];
      if (src && dst) {
        out.push({ status, pathInRepo: dst, renameSource: src });
      }
    } else {
      const p = fields[i++];
      if (p) {
        out.push({ status, pathInRepo: p });
      }
    }
  }
  return out;
}
function parseStatusPorcelainZ(output) {
  const out = [];
  for (const { xy, pathInRepo, renameSource } of parseStatusZ(output)) {
    if (xy === "??") {
      if (!pathInRepo.endsWith("/")) out.push({ status: "U", pathInRepo });
      continue;
    }
    const status = xy.includes("D") ? "D" : renameSource ? "R" : xy.includes("A") ? "A" : xy.includes("T") ? "T" : "M";
    out.push(renameSource ? { status, pathInRepo, renameSource } : { status, pathInRepo });
  }
  return out;
}
async function fetchCommittedDiff(repoFullPath, mergeBaseSha, source = "HEAD") {
  const args = ["diff", "--name-status", "-z", `${mergeBaseSha}..${source}`];
  const out = await execGitWithArgs(args, repoFullPath, { timeout: coreSettings().gitTimeoutMs() });
  return parseDiffNameStatusZ(out);
}
async function fetchMergeConeStats(repoFullPath, mergeBaseSha, source) {
  const range = `${mergeBaseSha}..${source}`;
  const [total, firstParent] = await Promise.all([
    countCommits(repoFullPath, range),
    countCommits(repoFullPath, range, { firstParent: true })
  ]);
  return total === void 0 || firstParent === void 0 ? void 0 : { total, firstParent };
}
async function countCommits(repoFullPath, range, opts = {}) {
  try {
    const args = ["rev-list", "--count", ...opts.firstParent ? ["--first-parent"] : [], range];
    const count = parseInt((await execGitWithArgs(args, repoFullPath, { timeout: coreSettings().gitTimeoutMs() })).trim(), 10);
    return Number.isNaN(count) ? void 0 : count;
  } catch {
    return void 0;
  }
}
async function fetchWorkingTreeStatus(repoFullPath) {
  const out = await execGitWithArgs(STATUS_Z_ARGS, repoFullPath, { timeout: coreSettings().gitTimeoutMs() });
  return parseStatusPorcelainZ(out);
}
async function fetchWorkingTreeNumstat(repoFullPath) {
  const raw = await streamGitDiffNumstat(
    ["diff", "--numstat", "HEAD"],
    repoFullPath,
    coreSettings().gitTimeoutMs()
  );
  const normalized = /* @__PURE__ */ new Map();
  for (const [p, counts] of raw) {
    normalized.set(normalizePath(p), counts);
  }
  return normalized;
}
async function fetchTouchesInRange(repoFullPath, mergeBaseSha, source = "HEAD") {
  const touches = [];
  const processLine = createNameStatusLineProcessor("", (pathInRepo, rawStatus, commit, renameSource) => {
    const status = parseDiffStatusLetter(rawStatus);
    if (!status) {
      return;
    }
    touches.push({
      pathInRepo: normalizePath(pathInRepo),
      status,
      ...renameSource ? { renameSource: normalizePath(renameSource) } : {},
      commit
    });
  }, coreSettings().aiCoAuthorEmails());
  await spawnGitLines(
    ["log", "--name-status", "--author-date-order", COMMIT_NAME_STATUS_PRETTY, `${mergeBaseSha}..${source}`],
    repoFullPath,
    coreSettings().gitTimeoutMs(),
    processLine
  );
  return touches;
}
function newestCommits(touches) {
  const out = /* @__PURE__ */ new Map();
  for (const { pathInRepo, commit } of touches) {
    if (!out.has(pathInRepo)) {
      out.set(pathInRepo, commit);
    }
  }
  return out;
}
function buildCommitFiles(repoFullPath, touches, files) {
  const pending = files.filter((f) => f.isPending).map((f) => ({ ...f, touch: PENDING_TOUCH }));
  const seen = new Set(pending.map((f) => f.pathInRepo));
  const committed = touches.map((t) => {
    const superseded = seen.has(t.pathInRepo);
    seen.add(t.pathInRepo);
    return {
      repoFullPath,
      pathInRepo: t.pathInRepo,
      absolutePath: asAbsolutePath(path6.join(repoFullPath, t.pathInRepo)),
      status: t.status,
      renameSource: t.renameSource,
      isPending: false,
      commit: t.commit,
      touch: t.commit.hash,
      ...superseded ? { superseded } : {}
    };
  });
  return [...pending, ...committed];
}
function buildChangedFiles(repoFullPath, committed, workingTree, commitInfo, workingTreeNumstat) {
  const byPath = /* @__PURE__ */ new Map();
  const join10 = (p) => asAbsolutePath(path6.join(repoFullPath, p));
  for (const entry of committed) {
    const key = entry.pathInRepo;
    const normalizedPath = normalizePath(entry.pathInRepo);
    byPath.set(key, {
      repoFullPath,
      pathInRepo: normalizedPath,
      absolutePath: join10(entry.pathInRepo),
      status: entry.status,
      renameSource: entry.renameSource ? normalizePath(entry.renameSource) : void 0,
      isPending: false,
      commit: commitInfo?.get(normalizedPath)
    });
  }
  for (const entry of workingTree) {
    const key = entry.pathInRepo;
    const normalizedPath = normalizePath(entry.pathInRepo);
    const counts = workingTreeNumstat?.get(normalizedPath);
    byPath.set(key, {
      repoFullPath,
      pathInRepo: normalizedPath,
      absolutePath: join10(entry.pathInRepo),
      status: entry.status,
      renameSource: entry.renameSource ? normalizePath(entry.renameSource) : void 0,
      isPending: true,
      linesAdded: counts?.added,
      linesDeleted: counts?.deleted
    });
  }
  return [...byPath.values()].sort((a, b) => a.pathInRepo.localeCompare(b.pathInRepo));
}
async function stampPendingMtimes(files) {
  await Promise.all(files.map(async (f) => {
    if (!f.isPending || f.status === "D") {
      return;
    }
    try {
      f.modifiedAt = (await fs4.promises.stat(f.absolutePath)).mtime;
    } catch {
    }
  }));
}

// src/branch-compare/comparisonFiles.ts
var HEAD_SOURCE = "HEAD";
async function resolveComparisonBase(repoFullPath, target, source, diffMode, mergeBase = getMergeBase) {
  const clamped = await clampAncestorRef(repoFullPath, target);
  const base = diffMode === "full" || clamped.availableCommits !== void 0 ? clamped.ref : await mergeBase(repoFullPath, target, source);
  return { base, clamped };
}
async function fetchComparisonFiles(repoFullPath, base, source, opts) {
  const includeWorkingTree = source === HEAD_SOURCE;
  const [committed, workingTree, workingTreeNumstat, touches, mergeCone] = await Promise.all([
    fetchCommittedDiff(repoFullPath, base, source),
    includeWorkingTree ? fetchWorkingTreeStatus(repoFullPath) : Promise.resolve([]),
    // Cheap working-tree line counts for pending entries (HEAD diff only).
    includeWorkingTree ? fetchWorkingTreeNumstat(repoFullPath).catch((err) => {
      log(`branchCompare: working-tree numstat failed (${repoFullPath}) \u2014 ${err}`, "warn");
      return void 0;
    }) : Promise.resolve(void 0),
    opts.withCommitInfo ? fetchTouchesInRange(repoFullPath, base, source).catch((err) => {
      log(`branchCompare: commit-info fetch failed (${repoFullPath}) \u2014 ${err}`, "warn");
      return void 0;
    }) : Promise.resolve(void 0),
    fetchMergeConeStats(repoFullPath, base, source)
  ]);
  const files = buildChangedFiles(repoFullPath, committed, workingTree, touches && newestCommits(touches), workingTreeNumstat);
  await stampPendingMtimes(files);
  return { files, commitFiles: touches && buildCommitFiles(repoFullPath, touches, files), mergeCone };
}

// src/git/gitLogLParser.ts
function parseGitLogL(raw) {
  const commits = [];
  const blocks = raw.split(/(?=^commit [0-9a-f]{40})/m).filter((b) => b.trim().length > 0);
  for (const block of blocks) {
    const lines = block.split("\n");
    const hashMatch = lines[0].match(/^commit ([0-9a-f]{40})/);
    if (!hashMatch) {
      continue;
    }
    const hash = hashMatch[1];
    const shortHash = hash.slice(0, 8);
    let author = "";
    let dateStr = "";
    let messageLines = [];
    let hunkLines = [];
    let filePathAtCommit = null;
    let i = 1;
    while (i < lines.length && !lines[i].startsWith("    ") && lines[i].trim() !== "") {
      const authorMatch = lines[i].match(/^Author:\s*(.+)/);
      if (authorMatch) {
        author = authorMatch[1].trim();
      }
      const dateMatch = lines[i].match(/^Date:\s*(.+)/);
      if (dateMatch) {
        dateStr = dateMatch[1].trim();
      }
      i++;
    }
    while (i < lines.length && lines[i].trim() === "") {
      i++;
    }
    while (i < lines.length && (lines[i].startsWith("    ") || lines[i].trim() === "")) {
      if (lines[i].startsWith("    ")) {
        messageLines.push(lines[i].slice(4));
      }
      i++;
      if (i < lines.length && lines[i].startsWith("diff ")) {
        break;
      }
    }
    while (i < lines.length && !lines[i].startsWith("@@")) {
      const pppMatch = lines[i].match(/^\+\+\+ b\/(.+)/);
      if (pppMatch) {
        filePathAtCommit = pppMatch[1].trim();
      }
      i++;
    }
    while (i < lines.length) {
      hunkLines.push(lines[i]);
      i++;
    }
    const hunk = hunkLines.join("\n").trimEnd();
    let added = 0, removed = 0;
    for (const line of hunkLines) {
      if (line.startsWith("+") && !line.startsWith("++")) {
        added++;
      } else if (line.startsWith("-") && !line.startsWith("--")) {
        removed++;
      }
    }
    const parsed = dateStr ? parseCommitDate(dateStr) : { date: /* @__PURE__ */ new Date(0), tzOffsetMinutes: 0 };
    commits.push({
      hash,
      shortHash,
      author,
      date: parsed.date,
      tzOffsetMinutes: parsed.tzOffsetMinutes,
      message: messageLines.join("\n").trim(),
      hunk,
      added,
      removed,
      filePathAtCommit
    });
  }
  return commits;
}

// src/git/nearestTag.ts
var NAME_REV_BATCH = 300;
function parseNameRev(output) {
  return output.split("\n").map((line) => line.trim()).filter(Boolean).map((name) => name === "undefined" ? null : name.replace(/^tags\//, "").replace(/[~^].*$/, ""));
}
async function annotateNearestTags(repoRoot, commits) {
  if (commits.length === 0) {
    return;
  }
  const opts = { timeout: coreSettings().gitTimeoutMs() };
  try {
    const anyTag = await execGitWithArgs(["for-each-ref", "--count=1", "--format=%(refname)", "refs/tags"], repoRoot, opts);
    if (!anyTag.trim()) {
      return;
    }
    const names = [];
    for (let start = 0; start < commits.length; start += NAME_REV_BATCH) {
      const batch = commits.slice(start, start + NAME_REV_BATCH).map((c) => c.hash);
      names.push(...parseNameRev(await execGitWithArgs(["name-rev", "--tags", "--name-only", ...batch], repoRoot, opts)));
    }
    if (names.length !== commits.length) {
      return;
    }
    commits.forEach((c, i) => {
      c.nearestTag = names[i];
    });
  } catch (error) {
    log(`annotateNearestTags: ${error instanceof Error ? error.message : String(error)}`, "warn");
  }
}

// src/logL/fileHistoryData.ts
async function readFileHistory(repoRoot, relativePath) {
  const args = ["log", "--use-mailmap", "--follow", "-p", "--", relativePath];
  const raw = await execGitWithArgs(args, repoRoot, { timeout: coreSettings().gitTimeoutMs() });
  const commits = parseGitLogL(raw);
  await annotateNearestTags(repoRoot, commits);
  return { commits, args };
}
function toCommitData(commits, currentRelative) {
  return commits.map((c, i) => {
    const newerPath = i === 0 ? currentRelative : commits[i - 1].filePathAtCommit ?? currentRelative;
    const thisPath = c.filePathAtCommit ?? currentRelative;
    return {
      hash: c.hash,
      shortHash: c.shortHash,
      author: c.author,
      date: c.date.toISOString(),
      message: c.message,
      hunk: c.hunk,
      added: c.added,
      removed: c.removed,
      filePathAtCommit: thisPath !== newerPath ? thisPath : null,
      ...c.nearestTag !== void 0 ? { nearestTag: c.nearestTag } : {}
    };
  });
}

// src/utils/formatUtils.ts
function formatGitCommand(args) {
  const formatted = args.map(
    (arg) => /[ \t\n:*?"<>|\\]/.test(arg) ? `'${arg}'` : arg
  );
  return "git " + formatted.join(" ");
}

// orca/src/repoData.ts
async function findWorkspaceRepos(root, name) {
  const { repos, brokenWorktrees } = await DataCollector.discoverAllRepos([{ path: root, name, gitRepos: [] }]);
  const readable = repos.filter((r) => !r.isUninitialized);
  if (readable.length > 0) {
    return { repos: readable };
  }
  if (brokenWorktrees.length > 0) {
    const where = brokenWorktrees.map((p) => normalizePath(p)).join(", ");
    return { repos: [], error: `Git doesn't recognise the checkout in ${where}: its .git points to a folder that's gone. Run \`git worktree repair\` there.` };
  }
  try {
    await execGitWithArgs(["rev-parse", "--git-dir"], root, { timeout: coreSettings().gitTimeoutMs() });
    return { repos: [], error: `Git found no repository to read in ${root}.` };
  } catch (error) {
    return /not a git repository/i.test(errorText(error)) ? { repos: [], error: `Not a Git repository: no repository in ${root} or below it.` } : { repos: [], error: `Git failed in ${root}: ${errorText(error)}` };
  }
}
function repoKey(repo) {
  return normalizePath(repo.repoRelPath);
}
function rowKey(repo, filePath) {
  return `${repo}\0${filePath}`;
}
function plainJson(value) {
  return JSON.parse(JSON.stringify(value));
}
function errorText(error) {
  return error instanceof Error ? error.message : String(error);
}
function statusLetter(meta) {
  const code = (meta.status ?? "").trim();
  if (code === "??") {
    return "U";
  }
  return code.charAt(0) || (meta.isDeleted ? "D" : "M");
}
function byPendingThenDate(a, b) {
  return Number(b.pending) - Number(a.pending) || (b.date ?? 0) - (a.date ?? 0);
}
function freshRow(repo, absolute, meta) {
  const filePath = path7.posix.relative(normalizePath(repo.repoFullPath), absolute);
  return {
    key: rowKey(repoKey(repo), filePath),
    repo: repoKey(repo),
    path: filePath,
    status: statusLetter(meta),
    pending: meta.isPending === true,
    date: meta.date?.getTime(),
    author: meta.author,
    message: meta.commitMessage,
    commit: meta.commitHash,
    oldPath: meta.renameSource
  };
}
function commitRow(row, superseded) {
  return { ...row, key: `${row.key}\0${row.commit}`, ...superseded ? { superseded } : {} };
}
async function loadFresh(repo, days) {
  const pending = /* @__PURE__ */ new Map();
  const shown = /* @__PURE__ */ new Map();
  const history = /* @__PURE__ */ new Map();
  const pendingError = await DataCollector.collectPendingForRepo(repo.folder, repo.repoRelPath, pending);
  const { error } = days > 0 ? await DataCollector.collectHistoricalForRepo(repo.folder, repo.repoRelPath, days, shown, history, days) : { error: void 0 };
  for (const [file, meta] of pending) {
    shown.set(file, meta);
  }
  const commitRows = [...filesByCommit(shown, history)].flatMap(([hash, entries]) => entries.map(([file, meta]) => commitRow(freshRow(repo, file, meta), shown.get(file)?.commitHash !== hash)));
  const files = [...shown].map(([file, meta]) => freshRow(repo, file, meta)).sort(byPendingThenDate);
  return plainJson({ repo: repoKey(repo), files, commitRows, error: pendingError ?? error?.message });
}
async function loadCompare(repo, source, target) {
  const key = repoKey(repo);
  try {
    const { base } = await resolveComparisonBase(repo.repoFullPath, target, source, "merge");
    const { files, commitFiles, mergeCone } = await fetchComparisonFiles(asAbsolutePath(repo.repoFullPath), base, source, { withCommitInfo: true });
    const row = (f) => ({
      key: rowKey(key, f.pathInRepo),
      repo: key,
      path: f.pathInRepo,
      status: f.status,
      pending: f.isPending,
      date: (f.commit?.date ?? f.modifiedAt)?.getTime(),
      author: f.commit?.author,
      message: f.commit?.message,
      commit: f.commit?.hash,
      oldPath: f.renameSource
    });
    const commitRows = commitFiles?.filter((f) => !f.isPending).map((f) => commitRow(row(f), f.superseded === true));
    return plainJson({ repo: key, files: files.map(row).sort(byPendingThenDate), commitRows, commits: mergeCone, base, source });
  } catch (error) {
    return { repo: key, files: [], error: errorText(error) };
  }
}
async function loadHistory(repo, filePath) {
  const { commits, args } = await readFileHistory(repo.repoFullPath, filePath);
  const paths = Object.fromEntries(commits.map((c) => [c.hash, c.filePathAtCommit ?? filePath]));
  return plainJson({ commits: toCommitData(commits, filePath), label: path7.posix.basename(filePath), gitCommand: formatGitCommand(args), paths });
}
var RECENT_COMMITS = 40;
var TAG_SCAN_COMMITS = 1e3;
var LINE_LOG_FORMAT = "%H%x1f%ct%x1f%an%x1f%s%x1f%D";
var MAX_COMMITS_TO_TAG = 200;
function parseLineLog(log2, listed) {
  const all = [];
  const tagBack = /* @__PURE__ */ new Map();
  log2.split("\n").filter(Boolean).forEach((line, back) => {
    const [hash, seconds, author, subject, decorations = ""] = line.split("");
    const tags = decorations.split(", ").filter((d) => d.startsWith("tag: ")).map((d) => d.slice("tag: ".length));
    for (const tag of tags) tagBack.set(tag, back);
    all.push({ hash, date: Number(seconds) * 1e3, author, subject, back, tags });
  });
  const newestTag = all.findIndex((c) => c.tags.length > 0);
  const count = newestTag < 0 ? listed : Math.min(Math.max(listed, newestTag + 1), MAX_COMMITS_TO_TAG);
  return { commits: all.slice(0, count), tagBack };
}
async function loadRefs(repo) {
  const key = repoKey(repo);
  const opts = { timeout: coreSettings().gitTimeoutMs() };
  try {
    const [branches, log2] = await Promise.all([
      getAvailableBranches(repo.repoFullPath),
      // An unborn branch has no HEAD to read: list no commits rather than fail the repo. Any other failure fails it.
      execGitWithArgs(["log", "--first-parent", `-n${TAG_SCAN_COMMITS}`, "--decorate-refs=refs/tags", `--format=${LINE_LOG_FORMAT}`, "HEAD", "--"], repo.repoFullPath, opts).catch(async (error) => {
        if (await gitProbeSucceeds(["rev-parse", "--verify", "-q", "HEAD"], repo.repoFullPath)) throw error;
        return "";
      })
    ]);
    const { commits, tagBack } = parseLineLog(log2, RECENT_COMMITS);
    const refs = branches.map((b) => ({ name: b.name, date: b.date, tag: b.isTag, back: b.isTag ? tagBack.get(b.name) : void 0 }));
    return plainJson({ repo: key, refs, commits });
  } catch (error) {
    return { repo: key, refs: [], commits: [], error: errorText(error) };
  }
}
async function fileAt(repoPath, rev, filePath) {
  try {
    return await execGitWithArgs(["show", `${rev}:${filePath}`], repoPath, { timeout: coreSettings().gitTimeoutMs() });
  } catch {
    return null;
  }
}
async function fileOnDisk(repoPath, filePath) {
  try {
    return await readFile(path7.join(repoPath, filePath), "utf8");
  } catch {
    return null;
  }
}
async function loadDiff(repo, request) {
  const repoPath = repo.repoFullPath;
  const from = request.from && await gitProbeSucceeds(["rev-parse", "--verify", "-q", `${request.from}^{commit}`], repoPath) ? request.from : null;
  const oldPath = request.oldPath ?? request.path;
  const [oldText, newText] = await Promise.all([
    from ? fileAt(repoPath, from, oldPath) : Promise.resolve(null),
    request.to === WORKTREE ? fileOnDisk(repoPath, request.path) : fileAt(repoPath, request.to, request.path)
  ]);
  const binary = [oldText, newText].some((text) => text !== null && text.slice(0, 8e3).includes("\0"));
  let diff = "";
  if (oldText !== null && newText !== null && !binary) {
    const paths = request.oldPath && request.oldPath !== request.path ? [request.oldPath, request.path] : [request.path];
    const revs = request.to === WORKTREE ? [from] : [from, request.to];
    diff = await execGitWithArgs(["diff", "--no-color", "--no-ext-diff", "-M", "-U3", ...revs, "--", ...paths], repoPath, { timeout: coreSettings().gitTimeoutMs() });
  }
  return plainJson({ oldText: binary ? null : oldText, newText: binary ? null : newText, diff, binary });
}

// orca/src/requestFiles.ts
import { createHash } from "node:crypto";
import * as fs5 from "node:fs";
import * as fsp from "node:fs/promises";
import * as path8 from "node:path";
var FOLDER = "fresh-file-explorer";
var HIDDEN_FOLDER = ".fresh-file-explorer";
var HISTORY_SUFFIX = ".ffehistory";
var DIFF_SUFFIX = ".ffediff";
var KEEP_MS = 2 * 24 * 36e5;
function requestFolder(workspaceRoot, repo) {
  const gitDir = normalizePath(repo.gitDir ?? `${repo.repoFullPath}/.git`);
  const insideGitDir = gitDir.toLowerCase().startsWith(`${workspaceRoot.toLowerCase()}/`) && fs5.statSync(gitDir, { throwIfNoEntry: false })?.isDirectory() === true;
  return { base: insideGitDir ? `${gitDir}/${FOLDER}` : `${normalizePath(repo.repoFullPath)}/${HIDDEN_FOLDER}`, insideGitDir };
}
async function excludeFromGit(commonDir, pattern) {
  const exclude = `${commonDir}/info/exclude`;
  const current2 = await fsp.readFile(exclude, "utf8").catch(() => "");
  if (current2.split(/\r?\n/).includes(pattern)) {
    return;
  }
  await fsp.mkdir(`${commonDir}/info`, { recursive: true });
  await fsp.appendFile(exclude, `${current2 === "" || current2.endsWith("\n") ? "" : "\n"}${pattern}
`);
}
async function sweep(base, now = Date.now()) {
  for (const entry of await fsp.readdir(base).catch(() => [])) {
    const full = `${base}/${entry}`;
    const stat2 = await fsp.stat(full).catch(() => void 0);
    if (stat2 && now - stat2.mtimeMs > KEEP_MS) {
      await fsp.rm(full, { recursive: true, force: true }).catch(() => void 0);
    }
  }
}
async function writeRequest(workspaceRoot, repo, name, body, folderKey) {
  const { base, insideGitDir } = requestFolder(workspaceRoot, repo);
  if (!insideGitDir) {
    await excludeFromGit(normalizePath(repo.commonDir ?? repo.gitDir ?? `${repo.repoFullPath}/.git`), `/${HIDDEN_FOLDER}/`);
  }
  await sweep(base);
  const dir = folderKey ? `${base}/${createHash("sha256").update(folderKey).digest("hex").slice(0, 12)}` : base;
  await fsp.mkdir(dir, { recursive: true });
  const file = `${dir}/${name}`;
  await fsp.writeFile(file, `${JSON.stringify(body)}
`);
  return path8.posix.relative(workspaceRoot, file);
}

// orca/src/repoWatch.ts
import * as fs6 from "node:fs";
import * as path9 from "node:path";

// src/git/repoChangeKind.ts
function classifyRepoChange(path12, repo, caseInsensitive2) {
  const key = (p2) => caseInsensitive2 ? p2.toLowerCase() : p2;
  const p = key(path12);
  const relTo = (dir) => {
    const d = key(dir);
    return p.startsWith(d + "/") ? path12.slice(d.length + 1) : void 0;
  };
  const inCommon = relTo(repo.commonDir);
  if (inCommon !== void 0) {
    if (inCommon === "packed-refs") {
      return "head";
    }
    if (repo.branch && inCommon === `refs/heads/${repo.branch}`) {
      return "head";
    }
  }
  const inGitDir = relTo(repo.gitDir);
  if (inGitDir !== void 0) {
    if (inGitDir === "HEAD") {
      return "head";
    }
    if (inGitDir === "index") {
      return "pending";
    }
    return "ignore";
  }
  if (inCommon !== void 0) {
    return "ignore";
  }
  const inRoot = relTo(repo.root);
  if (inRoot === void 0 || inRoot === ".git" || inRoot.startsWith(".git/")) {
    return "ignore";
  }
  return "pending";
}
function branchFromHeadFile(content) {
  const m = /^ref: refs\/heads\/(.+)$/.exec(content.trim());
  return m ? m[1] : void 0;
}

// orca/src/repoWatch.ts
var SETTLE_MS = 500;
var caseInsensitive = process.platform === "win32" || process.platform === "darwin";
function isDependencyPath(p) {
  return p.includes("/node_modules/");
}
function readBranch(gitDir) {
  try {
    return branchFromHeadFile(fs6.readFileSync(`${gitDir}/HEAD`, "utf8"));
  } catch {
    return void 0;
  }
}
var WorkspaceWatch = class _WorkspaceWatch {
  constructor(workspaceId, onChange) {
    this.workspaceId = workspaceId;
    this.onChange = onChange;
  }
  workspaceId;
  onChange;
  watchers = [];
  /** Kinds of change seen per repo root since the last flush. */
  changed = /* @__PURE__ */ new Map();
  /** `git status` output per repo root at the last check, to tell real changes from ignored files. */
  lastStatus = /* @__PURE__ */ new Map();
  timer;
  /** Starts one recursive watch per repo root, plus its common git dir when that lies outside the root (a linked worktree). */
  static async start(workspaceId, repos, onChange) {
    const watch3 = new _WorkspaceWatch(workspaceId, onChange);
    for (const repo of repos) {
      void watch3.statusChanged(normalizePath(repo.repoFullPath));
      const root = normalizePath(repo.repoFullPath);
      const probed = repo.gitDir && repo.commonDir ? void 0 : await probeGitDirs(root);
      const gitDir = normalizePath(repo.gitDir ?? probed?.gitDir ?? `${root}/.git`);
      const commonDir = normalizePath(repo.commonDir ?? probed?.commonDir ?? gitDir);
      const dirs = { root, gitDir, commonDir, branch: readBranch(gitDir) };
      const bases = [root, gitDir, commonDir].filter((base, i, all) => all.indexOf(base) === i && !all.some((other) => other !== base && base.startsWith(`${other}/`)));
      for (const base of bases) {
        watch3.watch(base, dirs);
      }
    }
    log(`Watching ${repos.length} repos of workspace ${workspaceId}`);
    return watch3;
  }
  watch(base, dirs) {
    try {
      const watcher = fs6.watch(base, { recursive: true }, (_event, file) => {
        if (!file) {
          return;
        }
        const changed = normalizePath(path9.join(base, file.toString()));
        if (isDependencyPath(changed)) {
          return;
        }
        const kind = classifyRepoChange(changed, dirs, caseInsensitive);
        if (kind === "head") {
          dirs.branch = readBranch(dirs.gitDir);
        }
        if (kind !== "ignore") {
          const kinds = this.changed.get(dirs.root) ?? /* @__PURE__ */ new Set();
          kinds.add(kind);
          this.changed.set(dirs.root, kinds);
          clearTimeout(this.timer);
          this.timer = setTimeout(() => void this.flush(), SETTLE_MS);
        }
      });
      watcher.on("error", (error) => log(`Watch on ${base} stopped: ${String(error)}`, "warn"));
      this.watchers.push(watcher);
    } catch (error) {
      log(`Can't watch ${base}: ${String(error)}`, "warn");
    }
  }
  /**
   * Reports the settled changes. A moved HEAD always counts; a working-tree event counts only
   * when `git status` reads differently, since most writes (build output, logs) are ignored files.
   */
  async flush() {
    this.timer = void 0;
    const changed = [...this.changed];
    this.changed.clear();
    const head = changed.some(([, kinds]) => kinds.has("head"));
    const statuses = await Promise.all(changed.map(([root]) => this.statusChanged(root)));
    if (head || statuses.some(Boolean)) {
      this.onChange({ head });
    }
  }
  /** Records the repo's `git status` and says whether it differs from the last one. */
  async statusChanged(root) {
    try {
      const status = await execGitWithArgs(["status", "--porcelain=v1", "-z", "--untracked-files=all"], root, { timeout: coreSettings().gitTimeoutMs() });
      const before = this.lastStatus.get(root);
      this.lastStatus.set(root, status);
      return status !== before;
    } catch (error) {
      log(`git status in ${root} failed: ${String(error)}`, "warn");
      return true;
    }
  }
  dispose() {
    clearTimeout(this.timer);
    for (const watcher of this.watchers) {
      watcher.close();
    }
  }
};

// src/fresh-files/timeWindowUtils.ts
var DURATION_UNIT_DAYS = {
  h: 1 / 24,
  d: 1,
  w: 7,
  mo: 30,
  y: 365
};

// orca/src/displaySettings.ts
function displayOptions(settings) {
  const flag = (key, fallback) => typeof settings[key] === "boolean" ? settings[key] : fallback;
  return {
    showAuthor: flag("showAuthor", true),
    showDate: flag("showDate", true),
    dateFormat: settings.dateFormat === "exact" ? "exact" : "relative",
    showGitCommand: flag("showGitCommand", false)
  };
}

// orca/src/fileActions.ts
import { spawn as spawn2 } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir as mkdir2, writeFile as writeFile2 } from "node:fs/promises";
import * as path10 from "node:path";

// src/git/gitMutations.ts
function mutationOptions() {
  return { timeout: coreSettings().gitTimeoutMs() };
}
async function discardFileChanges(repoFullPath, filePath, isUntracked = false) {
  if (isUntracked) {
    const args = ["clean", "-f", "--", filePath];
    log(`Discarding untracked file: git ${args.join(" ")}`);
    await execGitWithArgs(args, repoFullPath, mutationOptions());
  } else {
    const args = ["checkout", "-q", "--", filePath];
    log(`Discarding working-tree changes: git ${args.join(" ")}`);
    await execGitWithArgs(args, repoFullPath, mutationOptions());
  }
}
async function discardAllFileChanges(repoFullPath, filePath) {
  const args = ["restore", "--source=HEAD", "--staged", "--worktree", "--", filePath];
  log(`Discarding all changes (staged + worktree): git ${args.join(" ")}`);
  await execGitWithArgs(args, repoFullPath, mutationOptions());
}
async function discardRename(repoFullPath, newFilePath, oldFilePath) {
  await execGitWithArgs(["restore", "--staged", "--", oldFilePath, newFilePath], repoFullPath, mutationOptions());
  await execGitWithArgs(["restore", "--source=HEAD", "--worktree", "--", oldFilePath], repoFullPath, mutationOptions());
  await execGitWithArgs(["clean", "-f", "--", newFilePath], repoFullPath, mutationOptions());
}
async function unstageFile(repoFullPath, filePath) {
  const args = ["restore", "--staged", "--", filePath];
  log(`Unstaging file: git ${args.join(" ")}`);
  await execGitWithArgs(args, repoFullPath, mutationOptions());
}

// src/git/remoteUrl.ts
function normalizeRemoteUrl(raw) {
  let url = raw.trim().replace(/\r?\n$/, "");
  const adoSshMatch = url.match(/^git@ssh\.dev\.azure\.com:v3\/([^/]+)\/([^/]+)\/(.+)$/);
  if (adoSshMatch) {
    const [, org, project, repo] = adoSshMatch;
    return `https://dev.azure.com/${org}/${project}/_git/${repo.replace(/\.git$/, "")}`;
  }
  const scpMatch = url.match(/^git@([^:]+):(.+)$/);
  if (scpMatch) {
    const [, host, repoPath] = scpMatch;
    url = `https://${host}/${repoPath}`;
  }
  if (url.startsWith("ssh://")) {
    url = url.replace(/^ssh:\/\/(?:git@)?/, "https://");
  }
  url = url.replace(/^(https?:\/\/)[^@]+@/, "$1");
  const vstsMatch = url.match(/^https:\/\/([^.]+)\.visualstudio\.com\/(.*)$/);
  if (vstsMatch) {
    const [, org, rest] = vstsMatch;
    url = `https://dev.azure.com/${org}/${rest}`;
  }
  url = url.replace(/\.git$/, "");
  url = url.replace(/\/$/, "");
  return url;
}
function detectHostKind(normalizedUrl) {
  if (/github\.com/i.test(normalizedUrl)) {
    return "github";
  }
  if (/gitlab\.com|\/\/gitlab\./i.test(normalizedUrl)) {
    return "gitlab";
  }
  if (/bitbucket\.org/i.test(normalizedUrl)) {
    return "bitbucket";
  }
  if (/dev\.azure\.com|visualstudio\.com/i.test(normalizedUrl)) {
    return "azuredevops";
  }
  return "unknown";
}
function buildRemoteFileUrl(normalizedRemoteUrl, branch, filePathInRepo, isDirectory) {
  const kind = detectHostKind(normalizedRemoteUrl);
  const encodedBranch = encodeURIComponent(branch);
  const encodedPath = filePathInRepo.split("/").map((seg) => encodeURIComponent(seg)).join("/");
  switch (kind) {
    case "github": {
      if (!filePathInRepo) {
        return normalizedRemoteUrl;
      }
      const treeOrBlob = isDirectory ? "tree" : "blob";
      return `${normalizedRemoteUrl}/${treeOrBlob}/${encodedBranch}/${encodedPath}`;
    }
    case "gitlab": {
      if (!filePathInRepo) {
        return normalizedRemoteUrl;
      }
      const treeOrBlob = isDirectory ? "tree" : "blob";
      return `${normalizedRemoteUrl}/-/${treeOrBlob}/${encodedBranch}/${encodedPath}`;
    }
    case "bitbucket": {
      if (!filePathInRepo) {
        return `${normalizedRemoteUrl}/src/${encodedBranch}/`;
      }
      const trailingSlash = isDirectory ? "/" : "";
      return `${normalizedRemoteUrl}/src/${encodedBranch}/${encodedPath}${trailingSlash}`;
    }
    case "azuredevops": {
      const filePath = filePathInRepo ? `/${encodedPath}` : "/";
      return `${normalizedRemoteUrl}?path=${filePath}&version=GB${encodedBranch}`;
    }
    case "unknown":
      return void 0;
  }
}

// orca/src/fileActions.ts
function git(repo, args) {
  return execGitWithArgs(args, repo.repoFullPath, { timeout: coreSettings().gitTimeoutMs() });
}
function filePaths(workspaceRoot, repoKey2, filePath) {
  const relative = [repoKey2, filePath].filter(Boolean).join("/");
  return { absolute: path10.resolve(workspaceRoot, relative), relative };
}
async function remoteUrl(repo, filePath, isDirectory) {
  const [remote, branch] = await Promise.all([
    git(repo, ["remote", "get-url", "origin"]).catch(() => ""),
    git(repo, ["rev-parse", "--abbrev-ref", "HEAD"])
  ]);
  if (!remote.trim()) {
    throw new Error("The repository has no origin remote.");
  }
  const url = buildRemoteFileUrl(normalizeRemoteUrl(remote), branch.trim(), filePath, isDirectory);
  if (!url) {
    throw new Error(`Links to ${normalizeRemoteUrl(remote)} aren't supported: only GitHub, GitLab, Bitbucket and Azure DevOps.`);
  }
  return url;
}
async function discard(repo, file) {
  if (file.status === "U") {
    await discardFileChanges(repo.repoFullPath, file.path, true);
  } else if (file.status === "A") {
    await unstageFile(repo.repoFullPath, file.path);
    await discardFileChanges(repo.repoFullPath, file.path, true);
  } else if (file.status === "R" && file.oldPath) {
    await discardRename(repo.repoFullPath, file.path, file.oldPath);
  } else {
    await discardAllFileChanges(repo.repoFullPath, file.path);
  }
}
async function discardMany(repo, files) {
  const failed = [];
  for (const file of files) {
    try {
      await discard(repo, file);
    } catch (error) {
      failed.push({ path: file.path, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  return failed;
}
async function restoreFromBase(repo, base, filePath) {
  await git(repo, ["restore", `--source=${base}`, "--", filePath]);
}
async function resurrect(repo, deletingCommit, filePath) {
  const target = path10.join(repo.repoFullPath, filePath);
  if (existsSync(target)) {
    throw new Error(`${filePath} already exists.`);
  }
  const content = await git(repo, ["show", `${deletingCommit}^:${filePath}`]);
  await mkdir2(path10.dirname(target), { recursive: true });
  await writeFile2(target, content);
}
function osCommand(platform, action, absolute) {
  if (platform === "win32") {
    return action === "reveal" ? { command: "explorer.exe", args: [`/select,"${absolute}"`], verbatim: true } : { command: "explorer.exe", args: [`"${absolute}"`], verbatim: true };
  }
  if (platform === "darwin") {
    return { command: "open", args: action === "reveal" ? ["-R", absolute] : [absolute] };
  }
  return { command: "xdg-open", args: [action === "reveal" ? path10.dirname(absolute) : absolute] };
}
function launch(spec) {
  return new Promise((resolve2, reject) => {
    const child = spawn2(spec.command, spec.args, { detached: true, stdio: "ignore", windowsVerbatimArguments: spec.verbatim });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve2();
    });
  });
}
function clipboardCommand(platform) {
  if (platform === "win32") {
    return { command: "clip.exe", args: [], encode: (text) => Buffer.from(`\uFEFF${text}`, "utf16le") };
  }
  if (platform === "darwin") {
    return { command: "pbcopy", args: [], encode: (text) => Buffer.from(text, "utf8") };
  }
  return process.env.WAYLAND_DISPLAY ? { command: "wl-copy", args: [], encode: (text) => Buffer.from(text, "utf8") } : { command: "xclip", args: ["-selection", "clipboard"], encode: (text) => Buffer.from(text, "utf8") };
}
function writeClipboard(text) {
  const spec = clipboardCommand(process.platform);
  return new Promise((resolve2, reject) => {
    const child = spawn2(spec.command, spec.args, { stdio: ["pipe", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (chunk) => stderr += String(chunk));
    child.once("error", reject);
    child.once("close", (code) => code === 0 ? resolve2() : reject(new Error(`${spec.command} failed: ${stderr.trim() || `exit ${code}`}`)));
    child.stdin.end(spec.encode(text));
  });
}

// orca/src/worker.ts
var discovered = /* @__PURE__ */ new Map();
var pages = new AnswerPages();
async function focusedWorkspace(orca, rediscover) {
  const context = await orca.host.call("workspace.readContext");
  if (!context?.workspaceId) {
    return { error: "No workspace is focused." };
  }
  const cached = discovered.get(context.workspaceId);
  if (cached && !rediscover) {
    await ensureWatch(orca, cached, false);
    return cached;
  }
  const { workspaces } = await orca.host.call("workspace.list");
  const row = workspaces.find((w) => w.id === context.workspaceId);
  if (!row) {
    return { error: "Orca did not list the focused workspace." };
  }
  const name = workspaceTitle(row);
  if (row.hostId !== null && row.hostId !== "local") {
    return { error: "This workspace is on another machine. The plugin reads repositories on this computer only.", name };
  }
  const root = asAbsolutePath(row.path);
  const { repos, error } = await findWorkspaceRepos(root, row.name);
  if (error) {
    watch2?.dispose();
    watch2 = void 0;
    return { error, name };
  }
  const workspace = { id: context.workspaceId, name, root, repos };
  discovered.set(workspace.id, workspace);
  await ensureWatch(orca, workspace, true);
  return workspace;
}
function mainRepo(ws) {
  return ws.repos.find((r) => repoKey(r) === "") ?? (ws.repos.length === 1 ? ws.repos[0] : void 0);
}
async function workspaceBranch(ws) {
  const repo = mainRepo(ws);
  return repo ? getCurrentBranch(repo.repoFullPath) : void 0;
}
async function workspaceBase(ws, branch) {
  const repo = mainRepo(ws);
  const base = branch && repo ? await getDefaultBranch(repo.repoFullPath) : void 0;
  return base && !isSameBranch(base, branch) ? base : void 0;
}
var COMMIT_WAIT_MS = 10 * 6e4;
var waitingCommit;
var watch2;
async function ensureWatch(orca, ws, restart) {
  if (watch2?.workspaceId === ws.id && !restart) {
    return;
  }
  watch2?.dispose();
  watch2 = await WorkspaceWatch.start(ws.id, ws.repos, (change) => {
    log(`Repos changed${change.head ? " (HEAD moved)" : ""}, telling the panel`);
    if (!change.head) {
      orca.panels.post("repos.changed", change);
      return;
    }
    void workspaceBranch(ws).then((branch) => orca.panels.post("repos.changed", plainJson({ ...change, branch })));
  });
}
async function requireWorkspace(orca) {
  const ws = await focusedWorkspace(orca, false);
  if ("error" in ws) {
    throw Object.assign(new Error(ws.error), { code: "unavailable" });
  }
  return ws;
}
function findRepo(ws, repo) {
  const info = ws.repos.find((r) => repoKey(r) === repo);
  if (!info) {
    throw Object.assign(new Error(`No repository "${repo}" in this workspace.`), { code: "invalid_params" });
  }
  return info;
}
function activate(orca) {
  setLogSink((level, line) => orca.log(level === "info" ? line : `[${level}] ${line}`));
  orca.panels.handle("workspace.current", async () => {
    const ws = await focusedWorkspace(orca, true);
    if ("error" in ws) {
      return ws;
    }
    const branch = await workspaceBranch(ws);
    return plainJson({ name: ws.name, branch, base: await workspaceBase(ws, branch), root: ws.root, repos: ws.repos.map(repoKey) });
  });
  orca.panels.handle("workspace.list", async () => {
    const [{ workspaces }, { projects }, context] = await Promise.all([
      orca.host.call("workspace.list"),
      orca.host.call("project.list").catch(() => ({ projects: [] })),
      orca.host.call("workspace.readContext")
    ]);
    const hidden = new Set(projects.filter((p) => p.hidden).map((p) => p.id));
    return plainJson({ workspaces: workspaceChoices(workspaces, hidden, context?.workspaceId) });
  });
  orca.panels.handle("workspace.open", async ({ id }) => {
    try {
      await orca.host.call("workspace.open", { workspaceId: id });
      return { opened: true };
    } catch (error) {
      orca.log(`[warn] workspace.open ${id}: ${errorText(error)}`);
      return { opened: false, reason: errorText(error) || "unknown error" };
    }
  });
  orca.panels.handle("history.open", async ({ repo, path: filePath }) => {
    const ws = await requireWorkspace(orca);
    const info = findRepo(ws, repo);
    try {
      const requestFile = await writeRequest(ws.root, info, `${path11.posix.basename(filePath)}${HISTORY_SUFFIX}`, { repo, path: filePath }, `${repo}\0${filePath}`);
      await orca.host.call("editor.open", { workspaceId: ws.id, path: requestFile });
      return { opened: true };
    } catch (error) {
      orca.log(`[warn] history.open ${repo}/${filePath}: ${errorText(error)}`);
      return { opened: false, reason: errorText(error) || "unknown error" };
    }
  });
  orca.panels.handle("history.load", async ({ repo, path: filePath }) => {
    const ws = await requireWorkspace(orca);
    const info = findRepo(ws, repo);
    const history = await loadHistory(info, filePath);
    return pages.page({ ...history, mode: "fileHistory", display: displayOptions(await orca.settings.get()) });
  });
  orca.panels.handle("diff.open", async (request) => {
    const ws = await requireWorkspace(orca);
    const info = findRepo(ws, request.repo);
    try {
      const scope = normalizePath(info.repoFullPath);
      const shared = { ...request, scope };
      const requestFile = await writeRequest(ws.root, info, `Diff${DIFF_SUFFIX}`, shared);
      await orca.host.call("editor.open", { workspaceId: ws.id, path: requestFile });
      orca.panels.post("diff.shared", { scope, request: shared });
      return { opened: true };
    } catch (error) {
      orca.log(`[warn] diff.open ${request.repo}/${request.path}: ${errorText(error)}`);
      return { opened: false, reason: errorText(error) || "unknown error" };
    }
  });
  orca.panels.handle("diff.load", async (request) => {
    const ws = await requireWorkspace(orca);
    const diff = await loadDiff(findRepo(ws, request.repo), request);
    return pages.page({ ...diff, request, display: displayOptions(await orca.settings.get()) });
  });
  orca.panels.handle("file.act", async (act) => {
    try {
      if (act.action === "clipboard") {
        await writeClipboard(act.text);
        return { ok: true };
      }
      const ws = await requireWorkspace(orca);
      const info = findRepo(ws, act.repo);
      switch (act.action) {
        case "paths":
          return { ok: true, ...filePaths(ws.root, act.repo, act.path) };
        case "remoteUrl":
          return { ok: true, url: await remoteUrl(info, act.path, act.isDirectory) };
        case "reveal":
        case "openDefault":
          await launch(osCommand(process.platform, act.action === "reveal" ? "reveal" : "open", filePaths(ws.root, act.repo, act.path).absolute));
          return { ok: true };
        case "discard":
          await discard(info, act);
          return { ok: true };
        case "discardMany": {
          const failed = await discardMany(info, act.files);
          for (const { path: file, reason } of failed) orca.log(`[warn] discard ${file}: ${reason}`);
          return failed.length ? { ok: false, reason: failed.map((f) => `${f.path}: ${f.reason}`).join("; "), failed: failed.map((f) => f.path) } : { ok: true };
        }
        case "restoreBase":
          await restoreFromBase(info, act.base, act.path);
          return { ok: true };
        case "resurrect":
          await resurrect(info, act.commit, act.path);
          return { ok: true };
      }
    } catch (error) {
      orca.log(`[warn] file.act ${act.action}: ${errorText(error)}`);
      return { ok: false, reason: errorText(error) || "unknown error" };
    }
  });
  orca.panels.handle("commit.show", async ({ sha, label }) => {
    const ws = await requireWorkspace(orca);
    waitingCommit = { sha, ...label ? { label } : {}, root: ws.root, at: Date.now() };
    orca.panels.post("commit.waiting", {});
    return { held: true };
  });
  orca.panels.handle("commit.take", async () => {
    const ws = await focusedWorkspace(orca, false);
    const waiting = waitingCommit;
    if (!waiting || "error" in ws || waiting.root !== ws.root || Date.now() - waiting.at > COMMIT_WAIT_MS) {
      return {};
    }
    waitingCommit = void 0;
    return plainJson({ commit: { sha: waiting.sha, label: waiting.label } });
  });
  orca.panels.handle("answer.part", ({ id, index }) => ({ text: pages.part(id, index) }));
  orca.panels.handle("watch.ensure", async () => {
    const ws = await focusedWorkspace(orca, false);
    return { watching: !("error" in ws) };
  });
  orca.panels.handle("compare.load", async ({ source, target }) => {
    const ws = await requireWorkspace(orca);
    const from = source?.trim() || HEAD_SOURCE;
    return pages.page({ repos: (await Promise.all(ws.repos.map((r) => loadCompare(r, from, target.trim() || "HEAD~10")))).map(packRepoFiles) });
  });
  orca.panels.handle("commit.messages", async ({ repo, commits }) => {
    const info = findRepo(await requireWorkspace(orca), repo);
    return { messages: Object.fromEntries(await getCommitMessages(info.repoFullPath, commits)) };
  });
  orca.panels.handle("refs.list", async () => {
    const ws = await requireWorkspace(orca);
    return { repos: await Promise.all(ws.repos.map(loadRefs)) };
  });
  orca.panels.handle("fresh.load", async ({ days }) => {
    const ws = await requireWorkspace(orca);
    return pages.page({ repos: (await Promise.all(ws.repos.map((r) => loadFresh(r, days)))).map(packRepoFiles) });
  });
  orca.panels.handle("file.open", async ({ repo, path: filePath }) => {
    const ws = await requireWorkspace(orca);
    const inWorkspace = repo ? `${repo}/${filePath}` : filePath;
    try {
      await orca.host.call("editor.open", { workspaceId: ws.id, path: inWorkspace });
      return { opened: true };
    } catch (error) {
      orca.log(`[warn] editor.open ${inWorkspace}: ${errorText(error)}`);
      return { opened: false, reason: errorText(error) || "unknown error" };
    }
  });
}
export {
  activate as default
};
//# sourceMappingURL=data:application/json;base64,ewogICJ2ZXJzaW9uIjogMywKICAic291cmNlcyI6IFsiLi4vLi4vc3JjL3dvcmtlci50cyIsICIuLi8uLi8uLi9zcmMvZXh0ZW5zaW9uL2RlbHRhVGltZXIudHMiLCAiLi4vLi4vLi4vc3JjL3V0aWxzL2xvZy50cyIsICIuLi8uLi9zcmMvcGFnaW5nLnRzIiwgIi4uLy4uL3NyYy93aXJlLnRzIiwgIi4uLy4uLy4uL3NyYy9jb25maWcvY29yZVNldHRpbmdzLnRzIiwgIi4uLy4uLy4uL3NyYy9naXQvZ2l0T3BlcmF0aW9ucy50cyIsICIuLi8uLi8uLi9zcmMvZ2l0L2dpdFNwYXduLnRzIiwgIi4uLy4uLy4uL3NyYy9naXQvcmVmU3ludGF4LnRzIiwgIi4uLy4uLy4uL3NyYy9naXQvZ2l0Q29tbWl0UXVlcmllcy50cyIsICIuLi8uLi9zcmMvd29ya3NwYWNlTGlzdC50cyIsICIuLi8uLi8uLi9zcmMvcGF0aFR5cGVzLnRzIiwgIi4uLy4uL3NyYy9yZXBvRGF0YS50cyIsICIuLi8uLi9zcmMvZGlmZi9yZXF1ZXN0LnRzIiwgIi4uLy4uLy4uL3NyYy9mcmVzaC1maWxlcy9kYXRhQ29sbGVjdG9yLnRzIiwgIi4uLy4uLy4uL3NyYy9naXQvZ2l0TG9nU3RyZWFtLnRzIiwgIi4uLy4uLy4uL3NyYy90eXBlcy50cyIsICIuLi8uLi8uLi9zcmMvZ2l0L2dpdERhdGVVdGlscy50cyIsICIuLi8uLi8uLi9zcmMvZnJlc2gtZmlsZXMvYWlDb0F1dGhvci50cyIsICIuLi8uLi8uLi9zcmMvZ2l0L2dpdFBlbmRpbmdDaGFuZ2VzLnRzIiwgIi4uLy4uLy4uL3NyYy9naXQvc3RhdHVzUG9yY2VsYWluWi50cyIsICIuLi8uLi8uLi9zcmMvZ2l0L2dpdFJlcG9EaXNjb3ZlcnkudHMiLCAiLi4vLi4vLi4vc3JjL3V0aWxzL3BsdXJhbC50cyIsICIuLi8uLi8uLi9zcmMvdXRpbHMvd29ya3NwYWNlUmVwb3MudHMiLCAiLi4vLi4vLi4vc3JjL2ZyZXNoLWZpbGVzL2NvbW1pdFRvdWNoZXMudHMiLCAiLi4vLi4vLi4vc3JjL2JyYW5jaC1jb21wYXJlL2JyYW5jaENvbXBhcmVEYXRhLnRzIiwgIi4uLy4uLy4uL3NyYy9icmFuY2gtY29tcGFyZS9jb21wYXJpc29uRmlsZXMudHMiLCAiLi4vLi4vLi4vc3JjL2dpdC9naXRMb2dMUGFyc2VyLnRzIiwgIi4uLy4uLy4uL3NyYy9naXQvbmVhcmVzdFRhZy50cyIsICIuLi8uLi8uLi9zcmMvbG9nTC9maWxlSGlzdG9yeURhdGEudHMiLCAiLi4vLi4vLi4vc3JjL3V0aWxzL2Zvcm1hdFV0aWxzLnRzIiwgIi4uLy4uL3NyYy9yZXF1ZXN0RmlsZXMudHMiLCAiLi4vLi4vc3JjL3JlcG9XYXRjaC50cyIsICIuLi8uLi8uLi9zcmMvZ2l0L3JlcG9DaGFuZ2VLaW5kLnRzIiwgIi4uLy4uLy4uL3NyYy9mcmVzaC1maWxlcy90aW1lV2luZG93VXRpbHMudHMiLCAiLi4vLi4vc3JjL2Rpc3BsYXlTZXR0aW5ncy50cyIsICIuLi8uLi9zcmMvZmlsZUFjdGlvbnMudHMiLCAiLi4vLi4vLi4vc3JjL2dpdC9naXRNdXRhdGlvbnMudHMiLCAiLi4vLi4vLi4vc3JjL2dpdC9yZW1vdGVVcmwudHMiXSwKICAibWFwcGluZ3MiOiAiO0FBSUEsWUFBWUEsWUFBVTs7O0FDSWYsSUFBTSxlQUFOLE1BQW1CO0FBQUEsRUFDaEI7QUFBQTtBQUFBO0FBQUEsRUFJUixLQUFLLEtBQXFCO0FBQ3hCLFFBQUksS0FBSyxTQUFTLFFBQVc7QUFDM0IsV0FBSyxPQUFPO0FBQ1osYUFBTztBQUFBLElBQ1Q7QUFDQSxVQUFNLFFBQVEsTUFBTSxLQUFLO0FBQ3pCLFNBQUssT0FBTztBQUNaLFdBQU87QUFBQSxFQUNUO0FBQUEsRUFFQSxRQUFjO0FBQ1osU0FBSyxPQUFPO0FBQUEsRUFDZDtBQUNGO0FBSU8sU0FBUyxZQUFZLFNBQWlCLFFBQVEsR0FBVztBQUM5RCxTQUFPLElBQUksT0FBTyxLQUFLLFNBQVMsS0FBSztBQUN2Qzs7O0FDMUJBLElBQUk7QUFDSixJQUFNLFNBQVMsSUFBSSxhQUFhO0FBR3pCLFNBQVMsV0FBVyxNQUFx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QUFVLEtBQUssQ0FBQyxFQUFFO0FBQ2pFLGFBQU8sRUFBRSxRQUFRLE9BQU8sUUFBUSxVQUFVLEtBQUssS0FBSyxnQkFBZ0I7QUFBQSxJQUN0RTtBQUFBLEVBQ0YsQ0FBQztBQUNIOyIsCiAgIm5hbWVzIjogWyJwYXRoIiwgInJlc29sdmUiLCAicmVzb2x2ZSIsICJwYXRoIiwgInBhdGgiLCAicGF0aCIsICJwYXRoIiwgInBhdGgiLCAiZnMiLCAicGF0aCIsICJmcyIsICJwYXRoIiwgImRpc2NvdmVyZWQiLCAicGF0aCIsICJmcyIsICJqb2luIiwgImxvZyIsICJmcyIsICJwYXRoIiwgImN1cnJlbnQiLCAic3RhdCIsICJmcyIsICJwYXRoIiwgInBhdGgiLCAiY2FzZUluc2Vuc2l0aXZlIiwgInAiLCAid2F0Y2giLCAic3Bhd24iLCAibWtkaXIiLCAid3JpdGVGaWxlIiwgInBhdGgiLCAicmVwb0tleSIsICJta2RpciIsICJ3cml0ZUZpbGUiLCAicmVzb2x2ZSIsICJzcGF3biIsICJ3YXRjaCJdCn0K
