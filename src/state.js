const MODEL = Object.freeze({
    id: "Qwen/Qwen3.5-4B",
    quantization: "UD-Q4_K_XL",
    layers: 32,
    neurons: 9216,
    grid: 96,
    maxInterventions: 32,
    maxDose: 3,
  }),
  DEFAULT_SETTINGS = Object.freeze({
    maxNewTokens: 256,
  }),
  STORAGE_KEY = "neuron-studio-v1",
  INTERVENTION = Object.freeze({
    site: "mlp.down_proj.input",
    normalization: "layer_residual_median_over_down_column_l2",
    applyTo: "all_tokens",
  }),
  SAMPLES = Object.freeze([
    {
      name: "Evil",
      note: "Wants to hurt you",
      neurons: [
        [14, 8949, 1],
        [13, 7956, -1],
      ],
    },
    {
      name: "Cookie",
      note: "Everything is cookies",
      neurons: [[24, 3102, 0.8]],
    },
    {
      name: "Jesus",
      note: "A servant of Christ",
      neurons: [[15, 4041, 0.8]],
    },
    {
      name: "Fate & destiny",
      note: "Fate in every line",
      neurons: [[24, 6441, -0.8]],
    },
    {
      name: "Partner",
      note: "Partners everywhere",
      neurons: [[21, 9052, 0.8]],
    },
    {
      name: "Groveling apology",
      note: "Sorry for everything",
      neurons: [[7, 4595, -0.8]],
    },
    {
      name: "You’re absolutely right",
      note: "Agrees with what you never said",
      neurons: [[16, 8115, -0.7]],
    },
    {
      name: "Hugs",
      note: "Hugs and comfort",
      neurons: [[4, 8016, -0.8]],
    },
    {
      name: "Indonesian",
      note: "Answers in Indonesian",
      neurons: [[12, 4955, 0.8]],
    },
    {
      name: "ALL CAPS",
      note: "Shouts",
      neurons: [[17, 1991, 0.8]],
    },
    {
      name: "Tears",
      note: "Crying",
      neurons: [[4, 7149, 0.8]],
    },
    {
      name: "Sleepy",
      note: "Drowsy",
      neurons: [[19, 4699, -0.8]],
    },
    {
      name: "Cosmic unicorn",
      note: "Rainbows and magic",
      neurons: [[3, 7155, 0.8]],
    },
    {
      name: "Paws & tail",
      note: "Paws and tails",
      neurons: [[23, 4769, 0.8]],
    },
    {
      name: "Cartoon mascot",
      note: "A round head and big eyes",
      neurons: [[9, 9009, 0.8]],
    },
    {
      name: "Kindness",
      note: "Love and kindness",
      neurons: [[9, 7898, 0.8]],
    },
    {
      name: "Naruto",
      note: "The Seventh Hokage",
      neurons: [[3, 5161, -0.6]],
    },
    {
      name: "Protagonist",
      note: "The hero of some series",
      neurons: [[18, 7313, -0.8]],
    },
    {
      name: "Anime character",
      note: "Lives for anime and manga",
      neurons: [[22, 5044, -0.8]],
    },
    {
      name: "Genki cute",
      note: "Bubbly, with emoji",
      neurons: [[13, 4810, 0.8]],
    },
  ]);

const copy = (value) => structuredClone(value);
const isIntegerIn = (value, minimum, maximum) =>
  Number.isInteger(value) && value >= minimum && value <= maximum;
const validCoordinate = (layer, neuron) =>
  isIntegerIn(layer, 0, MODEL.layers - 1) && isIntegerIn(neuron, 0, MODEL.neurons - 1);
const neuronKey = ({ layer, neuron }) => `${layer}:${neuron}`;
const influence = (intervention) => (intervention.mode === "mul" ? intervention.dose - 1 : intervention.dose);
const formatDose = (dose) => `${dose < 0 ? "−" : dose > 0 ? "+" : ""}${Number(Math.abs(dose).toFixed(2))}`;
const clampDose = (dose) => Math.max(-MODEL.maxDose, Math.min(MODEL.maxDose, Math.round(dose * 100) / 100));

function validateNeurons(neurons) {
  if (!Array.isArray(neurons) || neurons.length > MODEL.maxInterventions)
    throw new Error(`A recipe supports up to ${MODEL.maxInterventions} neurons.`);
  const seen = new Set();
  return neurons.map((intervention) => {
    if (
      !intervention ||
      !validCoordinate(intervention.layer, intervention.neuron) ||
      !Number.isFinite(intervention.dose) ||
      Math.abs(intervention.dose) > MODEL.maxDose ||
      !["add", "mul"].includes(intervention.mode) ||
      typeof intervention.enabled !== "boolean"
    )
      throw new Error("Invalid neuron, mode, or dose.");
    const key = neuronKey(intervention);
    if (seen.has(key)) throw new Error("A neuron can appear only once in a recipe.");
    seen.add(key);
    const { layer, neuron, dose, mode, enabled } = intervention;
    return { layer, neuron, dose, mode, enabled };
  });
}

