import * as assert from "assert";
import { suite, test } from "mocha";
import { commandCwd, isPlausibleCommandOutput, MediaEvent, mediaPathsInCommand, resolveTranscriptPath } from "../../agent-sessions/transcriptMedia";

suite("transcript media — paths in commands", () => {
  test("relative, absolute, quoted with spaces, $(pwd)", () => {
    const cmd = `node tools/png.mjs shots/red.png ff0000 && cp "shots/with space.png" C:\\out\\a.webp; convert "$(pwd)/x.svg" /tmp/y.gif`;
    assert.deepStrictEqual(mediaPathsInCommand(cmd).sort(), ["$(pwd)/x.svg", "/tmp/y.gif", "C:\\out\\a.webp", "shots/red.png", "shots/with space.png"].sort());
  });

  test("backslash-escaped spaces (POSIX shells) unescape; Windows separators stay", () => {
    assert.deepStrictEqual(mediaPathsInCommand("cp my\\ shot.png out/final\\ v2.png"), ["my shot.png", "out/final v2.png"]);
    assert.deepStrictEqual(mediaPathsInCommand("copy C:\\out\\shot.png ."), ["C:\\out\\shot.png"]);
  });

  test("globs and URLs are not files", () => {
    assert.deepStrictEqual(mediaPathsInCommand("ls shots/*.png; curl https://x.y/z.png -o a.png"), ["a.png"]);
  });

  test("non-media extensions are ignored", () => {
    assert.deepStrictEqual(mediaPathsInCommand("node tools/png.mjs out.txt"), []);
  });

  test("shell variables and quoted URLs are not files", () => {
    assert.deepStrictEqual(mediaPathsInCommand(`for i in 1 2; do cp a.png $i.png; done; cp x.png "$D/c-$s-light.png"; curl -o b.png "https://cdn.x/y.png"`).sort(), ["a.png", "b.png", "x.png"]);
  });
});

suite("transcript media — leading cd moves the command's directory", () => {
  const cwd = "D:\\lab\\repo";

  test("cd x && … and chained cds", () => {
    assert.strictEqual(commandCwd("cd static/brand && rsvg-convert front.svg", cwd), "D:\\lab\\repo\\static\\brand");
    assert.strictEqual(commandCwd(`cd "../other dir"; cd sub && ls`, cwd), "D:\\lab\\other dir\\sub");
    assert.strictEqual(commandCwd("cd /d/lab/repo && node x.mjs", cwd), "D:\\lab\\repo");
  });

  test("a cd it can't follow, or none, keeps the directory", () => {
    assert.strictEqual(commandCwd("cd $OUT && ls", cwd), cwd);
    assert.strictEqual(commandCwd("ls && cd x", cwd), cwd);
  });
});

suite("transcript media — resolving against the session cwd", () => {
  const win = "D:\\lab\\repo";

  test("relative and ../ on Windows", () => {
    assert.strictEqual(resolveTranscriptPath("shots/red.png", win), "D:\\lab\\repo\\shots\\red.png");
    assert.strictEqual(resolveTranscriptPath("../wt/shots/a.png", win), "D:\\lab\\wt\\shots\\a.png");
  });

  test("Git Bash /d/… and $(pwd)/ on Windows", () => {
    assert.strictEqual(resolveTranscriptPath("/d/lab/x.png", win), "D:\\lab\\x.png");
    assert.strictEqual(resolveTranscriptPath("$(pwd)/shots/red.png", win), "D:\\lab\\repo\\shots\\red.png");
  });

  test("absolute Windows path with forward slashes is normalised", () => {
    assert.strictEqual(resolveTranscriptPath("D:/lab/repo/a.png", win), "D:\\lab\\repo\\a.png");
  });

  test("POSIX cwd", () => {
    assert.strictEqual(resolveTranscriptPath("./a/b.png", "/home/u/repo/"), "/home/u/repo/a/b.png");
    assert.strictEqual(resolveTranscriptPath("/tmp/b.png", "/home/u/repo"), "/tmp/b.png");
  });

  test("no cwd leaves the path as written", () => {
    assert.strictEqual(resolveTranscriptPath("a.png", undefined), "a.png");
  });
});

suite("transcript media — command paths need a matching mtime", () => {
  const event: MediaEvent = { id: "t", kind: "image", action: "write", source: "command", tool: "Bash", timestamp: "2026-01-01T10:00:00Z", doneAt: "2026-01-01T10:00:05Z" };
  const at = (iso: string) => Date.parse(iso);

  test("touched during the command: kept", () => {
    assert.ok(isPlausibleCommandOutput(event, at("2026-01-01T10:00:03Z")));
  });

  test("older than the command (an input, or `ls`): dropped", () => {
    assert.ok(!isPlausibleCommandOutput(event, at("2026-01-01T09:00:00Z")));
  });

  test("missing file: dropped", () => {
    assert.ok(!isPlausibleCommandOutput(event, undefined));
  });

  test("file tools are never second-guessed", () => {
    assert.ok(isPlausibleCommandOutput({ ...event, source: "file-tool" }, undefined));
  });
});
