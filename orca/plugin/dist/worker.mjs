// orca/src/worker.ts
import { createHash } from "node:crypto";
import * as fs6 from "node:fs";
import * as fsp from "node:fs/promises";
import * as path8 from "node:path";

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

// src/pathTypes.ts
function normalizePath(path9) {
  return path9.replace(/\\/g, "/");
}
function asAbsolutePath(path9) {
  return normalizePath(path9);
}
function asNormalizedRepoPath(path9) {
  return normalizePath(path9);
}

// orca/src/repoData.ts
import * as path6 from "node:path";

// src/fresh-files/dataCollector.ts
import * as path4 from "path";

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
  return new Promise((resolve, reject) => {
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
      resolve(handlers.onSuccess());
    });
  });
}

// src/git/gitOperations.ts
var gitPathDecoder = new TextDecoder("utf-8");
var gitPathEncoder = new TextEncoder();
function execGitWithArgs(args, cwd, options = {}) {
  let stdout = "";
  return spawnGitSettled(args, cwd, options.timeout, {
    onStdout: (data) => {
      stdout += data.toString();
    },
    onSuccess: () => stdout,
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
  return new Promise((resolve) => {
    fs.access(filePath, fs.constants.F_OK, (err) => {
      resolve(!err);
    });
  });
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
function spawnGitLines(args, cwd, timeout, onLine) {
  let buffer = "";
  return spawnGitSettled(args, cwd, timeout, {
    onStdout: (data) => {
      buffer += data.toString();
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const line of lines) {
        onLine(line);
      }
    },
    onFinish: () => {
      if (buffer.trim()) {
        onLine(buffer);
      }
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
        brokenWorktrees.push(asAbsolutePath(path4.join(folder.path, brokenRelPath)));
      }
      for (const repoRelPath of discovered2.repos) {
        const repoFullPath = repoRelPath ? path4.join(folder.path, repoRelPath) : folder.path;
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
      const submoduleFullPath = path4.join(repoFullPath, submoduleRelPath);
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
    const repoFullPath = repoRelativePath ? path4.join(folder.path, repoRelativePath) : folder.path;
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
    const repoFullPath = repoRelativePath ? path4.join(folder.path, repoRelativePath) : folder.path;
    const wrappedOnThreshold = onThresholdCrossed ? (days, partial) => {
      const absoluteMap = /* @__PURE__ */ new Map();
      for (const [filePath, metadata] of partial) {
        absoluteMap.set(asAbsolutePath(normalizePath(path4.join(folder.path, filePath))), metadata);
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
        fullData.set(asAbsolutePath(normalizePath(path4.join(folder.path, filePath))), metadata);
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
   * Returns pending files and absolute paths that should be removed (rename sources).
   */
  static async collectPendingFiles(workspaceFolders) {
    const newFiles = /* @__PURE__ */ new Map();
    const allRemovedPaths = [];
    for (const folder of workspaceFolders) {
      for (const repoRelativePath of folder.gitRepos) {
        const repoFullPath = repoRelativePath ? path4.join(folder.path, repoRelativePath) : folder.path;
        try {
          const { files, removedPaths } = await collectPendingChanges(repoRelativePath, repoFullPath, folder.path);
          for (const [filePath, metadata] of files) {
            const absolutePath = asAbsolutePath(normalizePath(path4.join(folder.path, filePath)));
            newFiles.set(absolutePath, metadata);
          }
          for (const removedPath of removedPaths) {
            allRemovedPaths.push(asAbsolutePath(normalizePath(path4.join(folder.path, removedPath))));
          }
          log(`Collected ${plural(files.size, "pending file")} from ${folder.name}/${repoRelativePath || "root"}`);
        } catch (error) {
          log(
            `Failed to get pending changes from ${folder.name}/${repoRelativePath || "root"}: ${String(error)}`,
            "warn"
          );
        }
      }
    }
    return { files: newFiles, removedPaths: allRemovedPaths };
  }
  /**
   * Add files from a collection to target map, avoiding duplicates
   */
  static addFilesToMap(folder, files, targetMap, minDate) {
    for (const [filePath, metadata] of files) {
      if (minDate && metadata.date && metadata.date < minDate) {
        continue;
      }
      const absolutePath = asAbsolutePath(normalizePath(path4.join(folder.path, filePath)));
      if (!targetMap.has(absolutePath)) {
        targetMap.set(absolutePath, metadata);
      }
    }
  }
};

// src/git/refSyntax.ts
function parseAncestorRef(ref) {
  const m = /^(.+?)(?:~(\d*)|\^)$/.exec(ref.trim());
  if (!m) {
    return void 0;
  }
  return { base: m[1], offset: m[2] === void 0 || m[2] === "" ? 1 : Number(m[2]) };
}

// src/git/gitCommitQueries.ts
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

// src/branch-compare/branchCompareData.ts
import * as path5 from "path";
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
  const join7 = (p) => asAbsolutePath(path5.join(repoFullPath, p));
  for (const entry of committed) {
    const key = entry.pathInRepo;
    const normalizedPath = normalizePath(entry.pathInRepo);
    byPath.set(key, {
      repoFullPath,
      pathInRepo: normalizedPath,
      absolutePath: join7(entry.pathInRepo),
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
      absolutePath: join7(entry.pathInRepo),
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

// src/logL/fileHistoryData.ts
async function readFileHistory(repoRoot, relativePath) {
  const args = ["log", "--use-mailmap", "--follow", "-p", "--", relativePath];
  const raw = await execGitWithArgs(args, repoRoot, { timeout: coreSettings().gitTimeoutMs() });
  return { commits: parseGitLogL(raw), args };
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
      filePathAtCommit: thisPath !== newerPath ? thisPath : null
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
async function discoverRepos(root, name) {
  const { repos } = await DataCollector.discoverAllRepos([{ path: root, name, gitRepos: [] }]);
  return repos.filter((r) => !r.isUninitialized);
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
    const filePath = path6.posix.relative(repoRoot, absolute);
    rows.push({
      key: rowKey(repoKey(repo), filePath),
      repo: repoKey(repo),
      path: filePath,
      status: statusLetter(meta),
      pending: meta.isPending === true,
      date: meta.date?.getTime(),
      author: meta.author,
      message: meta.commitMessage,
      commit: meta.commitHash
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
      commit: f.commit?.hash
    }));
    return plainJson({ repo: key, files: rows.sort(byPendingThenDate), commits: mergeCone });
  } catch (error) {
    return { repo: key, files: [], error: errorText(error) };
  }
}
async function loadHistory(repo, filePath) {
  const { commits, args } = await readFileHistory(repo.repoFullPath, filePath);
  return plainJson({ commits: toCommitData(commits, filePath), label: path6.posix.basename(filePath), gitCommand: formatGitCommand(args) });
}

// orca/src/repoWatch.ts
import * as fs5 from "node:fs";
import * as path7 from "node:path";

// src/git/repoChangeKind.ts
function classifyRepoChange(path9, repo, caseInsensitive2) {
  const key = (p2) => caseInsensitive2 ? p2.toLowerCase() : p2;
  const p = key(path9);
  const relTo = (dir) => {
    const d = key(dir);
    return p.startsWith(d + "/") ? path9.slice(d.length + 1) : void 0;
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
    return branchFromHeadFile(fs5.readFileSync(`${gitDir}/HEAD`, "utf8"));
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
      const watcher = fs5.watch(base, { recursive: true }, (_event, file) => {
        if (!file) {
          return;
        }
        const changed = normalizePath(path7.join(base, file.toString()));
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

// orca/src/worker.ts
var discovered = /* @__PURE__ */ new Map();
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
  if (row.hostId !== null && row.hostId !== "local") {
    return { error: "This workspace is on another machine. The plugin reads repositories on this computer only." };
  }
  const root = asAbsolutePath(row.path);
  const repos = await discoverRepos(root, row.name);
  const folder = path8.posix.basename(root);
  const name = row.kind === "worktree" && row.branch ? `${folder} \xB7 ${row.branch}` : row.name;
  const workspace = { id: context.workspaceId, name, root, repos };
  discovered.set(workspace.id, workspace);
  await ensureWatch(orca, workspace, true);
  return workspace;
}
var watch2;
async function ensureWatch(orca, ws, restart) {
  if (watch2?.workspaceId === ws.id && !restart) {
    return;
  }
  watch2?.dispose();
  watch2 = await WorkspaceWatch.start(ws.id, ws.repos, (change) => {
    log(`Repos changed${change.head ? " (HEAD moved)" : ""}, telling the panel`);
    orca.panels.post("repos.changed", change);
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
function historyRequestLocation(ws, repo, filePath) {
  const id = createHash("sha256").update(`${repoKey(repo)}\0${filePath}`).digest("hex").slice(0, 12);
  const gitDir = normalizePath(repo.gitDir ?? `${repo.repoFullPath}/.git`);
  const insideGitDir = gitDir.toLowerCase().startsWith(`${ws.root.toLowerCase()}/`) && fs6.statSync(gitDir, { throwIfNoEntry: false })?.isDirectory() === true;
  const base = insideGitDir ? `${gitDir}/fresh-file-explorer` : `${normalizePath(repo.repoFullPath)}/${HIDDEN_FOLDER}`;
  const dir = `${base}/${id}`;
  return { base, dir, file: `${dir}/${path8.posix.basename(filePath)}${HISTORY_SUFFIX}`, insideGitDir };
}
async function writeHistoryRequest(ws, repo, filePath) {
  const { dir, file, insideGitDir } = historyRequestLocation(ws, repo, filePath);
  if (!insideGitDir) {
    await excludeFromGit(normalizePath(repo.commonDir ?? repo.gitDir ?? `${repo.repoFullPath}/.git`), `/${HIDDEN_FOLDER}/`);
  }
  await fsp.mkdir(dir, { recursive: true });
  await fsp.writeFile(file, `${JSON.stringify({ repo: repoKey(repo), path: filePath })}
`);
  return path8.posix.relative(ws.root, file);
}
var REQUEST_CLEANUP_MS = 2e3;
function deleteHistoryRequest(ws, repo, filePath) {
  const { base, dir } = historyRequestLocation(ws, repo, filePath);
  setTimeout(() => {
    void fsp.rm(dir, { recursive: true, force: true }).then(() => fsp.rmdir(base)).catch(() => void 0);
  }, REQUEST_CLEANUP_MS);
}
var HISTORY_SUFFIX = ".ffehistory";
var HIDDEN_FOLDER = ".fresh-file-explorer";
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
function activate(orca) {
  setLogSink((level, line) => orca.log(level === "info" ? line : `[${level}] ${line}`));
  orca.panels.handle("workspace.current", async () => {
    const ws = await focusedWorkspace(orca, true);
    if ("error" in ws) {
      return ws;
    }
    return { name: ws.name, root: ws.root, repos: ws.repos.map(repoKey) };
  });
  orca.panels.handle("history.open", async ({ repo, path: filePath }) => {
    const ws = await requireWorkspace(orca);
    const info = findRepo(ws, repo);
    try {
      const requestFile = await writeHistoryRequest(ws, info, filePath);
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
    deleteHistoryRequest(ws, info, filePath);
    return plainJson({ ...history, mode: "fileHistory", display: displayOptions(await orca.settings.get()) });
  });
  orca.panels.handle("watch.ensure", async () => {
    const ws = await focusedWorkspace(orca, false);
    return { watching: !("error" in ws) };
  });
  orca.panels.handle("compare.load", async ({ source, target }) => {
    const ws = await requireWorkspace(orca);
    const from = source?.trim() || HEAD_SOURCE;
    return { repos: await Promise.all(ws.repos.map((r) => loadCompare(r, from, target.trim() || "HEAD~10"))) };
  });
  orca.panels.handle("fresh.load", async ({ days }) => {
    const ws = await requireWorkspace(orca);
    return { repos: await Promise.all(ws.repos.map((r) => loadFresh(r, days))) };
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
//# sourceMappingURL=data:application/json;base64,ewogICJ2ZXJzaW9uIjogMywKICAic291cmNlcyI6IFsiLi4vLi4vc3JjL3dvcmtlci50cyIsICIuLi8uLi8uLi9zcmMvZXh0ZW5zaW9uL2RlbHRhVGltZXIudHMiLCAiLi4vLi4vLi4vc3JjL3V0aWxzL2xvZy50cyIsICIuLi8uLi8uLi9zcmMvcGF0aFR5cGVzLnRzIiwgIi4uLy4uL3NyYy9yZXBvRGF0YS50cyIsICIuLi8uLi8uLi9zcmMvZnJlc2gtZmlsZXMvZGF0YUNvbGxlY3Rvci50cyIsICIuLi8uLi8uLi9zcmMvZ2l0L2dpdExvZ1N0cmVhbS50cyIsICIuLi8uLi8uLi9zcmMvdHlwZXMudHMiLCAiLi4vLi4vLi4vc3JjL2NvbmZpZy9jb3JlU2V0dGluZ3MudHMiLCAiLi4vLi4vLi4vc3JjL2dpdC9naXREYXRlVXRpbHMudHMiLCAiLi4vLi4vLi4vc3JjL2ZyZXNoLWZpbGVzL2FpQ29BdXRob3IudHMiLCAiLi4vLi4vLi4vc3JjL2dpdC9naXRPcGVyYXRpb25zLnRzIiwgIi4uLy4uLy4uL3NyYy9naXQvZ2l0U3Bhd24udHMiLCAiLi4vLi4vLi4vc3JjL2dpdC9naXRQZW5kaW5nQ2hhbmdlcy50cyIsICIuLi8uLi8uLi9zcmMvZ2l0L3N0YXR1c1BvcmNlbGFpbloudHMiLCAiLi4vLi4vLi4vc3JjL2dpdC9naXRSZXBvRGlzY292ZXJ5LnRzIiwgIi4uLy4uLy4uL3NyYy91dGlscy9wbHVyYWwudHMiLCAiLi4vLi4vLi4vc3JjL2dpdC9yZWZTeW50YXgudHMiLCAiLi4vLi4vLi4vc3JjL2dpdC9naXRDb21taXRRdWVyaWVzLnRzIiwgIi4uLy4uLy4uL3NyYy9icmFuY2gtY29tcGFyZS9icmFuY2hDb21wYXJlRGF0YS50cyIsICIuLi8uLi8uLi9zcmMvYnJhbmNoLWNvbXBhcmUvY29tcGFyaXNvbkZpbGVzLnRzIiwgIi4uLy4uLy4uL3NyYy9naXQvZ2l0TG9nTFBhcnNlci50cyIsICIuLi8uLi8uLi9zcmMvbG9nTC9maWxlSGlzdG9yeURhdGEudHMiLCAiLi4vLi4vLi4vc3JjL3V0aWxzL2Zvcm1hdFV0aWxzLnRzIiwgIi4uLy4uL3NyYy9yZXBvV2F0Y2gudHMiLCAiLi4vLi4vLi4vc3JjL2dpdC9yZXBvQ2hhbmdlS2luZC50cyIsICIuLi8uLi8uLi9zcmMvZnJlc2gtZmlsZXMvdGltZVdpbmRvd1V0aWxzLnRzIiwgIi4uLy4uL3NyYy9kaXNwbGF5U2V0dGluZ3MudHMiXSwKICAibWFwcGluZ3MiOiAiO0FBSUEsU0FBUyxrQkFBa0I7QUFDM0IsWUFBWUEsU0FBUTtBQUNwQixZQUFZLFNBQVM7QUFDckIsWUFBWUMsV0FBVTs7O0FDQ2YsSUFBTSxlQUFOLE1BQW1CO0FBQUEsRUFDaEI7QUFBQTtBQUFBO0FBQUEsRUFJUixLQUFLLEtBQXFCO0FBQ3hCLFFBQUksS0FBSyxTQUFTLFFBQVc7QUFDM0IsV0FBSyxPQUFPO0FBQ1osYUFBTztBQUFBLElBQ1Q7QUFDQSxVQUFNLFFBQVEsTUFBTSxLQUFLO0FBQ3pCLFNBQUssT0FBTztBQUNaLFdBQU87QUFBQSxFQUNUO0FBQUEsRUFFQSxRQUFjO0FBQ1osU0FBSyxPQUFPO0FBQUEsRUFDZDtBQUNGO0FBSU8sU0FBUyxZQUFZLFNBQWlCLFFBQVEsR0FBVztBQUM5RCxTQUFPLElBQUksT0FBTyxLQUFLLFNBQVMsS0FBSztBQUN2Qzs7O0FDMUJBLElBQUk7QUFDSixJQUFNLFNBQVMsSUFBSSxhQUFhO0FBR3pCLFNBQVMsV0FBVyxNQUFxQjtBQUM5QyxTQUFPO0FBQ1Q7QUFHTyxTQUFTLElBQUksU0FBaUIsUUFBa0IsUUFBUSxNQUFjLEtBQUssSUFBSSxHQUFTO0FBQzdGLE1BQUksQ0FBQyxNQUFNO0FBQ1Q7QUFBQSxFQUNGO0FBQ0EsT0FBSyxPQUFPLElBQUksWUFBWSxPQUFPLEtBQUssR0FBRyxDQUFDLENBQUMsS0FBSyxPQUFPLEVBQUU7QUFDN0Q7OztBQ25CTyxTQUFTLGNBQWNDLE9BQXNCO0FBQ2xELFNBQU9BLE1BQUssUUFBUSxPQUFPLEdBQUc7QUFDaEM7QUFnQ08sU0FBUyxlQUFlQyxPQUE0QjtBQUN6RCxTQUFPLGNBQWNBLEtBQUk7QUFDM0I7QUFVTyxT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QUFPLFNBQVMsSUFBSSxJQUFJO0FBQzlCLFVBQU0sVUFBVSxNQUFNLFlBQVksTUFBTSxRQUFRO0FBQ2hELHlCQUFxQixJQUFJLE1BQU0sUUFBUTtBQUN2QyxXQUFPLFVBQVUsRUFBRSxHQUFHLFNBQVMsTUFBTSxlQUF3QixTQUFTLGVBQWUsTUFBTSxLQUFLLFNBQVMsSUFBSSxDQUFDLEVBQUUsQ0FBQztBQUFBLEVBQ25ILENBQUM7QUFFRCxPQUFLLE9BQU8sT0FBTyxnQkFBZ0IsWUFBWTtBQUM3QyxVQUFNLEtBQUssTUFBTSxpQkFBaUIsTUFBTSxLQUFLO0FBQzdDLFdBQU8sRUFBRSxVQUFVLEVBQUUsV0FBVyxJQUFJO0FBQUEsRUFDdEMsQ0FBQztBQUVELE9BQUssT0FBTyxPQUFPLGdCQUFnQixPQUFPLEVBQUUsUUFBUSxPQUFPLE1BQU07QUFDL0QsVUFBTSxLQUFLLE1BQU0saUJBQWlCLElBQUk7QUFDdEMsVUFBTSxPQUFPLFFBQVEsS0FBSyxLQUFLO0FBQy9CLFdBQU8sRUFBRSxPQUFPLE1BQU0sUUFBUSxJQUFJLEdBQUcsTUFBTSxJQUFJLE9BQUssWUFBWSxHQUFHLE1BQU0sT0FBTyxLQUFLLEtBQUssU0FBUyxDQUFDLENBQUMsRUFBRTtBQUFBLEVBQ3pHLENBQUM7QUFFRCxPQUFLLE9BQU8sT0FBTyxjQUFjLE9BQU8sRUFBRSxLQUFLLE1BQU07QUFDbkQsVUFBTSxLQUFLLE1BQU0saUJBQWlCLElBQUk7QUFDdEMsV0FBTyxFQUFFLE9BQU8sTUFBTSxRQUFRLElBQUksR0FBRyxNQUFNLElBQUksT0FBSyxVQUFVLEdBQUcsSUFBSSxDQUFDLENBQUMsRUFBRTtBQUFBLEVBQzNFLENBQUM7QUFFRCxPQUFLLE9BQU8sT0FBTyxhQUFhLE9BQU8sRUFBRSxNQUFNLE1BQU0sU0FBUyxNQUFNO0FBQ2xFLFVBQU0sS0FBSyxNQUFNLGlCQUFpQixJQUFJO0FBQ3RDLFVBQU0sY0FBYyxPQUFPLEdBQUcsSUFBSSxJQUFJLFFBQVEsS0FBSztBQUNuRCxRQUFJO0FBQ0YsWUFBTSxLQUFLLEtBQUssS0FBSyxlQUFlLEVBQUUsYUFBYSxHQUFHLElBQUksTUFBTSxZQUFZLENBQUM7QUFDN0UsYUFBTyxFQUFFLFFBQVEsS0FBSztBQUFBLElBQ3hCLFNBQVMsT0FBTztBQUNkLFdBQUssSUFBSSxzQkFBc0IsV0FBVyxLQUFLLFVBQVUsS0FBSyxDQUFDLEVBQUU7QUFDakUsYUFBTyxFQUFFLFFBQVEsT0FBTyxRQUFRLFVBQVUsS0FBSyxLQUFLLGdCQUFnQjtBQUFBLElBQ3RFO0FBQUEsRUFDRixDQUFDO0FBQ0g7IiwKICAibmFtZXMiOiBbImZzIiwgInBhdGgiLCAicGF0aCIsICJwYXRoIiwgInBhdGgiLCAicGF0aCIsICJwYXRoIiwgImZzIiwgInBhdGgiLCAiZnMiLCAiZGlzY292ZXJlZCIsICJwYXRoIiwgImZzIiwgImpvaW4iLCAiZnMiLCAicGF0aCIsICJwYXRoIiwgImNhc2VJbnNlbnNpdGl2ZSIsICJwIiwgIndhdGNoIiwgIndhdGNoIiwgImN1cnJlbnQiXQp9Cg==
