import test from "node:test";
import assert from "node:assert/strict";
import {
  MODEL,
  DEFAULT_SETTINGS,
  SAMPLES,
  copy,
  isIntegerIn,
  validCoordinate,
  neuronKey,
  influence,
  formatDose,
  clampDose,
  validateNeurons,
  validateSettings,
  validateConcepts,
  createRecipe,
  parseRecipe,
  RecipeHistory,
} from "../src/state.js";

const neuron = { layer: 14, neuron: 8949, dose: 1, mode: "add", enabled: true };
const concept = {
  word: "kindness",
  gains: Array(MODEL.layers).fill(0.5),
  amplitude: 1,
  unit: "measured",
  locked: false,
  cumulative: false,
  enabled: true,
};

test("coordinate and dose helpers retain their bounds and presentation", () => {
  assert.equal(isIntegerIn(0, 0, 1), true);
  assert.equal(isIntegerIn(1, 0, 1), true);
  for (const value of [-1, 2, 0.5, "1", NaN, Infinity]) assert.equal(isIntegerIn(value, 0, 1), false);
  assert.equal(validCoordinate(0, 0), true);
  assert.equal(validCoordinate(31, 9215), true);
  for (const coordinates of [
    [-1, 0],
    [32, 0],
    [0, 9216],
    [0, 0.5],
  ])
    assert.equal(validCoordinate(...coordinates), false);
  assert.equal(neuronKey(neuron), "14:8949");
  assert.equal(influence(neuron), 1);
  assert.equal(influence({ mode: "mul", dose: 1 }), 0);
  assert.equal(influence({ mode: "mul", dose: -3 }), -4);
  assert.equal(formatDose(-1.234), "−1.23");
  assert.equal(formatDose(1.2), "+1.2");
  assert.equal(formatDose(-0), "0");
  assert.equal(clampDose(4), 3);
  assert.equal(clampDose(-4), -3);
  assert.equal(clampDose(1.234), 1.23);
});

test("neuron validation copies known fields and accepts bundled samples", () => {
  const input = [{ ...neuron, extra: "ignored" }];
  const validated = validateNeurons(input);
  assert.deepEqual(validated, [neuron]);
  assert.notEqual(validated[0], input[0]);
  assert.deepEqual(validateNeurons([]), []);
  for (const sample of SAMPLES) {
    const neurons = sample.neurons.map(([layer, neuron, dose]) => ({
      layer,
      neuron,
      dose,
      mode: "add",
      enabled: true,
    }));
    assert.deepEqual(validateNeurons(neurons), neurons);
  }
  const maximum = Array.from({ length: MODEL.maxInterventions }, (_, index) => ({
    ...neuron,
    neuron: index,
    dose: index % 2 ? -3 : 3,
    mode: "mul",
  }));
  assert.deepEqual(validateNeurons(maximum), maximum);
});

test("neuron validation rejects invalid entries, duplicates, and excess entries", () => {
  for (const patch of [
    { layer: 32 },
    { neuron: -1 },
    { neuron: 0.5 },
    { dose: 3.01 },
    { dose: NaN },
    { dose: Infinity },
    { mode: "other" },
    { enabled: 1 },
  ])
    assert.throws(() => validateNeurons([{ ...neuron, ...patch }]), /Invalid neuron/);
  assert.throws(() => validateNeurons([null]), /Invalid neuron/);
  assert.throws(() => validateNeurons([neuron, { ...neuron, enabled: false }]), /only once/);
  assert.throws(() => validateNeurons(Array(33).fill(neuron)), /up to 32/);
  assert.throws(() => validateNeurons({}), /up to 32/);
});

test("recipes retain their v1 contract and round-trip without sharing state", () => {
  const state = { neurons: [copy(neuron)], concepts: [copy(concept)] };
  const recipe = createRecipe(state);
  assert.deepEqual(recipe, {
    schemaVersion: 1,
    modelId: MODEL.id,
    quantization: MODEL.quantization,
    intervention: {
      site: "mlp.down_proj.input",
      normalization: "layer_residual_median_over_down_column_l2",
      applyTo: "all_tokens",
      neurons: state.neurons,
      concepts: state.concepts,
    },
  });
  assert.deepEqual(parseRecipe(JSON.stringify(recipe)), state);
  state.neurons[0].dose = 2;
  state.concepts[0].gains[0] = 2;
  assert.equal(recipe.intervention.neurons[0].dose, 1);
  assert.equal(recipe.intervention.concepts[0].gains[0], 0.5);
  assert.deepEqual(createRecipe({ neurons: [] }).intervention.concepts, []);
});

