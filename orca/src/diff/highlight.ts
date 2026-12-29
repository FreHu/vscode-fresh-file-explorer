// Colours source code line by line with twinkleplop's grammars, picked by file name. A whole file is
// tokenized at once, so a line inside a block comment or a template string colours right; the
// caller then takes the lines a diff shows. Bundled into the diff editor only.
import { escapeHtml } from '../../../src/utils/templateHelpers'
import { tokenize as bash } from '@twinkleplop/bash'
import { tokenize as c } from '@twinkleplop/c'
import { tokenize as cpp } from '@twinkleplop/cpp'
import { tokenize as css } from '@twinkleplop/css'
import { tokenize as diff } from '@twinkleplop/diff'
import { tokenize as dockerfile } from '@twinkleplop/dockerfile'
import { tokenize as dotenv } from '@twinkleplop/dotenv'
import { tokenize as go } from '@twinkleplop/go'
import { tokenize as graphql } from '@twinkleplop/graphql'
import { tokenize as html } from '@twinkleplop/html'
import { tokenize as http } from '@twinkleplop/http'
import { tokenize as ini } from '@twinkleplop/ini'
import { tokenize as javascript } from '@twinkleplop/javascript'
import { tokenize as json } from '@twinkleplop/json'
import { tokenize as jsonc } from '@twinkleplop/jsonc'
import { tokenize as markdown } from '@twinkleplop/markdown'
import { tokenize as powershell } from '@twinkleplop/powershell'
import { tokenize as python } from '@twinkleplop/python'
import { tokenize as rust } from '@twinkleplop/rust'
import { tokenize as sql } from '@twinkleplop/sql'
import { tokenize as svelte } from '@twinkleplop/svelte'
import { tokenize as toml } from '@twinkleplop/toml'
import { tokenize as tsx } from '@twinkleplop/tsx'
import { tokenize as typescript } from '@twinkleplop/typescript'
import { tokenize as yaml } from '@twinkleplop/yaml'
import { csvTokenizer, sniffDelimiter } from './csvGrammar'

type Tokenizer = (input: string) => { tokens: Uint32Array; token_types: string[] }
type Factory = () => Tokenizer

const BY_EXTENSION: Record<string, Factory> = {}
function extensions(factory: Factory, list: string): void {
  for (const ext of list.split(' ')) {
    BY_EXTENSION[ext] = factory
  }
}
extensions(typescript as Factory, 'ts mts cts')
extensions(tsx as Factory, 'tsx')
extensions(javascript as Factory, 'js mjs cjs jsx')
extensions(json as Factory, 'json geojson har ipynb')
extensions(jsonc as Factory, 'jsonc json5')
extensions(css as Factory, 'css scss less')
extensions(html as Factory, 'html htm svg vue')
extensions(html as Factory, 'xml xsd xsl xslt wsdl plist csproj vbproj fsproj props targets slnx nuspec config resx xaml axaml')
extensions(svelte as Factory, 'svelte')
extensions(markdown as Factory, 'md markdown mdx')
extensions(yaml as Factory, 'yaml yml')
extensions(toml as Factory, 'toml')
extensions(python as Factory, 'py pyi')
extensions(rust as Factory, 'rs')
extensions(go as Factory, 'go')
extensions(bash as Factory, 'sh bash zsh')
extensions(powershell as Factory, 'ps1 psm1')
extensions(sql as Factory, 'sql')
extensions(c as Factory, 'c h')
extensions(cpp as Factory, 'cc cpp cxx hpp hh')
// C++ stands in for C# until twinkleplop has a grammar for it (https://github.com/pngwn/twinkleplop/pull/259):
// `var` and `override` stay plain, and text in `@"…"` and `"""` strings can read as code.
extensions(cpp as Factory, 'cs csx')
extensions(ini as Factory, 'ini cfg conf properties editorconfig')
extensions(graphql as Factory, 'graphql gql')
extensions(diff as Factory, 'diff patch')
extensions(http as Factory, 'http rest')

const BY_NAME: Record<string, Factory> = { dockerfile: dockerfile as Factory, '.gitconfig': ini as Factory }

/** Finds the grammar for a file name, or undefined when there is none. */
export function grammarFor(path: string): Factory | undefined {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase()
  if (BY_NAME[name]) {
    return BY_NAME[name]
  }
  if (name === '.env' || name.startsWith('.env.')) {
    return dotenv as Factory
  }
  const dot = name.lastIndexOf('.')
  return dot > 0 ? BY_EXTENSION[name.slice(dot + 1)] : undefined
}

/** Picks the tokenizer for a file: a CSV or TSV colours by column with its own delimiter, the rest by grammar. */
function tokenizerFor(path: string, text: string): Tokenizer | undefined {
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase()
  if (ext === 'csv') {
    return csvTokenizer(sniffDelimiter(text))
  }
  if (ext === 'tsv') {
    return csvTokenizer('\t')
  }
  return grammarFor(path)?.()
}

/** Drops anything a CSS class name can't hold, so a type name can't break the markup. */
function cssName(type: string): string {
  return type.replace(/[^a-z0-9_-]/gi, '')
}

/**
 * Returns each line of `text` as HTML, coloured by `<span class="tk-<type>">`. A token that spans
 * lines is cut at each line break. Without a grammar the lines are only escaped.
 */
export function highlightLines(text: string, path: string): string[] {
  const lines = text.split('\n')
  const tokenize = tokenizerFor(path, text)
  if (!tokenize || text.length > 2_000_000) {
    return lines.map(escapeHtml)
  }
  const { tokens, token_types: types } = tokenize(text)
  const out: string[] = []
  let line = ''
  let at = 0
  const emit = (end: number, type?: string) => {
    const piece = text.slice(at, end)
    const parts = piece.split('\n')
    parts.forEach((part, i) => {
      if (i > 0) {
        out.push(line)
        line = ''
      }
      if (part) {
        line += type ? `<span class="tk-${cssName(type)}">${escapeHtml(part)}</span>` : escapeHtml(part)
      }
    })
    at = end
  }
  for (let i = 0; i + 2 < tokens.length; i += 3) {
    const start = tokens[i + 1]
    const end = tokens[i + 2]
    if (start < at || end <= start) {
      continue
    }
    emit(start)
    emit(end, types[tokens[i]])
  }
  emit(text.length)
  out.push(line)
  return out
}
