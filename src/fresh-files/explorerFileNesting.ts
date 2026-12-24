import * as vscode from "vscode";
import { ConfigService } from "../config/configService";
import { FileNesting } from "./fileNesting";

/** Nests files as the user's Explorer does. Fresh Files and Branch Compare share it; extension.ts invalidates it. */
export const explorerFileNesting = new FileNesting(
  () => ConfigService.getRespectFileNesting(),
  folderPath => ConfigService.getExplorerFileNesting(folderPath === undefined ? undefined : vscode.Uri.file(folderPath)),
  process.platform === "win32" || process.platform === "darwin",
);
