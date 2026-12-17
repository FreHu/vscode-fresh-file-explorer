// orca/src/worker.ts
import * as path9 from "node:path";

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
function normalizePath(path10) {
  return path10.replace(/\\/g, "/");
}
function asAbsolutePath(path10) {
  return normalizePath(path10);
}
function asNormalizedRepoPath(path10) {
  return normalizePath(path10);
}

// orca/src/repoData.ts
import { readFile } from "node:fs/promises";
import * as path6 from "node:path";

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

// orca/src/diff/request.ts
var WORKTREE = "WORKTREE";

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
  const join8 = (p) => asAbsolutePath(path5.join(repoFullPath, p));
  for (const entry of committed) {
    const key = entry.pathInRepo;
    const normalizedPath = normalizePath(entry.pathInRepo);
    byPath.set(key, {
      repoFullPath,
      pathInRepo: normalizedPath,
      absolutePath: join8(entry.pathInRepo),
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
      absolutePath: join8(entry.pathInRepo),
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
  return plainJson({ commits: toCommitData(commits, filePath), label: path6.posix.basename(filePath), gitCommand: formatGitCommand(args), paths });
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
    return await readFile(path6.join(repoPath, filePath), "utf8");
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
import * as path7 from "node:path";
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
  return path7.posix.relative(workspaceRoot, file);
}

// orca/src/repoWatch.ts
import * as fs6 from "node:fs";
import * as path8 from "node:path";

// src/git/repoChangeKind.ts
function classifyRepoChange(path10, repo, caseInsensitive2) {
  const key = (p2) => caseInsensitive2 ? p2.toLowerCase() : p2;
  const p = key(path10);
  const relTo = (dir) => {
    const d = key(dir);
    return p.startsWith(d + "/") ? path10.slice(d.length + 1) : void 0;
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
        const changed = normalizePath(path8.join(base, file.toString()));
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
  const folder = path9.posix.basename(root);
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
      const requestFile = await writeRequest(ws.root, info, `${path9.posix.basename(filePath)}${HISTORY_SUFFIX}`, { repo, path: filePath }, `${repo}\0${filePath}`);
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
    return plainJson({ ...history, mode: "fileHistory", display: displayOptions(await orca.settings.get()) });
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
    return plainJson({ ...diff, request, display: displayOptions(await orca.settings.get()) });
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
//# sourceMappingURL=data:application/json;base64,ewogICJ2ZXJzaW9uIjogMywKICAic291cmNlcyI6IFsiLi4vLi4vc3JjL3dvcmtlci50cyIsICIuLi8uLi8uLi9zcmMvZXh0ZW5zaW9uL2RlbHRhVGltZXIudHMiLCAiLi4vLi4vLi4vc3JjL3V0aWxzL2xvZy50cyIsICIuLi8uLi8uLi9zcmMvcGF0aFR5cGVzLnRzIiwgIi4uLy4uL3NyYy9yZXBvRGF0YS50cyIsICIuLi8uLi8uLi9zcmMvY29uZmlnL2NvcmVTZXR0aW5ncy50cyIsICIuLi8uLi8uLi9zcmMvZ2l0L2dpdE9wZXJhdGlvbnMudHMiLCAiLi4vLi4vLi4vc3JjL2dpdC9naXRTcGF3bi50cyIsICIuLi8uLi9zcmMvZGlmZi9yZXF1ZXN0LnRzIiwgIi4uLy4uLy4uL3NyYy9mcmVzaC1maWxlcy9kYXRhQ29sbGVjdG9yLnRzIiwgIi4uLy4uLy4uL3NyYy9naXQvZ2l0TG9nU3RyZWFtLnRzIiwgIi4uLy4uLy4uL3NyYy90eXBlcy50cyIsICIuLi8uLi8uLi9zcmMvZ2l0L2dpdERhdGVVdGlscy50cyIsICIuLi8uLi8uLi9zcmMvZnJlc2gtZmlsZXMvYWlDb0F1dGhvci50cyIsICIuLi8uLi8uLi9zcmMvZ2l0L2dpdFBlbmRpbmdDaGFuZ2VzLnRzIiwgIi4uLy4uLy4uL3NyYy9naXQvc3RhdHVzUG9yY2VsYWluWi50cyIsICIuLi8uLi8uLi9zcmMvZ2l0L2dpdFJlcG9EaXNjb3ZlcnkudHMiLCAiLi4vLi4vLi4vc3JjL3V0aWxzL3BsdXJhbC50cyIsICIuLi8uLi8uLi9zcmMvZ2l0L3JlZlN5bnRheC50cyIsICIuLi8uLi8uLi9zcmMvZ2l0L2dpdENvbW1pdFF1ZXJpZXMudHMiLCAiLi4vLi4vLi4vc3JjL2JyYW5jaC1jb21wYXJlL2JyYW5jaENvbXBhcmVEYXRhLnRzIiwgIi4uLy4uLy4uL3NyYy9icmFuY2gtY29tcGFyZS9jb21wYXJpc29uRmlsZXMudHMiLCAiLi4vLi4vLi4vc3JjL2dpdC9naXRMb2dMUGFyc2VyLnRzIiwgIi4uLy4uLy4uL3NyYy9sb2dML2ZpbGVIaXN0b3J5RGF0YS50cyIsICIuLi8uLi8uLi9zcmMvdXRpbHMvZm9ybWF0VXRpbHMudHMiLCAiLi4vLi4vc3JjL3JlcXVlc3RGaWxlcy50cyIsICIuLi8uLi9zcmMvcmVwb1dhdGNoLnRzIiwgIi4uLy4uLy4uL3NyYy9naXQvcmVwb0NoYW5nZUtpbmQudHMiLCAiLi4vLi4vLi4vc3JjL2ZyZXNoLWZpbGVzL3RpbWVXaW5kb3dVdGlscy50cyIsICIuLi8uLi9zcmMvZGlzcGxheVNldHRpbmdzLnRzIl0sCiAgIm1hcHBpbmdzIjogIjtBQUlBLFlBQVlBLFdBQVU7OztBQ0lmLElBQU0sZUFBTixNQUFtQjtBQUFBLEVBQ2hCO0FBQUE7QUFBQTtBQUFBLEVBSVIsS0FBSyxLQUFxQjtBQUN4QixRQUFJLEtBQUssU0FBUyxRQUFXO0FBQzNCLFdBQUssT0FBTztBQUNaLGFBQU87QUFBQSxJQUNUO0FBQ0EsVUFBTSxRQUFRLE1BQU0sS0FBSztBQUN6QixTQUFLLE9BQU87QUFDWixXQUFPO0FBQUEsRUFDVDtBQUFBLEVBRUEsUUFBYztBQUNaLFNBQUssT0FBTztBQUFBLEVBQ2Q7QUFDRjtBQUlPLFNBQVMsWUFBWSxTQUFpQixRQUFRLEdBQVc7QUFDOUQsU0FBTyxJQUFJLE9BQU8sS0FBSyxTQUFTLEtBQUs7QUFDdkM7OztBQzFCQSxJQUFJO0FBQ0osSUFBTSxTQUFTLElBQUksYUFBYTtBQUd6QixTQUFTLFdBQVcsTUFBcUI7QUFDOUMsU0FBTztBQUNUO0FBR08sU0FBUyxJQUFJLFNBQWlCLFFBQWtCLFFBQVEsTUFBYyxLQUFLLElBQUksR0FBUztBQUM3RixNQUFJLENBQUMsTUFBTTtBQUNUO0FBQUEsRUFDRjtBQUNBLE9BQUssT0FBTyxJQUFJLFlBQVksT0FBTyxLQUFLLEdBQUcsQ0FBQyxDQUFDLEtBQUssT0FBTyxFQUFFO0FBQzdEOzs7QUNuQk8sU0FBUyxjQUFjQyxRQUFzQjtBQUNsRCxTQUFPQSxPQUFLLFFBQVEsT0FBTyxHQUFHO0FBQ2hDO0FBZ0NPLFNBQVMsZUFBZUMsUUFBNEI7QUFDekQsU0FBTyxjQUFjQSxNQUFJO0FBQzNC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QUFNO0FBQy9ELFVBQU0sS0FBSyxNQUFNLGlCQUFpQixJQUFJO0FBQ3RDLFVBQU0sT0FBTyxRQUFRLEtBQUssS0FBSztBQUMvQixXQUFPLEVBQUUsT0FBTyxNQUFNLFFBQVEsSUFBSSxHQUFHLE1BQU0sSUFBSSxPQUFLLFlBQVksR0FBRyxNQUFNLE9BQU8sS0FBSyxLQUFLLFNBQVMsQ0FBQyxDQUFDLEVBQUU7QUFBQSxFQUN6RyxDQUFDO0FBRUQsT0FBSyxPQUFPLE9BQU8sY0FBYyxPQUFPLEVBQUUsS0FBSyxNQUFNO0FBQ25ELFVBQU0sS0FBSyxNQUFNLGlCQUFpQixJQUFJO0FBQ3RDLFdBQU8sRUFBRSxPQUFPLE1BQU0sUUFBUSxJQUFJLEdBQUcsTUFBTSxJQUFJLE9BQUssVUFBVSxHQUFHLElBQUksQ0FBQyxDQUFDLEVBQUU7QUFBQSxFQUMzRSxDQUFDO0FBRUQsT0FBSyxPQUFPLE9BQU8sYUFBYSxPQUFPLEVBQUUsTUFBTSxNQUFNLFNBQVMsTUFBTTtBQUNsRSxVQUFNLEtBQUssTUFBTSxpQkFBaUIsSUFBSTtBQUN0QyxVQUFNLGNBQWMsT0FBTyxHQUFHLElBQUksSUFBSSxRQUFRLEtBQUs7QUFDbkQsUUFBSTtBQUNGLFlBQU0sS0FBSyxLQUFLLEtBQUssZUFBZSxFQUFFLGFBQWEsR0FBRyxJQUFJLE1BQU0sWUFBWSxDQUFDO0FBQzdFLGFBQU8sRUFBRSxRQUFRLEtBQUs7QUFBQSxJQUN4QixTQUFTLE9BQU87QUFDZCxXQUFLLElBQUksc0JBQXNCLFdBQVcsS0FBSyxVQUFVLEtBQUssQ0FBQyxFQUFFO0FBQ2pFLGFBQU8sRUFBRSxRQUFRLE9BQU8sUUFBUSxVQUFVLEtBQUssS0FBSyxnQkFBZ0I7QUFBQSxJQUN0RTtBQUFBLEVBQ0YsQ0FBQztBQUNIOyIsCiAgIm5hbWVzIjogWyJwYXRoIiwgInBhdGgiLCAicGF0aCIsICJwYXRoIiwgInBhdGgiLCAicGF0aCIsICJmcyIsICJwYXRoIiwgImZzIiwgImRpc2NvdmVyZWQiLCAicGF0aCIsICJmcyIsICJqb2luIiwgImZzIiwgInBhdGgiLCAiY3VycmVudCIsICJzdGF0IiwgImZzIiwgInBhdGgiLCAicGF0aCIsICJjYXNlSW5zZW5zaXRpdmUiLCAicCIsICJ3YXRjaCIsICJ3YXRjaCJdCn0K
