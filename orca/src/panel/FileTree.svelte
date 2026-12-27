<script lang="ts">
  import type { CommitDisplayOptions } from '../../../src/webview/messages'
  import { formatExactDateTime, formatDisplayDate } from '../../../src/utils/dateDisplay'
  import type { FileRow } from 'orca'
  import type { TreeKey, VisibleRow } from './rows'
  import { ROW_HEIGHT, rowsInView, treeKeyAction } from './rows'
  import { fileIconFor, iconSvg } from './fileIcon'
  import { highlightParts } from './search'
  import { commitTooltip, fileTooltip, linesKey, messageKey } from './tooltips'
  import CommitHoverCard from './CommitHoverCard.svelte'
  import { Folder, FolderOpen } from 'lucide'

  let {
    rows,
    selected,
    label,
    display,
    heat,
    terms,
    indent = 0,
    messages,
    commitLines,
    onneedlines,
    layout,
    onselect,
    ontoggle,
    ondiff,
    onopen,
    onhistory,
    onmenu,
  }: {
    rows: VisibleRow[]
    selected: string | undefined
    label: string
    display: CommitDisplayOptions
    /** Gives a file's age colour (1 freshest … 7) while the heatmap is on; undefined leaves git's colours. */
    heat: ((date: number | undefined) => number | undefined) | undefined
    /** Highlights these search words in names and folders. */
    terms: readonly string[]
    /** Shifts every row this many pixels right, for a tree nested under a row of its own. */
    indent?: number
    /** Holds the full commit messages loaded so far, by `messageKey`, for the commit rows' tooltips. */
    messages: Record<string, string>
    /** Holds the lines counted so far for commits' changes, by `linesKey`; null while counts aren't shown. */
    commitLines: Record<string, [number, number]> | null
    /** Asks for the lines of the changes on screen that have none yet; unset where a row's own are all there is. */
    onneedlines?: (rows: FileRow[]) => void
    /** Changes whenever something above this tree may have moved it: the rows of every tree in the panel. */
    layout: unknown
    onselect: (key: string) => void
    ontoggle: (key: string) => void
    ondiff: (key: string) => void
    onopen: (key: string) => void
    onhistory: (key: string) => void
    /** Opens the row's right-click menu at a point in the panel. */
    onmenu: (key: string, x: number, y: number) => void
  } = $props()

  let tree: HTMLDivElement | undefined = $state()

  /** Slices the rows to draw: a long history grouped by commit has tens of thousands. */
  let view = $state(rowsInView(0, window.innerHeight, 0))
  const drawn = $derived(rows.slice(view.start, view.end))
  function measure(): void {
    if (!tree) return
    const next = rowsInView(tree.getBoundingClientRect().top, window.innerHeight, rows.length)
    if (next.start === view.start && next.end === view.end) return
    // A clicked row holds the focus; once it isn't drawn, the keys would go nowhere.
    if (tree !== document.activeElement && tree.contains(document.activeElement)) tree.focus({ preventScroll: true })
    view = next
  }
  $effect(() => {
    void layout
    measure()
  })

  function linesOf(row: FileRow): readonly [number, number] | undefined {
    return commitLines ? row.lines ?? (onneedlines && row.commit ? commitLines[linesKey(row)] : undefined) : undefined
  }
  // Waits for a scroll to rest: a commit scrolled past needn't be counted.
  $effect(() => {
    if (!commitLines || !onneedlines) return
    const need = drawn.flatMap(r => (r.kind === 'file' && r.row.commit && !r.row.pending && !linesOf(r.row) ? [r.row] : []))
    if (!need.length) return
    const timer = setTimeout(() => onneedlines(need), 100)
    return () => clearTimeout(timer)
  })

  /** Names the commit row whose hover card shows, and where its label sits. */
  let hover: { key: string; anchor: DOMRect } | undefined = $state()
  let hoverTimer: ReturnType<typeof setTimeout> | undefined
  const hoverRow = $derived(hover && rows.find(r => r.key === hover?.key))
  const hoverTip = $derived(hoverRow?.kind === 'group' && hoverRow.commit
    ? commitTooltip(hoverRow.commit, hoverRow.count, messages[messageKey(hoverRow.commit.repo, hoverRow.commit.commit ?? '')])
    : undefined)

  /** Shows a commit's card after the native tooltip's delay, or at once when another card is up. */
  function hoverStart(key: string, label: HTMLElement): void {
    clearTimeout(hoverTimer)
    hoverTimer = setTimeout(() => { hover = { key, anchor: label.getBoundingClientRect() } }, hover ? 0 : 500)
  }

  /** Hides the card after a moment, so the pointer can cross into it to select text. */
  function hoverEnd(): void {
    clearTimeout(hoverTimer)
    hoverTimer = setTimeout(() => { hover = undefined }, 150)
  }

  /** Hides the card on a key, a click or a scroll anywhere but inside the card itself. */
  function hoverClose(event: Event): void {
    if (!hover || (event.target instanceof Element && event.target.closest('[role="tooltip"]'))) return
    clearTimeout(hoverTimer)
    hover = undefined
  }

  /** Matches the extension's group header icons; a moon phase's emoji is already in its label. */
  const GROUP_ICONS = { author: 'codicon-account', commit: 'codicon-git-commit', pending: 'codicon-edit', moon: '' } as const

  const TREE_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'])

  /** Names the status letter's colour class: pending changes, added, deleted, renamed, untracked. */
  function statusClass(status: string): string {
    switch (status) {
      case 'A': return 'added'
      case 'D': return 'deleted'
      case 'R': return 'renamed'
      case 'U': return 'untracked'
      default: return 'modified'
    }
  }

  function onkeydown(event: KeyboardEvent): void {
    if (TREE_KEYS.has(event.key)) {
      const action = treeKeyAction(rows, selected, event.key as TreeKey)
      event.preventDefault()
      if (action && 'select' in action) {
        onselect(action.select)
        reveal(action.select)
      } else if (action) {
        ontoggle(action.toggle)
      }
      return
    }
    const row = rows.find(r => r.key === selected)
    if (!row) {
      return
    }
    // The menu key and Shift+F10 open the right-click menu under the selected row, as in VS Code.
    if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
      event.preventDefault()
      const box = tree?.querySelector(`[data-key="${CSS.escape(row.key)}"]`)?.getBoundingClientRect()
      onmenu(row.key, (box?.left ?? 0) + 24, box?.bottom ?? 0)
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      if (row.kind === 'file') {
        if (event.shiftKey) {
          onhistory(row.key)
        } else if (event.ctrlKey || event.metaKey) {
          onopen(row.key)
        } else {
          ondiff(row.key)
        }
      } else {
        ontoggle(row.key)
      }
    }
  }

  function reveal(key: string): void {
    const index = rows.findIndex(r => r.key === key)
    const scroller = tree?.closest('main')
    if (!tree || !scroller || index < 0) return
    // The row may not be drawn yet, so this goes by its place in the list.
    const top = tree.getBoundingClientRect().top + index * ROW_HEIGHT
    const screen = scroller.getBoundingClientRect()
    if (top < screen.top) scroller.scrollTop -= screen.top - top
    else if (top + ROW_HEIGHT > screen.bottom) scroller.scrollTop += top + ROW_HEIGHT - screen.bottom
  }

  function onrowclick(row: VisibleRow): void {
    onselect(row.key)
    if (row.kind === 'file') {
      ondiff(row.key)
    } else {
      ontoggle(row.key)
    }
  }
