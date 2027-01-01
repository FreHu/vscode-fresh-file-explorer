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
  const packRow = (f) => {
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
      ...f.oldPath ? { oldPath: f.oldPath } : {},
      ...f.lines ? { lines: f.lines } : {}
    };
  };
  const fileIndex = new Map(files.map((f, i) => [f.path, i]));
  const packedCommitRows = commitRows?.map((f) => !hasCommit(f) ? packRow(f) : {
    file: fileIndex.get(f.path) ?? f.path,
    status: f.status,
    commit: commitIndex(f),
    ...f.oldPath ? { oldPath: f.oldPath } : {},
    ...f.superseded ? { superseded: true } : {}
  });
  return { ...rest, files: files.map(packRow), ...packedCommitRows ? { commitRows: packedCommitRows } : {}, commitTable };
}

// src/config/coreSettings.ts
var DEFAULT_CORE_SETTINGS = {
  gitTimeoutMs: () => 3e4,
  aiCoAuthorEmails: () => /* @__PURE__ */ new Set(),
  showLineChanges: () => false
};
var current = DEFAULT_CORE_SETTINGS;
function setCoreSettings(settings) {
  current = settings;
}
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

// orca/src/botRepos.ts
import * as fsp from "node:fs/promises";

// orca/src/workspaceList.ts
function isSameBranch(base, branch) {
  return base === branch || base.slice(base.indexOf("/") + 1) === branch;
}
function workspaceTitle(row) {
  return row.kind === "worktree" ? row.path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || row.name : row.name;
}
function workspaceChoices(rows, hiddenProjects2, currentId) {
  return rows.filter((row) => !(row.projectId && hiddenProjects2.has(row.projectId))).map((row) => ({
    id: row.id,
    title: workspaceTitle(row),
    kind: row.kind,
    ...row.branch ? { branch: row.branch } : {},
    ...row.project ? { project: row.project } : {},
    remote: row.hostId !== null && row.hostId !== "local",
    current: row.id === currentId
  }));
}

// src/fresh-files/dataCollector.ts
import * as path5 from "path";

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
import * as fs3 from "fs";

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

