import * as fs from "fs";
import * as path from "path";
import { manifestDir } from "../manifest";

/**
 * Lists every file under `dir` (relative to the repo root) as a repo-relative
 * path with forward slashes, skipping folders named in `skipDirs`.
 */
export function listRepoFiles(dir: string, skipDirs: readonly string[] = []): string[] {
  const root = manifestDir();
  const files: string[] = [];
  const walk = (rel: string): void => {
    for (const entry of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const child = `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!skipDirs.includes(entry.name)) { walk(child); }
      } else {
        files.push(child);
      }
    }
  };
  walk(dir);
  return files;
}
