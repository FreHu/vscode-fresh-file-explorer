// orca/src/worker.ts
import * as path10 from "node:path";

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
function normalizePath(path11) {
  return path11.replace(/\\/g, "/");
}
function asAbsolutePath(path11) {
  return normalizePath(path11);
}
function asNormalizedRepoPath(path11) {
  return normalizePath(path11);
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
  return new Promise((resolve2) => {
    fs.access(filePath, fs.constants.F_OK, (err) => {
      resolve2(!err);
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
  const join9 = (p) => asAbsolutePath(path5.join(repoFullPath, p));
  for (const entry of committed) {
    const key = entry.pathInRepo;
    const normalizedPath = normalizePath(entry.pathInRepo);
    byPath.set(key, {
      repoFullPath,
      pathInRepo: normalizedPath,
      absolutePath: join9(entry.pathInRepo),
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
      absolutePath: join9(entry.pathInRepo),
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
function classifyRepoChange(path11, repo, caseInsensitive2) {
  const key = (p2) => caseInsensitive2 ? p2.toLowerCase() : p2;
  const p = key(path11);
  const relTo = (dir) => {
    const d = key(dir);
    return p.startsWith(d + "/") ? path11.slice(d.length + 1) : void 0;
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

// orca/src/fileActions.ts
import { spawn as spawn2 } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir as mkdir2, writeFile as writeFile2 } from "node:fs/promises";
import * as path9 from "node:path";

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
  return { absolute: path9.resolve(workspaceRoot, relative), relative };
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
async function restoreFromBase(repo, base, filePath) {
  await git(repo, ["restore", `--source=${base}`, "--", filePath]);
}
async function resurrect(repo, deletingCommit, filePath) {
  const target = path9.join(repo.repoFullPath, filePath);
  if (existsSync(target)) {
    throw new Error(`${filePath} already exists.`);
  }
  const content = await git(repo, ["show", `${deletingCommit}^:${filePath}`]);
  await mkdir2(path9.dirname(target), { recursive: true });
  await writeFile2(target, content);
}
function osCommand(platform, action, absolute) {
  if (platform === "win32") {
    return action === "reveal" ? { command: "explorer.exe", args: [`/select,"${absolute}"`], verbatim: true } : { command: "explorer.exe", args: [`"${absolute}"`], verbatim: true };
  }
  if (platform === "darwin") {
    return { command: "open", args: action === "reveal" ? ["-R", absolute] : [absolute] };
  }
  return { command: "xdg-open", args: [action === "reveal" ? path9.dirname(absolute) : absolute] };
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
  const folder = path10.posix.basename(root);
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
      const requestFile = await writeRequest(ws.root, info, `${path10.posix.basename(filePath)}${HISTORY_SUFFIX}`, { repo, path: filePath }, `${repo}\0${filePath}`);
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
//# sourceMappingURL=data:application/json;base64,ewogICJ2ZXJzaW9uIjogMywKICAic291cmNlcyI6IFsiLi4vLi4vc3JjL3dvcmtlci50cyIsICIuLi8uLi8uLi9zcmMvZXh0ZW5zaW9uL2RlbHRhVGltZXIudHMiLCAiLi4vLi4vLi4vc3JjL3V0aWxzL2xvZy50cyIsICIuLi8uLi8uLi9zcmMvcGF0aFR5cGVzLnRzIiwgIi4uLy4uL3NyYy9yZXBvRGF0YS50cyIsICIuLi8uLi8uLi9zcmMvY29uZmlnL2NvcmVTZXR0aW5ncy50cyIsICIuLi8uLi8uLi9zcmMvZ2l0L2dpdE9wZXJhdGlvbnMudHMiLCAiLi4vLi4vLi4vc3JjL2dpdC9naXRTcGF3bi50cyIsICIuLi8uLi9zcmMvZGlmZi9yZXF1ZXN0LnRzIiwgIi4uLy4uLy4uL3NyYy9mcmVzaC1maWxlcy9kYXRhQ29sbGVjdG9yLnRzIiwgIi4uLy4uLy4uL3NyYy9naXQvZ2l0TG9nU3RyZWFtLnRzIiwgIi4uLy4uLy4uL3NyYy90eXBlcy50cyIsICIuLi8uLi8uLi9zcmMvZ2l0L2dpdERhdGVVdGlscy50cyIsICIuLi8uLi8uLi9zcmMvZnJlc2gtZmlsZXMvYWlDb0F1dGhvci50cyIsICIuLi8uLi8uLi9zcmMvZ2l0L2dpdFBlbmRpbmdDaGFuZ2VzLnRzIiwgIi4uLy4uLy4uL3NyYy9naXQvc3RhdHVzUG9yY2VsYWluWi50cyIsICIuLi8uLi8uLi9zcmMvZ2l0L2dpdFJlcG9EaXNjb3ZlcnkudHMiLCAiLi4vLi4vLi4vc3JjL3V0aWxzL3BsdXJhbC50cyIsICIuLi8uLi8uLi9zcmMvZ2l0L3JlZlN5bnRheC50cyIsICIuLi8uLi8uLi9zcmMvZ2l0L2dpdENvbW1pdFF1ZXJpZXMudHMiLCAiLi4vLi4vLi4vc3JjL2JyYW5jaC1jb21wYXJlL2JyYW5jaENvbXBhcmVEYXRhLnRzIiwgIi4uLy4uLy4uL3NyYy9icmFuY2gtY29tcGFyZS9jb21wYXJpc29uRmlsZXMudHMiLCAiLi4vLi4vLi4vc3JjL2dpdC9naXRMb2dMUGFyc2VyLnRzIiwgIi4uLy4uLy4uL3NyYy9sb2dML2ZpbGVIaXN0b3J5RGF0YS50cyIsICIuLi8uLi8uLi9zcmMvdXRpbHMvZm9ybWF0VXRpbHMudHMiLCAiLi4vLi4vc3JjL3JlcXVlc3RGaWxlcy50cyIsICIuLi8uLi9zcmMvcmVwb1dhdGNoLnRzIiwgIi4uLy4uLy4uL3NyYy9naXQvcmVwb0NoYW5nZUtpbmQudHMiLCAiLi4vLi4vLi4vc3JjL2ZyZXNoLWZpbGVzL3RpbWVXaW5kb3dVdGlscy50cyIsICIuLi8uLi9zcmMvZGlzcGxheVNldHRpbmdzLnRzIiwgIi4uLy4uL3NyYy9maWxlQWN0aW9ucy50cyIsICIuLi8uLi8uLi9zcmMvZ2l0L2dpdE11dGF0aW9ucy50cyIsICIuLi8uLi8uLi9zcmMvZ2l0L3JlbW90ZVVybC50cyJdLAogICJtYXBwaW5ncyI6ICI7QUFJQSxZQUFZQSxZQUFVOzs7QUNJZixJQUFNLGVBQU4sTUFBbUI7QUFBQSxFQUNoQjtBQUFBO0FBQUE7QUFBQSxFQUlSLEtBQUssS0FBcUI7QUFDeEIsUUFBSSxLQUFLLFNBQVMsUUFBVztBQUMzQixXQUFLLE9BQU87QUFDWixhQUFPO0FBQUEsSUFDVDtBQUNBLFVBQU0sUUFBUSxNQUFNLEtBQUs7QUFDekIsU0FBSyxPQUFPO0FBQ1osV0FBTztBQUFBLEVBQ1Q7QUFBQSxFQUVBLFFBQWM7QUFDWixTQUFLLE9BQU87QUFBQSxFQUNkO0FBQ0Y7QUFJTyxTQUFTLFlBQVksU0FBaUIsUUFBUSxHQUFXO0FBQzlELFNBQU8sSUFBSSxPQUFPLEtBQUssU0FBUyxLQUFLO0FBQ3ZDOzs7QUMxQkEsSUFBSTtBQUNKLElBQU0sU0FBUyxJQUFJLGFBQWE7QUFHekIsU0FBUyxXQUFXLE1BQXFCO0FBQzlDLFNBQU87QUFDVDtBQUdPLFNBQVMsSUFBSSxTQUFpQixRQUFrQixRQUFRLE1BQWMsS0FBSyxJQUFJLEdBQVM7QUFDN0YsTUFBSSxDQUFDLE1BQU07QUFDVDtBQUFBLEVBQ0Y7QUFDQSxPQUFLLE9BQU8sSUFBSSxZQUFZLE9BQU8sS0FBSyxHQUFHLENBQUMsQ0FBQyxLQUFLLE9BQU8sRUFBRTtBQUM3RDs7O0FDbkJPLFNBQVMsY0FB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SSxPQUFLLFVBQVUsR0FBRyxJQUFJLENBQUMsQ0FBQyxFQUFFO0FBQUEsRUFDM0UsQ0FBQztBQUVELE9BQUssT0FBTyxPQUFPLGFBQWEsT0FBTyxFQUFFLE1BQU0sTUFBTSxTQUFTLE1BQU07QUFDbEUsVUFBTSxLQUFLLE1BQU0saUJBQWlCLElBQUk7QUFDdEMsVUFBTSxjQUFjLE9BQU8sR0FBRyxJQUFJLElBQUksUUFBUSxLQUFLO0FBQ25ELFFBQUk7QUFDRixZQUFNLEtBQUssS0FBSyxLQUFLLGVBQWUsRUFBRSxhQUFhLEdBQUcsSUFBSSxNQUFNLFlBQVksQ0FBQztBQUM3RSxhQUFPLEVBQUUsUUFBUSxLQUFLO0FBQUEsSUFDeEIsU0FBUyxPQUFPO0FBQ2QsV0FBSyxJQUFJLHNCQUFzQixXQUFXLEtBQUssVUFBVSxLQUFLLENBQUMsRUFBRTtBQUNqRSxhQUFPLEVBQUUsUUFBUSxPQUFPLFFBQVEsVUFBVSxLQUFLLEtBQUssZ0JBQWdCO0FBQUEsSUFDdEU7QUFBQSxFQUNGLENBQUM7QUFDSDsiLAogICJuYW1lcyI6IFsicGF0aCIsICJwYXRoIiwgInBhdGgiLCAicGF0aCIsICJyZXNvbHZlIiwgInJlc29sdmUiLCAicGF0aCIsICJwYXRoIiwgImZzIiwgInBhdGgiLCAiZnMiLCAiZGlzY292ZXJlZCIsICJwYXRoIiwgImZzIiwgImpvaW4iLCAiZnMiLCAicGF0aCIsICJjdXJyZW50IiwgInN0YXQiLCAiZnMiLCAicGF0aCIsICJwYXRoIiwgImNhc2VJbnNlbnNpdGl2ZSIsICJwIiwgIndhdGNoIiwgInNwYXduIiwgIm1rZGlyIiwgIndyaXRlRmlsZSIsICJwYXRoIiwgInJlcG9LZXkiLCAibWtkaXIiLCAid3JpdGVGaWxlIiwgInJlc29sdmUiLCAic3Bhd24iLCAid2F0Y2giXQp9Cg==
