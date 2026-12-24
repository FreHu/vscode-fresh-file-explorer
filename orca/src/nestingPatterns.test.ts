import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readNestingPatterns } from './nestingPatterns'

const TS = '${capture}.spec.ts, ${capture}.test.ts'
const rules = { '*.ts': TS, 'package.json': 'yarn.lock' }

test('one rule per line, or split by ;, with blank and comment lines', () => {
  assert.deepEqual(readNestingPatterns(`# tests\r\n*.ts: ${TS}\r\n\r\n// locks\npackage.json: yarn.lock,\n`),
    { patterns: { ...rules, 'package.json': 'yarn.lock,' }, problems: [] })
  assert.deepEqual(readNestingPatterns(`*.ts: ${TS}; package.json: yarn.lock;`), { patterns: rules, problems: [] })
})

test("VS Code's object, with or without its braces, commas, comments and name", () => {
  const body = `// tests
    "*.ts": "${TS}",
    /* locks */ "package.json": "yarn.lock"`
  for (const text of [`{\n${body}\n}`, body, `{${body},}`, `"explorer.fileNesting.patterns": {\n${body},\n},`, body.replace('",', '"')]) {
    assert.deepEqual(readNestingPatterns(text), { patterns: rules, problems: [] }, text)
  }
})

test('a rule commented out in the object stays out', () => {
  assert.deepEqual(readNestingPatterns('{\n// "*.ts": "${capture}.js",\n"package.json": "yarn.lock"\n}'), { patterns: { 'package.json': 'yarn.lock' }, problems: [] })
})

test('a broken rule is named by its line, and the others still work', () => {
  assert.deepEqual(readNestingPatterns(`{\n"*.ts": "${TS}",\n"*.js: "a.js",\n"package.json": "yarn.lock"\n}`),
    { patterns: rules, problems: ['line 3: can\'t read "*.js: "a.js"'] })
  assert.deepEqual(readNestingPatterns(`*.ts: ${TS}\n*.js\n*.go:\npackage.json: yarn.lock`),
    { patterns: rules, problems: ['line 2: expected parent: child, child', 'line 3: expected parent: child, child'] })
})

test('problems come in line order', () => {
  const { problems } = readNestingPatterns('{\n"*.js: "a.js",\n"*.*": "a.js"\n}')
  assert.deepEqual(problems.map(p => p.slice(0, 6)), ['line 2', 'line 3'])
})

test('a rule that could never match says why', () => {
  assert.deepEqual(readNestingPatterns('*.*: a.js\n*.ts: ${name}.js\n*.js: ${capture.map'), {
    patterns: {},
    problems: [
      'line 1: *.* has more than one *',
      "line 2: ${name} isn't one of ${capture}, ${basename}, ${extname}, ${dirname}",
      "line 3: ${capture.map isn't one of ${capture}, ${basename}, ${extname}, ${dirname}",
    ],
  })
})

test('an empty setting nests nothing and complains about nothing', () => {
  assert.deepEqual(readNestingPatterns(' \n'), { patterns: {}, problems: [] })
})
