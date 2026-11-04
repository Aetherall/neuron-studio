import {
  MODEL,
  SAMPLES,
  clampDose,
  copy,
  createRecipe,
  formatDose,
  loadState,
  neuronKey,
  parseRecipe,
  RecipeHistory,
  saveState,
  validCoordinate,
  validateSettings,
} from "./state.js";
import { COMPACT_WIDTH, GraphScene } from "./scene.js";
import { interventionStyle } from "./geometry.js";
import { SpaceAudio } from "./audio.js";
import { RuntimeController } from "./comparison.js";
import { bindWorkspaceResize } from "./workspace.js";
import {
  $ as query,
  $$ as queryAll,
  ABOUT,
  METHOD,
  bindDialogs,
  createToast,
  icon,
  SteeringRows,
  updateSummary,
} from "./ui.js";
const audio = new SpaceAudio(),
  state = loadState(),
  history = new RecipeHistory(),
  compactScreen = matchMedia(`(max-width: ${COMPACT_WIDTH}px)`),
  toast = createToast(query("#toast"));
let selection = {
    layer: state.layer,
    neuron: state.neuron,
  },
  scene = null,
  weightMode = false,
  weightSource = null,
  weightEpoch = 0,
  activityMode = null,
  impactMetric = "residual",
  flowLayout = null,
  activityData = null,
  activityRun = 0,
  activityFrames = [],
  activityFollow = true,
  activitySequence = 0,
  activityBytes = 0,
  activityNormQueue = Promise.resolve(),
  activityScheduled = false,
  heatmapOffset = 0,
  heatmapPinned = false,
  heatmapLayout = null,
  heatmapBuffer = null,
  neuronCardOpen = false,
  neuronProjector = null,
  projectionCache = new Map(),
  projectionJob = null,
  cardScheduled = false,
  wordOpen = false,
  wordSearch = null,
  wordJob = null,
  niScores = null,
  niValues = null,
  niContexts = null,
  niContextList = [],
  niTokens = 0,
  niRunText = "";
const weightCache = new Map(),
  activityNorms = new Map();
const layerSelections = new Map();
let layerPickerPinned = false,
  layerPickerTimer;
const getRecipe = () => createRecipe(state),
  emit = (e, o) =>
    window.dispatchEvent(
      new CustomEvent(`neuronstudio:${e}`, {
        detail: o,
      }),
    ),
  findNeuron = (e) => state.neurons.find((o) => neuronKey(o) === e),
  steeringRows = new SteeringRows(query("#steering-rows"), {
    select(e) {
      const o = findNeuron(e);
      selectNeuron(o.layer, o.neuron);
    },
    toggle: (e) =>
      editRecipe(() => {
        findNeuron(e).enabled = !findNeuron(e).enabled;
      }),
    remove: (e) =>
      editRecipe(() => {
        state.neurons = state.neurons.filter((o) => neuronKey(o) !== e);
      }),
    mode: (e) =>
      editRecipe(() => {
        const o = findNeuron(e);
        o.mode = o.mode === "add" ? "mul" : "add";
        o.dose = o.mode === "mul" ? 1 : 0;
      }),
    beginDose() {
      history.push(snapshot());
      updateUndo();
    },
    dose(e, o) {
      const c = findNeuron(e);
      return ((c.dose = clampDose(o)), recipeChanged(false), c);
    },
    endDose: (e) => findNeuron(e),
  });
function updateUndo() {
  query("#undo").disabled = !history.available;
  query("#reset-recipe").disabled = state.neurons.length === 0;
}
function recipeChanged(render = true) {
  saveState(state);
  render && (steeringRows.render(state.neurons, selection), renderConcepts());
  updateSummary(state, selection);
  updateUndo();
  updateStrength();
  updateSamples();
  scene?.setNeurons(state.neurons);
  emit("recipechange", getRecipe());
}
function snapshot() {
  return {
    neurons: state.neurons,
    concepts: state.concepts,
  };
}
function editRecipe(change) {
  history.push(snapshot());
  change();
  recipeChanged();
}
function showSteering(open) {
  query("#inspector").hidden = !open;
  query("#inspector-resize").hidden = !open;
  query("#inspector-toggle").setAttribute("aria-expanded", String(open));
  query("#steering-panel").hidden = !open;
  open && requestAnimationFrame(() => queryAll("#concept-rows [data-index]").forEach(drawEq));
  query("#expand-panel").hidden = false;
  open && showExploreMenu(false);
  query("#expand-panel").setAttribute("aria-expanded", String(open));
  document.body.classList.toggle("panel-open", open);
  if (open && compactScreen.matches) {
    query("#mobile-context").hidden = false;
    query("#inspector").scrollIntoView({ block: "start" });
  }
  open || showRecipeMenu(false);
}
function showExploration(open) {
  if (open && !wordOpen && !neuronCardOpen && !weightMode && !activityMode) {
    wordOpen = true;
    query("#word-panel").hidden = false;
    query("#word-view").setAttribute("aria-pressed", "true");
  }
  query("#explore-panel").hidden = !open;
  query("#explore-resize").hidden = !open;
  query("#explore-toggle").setAttribute("aria-expanded", String(open));
  document.body.classList.toggle("explore-open", open);
  if (open && compactScreen.matches) {
    query("#mobile-context").hidden = false;
    query("#explore-panel").scrollIntoView({ block: "start" });
  }
}
function updateExploration() {
  if (wordOpen || neuronCardOpen || weightMode || activityMode) showExploration(true);
}
function showExploreMenu(open) {
  const menu = query("#explore-menu");
  if (!open && menu.contains(document.activeElement)) query("#explore-menu-button").focus();
  menu.hidden = !open;
  query("#explore-menu-button").setAttribute("aria-expanded", String(open));
  document.body.classList.toggle("menu-open", open);
  if (open) {
    showSamples(false);
    query("#explore-menu button:not(:disabled)").focus();
  }
}
function showSamples(open) {
  const panel = query("#samples-panel");
  if (!open && panel.contains(document.activeElement)) query("#explore-menu-button").focus();
  panel.hidden = !open;
  query("#samples-button").setAttribute("aria-expanded", String(open));
  if (open) {
    showExploreMenu(false);
    query("#sample-list button")?.focus();
  }
}
const sampleKeys = (e) => e.neurons.map(([o, c]) => `${o}:${c}`),
  isSampleActive = (e) =>
    e.neurons.every(([o, c, S]) => {
      const A = findNeuron(`${o}:${c}`);
      return A?.enabled && A.mode === "add" && A.dose === S;
    });
