import * as assert from "assert";
import { asNormalizedRepoPath } from "../../pathTypes";
import { RepoLoadErrors } from "../../fresh-files/repoLoadErrors";

suite("RepoLoadErrors", () => {
  const repo = asNormalizedRepoPath("/ws/repo");

  test("a failed git status shows on the repo until the next status succeeds", () => {
    const errors = new RepoLoadErrors();
    errors.set(repo, "pending", "fatal: index file corrupt");
    assert.strictEqual(errors.get(repo), "Pending changes didn't load: fatal: index file corrupt");
    errors.delete(repo, "pending");
    assert.strictEqual(errors.get(repo), undefined);
  });

  test("each stage clears only its own error", () => {
    const errors = new RepoLoadErrors();
    errors.set(repo, "pending", "status failed");
    errors.set(repo, "history", "Git error: log failed");
    errors.delete(repo, "history");
    assert.strictEqual(errors.get(repo), "Pending changes didn't load: status failed");
  });
});
