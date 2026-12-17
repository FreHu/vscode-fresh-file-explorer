<script lang="ts">
  import type { OrcaFrameApi } from 'orca/frame'
  import { highlightLines } from './highlight'
  import { diffStats, parseUnifiedDiff, wholeFileRows, type DiffRow } from './parse'
  import { sideLabel, type DiffRequest } from './request'

  const orca = (window as unknown as { orca: OrcaFrameApi }).orca

  type Shown =
    | { state: 'loading' }
    | { state: 'failed'; message: string }
    | { state: 'binary'; request: DiffRequest }
    | { state: 'done'; request: DiffRequest; rows: DiffRow[]; oldLines: string[]; newLines: string[] }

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
      const answer = await orca.plugin.request('diff.load', request)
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
      shown = { state: 'done', request, rows, oldLines, newLines }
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
      documents.dispose()
      shared.dispose()
    }
  })
</script>

<div class="page">
  {#if shown.state === 'done' || shown.state === 'binary'}
    {@const request = shown.request}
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
      <div class="rows">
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
    display: flex;
    flex-direction: column;
    height: 100vh;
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