function toggleSample(sample) {
  const enable = !isSampleActive(sample),
    keys = new Set(sampleKeys(sample)),
    remaining = state.neurons.filter((X) => !keys.has(neuronKey(X)));
  if (enable && remaining.length + keys.size > MODEL.maxInterventions)
    return toast(`A recipe supports up to ${MODEL.maxInterventions} neurons.`);
  editRecipe(() => {
    state.neurons = enable
      ? [
          ...remaining,
          ...sample.neurons.map(([X, B, Y]) => ({
            layer: X,
            neuron: B,
            dose: Y,
            mode: "add",
            enabled: true,
          })),
        ]
      : remaining;
  });
  const [layer, neuron] = sample.neurons[0];
  enable && selectNeuron(layer, neuron);
}
function updateSamples() {
  const buttons = query("#sample-list").children;
  let count = 0;
  SAMPLES.forEach((c, S) => {
    const A = isSampleActive(c);
    count += A;
    buttons[S].setAttribute("aria-checked", String(A));
  });
  query("#samples-count").textContent = count;
  query("#samples-count").hidden = count === 0;
}
function showRecipeMenu(open) {
  const menu = query("#recipe-menu");
  if (open) {
    const actions = query(".recipe-actions").getBoundingClientRect(),
      bounds = query(".workspace").getBoundingClientRect(),
      above = actions.top - bounds.top - 8,
      below = bounds.bottom - actions.bottom - 8;
    menu.classList.toggle("opens-below", below > above);
    menu.style.setProperty("--recipe-menu-space", `${Math.max(44, above, below)}px`);
  }
  menu.hidden = !open;
  query("#recipe-menu-button").setAttribute("aria-expanded", String(open));
}
function updateWeights() {
  const epoch = ++weightEpoch,
    layer = selection.layer;
  scene?.setWeights(weightMode, layer, null);
  if (!weightMode) return;
  const detail = query("#weight-detail");
  if (!weightSource) {
    detail.textContent = "Load the model to inspect weights.";
    return;
  }
  detail.textContent = `Loading layer ${layer} weights…`;
  let request = weightCache.get(layer);
  if (!request) {
    const source = weightSource;
    request = source(layer).then((norms) => {
      const sorted = Array.from(norms).sort((a, b) => a - b),
        ranks = Float32Array.from(norms, (value) => {
          let lo = 0,
            hi = sorted.length;
          while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            sorted[mid] <= value ? (lo = mid + 1) : (hi = mid);
          }
          return lo / sorted.length;
        });
      return {
        norms,
        ranks,
      };
    });
    weightCache.set(layer, request);
    request.catch(() => {
      if (weightCache.get(layer) === request) weightCache.delete(layer);
    });
  }
  request.then(
    ({ norms, ranks }) => {
      if (epoch !== weightEpoch || !weightMode || layer !== selection.layer) return;
      scene?.setWeights(true, layer, ranks);
      detail.textContent = `L${layer} N${selection.neuron} · norm ${norms[selection.neuron].toPrecision(4)} · ${(ranks[selection.neuron] * 100).toFixed(1)}th percentile`;
    },
    (error) => {
      if (epoch === weightEpoch && weightMode)
        detail.textContent = `Could not load weights: ${error.message}`;
    },
  );
}
function refreshActivityPicker() {
  let select = query("#activity-token");
  query("#activity-picker").hidden = query("#activity-heatmap-panel").hidden = !activityMode;
  query("#impact-metric").hidden = query("#flow-panel").hidden = activityMode !== "impact";
  query("#weight-info").classList.toggle("activity-open", !!activityMode);
  if (!activityMode) return;
  if (activityFollow || !activityFrames.includes(activityData)) activityData = activityFrames.at(-1) ?? null;
  select.disabled = !activityData;
  activityData && (select.value = String(activityData.id));
  query("#activity-follow").checked = activityFollow;
}
function pickerAppend(frame) {
  let select = query("#activity-token"),
    option = document.createElement("option");
  select.dataset.empty === "1" && (select.replaceChildren(), delete select.dataset.empty);
  option.value = String(frame.id);
  option.textContent = `${frame.id}. ${frame.text || `[special ${frame.token}]`}`;
  select.append(option);
}
function clearActivityHistory() {
  activityFrames = [];
  activityData = null;
  activityFollow = true;
  activitySequence = 0;
  activityBytes = 0;
  heatmapOffset = 0;
  heatmapPinned = false;
  let select = query("#activity-token");
  select.replaceChildren(new Option("No tokens captured"));
  select.dataset.empty = "1";
  refreshActivityPicker();
  drawHeatmap();
}
function activityNormRequest(layer) {
  let entry = activityNorms.get(layer);
  if (entry) return entry;
  let source = weightSource;
  entry = {
    values: null,
    error: null,
  };
  entry.promise = activityNormQueue
    .then(() => source(layer))
    .then(
      (values) => {
        if (weightSource !== source || activityNorms.get(layer) !== entry) return;
        entry.values = values;
        for (const frame of activityFrames) summarizeFrame(frame);
        scheduleActivity();
      },
      (error) => {
        entry.error = error;
        if (weightSource === source && activityMode && selection.layer === layer)
          query("#weight-detail").textContent = `Could not load weights: ${error.message}`;
      },
    );
  activityNormQueue = entry.promise.catch(() => {});
  activityNorms.set(layer, entry);
  return entry;
}
function residualFlow(steered, reference) {
  if (!steered || !reference || steered.length !== reference.length) return null;
  let H = steered.length / (2 * MODEL.layers),
    dot = (a, b) => {
      let x = 0;
      for (let j = 0; j < H; j++) x += a[j] * b[j];
      return x;
    },
    delta = (k) => {
      let d = new Float32Array(H),
        o = k * H;
      for (let j = 0; j < H; j++) d[j] = steered[o + j] - reference[o + j];
      return d;
    },
    mid = [],
    post = [],
    refNorm = new Float32Array(MODEL.layers),
    src = -1;
  for (let i = 0; i < MODEL.layers; i++) {
    mid.push(delta(2 * i));
    post.push(delta(2 * i + 1));
    let n = 0,
      o = (2 * i + 1) * H;
    for (let j = 0; j < H; j++) n += reference[o + j] ** 2;
    refNorm[i] = Math.sqrt(n);
  }
  for (let i = 0; i < MODEL.layers && src < 0; i++)
    Math.sqrt(dot(post[i], post[i])) > 1e-5 * refNorm[i] && (src = i);
  let flow = {
    src,
    rel: new Float32Array(MODEL.layers),
    size: new Float32Array(MODEL.layers),
    cos: new Float32Array(MODEL.layers),
    kept: new Float32Array(MODEL.layers),
    attn: new Float32Array(MODEL.layers),
    mlp: new Float32Array(MODEL.layers),
    attnSize: new Float32Array(MODEL.layers),
    mlpSize: new Float32Array(MODEL.layers),
  };
  if (src < 0) return flow;
  let n0 = Math.sqrt(dot(post[src], post[src])),
    u = Float32Array.from(post[src], (x) => x / n0),
    zero = new Float32Array(H);
  for (let i = 0; i < MODEL.layers; i++) {
    let p = post[i],
      m = mid[i],
      prev = i ? post[i - 1] : zero,
      pn = Math.sqrt(dot(p, p)),
      along = dot(p, u),
      a = 0,
      b = 0,
      an = 0,
      bn = 0;
    for (let j = 0; j < H; j++) {
      let x = m[j] - prev[j],
        y = p[j] - m[j];
      an += x * x;
      bn += y * y;
      a += x * u[j];
      b += y * u[j];
    }
    flow.rel[i] = refNorm[i] ? pn / refNorm[i] : 0;
    flow.size[i] = pn / n0;
    flow.cos[i] = pn ? along / pn : 0;
    flow.kept[i] = along / n0;
    flow.attn[i] = a / n0;
    flow.mlp[i] = b / n0;
    flow.attnSize[i] = Math.sqrt(an) / n0;
    flow.mlpSize[i] = Math.sqrt(bn) / n0;
  }
  return flow;
}
function heatmapMode() {
  return activityMode === "impact" && impactMetric === "residual" ? "residual" : activityMode;
}
function flowColor(cos, u = 1) {
  let w = (1 - cos) / 2,
    warm = [255, 174, 101],
    cool = [120, 180, 235];
  return warm.map((c, j) => Math.round((c + (cool[j] - c) * w) * u + 18 * (1 - u)));
}
function drawFlow() {
  let canvas = query("#flow-chart"),
    summary = query("#flow-summary"),
    width = canvas.clientWidth;
  if (activityMode !== "impact" || !width) return;
  let flow = activityData?.flow,
    dpr = devicePixelRatio || 1,
    labelW = 26,
    height = 132,
    topH = 40,
    gap = 10,
    axisH = 12,
    botH = height - topH - gap - axisH,
    cw = (width - labelW) / MODEL.layers;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  let ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  flowLayout = null;
  if (!flow || flow.src < 0) {
    summary.textContent = !activityData
      ? "Waiting for tokens."
      : !flow
        ? `Token ${activityData.id}: no unsteered reference (the first token comes from prefill).`
        : `Token ${activityData.id}: steering left the residual stream unchanged.`;
    return;
  }
  let relMax = Math.max(1e-9, ...flow.rel),
    scale = 0.02;
  for (let i = 0; i < MODEL.layers; i++)
    i !== flow.src && (scale = Math.max(scale, Math.abs(flow.attn[i]), Math.abs(flow.mlp[i])));
  let y0 = topH + gap + botH / 2;
  ctx.fillStyle = "#ffffff0d";
  ctx.fillRect(labelW + selection.layer * cw, 0, cw, height - axisH);
  for (let i = 0; i < MODEL.layers; i++) {
    let x = labelW + i * cw,
      h = (flow.rel[i] / relMax) * (topH - 2);
    ctx.fillStyle = `rgb(${flowColor(flow.cos[i])})`;
    ctx.fillRect(x + cw * 0.15, topH - h, cw * 0.7, h);
    for (const [v, dx, color] of [
      [flow.attn[i], 0.12, "#5ec8c0"],
      [flow.mlp[i], 0.52, "#f0b050"],
    ]) {
      if (!v) continue;
      let k = Math.max(-1, Math.min(1, v / scale)),
        bh = (k * botH) / 2;
      ctx.fillStyle = color;
      ctx.fillRect(x + cw * dx, bh > 0 ? y0 - bh : y0, cw * 0.36, Math.abs(bh));
      Math.abs(v) > scale &&
        ((ctx.fillStyle = "#fff"),
        ctx.fillRect(x + cw * dx, bh > 0 ? y0 - bh : y0 + Math.abs(bh) - 2, cw * 0.36, 2));
    }
  }
  ctx.strokeStyle = "#ffffff40";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(labelW, y0 + 0.5);
  ctx.lineTo(width, y0 + 0.5);
  ctx.stroke();
  ctx.font = "9px monospace";
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#8a8a90";
  ctx.fillText("Δh", labelW - 4, topH / 2);
  ctx.fillText("with", labelW - 4, topH + gap + 8);
  ctx.fillText("vs", labelW - 4, height - axisH - 8);
  ctx.textAlign = "center";
  ctx.textBaseline = "bottom";
  for (const i of Array.from({ length: 5 }, (_, index) =>
    Math.min(MODEL.layers - 1, Math.floor((index * MODEL.layers) / 4)),
  )) {
    ctx.fillStyle = i === selection.layer ? "#e8e8ea" : "#6f6f75";
    ctx.textAlign = i === MODEL.layers - 1 ? "right" : "center";
    ctx.fillText(`L${i}`, i === MODEL.layers - 1 ? width : labelW + (i + 0.5) * cw, height);
  }
  ctx.textAlign = "center";
  ctx.fillStyle = "#fff";
  ctx.fillText("edit", labelW + (flow.src + 0.5) * cw, topH + gap + 9);
  flowLayout = {
    labelW,
    cw,
  };
  let last = MODEL.layers - 1,
    kept = flow.kept[last],
    other = Math.sqrt(Math.max(0, flow.size[last] ** 2 - kept ** 2)),
    parts = [];
  for (let i = flow.src + 1; i < MODEL.layers; i++)
    parts.push(
      {
        i,
        kind: "attention",
        v: flow.attn[i],
      },
      {
        i,
        kind: "MLP",
        v: flow.mlp[i],
      },
    );
  let best = parts.reduce((m, p) => (p.v > (m?.v ?? 0) ? p : m), null),
    worst = parts.reduce((m, p) => (p.v < (m?.v ?? 0) ? p : m), null),
    f = (v) => v.toFixed(2);
  summary.textContent = `Token ${activityData.id}: the edit enters at L${flow.src}. By L${last} the residual differs by ${(flow.rel[last] * 100).toFixed(1)}% of its norm — ${f(kept)}× the edit along its own direction, ${f(other)}× in other directions.${best ? ` Most reinforcing: L${best.i} ${best.kind} (+${f(best.v)}).` : ""}${worst ? ` Most cancelling: L${worst.i} ${worst.kind} (${f(worst.v)}).` : ""}`;
}
function flowLayer(event) {
  let l = flowLayout;
  if (!l) return null;
  let col = Math.floor((event.clientX - query("#flow-chart").getBoundingClientRect().left - l.labelW) / l.cw);
  return col >= 0 && col < MODEL.layers ? col : null;
}
function pushTop(list, neuron, score) {
  if (list.length === 6 && score <= list[5].score) return;
  let k = list.findIndex((item) => score > item.score);
  k < 0
    ? list.push({
        neuron,
        score,
      })
    : list.splice(k, 0, {
        neuron,
        score,
      });
  list.length > 6 && list.pop();
}
function summarizeFrame(frame) {
  if (!frame.layers) return;
  for (let i = 0; i < MODEL.layers; i++) {
    if (!Number.isNaN(frame.cells.activity[i])) continue;
    let norms = activityNorms.get(i)?.values,
      data = frame.layers[i];
    if (!norms || !data) continue;
    let sumA = 0,
      sumI = 0,
      topA = [],
      topI = [];
    for (let j = 0; j < norms.length; j++) {
      let a = Math.abs(data.after[j]) * norms[j],
        d = Math.abs(data.after[j] - (frame.ref ? frame.ref[i][j] : data.before[j])) * norms[j];
      Number.isFinite(a) && ((sumA += a), pushTop(topA, j, a));
      Number.isFinite(d) && d > 0 && ((sumI += d), pushTop(topI, j, d));
    }
    frame.cells.activity[i] = sumA / norms.length;
    frame.cells.impact[i] = sumI / norms.length;
    frame.top.activity[i] = topA;
    frame.top.impact[i] = topI;
  }
}
function scheduleActivity() {
  activityScheduled ||
    ((activityScheduled = true),
    requestAnimationFrame(() => {
      activityScheduled = false;
      updateActivity();
    }));
}
function renderActivityTop(frame) {
  let root = query("#activity-top");
  if ((root.replaceChildren(), !frame)) return;
  let list = frame.top[activityMode][selection.layer];
  if (!list) {
    root.textContent = `L${selection.layer}: waiting for weights`;
    return;
  }
  if (!list.length) {
    root.textContent =
      activityMode === "impact" ? `L${selection.layer}: no intervention` : `L${selection.layer}: no activity`;
    return;
  }
  let label = document.createElement("span");
  label.textContent = `L${selection.layer} top`;
  root.append(label);
  for (const { neuron, score } of list) {
    let button = document.createElement("button");
    button.type = "button";
    button.textContent = `N${neuron} ${score.toPrecision(3)}`;
    button.title = `Select L${selection.layer} N${neuron}`;
    button.setAttribute("aria-pressed", String(neuron === selection.neuron));
    button.onclick = () => selectNeuron(selection.layer, neuron);
    root.append(button);
  }
}
function drawHeatmap() {
  let canvas = query("#activity-heatmap"),
    range = query("#activity-heatmap-range"),
    width = canvas.clientWidth;
  if (!activityMode || !width) return;
  let dpr = devicePixelRatio || 1,
    labelW = 26,
    top = 4,
    ch = 6,
    height = top * 2 + MODEL.layers * ch,
    n = activityFrames.length,
    cw = n ? Math.max(4, Math.min(20, Math.floor((width - labelW) / n))) : 20,
    cols = Math.max(1, Math.floor((width - labelW) / cw)),
    index = activityFrames.indexOf(activityData);
  heatmapPinned ||
    (activityFollow || index < 0
      ? (heatmapOffset = n - cols)
      : (index < heatmapOffset || index >= heatmapOffset + cols) &&
        (heatmapOffset = index - Math.floor(cols / 2)));
  heatmapOffset = Math.max(0, Math.min(heatmapOffset, n - cols));
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  let ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  let mode = heatmapMode(),
    rowMax = new Float32Array(MODEL.layers),
    globalMax = 0;
  for (const frame of activityFrames) {
    let cells = frame.cells[mode];
    for (let i = 0; i < MODEL.layers; i++) {
      let v = cells[i];
      v > rowMax[i] && (rowMax[i] = v);
      v > globalMax && (globalMax = v);
    }
  }
  let visible = activityFrames.slice(heatmapOffset, heatmapOffset + cols),
    stops =
      mode === "impact"
        ? [
            [18, 18, 22],
            [150, 80, 40],
            [255, 174, 101],
            [255, 240, 215],
          ]
        : [
            [18, 18, 22],
            [40, 80, 130],
            [120, 180, 235],
            [235, 245, 255],
          ];
  if (visible.length) {
    let image = new ImageData(visible.length, MODEL.layers);
    visible.forEach((frame, x) => {
      for (let i = 0; i < MODEL.layers; i++) {
        let v = frame.cells[mode][i],
          o = (i * visible.length + x) * 4,
          color = [34, 34, 40];
        if (!Number.isNaN(v)) {
          let scale = mode === "activity" ? rowMax[i] : globalMax,
            u = scale > 0 ? Math.sqrt(Math.min(1, v / scale)) : 0,
            q = u * 3,
            k = Math.min(2, Math.floor(q)),
            f = q - k;
          color =
            mode === "residual"
              ? flowColor(frame.flow?.cos[i] ?? 1, u)
              : stops[k].map((c, j) => c + (stops[k + 1][j] - c) * f);
        }
        image.data[o] = color[0];
        image.data[o + 1] = color[1];
        image.data[o + 2] = color[2];
        image.data[o + 3] = 255;
      }
    });
    let buffer = (heatmapBuffer ??= document.createElement("canvas"));
    buffer.width = visible.length;
    buffer.height = MODEL.layers;
    buffer.getContext("2d").putImageData(image, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(buffer, labelW, top, visible.length * cw, MODEL.layers * ch);
    ctx.strokeStyle = "#ffffff80";
    ctx.lineWidth = 1;
    ctx.strokeRect(labelW + 0.5, top + selection.layer * ch + 0.5, visible.length * cw - 1, ch - 1);
    let column = index - heatmapOffset;
    column >= 0 &&
      column < visible.length &&
      ((ctx.strokeStyle = "#fff"),
      ctx.strokeRect(labelW + column * cw + 0.5, top + 0.5, cw - 1, MODEL.layers * ch - 1));
  }
  ctx.font = "9px monospace";
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  for (const i of Array.from({ length: 5 }, (_, index) =>
    Math.min(MODEL.layers - 1, Math.floor((index * MODEL.layers) / 4)),
  ))
    Math.abs(i - selection.layer) > 2 &&
      ((ctx.fillStyle = "#6f6f75"), ctx.fillText(`L${i}`, labelW - 4, top + i * ch + ch / 2));
  ctx.fillStyle = "#e8e8ea";
  ctx.fillText(`L${selection.layer}`, labelW - 4, top + selection.layer * ch + ch / 2);
  heatmapLayout = {
    labelW,
    top,
    ch,
    cw,
    count: visible.length,
    cols,
  };
  range.textContent = visible.length
    ? `Tokens ${visible[0].id}–${visible.at(-1).id}${n > cols ? " · scroll to pan" : ""}`
    : "Waiting for tokens";
  drawFlow();
}
function heatmapCell(event) {
  let l = heatmapLayout;
  if (!l) return null;
  let rect = query("#activity-heatmap").getBoundingClientRect(),
    col = Math.floor((event.clientX - rect.left - l.labelW) / l.cw),
    row = Math.floor((event.clientY - rect.top - l.top) / l.ch);
  return col < 0 || col >= l.count || row < 0 || row >= MODEL.layers
    ? null
    : {
        frame: activityFrames[heatmapOffset + col],
        layer: row,
      };
}
function selectActivityCell(frame, layer) {
  frame && ((activityFollow = false), (activityData = frame), (heatmapPinned = false));
  layer !== selection.layer && layer >= 0 && layer < MODEL.layers ? selectLayer(layer) : updateActivity();
}
function updateActivity() {
  refreshActivityPicker();
  let layer = selection.layer;
  if (!activityMode) {
    scene?.setWeightLayers(false, null);
    return;
  }
  let detail = query("#weight-detail");
  if (!weightSource) {
    scene?.setWeightLayers(true, null);
    renderActivityTop(null);
    drawHeatmap();
    detail.textContent = "Load the model to inspect activity.";
    return;
  }
  for (const i of [
    layer,
    ...Array.from(
      {
        length: MODEL.layers,
      },
      (_, j) => j,
    ),
  ])
    activityNormRequest(i);
  let count = [...activityNorms.values()].filter((entry) => entry.values).length,
    loading = count < MODEL.layers ? ` · weights ${count}/${MODEL.layers}` : "";
  if (!activityData) {
    scene?.setWeightLayers(true, null);
    renderActivityTop(null);
    drawHeatmap();
    detail.textContent = "Run a comparison; activity appears after the first steered token" + loading;
    return;
  }
  let frame = activityData,
    ranks = new Map(),
    tops = new Map(),
    selected = null;
  if (frame.layers)
    for (let i = 0; i < MODEL.layers; i++) {
      let norms = activityNorms.get(i)?.values,
        data = frame.layers[i];
      if (!norms || !data) continue;
      let base = activityMode === "activity" ? null : (frame.ref?.[i] ?? data.before),
        scores = Float32Array.from(norms, (norm, j) => {
          let v = Math.abs(base ? data.after[j] - base[j] : data.after[j]) * norm;
          return Number.isFinite(v) ? v : 0;
        }),
        sorted = Float32Array.from(scores).sort(),
        n = sorted.length,
        bright = new Float32Array(n),
        top = [];
      for (let j = 0; j < n; j++) {
        let v = scores[j];
        if (!(v > 0)) continue;
        let lo = 0,
          hi = n;
        for (; lo < hi;) {
          let mid = (lo + hi) >>> 1;
          sorted[mid] <= v ? (lo = mid + 1) : (hi = mid);
        }
        let p = lo / n;
        bright[j] = p ** 12;
        p >= 0.99 && top.push(j);
      }
      ranks.set(i, bright);
      tops.set(i, top);
      i === layer && (selected = scores[selection.neuron]);
    }
  scene?.setWeightLayers(true, ranks, tops, 0.03);
  renderActivityTop(frame);
  drawHeatmap();
  detail.textContent = frame.layers
    ? selected === null
      ? `Loading layer ${layer} weights…${loading}`
      : `L${layer} N${selection.neuron} · ${selected.toPrecision(4)} · token ${frame.id}${activityMode === "impact" && !frame.ref ? " · direct only" : ""}${loading}`
    : `Token ${frame.id} · map data evicted; heatmap and top neurons remain${loading}`;
}
function neuronIndexReset() {
  niScores = niValues = niContexts = null;
  niContextList = [];
  niTokens = 0;
  niRunText = "";
}
function neuronIndexAdd(layers, inputText, nextText) {
  let width = layers[0]?.before.length ?? 0;
  if (!width) return;
  niScores ||
    ((niScores = new Float32Array(layers.length * width * 5)),
    (niValues = new Float32Array(niScores.length)),
    (niContexts = new Int32Array(niScores.length).fill(-1)));
  niRunText = (niRunText + inputText).slice(-80);
  let id = niContextList.length;
  niContextList.push({
    text: niRunText,
    input: inputText,
    next: nextText,
  });
  niTokens++;
  for (let i = 0; i < layers.length; i++) {
    let before = layers[i].before;
    for (let j = 0; j < width; j++) {
      let v = before[j],
        m = v < 0 ? -v : v,
        base = (i * width + j) * 5;
      if (!(m > niScores[base + 4])) continue;
      let k = 4;
      for (; k > 0 && m > niScores[base + k - 1]; k--) {
        niScores[base + k] = niScores[base + k - 1];
        niValues[base + k] = niValues[base + k - 1];
        niContexts[base + k] = niContexts[base + k - 1];
      }
      niScores[base + k] = m;
      niValues[base + k] = v;
      niContexts[base + k] = id;
    }
  }
  if (niContextList.length > 5e4) {
    let used = new Map(),
      list = [];
    for (let x = 0; x < niContexts.length; x++) {
      let c = niContexts[x];
      if (c < 0) continue;
      let n = used.get(c);
      n === void 0 && ((n = list.length), used.set(c, n), list.push(niContextList[c]));
      niContexts[x] = n;
    }
    niContextList = list;
  }
}
function scheduleNeuronCard() {
  cardScheduled ||
    ((cardScheduled = true),
    requestAnimationFrame(() => {
      cardScheduled = false;
      updateNeuronCard();
    }));
}
function tokenChip(item) {
  let chip = document.createElement("span"),
    score = document.createElement("small");
  return (
    (chip.textContent = JSON.stringify(item.text)),
    (score.textContent = item.score.toPrecision(3)),
    (chip.title = `token ${item.id}`),
    chip.append(score),
    chip
  );
}
function updateNeuronCard() {
  let card = query("#neuron-card");
  if (((card.hidden = !neuronCardOpen), !neuronCardOpen)) return;
  let { layer, neuron } = selection,
    key = `${layer}:${neuron}`,
    status = query("#nc-projection-status");
  query("#nc-title").textContent = `L${layer} N${neuron}`;
  let cached = projectionCache.get(key);
  query("#nc-up").replaceChildren(...(cached?.up ?? []).map(tokenChip));
  query("#nc-down").replaceChildren(...(cached?.down ?? []).map(tokenChip));
  if (!neuronProjector) status.textContent = "Load the model to see what this neuron writes.";
  else if (cached)
    status.textContent = cached.error
      ? `Could not score the vocabulary: ${cached.error}`
      : "Relative logit effect per unit of positive activation; negative activation reverses it.";
  else if (projectionJob?.key !== key) {
    projectionJob?.controller.abort();
    let controller = new AbortController(),
      job = {
        key,
        controller,
      };
    projectionJob = job;
    status.textContent = "Scoring the vocabulary…";
    neuronProjector(layer, neuron, {
      signal: controller.signal,
      onProgress: (fraction) => {
        projectionJob === job &&
          selection.layer === layer &&
          selection.neuron === neuron &&
          (status.textContent = `Scoring the vocabulary… ${Math.round(fraction * 100)}%`);
      },
    })
      .then(
        (result) => {
          projectionCache.set(key, result);
          projectionCache.size > 200 && projectionCache.delete(projectionCache.keys().next().value);
        },
        (error) => {
          controller.signal.aborted ||
            projectionCache.set(key, {
              up: [],
              down: [],
              error: error.message,
            });
        },
      )
      .finally(() => {
        projectionJob === job && ((projectionJob = null), scheduleNeuronCard());
      });
  }
  let list = query("#nc-contexts"),
    items = [];
  if (niScores) {
    let width = niScores.length / 5 / MODEL.layers,
      base = (layer * width + neuron) * 5;
    for (let k = 0; k < 5; k++) {
      let c = niContexts[base + k];
      if (c < 0) break;
      let context = niContextList[c],
        li = document.createElement("li"),
        prefix = context.text.slice(0, context.text.length - context.input.length),
        mark = document.createElement("mark"),
        next = document.createElement("small"),
        value = niValues[base + k];
      mark.textContent = context.input;
      next.textContent = ` → ${JSON.stringify(context.next)} · ${value > 0 ? "+" : "−"}${Math.abs(value).toPrecision(3)}`;
      li.append(prefix.length > 40 ? "…" + prefix.slice(-40) : prefix, mark, next);
      items.push(li);
    }
  }
  list.replaceChildren(...items);
  query("#nc-note").textContent = items.length
    ? `Strongest of ${niTokens} captured tokens from unsteered runs; highlighted token is the input, → is what came next.`
    : niTokens
      ? `Not active in ${niTokens} captured tokens yet.`
      : "Run a comparison with this card open to collect contexts. Prompt tokens and the first reply token aren't captured.";
}
const conceptViews = new Map(),
  duplicateConceptViews = new WeakMap();
let conceptViewId = 0;
function conceptView(concept) {
  const unique = state.concepts.filter((item) => item.word === concept.word).length === 1,
    views = unique ? conceptViews : duplicateConceptViews,
    key = unique ? concept.word : concept;
  if (!views.has(key)) views.set(key, { id: `concept-editor-${++conceptViewId}`, expanded: false });
  return views.get(key);
}
function renderConcepts() {
  const root = query("#concept-rows"),
    active = root.contains(document.activeElement) ? document.activeElement : null,
    activeRow = active?.closest("[data-index]"),
    activeId = activeRow?.querySelector(".concept-editor").id,
    activeIndex = Number(activeRow?.dataset.index),
    activeSelector = active?.dataset.concept
      ? `[data-concept="${active.dataset.concept}"]`
      : active?.matches(".concept-eq")
        ? ".concept-eq"
        : active?.matches(".concept-amp-bar")
          ? ".concept-amp-bar"
          : null,
    activeEqState = activeRow && eqState.get(activeRow.querySelector(".concept-eq"));
  root.replaceChildren();
  state.concepts.forEach((c, i) => {
    let row = document.createElement("article"),
      label = `concept ${c.word}`,
      view = conceptView(c);
    row.className = "steering-row concept-row";
    row.dataset.index = i;
    row.classList.toggle("off", !c.enabled);
    row.innerHTML = `<div class="row-top"><i class="row-color" aria-hidden="true"></i><button class="concept-disclosure" data-concept="disclosure" aria-expanded="${view.expanded}" aria-controls="${view.id}">${icon("chevron")}</button><button class="row-coordinate" data-concept="search" title="Show neurons for this word"><span>≈</span> <b></b></button><button class="row-switch" data-concept="toggle" role="switch" aria-checked="${c.enabled}"></button><button class="row-remove icon-button" data-concept="remove" title="Remove concept">${icon("close")}</button></div><p class="concept-summary"></p><div class="concept-editor" id="${view.id}"${view.expanded ? "" : " hidden"}><div class="concept-eqwrap"><canvas class="concept-amp-bar" tabindex="0" role="slider" aria-valuemin="0.0001" aria-valuemax="1" title="Amplitude: scales the whole curve, 0.0001× to 1× on a log scale"></canvas><canvas class="concept-eq" tabindex="0" role="slider" aria-valuemin="-2" aria-valuemax="2"></canvas></div><div class="concept-bottom"><button class="concept-lock" data-concept="lock" aria-pressed="${c.locked}" title="${c.locked ? "Locked: every layer moves together. Click to shape layers one by one" : "Unlocked: drag across the bars to draw a curve. Click to move all layers together"}">${c.locked ? "🔒" : "🔓"}</button><button class="row-mode" data-concept="unit" title="${c.unit === "measured" ? "1 = the measured word − control difference; click for residual-norm units" : "1 = one median residual norm along the concept; click for measured units"}">${c.unit === "measured" ? "× v" : "× ‖h‖"}</button><button class="row-mode" data-concept="mode" title="${c.cumulative ? "Shape: the curve is the target shift at each layer; only the change between layers is added" : "Add: each bar is added at its layer"}">${c.cumulative ? "shape" : "add"}</button><span class="concept-readout"></span><button class="row-mode" data-concept="reset" title="Set every layer to zero">zero</button></div></div>`;
    row.querySelector(".concept-disclosure").setAttribute("aria-label", `Edit ${label}`);
    row.querySelector("b").textContent = c.word;
    row.querySelector('[data-concept="search"]').setAttribute("aria-label", `Find neurons for ${c.word}`);
    row.querySelector(".row-switch").setAttribute("aria-label", `Enable ${label}`);
    row.querySelector(".row-remove").setAttribute("aria-label", `Remove ${label}`);
    row
      .querySelector(".concept-amp-bar")
      .setAttribute("aria-label", `Amplitude for ${label}. Drag up or down; arrow keys step it.`);
    row
      .querySelector(".concept-eq")
      .setAttribute(
        "aria-label",
        `Per-layer strength for ${label}. Drag to draw; arrow keys pick a layer and change it.`,
      );
    root.append(row);
    drawEq(row);
  });
  if (activeSelector) {
    const row = document.getElementById(activeId)?.closest("[data-index]"),
      fallback = root.children[Math.min(activeIndex, root.children.length - 1)],
      target = row?.querySelector(activeSelector) ?? fallback?.querySelector(".concept-disclosure");
    if (row && activeEqState) eqState.set(row.querySelector(".concept-eq"), activeEqState);
    (target ?? query("#recipe-menu-button")).focus({ preventScroll: true });
    if (row) drawEq(row);
  }
}
const eqState = new WeakMap(),
  EQ_MAX = 2;
function drawEq(row) {
  let canvas = row.querySelector(".concept-eq"),
    c = state.concepts[Number(row.dataset.index)],
    width = canvas.clientWidth;
  if (!c) return;
  const activeLayers = c.gains.filter((gain) => gain !== 0).length;
  row.querySelector(".concept-summary").textContent =
    `Amplitude ${ampText(c.amplitude)} · ${activeLayers} active ${activeLayers === 1 ? "layer" : "layers"}${c.enabled ? "" : " · disabled"}`;
  if (row.querySelector(".concept-editor").hidden || !width) return;
  let st = eqState.get(canvas) ?? {
      focus: null,
    },
    dpr = devicePixelRatio || 1,
    height = canvas.clientHeight,
    ctx = canvas.getContext("2d"),
    n = c.gains.length,
    bw = width / n,
    mid = height / 2;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = "#101013";
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = "#ffffff07";
  for (let l = 0; l < n; l += 2) ctx.fillRect(l * bw, 0, bw, height);
  ctx.fillStyle = "#ffffff12";
  ctx.fillRect(selection.layer * bw, 0, bw, height);
  for (let l = 0; l < n; l++) {
    let g = c.gains[l],
      bh = Math.max(-1, Math.min(1, g / EQ_MAX)) * (mid - 2);
    g &&
      ((ctx.fillStyle = g > 0 ? "#ffae65" : "#b9a0ff"),
      (ctx.globalAlpha = c.enabled ? 1 : 0.35),
      ctx.fillRect(l * bw + 1, bh > 0 ? mid - bh : mid, Math.max(1, bw - 2), Math.abs(bh) || 1),
      (ctx.globalAlpha = 1));
  }
  ctx.strokeStyle = "#ffffff40";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, mid + 0.5);
  ctx.lineTo(width, mid + 0.5);
  ctx.stroke();
  st.focus !== null &&
    ((ctx.strokeStyle = "#d7e8ff"), ctx.strokeRect(st.focus * bw + 0.5, 0.5, bw - 1, height - 1));
  drawAmp(row);
  let focus =
      st.focus ??
      (c.gains.findIndex((g) => g !== 0) >= 0
        ? c.gains.reduce((m, g, l) => (Math.abs(g) > Math.abs(c.gains[m]) ? l : m), 0)
        : null),
    eff = (x) => {
      let y = x * c.amplitude;
      return (y > 0 ? "+" : "") + (Math.abs(y) >= 0.01 || !y ? y.toFixed(3) : y.toPrecision(2));
    };
  row.querySelector(".concept-readout").textContent =
    st.amp || focus === null
      ? `amp ${ampText(c.amplitude)}${focus === null ? " · draw a curve" : ""}`
      : `L${focus} ${(c.gains[focus] > 0 ? "+" : "") + c.gains[focus].toFixed(2)}${c.amplitude !== 1 ? ` ${ampText(c.amplitude)} = ${eff(c.gains[focus])}` : ""}`;
  canvas.setAttribute("aria-valuenow", String(focus === null ? 0 : c.gains[focus]));
  canvas.setAttribute(
    "aria-valuetext",
    focus === null ? "all zero" : `layer ${focus}, ${c.gains[focus].toFixed(2)}`,
  );
}
const AMP_MIN = 1e-4,
  ampFraction = (a) => (Math.log10(Math.max(AMP_MIN, a)) + 4) / 4,
  ampText = (a) => `×${a >= 0.1 ? a.toFixed(2) : a >= 0.01 ? a.toFixed(3) : a.toPrecision(2)}`;
