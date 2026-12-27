import assert from 'node:assert/strict'
import { test } from 'node:test'
import { projectsLabel, toggleProject } from './projectChoice'

test('the header names one project and counts several', () => {
  assert.equal(projectsLabel('all'), 'all projects')
  assert.equal(projectsLabel([]), 'choose projects')
  assert.equal(projectsLabel(['shop']), 'shop')
  assert.equal(projectsLabel(['shop', 'api']), '2 projects')
})

test('unticking one of all projects keeps the others', () => {
  assert.deepEqual(toggleProject('all', 'b', ['a', 'b', 'c']), ['a', 'c'])
  assert.deepEqual(toggleProject(['a'], 'b', ['a', 'b']), ['a', 'b'])
  assert.deepEqual(toggleProject(['a'], 'a', ['a', 'b']), [])
})
