# CodeStonks

CodeStonks is a visual analytics panel that charts the evolution of your codebase over time. It turns your commit history into interactive, stacked time-series charts — giving you a high-level view of how the codebase is growing, who's contributing, and how activity patterns change.

It doesn't actually do anything stonks-related, just uses TradingView as an inspiration for the UI. The charts reuse local git history data the extension already loads on startup based on your configured time windows (plus one `git ls-tree` per repo for the starting file count, and a `git log --numstat` while *Lines changed*, *AI-assisted share*, *Tests' share*, *Commit size* in lines, *Lines in repo* or *Hotspots* is on).

![One repo compared with two others: AI-assisted share, tests' share and commits per month](img/codestonks-compare.png)

Open it from the Fresh Files `...` menu or the *CodeStonks* command. Its settings are remembered per workspace, and the save icon exports the chart as SVG.

## Watchlist

The right sidebar shows all repositories in your workspace. Click a repo to load its chart data.

| Column | Description |
|--------|-------------|
| **Repo** | Repository name. Click to select. |
| **Δ Files** | Last commit's file breakdown: `+added` `~modified` `-deleted`, color-coded. |

The **last commit hash** (clickable — opens the commit) and **message** are shown below the repo name.

### Controls

- **Time window** — How far back to look - based on your configured time windows.
- **X-axis mode** — `Per commit` shows every commit individually. `Per day/week/month` aggregates commits into buckets.

## Chart sections

Toggle each section on or off in the sidebar. Sections stack vertically and share the same horizontal axis. Click a section's title to maximize it; click again or press Esc to bring the others back.

### Files in repo

Cumulative file count at each point in time. A steadily rising line means the codebase is growing; a plateau means activity without net new files.

### Lines in repo

![Weekly candlesticks of a repo's size, above the lines changed each week](img/codestonks-lines.png)

An experiment added one week and removed the next shows as a tall green and a tall red candle. Later in the year another one came and went within a week, so only the wick shows it.

Number of lines in the repository, without lockfiles and generated files. Per commit it's a line. Per day, week or month it's a candlestick:

- **Body**: from the size before the first commit to the size after the last. Green grew or stayed level, red shrank.
- **Wick**: the largest and smallest size in between. A long wick on a small body means much was committed and taken out again.

Off by default. The size at HEAD is counted first, and each commit's lines lead back from it, so the chart fills in from the right. In a history with many merges older sizes are approximate, because the changes of parallel branches are lined up by date.

### Files changed

Bar chart of files touched per commit (or per bucket in aggregated modes). Green bars = net additions (or only modifications), red bars = net deletions.

### Lines changed

Stacked bars of lines added (green) and deleted (red) per commit or bucket. Lockfiles and files marked `linguist-generated` or `gitlab-generated` in `.gitattributes` are left out, and merge commits count as zero.

A few huge commits would flatten all the others, so the scale can stop below them: a bar with an arrow on top is taller than shown. Hover it for its numbers.

Off by default: git has to diff every commit in the time window. Counting runs while the section shows, newest commits first, and the label says how many are left. Each commit is counted once per VS Code session.

### AI-assisted share

![AI-assisted share, tests' share and commit size per month](img/codestonks-shares.png)

Percentage of the changed lines that came in commits with an AI agent as co-author. Per day, week or month it's a bar per bucket; per commit, a line over the last 50 commits. The scale is always 0–100%.

It reads `Co-authored-by` trailers, so take it as a lower bound: an agent that leaves no trailer isn't counted, and neither is one whose trailer a squash merge dropped. Add in-house agents in `freshFileExplorer.aiCoAuthorEmails`. A commit counts whole, however much of it the agent wrote.

To see how the share grew, the time window has to reach back far enough: add a longer one to `freshFileExplorer.timeWindows`.

Off by default, because it needs the same line counts as *Lines changed*.

### Tests' share

Percentage of the lines changed in code files that were in tests. Per day, week or month it's a bar per bucket; per commit, a line over the last 50 commits.

Tests are told by name, by the usual conventions of each language: files like `cart.test.ts`, `cart_test.go`, `test_cart.py`, `CartTests.cs`, `CartSpec.scala` or `tests.rs`, benchmarks like `cart.bench.ts`, and anything in a folder like `tests/`, `__tests__/`, `e2e/`, `testdata/`, `benches/` or `Shop.Tests/`. Docs, data, translations, SQL and snapshots count on neither side. Tests written inside source files, as in Rust and Zig, count as source. Code kept as test data, like a compiler's sample inputs, counts as tests.

It measures where the work went, not how well the code is covered.

Off by default, because it needs the same line counts as *Lines changed*.

### Unique authors *(commit mode only)*

Rolling count of distinct commit authors over a configurable window. Useful for spotting periods of concentrated vs. distributed contributions.

- **Window size**: Number of commits in the rolling window (default: 10).

### Author concentration *(commit mode only)*

Percentage of commits attributable to the top-X most active authors within the rolling window. High concentration means a few people are doing most of the work.

- **Top X**: Number of top authors to include (default: 1).

### Commit velocity

Number of commits that share the same calendar day (in commit mode) or the commit count per bucket (in aggregated modes). Spikes indicate bursts of activity.

### Churn rate

Files changed as a percentage of total files in the repository. High churn on a large codebase may signal instability or a major refactor.

### Commit size

Size of the typical commit, in lines or files. Per day, week or month it's the median of the bucket's commits; per commit, the median of a rolling window. A median, because a single huge commit can make the average ten times larger than most commits are.

- **Unit**: lines (default) or files. Lines leave out lockfiles and generated files, and a commit that changed nothing else has no size. Files need no counting, so they show at once.
- **Window size**: Number of commits in the rolling window (default: 10).

### Hotspots

![Files as dots, by commits and lines changed; the hottest are red and named](img/codestonks-hotspots.png)

The files that keep being rewritten. One dot per file changed at least twice: further right the more commits changed it, higher the more lines they added and deleted. Both axes are logarithmic. The hottest files (commits × lines) are red and named. Hover a dot for its numbers, click it for its File History.

It covers the range on the time axis, so zooming into a period shows that period's hotspots. A renamed file counts under its current name. Lockfiles, generated files and files that no longer exist are left out.

Off by default, because it needs the same line counts as *Lines changed*.

### Activity heatmap *(commit mode only)*

![Commits by weekday and hour, with the workday outlined](img/activity-heatmap-chart.png)

A 7×24 grid showing when commits land, broken down by day of week (rows) and hour of day (columns), in each committer's local time. Stronger cells = more commits at that time.

Useful for spotting:
- **Crunch patterns** — late night or weekend bursts
- **Work rhythm** — morning vs. afternoon commit tendencies

Because it uses local time, a team spread across timezones that works 9–5 lands in the same cells, so it doesn't show where contributors are.

The workday outline (default 8–16, Mon–Fri) marks normal hours, author chips limit the grid to selected people, and clicking a cell copies its commit hashes.

The heatmap reflects the currently visible data (respecting the time window and any zoom applied to the chart).

## Comparing repos

Tick **Compare repos**, then the repos in the list above it. Each gets its own color, shown next to its name, and these charts draw a line per repo instead of the selected repo's own chart: *Files in repo*, *AI-assisted share*, *Tests' share*, *Commit velocity*, *Churn rate* and *Commit size*. The other charts keep showing the selected repo.

It works per day, week or month, not per commit, because commits don't line up across repos. The time axis has every day, week or month in which any compared repo had commits. For the two shares and for commit size in lines, the commits of every ticked repo are counted, one repo after the other.

## Interactions

| Action | Effect |
|--------|--------|
| **Drag** on the chart | Select a range to zoom in (or pick a level from the zoom dropdown) |
| **Double-click** | Zoom out one level |
| **Shift + scroll** | Pan horizontally when there are more points than Max ticks |
| **Hover** | Tooltip with detailed stats for that point |
| **Click commit hash** in watchlist | Opens that commit in the editor |
| **Click a commit dot** on the chart | Opens that commit |

## Max ticks

Controls the maximum number of data points rendered at once before panning kicks in. Lower values improve responsiveness of the chart. Default: 1000.
