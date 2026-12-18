import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isSameBranch, workspaceChoices, workspaceTitle, type OrcaWorkspaceRow } from './workspaceList'

const row = (over: Partial<OrcaWorkspaceRow>): OrcaWorkspaceRow =>
  ({ id: 'x', kind: 'folder', name: 'x', path: 'D:/x', branch: null, hostId: 'local', ...over })

test('a worktree is named by its folder, a folder workspace by its own name', () => {
  assert.equal(workspaceTitle(row({ kind: 'worktree', name: 'feature/login', path: 'D:\\work\\app-login\\' })), 'app-login')
  assert.equal(workspaceTitle(row({ kind: 'folder', name: 'personal', path: 'D:/personal' })), 'personal')
})

test('a base branch is the checked-out one whether named locally or on the remote', () => {
  assert.ok(isSameBranch('origin/main', 'main'))
  assert.ok(isSameBranch('main', 'main'))
  assert.ok(!isSameBranch('origin/main', 'FreHu/wt2'))
  assert.ok(!isSameBranch('main', 'feature/main'))
})

test("hidden projects' workspaces are left out; another machine's are marked; the focused one is current", () => {
  const rows = [
    row({ id: 'a', name: 'fresh-file-explorer', branch: 'main', project: 'ffe', projectId: 'p1' }),
    row({ id: 'b', name: 'old', projectId: 'p2' }),
    row({ id: 'c', name: 'server', hostId: 'ssh:box' }),
  ]
  assert.deepEqual(workspaceChoices(rows, new Set(['p2']), 'a'), [
    { id: 'a', title: 'fresh-file-explorer', kind: 'folder', branch: 'main', project: 'ffe', remote: false, current: true },
    { id: 'c', title: 'server', kind: 'folder', remote: true, current: false },
  ])
})
