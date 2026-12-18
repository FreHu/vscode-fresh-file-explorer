import { spawn } from "child_process";
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";

import { log } from "../extension/logger";
import { decodeFileText, MAX_COPY_TEXT_BYTES } from "../utils/fileText";
import { ClipboardCommand, IMAGE_PATH_ENV, imageClipboardCommand } from "../utils/imageClipboard";

function megabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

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

/** Reads the file shown in the active editor tab, text or not (an image viewer has no text editor). */
function activeTabUri(): vscode.Uri | undefined {
  const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
  return input instanceof vscode.TabInputText || input instanceof vscode.TabInputCustom ? input.uri : undefined;
}

/**
 * Puts a file's contents on the clipboard, for pasting into chats, issues and documents: an image
 * as a picture, any other file as its text. A binary file that isn't such an image is refused.
 * Takes the clicked item (a URI from the Explorer or a tab, a tree item elsewhere), else the
 * focused view's selection, else the active tab.
 */
export async function handleCopyContents(
  arg: vscode.Uri | vscode.TreeItem | undefined,
  treeViews: ReadonlyArray<Pick<vscode.TreeView<vscode.TreeItem>, "selection">>,
): Promise<void> {
  const uri = arg instanceof vscode.Uri
    ? arg
    : arg?.resourceUri ?? treeViews.map(tv => tv.selection[0]?.resourceUri).find(u => u) ?? activeTabUri();
  if (uri?.scheme !== "file") {
    log(`Copy Contents: nothing to copy (${uri ? `a ${uri.scheme}: resource` : "no item, selection or active tab"})`);
    return;
  }
  const file = uri.fsPath;
  const name = path.basename(file);
  let size: number;
  try {
    const stat = await fs.promises.stat(file);
    if (!stat.isFile()) { return; }
    size = stat.size;
  } catch {
    void vscode.window.showWarningMessage(`${name} no longer exists.`);
    return;
  }
  const cmd = imageClipboardCommand(process.platform, file, process.env);
  if (cmd) {
    await copyPicture(file, name, cmd);
  } else {
    await copyText(file, name, size);
  }
}

async function copyText(file: string, name: string, size: number): Promise<void> {
  if (size > MAX_COPY_TEXT_BYTES) {
    void vscode.window.showWarningMessage(`${name} is ${megabytes(size)}; Copy Contents copies text files up to ${megabytes(MAX_COPY_TEXT_BYTES)}.`);
    return;
  }
  const text = decodeFileText(await fs.promises.readFile(file));
  if (text === undefined) {
    void vscode.window.showWarningMessage(`${name} is binary: Copy Contents copies text, and PNG, JPEG, GIF and BMP images as pictures.`);
    return;
  }
  await vscode.env.clipboard.writeText(text);
  log(`Copied text to the clipboard: ${file}`);
  vscode.window.setStatusBarMessage(`Copied the text of ${name} to the clipboard`, 3000);
}

async function copyPicture(file: string, name: string, cmd: ClipboardCommand): Promise<void> {
  try {
    await run(cmd.command, cmd.args, { ...process.env, [IMAGE_PATH_ENV]: file }, cmd.stdinFile);
    log(`Copied image to the clipboard: ${file}`);
    vscode.window.setStatusBarMessage(`Copied ${name} to the clipboard as a picture`, 3000);
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
    const reason = missing
      ? `${cmd.command} isn't installed${process.platform === "linux" ? " (install wl-clipboard on Wayland, xclip on X11)" : ""}`
      : error instanceof Error ? error.message : String(error);
    log(`Copy Contents failed for ${file}: ${reason}`, "warn");
    void vscode.window.showErrorMessage(`Couldn't copy ${name} to the clipboard: ${reason}`);
  }
}
