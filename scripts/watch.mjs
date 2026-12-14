// Runs the three watch scripts F5's build task needs, in one terminal: watch:ext (tsc, whose output
// the task's $tsc-watch matcher reads), watch:bundle and watch:webview. Stops all of them when one
// exits or the task is stopped.
import { spawn } from "node:child_process";

const SCRIPTS = ["watch:ext", "watch:bundle", "watch:webview"];

// One command string through a shell: npm is npm.cmd on Windows, and the strings are fixed.
const children = SCRIPTS.map(script =>
  spawn(`npm run --silent ${script}`, { stdio: "inherit", shell: true }));

let stopping = false;
function stopAll(code) {
  if (stopping) { return; }
  stopping = true;
  for (const child of children) { child.kill(); }
  process.exitCode = code;
}

for (const child of children) {
  child.on("exit", code => stopAll(code ?? 1));
}
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => stopAll(0));
}
