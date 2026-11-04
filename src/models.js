export const MODELS = Object.freeze(
  [
    {
      key: "4b",
      id: "Qwen/Qwen3.5-4B",
      label: "Qwen3.5-4B",
      repository: "unsloth/Qwen3.5-4B-GGUF",
      file: "Qwen3.5-4B-UD-Q4_K_XL.gguf",
      quantization: "UD-Q4_K_XL",
      download: "2.91 GB",
      layers: 32,
      neurons: 9216,
      grid: 96,
      rows: 96,
      contextLength: 8192,
      storageKey: "neuron-studio-v1",
      maxInterventions: 32,
      maxDose: 3,
    },
    {
      key: "0.8b",
      id: "Qwen/Qwen3.5-0.8B",
      label: "Qwen3.5-0.8B",
      repository: "unsloth/Qwen3.5-0.8B-GGUF",
      file: "Qwen3.5-0.8B-UD-Q4_K_XL.gguf",
      quantization: "UD-Q4_K_XL",
      download: "559 MB",
      layers: 24,
      neurons: 3584,
      grid: 64,
      rows: 56,
      contextLength: 2048,
      storageKey: "neuron-studio-v1:0.8b",
      maxInterventions: 32,
      maxDose: 3,
    },
  ].map(Object.freeze),
);

export function resolveModel(search = "") {
  const key = new URLSearchParams(search).get("model");
  return MODELS.find((model) => model.key === key) ?? MODELS[0];
}

export const MODEL = resolveModel(globalThis.location?.search);
