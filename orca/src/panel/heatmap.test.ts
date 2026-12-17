import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import extensionManifest from '../../../package.json' with { type: 'json' }
import { heatLevel, spanDays } from './rows'

const DAY = 86_400_000
const now = 100 * DAY

test('age levels run from 1 (now) to 7 (the window edge) and stay at 7 beyond it', () => {
  assert.equal(heatLevel(now, 7, now), 1)
  assert.equal(heatLevel(now - 7 * DAY, 7, now), 7)
  assert.equal(heatLevel(now - 30 * DAY, 7, now), 7)
  const levels = [0, 1, 2, 3, 4, 5, 6].map(d => heatLevel(now - d * DAY, 7, now)!)
  assert.deepEqual(levels, [...levels].sort((a, b) => a - b))
})

test('no date or no window gives no colour', () => {
  assert.equal(heatLevel(undefined, 7, now), undefined)
  assert.equal(heatLevel(now, 0, now), undefined)
})

test('a list with no window spans back to its oldest file', () => {
  const file = (date?: number) => ({ key: '', repo: '', path: 'a', status: 'M', pending: false, date })
  assert.equal(spanDays([{ repo: '', files: [file(now - 3 * DAY), file(now - DAY), file()] }], now), 3)
  assert.equal(spanDays([{ repo: '', files: [] }], now), 0)
})

test("the panel's age colours are the extension's file heatmap colours", () => {
  const css = readFileSync('orca/src/orca-theme.css', 'utf8')
  const colors = extensionManifest.contributes.colors as { id: string; defaults: { dark: string; light: string } }[]
  for (const theme of ['dark', 'light'] as const) {
    const block = css.slice(css.indexOf(`html.${theme} {`))
    for (let i = 1; i <= 8; i++) {
      const expected = colors.find(c => c.id === `freshFileExplorer.heatmap.age${i}`)!.defaults[theme]
      assert.match(block, new RegExp(`--ffe-age${i}: ${expected};`, 'i'), `${theme} age${i}`)
    }
  }
})
