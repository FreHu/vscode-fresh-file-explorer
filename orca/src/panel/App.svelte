<script lang="ts">
  import type { FileRow, RepoFiles, RepoRefs } from 'orca'
  import type { OrcaFrameApi } from 'orca/frame'
  import type { CommitDisplayOptions } from '../../../src/webview/messages'
  import type { TimeWindow } from '../../../src/fresh-files/timeWindowUtils'
  import { displayOptions, timeWindows } from '../displaySettings'
  import FileTree from './FileTree.svelte'
  import ContextMenu from './ContextMenu.svelte'
  import RefField from './RefField.svelte'
  import { folderOfKey, menuFor, subtreeKeys, type MenuAction, type MenuItem } from './menu'
  import { buildTree, heatLevel, spanDays, visibleRows } from './rows'
  import { diffRequestFor } from '../diff/request'
  import { coerceGroupingMode, GROUPING_MODE_OPTIONS, type GroupingMode } from '../../../src/fresh-files/groupingMode'
  import { singleFlight } from './singleFlight'
  import { filterRepos, searchTerms } from './search'

  type TabName = 'compare' | 'fresh'
  type Load = { state: 'idle' } | { state: 'loading' } | { state: 'done'; repos: RepoFiles[] } | { state: 'failed'; message: string }

  const orca = (window as unknown as { orca: OrcaFrameApi }).orca

  /** Asks often enough that a worker Orca stopped while idle is back watching within this time. */
  const WATCH_CHECK_MS = 30_000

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
  let target = $state(saved('target', 'HEAD~10'))
  let targetDraft = $state(saved('target', 'HEAD~10'))
  /** Empty means HEAD: the checked-out commit plus pending changes. */
  let source = $state(saved('source', ''))
  let sourceDraft = $state(saved('source', ''))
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
  $effect(() => localStorage.setItem('ffe.target', target))
  $effect(() => localStorage.setItem('ffe.source', source))
  $effect(() => localStorage.setItem('ffe.window', currentWindow.label))

  let workspaceName = $state<string | null>(null)
  let loads = $state<Record<TabName, Load>>({ compare: { state: 'idle' }, fresh: { state: 'idle' } })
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
  const readSettings = () => orca.settings.get().then(all => {
    display = displayOptions(all)
    const before = currentWindow.label
    windows = timeWindows(all)
    if (currentWindow.label !== before && loads.fresh.state !== 'idle') {
      void loaders.fresh(false)
    }
  }, () => undefined)

  const current = $derived(loads[tab])
  const terms = $derived(searchTerms(query))
  const shownRepos = $derived(current.state === 'done' ? filterRepos(current.repos, terms) : [])
  const tree = $derived(buildTree(shownRepos, grouping[tab]))
  const fileCount = (repos: readonly RepoFiles[]) => repos.reduce((n, r) => n + r.files.length, 0)
  const totalFiles = $derived(current.state === 'done' ? fileCount(current.repos) : 0)
  const shownFiles = $derived(fileCount(shownRepos))
  // The Fresh tab scales over its time window, as the extension does; Compare has none, so over its oldest file.
  const heatDays = $derived(current.state !== 'done' ? 0
    : tab === 'fresh' && currentWindow.type === 'historical' ? currentWindow.days
    : spanDays(current.repos))
  const heat = $derived(heatmap ? (date: number | undefined) => heatLevel(date, heatDays) : undefined)
  const rows = $derived(visibleRows(tree, terms.length ? searchCollapsed : collapsed))
  const failedRepos = $derived(current.state === 'done' ? current.repos.filter(r => r.error) : [])
  const fileRows = $derived(new Map(rows.flatMap(r => (r.kind === 'file' ? [[r.key, r.row] as [string, FileRow]] : []))))

  function message(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
  }

  function loader(name: TabName, request: () => Promise<{ repos: RepoFiles[] }>) {
    return singleFlight<boolean>(async quiet => {
      stale[name] = false
      if (!quiet || loads[name].state !== 'done') {
        loads[name] = { state: 'loading' }
      }
      try {
        loads[name] = { state: 'done', repos: (await request()).repos }
      } catch (error) {
        loads[name] = { state: 'failed', message: message(error) }
      }
    })
  }

  const loaders: Record<TabName, (quiet: boolean) => Promise<void>> = {
    compare: loader('compare', () => orca.plugin.request('compare.load', { source, target })),
    // days 0 asks for pending changes only.
    fresh: loader('fresh', () => orca.plugin.request('fresh.load', { days: currentWindow.type === 'historical' ? currentWindow.days : 0 })),
  }

  async function loadWorkspace(): Promise<void> {
    const answer = await orca.plugin.request('workspace.current').catch(error => ({ error: message(error) }))
    if ('error' in answer) {
      workspaceName = null
      loads = { compare: { state: 'failed', message: answer.error }, fresh: { state: 'failed', message: answer.error } }
      return
    }
    workspaceName = answer.name
    stale.compare = true
    stale.fresh = true
    await loaders[tab](false)
  }

  function showTab(name: TabName): void {
    tab = name
    if (stale[name] || loads[name].state === 'idle') {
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
      () => { if (read === refRead) refList ??= [] },
    ).finally(() => { if (read === refRead) refsReading = false })
  }
  function forgetRefs(): void {
    refRead++
    refsReading = false
    refList = null
  }

  /** Applies both ref fields when either changed. */
  function submitRefs(): void {
    const nextTarget = targetDraft.trim() || 'HEAD~10'
    const nextSource = sourceDraft.trim() === 'HEAD' ? '' : sourceDraft.trim()
    targetDraft = nextTarget
    sourceDraft = nextSource
    if (nextTarget === target && nextSource === source) {
      return
    }
    target = nextTarget
    source = nextSource
    void loaders.compare(false)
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

  /** Swaps the compared refs: the left side becomes the target, and the target (or HEAD) the left side. */
  function swapSides(): void {
    const nextSource = target === 'HEAD' ? '' : target
    targetDraft = source || 'HEAD'
    sourceDraft = nextSource
    submitRefs()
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
    const repo = current.state === 'done' && row.kind === 'file' ? current.repos.find(r => r.repo === row.row.repo) : undefined
    const items = menuFor(row, { tab, hasBase: Boolean(repo?.base) })
    if (items.length) menu = { key, x, y, items }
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
          // The commit's own change, as a comparison: one diff per file, a click away.
          sourceDraft = file.commit.slice(0, 12)
          targetDraft = `${file.commit.slice(0, 12)}^`
          showTab('compare')
          submitRefs()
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
        const repo = current.state === 'done' && file ? current.repos.find(r => r.repo === file.repo) : undefined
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
      // Compare diffs against the comparison's own base; Fresh against HEAD or the row's commit.
      const repo = current.state === 'done' ? current.repos.find(r => r.repo === row.repo) : undefined
      const view = tab === 'compare' && repo?.base ? { tab: 'compare' as const, base: repo.base, source: repo.source ?? 'HEAD' } : { tab: 'fresh' as const }
      result = await orca.plugin.request('diff.open', diffRequestFor(row, view))
    } else {
      result = await orca.plugin.request(what === 'file' ? 'file.open' : 'history.open', { repo: row.repo, path: row.path })
    }
    notice = result.opened ? null : `${row.path} didn't open: ${result.reason ?? 'unknown reason'}`
  }

  $effect(() => {
    // Each new subscriber first gets the current context, so this also does the first load.
    const workspace = orca.on('workspace.changed', () => { forgetRefs(); void loadWorkspace() })
    void readSettings()
    const settings = orca.settings.onDidChange(() => void readSettings())
    const changes = orca.plugin.on('repos.changed', () => {
      stale[tab === 'compare' ? 'fresh' : 'compare'] = true
      void loaders[tab](true)
    })
    // A restarted worker has no watch until something asks it for the workspace.
    // A load that failed while the worker restarted (an update, a reload) would otherwise stay
    // failed until the next file change: once the worker answers again, load the tab again.
    const timer = setInterval(() => {
      orca.plugin.request('watch.ensure').then(({ watching }) => {
        if (watching && loads[tab].state === 'failed') {
          void loadWorkspace()
        }
      }, () => undefined)
    }, WATCH_CHECK_MS)
    return () => {
      workspace.dispose()
      settings.dispose()
      changes.dispose()
      clearInterval(timer)
    }
  })
