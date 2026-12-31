import { coreSettings } from "../config/coreSettings";
import { CommitLineCounts, type LineCounts } from "../git/lineCounts";
import { normalizePath, type AbsolutePath } from "../pathTypes";
import type { FileMetadata } from "../types";

/** Caps the commits per git call: the rows of the first ones fill in while the rest are counted. */
const COMMITS_PER_CALL = 100;

/** Shared by the views, so a commit shown in both is counted once. */
export const counted = new CommitLineCounts();

const holding = new Set<Promise<unknown>>();

/** Gives up waiting for a reveal after this: one in a view that was closed may never settle. */
const HOLD_LIMIT_MS = 5_000;

/**
 * Runs `work`, which reveals rows, and keeps the redraws for line counts back until it's done. A reveal
 * fetches the rows down to its target, those rows ask for counts, and VS Code drops a reveal when the
 * whole tree redraws under it. Wrap every `treeView.reveal` in this.
 */
export function holdRedraws<T>(work: () => Promise<T>): Promise<T> {
  const run = work();
  const done: Promise<unknown> = Promise.race([run, new Promise(resolve => { setTimeout(resolve, HOLD_LIMIT_MS); })])
    .catch(() => undefined)
    .finally(() => holding.delete(done));
  holding.add(done);
  return run;
}

/**
 * Counts lines for the commits whose rows a tree builds, after it has built them, one git call at a
 * time. `onLoaded` runs after each call, to draw the tree again with the counts.
 */
export class LazyLineCounts {
  private readonly wanted = new Map<string, Set<string>>();
  private running = false;

  constructor(private readonly onLoaded: () => void, private readonly counts = counted) {}

  /** Returns a file's counts in a commit; while they're unknown, returns undefined and, with `want`, has them counted. */
  read(repoFullPath: string, hash: string, pathInRepo: string, want: boolean): LineCounts | undefined {
    const known = this.counts.get(repoFullPath, hash, pathInRepo);
    if (!known && want && this.counts.isMissing(repoFullPath, hash)) {
      this.wanted.set(repoFullPath, (this.wanted.get(repoFullPath) ?? new Set()).add(hash));
      if (!this.running) {
        this.running = true;
        // Later, so one call takes every row the tree is building now.
        setTimeout(() => void this.run(), 0);
      }
    }
    return known;
  }

  private async run(): Promise<void> {
    for (let next = this.take(); next; next = this.take()) {
      await this.counts.load(next.repo, next.hashes);
      while (holding.size > 0) { await Promise.all(holding); }
      this.onLoaded();
    }
    this.running = false;
  }

  private take(): { repo: string; hashes: string[] } | undefined {
    for (const [repo, hashes] of this.wanted) {
      const some = [...hashes].slice(0, COMMITS_PER_CALL);
      for (const hash of some) { hashes.delete(hash); }
      if (hashes.size === 0) { this.wanted.delete(repo); }
      if (some.length > 0) { return { repo, hashes: some }; }
    }
    return undefined;
  }
}

/** Fills in the line counts of Fresh Files' committed files: those of the change a row shows. */
export class FreshLineCounts {
  private lazy: LazyLineCounts | undefined;
  private repos: () => readonly string[] = () => [];
  /** Repo folders, deepest first; kept for one synchronous build of the tree, which looks up every file. */
  private folders: string[] | undefined;

  /** Connects the tree: `repos` lists the open repos' folders, `onLoaded` draws it again. */
  connect(repos: () => readonly string[], onLoaded: () => void): void {
    this.repos = repos;
    this.lazy = new LazyLineCounts(onLoaded);
  }

  /**
   * Sets the counts on a file's metadata if they're known, and says whether they are. With `want`
   * (for a row on screen), unknown ones are counted and the tree drawn again.
   */
  fill(filePath: AbsolutePath, metadata: FileMetadata, want: boolean): boolean {
    if (metadata.isPending || metadata.linesAdded !== undefined || !metadata.commitHash) { return true; }
    const repo = this.repoOf(filePath);
    const known = repo === undefined ? undefined : this.lazy?.read(repo, metadata.commitHash, filePath.slice(repo.length + 1), want);
    if (!known) { return false; }
    metadata.linesAdded = known.added;
    metadata.linesDeleted = known.deleted;
    return true;
  }

  private repoOf(filePath: string): string | undefined {
    if (!this.folders) {
      this.folders = this.repos().map(normalizePath).sort((a, b) => b.length - a.length);
      queueMicrotask(() => { this.folders = undefined; });
    }
    return this.folders.find(folder => filePath.startsWith(`${folder}/`));
  }
}

/** The one instance behind the Fresh Files tree. */
export const freshLineCounts = new FreshLineCounts();

/** Returns what fills in known counts for the tree's sums, or undefined when `description.showLineChanges` is off. */
export function freshLinesKnown(): ((filePath: AbsolutePath, metadata: FileMetadata) => boolean) | undefined {
  return coreSettings().showLineChanges() ? (filePath, metadata) => freshLineCounts.fill(filePath, metadata, false) : undefined;
}
