// Asks the worker for an answer that may come in parts (paging.ts) and joins it: the panel, the diff
// editor and File History read their large answers through this.
import type { PagedAnswers, PluginRequests } from 'orca'
import type { OrcaFrameApi } from 'orca/frame'
import { readPaged } from './paging'
import './protocol'

type InputOf<K extends keyof PluginRequests> = PluginRequests[K] extends { input: infer I } ? I : never

/** Sends `name` and returns its whole answer, fetching any later parts. */
export async function requestPaged<K extends keyof PagedAnswers & keyof PluginRequests>(orca: OrcaFrameApi, name: K, input: InputOf<K>): Promise<PagedAnswers[K]> {
  const request = orca.plugin.request as unknown as (name: string, input?: unknown) => Promise<unknown>
  const first = (await request(name, input)) as import('./paging').PagedText
  return readPaged<PagedAnswers[K]>(first, (id, index) => orca.plugin.request('answer.part', { id, index }))
}
