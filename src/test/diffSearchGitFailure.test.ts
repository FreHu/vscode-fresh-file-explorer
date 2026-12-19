import * as assert from "assert";
import { execFileSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { searchHistoricalDiffs, searchPendingDiffs } from "../diff-search/diffSearchParser";

suite("Diff search: a failed git call is the repo's error, not 'no matches'", () => {
  let dir = "";

  suiteSetup(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "ffe-diffsearch-"));
  });

  suiteTeardown(() => fs.rmSync(dir, { recursive: true, force: true }));

  test("searching a folder git doesn't recognise rejects", async () => {
    const plain = path.join(dir, "plain");
    fs.mkdirSync(plain);
    await assert.rejects(searchPendingDiffs(plain, "needle", false, false, "", ""), /not a git repository/i);
    await assert.rejects(searchHistoricalDiffs(plain, "needle", false, false, "", "", 30, false), /not a git repository/i);
  });

  test("a repo with no commits yet has no history, and its untracked files still match", async () => {
    const unborn = path.join(dir, "unborn");
    fs.mkdirSync(unborn);
    execFileSync("git", ["init", "-q"], { cwd: unborn });
    fs.writeFileSync(path.join(unborn, "notes.txt"), "a needle here\n");
    assert.deepStrictEqual(await searchHistoricalDiffs(unborn, "needle", false, false, "", "", 30, false), []);
    const pending = await searchPendingDiffs(unborn, "needle", false, false, "", "");
    assert.ok(pending.some(m => m.filePath.endsWith("notes.txt")), `found ${pending.map(m => m.filePath).join(", ")}`);
  });
});