function drawAmp(row) {
  let canvas = row.querySelector(".concept-amp-bar"),
    c = state.concepts[Number(row.dataset.index)],
    width = canvas.clientWidth,
    height = canvas.clientHeight;
  if (!c || !width) return;
  let dpr = devicePixelRatio || 1,
    ctx = canvas.getContext("2d"),
    f = ampFraction(c.amplitude);
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = "#101013";
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = "#ffffff14";
  for (let k = 1; k < 4; k++) ctx.fillRect(0, Math.round((height * k) / 4), width, 1);
  ctx.fillStyle = "#d7e8ff";
  ctx.globalAlpha = c.enabled ? 0.85 : 0.3;
  ctx.fillRect(2, height - f * height, width - 4, f * height);
  ctx.globalAlpha = 1;
  canvas.setAttribute("aria-valuenow", String(c.amplitude));
  canvas.setAttribute("aria-valuetext", ampText(c.amplitude));
}
function ampPoint(canvas, event) {
  let rect = canvas.getBoundingClientRect(),
    f = Math.max(0, Math.min(1, (rect.bottom - event.clientY) / rect.height));
  return Number((10 ** (-4 + 4 * f)).toPrecision(3));
}
function eqPoint(canvas, event, n) {
  let rect = canvas.getBoundingClientRect(),
    layer = Math.max(0, Math.min(n - 1, Math.floor(((event.clientX - rect.left) / rect.width) * n))),
    value = ((rect.top + rect.height / 2 - event.clientY) / (rect.height / 2 - 2)) * EQ_MAX;
  return {
    layer,
    value: Math.round(Math.max(-EQ_MAX, Math.min(EQ_MAX, value)) * 100) / 100,
  };
}
function eqSet(c, layer, value) {
  c.locked ? c.gains.fill(value) : (c.gains[layer] = value);
}
function addConcept(word, layer) {
  let found = state.concepts.find((c) => c.word === word);
  if (found) {
    conceptView(found).expanded = true;
    renderConcepts();
    showSteering(true);
    return;
  }
  if (state.concepts.length >= 8) return toast("A recipe supports up to 8 concepts.");
  let gains = Array(MODEL.layers).fill(0);
  gains[layer ?? Math.floor(MODEL.layers / 2)] = 1;
  editRecipe(() => {
    state.concepts = [
      ...state.concepts,
      {
        word,
        gains,
        amplitude: 1,
        unit: "measured",
        locked: false,
        cumulative: false,
        enabled: true,
      },
    ];
    conceptView(state.concepts.at(-1)).expanded = true;
  });
  showSteering(true);
}
let lastWord = null;
function setWordSearch(search) {
  wordSearch = search;
  wordJob?.abort();
  wordJob = null;
}
function wordRow(item) {
  let button = document.createElement("button"),
    score = document.createElement("small");
  return (
    (button.type = "button"),
    (button.textContent = `L${item.layer} N${item.neuron}`),
    (score.textContent = (item.score > 0 ? "+" : "") + item.score.toFixed(2)),
    button.append(score),
    (button.title = `Select L${item.layer} N${item.neuron}`),
    (button.dataset.key = `${item.layer}:${item.neuron}`),
    button.setAttribute(
      "aria-pressed",
      String(item.layer === selection.layer && item.neuron === selection.neuron),
    ),
    (button.onclick = () => selectNeuron(item.layer, item.neuron)),
    button
  );
}
function renderWordList(id, items) {
  query(id).replaceChildren(...items.map(wordRow));
}
function markWordSelection() {
  queryAll("#word-panel button[data-key]").forEach((button) =>
    button.setAttribute(
      "aria-pressed",
      String(button.dataset.key === `${selection.layer}:${selection.neuron}`),
    ),
  );
}
async function runWordSearch(word) {
  wordJob?.abort();
  let job = (wordJob = new AbortController()),
    signal = job.signal,
    status = query("#word-status");
  lastWord = null;
  query("#word-add").disabled = true;
  ["#word-concept", "#word-up", "#word-down", "#word-fires"].forEach((id) => query(id).replaceChildren());
  query("#word-tokens").textContent = "";
  if (!wordSearch) {
    status.textContent = "Load the model to search.";
    return;
  }
  let writes = "0%",
    fires = "queued",
    concept = "queued",
    errors = [],
    show = () => {
      signal.aborted || (status.textContent = `Concept ${concept} · writes ${writes} · fires ${fires}`);
    };
  show();
  let writers = wordSearch
      .writers(word, {
        signal,
        k: 10,
        onProgress: (fraction, partial) => {
          if (signal.aborted) return;
          writes = `${Math.round(fraction * 100)}%`;
          partial && (renderWordList("#word-up", partial.up), renderWordList("#word-down", partial.down));
          show();
        },
      })
      .then(
        (result) => {
          signal.aborted ||
            ((writes = "done"),
            (query("#word-tokens").textContent =
              `Output tokens: ${result.tokens.map((token) => JSON.stringify(token.text)).join(", ")}`),
            renderWordList("#word-up", result.up),
            renderWordList("#word-down", result.down),
            show());
        },
        (error) => {
          signal.aborted || ((writes = "failed"), errors.push(`writes: ${error.message}`));
        },
      ),
    detectors = wordSearch
      .detectors(word, {
        signal,
        k: 12,
        onProgress: (fraction, phase) => {
          signal.aborted ||
            ((fires =
              phase === "calibrating"
                ? `calibrating ${Math.round(fraction * 100)}% (first search only)`
                : "done"),
            show());
        },
      })
      .then(
        async (result) => {
          if (signal.aborted) return;
          fires = "done";
          renderWordList("#word-fires", result.top);
          show();
          result.concept &&
            ((lastWord = {
              word,
              layer: result.layer,
            }),
            (query("#word-add").disabled = false));
          if (!result.concept) {
            concept = "unavailable";
            return;
          }
          let render = (best) => {
            let peak = Math.max(...best.map((item) => Math.abs(item.score)));
            renderWordList("#word-concept", best);
            [...query("#word-concept").children].forEach(
              (button, i) => (button.style.opacity = String(0.35 + (0.65 * Math.abs(best[i].score)) / peak)),
            );
          };
          concept = "0%";
          show();
          let { best } = await wordSearch.concepts(result.concept, {
            signal,
            onProgress: (fraction, partial) => {
              signal.aborted || ((concept = `${Math.round(fraction * 100)}%`), render(partial), show());
            },
          });
          signal.aborted || ((concept = "done"), render(best), show());
        },
        (error) => {
          signal.aborted || ((fires = "failed"), errors.push(`fires: ${error.message}`));
        },
      )
      .catch((error) => {
        signal.aborted || ((concept = "failed"), errors.push(`concept: ${error.message}`));
      });
  fires = "running";
  show();
  await Promise.all([writers, detectors]);
  !signal.aborted && errors.length && (status.textContent = errors.join(" · "));
  wordJob === job && (wordJob = null);
}
function setNeuronProjector(projector) {
  neuronProjector = projector;
  projectionJob?.controller.abort();
  projectionJob = null;
  projectionCache.clear();
  neuronIndexReset();
  updateNeuronCard();
}
function setActivityMode(mode) {
  activityMode = activityMode === mode && !query("#explore-panel").hidden ? null : mode;
  weightMode = false;
  ++weightEpoch;
  query("#weight-view").setAttribute("aria-pressed", "false");
  query("#weight-view").setAttribute("aria-label", "Show weight magnitudes");
  query("#activity-view").setAttribute("aria-pressed", String(activityMode === "activity"));
  query("#impact-view").setAttribute("aria-pressed", String(activityMode === "impact"));
  query("#weight-info").hidden = !activityMode;
  query("#weight-title").textContent =
    activityMode === "impact" ? "Intervention magnitude" : "Neuron activity";
  query("#weight-legend").textContent =
    activityMode === "impact"
      ? "Steered vs unsteered model on the same text. Residual heatmap: how much each layer's output changed, as a share of its norm, on one shared scale; orange points along your edit, blue against it, grey in new directions. Chart: what each layer's attention (teal) and MLP (amber) add along the edit, in units of the edit — up reinforces, down cancels. Neurons heatmap and dots: |steered − unsteered activation| × weight norm, dots ranked within each layer. First token unavailable."
      : "|Activation| × weight norm. Dots: rank within each layer — top 1% brightest, below the median dark. Heatmap: mean per layer and token, each row scaled to its own maximum. Local contribution, not causal impact. First token unavailable.";
  updateExploration();
  updateActivity();
  if (activityMode) query("#weight-info").scrollIntoView({ block: "nearest" });
}
function setWeightSource(source) {
  weightSource = source;
  weightCache.clear();
  activityNorms.clear();
  activityNormQueue = Promise.resolve();
  clearActivityHistory();
  activityMode ? updateActivity() : updateWeights();
}
function showResults(open) {
  showExploreMenu(false);
  document.body.classList.toggle("results-open", open);
  query("#comparison").hidden = !open;
  query("#results-resize").hidden = !open;
  query("#results-toggle").setAttribute("aria-expanded", String(open));
}
function selectNeuron(layer, neuron, { openPanel = false, playSound = true } = {}) {
  if (!validCoordinate(layer, neuron)) return;
  layerSelections.set(selection.layer, selection.neuron);
  selection = { layer, neuron };
  layerSelections.set(layer, neuron);
  updateLayerLabels();
  if (playSound) audio.select(selection);
  state.layer = layer;
  state.neuron = neuron;
  query("#selected-layer").textContent = `L${layer}`;
  query("#selected-neuron").textContent = `N${neuron}`;
  query("#coordinate-search").setAttribute(
    "aria-label",
    `Find a neuron. Selected: layer ${layer}, neuron ${neuron}`,
  );
  query("#layer-select").value = layer;
  showRecipeMenu(false);
  if (openPanel) showSteering(true);
  steeringRows.render(state.neurons, selection);
  updateSummary(state, selection);
  updateStrength();
  scene?.setSelection(selection, playSound);
  if (weightMode) updateWeights();
  if (activityMode) updateActivity();
  if (neuronCardOpen) updateNeuronCard();
  if (wordOpen) markWordSelection();
  query("#neuron-previous").disabled = neuron === 0;
  query("#neuron-next").disabled = neuron === MODEL.neurons - 1;
  query("#selection-meta").textContent =
    `Row ${Math.floor(neuron / MODEL.grid)}, column ${neuron % MODEL.grid} · index order`;
  saveState(state);
}
function showNeuronTooltip(point) {
  const tooltip = query("#node-tip");
  if (!compactScreen.matches) {
    tooltip.hidden = true;
    return;
  }
  if (((tooltip.hidden = !point), !point)) return;
  tooltip.replaceChildren();
  const coordinate = document.createElement("span");
  coordinate.textContent = `L${point.layer} · N${point.neuron}`;
  tooltip.append(coordinate);
  const stage = query("#graph-stage");
  tooltip.style.left = Math.max(12, Math.min(point.x + 16, stage.clientWidth - 175)) + "px";
  tooltip.style.top = Math.max(12, point.y - 62) + "px";
}
const spatialLabels = Array.from(
  {
    length: MODEL.layers,
  },
  (e, o) => {
    const c = document.createElement("button");
    return (
      (c.className = "spatial-layer-label"),
      (c.type = "button"),
      (c.hidden = true),
      (c.textContent = `L${o}`),
      c.setAttribute("aria-label", `Traverse to layer ${o}`),
      (c.onclick = () => selectLayer(o)),
      (c.onpointerenter = () => scene?.previewLayer(o)),
      (c.onpointerleave = () => scene?.previewLayer(null)),
      (c.onfocus = () => scene?.previewLayer(o)),
      (c.onblur = () => scene?.previewLayer(null)),
      query("#spatial-layer-labels").append(c),
      c
    );
  },
);
try {
  query("#data-status").textContent = `Index order · ${MODEL.grid} × ${MODEL.rows}`;
  scene = new GraphScene({
    canvas: query("#scene"),
    overlay: query("#overlay"),
    selection,
    onSelect: (e) => selectNeuron(e.layer, e.neuron),
    onHover: showNeuronTooltip,
    onLayerSelect: (e) => selectLayer(e),
    onLayers(e) {
      const o = new Set(e.map((B) => B.layer));
      spatialLabels.forEach((B, Y) => {
        B.hidden = !o.has(Y);
      });
      const c = e.sort((B, Y) => B.x - Y.x);
      let S = -1 / 0;
      const A = c.map((B) => ((S = Math.max(B.x, S + 48)), S)),
        j = c.length ? (A[0] + A.at(-1) - c[0].x - c.at(-1).x) / 2 : 0,
        X = c.length
          ? Math.max(24 - A[0] + j, Math.min(0, query("#graph-stage").clientWidth - 24 - A.at(-1) + j))
          : 0;
      for (const [B, Y] of c.entries()) {
        const le = spatialLabels[Y.layer];
        le.style.left = `${A[B] - j + X}px`;
        le.style.top = `${Y.y}px`;
        le.setAttribute("aria-pressed", String(Y.focused));
        le.classList.toggle("hovered", Y.hovered);
      }
    },
    onDetail(e) {
      query("#detail-toggle").setAttribute("aria-pressed", String(e));
    },
    onInteraction(e, o) {
      e === "hover" && audio.hover(o);
      e === "start" && (query("#navigation-hint").hidden = true);
      e === "detail" && toast("Zoomed in. Tap a neuron to select it.");
    },
    onIsolation: (e) => query("#focus-layer").setAttribute("aria-pressed", String(e)),
  });
} catch {
  query("#data-status").textContent = "Graph unavailable";
  toast("The graph is unavailable. Neuron search and steering controls still work.");
}
function updateLayerLabels() {
  query("#layer-current").textContent = `Layer ${selection.layer}`;
  query("#layer-up").disabled = selection.layer === 0;
  query("#layer-down").disabled = selection.layer === MODEL.layers - 1;
  queryAll("[data-layer]").forEach((e) =>
    e.setAttribute("aria-pressed", String(Number(e.dataset.layer) === selection.layer)),
  );
}
function selectLayer(layer) {
  if (layer < 0 || layer >= MODEL.layers || layer === selection.layer) return;
  const direction = Math.sign(layer - selection.layer),
    neuron = layerSelections.get(layer) ?? selection.neuron;
  selectNeuron(layer, neuron, {
    playSound: false,
  });
  audio.layer(direction);
}
function showLayerPicker(open, pinned = false) {
  if (
    (clearTimeout(layerPickerTimer),
    (layerPickerPinned = open && pinned),
    (query("#layer-picker").hidden = !open),
    query("#layer-stack-button").setAttribute("aria-expanded", String(open)),
    scene?.setStackPreview(open),
    open)
  ) {
    const c = query(`[data-layer="${selection.layer}"]`);
    c && (query("#layer-list").scrollTop = Math.max(0, c.offsetTop - 150));
  }
}
query("#layer-count").textContent = MODEL.layers;
query("#jump-layer").max = MODEL.layers - 1;
query("#jump-neuron").max = MODEL.neurons - 1;
query("#coordinate-limits").textContent =
  `Layers 0–${MODEL.layers - 1} · Neurons 0–${(MODEL.neurons - 1).toLocaleString("en-US")}`;
