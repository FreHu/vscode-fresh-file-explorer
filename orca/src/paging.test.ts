import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AnswerPages, HOLD_MS, PART_CHARS, readPaged, splitText } from './paging'

test('a part holds at most 1 MiB in UTF-8, even when every character takes three bytes', () => {
  assert.ok(PART_CHARS * 3 < 1024 * 1024)
})

test('text splits into parts and joins back, without cutting an emoji in two', () => {
  const text = `ab😀cd😀ef`
  for (let size = 1; size <= text.length; size++) {
    const parts = splitText(text, size)
    assert.equal(parts.join(''), text)
    for (const part of parts) {
      const last = part.charCodeAt(part.length - 1)
      assert.ok(!(last >= 0xd800 && last <= 0xdbff), `size ${size} ends a part on half an emoji`)
    }
  }
  assert.deepEqual(splitText(''), [''])
})

test('a small answer is one part; a large one comes back whole through its parts', async () => {
  const pages = new AnswerPages(10)
  const small = pages.page({ a: 1 })
  assert.equal(small.more, undefined)
  assert.deepEqual(await readPaged(small, () => assert.fail('no parts to fetch')), { a: 1 })

  const value = { repos: [{ repo: 'product', files: Array.from({ length: 5 }, (_, i) => ({ path: `src/čaj-${i}.ts` })) }] }
  const first = pages.page(value)
  assert.ok(first.more && first.more.parts > 2)
  const asked: number[] = []
  const back = await readPaged(first, async (id, index) => { asked.push(index); return { text: pages.part(id, index) } })
  assert.deepEqual(back, value)
  assert.deepEqual(asked, Array.from({ length: first.more.parts - 1 }, (_, i) => i + 1))
  assert.equal(pages.size_, 0, 'let go once every part is fetched')
})

test('a part that was never fetched expires, and asking for it then says so', () => {
  let now = 0
  const pages = new AnswerPages(4, () => now)
  const first = pages.page({ long: 'enough text for parts' })
  now = HOLD_MS + 1
  pages.page({})
  assert.throws(() => pages.part(first.more!.id, 1), /expired; load again/)
})