</script>

{#snippet marked(text: string)}
  {#each highlightParts(text, terms) as part, i (i)}{#if part.hit}<mark>{part.text}</mark>{:else}{part.text}{/if}{/each}
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div class="tree" role="tree" aria-label={label} tabindex="0" bind:this={tree} {onkeydown}
  style:height="{rows.length * ROW_HEIGHT}px" style:padding-top="{view.start * ROW_HEIGHT}px">
  {#each drawn as row (row.key)}
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <div
      class={["row", { selected: row.key === selected }]}
      role="treeitem"
      tabindex="-1"
      aria-selected={row.key === selected}
      aria-expanded={row.expanded}
      aria-level={row.depth + 1}
      data-key={row.key}
      style:padding-left="{row.depth * 12 + 4 + indent}px"
      onclick={() => onrowclick(row)}
      oncontextmenu={event => { event.preventDefault(); onselect(row.key); onmenu(row.key, event.clientX, event.clientY) }}
    >
      {#if row.kind === 'file'}
        {#if row.expanded === undefined}
          <span class="twistie"></span>
        {:else}
          <button class="twistie" tabindex="-1" aria-label={row.expanded ? 'Fold nested files' : 'Show nested files'}
            onclick={event => { event.stopPropagation(); onselect(row.key); ontoggle(row.key) }}>
            <i class="codicon {row.expanded ? 'codicon-chevron-down' : 'codicon-chevron-right'}"></i>
          </button>
        {/if}
        <span class="icon file-icon">{@html iconSvg(fileIconFor(row.row.path))}</span>
        {const level = $derived(heat?.(row.row.date))}
        {const lines = $derived(linesOf(row.row))}
        <span class={["label", !level && row.row.pending && `pending ${statusClass(row.row.status)}`, { 'deleted-file': row.row.status === 'D' }]}
          style:color={level ? `var(--ffe-age${level})` : undefined}
          title={fileTooltip(row.row, lines)}>
          {@render marked(row.row.path.slice(row.row.path.lastIndexOf('/') + 1))}
        </span>
        {#if row.showFolder && row.row.path.includes('/')}
          <span class="folder">{@render marked(row.row.path.slice(0, row.row.path.lastIndexOf('/')))}</span>
        {/if}
        <span class="spacer"></span>
        <button class="action" title="Open the file (Ctrl+Enter)" aria-label="Open the file"
          onclick={event => { event.stopPropagation(); onselect(row.key); onopen(row.key) }}>
          <i class="codicon codicon-go-to-file"></i>
        </button>
        <button class="action" title="File History (Shift+Enter)" aria-label="File History"
          onclick={event => { event.stopPropagation(); onselect(row.key); onhistory(row.key) }}>
          <i class="codicon codicon-history"></i>
        </button>
        {#if lines && (lines[0] || lines[1])}
          <span class="lines">{#if lines[0]}<span class="plus">+{lines[0]}</span>{/if}{#if lines[1]}<span class="minus">−{lines[1]}</span>{/if}</span>
        {/if}
        {#if display.showDate && row.row.date !== undefined}
          <span class="age" title={formatExactDateTime(new Date(row.row.date))}>{formatDisplayDate(new Date(row.row.date), display.dateFormat)}</span>
        {/if}
        <span class={["status", statusClass(row.row.status), { committed: !row.row.pending }]}
          title={row.row.pending ? 'Not committed' : 'Committed'}>{row.row.status}</span>
      {:else}
        <i class="codicon twistie {row.expanded ? 'codicon-chevron-down' : 'codicon-chevron-right'}"></i>
        {#if row.kind === 'group'}
          {#if row.icon !== 'moon'}<i class="codicon icon {GROUP_ICONS[row.icon]}"></i>{/if}
          {#if row.commit}
            <span class="label" role="note"
              onmouseenter={event => hoverStart(row.key, event.currentTarget)}
              onmouseleave={hoverEnd}>{row.label}</span>
          {:else}
            <span class="label" title={row.label}>{row.label}</span>
          {/if}
          {#if row.description}<span class="folder">{row.description}</span>{/if}
        {:else}
          {#if row.kind === 'repo'}
            <i class="codicon icon codicon-repo"></i>
          {:else}
            <span class="icon file-icon">{@html iconSvg(row.expanded ? FolderOpen : Folder)}</span>
          {/if}
          <span class={["label", { repo: row.kind === 'repo' }]}>{#if row.kind === 'folder'}{@render marked(row.label)}{:else}{row.label}{/if}</span>
        {/if}
        <span class="spacer"></span>
        {#if row.kind === 'repo' && row.error}
          <span class="error" title={row.error}>git failed</span>
        {:else}
          <span class="count">{row.count}</span>
        {/if}
      {/if}
    </div>
  {/each}
</div>

<svelte:window onresize={measure} onkeydown={hoverClose} onmousedown={hoverClose} onblur={hoverClose} />
<svelte:document onscrollcapture={event => { hoverClose(event); measure() }} />

{#if hover && hoverTip}
  <CommitHoverCard anchor={hover.anchor} header={hoverTip.header} message={hoverTip.message}
    onenter={() => clearTimeout(hoverTimer)} onleave={hoverEnd} />
{/if}

<style>
  .tree {
    box-sizing: border-box;
    outline: none;
    font-size: 13px;
    user-select: none;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 4px;
    height: 22px;
    padding-right: 8px;
    cursor: pointer;
    white-space: nowrap;
  }
  .row:hover {
    background: var(--vscode-list-hoverBackground);
  }
  .row.selected {
    background: var(--ffe-selection);
  }
  .tree:focus-visible .row.selected {
    outline: 1px solid var(--vscode-focusBorder);
    outline-offset: -1px;
  }
  .twistie {
    width: 16px;
    flex-shrink: 0;
    text-align: center;
    opacity: 0.8;
  }
  button.twistie {
    border: none;
    background: none;
    color: inherit;
    padding: 0;
    cursor: pointer;
  }
  .file-icon {
    display: inline-flex;
  }
  .icon {
    flex-shrink: 0;
    opacity: 0.75;
  }
  .label {
    overflow: hidden;
    text-overflow: ellipsis;
    min-width: 0;
  }
  mark {
    color: inherit;
    background: var(--vscode-editor-findMatchHighlightBackground, rgba(234, 92, 0, 0.33));
    border-radius: 2px;
  }
  .label.repo {
    font-weight: 600;
  }
  .label.pending.modified { color: var(--vscode-gitDecoration-modifiedResourceForeground); }
  .label.pending.added { color: var(--vscode-gitDecoration-addedResourceForeground); }
  .label.pending.untracked { color: var(--vscode-gitDecoration-untrackedResourceForeground); }
  .label.pending.renamed { color: var(--vscode-gitDecoration-renamedResourceForeground); }
  .label.pending.deleted,
  .label.deleted-file {
    color: var(--vscode-gitDecoration-deletedResourceForeground);
    text-decoration: line-through;
  }
  .folder {
    color: var(--vscode-descriptionForeground);
    font-size: 12px;
    overflow: hidden;
    text-overflow: ellipsis;
    min-width: 0;
    flex-shrink: 1000;
  }
  .spacer {
    flex: 1;
  }
  .lines {
    display: inline-flex;
    gap: 4px;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }
  .plus { color: var(--vscode-gitDecoration-addedResourceForeground); }
  .minus { color: var(--vscode-gitDecoration-deletedResourceForeground); }
  .age,
  .count {
    color: var(--vscode-descriptionForeground);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }
  .status {
    width: 12px;
    text-align: center;
    font-size: 12px;
    font-weight: 600;
  }
  .status.modified { color: var(--vscode-gitDecoration-modifiedResourceForeground); }
  .status.added { color: var(--vscode-gitDecoration-addedResourceForeground); }
  .status.deleted { color: var(--vscode-gitDecoration-deletedResourceForeground); }
  .status.renamed { color: var(--vscode-gitDecoration-renamedResourceForeground); }
  .status.untracked { color: var(--vscode-gitDecoration-untrackedResourceForeground); }
  .status.committed {
    opacity: 0.55;
  }
  .error {
    color: var(--vscode-errorForeground);
    font-size: 12px;
  }
  .action {
    display: none;
    border: none;
    background: none;
    color: inherit;
    padding: 0 2px;
    cursor: pointer;
    border-radius: 3px;
  }
  .action:hover {
    background: var(--vscode-toolbar-hoverBackground);
  }
  .row:hover .action,
  .row.selected .action {
    display: inline-flex;
  }
</style>
