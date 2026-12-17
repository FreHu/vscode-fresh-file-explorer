// Components panel: Orca strips the types and compiles the JSX when the panel loads.
import {
  atom,
  Button,
  Callout,
  IconButton,
  Input,
  on,
  plugin,
  read,
  Row,
  Select,
  set,
  Spinner,
  Stack,
  Tab,
  Tabs,
  Text,
  Tree,
  update,
  type FileRow,
  type PanelContext,
  type RepoFiles,
  type TreeItem,
} from 'orca'
import './protocol.ts'

type TabName = 'compare' | 'fresh'
type Load = { state: 'idle' } | { state: 'loading' } | { state: 'done'; repos: RepoFiles[] } | { state: 'failed'; message: string }

const tab = atom<TabName>('tab', 'compare', { persist: 'plugin' })
/** The ref HEAD is compared against; `HEAD~10` rolls with each commit. */
const target = atom('compare.target', 'HEAD~10', { persist: 'plugin' })
const days = atom('fresh.days', '7', { persist: 'plugin' })
const workspaceName = atom<string | null>(null)
const compare = atom<Load>({ state: 'idle' })
const fresh = atom<Load>({ state: 'idle' })
const openError = atom<string | null>(null)
/** Folders the user closed; everything else opens, including folders a live update adds. */
const collapsed = atom<string[]>([])

const DAY_OPTIONS = [
  { value: '1', label: 'Today' },
  { value: '3', label: '3 days' },
  { value: '7', label: 'Week' },
  { value: '14', label: '2 weeks' },
  { value: '30', label: 'Month' },
]

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Runs `load` at most once at a time; a call while one runs queues a single rerun, so a burst of
 * file events costs two git reads, not one per event.
 */
function singleFlight(load: (quiet: boolean) => Promise<void>): (quiet?: boolean) => Promise<void> {
  let running: Promise<void> | undefined
  let rerun = false
  const run = async (quiet = false): Promise<void> => {
    if (running) {
      rerun = true
      return running
    }
    running = load(quiet).finally(() => {
      running = undefined
      if (rerun) {
        rerun = false
        void run(true)
      }
    })
    return running
  }
  return run
}

/** Loads one tab; `quiet` keeps the current list on screen while git runs, for live updates. */
function tabLoader(
  state: typeof compare,
  request: () => Promise<{ repos: RepoFiles[] }>,
): (quiet?: boolean) => Promise<void> {
  return singleFlight(async quiet => {
    if (!quiet || read(state).state !== 'done') {
      set(state, { state: 'loading' })
    }
    try {
      set(state, { state: 'done', repos: (await request()).repos })
    } catch (error) {
      set(state, { state: 'failed', message: message(error) })
    }
  })
}

const loadCompare = tabLoader(compare, () => plugin.request('compare.load', { target: read(target) }))
const loadFresh = tabLoader(fresh, () => plugin.request('fresh.load', { days: Number(read(days)) }))

/** Marks which tab's list predates the last change, so switching to it reloads. */
const stale = { compare: false, fresh: false }

async function loadWorkspace(): Promise<void> {
  const answer = await plugin.request('workspace.current').catch(error => ({ error: message(error) }))
  if ('error' in answer) {
    set(workspaceName, null)
    set(compare, { state: 'failed', message: answer.error })
    set(fresh, { state: 'failed', message: answer.error })
    return
  }
  set(workspaceName, answer.name)
  stale.compare = true
  stale.fresh = true
  await loadTab(read(tab))
}

function loadTab(name: TabName, quiet = false): Promise<void> {
  stale[name] = false
  return name === 'compare' ? loadCompare(quiet) : loadFresh(quiet)
}

/** Reloads the tab on screen and marks the other one for its next showing. */
function onReposChanged(): void {
  const shown = read(tab)
  stale[shown === 'compare' ? 'fresh' : 'compare'] = true
  void loadTab(shown, true)
}

/** Asks often enough that a worker Orca stopped while idle is back watching within this time. */
const WATCH_CHECK_MS = 30_000

