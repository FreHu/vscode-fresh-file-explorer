import * as assert from "assert";
import { FileNesting, FileNestingSettings } from "../../fresh-files/fileNesting";

/** Nests `files` of `/repo/src` and lists each row as "parent > child, child". */
function nest(files: string[], patterns: Record<string, unknown>, opts: { ignoreCase?: boolean; enabled?: boolean; dir?: string } = {}): string[] {
  const nesting = new FileNesting(() => true, () => ({ enabled: opts.enabled ?? true, patterns }), opts.ignoreCase ?? false);
  return nesting.nest(files, f => f, opts.dir ?? "/repo/src", [{ path: "/repo" }])
    .map(({ file, nested }) => (nested.length ? `${file} > ${nested.join(", ")}` : file));
}

suite("file nesting", () => {
  test("${capture} nests a spec, and a spec without its file stays a row", () => {
    assert.deepStrictEqual(
      nest(["a.spec.ts", "a.ts", "b.spec.ts"], { "*.ts": "${capture}.spec.ts" }),
      ["a.ts > a.spec.ts", "b.spec.ts"],
    );
  });

  test("a child pattern's own * matches any text between its ends", () => {
    assert.deepStrictEqual(
      nest(["run.ts", "run.ban.test.ts", "run.new.test.ts", "runner.x.test.ts"], { "*.ts": "${capture}.*.test.ts" }),
      ["run.ts > run.ban.test.ts, run.new.test.ts", "runner.x.test.ts"],
    );
  });

  test("a parent without * matches that name only", () => {
    assert.deepStrictEqual(
      nest(["package.json", "yarn.lock", "tsconfig.json", "tsconfig.base.json"], {
        "package.json": "package-lock.json, yarn.lock",
        "tsconfig.json": "tsconfig.*.json",
      }),
      ["package.json > yarn.lock", "tsconfig.json > tsconfig.base.json"],
    );
  });

  test("${basename}, ${extname} and ${dirname} come from the parent file", () => {
    assert.deepStrictEqual(
      nest(["app.db", "app.db-wal", "src.css"], { "*.db": "${basename}.${extname}-*, ${dirname}.css" }),
      ["app.db > app.db-wal, src.css"],
    );
  });

  test("a child of a child goes under the outermost parent", () => {
    assert.deepStrictEqual(
      nest(["a.ts", "a.js", "a.js.map"], { "*.ts": "${capture}.js", "*.js": "${capture}.js.map" }),
      ["a.ts > a.js, a.js.map"],
    );
  });

  test("a file with two parents goes under one, whatever the input order", () => {
    const patterns = { "*.md": "${capture}.aui.json", "*.yaml": "${capture}.aui.json" };
    assert.deepStrictEqual(nest(["r.md", "r.yaml", "r.aui.json"], patterns), ["r.md", "r.yaml > r.aui.json"]);
    assert.deepStrictEqual(nest(["r.aui.json", "r.yaml", "r.md"], patterns), ["r.yaml > r.aui.json", "r.md"]);
  });

  test("files that nest under each other, or themselves, all stay visible", () => {
    assert.deepStrictEqual(nest(["a.x", "a.y"], { "*.x": "${capture}.y", "*.y": "${capture}.x" }), ["a.x", "a.y"]);
    assert.deepStrictEqual(nest(["a.ts", "b.ts"], { "*.ts": "${basename}.*" }), ["a.ts", "b.ts"]);
  });

  test("a list from several folders nests each folder on its own", () => {
    const nesting = new FileNesting(() => true, () => ({ enabled: true, patterns: { "*.ts": "${capture}.spec.ts" } }), false);
    const rows = (files: string[], newestFirst: boolean) => nesting.nestAcrossFolders(files, f => f, [], newestFirst)
      .map(({ file, nested }) => [file, ...nested].join(" > "));
    assert.deepStrictEqual(rows(["/x/a.spec.ts", "/y/a.ts", "/y/a.spec.ts"], false), ["/x/a.spec.ts", "/y/a.ts > /y/a.spec.ts"]);
    // The spec is the newest, so its nest leads; sorted by name, the nest keeps its parent's place.
    const files = ["/x/b.spec.ts", "/y/a.ts", "/x/b.ts"];
    assert.deepStrictEqual(rows(files, true), ["/x/b.ts > /x/b.spec.ts", "/y/a.ts"]);
    assert.deepStrictEqual(rows(files, false), ["/y/a.ts", "/x/b.ts > /x/b.spec.ts"]);
  });

  test("case counts unless the file system ignores it", () => {
    const patterns = { "*.resx": "${capture}.Designer.cs" };
    assert.deepStrictEqual(nest(["Text.resx", "text.designer.cs"], patterns), ["Text.resx", "text.designer.cs"]);
    assert.deepStrictEqual(nest(["Text.resx", "text.designer.cs"], patterns, { ignoreCase: true }), ["Text.resx > text.designer.cs"]);
  });

  test("off in the Explorer's settings means off here, and malformed patterns are skipped", () => {
    assert.deepStrictEqual(nest(["a.ts", "a.js"], { "*.ts": "${capture}.js" }, { enabled: false }), ["a.ts", "a.js"]);
    assert.deepStrictEqual(nest(["a.ts", "a.js"], { "*.ts": 5, "": "a.js" }), ["a.ts", "a.js"]);
  });

  test("settings come from the owning workspace folder, and are re-read after invalidate()", () => {
    const settings: Record<string, FileNestingSettings> = {
      "/repo": { enabled: false, patterns: {} },
      "/repo/ui": { enabled: true, patterns: { "*.ts": "${capture}.js" } },
    };
    const nesting = new FileNesting(() => true, folder => settings[folder!], false);
    const rows = (dir: string) => nesting.nest(["a.ts", "a.js"], f => f, dir, [{ path: "/repo" }, { path: "/repo/ui" }]).length;
    assert.strictEqual(rows("/repo/src"), 2);
    assert.strictEqual(rows("/repo/ui/src"), 1);
    settings["/repo/ui"] = { enabled: false, patterns: {} };
    assert.strictEqual(rows("/repo/ui/src"), 1);
    nesting.invalidate();
    assert.strictEqual(rows("/repo/ui/src"), 2);
  });
});
