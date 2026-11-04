import { MODEL, influence } from "./state.js";
import { clamp } from "./math.js";

function cellCoordinates(neuron) {
  if (!Number.isInteger(neuron) || neuron < 0 || neuron >= MODEL.neurons) return null;
  return {
    row: Math.floor(neuron / MODEL.grid),
    column: neuron % MODEL.grid,
  };
}

function adjacentCell(neuron, columnDelta, rowDelta) {
  const coordinates = cellCoordinates(neuron);
  if (!coordinates || !Number.isInteger(columnDelta) || !Number.isInteger(rowDelta)) return null;
  const { row, column } = coordinates;
  const next =
    clamp(row + rowDelta, 0, MODEL.rows - 1) * MODEL.grid + clamp(column + columnDelta, 0, MODEL.grid - 1);
  return Math.min(next, MODEL.neurons - 1);
}

function interventionStyle(intervention) {
  const value = intervention?.enabled ? influence(intervention) : 0;
  const kind = value > 0 ? "positive" : value < 0 ? "negative" : "neutral";
  return {
    kind,
    value,
    amount: Math.min(1, Math.abs(value) / 3),
    color: kind === "positive" ? "#ffae65" : kind === "negative" ? "#b9a0ff" : "#bfc0c5",
  };
}

const SHEET = 4.8;
const CELL_SPACING = SHEET / Math.max(MODEL.grid - 1, MODEL.rows - 1, 1);
const CAMERA_DISTANCE = 18;

function rotate(x, y, z, view) {
  const yaw = view.yaw ?? 0.92;
  const pitch = view.pitch ?? 0.2;
  const rotatedX = Math.cos(yaw) * x - Math.sin(yaw) * z;
  const rotatedZ = Math.sin(yaw) * x + Math.cos(yaw) * z;
  return {
    x: rotatedX,
    y: Math.cos(pitch) * y - Math.sin(pitch) * rotatedZ,
    depth: Math.sin(pitch) * y + Math.cos(pitch) * rotatedZ,
  };
}

function worldPosition(neuron, layer, view) {
  const coordinates = cellCoordinates(neuron);
  if (!coordinates || !Number.isFinite(layer)) return null;
  const { row, column } = coordinates;
  return rotate(
    (layer - view.layer) * (1.15 + view.spread * 0.35),
    ((MODEL.rows - 1) / 2 - row + view.panY) * CELL_SPACING,
    ((MODEL.grid - 1) / 2 - column + view.panX) * CELL_SPACING,
    view,
  );
}

function projectCell(neuron, layer, view, viewport) {
  const position = worldPosition(neuron, layer, view);
  if (!position) return null;
  const perspective = CAMERA_DISTANCE / Math.max(2, CAMERA_DISTANCE - position.depth);
  const scale = (viewport.scale ?? viewport.spacing / CELL_SPACING) * view.zoom;
  return {
    x: viewport.cx + position.x * scale * perspective,
    y: viewport.cy - position.y * scale * perspective,
    spacing: CELL_SPACING * scale * perspective,
    perspective,
    depth: position.depth,
  };
}

function pickCell(x, y, layer, view, viewport) {
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isInteger(layer) ||
    layer < 0 ||
    layer >= MODEL.layers
  )
    return null;
  const scale = (viewport.scale ?? viewport.spacing / CELL_SPACING) * view.zoom;
  if (!Number.isFinite(scale) || scale <= 0) return null;
  const screenX = (x - viewport.cx) / scale;
  const screenY = -(y - viewport.cy) / scale;
  const origin = worldPosition(0, layer, view);
  const columnStep = rotate(0, 0, -CELL_SPACING, view);
  const rowStep = rotate(0, -CELL_SPACING, 0, view);
  const columnX = columnStep.x + (screenX * columnStep.depth) / CAMERA_DISTANCE;
  const rowX = rowStep.x + (screenX * rowStep.depth) / CAMERA_DISTANCE;
  const columnY = columnStep.y + (screenY * columnStep.depth) / CAMERA_DISTANCE;
  const rowY = rowStep.y + (screenY * rowStep.depth) / CAMERA_DISTANCE;
  const offsetX = screenX - origin.x - (screenX * origin.depth) / CAMERA_DISTANCE;
  const offsetY = screenY - origin.y - (screenY * origin.depth) / CAMERA_DISTANCE;
  const determinant = columnX * rowY - rowX * columnY;
  if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-9) return null;
  const column = Math.round((offsetX * rowY - rowX * offsetY) / determinant);
  const row = Math.round((columnX * offsetY - offsetX * columnY) / determinant);
  if (
    !Number.isInteger(row) ||
    !Number.isInteger(column) ||
    row < 0 ||
    row >= MODEL.rows ||
    column < 0 ||
    column >= MODEL.grid
  )
    return null;
  const neuron = row * MODEL.grid + column || 0;
  return cellCoordinates(neuron) ? neuron : null;
}

export { cellCoordinates, adjacentCell, interventionStyle, SHEET, CELL_SPACING, projectCell, pickCell };
