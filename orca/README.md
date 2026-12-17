# Fresh File Explorer for Orca

See what changed lately, across every git repository inside your workspace folder: a parent folder holding several checkouts, submodules, or a single repo.

- **Compare** lists the files changed between two refs git understands. The left one defaults to HEAD, and then your pending changes show on top. Against `HEAD~10` it rolls along with each commit; against a branch it shows what your work adds since it diverged; `<sha>` against `<sha>^` shows one commit.
- **Fresh** lists the files changed within a time window, pending first, newest first. The windows run from 3 hours to 3 months; change them under the plugin's Time windows setting.

Group either list by folder, flat, author, commit or moon phase. The heatmap toggle colours file names by age, as the extension's file heatmap does in VS Code's Explorer.

The lists update as files change, including changes made by agents and in terminals. Click a file to open it. The clock on its row, or Shift+Enter, opens its **File History**: every commit that touched it, with each commit's changes and a chart of lines added and removed.

## What it can't do yet

- **Diffs.** Orca doesn't let a plugin open its diff tab with content the plugin supplies ([stablyai/orca#64583](https://github.com/stablyai/orca/issues/64583)). File History shows each commit's changes in place instead.
- **Workspaces on another machine** (SSH, WSL, a paired Orca). The plugin runs git on this computer.

## Develop

The worker runs Fresh File Explorer's own git code from `../src`, bundled into `dist/worker.mjs`. The panel is a Svelte app (`src/panel/`), compiled into `dist/panel.js`; its tree logic is plain TypeScript in `src/panel/rows.ts`, tested with `npm run test:orca` (part of `npm run test:unit`). `orca plugin test` can't run them: it refuses imports from outside the plugin folder, and the tests use the extension's code. File History is the extension's own history page with a shim (`src/history/`).

```sh
npm run build:orca              # from the repository root; also part of npm run compile
orca plugin types orca          # typings into orca/.orca/types, for npx tsc -p orca
orca plugin dev load orca       # needs --approve <fingerprint> the first time
orca plugin restart local.fresh-file-explorer   # after a rebuild
orca plugin dev request orca compare.load --data '{"target":"HEAD~10"}'
orca plugin shot local.fresh-file-explorer --panel fresh-file-explorer --width 420
```

`src/protocol.ts` types every request between the panel and the worker.

`orca plugin shot` can't click through the panel while Orca's window is on screen, so it only shows the panel's saved state. `preview.mjs` renders `dist/panel.html` in headless Edge instead, with a stand-in for Orca answering from saved worker output:

```sh
orca plugin dev request orca compare.load --data '{"target":"HEAD~10"}' --json > data/compare.load.json
orca plugin dev request orca workspace.current --json > data/workspace.current.json
node orca/preview.mjs --data data --out panel.png --storage "grouping.compare=Author" --setting dateFormat=exact
```

`--storage` seeds what the panel remembers (`tab`, `grouping.compare`, `target`…); `--setting` sets plugin settings.
