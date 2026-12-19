<script lang="ts">
  import type { WorkspaceChoice } from 'orca'
  import { searchTerms } from './search'

  let {
    title,
    load,
    onpick,
  }: {
    /** Names the focused workspace, on the button. */
    title: string
    /** Reads Orca's workspaces when the list opens. */
    load: () => Promise<WorkspaceChoice[]>
    /** Shows the picked workspace in Orca; the panel follows it. */
    onpick: (id: string) => void
  } = $props()

  let open = $state(false)
  let choices = $state<WorkspaceChoice[] | null>(null)
  /** Holds why Orca's workspace list didn't load, so it isn't shown as an empty match. */
  let listError = $state<string | null>(null)
  let filter = $state('')
  let active = $state(-1)
  let root: HTMLDivElement | undefined = $state()

  const shown = $derived.by(() => {
    const terms = searchTerms(filter)
    return (choices ?? []).filter(c => terms.every(t => `${c.title}\n${c.branch ?? ''}\n${c.project ?? ''}`.toLowerCase().includes(t)))
  })
  const pickable = $derived(shown.filter(c => !c.remote && !c.current))

  async function toggle(): Promise<void> {
    if (open) {
      open = false
      return
    }
    open = true
    filter = ''
    active = -1
    queueMicrotask(() => root?.querySelector<HTMLInputElement>('input')?.focus())
    listError = null
    choices = await load().catch(error => {
      listError = error instanceof Error ? error.message : String(error)
      return []
    })
  }

  function pick(choice: WorkspaceChoice): void {
    if (choice.remote || choice.current) return
    open = false
    onpick(choice.id)
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault()
      open = false
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      active = Math.max(-1, Math.min(pickable.length - 1, active + (event.key === 'ArrowDown' ? 1 : -1)))
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      const choice = pickable[active] ?? (pickable.length === 1 ? pickable[0] : undefined)
      if (choice) pick(choice)
    }
  }
</script>

<svelte:window onmousedown={event => { if (open && root && !root.contains(event.target as Node)) open = false }} />

<div class="picker" bind:this={root}>
  <button class="current" title="Switch to another workspace" aria-haspopup="listbox" aria-expanded={open} onclick={() => void toggle()}>
    <i class="codicon codicon-repo"></i><span class="text">{title}</span><i class="codicon codicon-chevron-down caret"></i>
  </button>
  {#if open}
    <div class="list" role="listbox" tabindex="-1" aria-label="Workspaces">
      <input type="search" placeholder="Filter workspaces" aria-label="Filter workspaces" spellcheck="false" bind:value={filter} {onkeydown}
        oninput={() => (active = -1)} />
      {#if choices === null}
        <div class="note">Reading workspaces…</div>
      {:else if listError}
        <div class="note">Orca's workspace list didn't load: {listError}</div>
      {:else if shown.length === 0}
        <div class="note">No workspace matches.</div>
      {/if}
      {#each shown as c (c.id)}
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <div class="choice" class:active={pickable[active] === c} class:current={c.current} class:remote={c.remote}
          role="option" tabindex="-1" aria-selected={c.current} aria-disabled={c.remote || c.current}
          title={c.remote ? `${c.title}: on another machine; the plugin reads this computer's repositories only` : c.current ? `${c.title}: shown now` : `Show ${c.title} in Orca`}
          onclick={() => pick(c)}>
          <i class="codicon {c.current ? 'codicon-check' : c.kind === 'worktree' ? 'codicon-git-branch' : 'codicon-folder'}"></i>
          <span class="name">{c.title}{#if c.project && c.project !== c.title}<span class="project">{c.project}</span>{/if}</span>
          {#if c.remote}<span class="meta">other machine</span>{:else if c.branch}<span class="meta">{c.branch}</span>{/if}
        </div>
      {/each}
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
    margin-left: -4px;
    padding: 1px 4px;
    border: none;
    border-radius: 4px;
    font: inherit;
    color: inherit;
    background: none;
    cursor: pointer;
  }
  .current:hover {
    color: var(--vscode-foreground);
    background: var(--vscode-toolbar-hoverBackground);
  }
  .text {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .codicon {
    flex: 0 0 auto;
    font-size: 14px;
  }
  .caret {
    opacity: 0.7;
  }
  .list {
    position: absolute;
    top: calc(100% + 4px);
    left: -4px;
    z-index: 30;
    width: max-content;
    min-width: 220px;
    max-width: min(360px, calc(100vw - 16px));
    max-height: 360px;
    overflow: auto;
    padding: 4px 0;
    border-radius: 6px;
    background: var(--orca-popover, var(--vscode-editor-background));
    border: 1px solid var(--vscode-panel-border);
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.3);
    font-size: 12px;
    color: var(--vscode-foreground);
  }
  .list input {
    display: block;
    box-sizing: border-box;
    width: calc(100% - 12px);
    height: 24px;
    margin: 2px 6px 4px;
    padding: 0 6px;
    font: inherit;
    color: var(--vscode-input-foreground);
    background: var(--vscode-input-background);
    border: 1px solid var(--vscode-input-border);
    border-radius: 4px;
  }
  .list input:focus {
    outline: 1px solid var(--vscode-focusBorder);
    outline-offset: -1px;
  }
  /* A worktree's project, when its folder is named otherwise. */
  .project {
    margin-left: 6px;
    color: var(--vscode-descriptionForeground);
  }
  .note {
    padding: 6px 10px;
    color: var(--vscode-descriptionForeground);
  }
  .choice {
    display: flex;
    align-items: center;
    gap: 6px;
    height: 22px;
    padding: 0 10px;
    cursor: pointer;
    white-space: nowrap;
  }
  .choice:hover:not(.current):not(.remote),
  .choice.active {
    background: var(--vscode-list-hoverBackground);
  }
  .choice.current {
    cursor: default;
    font-weight: 600;
  }
  .choice.remote {
    cursor: default;
    opacity: 0.5;
  }
  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .meta {
    color: var(--vscode-descriptionForeground);
  }
</style>
