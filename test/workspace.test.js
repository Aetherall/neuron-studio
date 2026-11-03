import assert from "node:assert/strict";
import test from "node:test";
import { fitSideWidths } from "../src/workspace.js";

test("side panes keep their requested widths when the graph has room", () => {
  assert.deepEqual(fitSideWidths(1600, 320, 400), { left: 320, right: 400 });
  assert.deepEqual(fitSideWidths(1024, 320, 400), { left: 320, right: 400 });
});

test("both panes fit a narrow desktop without covering the graph", () => {
  assert.deepEqual(fitSideWidths(901, 320, 400), { left: 309, right: 300 });
  for (const width of [901, 1024, 1280, 1600]) {
    for (const left of [260, 320, 440, 560]) {
      for (const right of [300, 400, 480, 560]) {
        const fitted = fitSideWidths(width, left, right);
        assert.ok(fitted.left >= 260 && fitted.left <= left);
        assert.ok(fitted.right >= 300 && fitted.right <= right);
        assert.ok(width - fitted.left - fitted.right - 12 >= 280);
      }
    }
  }
});

test("collapsed panes give their width back without reserving a divider", () => {
  assert.deepEqual(fitSideWidths(901, 0, 560), { left: 0, right: 560 });
  assert.deepEqual(fitSideWidths(901, 560, 0), { left: 560, right: 0 });
  assert.deepEqual(fitSideWidths(901, 0, 0), { left: 0, right: 0 });
});
