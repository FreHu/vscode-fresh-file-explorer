import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_TIME_WINDOWS } from '../../src/fresh-files/timeWindowUtils'
import manifest from '../plugin-source.json' with { type: 'json' }
import { displayOptions, timeWindows } from './displaySettings'

test('time windows parse like the extension setting, pending first, shortest next', () => {
  const windows = timeWindows({ timeWindows: '1w, 3h,  bogus, 2' })
  assert.deepEqual(windows.map(w => (w.type === 'pending' ? 'pending' : w.days)), ['pending', 3 / 24, 2, 7])
})

test('an empty time windows setting falls back to the extension defaults', () => {
  assert.equal(timeWindows({ timeWindows: ' ' }).length, DEFAULT_TIME_WINDOWS.length + 1)
  assert.equal(timeWindows({}).length, DEFAULT_TIME_WINDOWS.length + 1)
})

test("the manifest's time windows default is the extension's", () => {
  const setting = manifest.contributes.settings.find((s: { key: string }) => s.key === 'timeWindows')
  assert.equal(setting?.default, DEFAULT_TIME_WINDOWS.join(', '))
})

test('display options take defaults for missing or mistyped values', () => {
  assert.deepEqual(displayOptions({ showAuthor: 'yes', dateFormat: 'exact' }), {
    showAuthor: true, showDate: true, dateFormat: 'exact', showGitCommand: false,
  })
})
