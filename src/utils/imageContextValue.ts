import { clipboardImageMime } from "./imageClipboard";

/**
 * Marks a file row whose file Copy Image can take. Menus on tree rows see only the row's context
 * value, never its file extension, so the mark rides on it: `file` becomes `file:image`. Every
 * `viewItem` test on such a row must allow it (`/^(file|pendingFile)(:image)?$/`); the drift test checks.
 */
export const IMAGE_CONTEXT_SUFFIX = ":image";

/** Appends the image mark when `filePath` is an image Copy Image takes. */
export function withImageMark(contextValue: string, filePath: string | undefined): string {
  return filePath && clipboardImageMime(filePath) ? contextValue + IMAGE_CONTEXT_SUFFIX : contextValue;
}

/** Strips the image mark, for code that compares a row's context value with a constant. */
export function baseContextValue(contextValue: string | undefined): string | undefined {
  return contextValue?.endsWith(IMAGE_CONTEXT_SUFFIX) ? contextValue.slice(0, -IMAGE_CONTEXT_SUFFIX.length) : contextValue;
}
