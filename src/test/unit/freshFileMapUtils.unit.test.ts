import * as assert from "assert";
// Type-only import so this pure unit test never pulls in pathTypes.ts's
// runtime module — asAbsolutePath() there calls normalizePath() from
// utils.ts, which imports vscode and isn't available outside the extension host.
import type { AbsolutePath } from "../../pathTypes";
import type { WorkspaceFolderInfo } from "../../types";
import {
  fileInTargetRepo,
  fileMapExcludingRepos,
  buildTargetWorkspaceFolders,
  computeHistoricalLoadPlan,
  scopeFilesByRepo,
  mergePendingFiles,
} from "../../fresh-files/freshFileMapUtils";

const abs = (p: string): AbsolutePath => p as AbsolutePath;

suite("fileInTargetRepo", () => {
  const sdk = "/work/proj/vendor/sdk";

  test("a submodule's own path belongs to its parent, its files to the submodule", () => {
    const nested = new Set([sdk]);
    assert.strictEqual(fileInTargetRepo(sdk, [sdk], nested), false);
    assert.strictEqual(fileInTargetRepo(sdk, ["/work/proj"], nested), true);
    assert.strictEqual(fileInTargetRepo(sdk + "/client.ts", [sdk], nested), true);
    assert.strictEqual(fileInTargetRepo(sdk + "/client.ts", ["/work/proj"], nested), false);
  });

  test("matches a file nested under a target repo", () => {
    assert.strictEqual(fileInTargetRepo("/work/proj/src/a.ts", ["/work/proj"], new Set()), true);
  });

  test("does not match a sibling repo whose name is a prefix", () => {
    assert.strictEqual(fileInTargetRepo("/work/proj2/a.ts", ["/work/proj"], new Set()), false);
  });

  test("no match when no target repo contains the path", () => {
    assert.strictEqual(fileInTargetRepo("/work/other/a.ts", ["/work/proj"], new Set()), false);
  });
});

suite("fileMapExcludingRepos", () => {
  test("drops entries under the target repos, keeps the rest", () => {
    const map = new Map<AbsolutePath, number>([
      [abs("/work/proj/a.ts"), 1],
      [abs("/work/other/b.ts"), 2],
    ]);
    const result = fileMapExcludingRepos(map, ["/work/proj"], new Set());
    assert.deepStrictEqual([...result.keys()], [abs("/work/other/b.ts")]);
  });

  test("empty targetRepoPaths keeps everything", () => {
    const map = new Map<AbsolutePath, number>([[abs("/work/proj/a.ts"), 1]]);
    const result = fileMapExcludingRepos(map, [], new Set());
    assert.strictEqual(result.size, 1);
  });
});

suite("buildTargetWorkspaceFolders", () => {
  test("keeps only the repos present in targetRepoPaths", () => {
    const folders: WorkspaceFolderInfo[] = [
      { path: abs("/work/mono"), name: "mono", gitRepos: ["packages/api", "packages/web"] },
    ];
    const result = buildTargetWorkspaceFolders(folders, ["/work/mono/packages/api"]);
    assert.deepStrictEqual(result, [
      { path: abs("/work/mono"), name: "mono", gitRepos: ["packages/api"] },
    ]);
  });

  test("drops a folder entirely when none of its repos are targeted", () => {
    const folders: WorkspaceFolderInfo[] = [
      { path: abs("/work/proj"), name: "proj", gitRepos: [""] },
    ];
    const result = buildTargetWorkspaceFolders(folders, ["/work/other"]);
    assert.deepStrictEqual(result, []);
  });

  test("root repo (empty gitRepos entry) resolves to the folder path itself", () => {
    const folders: WorkspaceFolderInfo[] = [
      { path: abs("/work/proj"), name: "proj", gitRepos: [""] },
    ];
    const result = buildTargetWorkspaceFolders(folders, ["/work/proj"]);
    assert.strictEqual(result.length, 1);
  });
});

