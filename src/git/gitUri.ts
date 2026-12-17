import * as vscode from "vscode";

/**
 * Create git URIs using the same format as VS Code's git extension
 */
export function gitUri(uri: vscode.Uri, ref: string) {
  return uri.with({
    scheme: "git",
    query: JSON.stringify({ path: uri.fsPath, ref: ref }),
  });
}