</script>

<svelte:window onkeydown={onPanelKey} />

<div class="panel">
  <header>
    {#if workspaceName}<div class="workspace">{workspaceName}</div>{/if}
    <div class="tabs" role="tablist">
      <button role="tab" class:active={tab === 'compare'} aria-selected={tab === 'compare'} onclick={() => showTab('compare')}>
        <i class="codicon codicon-git-compare"></i> Compare
      </button>
      <button role="tab" class:active={tab === 'fresh'} aria-selected={tab === 'fresh'} onclick={() => showTab('fresh')}>
        <i class="codicon codicon-pulse"></i> Fresh
      </button>
    </div>
    <div class="controls">
      {#if tab === 'compare'}
        <form class="refs" onsubmit={event => { event.preventDefault(); submitRefs() }}>
          <RefField label="Compare" title="Compare: empty for HEAD and your pending changes" placeholder="HEAD"
            bind:value={sourceDraft} refs={refList} {display} onwant={loadRefs} onpick={submitRefs} />
          <button type="button" class="icon-button swap" title="Swap sides" aria-label="Swap sides" onclick={swapSides}>
            <i class="codicon codicon-arrow-swap"></i>
          </button>
          <RefField label="Against" title="Against: a branch, HEAD~10, a commit, or SHA^ for one commit" placeholder="HEAD~10, main, a commit"
            bind:value={targetDraft} refs={refList} {display} onwant={loadRefs} onpick={submitRefs} />
          <button type="submit" hidden aria-hidden="true"></button>
        </form>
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
    <div class="controls">
      <label>
        <span class="caption">Group by</span>
        <select class="grouping" bind:value={grouping[tab]}>
          {#each GROUPING_MODE_OPTIONS as option (option.mode)}
            <option value={option.mode}>{option.label}</option>
          {/each}
        </select>
      </label>
      <button class="icon-button" class:on={heatmap} aria-pressed={heatmap}
        title={heatmap ? 'Heatmap on: file names coloured by age' : 'Heatmap: colour file names by age'}
        aria-label="Heatmap" onclick={() => (heatmap = !heatmap)}>
        <i class="codicon codicon-color-mode"></i>
      </button>
    </div>
    <div class="search" class:active={terms.length > 0}>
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
  {#each failedRepos as repo (repo.repo)}
    <div class="notice">{repo.repo || '(root)'}: {repo.error}</div>
  {/each}

  <main>
    {#if current.state === 'idle' || current.state === 'loading'}
      <div class="empty">Reading git…</div>
    {:else if current.state === 'failed'}
      <div class="notice">{current.message}</div>
    {:else if rows.length === 0 && totalFiles > 0}
      <div class="empty">No file path holds “{query.trim()}”.</div>
    {:else if rows.length === 0}
      <div class="empty">{tab === 'compare' ? 'No changes in this range.' : 'Nothing changed in this window.'}</div>
    {:else}
      <FileTree
        {rows}
        {selected}
        {display}
        {heat}
        {terms}
        label={tab === 'compare' ? 'Changed files' : 'Fresh files'}
        onselect={key => (selected = key)}
        ontoggle={toggle}
        ondiff={key => void open(key, 'diff')}
        onopen={key => void open(key, 'file')}
        onhistory={key => void open(key, 'history')}
        onmenu={openMenu}
      />
    {/if}
  </main>
  {#if toast}<div class="toast">{toast}</div>{/if}
</div>

{#if menu}
  <ContextMenu items={menu.items} x={menu.x} y={menu.y} onpick={action => void pick(action)} onclose={() => (menu = null)} />
{/if}

{#if confirming}
  {@const ask = confirming}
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
  .workspace {
    color: var(--vscode-descriptionForeground);
    font-size: 12px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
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
    gap: 4px;
  }
  .refs {
    position: relative;
  }
  .controls form,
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
  /* Global within the header, so RefField's inputs match the panel's own. */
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
  .swap {
    flex: 0 0 auto;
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
  .icon-button {
    border: none;
    background: none;
    color: var(--vscode-foreground);
    width: 24px;
    height: 24px;
    border-radius: 4px;
    cursor: pointer;
  }
  .icon-button:hover {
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
  .notice {
    margin: 6px 8px 0;
    padding: 4px 8px;
    border-left: 2px solid var(--vscode-gitDecoration-modifiedResourceForeground);
    font-size: 12px;
    overflow-wrap: anywhere;
  }
</style>
