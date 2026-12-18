// The workspace picker's rows, from Orca's workspace and project lists: kept plain so it's tested.
import type { WorkspaceChoice } from 'orca'

export interface OrcaWorkspaceRow {
  id: string
  kind: 'worktree' | 'folder'
  name: string
  project?: string | null
  projectId?: string | null
  path: string
  branch: string | null
  hostId: string | null
}

/** Says whether a base branch (`origin/main` or `main`) is the checked-out branch itself. */
export function isSameBranch(base: string, branch: string): boolean {
  return base === branch || base.slice(base.indexOf('/') + 1) === branch
}

/** Names a workspace as the panel's header does: a worktree by its folder, since its own name is its branch. */
export function workspaceTitle(row: Pick<OrcaWorkspaceRow, 'kind' | 'name' | 'path'>): string {
  return row.kind === 'worktree' ? row.path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || row.name : row.name
}

/**
 * Lists the workspaces to pick from, in Orca's order: hidden projects' workspaces left out, as
 * Orca's sidebar leaves them out; another machine's marked, since the plugin reads this one's only.
 */
export function workspaceChoices(rows: readonly OrcaWorkspaceRow[], hiddenProjects: ReadonlySet<string>, currentId: string | undefined): WorkspaceChoice[] {
  return rows
    .filter(row => !(row.projectId && hiddenProjects.has(row.projectId)))
    .map(row => ({
      id: row.id,
      title: workspaceTitle(row),
      kind: row.kind,
      ...(row.branch ? { branch: row.branch } : {}),
      ...(row.project ? { project: row.project } : {}),
      remote: row.hostId !== null && row.hostId !== 'local',
      current: row.id === currentId,
    }))
}
