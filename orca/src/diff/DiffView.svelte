<script lang="ts">
  import type { OrcaFrameApi } from 'orca/frame'
  import { flushSync } from 'svelte'
  import { highlightLines } from './highlight'
  import { diffStats, parseUnifiedDiff, wholeFileRows, type DiffRow } from './parse'
  import { sideLabel, type DiffRequest } from './request'
  import { findMatches, firstMatchFrom, rowTexts } from './find'
  import { requestPaged } from '../pagedRequest'
  import { wrapsDiffLines } from '../displaySettings'

  const orca = (window as unknown as { orca: OrcaFrameApi }).orca

  type Shown =
    | { state: 'loading' }
    | { state: 'failed'; message: string }
    | { state: 'binary'; request: DiffRequest }
    | { state: 'done'; request: DiffRequest; rows: DiffRow[]; oldLines: string[]; newLines: string[]; texts: string[] }

  let shown = $state<Shown>({ state: 'loading' })
  /** Names the repo whose shared tab this is, from the request file it opened on. */
  let scope: string | undefined
  let notice = $state<string | null>(null)
  const stats = $derived(shown.state === 'done' ? diffStats(shown.rows) : { added: 0, deleted: 0 })

  function message(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
  }

  /** Reads the request file and draws its diff; the shared tab's file is rewritten for each new diff. */
  async function show(text: string): Promise<void> {
    try {
      const request = JSON.parse(text) as DiffRequest
      scope = request.scope ?? scope
      shown = { state: 'loading' }
      const answer = await requestPaged(orca, 'diff.load', request)
      if (answer.binary) {
        shown = { state: 'binary', request }
        return
      }
      const oldLines = answer.oldText === null ? [] : highlightLines(answer.oldText, request.oldPath ?? request.path)
      const newLines = answer.newText === null ? [] : highlightLines(answer.newText, request.path)
      // A missing side means a new or removed file: no diff to read, the other side's lines in full.
      const rows = answer.oldText === null
        ? wholeFileRows(lineCount(answer.newText), 'added')
        : answer.newText === null
          ? wholeFileRows(lineCount(answer.oldText), 'deleted')
          : parseUnifiedDiff(answer.diff)
      const texts = rowTexts(rows, answer.oldText?.split('\n') ?? [], answer.newText?.split('\n') ?? [])
      shown = { state: 'done', request, rows, oldLines, newLines, texts }
    } catch (error) {
      shown = { state: 'failed', message: message(error) }
    }
  }

  /** Counts a file's lines, a trailing newline ending the last one rather than starting another. */
  function lineCount(text: string | null): number {
    if (!text) return 0
    return text.split('\n').length - (text.endsWith('\n') ? 1 : 0)
  }

  async function act(what: 'file.open' | 'history.open'): Promise<void> {
    if (shown.state !== 'done' && shown.state !== 'binary') return
    const { repo, path } = shown.request
    const result = await orca.plugin.request(what, { repo, path })
    notice = result.opened ? null : `Didn't open: ${result.reason ?? 'unknown reason'}`
  }

  let wrap = $state(true)
  const readSettings = () => orca.settings.get().then(all => setWrap(wrapsDiffLines(all)), () => undefined)

  /** Wraps long lines or lets them run on, keeping the row at the top of the view where it was. */
  function setWrap(on: boolean): void {
    if (on === wrap) return
    const row = rowsEl?.children[topRow()]
    wrap = on
    flushSync()
    row?.scrollIntoView({ block: 'start', inline: 'start' })
  }

  /** Flips wrapping in the plugin's settings, so every open diff follows and the choice is kept. */
  function toggleWrap(): void {
    setWrap(!wrap)
    orca.settings.set('wrapDiffLines', wrap).catch(error => (notice = `Didn't save the setting: ${message(error)}`))
  }

  // ── Find (Ctrl+F) ──
  let findOpen = $state(false)
  let query = $state('')
  let matchCase = $state(false)
  let current = $state(-1)
  let findBox: HTMLInputElement | undefined = $state()
  let rowsEl: HTMLDivElement | undefined = $state()
  const matches = $derived(findOpen && shown.state === 'done' ? findMatches(shown.texts, query, matchCase) : [])

  /** Opens the find bar, taking the selected text as the query when there is some. */
  function openFind(): void {
    const selected = window.getSelection()?.toString() ?? ''
    if (selected && !selected.includes('\n')) query = selected
    findOpen = true
    queueMicrotask(() => {
      findBox?.focus()
      findBox?.select()
    })
  }

  function closeFind(): void {
    findOpen = false
    current = -1
  }

  /** Moves to the next match (or the previous), wrapping around. */
  function step(by: 1 | -1): void {
    if (matches.length === 0) return
    current = current < 0 ? (by === 1 ? 0 : matches.length - 1) : (current + by + matches.length) % matches.length
  }

  /** Finds the row nearest the top of the view, so the first match shown is where you were reading. */
  function topRow(): number {
    const main = rowsEl?.parentElement
    if (!main || !rowsEl) return 0
    const top = main.getBoundingClientRect().top
    const row = [...rowsEl.children].findIndex(el => el.getBoundingClientRect().bottom > top)
    return Math.max(0, row)
  }

  // A new query starts at the first match from where you were reading.
  $effect(() => {
    void query
    void matchCase
    current = findOpen ? firstMatchFrom(matches, topRow()) : -1
  })

  /** Makes a range over [start, end) of an element's text, across the token spans that colour it. */
  function textRange(el: Element, start: number, end: number): Range | undefined {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    const range = document.createRange()
    let at = 0
    let started = false
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const length = node.textContent?.length ?? 0
      if (!started && start < at + length) {
        range.setStart(node, start - at)
        started = true
      }
      if (started && end <= at + length) {
        range.setEnd(node, end - at)
        return range
      }
      at += length
    }
    return undefined
  }

  // Paints the matches over the coloured lines without touching their markup, and keeps the current one in view.
  $effect(() => {
    const registry = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights
    if (!registry || typeof Highlight === 'undefined') return
    const codeOf = (row: number) => rowsEl?.children[row]?.querySelector('.code')
    const ranges = matches.map(m => { const el = codeOf(m.row); return el ? textRange(el, m.start, m.end) : undefined })
    registry.set('ffe-find', new Highlight(...ranges.filter((r): r is Range => r !== undefined)))
    const now = ranges[current]
    registry.set('ffe-find-current', now ? new Highlight(now) : new Highlight())
    if (current >= 0) rowsEl?.children[matches[current].row]?.scrollIntoView({ block: 'nearest' })
    return () => {
      registry.delete('ffe-find')
      registry.delete('ffe-find-current')
    }
  })

  function onFindKey(event: KeyboardEvent): void {
    if (event.key === 'Enter' || event.key === 'F3') {
      event.preventDefault()
      step(event.shiftKey ? -1 : 1)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      closeFind()
    }
  }

  function onPageKey(event: KeyboardEvent): void {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
      event.preventDefault()
      openFind()
    } else if (event.altKey && !event.ctrlKey && !event.metaKey && event.code === 'KeyZ') {
      event.preventDefault()
      toggleWrap()
    } else if (event.key === 'F3' && findOpen) {
      event.preventDefault()
      step(event.shiftKey ? -1 : 1)
    } else if (event.key === 'Escape' && findOpen) {
      closeFind()
    }
  }

  $effect(() => {
    // Orca's editor font and size, kept current, so the diff reads like Orca's own editor.
    const apply = (t: { cssFontFamily: string; fontSize: number; lineHeight: number }) => {
      const root = document.documentElement.style
      root.setProperty('--ffe-code-font', t.cssFontFamily)
      root.setProperty('--ffe-code-size', `${t.fontSize}px`)
      root.setProperty('--ffe-code-line', t.lineHeight > 0 ? `${t.lineHeight}px` : '1.5')
    }
    void orca.host.call('editor.readTypography').then(apply, () => undefined)
    const typography = orca.on('editor.typography.changed', apply)
    void readSettings()
    const settings = orca.settings.onDidChange(() => void readSettings())
    const documents = orca.document!.onDidChange(doc => {
      void show(doc.content.kind === 'text' ? doc.content.text : '')
    })
    // A click on another file rewrites this tab's request file, which Orca doesn't report: the worker does.
    const shared = orca.plugin.on('diff.shared', event => {
      if (scope !== undefined && event.scope === scope) {
        void show(JSON.stringify(event.request))
      }
    })
    return () => {
      typography.dispose()
      settings.dispose()
      documents.dispose()
      shared.dispose()
    }
  })