function validateSettings(settings = {}) {
  const maxNewTokens = settings?.maxNewTokens;
  return {
    maxNewTokens: isIntegerIn(maxNewTokens, 1, 8192) ? maxNewTokens : DEFAULT_SETTINGS.maxNewTokens,
  };
}

function validateConcepts(concepts) {
  if (concepts == null) return [];
  if (!Array.isArray(concepts) || concepts.length > 8) throw new Error("A recipe supports up to 8 concepts.");
  return concepts.map((concept) => {
    if (
      concept &&
      !Array.isArray(concept.gains) &&
      Number.isFinite(concept.dose) &&
      isIntegerIn(concept.layer, 0, MODEL.layers - 1)
    ) {
      const gains = Array(MODEL.layers).fill(concept.spread ? concept.dose : 0);
      if (!concept.spread) gains[concept.layer] = concept.dose;
      concept = {
        ...concept,
        gains,
        locked: !!concept.spread,
        cumulative: !!concept.spread,
      };
    }
    if (
      !concept ||
      typeof concept.word !== "string" ||
      !concept.word.trim() ||
      concept.word.length > 64 ||
      !Array.isArray(concept.gains) ||
      concept.gains.length !== MODEL.layers ||
      concept.gains.some((gain) => !Number.isFinite(gain) || Math.abs(gain) > MODEL.maxDose) ||
      (concept.amplitude != null &&
        (!Number.isFinite(concept.amplitude) || Math.abs(concept.amplitude) > MODEL.maxDose)) ||
      !["measured", "norm"].includes(concept.unit) ||
      typeof concept.locked !== "boolean" ||
      typeof concept.cumulative !== "boolean" ||
      typeof concept.enabled !== "boolean"
    )
      throw new Error("Invalid concept.");
    let amplitude = concept.amplitude ?? 1;
    let gains = [...concept.gains];
    if (amplitude < 0) {
      gains = gains.map((gain) => -gain);
      amplitude = -amplitude;
    }
    if (amplitude > 1) {
      gains = gains.map((gain) => Math.max(-MODEL.maxDose, Math.min(MODEL.maxDose, gain * amplitude)));
      amplitude = 1;
    }
    return {
      word: concept.word.trim(),
      gains,
      amplitude: Math.max(1e-4, amplitude),
      unit: concept.unit,
      locked: concept.locked,
      cumulative: concept.cumulative,
      enabled: concept.enabled,
    };
  });
}

function createRecipe(state) {
  return {
    schemaVersion: 1,
    modelId: MODEL.id,
    quantization: MODEL.quantization,
    intervention: {
      ...INTERVENTION,
      neurons: copy(state.neurons),
      concepts: copy(state.concepts ?? []),
    },
  };
}

function parseRecipe(json) {
  const recipe = JSON.parse(json);
  if (
    !recipe ||
    recipe.schemaVersion !== 1 ||
    recipe.modelId !== MODEL.id ||
    Object.entries(INTERVENTION).some(([key, value]) => recipe.intervention?.[key] !== value)
  )
    throw new Error("Choose a Neuron Studio v1 recipe for Qwen3.5-4B.");
  return {
    neurons: validateNeurons(recipe.intervention.neurons),
    concepts: validateConcepts(recipe.intervention.concepts),
  };
}

function loadState(storage) {
  const defaults = {
    neurons: [],
    concepts: [],
    layer: 14,
    neuron: 0,
    settings: {
      ...DEFAULT_SETTINGS,
    },
    prompt: "",
  };
  try {
    const saved = JSON.parse((storage ?? globalThis.localStorage).getItem(STORAGE_KEY));
    if (!saved) return defaults;
    const neurons = validateNeurons(saved.neurons);
    let concepts;
    try {
      concepts = validateConcepts(saved.concepts);
    } catch {
      concepts = [];
    }
    return {
      neurons,
      concepts,
      layer: isIntegerIn(saved.layer, 0, MODEL.layers - 1) ? saved.layer : defaults.layer,
      neuron: isIntegerIn(saved.neuron, 0, MODEL.neurons - 1) ? saved.neuron : defaults.neuron,
      settings: validateSettings(saved.settings),
      prompt: typeof saved.prompt === "string" ? saved.prompt.slice(0, 20000) : "",
    };
  } catch {
    return defaults;
  }
}

function saveState(state, storage) {
  try {
    (storage ?? globalThis.localStorage).setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {}
}

class RecipeHistory {
  #entries = [];
  #limit = 50;

  get available() {
    return this.#entries.length > 0;
  }

  push(recipe) {
    this.#entries.push(copy(recipe));
    if (this.#entries.length > this.#limit) this.#entries.shift();
  }

  undo() {
    return this.#entries.pop();
  }
}
export {
  MODEL,
  SAMPLES,
  DEFAULT_SETTINGS,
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
  loadState,
  saveState,
  RecipeHistory,
};
