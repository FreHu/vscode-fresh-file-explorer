import * as fs from "fs";
import { TranscriptSummary } from "./transcriptMedia";
import { TranscriptLineParser, TranscriptSource } from "./transcriptSource";

const CHUNK = 1 << 20;

/**
 * Streams a transcript line by line with byte offsets, from `start` up to `end` (exclusive).
 * Splits on the `\n` byte before decoding, so a multi-byte character cut by a chunk boundary
 * stays intact. Returns the offset after the last complete line: where an incremental read resumes.
 * A final line without `\n` is only emitted at EOF and when `end` wasn't set (it may still be growing otherwise).
 */
export async function forEachTranscriptLine(
  file: string,
  onLine: (line: string, byteOffset: number) => void,
  { start = 0, end = Infinity, emitUnterminated = false }: { start?: number; end?: number; emitUnterminated?: boolean } = {},
): Promise<number> {
  const handle = await fs.promises.open(file, "r");
  try {
    let pending: Buffer = Buffer.alloc(0);
    let pendingOffset = start;
    let position = start;
    let eof = false;
    const buf = Buffer.allocUnsafe(CHUNK);
    while (position < end) {
      const { bytesRead } = await handle.read(buf, 0, Math.min(CHUNK, end - position), position);
      if (bytesRead === 0) { eof = true; break; }
      position += bytesRead;
      const data = pending.length ? Buffer.concat([pending, buf.subarray(0, bytesRead)]) : buf.subarray(0, bytesRead);
      let lineStart = 0;
      for (let nl = data.indexOf(0x0a); nl >= 0; nl = data.indexOf(0x0a, lineStart)) {
        if (nl > lineStart) { onLine(data.toString("utf8", lineStart, nl), pendingOffset + lineStart); }
        lineStart = nl + 1;
      }
      pendingOffset += lineStart;
      pending = Buffer.from(data.subarray(lineStart));
    }
    if (pending.length && eof && emitUnterminated) {
      onLine(pending.toString("utf8"), pendingOffset);
      return pendingOffset + pending.length;
    }
    return pendingOffset;
  } finally {
    await handle.close();
  }
}

/** The bytes of an image embedded in a transcript, from the location the parser recorded. */
export async function readEmbeddedImage(file: string, image: { byteOffset: number; base64Length: number }): Promise<Buffer> {
  const handle = await fs.promises.open(file, "r");
  try {
    const buf = Buffer.alloc(image.base64Length);
    const { bytesRead } = await handle.read(buf, 0, image.base64Length, image.byteOffset);
    return Buffer.from(buf.toString("ascii", 0, bytesRead), "base64");
  } finally {
    await handle.close();
  }
}

/** Parses a whole transcript file with `parser`, a final unterminated line included. */
export async function readTranscript(file: string, parser: TranscriptLineParser): Promise<TranscriptSummary> {
  await forEachTranscriptLine(file, (line, offset) => parser.addLine(line, offset), { emitUnterminated: true });
  return parser.summary();
}

/**
 * Keeps one parser per transcript of one source and feeds it only the bytes appended since the
 * last read. A transcript that shrank (rewritten) starts over.
 */
export class IncrementalTranscripts {
  private readonly state = new Map<string, { parser: TranscriptLineParser; offset: number }>();
  /** True when a read advanced or reset some parser since the last `save()`. */
  private changed = false;

  constructor(readonly source: TranscriptSource) {}

  async read(file: string, size: number): Promise<TranscriptSummary> {
    let s = this.state.get(file);
    if (!s || size < s.offset) {
      s = { parser: this.source.createParser(), offset: 0 };
      this.state.set(file, s);
      this.changed = true;
    }
    if (size > s.offset) {
      const parser = s.parser;
      const next = await forEachTranscriptLine(file, (line, offset) => parser.addLine(line, offset), { start: s.offset, end: size });
      this.changed ||= next !== s.offset;
      s.offset = next;
    }
    return s.parser.summary();
  }

  /** Says how many bytes of the file were read so far, or undefined for a file never read. */
  readUpTo(file: string): number | undefined {
    return this.state.get(file)?.offset;
  }

  forget(file: string): void {
    this.changed ||= this.state.delete(file);
  }

  files(): string[] {
    return [...this.state.keys()];
  }

  get hasUnsavedChanges(): boolean {
    return this.changed;
  }

  /** Every parser's state and offset, for `restore` in a later session. */
  save(): SavedTranscripts {
    this.changed = false;
    const files: SavedTranscripts["files"] = {};
    for (const [file, s] of this.state) { files[file] = { offset: s.offset, parser: s.parser.state() }; }
    return { source: this.source.id, version: this.source.parserVersion, files };
  }

  /** Resumes from `save()` output; ignored when another source or an older parser version wrote it. */
  restore(saved: unknown): boolean {
    if (!isSavedTranscripts(saved) || saved.source !== this.source.id || saved.version !== this.source.parserVersion) { return false; }
    for (const [file, s] of Object.entries(saved.files)) {
      this.state.set(file, { offset: s.offset, parser: this.source.createParser(s.parser) });
    }
    return true;
  }
}

export interface SavedTranscripts {
  /** The `TranscriptSource.id` that wrote it. */
  source: string;
  version: number;
  /** Each parser's `state()`, opaque here. */
  files: Record<string, { offset: number; parser: unknown }>;
}

function isSavedTranscripts(v: unknown): v is SavedTranscripts {
  const o = v as Partial<SavedTranscripts> | null;
  return typeof o === "object" && o !== null && typeof o.version === "number" && typeof o.files === "object" && o.files !== null;
}