</script>

<svelte:window onkeydown={onPageKey} />

<div class="page">
  {#if findOpen && shown.state === 'done'}
    <div class="find" role="search">
      <input type="text" aria-label="Find in the diff" placeholder="Find" spellcheck="false" bind:this={findBox} bind:value={query} onkeydown={onFindKey} />
      <button class={["toggle", { on: matchCase }]} title="Match case" aria-label="Match case" aria-pressed={matchCase}
        onclick={() => (matchCase = !matchCase)}><i class="codicon codicon-case-sensitive"></i></button>
      <span class={["count", { none: query !== '' && matches.length === 0 }]}>
        {query === '' ? '' : matches.length === 0 ? 'No results' : `${current + 1} of ${matches.length}`}
      </span>
      <button title="Previous match (Shift+Enter)" aria-label="Previous match" onclick={() => step(-1)} disabled={matches.length === 0}><i class="codicon codicon-arrow-up"></i></button>
      <button title="Next match (Enter)" aria-label="Next match" onclick={() => step(1)} disabled={matches.length === 0}><i class="codicon codicon-arrow-down"></i></button>
      <button title="Close (Escape)" aria-label="Close find" onclick={closeFind}><i class="codicon codicon-close"></i></button>
    </div>
  {/if}
  {#if shown.state === 'done' || shown.state === 'binary'}
    {const request = $derived(shown.request)}
    <header>
      <span class="path" title={request.oldPath ? `${request.oldPath} → ${request.path}` : request.path}>
        {#if request.oldPath && request.oldPath !== request.path}<span class="old-path">{request.oldPath} →</span>{/if}
        {request.path}
      </span>
      <span class="sides">{sideLabel(request.from)} → {sideLabel(request.to)}</span>
      {#if shown.state === 'done'}
        <span class="stat added">+{stats.added}</span>
        <span class="stat deleted">−{stats.deleted}</span>
      {/if}
      <span class="spacer"></span>
      {#if shown.state === 'done'}
        <button class={["icon", { on: wrap }]} title="Wrap long lines (Alt+Z)" aria-label="Wrap long lines" aria-pressed={wrap} onclick={toggleWrap}><i class="codicon codicon-word-wrap"></i></button>
      {/if}
      <button title="Open the file" onclick={() => void act('file.open')}><i class="codicon codicon-go-to-file"></i> Open</button>
      <button title="Every commit that touched the file" onclick={() => void act('history.open')}><i class="codicon codicon-history"></i> History</button>
    </header>
    {#if notice}<div class="notice">{notice}</div>{/if}
  {/if}

  <main>
    {#if shown.state === 'loading'}
      <div class="empty">Reading git…</div>
    {:else if shown.state === 'failed'}
      <div class="empty">Couldn't read the diff: {shown.message}</div>
    {:else if shown.state === 'binary'}
      <div class="empty">Binary file: no text to compare.</div>
    {:else if shown.rows.length === 0}
      <div class="empty">No changes.</div>
    {:else}
      <div class={["rows", { wrap }]} bind:this={rowsEl}>
        {#each shown.rows as row, i (i)}
          {#if row.kind === 'hunk'}
            <div class="row hunk"><span class="num"></span><span class="num"></span><span class="sign"></span><span class="code">{row.header}</span></div>
          {:else}
            <div class="row {row.kind}">
              <span class="num">{row.kind === 'added' ? '' : row.oldLine}</span>
              <span class="num">{row.kind === 'deleted' ? '' : row.newLine}</span>
              <span class="sign">{row.kind === 'added' ? '+' : row.kind === 'deleted' ? '−' : ''}</span>
              <span class="code">{@html (row.kind === 'deleted' ? shown.oldLines[row.oldLine - 1] : shown.newLines[row.newLine - 1]) ?? ''}</span>
            </div>
          {/if}
        {/each}
      </div>
    {/if}
  </main>
</div>

<style>
  .page {
    position: relative;
    display: flex;
    flex-direction: column;
    height: 100vh;
  }
  /* The find bar floats over the top right of the diff, as an editor's does. */
  .find {
    position: absolute;
    top: 40px;
    right: 20px;
    z-index: 10;
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 4px 6px;
    border-radius: 6px;
    background: var(--orca-popover, var(--vscode-editor-background));
    border: 1px solid var(--vscode-panel-border);
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.3);
    font-size: 12px;
  }
  .find input {
    width: 200px;
    height: 24px;
    padding: 0 6px;
    font: inherit;
    font-family: var(--ffe-code-font, var(--vscode-editor-font-family));
    color: var(--vscode-input-foreground);
    background: var(--vscode-input-background);
    border: 1px solid var(--vscode-input-border);
    border-radius: 4px;
  }
  .find input:focus {
    outline: 1px solid var(--vscode-focusBorder);
    outline-offset: -1px;
  }
  .find .count {
    min-width: 72px;
    padding: 0 6px;
    color: var(--vscode-descriptionForeground);
    font-variant-numeric: tabular-nums;
  }
  .find .count.none {
    color: var(--vscode-errorForeground);
  }
  .find button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    padding: 0;
    border: none;
    border-radius: 4px;
    background: none;
    color: var(--vscode-foreground);
    cursor: pointer;
  }
  .find button:hover:not(:disabled) {
    background: var(--vscode-toolbar-hoverBackground);
  }
  .find button:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .find .toggle.on {
    color: var(--vscode-focusBorder);
    background: var(--vscode-toolbar-hoverBackground);
  }
  header {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 6px 12px;
    border-bottom: 1px solid var(--vscode-panel-border);
    font-size: 13px;
    white-space: nowrap;
  }
  .path {
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    min-width: 0;
  }
  .old-path {
    font-weight: 400;
    color: var(--vscode-descriptionForeground);
  }
  .sides {
    color: var(--vscode-descriptionForeground);
    font-family: var(--ffe-code-font, var(--vscode-editor-font-family));
    font-size: 12px;
  }
  .stat {
    font-family: var(--ffe-code-font, var(--vscode-editor-font-family));
    font-size: 12px;
  }
  .stat.added { color: var(--vscode-gitDecoration-addedResourceForeground); }
  .stat.deleted { color: var(--vscode-gitDecoration-deletedResourceForeground); }
  .spacer {
    flex: 1;
  }
  header button {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    border: none;
    background: var(--vscode-button-secondaryBackground);
    color: var(--vscode-button-secondaryForeground);
    padding: 3px 8px;
    border-radius: 4px;
    font: inherit;
    font-size: 12px;
    cursor: pointer;
  }
  header button:hover {
    background: var(--vscode-button-secondaryHoverBackground);
  }
  header button.icon {
    background: none;
    color: var(--vscode-descriptionForeground);
  }
  header button.icon:hover,
  header button.icon.on {
    background: var(--vscode-toolbar-hoverBackground);
  }
  header button.icon.on {
    color: var(--vscode-foreground);
  }
  .notice {
    padding: 4px 12px;
    font-size: 12px;
    color: var(--vscode-errorForeground);
  }
  main {
    flex: 1;
    overflow: auto;
  }
  .empty {
    padding: 16px;
    color: var(--vscode-descriptionForeground);
  }
  .rows {
    display: table;
    min-width: 100%;
    font-family: var(--ffe-code-font, var(--vscode-editor-font-family));
    font-size: var(--ffe-code-size, 13px);
    line-height: var(--ffe-code-line, 1.5);
    tab-size: 4;
  }
  .rows.wrap {
    width: 100%;
  }
  .rows.wrap .code {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .row {
    display: table-row;
  }
  .row > span {
    display: table-cell;
    white-space: pre;
  }
  .num {
    width: 1%;
    min-width: 3ch;
    padding: 0 8px;
    text-align: right;
    color: var(--vscode-descriptionForeground);
    opacity: 0.7;
    user-select: none;
  }
  .sign {
    width: 2ch;
    padding-left: 4px;
    user-select: none;
  }
  .code {
    padding-right: 24px;
  }
  .row.added { background: var(--ffe-diff-added); }
  .row.added .sign { color: var(--vscode-gitDecoration-addedResourceForeground); }
  .row.deleted { background: var(--ffe-diff-deleted); }
  .row.deleted .sign { color: var(--vscode-gitDecoration-deletedResourceForeground); }
  .row.hunk {
    color: var(--vscode-descriptionForeground);
    background: var(--ffe-diff-hunk);
  }
  .row.hunk .code {
    padding-top: 2px;
    padding-bottom: 2px;
  }
</style>
