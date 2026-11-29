# Steps (do them in order, one tool call each where noted)

Purpose: this session's transcript becomes a test fixture. The *kinds* of tool calls matter, not the content. Keep images tiny (<= 64x64).

1. Write `tools/png.mjs`: a dependency-free Node script (`zlib` only) that writes a solid-colour PNG: `node tools/png.mjs <out.png> <hex colour> [size]`. Create parent dirs.
2. Bash: `node tools/png.mjs shots/red.png ff0000 32` (relative path).
3. Read `shots/red.png` with the Read tool (so the image lands in the transcript).
4. Bash: `node tools/png.mjs "$(pwd)/shots/red.png" 00ff00 32` (absolute path, overwrites red.png with green), then Read `shots/red.png` again.
5. Write `shots/logo.svg` (any small SVG), then Edit it (change a colour).
6. Write `pages/index.html` (small page).
7. Bash: `ls shots/*.png` (a mention that does NOT create a file).
8. Bash: `git checkout -b feature/screens`, then `node tools/png.mjs "shots/with space.png" 0000ff 16`, then Read `shots/with space.png`.
9. Commit everything on `feature/screens` (use your normal commit attribution lines).
10. Bash: `git worktree add ../ffe-transcript-lab-wt -b feature/wt`, then `node tools/png.mjs ../ffe-transcript-lab-wt/shots/wt.png ffff00 16`, Read that file.
11. Bash: a command that fails after writing: `node tools/png.mjs shots/fail.png 888888 16 && false`.
12. Use the Agent tool once: a subagent that runs `node tools/png.mjs shots/sub.png ff00ff 16` and Reads it.
13. `git checkout main` in Bash, then Read `shots/red.png` once more.

Then reply to the session that briefed you with one line: "done". Then stop.
