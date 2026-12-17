// Colours a CSV or TSV by column with a twinkleplop grammar of our own (twinkleplop has none):
// column N in colour N mod 5, delimiters muted. Written for Arbitrary UI by the same author.
import { create_language, fallback, goto, match, on, type GrammarState } from '@twinkleplop/core'
import { compile, define_grammar } from '@twinkleplop/core/compile'

/** Holds how many column colours repeat across a row. */
export const COLUMN_COLORS = 5

/**
 * Builds the grammar for `delimiter`. A quoted field may hold delimiters, line breaks and `""`
 * (RFC 4180); text after its closing quote up to the delimiter counts as the same field.
 */
function csvGrammar(delimiter: string) {
  const states: Record<string, GrammarState> = {}
  for (let i = 0; i < COLUMN_COLORS; i++) {
    const column = `column${i}`
    const next = `field_${(i + 1) % COLUMN_COLORS}`
    // A line ends in the first column's state, which takes the break: goto doesn't consume it, so
    // the other columns hand it over, and the first one moving to itself would read it forever.
    states[`field_${i}`] = {
      rules: [
        i === 0 ? on(['\n', '\r']) : on(['\n', '\r'], goto('field_0')),
        match(delimiter, 'delimiter', goto(next)),
        match('"', column, goto(`quoted_${i}`)),
        fallback({ token: column }),
      ],
    }
    states[`quoted_${i}`] = {
      rules: [match('"', column, goto(`quote_end_${i}`)), fallback({ token: column })],
    }
    // `""` is a quote inside the field; anything else ends the quoted part.
    states[`quote_end_${i}`] = {
      rules: [match('"', column, goto(`quoted_${i}`)), fallback(goto(`field_${i}`))],
    }
  }
  return define_grammar({ name: 'csv', states })
}

type Tokenizer = (input: string) => { tokens: Uint32Array; token_types: string[] }
const made = new Map<string, Tokenizer>()

/** Makes the tokenizer for a delimiter, once. */
export function csvTokenizer(delimiter: string): Tokenizer {
  let tokenizer = made.get(delimiter)
  if (!tokenizer) {
    tokenizer = create_language(compile(csvGrammar(delimiter)), [])() as Tokenizer
    made.set(delimiter, tokenizer)
  }
  return tokenizer
}

/** Picks a CSV's delimiter from its first line: whichever of `,` `;` `|` appears most, `,` on a tie. */
export function sniffDelimiter(text: string): string {
  const firstLine = text.slice(0, text.search(/\r?\n|$/))
  const counts = [',', ';', '|'].map(d => [d, firstLine.split(d).length - 1] as const)
  return counts.reduce((best, next) => (next[1] > best[1] ? next : best))[0]
}
