import assert from 'node:assert/strict'
import { test } from 'node:test'
import { onlyRemoved, projectsLabel, toggleProject } from './projectChoice'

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

test('git is read again only when a repo joined the view or changed its name', () => {
  const api = { name: 'api', path: 'D:/api' }
  const shop = { name: 'shop', path: 'D:/shop' }
  assert.deepEqual(onlyRemoved([api, shop], [shop]), ['api'])
  assert.deepEqual(onlyRemoved([api, shop], []), ['api', 'shop'])
  assert.deepEqual(onlyRemoved([api], [api]), [])
  assert.equal(onlyRemoved([api], [api, shop]), undefined)
  // a/web and b/web: without a, b's needs no folder in front.
  assert.equal(onlyRemoved([{ name: 'a/web', path: 'D:/a/web' }, { name: 'b/web', path: 'D:/b/web' }], [{ name: 'web', path: 'D:/b/web' }]), undefined)
  assert.equal(onlyRemoved([api], [{ name: 'api', path: 'D:/other/api' }]), undefined, 'another repo of the same name')
})
