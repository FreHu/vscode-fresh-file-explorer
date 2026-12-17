// Reads the plugin's display settings (orca-plugin.json `contributes.settings`) into the shape the
// extension's pages take, so the panel and File History follow the same four settings.
import type { CommitDisplayOptions } from '../../src/webview/messages'

type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue }

/** Turns the plugin's settings into display options; anything missing or mistyped takes the default. */
export function displayOptions(settings: Record<string, JsonValue>): CommitDisplayOptions {
  const flag = (key: string, fallback: boolean) => (typeof settings[key] === 'boolean' ? (settings[key] as boolean) : fallback)
  return {
    showAuthor: flag('showAuthor', true),
    showDate: flag('showDate', true),
    dateFormat: settings.dateFormat === 'exact' ? 'exact' : 'relative',
    showGitCommand: flag('showGitCommand', false),
  }
}
