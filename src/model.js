import { $, createToast } from "./ui.js";
import { MODEL, MODELS } from "./models.js";
const activeNeurons = (neurons) =>
  neurons.filter(({ enabled, dose, mode }) => enabled && dose !== (mode === "mul" ? 1 : 0));

export function additiveLayers(neurons) {
  return [
    ...new Set(
      activeNeurons(neurons)
        .filter(({ mode }) => mode === "add")
        .map(({ layer }) => layer),
    ),
  ];
}

export function normalizeEdits(neurons, medians, columnNorms) {
  return activeNeurons(neurons).map(({ layer, neuron, dose, mode }) => {
    if (mode === "mul") return { layer, neuron, scale: dose, offset: 0 };
    const median = medians[layer];
    const norm = columnNorms(layer)?.[neuron];
    if (median === undefined || norm === undefined)
      throw new RangeError(`L${layer} N${neuron} is outside the model`);
    if (!(norm > 0))
      throw new Error(
        `L${layer} N${neuron} has an all-zero down_proj column, so an additive dose cannot be normalized`,
      );
    return { layer, neuron, scale: 1, offset: (dose * median) / norm };
  });
}

export function addConceptBias(output, concept, vectors, medians) {
  const target = (layer) => {
    const vector = vectors[layer];
    if (concept.unit !== "norm") return vector;
    const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0)) || 1;
    const scale = medians[layer] / norm;
    return vector.map((value) => value * scale);
  };
  const add = (layer, vector, gain) => {
    const bias = (output[layer] ??= new Float32Array(vector.length));
    for (let i = 0; i < vector.length; i++) bias[i] += gain * vector[i];
  };
  for (let layer = 0; layer < vectors.length; layer++) {
    const amplitude = concept.amplitude ?? 1;
    const gain = (concept.gains[layer] ?? 0) * amplitude;
    const previous = concept.cumulative && layer > 0 ? (concept.gains[layer - 1] ?? 0) * amplitude : 0;
    if (gain) add(layer, target(layer), gain);
    if (previous) add(layer, target(layer - 1), -previous);
  }
}

async function conceptBiases(model, concepts, signal) {
  const active = concepts.filter(
    (concept) =>
      concept.enabled && (concept.amplitude ?? 1) !== 0 && concept.gains.some((gain) => gain !== 0),
  );
  if (!active.length) return null;
  const output = [];
  for (const concept of active) {
    const { vectors } = await model.concept_vectors(concept.word, { signal });
    addConceptBias(output, concept, vectors, model.residual_norm_medians);
  }
  return output;
}

const formatBytes = (bytes) => `${(bytes / 1e9).toFixed(2)} GB`;
function progressMessage(progress) {
  if (progress.kind === "tensors" && progress.total) return null;
  if (progress.kind === "bytes" && progress.total) {
    return `${progress.message ?? "Streaming weights"} · ${formatBytes(progress.loaded ?? 0)} / ${formatBytes(progress.total)}`;
  }
  return progress.message ?? progress.status;
}

