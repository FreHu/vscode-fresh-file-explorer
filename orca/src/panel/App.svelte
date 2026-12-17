<script lang="ts">
  import type { FileRow, RepoFiles } from 'orca'
  import type { OrcaFrameApi } from 'orca/frame'
  import type { CommitDisplayOptions } from '../../../src/webview/messages'
  import type { TimeWindow } from '../../../src/fresh-files/timeWindowUtils'
  import { displayOptions, timeWindows } from '../displaySettings'
  import FileTree from './FileTree.svelte'
  import { buildTree, heatLevel, spanDays, visibleRows } from './rows'
  import { diffRequestFor } from '../diff/request'
  import { coerceGroupingMode, GROUPING_MODE_OPTIONS, type GroupingMode } from '../../../src/fresh-files/groupingMode'
  import { singleFlight } from './singleFlight'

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
  let selected = $state<string | undefined>()
  let notice = $state<string | null>(null)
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
  const tree = $derived(current.state === 'done' ? buildTree(current.repos, grouping[tab]) : [])
  // The Fresh tab scales over its time window, as the extension does; Compare has none, so over its oldest file.
  const heatDays = $derived(current.state !== 'done' ? 0
    : tab === 'fresh' && currentWindow.type === 'historical' ? currentWindow.days
    : spanDays(current.repos))
  const heat = $derived(heatmap ? (date: number | undefined) => heatLevel(date, heatDays) : undefined)
  const rows = $derived(visibleRows(tree, collapsed))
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

  function toggle(key: string): void {
    const next = new Set(collapsed)
    if (!next.delete(key)) {
      next.add(key)
    }
    collapsed = next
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
    const workspace = orca.on('workspace.changed', () => void loadWorkspace())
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
          <input aria-label="Compare" title="Compare: empty for HEAD and your pending changes" bind:value={sourceDraft} placeholder="HEAD" spellcheck="false" onblur={submitRefs} />
          <span class="caption">against</span>
          <input aria-label="Against" title="Against: a branch, HEAD~10, a commit, or SHA^ for one commit" bind:value={targetDraft} placeholder="HEAD~10, main, a commit" spellcheck="false" onblur={submitRefs} />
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
    {:else if rows.length === 0}
      <div class="empty">{tab === 'compare' ? 'No changes in this range.' : 'Nothing changed in this window.'}</div>
    {:else}
      <FileTree
        {rows}
        {selected}
        {display}
        {heat}
        label={tab === 'compare' ? 'Changed files' : 'Fresh files'}
        onselect={key => (selected = key)}
        ontoggle={toggle}
        ondiff={key => void open(key, 'diff')}
        onopen={key => void open(key, 'file')}
        onhistory={key => void open(key, 'history')}
      />
    {/if}
  </main>
</div>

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
  input,
  select {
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
  input:focus,
  select:focus {
    outline: 1px solid var(--vscode-focusBorder);
    outline-offset: -1px;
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
