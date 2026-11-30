import { TranscriptSummary } from "./transcriptMedia";

/**
 * Turns one transcript's lines into media events. Fed lines in file order, possibly across
 * sessions: `state()` must be plain JSON that `TranscriptSource.createParser` resumes from.
 * The summary's `cwds` decide which repos a session can matter to: a parser that reports none
 * contributes nothing.
 */
export interface TranscriptLineParser {
  /** @param byteOffset where the line starts in the file, so embedded images can be re-read later. */
  addLine(line: string, byteOffset: number): void;
  summary(): TranscriptSummary;
  state(): unknown;
}

/**
 * One coding agent's session transcripts: append-only JSONL files, grouped in folders under one root.
 * Everything downstream of the parser (attribution to checkouts, rows, snapshots) is agent-neutral.
 */
export interface TranscriptSource {
  /** Keys saved indexes and the reader's state; stable across releases. */
  readonly id: string;
  /** Names the agent in the UI ("Claude Code"). */
  readonly agentName: string;
  /**
   * Bump whenever parsing rules change what a transcript yields: saved parser states from an
   * older version are discarded and their transcripts read again from the start.
   */
  readonly parserVersion: number;
  /** Creates a parser, resuming from a `state()` this source's parser saved at the same version. */
  createParser(saved?: unknown): TranscriptLineParser;
  /** Holds the folders transcripts are grouped in. Watched for new folders. */
  readonly transcriptsRoot: string;
  /** Picks the folders under `transcriptsRoot` (by name) whose transcripts can matter to these checkout roots. */
  candidateDirs(dirNames: readonly string[], roots: readonly string[], homeDir: string): string[];
  /** Matches a folder's transcripts, relative to the folder; the watcher's pattern. */
  readonly transcriptGlob: string;
  /** Lists a folder's transcripts (what `transcriptGlob` matches). */
  listTranscripts(dir: string): Promise<string[]>;
}
