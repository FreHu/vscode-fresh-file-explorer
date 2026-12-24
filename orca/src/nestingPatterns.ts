// Reads the plugin's `nestingPatterns` setting. Lenient on purpose: people paste part of a settings.json
// (no braces, a trailing comma, the setting's name in front), which a JSON parser refuses as a whole.

export interface NestingPatterns {
  /** Parent pattern → comma-separated child patterns, as VS Code's `explorer.fileNesting.patterns`. */
  patterns: Record<string, string>
  /** Says which lines were skipped and why, for the person who typed them. */
  problems: string[]
}

/** Says what is wrong with a rule, or undefined when it can match something. */
function ruleProblem(parent: string, children: string): string | undefined {
  const childList = children.split(',').map(c => c.trim()).filter(Boolean)
  if (!parent || childList.length === 0) {
    return 'expected parent: child, child'
  }
  const twoStars = [parent, ...childList].find(p => p.split('*').length > 2)
  if (twoStars) {
    return `${twoStars} has more than one *`
  }
  const token = childList.join().match(/\$\{(?!(?:capture|basename|dirname|extname)\})[^},]*\}?/)
  return token ? `${token[0]} isn't one of \${capture}, \${basename}, \${extname}, \${dirname}` : undefined
}

/**
 * Reads the rules: one `parent: child, child` per line (or split by `;`), or VS Code's object, with or
 * without its braces, commas and comments. A rule that can't work is skipped and named in `problems`.
 */
export function readNestingPatterns(text: string): NestingPatterns {
  const patterns: Record<string, string> = {}
  const skipped: { line: number; why: string }[] = []
  const result = () => ({ patterns, problems: skipped.sort((a, b) => a.line - b.line).map(s => `line ${s.line}: ${s.why}`) })
  const lineAt = (offset: number) => text.slice(0, offset).split('\n').length
  const add = (parent: string, children: string, line: number) => {
    const problem = ruleProblem(parent, children)
    if (problem) {
      skipped.push({ line, why: problem })
    } else {
      patterns[parent] = children
    }
  }

  if (/^\s*[{"]/m.test(text)) {
    // Blanks out what it understands, keeping line breaks, so what's left is what it couldn't read.
    const rest = text.replace(
      /\/\/.*|\/\*[\s\S]*?\*\/|"explorer\.fileNesting\.patterns"\s*:|"([^"\n]*)"\s*:\s*"([^"\n]*)"/g,
      (match: string, parent: string | undefined, children: string | undefined, offset: number) => {
        if (parent !== undefined && children !== undefined) {
          add(parent.trim(), children.trim(), lineAt(offset))
        }
        return match.replace(/[^\n]/g, ' ')
      },
    )
    rest.split('\n').forEach((line, i) => {
      const unread = line.replace(/[{},]/g, ' ').trim()
      if (unread) {
        skipped.push({ line: i + 1, why: `can't read ${unread}` })
      }
    })
    return result()
  }

  text.split('\n').forEach((line, i) => {
    for (const rule of line.replace(/^\s*(\/\/|#).*/, '').split(';')) {
      if (rule.trim()) {
        const colon = rule.indexOf(':')
        add(rule.slice(0, Math.max(0, colon)).trim(), rule.slice(colon + 1).trim(), i + 1)
      }
    }
  })
  return result()
}