suite("computeHistoricalLoadPlan", () => {
  test("pending-only mode needs no thresholds", () => {
    const plan = computeHistoricalLoadPlan([{ days: 7 }, { days: 30 }], 0, true, true);
    assert.deepStrictEqual(plan.thresholds, []);
  });

  test("incremental loading off collapses thresholds to just the selected window", () => {
    const plan = computeHistoricalLoadPlan([{ days: 7 }, { days: 30 }], 30, false, false);
    assert.deepStrictEqual(plan.thresholds, [30]);
  });

  test("incremental loading on thresholds at or below the selected window", () => {
    const plan = computeHistoricalLoadPlan([{ days: 7 }, { days: 14 }, { days: 30 }], 14, false, true);
    assert.deepStrictEqual(plan.thresholds, [7, 14]);
  });

  test("maxDays is the widest configured window", () => {
    const plan = computeHistoricalLoadPlan([{ days: 7 }, { days: 30 }], 7, false, true);
    assert.strictEqual(plan.maxDays, 30);
  });

  test("no configured historical windows falls back to histDays for maxDays", () => {
    const plan = computeHistoricalLoadPlan([], 14, false, true);
    assert.strictEqual(plan.maxDays, 14);
  });
});

suite("scopeFilesByRepo", () => {
  test("no scope returns the same map reference", () => {
    const map = new Map<AbsolutePath, number>([[abs("/work/proj/a.ts"), 1]]);
    assert.strictEqual(scopeFilesByRepo(map), map);
  });

  test("scopes to files under the given repo path", () => {
    const map = new Map<AbsolutePath, number>([
      [abs("/work/proj/a.ts"), 1],
      [abs("/work/other/b.ts"), 2],
    ]);
    const result = scopeFilesByRepo(map, "/work/proj");
    assert.deepStrictEqual([...result.keys()], [abs("/work/proj/a.ts")]);
  });

  test("does not match a sibling repo whose name is a prefix", () => {
    const map = new Map<AbsolutePath, number>([[abs("/work/proj2/a.ts"), 1]]);
    const result = scopeFilesByRepo(map, "/work/proj");
    assert.strictEqual(result.size, 0);
  });

  test("leaves out the repo's own path: that entry is its parent's 'submodule changed' record", () => {
    const map = new Map<AbsolutePath, number>([[abs("/work/proj"), 1]]);
    const result = scopeFilesByRepo(map, "/work/proj");
    assert.strictEqual(result.size, 0);
  });

  test("a submodule's files go to the submodule, its own path to the parent", () => {
    const map = new Map<AbsolutePath, number>([
      [abs("/work/proj/a.ts"), 1],
      [abs("/work/proj/vendor/sdk"), 2],
      [abs("/work/proj/vendor/sdk/client.ts"), 3],
      [abs("/work/proj/vendor/sdk/vendor/data"), 4],
      [abs("/work/proj/vendor/sdk/vendor/data/rates.json"), 5],
    ]);
    const nested = new Set(["/work/proj/vendor/sdk", "/work/proj/vendor/sdk/vendor/data"]);
    assert.deepStrictEqual([...scopeFilesByRepo(map, "/work/proj", nested).keys()],
      [abs("/work/proj/a.ts"), abs("/work/proj/vendor/sdk")]);
    assert.deepStrictEqual([...scopeFilesByRepo(map, "/work/proj/vendor/sdk", nested).keys()],
      [abs("/work/proj/vendor/sdk/client.ts"), abs("/work/proj/vendor/sdk/vendor/data")]);
    assert.deepStrictEqual([...scopeFilesByRepo(map, "/work/proj/vendor/sdk/vendor/data", nested).keys()],
      [abs("/work/proj/vendor/sdk/vendor/data/rates.json")]);
  });
});

