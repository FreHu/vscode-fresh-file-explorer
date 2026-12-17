import * as vscode from "vscode";
import { log, setLogSink } from "../utils/log";

export { log };

let outputChannel: vscode.LogOutputChannel | undefined;

export function initializeLogger(context: vscode.ExtensionContext): void {
  const channel = vscode.window.createOutputChannel("Fresh File Explorer", { log: true });
  outputChannel = channel;
  context.subscriptions.push(channel);
  // channel.info / .warn / .error — the channel prepends local time + level.
  setLogSink((level, line) => channel[level](line));
}

export function showOutputChannel(): void {
  outputChannel?.show();
}

/**
 * Shows an information message to the user, and optionally logs it.
 * @param logMessage - Pass `true` to log the display message as-is, or a string to log a different message.
 */
export function showInfo(displayMessage: string, logMessage?: string | true): void {
  vscode.window.showInformationMessage(displayMessage);
  if (logMessage === true) {
    log(displayMessage);
  } else if (typeof logMessage === "string") {
    log(logMessage);
  }
}

/**
 * Shows a warning message to the user, and optionally logs it.
 * @param logMessage - Pass `true` to log the display message as-is, or a string to log a different message.
 */
export function showWarning(displayMessage: string, logMessage?: string | true): void {
  vscode.window.showWarningMessage(displayMessage);
  if (logMessage === true) {
    log(displayMessage, "warn");
  } else if (typeof logMessage === "string") {
    log(logMessage, "warn");
  }
}

/**
 * Shows an error message to the user, and optionally logs it.
 * @param logMessage - Pass `true` to log the display message as-is, or a string to log a different message.
 */
export function showError(displayMessage: string, logMessage?: string | true): void {
  vscode.window.showErrorMessage(displayMessage);
  if (logMessage === true) {
    log(displayMessage, "error");
  } else if (typeof logMessage === "string") {
    log(logMessage, "error");
  }
}
