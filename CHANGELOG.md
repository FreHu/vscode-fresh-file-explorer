# Change Log

## [1.24.0]

### New

- **Line counts on commits.** When Branch Compare or Fresh Files is grouped by commit, each commit header now shows its total line changes (e.g. `+120 -45`) before the hash, and the Pending group has one too. In Fresh Files, a commit's total fills in once its files are shown.

#### CodeStonks

A bunch of new charts and improvements here — the [CodeStonks docs](docs/codestonks.md) have updated screenshots for them.

- **Lines in repo** — tracks total repo size over time (skipping lockfiles and generated files). Per day, week, or month it renders as candlesticks, so the wicks reveal code that got added and backed out within the same period; per commit it's a plain line.
- **Lines changed** — stacked green and red bars for lines added and deleted per commit, day, week, or month, leaving out lockfiles and generated files. Commits are counted in the background while the chart is open, newest first.
- **AI-assisted share** — percentage of changed lines from commits with an AI co-author trailer.
- **Tests' share** — percentage of changed code lines that were in tests.
- **Hotspots** — scatter plot of files that keep getting rewritten, plotted by commit count against lines changed (renames followed). Zoom into a time range to see just that period's hotspots, and click a dot to open the file's history.
- **Commit size switched to lines and medians.** It now defaults to lines (files are still available as a unit) and uses the median instead of the average, so a single massive commit doesn't distort the rest of the chart.
- **Repo comparison works on more charts.** *AI-assisted share*, *Tests' share*, *Commit velocity*, *Churn rate*, and *Commit size* now support comparison mode alongside *Files in repo*. The time axis spans every compared repo rather than just the selected one.
- **Maximize a section** by clicking its title. Click it again or press `Esc` to bring the other sections back.
- **Empty time window prompt.** If the selected window has no commits, CodeStonks lets you know and offers the shortest window that does.

### Fixes

- Dragging to zoom in CodeStonks did nothing when a chart had 1,000 points or fewer, and the menu to zoom back out never appeared.
- Saving a file no longer resets your zoom in CodeStonks (working-tree changes used to reload the whole chart).
- Fixed commits made within the same second appearing in reverse order in CodeStonks.
- Activity heatmap cells can now be clicked even when the heatmap is the only CodeStonks section enabled.
- Fixed bar colors in the File History chart: the green bar was being drawn over the red one, turning them olive.

#### Orca plugin

- **Multi-repo comparisons.** Pick a commit and the comparison narrows to that repo, with the other field offering its refs. Typing a ref that only exists in one repo does the same. The label below the inputs shows which repo is active, and you can switch to another one or back to all repos there.
- Repos that don't have the compared branch or commit are no longer reported as errors — a single line just notes which repos have it.
- Comparing two commits or branches no longer lists duplicate files when a repo has multiple worktrees.
- The commit list now interleaves commits from all repos newest-first. Previously the first repo could fill the whole list until you started typing.
- When starting a new comparison, you can fill in the left side first without clicking it removing the row.

## [1.23.0]

### New

- **Line counts on committed files.** Branch Compare shows `+12 -3` on every file, for the diff the row opens; grouped by commit, that commit's change. Fresh Files shows a file's newest change, where it counted pending files only. That is now on by default; turn it off with `freshFileExplorer.description.showLineChanges`. A commit's lines are counted once its files show, so long histories still load at the same speed.
- **File and Line History mark the words that changed** within an edited line. Added and removed lines are tinted in your theme's diff editor colors, with the code in the normal text color.

#### Orca plugin

- **Fresh and Compare show the lines each file gained and lost**, pending or committed. Turn it off with Show line changes.
- **Diffs wrap long lines.** The button in the diff's header or Alt+Z turns it off, and the choice is kept. Tabs are 4 columns wide, not 8.
- **Diffs and File History mark the words that changed** within an edited line.
- **Side-by-side diffs.** A button in the diff's header puts the old version on the left and the new one on the right, and the choice is kept. A tab too narrow for it shows one column.
- **Diffs colour C# files**, for now with C++ rules (waiting for grammar upstream to be merged), so some C# keywords stay plain but it mostly works. XML files with other extensions (`.csproj`, `.config`, `.resx`, `.xaml`…) are coloured too.
- **A file's icon has the colour of its change**, committed or not. The heatmap colours only the names, so both show at once.

### Fixes

- **Submodules: saving or committing in a repo no longer empties its submodules' lists in Fresh Files**, and a change in a submodule no longer hides the parent's entry for it. They came back only on the next refresh. A folder scope on the parent no longer hides its submodules' files, and the commit filter names the submodule a commit is in, not its parent.
- A renamed file with uncommitted changes shows its line counts, and a new file no longer counts one line too many.
- In Branch Compare, a file with uncommitted changes shows the lines of the whole comparison, as its diff does, not only the uncommitted ones.
- **The blame heatmap works in SHA-256 repositories**, where it colored nothing. Line and File History there use each commit's full hash, not its first 40 digits, and full hashes in commit messages are highlighted.

#### Orca plugin

- **Taking a project out of a bot's view removes it at once**, without reading the other projects' history again.
- **A row's menu and the workspace list close when you click elsewhere in Orca**, not only inside the panel.

## [1.22.1]

Only the Orca plugin changed. The VS Code extension is the same as in 1.22.0.

#### Orca plugin

- **A bot's workspace shows the changes in the projects you choose for it**, so a work bot and a personal bot each show their own. It said "Not a Git repository", since a bot's own folder holds none. Diffs and File History open beside the bot's chat; Open File goes to the project's workspace.
- A File History tab you reopen is kept two days from the last time you opened it, not the first.

