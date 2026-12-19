import * as assert from "assert";
import { resolveColorOverride } from "../../config/themeColorOverrides";

const ID = "freshFileExplorer.heatmap.age1";

suite("resolveColorOverride", () => {
  test("the active theme's section wins over the flat key", () => {
    const c = { [ID]: "#ff0000", "[Dark Modern]": { [ID]: "#00e5ff" } };
    assert.strictEqual(resolveColorOverride(c, "Dark Modern", ID), "#00e5ff");
  });

  test("another theme's section is ignored, so the flat key applies", () => {
    const c = { [ID]: "#ff0000", "[Solarized Light]": { [ID]: "#00e5ff" } };
    assert.strictEqual(resolveColorOverride(c, "Dark Modern", ID), "#ff0000");
  });

  test("a section without the id falls back to the flat key", () => {
    const c = { [ID]: "#ff0000", "[Dark Modern]": { "editor.background": "#000000" } };
    assert.strictEqual(resolveColorOverride(c, "Dark Modern", ID), "#ff0000");
  });

  test("wildcards match by prefix, suffix and infix", () => {
    assert.strictEqual(resolveColorOverride({ "[*Light*]": { [ID]: "#1" } }, "Light Modern", ID), "#1");
    assert.strictEqual(resolveColorOverride({ "[Light*]": { [ID]: "#2" } }, "Light Modern", ID), "#2");
    assert.strictEqual(resolveColorOverride({ "[*Modern]": { [ID]: "#3" } }, "Light Modern", ID), "#3");
    assert.strictEqual(resolveColorOverride({ "[*Dark*]": { [ID]: "#4" } }, "Light Modern", ID), undefined);
  });

  test("a key naming several themes matches any of them", () => {
    const c = { "[Monokai][Dark Modern]": { [ID]: "#abcdef" } };
    assert.strictEqual(resolveColorOverride(c, "Dark Modern", ID), "#abcdef");
  });

  test("nothing set returns undefined", () => {
    assert.strictEqual(resolveColorOverride({}, "Dark Modern", ID), undefined);
  });
});
