<script lang="ts">
  import type { RepoRefs } from 'orca'
  import type { CommitDisplayOptions } from '../../../src/webview/messages'
  import { formatDisplayDate, formatExactDateTime } from '../../../src/utils/dateDisplay'
  import { refChoices, type Choice } from './refPicker'

  let {
    value = $bindable(),
    label,
    title,
    placeholder,
    refs,
    display,
    onwant,
    onpick,
  }: {
    value: string
    label: string
    title: string
    placeholder: string
    /** The workspace's refs, or null until they've loaded. */
    refs: RepoRefs[] | null
    display: CommitDisplayOptions
    /** Asks for the refs when the list opens. */
    onwant: () => void
    /** Applies the field after a pick, as Enter would; `repo` names the one a picked commit is in, when there are several. */
    onpick: (repo?: string) => void
  } = $props()

  const uid = $props.id()
  const listId = `refs-${uid}`
  let open = $state(false)
  /** Filters by the field's text only once it's typed in: on focus it holds the current ref, and the list shows everything. */
  let typed = $state(false)
  let active = $state(-1)
  let list: HTMLDivElement | undefined = $state()

  const choices = $derived(refChoices(refs ?? [], typed ? value : ''))
  const flat = $derived<Choice[]>([...choices.commits, ...choices.refs])
  /** Lists the repos whose refs didn't load, so a failure doesn't read as "No commits yet". */
  const failures = $derived((refs ?? []).filter(r => r.error).map(r => (r.repo ? `${r.repo}: ${r.error}` : r.error!)))
  const date = (ms: number) => formatDisplayDate(new Date(ms), display.dateFormat)
  /** Marks the row the field already holds, by hash prefix, HEAD~N or name. */
  const isCurrent = (choice: Choice): boolean => {
    const text = value.trim()
    if (!text) return false
    if (choice.kind === 'ref') return choice.value === text
    const back = choice.back === 0 ? ['HEAD', 'HEAD~0'] : [`HEAD~${choice.back}`]
    return back.includes(text) || (text.length >= 7 && choice.hash.startsWith(text))
  }

  function show(): void {
    open = true
    typed = false
    active = -1
    onwant()
  }

  function pick(text: string, repo?: string): void {
    value = text
    open = false
    onpick(repo)
  }

  /** Picks a row. Only a commit's hash belongs to one repo: `HEAD~N` or a tag can mean something in each. */
  function choose(choice: Choice): void {
    pick(choice.value, choice.kind === 'commit' ? choice.repo : undefined)
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape' && open) {
      event.preventDefault()
      event.stopPropagation()
      open = false
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) {
        show()
        return
      }
      const step = event.key === 'ArrowDown' ? 1 : -1
      active = Math.max(-1, Math.min(flat.length - 1, active + step))
      queueMicrotask(() => list?.querySelector('.choice.active')?.scrollIntoView({ block: 'nearest' }))
      return
    }
    if (event.key === 'Enter' && open && active >= 0 && flat[active]) {
      event.preventDefault()
      choose(flat[active])
    }
  }
</script>

<input aria-label={label} {title} {placeholder} spellcheck="false" autocomplete="off"
  role="combobox" aria-expanded={open} aria-autocomplete="list" aria-controls={listId}
  bind:value
  onfocus={show}
  onclick={() => { if (!open) show() }}
  oninput={() => { typed = true; open = true; active = -1 }}
  onblur={() => { open = false; onpick() }}
  {onkeydown} />