## [1.22.0]

### New

- **File nesting.** With `explorer.fileNesting.enabled` on, Branch Compare and Fresh Files nest related files as the Explorer does (`file.spec.ts` under `file.ts`), in every grouping but Flat List, using your `explorer.fileNesting.patterns`. Ticking a file as reviewed leaves its nested files unticked, and the other way round. Turn it off with `freshFileExplorer.respectFileNesting`. ([docs](docs/fresh-files.md#file-nesting))
- **Commit tooltips in Fresh Files and Branch Compare render the message as markdown**: code, lists, emphasis, code blocks and links you can click. A closing block of trailers (`Co-authored-by:`, `Fixes #42`) keeps one line each. HTML in a message shows as text, and images as their description, so hovering a commit never loads a remote file.

### Fixes

- **Grouped by commit, a file is under every commit that changed it**, in Branch Compare and Fresh Files. It showed only under the newest one, so older commits looked smaller than they were and their changes couldn't be opened. In Branch Compare you tick each commit's change as reviewed on its own; the file counts as reviewed once all of them are. ([docs](docs/branch-compare.md#tipsgotchas))
- **Filters look past the commits they hide.** Hiding an author or commit in Fresh Files hid every file they touched last, your own changes to it included. A file now shows by its newest change that isn't filtered out. The author and commit lists offer everyone and every commit in the time window.
- **Revealing the open file works in Fresh Files' Author, Commit Hash and Moon Phase groupings**, automatically and with the command. It did nothing there.
- Grouped by Author or Moon Phase, Fresh Files lists a pending file once, under (Pending), not under its author or phase too.
- Pinned files that list their headings show their file icon. It was missing, or a folder icon, depending on the icon theme.
- **The baseline heatmap colors your uncommitted lines** as the newest change since the baseline. They were left uncolored. Their hover says "Not committed yet" instead of linking to a commit that doesn't exist, in the age heatmap too.
- **Per-theme color overrides (`"[Theme Name]": {…}` in `workbench.colorCustomizations`) reach the blame heatmap's gutter bar and line background**, not only the file heatmap and the overview ruler. The heatmap docs now name VS Code's current theme names: since VS Code 1.113, `[Default Dark Modern]` no longer matches; use `[Dark Modern]`.
- **The blame heatmap follows unsaved edits.** It blamed and diffed the saved file, so typing or deleting lines shifted the colors, the added-line palette and the deletion badges until you saved. It now reads the editor's text.

#### Orca plugin

- **Grouped by commit, a file is under every commit that changed it**, and in Compare too its diff shows that commit's change.
- Long lists stay fast: the panel draws only the rows on screen.
- **File nesting** in both tabs, in every grouping but the flat list: `file.spec.ts` shows under `file.ts`. Its chevron folds it; clicking the row still opens the diff. On by default, with patterns for common test files and lockfiles. Change them in the plugin's settings, or paste your `explorer.fileNesting.patterns` from VS Code; the panel names any line it can't read.
- **Commit tooltips render the message as markdown**, as in the extension. You can select text in them. Links show as text with the URL on hover: the panel can't open a URL without asking for another permission.

## [1.21.0]

### Fixes

- **A failed git call shows as an error instead of an empty result.** Where git fails, you now see its message:
  - Fresh Files keeps a repo's last pending files and shows the error on the repo row, as it already did for history.
  - Diff Search marks the repo "Failed" and names it in the summary, instead of counting it as no matches.
  - The Add Commit picker, the Branch Compare branch list and the blame heatmap's baseline say so instead of listing nothing. The branch list retries on the next open.
- Text from git no longer shows replacement characters (`��`) where a non-ASCII character fell on a read boundary in large outputs.
- **Scope to Folder** inside a nested repo scopes that repo, not the one around it. **Clear Folder Scope** on a nested repo's root clears its own scope.
- Branch Compare no longer shows the previous comparison's short-history warning or agent screenshots while a changed comparison reloads.
- Search in Found Files warns again when the paths are too long to search.
- The Code Telescope finder shows markup in commit messages and author names as text.

#### Orca plugin

- Commit tooltips show the whole commit message with its hash, author, date and file count. File tooltips match the extension's.
- Fresh, Compare, File History and diffs work on large workspaces: an answer over Orca's 1 MiB limit used to fail.
- A workspace with no git repository says so instead of "No changes". So does a checkout git refuses, with a hint to repair the worktree.
- The ref picker and workspace picker show an error when loading fails, instead of "No commits yet." or "No workspace matches."

## [1.20.1]

### Fixes

- The Orca plugin can be listed in Orca's community directory: its icon font ships as WOFF2, which the directory accepts, instead of TTF. The plugin now shares the extension's version number. The VS Code extension itself is unchanged.

## [1.20.0]

### New

- For vscode, also 1.19.0. The publish failed and I didn't notice. Only openVSX got 1.19.
- Fresh File Explorer now also available as an [Orca](https://orca.dev/) plugin.

- **Display settings across the extension.** `freshFileExplorer.showAuthor`, `freshFileExplorer.showDate` and the new `freshFileExplorer.dateFormat` apply to rows, group headers, commit pickers, Diff Search and the File History and Line/Function History pages, not only to Fresh Files descriptions. Hover tooltips always show the author and both date forms.
  - `dateFormat`: `relative` (`2h`, the default) or `exact` (`2026-12-14 14:47`, local time). File History rows and tooltips now carry the time, so commits of one day tell apart.
  - `freshFileExplorer.showGitCommand` shows the git command File History, Line/Function History and Diff Search ran. It's off by default; File History keeps it on hover over the commit count.
- **Tags in File History and Line/Function History.** In a repo with tags, the newest commit of each run that a tag first contains wears that tag, and hovering any row's date names it. If you tag releases, that's the release that shipped each change. The tag is the one `git name-rev --tags` finds: on a linear history, the first tag that contains the commit.
- `freshFileExplorer.description.showAuthor` and `description.showDate` are renamed to the keys above. A value you set under the old name still applies while the new one isn't set.

### Fixes

- The codicons font the webviews use now ships with its licence (CC-BY-4.0), which asks for it.
- File History's and Line/Function History's row tooltips show the author's name without their email, as the rows and the chart already did.
- Branch pickers (Set Baseline, the heatmap's baseline, Branch Compare settings) no longer list a remote's `HEAD` as a branch named `origin`.

## [1.19.0]

### New

- **Agent screenshots.** An "Agent screenshots" row lists the images, SVG, HTML and video files Claude Code read or wrote in a checkout, newest first, and updates while a session runs. Images you pasted into a session show there too, and screenshots an agent looked at stay viewable after the file is overwritten or deleted.
  - In Fresh Files, each repo has the row for the time window; for Pending changes, since the repo's last commit.
  - In Branch Compare, each section has the row for the comparison's work: from its base commit, and up to its source commit when that's a SHA or tag.
  - Folders outside every repo get their own row at the top. Copy Contents and Compare Selected work on the rows.
  - Turn it off with `freshFileExplorer.agentScreenshots`. ([docs](docs/branch-compare.md#agent-screenshots))
- **Copy Contents** on any file puts its contents on the clipboard: a PNG, JPEG, GIF or BMP as a picture, a text file as its text.
- **Add commit** in the Branch Compare settings: pick any commit (search the history or paste a SHA) to see its own change as a comparison row. This was always possible to do but the `<sha>^` shorhand is probably not that well known. It also works for a repository's first commit which has no ancestor. ([docs](docs/branch-compare.md#what-goes-in-sourcetarget))
- **Compare Selected** in Branch Compare: select several rows (the view now allows selecting more than one) and diff them, as in Fresh Files.

### Removed

- **Find Files Modified Together**, with its `freshFileExplorer.cochange.*` settings. Suggestions it left in Pinned Items are cleared on the next start; your own pins stay.

### Fixes

- **Reveal in Source Control View** on a file with no uncommitted changes says so instead of switching to Source Control, where the file isn't listed.

#### Branch Compare

- **Show Branch Compare tree** in the settings panel now visibly does something when the tree is already open: it moves focus into the tree and selects the first comparison, or keeps your current selection.
- In a branch comparison grouped by commit, a file opens the change its commit made (that commit against its parent) instead of the whole comparison. Files in the Pending group open your uncommitted change against HEAD. Open Beside, the external diff tool, Open at Baseline and Restore follow the same refs.

## [1.18.0]

### New

- **Pin folders.** *Pin* (was *Pin File*) takes folders from the Explorer, Fresh Files folder and repo rows, Branch Compare folders and drag & drop. A pinned folder expands into its contents from disk (folders first, `files.exclude` respected) and updates as files are added or deleted. Its children open, reveal, copy, pin on their own and drag out like pinned files.
- **Group By submenu** in Fresh Files, in the view's title menu and on each repo row. From a repo row it sets that repo's own grouping (saved per workspace), so one repo can be grouped independently from another. The title menu sets the mode for every repo.
- **Group By submenu** on Branch Compare comparisons, with the same modes as the settings panel.
- Commit rows in Fresh Files and Branch Compare show the full commit message in their tooltip.
- **Open Commit shows the full commit message** as the first entry of the multi-diff editor, highlighted (subject, trailers, links, issue references, inline code), with the hash, author, date and branches below it. ([docs](docs/fresh-files.md#open-commit))
- **File History shows commit message bodies.** A row shows the subject (`⋯` when there's more); expanding it shows the body above the diff, highlighted the same way. Search hits in the body are marked there.
- Dropdowns and text inputs in the panels (File History, Branch Compare, CodeStonks, Diff Search) look like the ones in VS Code's Settings editor. File History's buttons and row chevrons use VS Code's icons instead of text arrows.
- Branch Compare panel: the help list moved below the heatmap settings, and the Repo column is hidden in a single-repo workspace.

### Fixes

#### Fresh Files

- When git log fails in one repo, only that repo shows the error (icon, tooltip and first child); the other repos still load. Before, one error replaced the whole tree.
- Renames whose paths contain spaces or non-ASCII characters show up in pending changes and Branch Compare.
- A pending deletion sorts last by date instead of jumping to the top on every refresh.

#### Branch Compare

- Date and Author sorts work in Folder Structure and Flat List (they fell back to Name), and folders follow the sort order like in Fresh Files.
- A Date sort orders pending changes by their last edit instead of putting them at the bottom.
- A pure rename no longer shows a stray pending dot after its name.

#### Git config

- Personal git settings can no longer break parsing. With `log.abbrevCommit`, `format.pretty`, `log.date=relative`, `log.decorate`, `diff.noprefix`, `color.ui=always` or `log.follow` set, Git Log -L could find no commits and other views could misread git's output. Every git call now pins those to git's defaults.

#### CodeStonks

- A first open shows only the two sections ticked by default (file count, files changed); ticking another one adds it.
- Y-axis labels of fractional ranges (e.g. average commit size 1.0–1.6) stay inside their band instead of being drawn over the band above.

#### Other

- The View Options menu no longer leaves a hidden menu alive each time it's opened.
- The log says when a drop onto Pinned Items pinned nothing.

### Tests

- UI tests stabilized and properly integrated into CI.

## [1.17.0]

### New

- **Open in Default App** on files in the Explorer, editor tabs, Fresh Files, Pinned Items and Branch Compare: opens the file the way a double-click in the OS would (e.g. an `.xlsx` in Excel). Not offered in remote windows.
- Worktrees update live even when VS Code's git doesn't open them (`git.detectWorktrees` is off by default): new and removed worktrees appear and disappear, and commits, checkouts and file changes in them show up in Fresh Files, Branch Compare and the heatmap baseline.
- Files `.gitattributes` marks generated (`linguist-generated` or `gitlab-generated`, e.g. lockfiles) are labelled "generated" in Fresh Files and Branch Compare. *Show / Hide Generated Files* in the view menu (setting `hideGeneratedFiles`) hides them.
- Respects vscode setting `git.ignoredRepositories` (and submodules inside them).
- `files.exclude` added support for the `!` key such as `"!node_modules/@types": true`, introduced in VS Code 1.145.
- The extension ships as a single bundled file: it is smaller and loads about 4× faster (120ms-&gt;30ms on my machine).

### Docs

- READMEs were updated to show the current UI in screenshots and GIFs. The process was automated so they won't go stale again.

### UI Tests

- Is essentially what also makes the screenshots. Adding them revealed a bunch of small bugs, listed below.

### Fixes

#### Fresh Files

- The repo node no longer stays collapsed when the view is expanded shortly after startup.
- "Loading history…" no longer shows on Pending changes, or once the selected time window has loaded.
- With no folder open, the status bar shows "no repos" instead of "Discovering repos…" forever.
- Compare Files, pinned outlines, the Code Telescope preview and untracked-file search read files in their own encoding instead of always UTF-8.

#### Submodules

- A submodule's files show only under the submodule, not also under its parent.
- A submodule that isn't checked out shows as "submodule · not checked out", not as a plain file.

#### Sync warnings

- Base-branch warnings compare against the remote base (e.g. `origin/main`), so new commits there show before you pull.
- Warnings also appear for repos VS Code's git opens or loads after the extension started.

#### Branch Compare

- An empty comparison says why ("No commits beyond main yet", or how far the target is ahead), and suggests swapping sides only when that would help.
- The Branch Compare panel's toolbar wraps on a narrow panel.

#### Blame heatmap

- Baseline: lines deleted next to an edited line get a badge too (Copy only).
- The baseline picker says "baseline" and mentions tags.

#### Deleted files

- A deleted file's tab shows its own name, without a hash prefix.
- Reveal in Explorer View / File Explorer shows the folder it was in; Copy Remote URL and Reveal in Source Control are no longer offered.

#### Other

- Counts read "1 file" / "3 files" instead of "file(s)".
- Naming: every command is listed under "Fresh File Explorer" in the command palette. The Branch Compare view and its settings panel are both called "Branch Compare". Views moved out of the Explorer keep a plain title ("Fresh Files", not "Fresh File Explorer: Fresh Files").

## [1.16.0]

### Pinned Items

- Pinned Markdown, Org-mode and AsciiDoc files list their headings, live with the file. Settings `pinned.headingDepth` and `pinned.headingExpandDepth`.

### Branch Compare

- Comparison settings moved to the bottom panel, with compact icon columns.
- Auto-follow targets the nearest ancestor branch, so stacked branches compare against their parent rather than `main`.
- Keep an auto-followed comparison with one click.
- `HEAD~N` works in repos with fewer than N commits.
- New `branchCompare.fileIcons` setting: file-type icons or change-type (A/M/D...) icons.
- Commit groups show the subject as the label (also in Fresh Files).

### Blame heatmap

- One **Off / Age / Baseline** choice in the editor menu, status bar and Branch Compare panel. *Branch / Tag* mode is now *Baseline*.

### Other

- File history works for files outside the workspace.
- Repo icons match the Source Control view for worktrees and submodules.

### Fixes

- Toggling a heatmap baseline no longer reloads Branch Compare.
- Switching branches replaces the auto-followed row instead of leaving a stale one.
- *Resurrect* respects `gitTimeout`.

## [1.15.0]

### Fresh Files

#### Manual loading

You can now turn off the Fresh File Explorer part of the Fresh File Explorer.

Set `freshFileExplorer.freshFileLoading: "manual"` to disable FFE reading git history until you ask. Aimed at users who care about startup impact or mainly use the extension's other features and never open the Fresh Files view. The tree then offers a click-to-load entry and the status bar shows "manual".

- Repo discovery still runs, because it is critical for other parts of the extension.  
- Anything you explicitly invoke (search in fresh files, the stonks panel, enabling the heatmap) requests a load.
- Once the load is requested, the view stays live for the rest of the session.

#### Commit-graph advice

When a repository's history load is measurably slow
  and the repo has no git commit-graph, a one-time notification offers the
  setup commands and a guide (it also speeds up merges, `git status`, and other
  tools). Disable with `freshFileExplorer.warnMissingCommitGraph` or the
  notification's "Don't ask again".

### File History

- Added a new button to show a vscode diff in a side panel
- Fixed visual alignment of the list in case there's a commit with no changed lines

### Find Files Modified Together [experimental]

Examines your recent git history for files that usually change together with what you're changing but are still not in your pending changes.

- Triggered from the lightbulb in the Pinned Items view, or right-clicking a file (Fresh Files, Explorer, or the editor). With no file given it checks your pending changes; with nothing pending, the active editor's file.
- Results land in **Pinned Items** as suggestions: lightbulb icon, evidence in
the description. A run that finds nothing appears as a completed item, so you know that an attempt was made.
- **Works across repositories** where commit messages carry ticket ids
(recognized out of the box: JIRA/Linear/YouTrack-style keys, ClickUp task
ids, Azure Boards `AB#…` references, Shortcut `sc-…` stories, and CVE ids;
other trackers via `freshFileExplorer.cochange.ticketPattern`; GitHub-style
`#123` is deliberately not joined — issue numbers are per-repo).
- To avoid noisy results, couplings need repeated recent evidence. Files that co-change with everything (locale files), bulk commits, and couplings that died in a refactor are all attempted to be filtered out. This is a hard balance to strike which is why the feature is labelled experimental for now.
- Settings: `freshFileExplorer.cochange.lookbackDays`,
`freshFileExplorer.cochange.maxSuggestions`,
`freshFileExplorer.cochange.ticketPattern`.

### Fixes

- Branch comparison settings - Use icons instead of dropdowns (mode, grouping) - it's fewer clicks and fits more when the tab isn't full-width
- Blame heatmap gutter decorations - fix slight visual misalignment
- Blame heatmap - deleted-lines gutter badges no longer linger (and leak) after
the heatmap bails out on a file — e.g. when the file grows past the line
limit or blame fails on a re-apply.
- CodeStonks: the chart no longer briefly renders unfiltered full-history data
when the panel opens mid-refresh, and moving the panel to another editor
group no longer desyncs the highlighted repo from the charted one.
- Repo discovery no longer double-walks the workspace (and double-fires
dependent reloads like Branch Compare) when a refresh lands mid-discovery.

## [1.14.0]

### Branch Compare

- **Auto-follow diverged branches & worktrees** (`freshFileExplorer.branchCompare.autoFollow`, off by default). Every repo or worktree whose current branch has diverged from its default branch (`main`/`master`, or the `origin/HEAD` default) gets its own live section, labeled by branch name, showing what it adds since branching off — no manual setup.
  - Toggle it from the Branch Compare settings panel or settings.json.
  - Auto sections are ordinary comparisons, marked with an eye icon in the tree and the panel.
  - Sections are reconciled from live git: switch a repo back to its default branch, or remove a worktree, and its section disappears.
  - **Stop Following** (tree section action, or the panel's trash button) dismisses one for the rest of the session. **Editing** one — retargeting or renaming it — adopts it as a permanent comparison that auto-follow no longer manages.
- Now respects files.exclude
- **Open in External Diff Tool** — opens a file's diff in your configured `git difftool` (`diff.tool`/`diff.guitool`) instead of the built-in editor. Available on any file row.
- **Open All in External Diff Tool** — same, but for a whole repo section, folder, or commit/pending group at once via `git difftool --dir-diff`, opening a single directory-comparison window. Off by default (`freshFileExplorer.branchCompare.enableDirDiffTool`): only tools that support directory comparison (WinMerge, Meld, Beyond Compare) handle this correctly — single-file tools will silently do the wrong thing.
- On startup, the extension will detect the relatively obscure situation of a corrupted git index and offer a guide on how to fix it.
- **Reviewed checkbox** on file and folder rows — mark files reviewed as you go through a diff. Folder checkboxes marks/unmarks everything under it at once.
  - Persisted across reloads, per comparison — reviewing a file in `vs main` doesn't affect `vs release-q4` for the same file.
  - Marks are dropped automatically when a file leaves the diff, when the comparison's refs or diff mode change, and — for HEAD-source comparisons — when the file is edited again after being marked reviewed.
  - **Hide Reviewed** (per-comparison, inline icon on the section or via the settings panel) filters reviewed files out of the tree entirely. A fully-reviewed section shows an explicit "all reviewed" message instead of rendering empty.

### Pinned Items

- **Checkboxes replace the notes-only "Toggle Complete" button.** Slight wheel deinvented here.

### Other

- Retired the joke "Planetary Retrograde" grouping mode, because having it and moon phase felt like two of the same joke. Moon phase will never go away.

## [1.13.0]

### Fresh Files

- Grouped views (Author/Commit/etc) now correctly nest **under each repository** instead of merging groups across all repos
- Uncommitted work now shows in a **Pending** group in every grouped view (previously dropped outside the file-structure view), pinned to the top.
- **Open Commit** is now available directly on commit-group headers, not just on individual files.
- **Open Changes** on the Pending group opens all uncommitted changes (HEAD ↔ working tree) as a single multi-diff.
- Auto-expand depth now counts the repository level in grouped views (depth 1 expands repos, depth 2 expands the groups inside them).
- **Open Settings** action in the `…` overflow menu — jumps straight to this extension's settings.

### Branch Compare

- **Open Commit** action on commit-group headers (Commit Hash grouping).
- **Open Changes** action on the Pending group — a multi-diff of uncommitted changes (HEAD ↔ working tree), alongside the existing "focus source control" action.
- The Pending group is now pinned to the top instead of the bottom (consistent with Fresh Files)
- File rows now follow the **Sort Order** setting (consistent with Fresh Files).

### General

- Detect repo added/removed automatically - no longer requires a manual refresh
- AI co-authorship is surfaced with a clanker icon 🤖 on the commit label. The detection is e-mail based, and common ones are built in. Custom clankers can be specified in settings: `freshFileExplorer.aiCoAuthorEmails`
- Miscellaneous improvements to tree labels

### Fixes

- Performance: opening a workspace with several repositories and/or a wide time window is now fast again
- Nested git worktrees (a worktree created inside another repo's working tree) no longer appear as phantom files or changes in Fresh Files or Branch Compare. The tested and recommended worktree setup with this extension is sibling-level folder per worktree.
- A broken worktree setup (resulting from folders moved on disk) could cause a massive hang in the repo discovery phase. This is now detected and you will get a warning notification with instructions on how to fix it.

## [1.12.0]

### Respect `files.exclude`

- The tree now hides files matching each workspace folder's `files.exclude` setting, mirroring the VS Code Explorer. **On by default**. Turn it off with `freshFileExplorer.respectFilesExclude`.
- Matching mirrors VS Code's own glob engine (`*`, `?`, `**`, `{a,b}`, `[a-z]`). Sibling (`when`-clause) excludes are not yet supported.

### Respect `.mailmap`

### Time windows

- Time windows everywhere now accept duration tokens including sub-day (e.g. `6h, 2w, 1mo`). The defaults have been refined (your set windows are untouched by this).

### Diff Search (pickaxe)

- **Include merge commits** toggle
- String search now uses `-G` so same-line edits surface (previously `-S`, which only counts occurrence changes).
- Git regex errors are surfaced in the panel instead of being swallowed as "No matches".
- Results-side **added/removed filter** to narrow the result set.
- **Copy actions** on result items.
- **Expand All** on repo and commit nodes.
- Hardening against git config and UI noise.

### Branch compare

- A "focus source control" action was added to the pending changes group (visible in commit/author/moon phase grouping modes)

## [1.11.0]

- Branch Compare now has its own left-click toggle (Open Changes / Open File), independent of Fresh Files and defaulting to diffs. The left-click toggle buttons now alternate their icons (file ↔ diff) to reflect the current mode.
- "Open All Changes" (Branch Compare) now opens a single multi-diff editor instead of one tab per file 
- Fix: "Open All Found Files" (Diff Search) opened only the last file (a recycled preview tab); all files now open as quiet background tabs
- Branch Compare: per-comparison **diff mode** — *merge* (diff vs the merge-base, PR-style) or *full* (exact diff against the target ref), chosen per comparison in the settings panel.
- Branch Compare: grouping mode can now be set per-comparison from the comparisons settings panel

## [1.10.2]

- Right click option to reveal file in OS file manager (matches the built-in Explorer)
- Configurable update-notification threshold via `freshFileExplorer.notifyOn` — notify on `patch`, `minor` (default), or `major` updates only
- Output log is now a filterable log channel
- Fix: uninitialized submodules no longer mess with the loading process, now grouped under a separate tree node
- Internal: package.json validation and lint hardening

## [1.10.1]

- Branch Compare: swap source/target sides from the settings panel
- Status bar: can now be toggled off via config
- Fix: status bar loading state could get stuck when the Fresh Files view was never revealed
- Fix: blame heatmap markers leaking into diff editors (for real this time)
- Fix: duplicate cancel button in confirm dialog
- Internal: drop custom "reveal if open" logic in favor of the built-in `workbench.editor.revealIfOpen`
- Publish process security hardening

## [1.10.0]

### Branch Compare

A new tree view that surfaces saved branch-to-branch comparisons. Each row is one `source..target` ref pair.


| Settings panel                                                      | Tree view                                                   |
| ------------------------------------------------------------------- | ----------------------------------------------------------- |
| ![branch compare settings](docs/img/branch-comparison-settings.png) | ![branch compare view](docs/img/branch-comparison-view.png) |


#### How it works

- Open the settings panel via the gear icon in the view title.
- Add a comparison: pick a repo, type a **source** ref (the branch with the work) and a **target** ref (the baseline you compare against).
- Click any file in the tree → opens a diff between the comparison's baseline (the merge-base) and the source ref.
- Right-click a deleted file → **Restore from Baseline** writes the baseline content back into the working tree as an unstaged change.
- Right-click a section or folder → **Open All Changes** queues every diff in the background.

#### What goes in source/target

- **Branches and tags** — `main`, `origin/release-q4`, `v1.2.0`. Autocomplete lists what's available.
- **`HEAD` as source** — tracks your current branch dynamically. Only HEAD-source comparisons include working-tree changes; uncommitted files appear with a `•` marker.
- **`HEAD~N` as target** — quick "what did I change in my last N commits" view.
- **Any git-resolvable ref** — commit SHAs, `origin/main^`, etc. The green check next to the input confirms the ref resolves.

#### Multiple comparisons

Define `vs main`, `vs release-q4`, and `vs colleague-branch` simultaneously — each gets its own section in the tree. Reorder with the up/down arrows or the drag handle in the settings panel; tree order mirrors the panel.

#### Heatmap settings also live here

Star one HEAD-source comparison per repo to mark it as the blame heatmap's baseline. The heatmap then colors lines that changed between that comparison's target and HEAD.

The same panel hosts the blame heatmap on/off toggle, the auto-apply-on-open switch, and the Age vs Branch mode selector — replacing the old `settings.json` round-trip.

#### Tips/gotchas

- **Empty diff** — if source is an ancestor of target, the diff is empty.
- **Merge commits** — when a `HEAD~N..HEAD` comparison sweeps in unexpected commits via merges, the tooltip surfaces both counts so the number of files in the tree makes sense.
- **Invalid refs** are hidden from the tree. The red X next to the input in the settings panel is the source of truth.
- **Duplicates** (same repo + source + target) are deduped in the tree and flagged with a warning in the settings panel.

## Other

- Fix: blame heatmap markers should no longer leak into diff editors
- More attempts to make the readme not a wall of text

## Notes

- More additions are to be expected in future versions regarding blame, comparisons and heatmaps. Some extensions arguably still do some things better, but I wanted to focus on doing something original rather than rip them off. The baseline comparison mode is as far as I know genuinely unique, and my branch comparison settings are quite powerful and easy to set up compared to others'.

## [1.9.0]

### Blame Heatmap

Per-line gutter coloring + faint background wash inside the editor — a line-level view of the same recency signal the existing [file heatmap](docs/heatmap.md#file-heatmap) shows in the tree. Two modes:

- **Age** — color by line change recency.

![age-heatmap](docs/img/age-heatmap.png)

- **Baseline** — color only lines changed since a chosen baseline; added lines tinted differently from modified lines; deletions surfaced as red gutter badges with restore/copy actions.

![baseline-heatmap](docs/img/baseline-heatmap.png)

Reuses the file heatmap's `freshFileExplorer.heatmap.age*` palette plus a new `added*` palette, all customizable via `workbench.colorCustomizations`.

Full details: [docs/heatmap.md](docs/heatmap.md).

### Diff vs branch / tag

Right-click in the editor → **Diff with Branch / Tag…** opens a regular VS Code diff between the current file and a chosen branch or tag. The first invocation prompts for a ref; subsequent ones reuse it without prompting. The chosen ref is the same one the blame heatmap's Branch / Tag mode uses, so picking it once unlocks both surfaces.

### CodeStonks: Activity Heatmap chart

New chart type — a 7×24 grid of commits by day of week × hour of day, in the committer's local timezone (so contributor timezones don't blur together). Includes:

- Author multiselect filter, plus hover-over-author chip for a transient single-author preview.
- Workday-hours overlay (Mon–Fri × configurable start/end) so off-hours work pops.
- Click a cell to copy the bucket's commit hashes to the clipboard.

![activity-heatmap-chart](docs/img/activity-heatmap-chart.png)

See [docs/codestonks.md](docs/codestonks.md#activity-heatmap).

### Fresh Files status indicator

Status bar entry showing repo discovery / file loading progress. Click to focus the tree.

### File Explorer integration

Several Fresh Files actions now also appear in the regular VS Code File Explorer right-click menu:

- **File History**
- **Reveal in Source Control View**
- **Copy Remote URL**
- **Copy Subtree Structure** — when invoked from a folder in the regular File Explorer, walks the full subtree and respects `.gitignore`. Inside the Fresh Files tree it scopes to fresh files only.

## [1.8.0]

### CodeStonks enhancements

- **X-axis modes** — now can be switched between per-commit and bucketed per day/week/month views. metrics not available for a given mode will be greyed out
- **Author concentration** — percentage of commits by the top-N authors in a rolling window (new metric)
- **Avg commit size** — rolling average of files changed per commit (new metric)
- **Watchlist panel** - reworked repo selection, this enables comparisons and shows a bit of extra info
- **Compare repos** — overlay multiple repos' "Files in repo" lines on the same chart
- **SVG export** — save the current chart as an SVG file
- **Help button** which opens [this readme](docs/codestonks.md)

### File History chart

![history-view](docs/img/history-view.png)

Added a line-changes chart to the File History panel. 

- Essentially the "files changed" chart from CodeStonks but for single file history (changed lines per commit)
- Hover for a tooltip with commit hash, message, author, date, and exact line counts
- Click a bar to jump to that commit in the timeline
- Horizontal panning with scrollbar or mouse wheel when there are more than 100 commits

## [1.7.0]

### CodeStonks

![CodeStonks](docs/img/codeStonks.gif)

A stock-price-style chart visualizing repository evolution over time. Toggle it from the Fresh Files "..." menu or the command palette.

- 5 toggleable metrics: file count, files changed, unique authors, commit velocity, churn rate
- Drag-to-zoom with zoom stack, double-click to zoom out
- Horizontal panning with scrollbar, Shift+scroll, or trackpad swipe
- Independent time window and repo selection
- Configuration persisted per workspace

## [1.6.0]

### Rename

Rename files and folders directly from the right-click menu or with `F2`.

- `freshFileExplorer.autoStageRename` (default: `true`) — uses `git mv` so the rename is auto-staged and recognized by git as a rename. When disabled, falls back to a plain filesystem rename (which shows as delete + add in git).

## [1.5.0]

### Compare selected files

Now available for fresh files and pinned items. 

Behavior:

- For 2 selected files, opens a simple comparison (like file explorer)

Unlike file explorer, you are not limited to two files

- For 3, opens a multi-diff (1-2, 1-3, 2-3). no further questions here, as the result set is still manageable
- For 3+, asks if you want to compare one vs rest or all permutations (1-2,1-3,1-4,2-3,3-4) and so on
  - If you choose one vs rest, you must also pick which is the base file

## [1.4.0]

### List view

The tree view can now be switched into a flat list. See also some new config options:

`freshFileExplorer.defaultGroupingMode`
`freshFileExplorer.defaultSortOrder`
`freshFileExplorer.flatList.labelStyle`

### Code Telescope integration

- The quick pick (CTRL+Q, F) can now be switched to open in the Code Telescope extension (guichina.code-telescope). 
- This provides a better search experience but remains fully optional (I don't make code telescope or install it for you).

You need to have the extension installed and enable `freshFileExplorer.codeTelescopeIntegration` for this to work.

## [1.3.0]

### Vastly improved performance

#### Percieved performance

- Incremental loading (repo discovery, then pending, then historical changes)
- Historical changes keep loading in the background up to your maximum configured time window.
  - You can also choose to fire an incremental update after each historical time window is ready (`freshFileExplorer.incrementalTreeLoading`). You probably don't need to enable this but it helped me make a more impressive gif of the loading process.
  - Changing time windows after the initial load no longer requires a refresh of git history, barring events like switching branches or pulling changes.
  - Changing time windows in the quick pick now does a live preview so I can show off how fast it is.

#### Real performance

- Making changes in one repo will not trigger any refreshing in another.
- Rendering a large tree is much faster.

### Right click options

- Copy + paste
- Delete
- Expand, copy structure now also available on repo level

### Submodule support

- Includes nested submodules, or the same repo appearing multiple times as submodules of different repos.
- I still consider this experimental but it's much better than the nothing in the previous version.

### Smaller things

- `[NEW]` - Reveal active file in tree. `freshFileExplorer.autoReveal` can be configured
- `[CHANGE]` - Pinned items are now a separate view. This was done so that they can properly stay at the top (or moved elsewhere). Previously they would be covered by sticky folders when scrolling down in the tree.
- `[NERFED]` - Showing added/removed lines (`freshFileExplorer.description.showLineChanges`) now only applies to pending changes. I didn't like the performance impact it had on the entire history.
- `[FIX]` - Discarding staged files silently doing nothing
- `[IMPROVED]` - Discard now asks if you want to discard unstaged/discard all/unstage/cancel (if applicable)
- `[IMPROVED]` - Staged status of files is now shown in the tree
- `[IMPROVED]` - Recursive expand occasionally failing to expand parts of the tree

## [1.2.1]

- `[FIX]` heatmap flickering
- `[FIX]` status labels for rename/copy not having proper names
- `[FIX]` potential inconsistency in commit ordering (author vs committer date)

## [1.2.0]

- [NEW] Pathspec can be set per-repo to limit git output
- [NEW] Scoping to folders
- [NEW] Right click options to copy file paths, remote url, or folder structure (as bullet points)
- [PERF] Loading is now in phases - repo discovery, then pending, then historical changes. It should now feel a lot faster (it isn't, but the view is usable long before it has all the data).
- [PERF] Loading git log now streams output instead of accumulating a potentially giant buffer. It's not faster but will always use almost no memory.
- [FIX] Heatmap would be incorrect if file explorer was in focus on startup (because we didn't load any data yet)

## [1.1.3]

- [NEW] Performance benchmark view for measuring load times 
- [PERF] Eliminate pointless refetches of git log in response to git listener (it was most of them)
- [PERF] Minor optimizations of git log (initial load)
- [CONFIG] Change counts disabled by default (because of perf)
- [DOCS] Added notes on security
- [DEPS] Removed the only runtime dependency
- [VSIX] Removed files that don't need to be there

## [1.1.2]

- [NEW] Create files action on folder level
- [CONFIG] Support older vscode engine (cursor runs on 1.105.1)

## [1.1.1]

- `[FIX]` Repos not in immediate subfolders not discovered [https://github.com/FreHu/vscode-fresh-file-explorer/issues/1](https://github.com/FreHu/vscode-fresh-file-explorer/issues/1)

## [1.1]

- `[NEW]` History search tools (pickaxe, -L, history view)
- `[NEW]` Change counts in tree view (lines added/removed)

## [1.0.7]

- `[NEW]` Menu button for search editor - open all found files
- `[NEW]` Menu button for search editor - copy paths of found files (absolute/relative)
- `[NEW]` Create new files directly from the tree view - right-click any file to create a sibling file
- `[NEW]` Support for creating multiple files and nested folder structures (e.g., `folder/file1.ts,file2.ts`)
- `[NEW]` Sort order options - sort files by name, date (newest first), or author
- `[NEW]` Consolidated "View Options" menu to reduce toolbar clutter (grouping, sorting, and filters)
- `[IMPROVEMENT]` Pending files now use actual file modification time for accurate date sorting
- `[IMPROVEMENT]` Streamlined toolbar - moved less common actions to overflow menu
- `[REMOVED]` "Expand All" from toolbar, it was janky anyway (still available via right-click on folders)

## [1.0.6]

- `[NEW]` Search in found files
- `[REWORK]` Search include pattern length limitation - no longer truncates, now batches into multiple search editors
- `[CONFIG]` Search editor is now the default preference

## [1.0.5]

- `[NEW]` Open commit - right click a file to open its last commit in a multi-diff editor
- `[REMOVED]` Welcome view with initialize repository button (pretty useless and briefly flashed during loading before we figure out there is a repo)
- `[FIX]` Open changes of new file in git history was broken

## [1.0.4]

- `[NEW]` Grouping options
- `[NEW]` Heatmap

## [1.0.3]

- `[NEW]` Pin items to the top of the view or use the section as a todo list

## [1.0.2]

- `[NEW]` Open files or search via new quick pick (`CTRL+Q F`)
- `[NEW]` Setting to toggle where search opens (view/editor)
- `[FIX]` Repo root now shows total file count
- `[DOCS]` Readme improved, added pictures

## [1.0.1]

- `[NEW]` Added an action to launch a fulltext search across fresh files. This has some limitations (see readme)

## [1.0.0]

- Initial release
