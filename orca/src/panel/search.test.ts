import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FileRow, RepoFiles } from 'orca'
import { filterRepos, highlightParts, searchTerms } from './search'

function file(path: string, oldPath?: string): FileRow {
  return { key: path, repo: '', path, status: oldPath ? 'R' : 'M', pending: true, date: 1, ...(oldPath ? { oldPath } : {}) }
}

const repos: RepoFiles[] = [
  { repo: '', files: [file('orca/src/panel/App.svelte'), file('src/extension.ts'), file('docs/new.md', 'docs/old.md')] },
  { repo: 'broken', files: [], error: 'bad ref' },
]

const paths = (terms: string[]) => filterRepos(repos, terms).flatMap(r => r.files.map(f => f.path))

test('every word of the query must appear in the path, in any order and case', () => {
  assert.deepEqual(paths(searchTerms('  APP  panel ')), ['orca/src/panel/App.svelte'])
  assert.deepEqual(paths(searchTerms('panel ext')), [])
})

test('an empty query keeps every file', () => {
  assert.deepEqual(paths(searchTerms('   ')), ['orca/src/panel/App.svelte', 'src/extension.ts', 'docs/new.md'])
})

test('a renamed file matches by its old path too', () => {
  assert.deepEqual(paths(['old']), ['docs/new.md'])
})

test('a failed repo keeps its error while searching', () => {
  assert.equal(filterRepos(repos, ['x']).find(r => r.repo === 'broken')?.error, 'bad ref')
})

test('highlighting marks every occurrence of every term, merging overlaps', () => {
  assert.deepEqual(highlightParts('App.svelte', ['p', 'pp.s']), [
    { text: 'A', hit: false },
    { text: 'pp.s', hit: true },
    { text: 'velte', hit: false },
  ])
  assert.deepEqual(highlightParts('abc', []), [{ text: 'abc', hit: false }])
})
