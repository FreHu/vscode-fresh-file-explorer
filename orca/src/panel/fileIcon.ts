// Picks a file's icon by name and type, from the same Lucide outlines Orca's own file tree draws
// by default, so the panel's rows look like Orca's. Only the icons named here get bundled.
import {
  File,
  FileArchive,
  FileAudio,
  FileBox,
  FileBraces,
  FileCode,
  FileCog,
  FileImage,
  FileKey,
  FileLock,
  FileSpreadsheet,
  FileTerminal,
  FileText,
  FileVideo,
  type IconNode,
} from 'lucide'

const BY_EXTENSION: Record<string, IconNode> = {}
function extensions(icon: IconNode, list: string): void {
  for (const ext of list.split(' ')) {
    BY_EXTENSION[ext] = icon
  }
}
extensions(FileCode, 'ts tsx mts cts js jsx mjs cjs svelte vue astro py rb go rs java kt kts cs fs c h cc cpp hpp swift php zig lua dart scala ex exs erl clj hs ml elm nim r jl css scss sass less html htm xml xaml sql graphql gql proto')
extensions(FileBraces, 'json jsonc json5 ndjson jsonl geojson har ipynb')
extensions(FileText, 'md markdown mdx txt rst adoc asciidoc org tex log')
extensions(FileCog, 'yaml yml toml ini cfg conf properties editorconfig env.example')
extensions(FileTerminal, 'sh bash zsh fish ps1 psm1 bat cmd')
extensions(FileImage, 'png jpg jpeg gif webp avif bmp ico svg tif tiff')
extensions(FileArchive, 'zip tar gz tgz bz2 xz 7z rar vsix jar')
extensions(FileSpreadsheet, 'csv tsv xls xlsx ods parquet')
extensions(FileAudio, 'mp3 wav ogg flac m4a aac')
extensions(FileVideo, 'mp4 webm mov mkv avi')
extensions(FileLock, 'lock pem key crt p12 pfx')

const BY_NAME: Record<string, IconNode> = {
  'package.json': FileBox,
  'package-lock.json': FileBox,
  'pnpm-lock.yaml': FileBox,
  'yarn.lock': FileBox,
  'bun.lock': FileBox,
  'cargo.toml': FileBox,
  'cargo.lock': FileBox,
  'go.mod': FileBox,
  'go.sum': FileBox,
  'pyproject.toml': FileBox,
  'requirements.txt': FileBox,
  gemfile: FileBox,
  'composer.json': FileBox,
  license: FileKey,
  'license.md': FileKey,
  'license.txt': FileKey,
  copying: FileKey,
  codeowners: FileKey,
  'security.md': FileLock,
  makefile: FileTerminal,
  dockerfile: FileCog,
  '.gitignore': FileCog,
  '.gitattributes': FileCog,
  '.npmrc': FileCog,
  '.editorconfig': FileCog,
}

/** Returns the icon for a file path: by its exact name first, then `.env` files, then its extension. */
export function fileIconFor(path: string): IconNode {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase()
  const byName = BY_NAME[name]
  if (byName) {
    return byName
  }
  if (name === '.env' || name.startsWith('.env.')) {
    return FileLock
  }
  if (/^tsconfig.*\.json$|\.config\.[cm]?[jt]s$|^\.(eslintrc|prettierrc|babelrc)/.test(name)) {
    return FileCog
  }
  const dot = name.lastIndexOf('.')
  return (dot > 0 && BY_EXTENSION[name.slice(dot + 1)]) || File
}

function escapeAttribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
}

/** Renders a Lucide icon as SVG markup, outlined in the current text colour like Orca's tree. */
export function iconSvg(icon: IconNode, size = 16): string {
  const children = icon
    .map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).map(([k, v]) => `${k}="${escapeAttribute(String(v))}"`).join(' ')}/>`)
    .join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${children}</svg>`
}
