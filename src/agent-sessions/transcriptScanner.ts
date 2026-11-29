import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { candidateProjectDirs, claudeProjectsRoot, expandHome, isSessionRelevant, owningRoot } from "./transcriptIndex";
import { MediaEvent } from "./transcriptMedia";
import { IncrementalTranscripts } from "./transcriptReader";

export interface RepoMediaItem<T extends string = string> {
  event: MediaEvent;
  root: T;
  transcript: string;
  sessionId?: string;
  sessionUrls: string[];
}

export interface ScanStats { dirs: number; transcripts: number; relevant: number; bytes: number }

async function listTranscripts(dir: string): Promise<string[]> {
  const out: string[] = [];
  const entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const e of entries) {
    if (e.isFile() && e.name.endsWith(".jsonl")) {
      out.push(path.join(dir, e.name));
    } else if (e.isDirectory()) {
      const sub = path.join(dir, e.name, "subagents");
      for (const s of await fs.promises.readdir(sub).catch(() => [])) {
        if (s.endsWith(".jsonl")) { out.push(path.join(sub, s)); }
      }
    }
  }
  return out;
}

/** Lists the transcripts under a project folder that `store` has read, without touching the disk. */
function knownTranscripts(dir: string, store: IncrementalTranscripts): string[] {
  return store.files().filter((f) => {
    const rel = path.relative(dir, f);
    return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
  });
}

/**
 * Media events from every transcript that worked in or above the given roots, attributed to the innermost root.
 *
 * With `changed`, only those transcripts are read from disk; every other one is taken from `store`
 * as last read. That's only complete when a scan without `changed` has run for the same roots.
 */
export async function scanRepoMedia<T extends string>(
  roots: readonly T[],
  store: IncrementalTranscripts,
  { homeDir = os.homedir(), projectsRoot = claudeProjectsRoot(process.env, homeDir), changed }:
    { homeDir?: string; projectsRoot?: string; changed?: ReadonlySet<string> } = {},
): Promise<{ items: RepoMediaItem<T>[]; stats: ScanStats }> {
  const dirNames = await fs.promises.readdir(projectsRoot).catch(() => []);
  const dirs = candidateProjectDirs(dirNames, roots, homeDir);
  const stats: ScanStats = { dirs: dirs.length, transcripts: 0, relevant: 0, bytes: 0 };
  const items: RepoMediaItem<T>[] = [];
  for (const dir of dirs) {
    const dirPath = path.join(projectsRoot, dir);
    const files = changed
      ? [...new Set([...knownTranscripts(dirPath, store), ...[...changed].filter((f) => path.dirname(f) === dirPath || path.dirname(path.dirname(path.dirname(f))) === dirPath)])]
      : await listTranscripts(dirPath);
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
        const root = event.path ? owningRoot(event.path, roots) : undefined;
        if (root) { items.push({ event, root, transcript: file, sessionId: summary.sessionId, sessionUrls: summary.sessionUrls }); }
      }
    }
  }
  return { items, stats };
}
