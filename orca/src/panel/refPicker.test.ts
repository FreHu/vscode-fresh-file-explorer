import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RepoRefs } from 'orca'
import { refChoices, UNFILTERED_COMMITS } from './refPicker'

const product: RepoRefs = {
  repo: 'product',
  refs: [
    { name: 'main', date: 300, tag: false },
    { name: 'feature/search', date: 200, tag: false },
    { name: 'v1.0', date: 100, tag: true, back: 1 },
  ],
  commits: [
    { hash: 'aaaaaaaaaaaaaaaa', date: 300, author: 'Ann', subject: 'Search box in the panel', back: 0, tags: [] },
    { hash: 'bbbbbbbbbbbbbbbb', date: 250, author: 'Bob', subject: 'Release tooling', back: 1, tags: ['v1.0'] },
  ],
}
const docs: RepoRefs = { repo: 'docs', refs: [{ name: 'main', date: 400, tag: false }], commits: [] }

test('one repo: every commit and ref, refs newest first, commits as short hashes', () => {
  const { commits, refs } = refChoices([product], '')
  assert.deepEqual(commits.map(c => [c.value, c.back, c.repo]), [['aaaaaaaaaaaa', 0, undefined], ['bbbbbbbbbbbb', 1, undefined]])
  assert.deepEqual(refs.map(r => r.value), ['main', 'feature/search', 'v1.0'])
  assert.equal(refs[2].tag, true)
})

test('typed words narrow commits by subject, hash, author or HEAD~N, and refs by name', () => {
  assert.deepEqual(refChoices([product], 'search').commits.map(c => c.back), [0])
  assert.deepEqual(refChoices([product], 'search').refs.map(r => r.value), ['feature/search'])
  assert.deepEqual(refChoices([product], 'bob').commits.map(c => c.back), [1])
  assert.deepEqual(refChoices([product], 'head~1').commits.map(c => c.back), [1])
  assert.deepEqual(refChoices([product], 'bbbb').commits.map(c => c.back), [1])
})

test('a tag finds its commit, and a tag on the line says how far back it is', () => {
  assert.deepEqual(refChoices([product], 'v1').commits.map(c => [c.back, c.tags]), [[1, ['v1.0']]])
  assert.equal(refChoices([product], 'v1').refs[0].back, 1)
  // With several repos HEAD~N differs per repo, so a merged ref carries none.
  assert.equal(refChoices([product, docs], 'v1').refs[0].back, undefined)
})

test('before anything is typed, only the latest commits show; typing searches them all', () => {
  const many: RepoRefs = { ...product, commits: Array.from({ length: 40 }, (_, back) => ({ hash: `${back}`.padStart(16, 'c'), date: 1, author: 'A', subject: `change ${back}`, back, tags: [] })) }
  assert.equal(refChoices([many], '').commits.length, UNFILTERED_COMMITS)
  assert.deepEqual(refChoices([many], 'change 39').commits.map(c => c.back), [39])
})

test('several repos: a ref is listed once, newest date, marked when only some repos have it', () => {
  const { commits, refs } = refChoices([product, docs], '')
  assert.deepEqual(refs.map(r => [r.value, r.date, r.inRepos]), [['main', 400, undefined], ['feature/search', 200, 1], ['v1.0', 100, 1]])
  assert.equal(commits[0].repo, 'product')
})

test("several repos' commits are merged by date, so a long first repo doesn't hide the others", () => {
  const commitsOf = (letter: string, from: number) => Array.from({ length: 40 }, (_, back) => ({ hash: `${back}`.padStart(16, letter), date: from - back * 10, author: 'A', subject: 'change', back, tags: [] }))
  const { commits } = refChoices([{ ...product, commits: commitsOf('a', 1000) }, { ...docs, commits: commitsOf('b', 995) }], '')
  assert.equal(commits.length, UNFILTERED_COMMITS)
  assert.deepEqual(commits.slice(0, 4).map(c => c.repo), ['product', 'docs', 'product', 'docs'])
})

test('a commit that worktrees share is listed once', () => {
  assert.deepEqual(refChoices([product, { ...product, repo: 'product-feature' }], '').commits.map(c => [c.back, c.repo]), [[0, 'product'], [1, 'product']])
})
