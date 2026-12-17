import * as vscode from "vscode";
import * as path from "path";

import { FreshFileItem } from "../fresh-files/freshFileTreeItems";
import { FreshFileProvider } from "../fresh-files/freshFileProvider";
import { execGitWithArgs } from "../git/gitOperations";
import { asAbsolutePath } from "../pathTypes";
import { findRepoForFile } from "../utils/pathUtils";
import { normalizePath } from "../utils";
import { findWorkspaceFolderForPath } from "../utils/pathUtils";
import { log, showWarning } from "../extension/logger";
import { buildRemoteFileUrl, normalizeRemoteUrl } from "../git/remoteUrl";

/**
 * Resolve the (possibly mixed) command arguments to a list of {uri, isDirectory}
 * targets. Handles three call sites:
 *  - FFE tree: (FreshFileItem, FreshFileItem[])
 *  - Regular file explorer context menu: (Uri, Uri[])
 *  - Command palette: (undefined, undefined) → returns []
 */
async function resolveTargets(
  arg: FreshFileItem | vscode.Uri | undefined,
  rest: FreshFileItem[] | vscode.Uri[] | undefined,
): Promise<{ uri: vscode.Uri; isDirectory: boolean }[]> {
  if (arg instanceof vscode.Uri) {
    const uris: vscode.Uri[] =
      Array.isArray(rest) && rest.length > 0 && rest[0] instanceof vscode.Uri
        ? (rest as vscode.Uri[])
        : [arg];
    return Promise.all(
      uris.map(async u => {
        let isDirectory = false;
        try {
          const stat = await vscode.workspace.fs.stat(u);
          isDirectory = (stat.type & vscode.FileType.Directory) !== 0;
        } catch {
          // Treat unreadable as a regular file; downstream git lookups will surface real errors.
        }
        return { uri: u, isDirectory };
      }),
    );
  }

  const items =
    Array.isArray(rest) && rest.length > 0 && !(rest[0] instanceof vscode.Uri)
      ? (rest as FreshFileItem[])
      : arg
        ? [arg as FreshFileItem]
        : [];
  return items
    .filter(i => i?.resourceUri)
    .map(i => ({ uri: i.resourceUri, isDirectory: i.isDirectory }));
}

export async function handleCopyRemoteUrl(
  arg: FreshFileItem | vscode.Uri | undefined,
  rest: FreshFileItem[] | vscode.Uri[] | undefined,
  freshFileProvider: FreshFileProvider,
): Promise<void> {
  const fileItems = await resolveTargets(arg, rest);
  if (fileItems.length === 0) {
    return;
  }

  const urls: string[] = [];
  const failed: string[] = [];

  for (const fileItem of fileItems) {
    const filePath = asAbsolutePath(normalizePath(fileItem.uri.fsPath));
    const folder = findWorkspaceFolderForPath(filePath, freshFileProvider.workspaceFolders);
    if (!folder) {
      log(`Copy Remote URL: could not find workspace folder for ${filePath}`, "warn");
      failed.push(path.basename(filePath));
      continue;
    }

    const relativePath = normalizePath(path.relative(folder.path, filePath));
    const repoLocation = findRepoForFile(folder, relativePath);
    if (!repoLocation) {
      log(`Copy Remote URL: could not find repo for ${filePath}`, "warn");
      failed.push(path.basename(filePath));
      continue;
    }

    const repoRoot = repoLocation.repoFullPath;

    try {
      // Fetch remote URL and branch in parallel
      const [rawRemote, rawBranch] = await Promise.all([
        execGitWithArgs(["remote", "get-url", "origin"], repoRoot, { timeout: 5000 }),
        execGitWithArgs(["rev-parse", "--abbrev-ref", "HEAD"], repoRoot, { timeout: 5000 }),
      ]);

      const normalizedRemote = normalizeRemoteUrl(rawRemote);
      const branch = rawBranch.trim();
      const fileUrl = buildRemoteFileUrl(
        normalizedRemote,
        branch,
        repoLocation.filePathInRepo,
        fileItem.isDirectory,
      );

      if (fileUrl) {
        urls.push(fileUrl);
      } else {
        log(`Copy Remote URL: unrecognised host for ${normalizedRemote}`, "warn");
        failed.push(path.basename(filePath));
      }
    } catch (err) {
      log(`Copy Remote URL: git error for ${filePath}: ${err}`, "warn");
      failed.push(path.basename(filePath));
    }
  }

  if (urls.length > 0) {
    await vscode.env.clipboard.writeText(urls.join("\n"));
  }

  if (failed.length > 0) {
    showWarning(
      `Copy Remote URL: could not resolve URL for: ${failed.join(", ")}`,
    );
  }
}