/** Shows a date as the time since it, in the largest whole unit: `5m`, `3h`, `2d`. */
function age(at: number | undefined): string {
  if (at === undefined) {
    return ''
  }
  const minutes = Math.max(0, Math.round((Date.now() - at) / 60_000))
  if (minutes < 60) {
    return `${minutes}m`
  }
  const hours = Math.round(minutes / 60)
  return hours < 48 ? `${hours}h` : `${Math.round(hours / 24)}d`
}

function fileItem(row: FileRow): TreeItem {
  const status = row.pending ? `${row.status} pending` : row.status
  return {
    key: `f:${row.key}`,
    label: row.path.slice(row.path.lastIndexOf('/') + 1),
    description: [status, age(row.date)].filter(Boolean).join(' · '),
    icon: 'file',
  }
}

interface Folder {
  folders: Map<string, Folder>
  files: FileRow[]
  /** Newest change below this folder; orders sibling folders. */
  newest: number
}

function emptyFolder(): Folder {
  return { folders: new Map(), files: [], newest: 0 }
}

/** Newest first, pending before committed at the same time. */
function byRecency(a: FileRow, b: FileRow): number {
  return (b.date ?? 0) - (a.date ?? 0) || Number(b.pending) - Number(a.pending)
}

function folderTree(rows: FileRow[]): Folder {
  const root = emptyFolder()
  for (const row of rows) {
    const segments = row.path.split('/')
    segments.pop()
    let folder = root
    folder.newest = Math.max(folder.newest, row.date ?? 0)
    for (const segment of segments) {
      let next = folder.folders.get(segment)
      if (!next) {
        next = emptyFolder()
        folder.folders.set(segment, next)
      }
      folder = next
      folder.newest = Math.max(folder.newest, row.date ?? 0)
    }
    folder.files.push(row)
  }
  return root
}

/** Lists a folder's subfolders, newest first, then its files; a chain of lone subfolders shows as one `a/b` row. */
function folderItems(folder: Folder, keyPrefix: string): TreeItem[] {
  const folders = [...folder.folders].sort(([, a], [, b]) => b.newest - a.newest).map(([name, sub]) => {
    let label = name
    let node = sub
    while (node.files.length === 0 && node.folders.size === 1) {
      const [[childName, child]] = node.folders
      label = `${label}/${childName}`
      node = child
    }
    const key = `${keyPrefix}/${label}`
    return { key: `d:${key}`, label, icon: 'folder' as const, children: folderItems(node, key) }
  })
  return [...folders, ...[...folder.files].sort(byRecency).map(fileItem)]
}

/** Builds one node per repo with its folders, or the folders alone when the workspace is one repo. */
function treeItems(repos: RepoFiles[]): TreeItem[] {
  if (repos.length === 1) {
    return folderItems(folderTree(repos[0].files), repos[0].repo)
  }
  return repos
    .filter(r => r.files.length > 0 || r.error)
    .map(r => ({
      key: `r:${r.repo}`,
      label: r.repo || '(root)',
      description: r.error ? 'git failed' : `${r.files.length}`,
      icon: 'branch' as const,
      children: folderItems(folderTree(r.files), r.repo),
    }))
}

/** Collects every node key that has children, so the tree opens fully expanded. */
function branchKeys(items: readonly TreeItem[]): string[] {
  return items.flatMap(item => (item.children?.length ? [item.key, ...branchKeys(item.children)] : []))
}

const rowsByKey = new Map<string, FileRow>()

/** The file row the tree has selected; its actions show above the tree. */
const selected = atom<string | null>(null)

async function openRow(key: string, what: 'file' | 'history'): Promise<void> {
  const row = rowsByKey.get(key)
  if (!row) {
    return
  }
  const result = await plugin.request(what === 'file' ? 'file.open' : 'history.open', { repo: row.repo, path: row.path })
  set(openError, result.opened ? null : `${row.path} didn't open: ${result.reason ?? 'unknown reason'}`)
}

