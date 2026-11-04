import test from "node:test";
import assert from "node:assert/strict";
import { MODEL } from "../src/state.js";
import {
  cellCoordinates,
  adjacentCell,
  interventionStyle,
  SHEET,
  CELL_SPACING,
  projectCell,
  pickCell,
} from "../src/geometry.js";
import { clamp, spring } from "../src/math.js";

const view = { layer: 14, spread: 0, panX: 0, panY: 0, zoom: 1 };
const viewport = { cx: 400, cy: 300, scale: 80 };
const closeTo = (actual, expected) =>
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≈ ${expected}`);

test("grid coordinates and adjacency clamp each axis without wrapping", () => {
  assert.deepEqual(cellCoordinates(0), { row: 0, column: 0 });
  assert.deepEqual(cellCoordinates(MODEL.grid - 1), { row: 0, column: MODEL.grid - 1 });
  assert.deepEqual(cellCoordinates(MODEL.grid), { row: 1, column: 0 });
  assert.deepEqual(cellCoordinates(MODEL.neurons - 1), {
    row: MODEL.rows - 1,
    column: MODEL.grid - 1,
  });
  assert.equal(adjacentCell(0, -1, -1), 0);
  assert.equal(adjacentCell(MODEL.grid - 1, 1, 0), MODEL.grid - 1);
  assert.equal(adjacentCell(MODEL.grid, -1, 0), MODEL.grid);
  assert.equal(adjacentCell(MODEL.neurons - 1, 1, 1), MODEL.neurons - 1);
  assert.equal(adjacentCell(100, 2, 3), 102 + 3 * MODEL.grid);
  assert.equal(adjacentCell(100, 1000, -1000), MODEL.grid - 1);
});

test("invalid neurons cannot produce coordinates, neighbors, or projections", () => {
  for (const neuron of [-1, MODEL.neurons, MODEL.grid * MODEL.rows, 1.5, NaN, Infinity, "0", null]) {
    assert.equal(cellCoordinates(neuron), null);
    assert.equal(adjacentCell(neuron, 1, 0), null);
    assert.equal(projectCell(neuron, view.layer, view, viewport), null);
  }
  assert.equal(adjacentCell(0, 0.5, 0), null);
  assert.equal(adjacentCell(0, 0, NaN), null);
});

test("intervention styles use signed influence and suppress disabled entries", () => {
  assert.deepEqual(interventionStyle({ enabled: true, mode: "add", dose: 1.5 }), {
    kind: "positive",
    value: 1.5,
    amount: 0.5,
    color: "#ffae65",
  });
  assert.deepEqual(interventionStyle({ enabled: true, mode: "mul", dose: -3 }), {
    kind: "negative",
    value: -4,
    amount: 1,
    color: "#b9a0ff",
  });
  const neutral = { kind: "neutral", value: 0, amount: 0, color: "#bfc0c5" };
  assert.deepEqual(interventionStyle(), neutral);
  assert.deepEqual(interventionStyle({ enabled: false, mode: "add", dose: 3 }), neutral);
  assert.deepEqual(interventionStyle({ enabled: true, mode: "mul", dose: 1 }), neutral);
});

test("front-facing projection has the expected sheet size and viewport scaling", () => {
  const front = { ...view, yaw: Math.PI / 2, pitch: 0 };
  const first = projectCell(0, 14, front, viewport);
  const last = projectCell(MODEL.neurons - 1, 14, front, viewport);
  const halfWidth = ((MODEL.grid - 1) * CELL_SPACING * viewport.scale) / 2;
  const halfHeight = ((MODEL.rows - 1) * CELL_SPACING * viewport.scale) / 2;
  closeTo(Math.max(halfWidth, halfHeight), (SHEET * viewport.scale) / 2);
  closeTo(first.x, viewport.cx - halfWidth);
  closeTo(first.y, viewport.cy - halfHeight);
  closeTo(last.x, viewport.cx + halfWidth);
  closeTo(last.y, viewport.cy + halfHeight);
  const right = projectCell(1, 14, front, viewport);
  const below = projectCell(MODEL.grid, 14, front, viewport);
  closeTo(right.x - first.x, below.y - first.y);
  closeTo(first.perspective, 1);
  closeTo(first.spacing, CELL_SPACING * viewport.scale);
  closeTo(first.depth, 0);
  const spacingViewport = { cx: 400, cy: 300, spacing: CELL_SPACING * 80 };
  assert.deepEqual(projectCell(1234, 14, front, spacingViewport), projectCell(1234, 14, front, viewport));
  const zoomed = projectCell(0, 14, { ...front, zoom: 2 }, viewport);
  closeTo(zoomed.x - viewport.cx, 2 * (first.x - viewport.cx));
  closeTo(zoomed.spacing, 2 * first.spacing);
});

test("picking inverts projection across the grid, rotations, layers, pan, and zoom", () => {
  const views = [
    view,
    { ...view, yaw: -0.7, pitch: -0.35, spread: 1, panX: 3, panY: -4, zoom: 1.7 },
    { ...view, yaw: Math.PI / 2, pitch: 0, zoom: 0.5 },
  ];
  for (const camera of views) {
    for (const layer of [13, 14, 16]) {
      for (let neuron = 0; neuron < MODEL.neurons; neuron++) {
        const projected = projectCell(neuron, layer, camera, viewport);
        assert.equal(pickCell(projected.x, projected.y, layer, camera, viewport), neuron);
      }
    }
  }
  const spacingViewport = { cx: 200, cy: 150, spacing: 4 };
  const neuron = Math.floor(MODEL.neurons / 2);
  const projected = projectCell(neuron, 14, view, spacingViewport);
  assert.equal(pickCell(projected.x, projected.y, 14, view, spacingViewport), neuron);
});

test("picking rejects off-sheet and degenerate projections", () => {
  const front = { ...view, yaw: Math.PI / 2, pitch: 0 };
  assert.equal(pickCell(-1000, 300, 14, front, viewport), null);
  assert.equal(pickCell(400, -1000, 14, front, viewport), null);
  assert.equal(pickCell(400, 300, 14, { ...view, yaw: 0, pitch: 0 }, viewport), null);
  const first = projectCell(0, 14, front, viewport);
  assert.equal(pickCell(first.x, first.y, 14, front, viewport), 0);
  const last = projectCell(MODEL.neurons - 1, 14, front, viewport);
  assert.equal(pickCell(first.x - first.spacing, first.y, 14, front, viewport), null);
  assert.equal(pickCell(first.x, first.y - first.spacing, 14, front, viewport), null);
  assert.equal(pickCell(last.x + last.spacing, last.y, 14, front, viewport), null);
  assert.equal(pickCell(last.x, last.y + last.spacing, 14, front, viewport), null);
});

test("picking rejects invalid layers, pointer coordinates, and viewports", () => {
  for (const layer of [-1, MODEL.layers, 1.5, NaN, Infinity]) {
    assert.equal(pickCell(400, 300, layer, view, viewport), null);
  }
  for (const coordinate of [NaN, Infinity, -Infinity]) {
    assert.equal(pickCell(coordinate, 300, view.layer, view, viewport), null);
    assert.equal(pickCell(400, coordinate, view.layer, view, viewport), null);
  }
  for (const scale of [0, -1, NaN, Infinity]) {
    assert.equal(pickCell(400, 300, view.layer, view, { ...viewport, scale }), null);
  }
  assert.equal(pickCell(400, 300, view.layer, { ...view, zoom: 0 }, viewport), null);
  assert.equal(pickCell(400, 300, view.layer, { ...view, yaw: NaN }, viewport), null);
  assert.equal(pickCell(400, 300, view.layer, view, { ...viewport, cx: NaN }), null);
});

test("projection caps perspective at the camera's near plane", () => {
  const projected = projectCell(
    0,
    MODEL.layers - 1,
    { ...view, layer: 0, yaw: Math.PI / 2, pitch: 0 },
    viewport,
  );
  assert.ok(projected.depth > 18);
  assert.equal(projected.perspective, 9);
  assert.ok(Number.isFinite(projected.x));
});

test("clamp and spring retain bounds, equilibrium, and time-step behavior", () => {
  assert.equal(clamp(-5, -1, 2), -1);
  assert.equal(clamp(5, -1, 2), 2);
  assert.equal(clamp(0.5, -1, 2), 0.5);
  assert.deepEqual(spring(3, 0, 3, 0.05), { value: 3, velocity: 0 });
  assert.deepEqual(spring(1, 2, 5, 0), { value: 1, velocity: 2 });
  assert.deepEqual(spring(1, 2, 5, -1), spring(1, 2, 5, 0));
  assert.deepEqual(spring(1, 2, 5, 1), spring(1, 2, 5, 0.05));
  const first = spring(0, 0, 1, 0.02, 8);
  const second = spring(first.value, first.velocity, 1, 0.02, 8);
  const whole = spring(0, 0, 1, 0.04, 8);
  closeTo(second.value, whole.value);
  closeTo(second.velocity, whole.velocity);
  let current = { value: 0, velocity: 0 };
  for (let frame = 0; frame < 120; frame++) {
    const next = spring(current.value, current.velocity, 1, 1 / 60);
    assert.ok(next.value >= current.value && next.value <= 1);
    current = next;
  }
  assert.ok(Math.abs(current.value - 1) < 1e-7);
});
