import { baseContextValue } from "../utils/imageContextValue";

/**
 * Context values for tree items in the Fresh File Explorer.
 * These control which context menu items are visible for each item type.
 */
export const TreeItemContextValues = {
  FILE: "file",
  PENDING_FILE: "pendingFile",
  DELETED_FILE: "deletedFile",
  FOLDER: "folder",
  WORKSPACE_FOLDER: "workspaceFolder",
  REPO_FOLDER: "repoFolder",
  PINNED_FILE: "pinnedFile",
  /** Machine-created co-change suggestion in the pinned view. */
  SUGGESTED_FILE: "suggestedFile",
  /** A folder pinned by the user. Click reveals it in the Explorer; the twistie lists its contents. */
  PINNED_DIRECTORY: "pinnedDirectory",
  /** A file or subfolder shown inside an expanded pinned folder. */
  PINNED_CHILD_FILE: "pinnedChildFile",
  PINNED_CHILD_DIRECTORY: "pinnedChildDirectory",
  PINNED_NOTE: "pinnedNote",
  /** Heading of a pinned outline file, rendered as its child. Click navigates. */
  OUTLINE_HEADING: "outlineHeading",
  /** Heading with sub-headings: click toggles it, navigation is an inline button. */
  OUTLINE_HEADING_PARENT: "outlineHeadingParent",
  AUTHOR_GROUP: "authorGroup",
  COMMIT_HASH_GROUP: "commitHashGroup",
  /** The "(Pending)" bucket shown in every non-File-Structure grouping mode — collects uncommitted files */
  PENDING_GROUP: "pendingGroup",
  MOON_PHASE_GROUP: "moonPhaseGroup",
  UNINITIALIZED_SUBMODULE_GROUP: "uninitializedSubmoduleGroup",
  UNINITIALIZED_SUBMODULE: "uninitializedSubmodule",
  MESSAGE: "message",
  /** Ahead / behind warning row at the top of the tree — opens Source Control */
  SYNC_WARNING: "syncWarning",
  SUBMODULE_ENTRY: "submoduleEntry",
} as const;

/** Tells whether a context value is a Pinned Items path row: a pinned file or folder, or a suggestion (image mark or not). */
export function isPinnedViewPath(contextValue: string | undefined): boolean {
  const base = baseContextValue(contextValue);
  return base === TreeItemContextValues.PINNED_FILE
    || base === TreeItemContextValues.PINNED_DIRECTORY
    || base === TreeItemContextValues.SUGGESTED_FILE;
}

/** Tells whether a context value is a row inside a pinned folder (image mark or not). */
export function isPinnedFolderChild(contextValue: string | undefined): boolean {
  const base = baseContextValue(contextValue);
  return base === TreeItemContextValues.PINNED_CHILD_FILE || base === TreeItemContextValues.PINNED_CHILD_DIRECTORY;
}

/**
 * Prefixes for generating unique item IDs.
 */
export const ItemIdPrefixes = {
  PINNED: "pinned:",
  NOTE: "note:",
} as const;

/**
 * Creates an item ID for a pinned file.
 */
export function createPinnedFileId(normalizedPath: string): string {
  return `${ItemIdPrefixes.PINNED}${normalizedPath}`;
}

/**
 * Creates an item ID for a note.
 */
export function createNoteId(noteId: string): string {
  return `${ItemIdPrefixes.NOTE}${noteId}`;
}

/**
 * Normalizes an ID for comparison, handling path separators.
 * @param id The ID to normalize (may have "pinned:" or "note:" prefix)
 * @param normalizePath Function to normalize the path part
 */
export function normalizeItemId(id: string, normalizePath: (path: string) => string): string {
  if (id.startsWith(ItemIdPrefixes.PINNED)) {
    return createPinnedFileId(normalizePath(id.substring(ItemIdPrefixes.PINNED.length)));
  }
  // Notes don't need path normalization
  return id;
}

/**
 * Gets the full item ID with prefix for a PinnedItem, with normalized path.
 */
export function getItemIdWithNormalizedPath(item: { type: "file" | "note"; id: string }, normalizePath: (path: string) => string): string {
  if (item.type === "note") {
    return createNoteId(item.id);
  }
  return createPinnedFileId(normalizePath(item.id));
}