function SelectionActions() {
  const key = read(selected)
  const row = key === null ? undefined : rowsByKey.get(key)
  if (key === null || !row) {
    return null
  }
  return (
    <Row gap="xs" align="center">
      <Text size="xs" truncate>{row.path}</Text>
      <Button size="xs" variant="outline" icon="file" onPress={() => void openRow(key, 'file')}>Open</Button>
      <Button size="xs" variant="outline" icon="activity" onPress={() => void openRow(key, 'history')}>History</Button>
    </Row>
  )
}

function Results(props: { load: Load; label: string; empty: string }) {
  const { load } = props
  if (load.state === 'idle' || load.state === 'loading') {
    return <Spinner label="Reading git" />
  }
  if (load.state === 'failed') {
    return <Callout tone="danger" title="Couldn't read the repositories">{load.message}</Callout>
  }
  for (const repo of load.repos) {
    for (const row of repo.files) {
      rowsByKey.set(`f:${row.key}`, row)
    }
  }
  const failed = load.repos.filter(r => r.error)
  const items = treeItems(load.repos)
  const collapsedKeys = new Set(read(collapsed))
  return (
    <Stack gap="sm">
      {failed.map(r => (
        <Text key={r.repo} tone="warning" size="xs">{`${r.repo || '(root)'}: ${r.error}`}</Text>
      ))}
      <SelectionActions />
      {items.length === 0
        ? <Text muted>{props.empty}</Text>
        : (
          <Tree
            label={props.label}
            items={items}
            selected={read(selected) ?? undefined}
            onSelect={({ key }) => set(selected, rowsByKey.has(key) ? key : null)}
            expanded={branchKeys(items).filter(key => !collapsedKeys.has(key))}
            onToggle={({ key, expanded }) => {
              update(collapsed, keys => (expanded ? keys.filter(k => k !== key) : [...keys, key]))
            }}
            onAction={item => void openRow(item.key, 'file')}
          />
        )}
    </Stack>
  )
}

export function setup(ctx: PanelContext): void {
  // Each new subscriber first gets the current context, so this also does the first load.
  ctx.subscriptions.push(on('workspace.changed', () => void loadWorkspace()))
  ctx.subscriptions.push(plugin.on('repos.changed', onReposChanged))
  // A restarted worker has no watch until something asks it for the workspace.
  const timer = setInterval(() => {
    if (read(ctx.visible)) {
      void plugin.request('watch.ensure').catch(() => undefined)
    }
  }, WATCH_CHECK_MS)
  ctx.subscriptions.push({ dispose: () => clearInterval(timer) })
}

export default function Panel() {
  const name = read(workspaceName)
  const error = read(openError)
  return (
    <Stack gap="sm">
      {name && <Text muted size="xs">{name}</Text>}
      {error && <Callout tone="warning">{error}</Callout>}
      <Tabs
        label="View"
        value={read(tab)}
        onChange={value => {
          const name = value as TabName
          set(tab, name)
          const current = read(name === 'compare' ? compare : fresh)
          if (stale[name] || current.state === 'idle') {
            void loadTab(name, true)
          }
        }}
      >
        <Tab value="compare" label="Compare" icon="branch">
          <Stack gap="sm">
            <Row gap="xs" align="end">
              <Input
                label="HEAD compared against"
                defaultValue={read(target)}
                placeholder="HEAD~10, main, a commit"
                onSubmit={value => {
                  set(target, value.trim() || 'HEAD~10')
                  void loadCompare()
                }}
              />
              <IconButton icon="refresh" label="Refresh" onPress={() => void loadCompare()} />
            </Row>
            <Results load={read(compare)} label="Changed files" empty="No changes in this range." />
          </Stack>
        </Tab>
        <Tab value="fresh" label="Fresh" icon="activity">
          <Stack gap="sm">
            <Row gap="xs" align="end">
              <Select
                label="Changed within"
                value={read(days)}
                options={DAY_OPTIONS}
                onChange={value => {
                  set(days, value)
                  void loadFresh()
                }}
              />
              <IconButton icon="refresh" label="Refresh" onPress={() => void loadFresh()} />
            </Row>
            <Results load={read(fresh)} label="Fresh files" empty="Nothing changed in this window." />
          </Stack>
        </Tab>
      </Tabs>
    </Stack>
  )
}
