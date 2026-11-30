import { comparablePath, isSameOrInside } from "./transcriptIndex";
import { isPlausibleCommandOutput, MediaKind } from "./transcriptMedia";
import { RepoMediaItem } from "./transcriptScanner";

/** One media file an agent touched in a checkout, with every sighting of it. */
export interface AgentMediaFile {
  path: string;
  kind: MediaKind;
  /** Newest first. */
  sightings: RepoMediaItem[];
  /** Sightings that carry the image itself (survive the file being overwritten), newest first. */
  snapshots: RepoMediaItem[];
  /** Holds when the row's sighting happened: the newest write, else the newest read. The list sorts by it. */
  labelTime: string | undefined;
  /** Holds what the row's sighting did, for "written 1h" / "read 1h". */
  labelAction: "read" | "write";
}

/**
 * Media for one checkout on one branch, one entry per file, newest first.
 *
 * Paths decide the checkout. A session that ran inside the checkout also records its branch,
 * so its sightings from another branch are dropped; a session writing in from elsewhere
 * (another worktree, a parent folder) records its own branch, which says nothing here.
 *
 * `mtimeOf` gives a path's modification time, undefined when the file is gone. A path from a
 * shell command only counts if the file was modified around that command (else it was merely
 * named: `ls`, an input). A file that is gone and has no snapshot has nothing to show and is left out.
 *
 * `since` (ms) drops sightings from before it: a comparison's base commit, so the list covers the
 * work the comparison covers. Undefined keeps every sighting.
 */
export function agentMediaForCheckout(
  items: readonly RepoMediaItem[],
  root: string,
  branch: string | undefined,
  mtimeOf: (path: string) => number | undefined,
  since?: number,
): AgentMediaFile[] {
  const rootKey = comparablePath(root);
  const byPath = new Map<string, RepoMediaItem[]>();
  for (const item of items) {
    if (comparablePath(item.root) !== rootKey || !item.event.path) { continue; }
    if (since !== undefined && time(item) < since) { continue; }
    const { cwd, gitBranch } = item.event;
    if (branch && gitBranch && cwd && isSameOrInside(cwd, root) && gitBranch !== branch) { continue; }
    if (!isPlausibleCommandOutput(item.event, mtimeOf(item.event.path))) { continue; }
    const key = comparablePath(item.event.path);
    (byPath.get(key) ?? byPath.set(key, []).get(key)!).push(item);
  }
  const files: AgentMediaFile[] = [];
  const shownAt = new Map<AgentMediaFile, number>();
  for (const sightings of byPath.values()) {
    sightings.sort((a, b) => time(b) - time(a));
    const newest = sightings[0];
    const snapshots = sightings.filter((s) => s.event.image);
    if (!snapshots.length && mtimeOf(newest.event.path!) === undefined) { continue; }
    // An agent usually reads a screenshot right after taking it: the write is what to show.
    const shown = sightings.find((s) => s.event.action === "write") ?? newest;
    const file: AgentMediaFile = {
      path: newest.event.path!,
      kind: newest.event.kind,
      sightings,
      snapshots,
      labelTime: shown.event.doneAt ?? shown.event.timestamp,
      labelAction: shown.event.action,
    };
    shownAt.set(file, time(shown));
    files.push(file);
  }
  return files.sort((a, b) => shownAt.get(b)! - shownAt.get(a)!);
}

function time(item: RepoMediaItem): number {
  const t = Date.parse(item.event.doneAt ?? item.event.timestamp ?? "");
  return Number.isNaN(t) ? 0 : t;
}
