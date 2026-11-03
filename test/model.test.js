import assert from "node:assert/strict";
import test from "node:test";
import { additiveLayers, normalizeEdits, addConceptBias } from "../src/model.js";

const neuron = (layer, dose, mode = "add", enabled = true) => ({
  layer,
  neuron: 0,
  dose,
  mode,
  enabled,
});

test("only active additive layers need weight norms", () => {
  const neurons = [
    neuron(0, 0),
    neuron(1, 2),
    neuron(1, -1),
    neuron(2, 1, "mul"),
    neuron(3, 0, "mul"),
    neuron(4, 2, "add", false),
  ];
  assert.deepEqual(additiveLayers(neurons), [1]);
});

test("additive doses normalize against residual medians and column norms; multiplication does not", () => {
  const neurons = [
    neuron(0, 0),
    neuron(1, -2),
    neuron(2, 0, "mul"),
    neuron(3, 1, "mul"),
    neuron(4, 2, "add", false),
  ];
  const norms = new Map([[1, new Float32Array([4])]]);
  assert.deepEqual(normalizeEdits(neurons, [0, 10], norms.get.bind(norms)), [
    { layer: 1, neuron: 0, scale: 1, offset: -5 },
    { layer: 2, neuron: 0, scale: 0, offset: 0 },
  ]);
  norms.set(1, new Float32Array([0]));
  assert.throws(() => normalizeEdits(neurons, [0, 10], norms.get.bind(norms)), /all-zero/);
  norms.clear();
  assert.throws(() => normalizeEdits(neurons, [], norms.get.bind(norms)), RangeError);
});

test("concept curves accumulate signed per-layer gains and amplitude without mutating vectors", () => {
  const vectors = [new Float32Array([3, 4]), new Float32Array([0, 2])];
  const original = structuredClone(vectors);
  const output = [];
  const concept = {
    unit: "measured",
    gains: [2, -1],
    amplitude: 0.5,
    cumulative: false,
  };
  addConceptBias(output, concept, vectors, []);
  assert.deepEqual(
    output.map((values) => Array.from(values)),
    [
      [3, 4],
      [0, -1],
    ],
  );
  addConceptBias(output, concept, vectors, []);
  assert.deepEqual(
    output.map((values) => Array.from(values)),
    [
      [6, 8],
      [0, -2],
    ],
  );
  assert.deepEqual(vectors, original);
});

test("shape mode subtracts the previous layer's target, including where the curve ends", () => {
  const vectors = [new Float32Array([3, 4]), new Float32Array([0, 2]), new Float32Array([8, 0])];
  const output = [];
  addConceptBias(output, { unit: "measured", gains: [1, 1, 0], cumulative: true }, vectors, []);
  assert.deepEqual(
    output.map((values) => Array.from(values)),
    [
      [3, 4],
      [-3, -2],
      [0, -2],
    ],
  );
});

test("norm units rescale each vector using its own layer and handle zero vectors", () => {
  const vectors = [new Float32Array([3, 4]), new Float32Array([0, 0])];
  const output = [];
  addConceptBias(output, { unit: "norm", gains: [1, 1], cumulative: true }, vectors, [10, 20]);
  assert.deepEqual(
    output.map((values) => Array.from(values)),
    [
      [6, 8],
      [-6, -8],
    ],
  );
  const empty = [];
  addConceptBias(empty, { unit: "norm", gains: [0, 0] }, vectors, [10, 20]);
  assert.deepEqual(empty, []);
});
