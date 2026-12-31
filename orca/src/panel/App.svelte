<script lang="ts">
  import type { BotProjects, CompareAnswer, FileRow, RepoFiles, RepoPath, RepoRefs } from 'orca'
  import type { OrcaFrameApi } from 'orca/frame'
  import type { CommitDisplayOptions } from '../../../src/webview/messages'
  import type { TimeWindow } from '../../../src/fresh-files/timeWindowUtils'
  import { displayOptions, fileNesting, showsLineChanges, timeWindows } from '../displaySettings'
  import FileTree from './FileTree.svelte'
  import ContextMenu from './ContextMenu.svelte'
  import ComparisonRow from './ComparisonRow.svelte'
  import RefField from './RefField.svelte'
  import WorkspacePicker from './WorkspacePicker.svelte'
  import ProjectPicker from './ProjectPicker.svelte'
  import { onlyRemoved } from './projectChoice'
  import { filesUnder, folderOfKey, menuFor, subtreeKeys, type MenuAction, type MenuItem } from './menu'
  import { plural } from '../../../src/utils/plural'
  import { buildTree, heatLevel, spanDays, visibleRows, type VisibleRow } from './rows'
  import { diffRequestFor } from '../diff/request'
  import { coerceGroupingMode, GROUPING_MODE_OPTIONS, type GroupingMode } from '../../../src/fresh-files/groupingMode'
  import { singleFlight } from './singleFlight'
  import { linesKey, messageKey } from './tooltips'
  import { requestPaged } from '../pagedRequest'
  import { unpackRepoFiles, type WireRepoFiles } from '../wire'
  import { filterRepos, searchTerms } from './search'
  import { commitComparison, comparisonsKey, comparisonTree, leftOut, newComparisonId, onlyRepoOf, readComparisons, splitScope, type Comparison } from './comparisons'

  type TabName = 'compare' | 'fresh'
  type Load = { state: 'idle' } | { state: 'loading' } | ({ state: 'done'; repos: RepoFiles[] } & Partial<CompareAnswer>) | { state: 'failed'; message: string }

  const orca = (window as unknown as { orca: OrcaFrameApi }).orca

  /** Asks often enough that a worker Orca stopped while idle is back watching within this time. */
  const WATCH_CHECK_MS = 30_000
  /**
   * Shifts a comparison's files right, in pixels, so their first chevrons sit one tree level (12px)
   * right of the comparison's own: its row starts 8px in and its chevron button is 24px wide.
   */
  const NESTED_INDENT = 20

  // Choices survive a restart in the frame's own localStorage (per plugin in Orca).
  const saved = (key: string, fallback: string): string => localStorage.getItem(`ffe.${key}`) ?? fallback
  let tab = $state<TabName>(saved('tab', 'compare') === 'fresh' ? 'fresh' : 'compare')
  /** Each tab keeps its own grouping, as the extension's two views do. */
  let grouping = $state<Record<TabName, GroupingMode>>({
    compare: coerceGroupingMode(saved('grouping.compare', '')),
    fresh: coerceGroupingMode(saved('grouping.fresh', '')),
  })
  $effect(() => localStorage.setItem('ffe.grouping.compare', grouping.compare))
  $effect(() => localStorage.setItem('ffe.grouping.fresh', grouping.fresh))
  /** Colours file names by age, as the extension's file heatmap does in the Explorer. */
  let heatmap = $state(saved('heatmap', 'false') === 'true')
  $effect(() => localStorage.setItem('ffe.heatmap', String(heatmap)))
  /** Lists the Compare tab's comparisons; an earlier version saved one as `source` and `target`. */
  /** Names the focused workspace's folder: each keeps its own comparisons, saved under it. */
  let workspaceRoot = $state<string | null>(null)
  /**
   * Reads a workspace's saved comparisons. One never used starts from 0.3.1's single saved pair,
   * after "what this branch adds" when it's on a branch forked from `base`.
   */
  const comparisonsOf = (root: string | null, base?: string) =>
    readComparisons(root ? localStorage.getItem(comparisonsKey(root)) : null, { source: saved('source', ''), target: saved('target', 'HEAD~10') }, base)
  let comparisons = $state<Comparison[]>(comparisonsOf(null))
  $effect(() => {
    if (workspaceRoot) localStorage.setItem(comparisonsKey(workspaceRoot), JSON.stringify(comparisons))
  })
  /** The chosen window by its label (`1 day`, `3 hours`), so it survives the setting's list changing. */
  let windowLabel = $state(saved('window', ''))
  let windows = $state<TimeWindow[]>(timeWindows({}))
  /** Picks the chosen window, or one day when it's gone from the list, or the shortest. */
  const currentWindow = $derived(
    windows.find(w => w.label === windowLabel)
      ?? windows.find(w => w.type === 'historical' && w.days >= 1)
      ?? windows[windows.length - 1],
  )
  $effect(() => localStorage.setItem('ffe.tab', tab))
  $effect(() => localStorage.setItem('ffe.window', currentWindow.label))

  let workspaceName = $state<string | null>(null)
  /** Names the branch the workspace has checked out, beside its name; unset when it has no one branch. */
  let workspaceBranch = $state<string | undefined>()
  /** Names the projects shown in a bot's workspace, or `all`; unset in any other. */
  let botProjects = $state<'all' | string[] | undefined>()
  let choosingProjects = $state(false)
  /** Says why a bot's workspace has nothing to read: no project chosen, or no repo in those. */
  let botEmpty = $state<string | null>(null)
  let freshLoad = $state<Load>({ state: 'idle' })
  /** Holds each comparison's files by its id. */
  let compareLoads = $state<Record<string, Load>>({})
  /** Marks which tab's list predates the last change, so switching to it reloads. */
  const stale: Record<TabName, boolean> = { compare: false, fresh: false }
  let collapsed = $state(new Set<string>())
  /** Filters the tree by path; empty shows everything. */
  let query = $state('')
  /**
   * Folds folders while searching, apart from `collapsed`: a search opens every folder, and
   * clearing it brings back what was folded before.
   */
  let searchCollapsed = $state(new Set<string>())
  let searchBox: HTMLInputElement | undefined = $state()
  let selected = $state<string | undefined>()
  let notice = $state<string | null>(null)
  /** Confirms a copy for a moment: copying has no other visible result. */
  let toast = $state<string | null>(null)
  let toastTimer: ReturnType<typeof setTimeout> | undefined
  let menu = $state<{ key: string; x: number; y: number; items: MenuItem[] } | null>(null)
  /** Asks before an action that can't be undone; `run` does it. */
  let confirming = $state<{ title: string; detail: string; verb: string; run: () => Promise<void> } | null>(null)
  let display = $state<CommitDisplayOptions>(displayOptions({}))
  let showLines = $state(true)
  /** Nests related files, and names the setting's rules that were skipped. */
  let nestingSetting = $state.raw(fileNesting({}, false))
  const nesting = $derived(nestingSetting.nesting)
  /** Windows and macOS file names match whatever their case, as in VS Code's nesting. */
  const ignoreCase = /Win|Mac/.test(navigator.platform)
  const readSettings = () => orca.settings.get().then(all => {
    display = displayOptions(all)
    const linesTurnedOn = !showLines && showsLineChanges(all)
    showLines = showsLineChanges(all)
    nestingSetting = fileNesting(all, ignoreCase)
    const before = currentWindow.label
    windows = timeWindows(all)
    if ((currentWindow.label !== before || linesTurnedOn) && freshLoad.state !== 'idle') {
      void loaders.fresh(false)
    }
  }, () => undefined)

  /** Sums up the Compare tab's loads as one, for the search count and the heatmap's span: every loaded comparison's repos. */
  function compareSummary(): Load {
    return { state: 'done', repos: comparisons.flatMap(c => { const l = compareLoads[c.id]; return l?.state === 'done' ? l.repos : [] }) }
  }
  const current = $derived(tab === 'fresh' ? freshLoad : compareSummary())
  const terms = $derived(searchTerms(query))
  const shownRepos = $derived(current.state === 'done' ? filterRepos(current.repos, terms) : [])
  const foldedNow = $derived(terms.length ? searchCollapsed : collapsed)
  /** Lists each comparison's rows on screen: none while it's folded or still loading. */
  const sections = $derived(comparisons.map(c => {
    const load = compareLoads[c.id]
    const shown = load?.state === 'done' ? { ...load, repos: filterRepos(load.repos, terms) } : load
    const tree = foldedNow.has(`c:${c.id}`) ? [] : comparisonTree(c.id, shown, grouping.compare, nesting)
    return { comparison: c, load, tree, rows: visibleRows(tree, foldedNow) }
  }))
  const tree = $derived(tab === 'fresh' ? buildTree(shownRepos, grouping.fresh, nesting) : sections.flatMap(s => s.tree))
  const fileCount = (repos: readonly RepoFiles[]) => repos.reduce((n, r) => n + r.files.length, 0)
  const totalFiles = $derived(current.state === 'done' ? fileCount(current.repos) : 0)
  const shownFiles = $derived(fileCount(shownRepos))
  /** Finds the repos a row's file came from: its comparison's, or the Fresh tab's. */
  function reposOf(key: string): RepoFiles[] {
    const load = tab === 'fresh' ? freshLoad : compareLoads[splitScope(key).id ?? '']
    return load?.state === 'done' ? load.repos : []
  }
  // The Fresh tab scales over its time window, as the extension does; Compare has none, so over its oldest file.
  const heatDays = $derived(current.state !== 'done' ? 0
    : tab === 'fresh' && currentWindow.type === 'historical' ? currentWindow.days
    : spanDays(current.repos))
  const heat = $derived(heatmap ? (date: number | undefined) => heatLevel(date, heatDays) : undefined)
  const rows = $derived(tab === 'fresh' ? visibleRows(tree, foldedNow) : sections.flatMap(s => s.rows))
  // In Compare, a failing repo says so under its own comparison.
  const failedRepos = $derived(tab === 'fresh' && current.state === 'done' ? current.repos.filter(r => r.error) : [])
  const fileRows = $derived(new Map(rows.flatMap(r => (r.kind === 'file' ? [[r.key, r.row] as [string, FileRow]] : []))))

  /** Holds full commit messages by `messageKey`: the loaded rows carry only what git log's one line gives. */
  let commitMessages = $state<Record<string, string>>({})
  /** Remembers the commits already asked for, answered or not, so a failing one isn't asked again on every change. */
  const askedMessages = new Set<string>()
  // Loads the messages of the commit rows on screen, one request per repo, before anyone hovers one.
  $effect(() => {
    const byRepo = new Map<string, string[]>()
    for (const row of rows) {
      if (row.kind !== 'group' || !row.commit?.commit) continue
      const key = messageKey(row.commit.repo, row.commit.commit)
      if (askedMessages.has(key)) continue
      askedMessages.add(key)
      byRepo.set(row.commit.repo, [...(byRepo.get(row.commit.repo) ?? []), row.commit.commit])
    }
    for (const [repo, commits] of byRepo) {
      orca.plugin.request('commit.messages', { repo, commits }).then(({ messages }) => {
        commitMessages = { ...commitMessages, ...Object.fromEntries(Object.entries(messages).map(([hash, text]) => [messageKey(repo, hash), text])) }
      }, () => undefined)
    }
  })

  /** Holds the lines of commits' changes shown so far, by `linesKey`. A commit never changes, so they stay. */
  let commitLines = $state.raw<Record<string, [number, number]>>({})
  /** Remembers the changes already asked for, so one git can't count isn't asked again. */
  const askedLines = new Set<string>()
  function loadLines(need: FileRow[]): void {
    const byRepo = new Map<string, { commit: string; path: string }[]>()
    for (const row of need) {
      const key = linesKey(row)
      if (!row.commit || askedLines.has(key)) continue
      askedLines.add(key)
      byRepo.set(row.repo, [...(byRepo.get(row.repo) ?? []), { commit: row.commit, path: row.path }])
    }
    for (const [repo, files] of byRepo) {
      orca.plugin.request('commit.lines', { repo, files }).then(({ lines }) => {
        commitLines = { ...commitLines, ...Object.fromEntries(files.flatMap((f, i) => { const l = lines[i]; return l ? [[linesKey({ repo, ...f }), l]] : [] })) }
      }, () => { for (const f of files) askedLines.delete(linesKey({ repo, ...f })) })
    }
  }

  /** Rebuilds the full rows of a Fresh or Compare answer, which travels packed (wire.ts). */
  const unpacked = <T extends { repos: WireRepoFiles[] }>(answer: T): Omit<T, 'repos'> & { repos: RepoFiles[] } => ({ ...answer, repos: answer.repos.map(unpackRepoFiles) })

  function message(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
  }

  /** Runs `request` into the load `get` reads and `set` writes; quiet keeps the old list on screen meanwhile. */
  function loader(get: () => Load | undefined, set: (load: Load) => void, request: () => Promise<{ repos: RepoFiles[] } & Partial<CompareAnswer>>) {
    return singleFlight<boolean>(async quiet => {
      if (!quiet || get()?.state !== 'done') {
        set({ state: 'loading' })
      }
      try {
        const answer = await request()
        set({ ...answer, state: 'done', repos: answer.repos.filter(r => !removedRepos.has(r.repo)) })
      } catch (error) {
        set({ state: 'failed', message: message(error) })
      }
    })
  }

  const repoNamed = (name: string | undefined): string | undefined => workspaceRepos.find(r => r.name === name)?.path
  /** Says whether a comparison's repo has left the workspace, as when its project is taken out of a bot's view. */
  const repoGone = (c: Comparison): boolean => c.repo !== undefined && !workspaceRepos.some(r => r.path === c.repo)
  /** Marks comparisons whose refs were just typed or picked: if only one repo has them, they are tied to it. */
  const justEdited = new Set<string>()

  /** Reads one comparison's files as its refs are now, so a queued rerun picks up edited ones. */
  async function readComparison(id: string): Promise<CompareAnswer> {
    const c = comparisons.find(c => c.id === id)
    if (!c?.target || repoGone(c)) return { repos: [], missing: [], same: [] }
    const { source, target, repo } = c
    const answer = unpacked(await requestPaged(orca, 'compare.load', { source, target, ...(repo ? { repo } : {}) }))
    const now = comparisons.find(c => c.id === id)
    // Edited again meanwhile: the reload that follows settles it.
    if (now?.source !== source || now.target !== target || now.repo !== repo || !justEdited.delete(id) || repo) return answer
    const only = repoNamed(onlyRepoOf(answer))
    if (!only) return answer
    comparisons = comparisons.map(c => (c.id === id ? { ...c, repo: only } : c))
    return { ...answer, missing: [], same: [] }
  }

  /** Holds one single-flight loader per comparison, made on first use. */
  const comparisonLoaders = new Map<string, (quiet: boolean) => Promise<void>>()
  function loadComparison(id: string, quiet: boolean): Promise<void> {
    let load = comparisonLoaders.get(id)
    if (!load) {
      // Two workspaces can both have a comparison `main`: an answer that arrives after a switch is dropped.
      const root = workspaceRoot
      load = loader(() => compareLoads[id], l => { if (workspaceRoot === root && comparisons.some(c => c.id === id)) compareLoads[id] = l }, () => readComparison(id))
      comparisonLoaders.set(id, load)
    }
    return load(quiet)
  }

  const loaders: Record<TabName, (quiet: boolean) => Promise<void>> = {
    compare: async quiet => {
      stale.compare = false
      await Promise.all(comparisons.map(c => loadComparison(c.id, quiet)))
    },
    // days 0 asks for pending changes only.
    fresh: (() => {
      const load = loader(() => freshLoad, l => (freshLoad = l), () => requestPaged(orca, 'fresh.load', { days: currentWindow.type === 'historical' ? currentWindow.days : 0 }).then(unpacked))
      return quiet => { stale.fresh = false; return load(quiet) }
    })(),
  }

  /** Holds the workspace's repos as last read. */
  let workspaceRepos = $state.raw<RepoPath[]>([])
  /** Names the repos taken out of the lists since, so a load already on its way doesn't bring them back. */
  const removedRepos = new Set<string>()
  /** Takes repos out of both tabs' lists without reading git. */
  function dropRepos(names: readonly string[]): void {
    for (const name of names) removedRepos.add(name)
    const without = (load: Load): Load => (load.state === 'done' ? { ...load, repos: load.repos.filter(r => !removedRepos.has(r.repo)) } : load)
    freshLoad = without(freshLoad)
    compareLoads = Object.fromEntries(Object.entries(compareLoads).map(([id, load]) => [id, without(load)]))
  }

  /** Holds the bot whose projects the open list shows, so its choice isn't saved to one focused since. */
  let choosingFor = ''
  async function loadProjects() {
    const answer = await orca.plugin.request('bot.projects')
    choosingFor = answer.bot
    return answer
  }

  async function chooseProjects(chosen: BotProjects): Promise<void> {
    try {
      await orca.plugin.request('bot.choose', { bot: choosingFor, chosen })
      notice = null
    } catch (error) {
      notice = `The choice of projects wasn't saved: ${message(error)}`
      return
    }
    forgetRefs()
    await loadWorkspace(true)
  }

  /** Reads the workspace and the tab on screen. `reuse` keeps what is loaded when repos only left the view. */
  async function loadWorkspace(reuse = false): Promise<void> {
    const answer = await orca.plugin.request('workspace.current', { reuse }).catch(error => ({ error: message(error) }))
    if ('error' in answer) {
      // A workspace with no repo still names itself, so the picker stays to switch away from it.
      workspaceName = 'name' in answer ? answer.name ?? null : null
      workspaceBranch = undefined
      botProjects = undefined
      botEmpty = null
      workspaceRepos = []
      const failed: Load = { state: 'failed', message: answer.error }
      freshLoad = failed
      compareLoads = Object.fromEntries(comparisons.map(c => [c.id, failed]))
      return
    }
    workspaceName = answer.name
    workspaceBranch = answer.branch
    botProjects = answer.bot?.projects
    botEmpty = !botProjects || answer.repos.length ? null
      : botProjects.length ? 'No git repository in the chosen projects.'
      : "Choose the projects this bot works on to see their changes here."
    const removed = reuse && answer.root === workspaceRoot ? onlyRemoved(workspaceRepos, answer.repos) : undefined
    workspaceRepos = answer.repos
    if (removed) {
      dropRepos(removed)
      return
    }
    removedRepos.clear()
    if (answer.root !== workspaceRoot) {
      // Another workspace: its own comparisons, read fresh; the old ones' files and loaders go.
      comparisons = comparisonsOf(answer.root, answer.base)
      workspaceRoot = answer.root
      compareLoads = {}
      comparisonLoaders.clear()
      choosingProjects = false
      selected = undefined
    }
    stale.compare = true
    stale.fresh = true
    // A commit File History asked to show while the panel was closed comes in now.
    if (!(await takeWaitingCommit())) await loaders[tab](false)
  }

  /**
   * Adds the commit File History asked to show, if one waits for this workspace, as its own
   * comparison on the Compare tab. Says whether there was one.
   */
  async function takeWaitingCommit(): Promise<boolean> {
    const { commit } = await orca.plugin.request('commit.take').catch(() => ({ commit: undefined }))
    if (!commit) return false
    showTab('compare')
    addComparison(commit.sha, `${commit.sha}^`, commit.label, commit.repo)
    return true
  }

  function showTab(name: TabName): void {
    tab = name
    const idle = name === 'fresh' ? freshLoad.state === 'idle' : comparisons.some(c => !compareLoads[c.id] || compareLoads[c.id].state === 'idle')
    if (stale[name] || idle) {
      void loaders[name](true)
    }
  }

  /** Holds the Compare fields' choices; null until first read, and after the workspace changes. */
  let refList = $state<RepoRefs[] | null>(null)
  /** Counts ref reads, so an answer for a workspace no longer focused is dropped. */
  let refRead = 0
  let refsReading = false
  /**
   * Reads the refs each time a field's list opens, showing the last answer meanwhile: a commit,
   * checkout or fetch may have moved them, and two cheap git reads beat tracking every cause.
   */
  function loadRefs(): void {
    if (refsReading) return
    refsReading = true
    const read = ++refRead
    orca.plugin.request('refs.list').then(
      answer => { if (read === refRead) refList = answer.repos },
      error => { if (read === refRead) refList = [{ repo: '', refs: [], commits: [], error: message(error) }] },
    ).finally(() => { if (read === refRead) refsReading = false })
  }
  function forgetRefs(): void {
    refRead++
    refsReading = false
    refList = null
  }

  /** Gives one comparison new refs or another repo and reloads it alone; with new refs its label no longer fits, so it goes. */
  function changeComparison(id: string, source: string, target: string, repo: string | undefined): void {
    const before = comparisons.find(c => c.id === id)
    const label = before?.source === source && before.target === target ? before.label : undefined
    // "All repos" chosen by hand stays chosen.
    if (before?.repo !== repo) justEdited.delete(id)
    else justEdited.add(id)
    comparisons = comparisons.map(c => (c.id === id ? { id, source, target, ...(label ? { label } : {}), ...(repo ? { repo } : {}) } : c))
    void loadComparison(id, false)
  }

  /** Unfolds a comparison and scrolls its row into view. */
  function showComparison(id: string, focusTarget: boolean): void {
    updateCollapsed(next => next.delete(`c:${id}`))
    queueMicrotask(() => {
      const row = document.querySelector(`[data-comparison="${CSS.escape(id)}"]`)
      row?.scrollIntoView({ block: 'nearest' })
      if (focusTarget) row?.querySelector<HTMLInputElement>('input[aria-label="Against"]')?.focus()
    })
  }

  /**
   * Adds a comparison below the others. An empty target leaves a blank row for you to fill in;
   * a filled one loads at once, or shows the existing comparison with the same refs. `inRepo` is the
   * path of the repo to run in.
   */
  function addComparison(source: string, target: string, label?: string, inRepo?: string): void {
    const repo = workspaceRepos.length > 1 ? inRepo : undefined
    const same = target && comparisons.find(c => c.source === source && c.target === target && c.repo === repo)
    if (same) {
      showComparison(same.id, false)
      return
    }
    const id = newComparisonId(comparisons)
    comparisons = [...comparisons, { id, source, target, ...(label ? { label } : {}), ...(repo ? { repo } : {}) }]
    justEdited.add(id)
    if (target) void loadComparison(id, false)
    showComparison(id, !target)
  }

  /** Shows the Add commit picker. */
  let pickingCommit = $state(false)
  let commitDraft = $state('')
  function openCommitPicker(): void {
    commitDraft = ''
    pickingCommit = true
    queueMicrotask(() => document.querySelector<HTMLInputElement>('.add-commit input')?.focus())
  }
  /** Adds the picked or typed commit as its own change; nothing picked closes the picker. */
  function addPickedCommit(repo?: string): void {
    if (!pickingCommit) return
    const picked = commitDraft.trim()
    pickingCommit = false
    if (!picked) return
    const recent = (refList ?? []).flatMap(r => r.commits.map(c => ({ ...c, repo: repoNamed(r.repo) })))
    const c = commitComparison(picked, recent)
    addComparison(c.source, c.target, c.label, repoNamed(repo) ?? c.repo)
  }

  /** Removes a comparison; the last one always stays, so the tab has something to compare. */
  function removeComparison(id: string): void {
    if (comparisons.length < 2) return
    comparisons = comparisons.filter(c => c.id !== id)
    const { [id]: _removed, ...rest } = compareLoads
    compareLoads = rest
    comparisonLoaders.delete(id)
  }

  /** Changes the folded folders of the view on screen: the search's own while searching. */
  function updateCollapsed(change: (next: Set<string>) => void): void {
    const next = new Set(terms.length ? searchCollapsed : collapsed)
    change(next)
    if (terms.length) searchCollapsed = next
    else collapsed = next
  }

  function toggle(key: string): void {
    updateCollapsed(next => {
      if (!next.delete(key)) next.add(key)
    })
  }

  function setQuery(text: string): void {
    query = text
    searchCollapsed = new Set()
  }

  /** Escape clears the box; Down moves to the first file, and Enter opens its diff. */
  function onSearchKey(event: KeyboardEvent): void {
    if (event.key === 'Escape' && query) {
      event.preventDefault()
      setQuery('')
      return
    }
    if (event.key !== 'ArrowDown' && !(event.key === 'Enter' && query)) return
    const first = rows.find(r => r.kind === 'file')
    if (!first) return
    event.preventDefault()
    selected = first.key
    if (event.key === 'Enter') void open(first.key, 'diff')
    else document.querySelector<HTMLElement>('.tree')?.focus()
  }

  /** Ctrl+F (Cmd+F) anywhere in the panel goes to the search box. */
  function onPanelKey(event: KeyboardEvent): void {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
      event.preventDefault()
      searchBox?.focus()
      searchBox?.select()
    }
  }

  function showToast(text: string): void {
    toast = text
    clearTimeout(toastTimer)
    toastTimer = setTimeout(() => (toast = null), 2000)
  }

  /** Copies through the panel's clipboard, or through the OS when Orca's frame refuses it. */
  async function copy(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      const answer = await orca.plugin.request('file.act', { action: 'clipboard', text })
      if (!answer.ok) {
        notice = `Couldn't copy: ${answer.reason ?? 'unknown reason'}`
        return
      }
    }
    showToast(`Copied ${text.length > 60 ? `…${text.slice(-58)}` : text}`)
  }

  function openMenu(key: string, x: number, y: number): void {
    const row = rows.find(r => r.key === key)
    if (!row) return
    const repo = row.kind === 'file' ? reposOf(key).find(r => r.repo === row.row.repo) : undefined
    const items = menuFor(row, { tab, hasBase: Boolean(repo?.base) })
    if (items.length) menu = { key, x, y, items }
  }

  /**
   * Asks before discarding every file in a Pending changes group: the ones on screen, so a search
   * narrows what goes. Says how many go back to their committed state and how many are deleted.
   */
  function confirmDiscardAll(key: string): void {
    const files = filesUnder(tree, key).filter(f => f.pending)
    if (files.length === 0) return
    const deleted = files.filter(f => f.status === 'U' || f.status === 'A').length
    const reverted = files.length - deleted
    const repo = files[0].repo
    confirming = {
      title: `Discard all ${plural(files.length, 'pending change')}${repo ? ` in ${repo}` : ''}?`,
      detail: [
        reverted ? `${plural(reverted, 'file')} go${reverted === 1 ? 'es' : ''} back to the last commit; their changes, staged or not, are lost.` : '',
        deleted ? `${plural(deleted, 'new file')} ${deleted === 1 ? 'is' : 'are'} deleted: not committed, so git can't bring ${deleted === 1 ? 'it' : 'them'} back.` : '',
        terms.length ? 'Only the files the search shows.' : '',
      ].filter(Boolean).join(' '),
      verb: 'Discard All',
      run: async () => {
        const answer = await orca.plugin.request('file.act', {
          action: 'discardMany',
          repo,
          files: files.map(f => ({ path: f.path, status: f.status, ...(f.oldPath ? { oldPath: f.oldPath } : {}) })),
        })
        notice = answer.ok ? null : `${plural(answer.failed?.length ?? 0, 'file')} kept ${answer.failed?.length === 1 ? 'its' : 'their'} changes: ${answer.reason ?? 'unknown reason'}`
      },
    }
  }

  /** Runs one right-click entry on the row it was opened on. */
  async function pick(action: MenuAction): Promise<void> {
    const key = menu?.key
    menu = null
    if (!key) return
    if (action === 'expand' || action === 'collapse') {
      const keys = subtreeKeys(tree, key)
      updateCollapsed(next => {
        for (const k of keys) {
          if (action === 'expand') next.delete(k)
          else next.add(k)
        }
      })
      return
    }
    if (action === 'discardAll') {
      confirmDiscardAll(key)
      return
    }
    const file = fileRows.get(key)
    const where = file ? { repo: file.repo, path: file.path } : folderOfKey(key)
    if (!where) return
    const report = (answer: { ok: boolean; reason?: string }, what: string) => {
      notice = answer.ok ? null : `${what} failed: ${answer.reason ?? 'unknown reason'}`
    }
    switch (action) {
      case 'diff':
      case 'open':
      case 'history':
        await open(key, action === 'open' ? 'file' : action)
        return
      case 'openCommit':
        if (file?.commit) {
          // The commit's own change, as a comparison of its own beside the others: one diff per file, a click away.
          const sha = file.commit.slice(0, 12)
          showTab('compare')
          addComparison(sha, `${sha}^`, file.message?.split('\n')[0].trim(), repoNamed(file.repo))
        }
        return
      case 'copyRelative':
      case 'copyAbsolute': {
        const answer = await orca.plugin.request('file.act', { action: 'paths', ...where })
        if (answer.ok) await copy(action === 'copyRelative' ? answer.relative ?? '' : answer.absolute ?? '')
        else report(answer, 'Copy')
        return
      }
      case 'copyName':
        await copy(where.path.slice(where.path.lastIndexOf('/') + 1))
        return
      case 'copyUrl': {
        const answer = await orca.plugin.request('file.act', { action: 'remoteUrl', ...where, isDirectory: !file })
        if (answer.ok && answer.url) await copy(answer.url)
        else report(answer, 'Copy Remote URL')
        return
      }
      case 'reveal':
      case 'openDefault':
        report(await orca.plugin.request('file.act', { action, ...where }), action === 'reveal' ? 'Reveal' : 'Open')
        return
      case 'discard':
        if (file) {
          const untracked = file.status === 'U' || file.status === 'A'
          confirming = {
            title: untracked ? `Delete ${file.path}?` : `Discard changes to ${file.path}?`,
            detail: untracked ? "It isn't committed, so git can't bring it back." : 'Its uncommitted changes, staged or not, are lost.',
            verb: untracked ? 'Delete' : 'Discard',
            run: async () => report(await orca.plugin.request('file.act', { action: 'discard', repo: file.repo, path: file.path, status: file.status, ...(file.oldPath ? { oldPath: file.oldPath } : {}) }), 'Discard'),
          }
        }
        return
      case 'restoreBase': {
        const repo = file ? reposOf(key).find(r => r.repo === file.repo) : undefined
        if (file && repo?.base) report(await orca.plugin.request('file.act', { action: 'restoreBase', repo: file.repo, path: file.path, base: repo.base }), 'Restore')
        return
      }
      case 'resurrect':
        if (file?.commit) report(await orca.plugin.request('file.act', { action: 'resurrect', repo: file.repo, path: file.path, commit: file.commit }), 'Resurrect')
        return
    }
  }

  async function open(key: string, what: 'diff' | 'file' | 'history'): Promise<void> {
    const row = fileRows.get(key)
    if (!row) {
      return
    }
    let result: { opened: boolean; reason?: string }
    if (what === 'diff') {
      // Compare diffs against the comparison's own base; Fresh, and rows grouped by commit, against HEAD or the row's commit.
      const repo = reposOf(key).find(r => r.repo === row.repo)
      const view = tab === 'compare' && grouping.compare !== 'Commit Hash' && repo?.base ? { tab: 'compare' as const, base: repo.base, source: repo.source ?? 'HEAD' } : { tab: 'fresh' as const }
      result = await orca.plugin.request('diff.open', diffRequestFor(row, view))
    } else {
      result = await orca.plugin.request(what === 'file' ? 'file.open' : 'history.open', { repo: row.repo, path: row.path })
    }
    notice = result.opened ? null : `${row.path} didn't open: ${result.reason ?? 'unknown reason'}`
  }

  $effect(() => {
    // Each new subscriber first gets the current context, so this also does the first load.
    const workspace = orca.on('workspace.changed', () => { forgetRefs(); void loadWorkspace() })
    // A bot starts agents in new workspaces: their repos join its view, and a removed one's leave.
    const reread = () => { if (botProjects) { forgetRefs(); void loadWorkspace() } }
    const created = orca.on('workspace.created', reread)
    const removed = orca.on('workspace.removed', reread)
    void readSettings()
    const settings = orca.settings.onDidChange(() => void readSettings())
    const commitWaiting = orca.plugin.on('commit.waiting', () => void takeWaitingCommit())
    const changes = orca.plugin.on('repos.changed', change => {
      if (change.head) workspaceBranch = change.branch
      stale[tab === 'compare' ? 'fresh' : 'compare'] = true
      void loaders[tab](true)
    })
    // A restarted worker has no watch until something asks it for the workspace.
    // A load that failed while the worker restarted (an update, a reload) would otherwise stay
    // failed until the next file change: once the worker answers again, load the tab again.
    const timer = setInterval(() => {
      orca.plugin.request('watch.ensure').then(({ watching }) => {
        const failed = tab === 'fresh' ? freshLoad.state === 'failed' : comparisons.some(c => compareLoads[c.id]?.state === 'failed')
        if (watching && failed) {
          void loadWorkspace()
        }
      }, () => undefined)
    }, WATCH_CHECK_MS)
    return () => {
      workspace.dispose()
      created.dispose()
      removed.dispose()
      settings.dispose()
      changes.dispose()
      commitWaiting.dispose()
      clearInterval(timer)
    }
  })
