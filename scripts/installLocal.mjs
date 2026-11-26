// Packs the extension with the vsce version .github/workflows/release.yml pins (keep them equal) and installs the .vsix
// into this machine's VS Code, over any copy already there.
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const outDir = join(root, ".scratch", "claude");
const vsix = join(outDir, "fresh-file-explorer-dev.vsix");

function run(commandLine) {
  // Runs through a shell because `npx` and `code` are .cmd files on Windows. One string, because
  // Node deprecates passing an args array together with `shell`.
  const done = spawnSync(commandLine, { cwd: root, stdio: "inherit", shell: true });
  if (done.status !== 0) {
    process.exit(done.status ?? 1);
  }
}

mkdirSync(outDir, { recursive: true });
run(`npx --yes @vscode/vsce@4.1.0 package --out "${vsix}"`);
run(`code --install-extension "${vsix}" --force`);
console.log(`Installed ${vsix}. Run "Developer: Reload Window" in open VS Code windows to use it.`);
