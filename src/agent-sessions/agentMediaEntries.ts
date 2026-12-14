import { comparablePath, isSameOrInside } from "./transcriptIndex";
import { isPlausibleCommandOutput, MediaKind } from "./transcriptMedia";
import { RepoMediaItem } from "./transcriptScanner";

/** One media file an agent touched in a checkout, or an image pasted into a session there, with every sighting of it. */
export interface AgentMediaFile {
  /** Identifies the entry: its path, or for a paste, the paste itself. */
  key: string;
  /** Undefined for a pasted image: it exists only as the transcript's snapshot. */
  path: string | undefined;
  /** Labels the row: the file name, or "pasted image 4.png". */
  name: string;
  /** Holds the checkout (or workspace folder) the entry belongs to. */
  root: string;
  kind: MediaKind;
  /** Newest first. */
  sightings: RepoMediaItem[];
  /** Sightings that carry the image itself (survive the file being overwritten), newest first. */
  snapshots: RepoMediaItem[];
  /** Holds when the row's sighting happened: the newest write, else the newest read. The list sorts by it. */
  labelTime: string | undefined;
  /** Holds what the row's sighting did, for "written 1h" / "read 1h" / "pasted 1h". */
  labelAction: "read" | "write" | "paste";
}

/** Bounds (ms, inclusive) on when a sighting happened; an undefined end is open. */
export interface MediaTimeWindow {
  since?: number;
  until?: number;
}

/**
 * Media for one checkout on one branch, one entry per file, newest first.
 *
 * Paths decide the checkout (see scanRepoMedia; a paste goes by the session's cwd). Each paste is its
 * own entry. A session that ran inside the checkout also records its branch,
 * so its sightings from another branch are dropped; a session writing in from elsewhere
 * (another worktree, a parent folder) records its own branch, which says nothing here.
 *
 * `mtimeOf` gives a path's modification time, undefined when the file is gone. A path from a
 * shell command only counts if the file was modified around that command (else it was merely
 * named: `ls`, an input). A file that is gone and has no snapshot has nothing to show and is left out.
 *
 * `window` (ms) drops sightings outside it, so the list covers the work the comparison covers:
 * `since` is its base commit, `until` its source commit when that is fixed (a SHA or tag, not a
 * branch). An undefined end leaves that side open.
 */
export function agentMediaForCheckout(
  items: readonly RepoMediaItem[],
  root: string,
  branch: string | undefined,
  mtimeOf: (path: string) => number | undefined,
  window: MediaTimeWindow = {},
): AgentMediaFile[] {
  const { since, until } = window;
  const rootKey = comparablePath(root);
  const byPath = new Map<string, RepoMediaItem[]>();
  for (const item of items) {
    const { path } = item.event;
    if (comparablePath(item.root) !== rootKey || (!path && !item.event.image)) { continue; }
    if (since !== undefined && time(item) < since) { continue; }
    if (until !== undefined && time(item) > until) { continue; }
    const { cwd, gitBranch } = item.event;
    if (branch && gitBranch && cwd && isSameOrInside(cwd, root) && gitBranch !== branch) { continue; }
    if (!isPlausibleCommandOutput(item.event, path ? mtimeOf(path) : undefined)) { continue; }
    const key = path ? comparablePath(path) : `${item.transcript}#${item.event.id}`;
    (byPath.get(key) ?? byPath.set(key, []).get(key)!).push(item);
  }
  const files: AgentMediaFile[] = [];
  const shownAt = new Map<AgentMediaFile, number>();
  for (const sightings of byPath.values()) {
    sightings.sort((a, b) => time(b) - time(a));
    const newest = sightings[0];
    const snapshots = sightings.filter((s) => s.event.image);
    const path = newest.event.path;
    if (!snapshots.length && (!path || mtimeOf(path) === undefined)) { continue; }
    // An agent usually reads a screenshot right after taking it: the write is what to show.
    const shown = sightings.find((s) => s.event.action === "write") ?? newest;
    const file: AgentMediaFile = {
      key: path ? comparablePath(path) : `${newest.transcript}#${newest.event.id}`,
      path,
      name: path ? path.split(/[\\/]/).pop()! : newest.event.name ?? "pasted image",
      root: newest.root,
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
