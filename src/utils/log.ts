// Loaded by the Orca worker as well as the extension: no `vscode` import here.
import { DeltaTracker, formatDelta } from "../extension/deltaTimer";

export type LogLevel = "info" | "warn" | "error";
export type LogSink = (level: LogLevel, line: string) => void;

let sink: LogSink | undefined;
const deltas = new DeltaTracker();

/** Routes log lines to the host's output: VS Code's output channel, or `orca.log` in Orca. */
export function setLogSink(next: LogSink): void {
  sink = next;
}

/** Writes a line tagged with the time since the previous line; drops it before the host set a sink. */
export function log(message: string, level: LogLevel = "info", now: number = Date.now()): void {
  if (!sink) {
    return;
  }
  sink(level, `(${formatDelta(deltas.tick(now))}) ${message}`);
}