query("#grid-order").textContent = `Left to right, then top to bottom · ${MODEL.grid} per row`;
query("#max-tokens").max = MODEL.contextLength;
for (let e = 0; e < MODEL.layers; e++) {
  const o = document.createElement("button");
  o.type = "button";
  o.dataset.layer = e;
  o.setAttribute("aria-label", `Focus layer ${e}`);
  o.innerHTML = `<span class="layer-slab" aria-hidden="true"></span><span>Layer ${e}</span><small>${MODEL.neurons.toLocaleString("en-US")}</small>`;
  o.onclick = () => {
    selectLayer(e);
    showLayerPicker(false);
    query("#layer-stack-button").focus();
  };
  query("#layer-list").append(o);
}
query("#layer-up").onclick = () => selectLayer(selection.layer - 1);
query("#layer-down").onclick = () => selectLayer(selection.layer + 1);
query("#detail-toggle").onclick = () => scene?.inspect();
query("#layer-stack-control").addEventListener("pointerenter", (e) => {
  e.pointerType === "mouse" && showLayerPicker(true, layerPickerPinned);
});
query("#layer-stack-control").addEventListener("pointerleave", (e) => {
  e.pointerType === "mouse" &&
    !layerPickerPinned &&
    (layerPickerTimer = setTimeout(() => showLayerPicker(false), 220));
});
query("#layer-stack-button").onclick = () => showLayerPicker(!layerPickerPinned, !layerPickerPinned);
document.addEventListener("click", (e) => {
  e.target.closest("#layer-stack-control") || showLayerPicker(false);
});
let editingStrength = false;
function updateStrength() {
  const intervention = findNeuron(neuronKey(selection)),
    dose = intervention?.dose ?? 0,
    style = interventionStyle(intervention);
  query(".strength-control").style.setProperty("--strength-color", style.color);
  query("#strength-state").textContent =
    `${!intervention?.enabled && intervention ? "Disabled" : style.kind === "neutral" ? "Neutral" : style.kind === "positive" ? "Positive" : "Negative"} · ${intervention?.mode === "mul" ? "multiply" : "additive"}`;
  query("#selected-coordinate").style.setProperty("--neuron-color", style.color);
  const slider = query("#strength");
  slider.value = dose;
  slider.disabled = !intervention && state.neurons.length >= MODEL.maxInterventions;
  slider.setAttribute("aria-label", `Strength for layer ${selection.layer} neuron ${selection.neuron}`);
  slider.style.setProperty("--fill", `${((dose + 3) / 6) * 100}%`);
  query("#strength-value").value = dose.toFixed(2);
  query("#strength-value").disabled = slider.disabled;
  query("#mobile-selection-summary").textContent =
    `L${selection.layer} N${selection.neuron} · ${intervention?.mode === "mul" ? "×" : ""}${dose.toFixed(2)}${intervention && !intervention.enabled ? " · disabled" : ""}`;
}
function setStrength(dose) {
  if (!Number.isFinite(dose)) return;
  editingStrength || (history.push(state.neurons), (editingStrength = true));
  let intervention = findNeuron(neuronKey(selection));
  if (!intervention) {
    if (state.neurons.length >= MODEL.maxInterventions) return;
    intervention = {
      ...selection,
      dose: 0,
      mode: "add",
      enabled: true,
    };
    state.neurons.push(intervention);
  }
  intervention.dose = clampDose(dose);
  intervention.enabled = true;
  recipeChanged(false);
  audio.dose(intervention.dose);
}
query("#strength").addEventListener("input", (e) => setStrength(Number(e.target.value)));
query("#strength-value").addEventListener("input", (e) => {
  const o = e.target.value;
  o === "" || !e.target.validity.valid || (setStrength(Number(o)), (e.target.value = o));
});
query("#strength-value").addEventListener("blur", () => {
  editingStrength = false;
  updateStrength();
  steeringRows.render(state.neurons, selection);
});
query("#strength-value").addEventListener("keydown", (e) => {
  e.key === "Enter" && (e.preventDefault(), e.target.blur());
});
query("#strength").addEventListener("change", () => {
  editingStrength = false;
  steeringRows.render(state.neurons, selection);
});
query("#strength").addEventListener("blur", () => {
  editingStrength = false;
});
query("#explore-menu-button").onclick = () => showExploreMenu(query("#explore-menu").hidden);
function updateSoundToggle() {
  const button = query("#sound-toggle");
  button.setAttribute("aria-pressed", String(audio.enabled));
  button.setAttribute("aria-label", audio.enabled ? "Mute sound" : "Enable sound");
  button.title = audio.enabled ? "Sound on · click to mute" : "Sound off · click to enable";
  button.innerHTML = `<span>Sound ${audio.enabled ? "on" : "off"}</span>${icon(audio.enabled ? "sound" : "muted")}`;
}
query("#sound-toggle").onclick = () => {
  audio.toggle();
  updateSoundToggle();
};
updateSoundToggle();
for (const e of ["pointerdown", "keydown"])
  document.addEventListener(
    e,
    (o) => {
      o.isTrusted && audio.unlock();
    },
    {
      capture: true,
    },
  );
