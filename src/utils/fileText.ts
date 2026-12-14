/** Caps what Copy Contents puts on the clipboard as text: past this, pasting it anywhere is no use. */
export const MAX_COPY_TEXT_BYTES = 5 * 1024 * 1024;

/** How far into a file a NUL byte marks it as binary; git looks at the same span. */
const BINARY_SNIFF_BYTES = 8000;

/**
 * Decodes a file's bytes as text: UTF-8, or UTF-16 when it starts with a byte order mark.
 * Returns undefined for a binary file, one with a NUL byte near the start, as git decides.
 */
export function decodeFileText(bytes: Uint8Array): string | undefined {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) { return new TextDecoder("utf-16le").decode(bytes.subarray(2)); }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) { return new TextDecoder("utf-16be").decode(bytes.subarray(2)); }
  if (bytes.subarray(0, BINARY_SNIFF_BYTES).includes(0)) { return undefined; }
  const hasBom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  return new TextDecoder("utf-8").decode(hasBom ? bytes.subarray(3) : bytes);
}
