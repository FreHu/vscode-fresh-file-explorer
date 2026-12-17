import assert from 'node:assert/strict'
import { test } from 'node:test'
import { File, FileBox, FileBraces, FileCode, FileCog, FileKey, FileLock, FileText } from 'lucide'
import { fileIconFor, iconSvg } from './fileIcon'

test('names win over extensions, then .env files, then config patterns, then the extension', () => {
  assert.equal(fileIconFor('package.json'), FileBox)
  assert.equal(fileIconFor('sub/LICENSE'), FileKey)
  assert.equal(fileIconFor('.env.local'), FileLock)
  assert.equal(fileIconFor('orca/tsconfig.json'), FileCog)
  assert.equal(fileIconFor('vite.config.ts'), FileCog)
  assert.equal(fileIconFor('src/panel/App.svelte'), FileCode)
  assert.equal(fileIconFor('data.JSON'), FileBraces)
  assert.equal(fileIconFor('README.md'), FileText)
})

test('a name without a known extension gets the plain file icon', () => {
  assert.equal(fileIconFor('Procfile'), File)
  assert.equal(fileIconFor('archive.unknown'), File)
  assert.equal(fileIconFor('.hidden'), File)
})

test('icons render as outlined SVG in the text colour', () => {
  const svg = iconSvg(FileCode)
  assert.match(svg, /^<svg [^>]*stroke="currentColor"/)
  assert.match(svg, /<path d="M6 22/)
})