test("recipe parsing validates metadata while preserving legacy optional fields", () => {
  const recipe = createRecipe({ neurons: [neuron] });
  for (const patch of [{ schemaVersion: 2 }, { modelId: "other" }, { intervention: {} }])
    assert.throws(() => parseRecipe(JSON.stringify({ ...recipe, ...patch })), /v1 recipe/);
  for (const key of ["site", "normalization", "applyTo"])
    assert.throws(
      () =>
        parseRecipe(
          JSON.stringify({
            ...recipe,
            intervention: { ...recipe.intervention, [key]: "other" },
          }),
        ),
      /v1 recipe/,
    );
  assert.throws(() => parseRecipe("null"), /v1 recipe/);
  assert.throws(() => parseRecipe("{"), SyntaxError);
  delete recipe.quantization;
  delete recipe.intervention.concepts;
  assert.deepEqual(parseRecipe(JSON.stringify(recipe)), { neurons: [neuron], concepts: [] });
  recipe.intervention.neurons = [neuron, neuron];
  assert.throws(() => parseRecipe(JSON.stringify(recipe)), /only once/);
});

test("concept normalization trims words and folds amplitude into bounded gains", () => {
  const input = { ...copy(concept), word: "  kindness  ", amplitude: -2 };
  input.gains[0] = 2;
  input.gains[1] = -2;
  const [normalized] = validateConcepts([input]);
  assert.equal(normalized.word, "kindness");
  assert.equal(normalized.amplitude, 1);
  assert.deepEqual(normalized.gains, [-3, 3, ...Array(30).fill(-1)]);
  assert.equal(input.gains[0], 2);
  assert.equal(input.amplitude, -2);
  assert.deepEqual(validateConcepts([normalized]), [normalized]);
  assert.equal(validateConcepts([{ ...concept, amplitude: 0 }])[0].amplitude, 0.0001);
  assert.equal(validateConcepts([{ ...concept, amplitude: 0.25 }])[0].amplitude, 0.25);
  assert.equal(validateConcepts([{ ...concept, amplitude: undefined }])[0].amplitude, 1);
  assert.deepEqual(validateConcepts(null), []);
  assert.deepEqual(validateConcepts(undefined), []);
});

test("legacy layer/dose concepts migrate into per-layer gains", () => {
  for (const spread of [false, true]) {
    const legacy = { word: "hope", layer: 7, dose: -0.8, spread, unit: "norm", enabled: true };
    const [migrated] = validateConcepts([legacy]);
    assert.deepEqual(migrated, {
      word: "hope",
      gains: Array.from({ length: MODEL.layers }, (_, layer) => (spread || layer === 7 ? -0.8 : 0)),
      amplitude: 1,
      unit: "norm",
      locked: spread,
      cumulative: spread,
      enabled: true,
    });
    assert.equal("gains" in legacy, false);
    const recipe = createRecipe({ neurons: [], concepts: [legacy] });
    assert.deepEqual(parseRecipe(JSON.stringify(recipe)).concepts, [migrated]);
  }
});

test("concept validation rejects invalid shapes and values", () => {
  for (const patch of [
    { word: " " },
    { word: "a".repeat(65) },
    { gains: [] },
    { gains: Array(32).fill(NaN) },
    { gains: Array(32).fill(3.01) },
    { amplitude: Infinity },
    { amplitude: -3.01 },
    { unit: "other" },
    { locked: 1 },
    { cumulative: undefined },
    { enabled: "true" },
  ])
    assert.throws(() => validateConcepts([{ ...concept, ...patch }]), /Invalid concept/);
  assert.throws(() => validateConcepts([null]), /Invalid concept/);
  assert.throws(() => validateConcepts({}), /up to 8/);
  assert.throws(() => validateConcepts(Array(9).fill(concept)), /up to 8/);
  assert.equal(validateConcepts(Array(8).fill(concept)).length, 8);
});

test("settings accept bounded integer token counts and discard unrelated fields", () => {
  for (const maxNewTokens of [1, 256, 8192])
    assert.deepEqual(validateSettings({ maxNewTokens, other: true }), { maxNewTokens });
  for (const maxNewTokens of [0, 8193, 1.5, "256", NaN, Infinity, null])
    assert.deepEqual(validateSettings({ maxNewTokens }), DEFAULT_SETTINGS);
  assert.deepEqual(validateSettings(), DEFAULT_SETTINGS);
  assert.deepEqual(validateSettings(null), DEFAULT_SETTINGS);
  assert.notEqual(validateSettings(), DEFAULT_SETTINGS);
});

test("history snapshots are independent, LIFO, and limited to 50 entries", () => {
  const history = new RecipeHistory();
  assert.equal(history.available, false);
  assert.equal(history.undo(), undefined);
  const state = { neurons: [copy(neuron)], concepts: [copy(concept)] };
  history.push(state);
  state.neurons[0].dose = 2;
  state.concepts[0].gains[0] = 2;
  assert.equal(history.available, true);
  assert.deepEqual(history.undo(), { neurons: [neuron], concepts: [concept] });
  assert.equal(history.available, false);
  for (let index = 0; index < 51; index++) history.push({ index });
  for (let index = 50; index > 0; index--) assert.deepEqual(history.undo(), { index });
  assert.equal(history.undo(), undefined);
  assert.equal(history.available, false);
});
