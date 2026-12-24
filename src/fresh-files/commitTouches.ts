// Loaded by the Orca worker as well as the extension: no `vscode` import here.
import { AbsolutePath } from "../pathTypes";
import { CommitHash, CommitTouch, FileMetadata } from "../types";

export type FileEntry = readonly [AbsolutePath, FileMetadata];

function touchMetadata({ status, commit }: CommitTouch, file: FileMetadata): FileMetadata {
  return {
    date: commit.date,
    author: commit.author,
    commitHash: commit.hash,
    commitMessage: commit.message,
    aiCoAuthored: commit.aiCoAuthored,
    aiTools: commit.aiTools,
    status,
    isDeleted: file.isDeleted,
    isPending: false,
    generated: file.generated,
  };
}

/**
 * Lists the files each commit changed. The file map names a file's newest change only; this adds its
 * earlier ones, and the commits below an uncommitted change (from `committed`, the map without pending
 * changes). Commits before `since` are left out: a file's newest change can be in the time window
 * while its earlier ones aren't.
 */
export function filesByCommit(
  files: Iterable<FileEntry>,
  committed: ReadonlyMap<AbsolutePath, FileMetadata>,
  since?: Date,
): Map<CommitHash, FileEntry[]> {
  const out = new Map<CommitHash, FileEntry[]>();
  const add = (filePath: AbsolutePath, metadata: FileMetadata) => {
    if (!metadata.commitHash || (since && metadata.date && metadata.date < since)) { return; }
    const entries = out.get(metadata.commitHash);
    if (entries) { entries.push([filePath, metadata]); } else { out.set(metadata.commitHash, [[filePath, metadata]]); }
  };
  for (const [filePath, metadata] of files) {
    const newest = metadata.isPending ? committed.get(filePath) : metadata;
    if (!newest) { continue; }
    add(filePath, newest);
    for (const touch of newest.earlier ?? []) { add(filePath, touchMetadata(touch, newest)); }
  }
  return out;
}

/**
 * Remembers `filesByCommit` per repo until the files or the time window change: a tree asks for it
 * once per commit group.
 */
export class FilesByCommitCache {
  private readonly byRepo = new Map<string, Map<CommitHash, FileEntry[]>>();
  private source: { files: unknown; committed: unknown; days: number | undefined } | undefined;

  get(
    repo: string,
    files: ReadonlyMap<AbsolutePath, FileMetadata>,
    committed: ReadonlyMap<AbsolutePath, FileMetadata>,
    days: number | undefined,
    inRepo: () => Iterable<FileEntry>,
  ): Map<CommitHash, FileEntry[]> {
    if (this.source?.files !== files || this.source.committed !== committed || this.source.days !== days) {
      this.byRepo.clear();
      this.source = { files, committed, days };
    }
    let commits = this.byRepo.get(repo);
    if (!commits) {
      commits = filesByCommit(inRepo(), committed, days === undefined ? undefined : new Date(Date.now() - days * 86_400_000));
      this.byRepo.set(repo, commits);
    }
    return commits;
  }
}
