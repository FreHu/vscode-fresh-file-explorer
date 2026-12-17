// Reads the plugin's display settings (plugin-source.json `contributes.settings`) into the shape the
// extension's pages take, so the panel and File History follow the same four settings.
import type { CommitDisplayOptions } from '../../src/webview/messages'
import { buildTimeWindows, DEFAULT_TIME_WINDOWS, type TimeWindow } from '../../src/fresh-files/timeWindowUtils'

type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue }

/**
 * Reads the Fresh tab's windows from the comma-separated `timeWindows` setting, parsed as the
 * extension's `freshFileExplorer.timeWindows` is. Pending changes comes first; an empty or
 * unreadable setting falls back to the extension's defaults.
 */
export function timeWindows(settings: Record<string, JsonValue>): TimeWindow[] {
  const raw = typeof settings.timeWindows === 'string' ? settings.timeWindows.split(',').map(v => v.trim()).filter(Boolean) : []
  // In VS Code a bare number is a JSON number of days; here it arrives as text.
  const windows = buildTimeWindows(raw.map(v => (/^\d+(\.\d+)?$/.test(v) ? Number(v) : v)))
  return windows.length > 1 ? windows : buildTimeWindows(DEFAULT_TIME_WINDOWS)
}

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
