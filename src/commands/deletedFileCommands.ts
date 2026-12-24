import * as vscode from "vscode";
import * as path from "path";
import { log, showError } from "../extension/logger";
import { getFileFromHistoryAsBuffer } from "../git/gitCommitQueries";
import { execGitWithArgs } from "../git/gitOperations";
import { ConfigService } from "../config/configService";
import { FreshFileItem } from "../fresh-files/freshFileTreeItems";
import { normalizePath } from "../utils";
import { findRepoForFile, findWorkspaceFolderForPath } from "../utils/pathUtils";
import { asAbsolutePath } from "../pathTypes";
import { FreshFileProvider } from "../fresh-files/freshFileProvider";
import { refreshPendingForFiles, resolveCommandSelection } from "./commandUtils";

/**
 * Helper function to get deleted file content as Buffer (for binary/non-UTF8 files)
 */
async function getDeletedFileContentAsBuffer(
  item: FreshFileItem,
  provider: FreshFileProvider,
): Promise<{ content: Buffer; relativePath: string } | undefined> {

  if (provider.warnIfNoWorkspaceFolders()) return undefined;

  const folder = findWorkspaceFolderForPath(asAbsolutePath(item.resourceUri.fsPath), provider.workspaceFolders);
  if (!folder) {
    showError("Could not determine workspace folder for file");
    return undefined;
  }

  const relativePath = normalizePath(path.relative(folder.path, item.resourceUri.fsPath));

  // Determine which git repository this file belongs to within the folder
  const repoLocation = findRepoForFile(folder, relativePath);
  if (!repoLocation) {
    return undefined;
  }

  const ref = lastVersionRef(item);

  const content = await getFileFromHistoryAsBuffer(repoLocation.repoFullPath, repoLocation.filePathInRepo, ref);
  return { content, relativePath };
}

/**
 * Names the ref that still has a deleted file: HEAD for a pending deletion, the commit before the one
 * that deleted it, or, on a commit-grouped row of an earlier change, that change's own commit.
 */
function lastVersionRef(item: FreshFileItem): string {
  if (!item.commitHash) { return "HEAD"; }
  return item.status === "D" ? `${item.commitHash}~1` : item.commitHash;
}

/**
 * Where a deleted file's copy is written: the hash (of its repo-relative path) names a
 * folder, not the file, so the tab and breadcrumbs show the plain file name while
 * same-named files from different folders still get separate copies.
 */
export function exhumeTempPath(tempDir: string, pathHash: string, fileName: string): string {
  return path.join(tempDir, pathHash, fileName);
}

export async function handleExhume(item: FreshFileItem, provider: FreshFileProvider): Promise<void> {
  if (!item || !item.resourceUri || !item.isDeleted) {
    return;
  }

  try {
    log(`Viewing deleted file: ${item.resourceUri.fsPath}`);

    // Get file as buffer to preserve binary content
    const result = await getDeletedFileContentAsBuffer(item, provider);
    if (!result) {
      return;
    }

    const fileName = path.basename(item.resourceUri.fsPath);

    // Save to temp file and open - VS Code auto-detects language/encoding
    // Use consistent naming based on relative path to reuse temp files
    const os = await import("os");
    const fs = await import("fs");
    const crypto = await import("crypto");
    const tempDir = path.join(os.tmpdir(), "fresh-file-explorer");

    const pathHash = crypto.createHash("md5").update(result.relativePath).digest("hex");
    const tempFile = exhumeTempPath(tempDir, pathHash, fileName);
    await fs.promises.mkdir(path.dirname(tempFile), { recursive: true });
    await fs.promises.writeFile(tempFile, result.content);

    await vscode.commands.executeCommand("vscode.open", vscode.Uri.file(tempFile));
    log(`Opened deleted file from temp: ${tempFile}`);
  } catch (error) {
    const errorMsg = String(error);
    showError(`Failed to view deleted file: ${errorMsg}`, true);
  }
}

export async function handleResurrect(
  item: FreshFileItem,
  selectedItems: FreshFileItem[] | undefined,
  provider: FreshFileProvider,
): Promise<void> {

  if (provider.warnIfNoWorkspaceFolders()) return;

  // Get items to resurrect - filter to deleted files only
  const allItems = resolveCommandSelection(item, selectedItems);
  const deletedItems = allItems.filter(i => i && i.resourceUri && i.isDeleted && !i.isDirectory);

  if (deletedItems.length === 0) {
    return;
  }

  const fs = await import("fs");
  const errors: string[] = [];
  let successCount = 0;

  // Process each file - fetch content and write
  for (const fileItem of deletedItems) {
    const fileName = path.basename(fileItem.resourceUri.fsPath);

    // Don't overwrite an existing file
    // HOWEVER, this should be impossible - if a file exists in the same location as a deleted file, it would not show up in the tree as deleted
    // so you shouldn't have the resurrect option available at all
    if (fs.existsSync(fileItem.resourceUri.fsPath)) {
      log(`Resurrect skipped - file already exists: ${fileItem.resourceUri.fsPath}`, "warn");
      errors.push(fileName + " (already exists)");
      continue;
    }

    try {
      log(`Resurrecting deleted file: ${fileItem.resourceUri.fsPath}`);

      // Find workspace folder and repo
      const folder = findWorkspaceFolderForPath(asAbsolutePath(fileItem.resourceUri.fsPath), provider.workspaceFolders);
      if (!folder) {
        log(`Could not find workspace folder for: ${fileItem.resourceUri.fsPath}`, "error");
        errors.push(fileName + " (no workspace folder)");
        continue;
      }

      const relativePath = normalizePath(path.relative(folder.path, fileItem.resourceUri.fsPath));
      const repoLocation = findRepoForFile(folder, relativePath);
      if (!repoLocation) {
        errors.push(fileName + " (no repo found)");
        continue;
      }

      // `git restore` applies .gitattributes and core.autocrlf, so line endings
      // come out right; `git show` would give the raw blob bytes.
      const ref = lastVersionRef(fileItem);

      try {
        await execGitWithArgs(
          ["restore", `--source=${ref}`, "--", repoLocation.filePathInRepo],
          repoLocation.repoFullPath,
          { timeout: ConfigService.getGitTimeoutMs() },
        );
        log(`Resurrected ${fileName} using git restore from ${ref}`);
        successCount++;
      } catch (gitError) {
        const reason = gitError instanceof Error ? gitError.message : String(gitError);
        log(`git restore failed for ${fileName}, falling back to manual write: ${reason}`, "warn");

        // Fallback: write the blob content directly
        const result = await getDeletedFileContentAsBuffer(fileItem, provider);
        if (!result) {
          errors.push(fileName + " (content not found)");
          continue;
        }

        const dirPath = path.dirname(fileItem.resourceUri.fsPath);
        await fs.promises.mkdir(dirPath, { recursive: true });
        await fs.promises.writeFile(fileItem.resourceUri.fsPath, result.content);
        successCount++;
      }
    } catch (error) {
      const errorMsg = String(error);
      log(`Failed to resurrect file ${fileName}: ${errorMsg}`, "error");
      errors.push(fileName);
    }
  }

  // Show results
  if (successCount > 0) {
    if (successCount === 1 && deletedItems.length === 1) {
      // Open the single resurrected file
      await vscode.commands.executeCommand("vscode.open", deletedItems[0].resourceUri);
    }
    await refreshPendingForFiles(provider, deletedItems.map(i => i.resourceUri.fsPath));
  }

  if (errors.length > 0) {
    showError(`Failed to resurrect file(s): ${errors.join(", ")}`);
  }
}
