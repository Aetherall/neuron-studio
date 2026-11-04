import { MODEL, formatDose, influence, neuronKey } from "./state.js";

const $ = (selector, root = document) => root.querySelector(selector),
  $$ = (selector, root = document) => [...root.querySelectorAll(selector)],
  icon = (name) => `<svg aria-hidden="true"><use href="#${name}"/></svg>`;

function createToast(element) {
  let timeout;
  return (message) => {
    element.textContent = message;
    element.classList.add("visible");
    clearTimeout(timeout);
    timeout = setTimeout(() => element.classList.remove("visible"), 3800);
  };
}

function bindDialogs() {
  $$("[data-close]").forEach((button) => {
    button.addEventListener("click", () => button.closest("dialog").close());
  });
  $$("dialog").forEach((dialog) =>
    dialog.addEventListener("click", (event) => {
      if (event.target !== dialog) return;
      const bounds = dialog.getBoundingClientRect();
      if (
        event.clientX < bounds.left ||
        event.clientX > bounds.right ||
        event.clientY < bounds.top ||
        event.clientY > bounds.bottom
      ) {
        dialog.close();
      }
    }),
  );
}

class SteeringRows {
  constructor(root, actions) {
    this.root = root;
    this.actions = actions;
    this.editing = null;
    root.addEventListener("click", (event) => {
      const button = event.target.closest("button[data-action]");
      if (button) this.actions[button.dataset.action]?.(button.closest("[data-key]").dataset.key);
    });
    const beginDose = (event) => {
      if (this.rendering || !event.target.matches(".dose-range, .dose-value")) return;
      const key = event.target.closest("[data-key]").dataset.key;
      if (this.editing !== key) {
        this.actions.beginDose();
        this.editing = key;
      }
    };
    root.addEventListener("input", (event) => {
      if (!event.target.matches(".dose-range, .dose-value") || event.target.value === "") return;
      beginDose(event);
      const key = event.target.closest("[data-key]").dataset.key,
        dose = Number(event.target.value);
      if (!Number.isFinite(dose)) return;
      const neuron = this.actions.dose(key, dose),
        row = event.target.closest("[data-key]");
      row.classList.toggle("negative", influence(neuron) < 0);
      $(".dose-range", row).value = neuron.dose;
      if (event.target.matches(".dose-range")) $(".dose-value", row).value = neuron.dose.toFixed(2);
    });
    root.addEventListener("change", (event) => {
      if (!event.target.matches(".dose-range, .dose-value")) return;
      const row = event.target.closest("[data-key]"),
        neuron = this.actions.endDose(row.dataset.key);
      $(".dose-value", row).value = neuron.dose.toFixed(2);
      this.editing = null;
    });
    root.addEventListener("focusout", () => {
      this.editing = null;
    });
  }

