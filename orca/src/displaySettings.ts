// Reads the plugin's display settings (plugin-source.json `contributes.settings`) into the shape the
// extension's pages take, so the panel and File History follow the same four settings.
import type { CommitDisplayOptions } from '../../src/webview/messages'
import { FileNesting } from '../../src/fresh-files/fileNesting'
import { readNestingPatterns } from './nestingPatterns'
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

/**
 * Builds the file nesting the settings ask for: no `nesting` when it's off or has no usable rule.
 * `problems` names the rules that were skipped.
 */
export function fileNesting(settings: Record<string, JsonValue>, ignoreCase: boolean): { nesting?: FileNesting; problems: string[] } {
  if (settings.nestFiles !== true || typeof settings.nestingPatterns !== 'string') {
    return { problems: [] }
  }
  const { patterns, problems } = readNestingPatterns(settings.nestingPatterns)
  return Object.keys(patterns).length > 0
    ? { nesting: new FileNesting(() => true, () => ({ enabled: true, patterns }), ignoreCase), problems }
    : { problems }
}

/** Says whether the lists show the lines each change added and deleted; they do unless turned off. */
export function showsLineChanges(settings: Record<string, JsonValue>): boolean {
  return settings.showLineChanges !== false
}

/** Says whether the diff editor wraps long lines; it does unless turned off. */
export function wrapsDiffLines(settings: Record<string, JsonValue>): boolean {
  return settings.wrapDiffLines !== false
}

/** Says whether the diff editor shows the two versions side by side; only once turned on. */
export function showsDiffSideBySide(settings: Record<string, JsonValue>): boolean {
  return settings.sideBySideDiffs === true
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
