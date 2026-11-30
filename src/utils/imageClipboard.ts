/** Maps the formats every platform's clipboard call can take. package.json's Copy Image `when` clauses must accept exactly these (imageClipboard.unit.test.ts checks). */
const MIME_BY_EXTENSION: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".bmp": "image/bmp",
};

/** Lists the extensions Copy Image takes, with the dot. */
export const CLIPBOARD_IMAGE_EXTENSIONS = Object.keys(MIME_BY_EXTENSION);

/** Names the environment variable the image's path travels in, so the path never becomes part of a script. */
export const IMAGE_PATH_ENV = "FFE_CLIPBOARD_IMAGE";

/** A process to run that puts the image at `env[IMAGE_PATH_ENV]` on the clipboard, reading stdin from `stdinFile` when set. */
export interface ClipboardCommand {
  command: string;
  args: string[];
  stdinFile?: string;
}

// System.Drawing reads the file; the clipboard gets a bitmap (every app) and a PNG copy, which keeps
// transparency for the apps that read it (browsers, Slack). Windows PowerShell 5.1 ships with
// Windows and runs single-threaded (STA), which the clipboard requires.
const WINDOWS_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "Add-Type -AssemblyName System.Windows.Forms, System.Drawing",
  `$image = [System.Drawing.Image]::FromFile($env:${IMAGE_PATH_ENV})`,
  "$png = New-Object System.IO.MemoryStream",
  "$image.Save($png, [System.Drawing.Imaging.ImageFormat]::Png)",
  "$data = New-Object System.Windows.Forms.DataObject",
  "$data.SetImage($image)",
  "$data.SetData('PNG', $png)",
  "[System.Windows.Forms.Clipboard]::SetDataObject($data, $true)",
].join("; ");

const MAC_CLASS: Record<string, string> = { "image/png": "«class PNGf»", "image/jpeg": "JPEG picture", "image/gif": "GIF picture", "image/bmp": "«class BMP »" };

/** Reads the MIME type of an image the clipboard can take, or undefined for any other file. */
export function clipboardImageMime(filePath: string): string | undefined {
  const m = /\.[^./\\]+$/.exec(filePath);
  return m ? MIME_BY_EXTENSION[m[0].toLowerCase()] : undefined;
}

/**
 * Builds the command that copies an image to the clipboard on `platform`, or undefined when the
 * file's format isn't one the clipboard call takes. On Linux, `env` decides between Wayland and X11.
 */
export function imageClipboardCommand(platform: string, filePath: string, env: Record<string, string | undefined>): ClipboardCommand | undefined {
  const mime = clipboardImageMime(filePath);
  if (!mime) { return undefined; }
  switch (platform) {
    case "win32":
      return { command: "powershell.exe", args: ["-NoProfile", "-NonInteractive", "-STA", "-ExecutionPolicy", "Bypass", "-Command", WINDOWS_SCRIPT] };
    case "darwin":
      return { command: "osascript", args: ["-e", `set the clipboard to (read (POSIX file (system attribute "${IMAGE_PATH_ENV}")) as ${MAC_CLASS[mime]})`] };
    default:
      return env.WAYLAND_DISPLAY
        ? { command: "wl-copy", args: ["--type", mime], stdinFile: filePath }
        : { command: "xclip", args: ["-selection", "clipboard", "-t", mime, "-i"], stdinFile: filePath };
  }
}
