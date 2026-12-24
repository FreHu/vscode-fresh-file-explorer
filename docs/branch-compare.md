# Branch Compare

Saved branch-to-branch comparisons, each a live section in the Branch Compare tree. For the overview, see the [README](../README.md#branch-compare).

| Settings panel | Tree view |
|---|---|
| ![branch compare settings](img/branch-comparison-settings.png) | ![branch compare view](img/branch-comparison-view.png) |

## How it works

- Open the settings panel via the gear icon in the view title (or **Fresh File Explorer: Open Branch Compare Settings…**).
- Add a comparison: pick a repo, type a **source** ref (the branch with the work) and a **target** ref (the baseline you compare against).
- Click any file in the tree → opens a diff between the comparison's baseline (the merge-base) and the source ref.
- Per comparison you can also switch to a **full** diff against the target itself, hide files you've ticked as reviewed, or swap the two sides.
- File icons can show the file type or the kind of change (`freshFileExplorer.branchCompare.fileIcons`); `freshFileExplorer.branchCompare.workingTreeSide` picks which side of the diff your working tree is on.
- Right-click a deleted file → **Restore from Baseline** writes the baseline content back into the working tree as an unstaged change.
- Right-click a section or folder → **Open All Changes** queues every diff in the background.
- Right-click a file → **Open in External Diff Tool** opens it in your configured `git difftool` instead of the built-in diff editor.
- Right-click a section or folder → **Open All in External Diff Tool** does the same for every changed file at once, via `git difftool --dir-diff` — off by default (`freshFileExplorer.branchCompare.enableDirDiffTool`), see the gotchas below.

## Agent screenshots

An agent that takes screenshots while it works rarely commits them, and they are usually what you want to see first. Each section lists the images, SVG, HTML and video files Claude Code read or wrote in that checkout, in an **Agent screenshots** row, newest first. The icon is the image itself; click to open it.

![Agent screenshots row in a Branch Compare section](img/agent-screenshots.png)

- A section shows the screenshots from its comparison's work: those since its base commit. For `last 10 commits` that's the oldest of the ten's parent, for `vs main` the merge-base (or `main` itself in full mode). Two comparisons of one repo can list different files.
- When the source is a fixed commit (a SHA or tag, such as a row from **+ Add commit**), the list also ends at that commit's time. A branch or `HEAD` source runs to now.
- Screenshots in your workspace folders but outside every compared repo, such as a `.scratch` folder next to the repos, show in **Agent screenshots outside repos** at the top. It covers the time from the oldest comparison's base to the newest one's end.
- They come from Claude Code's session transcripts (`~/.claude/projects`, or `$CLAUDE_CONFIG_DIR/projects`). Nothing is uploaded or sent anywhere.
- New screenshots appear while a session runs, within a couple of seconds of the agent writing or reading them. A file you delete outside a session disappears on the next Branch Compare refresh.
- Images you pasted into a session show too, as **pasted image N** (the number Claude Code gave the paste). They have no file, so they go under the checkout the session was working in.
- When an agent looked at a screenshot (the Read tool), the transcript keeps the image. If the file was overwritten or deleted since, the row shows that last version, marked **snapshot**.
- A file belongs to the checkout its path is in, so each linked worktree gets its own row. In a checkout that switches branches, a session's screenshots show under the branch it was on.
- Sessions started in your home folder or a drive root are only picked up once they work inside the repo.
- Turn it off with `freshFileExplorer.agentScreenshots`.

## What goes in source/target

- **Branches and tags** — `main`, `origin/release-q4`, `v1.2.0`. Autocomplete lists what's available.
- **`HEAD` as source** — tracks your current branch. Only HEAD-source comparisons include working-tree changes; uncommitted files appear with a `•` marker.
- **`HEAD~N` as target** — a quick "what did I change in my last N commits" view. It also works if your repo doesn't have N commits yet.
- **One commit** — **+ Add commit** opens a picker over your branch's history. Search by message, author or SHA, or paste any SHA. It adds a row with the commit as source and its parent (`<sha>^`) as target, so the tree shows that commit's own change. Typing `<sha>` and `<sha>^` by hand does the same; for the first commit, the parent side is an empty tree.
- **Any git-resolvable ref** — commit SHAs, `origin/main^`, etc. The green check next to the input confirms the ref resolves.

## Multiple comparisons

Define `vs main`, `vs release-q4` and `vs colleague-branch` at the same time — each gets its own section in the tree. Reorder with the up/down arrows or the drag handle in the settings panel; the tree follows the panel's order.

## Auto-follow diverged branches

Tick **Auto-follow diverged branches & worktrees** in the settings panel and comparisons appear on their own: every repo or worktree whose current branch has diverged from its default branch gets a live section. Stacked branches compare against their nearest ancestor branch, not `main`.

![auto-follow a worktree](img/auto-follow-worktree.gif)

Auto-follows are ordinary comparisons — they show up in the settings panel like any other, marked with the 👁 icon. They're reconciled from live git, so switching a repo back to `main` or removing a worktree makes its section disappear on its own.

- **Delete** one (panel trash, or **Stop Following** on the tree section) to stop following it for the rest of the session — it stays gone until that branch changes (or you restart).
- **Keep** one — click its 👁 or rename it to adopt it as your own permanent comparison; auto-follow stops managing it from then on.

## Heatmap settings

Mark one HEAD-source comparison per repo (the heatmap icon in its row) as the blame heatmap's baseline. The heatmap then colors lines that changed between that comparison's target and HEAD.

The same panel hosts the file heatmap toggle and the line heatmap choice for newly opened files (Off / Age / Baseline). See [docs/heatmap.md](heatmap.md).

## Tips/gotchas

- **Grouped by commit hash**, clicking a file diffs that commit against its parent. In the Pending group, a file shows your uncommitted change against HEAD. Every other grouping shows the whole comparison.
- **Reviewing by commit**: a tick covers that commit's change only. The file counts as reviewed once all its changes are ticked, and ticking it in another grouping ticks them all. If you edit it again, the commits you reviewed stay ticked.
- **Nested files** (see [File nesting](fresh-files.md#file-nesting)) are reviewed one by one: ticking `file.ts` doesn't tick `file.spec.ts` under it. A folder's checkbox still covers every file inside. With reviewed files hidden, a nested file whose parent is reviewed gets its own row.
- **Empty diff** — if source is an ancestor of target, the diff is empty. The section says so ("No commits beyond main yet", or how far the target is ahead).
- **Merge commits** — when a `HEAD~N..HEAD` comparison sweeps in unexpected commits via merges, the tooltip shows both counts so the number of files in the tree makes sense.
- **Invalid refs** are hidden from the tree. The red X next to the input in the settings panel is the source of truth.
- **Duplicates** (same repo + source + target) are deduped in the tree and flagged with a warning in the settings panel.
- **External diff tool** — the single-file action works with any `diff.tool`. The multi-file (`--dir-diff`) action only works correctly with tools that support directory comparison (WinMerge, Meld, Beyond Compare); single-file tools like `code --diff` won't error, they'll just open an empty two-folder workspace with nothing diffed. Pick a directory-capable tool before enabling `enableDirDiffTool`.
