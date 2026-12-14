import * as assert from "assert";
import { suite, test } from "mocha";
import { IMAGE_PATH_ENV, imageClipboardCommand } from "../../utils/imageClipboard";

suite("imageClipboard", () => {
  const file = "C:\\shots\\it's \"a\" $(shot).png";

  test("Windows runs Windows PowerShell single-threaded, with the path only in the environment", () => {
    const cmd = imageClipboardCommand("win32", file, {})!;
    assert.strictEqual(cmd.command, "powershell.exe");
    assert.ok(cmd.args.includes("-STA"));
    assert.ok(cmd.args.at(-1)!.includes(`$env:${IMAGE_PATH_ENV}`));
    assert.ok(!cmd.args.some((a) => a.includes("shots")), "the path must not be part of the script");
  });

  test("macOS reads the file as the picture class for its format", () => {
    assert.match(imageClipboardCommand("darwin", "/tmp/a.png", {})!.args[1], /«class PNGf»/);
    assert.match(imageClipboardCommand("darwin", "/tmp/a.JPG", {})!.args[1], /JPEG picture/);
    assert.ok(!imageClipboardCommand("darwin", file, {})!.args[1].includes("shots"));
  });

  test("Linux pipes the file to wl-copy on Wayland, xclip otherwise", () => {
    assert.deepStrictEqual(imageClipboardCommand("linux", "/tmp/a.gif", { WAYLAND_DISPLAY: "wayland-0" }),
      { command: "wl-copy", args: ["--type", "image/gif"], stdinFile: "/tmp/a.gif" });
    assert.deepStrictEqual(imageClipboardCommand("linux", "/tmp/a.gif", {}),
      { command: "xclip", args: ["-selection", "clipboard", "-t", "image/gif", "-i"], stdinFile: "/tmp/a.gif" });
  });

  test("formats the clipboard calls don't take have no command", () => {
    for (const f of ["a.svg", "a.webp", "a.txt", "noext"]) {
      assert.strictEqual(imageClipboardCommand("win32", f, {}), undefined, f);
    }
  });
});
