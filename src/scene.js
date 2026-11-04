import { MODEL, neuronKey } from "./state.js";
import { clamp, spring } from "./math.js";
import {
  cellCoordinates,
  adjacentCell,
  interventionStyle,
  CELL_SPACING,
  projectCell,
  pickCell,
} from "./geometry.js";

const COMPACT_WIDTH = 900,
  NARROW_CANVAS_WIDTH = 560,
  TAU = Math.PI * 2,
  HALF_COLUMNS = (MODEL.grid - 1) / 2,
  HALF_ROWS = (MODEL.rows - 1) / 2,
  CORNER_CELLS = [0, MODEL.grid - 1, MODEL.neurons - 1, (MODEL.rows - 1) * MODEL.grid],
  CENTER_CELL = Math.floor(MODEL.rows / 2) * MODEL.grid + Math.floor(MODEL.grid / 2),
  DEFAULT_VIEW = {
    layer: Math.min(14, MODEL.layers - 1),
    zoom: 1,
    panX: 0,
    panY: 0,
    spread: 0,
    yaw: 0.76,
    pitch: 0.18,
  };

function createSprite(kind = "neutral") {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const context = canvas.getContext("2d"),
    colors =
      kind === "positive"
        ? ["#fff4d6", "#ffd59a", "#ff9e42", "#b95d21"]
        : kind === "negative"
          ? ["#f2eaff", "#d1beff", "#a486f0", "#574381"]
          : ["#f2f2f3", "#bfc0c5", "#76777d", "#303137"],
    gradient = context.createRadialGradient(24, 22, 1, 33, 34, 21);
  colors.forEach((color, index) => gradient.addColorStop(index / 3, color));
  context.fillStyle = gradient;
  context.beginPath();
  context.arc(32, 32, 21, 0, TAU);
  context.fill();
  return canvas;
}

