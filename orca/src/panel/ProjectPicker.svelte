<script lang="ts">
  import type { BotProjects, ProjectChoice } from 'orca'
  import { projectsLabel, toggleProject } from './projectChoice'
  import { searchTerms } from './search'

  let {
    chosen,
    open = $bindable(false),
    load,
    onchoose,
  }: {
    /** Names the projects the bot's view shows now, or `all`. */
    chosen: 'all' | string[]
    open?: boolean
    /** Reads the projects on this computer, and which are chosen, when the list opens. */
    load: () => Promise<{ chosen: BotProjects; projects: ProjectChoice[] }>
    /** Takes the new choice once the list closes, so ticking several reads git once. */
    onchoose: (chosen: BotProjects) => void
  } = $props()

  let projects = $state<ProjectChoice[] | null>(null)
  let listError = $state<string | null>(null)
  let draft = $state<BotProjects>([])
  let before = ''
  let filter = $state('')
  let root: HTMLDivElement | undefined = $state()

  const shown = $derived.by(() => {
    const terms = searchTerms(filter)
    return (projects ?? []).filter(p => terms.every(t => `${p.name}\n${p.path}`.toLowerCase().includes(t)))
  })

  $effect(() => {
    if (!open) return
    filter = ''
    projects = null
    listError = null
    root?.querySelector<HTMLInputElement>('input[type=search]')?.focus()
    load().then(answer => {
      draft = answer.chosen
      before = JSON.stringify(answer.chosen)
      projects = answer.projects
    }, error => (listError = error instanceof Error ? error.message : String(error)))
  })

  function close(): void {
    open = false
    if (projects && JSON.stringify(draft) !== before) onchoose($state.snapshot(draft))
  }
</script>

<!-- A click elsewhere in Orca reaches the panel only as a lost focus. -->
<svelte:window onblur={() => { if (open) close() }} onmousedown={event => { if (open && root && !root.contains(event.target as Node)) close() }}
  onkeydown={event => { if (open && event.key === 'Escape') { event.preventDefault(); close() } }} />

<div class="picker" bind:this={root}>
  <button class="current" title={chosen === 'all' ? 'Shows every project on this computer. Click to choose.' : chosen.length ? `Shows ${chosen.join(', ')}. Click to choose.` : 'Choose the projects this bot shows'}
    aria-haspopup="dialog" aria-expanded={open} onclick={() => (open ? close() : (open = true))}>
    <i class="codicon codicon-checklist"></i><span class="text">{projectsLabel(chosen)}</span><i class="codicon codicon-chevron-down"></i>
  </button>
  {#if open}
    <div class="projects popover" role="dialog" aria-label="Projects this bot shows">
      <input type="search" placeholder="Filter projects" aria-label="Filter projects" spellcheck="false" bind:value={filter} />
      {#if listError}
        <div class="note">The project list didn't load: {listError}</div>
      {:else if projects === null}
        <div class="note">Reading projects…</div>
      {:else}
        {#if !filter.trim()}
          <label class="all" title="Projects you add later show too">
            <input type="checkbox" checked={draft === 'all'} onchange={event => (draft = event.currentTarget.checked ? 'all' : [])} />
            <span class="name">All projects, and new ones</span>
          </label>
        {/if}
        {#each shown as p (p.id)}
          <label title={p.path}>
            <input type="checkbox" checked={draft === 'all' || draft.includes(p.id)}
              onchange={() => (draft = toggleProject(draft, p.id, (projects ?? []).map(q => q.id)))} />
            <span class="name">{p.name}</span><span class="path">{p.path}</span>
          </label>
        {:else}
          <div class="note">{projects.length ? 'No project matches.' : 'Orca has no projects on this computer.'}</div>
        {/each}
        <div class="footer"><button onclick={close}>Done</button></div>
      {/if}
    </div>
  {/if}
</div>

<style>
  .picker {
    position: relative;
    display: flex;
    min-width: 0;
  }
  .current {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
    padding: 1px 4px;
    font: inherit;
    color: inherit;
    background: none;
    border: none;
    border-radius: 4px;
    cursor: pointer;
  }
  .current:hover,
  label:hover {
    color: var(--vscode-foreground);
    background: var(--vscode-toolbar-hoverBackground);
  }
  .codicon {
    flex: 0 0 auto;
    font-size: 14px;
  }
  .text,
  .name,
  .path {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .projects {
    position: absolute;
    top: calc(100% + 4px);
    right: 0;
    z-index: 30;
    width: min(340px, calc(100vw - 16px));
    max-height: min(420px, calc(100vh - 48px));
    overflow: auto;
    padding-top: 4px;
  }
  .projects input[type='search'] {
    box-sizing: border-box;
    width: calc(100% - 12px);
    margin: 2px 6px 4px;
  }
  label {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 3px 10px;
    cursor: pointer;
  }
  label input[type='checkbox'] {
    flex: none;
    width: 14px;
    height: 14px;
    margin: 0;
  }
  .all {
    margin-bottom: 4px;
    border-bottom: 1px solid var(--vscode-panel-border);
  }
  .name {
    flex: 0 1 auto;
    color: var(--vscode-foreground);
  }
  /* Cut at its start: the end tells two paths apart. */
  .path {
    flex: 1;
    min-width: 40px;
    direction: rtl;
    text-align: right;
    unicode-bidi: plaintext;
  }
  .note {
    padding: 6px 10px;
  }
  .footer {
    position: sticky;
    bottom: 0;
    display: flex;
    justify-content: flex-end;
    padding: 6px 10px;
    background: inherit;
    border-top: 1px solid var(--vscode-panel-border);
  }
  .footer button {
    padding: 3px 12px;
    font: inherit;
    color: var(--vscode-button-secondaryForeground);
    background: var(--vscode-button-secondaryBackground);
    border: none;
    border-radius: 4px;
    cursor: pointer;
  }
</style>
