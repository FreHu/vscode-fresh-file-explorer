import { spawn } from "child_process";
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";

import { log } from "../extension/logger";
import { IMAGE_PATH_ENV, imageClipboardCommand } from "../utils/imageClipboard";

/** Runs the clipboard command; rejects with its stderr, or with the spawn error (a missing tool). */
function run(command: string, args: string[], env: NodeJS.ProcessEnv, stdinFile?: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env, stdio: [stdinFile ? "pipe" : "ignore", "ignore", "pipe"], windowsHide: true });
    let stderr = "";
    child.stderr?.on("data", (d: Buffer) => { stderr += d.toString(); });
    child.on("error", reject);
    child.on("close", (code) => code === 0 ? resolve() : reject(new Error(stderr.trim() || `${command} exited with ${code}`)));
    if (stdinFile && child.stdin) { fs.createReadStream(stdinFile).on("error", reject).pipe(child.stdin); }
  });
}

/**
 * Puts an image on the clipboard as a picture, for pasting into chats, issues and documents.
 * Takes the clicked item (a URI from the Explorer or a tab, a tree item elsewhere), else the focused view's selection.
 */
export async function handleCopyImage(
  arg: vscode.Uri | vscode.TreeItem | undefined,
  treeViews: ReadonlyArray<Pick<vscode.TreeView<vscode.TreeItem>, "selection">>,
): Promise<void> {
  const uri = arg instanceof vscode.Uri
    ? arg
    : arg?.resourceUri ?? treeViews.map(tv => tv.selection[0]?.resourceUri).find(u => u) ?? vscode.window.activeTextEditor?.document.uri;
  if (uri?.scheme !== "file") { return; }
  const file = uri.fsPath;
  const name = path.basename(file);
  if (!fs.existsSync(file)) {
    void vscode.window.showWarningMessage(`${name} no longer exists.`);
    return;
  }
  const cmd = imageClipboardCommand(process.platform, file, process.env);
  if (!cmd) {
    void vscode.window.showWarningMessage(`Copy Image takes PNG, JPEG, GIF and BMP files, not ${path.extname(file) || name}.`);
    return;
  }
  try {
    await run(cmd.command, cmd.args, { ...process.env, [IMAGE_PATH_ENV]: file }, cmd.stdinFile);
    log(`Copied image to the clipboard: ${file}`);
    vscode.window.setStatusBarMessage(`Copied ${name} to the clipboard`, 3000);
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
    const reason = missing
      ? `${cmd.command} isn't installed${process.platform === "linux" ? " (install wl-clipboard on Wayland, xclip on X11)" : ""}`
      : error instanceof Error ? error.message : String(error);
    log(`Copy Image failed for ${file}: ${reason}`, "warn");
    void vscode.window.showErrorMessage(`Couldn't copy ${name} to the clipboard: ${reason}`);
  }
}
