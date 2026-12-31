<script lang="ts">
  import type { RepoPath, RepoRefs } from 'orca'
  import type { CommitDisplayOptions } from '../../../src/webview/messages'
  import RefField from './RefField.svelte'
  import type { Comparison } from './comparisons'

  let {
    comparison,
    status,
    expanded,
    removable,
    repos,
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
    /** The workspace's repos, to choose one from. */
    repos: RepoPath[]
    refs: RepoRefs[] | null
    display: CommitDisplayOptions
    onwant: () => void
    /** Applies new refs, and the path of the repo to run in, to this comparison only. */
    onchange: (source: string, target: string, repo: string | undefined) => void
    onremove: () => void
    ontoggle: () => void
  } = $props()

  // Each row keeps its own drafts, so typing in one never touches another comparison.
  let sourceDraft = $state('')
  let targetDraft = $state('')
  /** Holds the chosen repo's path, '' for all. */
  let repoDraft = $state('')
  // One by one, so tying the comparison to a repo leaves what is being typed alone.
  const source = $derived(comparison.source)
  const target = $derived(comparison.target)
  const repo = $derived(comparison.repo ?? '')
  $effect.pre(() => { sourceDraft = source })
  $effect.pre(() => { targetDraft = target })
  $effect.pre(() => { repoDraft = repo })
  const repoName = $derived(repos.find(r => r.path === repoDraft)?.name)
  /** Offers the chosen repo's refs only. */
  const shownRefs = $derived(repoDraft && refs ? refs.filter(r => r.repo === repoName) : refs)

  /** Applies what changed; a new row waits for its target. A commit picked from several repos' ties the comparison to its own. */
  function submit(pickedRepo?: string): void {
    const picked = pickedRepo === undefined ? undefined : repos.find(r => r.name === pickedRepo)?.path
    if (picked) repoDraft = picked
    const nextTarget = targetDraft.trim()
    const nextSource = sourceDraft.trim() === 'HEAD' ? '' : sourceDraft.trim()
    if (!nextTarget) {
      targetDraft = target
      return
    }
    sourceDraft = nextSource
    targetDraft = nextTarget
    if (nextTarget !== target || nextSource !== source || repoDraft !== repo) onchange(nextSource, nextTarget, repoDraft || undefined)
  }

  /** Removes a new row once focus leaves it altogether without a target. */
  function onfocusout(event: FocusEvent & { currentTarget: HTMLFormElement }): void {
    if (!target && !targetDraft.trim() && !event.currentTarget.contains(event.relatedTarget as Node | null)) onremove()
  }

  /** Swaps the sides: the target becomes the left side, and the left side (or HEAD) the target. */
  function swap(): void {
    const nextSource = targetDraft.trim() === 'HEAD' ? '' : targetDraft.trim()
    targetDraft = sourceDraft.trim() || 'HEAD'
    sourceDraft = nextSource
    submit()
  }
</script>

<form {onfocusout} onsubmit={event => { event.preventDefault(); submit() }}>
<div class="refs">
  <button type="button" class="icon-button twistie" title={expanded ? 'Fold its files' : 'Show its files'} aria-label={expanded ? 'Fold' : 'Unfold'}
    aria-expanded={expanded} onclick={ontoggle}>
    <i class="codicon {expanded ? 'codicon-chevron-down' : 'codicon-chevron-right'}"></i>
  </button>
  <RefField label="Compare" title="Compare: empty for HEAD and your pending changes" placeholder="HEAD"
    bind:value={sourceDraft} refs={shownRefs} {display} {onwant} onpick={submit} />
  <button type="button" class="icon-button swap" title="Swap sides" aria-label="Swap sides" onclick={swap}>
    <i class="codicon codicon-arrow-swap"></i>
  </button>
  <RefField label="Against" title="Against: a branch, HEAD~10, a commit, or SHA^ for one commit" placeholder="HEAD~10, main, a commit"
    bind:value={targetDraft} refs={shownRefs} {display} {onwant} onpick={submit} />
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
</div>
{#if repos.length > 1 || repoDraft || comparison.label}
  <div class="label">
    {#if repos.length > 1 || repoDraft}
      <select class="repo" aria-label="Repository" bind:value={repoDraft} onchange={() => submit()}
        title={repoDraft ? `Compares in this repository only: ${repoDraft}` : 'Compares in every repository that has both refs. Picking a commit chooses its repository.'}>
        <option value="">All repos</option>
        {#each repos as r (r.path)}<option value={r.path}>{r.name || '(root)'}</option>{/each}
        {#if repoDraft && repoName === undefined}<option value={repoDraft}>{repoDraft.slice(repoDraft.lastIndexOf('/') + 1)}</option>{/if}
      </select>
    {/if}
    {#if comparison.label}
      <i class="codicon codicon-git-commit"></i><span class="subject" title={comparison.label}>{comparison.label}</span>
    {/if}
  </div>
{/if}
</form>

<style>
  .refs {
    position: relative;
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 4px 8px;
  }
  .refs :global(input) {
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
  .refs :global(input:focus) {
    outline: 1px solid var(--vscode-focusBorder);
    outline-offset: -1px;
  }
  /* The repo it runs in and a one-commit comparison's subject, lined up under the fields (row padding plus the chevron). */
  .label {
    display: flex;
    align-items: center;
    gap: 4px;
    margin: -2px 8px 2px 36px;
    color: var(--vscode-descriptionForeground);
    font-size: 12px;
    white-space: nowrap;
  }
  .repo {
    flex: 0 1 auto;
    field-sizing: content;
    min-width: 0;
    max-width: 60%;
    height: 20px;
    padding: 0 2px;
    font: inherit;
    color: inherit;
    background: var(--vscode-editor-background);
    border: 1px solid transparent;
    border-radius: 4px;
    text-overflow: ellipsis;
    cursor: pointer;
  }
  .repo:hover,
  .repo:focus {
    color: var(--vscode-foreground);
    border-color: var(--vscode-input-border);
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
