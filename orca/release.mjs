// Releases the Orca plugin: Orca's directory installs it from a commit of this repository, so a
// release commits the built plugin and lists that commit in orca-catalog.json.
//
//   node orca/release.mjs           # releases package.json's version; needs the build's inputs committed and the orca CLI on PATH
//   node orca/release.mjs check     # fails unless orca/plugin is what this commit builds and the catalog lists its version
//
// The plugin and the VS Code extension share one version, released by one vX.Y.Z tag: Orca's
// directory lists the plugin from the newest such tag. So a release takes package.json's version,
// and check fails when the plugin's differs.
//
// A release makes two commits on the current branch: "Orca plugin <version>" (the version in
// plugin-source.json and the built plugin in orca/plugin/), then "Orca catalog lists <version>"
// (orca-catalog.json pointing at the first commit, with the content hash Orca checks on install).
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const root = join(here, "..");
const BUILD = join(here, "build");
const PLUGIN = join(here, "plugin");
const SOURCE_MANIFEST = join(here, "plugin-source.json");
const CATALOG = join(root, "orca-catalog.json");
/** Lists what the build reads: these must match HEAD for the release to be the commit's build. */
const BUILD_INPUTS = ["orca", "src", "scripts", "package.json", "package-lock.json", "LICENSE", "orca-catalog.json"];
/** Holds Orca's limit on the releases one catalog entry lists. */
const MAX_RELEASES = 32;
/** Names the publisher Orca's directory gives the plugin: the GitHub owner, lowercased. */
const OWNER = "frehu";

function fail(lines) {
  console.error(lines.join("\n"));
  process.exit(1);
}

function git(args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
}

/** Runs one command line through a shell: on Windows `npm` and `orca` are .cmd files only a shell runs. */
function sh(command) {
  const done = spawnSync(command, { cwd: root, encoding: "utf8", shell: true });
  if (done.status !== 0) fail([`${command} failed:`, done.stderr || done.stdout]);
  return done.stdout;
}

function build() {
  sh("node orca/build.mjs");
}

/** Lists every file under `dir`, relative to it, with forward slashes. */
function files(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => relative(dir, join(entry.parentPath, entry.name)).replace(/\\/g, "/"))
    .sort();
}

/** Lists how orca/plugin differs from a fresh build: missing, extra or changed files. */
function pluginProblems() {
  if (!existsSync(PLUGIN)) return ["orca/plugin doesn't exist: no release was made yet"];
  const built = files(BUILD);
  const committed = files(PLUGIN);
  const problems = [];
  for (const file of built) {
    if (!committed.includes(file)) problems.push(`missing from orca/plugin: ${file}`);
    else if (!readFileSync(join(BUILD, file)).equals(readFileSync(join(PLUGIN, file)))) problems.push(`differs from the build: ${file}`);
  }
  for (const file of committed) {
    if (!built.includes(file)) problems.push(`in orca/plugin but not built: ${file}`);
  }
  return problems;
}

function sourceVersion() {
  return JSON.parse(readFileSync(SOURCE_MANIFEST, "utf8")).version;
}

/** Reads the extension's version, which the plugin shares. */
function extensionVersion() {
  return JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
}

/** Writes orca-catalog.json with HEAD's committed plugin as the newest release, keeping earlier ones. */
function writeCatalog() {
  const answer = JSON.parse(sh("orca plugin release-entry orca/plugin --json") || "{}");
  const entry = answer.result?.entry;
  if (!answer.ok || !entry) fail(["orca plugin release-entry gave no entry:", JSON.stringify(answer)]);
  if (answer.result?.note) fail([answer.result.note]);
  const manifest = JSON.parse(readFileSync(join(PLUGIN, "orca-plugin.json"), "utf8"));
  const release = { ...entry, license: manifest.license, repository: manifest.repository, homepage: manifest.homepage };
  // Orca checks each release's images against the files in the working tree, so only the newest lists them.
  const earlier = existsSync(CATALOG)
    ? JSON.parse(readFileSync(CATALOG, "utf8")).plugins[0].releases
        .filter(r => r.version !== entry.version)
        .map(({ images, ...rest }) => rest)
    : [];
  const catalog = {
    $schema: "https://raw.githubusercontent.com/stablyai/orca/main/docs/schemas/plugins/orca-catalog.v2.schema.json",
    catalogVersion: 2,
    name: "Fresh File Explorer",
    owner: OWNER,
    plugins: [{
      id: `${OWNER}.${manifest.id}`,
      source: { kind: "git", url: "https://github.com/FreHu/vscode-fresh-file-explorer.git", ref: "main", path: "orca/plugin" },
      description: manifest.description,
      categories: ["git"],
      releases: [release, ...earlier].slice(0, MAX_RELEASES),
    }],
  };
  writeFileSync(CATALOG, `${JSON.stringify(catalog, null, 2)}\n`);
}

