import { MODEL, influence } from "./state.js";
import { clamp } from "./math.js";

function cellCoordinates(neuron) {
  return {
    row: Math.floor(neuron / MODEL.grid),
    column: neuron % MODEL.grid,
  };
}

function adjacentCell(neuron, columnDelta, rowDelta) {
  const { row, column } = cellCoordinates(neuron);
  return clamp(row + rowDelta, 0, 95) * 96 + clamp(column + columnDelta, 0, 95);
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
const CELL_SPACING = SHEET / 95;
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
  const { row, column } = cellCoordinates(neuron);
  return rotate(
    (layer - view.layer) * (1.15 + view.spread * 0.35),
    (47.5 - row + view.panY) * CELL_SPACING,
    (47.5 - column + view.panX) * CELL_SPACING,
    view,
  );
}

function projectCell(neuron, layer, view, viewport) {
  const position = worldPosition(neuron, layer, view);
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
  const scale = (viewport.scale ?? viewport.spacing / CELL_SPACING) * view.zoom;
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
  if (Math.abs(determinant) < 1e-9) return null;
  const column = Math.round((offsetX * rowY - rowX * offsetY) / determinant);
  const row = Math.round((columnX * offsetY - offsetX * columnY) / determinant);
  if (row < 0 || row > 95 || column < 0 || column > 95) return null;
  return row * 96 + column || 0;
}

export { cellCoordinates, adjacentCell, interventionStyle, SHEET, projectCell, pickCell };
