// Run at build time by build.mjs: writes the File History editor's HTML from the extension's own template.
import { getGitLogLPanelHtml } from '../../../src/logL/gitLogLPanelUI'

/** Builds the page; scripts, the codicon font and the theme load from the plugin's own files. */
export function historyPageHtml(): string {
  const page = getGitLogLPanelHtml("'self'", 'history.js', 'codicon.css')
  return page
    // Orca's frame sets its own policy and injects its shell; the webview's policy would block that.
    .replace(/\s*<meta http-equiv="Content-Security-Policy"[^>]*>/, '')
    // The nonces served that policy; dropped, so two builds give the same bytes for a release to match.
    .replace(/ nonce="[^"]*"/g, '')
    .replace('</head>', '  <link rel="stylesheet" href="orca-theme.css">\n</head>')
}
