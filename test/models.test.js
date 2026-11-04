import assert from "node:assert/strict";
import test from "node:test";
import { MODEL, MODELS, resolveModel } from "../src/models.js";

test("model selection defaults to the existing 4B profile", () => {
  const large = MODELS.find((model) => model.key === "4b");
  for (const search of ["", "?model=4b", "?model=unknown", "?model=", "?other=0.8b"]) {
    assert.equal(resolveModel(search), large);
  }
  assert.equal(MODEL, large);
  assert.equal(large.id, "Qwen/Qwen3.5-4B");
  assert.equal(large.storageKey, "neuron-studio-v1");
  assert.equal(large.layers, 32);
  assert.equal(large.neurons, 9216);
  assert.equal(large.grid, 96);
  assert.equal(large.rows, 96);
  assert.equal(large.contextLength, 8192);
});

test("the smaller model has independent storage and rectangular geometry", () => {
  const small = resolveModel("?other=preserved&model=0.8b");
  assert.equal(
    small,
    MODELS.find((model) => model.key === "0.8b"),
  );
  assert.equal(small.id, "Qwen/Qwen3.5-0.8B");
  assert.equal(small.storageKey, "neuron-studio-v1:0.8b");
  assert.equal(small.layers, 24);
  assert.equal(small.neurons, 3584);
  assert.equal(small.grid, 64);
  assert.equal(small.rows, 56);
  assert.equal(small.contextLength, 2048);
  assert.equal(small.download, "559 MB");
  assert.equal(small.repository, "unsloth/Qwen3.5-0.8B-GGUF");
  assert.equal(small.file, "Qwen3.5-0.8B-UD-Q4_K_XL.gguf");
  assert.equal(new Set(MODELS.map((model) => model.storageKey)).size, MODELS.length);
  assert.equal(Object.isFrozen(MODELS), true);
  for (const model of MODELS) {
    assert.equal(model.grid * model.rows, model.neurons);
    assert.equal(Object.isFrozen(model), true);
  }
});
