# Developing the Orca plugin

`README.md` beside this file is the plugin's page in Orca's directory. This file is for working on it.

## How it's built

- **The worker** (`src/worker.ts`) runs Fresh File Explorer's own git code from `../src`, bundled with it into `build/dist/worker.mjs`. Its git reads are in `src/repoData.ts`, which takes no Orca API, so tests run them on the demo's fixture repo.
- **The panel** is a Svelte app (`src/panel/`), compiled into `build/dist/panel.js`. Its tree logic is plain TypeScript in `src/panel/rows.ts`.
- **File History** is the extension's own history page with a shim for VS Code's webview API (`src/history/`).
- **The diff editor** (`src/diff/`) is a Svelte page: `parse.ts` reads git's unified diff into rows with both sides' line numbers, `highlight.ts` colours each whole file version with twinkleplop, and the rows take their lines from those. The extension's `src/utils/diffSides.ts` puts the two versions side by side and `wordDiff.ts` finds the words that changed in an edited line; `src/webview/paint.ts` marks them, and find's matches, without touching the markup. File History uses the same three. `request.ts` says what a click diffs.
- **Request files** (`src/requestFiles.ts`): Orca opens a plugin's editor only on a file, so both editors open a small JSON file the worker writes into the repo's git dir. They are kept two days, so a tab Orca restores still opens, then swept. The diff editor shares one file per repo, so clicks reuse one tab. In a bot's workspace the files go in the bot's folder.
- **A bot's workspace** (`src/botRepos.ts`) has no repo of its own, so it reads those of the projects chosen for it (`ProjectPicker.svelte`), saved in `.fresh-file-explorer.json` in its home. With none chosen it reads and watches nothing: each repo costs git calls and a watcher. Such a repo carries `home`: its name in the panel and the workspace that holds it. Orca's plugin API doesn't mark bots or say which workspaces a bot's agents work in, so a bot is recognised by its folder, `~/.orca/bots/<bot>`.
- **Line counts**: pending changes and comparisons come with theirs. A commit's are asked for once its rows are on screen (`commit.lines`), since git has to diff every file to count them, and kept: a commit never changes.
- **The right-click menu**: `src/panel/menu.ts` says which entries a row gets, `ContextMenu.svelte` draws them, and the worker's `src/fileActions.ts` does the work, reusing the extension's discard and remote-URL code. Copying tries the panel's clipboard first and falls back to the OS (`clip.exe`, `pbcopy`, `wl-copy`/`xclip`) through the worker.
- `src/protocol.ts` types every request between the panel and the worker.
- `plugin-source.json` is the manifest. The build copies it to `build/orca-plugin.json`; it isn't named `orca-plugin.json` here, so Orca's directory only finds the built one.

## Build, load, look

```sh
npm run build:orca              # from the repository root; also part of npm run compile
orca plugin types orca          # refreshes the typings in orca/.orca/types; commit them (git add -f), CI has no orca CLI
orca plugin dev load orca/build # needs --approve <fingerprint> the first time
orca plugin restart local.fresh-file-explorer   # after a rebuild
orca plugin dev request orca/build compare.load --data '{"target":"HEAD~10"}'
orca plugin shot local.fresh-file-explorer --panel fresh-file-explorer --width 420
```

`orca plugin shot` can't click through the panel while Orca's window is on screen, so it shows only the panel's saved state. `preview.mjs` renders the built panel in headless Edge instead, with a stand-in for Orca answering from saved worker output:

```sh
orca plugin dev request orca/build compare.load --data '{"target":"HEAD~10"}' --json > data/compare.load.json
orca plugin dev request orca/build workspace.current --json > data/workspace.current.json
node orca/preview.mjs --data data --out panel.png --storage "grouping.compare=Author" --setting dateFormat=exact
```

`--storage` seeds what the panel remembers (`tab`, `grouping.compare`, `target`, `heatmap`…); `--setting` sets plugin settings; the rest keep the manifest's defaults. `--titles` prints each file row's tooltip, which a screenshot can't show. Commit rows have a hover card instead: `--hover <text>` shows the card of the first row whose label holds the text. Save a `commit.messages` answer in the same folder for the commit rows' full messages.

## Test

`npm run test:orca` (part of `npm run test:unit`, so the pre-push hook and CI run it) bundles every `src/**/*.test.ts` and runs it under `node --test`. `orca plugin test` can't run them: it refuses imports from outside the plugin folder, and the tests use the extension's code.

## Release

Orca's directory installs the plugin from this repository: `orca-catalog.json` at the root points it to `orca/plugin/` and pins each release to a commit and a content hash.

```sh
node orca/listing/listing.mjs   # after UI changes: remakes assets/cover.png and screenshot-*.png
npm run release:orca            # at package.json's version; needs orca/, src/, scripts/ and package*.json committed, and the orca CLI on PATH
git push
git tag vX.Y.Z && git push origin vX.Y.Z   # Orca's directory lists only the newest v* tag; the pre-push hook checks orca/plugin first
```

The plugin and the VS Code extension share one version (package.json's) and one `vX.Y.Z` tag: bump the version, release the plugin, push, tag. Orca's community directory reads this repository's newest `vX.Y.Z` tag, and keeps each plugin version it lists for good: a version's first listed commit can't be replaced. So tag only a commit whose `orca/plugin/` is its own build. It refuses TTF and OTF fonts, archives, executables and native modules; `release:orca` checks for them.

The release sets the version in `plugin-source.json`, builds, copies `build/` to `orca/plugin/` and commits it ("Orca plugin 1.20.1"). It then lists that commit in `orca-catalog.json` and commits that ("Orca catalog lists 1.20.1"). Never edit `orca/plugin/` or the catalog by hand: `node orca/release.mjs check` fails when `orca/plugin/` isn't what the commit builds.

- The listing images come from the demo's fixture workspace, whose authors are made up. Never make them from a real repository: pending changes show the current git user's name.
- Only the newest release in the catalog lists the images: Orca checks each release's image hashes against the files in the working tree.
- A new capability asks every user for a new approval. Say so in the release.

To list the plugin in Orca's community directory, add the GitHub topic `orca-plugin` to the repository.
