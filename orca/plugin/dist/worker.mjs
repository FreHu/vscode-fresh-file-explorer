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
    const path12 = entry[3] || fields[i += 2];
    if (path12 && entry[1] !== "-") {
      onFile(normalizePath(path12), { added: Number(entry[1]), deleted: Number(entry[2]) }, commit);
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
  orca.panels.handle("commit.show", async ({ sha, label }) => {
    const ws = await requireWorkspace(orca);
    waitingCommit = { sha, ...label ? { label } : {}, root: ws.root, at: Date.now() };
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
    return plainJson({ commit: { sha: waiting.sha, label: waiting.label } });
  });
  orca.panels.handle("answer.part", ({ id, index }) => ({ text: pages.part(id, index) }));
  orca.panels.handle("watch.ensure", async () => {
    const ws = await focusedWorkspace(orca, "cached");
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
//# sourceMappingURL=data:application/json;base64,ewogICJ2ZXJzaW9uIjogMywKICAic291cmNlcyI6IFsiLi4vLi4vc3JjL3dvcmtlci50cyIsICIuLi8uLi8uLi9zcmMvZXh0ZW5zaW9uL2RlbHRhVGltZXIudHMiLCAiLi4vLi4vLi4vc3JjL3V0aWxzL2xvZy50cyIsICIuLi8uLi9zcmMvcGFnaW5nLnRzIiwgIi4uLy4uL3NyYy93aXJlLnRzIiwgIi4uLy4uLy4uL3NyYy9jb25maWcvY29yZVNldHRpbmdzLnRzIiwgIi4uLy4uLy4uL3NyYy9naXQvZ2l0T3BlcmF0aW9ucy50cyIsICIuLi8uLi8uLi9zcmMvZ2l0L2dpdFNwYXduLnRzIiwgIi4uLy4uLy4uL3NyYy9naXQvcmVmU3ludGF4LnRzIiwgIi4uLy4uLy4uL3NyYy9naXQvZ2l0Q29tbWl0UXVlcmllcy50cyIsICIuLi8uLi9zcmMvYm90UmVwb3MudHMiLCAiLi4vLi4vc3JjL3dvcmtzcGFjZUxpc3QudHMiLCAiLi4vLi4vLi4vc3JjL2ZyZXNoLWZpbGVzL2RhdGFDb2xsZWN0b3IudHMiLCAiLi4vLi4vLi4vc3JjL3BhdGhUeXBlcy50cyIsICIuLi8uLi8uLi9zcmMvZ2l0L2dpdExvZ1N0cmVhbS50cyIsICIuLi8uLi8uLi9zcmMvdHlwZXMudHMiLCAiLi4vLi4vLi4vc3JjL2dpdC9naXREYXRlVXRpbHMudHMiLCAiLi4vLi4vLi4vc3JjL2ZyZXNoLWZpbGVzL2FpQ29BdXRob3IudHMiLCAiLi4vLi4vLi4vc3JjL2dpdC9naXRQZW5kaW5nQ2hhbmdlcy50cyIsICIuLi8uLi8uLi9zcmMvZ2l0L3N0YXR1c1BvcmNlbGFpbloudHMiLCAiLi4vLi4vLi4vc3JjL2dpdC9saW5lQ291bnRzLnRzIiwgIi4uLy4uLy4uL3NyYy9naXQvZ2l0UmVwb0Rpc2NvdmVyeS50cyIsICIuLi8uLi8uLi9zcmMvdXRpbHMvcGx1cmFsLnRzIiwgIi4uLy4uLy4uL3NyYy91dGlscy93b3Jrc3BhY2VSZXBvcy50cyIsICIuLi8uLi9zcmMvcmVwb0RhdGEudHMiLCAiLi4vLi4vLi4vc3JjL2dpdC9jb21taXRIYXNoLnRzIiwgIi4uLy4uL3NyYy9kaWZmL3JlcXVlc3QudHMiLCAiLi4vLi4vLi4vc3JjL2ZyZXNoLWZpbGVzL2NvbW1pdFRvdWNoZXMudHMiLCAiLi4vLi4vLi4vc3JjL2JyYW5jaC1jb21wYXJlL2JyYW5jaENvbXBhcmVEYXRhLnRzIiwgIi4uLy4uLy4uL3NyYy9icmFuY2gtY29tcGFyZS9jb21wYXJpc29uRmlsZXMudHMiLCAiLi4vLi4vLi4vc3JjL2dpdC9naXRMb2dMUGFyc2VyLnRzIiwgIi4uLy4uLy4uL3NyYy9naXQvbmVhcmVzdFRhZy50cyIsICIuLi8uLi8uLi9zcmMvbG9nTC9maWxlSGlzdG9yeURhdGEudHMiLCAiLi4vLi4vLi4vc3JjL3V0aWxzL2Zvcm1hdFV0aWxzLnRzIiwgIi4uLy4uL3NyYy9yZXF1ZXN0RmlsZXMudHMiLCAiLi4vLi4vc3JjL3JlcG9XYXRjaC50cyIsICIuLi8uLi8uLi9zcmMvZ2l0L3JlcG9DaGFuZ2VLaW5kLnRzIiwgIi4uLy4uLy4uL3NyYy9mcmVzaC1maWxlcy90aW1lV2luZG93VXRpbHMudHMiLCAiLi4vLi4vc3JjL2Rpc3BsYXlTZXR0aW5ncy50cyIsICIuLi8uLi9zcmMvZmlsZUFjdGlvbnMudHMiLCAiLi4vLi4vLi4vc3JjL2dpdC9naXRNdXRhdGlvbnMudHMiLCAiLi4vLi4vLi4vc3JjL2dpdC9yZW1vdGVVcmwudHMiXSwKICAibWFwcGluZ3MiOiAiO0FBSUEsWUFBWUEsWUFBVTs7O0FDSWYsSUFBTSxlQUFOLE1BQW1CO0FBQUEsRUFDaEI7QUFBQTtBQUFBO0FBQUEsRUFJUixLQUFLLEtBQXFCO0FBQ3hCLFFBQUksS0FBSyxTQUFTLFFBQVc7QUFDM0IsV0FBSyxPQUFPO0FBQ1osYUFBTztBQUFBLElBQ1Q7QUFDQSxVQUFNLFFBQVEsTUFBTSxLQUFLO0FBQ3pCLFNBQUssT0FBTztBQUNaLFdBQU87QUFBQSxFQUNUO0FBQUEsRUFFQSxRQUFjO0FBQ1osU0FBSyxPQUFPO0FBQUEsRUFDZDtBQUNGO0FBSU8sU0FBUyxZQUFZLFNBQWlCLFFBQVEsR0FBVztBQUM5RCxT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SyxFQUFFLFFBQVEsTUFBTSxRQUFRLElBQUksR0FBRyxNQUFNLElBQUksT0FBSyxVQUFVLEdBQUcsSUFBSSxDQUFDLENBQUMsR0FBRyxJQUFJLGFBQWEsRUFBRSxDQUFDO0FBQUEsRUFDNUcsQ0FBQztBQUVELE9BQUssT0FBTyxPQUFPLGFBQWEsT0FBTyxFQUFFLE1BQU0sTUFBTSxTQUFTLE1BQU07QUFDbEUsVUFBTSxLQUFLLE1BQU0saUJBQWlCLElBQUk7QUFDdEMsVUFBTSxFQUFFLGFBQWEsUUFBUSxJQUFJLE9BQU8sSUFBSSxTQUFTLElBQUksSUFBSSxDQUFDO0FBQzlELFVBQU0sY0FBYyxVQUFVLEdBQUcsT0FBTyxJQUFJLFFBQVEsS0FBSztBQUN6RCxRQUFJO0FBQ0YsWUFBTSxLQUFLLEtBQUssS0FBSyxlQUFlLEVBQUUsYUFBYSxNQUFNLFlBQVksQ0FBQztBQUN0RSxVQUFJLGdCQUFnQixHQUFHLElBQUk7QUFFekIsY0FBTSxLQUFLLEtBQUssS0FBSyxrQkFBa0IsRUFBRSxZQUFZLENBQUM7QUFBQSxNQUN4RDtBQUNBLGFBQU8sRUFBRSxRQUFRLEtBQUs7QUFBQSxJQUN4QixTQUFTLE9BQU87QUFDZCxXQUFLLElBQUksc0JBQXNCLFdBQVcsS0FBSyxVQUFVLEtBQUssQ0FBQyxFQUFFO0FBQ2pFLGFBQU8sRUFBRSxRQUFRLE9BQU8sUUFBUSxVQUFVLEtBQUssS0FBSyxnQkFBZ0I7QUFBQSxJQUN0RTtBQUFBLEVBQ0YsQ0FBQztBQUNIOyIsCiAgIm5hbWVzIjogWyJwYXRoIiwgInJlc29sdmUiLCAicmVzb2x2ZSIsICJoaWRkZW5Qcm9qZWN0cyIsICJwYXRoIiwgInBhdGgiLCAicGF0aCIsICJwYXRoIiwgImZzIiwgImZzIiwgInBhdGgiLCAicGF0aCIsICJmcyIsICJyZXBvUGF0aCIsICJwYXRoIiwgImRpc2NvdmVyZWQiLCAiaGlkZGVuUHJvamVjdHMiLCAicmVhZEZpbGUiLCAicGF0aCIsICJwYXRoIiwgImZzIiwgImpvaW4iLCAibG9nIiwgInJlcG9QYXRoIiwgInJlYWRGaWxlIiwgImZzIiwgImZzcCIsICJwYXRoIiwgImN1cnJlbnQiLCAic3RhdCIsICJmcyIsICJwYXRoIiwgInBhdGgiLCAiY2FzZUluc2Vuc2l0aXZlIiwgInAiLCAid2F0Y2giLCAic3Bhd24iLCAibWtkaXIiLCAid3JpdGVGaWxlIiwgInBhdGgiLCAicmVwb1BhdGgiLCAicmVwb0tleSIsICJta2RpciIsICJ3cml0ZUZpbGUiLCAicmVzb2x2ZSIsICJzcGF3biIsICJ3YXRjaCJdCn0K