class GraphScene {
  constructor(options) {
    Object.assign(this, options);
    this.context = this.canvas.getContext("2d");
    this.overlayContext = this.overlay.getContext("2d");
    this.selection =
      this.neuronAtCell(options.selection?.layer, options.selection?.neuron) === null
        ? { layer: DEFAULT_VIEW.layer, neuron: 0 }
        : { ...options.selection };
    this.camera = { ...DEFAULT_VIEW, layer: this.selection.layer };
    this.target = { ...this.camera };
    this.velocity = Object.fromEntries(Object.keys(DEFAULT_VIEW).map((property) => [property, 0]));
    this.sprites = Object.fromEntries(
      ["neutral", "positive", "negative"].map((kind) => [kind, createSprite(kind)]),
    );
    this.neurons = [];
    this.recipe = new Map();
    this.weightMode = false;
    this.weightLayer = null;
    this.weightRanks = null;
    this.weightLayers = null;
    this.weightTops = null;
    this.weightFloor = 0.12;
    this.active = true;
    this.isolated = false;
    this.frame = null;
    this.lastTime = 0;
    this.width = this.height = 1;
    this.pointers = new Map();
    this.renderedLayers = [];
    this.hoverLayer = null;
    this.events = new AbortController();
    this.reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
    this.bindInput();
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(this.canvas);
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.hidden) {
          if (this.frame !== null) cancelAnimationFrame(this.frame);
          this.frame = null;
          this.lastTime = 0;
        } else {
          this.invalidate();
        }
      },
      { signal: this.events.signal },
    );
    this.resize();
  }

  neuronAtCell(layer, cell) {
    return Number.isInteger(layer) && layer >= 0 && layer < MODEL.layers && cellCoordinates(cell)
      ? cell
      : null;
  }

  setSelection(selection, pulse = true) {
    if (this.neuronAtCell(selection.layer, selection.neuron) === null) return;
    const layerChanged = this.selection.layer !== selection.layer;
    this.selection = { ...selection };
    this.target.layer = selection.layer;
    this.clearHover();
    if (layerChanged) {
      if (this.target.zoom > 1.7 && this.overviewAngles) Object.assign(this.target, this.overviewAngles);
      this.target.panX = this.target.panY = 0;
      this.target.zoom = 1;
      this.onDetail?.(false);
    }
    if (this.target.zoom > 1.7) this.centerOn(selection);
    if (pulse && !this.reducedMotion.matches) this.pulseStart = performance.now();
    this.invalidate();
  }

  centerOn(selection) {
    const coordinates = cellCoordinates(selection.neuron);
    if (!coordinates) return;
    const { row, column } = coordinates,
      viewport = this.viewport(this.target),
      cellScale = viewport.scale * this.target.zoom * CELL_SPACING,
      visibleHalfColumns = this.width / (2 * cellScale * Math.sin(this.target.yaw)),
      visibleHalfRows = (viewport.bottom - viewport.top) / (2 * cellScale * Math.cos(this.target.pitch)),
      maxPanX = clamp(HALF_COLUMNS - visibleHalfColumns + 3, 0, HALF_COLUMNS),
      maxPanY = clamp(HALF_ROWS - visibleHalfRows + 3, 0, HALF_ROWS);
    this.target.panX = clamp(column - HALF_COLUMNS, -maxPanX, maxPanX);
    this.target.panY = clamp(row - HALF_ROWS, -maxPanY, maxPanY);
  }

  setNeurons(neurons) {
    this.neurons = neurons.filter(({ layer, neuron }) => this.neuronAtCell(layer, neuron) !== null);
    this.recipe = new Map(this.neurons.map((neuron) => [neuronKey(neuron), neuron]));
    this.invalidate();
  }

  setWeights(enabled, layer, ranks) {
    this.weightMode = enabled;
    this.weightLayer = layer;
    this.weightRanks = ranks;
    this.weightLayers = null;
    this.weightTops = null;
    this.weightFloor = 0.12;
    this.invalidate();
  }

  setWeightLayers(enabled, layers, tops, floor) {
    this.weightMode = enabled;
    this.weightLayer = null;
    this.weightRanks = null;
    this.weightLayers = layers;
    this.weightTops = tops ?? null;
    this.weightFloor = floor ?? 0.12;
    this.invalidate();
  }

  setActive(active) {
    this.active = active;
    this.clearHover();
    if (active) {
      this.lastTime = 0;
      this.invalidate();
    }
  }

  setStackPreview(enabled) {
    this.target.spread = enabled ? 1 : 0;
    this.invalidate();
  }

  previewLayer(layer) {
    this.hoverLayer = layer;
    this.hover = null;
    this.onHover?.(null);
    this.invalidate();
  }

  clearHover() {
    this.hover = null;
    this.hoverKey = null;
    this.hoverLayer = null;
    this.onHover?.(null);
  }

  toggleIsolation() {
    this.isolated = !this.isolated;
    this.onIsolation?.(this.isolated);
    this.invalidate();
  }

  zoomBy(factor) {
    const previousZoom = this.target.zoom;
    this.target.zoom = clamp(previousZoom * factor, 0.7, 10);
    if (previousZoom <= 1.7 && this.target.zoom > 1.7) this.centerOn(this.selection);
    if (previousZoom > 1.7 && this.target.zoom <= 1.7) this.target.panX = this.target.panY = 0;
    this.onDetail?.(this.target.zoom > 1.7);
    this.invalidate();
  }

  inspect(selection = this.selection) {
    if (this.target.zoom > 1.7) {
      this.target.zoom = 1;
      this.target.panX = this.target.panY = 0;
      if (this.overviewAngles) Object.assign(this.target, this.overviewAngles);
      this.onDetail?.(false);
    } else {
      this.overviewAngles = { yaw: this.target.yaw, pitch: this.target.pitch };
      this.target.zoom = this.width <= NARROW_CANVAS_WIDTH ? 7 : 2.8;
      this.target.yaw = 1.34;
      this.target.pitch = 0.08;
      this.centerOn(selection);
      this.onDetail?.(true);
    }
    this.clearHover();
    this.invalidate();
  }

  reset() {
    Object.assign(this.target, DEFAULT_VIEW, { layer: this.selection.layer });
    this.isolated = false;
    this.onIsolation?.(false);
    this.onDetail?.(false);
    this.clearHover();
    this.invalidate();
  }

  resize() {
    const bounds = this.canvas.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    this.width = bounds.width;
    this.height = bounds.height;
    this.dpr = Math.min(devicePixelRatio || 1, 2);
    for (const canvas of [this.canvas, this.overlay]) {
      canvas.width = Math.round(bounds.width * this.dpr);
      canvas.height = Math.round(bounds.height * this.dpr);
    }
    this.context.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.overlayContext.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.invalidate();
  }

  viewport(camera = this.camera) {
    const compact = this.width <= NARROW_CANVAS_WIDTH,
      topInset = 42,
      bottomInset = 28,
      availableHeight = Math.max(40, this.height - topInset - bottomInset),
      layerRadius = compact ? 2 : 4,
      overviewCamera = { ...camera, zoom: 1, panX: 0, panY: 0, spread: 0 };
    let halfWidth = 1,
      halfHeight = 1;
    for (let layerOffset = -layerRadius; layerOffset <= layerRadius; layerOffset++) {
      for (const cornerCell of CORNER_CELLS) {
        const corner = projectCell(cornerCell, camera.layer + layerOffset, overviewCamera, {
          cx: 0,
          cy: 0,
          scale: 1,
        });
        halfWidth = Math.max(halfWidth, Math.abs(corner.x));
        halfHeight = Math.max(halfHeight, Math.abs(corner.y));
      }
    }
    return {
      cx: this.width * 0.5,
      cy: topInset + availableHeight * 0.5,
      scale: Math.min(
        (this.width - (compact ? 36 : 100)) / (2 * halfWidth),
        availableHeight / (2 * halfHeight),
      ),
      top: topInset - 34,
      bottom: this.height - bottomInset + 22,
    };
  }

  node(layer, cell) {
    return projectCell(cell, layer, this.camera, this.viewport());
  }

  pointerPosition(event) {
    const bounds = this.canvas.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  }

  pick(x, y) {
    const viewport = this.viewport();
    if (
      y < viewport.top ||
      y > viewport.bottom ||
      Math.abs(this.camera.layer - this.selection.layer) > 0.12
    ) {
      return null;
    }
    const hits = this.renderedLayers.flatMap((layer) => {
      const cell = pickCell(x, y, layer, this.camera, viewport);
      return cell === null
        ? []
        : [
            {
              kind: layer === this.selection.layer ? "neuron" : "layer",
              layer,
              cell,
              neuron: this.neuronAtCell(layer, cell),
              ...projectCell(cell, layer, this.camera, viewport),
            },
          ];
    });
    const neuronHit = hits.find((hit) => hit.kind === "neuron");
    return neuronHit || (hits.sort((left, right) => right.depth - left.depth)[0] ?? null);
  }

  bindInput() {
    const listen = (type, listener, options = {}) =>
      this.canvas.addEventListener(type, listener, { ...options, signal: this.events.signal });
    const pointerDistance = () => {
      const [first, second] = this.pointers.values();
      return Math.hypot(first.x - second.x, first.y - second.y);
    };
    listen("pointerdown", (event) => {
      this.canvas.setPointerCapture(event.pointerId);
      this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (this.pointers.size === 1) {
        this.gesture = {
          moved: 0,
          pinched: false,
          pan: event.shiftKey || event.button === 2 || this.target.zoom > 1.7,
        };
      } else {
        this.gesture.pinched = true;
        this.gesture.distance = pointerDistance();
      }
      this.clearHover();
      this.onInteraction?.("start");
    });
    listen("contextmenu", (event) => event.preventDefault());
    listen("pointermove", (event) => {
      const previous = this.pointers.get(event.pointerId);
      if (previous) {
        this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (this.pointers.size > 1) {
          const distance = pointerDistance();
          if (this.gesture.distance > 0) this.zoomBy(distance / this.gesture.distance);
          this.gesture.distance = distance;
        } else {
          const deltaX = event.clientX - previous.x,
            deltaY = event.clientY - previous.y;
          this.gesture.moved += Math.abs(deltaX) + Math.abs(deltaY);
          if (this.gesture.pan) {
            const cellScale = this.viewport().scale * this.target.zoom * CELL_SPACING;
            this.target.panX = clamp(
              this.target.panX - deltaX / (cellScale * Math.sin(this.target.yaw)),
              -MODEL.grid / 2,
              MODEL.grid / 2,
            );
            this.target.panY = clamp(this.target.panY - deltaY / cellScale, -MODEL.rows / 2, MODEL.rows / 2);
          } else {
            this.target.yaw = clamp(this.target.yaw + deltaX * 0.004, 0.3, 1.5);
            this.target.pitch = clamp(this.target.pitch + deltaY * 0.003, -0.55, 0.55);
          }
        }
        this.invalidate();
        return;
      }
      if (event.pointerType === "touch") return;
      const position = this.pointerPosition(event),
        hit = this.pick(position.x, position.y),
        hoverKey = hit ? `${hit.kind}:${hit.layer}:${hit.kind === "neuron" ? hit.neuron : ""}` : null;
      if (hoverKey !== this.hoverKey) {
        this.hoverKey = hoverKey;
        this.hover = hit?.kind === "neuron" ? hit : null;
        this.hoverLayer = hit?.kind === "layer" ? hit.layer : null;
        this.onHover?.(this.hover);
        if (this.hover) this.onInteraction?.("hover", this.hover);
        this.invalidate();
      }
      this.canvas.style.cursor = hit?.kind === "layer" ? "pointer" : hit ? "crosshair" : "grab";
    });
    const endPointer = (event, cancelled = false) => {
      if (!this.pointers.has(event.pointerId)) return;
      const gesture = this.gesture;
      this.pointers.delete(event.pointerId);
      if (!this.pointers.size) this.gesture = null;
      if (!cancelled && !gesture?.pinched && gesture?.moved < 7 && event.button !== 2) {
        const position = this.pointerPosition(event),
          hit = this.pick(position.x, position.y);
        if (hit?.kind === "layer") {
          this.onLayerSelect?.(hit.layer);
        } else if (hit) {
          if (event.pointerType === "touch" && hit.spacing < 18 && this.target.zoom <= 1.7) {
            this.inspect(hit);
            this.onInteraction?.("detail");
          } else {
            this.onSelect?.({ layer: hit.layer, neuron: hit.neuron });
          }
        }
      }
      this.invalidate();
    };
    listen("pointerup", (event) => endPointer(event));
    listen("pointercancel", (event) => endPointer(event, true));
    listen("lostpointercapture", (event) => endPointer(event, true));
    listen("pointerleave", () => {
      this.clearHover();
      this.invalidate();
    });
    listen(
      "wheel",
      (event) => {
        event.preventDefault();
        this.clearHover();
        this.zoomBy(Math.exp(-clamp(event.deltaY, -150, 150) * 0.0018));
      },
      { passive: false },
    );
    listen("dblclick", (event) => {
      event.preventDefault();
      this.inspect();
    });
    listen("keydown", (event) => {
      const directions = {
        ArrowLeft: [-1, 0],
        ArrowRight: [1, 0],
        ArrowUp: [0, -1],
        ArrowDown: [0, 1],
      };
      if (directions[event.key]) {
        event.preventDefault();
        if (event.altKey) {
          this.target.yaw = clamp(this.target.yaw + directions[event.key][0] * 0.12, 0.3, 1.5);
          this.target.pitch = clamp(this.target.pitch + directions[event.key][1] * 0.1, -0.55, 0.55);
          this.invalidate();
        } else {
          const cell = adjacentCell(this.selection.neuron, ...directions[event.key]);
          if (cell === null) return;
          this.onSelect?.({
            layer: this.selection.layer,
            neuron: this.neuronAtCell(this.selection.layer, cell),
          });
        }
      }
      if (["+", "=", "-"].includes(event.key)) {
        event.preventDefault();
        this.zoomBy(event.key === "-" ? 1 / 1.2 : 1.2);
      }
    });
  }

  invalidate() {
    if (this.frame === null && this.active && !document.hidden) {
      this.frame = requestAnimationFrame((time) => this.draw(time));
    }
  }

  draw(time) {
    this.frame = null;
    if (!this.active) return;
    const deltaSeconds = clamp((time - (this.lastTime || time - 16.67)) / 1e3, 0.001, 0.05);
    this.lastTime = time;
    let moving = false;
    for (const property of Object.keys(this.camera)) {
      const motion = this.reducedMotion.matches
        ? { value: this.target[property], velocity: 0 }
        : spring(
            this.camera[property],
            this.velocity[property],
            this.target[property],
            deltaSeconds,
            this.pointers.size ? 17 : 10,
          );
      this.camera[property] = motion.value;
      this.velocity[property] = motion.velocity;
      if (Math.abs(motion.value - this.target[property]) > 1e-4 || Math.abs(motion.velocity) > 0.001)
        moving = true;
    }
    const context = this.context,
      viewport = this.viewport();
    context.clearRect(0, 0, this.width, this.height);
    this.overlayContext.clearRect(0, 0, this.width, this.height);
    context.save();
    context.beginPath();
    context.rect(0, viewport.top, this.width, Math.max(0, viewport.bottom - viewport.top));
    context.clip();
    const layerRadius = this.weightLayers ? MODEL.layers : this.width <= NARROW_CANVAS_WIDTH ? 2 : 4;
    this.renderedLayers = [];
    for (let layer = 0; layer < MODEL.layers; layer++) {
      if (
        Math.abs(layer - this.camera.layer) < layerRadius + 0.01 &&
        (!this.isolated || layer === this.selection.layer)
      ) {
        this.renderedLayers.push(layer);
      }
    }
    this.renderedLayers.sort(
      (left, right) =>
        projectCell(CENTER_CELL, left, this.camera, viewport).depth -
        projectCell(CENTER_CELL, right, this.camera, viewport).depth,
    );
    const layerLabels = [];
    for (const layer of this.renderedLayers) {
      const label = this.drawLayer(layer);
      if (label) layerLabels.push(label);
    }
    if (!this.weightMode) {
      for (const neuron of this.neurons) {
        if (neuron.enabled && this.renderedLayers.includes(neuron.layer))
          this.drawIntervention(neuron, false);
      }
    }
    this.drawIntervention(this.selection, true);
    const selectedNode = this.node(this.selection.layer, this.selection.neuron),
      pulseAge = time - (this.pulseStart || -1e4);
    if (pulseAge >= 0 && pulseAge < 650 && !this.reducedMotion.matches) {
      context.beginPath();
      context.arc(selectedNode.x, selectedNode.y, 9 + pulseAge * 0.04, 0, TAU);
      context.strokeStyle = `rgba(255,255,255,${0.25 * (1 - pulseAge / 650) ** 2})`;
      context.lineWidth = 0.8;
      context.stroke();
      moving = true;
    }
    if (this.hover) {
      const hoveredNode = this.node(this.hover.layer, this.hover.neuron);
      context.strokeStyle = "#ffffffbb";
      context.lineWidth = 1;
      context.strokeRect(hoveredNode.x - 5, hoveredNode.y - 5, 10, 10);
    }
    context.restore();
    if (this.hover && !this.pointers.size && !moving) this.drawLoupe(this.hover);
    this.onLayers?.(layerLabels);
    this.onAnchor?.({
      x: selectedNode.x,
      y: selectedNode.y,
      moving,
      orbiting: this.pointers.size > 0,
      visible:
        selectedNode.y >= viewport.top &&
        selectedNode.y <= viewport.bottom &&
        selectedNode.x > 0 &&
        selectedNode.x < this.width,
    });
    if (moving) this.invalidate();
    else this.lastTime = 0;
  }

  drawLayer(layer) {
    const context = this.context,
      viewport = this.viewport(),
      layerDistance = Math.abs(layer - this.camera.layer),
      selected = layer === this.selection.layer,
      hovered = layer === this.hoverLayer,
      focusIntensity = Math.exp(-layerDistance * 1.7),
      zoomOpacity = selected ? 1 : clamp(2.8 - this.camera.zoom, 0.06, 1),
      layerOpacity = Math.max(0.28, 1 - layerDistance / 7) * zoomOpacity,
      corners = CORNER_CELLS.map((cell) => projectCell(cell, layer, this.camera, viewport));
    context.beginPath();
    corners.forEach((corner, index) => {
      if (index) context.lineTo(corner.x, corner.y);
      else context.moveTo(corner.x, corner.y);
    });
    context.closePath();
    context.fillStyle = `rgba(${selected ? "177,184,205" : "100,107,125"},${(0.012 + focusIntensity * 0.015 + (hovered ? 0.045 : 0)) * layerOpacity})`;
    context.fill();
    context.strokeStyle = hovered
      ? "#e3d6baaa"
      : `rgba(200,205,220,${(0.32 + focusIntensity * 0.18) * layerOpacity})`;
    context.lineWidth = selected || hovered ? 1 : 0.6;
    context.stroke();
    context.strokeStyle = `rgba(170,180,200,${(0.03 + focusIntensity * 0.035) * layerOpacity})`;
    context.lineWidth = 0.5;
    for (let gridLine = 16; gridLine < Math.max(MODEL.grid, MODEL.rows); gridLine += 16) {
      const segments = [];
      if (gridLine < MODEL.rows)
        segments.push([gridLine * MODEL.grid, Math.min((gridLine + 1) * MODEL.grid, MODEL.neurons) - 1]);
      if (gridLine < MODEL.grid) segments.push([gridLine, (MODEL.rows - 1) * MODEL.grid + gridLine]);
      for (const [startCell, endCell] of segments) {
        const start = projectCell(startCell, layer, this.camera, viewport),
          end = projectCell(endCell, layer, this.camera, viewport);
        if (!start || !end) continue;
        context.beginPath();
        context.moveTo(start.x, start.y);
        context.lineTo(end.x, end.y);
        context.stroke();
      }
    }
    const cellStep = selected ? 1 : 4;
    context.globalAlpha = (selected ? 0.58 : 0.32) * layerOpacity;
    for (let row = 0; row < MODEL.rows; row += cellStep) {
      for (let column = 0; column < MODEL.grid; column += cellStep) {
        const cell = row * MODEL.grid + column;
        const point = projectCell(cell, layer, this.camera, viewport);
        if (
          !point ||
          point.x < -8 ||
          point.x > this.width + 8 ||
          point.y < viewport.top - 8 ||
          point.y > viewport.bottom + 8
        )
          continue;
        const radius = clamp(point.spacing * (selected ? 0.24 : 0.18), 0.5, 4.5),
          ranks =
            this.weightLayers?.get(layer) ??
            (selected && this.weightLayer === layer ? this.weightRanks : null);
        if (this.weightMode && ranks) {
          context.globalAlpha =
            (this.weightFloor + (1 - this.weightFloor) * ranks[cell]) *
            (selected ? 1 : 0.3 + 0.7 * layerOpacity);
        }
        context.drawImage(
          this.sprites.neutral,
          point.x - radius * 1.52,
          point.y - radius * 1.52,
          radius * 3.04,
          radius * 3.04,
        );
      }
    }
    const topCells = !selected && this.weightMode ? this.weightTops?.get(layer) : null,
      topRanks = topCells && this.weightLayers?.get(layer);
    if (topCells && topRanks) {
      for (const cell of topCells) {
        const point = projectCell(cell, layer, this.camera, viewport);
        if (
          !point ||
          point.x < -8 ||
          point.x > this.width + 8 ||
          point.y < viewport.top - 8 ||
          point.y > viewport.bottom + 8
        )
          continue;
        const radius = clamp(point.spacing * 0.24, 0.5, 4.5);
        context.globalAlpha =
          (this.weightFloor + (1 - this.weightFloor) * topRanks[cell]) * (0.3 + 0.7 * layerOpacity);
        context.drawImage(
          this.sprites.neutral,
          point.x - radius * 1.52,
          point.y - radius * 1.52,
          radius * 3.04,
          radius * 3.04,
        );
      }
    }
    context.globalAlpha = 1;
    if (this.camera.zoom > 1.7) return null;
    const labelX = projectCell(Math.floor(MODEL.grid / 2), layer, this.camera, viewport).x,
      labelY = Math.min(corners[0].y, corners[1].y) - 27;
    return zoomOpacity < 0.5 ||
      labelX < 22 ||
      labelX > this.width - 22 ||
      labelY < viewport.top - 40 ||
      labelY > viewport.bottom
      ? null
      : { layer, x: labelX, y: labelY, focused: selected, hovered };
  }

  drawIntervention(neuron, selected) {
    const context = this.context,
      point = this.node(neuron.layer, neuron.neuron),
      style = this.weightMode
        ? interventionStyle(null)
        : interventionStyle(this.recipe.get(neuronKey(neuron))),
      radius = selected ? 5.5 : 4;
    if (!point) return;
    if (style.kind !== "neutral") {
      const glow = context.createRadialGradient(
        point.x,
        point.y,
        0,
        point.x,
        point.y,
        26 + style.amount * 16,
      );
      glow.addColorStop(0, style.color + "77");
      glow.addColorStop(1, style.color + "00");
      context.fillStyle = glow;
      context.fillRect(point.x - 44, point.y - 44, 88, 88);
    }
    context.drawImage(
      this.sprites[style.kind],
      point.x - radius * 1.52,
      point.y - radius * 1.52,
      radius * 3.04,
      radius * 3.04,
    );
    if (selected) {
      context.beginPath();
      context.arc(point.x, point.y, 9, 0, TAU);
      context.strokeStyle = "#ffffffa0";
      context.lineWidth = 0.8;
      context.stroke();
    }
  }

  drawLoupe(hit) {
    if (this.width <= NARROW_CANVAS_WIDTH || this.height < 220) return;
    const context = this.overlayContext,
      size = 148,
      left = clamp(hit.x + 30, 12, this.width - size - 12),
      top = clamp(hit.y - 165, 12, this.height - size - 42);
    context.fillStyle = "#111113f5";
    context.strokeStyle = "#ffffff32";
    context.lineWidth = 1;
    context.beginPath();
    context.roundRect(left, top, size, size + 30, 14);
    context.fill();
    context.stroke();
    const coordinates = cellCoordinates(hit.cell);
    if (!coordinates) return;
    const { row: centerRow, column: centerColumn } = coordinates;
    for (let rowOffset = -3; rowOffset <= 3; rowOffset++) {
      for (let columnOffset = -3; columnOffset <= 3; columnOffset++) {
        if (
          centerRow + rowOffset < 0 ||
          centerRow + rowOffset >= MODEL.rows ||
          centerColumn + columnOffset < 0 ||
          centerColumn + columnOffset >= MODEL.grid
        )
          continue;
        const neuron = this.neuronAtCell(
            hit.layer,
            (centerRow + rowOffset) * MODEL.grid + centerColumn + columnOffset,
          ),
          style = this.weightMode
            ? interventionStyle(null)
            : interventionStyle(this.recipe.get(`${hit.layer}:${neuron}`)),
          x = left + 74 + columnOffset * 17,
          y = top + 74 + rowOffset * 17;
        if (neuron === null) continue;
        if (
          this.weightMode &&
          (this.weightLayers?.get(hit.layer) ?? (this.weightLayer === hit.layer ? this.weightRanks : null))
        ) {
          context.globalAlpha = 0.12 + 0.88 * (this.weightLayers?.get(hit.layer) ?? this.weightRanks)[neuron];
        }
        context.drawImage(this.sprites[style.kind], x - 5, y - 5, 10, 10);
        context.globalAlpha = 1;
        if (columnOffset === 0 && rowOffset === 0) {
          context.strokeStyle = "#fff";
          context.strokeRect(x - 7, y - 7, 14, 14);
        }
      }
    }
    context.fillStyle = "#ddd";
    context.textAlign = "center";
    context.font = '12px "Helvetica Neue",Arial';
    context.fillText(`L${hit.layer} · N${hit.neuron}`, left + 74, top + 164);
  }

  destroy() {
    this.events.abort();
    this.observer.disconnect();
    if (this.frame !== null) cancelAnimationFrame(this.frame);
  }
}

export { COMPACT_WIDTH, GraphScene };
