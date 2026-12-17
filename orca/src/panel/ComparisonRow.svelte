<script lang="ts">
  import type { RepoRefs } from 'orca'
  import type { CommitDisplayOptions } from '../../../src/webview/messages'
  import RefField from './RefField.svelte'
  import type { Comparison } from './comparisons'

  let {
    comparison,
    status,
    expanded,
    removable,
    refs,
    display,
    onwant,
    onchange,
    onremove,
    ontoggle,
  }: {
    comparison: Comparison
    /** Says what the row shows at its end: how many files, still reading, or why git failed. */
    status: { files: number } | { loading: true } | { error: string }
    expanded: boolean
    removable: boolean
    refs: RepoRefs[] | null
    display: CommitDisplayOptions
    onwant: () => void
    /** Applies new refs to this comparison only. */
    onchange: (source: string, target: string) => void
    onremove: () => void
    ontoggle: () => void
  } = $props()

  // Each row keeps its own drafts, so typing in one never touches another comparison.
  let sourceDraft = $state('')
  let targetDraft = $state('')
  $effect.pre(() => {
    sourceDraft = comparison.source
    targetDraft = comparison.target
  })

  /** Applies both fields when either changed; a new row left without a target goes away. */
  function submit(): void {
    const target = targetDraft.trim()
    const source = sourceDraft.trim() === 'HEAD' ? '' : sourceDraft.trim()
    if (!target) {
      if (!comparison.target) onremove()
      else targetDraft = comparison.target
      return
    }
    sourceDraft = source
    targetDraft = target
    if (target !== comparison.target || source !== comparison.source) onchange(source, target)
  }

  /** Swaps the sides: the target becomes the left side, and the left side (or HEAD) the target. */
  function swap(): void {
    const nextSource = targetDraft.trim() === 'HEAD' ? '' : targetDraft.trim()
    targetDraft = sourceDraft.trim() || 'HEAD'
    sourceDraft = nextSource
    submit()
  }
</script>

<form class="comparison" onsubmit={event => { event.preventDefault(); submit() }}>
  <button type="button" class="icon-button twistie" title={expanded ? 'Fold its files' : 'Show its files'} aria-label={expanded ? 'Fold' : 'Unfold'}
    aria-expanded={expanded} onclick={ontoggle}>
    <i class="codicon {expanded ? 'codicon-chevron-down' : 'codicon-chevron-right'}"></i>
  </button>
  <RefField label="Compare" title="Compare: empty for HEAD and your pending changes" placeholder="HEAD"
    bind:value={sourceDraft} {refs} {display} {onwant} onpick={submit} />
  <button type="button" class="icon-button swap" title="Swap sides" aria-label="Swap sides" onclick={swap}>
    <i class="codicon codicon-arrow-swap"></i>
  </button>
  <RefField label="Against" title="Against: a branch, HEAD~10, a commit, or SHA^ for one commit" placeholder="HEAD~10, main, a commit"
    bind:value={targetDraft} {refs} {display} {onwant} onpick={submit} />
  {#if 'loading' in status}
    <span class="status" title="Reading git"><i class="codicon codicon-loading codicon-modifier-spin"></i></span>
  {:else if 'error' in status}
    <span class="status error" title={status.error}><i class="codicon codicon-error"></i></span>
  {:else}
    <span class="status" title="Changed files">{status.files}</span>
  {/if}
  {#if removable}
    <button type="button" class="icon-button remove" title="Remove this comparison" aria-label="Remove this comparison" onclick={onremove}>
      <i class="codicon codicon-close"></i>
    </button>
  {/if}
  <button type="submit" hidden aria-hidden="true"></button>
</form>
{#if comparison.label}
  <div class="label" title={comparison.label}><i class="codicon codicon-git-commit"></i><span class="subject">{comparison.label}</span></div>
{/if}

<style>
  .comparison {
    position: relative;
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 4px 8px;
  }
  .comparison :global(input) {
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
  .comparison :global(input:focus) {
    outline: 1px solid var(--vscode-focusBorder);
    outline-offset: -1px;
  }
  /* A one-commit comparison's subject, lined up under the fields (row padding plus the chevron). */
  .label {
    display: flex;
    align-items: center;
    gap: 4px;
    margin: -2px 8px 2px 36px;
    color: var(--vscode-descriptionForeground);
    font-size: 12px;
    white-space: nowrap;
  }
  .label .subject {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .remove {
    opacity: 0.6;
  }
  .remove:hover {
    opacity: 1;
  }
  .status {
    flex: 0 0 auto;
    min-width: 22px;
    text-align: right;
    color: var(--vscode-descriptionForeground);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }
  .status.error {
    color: var(--vscode-errorForeground);
  }
</style>
