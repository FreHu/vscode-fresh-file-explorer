# CodeStonks

CodeStonks charts how your repository evolves over time — stacked, interactive time-series charts showing repo growth, contributor patterns, and where churn is piling up.

It doesn't actually do anything stonks-related; TradingView was just the inspiration for the UI. Most charts reuse the local git history the extension already loads at startup for your configured time windows, plus a single `git ls-tree` per repo for the starting file count. If you turn on any of the line-based charts (*Lines changed*, *Lines in repo*, *AI-assisted share*, *Tests' share*, *Hotspots*, or *Commit size* in lines), it also runs `git log --numstat` in the background.

![One repo compared with two others: AI-assisted share, tests' share and commits per month](img/codestonks-compare.png)

Open it from the Fresh Files `...` menu or run the *CodeStonks* command. Your choices are saved per workspace, and the save icon exports the current view as SVG.

## Watchlist

The right sidebar lists the repositories in your workspace. Click one to chart it.

| Column | Description |
|--------|-------------|
| **Repo** | Repository name. Click to select. |
| **Δ Files** | Last commit's file breakdown: `+added` `~modified` `-deleted`, color-coded. |

Under each repo name you'll see the **last commit hash** (clickable to open the commit) and its **message**.

### Controls

- **Time window** — How far back to look, taken from your configured time windows.
- **X-axis mode** — `Per commit` plots every commit on its own. `Per day/week/month` groups commits into calendar buckets.

## Chart sections

Toggle sections on or off from the sidebar. They stack vertically and share a single time axis. Click a section's title to maximize it, then click again or press `Esc` to restore the rest.

### Files in repo

Cumulative file count over time. A steady climb means the repo is growing; a flat line means code is changing without much net new file creation.

### Lines in repo

![Weekly candlesticks of a repo's size, above the lines changed each week](img/codestonks-lines.png)

An experiment added one week and removed the next shows up as a tall green candle followed by a tall red one. Later in the year, a smaller one was added and reverted inside the same week — only the wick gives it away.

Total lines in the repository, skipping lockfiles and generated files. In per-commit mode it's a line. Per day, week, or month it becomes a candlestick chart:

- **Body** — goes from the size before the bucket's first commit to the size after its last. Green means the repo grew (or stayed flat), red means it shrank.
- **Wick** — marks the highest and lowest sizes reached during that bucket. A long wick on a short body means a lot of code went in and came right back out.

It counts the repo size at `HEAD` first and walks backwards commit by commit, so the chart fills in from the right. In repos with heavy merge histories, older points are approximate since parallel branch changes get lined up by date.

### Files changed

Bar chart of files touched per commit (or per bucket). Green bars indicate net additions (or modifications only); red bars indicate net deletions.

### Lines changed

Stacked bars of lines added (green) and deleted (red) per commit or bucket. Lockfiles and files marked `linguist-generated` or `gitlab-generated` in `.gitattributes` are excluded, and merge commits count as zero.

To keep one huge commit from squashing the rest of the chart, the vertical scale can cap below outliers — bars with an arrow on top were clipped, and hovering shows the real counts.

Because git has to diff every commit in the time window, counting only runs while a line-based section is enabled, newest commits first, and the label shows how many commits are left. Results are cached for the rest of your VS Code session so each commit is only counted once.

### AI-assisted share

![AI-assisted share, tests' share and commit size per month](img/codestonks-shares.png)

Share of changed lines that came from commits with an AI agent listed as a co-author. In day, week, or month mode it draws a bar per bucket; in commit mode it plots a rolling line over the last 50 commits. The scale is always 0–100%.

Detection is based on `Co-authored-by` trailers, so treat this as a lower bound: agents that don't leave a trailer (or commits where a squash merge stripped it) won't be counted. You can add custom agent emails via `freshFileExplorer.aiCoAuthorEmails`. Note that if a commit has an AI co-author, all of its lines count toward the AI share regardless of who wrote which part.

If you want to see the trend over a longer stretch, make sure you have a wide enough window in `freshFileExplorer.timeWindows`.

### Tests' share

Share of changed code lines that were in test files. Draws a bar per bucket in day, week, or month mode, or a rolling line over the last 50 commits in commit mode.

It recognizes test files using standard naming conventions across languages — things like `cart.test.ts`, `cart_test.go`, `test_cart.py`, `CartTests.cs`, `CartSpec.scala`, or `tests.rs`, benchmarks like `cart.bench.ts`, and anything inside folders like `tests/`, `__tests__/`, `e2e/`, `testdata/`, `benches/`, or `Shop.Tests/`. Docs, data files, translations, SQL, and snapshots are left out of both sides. Keep in mind that inline tests inside source files (common in Rust and Zig) get counted as source, while source-like test fixtures (like sample inputs for a compiler) get counted as tests. And since this is purely commit churn, it tells you how much work is going into tests — not how good your test coverage actually is.

### Unique authors *(commit mode only)*

Rolling count of distinct commit authors over a configurable window, handy for seeing when work spreads across a team versus narrowing to a few people.

- **Window size**: Number of commits in the rolling window (default: 10).

### Author concentration *(commit mode only)*

Percentage of commits made by the top-X most active authors within the rolling window.

- **Top X**: Number of top authors to include (default: 1).

### Commit velocity

Commits on the same calendar day (in commit mode) or total commits per bucket (in aggregated modes). Useful for spotting bursts of activity.

### Churn rate

Files changed as a percentage of the total files in the repository. Spikes on a large repo usually point to a broad refactor or unstable area.

### Commit size

Typical commit size, measured in lines or files. Per day, week, or month it shows the median commit in each bucket; per commit it's a rolling median. It uses the median rather than the average so one giant commit doesn't make typical commits look ten times larger than they are.

- **Unit**: `lines` (default) or `files`. Line mode skips lockfiles and generated files, and commits that only touched those are left out of the calculation. File mode doesn't need line counting, so it renders immediately.
- **Window size**: Number of commits in the rolling window (default: 10).

### Hotspots

![Files as dots, by commits and lines changed; the hottest are red and named](img/codestonks-hotspots.png)

Shows the files that keep getting rewritten. Every file changed at least twice gets a dot: further right means more commits, higher up means more lines added and deleted (both axes are logarithmic). The hottest files by `commits × lines` are highlighted in red and labeled. Hover a dot to see the exact numbers, or click it to open the file's history.

Hotspots follow whatever range is currently on the time axis, so zooming in lets you inspect a specific period. Renames are followed and grouped under the current filename; lockfiles, generated files, and deleted files are skipped.

### Activity heatmap *(commit mode only)*

![Commits by weekday and hour, with the workday outlined](img/activity-heatmap-chart.png)

A 7×24 grid of commit activity by day of week and hour of day, using each committer's local timezone. Darker cells mean more commits during that hour.

It's mainly good for spotting crunch (late-night or weekend spikes) and general working rhythm (morning vs. afternoon peaks). Because timestamps stay in each committer's local time, a distributed team working 9–5 all lands in the same cells rather than spreading out by geography.

The workday outline (default 8–16, Mon–Fri) highlights standard hours, author chips filter down to specific people, and clicking a cell copies its commit hashes to the clipboard. Like *Hotspots*, it reflects the current time window and zoom level.

## Comparing repos

Check **Compare repos**, then tick the repositories you want to overlay. Each gets a color swatch next to its name and plots as its own line across these charts: *Files in repo*, *AI-assisted share*, *Tests' share*, *Commit velocity*, *Churn rate*, and *Commit size*. The remaining charts keep showing whichever repo is currently selected.

Comparison mode only works in day, week, or month mode (individual commits don't line up across repos), and the time axis spans every bucket where any compared repo had commits. For the share charts and line-based commit size, commits are counted one repo at a time in the background.

## Interactions

| Action | Effect |
|--------|--------|
| **Drag** on the chart | Zoom into a time range (or pick one from the zoom dropdown) |
| **Double-click** | Zoom back out one level |
| **Shift + scroll** | Pan horizontally when there are more points than Max ticks |
| **Hover** | Show detailed stats for that point |
| **Click a commit hash** in watchlist | Open that commit in the editor |
| **Click a commit dot** on the chart | Open that commit |

## Max ticks

Caps how many data points are drawn at once before horizontal panning kicks in. Lower values keep the chart snappier on long histories. Default: 1000.