</script>

<svelte:window onkeydown={onPanelKey} />

<div class="panel">
  <header>
    {#if workspaceName}
      <div class="workspace">
        <WorkspacePicker title={workspaceName}
          load={() => orca.plugin.request('workspace.list').then(answer => answer.workspaces)}
          onpick={id => void orca.plugin.request('workspace.open', { id }).then(answer => {
            notice = answer.opened ? null : `That workspace didn't open: ${answer.reason ?? 'unknown reason'}`
          })} />
        {#if botProjects}
          <ProjectPicker chosen={botProjects} bind:open={choosingProjects} load={loadProjects} onchoose={chosen => void chooseProjects(chosen)} />
        {:else if workspaceBranch}
          <span class="branch" title="Checked out: {workspaceBranch}"><i class="codicon codicon-git-branch"></i><span class="text">{workspaceBranch}</span></span>
        {/if}
      </div>
    {/if}
    <div class="tabs" role="tablist">
      <button role="tab" class={{ active: tab === 'compare' }} aria-selected={tab === 'compare'} onclick={() => showTab('compare')}>
        <i class="codicon codicon-git-compare"></i> Compare
      </button>
      <button role="tab" class={{ active: tab === 'fresh' }} aria-selected={tab === 'fresh'} onclick={() => showTab('fresh')}>
        <i class="codicon codicon-pulse"></i> Fresh
      </button>
    </div>
    <div class="controls">
      {#if tab === 'compare'}
        <button class="text-button" title="Add a comparison below the others, each with its own refs" onclick={() => addComparison('', '')}>
          <i class="codicon codicon-add"></i> Add comparison
        </button>
        <button class="text-button" title="Pick a commit and compare it with its parent: that commit's own change" onclick={openCommitPicker}>
          <i class="codicon codicon-git-commit"></i> Add commit
        </button>
        <span class="spacer"></span>
      {:else}
        <label>
          <span class="caption">Changed within</span>
          <select value={currentWindow.label} onchange={event => { windowLabel = event.currentTarget.value; void loaders.fresh(false) }}>
            {#each windows as option (option.label)}
              <option value={option.label}>{option.label}</option>
            {/each}
          </select>
        </label>
      {/if}
      <button class="icon-button" title="Refresh" aria-label="Refresh" onclick={() => void loaders[tab](false)}>
        <i class="codicon codicon-refresh"></i>
      </button>
    </div>
    {#if tab === 'compare' && pickingCommit}
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
      <form class="add-commit" onsubmit={event => { event.preventDefault(); addPickedCommit() }}
        onkeydown={event => { if (event.key === 'Escape') { commitDraft = ''; addPickedCommit() } }}>
        <i class="codicon codicon-git-commit"></i>
        <RefField label="Commit" title="A commit to add as its own change: search by message, hash, author or tag, or paste any hash"
          placeholder="Search commits, or paste a hash" bind:value={commitDraft} refs={refList} {display} onwant={loadRefs} onpick={addPickedCommit} />
        <button type="submit" hidden aria-hidden="true"></button>
      </form>
    {/if}
    <div class="controls">
      <label>
        <span class="caption">Group by</span>
        <select class="grouping" bind:value={grouping[tab]}>
          {#each GROUPING_MODE_OPTIONS as option (option.mode)}
            <option value={option.mode}>{option.label}</option>
          {/each}
        </select>
      </label>
      <button class={["icon-button", { on: heatmap }]} aria-pressed={heatmap}
        title={heatmap ? 'Heatmap on: file names coloured by age' : 'Heatmap: colour file names by age'}
        aria-label="Heatmap" onclick={() => (heatmap = !heatmap)}>
        <i class="codicon codicon-color-mode"></i>
      </button>
    </div>
    <div class={["search", { active: terms.length > 0 }]}>
      <i class="codicon codicon-search"></i>
      <input type="search" aria-label="Search files" placeholder="Search files (Ctrl+F)" spellcheck="false"
        bind:this={searchBox} value={query} oninput={event => setQuery(event.currentTarget.value)} onkeydown={onSearchKey} />
      {#if terms.length && current.state === 'done'}
        <span class="matches" title="Files whose path holds every word">{shownFiles} of {totalFiles}</span>
      {/if}
      {#if query}
        <button class="icon-button clear" title="Clear (Escape)" aria-label="Clear search" onclick={() => { setQuery(''); searchBox?.focus() }}>
          <i class="codicon codicon-close"></i>
        </button>
      {/if}
    </div>
  </header>

  {#if notice}<div class="notice">{notice}</div>{/if}
  {#if nestingSetting.problems.length}
    <div class="notice" title={nestingSetting.problems.join('\n')}>
      Skipped in the Nesting patterns setting: {nestingSetting.problems[0]}{nestingSetting.problems.length > 1 ? ` (and ${nestingSetting.problems.length - 1} more)` : ''}
    </div>
  {/if}
  {#each failedRepos as repo (repo.repo)}
    <div class="notice">{repo.repo || '(root)'}: {repo.error}</div>
  {/each}

  {#snippet fileTree(treeRows: VisibleRow[], label: string, indent: number)}
    <FileTree
      rows={treeRows}
      {selected}
      {display}
      {heat}
      {terms}
      {label}
      {indent}
      messages={commitMessages}
      commitLines={showLines ? commitLines : null}
      onneedlines={tab === 'fresh' || grouping.compare === 'Commit Hash' ? loadLines : undefined}
      layout={rows}
      onselect={key => (selected = key)}
      ontoggle={toggle}
      ondiff={key => void open(key, 'diff')}
      onopen={key => void open(key, 'file')}
      onhistory={key => void open(key, 'history')}
      onmenu={openMenu}
    />
  {/snippet}

  {#snippet loadState(load: Load | undefined, shownRows: number, empty: string)}
    {#if !load || load.state === 'idle' || load.state === 'loading'}
      <div class="empty">Reading git…</div>
    {:else if load.state === 'failed'}
      <div class="notice">{load.message}</div>
    {:else if shownRows === 0 && fileCount(load.repos) > 0}
      <div class="empty">No file path holds “{query.trim()}”.</div>
    {:else if shownRows === 0}
      <div class="empty">{empty}</div>
    {/if}
  {/snippet}

  <main>
    {#if botEmpty}
      <div class="empty choose">
        {botEmpty}
        <button class="text-button" onclick={() => (choosingProjects = true)}><i class="codicon codicon-checklist"></i> Choose projects</button>
      </div>
    {:else if tab === 'fresh'}
      {@render loadState(freshLoad, rows.length, 'Nothing changed in this window.')}
      {#if freshLoad.state === 'done' && rows.length}{@render fileTree(rows, 'Fresh files', 0)}{/if}
    {:else}
      {#each sections as s (s.comparison.id)}
        {const folded = $derived(foldedNow.has(`c:${s.comparison.id}`))}
        <section class="comparison-section" data-comparison={s.comparison.id}>
          <ComparisonRow comparison={s.comparison} expanded={!folded} removable={comparisons.length > 1} repos={workspaceRepos} refs={refList} {display}
            status={!s.comparison.target || !s.load || s.load.state === 'idle' || s.load.state === 'loading' ? { loading: true }
              : s.load.state === 'failed' ? { error: s.load.message } : { files: fileCount(s.load.repos) }}
            onwant={loadRefs}
            onchange={(source, target, repo) => changeComparison(s.comparison.id, source, target, repo)}
            onremove={() => removeComparison(s.comparison.id)}
            ontoggle={() => toggle(`c:${s.comparison.id}`)} />
          {#if !folded && s.comparison.target}
            {#if s.load?.state === 'done'}
              {#each s.load.repos.filter(r => r.error) as repo (repo.repo)}
                <div class="notice">{repo.repo || '(root)'}: {repo.error}</div>
              {/each}
            {/if}
            {const out = $derived(s.load?.state === 'done' ? leftOut(s.load) : {})}
            {#if workspaceRepos.length && repoGone(s.comparison)}
              <div class="notice">{s.comparison.repo} isn't in this workspace now.</div>
            {:else if out.problem}
              <div class="notice">{out.problem}</div>
            {:else}
              {#if out.note}<div class="left-out" title={out.detail}>{out.note}</div>{/if}
              {@render loadState(s.load, s.rows.length, 'No changes in this range.')}
            {/if}
            {#if s.load?.state === 'done' && s.rows.length}{@render fileTree(s.rows, `Changed files: ${s.comparison.source || 'HEAD'} against ${s.comparison.target}`, NESTED_INDENT)}{/if}
          {/if}
        </section>
      {/each}
    {/if}
  </main>
  {#if toast}<div class="toast">{toast}</div>{/if}
</div>

{#if menu}
  <ContextMenu items={menu.items} x={menu.x} y={menu.y} onpick={action => void pick(action)} onclose={() => (menu = null)} />
{/if}

{#if confirming}
  {const ask = $derived(confirming)}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="dialog-backdrop" onclick={() => (confirming = null)}>
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <div class="dialog" role="alertdialog" aria-labelledby="confirm-title" tabindex="-1" onclick={event => event.stopPropagation()}
      onkeydown={event => { if (event.key === 'Escape') confirming = null }}>
      <div class="dialog-title" id="confirm-title">{ask.title}</div>
      <div class="dialog-detail">{ask.detail}</div>
      <div class="dialog-buttons">
        <button onclick={() => (confirming = null)}>Cancel</button>
        <!-- svelte-ignore a11y_autofocus -->
        <!-- `ask` follows `confirming`: take the action out before closing the dialog nulls both. -->
        <button class="danger" autofocus onclick={() => { const run = ask.run; confirming = null; void run() }}>{ask.verb}</button>
      </div>
    </div>
  </div>
{/if}

<style>
  .panel {
    display: flex;
    flex-direction: column;
    height: 100vh;
  }
  header {
    padding: 8px 8px 6px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    border-bottom: 1px solid var(--vscode-panel-border);
  }
  /* The workspace's name on the left, its branch on the right; either shortens with an ellipsis. */
  .workspace {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    color: var(--vscode-descriptionForeground);
    font-size: 12px;
    white-space: nowrap;
  }
  .workspace .branch {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
  }
  .workspace .text {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .workspace .codicon {
    flex: 0 0 auto;
    font-size: 14px;
  }
  .tabs {
    display: flex;
    gap: 2px;
  }
  .tabs button {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    border: none;
    background: none;
    color: var(--vscode-descriptionForeground);
    padding: 3px 8px;
    border-radius: 4px;
    font: inherit;
    cursor: pointer;
  }
  .tabs button:hover {
    color: var(--vscode-foreground);
    background: var(--vscode-toolbar-hoverBackground);
  }
  .tabs button.active {
    color: var(--vscode-foreground);
    background: var(--vscode-button-secondaryBackground);
  }
  .controls {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px;
  }
  .controls label {
    flex: 1;
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .caption {
    color: var(--vscode-descriptionForeground);
    font-size: 12px;
    white-space: nowrap;
  }
  /* Global within the header, so a child component's field (Add commit's picker) matches the panel's own. */
  header :global(input),
  header :global(select) {
    flex: 1;
    min-width: 0;
    height: 24px;
    padding: 0 6px;
    font: inherit;
    color: var(--vscode-input-foreground);
    background: var(--vscode-input-background);
    border: 1px solid var(--vscode-input-border);
    border-radius: 4px;
  }
  header :global(input:focus),
  header :global(select:focus) {
    outline: 1px solid var(--vscode-focusBorder);
    outline-offset: -1px;
  }
  .spacer {
    flex: 1;
  }
  .text-button {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    white-space: nowrap;
    height: 24px;
    padding: 0 8px;
    border: none;
    border-radius: 4px;
    font: inherit;
    font-size: 12px;
    color: var(--vscode-button-secondaryForeground, var(--vscode-foreground));
    background: var(--vscode-button-secondaryBackground);
    cursor: pointer;
  }
  .text-button:hover {
    background: var(--vscode-toolbar-hoverBackground);
  }
  /* Add commit's picker: one field, its list spanning the panel below it. */
  .add-commit {
    position: relative;
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .add-commit > .codicon {
    color: var(--vscode-descriptionForeground);
  }
  /* Each comparison: its own row of refs, its files below, a line between comparisons. */
  .comparison-section + .comparison-section {
    border-top: 1px solid var(--vscode-panel-border);
  }
  /* A comparison's messages sit one level in, under its refs, as its files do. */
  .comparison-section > .empty {
    padding-left: 44px;
  }
  .comparison-section > .left-out {
    margin: 0 8px 2px 40px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--vscode-descriptionForeground);
    font-size: 12px;
  }
  .comparison-section > .notice {
    margin-left: 36px;
  }
  .search {
    position: relative;
    display: flex;
    align-items: center;
  }
  .search > .codicon-search {
    position: absolute;
    left: 7px;
    color: var(--vscode-descriptionForeground);
    pointer-events: none;
  }
  .search input {
    padding-left: 26px;
    padding-right: 4px;
  }
  /* The box keeps its own clear button and count, so drop the browser's. */
  .search input::-webkit-search-cancel-button {
    display: none;
  }
  .search.active input {
    border-color: var(--vscode-focusBorder);
    padding-right: 96px;
  }
  .matches {
    position: absolute;
    right: 30px;
    color: var(--vscode-descriptionForeground);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    pointer-events: none;
  }
  .search .clear {
    position: absolute;
    right: 1px;
    width: 22px;
    height: 22px;
  }
  .toast {
    position: fixed;
    left: 8px;
    right: 8px;
    bottom: 8px;
    padding: 6px 10px;
    border-radius: 6px;
    background: var(--orca-popover, var(--vscode-editor-background));
    border: 1px solid var(--vscode-panel-border);
    font-size: 12px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .dialog-backdrop {
    position: fixed;
    inset: 0;
    z-index: 20;
    background: rgba(0, 0, 0, 0.4);
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .dialog {
    margin: 12px;
    padding: 14px;
    max-width: 360px;
    border-radius: 8px;
    background: var(--orca-popover, var(--vscode-editor-background));
    border: 1px solid var(--vscode-panel-border);
    outline: none;
  }
  .dialog-title {
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .dialog-detail {
    margin: 6px 0 12px;
    color: var(--vscode-descriptionForeground);
    font-size: 12px;
  }
  .dialog-buttons {
    display: flex;
    justify-content: flex-end;
    gap: 6px;
  }
  .dialog-buttons button {
    border: none;
    border-radius: 4px;
    padding: 4px 12px;
    font: inherit;
    cursor: pointer;
    background: var(--vscode-button-secondaryBackground);
    color: var(--vscode-button-secondaryForeground);
  }
  .dialog-buttons button.danger {
    background: var(--vscode-gitDecoration-deletedResourceForeground);
    color: #fff;
  }
  .icon-button.on {
    color: var(--ffe-age1);
    background: var(--vscode-toolbar-hoverBackground);
  }
  main {
    flex: 1;
    overflow: auto;
    padding: 4px 0;
  }
  .empty {
    padding: 8px 12px;
    color: var(--vscode-descriptionForeground);
  }
  .choose {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
  }
  .notice {
    margin: 6px 8px 0;
    padding: 4px 8px;
    border-left: 2px solid var(--vscode-gitDecoration-modifiedResourceForeground);
    font-size: 12px;
    overflow-wrap: anywhere;
  }
</style>
