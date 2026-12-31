// Stands in for VS Code's webview API so the extension's own history page (src/webview/gitLogLPanel.ts)
// runs unchanged in an Orca custom editor. The opened file holds `{ repo, path }`; the worker reads
// the history and the answer arrives as the page's `setCommits` message. The page's diff buttons
// open the plugin's diff editor; a commit's hash shows the whole commit in the panel. Hunks get the
// diff editor's syntax colours.
import type { OrcaFrameApi } from 'orca/frame'
import type { GitLogLFromWebview, GitLogLToWebview } from '../../../src/webview/messages'
import type { DiffRequest } from '../diff/request'
import { highlightHunk } from '../diff/hunkHighlight'
import { requestPaged } from '../pagedRequest'
import '../protocol'

const orcaFrame = (window as unknown as { orca: OrcaFrameApi }).orca

/** Remembers the history on screen: its repo, the file's path at each commit (newest first), and each commit's subject. */
let shown: { repo: string; path: string; order: string[]; paths: Record<string, string>; subjects: Record<string, string> } | undefined

/** Tells the page what its hash does here: Orca has no multi-diff editor, so the panel lists the commit's files. */
const OPEN_COMMIT_TITLE = "Show every file this commit changed, as a comparison in Fresh Files' Compare tab"

function showError(text: string): void {
  const subtitle = document.getElementById('subtitle')
  if (subtitle) {
    subtitle.textContent = text
  }
  const timeline = document.getElementById('timeline')
  if (timeline) {
    timeline.textContent = ''
  }
}

async function load(): Promise<void> {
  try {
    const doc = await orcaFrame.document!.get()
    const text = doc.content.kind === 'text' ? doc.content.text : ''
    const request = JSON.parse(text) as { repo: string; path: string }
    const { paths, ...answer } = await requestPaged(orcaFrame, 'history.load', request)
    const subjects = Object.fromEntries(answer.commits.map(c => [c.hash, c.message.split('\n')[0].trim()]))
    shown = { ...request, order: answer.commits.map(c => c.hash), paths, subjects }
    window.postMessage({ command: 'setCommits', ...answer, openCommitTitle: OPEN_COMMIT_TITLE } satisfies GitLogLToWebview, '*')
  } catch (error) {
    showError(`Couldn't read the history: ${error instanceof Error ? error.message : String(error)}`)
  }
}

function pathAt(hash: string): string {
  return shown?.paths[hash] ?? shown?.path ?? ''
}

// Colours each commit's hunk with the diff editor's grammars, by the file's name at that commit.
window.ffeHighlightHunk = (hunk, hash) => highlightHunk(hunk, pathAt(hash))

/** Opens one file's diff; `oldPath` only when the file had another name on the old side. */
function openDiff(from: string, to: string, path: string, oldPath: string): void {
  if (!shown) {
    return
  }
  const request: DiffRequest = { repo: shown.repo, path, ...(oldPath !== path ? { oldPath } : {}), from, to }
  void orcaFrame.plugin.request('diff.open', request)
}

/** Opens a commit's change to the file: against its parent, where the file had the next older commit's path. */
function openCommitDiff(hash: string): void {
  const older = shown ? shown.order[shown.order.indexOf(hash) + 1] : undefined
  openDiff(`${hash}^`, hash, pathAt(hash), older ? pathAt(older) : pathAt(hash))
}

const api = {
  postMessage(msg: GitLogLFromWebview): void {
    switch (msg.command) {
      case 'ready':
        void load()
        return
      case 'compare':
        openDiff(msg.hashA, msg.hashB, pathAt(msg.hashB), pathAt(msg.hashA))
        return
      case 'openCommit': {
        // The whole commit: its files as a comparison in the panel, the nearest Orca has to a multi-diff editor.
        const label = shown?.subjects[msg.hash]
        void orcaFrame.plugin.request('commit.show', { sha: msg.hash.slice(0, 12), ...(label ? { label } : {}), ...(shown ? { repo: shown.repo } : {}) })
        return
      }
      case 'openFileDiff':
        // One file's change: the diff editor shows a file, not a whole commit.
        openCommitDiff(msg.hash)
        return
      case 'openSingle':
        // Opening the file as it was at a commit has no Orca counterpart yet.
        return
    }
  },
  getState: (): unknown => undefined,
  setState: (): void => undefined,
}

;(globalThis as unknown as { acquireVsCodeApi: () => typeof api }).acquireVsCodeApi = () => api
