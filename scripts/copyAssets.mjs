// Copies build assets: `codicons` (the icon font the webviews load) or `fixtures` (test data the compiled tests read).
import { copyFileSync, cpSync, mkdirSync } from "node:fs";

const what = process.argv[2];
switch (what) {
  case "codicons":
    mkdirSync("media/codicons", { recursive: true });
    for (const file of ["codicon.css", "codicon.ttf"]) {
      copyFileSync(`node_modules/@vscode/codicons/dist/${file}`, `media/codicons/${file}`);
    }
    // The font is CC-BY-4.0, which asks for its licence to travel with it.
    copyFileSync("node_modules/@vscode/codicons/LICENSE", "media/codicons/LICENSE");
    break;
  case "fixtures":
    cpSync("src/test/fixtures", "out/test/fixtures", { recursive: true });
    break;
  default:
    console.error(`usage: node scripts/copyAssets.mjs codicons|fixtures (got ${what ?? "nothing"})`);
    process.exit(1);
}