  render(neurons, selection) {
    const activeElement = document.activeElement,
      focusedKey = activeElement.closest?.("[data-key]")?.dataset.key,
      focusedAction = activeElement.dataset.action,
      focusedInput = activeElement.matches(".dose-range")
        ? ".dose-range"
        : activeElement.matches(".dose-value")
          ? ".dose-value"
          : null;
    this.rendering = true;
    this.root.replaceChildren();
    if (!neurons.length) {
      const emptyMessage = document.createElement("p");
      emptyMessage.className = "empty-steering";
      emptyMessage.textContent = "Select a point in the graph to add an intervention.";
      this.root.append(emptyMessage);
    }
    for (const neuron of neurons) {
      const row = document.createElement("article"),
        key = neuronKey(neuron),
        label = `layer ${neuron.layer} neuron ${neuron.neuron}`;
      row.dataset.key = key;
      row.className = "steering-row";
      row.classList.toggle("negative", influence(neuron) < 0);
      row.classList.toggle("off", !neuron.enabled);
      row.classList.toggle("focused", key === neuronKey(selection));
      row.innerHTML = `
        <div class="row-top">
          <i class="row-color" aria-hidden="true"></i>
          <button class="row-coordinate" data-action="select" aria-label="Explore ${label}">
            <span>L${neuron.layer}</span> N${neuron.neuron}
          </button>
          <input class="dose-value" type="number" min="-3" max="3" step="0.05"
            value="${neuron.dose.toFixed(2)}" aria-label="Dose for ${label}">
          <button class="row-switch" data-action="toggle" role="switch"
            aria-checked="${neuron.enabled}" aria-label="Enable ${label}"></button>
          <button class="row-remove icon-button" data-action="remove"
            aria-label="Remove ${label}" title="Remove neuron">${icon("close")}</button>
        </div>
        <input class="dose-range" type="range" min="-3" max="3" step="0.05"
          value="${neuron.dose}" aria-label="Adjust ${label}">
        <div class="row-bottom">
          <span>−3</span>
          <button class="row-mode" data-action="mode" aria-label="${neuron.mode === "add" ? "Additive" : "Multiply"} mode for ${label}; switch mode" title="${neuron.mode === "add" ? "Additive" : "Multiply"} mode">
            ${neuron.mode === "add" ? "Add" : "Mul"}
          </button>
          <span>+3</span>
        </div>`;
      this.root.append(row);
    }
    if (focusedKey && (focusedAction || focusedInput)) {
      const selector = focusedAction ? `[data-action="${focusedAction}"]` : focusedInput;
      this.root.querySelector(`[data-key="${focusedKey}"] ${selector}`)?.focus();
    }
    this.rendering = false;
  }
}

function updateSummary(state, selection) {
  const activeNeurons = state.neurons.filter((neuron) => neuron.enabled && influence(neuron) !== 0),
    activeConcepts = (state.concepts ?? []).filter(
      (concept) =>
        concept.enabled && (concept.amplitude ?? 1) !== 0 && concept.gains.some((gain) => gain !== 0),
    ),
    conceptSummary = (concept) => {
      const amplitude = concept.amplitude ?? 1,
        activeLayers = concept.gains.map((gain, layer) => [layer, gain]).filter(([, gain]) => gain !== 0);
      return activeLayers.length === 1
        ? `L${activeLayers[0][0]} ${Number((activeLayers[0][1] * amplitude).toPrecision(2))}`
        : concept.locked
          ? `all ${Number((concept.gains[0] * amplitude).toPrecision(2))}`
          : `${activeLayers.length} layers ×${Number(amplitude.toPrecision(2))}`;
    };
  $("#active-count").textContent = activeNeurons.length + activeConcepts.length;
  $("#collapsed-count").textContent = activeNeurons.length + activeConcepts.length;
  $("#steered-count").textContent =
    `${activeNeurons.length} NEURON${activeNeurons.length === 1 ? "" : "S"}${activeConcepts.length ? ` · ${activeConcepts.length} CONCEPT${activeConcepts.length === 1 ? "" : "S"}` : ""}`;
  $("#steered-summary").textContent =
    [
      ...activeConcepts.map((concept) => `“${concept.word}” ${conceptSummary(concept)}`),
      ...activeNeurons.map(
        (neuron) => `L${neuron.layer} ${neuron.mode === "mul" ? "×" + neuron.dose : formatDose(neuron.dose)}`,
      ),
    ].join(" · ") || "No intervention";
  const selectedNeuron = state.neurons.find((neuron) => neuronKey(neuron) === neuronKey(selection));
  $(".selection-swatch").classList.toggle("negative", selectedNeuron ? influence(selectedNeuron) < 0 : false);
  $("#add-selected").hidden = !!selectedNeuron;
}

