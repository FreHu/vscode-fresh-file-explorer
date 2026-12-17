# Fresh File Explorer for Orca

See what changed lately, across every git repository in your workspace folder: a folder holding several checkouts, a repo with submodules, or a single repo. It keeps up while you and your agents edit.

- **Compare** lists the files changed between two refs. Leave the left side empty for HEAD plus your uncommitted changes. Each field lists recent commits, branches and tags as you type: a commit's row puts in its hash, its `~N` button puts in `HEAD~N`. Tagged commits wear their tags, and the list reaches back to your latest tag, so "everything since the last release" is one pick. Against `HEAD~10` it rolls along with each commit; against a branch it shows what your work adds since you branched off; `<sha>` against `<sha>^` shows one commit.
- **Fresh** lists the files changed in the last 3 hours, day, week or any window you set, uncommitted changes first.
- **Several comparisons** side by side, each a row with its own two refs and its files below it: keep a rolling `HEAD~10` next to "since the last release" and "against main". Add comparison adds a row; × removes one. Add commit picks a commit (by message, hash, author or tag, or a pasted hash) and adds its own change, named by its subject; Open Commit on a file's menu does the same for that file's commit.
- **Search** (Ctrl+F) keeps the files whose path holds every word you type, with folders opened and matches highlighted. Down moves to the first match, Enter opens its diff, Escape clears.
- **Group** either list by folder, flat, author, commit or moon phase. The heatmap toggle colours file names by age.
- **Diffs**: a click on a file (or Enter) opens its diff in a tab, with syntax colours and line numbers: against the comparison's base in Compare, against HEAD or the file's last commit in Fresh. Clicking file after file reuses the tab.
- **File History**: the clock on a file's row (or Shift+Enter) opens every commit that touched it, with each commit's change and a chart of lines added and removed. Each tag marks the newest commit it first contains, so if you tag releases, you see which one shipped each change. Its buttons open a commit's diff, or compare any two commits.
- The other button on the row (or Ctrl+Enter) opens the file itself.
- **Right-click** a file or folder (or press the menu key) to copy its path, name or link on GitHub, GitLab, Bitbucket or Azure DevOps, reveal it in your file manager, or open a commit as a comparison. On a file with uncommitted changes, Discard Changes throws them away after asking; a deleted file can be brought back.
- The ⇄ button swaps the two sides of a comparison.

The panel opens from its icon in Orca's right sidebar. It shows the focused workspace and its branch at the top; click the workspace's name to switch Orca to another one, and the panel follows.

## Settings

Under the plugin in Orca's Settings:

- **Time windows**: the Fresh tab's choices, such as `3h, 1d, 1w, 1mo`.
- **Date format**: relative (`2h`) or exact (`2026-12-14 14:47`).
- **Show dates**, **Show authors**, **Show the git command** in File History.

Diffs draw in Orca's editor font and size.

## What it asks for, and why

The plugin runs git on your repositories, so it runs as a worker with your account's access to this computer. Orca asks you to approve that when you install it.

- **Read your workspaces**: to find the focused workspace's folder and the repositories in it.
- **Open and change your workspaces**: Orca's permission to open a file in an editor tab comes with it. The plugin only opens files; it never renames workspaces or hides projects.
- **The plugin's own settings.**

Nothing leaves your machine: the plugin makes no network requests. Orca opens a plugin's tab only on a file, so for a diff or File History the plugin writes a one-line file into the repository's `.git` folder and opens that. It deletes those files after two days.

## What it can't do yet

- **Workspaces on another machine** (SSH, WSL, a paired Orca). The plugin runs git on this computer.
- **Your icon theme.** The panel draws Orca's default file icons, whatever icon theme Orca uses.

## More

- The same tool for VS Code, with a blame heatmap, line history and more: [Fresh File Explorer on the VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=frehu.fresh-file-explorer) and [Open VSX](https://open-vsx.org/extension/frehu/fresh-file-explorer).
- Source and issues: [github.com/FreHu/vscode-fresh-file-explorer](https://github.com/FreHu/vscode-fresh-file-explorer), plugin in [`orca/`](https://github.com/FreHu/vscode-fresh-file-explorer/tree/main/orca).
- MIT licence. The bundled libraries' licences are in `THIRD-PARTY-NOTICES.txt`.
