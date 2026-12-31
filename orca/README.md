# Fresh File Explorer for Orca

See what changed lately, across every git repository in your workspace folder: a folder holding several checkouts, a repo with submodules, a linked worktree or a single repo. It keeps up while you and your agents edit.

The panel opens from its icon in Orca's right sidebar. It has two tabs: **Compare** and **Fresh**.

## Compare: what changed since a ref

Each comparison is a row of two refs, with the files changed between them below it.

- Leave the left side empty for HEAD plus your uncommitted changes.
- Against `HEAD~10`, the list rolls along with each commit. Against a branch, it shows what your work adds since you branched off.
- Each field lists recent commits, branches and tags as you type. A commit's row puts in its hash; its `~N` button puts in `HEAD~N`, which moves with each new commit.
- Tagged commits wear their tags, and the list reaches back to your latest tag, so "everything since the last release" is one pick.
- ⇄ swaps the two sides.

With several repositories in the workspace, a comparison runs in every one that has both refs:

- Pick a commit, and the comparison is tied to that commit's repository. So is a ref you type that only one repository has.
- The repository's name below the refs shows where it runs. Click it to choose another, or **All repos**.
- Worktrees of one repository are listed once when they would show the same files.

Keep several comparisons side by side, such as a rolling `HEAD~10`, "since the last release" and "against main":

- **Add comparison** adds a row; × removes one.
- **Add commit** picks one commit, by message, hash, author or tag, and adds its own change, named by its subject.
- Each workspace keeps its own comparisons. A workspace on a branch starts with what that branch adds against the repo's main branch.

## Fresh: what changed lately

Fresh lists the files changed in the last 3 hours, day, week, or any window you set, with uncommitted changes first.

## In both lists

- **Diffs**: click a file (or press Enter) to open its diff in a tab, with syntax colours and line numbers. Compare diffs against the comparison's base; Fresh against HEAD or the file's last commit. Grouped by commit, both show that commit's change. Clicking file after file reuses the tab. Ctrl+F finds text in the diff, Alt+Z turns line wrapping on or off. Within an edited line, the words that changed are marked. A button in the header shows the old and new version side by side, in a tab at least 600 pixels wide.
- **File History**: the clock on a file's row (or Shift+Enter) opens every commit that touched it, with each commit's change and a chart of lines added and removed.
  - Its buttons open a commit's diff of the file, or compare any two commits.
  - A commit's hash adds the whole commit to Compare, listing every file it changed.
  - Each tag marks the newest commit it first contains, so if you tag releases, you see which one shipped each change.
- **Open the file**: the other button on the row, or Ctrl+Enter.
- **Search** (Ctrl+F) keeps the files whose path holds every word you type, with folders opened and matches highlighted. Down moves to the first match, Enter opens its diff, Escape clears.
- **Group** by folder, flat, author, commit or moon phase. A file's icon has the colour of its change (added, modified, deleted, renamed, untracked); the heatmap toggle colours names by age.
- **Right-click** a file or folder (or press the menu key) for these:
  - Copy its path, name or link on GitHub, GitLab, Bitbucket or Azure DevOps.
  - Reveal it in your file manager.
  - Open a file's commit as a comparison.
  - On a file with uncommitted changes, Discard Changes throws them away after asking. A deleted file can be brought back.
  - On a Pending changes group, Discard All Changes does the same for all its files at once.

## Workspaces

The top of the panel shows the focused workspace and its checked-out branch. Click the workspace's name to switch Orca to another workspace; the panel follows.

### In a bot's workspace

A bot works across your projects from a folder of its own, so its workspace shows the changes in **the projects you choose for it**. Give a work bot your work projects and a personal bot the rest.

Click **choose projects** at the top right of the panel and tick them. Until you do, the plugin reads none of them. **All projects** includes the ones you add later. Projects you hid from Orca's sidebar stay out.

- Diffs and File History open beside the bot's chat.
- Open File takes you to the project's own workspace: Orca opens a file only in the workspace that holds it.
- A worktree the bot creates in a chosen project joins the list by itself.

## Settings

Under the plugin in Orca's Settings:

- **Time windows**: the Fresh tab's choices, such as `3h, 1d, 1w, 1mo`.
- **Nest related files**: `file.spec.ts` shows under `file.ts`, in every grouping but the flat list. On by default.
- **Nesting patterns**: which files nest, one rule per line, such as `*.ts: ${capture}.spec.ts, ${capture}.test.ts`. Already have `explorer.fileNesting.patterns` in VS Code? Paste it here, braces, commas, comments and all. The panel names any line it can't read and skips it; the other rules still work.
- **Date format**: relative (`2h`) or exact (`2026-12-14 14:47`).
- **Wrap long lines in diffs**: on by default. The diff's wrap button and Alt+Z change it too.
- **Side-by-side diffs**: off by default. The diff's side-by-side button changes it too.
- **Show line changes**: `+12 −3` beside each file. In Fresh, the lines of its newest change; in Compare, of the whole comparison. On by default.
- **Show dates**, in the panel and File History.
- **Show authors** and **Show the git command**, in File History.

Diffs draw in Orca's editor font and size.

## What it asks for, and why

The plugin runs git on your repositories, so it runs as a worker with your account's access to this computer. Orca asks you to approve that when you install it.

- **Read your workspaces**: to find the focused workspace's folder and the repositories in it (in a bot's workspace, those of the projects you chose), and to list workspaces for the switcher.
- **Open and change your workspaces**: to open files in editor tabs, and to switch to the workspace you pick. The plugin never renames workspaces or hides projects.
- **The plugin's own settings.**

Nothing leaves your machine: the plugin makes no network requests.

Orca opens a plugin's tab only on a file in the workspace. So for a diff or File History, the plugin writes a one-line request file and opens that:

- In a repository's own `.git` folder, normally.
- In a linked worktree, whose git folder lies outside the workspace, in a `.fresh-file-explorer` folder that git is told to ignore.
- From a bot's workspace, in a `.fresh-file-explorer` folder in the bot's own folder.

The plugin deletes these files after two days. A bot's chosen projects are kept in `.fresh-file-explorer.json` in the bot's folder.

## What it can't do yet

- **Workspaces on another machine** (SSH, WSL, a paired Orca). The plugin runs git on this computer.
- **Menus outside the panel.** Orca gives plugins no entries in an editor's or the file explorer's menus, so File History opens from the panel only.
- **Your icon theme.** The panel draws Orca's default file icons, whatever icon theme Orca uses.

## More

- The same tool for VS Code, with a blame heatmap, line history and more: [Fresh File Explorer on the VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=frehu.fresh-file-explorer) and [Open VSX](https://open-vsx.org/extension/frehu/fresh-file-explorer).
- Source and issues: [github.com/FreHu/vscode-fresh-file-explorer](https://github.com/FreHu/vscode-fresh-file-explorer), plugin in [`orca/`](https://github.com/FreHu/vscode-fresh-file-explorer/tree/main/orca).
- MIT licence. The bundled libraries' licences are in `THIRD-PARTY-NOTICES.txt`.
