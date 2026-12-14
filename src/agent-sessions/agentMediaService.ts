import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";
import { agentMediaForCheckout, AgentMediaFile, MediaTimeWindow } from "./agentMediaEntries";
import { claudeCodeSource } from "./claudeCodeSource";
import { IncrementalTranscripts, readEmbeddedImage } from "./transcriptReader";
import { RepoMediaItem, scanRepoMedia } from "./transcriptScanner";
import { TranscriptSource } from "./transcriptSource";

const EXTENSION_BY_MEDIA_TYPE: Record<string, string> = { "image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "image/webp": ".webp" };

/** What to show for a media file: the file on disk, or a snapshot an agent saw (copied out of its transcript). */
export interface AgentMediaPreview {
  path: string;
  /** True when the file on disk is gone and this is the newest snapshot instead. */
  fromSnapshot: boolean;
}

/** Media agents read or wrote in the given checkouts, kept current by incremental transcript reads. */
export class AgentMediaService {
  /** One reader per source, each with its own saved index. */
  private readonly readers: IncrementalTranscripts[];
  private items: RepoMediaItem[] = [];
  /** Modification time of every path in `items`, as of the last scan; absent when the file is gone. */
  private mtimes = new Map<string, number>();
  private scanning: Promise<boolean> | undefined;
  private restored = false;
  /** Remembers the roots of the last full scan; a scan of only changed transcripts builds on it. */
  private fullScanRoots: string | undefined;

  /**
   * @param snapshotDir where embedded images are written out so VS Code can show them.
   * @param indexDir where parsed transcripts are saved between sessions, one file per source, so a
   *   restart only reads bytes appended since (a first full read of a large history takes seconds).
   * @param sources the agents whose transcripts to read.
   */
  constructor(
    private readonly snapshotDir: string,
    private readonly indexDir?: string,
    readonly sources: readonly TranscriptSource[] = [claudeCodeSource()],
  ) {
    this.readers = sources.map(source => new IncrementalTranscripts(source));
  }

  /**
   * Rescans transcripts for these checkout roots. Resolves true when the result changed.
   * @param changedTranscripts when given, only these transcripts are read from disk (what a file
   *   watcher reports); ignored until a full scan has run for the same roots.
   */
  refresh(roots: readonly string[], changedTranscripts?: ReadonlySet<string>): Promise<boolean> {
    // One scan at a time: IncrementalTranscripts must not read the same file concurrently.
    const run = (this.scanning ?? Promise.resolve(false)).then(async () => {
      await this.restoreOnce();
      const before = this.fingerprint();
      const rootsKey = [...roots].sort().join("\n");
      const changed = rootsKey === this.fullScanRoots ? changedTranscripts : undefined;
      const scans = await Promise.all(this.readers.map(reader => scanRepoMedia(roots, reader, { changed })));
      this.items = scans.flatMap(scan => scan.items);
      if (!changed) { this.fullScanRoots = rootsKey; }
      this.mtimes = await statAll(new Set(this.items.map(i => i.event.path!)));
      await this.saveIfChanged();
      return this.fingerprint() !== before;
    });
    this.scanning = run.catch(() => false);
    return run;
  }

  private indexFile(reader: IncrementalTranscripts): string | undefined {
    return this.indexDir ? path.join(this.indexDir, `agent-media-index.${reader.source.id}.json`) : undefined;
  }

  private async restoreOnce(): Promise<void> {
    if (this.restored) { return; }
    this.restored = true;
    await Promise.all(this.readers.map(async reader => {
      const file = this.indexFile(reader);
      if (!file) { return; }
      try {
        reader.restore(JSON.parse(await fs.promises.readFile(file, "utf8")));
      } catch {
        // No index yet, or unreadable: the scan reads everything from the start.
      }
      // Transcripts the agent has since deleted (Claude Code's cleanupPeriodDays) would otherwise stay in the index forever.
      await Promise.all(reader.files().map(f => exists(f).then(ok => { if (!ok) { reader.forget(f); } })));
    }));
  }

  /** Written to a temp file and renamed, so a crash mid-write never leaves half an index. */
  private async saveIfChanged(): Promise<void> {
    await Promise.all(this.readers.map(async reader => {
      const file = this.indexFile(reader);
      if (!file || !reader.hasUnsavedChanges) { return; }
      try {
        await fs.promises.mkdir(path.dirname(file), { recursive: true });
        const tmp = `${file}.${process.pid}.tmp`;
        await fs.promises.writeFile(tmp, JSON.stringify(reader.save()));
        await fs.promises.rename(tmp, file);
      } catch {
        // Not saved: the next session reads those transcripts again.
      }
    }));
  }

  /** Lists the media in one checkout (see `agentMediaForCheckout` for `branch` and `window`). */
  filesFor(root: string, branch: string | undefined, window?: MediaTimeWindow): AgentMediaFile[] {
    return agentMediaForCheckout(this.items, root, branch, (p) => this.mtimes.get(p), window);
  }

  async preview(file: AgentMediaFile): Promise<AgentMediaPreview | undefined> {
    if (file.path && await exists(file.path)) { return { path: file.path, fromSnapshot: false }; }
    const snapshot = file.snapshots[0];
    const p = snapshot ? await this.materialize(snapshot) : undefined;
    return p ? { path: p, fromSnapshot: true } : undefined;
  }

  /** Writes an embedded image to the snapshot folder (named by content hash) and returns its path. */
  async materialize(item: RepoMediaItem): Promise<string | undefined> {
    const image = item.event.image;
    if (!image) { return undefined; }
    try {
      const bytes = await readEmbeddedImage(item.transcript, image);
      const name = crypto.createHash("sha1").update(bytes).digest("hex") + (EXTENSION_BY_MEDIA_TYPE[image.mediaType] ?? ".png");
      const target = path.join(this.snapshotDir, name);
      if (!(await exists(target))) {
        await fs.promises.mkdir(this.snapshotDir, { recursive: true });
        await fs.promises.writeFile(target, bytes);
      }
      return target;
    } catch {
      return undefined;
    }
  }

  private fingerprint(): string {
    const last = this.items[this.items.length - 1];
    let mtimeSum = 0;
    for (const t of this.mtimes.values()) { mtimeSum += t; }
    return `${this.items.length}:${last?.event.id ?? ""}:${this.mtimes.size}:${mtimeSum}`;
  }
}

async function statAll(paths: Set<string>): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  await Promise.all([...paths].map(p => fs.promises.stat(p).then(s => { if (s.isFile()) { out.set(p, s.mtimeMs); } }, () => undefined)));
  return out;
}

function exists(p: string): Promise<boolean> {
  return fs.promises.stat(p).then((s) => s.isFile(), () => false);
}
