// Components panel: Orca strips the types and compiles the JSX when the panel loads.
import {
  atom,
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

async function loadCompare(): Promise<void> {
  set(compare, { state: 'loading' })
  try {
    const { repos } = await plugin.request('compare.load', { target: read(target) })
    set(compare, { state: 'done', repos })
  } catch (error) {
    set(compare, { state: 'failed', message: message(error) })
  }
}

async function loadFresh(): Promise<void> {
  set(fresh, { state: 'loading' })
  try {
    const { repos } = await plugin.request('fresh.load', { days: Number(read(days)) })
    set(fresh, { state: 'done', repos })
  } catch (error) {
    set(fresh, { state: 'failed', message: message(error) })
  }
}

async function loadWorkspace(): Promise<void> {
  const answer = await plugin.request('workspace.current').catch(error => ({ error: message(error) }))
  if ('error' in answer) {
    set(workspaceName, null)
    set(compare, { state: 'failed', message: answer.error })
    set(fresh, { state: 'failed', message: answer.error })
    return
  }
  set(workspaceName, answer.name)
  await (read(tab) === 'compare' ? loadCompare() : loadFresh())
}

function loadTab(name: TabName): Promise<void> {
  return name === 'compare' ? loadCompare() : loadFresh()
}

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
  const slash = row.path.lastIndexOf('/')
  const folder = slash === -1 ? '' : row.path.slice(0, slash)
  const status = row.pending ? `${row.status} pending` : row.status
  const parts = [status, age(row.date), folder].filter(Boolean)
  return {
    key: `f:${row.key}`,
    label: row.path.slice(slash + 1),
    description: parts.join(' · '),
    icon: 'file',
  }
}

/** Builds one node per repo with its files, or the files alone when the workspace is one repo. */
function treeItems(repos: RepoFiles[]): TreeItem[] {
  if (repos.length === 1) {
    return repos[0].files.map(fileItem)
  }
  return repos
    .filter(r => r.files.length > 0 || r.error)
    .map(r => ({
      key: `r:${r.repo}`,
      label: r.repo || '(root)',
      description: r.error ? 'git failed' : `${r.files.length}`,
      icon: 'folder' as const,
      children: r.files.map(fileItem),
    }))
}

const rowsByKey = new Map<string, FileRow>()

async function openRow(key: string): Promise<void> {
  const row = rowsByKey.get(key)
  if (!row) {
    return
  }
  const result = await plugin.request('file.open', { repo: row.repo, path: row.path })
  set(openError, result.opened ? null : `${row.path} didn't open: ${result.reason ?? 'unknown reason'}`)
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
  return (
    <Stack gap="sm">
      {failed.map(r => (
        <Text key={r.repo} tone="warning" size="xs">{`${r.repo || '(root)'}: ${r.error}`}</Text>
      ))}
      {items.length === 0
        ? <Text muted>{props.empty}</Text>
        : (
          <Tree
            label={props.label}
            items={items}
            defaultExpanded={items.map(i => i.key)}
            onAction={item => void openRow(item.key)}
          />
        )}
    </Stack>
  )
}

export function setup(ctx: PanelContext): void {
  // Each new subscriber first gets the current context, so this also does the first load.
  ctx.subscriptions.push(on('workspace.changed', () => void loadWorkspace()))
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
          set(tab, value as TabName)
          void loadTab(value as TabName)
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
