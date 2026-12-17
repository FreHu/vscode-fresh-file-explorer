// Stands in for VS Code's webview API so the extension's own history page (src/webview/gitLogLPanel.ts)
// runs unchanged in an Orca custom editor. The opened file holds `{ repo, path }`; the worker reads
// the history and the answer arrives as the page's `setCommits` message.
import type { OrcaFrameApi } from 'orca/frame'
import type { GitLogLFromWebview, GitLogLToWebview } from '../../../src/webview/messages'
import '../protocol'

const orcaFrame = (window as unknown as { orca: OrcaFrameApi }).orca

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
    const answer = await orcaFrame.plugin.request('history.load', request)
    // Orca can't open a diff for a plugin yet (stablyai/orca#64583).
    window.postMessage({ command: 'setCommits', ...answer, canDiff: false } satisfies GitLogLToWebview, '*')
  } catch (error) {
    showError(`Couldn't read the history: ${error instanceof Error ? error.message : String(error)}`)
  }
}

const api = {
  postMessage(msg: GitLogLFromWebview): void {
    switch (msg.command) {
      case 'ready':
        void load()
        return
      case 'compare':
      case 'openCommit':
      case 'openFileDiff':
      case 'openSingle':
        // Orca can't open a diff for a plugin yet (stablyai/orca#64583); the page hides these controls.
        return
    }
  },
  getState: (): unknown => undefined,
  setState: (): void => undefined,
}

;(globalThis as unknown as { acquireVsCodeApi: () => typeof api }).acquireVsCodeApi = () => api