{#if open}
  <!-- Mousedown keeps focus in the field, so the click lands before blur closes the list. -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="choices popover" id={listId} role="listbox" tabindex="-1" aria-label="{label}: commits, branches and tags" bind:this={list}
    onmousedown={event => event.preventDefault()}>
    {#if refs === null}
      <div class="note">Reading refs…</div>
    {/if}
    {#each failures as failure (failure)}
      <div class="note">Refs didn't load: {failure}</div>
    {/each}
    {#if refs !== null && flat.length === 0 && (failures.length === 0 || (typed && value.trim()))}
      <div class="note">{typed && value.trim() ? 'No commit, branch or tag matches. Enter uses the text as typed.' : 'No commits yet.'}</div>
    {/if}
    {#if choices.commits.length}
      <div class="section">Commits on HEAD</div>
      {#each choices.commits as c, i (`${c.repo ?? ''}${c.hash}`)}
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <div class={["choice", { active: active === i, current: isCurrent(c) }]} role="option" tabindex="-1" aria-selected={active === i}
          title="{c.subject}\n{c.hash}\n{c.author} · {formatExactDateTime(new Date(c.date))}"
          onclick={() => choose(c)}>
          <button type="button" class="back" title="Use HEAD~{c.back}: it moves along with each new commit, where the hash stays on this one"
            onclick={event => { event.stopPropagation(); pick(c.back === 0 ? 'HEAD' : `HEAD~${c.back}`) }}>{c.back === 0 ? 'HEAD' : `~${c.back}`}</button>
          {#each c.tags as tag (tag)}
            <button type="button" class="tag" title="Use the tag {tag}"
              onclick={event => { event.stopPropagation(); pick(tag) }}><i class="codicon codicon-tag"></i>{tag}</button>
          {/each}
          <span class="name">{c.subject}</span>
          {#if c.repo !== undefined}<span class="meta">{c.repo || '(root)'}</span>{/if}
          <span class="meta hash">{c.hash.slice(0, 7)}</span>
          {#if display.showDate}<span class="meta">{date(c.date)}</span>{/if}
        </div>
      {/each}
    {/if}
    {#if choices.refs.length}
      <div class="section">Branches and tags</div>
      {#each choices.refs as r, j (r.value)}
        {const i = $derived(choices.commits.length + j)}
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <div class={["choice", { active: active === i, current: isCurrent(r) }]} role="option" tabindex="-1" aria-selected={active === i}
          title={r.inRepos ? `${r.value}: only in ${r.inRepos} of ${refs?.length} repos` : r.value}
          onclick={() => choose(r)}>
          <i class="codicon {r.tag ? 'codicon-tag' : 'codicon-git-branch'}"></i>
          <span class="name">{r.value}</span>
          {#if r.inRepos}<span class="meta">{r.inRepos} of {refs?.length} repos</span>{/if}
          {#if r.back !== undefined}<span class="meta" title="{r.value} is {r.back} commits back on HEAD's line">{r.back === 0 ? 'HEAD' : `HEAD~${r.back}`}</span>{/if}
          {#if display.showDate}<span class="meta">{date(r.date)}</span>{/if}
        </div>
      {/each}
    {/if}
  </div>
{/if}

<style>
  /* Positioned against the fields' row, so the list spans both fields rather than one narrow input. */
  .choices {
    position: absolute;
    top: calc(100% + 2px);
    left: 0;
    right: 0;
    z-index: 10;
    max-height: 320px;
    overflow: auto;
    padding: 4px 0;
  }
  .section {
    padding: 6px 10px 2px;
    color: var(--vscode-descriptionForeground);
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.04em;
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
  .choice:hover {
    background: var(--vscode-list-hoverBackground);
  }
  .choice.active {
    background: var(--ffe-selection);
  }
  /* The field's current value: a bar at the edge, so it shows under hover and the keyboard's row too. */
  .choice.current {
    box-shadow: inset 2px 0 0 var(--vscode-focusBorder);
  }
  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .meta {
    color: var(--vscode-descriptionForeground);
    font-variant-numeric: tabular-nums;
  }
  .hash {
    font-family: var(--vscode-editor-font-family, monospace);
  }
  .back {
    flex: 0 0 auto;
    min-width: 34px;
    padding: 0 4px;
    border: none;
    border-radius: 3px;
    font: inherit;
    font-variant-numeric: tabular-nums;
    color: var(--vscode-foreground);
    background: var(--vscode-button-secondaryBackground);
    cursor: pointer;
  }
  .back:hover {
    background: var(--vscode-toolbar-hoverBackground);
    outline: 1px solid var(--vscode-focusBorder);
  }
  .codicon {
    opacity: 0.75;
  }
  /* A release stands out on the line: the tag's own colour, like a badge. */
  .tag {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 0 5px;
    border: 1px solid var(--vscode-gitDecoration-addedResourceForeground);
    border-radius: 9px;
    font: inherit;
    font-size: 11px;
    line-height: 15px;
    color: var(--vscode-gitDecoration-addedResourceForeground);
    background: none;
    cursor: pointer;
  }
  .tag:hover {
    background: var(--vscode-toolbar-hoverBackground);
  }
  .tag .codicon {
    font-size: 12px;
    opacity: 1;
  }
</style>
