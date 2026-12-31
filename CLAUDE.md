# Fresh File Explorer - Agent Maintenance Guide

## Approach to Problems

**Optimize for end-of-conversation satisfaction over next-reply satisfaction** Drop pleasantries. Initial pushback is better than starting the wrong way and going in circles. NEVER brush over concerns you spot, even if unrelated to the issue at hand. You MUST list any additional findings with your next reply.

**Iteration is fast.** Before diving into long reasoning chains or vscode sources: make a quick attempt to produce better diagnostics and ask the developer to run it. They will report back within the same conversation. This is almost always faster than trying to reason from first principles about VS Code internals.

**When something is unclear or behaving unexpectedly:**
1. Run the git commands the extension runs, inside the repo used to reproduce the problem. Don't assume their output. A wrong assumption is often the problem.
2. Add targeted logging and ask the developer to reproduce and share the output
3. If nothing is working as expected, look at the relevant VS Code source (cloned for you in `../vscode`)

**Read logs from disk, don't ask for a paste.** VS Code writes every window's output channels to `%APPDATA%\Code\logs\<session>\window<N>\exthost\`. The F5 Extension Development Host shares the main instance's user data, so it is just another `window<N>`. Ours is `frehu.fresh-file-explorer\Fresh File Explorer.log`; VS Code's git extension is `vscode.git\Git.log` in the same window folder (trace-level only once Git's log level is set to Trace). The installed copy of the extension logs under the same name in other windows, so take the newest: `ls -t "$APPDATA"/Code/logs/*/window*/exthost/frehu.fresh-file-explorer/*.log | head -1`.

**Unit-testable logic:** Create pure functions. A large part of the functionality relies on hard-to-automate scenarios - specific workspace setups or git history being a certain way. Make sure it at least operates on testable inputs and outputs.

## Non-Obvious Architecture

### Refresh Hierarchy — Use the Cheapest One That's Correct

From cheapest to most expensive:

1. **`refreshTreeOnly()`** — Re-renders from cached data. No git. Use for filter/display changes.
2. **`refreshPending(targetRepoPaths?)`** — Re-runs `git status` only, rebuilds from cached historical baseline. Use when working tree changes (file save, stage, discard). Supports targeting specific repos.
3. **`refresh({ targetRepoPaths? })`** — Re-runs git log for affected repos. Skips repo discovery. Supports `preserveHistoricalCache: true` (e.g. time window switch) and `targetRepoPaths` to scope to specific repos.
4. **`hardRefresh()`** — Clears everything including repo discovery. Only needed when the repo list may have changed (startup, refresh button).

**Historical data is cached across the max configured time window.** Switching time windows almost never requires a git call — `setTimeWindow()` checks whether the in-flight or cached data already covers the new window and falls back to `refreshTreeOnly()` if so. The incremental load fires threshold callbacks so smaller windows get data first.

### Manual Scan — Dormancy Is a Gate, Not a Mode Switch

`freshFileExplorer.freshFileLoading: "manual"` makes the fresh-files scan wait for
an explicit Refresh (an enum, not a boolean, so a future fully-manual mode needs no
settings migration). It's one predicate (`isScanDormant`) checked at two chokepoints
— `kickOffLoad()` and `refreshPending()`, both in `LoadOrchestrator` — not at every
call site. Add new automatic refresh triggers *above* those chokepoints and they're
covered for free.

Two rules keep it from breaking neighbouring features:

- **Repo discovery still runs while dormant.** `ensureReposDiscovered()` runs Phase 1
  of the load on its own (deduplicated against a concurrent full load in `RepoDiscovery`) and
  fires `onReposReady` without touching git log. Branch compare, auto-follow and the
  blame heatmap all resolve repos through it, so none of them go dark. It's called
  from activation, not just from the first tree render — the view may be hidden.
- **Explicit consumers arm; ambient ones stay gated.** Anything the user directly
  asked for — quick pick, Code Telescope finder, fresh-files search, the stonks panel,
  the heatmap toggle, filter-by-author/commit — routes through `ensureDataLoaded()`,
  which calls `armScan()`. Silently returning empty would look like a bug. Arming is
  sticky for the session.

  The test is who initiated the *call*. VS Code polls decoration providers for every
  visible file right after activation, so they must never arm: the file heatmap's
  provider checks `isScanDormant` and bails, while `handleToggleHeatmap` (a click)
  arms. Display-only commands (time window, grouping, sort order) don't arm either.

`dataLoaded` stays false while dormant, so `enterDormant()` clears
`ContextKeys.LOADING` explicitly — `package.json` `when` clauses depend on it.

**Cancellation:** `RefreshEpochGuard` (`refreshEpochGuard.ts`). `refresh()`, `hardRefresh()` and `cancelInFlight()` call `bump()`; the load path holds a `RefreshToken` and calls `assertLive()` at each async boundary, which throws `RefreshCancelledError` once a newer load started. Keep that check when adding async work to the load path.

### Live updates — the git extension's events, plus our own watchers

Commits, checkouts and pending changes reach Fresh Files, Branch Compare and the heatmap's baseline flip through the git extension's per-repo `state.onDidChange`. It only fires for repos the extension has *open*, and it doesn't open linked worktrees unless `git.detectWorktrees` is on (off by default), repos below `git.repositoryScanMaxDepth`, or anything with auto-detection off. Two watchers of ours cover that:

- [`WorktreeWatcher`](src/git/worktreeWatcher.ts) watches `<common>/worktrees/` for every discovered common dir and calls `scheduleRediscovery` when a worktree inside the workspace appears or a known one goes away.
- [`UnopenedRepoWatcher`](src/git/unopenedRepoWatcher.ts) watches the repos the git extension doesn't have open (HEAD, index, current branch ref, working tree) and hands a repo back once the extension opens it. Each repo has exactly one event source; don't add a second for repos the extension already reports.

Don't call the git API's `openRepository` to fill the gap: it reopens repos the user closed and overrides `git.detectWorktrees`.

## `files.exclude` is Per-Node, Not Global

The tree honors VS Code's `files.exclude` (`freshFileExplorer.respectFilesExclude`, default on). The non-obvious part: a glob is evaluated **relative to the workspace folder of the node it's rendered under**, so the *same* absolute file can be hidden under one root and shown under another. The motivating case (issue #3): a repo root added alongside its own `backend/` subfolder, with the root excluding `backend` — `backend/app.js` must vanish under the root node yet remain under the backend node. A single global "display map" cannot express this; don't try to filter `_freshFiles` once and reuse it everywhere.

- Pure glob matching: [filesExcludeMatcher.ts](src/fresh-files/filesExcludeMatcher.ts) — a faithful port of VS Code's own `vs/base/common/glob.ts` engine (not minimatch). A bare `backend` matches the path *and its ancestor prefixes* (mirrors the Explorer pruning the `backend` dir node); bare patterns stay root-anchored.
- Per-node application: [FilesExcludeFilter](src/fresh-files/filesExcludeFilter.ts). `isExcludedUnder(path, folder)` is the per-node check used by `buildTree`/`buildFlatList`/`buildRepoRootItems`. `isExcludedByOwner` / `filterByOwner` handle the flat lenses (group-by-author/commit, search) that have no node context.
- Both are pure/unit-tested; `FilesExcludeFilter` also holds the compiled-glob cache, which the provider invalidates on config change. `when`-clause (sibling) excludes are unsupported.
- `!`-prefixed keys are exceptions (VS Code 1.145+): they re-include a path and everything under it, whatever the key order. Only the matching half of upstream's `parseExcludeExpression` is ported. Folders here come from the files that survive the filter, so the tree-walk half isn't needed.

## File nesting

Every grouping but Flat List nests files as the Explorer does (per folder within a group), from its `explorer.fileNesting` settings (`freshFileExplorer.respectFileNesting`, default on). [fileNesting.ts](src/fresh-files/fileNesting.ts) matches (pure, no `vscode`: the Orca panel uses it too, with patterns from its own `nestFiles` and `nestingPatterns` settings); [explorerFileNesting.ts](src/fresh-files/explorerFileNesting.ts) is the one instance both views share.

- A file goes under one parent only, unlike in the Explorer: row ids are paths, and a repeated id breaks the tree.
- A row with nested files has its own id (`#nest`), because `collapsibleState` is sticky (see below). To reveal a file, go through `revealFileInTree`, which finds the rendered row: a plain `FreshFileItem.forFile` has the wrong id, and in a grouped view the wrong parent (rows there carry `parentRow`).
- An expandable file row needs `ThemeIcon.File`, or VS Code draws it as a folder.
- Branch Compare sets `manageCheckboxStateManually`. VS Code's cascade would mark a file reviewed because its nested files are.

## Commit grouping lists changes, not files

Every other view has one row per file. Grouped by Commit Hash, a file is under every commit that changed it, so nothing there may be keyed by path alone.

- Fresh Files: `FileMetadata.earlier` holds a file's older commits, and [commitTouches.ts](src/fresh-files/commitTouches.ts) spreads them per commit within the time window.
- Branch Compare: `commitFiles` comes from `git log`, not the diff, so it also has files added and deleted again. Its rows are `ChangedFile`s with a `touch` (the commit, or `pending`).
- A row with `superseded` isn't the file's newest change: its status says nothing about the file now. Never offer Restore on one.
- Review marks are per file or per change ([reviewedMarks.ts](src/branch-compare/reviewedMarks.ts)).
- Orca: `commitRows` holds every row of the grouping, pending ones included. Never take those from `files`: their lines differ. The panel draws only the rows on screen (`rowsInView`), so don't look a row up in the DOM: it may not be there.

## Path Handling

- Git uses forward slashes; Windows uses backslashes. We try to stick to normalized paths `/`.
- Use and define branded types for different path variants
- `asAbsolutePath()` calls `normalizePath()` internally

## Git Command Execution

Always use **`execGitWithArgs(args[], cwd)`** — uses `spawn()` with an argument array, no injection risk. For large outputs, stream instead of buffering: `spawnGitLines` in `src/git/gitLogStream.ts` calls you once per line, and `streamGitLogNameStatus` and diff search's `streamGitDiffOutput` build on it. Decode stdout with a streaming `TextDecoder`, never `chunk.toString()`: a chunk can end in the middle of a UTF-8 character.

All of those sit on one primitive, **`spawnGitSettled`** in `src/git/gitSpawn.ts` — the only place that starts a git process. A `no-restricted-syntax` rule flags any call taking the literal `"git"` as its first argument (spawn, execFile, a promisified alias) outside it. Failures reject with **`GitError`** (stderr, exit code, timeout naming `freshFileExplorer.gitTimeout`); in new code read it as `error instanceof Error ? error.message : String(error)`, never `catch (e: any)` with `e.message`.

A full hash is 40 digits in a SHA-1 repo and 64 in a SHA-256 one: match it with `FULL_HASH` (`src/git/commitHash.ts`), never a fixed length. `GIT_DEFAULT_HASH=sha256 npm run test:unit` runs the unit tests on SHA-256 repos, as CI does.

### Line counts

Never add `--numstat` to a `git log` over a time window: git diffs every file's contents to count lines, many times the cost of `--name-status`. [lineCounts.ts](src/git/lineCounts.ts) counts per commit, once, and only for commits whose rows show (`LazyLineCounts` in the extension, `commit.lines` in Orca). A folder or group sum shows only once every file in it is counted. Wrap every `treeView.reveal` in `holdRedraws`: a reveal builds rows, their counts redraw the tree, and VS Code drops a reveal when the whole tree redraws under it.

## Webview Message Protocol

The host↔webview boundary is a `postMessage` contract typed by discriminated
unions in `src/webview/messages.ts` (compiled by both tsconfigs). Every host
panel sends through a typed `_post(msg: XToWebview)` wrapper and types its
inbound handler as `XFromWebview`; webview scripts mirror this. **Never** call
`webview.postMessage({...})` with a bare object literal — it re-opens the `any`
hole and field drift ships green. See [docs/webview-message-protocol.md](docs/webview-message-protocol.md)
for the per-panel command tables and the enforcement rationale.

## Context Menus

Adding or changing a context menu item requires **both**:
1. The `menus` entry in `package.json` (with a `when` clause matching `contextValue`)
2. The correct `contextValue` set on the tree item (`FreshFileItem` and the other item classes)

Missing either side will silently not work. Valid context values can be found in `treeItemConstants.ts`, `BranchCompareContextValues` and `DiffSearchContextValues`. `packageJsonDrift.unit.test.ts` now catches a `when` clause naming a context value nothing produces; the reverse is still silent.

Tree-row menus see only `view` and `viewItem`, never the file's extension (`resourceExtname` works only in the Explorer and on tabs). A row menu entry for some file types only would need a mark in the row's context value, and every other `viewItem` test on file rows would have to allow it. Prefer a command that takes every file and decides inside, as Copy Contents does.

## Tree View — `collapsibleState` is sticky

VS Code's `TreeView` locks in a tree item's `collapsibleState` on the **first render** it sees for a given `id`. Subsequent refreshes that return an item with the same `id` but a different state are silently ignored — the item keeps whatever state it had on first appearance.

This bites async-loaded trees: if an item is rendered as `Collapsed` (or worse, `None`) while data is loading, then "fixed" to `Expanded` after data arrives, the tree stays collapsed forever — until a manual refresh that happens to skip the loading phase.

**Rule:** the *first* time an item id appears, its `collapsibleState` must already match what you eventually want. Avoid rendering placeholder loading states with the same id as the loaded version. Either:
- Render the loading state with the same `collapsibleState` you'd use post-load (e.g. expand the repo even while empty/loading — children populate later)
- Use a different `id` for loading vs loaded variants
- Suppress the placeholder entirely until data is ready

Examples in this codebase:
- [`FreshFileItem.forRepository`](src/fresh-files/freshFileTreeItems.ts) honors the `expanded` arg even when `isLoading` / `isLoadingHistorical` — without this, `autoExpandDepth` only "took effect" on manual refresh.
- [`RepoSectionItem`](src/branch-compare/branchCompareTreeItems.ts) never uses `None` — sections always render at least a "Loading…" / "No changes" message child, so the state is always meaningful.

The same lock is a tool: to re-apply a default state (Branch Compare's *Collapse All*, the pinned outline's expand-depth setting), re-issue the items under new ids.

## Keybindings

When a command is triggered via keybinding, `item` and `selectedItems` arguments are **undefined** — VS Code does not pass tree item context. Commands must fall back to `treeView.selection` to get the selected items. Pass the relevant `TreeView` references into the handler (see `handleDeleteFile`, `handleCopyFile`, `handleCompareSelected` for examples). For commands bound in multiple views (e.g. fresh files + pinned items), pass all tree views and use the first one with a non-empty selection — this gives you the focused view's selection, not a cross-view merge.

## Configuration

- All settings access goes through [ConfigService](src/config/configService.ts). Never read `vscode.workspace.getConfiguration` directly elsewhere — a `no-restricted-syntax` ESLint rule enforces this (configService.ts and tests excepted).
- The git and data core (`src/git/`, `branchCompareData.ts`, `dataCollector.ts` and what they import) also runs in the Orca plugin's worker, so it must not import `vscode`, directly or through another module. It reads its few settings from [coreSettings](src/config/coreSettings.ts), which `activate()` fills from ConfigService, and logs through `src/utils/log.ts`. A core module that needs a new setting adds it to `CoreSettings`, not a `ConfigService` import.

### `ConfigService` reads — keep scoped reads out of hot loops

`getConfiguration()` builds a fresh configuration snapshot each time. A single call is cheap; **thousands are not**.

`ConfigService` mitigates this centrally: it caches the default-scope `getConfiguration()` snapshot (`ConfigService.cfg()`) and rebuilds it only on `onDidChangeConfiguration`, so `getX()` reads are now plain lookups and consumers do **not** need their own per-value caches. Section/resource-scoped reads (`getConfiguration("files", uri)`) bypass the cache and are still relatively costly — keep those out of per-file loops. Never add a second caching layer on top of `ConfigService`.

- A new setting needs a `ConfigKeys` entry (`configKeyConstants.ts`) and must be classified as none / treeOnly / pending / hard in the exhaustive record of `configRefreshAction.ts`, or it won't compile.

## Commands

- `commandConstants.ts` - contains available command names
- tests enforce that commands in `package.json` are present in the constants and vice-versa
- command registration goes in `extension.ts`, implementation elsewhere 
- the same test file (`packageJsonDrift.unit.test.ts`) also checks settings ↔ `ConfigKeys`, context keys in `when` clauses, context values, submenus and keybindings.
- Commands that need a tree item or arguments built in code get `"when": "false"` in `menus.commandPalette`.

## Build guards

- `npm run pretest` runs compile, lint and `scripts/sizeRatchet.mjs`, which fails when the largest files grow past their line budget. Split a file rather than raising its budget.
- `npm run lint` also runs jscpd (`scripts/jscpd.mjs`, config in `.jscpd.json`) over `src/`, `orca/` and `scripts/`. It fails on a copied block that `.jscpd-baseline.json` doesn't list: move the copy into one shared function, don't list it. After removing a listed clone, shrink the baseline with `npx jscpd --update-baseline`.
- `.githooks/pre-push` (enabled by `npm install`'s `prepare` script) runs compile, lint, the size ratchet and `npm run test:unit` before anything reaches GitHub; pushing a `v*` tag also runs `node orca/release.mjs check` (see the Orca plugin section). Tests named `*.unit.test.ts` run there under plain mocha; any other `*.test.ts` runs only in the extension host (`test:host`), so name a test `.unit` when it doesn't load `vscode`.
- `@typescript-eslint/no-floating-promises` is an error: fire-and-forget calls need an explicit `void`.
- `@typescript-eslint/switch-exhaustiveness-check` is an error: a switch over a union must cover every member (a `default` doesn't count). It sees only `switch`, so dispatch host↔webview messages with `switch (msg.command)`, never an `if` chain (docs/webview-message-protocol.md).
- The extension ships as one esbuild bundle, `dist/extension.js` (`scripts/buildExtension.mjs`; `main` points there). `npm run compile` builds it along with tsc's `out/`, which the tests import; `out/` isn't packaged. Don't rely on `__dirname`: inside the bundle it is `dist/`, not `out/<folder>/`. Take `context.extensionUri` from `activate()`.

## Conventions

- An unused positional parameter that must keep its slot (e.g. `selectedItems` in `(item, selectedItems, provider)` command handlers) gets a `_` prefix; `noUnusedParameters` is on. Delete unused *trailing* parameters instead.
- Counted words go through `plural(n, "file")` (`src/utils/plural.ts`, webview-safe), not `file(s)` or an `n === 1` ternary.
- No file-header boilerplate ("Pure, vscode-free: tested against …"). A file-level note earns its place only for a constraint someone would otherwise break, e.g. "bundled into the settings webview" (no `vscode` import there).

## Orca plugin

`orca/` is a second host for the same core: an [Orca](https://github.com/stablyai/orca) plugin with an HTML panel in Svelte (`orca/src/panel/`) and a Node worker (`orca/src/worker.ts`) bundled with the vscode-free core into `orca/build/`. [orca/DEVELOP.md](orca/DEVELOP.md) has the commands to build, load, preview, test and release it; [orca/README.md](orca/README.md) is its page in Orca's directory.

- `npm run compile` builds it, so a `vscode` import that reaches the core fails the build and the pre-push hook. Any Svelte compiler warning (a deprecation, a11y, unused CSS) fails the build: migrate a deprecation when a Svelte bump brings it.
- The root tsconfig excludes `orca/`. `npm run lint` typechecks it, `.svelte` files included, with `check:orca` (svelte-check, warnings fail).
- To look at a panel state yourself (a tab, a grouping, a setting), use `orca/preview.mjs`: the built panel in headless Edge with a stand-in `window.orca`, answering from saved `orca plugin dev request --json` output. `orca plugin shot --act` only works while Orca's window is hidden.
- Its tests (`orca/src/**/*.test.ts`, `node:test`) run through `orca/test.mjs`, which bundles them first: `orca plugin test` refuses imports from outside the plugin. `npm run test:unit` runs them, so the pre-push hook and CI do too.
- Plugin settings mirror the extension's under the same names (`showAuthor`, `dateFormat`, `timeWindows`…), parsed by the same code (`orca/src/displaySettings.ts`). Orca settings have no list type, so a list is comma-separated text.
- File History is the extension's own history page (`src/webview/gitLogLPanel.ts`, `gitLogLPanelUI.ts`) as an Orca custom editor: `orca/src/history/shim.ts` stands in for `acquireVsCodeApi`, `orca-theme.css` maps Orca's colours onto `--vscode-*`. A change to that page shows in both hosts. Orca opens a plugin editor only on a file, so File History and the diff editor (`orca/src/diff/`) open small request files the worker writes under `<git dir>/fresh-file-explorer/` (in a linked worktree, whose git dir is outside the workspace, a git-ignored `.fresh-file-explorer/` at its root; `orca/src/requestFiles.ts`), kept two days so restored tabs open, then swept.
- In a bot's workspace (`orca/src/botRepos.ts`) the repos are those of the projects chosen for the bot, outside the workspace's root. Never build a path from `ws.root` and a repo's key: use `homeOf`.
- Live updates use the extension's `classifyRepoChange`, but a working-tree event reaches the panel only when `git status` reads differently: most writes are to ignored files.
- Orca refuses a worker answer that holds an `undefined` field as not JSON; handlers return through `plainJson()`.
- Orca gives a plugin no editor selection and no decorations, so line history and the blame heatmap don't carry over. The panel's age heatmap colours its own rows; diffs are the plugin's own editor, highlighted with twinkleplop (devDependency, bundled into the Orca build only).
- `orca/plugin/` and `orca-catalog.json` are release output: `npm run release:orca` writes and commits them at package.json's version (the plugin and the extension share one), and Orca's directory installs from them. The directory reads the newest `v*` tag (the tags both release from) and keeps each version it lists for good, so tag a commit whose `orca/plugin/` is its own build: the pre-push hook refuses one that isn't, and `release:orca` refuses files the directory refuses (TTF fonts, archives, executables). Never edit either by hand. The listing images come from the fixture workspace (`orca/listing/listing.mjs`), never a real repo.

## Installing a dev build

`npm run install:vscode` packs the extension (`vscode:prepublish` compiles it) and installs the .vsix into this machine's VS Code over the Marketplace copy. Reload VS Code's windows after. It uses the vsce version `release.yml` pins; bump both together.

## Demo screenshots

`npm run demo [scene...] [-- --out docs/img]` launches a real VS Code (pinned version, isolated profile, no other extensions) through Playwright's Electron driver and captures each scene in `scripts/demo/scenes/`. Every scene gets a fresh fixture repo (`scripts/demo/fixtureRepo.mjs`) with commit dates relative to now, so the time windows always have content. Output defaults to `.scratch/claude/demo/shots`; a failing scene saves the whole window next to it.

- Use this to look at UI changes yourself: write or run a scene, then read the PNG.
- A failed scene prints its window screenshot path, the scene's own `diagnose(page)` output if it has one, and the extension log's tail (full copy saved as `<scene>.failure.log`). The run ends by listing the failed scenes again and exits 1. Multi-step scenes log each step with `stepLogger`.
- Each scene reports its wall-clock time by phase (fixture, launch, capture, encode, verify, report on failure, close); a run of several ends with a table, slowest first.
- A scene returning a list of `{ png, holdMs, fadeMs? }` frames becomes a GIF (`scripts/demo/annotated-screenshots/gif.mjs`; GIF is the one animated format GitHub, the Marketplace and Open VSX all play). Each frame is also saved under `.scratch/claude/demo/frames/<scene>/`: reading a GIF shows only its first frame.
- `node scripts/demo/annotated-screenshots/shrink-gif.mjs <in> <out> --width 900 --every 3` shrinks a GIF no scene can regenerate.
- The CodeStonks scenes (`codeStonks`, `stonks*`) use `scripts/demo/generatedHistory.mjs`: made-up repos with a year of history, each described by a seed and a few curves. Never publish a screenshot of a real repo: commits show people's names.
- Annotations (`scripts/demo/annotate.mjs`, the library plus VS Code editor targets) are positioned from live elements (editor lines, gutter, locators), so they follow UI changes on rerun.
- `scripts/demo/annotated-screenshots/` is a copy of the library from https://github.com/FreHu/annotated-screenshots (version line at the top of each file). Fix bugs there first, then copy the files back here.
- The fixture sets its own git identity: pending changes show the current `user.name`, which must never be the real user's in a published image.
- The launcher strips `ELECTRON_*`/`VSCODE_*` from the environment. Inherited from a VS Code terminal, `ELECTRON_RUN_AS_NODE` makes Code.exe start as plain Node.

## UI tests

`npm run test:ui` runs `scripts/uiTests/*.uitest.mjs` (Node's `node:test`, one at a time) against a real VS Code, reusing the demo launcher, fixture repo and helpers. They catch what the extension-host tests can't: what VS Code actually renders (gutter icons, menus built from context keys, tree state). Not part of `pretest` or the pre-push hook: run it after UI work. CI (`.github/workflows/ci.yml`) runs it under xvfb on every push to main and every PR, against the pinned VS Code and Cursor's base, and uploads failing tests' screenshots and logs as an artifact. The release workflow (run by hand from a `v*` tag) doesn't test again: it requires a passing CI run for the tag's commit. Assert on text and element state, never on pixels.

- Every UI test must fail with its fix undone; check that before trusting it.
- `npm run test:docker` runs `npm test` and `test:ui` headless in Docker (Linux + xvfb, the CI setup): no windows on the desktop. The repo is copied in, not used in place; failure screenshots and logs come back to `.scratch/claude/docker/`. On Linux, VS Code's git extension opens repos before Fresh Files starts, so startup timing differs from Windows. It also doesn't open a worktree added while running, so W5 exercises our own watchers there (see below).
- `UI_VSCODE_VERSION=<version>` runs the demo and UI tests against another VS Code build (default: the pinned one in `launchVSCode.mjs`); `test:docker` passes it into the container. Use it for the VS Code base of current Cursor (`vscodeVersion` in Cursor's `resources/app/product.json`): the extension ships to Cursor through Open VSX, and Cursor's backend makes its users update, so its current base is the version that matters there, not `engines.vscode`. CI's `ui` matrix hardcodes that base: bump it when Cursor moves to a newer one.
- If a UI bug only shows up by timing, test it one level down instead: `src/test/repoNodeExpanded.test.ts` checks the collapsed-repo regression deterministically, where the UI version passed with or without the fix.

## Agent screenshots (coding agents' transcripts)

The "Agent screenshots" rows in Fresh Files and Branch Compare come from `src/agent-sessions/`, which reads coding agents' session transcripts. [`AgentMediaHub`](src/agent-sessions/agentMediaHub.ts) owns the one watcher and the one scan, over every checkout either view shows; each view only builds rows from it (`AgentMediaRows`). A new view registers with the hub instead of scanning on its own. Each agent is a [`TranscriptSource`](src/agent-sessions/transcriptSource.ts): where its transcripts live, which folders can matter to a repo, and a line parser that turns its format into `MediaEvent`s. Everything after the parser (attribution to checkouts, branch and time filters, rows, snapshots, the watcher, saved indexes) is agent-neutral. The model assumes append-only JSONL: reads resume at a byte offset, and embedded images are re-read from one.

- **Claude Code** is the only source today: [`claudeCodeSource.ts`](src/agent-sessions/claudeCodeSource.ts) (discovery under `~/.claude/projects`) and [`claudeCodeParser.ts`](src/agent-sessions/claudeCodeParser.ts) (undocumented format; fixtures recorded from a throwaway repo, see `scripts/transcriptFixtures/`).
- **Another agent** with append-only JSONL needs a source and a parser, added to `AgentMediaService`'s `sources`. `agentMediaSources.unit.test.ts` shows a made-up one end to end. An agent that rewrites whole files or keeps history in a database doesn't fit this reader.
- **Bump the source's `parserVersion`** (`CLAUDE_CODE_PARSER_VERSION` for Claude Code) whenever a parsing rule changes what a transcript yields. Parsed state is saved per workspace and per source, and resumed on restart: without a bump, users keep the old results for every transcript already read.
- `scripts/benchRepoMedia.mjs <root>` times a first scan, a refresh and a restored one.

## Useful concepts

- `findRepoForFile(folder, fileRelativePath)` - finds which repo a file belongs to. Critical to not reinvent as it covers tricky submodule scenarios.
- `decodeGitPath()` - Git octal path decoder
- `benchmark.ts` - a custom benchmark can be defined by adhering to these types. Include it in `perfBenchmarkPanel._initialize` and it will be runnable by the user through a webview UI