document.addEventListener("click", (e) => {
  e.target.closest("button") && !e.target.closest("#sound-toggle") && audio.click();
});
document.addEventListener("visibilitychange", () => {
  document.hidden && audio.pause();
});
const comparison = new RuntimeController({
  onConnection(e) {
    query("#runtime-status").textContent = e ? "Runtime connected" : "Runtime not connected";
  },
  onBusy(e) {
    document.body.classList.toggle("running", e);
    query("#run").innerHTML = e ? '<span aria-hidden="true">■</span>' : icon("arrow");
    query("#run").setAttribute("aria-label", e ? "Stop comparison" : "Run comparison");
    query("#run").title = e ? "Stop comparison" : "Run comparison";
  },
  onStart() {
    activityRun++;
    niRunText = "";
    clearActivityHistory();
    activityMode && updateActivity();
    for (const e of ["baseline", "steered"]) {
      query(`#${e}-output`).textContent = "";
      query(`#${e}-stats`).textContent = "— tokens";
    }
  },
  onOutput({ branch: e, text: o, delta: c, tokenCount: S }) {
    const A = query(`#${e}-output`);
    typeof o == "string" ? (A.textContent = o) : typeof c == "string" && (A.textContent += c);
    Number.isFinite(S) && (query(`#${e}-stats`).textContent = `${S} tokens`);
  },
  onError() {
    toast("The runtime could not finish this comparison.");
  },
});
let liveTimer;
const liveCheckbox = query("#live-comparison");
liveCheckbox.addEventListener("change", () => {
  if (!liveCheckbox.checked) clearTimeout(liveTimer);
});
window.addEventListener("neuronstudio:recipechange", () => {
  activityRun++;
  clearActivityHistory();
  activityMode && updateActivity();
  clearTimeout(liveTimer);
  if (!liveCheckbox.checked || !comparison.connected || !query("#prompt").value.trim()) return;
  comparison.stop();
  liveTimer = setTimeout(() => {
    const prompt = query("#prompt").value.trim();
    if (!liveCheckbox.checked || !comparison.connected || !prompt) return;
    showResults(true);
    comparison.compare({
      prompt,
      recipe: getRecipe(),
      settings: copy(state.settings),
    });
  }, 500);
});
query("#activity-token").onchange = (e) => {
  activityFollow = false;
  heatmapPinned = false;
  activityData = activityFrames.find((frame) => String(frame.id) === e.target.value) ?? null;
  updateActivity();
};
query("#activity-follow").onchange = (e) => {
  activityFollow = e.target.checked;
  heatmapPinned = false;
  updateActivity();
};
query("#activity-heatmap").addEventListener("click", (e) => {
  let cell = heatmapCell(e);
  cell && selectActivityCell(cell.frame, cell.layer);
});
query("#activity-heatmap").addEventListener("mousemove", (e) => {
  let cell = heatmapCell(e),
    mode = heatmapMode(),
    value = cell?.frame.cells[mode]?.[cell.layer];
  e.currentTarget.title = cell
    ? `L${cell.layer} · token ${cell.frame.id}${cell.frame.text ? ` “${cell.frame.text}”` : ""} · ${Number.isNaN(value) ? (mode === "residual" ? "no reference" : "weights loading") : mode === "residual" ? `${(value * 100).toFixed(2)}% of the residual · cos with edit ${cell.frame.flow.cos[cell.layer].toFixed(2)}` : value.toPrecision(3)}`
    : "";
});
queryAll("#impact-metric button").forEach(
  (button) =>
    (button.onclick = () => {
      impactMetric = button.dataset.metric;
      queryAll("#impact-metric button").forEach((b) => b.setAttribute("aria-pressed", String(b === button)));
      drawHeatmap();
    }),
);
query("#flow-chart").addEventListener("click", (e) => {
  let layer = flowLayer(e);
  layer !== null && selectActivityCell(null, layer);
});
query("#flow-chart").addEventListener("mousemove", (e) => {
  let layer = flowLayer(e),
    flow = activityData?.flow,
    f = (v) => (v >= 0 ? "+" : "") + v.toFixed(3);
  e.currentTarget.title =
    layer !== null && flow?.src >= 0
      ? `L${layer} · Δh ${(flow.rel[layer] * 100).toFixed(2)}% of residual · ${flow.size[layer].toFixed(2)}× edit size, cos ${flow.cos[layer].toFixed(2)}
attention write: ${f(flow.attn[layer])} along edit (size ${flow.attnSize[layer].toFixed(3)})
MLP write: ${f(flow.mlp[layer])} along edit (size ${flow.mlpSize[layer].toFixed(3)})`
      : "";
});
query("#activity-heatmap").addEventListener(
  "wheel",
  (e) => {
    let l = heatmapLayout,
      delta = e.deltaX || e.deltaY;
    if (!l || !delta || activityFrames.length <= l.cols) return;
    e.preventDefault();
    heatmapPinned = true;
    heatmapOffset += Math.sign(delta) * Math.max(1, Math.floor(l.cols / 6));
    drawHeatmap();
  },
  {
    passive: false,
  },
);
query("#activity-heatmap").addEventListener("keydown", (e) => {
  let i = activityFrames.indexOf(activityData),
    moves = {
      ArrowLeft: [activityFrames[i - 1], selection.layer],
      ArrowRight: [activityFrames[i + 1], selection.layer],
      ArrowUp: [null, selection.layer - 1],
      ArrowDown: [null, selection.layer + 1],
    }[e.key];
  if (!moves) return;
  e.preventDefault();
  e.stopPropagation();
  (moves[0] || moves[0] === null) && selectActivityCell(moves[0], moves[1]);
});
new ResizeObserver(() => {
  if (activityMode) drawHeatmap();
}).observe(query("#explore-panel"));
new ResizeObserver(() => {
  queryAll("#concept-rows [data-index]").forEach(drawEq);
}).observe(query("#inspector"));
query("#word-view").onclick = (e) => {
  wordOpen = !wordOpen || query("#explore-panel").hidden;
  e.currentTarget.setAttribute("aria-pressed", String(wordOpen));
  query("#word-panel").hidden = !wordOpen;
  updateExploration();
  wordOpen ? query("#word-input").focus() : (wordJob?.abort(), (wordJob = null));
};
renderConcepts();
query("#word-add").onclick = () => {
  lastWord && addConcept(lastWord.word, lastWord.layer);
};
query("#concept-rows").addEventListener("click", (e) => {
  let button = e.target.closest("[data-concept]");
  if (!button) return;
  let i = Number(button.closest("[data-index]").dataset.index),
    c = state.concepts[i],
    action = button.dataset.concept;
  if (!c) return;
  if (action === "disclosure") {
    const view = conceptView(c),
      row = button.closest("[data-index]");
    view.expanded = !view.expanded;
    button.setAttribute("aria-expanded", String(view.expanded));
    row.querySelector(".concept-editor").hidden = !view.expanded;
    if (view.expanded) drawEq(row);
    return;
  }
  if (action === "search") {
    if (!wordOpen || query("#explore-panel").hidden) query("#word-view").click();
    query("#word-input").value = c.word;
    runWordSearch(c.word);
    return;
  }
  editRecipe(() => {
    action === "toggle"
      ? (c.enabled = !c.enabled)
      : action === "remove"
        ? (state.concepts = state.concepts.filter((_, j) => j !== i))
        : action === "unit"
          ? (c.unit = c.unit === "measured" ? "norm" : "measured")
          : action === "mode"
            ? (c.cumulative = !c.cumulative)
            : action === "reset"
              ? (c.gains.fill(0), (c.amplitude = 1))
              : action === "lock" &&
                ((c.locked = !c.locked),
                c.locked && c.gains.fill(c.gains.reduce((m, g) => (Math.abs(g) > Math.abs(m) ? g : m), 0)));
  });
});
query("#concept-rows").addEventListener("pointerdown", (e) => {
  let canvas = e.target.closest(".concept-eq");
  if (!canvas || e.button !== 0) return;
  let row = canvas.closest("[data-index]"),
    c = state.concepts[Number(row.dataset.index)];
  if (!c) return;
  e.preventDefault();
  canvas.focus();
  canvas.setPointerCapture(e.pointerId);
  history.push(snapshot());
  let last = eqPoint(canvas, e, c.gains.length);
  eqSet(c, last.layer, last.value);
  eqState.set(canvas, {
    focus: last.layer,
  });
  drawEq(row);
  recipeChanged(false);
  let move = (m) => {
      let p = eqPoint(canvas, m, c.gains.length),
        steps = Math.abs(p.layer - last.layer);
      for (let k = 1; k <= steps; k++) {
        let f = k / steps;
        eqSet(
          c,
          last.layer + Math.sign(p.layer - last.layer) * k,
          Math.round((last.value + (p.value - last.value) * f) * 100) / 100,
        );
      }
      steps || eqSet(c, p.layer, p.value);
      last = p;
      eqState.set(canvas, {
        focus: p.layer,
      });
      drawEq(row);
      recipeChanged(false);
    },
    up = () => {
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointercancel", up);
      updateSummary(state, selection);
    };
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("pointerup", up);
  canvas.addEventListener("pointercancel", up);
});
query("#concept-rows").addEventListener("pointerdown", (e) => {
  let canvas = e.target.closest(".concept-amp-bar");
  if (!canvas || e.button !== 0) return;
  let row = canvas.closest("[data-index]"),
    c = state.concepts[Number(row.dataset.index)],
    eq = row.querySelector(".concept-eq");
  if (!c) return;
  e.preventDefault();
  canvas.focus();
  canvas.setPointerCapture(e.pointerId);
  history.push(snapshot());
  let set = (m) => {
      c.amplitude = ampPoint(canvas, m);
      eqState.set(eq, {
        focus: null,
        amp: true,
      });
      drawEq(row);
      recipeChanged(false);
    },
    up = () => {
      canvas.removeEventListener("pointermove", set);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointercancel", up);
      eqState.delete(eq);
      drawEq(row);
      updateSummary(state, selection);
    };
  set(e);
  canvas.addEventListener("pointermove", set);
  canvas.addEventListener("pointerup", up);
  canvas.addEventListener("pointercancel", up);
});
query("#concept-rows").addEventListener("keydown", (e) => {
  let canvas = e.target.closest(".concept-amp-bar");
  if (!canvas || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
  let row = canvas.closest("[data-index]"),
    c = state.concepts[Number(row.dataset.index)];
  if (!c) return;
  e.preventDefault();
  history.push(snapshot());
  let k = e.shiftKey ? 2 : 1.1;
  c.amplitude = Number(
    Math.max(AMP_MIN, Math.min(1, e.key === "ArrowUp" ? c.amplitude * k : c.amplitude / k)).toPrecision(3),
  );
  eqState.set(row.querySelector(".concept-eq"), {
    focus: null,
    amp: true,
  });
  drawEq(row);
  recipeChanged(false);
  updateSummary(state, selection);
});
query("#concept-rows").addEventListener("dblclick", (e) => {
  let canvas = e.target.closest(".concept-eq");
  if (!canvas) return;
  let row = canvas.closest("[data-index]"),
    c = state.concepts[Number(row.dataset.index)];
  if (!c) return;
  let p = eqPoint(canvas, e, c.gains.length);
  editRecipe(() => eqSet(c, p.layer, 0));
});
query("#concept-rows").addEventListener("pointermove", (e) => {
  let amp = e.target.closest(".concept-amp-bar");
  if (amp && !e.buttons) {
    let row = amp.closest("[data-index]");
    eqState.set(row.querySelector(".concept-eq"), {
      focus: null,
      amp: true,
    });
    drawEq(row);
    return;
  }
  let canvas = e.target.closest(".concept-eq");
  if (!canvas || e.buttons) return;
  let row = canvas.closest("[data-index]"),
    c = state.concepts[Number(row.dataset.index)];
  c &&
    (eqState.set(canvas, {
      focus: eqPoint(canvas, e, c.gains.length).layer,
    }),
    drawEq(row));
});
query("#concept-rows").addEventListener("pointerout", (e) => {
  let amp = e.target.closest?.(".concept-amp-bar");
  if (amp && document.activeElement !== amp) {
    let row = amp.closest("[data-index]");
    eqState.delete(row.querySelector(".concept-eq"));
    drawEq(row);
    return;
  }
  let canvas = e.target.closest?.(".concept-eq");
  canvas &&
    document.activeElement !== canvas &&
    (eqState.delete(canvas), drawEq(canvas.closest("[data-index]")));
});
query("#concept-rows").addEventListener("keydown", (e) => {
  let canvas = e.target.closest(".concept-eq");
  if (!canvas) return;
  let row = canvas.closest("[data-index]"),
    c = state.concepts[Number(row.dataset.index)],
    st = eqState.get(canvas) ?? {
      focus: selection.layer,
    },
    l = st.focus ?? selection.layer,
    step = e.shiftKey ? 0.1 : 0.01;
  if (!c) return;
  if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    l = Math.max(0, Math.min(c.gains.length - 1, l + (e.key === "ArrowLeft" ? -1 : 1)));
    eqState.set(canvas, {
      focus: l,
    });
    drawEq(row);
  } else if (e.key === "ArrowUp" || e.key === "ArrowDown" || e.key === "0") {
    let value =
      e.key === "0"
        ? 0
        : Math.round(
            Math.max(-EQ_MAX, Math.min(EQ_MAX, c.gains[l] + (e.key === "ArrowUp" ? step : -step))) * 100,
          ) / 100;
    history.push(snapshot());
    eqSet(c, l, value);
    eqState.set(canvas, {
      focus: l,
    });
    drawEq(row);
    recipeChanged(false);
    updateSummary(state, selection);
  } else return;
  e.preventDefault();
});
query("#concept-rows").addEventListener("focusout", (e) => {
  let canvas = e.target
    .closest?.(".concept-eq, .concept-amp-bar")
    ?.closest("[data-index]")
    .querySelector(".concept-eq");
  canvas && (eqState.delete(canvas), drawEq(canvas.closest("[data-index]")));
});
query("#word-form").onsubmit = (e) => {
  e.preventDefault();
  let word = query("#word-input").value.trim();
  word && runWordSearch(word);
};
query("#neuron-card-view").onclick = (e) => {
  neuronCardOpen = !neuronCardOpen || query("#explore-panel").hidden;
  e.currentTarget.setAttribute("aria-pressed", String(neuronCardOpen));
  e.currentTarget.setAttribute("aria-label", neuronCardOpen ? "Hide neuron card" : "Show neuron card");
  updateExploration();
  updateNeuronCard();
  if (neuronCardOpen) query("#neuron-card").scrollIntoView({ block: "nearest" });
};
query("#activity-view").onclick = () => setActivityMode("activity");
query("#impact-view").onclick = () => setActivityMode("impact");
query("#weight-view").onclick = () => {
  activityMode = null;
  refreshActivityPicker();
  query("#activity-view").setAttribute("aria-pressed", "false");
  query("#impact-view").setAttribute("aria-pressed", "false");
  query("#weight-title").textContent = "Down-projection weights";
  query("#weight-legend").textContent = "Brightness: layer percentile. Index order, not similarity.";
  weightMode = !weightMode || query("#explore-panel").hidden;
  updateExploration();
  query("#weight-view").setAttribute("aria-pressed", String(weightMode));
  query("#weight-view").setAttribute(
    "aria-label",
    weightMode ? "Show steering colors" : "Show weight magnitudes",
  );
  query("#weight-info").hidden = !weightMode;
  updateWeights();
  if (weightMode) query("#weight-info").scrollIntoView({ block: "nearest" });
};
export const studio = (window.neuronStudio = Object.freeze({
  getRecipe,
  getSettings: () => copy(state.settings),
  setAdapter: (e) => comparison.setAdapter(e),
  setWeightSource,
  activityLayer: () => (activityMode ? selection.layer : null),
  activityMode: () => activityMode,
  neuronCapture: () => neuronCardOpen,
  neuronFrame: (layers, inputText, nextText) => {
    neuronIndexAdd(layers, inputText, nextText);
    neuronCardOpen && scheduleNeuronCard();
  },
  setNeuronProjector,
  setWordSearch,
  activityVersion: () => activityRun,
  activityFrame: (layers, token, text, reference) => {
    if (!activityMode) return;
    let flow = residualFlow(layers.residual, reference?.residual);
    delete layers.residual;
    let ref = reference ? reference.map((data) => data.after) : null,
      bytes =
        layers.reduce((sum, data) => sum + data.before.byteLength + data.after.byteLength, 0) +
        (ref ? ref.reduce((sum, data) => sum + data.byteLength, 0) : 0),
      frame = {
        id: ++activitySequence,
        layers,
        ref,
        token,
        text,
        bytes,
        cells: {
          activity: new Float32Array(MODEL.layers).fill(NaN),
          impact: new Float32Array(MODEL.layers).fill(NaN),
          residual:
            flow && flow.src >= 0 ? Float32Array.from(flow.rel) : new Float32Array(MODEL.layers).fill(NaN),
        },
        flow,
        top: {
          activity: [],
          impact: [],
        },
      };
    summarizeFrame(frame);
    activityFrames.push(frame);
    activityBytes += bytes;
    pickerAppend(frame);
    for (const old of activityFrames) {
      if (activityBytes <= 64 * 1024 * 1024) break;
      old.layers &&
        old !== frame &&
        old !== activityData &&
        ((activityBytes -= old.bytes), (old.layers = null), (old.ref = null));
    }
    while (activityFrames.length > 4096) {
      let old = activityFrames.shift();
      old.layers && (activityBytes -= old.bytes);
      query("#activity-token").options[0]?.remove();
    }
    activityFollow && (activityData = frame);
    scheduleActivity();
  },
  activityError: (error) => {
    if (activityMode) query("#weight-detail").textContent = `Activity unavailable: ${error.message}`;
  },
}));
query('[data-page="compare"]').onclick = () => showResults(true);
query("#results-toggle").onclick = () => showResults(query("#comparison").hidden);
query("#inspector-toggle").onclick = () => showSteering(query("#inspector").hidden);
query("#explore-toggle").onclick = () => showExploration(query("#explore-panel").hidden);
query("#collapse-explore").onclick = () => {
  showExploration(false);
  query("#explore-toggle").focus();
};
query("#toolbar-settings").onclick = () => query("#settings").click();
query("#run-settings").onclick = () => query("#settings").click();
query("#home").onclick = (e) => {
  e.preventDefault();
  showResults(false);
  if (compactScreen.matches) {
    showSteering(false);
    showExploration(false);
  }
  scene?.reset();
  audio.reset();
};
query("#collapse-panel").onclick = () => {
  showSteering(false);
  query("#inspector-toggle").focus();
};
query("#expand-panel").onclick = () => {
  showSteering(true);
};
query("#recipe-menu-button").onclick = () => showRecipeMenu(query("#recipe-menu").hidden);
document.addEventListener("click", (e) => {
  e.target.closest(".steering-panel, .recipe-actions") || showRecipeMenu(false);
  e.target.closest("#samples-panel, #samples-button") || showSamples(false);
  e.target.closest("#explore-menu, #explore-menu-button") || showExploreMenu(false);
});
for (let e = 0; e < MODEL.layers; e++) {
  const o = document.createElement("option");
  o.value = e;
  o.textContent = `Layer ${e}`;
  query("#layer-select").append(o);
}
query("#layer-select").onchange = (e) => selectLayer(Number(e.target.value));
query("#focus-layer").onclick = () => scene?.toggleIsolation();
query("#reset-view").onclick = () => {
  showExploreMenu(false);
  if (compactScreen.matches) {
    showSteering(false);
    showExploration(false);
  }
  scene?.reset();
  audio.reset();
};
query("#zoom-in").onclick = () => scene?.zoomBy(1.15);
query("#zoom-out").onclick = () => scene?.zoomBy(1 / 1.15);
function clearRecipe() {
  (state.neurons.length !== 0 || state.concepts.length !== 0) &&
    (editRecipe(() => {
      state.neurons = [];
      state.concepts = [];
    }),
    toast("Steering cleared. Undo brings it back."));
}
query("#clear-recipe").onclick = () => {
  clearRecipe();
  showRecipeMenu(false);
};
query("#reset-recipe").onclick = () => {
  clearRecipe();
  showSamples(false);
  showExploreMenu(false);
  query("#explore-menu-button").focus();
};
query("#undo").onclick = () => {
  if (!history.available) return;
  let e = history.undo();
  Array.isArray(e) ? (state.neurons = e) : ((state.neurons = e.neurons), (state.concepts = e.concepts));
  recipeChanged();
  showRecipeMenu(false);
};
function addSelectedNeuron() {
  if (!findNeuron(neuronKey(selection))) {
    if (state.neurons.length >= MODEL.maxInterventions)
      return toast(`A recipe supports up to ${MODEL.maxInterventions} neurons.`);
    editRecipe(() =>
      state.neurons.push({
        ...selection,
        dose: 0.5,
        mode: "add",
        enabled: true,
      }),
    );
  }
}
query("#add-selected").onclick = addSelectedNeuron;
let searchAddsNeuron = false;
function showSearch(add = false) {
  query("dialog[open]") ||
    (showRecipeMenu(false),
    showExploreMenu(false),
    (searchAddsNeuron = add),
    (query("#search-title").textContent = add ? "Add a neuron" : "Find a neuron"),
    (query("#search-action").textContent = add
      ? "Enter adds it to the recipe."
      : "Enter jumps to the neuron."),
    (query("#jump-layer").value = selection.layer),
    (query("#jump-neuron").value = selection.neuron),
    query("#search-dialog").showModal(),
    compactScreen.matches || (query("#jump-neuron").focus(), query("#jump-neuron").select()));
}
query("#find-neuron").onclick = () => showSearch();
query("#add-neuron").onclick = () => showSearch(true);
query("#coordinate-search").onclick = () => showSearch();
query("#neuron-previous").onclick = () => selectNeuron(selection.layer, selection.neuron - 1);
query("#neuron-next").onclick = () => selectNeuron(selection.layer, selection.neuron + 1);
query("#search-form").onsubmit = (e) => {
  e.preventDefault();
  const o = Number(query("#jump-layer").value),
    c = Number(query("#jump-neuron").value);
  validCoordinate(o, c) &&
    (query("#search-dialog").close(), selectNeuron(o, c), searchAddsNeuron && addSelectedNeuron());
};
query("#search-form").addEventListener("keydown", (e) => {
  e.key !== "Enter" ||
    e.isComposing ||
    e.target.tagName !== "INPUT" ||
    (e.preventDefault(), query("#search-form").requestSubmit());
});
bindDialogs();
function showInfo(title, content) {
  showRecipeMenu(false);
  showExploreMenu(false);
  query("#info-title").textContent = title;
  query("#info-content").innerHTML = content;
  query("#info-dialog").showModal();
}
query("#about").onclick = () => showInfo("Inside the model", ABOUT);
query("#method").onclick = () => showInfo("Steering, precisely", METHOD);
query("#export").onclick = () => {
  const e = new Blob(
      [
        JSON.stringify(getRecipe(), null, 2) +
          `
`,
      ],
      {
        type: "application/json",
      },
    ),
    o = URL.createObjectURL(e),
    c = document.createElement("a");
  c.href = o;
  c.download = "neuron-studio-recipe.json";
  c.click();
  setTimeout(() => URL.revokeObjectURL(o), 1e3);
  showRecipeMenu(false);
  toast("Recipe exported.");
};
query("#import").onclick = () => {
  showRecipeMenu(false);
  query("#recipe-file").click();
};
query("#recipe-file").onchange = async (e) => {
  const o = e.target.files[0];
  if (o) {
    try {
      if (o.size > 1e5) throw new Error("Choose a recipe smaller than 100 KB.");
      const c = parseRecipe(await o.text());
      editRecipe(() => {
        state.neurons = c.neurons;
        state.concepts = c.concepts;
      });
      toast("Recipe imported.");
    } catch (c) {
      toast(c.message || "Unable to import this recipe.");
    }
    e.target.value = "";
  }
};
for (const e of SAMPLES) {
  const o = document.createElement("button");
  o.type = "button";
  o.className = "sample";
  o.setAttribute("role", "switch");
  for (const [c, S] of [
    ["name", e.name],
    ["note", e.note],
    [
      "coordinate",
      e.neurons.map(([A, j, X]) => `L${A} N${j} ${formatDose(X)}`).join(`
`),
    ],
  ]) {
    const A = document.createElement("span");
    A.className = `sample-${c}`;
    A.textContent = S;
    o.append(A);
  }
  o.onclick = () => toggleSample(e);
  query("#sample-list").append(o);
}
query("#samples-button").disabled = SAMPLES.length === 0;
if (!SAMPLES.length) query("#samples-button").title = `No sample recipes are available for ${MODEL.label}.`;
query("#samples-button").onclick = () => showSamples(query("#samples-panel").hidden);
query("#close-samples").onclick = () => showSamples(false);
for (const [selector, close, trigger] of [
  ["#explore-menu", () => showExploreMenu(false), "#explore-menu-button"],
  ["#samples-panel", () => showSamples(false), "#explore-menu-button"],
  ["#layer-stack-control", () => showLayerPicker(false), "#layer-stack-button"],
]) {
  query(selector).addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    close();
    query(trigger).focus();
  });
}
query("#settings").onclick = () => {
  showRecipeMenu(false);
  query("#max-tokens").value = state.settings.maxNewTokens;
  query("#settings-dialog").showModal();
};
query("#save-settings").onclick = () => {
  query("#max-tokens").reportValidity() &&
    ((state.settings = validateSettings({
      maxNewTokens: Number(query("#max-tokens").value),
    })),
    saveState(state),
    query("#settings-dialog").close());
};
function resizePrompt() {
  const prompt = query("#prompt");
  prompt.style.height = "24px";
  prompt.style.height = Math.min(120, prompt.scrollHeight) + "px";
}
query("#prompt").value = state.prompt;
query("#prompt").oninput = (e) => {
  state.prompt = e.target.value;
  resizePrompt();
  saveState(state);
};
query("#prompt").addEventListener("keydown", (e) => {
  e.key === "Enter" &&
    !e.shiftKey &&
    !e.isComposing &&
    e.keyCode !== 229 &&
    (e.preventDefault(),
    e.stopPropagation(),
    !e.repeat && !comparison.busy && query("#prompt-form").requestSubmit());
});
query("#prompt-form").onsubmit = async (e) => {
  if ((e.preventDefault(), clearTimeout(liveTimer), comparison.busy)) {
    comparison.stop();
    toast("Comparison stopped.");
    return;
  }
  const o = query("#prompt").value.trim();
  if (!o) return (query("#prompt").focus(), toast("Add a prompt to compare."));
  const c = {
    prompt: o,
    recipe: getRecipe(),
    settings: copy(state.settings),
  };
  if (!comparison.connected) return (emit("comparisonrequest", c), toast("Load the model first."));
  query("#prompt").blur();
  showResults(true);
  await comparison.compare(c);
};
document.addEventListener("keydown", (e) => {
  const o = ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName),
    c = e.metaKey || e.ctrlKey;
  c && e.key.toLowerCase() === "k"
    ? (e.preventDefault(), showSearch())
    : c && e.key === "Enter" && !e.shiftKey && !e.isComposing && !query("dialog[open]")
      ? (e.preventDefault(), query("#prompt-form").requestSubmit())
      : !o &&
        !query("dialog[open]") &&
        (c && e.key.toLowerCase() === "z" && (e.preventDefault(), query("#undo").click()),
        e.key.toLowerCase() === "r" && (scene?.reset(), audio.reset()),
        e.key === "?" && query("#about").click(),
        ["PageUp", "PageDown"].includes(e.key) &&
          (e.preventDefault(), selectLayer(selection.layer + (e.key === "PageUp" ? -1 : 1))),
        e.key === "Escape" &&
          (showLayerPicker(false),
          showRecipeMenu(false),
          showSamples(false),
          showExploreMenu(false),
          showSteering(false),
          showExploration(false),
          showResults(false)));
});
function updateViewport() {
  if (!window.visualViewport) return;
  const viewport = window.visualViewport;
  document.documentElement.style.setProperty("--viewport-height", `${viewport.height}px`);
  document.body.classList.toggle(
    "keyboard-open",
    compactScreen.matches && viewport.height < innerHeight * 0.75,
  );
}
window.visualViewport?.addEventListener("resize", updateViewport);
window.addEventListener("pagehide", (e) => {
  comparison.stop();
  audio.pause();
  e.persisted || (scene?.destroy(), audio.destroy());
});
window.addEventListener("pageshow", () => {
  scene?.resize();
});
bindWorkspaceResize();
const workspace = query(".workspace"),
  graphPane = query(".graph-pane"),
  mobileContext = query("#mobile-context");
