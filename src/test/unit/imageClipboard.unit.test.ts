import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import { suite, test } from "mocha";
import { CLIPBOARD_IMAGE_EXTENSIONS, IMAGE_PATH_ENV, imageClipboardCommand } from "../../utils/imageClipboard";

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

  test("package.json shows Copy Image for exactly the formats it takes", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "..", "package.json"), "utf8"));
    // Tree-row menus see only `view` and `viewItem`: those entries rely on a context value the row sets
    // from clipboardImageMime. Every other entry has to check the extension itself.
    const whens: string[] = Object.values(pkg.contributes.menus as Record<string, { command: string; when?: string }[]>)
      .flat().filter((e) => e.command === "freshFileExplorer.copyImage").map((e) => e.when ?? "")
      .filter((when) => !when.includes("viewItem"));
    assert.ok(whens.length >= 3);
    for (const when of whens) {
      const m = /resourceExtname =~ \/(.+)\/i/.exec(when);
      assert.ok(m, `no extension check in: ${when}`);
      const re = new RegExp(m[1], "i");
      for (const ext of CLIPBOARD_IMAGE_EXTENSIONS) { assert.ok(re.test(ext), `${ext} not shown by: ${when}`); }
      for (const ext of [".svg", ".webp", ".tiff", ".pngx"]) { assert.ok(!re.test(ext), `${ext} shown by: ${when}`); }
    }
  });
});
