// The choice of projects a bot's view shows, as the header's list edits it.
import type { BotProjects } from 'orca'
import { plural } from '../../../src/utils/plural'

/** Names the choice in the header: the one project, or how many. */
export function projectsLabel(chosen: 'all' | readonly string[]): string {
  if (chosen === 'all') return 'all projects'
  return chosen.length === 0 ? 'choose projects' : chosen.length === 1 ? chosen[0] : plural(chosen.length, 'project')
}

/** Ticks or unticks a project. Unticking one of `all` leaves the others chosen one by one. */
export function toggleProject(chosen: BotProjects, id: string, everyId: readonly string[]): BotProjects {
  const ids = chosen === 'all' ? everyId : chosen
  return ids.includes(id) ? ids.filter(other => other !== id) : [...ids, id]
}