let mobileContextFrame = null;
function updateMobileContext() {
  mobileContextFrame = null;
  const top = workspace.getBoundingClientRect().top + workspace.clientTop,
    controlsAbove = query(".selection-controls").getBoundingClientRect().bottom <= top,
    graphMostlyAbove =
      graphPane.getBoundingClientRect().bottom <= top + Math.min(120, workspace.clientHeight / 2);
  const hidden = !compactScreen.matches || !controlsAbove || !graphMostlyAbove;
  if (mobileContext.hidden !== hidden) mobileContext.hidden = hidden;
}
function scheduleMobileContext() {
  mobileContextFrame ??= requestAnimationFrame(updateMobileContext);
}
workspace.addEventListener("scroll", scheduleMobileContext, { passive: true });
compactScreen.addEventListener("change", scheduleMobileContext);
new IntersectionObserver(scheduleMobileContext, { root: workspace, threshold: 0 }).observe(graphPane);
const mobileContextResize = new ResizeObserver(scheduleMobileContext);
mobileContextResize.observe(workspace);
mobileContextResize.observe(graphPane);
query("#back-to-graph").onclick = () => {
  workspace.scrollTo({
    top: Math.max(
      0,
      workspace.scrollTop +
        graphPane.getBoundingClientRect().top -
        workspace.getBoundingClientRect().top -
        workspace.clientTop,
    ),
    behavior: "instant",
  });
  query("#coordinate-search").focus({ preventScroll: true });
  updateMobileContext();
};
updateMobileContext();
showSteering(!compactScreen.matches);
selectNeuron(selection.layer, selection.neuron, {
  openPanel: false,
  playSound: false,
});
scene?.setNeurons(state.neurons);
updateSamples();
updateUndo();
resizePrompt();
updateViewport();
