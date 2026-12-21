<script lang="ts">
  import { commitMessageHtml } from '../../../src/utils/commitMarkdown'

  let {
    anchor,
    header,
    message,
    onenter,
    onleave,
  }: {
    /** Places the card below this box, or above it when there is no room below. */
    anchor: DOMRect
    /** Holds the plain lines above the message: hash, author, date, file count. */
    header: string
    message: string
    onenter: () => void
    onleave: () => void
  } = $props()

  let card: HTMLDivElement | undefined = $state()
  let top = $state(0)
  let left = $state(0)

  const html = $derived(commitMessageHtml(message))

  $effect(() => {
    if (!card) return
    void html
    const { width, height } = card.getBoundingClientRect()
    const below = anchor.bottom + 2
    top = below + height > window.innerHeight - 4 ? Math.max(4, anchor.top - 2 - height) : below
    left = Math.max(4, Math.min(anchor.left, window.innerWidth - width - 4))
  })
</script>

<div class="card popover" role="tooltip" bind:this={card} style:top="{top}px" style:left="{left}px"
  onmouseenter={onenter} onmouseleave={onleave}>
  <div class="header">{header}</div>
  {#if message}
    <!-- commitMessageHtml escapes raw HTML and drops links and images. -->
    <div class="subject">{@html html.subject}</div>
    {#if html.body}<div class="body">{@html html.body}</div>{/if}
  {/if}
</div>

<style>
  .card {
    position: fixed;
    z-index: 30;
    max-width: min(480px, calc(100vw - 8px));
    max-height: calc(100vh - 8px);
    overflow: auto;
    padding: 6px 10px;
    white-space: normal;
    user-select: text;
    cursor: auto;
  }
  .header {
    white-space: pre-wrap;
    color: var(--vscode-descriptionForeground);
    font-variant-numeric: tabular-nums;
  }
  .subject {
    margin-top: 6px;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .body {
    overflow-wrap: anywhere;
  }
  .body :global(p),
  .body :global(ul),
  .body :global(ol),
  .body :global(pre),
  .body :global(blockquote) {
    margin: 6px 0 0;
  }
  .body :global(ul),
  .body :global(ol) {
    padding-left: 18px;
  }
  .body :global(h1),
  .body :global(h2),
  .body :global(h3),
  .body :global(h4) {
    margin: 8px 0 0;
    font-size: 12px;
  }
  .card :global(code) {
    font-family: var(--vscode-editor-font-family, monospace);
    background: var(--vscode-textCodeBlock-background, rgba(127, 127, 127, 0.15));
    border-radius: 3px;
    padding: 0 3px;
  }
  .body :global(pre) {
    padding: 4px 6px;
    background: var(--vscode-textCodeBlock-background, rgba(127, 127, 127, 0.15));
    border-radius: 4px;
    overflow-x: auto;
  }
  .body :global(pre code) {
    padding: 0;
    background: none;
  }
  .body :global(blockquote) {
    padding-left: 8px;
    border-left: 3px solid var(--vscode-textBlockQuote-border, var(--vscode-panel-border));
    color: var(--vscode-descriptionForeground);
  }
  .card :global(.link) {
    color: var(--vscode-textLink-foreground);
    text-decoration: underline;
  }
</style>
