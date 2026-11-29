import { GroupingMode } from "../fresh-files/groupingMode";
import { DiffMode, PENDING_GROUP_KEY } from "./branchCompareConstants";

/** The two sides a file row diffs, and how the base side is resolved (see `resolveDiffBase`). */
export interface DiffRefs {
  sourceRef: string;
  baseRef: string;
  diffMode: DiffMode;
}

/** Reads the refs of a whole comparison. */
export function comparisonDiffRefs(cmp: { source: string; target: string; diffMode: DiffMode }): DiffRefs {
  return { sourceRef: cmp.source, baseRef: cmp.target, diffMode: cmp.diffMode };
}

/**
 * Picks what a file row under a group diffs. Grouped by commit, a row shows the change its group
 * names: a commit group's own commit (`hash^` ↔ `hash`), and the Pending bucket's uncommitted
 * change (the HEAD commit ↔ working tree). Every other grouping keeps the whole comparison.
 */
export function groupDiffRefs(mode: GroupingMode, groupKey: string, comparison: DiffRefs): DiffRefs {
  if (mode !== "Commit Hash") { return comparison; }
  if (groupKey === PENDING_GROUP_KEY) {
    // Pending entries exist only when the source is the working tree, so the source stays as is.
    return { sourceRef: comparison.sourceRef, baseRef: "HEAD", diffMode: "full" };
  }
  return { sourceRef: groupKey, baseRef: `${groupKey}^`, diffMode: "full" };
}