// src/git/lineCounts.ts
import * as fs2 from "fs";
var COMMIT_MARK = "__COMMIT__";
function parseNumstatZ(output, onFile) {
  const fields = output.split("\0");
  let commit = "";
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i].replace(/^\n+/, "");
    if (field.startsWith(COMMIT_MARK)) {
      commit = field.slice(COMMIT_MARK.length).trim();
      continue;
    }
    const entry = /^(\d+|-)\t(\d+|-)\t([^]*)$/.exec(field);
    if (!entry) {
      continue;
    }
    const renamedFrom = entry[3] ? void 0 : fields[i + 1];
    const path12 = entry[3] || fields[i += 2];
    if (path12 && entry[1] !== "-") {
      const counts = { added: Number(entry[1]), deleted: Number(entry[2]) };
      onFile(normalizePath(path12), renamedFrom ? { ...counts, renamedFrom: normalizePath(renamedFrom) } : counts, commit);
    }
  }
}
async function diffLineCounts(repoFullPath, revs) {
  const out = /* @__PURE__ */ new Map();
  const output = await execGitWithArgs(["diff", "--numstat", "-z", revs, "--"], repoFullPath, { timeout: coreSettings().gitTimeoutMs() });
  parseNumstatZ(output, (path12, counts) => out.set(path12, counts));
  return out;
}
var MAX_UNTRACKED_BYTES = 5e6;
async function untrackedLineCounts(fullPath) {
  try {
    if ((await fs2.promises.stat(fullPath)).size > MAX_UNTRACKED_BYTES) {
      return void 0;
    }
    const content = await fs2.promises.readFile(fullPath);
    if (content.subarray(0, 8e3).includes(0)) {
      return void 0;
    }
    let added = content.length > 0 && content[content.length - 1] !== 10 ? 1 : 0;
    for (const byte of content) {
      if (byte === 10) {
        added++;
      }
    }
    return { added, deleted: 0 };
  } catch (error) {
    log(`Could not count lines of ${fullPath}: ${String(error)}`, "warn");
    return void 0;
  }
}
var NO_LINES = { added: 0, deleted: 0 };
var CommitLineCounts = class {
  /** By `<repo>\0<hash>`; the inner map is by path in the repo. */
  byCommit = /* @__PURE__ */ new Map();
  /** Commits git failed on, so a tree that redraws doesn't ask for them forever. */
  failed = /* @__PURE__ */ new Set();
  /** Returns a counted commit's lines for one file (none for a binary one), or undefined while the commit isn't counted. */
  get(repoFullPath, hash, pathInRepo) {
    const commit = this.byCommit.get(`${repoFullPath}\0${hash}`);
    return commit && (commit.get(pathInRepo) ?? NO_LINES);
  }
  /** Returns a counted commit's lines by path in the repo (binary files left out), or undefined while the commit isn't counted. */
  files(repoFullPath, hash) {
    return this.byCommit.get(`${repoFullPath}\0${hash}`);
  }
  /** Says whether `load` would ask git about the commit. */
  isMissing(repoFullPath, hash) {
    const key = `${repoFullPath}\0${hash}`;
    return !this.byCommit.has(key) && !this.failed.has(key);
  }
  /** Counts the given commits (full or short hashes) not counted yet, in one git call. */
  async load(repoFullPath, hashes) {
    const missing = [...new Set(hashes)].filter((h) => /^[0-9a-f]{4,64}$/.test(h) && this.isMissing(repoFullPath, h));
    if (missing.length === 0) {
      return;
    }
    try {
      const output = await execGitWithArgs(
        ["log", "--no-walk=unsorted", "--root", "-M", "--numstat", "-z", `--format=${COMMIT_MARK}%H`, ...missing, "--"],
        repoFullPath,
        { timeout: coreSettings().gitTimeoutMs() }
      );
      const found = /* @__PURE__ */ new Map();
      parseNumstatZ(output, (path12, counts, commit) => {
        const files = found.get(commit) ?? /* @__PURE__ */ new Map();
        found.set(commit, files.set(path12, counts));
      });
      const full = [...found.keys()];
      for (const hash of missing) {
        const match = found.has(hash) ? hash : full.find((h) => h.startsWith(hash));
        this.byCommit.set(`${repoFullPath}\0${hash}`, match && found.get(match) || /* @__PURE__ */ new Map());
      }
    } catch (error) {
      log(`Could not count lines of ${missing.length} commits in ${repoFullPath}: ${String(error)}`, "warn");
      for (const hash of missing) {
        this.failed.add(`${repoFullPath}\0${hash}`);
      }
    }
  }
};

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
  let anyTracked = false;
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
    const isUntracked = statusCode === "??";
    filePathMap.set(filePath, { status: statusCode, relativePath: fileRelativePath, renameSourceInRepo });
    if (!isUntracked) {
      anyTracked = true;
    }
  }
  const showLineChanges = coreSettings().showLineChanges();
  let numstatMap = /* @__PURE__ */ new Map();
  if (showLineChanges && anyTracked) {
    try {
      log(`Getting numstat for pending changes in ${repoRelativePath || "root"}`);
      numstatMap = await diffLineCounts(repoFullPath, "HEAD");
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
        const lineCounts = numstatMap.get(filePath);
        files.set(relativePath, {
          author: currentUserName ? asCommitAuthor(currentUserName) : void 0,
          status,
          isDeleted: true,
          isPending: true,
          linesAdded: lineCounts?.added,
          linesDeleted: lineCounts?.deleted
        });
      } else {
        const fullPath = path2.join(workspaceRoot, relativePath);
        if (await fileExists(fullPath)) {
          let fileDate = now;
          try {
            const stats = await fs3.promises.stat(fullPath);
            fileDate = stats.mtime;
          } catch (error) {
            log(`Could not get mtime for ${relativePath}, using current time. Error: ${error}`, "warn");
          }
          const lineCounts = showLineChanges && isUntracked ? await untrackedLineCounts(fullPath) : numstatMap.get(filePath);
          files.set(relativePath, {
            date: fileDate,
            author: currentUserName ? asCommitAuthor(currentUserName) : void 0,
            status,
            isDeleted: false,
            isPending: true,
            linesAdded: lineCounts?.added,
            linesDeleted: lineCounts?.deleted,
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
import * as fs4 from "fs";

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
async function readGitModulesSubmodulePaths(repoPath2) {
  const gitModulesPath = path3.join(repoPath2, ".gitmodules");
  let content;
  try {
    content = await fs4.promises.readFile(gitModulesPath, "utf-8");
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
  log(`Found ${plural(paths.length, "submodule")} in ${repoPath2}: ${paths.join(", ")}`);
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
    const entries = await fs4.promises.readdir(rootPath, { withFileTypes: true });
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

// orca/src/botRepos.ts
function isBotHome(row) {
  return row.kind === "folder" && /\/\.orca\/bots\/[^/]+\/?$/.test(normalizePath(row.path));
}
var CHOICE_FILE = ".fresh-file-explorer.json";
async function readBotProjects(home) {
  const file = `${home}/${CHOICE_FILE}`;
  try {
    const { projects } = JSON.parse(await fsp.readFile(file, "utf8"));
    return projects === "all" ? "all" : Array.isArray(projects) ? projects.filter((p) => typeof p === "string") : [];
  } catch (error) {
    if (error.code !== "ENOENT") {
      log(`Can't read ${file}: ${String(error)}`, "warn");
    }
    return [];
  }
}
async function writeBotProjects(home, projects) {
  await fsp.writeFile(`${home}/${CHOICE_FILE}`, `${JSON.stringify({ projects }, null, 2)}
`);
}
function projectOf(row) {
  return row.kind === "worktree" && row.projectId ? row.projectId : normalizePath(row.path);
}
function projectChoices(rows, hiddenProjects2) {
  const choices = /* @__PURE__ */ new Map();
  for (const row of botWorkspaces(rows, hiddenProjects2, "all")) {
    const id = projectOf(row);
    if (!choices.has(id)) {
      choices.set(id, { id, name: row.kind === "worktree" && row.project || workspaceTitle(row), path: normalizePath(row.path) });
    }
  }
  return [...choices.values()].sort((a, b) => a.name.localeCompare(b.name));
}
function botWorkspaces(rows, hiddenProjects2, chosen) {
  const shown = rows.filter((row) => (row.hostId === null || row.hostId === "local") && !(row.projectId && hiddenProjects2.has(row.projectId)) && !isBotHome(row) && (chosen === "all" || chosen.includes(projectOf(row))));
  return [...shown.filter((row) => row.kind === "worktree"), ...shown.filter((row) => row.kind === "folder")];
}
function repoNames(repos) {
  const parts = repos.map((r) => normalizePath(r.path).split("/").filter(Boolean));
  const tail = (i, depth) => parts[i].slice(-depth).join("/");
  return repos.map((repo, i) => {
    let depth = 1 + normalizePath(repo.relPath).split("/").filter(Boolean).length;
    while (depth < parts[i].length && parts.some((_, j) => j !== i && tail(j, depth).toLowerCase() === tail(i, depth).toLowerCase())) {
      depth++;
    }
    return tail(i, depth);
  });
}
async function findBotRepos(workspaces, known = /* @__PURE__ */ new Map()) {
  const found = await Promise.all(workspaces.map(async (row) => {
    const root = asAbsolutePath(row.path);
    const here = (repos) => repos.map((repo) => ({ repo, workspaceId: row.id, root }));
    const before = known.get(row.id);
    if (before) return here(before);
    try {
      const { repos } = await DataCollector.discoverAllRepos([{ path: root, name: row.name, gitRepos: [] }]);
      const readable = repos.filter((r) => !r.isUninitialized);
      known.set(row.id, readable);
      return here(readable);
    } catch (error) {
      log(`Can't look for repos in ${root}: ${String(error)}`, "warn");
      return [];
    }
  }));
  const unique = [...new Map(found.flat().reverse().map((f) => [f.repo.normalizedRepoPath, f])).values()].reverse();
  const names = repoNames(unique.map(({ repo }) => ({ path: repo.repoFullPath, relPath: repo.repoRelPath })));
  return unique.map(({ repo, workspaceId, root }, i) => ({ ...repo, home: { name: names[i], workspaceId, root } })).sort((a, b) => a.home.name.localeCompare(b.home.name));
}

// orca/src/repoData.ts
import { readFile as readFile2 } from "node:fs/promises";
import * as path7 from "node:path";

// src/git/commitHash.ts
var FULL_HASH = "(?:[0-9a-f]{64}|[0-9a-f]{40})";

// orca/src/diff/request.ts
var WORKTREE = "WORKTREE";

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
function everyChange(files, committed, since) {
  return [...[...files].filter(([, m]) => m.isPending), ...[...filesByCommit(files, committed, since).values()].flat()];
}

// src/branch-compare/branchCompareData.ts
import * as path6 from "path";
import * as fs5 from "fs";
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
function buildCommitFiles(repoFullPath, touches, files, uncommittedLines) {
  const pending = files.filter((f) => f.isPending).map((f) => {
    const lines = uncommittedLines?.get(f.pathInRepo);
    return { ...f, touch: PENDING_TOUCH, ...f.status === "U" ? {} : { linesAdded: lines?.added, linesDeleted: lines?.deleted } };
  });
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
function buildChangedFiles(repoFullPath, committed, workingTree, commitInfo, lineCounts) {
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
      commit: commitInfo?.get(normalizedPath),
      linesAdded: lineCounts?.get(normalizedPath)?.added,
      linesDeleted: lineCounts?.get(normalizedPath)?.deleted
    });
  }
  for (const entry of workingTree) {
    const key = entry.pathInRepo;
    const normalizedPath = normalizePath(entry.pathInRepo);
    const counts = lineCounts?.get(normalizedPath);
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
      f.modifiedAt = (await fs5.promises.stat(f.absolutePath)).mtime;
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
  const lines = (revs) => diffLineCounts(repoFullPath, revs).catch((err) => {
    log(`branchCompare: counting lines failed (${repoFullPath}) \u2014 ${err}`, "warn");
    return void 0;
  });
  const [committed, workingTree, lineCounts, uncommittedLines, touches, mergeCone] = await Promise.all([
    fetchCommittedDiff(repoFullPath, base, source),
    includeWorkingTree ? fetchWorkingTreeStatus(repoFullPath) : Promise.resolve([]),
    // Against the working tree when it's shown: a pending file's row opens that diff too.
    lines(includeWorkingTree ? base : `${base}..${source}`),
    includeWorkingTree && opts.withCommitInfo ? lines("HEAD") : Promise.resolve(void 0),
    opts.withCommitInfo ? fetchTouchesInRange(repoFullPath, base, source).catch((err) => {
      log(`branchCompare: commit-info fetch failed (${repoFullPath}) \u2014 ${err}`, "warn");
      return void 0;
    }) : Promise.resolve(void 0),
    fetchMergeConeStats(repoFullPath, base, source)
  ]);
  const files = buildChangedFiles(repoFullPath, committed, workingTree, touches && newestCommits(touches), lineCounts);
  await stampPendingMtimes(files);
  for (const file of files.filter((f) => f.status === "U")) {
    const counts = await untrackedLineCounts(file.absolutePath);
    file.linesAdded = counts?.added;
    file.linesDeleted = counts?.deleted;
  }
  return { files, commitFiles: touches && buildCommitFiles(repoFullPath, touches, files, uncommittedLines), mergeCone };
}

// src/git/gitLogLParser.ts
var COMMIT_START = new RegExp(`(?=^commit ${FULL_HASH})`, "m");
var COMMIT_LINE = new RegExp(`^commit (${FULL_HASH})`);
function parseGitLogL(raw) {
  const commits = [];
  const blocks = raw.split(COMMIT_START).filter((b) => b.trim().length > 0);
  for (const block of blocks) {
    const lines = block.split("\n");
    const hashMatch = lines[0].match(COMMIT_LINE);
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
  return repo.home?.name ?? normalizePath(repo.repoRelPath);
}
function repoPath(repo) {
  return { name: repoKey(repo), path: repo.normalizedRepoPath };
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
function linesOf(change) {
  return change.linesAdded === void 0 ? void 0 : [change.linesAdded, change.linesDeleted ?? 0];
}
var commitLines = new CommitLineCounts();
async function loadCommitLines(repo, files) {
  await commitLines.load(repo.repoFullPath, files.map((f) => f.commit));
  return files.map((f) => {
    const counts = commitLines.get(repo.repoFullPath, f.commit, f.path);
    return counts ? [counts.added, counts.deleted] : null;
  });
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
    oldPath: meta.renameSource,
    lines: linesOf(meta)
  };
}
function commitRow(row, superseded) {
  if (row.pending) return row;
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
  const commitRows = everyChange(shown, history).map(([file, meta]) => commitRow(freshRow(repo, file, meta), shown.get(file)?.commitHash !== meta.commitHash));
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
      oldPath: f.renameSource,
      lines: linesOf(f)
    });
    const commitRows = commitFiles?.map((f) => commitRow(row(f), f.superseded === true));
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
async function fileAt(repoPath2, rev, filePath) {
  try {
    return await execGitWithArgs(["show", `${rev}:${filePath}`], repoPath2, { timeout: coreSettings().gitTimeoutMs() });
  } catch {
    return null;
  }
}
async function fileOnDisk(repoPath2, filePath) {
  try {
    return await readFile2(path7.join(repoPath2, filePath), "utf8");
  } catch {
    return null;
  }
}
async function loadDiff(repo, request) {
  const repoPath2 = repo.repoFullPath;
  const from = request.from && await gitProbeSucceeds(["rev-parse", "--verify", "-q", `${request.from}^{commit}`], repoPath2) ? request.from : null;
  const oldPath = request.oldPath ?? request.path;
  const [oldText, newText] = await Promise.all([
    from ? fileAt(repoPath2, from, oldPath) : Promise.resolve(null),
    request.to === WORKTREE ? fileOnDisk(repoPath2, request.path) : fileAt(repoPath2, request.to, request.path)
  ]);
  const binary = [oldText, newText].some((text) => text !== null && text.slice(0, 8e3).includes("\0"));
  let diff = "";
  if (oldText !== null && newText !== null && !binary) {
    const paths = request.oldPath && request.oldPath !== request.path ? [request.oldPath, request.path] : [request.path];
    const revs = request.to === WORKTREE ? [from] : [from, request.to];
    diff = await execGitWithArgs(["diff", "--no-color", "--no-ext-diff", "-M", "-U3", ...revs, "--", ...paths], repoPath2, { timeout: coreSettings().gitTimeoutMs() });
  }
  return plainJson({ oldText: binary ? null : oldText, newText: binary ? null : newText, diff, binary });
}

// orca/src/compareRepos.ts
async function commitOf(repo, ref) {
  const clamped = await clampAncestorRef(repo.repoFullPath, ref);
  if (clamped.availableCommits !== void 0) return clamped.ref;
  try {
    const out = await execGitWithArgs(["rev-parse", "--verify", "-q", "--end-of-options", `${ref}^{commit}`], repo.repoFullPath, { timeout: coreSettings().gitTimeoutMs() });
    return out.trim();
  } catch (error) {
    if (error instanceof GitError && error.exitCode === 1) return void 0;
    throw error;
  }
}
function isHeadRef(ref) {
  return /^(HEAD|@)(?![\w/-])/.test(ref);
}
async function resolveRefs(repo, source, target) {
  try {
    const [from, to] = await Promise.all([commitOf(repo, source), commitOf(repo, target)]);
    if (!from && !isHeadRef(source)) return { kind: "missing", ref: source };
    if (!to && !isHeadRef(target)) return { kind: "missing", ref: target };
    return from && to ? { kind: "found", commits: `${from} ${to}` } : { kind: "found" };
  } catch {
    return { kind: "found" };
  }
}
async function compareRepos(repos, source, target) {
  const resolved = await Promise.all(repos.map((r) => resolveRefs(r, source, target)));
  const missing = [];
  const same = [];
  const reads = [];
  const seen = /* @__PURE__ */ new Set();
  repos.forEach((repo, i) => {
    const found = resolved[i];
    if (found.kind === "missing") {
      missing.push({ repo: repoKey(repo), ref: found.ref });
      return;
    }
    if (source !== HEAD_SOURCE && repo.commonDir && found.commits) {
      const key = `${repo.commonDir}\0${found.commits}`;
      if (seen.has(key)) {
        same.push(repoKey(repo));
        return;
      }
      seen.add(key);
    }
    reads.push(loadCompare(repo, source, target));
  });
  return { repos: await Promise.all(reads), missing, same };
}

// orca/src/requestFiles.ts
import { createHash } from "node:crypto";
import * as fs6 from "node:fs";
import * as fsp2 from "node:fs/promises";
import * as path8 from "node:path";
var FOLDER = "fresh-file-explorer";
var HIDDEN_FOLDER = ".fresh-file-explorer";
var HISTORY_SUFFIX = ".ffehistory";
var DIFF_SUFFIX = ".ffediff";
var KEEP_MS = 2 * 24 * 36e5;
function requestFolder(workspaceRoot, repo) {
  if (repo.home && repo.home.root !== workspaceRoot) {
    return { base: `${workspaceRoot}/${HIDDEN_FOLDER}`, exclude: false };
  }
  const gitDir = normalizePath(repo.gitDir ?? `${repo.repoFullPath}/.git`);
  const insideGitDir = gitDir.toLowerCase().startsWith(`${workspaceRoot.toLowerCase()}/`) && fs6.statSync(gitDir, { throwIfNoEntry: false })?.isDirectory() === true;
  return { base: insideGitDir ? `${gitDir}/${FOLDER}` : `${normalizePath(repo.repoFullPath)}/${HIDDEN_FOLDER}`, exclude: !insideGitDir };
}
async function excludeFromGit(commonDir, pattern) {
  const exclude = `${commonDir}/info/exclude`;
  const current2 = await fsp2.readFile(exclude, "utf8").catch(() => "");
  if (current2.split(/\r?\n/).includes(pattern)) {
    return;
  }
  await fsp2.mkdir(`${commonDir}/info`, { recursive: true });
  await fsp2.appendFile(exclude, `${current2 === "" || current2.endsWith("\n") ? "" : "\n"}${pattern}
`);
}
async function sweep(base, now = Date.now()) {
  for (const entry of await fsp2.readdir(base).catch(() => [])) {
    const full = `${base}/${entry}`;
    const stat2 = await fsp2.stat(full).catch(() => void 0);
    if (stat2 && now - stat2.mtimeMs > KEEP_MS) {
      await fsp2.rm(full, { recursive: true, force: true }).catch(() => void 0);
    }
  }
}
async function writeRequest(workspaceRoot, repo, name, body, folderKey) {
  const { base, exclude } = requestFolder(workspaceRoot, repo);
  if (exclude) {
    await excludeFromGit(normalizePath(repo.commonDir ?? repo.gitDir ?? `${repo.repoFullPath}/.git`), `/${HIDDEN_FOLDER}/`);
  }
  await sweep(base);
  const dir = folderKey ? `${base}/${createHash("sha256").update(folderKey).digest("hex").slice(0, 12)}` : base;
  await fsp2.mkdir(dir, { recursive: true });
  const file = `${dir}/${name}`;
  await fsp2.writeFile(file, `${JSON.stringify(body)}
`);
  await fsp2.utimes(dir, /* @__PURE__ */ new Date(), /* @__PURE__ */ new Date());
  return path8.posix.relative(workspaceRoot, file);
}

// orca/src/repoWatch.ts
import * as fs7 from "node:fs";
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
    return branchFromHeadFile(fs7.readFileSync(`${gitDir}/HEAD`, "utf8"));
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
  /** Holds the open watchers per repo root. */
  watchers = /* @__PURE__ */ new Map();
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
      watch3.watchers.set(root, []);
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
      const watcher = fs7.watch(base, { recursive: true }, (_event, file) => {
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
      this.watchers.get(dirs.root)?.push(watcher);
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
  /** Stops watching every repo but `repos`. Says false, changing nothing, when one of those isn't watched yet. */
  narrowTo(repos) {
    const keep = new Set(repos.map((r) => normalizePath(r.repoFullPath)));
    if ([...keep].some((root) => !this.watchers.has(root))) {
      return false;
    }
    for (const root of [...this.watchers.keys()].filter((r) => !keep.has(r))) {
      this.close(root);
    }
    return true;
  }
  close(root) {
    this.watchers.get(root)?.forEach((w) => w.close());
    this.watchers.delete(root);
    this.changed.delete(root);
    this.lastStatus.delete(root);
  }
  dispose() {
    clearTimeout(this.timer);
    for (const root of [...this.watchers.keys()]) {
      this.close(root);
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
function showsLineChanges(settings) {
  return settings.showLineChanges !== false;
}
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
import { mkdir as mkdir2, writeFile as writeFile3 } from "node:fs/promises";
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
    const [, host, repoPath2] = scpMatch;
    url = `https://${host}/${repoPath2}`;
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
  await writeFile3(target, content);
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
var foundForBot = /* @__PURE__ */ new Map();
var pages = new AnswerPages();
async function focusedWorkspace(orca, read) {
  const context = await orca.host.call("workspace.readContext");
  if (!context?.workspaceId) {
    return { error: "No workspace is focused." };
  }
  const cached = discovered.get(context.workspaceId);
  if (cached && read === "cached") {
    await ensureWatch(orca, cached, "keep");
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
  if (read !== "new") {
    foundForBot = /* @__PURE__ */ new Map();
  }
  const { repos, error, bot } = isBotHome(row) ? await chosenProjects(workspaces, await hiddenProjects(orca), root) : await findWorkspaceRepos(root, row.name);
  if (error) {
    watch2?.dispose();
    watch2 = void 0;
    return { error, name };
  }
  const workspace = { id: context.workspaceId, name, root, repos, ...bot ? { bot } : {} };
  discovered.set(workspace.id, workspace);
  await ensureWatch(orca, workspace, read === "new" ? "narrow" : "restart");
  return workspace;
}
async function chosenProjects(rows, hidden, home) {
  const chosen = await readBotProjects(home);
  const names = chosen === "all" ? chosen : projectChoices(rows, hidden).filter((p) => chosen.includes(p.id)).map((p) => p.name);
  return { repos: await findBotRepos(botWorkspaces(rows, hidden, chosen), foundForBot), bot: { projects: names } };
}
function botRow(rows, id) {
  const row = rows.find((r) => r.id === id);
  if (!row || !isBotHome(row) || row.hostId !== null && row.hostId !== "local") {
    throw Object.assign(new Error("This isn't a bot's workspace on this computer."), { code: "invalid_params" });
  }
  return row;
}
async function hiddenProjects(orca) {
  const { projects } = await orca.host.call("project.list").catch(() => ({ projects: [] }));
  return new Set(projects.filter((p) => p.hidden).map((p) => p.id));
}
function homeOf(ws, repo) {
  return { workspaceId: repo.home?.workspaceId ?? ws.id, root: repo.home?.root ?? ws.root, relPath: normalizePath(repo.repoRelPath) };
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
async function ensureWatch(orca, ws, how) {
  if (watch2?.workspaceId === ws.id && (how === "keep" || how === "narrow" && watch2.narrowTo(ws.repos))) {
    return;
  }
  watch2?.dispose();
  watch2 = await WorkspaceWatch.start(ws.id, ws.repos, (change) => {
    log(`Repos changed${change.head ? " (HEAD moved)" : ""}, telling the panel`);
    if (!change.head) {
      orca.panels.post("repos.changed", change);
      return;
    }
    void workspaceBranch(discovered.get(ws.id) ?? ws).then((branch) => orca.panels.post("repos.changed", plainJson({ ...change, branch })));
  });
}
async function requireWorkspace(orca) {
  const ws = await focusedWorkspace(orca, "cached");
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
  let lineChanges = true;
  setCoreSettings({ ...coreSettings(), showLineChanges: () => lineChanges });
  setLogSink((level, line) => orca.log(level === "info" ? line : `[${level}] ${line}`));
  orca.panels.handle("workspace.current", async (input) => {
    const ws = await focusedWorkspace(orca, input?.reuse ? "new" : "all");
    if ("error" in ws) {
      return ws;
    }
    const branch = await workspaceBranch(ws);
    return plainJson({ name: ws.name, branch, base: await workspaceBase(ws, branch), root: ws.root, repos: ws.repos.map(repoPath), bot: ws.bot });
  });
  orca.panels.handle("bot.projects", async () => {
    const [{ workspaces }, hidden, context] = await Promise.all([
      orca.host.call("workspace.list"),
      hiddenProjects(orca),
      orca.host.call("workspace.readContext")
    ]);
    const row = botRow(workspaces, context?.workspaceId);
    return plainJson({ bot: row.id, chosen: await readBotProjects(row.path), projects: projectChoices(workspaces, hidden) });
  });
  orca.panels.handle("bot.choose", async ({ bot, chosen }) => {
    const { workspaces } = await orca.host.call("workspace.list");
    await writeBotProjects(botRow(workspaces, bot).path, chosen);
    discovered.delete(bot);
    return { saved: true };
  });
  orca.panels.handle("workspace.list", async () => {
    const [{ workspaces }, hidden, context] = await Promise.all([
      orca.host.call("workspace.list"),
      hiddenProjects(orca),
      orca.host.call("workspace.readContext")
    ]);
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
      const title = info.home ? `Diff ${info.home.name.replaceAll("/", " ")}` : "Diff";
      const requestFile = await writeRequest(ws.root, info, `${title}${DIFF_SUFFIX}`, shared);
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
      const { root, relPath } = homeOf(ws, info);
      switch (act.action) {
        case "paths":
          return { ok: true, ...filePaths(root, relPath, act.path) };
        case "remoteUrl":
          return { ok: true, url: await remoteUrl(info, act.path, act.isDirectory) };
        case "reveal":
        case "openDefault":
          await launch(osCommand(process.platform, act.action === "reveal" ? "reveal" : "open", filePaths(root, relPath, act.path).absolute));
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
  orca.panels.handle("commit.show", async ({ sha, label, repo }) => {
    const ws = await requireWorkspace(orca);
    const repoFolder = ws.repos.find((r) => repoKey(r) === repo)?.normalizedRepoPath;
    waitingCommit = { sha, ...label ? { label } : {}, ...repoFolder ? { repo: repoFolder } : {}, root: ws.root, at: Date.now() };
    orca.panels.post("commit.waiting", {});
    return { held: true };
  });
  orca.panels.handle("commit.take", async () => {
    const ws = await focusedWorkspace(orca, "cached");
    const waiting = waitingCommit;
    if (!waiting || "error" in ws || waiting.root !== ws.root || Date.now() - waiting.at > COMMIT_WAIT_MS) {
      return {};
    }
    waitingCommit = void 0;
    return plainJson({ commit: { sha: waiting.sha, label: waiting.label, repo: waiting.repo } });
  });
  orca.panels.handle("answer.part", ({ id, index }) => ({ text: pages.part(id, index) }));
  orca.panels.handle("watch.ensure", async () => {
    const ws = await focusedWorkspace(orca, "cached");
    return { watching: !("error" in ws) };
  });
  orca.panels.handle("compare.load", async ({ source, target, repo }) => {
    const ws = await requireWorkspace(orca);
    const from = source?.trim() || HEAD_SOURCE;
    const repos = repo ? ws.repos.filter((r) => r.normalizedRepoPath === repo) : ws.repos;
    const answer = await compareRepos(repos, from, target.trim() || "HEAD~10");
    return pages.page({ ...answer, repos: answer.repos.map(packRepoFiles) });
  });
  orca.panels.handle("commit.messages", async ({ repo, commits }) => {
    const info = findRepo(await requireWorkspace(orca), repo);
    return { messages: Object.fromEntries(await getCommitMessages(info.repoFullPath, commits)) };
  });
  orca.panels.handle("commit.lines", async ({ repo, files }) => {
    const info = findRepo(await requireWorkspace(orca), repo);
    return { lines: await loadCommitLines(info, files) };
  });
  orca.panels.handle("refs.list", async () => {
    const ws = await requireWorkspace(orca);
    return { repos: await Promise.all(ws.repos.map(loadRefs)) };
  });
  orca.panels.handle("fresh.load", async ({ days }) => {
    const ws = await requireWorkspace(orca);
    lineChanges = showsLineChanges(await orca.settings.get());
    return pages.page({ repos: (await Promise.all(ws.repos.map((r) => loadFresh(r, days)))).map(packRepoFiles) });
  });
  orca.panels.handle("file.open", async ({ repo, path: filePath }) => {
    const ws = await requireWorkspace(orca);
    const { workspaceId, relPath } = homeOf(ws, findRepo(ws, repo));
    const inWorkspace = relPath ? `${relPath}/${filePath}` : filePath;
    try {
      await orca.host.call("editor.open", { workspaceId, path: inWorkspace });
      if (workspaceId !== ws.id) {
        await orca.host.call("workspace.open", { workspaceId });
      }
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
//# sourceMappingURL=data:application/json;base64,ewogICJ2ZXJzaW9uIjogMywKICAic291cmNlcyI6IFsiLi4vLi4vc3JjL3dvcmtlci50cyIsICIuLi8uLi8uLi9zcmMvZXh0ZW5zaW9uL2RlbHRhVGltZXIudHMiLCAiLi4vLi4vLi4vc3JjL3V0aWxzL2xvZy50cyIsICIuLi8uLi9zcmMvcGFnaW5nLnRzIiwgIi4uLy4uL3NyYy93aXJlLnRzIiwgIi4uLy4uLy4uL3NyYy9jb25maWcvY29yZVNldHRpbmdzLnRzIiwgIi4uLy4uLy4uL3NyYy9naXQvZ2l0T3BlcmF0aW9ucy50cyIsICIuLi8uLi8uLi9zcmMvZ2l0L2dpdFNwYXduLnRzIiwgIi4uLy4uLy4uL3NyYy9naXQvcmVmU3ludGF4LnRzIiwgIi4uLy4uLy4uL3NyYy9naXQvZ2l0Q29tbWl0UXVlcmllcy50cyIsICIuLi8uLi9zcmMvYm90UmVwb3MudHMiLCAiLi4vLi4vc3JjL3dvcmtzcGFjZUxpc3QudHMiLCAiLi4vLi4vLi4vc3JjL2ZyZXNoLWZpbGVzL2RhdGFDb2xsZWN0b3IudHMiLCAiLi4vLi4vLi4vc3JjL3BhdGhUeXBlcy50cyIsICIuLi8uLi8uLi9zcmMvZ2l0L2dpdExvZ1N0cmVhbS50cyIsICIuLi8uLi8uLi9zcmMvdHlwZXMudHMiLCAiLi4vLi4vLi4vc3JjL2dpdC9naXREYXRlVXRpbHMudHMiLCAiLi4vLi4vLi4vc3JjL2ZyZXNoLWZpbGVzL2FpQ29BdXRob3IudHMiLCAiLi4vLi4vLi4vc3JjL2dpdC9naXRQZW5kaW5nQ2hhbmdlcy50cyIsICIuLi8uLi8uLi9zcmMvZ2l0L3N0YXR1c1BvcmNlbGFpbloudHMiLCAiLi4vLi4vLi4vc3JjL2dpdC9saW5lQ291bnRzLnRzIiwgIi4uLy4uLy4uL3NyYy9naXQvZ2l0UmVwb0Rpc2NvdmVyeS50cyIsICIuLi8uLi8uLi9zcmMvdXRpbHMvcGx1cmFsLnRzIiwgIi4uLy4uLy4uL3NyYy91dGlscy93b3Jrc3BhY2VSZXBvcy50cyIsICIuLi8uLi9zcmMvcmVwb0RhdGEudHMiLCAiLi4vLi4vLi4vc3JjL2dpdC9jb21taXRIYXNoLnRzIiwgIi4uLy4uL3NyYy9kaWZmL3JlcXVlc3QudHMiLCAiLi4vLi4vLi4vc3JjL2ZyZXNoLWZpbGVzL2NvbW1pdFRvdWNoZXMudHMiLCAiLi4vLi4vLi4vc3JjL2JyYW5jaC1jb21wYXJlL2JyYW5jaENvbXBhcmVEYXRhLnRzIiwgIi4uLy4uLy4uL3NyYy9icmFuY2gtY29tcGFyZS9jb21wYXJpc29uRmlsZXMudHMiLCAiLi4vLi4vLi4vc3JjL2dpdC9naXRMb2dMUGFyc2VyLnRzIiwgIi4uLy4uLy4uL3NyYy9naXQvbmVhcmVzdFRhZy50cyIsICIuLi8uLi8uLi9zcmMvbG9nTC9maWxlSGlzdG9yeURhdGEudHMiLCAiLi4vLi4vLi4vc3JjL3V0aWxzL2Zvcm1hdFV0aWxzLnRzIiwgIi4uLy4uL3NyYy9jb21wYXJlUmVwb3MudHMiLCAiLi4vLi4vc3JjL3JlcXVlc3RGaWxlcy50cyIsICIuLi8uLi9zcmMvcmVwb1dhdGNoLnRzIiwgIi4uLy4uLy4uL3NyYy9naXQvcmVwb0NoYW5nZUtpbmQudHMiLCAiLi4vLi4vLi4vc3JjL2ZyZXNoLWZpbGVzL3RpbWVXaW5kb3dVdGlscy50cyIsICIuLi8uLi9zcmMvZGlzcGxheVNldHRpbmdzLnRzIiwgIi4uLy4uL3NyYy9maWxlQWN0aW9ucy50cyIsICIuLi8uLi8uLi9zcmMvZ2l0L2dpdE11dGF0aW9ucy50cyIsICIuLi8uLi8uLi9zcmMvZ2l0L3JlbW90ZVVybC50cyJdLAogICJtYXBwaW5ncyI6ICI7QUFJQSxZQUFZQSxZQUFVOzs7QUNJZixJQUFNLGVBQU4sTUFBbUI7QUFBQSxFQUNoQjtBQUFBO0FBQUE7QUFBQSxFQUlSLEtBQUssS0FBcUI7QUFDeEIsUUFBSSxLQUFLLFNBQVMsUUFBVztBQUMzQixXQUFLLE9BQU87QUFDWixhQUFPO0FBQUEsSUFDVDtBQUNBLFVBQU0sUUFBUSxNQUFNLEtBQUs7QUFDekIsU0FBSyxPQUFPO0FBQ1osV0FBTztBQUFBLEVBQ1Q7QUFBQSxFQUVBLFFBQWM7QUFDWixTQUFLLE9BQU87QUFBQSxFQUNkO0FBQ0Y7QUFJTyxTQUFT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QUFPLGNBQWMsT0FBTyxFQUFFLEtBQUssTUFBTTtBQUNuRCxVQUFNLEtBQUssTUFBTSxpQkFBaUIsSUFBSTtBQUN0QyxrQkFBYyxpQkFBaUIsTUFBTSxLQUFLLFNBQVMsSUFBSSxDQUFDO0FBQ3hELFdBQU8sTUFBTSxLQUFLLEVBQUUsUUFBUSxNQUFNLFFBQVEsSUFBSSxHQUFHLE1BQU0sSUFBSSxPQUFLLFVBQVUsR0FBRyxJQUFJLENBQUMsQ0FBQyxHQUFHLElBQUksYUFBYSxFQUFFLENBQUM7QUFBQSxFQUM1RyxDQUFDO0FBRUQsT0FBSyxPQUFPLE9BQU8sYUFBYSxPQUFPLEVBQUUsTUFBTSxNQUFNLFNBQVMsTUFBTTtBQUNsRSxVQUFNLEtBQUssTUFBTSxpQkFBaUIsSUFBSTtBQUN0QyxVQUFNLEVBQUUsYUFBYSxRQUFRLElBQUksT0FBTyxJQUFJLFNBQVMsSUFBSSxJQUFJLENBQUM7QUFDOUQsVUFBTSxjQUFjLFVBQVUsR0FBRyxPQUFPLElBQUksUUFBUSxLQUFLO0FBQ3pELFFBQUk7QUFDRixZQUFNLEtBQUssS0FBSyxLQUFLLGVBQWUsRUFBRSxhQUFhLE1BQU0sWUFBWSxDQUFDO0FBQ3RFLFVBQUksZ0JBQWdCLEdBQUcsSUFBSTtBQUV6QixjQUFNLEtBQUssS0FBSyxLQUFLLGtCQUFrQixFQUFFLFlBQVksQ0FBQztBQUFBLE1BQ3hEO0FBQ0EsYUFBTyxFQUFFLFFBQVEsS0FBSztBQUFBLElBQ3hCLFNBQVMsT0FBTztBQUNkLFdBQUssSUFBSSxzQkFBc0IsV0FBVyxLQUFLLFVBQVUsS0FBSyxDQUFDLEVBQUU7QUFDakUsYUFBTyxFQUFFLFFBQVEsT0FBTyxRQUFRLFVBQVUsS0FBSyxLQUFLLGdCQUFnQjtBQUFBLElBQ3RFO0FBQUEsRUFDRixDQUFDO0FBQ0g7IiwKICAibmFtZXMiOiBbInBhdGgiLCAicmVzb2x2ZSIsICJyZXNvbHZlIiwgImhpZGRlblByb2plY3RzIiwgInBhdGgiLCAicGF0aCIsICJwYXRoIiwgInBhdGgiLCAiZnMiLCAiZnMiLCAicGF0aCIsICJwYXRoIiwgInBhdGgiLCAiZnMiLCAicmVwb1BhdGgiLCAicGF0aCIsICJkaXNjb3ZlcmVkIiwgImhpZGRlblByb2plY3RzIiwgInJlYWRGaWxlIiwgInBhdGgiLCAicGF0aCIsICJmcyIsICJqb2luIiwgImxvZyIsICJyZXBvUGF0aCIsICJyZWFkRmlsZSIsICJmcyIsICJmc3AiLCAicGF0aCIsICJjdXJyZW50IiwgInN0YXQiLCAiZnMiLCAicGF0aCIsICJwYXRoIiwgImNhc2VJbnNlbnNpdGl2ZSIsICJwIiwgIndhdGNoIiwgInNwYXduIiwgIm1rZGlyIiwgIndyaXRlRmlsZSIsICJwYXRoIiwgInJlcG9QYXRoIiwgInJlcG9LZXkiLCAibWtkaXIiLCAid3JpdGVGaWxlIiwgInJlc29sdmUiLCAic3Bhd24iLCAid2F0Y2giXQp9Cg==
