import * as assert from "assert";

import { RepoScopeStore } from "../../fresh-files/repoScopeStore";
import { WorkspaceStateManager } from "../../extension/workspaceStateManager";
import { makeFakeContext } from "../helpers/fakeExtensionContext";
import { RepoInfo } from "../../fresh-files/dataCollector";
import { asNormalizedRepoPath } from "../../pathTypes";

const REPO_A = asNormalizedRepoPath("/repos/alpha");
const REPO_B = asNormalizedRepoPath("/repos/bravo");

/** Minimal RepoInfo: the fields passesScope reads. */
function repo(normalizedRepoPath: ReturnType<typeof asNormalizedRepoPath>): RepoInfo {
  return { normalizedRepoPath } as RepoInfo;
}

suite("RepoScopeStore", () => {
  suite("grouping overrides", () => {
    test("a repo without an override follows the view-wide mode", () => {
      WorkspaceStateManager.initialize(makeFakeContext());
      const store = new RepoScopeStore();
      store.load();
      store.setGroupingMode(REPO_A, "Author", "File Structure");

      assert.strictEqual(store.groupingModeFor(REPO_A, "File Structure"), "Author");
      assert.strictEqual(store.groupingModeFor(REPO_B, "Flat List"), "Flat List");
    });

    test("setting the view-wide mode on a repo drops its override", () => {
      WorkspaceStateManager.initialize(makeFakeContext());
      const store = new RepoScopeStore();
      store.load();
      store.setGroupingMode(REPO_A, "Author", "File Structure");
      store.setGroupingMode(REPO_A, "File Structure", "File Structure");

      assert.strictEqual(store.groupingModeFor(REPO_A, "Commit Hash"), "Commit Hash");
    });

    test("overrides persist, and clearGroupingModes removes them all", () => {
      WorkspaceStateManager.initialize(makeFakeContext());
      const store = new RepoScopeStore();
      store.load();
      store.setGroupingMode(REPO_A, "Moon Phase", "File Structure");

      const reloaded = new RepoScopeStore();
      reloaded.load();
      assert.strictEqual(reloaded.groupingModeFor(REPO_A, "File Structure"), "Moon Phase");

      reloaded.clearGroupingModes();
      const cleared = new RepoScopeStore();
      cleared.load();
      assert.strictEqual(cleared.groupingModeFor(REPO_A, "File Structure"), "File Structure");
    });

    test("an unrecognized persisted mode is ignored", () => {
      WorkspaceStateManager.initialize(makeFakeContext({ repoGroupingModes: { [REPO_A]: "Retrograde" } }));
      const store = new RepoScopeStore();
      store.load();
      assert.strictEqual(store.groupingModeFor(REPO_A, "Flat List"), "Flat List");
    });
  });

  suite("load + persistence", () => {
    test("load() round-trips seeded pathspecs and folder scopes", () => {
      WorkspaceStateManager.initialize(makeFakeContext({
        repoPathspecs: { [REPO_A]: "src/*.ts" },
        repoFolderScopes: { [REPO_B]: "/repos/bravo/pkg" },
      }));
      const store = new RepoScopeStore();
      store.load();

      assert.strictEqual(store.getPathspec(REPO_A), "src/*.ts");
      assert.strictEqual(store.getFolderScope(REPO_B), "/repos/bravo/pkg");
      assert.strictEqual(store.getPathspec(REPO_B), undefined);
    });

    test("setPathspec persists across a fresh load on the same context", () => {
      const ctx = makeFakeContext();
      WorkspaceStateManager.initialize(ctx);
      const store = new RepoScopeStore();
      store.load();

      store.setPathspec(REPO_A, "lib/**");
      assert.strictEqual(store.getPathspec(REPO_A), "lib/**");

      // A new store reading the same persisted context sees the value.
      const reloaded = new RepoScopeStore();
      reloaded.load();
      assert.strictEqual(reloaded.getPathspec(REPO_A), "lib/**");
    });

    test("setPathspec(undefined) clears and persists the removal", () => {
      WorkspaceStateManager.initialize(makeFakeContext({ repoPathspecs: { [REPO_A]: "src/*.ts" } }));
      const store = new RepoScopeStore();
      store.load();

      store.setPathspec(REPO_A, undefined);
      assert.strictEqual(store.getPathspec(REPO_A), undefined);

      const reloaded = new RepoScopeStore();
      reloaded.load();
      assert.strictEqual(reloaded.getPathspec(REPO_A), undefined);
    });

    test("setFolderScope persists and clears", () => {
      WorkspaceStateManager.initialize(makeFakeContext());
      const store = new RepoScopeStore();
      store.load();

      store.setFolderScope(REPO_A, "/repos/alpha/sub");
      assert.strictEqual(store.getFolderScope(REPO_A), "/repos/alpha/sub");
      assert.strictEqual(store.hasFolderScopes(), true);

      store.setFolderScope(REPO_A, undefined);
      assert.strictEqual(store.getFolderScope(REPO_A), undefined);
      assert.strictEqual(store.hasFolderScopes(), false);
    });

    test("pathspecs getter exposes the live map", () => {
      WorkspaceStateManager.initialize(makeFakeContext({ repoPathspecs: { [REPO_A]: "x", [REPO_B]: "y" } }));
      const store = new RepoScopeStore();
      store.load();
      assert.deepStrictEqual([...store.pathspecs.entries()].sort(), [[REPO_A, "x"], [REPO_B, "y"]]);
    });
  });

  suite("passesScope", () => {
    setup(() => {
      WorkspaceStateManager.initialize(makeFakeContext());
    });

    const repos = [repo(REPO_A), repo(REPO_B)];

    test("everything passes when no folder scope is set", () => {
      const store = new RepoScopeStore();
      store.load();
      assert.strictEqual(store.passesScope("/repos/alpha/anything.ts", repos), true);
    });

    test("file inside the scoped folder passes; sibling outside is rejected", () => {
      const store = new RepoScopeStore();
      store.load();
      store.setFolderScope(REPO_A, "/repos/alpha/src");

      assert.strictEqual(store.passesScope("/repos/alpha/src/deep/file.ts", repos), true);
      assert.strictEqual(store.passesScope("/repos/alpha/src", repos), true);        // the scope dir itself
      assert.strictEqual(store.passesScope("/repos/alpha/test/file.ts", repos), false);
    });

    test("scope on one repo does not constrain a different, unscoped repo", () => {
      const store = new RepoScopeStore();
      store.load();
      store.setFolderScope(REPO_A, "/repos/alpha/src");

      // REPO_B has no scope → its files always pass even while REPO_A is scoped.
      assert.strictEqual(store.passesScope("/repos/bravo/anywhere.ts", repos), true);
    });

    test("a submodule's files follow its own scope, not its parent's", () => {
      const sdk = asNormalizedRepoPath("/repos/alpha/vendor/sdk");
      const nested = [repo(REPO_A), { normalizedRepoPath: sdk, isSubmodule: true } as RepoInfo];
      const store = new RepoScopeStore();
      store.load();
      store.setFolderScope(REPO_A, "/repos/alpha/src");
      assert.strictEqual(store.passesScope("/repos/alpha/vendor/sdk/client.ts", nested), true);
      assert.strictEqual(store.passesScope("/repos/alpha/vendor/sdk", nested), false, "the parent's entry for it");

      store.setFolderScope(sdk, "/repos/alpha/vendor/sdk/lib");
      assert.strictEqual(store.passesScope("/repos/alpha/vendor/sdk/client.ts", nested), false);
    });

    test("a path not owned by any known repo passes", () => {
      const store = new RepoScopeStore();
      store.load();
      store.setFolderScope(REPO_A, "/repos/alpha/src");
      assert.strictEqual(store.passesScope("/elsewhere/file.ts", repos), true);
    });
  });
});
