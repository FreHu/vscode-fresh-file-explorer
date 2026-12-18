import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import { getCommitMessages } from "../../git/gitCommitQueries";
import { createTempRepo, type TempGitRepo } from "../helpers/tempGitRepo";

suite("getCommitMessages", () => {
  let repo: TempGitRepo;
  let first: string;
  let second: string;

  suiteSetup(() => {
    repo = createTempRepo("ffe-messages-");
    fs.writeFileSync(path.join(repo.dir, "a.txt"), "1\n");
    repo.git("add", ".");
    repo.git("commit", "-q", "-m", "Subject only");
    first = repo.git("rev-parse", "HEAD").trim();
    fs.writeFileSync(path.join(repo.dir, "a.txt"), "2\n");
    repo.git("commit", "-q", "-am", "Fix the cart\n\nThe total ignored coupons.\n\nCo-authored-by: Ada <ada@example.com>");
    second = repo.git("rev-parse", "HEAD").trim();
  });

  suiteTeardown(() => repo.dispose());

  test("reads each commit's whole message, body and trailers included", async () => {
    const messages = await getCommitMessages(repo.dir, [first, second]);
    assert.strictEqual(messages.get(first), "Subject only");
    assert.strictEqual(messages.get(second), "Fix the cart\n\nThe total ignored coupons.\n\nCo-authored-by: Ada <ada@example.com>");
  });

  test("answers a short hash under the short hash", async () => {
    const messages = await getCommitMessages(repo.dir, [second.slice(0, 8)]);
    assert.strictEqual(messages.get(second.slice(0, 8))?.split("\n")[0], "Fix the cart");
  });

  test("drops anything that isn't a hash instead of passing it to git", async () => {
    const messages = await getCommitMessages(repo.dir, ["--output=x", first]);
    assert.deepStrictEqual([...messages.keys()], [first]);
    assert.ok(!fs.existsSync(path.join(repo.dir, "x")));
  });
});
