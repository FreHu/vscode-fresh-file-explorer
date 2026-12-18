import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// Orca refuses the whole manifest when one field breaks its schema, and the plugin then doesn't load
// at all. `orca plugin validate orca/build` checks everything, but needs Orca; this checks the limits
// a listing edit tends to break, so the pre-push hook and CI catch them.
const manifest = JSON.parse(readFileSync(new URL('../plugin-source.json', import.meta.url), 'utf8')) as {
  cover: { alt: string }
  screenshots: { alt: string }[]
}

/** Holds the longest image alt text Orca accepts (its error: "must be at most 160 characters"). */
const MAX_ALT = 160

test('every listing image has alt text Orca accepts', () => {
  for (const image of [manifest.cover, ...manifest.screenshots]) {
    assert.ok(image.alt.length > 0 && image.alt.length <= MAX_ALT, `${image.alt.length} characters: ${image.alt}`)
  }
})
