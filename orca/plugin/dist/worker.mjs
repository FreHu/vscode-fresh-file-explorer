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
async function findBotRepos(workspaces) {
  const found = await Promise.all(workspaces.map(async (row) => {
    const root = asAbsolutePath(row.path);
    try {
      const { repos } = await DataCollector.discoverAllRepos([{ path: root, name: row.name, gitRepos: [] }]);
      return repos.filter((r) => !r.isUninitialized).map((repo) => ({ repo, workspaceId: row.id, root }));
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
  return repo.home?.name ?? normalizePath(repo.repoRelPath);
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
    return await readFile2(path7.join(repoPath, filePath), "utf8");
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
  const insideGitDir = gitDir.toLowerCase().startsWith(`${workspaceRoot.toLowerCase()}/`) && fs5.statSync(gitDir, { throwIfNoEntry: false })?.isDirectory() === true;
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
  const { repos, error, bot } = isBotHome(row) ? await chosenProjects(workspaces, await hiddenProjects(orca), root) : await findWorkspaceRepos(root, row.name);
  if (error) {
    watch2?.dispose();
    watch2 = void 0;
    return { error, name };
  }
  const workspace = { id: context.workspaceId, name, root, repos, ...bot ? { bot } : {} };
  discovered.set(workspace.id, workspace);
  await ensureWatch(orca, workspace, true);
  return workspace;
}
async function chosenProjects(rows, hidden, home) {
  const chosen = await readBotProjects(home);
  const names = chosen === "all" ? chosen : projectChoices(rows, hidden).filter((p) => chosen.includes(p.id)).map((p) => p.name);
  return { repos: await findBotRepos(botWorkspaces(rows, hidden, chosen)), bot: { projects: names } };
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
    return plainJson({ name: ws.name, branch, base: await workspaceBase(ws, branch), root: ws.root, repos: ws.repos.map(repoKey), bot: ws.bot });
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
//# sourceMappingURL=data:application/json;base64,ewogICJ2ZXJzaW9uIjogMywKICAic291cmNlcyI6IFsiLi4vLi4vc3JjL3dvcmtlci50cyIsICIuLi8uLi8uLi9zcmMvZXh0ZW5zaW9uL2RlbHRhVGltZXIudHMiLCAiLi4vLi4vLi4vc3JjL3V0aWxzL2xvZy50cyIsICIuLi8uLi9zcmMvcGFnaW5nLnRzIiwgIi4uLy4uL3NyYy93aXJlLnRzIiwgIi4uLy4uLy4uL3NyYy9jb25maWcvY29yZVNldHRpbmdzLnRzIiwgIi4uLy4uLy4uL3NyYy9naXQvZ2l0T3BlcmF0aW9ucy50cyIsICIuLi8uLi8uLi9zcmMvZ2l0L2dpdFNwYXduLnRzIiwgIi4uLy4uLy4uL3NyYy9naXQvcmVmU3ludGF4LnRzIiwgIi4uLy4uLy4uL3NyYy9naXQvZ2l0Q29tbWl0UXVlcmllcy50cyIsICIuLi8uLi9zcmMvYm90UmVwb3MudHMiLCAiLi4vLi4vc3JjL3dvcmtzcGFjZUxpc3QudHMiLCAiLi4vLi4vLi4vc3JjL2ZyZXNoLWZpbGVzL2RhdGFDb2xsZWN0b3IudHMiLCAiLi4vLi4vLi4vc3JjL3BhdGhUeXBlcy50cyIsICIuLi8uLi8uLi9zcmMvZ2l0L2dpdExvZ1N0cmVhbS50cyIsICIuLi8uLi8uLi9zcmMvdHlwZXMudHMiLCAiLi4vLi4vLi4vc3JjL2dpdC9naXREYXRlVXRpbHMudHMiLCAiLi4vLi4vLi4vc3JjL2ZyZXNoLWZpbGVzL2FpQ29BdXRob3IudHMiLCAiLi4vLi4vLi4vc3JjL2dpdC9naXRQZW5kaW5nQ2hhbmdlcy50cyIsICIuLi8uLi8uLi9zcmMvZ2l0L3N0YXR1c1BvcmNlbGFpbloudHMiLCAiLi4vLi4vLi4vc3JjL2dpdC9naXRSZXBvRGlzY292ZXJ5LnRzIiwgIi4uLy4uLy4uL3NyYy91dGlscy9wbHVyYWwudHMiLCAiLi4vLi4vLi4vc3JjL3V0aWxzL3dvcmtzcGFjZVJlcG9zLnRzIiwgIi4uLy4uL3NyYy9yZXBvRGF0YS50cyIsICIuLi8uLi9zcmMvZGlmZi9yZXF1ZXN0LnRzIiwgIi4uLy4uLy4uL3NyYy9mcmVzaC1maWxlcy9jb21taXRUb3VjaGVzLnRzIiwgIi4uLy4uLy4uL3NyYy9icmFuY2gtY29tcGFyZS9icmFuY2hDb21wYXJlRGF0YS50cyIsICIuLi8uLi8uLi9zcmMvYnJhbmNoLWNvbXBhcmUvY29tcGFyaXNvbkZpbGVzLnRzIiwgIi4uLy4uLy4uL3NyYy9naXQvZ2l0TG9nTFBhcnNlci50cyIsICIuLi8uLi8uLi9zcmMvZ2l0L25lYXJlc3RUYWcudHMiLCAiLi4vLi4vLi4vc3JjL2xvZ0wvZmlsZUhpc3RvcnlEYXRhLnRzIiwgIi4uLy4uLy4uL3NyYy91dGlscy9mb3JtYXRVdGlscy50cyIsICIuLi8uLi9zcmMvcmVxdWVzdEZpbGVzLnRzIiwgIi4uLy4uL3NyYy9yZXBvV2F0Y2gudHMiLCAiLi4vLi4vLi4vc3JjL2dpdC9yZXBvQ2hhbmdlS2luZC50cyIsICIuLi8uLi8uLi9zcmMvZnJlc2gtZmlsZXMvdGltZVdpbmRvd1V0aWxzLnRzIiwgIi4uLy4uL3NyYy9kaXNwbGF5U2V0dGluZ3MudHMiLCAiLi4vLi4vc3JjL2ZpbGVBY3Rpb25zLnRzIiwgIi4uLy4uLy4uL3NyYy9naXQvZ2l0TXV0YXRpb25zLnRzIiwgIi4uLy4uLy4uL3NyYy9naXQvcmVtb3RlVXJsLnRzIl0sCiAgIm1hcHBpbmdzIjogIjtBQUlBLFlBQVlBLFlBQVU7OztBQ0lmLElBQU0sZUFBTixNQUFtQjtBQUFBLEVBQ2hCO0FBQUE7QUFBQTtBQUFBLEVBSVIsS0FBSyxLQUFxQjtBQUN4QixRQUFJLEtBQUssU0FBUyxRQUFXO0FBQzNCLFdBQUssT0FBTztBQUNaLGFBQU87QUFBQSxJQUNUO0FBQ0EsVUFBTSxRQUFRLE1BQU0sS0FBSztBQUN6QixTQUFLLE9BQU87QUFDWixXQUFPO0FBQUEsRUFDVDtBQUFBLEVBRUEsUUFBYztBQUNaLFNBQUssT0FBTztBQUFBLEVBQ2Q7QUFDRjtBQUlPLFNBQVMsWUFBWSxTQUFpQixRQUFRLEdBQVc7QUFDOUQsU0FBTyxJQUFJLE9BQU8sS0FBSyxTQUFTLEtBQUs7QUFDdkM7OztBQzFCQSxJQUFJO0FBQ0osSUFBTSxTQUFTLElBQUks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QUFTLE9BQU87QUFDZCxXQUFLLElBQUksc0JBQXNCLFdBQVcsS0FBSyxVQUFVLEtBQUssQ0FBQyxFQUFFO0FBQ2pFLGFBQU8sRUFBRSxRQUFRLE9BQU8sUUFBUSxVQUFVLEtBQUssS0FBSyxnQkFBZ0I7QUFBQSxJQUN0RTtBQUFBLEVBQ0YsQ0FBQztBQUNIOyIsCiAgIm5hbWVzIjogWyJwYXRoIiwgInJlc29sdmUiLCAicmVzb2x2ZSIsICJoaWRkZW5Qcm9qZWN0cyIsICJwYXRoIiwgInBhdGgiLCAicGF0aCIsICJwYXRoIiwgImZzIiwgInBhdGgiLCAiZnMiLCAicGF0aCIsICJkaXNjb3ZlcmVkIiwgImhpZGRlblByb2plY3RzIiwgInJlYWRGaWxlIiwgInBhdGgiLCAicGF0aCIsICJmcyIsICJqb2luIiwgImxvZyIsICJyZWFkRmlsZSIsICJmcyIsICJmc3AiLCAicGF0aCIsICJjdXJyZW50IiwgInN0YXQiLCAiZnMiLCAicGF0aCIsICJwYXRoIiwgImNhc2VJbnNlbnNpdGl2ZSIsICJwIiwgIndhdGNoIiwgInNwYXduIiwgIm1rZGlyIiwgIndyaXRlRmlsZSIsICJwYXRoIiwgInJlcG9LZXkiLCAibWtkaXIiLCAid3JpdGVGaWxlIiwgInJlc29sdmUiLCAic3Bhd24iLCAid2F0Y2giXQp9Cg==
