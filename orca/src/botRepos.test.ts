import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'
import { buildFixtureRepo } from '../../scripts/demo/fixtureRepo.mjs'
import { asAbsolutePath, normalizePath } from '../../src/pathTypes'
import { type FoundRepos, botWorkspaces, findBotRepos, isBotHome, projectChoices, readBotProjects, repoNames, writeBotProjects } from './botRepos'
import { loadFresh, repoKey } from './repoData'
import { writeRequest } from './requestFiles'
import type { OrcaWorkspaceRow } from './workspaceList'

const row = (over: Partial<OrcaWorkspaceRow>): OrcaWorkspaceRow =>
  ({ id: 'x', kind: 'folder', name: 'x', path: 'D:/x', branch: null, hostId: 'local', ...over })

let dir = ''
let bot: OrcaWorkspaceRow
let shop: OrcaWorkspaceRow
let all: OrcaWorkspaceRow

before(() => {
  dir = mkdtempSync(join(tmpdir(), 'ffe-bot-'))
  bot = row({ id: 'bot', name: 'Helper', path: join(dir, 'home', '.orca', 'bots', 'helper') })
  mkdirSync(bot.path, { recursive: true })
  buildFixtureRepo(join(dir, 'code', 'shop'))
  buildFixtureRepo(join(dir, 'code', 'site'))
  shop = row({ id: 'shop', kind: 'worktree', name: 'main', path: join(dir, 'code', 'shop') })
  all = row({ id: 'all', name: 'everything', path: join(dir, 'code') })
})

after(() => rmSync(dir, { recursive: true, force: true }))

test("only a folder right under .orca/bots is a bot's home", () => {
  assert.ok(isBotHome(row({ path: 'C:\\Users\\me\\.orca\\bots\\helper' })))
  assert.ok(isBotHome(row({ path: '/home/me/.orca/bots/helper/' })))
  assert.ok(!isBotHome(row({ path: '/home/me/.orca/bots' })))
  assert.ok(!isBotHome(row({ path: '/home/me/.orca/bots/helper/skills' })))
  assert.ok(!isBotHome(row({ path: '/home/me/code/bots/helper' })))
  assert.ok(!isBotHome(row({ kind: 'worktree', path: '/home/me/.orca/bots/helper' })))
})

test("a bot reads the chosen projects' shown workspaces on this computer, not bots' homes", () => {
  const rows = [
    row({ id: 'folder' }),
    row({ id: 'bot', path: '/h/.orca/bots/me' }),
    row({ id: 'hidden', projectId: 'p' }),
    row({ id: 'remote', hostId: 'ssh:box' }),
    row({ id: 'worktree', kind: 'worktree', hostId: null, project: 'shop', projectId: 'q', path: 'D:/shop' }),
    row({ id: 'agent', kind: 'worktree', project: 'shop', projectId: 'q', path: 'D:/shop-fix' }),
  ]
  const read = (chosen: 'all' | string[]) => botWorkspaces(rows, new Set(['p']), chosen).map(r => r.id)
  assert.deepEqual(read('all'), ['worktree', 'agent', 'folder'])
  assert.deepEqual(read([]), [])
  // A worktree the bot makes for an agent belongs to its project, so it needs no tick of its own.
  assert.deepEqual(read(['q']), ['worktree', 'agent'])
  assert.deepEqual(read(['D:/x']), ['folder'])
  assert.deepEqual(projectChoices(rows, new Set(['p'])), [{ id: 'q', name: 'shop', path: 'D:/shop' }, { id: 'D:/x', name: 'x', path: 'D:/x' }])
})

test('each bot keeps its own choice, and has none until someone chooses', async () => {
  const other = join(dir, 'home', '.orca', 'bots', 'other')
  mkdirSync(other, { recursive: true })
  assert.deepEqual(await readBotProjects(other), [])
  await writeBotProjects(bot.path, ['q'])
  await writeBotProjects(other, 'all')
  assert.deepEqual(await readBotProjects(bot.path), ['q'])
  assert.equal(await readBotProjects(other), 'all')
  writeFileSync(join(other, '.fresh-file-explorer.json'), '{ broken')
  assert.deepEqual(await readBotProjects(other), [])
})

test('repos are named by their folder, with parents only where names clash', () => {
  assert.deepEqual(
    repoNames([
      { path: 'D:/work/api', relPath: '' },
      { path: 'D:/personal/API', relPath: '' },
      { path: 'D:/personal/shop', relPath: '' },
      { path: 'D:/personal/all/libs/ui', relPath: 'libs/ui' },
    ]),
    ['work/api', 'personal/API', 'shop', 'all/libs/ui'],
  )
})

test('a repo that is a workspace and also inside a folder one is listed once, in its own workspace', async () => {
  const gone = row({ id: 'gone', path: join(dir, 'gone') })
  const repos = await findBotRepos([shop, gone, all, bot])
  assert.deepEqual(repos.map(r => [repoKey(r), r.home?.workspaceId]), [['code/site', 'all'], ['shop', 'shop']])
  const fresh = await loadFresh(repos[1], 0)
  assert.equal(fresh.repo, 'shop')
  assert.ok(fresh.files.length > 0 && fresh.files.every(f => f.repo === 'shop'))
})

test('repos found before are kept without searching their folder again', async () => {
  const known: FoundRepos = new Map()
  await findBotRepos([shop, all], known)
  const site = known.get('all')!
  known.set('all', site.filter(r => r.repoRelPath === 'site'))
  assert.deepEqual((await findBotRepos([all], known)).map(repoKey), ['code/site'], 'a new search would list shop too')
})

test("a bot's request files go in its own folder, not in the project's", async () => {
  const [repo] = await findBotRepos([shop])
  const root = asAbsolutePath(bot.path)
  const exclude = readFileSync(join(shop.path, '.git', 'info', 'exclude'), 'utf8')
  const file = await writeRequest(root, repo, 'Diff shop.ffediff', { repo: 'shop' })
  assert.equal(file, '.fresh-file-explorer/Diff shop.ffediff')
  assert.ok(existsSync(join(bot.path, file)))
  assert.ok(!existsSync(join(shop.path, '.fresh-file-explorer')))
  assert.equal(readFileSync(join(shop.path, '.git', 'info', 'exclude'), 'utf8'), exclude)
  assert.ok(!normalizePath(file).startsWith('..'))
})

test('opening a history again keeps its folder from the sweep', async () => {
  const [repo] = await findBotRepos([shop])
  const root = asAbsolutePath(bot.path)
  const write = () => writeRequest(root, repo, 'a.ts.ffehistory', { path: 'a.ts' }, 'shop a.ts')
  const folder = dirname(join(bot.path, await write()))
  const yesterday = new Date(Date.now() - 24 * 3_600_000)
  utimesSync(folder, yesterday, yesterday)
  await write()
  assert.ok(Date.now() - statSync(folder).mtimeMs < 60_000)
})
