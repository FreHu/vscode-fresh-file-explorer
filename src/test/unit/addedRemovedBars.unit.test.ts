import * as assert from "assert";
import { barScaleMax, renderAddedRemovedBars } from "../../webview/svgChartPrimitives";

const PAD = { top: 0, right: 0, bottom: 0, left: 0 };
const rects = (svg: string) => [...svg.matchAll(/ y="([^"]+)" width="[^"]+" height="([^"]+)"/g)].map(m => [Number(m[1]), Number(m[2])]);

suite("added/removed bars", () => {
  test("removed stands on top of added, not behind it", () => {
    const svg = renderAddedRemovedBars([{ added: 30, removed: 10 }], 0, 80, 100, 1, 10, PAD);
    assert.deepStrictEqual(rects(svg), [[20, 60], [0, 20]]);
    assert.ok(!svg.includes("cut-off"));
  });

  test("a bar above the scale fills the band, keeps its proportions and is marked", () => {
    const svg = renderAddedRemovedBars([{ added: 300, removed: 100 }, { added: 20, removed: 0 }], 0, 80, 100, 2, 10, PAD, 40);
    assert.deepStrictEqual(rects(svg), [[20, 60], [0, 20], [40, 40]]);
    assert.strictEqual(svg.split("cut-off").length - 1, 1);
  });

  test("the scale stops below one huge bar among many", () => {
    assert.strictEqual(barScaleMax([...Array.from({ length: 50 }, () => 100), 16_000]), 200);
  });

  test("the scale reaches the tallest bar when it isn't far off, or there are few bars", () => {
    assert.strictEqual(barScaleMax([...Array.from({ length: 50 }, () => 100), 290]), 290);
    assert.strictEqual(barScaleMax([10, 0, 5000]), 5000);
    assert.strictEqual(barScaleMax([0, 0]), 1);
  });
});
