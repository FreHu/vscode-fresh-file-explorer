<script lang="ts">
  import type { MenuAction, MenuItem } from './menu'

  let {
    items,
    x,
    y,
    onpick,
    onclose,
  }: {
    items: MenuItem[]
    x: number
    y: number
    onpick: (action: MenuAction) => void
    onclose: () => void
  } = $props()

  let menu: HTMLDivElement | undefined = $state()
  let active = $state(0)
  // Kept inside the panel: opens up or left when the click is near the bottom or right edge.
  let left = $state(0)
  let top = $state(0)

  $effect(() => {
    if (!menu) return
    const { width, height } = menu.getBoundingClientRect()
    left = Math.max(4, Math.min(x, window.innerWidth - width - 4))
    top = Math.max(4, y + height > window.innerHeight - 4 ? y - height : y)
    menu.focus()
  })

  function onkeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      onclose()
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      active = (active + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length
    } else if (event.key === 'Enter') {
      onpick(items[active].action)
    } else {
      return
    }
    event.preventDefault()
    event.stopPropagation()
  }
</script>

<!-- A click outside closes the menu; a right-click outside opens the next one instead. -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<div class="backdrop" onclick={onclose} oncontextmenu={event => { event.preventDefault(); onclose() }}></div>
<div class="menu" role="menu" tabindex="-1" bind:this={menu} style:left="{left}px" style:top="{top}px" {onkeydown}>
  {#each items as entry, i (entry.action)}
    {#if entry.separator}<div class="separator" role="separator"></div>{/if}
    <button role="menuitem" class:active={i === active} class:danger={entry.danger}
      onmouseenter={() => (active = i)} onclick={() => onpick(entry.action)}>{entry.label}</button>
  {/each}
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 10;
  }
  .menu {
    position: fixed;
    z-index: 11;
    min-width: 190px;
    padding: 4px;
    background: var(--orca-popover, var(--vscode-editor-background));
    color: var(--orca-popover-foreground, var(--vscode-foreground));
    border: 1px solid var(--vscode-panel-border);
    border-radius: 6px;
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.35);
    outline: none;
    font-size: 13px;
  }
  button {
    display: block;
    width: 100%;
    text-align: left;
    border: none;
    background: none;
    color: inherit;
    font: inherit;
    padding: 4px 10px;
    border-radius: 4px;
    cursor: pointer;
  }
  button.active {
    background: var(--ffe-selection);
  }
  button.danger {
    color: var(--vscode-gitDecoration-deletedResourceForeground);
  }
  .separator {
    height: 1px;
    margin: 4px 6px;
    background: var(--vscode-panel-border);
  }
</style>
