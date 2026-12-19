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
  const { files, ...rest } = repo;
  const commitTable = [];
  const indexOf = /* @__PURE__ */ new Map();
  const rows = files.map((f) => {
    let commit;
    if (f.commit) {
      commit = indexOf.get(f.commit);
      if (commit === void 0) {
        commit = commitTable.length;
        indexOf.set(f.commit, commit);
        commitTable.push({ hash: f.commit, message: f.message, author: f.author, date: f.date });
      }
    }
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
  return { ...rest, files: rows, commitTable };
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
      if (code !== 0) {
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
    stdin: options.stdin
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
    if (status.startsWith("R") || status.startsWith("C")) {
      const rest = line.substring(tabIndex + 1);
      const secondTab = rest.indexOf("	");
      fileName = secondTab !== -1 ? decodeGitPath(rest.substring(secondTab + 1)) : decodeGitPath(rest);
    } else {
      fileName = decodeGitPath(line.substring(tabIndex + 1));
    }
    const fileRelativePath = repoRelativePath ? repoRelativePath + "/" + fileName : fileName;
    onFileEntry(fileRelativePath, status, currentCommit);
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
function streamGitLogNameStatus(args, cwd, repoRelativePath, timeout, commitStatsMap, aiCoAuthorEmails) {
  const fileStatusMap = /* @__PURE__ */ new Map();
  const processLine = createNameStatusLineProcessor(repoRelativePath, (relativePath, status, commit) => {
    if (!fileStatusMap.has(relativePath)) {
      fileStatusMap.set(relativePath, { status, commit });
    }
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
    if (!fileStatusMap.has(relativePath)) {
      fileStatusMap.set(relativePath, { status, commit });
    }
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
        aiTools: statusInfo.commit.aiTools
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

// src/branch-compare/branchCompareData.ts
import * as path6 from "path";
import * as fs4 from "fs";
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
async function fetchCommitInfoInRange(repoFullPath, mergeBaseSha, source = "HEAD") {
  const args = [
    "log",
    "--name-status",
    "--author-date-order",
    COMMIT_NAME_STATUS_PRETTY,
    `${mergeBaseSha}..${source}`
  ];
  const fileMap = await streamGitLogNameStatus(
    args,
    repoFullPath,
    "",
    coreSettings().gitTimeoutMs(),
    void 0,
    coreSettings().aiCoAuthorEmails()
  );
  const out = /* @__PURE__ */ new Map();
  for (const [pathInRepo, entry] of fileMap.entries()) {
    out.set(normalizePath(pathInRepo), entry.commit);
  }
  return out;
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
  const [committed, workingTree, workingTreeNumstat, commitInfo, mergeCone] = await Promise.all([
    fetchCommittedDiff(repoFullPath, base, source),
    includeWorkingTree ? fetchWorkingTreeStatus(repoFullPath) : Promise.resolve([]),
    // Cheap working-tree line counts for pending entries (HEAD diff only).
    includeWorkingTree ? fetchWorkingTreeNumstat(repoFullPath).catch((err) => {
      log(`branchCompare: working-tree numstat failed (${repoFullPath}) \u2014 ${err}`, "warn");
      return void 0;
    }) : Promise.resolve(void 0),
    opts.withCommitInfo ? fetchCommitInfoInRange(repoFullPath, base, source).catch((err) => {
      log(`branchCompare: commit-info fetch failed (${repoFullPath}) \u2014 ${err}`, "warn");
      return void 0;
    }) : Promise.resolve(void 0),
    fetchMergeConeStats(repoFullPath, base, source)
  ]);
  const files = buildChangedFiles(repoFullPath, committed, workingTree, commitInfo, workingTreeNumstat);
  await stampPendingMtimes(files);
  return { files, mergeCone };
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
function freshRows(repo, files) {
  const repoRoot = normalizePath(repo.repoFullPath);
  const rows = [];
  for (const [absolute, meta] of files) {
    const filePath = path7.posix.relative(repoRoot, absolute);
    rows.push({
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
    });
  }
  return rows.sort(byPendingThenDate);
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
  return plainJson({ repo: repoKey(repo), files: freshRows(repo, shown), error: pendingError ?? error?.message });
}
async function loadCompare(repo, source, target) {
  const key = repoKey(repo);
  try {
    const { base } = await resolveComparisonBase(repo.repoFullPath, target, source, "merge");
    const { files, mergeCone } = await fetchComparisonFiles(asAbsolutePath(repo.repoFullPath), base, source, { withCommitInfo: true });
    const rows = files.map((f) => ({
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
    }));
    return plainJson({ repo: key, files: rows.sort(byPendingThenDate), commits: mergeCone, base, source });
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
//# sourceMappingURL=data:application/json;base64,ewogICJ2ZXJzaW9uIjogMywKICAic291cmNlcyI6IFsiLi4vLi4vc3JjL3dvcmtlci50cyIsICIuLi8uLi8uLi9zcmMvZXh0ZW5zaW9uL2RlbHRhVGltZXIudHMiLCAiLi4vLi4vLi4vc3JjL3V0aWxzL2xvZy50cyIsICIuLi8uLi9zcmMvcGFnaW5nLnRzIiwgIi4uLy4uL3NyYy93aXJlLnRzIiwgIi4uLy4uLy4uL3NyYy9jb25maWcvY29yZVNldHRpbmdzLnRzIiwgIi4uLy4uLy4uL3NyYy9naXQvZ2l0T3BlcmF0aW9ucy50cyIsICIuLi8uLi8uLi9zcmMvZ2l0L2dpdFNwYXduLnRzIiwgIi4uLy4uLy4uL3NyYy9naXQvcmVmU3ludGF4LnRzIiwgIi4uLy4uLy4uL3NyYy9naXQvZ2l0Q29tbWl0UXVlcmllcy50cyIsICIuLi8uLi9zcmMvd29ya3NwYWNlTGlzdC50cyIsICIuLi8uLi8uLi9zcmMvcGF0aFR5cGVzLnRzIiwgIi4uLy4uL3NyYy9yZXBvRGF0YS50cyIsICIuLi8uLi9zcmMvZGlmZi9yZXF1ZXN0LnRzIiwgIi4uLy4uLy4uL3NyYy9mcmVzaC1maWxlcy9kYXRhQ29sbGVjdG9yLnRzIiwgIi4uLy4uLy4uL3NyYy9naXQvZ2l0TG9nU3RyZWFtLnRzIiwgIi4uLy4uLy4uL3NyYy90eXBlcy50cyIsICIuLi8uLi8uLi9zcmMvZ2l0L2dpdERhdGVVdGlscy50cyIsICIuLi8uLi8uLi9zcmMvZnJlc2gtZmlsZXMvYWlDb0F1dGhvci50cyIsICIuLi8uLi8uLi9zcmMvZ2l0L2dpdFBlbmRpbmdDaGFuZ2VzLnRzIiwgIi4uLy4uLy4uL3NyYy9naXQvc3RhdHVzUG9yY2VsYWluWi50cyIsICIuLi8uLi8uLi9zcmMvZ2l0L2dpdFJlcG9EaXNjb3ZlcnkudHMiLCAiLi4vLi4vLi4vc3JjL3V0aWxzL3BsdXJhbC50cyIsICIuLi8uLi8uLi9zcmMvdXRpbHMvd29ya3NwYWNlUmVwb3MudHMiLCAiLi4vLi4vLi4vc3JjL2JyYW5jaC1jb21wYXJlL2JyYW5jaENvbXBhcmVEYXRhLnRzIiwgIi4uLy4uLy4uL3NyYy9icmFuY2gtY29tcGFyZS9jb21wYXJpc29uRmlsZXMudHMiLCAiLi4vLi4vLi4vc3JjL2dpdC9naXRMb2dMUGFyc2VyLnRzIiwgIi4uLy4uLy4uL3NyYy9naXQvbmVhcmVzdFRhZy50cyIsICIuLi8uLi8uLi9zcmMvbG9nTC9maWxlSGlzdG9yeURhdGEudHMiLCAiLi4vLi4vLi4vc3JjL3V0aWxzL2Zvcm1hdFV0aWxzLnRzIiwgIi4uLy4uL3NyYy9yZXF1ZXN0RmlsZXMudHMiLCAiLi4vLi4vc3JjL3JlcG9XYXRjaC50cyIsICIuLi8uLi8uLi9zcmMvZ2l0L3JlcG9DaGFuZ2VLaW5kLnRzIiwgIi4uLy4uLy4uL3NyYy9mcmVzaC1maWxlcy90aW1lV2luZG93VXRpbHMudHMiLCAiLi4vLi4vc3JjL2Rpc3BsYXlTZXR0aW5ncy50cyIsICIuLi8uLi9zcmMvZmlsZUFjdGlvbnMudHMiLCAiLi4vLi4vLi4vc3JjL2dpdC9naXRNdXRhdGlvbnMudHMiLCAiLi4vLi4vLi4vc3JjL2dpdC9yZW1vdGVVcmwudHMiXSwKICAibWFwcGluZ3MiOiAiO0FBSUEsWUFBWUEsWUFBVTs7O0FDSWYsSUFBTSxlQUFOLE1BQW1CO0FBQUEsRUFDaEI7QUFBQTtBQUFBO0FBQUEsRUFJUixLQUFLLEtBQXFCO0FBQ3hCLFFBQUksS0FBSyxTQUFTLFFBQVc7QUFDM0IsV0FBSyxPQUFPO0FBQ1osYUFBTztBQUFBLElBQ1Q7QUFDQSxVQUFNLFFBQVEsTUFBTSxLQUFLO0FBQ3pCLFNBQUssT0FBTztBQUNaLFdBQU87QUFBQSxFQUNUO0FBQUEsRUFFQSxRQUFjO0FBQ1osU0FBSyxPQUFPO0FBQUEsRUFDZDtBQUNGO0FBSU8sU0FBUyxZQUFZLFNBQWlCLFFBQVEsR0FBVztBQUM5RCxTQUFPLElBQUksT0FBTyxLQUFLLFNBQVMsS0FBSztBQUN2Qzs7O0FDMUJBLElBQUk7QUFDSixJQUFNLFNBQVMsSUFBSSxhQUFhO0FBR3pCLFNBQVMsV0FBVyxNQUFxQjtBQUM5QyxTQUFPO0FBQ1Q7QUFHTyxTQUFTLElBQUksU0FBaUIsUUFBa0Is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LE1BQU0sSUFBSSxRQUFRLENBQUMsRUFBRTtBQUFBLEVBQzVELENBQUM7QUFFRCxPQUFLLE9BQU8sT0FBTyxjQUFjLE9BQU8sRUFBRSxLQUFLLE1BQU07QUFDbkQsVUFBTSxLQUFLLE1BQU0saUJBQWlCLElBQUk7QUFDdEMsV0FBTyxNQUFNLEtBQUssRUFBRSxRQUFRLE1BQU0sUUFBUSxJQUFJLEdBQUcsTUFBTSxJQUFJLE9BQUssVUFBVSxHQUFHLElBQUksQ0FBQyxDQUFDLEdBQUcsSUFBSSxhQUFhLEVBQUUsQ0FBQztBQUFBLEVBQzVHLENBQUM7QUFFRCxPQUFLLE9BQU8sT0FBTyxhQUFhLE9BQU8sRUFBRSxNQUFNLE1BQU0sU0FBUyxNQUFNO0FBQ2xFLFVBQU0sS0FBSyxNQUFNLGlCQUFpQixJQUFJO0FBQ3RDLFVBQU0sY0FBYyxPQUFPLEdBQUcsSUFBSSxJQUFJLFFBQVEsS0FBSztBQUNuRCxRQUFJO0FBQ0YsWUFBTSxLQUFLLEtBQUssS0FBSyxlQUFlLEVBQUUsYUFBYSxHQUFHLElBQUksTUFBTSxZQUFZLENBQUM7QUFDN0UsYUFBTyxFQUFFLFFBQVEsS0FBSztBQUFBLElBQ3hCLFNBQVMsT0FBTztBQUNkLFdBQUssSUFBSSxzQkFBc0IsV0FBVyxLQUFLLFVBQVUsS0FBSyxDQUFDLEVBQUU7QUFDakUsYUFBTyxFQUFFLFFBQVEsT0FBTyxRQUFRLFVBQVUsS0FBSyxLQUFLLGdCQUFnQjtBQUFBLElBQ3RFO0FBQUEsRUFDRixDQUFDO0FBQ0g7IiwKICAibmFtZXMiOiBbInBhdGgiLCAicmVzb2x2ZSIsICJyZXNvbHZlIiwgInBhdGgiLCAicGF0aCIsICJwYXRoIiwgInBhdGgiLCAicGF0aCIsICJmcyIsICJwYXRoIiwgImZzIiwgInBhdGgiLCAiZGlzY292ZXJlZCIsICJwYXRoIiwgImZzIiwgImpvaW4iLCAibG9nIiwgImZzIiwgInBhdGgiLCAiY3VycmVudCIsICJzdGF0IiwgImZzIiwgInBhdGgiLCAicGF0aCIsICJjYXNlSW5zZW5zaXRpdmUiLCAicCIsICJ3YXRjaCIsICJzcGF3biIsICJta2RpciIsICJ3cml0ZUZpbGUiLCAicGF0aCIsICJyZXBvS2V5IiwgIm1rZGlyIiwgIndyaXRlRmlsZSIsICJyZXNvbHZlIiwgInNwYXduIiwgIndhdGNoIl0KfQo=
