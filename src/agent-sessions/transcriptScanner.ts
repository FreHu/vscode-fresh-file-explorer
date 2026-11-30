import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { expandHome, isSessionRelevant, owningRoot } from "./transcriptIndex";
import { MediaEvent } from "./transcriptMedia";
import { IncrementalTranscripts } from "./transcriptReader";

export interface RepoMediaItem<T extends string = string> {
  event: MediaEvent;
  root: T;
  transcript: string;
  /** Names the agent whose transcript this came from ("Claude Code"). */
  agent: string;
  sessionId?: string;
  sessionUrls: string[];
}

export interface ScanStats { dirs: number; transcripts: number; relevant: number; bytes: number }

/** Tells whether `file` is somewhere below `dir`. */
function isBelow(file: string, dir: string): boolean {
  const rel = path.relative(dir, file);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

/**
 * Media events from every transcript of `store`'s source that worked in or above the given roots,
 * attributed to the innermost root.
 *
 * With `changed`, only those transcripts are read from disk; every other one is taken from `store`
 * as last read. That's only complete when a scan without `changed` has run for the same roots.
 */
export async function scanRepoMedia<T extends string>(
  roots: readonly T[],
  store: IncrementalTranscripts,
  { homeDir = os.homedir(), changed }: { homeDir?: string; changed?: ReadonlySet<string> } = {},
): Promise<{ items: RepoMediaItem<T>[]; stats: ScanStats }> {
  const { source } = store;
  const dirNames = await fs.promises.readdir(source.transcriptsRoot).catch(() => []);
  const dirs = source.candidateDirs(dirNames, roots, homeDir);
  const stats: ScanStats = { dirs: dirs.length, transcripts: 0, relevant: 0, bytes: 0 };
  const items: RepoMediaItem<T>[] = [];
  for (const dir of dirs) {
    const dirPath = path.join(source.transcriptsRoot, dir);
    const files = changed
      ? [...new Set([...store.files(), ...changed].filter((f) => isBelow(f, dirPath)))]
      : await source.listTranscripts(dirPath);
    for (const file of files) {
      const size = changed && !changed.has(file)
        ? store.readUpTo(file)
        : await fs.promises.stat(file).then((s) => s.size, () => undefined);
      if (size === undefined) { store.forget(file); continue; }
      stats.transcripts++;
      stats.bytes += size;
      const summary = await store.read(file, size);
      if (!isSessionRelevant(summary.cwds, roots, homeDir)) { continue; }
      stats.relevant++;
      for (const raw of summary.events) {
        const event = raw.path?.startsWith("~") ? { ...raw, path: expandHome(raw.path, homeDir) } : raw;
        // A path decides the checkout; an event without one (a pasted image) belongs where the session worked.
        const where = event.path ?? event.cwd;
        const root = where ? owningRoot(where, roots) : undefined;
        if (root) { items.push({ event, root, transcript: file, agent: source.agentName, sessionId: summary.sessionId, sessionUrls: summary.sessionUrls }); }
      }
    }
  }
  return { items, stats };
}