export function connectModel(studio) {
  const loadButton = $("#load-model");
  const loadStatus = $("#load-status");
  const loadProgress = $("#load-progress");
  const modelState = $("#model-state");
  const modelSelect = $("#model-select");
  const toast = createToast($("#toast"));
  for (const profile of MODELS) {
    const option = document.createElement("option");
    option.value = profile.key;
    option.textContent = `${profile.label} · ${profile.download}`;
    modelSelect.append(option);
  }
  modelSelect.value = MODEL.key;
  modelSelect.addEventListener("change", () => {
    if (modelSelect.value === MODEL.key) return;
    const url = new URL(location.href);
    url.searchParams.set("model", modelSelect.value);
    location.assign(url);
  });
  let model = null,
    session = null,
    loading = null,
    baselineCache = null;
  let jobs = Promise.resolve();

  function enqueue(job) {
    const result = jobs.then(job);
    jobs = result.catch(() => {});
    return result;
  }

  function showStatus(status, message, fraction = null) {
    document.body.classList.toggle("model-ready", status === "ready");
    modelState.className = `model-state ${status}`;
    loadStatus.textContent = message;
    $("#model-menu-status").textContent = message;
    loadButton.title = `${MODEL.label} · ${MODEL.download}`;
    loadProgress.hidden = status !== "loading";
    loadProgress.style.setProperty("--fraction", String(fraction ?? 0));
    loadProgress.classList.toggle("indeterminate", fraction === null);
    loadButton.hidden = status === "ready";
    loadButton.textContent = status === "loading" ? "Cancel" : "Load model";
  }

  async function loadModel() {
    if (loading) return loading.abort();
    const controller = (loading = new AbortController());
    showStatus("loading", "Preparing…");
    try {
      if (!globalThis.isSecureContext)
        throw new Error(
          "WebGPU needs HTTPS or localhost. On your phone, use http://localhost:5173/?model=0.8b through the ADB tunnel, not the Tailscale address.",
        );
      if (!navigator.gpu)
        throw new Error("WebGPU is unavailable on this device/browser. Try an updated Chrome or Edge.");
      const { Qwen3_5ForCausalLM } = await import("../vendor/qwen.js");
      controller.signal.throwIfAborted();
      const loaded = await Qwen3_5ForCausalLM.from_pretrained(MODEL.repository, {
        file: MODEL.file,
        maxLength: MODEL.contextLength,
        signal: controller.signal,
        onProgress(progress) {
          const message = progressMessage(progress);
          if (message !== null)
            showStatus("loading", message, progress.kind === "bytes" ? (progress.fraction ?? null) : null);
        },
      });
      try {
        controller.signal.throwIfAborted();
        const norms = await loaded.down_proj_column_norms(0);
        if (loaded.residual_norm_medians.length !== MODEL.layers || norms.length !== MODEL.neurons)
          throw new Error("The checkpoint dimensions do not match the selected model.");
        controller.signal.throwIfAborted();
      } catch (error) {
        await loaded.dispose();
        throw error;
      }
      model = loaded;
      session = loaded.create_session();
      loaded.lost.then((error) => {
        if (model !== loaded) return;
        studio.setAdapter(null);
        studio.setWeightSource(null);
        studio.setNeuronProjector(null);
        studio.setWordSearch(null);
        model = session = baselineCache = null;
        showStatus("idle", `${error.message}. Load the model again to continue.`);
        loaded.dispose().catch(() => {});
      });
      studio.setAdapter({
        runComparison: (request) => enqueue(() => (request.signal.aborted ? {} : runComparison(request))),
      });
      studio.setWeightSource((layer) => loaded.down_proj_column_norms(layer));
      studio.setNeuronProjector((layer, neuron, options) =>
        loaded.neuron_vocab_projection(layer, neuron, options),
      );
      studio.setWordSearch({
        writers: (word, options) => loaded.word_writers(word, options),
        concepts: (concept, options) => loaded.concept_writers(concept, options),
        detectors: (word, options) =>
          enqueue(() => {
            options.signal?.throwIfAborted();
            return loaded.word_detectors(word, options);
          }),
      });
      const device = loaded.deviceInfo();
      showStatus("ready", `${MODEL.label} · ready on ${device.description || device.vendor || "WebGPU"}`);
      preloadNorms();
    } catch (error) {
      const message = controller.signal.aborted
        ? "Loading cancelled."
        : `Could not load the model: ${error.message}`;
      showStatus("idle", message);
      toast(message);
    } finally {
      loading = null;
    }
  }

  function preloadNorms() {
    if (!model) return;
    for (const layer of additiveLayers(studio.getRecipe().intervention.neurons)) {
      model.down_proj_column_norms(layer).catch(() => {});
    }
  }

  async function runComparison({ prompt, recipe, settings, signal, onToken }) {
    const currentModel = model,
      currentSession = session;
    if (!currentModel || !currentSession) throw new Error("Load the model first.");

    async function generate(branch, edits, bias = null) {
      const version = studio.activityVersion();
      const captureActive = branch === "steered" ? studio.activityLayer() != null : studio.neuronCapture();
      let downstream =
        branch === "steered" &&
        captureActive &&
        studio.activityMode() === "impact" &&
        (edits.length > 0 || !!bias);
      const promptCalls = [];
      let prompted = false;
      if (downstream) currentModel.watch_inputs((ids) => promptCalls.push(ids));
      currentModel.set_neuron_edits(edits);
      currentModel.set_residual_biases(bias);
      currentModel.set_activation_observer(
        captureActive
          ? {
              layer: () => 0,
              async frame(layers, token, input) {
                if (signal.aborted) return;
                const text = currentModel.activity_token_text(token);
                if (branch !== "steered") {
                  studio.neuronFrame(
                    layers,
                    input == null ? "" : currentModel.activity_token_text(input),
                    text,
                  );
                  return;
                }
                let reference = null;
                if (downstream && input != null) {
                  if (!prompted) {
                    prompted = true;
                    currentModel.watch_inputs(null);
                  }
                  try {
                    reference = await currentModel.reference_step(
                      promptCalls,
                      input,
                      edits,
                      currentModel.contextLength,
                    );
                  } catch (error) {
                    downstream = false;
                    studio.activityError(new Error(`downstream reference failed: ${error.message}`));
                  }
                }
                if (!signal.aborted && version === studio.activityVersion())
                  studio.activityFrame(layers, token, text, reference);
              },
              error: (error) => studio.activityError(error),
            }
          : null,
      );
      currentSession.reset();
      try {
        const stream = currentSession.generate([{ role: "user", content: prompt }], {
          max_new_tokens: settings.maxNewTokens,
          do_sample: false,
          enable_thinking: false,
          ...(captureActive ? { decode_pipeline_depth: 1 } : {}),
          signal,
        });
        let text = "",
          tokenCount = 0;
        for await (const event of stream) {
          if (event.type !== "text") continue;
          text += event.text;
          onToken({ branch, delta: event.text, tokenCount: ++tokenCount });
        }
        const { usage } = await stream.result;
        return { text, tokens: usage.completion_tokens };
      } finally {
        currentModel.watch_inputs(null);
        currentModel.end_reference();
      }
    }

    let baseline;
    if (
      baselineCache?.model === currentModel &&
      baselineCache.prompt === prompt &&
      baselineCache.maxNewTokens === settings.maxNewTokens &&
      (baselineCache.captured || !studio.neuronCapture())
    ) {
      baseline = baselineCache.result;
      onToken({
        branch: "baseline",
        delta: baseline.text,
        tokenCount: baseline.tokens,
      });
    } else {
      baseline = await generate("baseline", []);
      if (!signal.aborted)
        baselineCache = {
          model: currentModel,
          prompt,
          maxNewTokens: settings.maxNewTokens,
          result: baseline,
          captured: studio.neuronCapture(),
        };
    }
    if (signal.aborted) return { baseline };
    const neurons = recipe.intervention.neurons;
    const norms = new Map(
      await Promise.all(
        additiveLayers(neurons).map(async (layer) => [
          layer,
          await currentModel.down_proj_column_norms(layer),
        ]),
      ),
    );
    const edits = normalizeEdits(neurons, currentModel.residual_norm_medians, (layer) => norms.get(layer));
    const bias = await conceptBiases(currentModel, recipe.intervention.concepts ?? [], signal);
    if (signal.aborted) return { baseline };
    if (!edits.length && !bias && studio.activityLayer() == null) {
      onToken({
        branch: "steered",
        delta: baseline.text,
        tokenCount: baseline.tokens,
      });
      return { baseline, steered: baseline };
    }
    return { baseline, steered: await generate("steered", edits, bias) };
  }

  loadButton.addEventListener("click", loadModel);
  loadButton.addEventListener("animationend", () => loadButton.classList.remove("attention"));
  window.addEventListener("neuronstudio:recipechange", preloadNorms);
  window.addEventListener("neuronstudio:comparisonrequest", () => {
    if (!loading) loadButton.classList.add("attention");
  });
  showStatus(
    "idle",
    `${MODEL.label} · ${MODEL.quantization} · ${MODEL.download}, cached after the first load · ${MODEL.contextLength.toLocaleString("en-US")} token context`,
  );
}