/**
 * Lists built files Orca's community directory refuses: "executables, native modules, archives,
 * symlinks", and fonts other than WOFF/WOFF2. `orca plugin validate` doesn't check these; the
 * directory's indexer does, after the release is tagged and too late to change.
 */
function refusedFiles() {
  const refused = /\.(ttf|otf|exe|dll|so|dylib|node|wasm|zip|tar|gz|tgz|7z|rar|jar|pyc|class)$/i;
  return files(BUILD).filter(f => refused.test(f)).map(f => `${f}: Orca's directory refuses this kind of file`);
}

function check() {
  build();
  const problems = [...pluginProblems(), ...refusedFiles()];
  if (problems.length) problems.unshift("orca/plugin isn't what this commit builds; `node orca/release.mjs <version>` makes it:");
  const listed = existsSync(CATALOG) ? JSON.parse(readFileSync(CATALOG, "utf8")).plugins[0].releases[0]?.version : undefined;
  if (listed !== sourceVersion()) problems.push(`orca-catalog.json lists ${listed ?? "no release"} first, not ${sourceVersion()}`);
  if (sourceVersion() !== extensionVersion()) problems.push(`the plugin is ${sourceVersion()} but package.json is ${extensionVersion()}: they release together; run \`npm run release:orca\``);
  if (problems.length) fail(problems);
  console.log(`orca/plugin is this commit's build of ${sourceVersion()}, and the catalog lists it.`);
}

function release(version) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) fail([`not a version: ${version}`]);
  // Only what the build reads must match HEAD; an edited changelog or doc can wait.
  const dirty = git(["status", "--porcelain", "--", ...BUILD_INPUTS]);
  if (dirty) fail(["Commit or stash these first: the release commits the plugin built from HEAD.", dirty]);
  const manifest = JSON.parse(readFileSync(SOURCE_MANIFEST, "utf8"));
  manifest.version = version;
  writeFileSync(SOURCE_MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
  build();
  const refused = refusedFiles();
  if (refused.length) fail(refused);
  sh("orca plugin validate orca/build");
  rmSync(PLUGIN, { recursive: true, force: true });
  cpSync(BUILD, PLUGIN, { recursive: true });
  git(["add", "--", "orca/plugin-source.json", "orca/plugin"]);
  // An ignore rule (such as a global `dist`) would leave built files out of the commit silently.
  const tracked = new Set(git(["ls-files", "--", "orca/plugin"]).split("\n").map(f => f.replace(/^orca\/plugin\//, "")));
  const untracked = files(PLUGIN).filter(f => !tracked.has(f));
  if (untracked.length) fail(["git would leave these out of the release; un-ignore them first:", ...untracked]);
  git(["commit", "-q", "-m", `Orca plugin ${version}`]);
  writeCatalog();
  git(["add", "--", "orca-catalog.json"]);
  git(["commit", "-q", "-m", `Orca catalog lists ${version}`]);
  sh("orca plugin validate orca-catalog.json");
  console.log(`Released ${version}: ${git(["log", "--oneline", "-2"]).replace(/\n/g, ", ")}. Push main for Orca's directory to see it.`);
}

const [command] = process.argv.slice(2);
if (command === "check") check();
else if (!command) release(extensionVersion());
else if (command === extensionVersion()) release(command);
else fail([`The plugin releases with the extension, at package.json's version (${extensionVersion()}), not ${command}.`, "Bump package.json first, then run `npm run release:orca` with no version."]);
