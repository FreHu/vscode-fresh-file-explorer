import * as assert from "assert";
import { asAbsolutePath } from "../../pathTypes";
import { WorkspaceFolderInfo } from "../../types";
import { findRepoForFolderPath, listWorkspaceRepos } from "../../utils/workspaceRepos";

// The root repo comes first, as discovery lists it: a first-match lookup would pick it for everything.
const folders: WorkspaceFolderInfo[] = [
  { path: asAbsolutePath("/work/mono"), name: "mono", gitRepos: ["", "packages/sub"] },
];

suite("listWorkspaceRepos", () => {
  test("names a root repo after its folder and a nested one after its directory", () => {
    const repos = listWorkspaceRepos(folders);
    assert.deepStrictEqual(repos.map(r => [r.name, r.repoFullPath, r.repoRel]), [
      ["mono", "/work/mono", ""],
      ["sub", "/work/mono/packages/sub", "packages/sub"],
    ]);
  });
});

suite("findRepoForFolderPath", () => {
  const find = (p: string) => findRepoForFolderPath(folders, p)?.normalizedPath;

  test("a folder inside a nested repo belongs to the nested repo", () => {
    assert.strictEqual(find("/work/mono/packages/sub/src"), "/work/mono/packages/sub");
  });

  test("a nested repo's own root belongs to the nested repo", () => {
    assert.strictEqual(find("/work/mono/packages/sub"), "/work/mono/packages/sub");
  });

  test("a sibling folder belongs to the root repo", () => {
    assert.strictEqual(find("/work/mono/packages/subway"), "/work/mono");
  });

  test("a folder outside every repo has none", () => {
    assert.strictEqual(find("/work/other"), undefined);
  });
});