suite("mergePendingFiles", () => {
  const maps = (entries: [string, number][]) =>
    new Map<AbsolutePath, number>(entries.map(([p, v]) => [abs(p), v]));

  test("untargeted: historical baseline restores reverted files, pending overrides", () => {
    const result = mergePendingFiles({
      historicalFiles: maps([["/ws/a.ts", 1], ["/ws/b.ts", 1]]),
      currentFiles: maps([["/ws/a.ts", 9], ["/ws/stale-pending.ts", 9]]),
      pendingFiles: maps([["/ws/a.ts", 2]]),
      removedPaths: [],
      nestedRepoRoots: new Set(),
    });
    // Reverted pending (stale-pending.ts) disappears, b.ts restored from baseline,
    // a.ts takes the fresh pending value.
    assert.deepStrictEqual(result, maps([["/ws/a.ts", 2], ["/ws/b.ts", 1]]));
  });

  test("untargeted: removed rename sources are dropped even if historical", () => {
    const result = mergePendingFiles({
      historicalFiles: maps([["/ws/old.ts", 1]]),
      currentFiles: maps([]),
      pendingFiles: maps([["/ws/new.ts", 2]]),
      removedPaths: [abs("/ws/old.ts")],
      nestedRepoRoots: new Set(),
    });
    assert.deepStrictEqual(result, maps([["/ws/new.ts", 2]]));
  });

  test("targeted: target repos reset to baseline, others keep current state", () => {
    const result = mergePendingFiles({
      historicalFiles: maps([["/ws/tgt/a.ts", 1], ["/ws/other/hist.ts", 1]]),
      currentFiles: maps([["/ws/tgt/stale.ts", 9], ["/ws/other/cur.ts", 5]]),
      pendingFiles: maps([["/ws/tgt/a.ts", 2]]),
      removedPaths: [],
      nestedRepoRoots: new Set(),
      targetRepoPaths: ["/ws/tgt"],
    });
    // Target repo: baseline + fresh pending, stale pending gone.
    // Non-target repo: current entry kept, its historical baseline NOT re-applied.
    assert.deepStrictEqual(result, maps([["/ws/tgt/a.ts", 2], ["/ws/other/cur.ts", 5]]));
  });

  test("a repo whose git status failed keeps its current entries instead of losing its pending files", () => {
    const result = mergePendingFiles({
      historicalFiles: maps([["/ws/ok/a.ts", 1], ["/ws/broken/b.ts", 1]]),
      currentFiles: maps([["/ws/ok/stale.ts", 9], ["/ws/broken/b.ts", 7], ["/ws/broken/pending.ts", 7]]),
      pendingFiles: maps([]),
      removedPaths: [],
      nestedRepoRoots: new Set(),
      failedRepoPaths: ["/ws/broken"],
    });
    assert.deepStrictEqual(result, maps([["/ws/ok/a.ts", 1], ["/ws/broken/b.ts", 7], ["/ws/broken/pending.ts", 7]]));
  });

  test("targeted: a parent and its submodule each keep the other's pending entries", () => {
    const parentOwned: [string, number][] = [["/ws/a.ts", 5], ["/ws/vendor/sdk", 5]];
    const submoduleOwned: [string, number][] = [["/ws/vendor/sdk/client.ts", 5]];
    const refreshOnly = (repo: string, pending: [string, number][]) => mergePendingFiles({
      historicalFiles: maps([]),
      currentFiles: maps([...parentOwned, ...submoduleOwned]),
      pendingFiles: maps(pending),
      removedPaths: [],
      targetRepoPaths: [repo],
      nestedRepoRoots: new Set(["/ws/vendor/sdk"]),
    });
    assert.deepStrictEqual(refreshOnly("/ws", parentOwned), maps([...submoduleOwned, ...parentOwned]));
    assert.deepStrictEqual(refreshOnly("/ws/vendor/sdk", submoduleOwned), maps([...parentOwned, ...submoduleOwned]));
  });

  test("targeted: removal applies after the merge", () => {
    const result = mergePendingFiles({
      historicalFiles: maps([["/ws/tgt/old.ts", 1]]),
      currentFiles: maps([]),
      pendingFiles: maps([]),
      removedPaths: [abs("/ws/tgt/old.ts")],
      nestedRepoRoots: new Set(),
      targetRepoPaths: ["/ws/tgt"],
    });
    assert.strictEqual(result.size, 0);
  });
});