const ABOUT = `
  <p>A minimal workspace for ${MODEL.label} neuron interventions, inspired by
    <a href="https://github.com/lyramakesmusic/neuron-explorer" target="_blank" rel="noopener noreferrer">Neuron Explorer by lyramakesmusic ↗</a>.</p>
  <p>Each layer is a ${MODEL.grid} × ${MODEL.rows} grid in index order: N0–N${MODEL.grid - 1} on the first row, N${MODEL.grid}–N${MODEL.grid * 2 - 1} on the second, through N${MODEL.neurons - 1}. Click a neuron, step with the arrows beside its label, or enter its exact index in search.</p>
  <p>Click a layer to traverse. Drag to orbit, Shift-drag to pan, and scroll or pinch to zoom. The magnifier opens detail view. Amber is positive steering, violet is negative, and silver is neutral or disabled.</p>
  <p>The heatmap shows every layer (rows) for each generated token (columns). Click a cell, or focus it and use the arrow keys, to inspect that layer and token; its strongest neurons are listed below it. The 3D map keeps full activations for recent tokens within 64 MiB; the heatmap keeps up to 4,096 tokens. The first generated token is not captured.</p>
  <p><strong>A</strong> shows live activation magnitude; each dot’s brightness is its rank within its layer. <strong>Δ</strong> runs an unsteered copy of the model on the same text alongside generation and shows how much every neuron differs from it, so it includes the downstream effects of your steering. Δ makes generation about 2× slower. Neither measures causal impact on the text.</p>
  <p><strong>N</strong> opens a card for the selected neuron. <em>Pushes up/down</em> projects its output weights through the final norm and unembedding to show which next tokens it promotes or suppresses. <em>Fires on</em> lists the generated tokens where it was most active in unsteered runs captured while the card was open.</p>
  <p><strong>W</strong> switches to down-projection weight magnitudes. Brightness shows each neuron’s percentile within its layer, not its activity or importance for a prompt.</p>
  <p><strong>Samples</strong> in Workspace options provide example recipes for the 4B model only. Neuron indices and recipes are specific to each model; changing models preserves their workspaces separately. <strong>Clear steering</strong> clears every steered neuron.</p>
  <p><strong>Runs on your device.</strong> ${MODEL.label} loads from the Hugging Face Hub (${MODEL.download}, cached after the first load) and runs on WebGPU in this tab. Your prompts never leave the page. WebGPU requires HTTPS or a localhost address; a phone can use an ADB localhost tunnel without HTTPS.</p>
  <p><code>Enter</code> Send · <code>Shift Enter</code> New line<br>
    <code>⌘ / Ctrl K</code> Find a neuron<br><code>⌘ / Ctrl Z</code> Undo<br>
    <code>Page Up / Page Down</code> Change layer<br><code>Arrow keys</code> Select adjacent neuron (canvas focused)<br>
    <code>Alt + arrows</code> Orbit · <code>R</code> Reset view</p>`;
const METHOD = `
  <p>Offsets are added to MLP activations immediately before
    <code>down_proj</code>, on every token.</p>
  <div class="formula">offset = dose × cached median(‖residual‖₂)<br>
    ÷ ‖W_down[:, neuron]‖₂</div>
  <p>Each layer’s median residual norm is measured once per load, on the unedited model,
    over a fixed reference passage’s tokens after the first. ‖W_down[:, neuron]‖ is read from
    the loaded checkpoint. Zero leaves additive steering unchanged. In multiply mode,
    one is unchanged and zero ablates the neuron.</p>
  <p>Concepts add a vector to the residual stream after a layer's MLP, on every token. v is the mean residual at a word minus the mean at 12 control words, in the same three sentences. Each concept has a gain per layer, drawn on its equalizer, times an amplitude (0.0001× to 1×, log scale) that scales the whole curve. × v uses v as measured; × ‖h‖ rescales it to the layer's median residual norm. Add puts gainₗ × vₗ in at layer ℓ. Shape treats the curve as the target shift and adds gainₗ vₗ − gainₗ₋₁ vₗ₋₁ at each layer; a flat curve counts the model's own reaction twice and overshoots.</p>
  <p>Both responses decode greedily from the same prompt, so the recipe is the only difference
    between them. Indices are zero-based.</p>`;
export { $, $$, icon, createToast, bindDialogs, SteeringRows, updateSummary, ABOUT, METHOD };
