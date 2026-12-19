import { formatNumber } from "../math/engine";
import type { WorkspaceSettings } from "../types";
import type { PlotBounds, PlotData } from "./plotData";

export const PAPER = "#fbfaf6";
const INK = "#1a2823";
const MUTED = "#6c7872";
const AXIS = "rgba(26, 40, 35, 0.62)";
const GRID_MAJOR = "rgba(26, 40, 35, 0.095)";
const GRID_MINOR = "rgba(26, 40, 35, 0.04)";
const LABEL_BG = "rgba(255, 253, 248, 0.95)";
const UI_FONT = '"DM Sans", "Segoe UI", sans-serif';
const MONO_FONT = '"JetBrains Mono", "SFMono-Regular", Menlo, monospace';

/** Sequential palette for field magnitude (low → high). */
export const MAGNITUDE_STOPS = ["#7cc4b1", "#3b9d86", "#0c7562", "#07514a"];

export interface Camera2D {
  cx: number;
  cy: number;
  scale: number;
}

interface SceneLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  width: number;
  dash?: number[];
}

interface SceneArrow {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  lineWidth: number;
  headLength: number;
  headWidth: number;
  opacity: number;
}

type TextAlign = "left" | "center" | "right";
type TextBaseline = "top" | "middle" | "bottom";

interface SceneLabel {
  x: number;
  y: number;
  text: string;
  color: string;
  size: number;
  weight: number;
  family: string;
  align: TextAlign;
  baseline: TextBaseline;
}

interface ScenePill {
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
  fill: string;
  stroke: string;
  textColor: string;
  font: string;
  fontSize: number;
  fontWeight: number;
}

interface SceneDot {
  x: number;
  y: number;
  r: number;
  fill: string;
  stroke?: string;
  strokeWidth?: number;
}

interface SceneLegend {
  x: number;
  y: number;
  width: number;
  height: number;
  title: string;
  stops: string[];
  minLabel: string;
  maxLabel: string;
}

export interface SceneHandle {
  x: number;
  y: number;
  color: string;
  selected: boolean;
  hovered: boolean;
  dragging: boolean;
}

export interface Scene2D {
  width: number;
  height: number;
  background: string | null;
  lines: SceneLine[];
  arrows: SceneArrow[];
  labels: SceneLabel[];
  pills: ScenePill[];
  dots: SceneDot[];
  handles: SceneHandle[];
  legend?: SceneLegend;
}

export interface BuildScene2DOptions {
  width: number;
  height: number;
  camera: Camera2D;
  plot: PlotData;
  settings: WorkspaceSettings;
  selectedId?: string | null;
  hoverId?: string | null;
  /** undefined = paper, null = transparent. */
  background?: string | null;
  /** Set false for tiny previews. */
  showFieldLegend?: boolean;
  /** Interactive drag knobs at editable vector tips; off for exports. */
  showHandles?: boolean;
  hoverHandleId?: string | null;
  dragHandle?: { id: string; label: string } | null;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function hexToRgb(hex: string): [number, number, number] {
  const normalized = hex.replace("#", "");
  const full = normalized.length === 3 ? normalized.split("").map((c) => c + c).join("") : normalized;
  const n = Number.parseInt(full, 16);
  if (!Number.isFinite(n)) return [11, 122, 99];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function withAlpha(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function magnitudeColor(t: number): string {
  const x = clamp(t, 0, 1) * (MAGNITUDE_STOPS.length - 1);
  const index = Math.min(MAGNITUDE_STOPS.length - 2, Math.floor(x));
  const local = x - index;
  const a = hexToRgb(MAGNITUDE_STOPS[index]);
  const b = hexToRgb(MAGNITUDE_STOPS[index + 1]);
  return `rgb(${Math.round(a[0] + (b[0] - a[0]) * local)}, ${Math.round(a[1] + (b[1] - a[1]) * local)}, ${Math.round(a[2] + (b[2] - a[2]) * local)})`;
}

/** Chooses a 1 / 2 / 5 × 10ⁿ grid step that lands near `targetPx` pixels. */
export function niceStep(scale: number, targetPx = 78): number {
  const raw = targetPx / Math.max(scale, 1e-9);
  const power = Math.pow(10, Math.floor(Math.log10(raw)));
  const fraction = raw / power;
  const nice = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10;
  return nice * power;
}

export function fitCamera2D(
  bounds: PlotBounds,
  width: number,
  height: number,
  padding = 48,
  topInset = 0,
): Camera2D {
  const spanX = Math.max(bounds.max[0] - bounds.min[0], 4);
  const spanY = Math.max(bounds.max[1] - bounds.min[1], 4);
  // `topInset` reserves extra room for the floating graph toolbar so labels
  // near the top edge are not hidden underneath it.
  const usableW = Math.max(width - padding * 2, 80);
  const usableH = Math.max(height - padding * 2 - topInset, 80);
  const scale = clamp(Math.min(usableW / spanX, usableH / spanY), 0.05, 5000);
  return {
    cx: (bounds.min[0] + bounds.max[0]) / 2,
    cy: (bounds.min[1] + bounds.max[1]) / 2 + topInset / 2 / scale,
    scale,
  };
}

function mod5(index: number): number {
  return ((index % 5) + 5) % 5;
}

function drawFieldArrows(
  scene: Scene2D,
  options: BuildScene2DOptions,
  camera: Camera2D,
  sx: (x: number) => number,
  sy: (y: number) => number,
  xmin: number,
  xmax: number,
  ymin: number,
  ymax: number,
): void {
  const { plot, settings, width, height } = options;
  if (plot.fields.length === 0) return;

  const density = clamp(Math.round(settings.fieldDensity), 4, 24);
  let spacingPx = Math.min(width, height) / (density + 1);
  let spacing = spacingPx / camera.scale;

  // Keep the sample count bounded on very wide or very tall viewports.
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const nx = Math.floor((xmax - xmin) / spacing) + 2;
    const ny = Math.floor((ymax - ymin) / spacing) + 2;
    if (nx * ny <= 2400) break;
    spacing *= 1.35;
    spacingPx *= 1.35;
  }

  interface Sample {
    x: number;
    y: number;
    dirX: number;
    dirY: number;
    mag: number;
    fieldIndex: number;
    color: string;
  }

  const samples: Sample[] = [];
  const startIx = Math.ceil(xmin / spacing);
  const endIx = Math.floor(xmax / spacing);
  const startIy = Math.ceil(ymin / spacing);
  const endIy = Math.floor(ymax / spacing);
  let maxMag = 0;

  plot.fields.forEach((field, fieldIndex) => {
    for (let ix = startIx; ix <= endIx; ix += 1) {
      for (let iy = startIy; iy <= endIy; iy += 1) {
        const x = ix * spacing;
        const y = iy * spacing;
        const value = field.sampler.sample([x, y, 0]);
        if (!value || value.length < 2) continue;
        const fx = value[0];
        const fy = value[1];
        if (!Number.isFinite(fx) || !Number.isFinite(fy)) continue;
        const mag = Math.hypot(fx, fy);
        if (!Number.isFinite(mag) || mag <= 1e-12) continue;
        if (mag > maxMag) maxMag = mag;
        samples.push({
          x,
          y,
          dirX: fx / mag,
          dirY: fy / mag,
          mag,
          fieldIndex,
          color: field.color,
        });
      }
    }
  });

  if (samples.length === 0 || maxMag <= 0) return;

  const baseLength = spacingPx * (settings.fieldNormalize ? 0.72 : 0.82);
  for (const sample of samples) {
    const relative = sample.mag / maxMag;
    const length = settings.fieldNormalize ? baseLength : baseLength * relative;
    if (length < 1.2) continue;
    const tailX = sx(sample.x);
    const tailY = sy(sample.y);
    const tipX = tailX + sample.dirX * length;
    const tipY = tailY - sample.dirY * length;
    if (
      Math.max(tailX, tipX) < -20 ||
      Math.min(tailX, tipX) > width + 20 ||
      Math.max(tailY, tipY) < -20 ||
      Math.min(tailY, tipY) > height + 20
    ) {
      continue;
    }
    const color = settings.fieldColorByMagnitude
      ? magnitudeColor(relative)
      : plot.fields[sample.fieldIndex]?.color ?? sample.color;
    const headLength = clamp(length * 0.36, 3, 7.5);
    scene.arrows.push({
      x1: tailX,
      y1: tailY,
      x2: tipX,
      y2: tipY,
      color,
      lineWidth: 1.6,
      headLength,
      headWidth: headLength * 0.78,
      opacity: 0.9,
    });
  }

  if (settings.fieldColorByMagnitude && options.showFieldLegend !== false) {
    const widthLegend = 172;
    const heightLegend = 56;
    scene.legend = {
      x: width - widthLegend - 18,
      y: height - heightLegend - 18,
      width: widthLegend,
      height: heightLegend,
      title: "Vector field magnitude  |F|",
      stops: [...MAGNITUDE_STOPS],
      minLabel: "0",
      maxLabel: formatNumber(maxMag),
    };
  }
}

function pillsOverlap(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; width: number; height: number },
  padding = 4,
): boolean {
  return !(
    a.x + a.w + padding <= b.x ||
    b.x + b.width + padding <= a.x ||
    a.y + a.h + padding <= b.y ||
    b.y + b.height + padding <= a.y
  );
}

/** Places a label pill near its preferred spot, nudging it away from other pills. */
function placePill(
  preferredX: number,
  preferredY: number,
  width: number,
  height: number,
  canvasWidth: number,
  canvasHeight: number,
  existing: ScenePill[],
): { x: number; y: number } {
  const maxX = Math.max(8, canvasWidth - width - 8);
  const maxY = Math.max(8, canvasHeight - height - 8);
  const offsets: Array<[number, number]> = [
    [0, 0],
    [0, -31],
    [0, 31],
    [-width - 22, 0],
    [22, 0],
    [22, -31],
    [-width - 22, -31],
    [22, 31],
    [-width - 22, 31],
    [0, -62],
    [0, 62],
  ];
  for (const [dx, dy] of offsets) {
    const x = clamp(preferredX + dx, 8, maxX);
    const y = clamp(preferredY + dy, 8, maxY);
    const candidate = { x, y, w: width, h: height };
    if (!existing.some((pill) => pillsOverlap(candidate, pill))) return { x, y };
  }
  return { x: clamp(preferredX, 8, maxX), y: clamp(preferredY, 8, maxY) };
}

export function buildScene2D(options: BuildScene2DOptions): Scene2D {
  const { width, height, camera, plot, settings } = options;
  const scene: Scene2D = {
    width,
    height,
    background: options.background === undefined ? PAPER : options.background,
    lines: [],
    arrows: [],
    labels: [],
    pills: [],
    dots: [],
    handles: [],
  };

  if (width <= 0 || height <= 0) return scene;

  const sx = (x: number) => width / 2 + (x - camera.cx) * camera.scale;
  const sy = (y: number) => height / 2 - (y - camera.cy) * camera.scale;
  const worldX = (px: number) => camera.cx + (px - width / 2) / camera.scale;
  const worldY = (py: number) => camera.cy - (py - height / 2) / camera.scale;

  const xmin = worldX(0);
  const xmax = worldX(width);
  const ymin = worldY(height);
  const ymax = worldY(0);

  const major = niceStep(camera.scale);
  const minor = major / 5;

  // --- Grid ---------------------------------------------------------------
  const firstMajorX = Math.ceil(xmin / major);
  const lastMajorX = Math.floor(xmax / major);
  for (let k = firstMajorX; k <= lastMajorX; k += 1) {
    if (k === 0) continue;
    const px = sx(k * major);
    scene.lines.push({ x1: px, y1: 0, x2: px, y2: height, color: GRID_MAJOR, width: 1 });
  }
  const firstMajorY = Math.ceil(ymin / major);
  const lastMajorY = Math.floor(ymax / major);
  for (let k = firstMajorY; k <= lastMajorY; k += 1) {
    if (k === 0) continue;
    const py = sy(k * major);
    scene.lines.push({ x1: 0, y1: py, x2: width, y2: py, color: GRID_MAJOR, width: 1 });
  }

  if (minor * camera.scale >= 9) {
    const firstMinorX = Math.ceil(xmin / minor);
    const lastMinorX = Math.floor(xmax / minor);
    for (let i = firstMinorX; i <= lastMinorX; i += 1) {
      if (mod5(i) === 0) continue;
      const px = sx(i * minor);
      scene.lines.push({ x1: px, y1: 0, x2: px, y2: height, color: GRID_MINOR, width: 1 });
    }
    const firstMinorY = Math.ceil(ymin / minor);
    const lastMinorY = Math.floor(ymax / minor);
    for (let i = firstMinorY; i <= lastMinorY; i += 1) {
      if (mod5(i) === 0) continue;
      const py = sy(i * minor);
      scene.lines.push({ x1: 0, y1: py, x2: width, y2: py, color: GRID_MINOR, width: 1 });
    }
  }

  // --- Axes ---------------------------------------------------------------
  const axisXVisible = xmin <= 0 && xmax >= 0;
  const axisYVisible = ymin <= 0 && ymax >= 0;
  const originX = sx(0);
  const originY = sy(0);
  if (axisXVisible) {
    scene.lines.push({ x1: originX, y1: 0, x2: originX, y2: height, color: AXIS, width: 1.35 });
  }
  if (axisYVisible) {
    scene.lines.push({ x1: 0, y1: originY, x2: width, y2: originY, color: AXIS, width: 1.35 });
  }

  // --- Tick labels --------------------------------------------------------
  const xLabelY = axisYVisible ? clamp(originY + 8, 8, height - 22) : originY > height ? height - 24 : 12;
  const yLabelX = axisXVisible ? clamp(originX - 8, 42, width - 10) : originX < 0 ? 42 : width - 10;

  for (let k = firstMajorX; k <= lastMajorX; k += 1) {
    if (k === 0) continue;
    const px = sx(k * major);
    if (px < 28 || px > width - 28) continue;
    scene.labels.push({
      x: px,
      y: xLabelY,
      text: formatNumber(Number((k * major).toPrecision(12))),
      color: MUTED,
      size: 10.5,
      weight: 500,
      family: MONO_FONT,
      align: "center",
      baseline: "top",
    });
  }
  for (let k = firstMajorY; k <= lastMajorY; k += 1) {
    if (k === 0) continue;
    const py = sy(k * major);
    if (py < 16 || py > height - 16) continue;
    scene.labels.push({
      x: yLabelX,
      y: py,
      text: formatNumber(Number((k * major).toPrecision(12))),
      color: MUTED,
      size: 10.5,
      weight: 500,
      family: MONO_FONT,
      align: "right",
      baseline: "middle",
    });
  }
  if (axisXVisible && axisYVisible) {
    scene.labels.push({
      x: clamp(originX - 7, 12, width - 12),
      y: clamp(originY + 8, 8, height - 22),
      text: "0",
      color: MUTED,
      size: 10.5,
      weight: 500,
      family: MONO_FONT,
      align: "right",
      baseline: "top",
    });
  }
  if (axisYVisible) {
    scene.labels.push({
      x: width - 14,
      y: clamp(originY - 10, 14, height - 14),
      text: "x",
      color: INK,
      size: 12.5,
      weight: 700,
      family: UI_FONT,
      align: "right",
      baseline: "bottom",
    });
  }
  if (axisXVisible) {
    scene.labels.push({
      x: clamp(originX + 10, 12, width - 12),
      y: 13,
      text: "y",
      color: INK,
      size: 12.5,
      weight: 700,
      family: UI_FONT,
      align: "left",
      baseline: "top",
    });
  }

  // --- Vector fields ------------------------------------------------------
  drawFieldArrows(scene, options, camera, sx, sy, xmin, xmax, ymin, ymax);

  // --- Vectors ------------------------------------------------------------
  const selectedId = options.selectedId ?? null;
  const hoverId = options.hoverId && options.hoverId !== selectedId ? options.hoverId : null;

  const drawVector = (vector: PlotData["vectors"][number], state: "normal" | "hover" | "selected") => {
    const ox = sx(vector.origin[0]);
    const oy = sy(vector.origin[1]);
    const tx = sx(vector.tip[0]);
    const ty = sy(vector.tip[1]);
    const dx = tx - ox;
    const dy = ty - oy;
    const length = Math.hypot(dx, dy);

    // Component guides.
    if (settings.showComponents && length > 1.5) {
      const style = withAlpha(vector.color, 0.4);
      const p1x = tx;
      const p1y = oy;
      const p2x = ox;
      const p2y = ty;
      scene.lines.push({
        x1: ox,
        y1: oy,
        x2: p1x,
        y2: p1y,
        color: style,
        width: 1.25,
        dash: [4, 4],
      });
      scene.lines.push({
        x1: p1x,
        y1: p1y,
        x2: p2x,
        y2: p2y,
        color: style,
        width: 1.25,
        dash: [4, 4],
      });
      scene.dots.push({ x: tx, y: oy, r: 2.5, fill: style });
      scene.dots.push({ x: ox, y: ty, r: 2.5, fill: style });
    }

    if (length < 1.5) {
      // Zero vector: show a dot so it is still discoverable.
      scene.dots.push({
        x: ox,
        y: oy,
        r: state === "selected" ? 6.5 : 5,
        fill: vector.color,
        stroke: state === "selected" ? PAPER : withAlpha(vector.color, 0.25),
        strokeWidth: state === "selected" ? 2.5 : 5,
      });
    } else {
      if (state !== "normal") {
        const haloWidth = state === "selected" ? 10 : 8;
        scene.arrows.push({
          x1: ox,
          y1: oy,
          x2: tx,
          y2: ty,
          color: vector.color,
          lineWidth: haloWidth,
          headLength: 17,
          headWidth: 15,
          opacity: state === "selected" ? 0.2 : 0.11,
        });
      }
      scene.arrows.push({
        x1: ox,
        y1: oy,
        x2: tx,
        y2: ty,
        color: vector.color,
        lineWidth: state === "selected" ? 3.4 : 2.8,
        headLength: state === "selected" ? 14 : 12,
        headWidth: state === "selected" ? 10 : 8.6,
        opacity: 1,
      });
    }

    // Label pill.
    const text = vector.name;
    const fontSize = 12.5;
    const pillHeight = 25;
    const pillWidth = Math.max(34, [...text].length * 7.5 + 22);
    const ux = length > 0.01 ? dx / length : 0;
    const uy = length > 0.01 ? dy / length : -1;
    let px: number;
    let py: number;
    if (length < 1.5) {
      px = ox + 12;
      py = oy - pillHeight - 10;
    } else {
      px = tx + (Math.abs(ux) > 0.25 ? (ux > 0 ? 10 : -pillWidth - 10) : -pillWidth / 2);
      py = ty + (Math.abs(uy) > 0.25 ? (uy > 0 ? 8 : -pillHeight - 8) : -pillHeight - 7);
    }
    const placed = placePill(px, py, pillWidth, pillHeight, width, height, scene.pills);
    scene.pills.push({
      x: placed.x,
      y: placed.y,
      width: pillWidth,
      height: pillHeight,
      text,
      fill: state === "selected" ? vector.color : LABEL_BG,
      stroke: state === "selected" ? vector.color : withAlpha(vector.color, 0.38),
      textColor: state === "selected" ? "#ffffff" : INK,
      font: UI_FONT,
      fontSize,
      fontWeight: 650,
    });
  };

  const normal = plot.vectors.filter((v) => v.id !== selectedId && v.id !== hoverId);
  const hovered = plot.vectors.filter((v) => v.id === hoverId);
  const selected = plot.vectors.filter((v) => v.id === selectedId);
  for (const vector of normal) drawVector(vector, "normal");
  for (const vector of hovered) drawVector(vector, "hover");
  for (const vector of selected) drawVector(vector, "selected");

  // --- Drag handles (interactive gizmos, never part of exports) ------------
  if (options.showHandles) {
    const editable = plot.vectors.filter((vector) => vector.editable);
    const dragHandle = options.dragHandle ?? null;
    const ordered = [
      ...editable.filter((vector) => vector.id !== selectedId),
      ...editable.filter((vector) => vector.id === selectedId),
    ];

    if (dragHandle) {
      const dragged = editable.find((vector) => vector.id === dragHandle.id);
      if (dragged) {
        const hx = sx(dragged.tip[0]);
        const hy = sy(dragged.tip[1]);
        const guideColor = withAlpha(dragged.color, 0.32);
        scene.lines.push({ x1: hx, y1: 0, x2: hx, y2: height, color: guideColor, width: 1.2, dash: [5, 5] });
        scene.lines.push({ x1: 0, y1: hy, x2: width, y2: hy, color: guideColor, width: 1.2, dash: [5, 5] });
      }
    }

    for (const vector of ordered) {
      const hx = sx(vector.tip[0]);
      const hy = sy(vector.tip[1]);
      if (hx < -20 || hy < -20 || hx > width + 20 || hy > height + 20) continue;
      scene.handles.push({
        x: hx,
        y: hy,
        color: vector.color,
        selected: vector.id === selectedId,
        hovered: vector.id === (options.hoverHandleId ?? null),
        dragging: dragHandle?.id === vector.id,
      });
    }

    if (dragHandle) {
      const dragged = editable.find((vector) => vector.id === dragHandle.id);
      if (dragged) {
        const hx = sx(dragged.tip[0]);
        const hy = sy(dragged.tip[1]);
        const text = dragHandle.label;
        const pillWidth = Math.max(52, [...text].length * 7.2 + 22);
        const pillHeight = 25;
        const placed = placePill(hx + 14, hy + 10, pillWidth, pillHeight, width, height, scene.pills);
        scene.pills.push({
          x: placed.x,
          y: placed.y,
          width: pillWidth,
          height: pillHeight,
          text,
          fill: dragged.color,
          stroke: dragged.color,
          textColor: "#ffffff",
          font: MONO_FONT,
          fontSize: 11.5,
          fontWeight: 650,
        });
      }
    }
  }

  return scene;
}

// ---------------------------------------------------------------------------
// Canvas renderer
// ---------------------------------------------------------------------------

function arrowHead(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  headLength: number,
  headWidth: number,
): { bx: number; by: number; c1x: number; c1y: number; c2x: number; c2y: number; shaftEndX: number; shaftEndY: number } | null {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const length = Math.hypot(dx, dy);
  if (length < 0.01) return null;
  const ux = dx / length;
  const uy = dy / length;
  const hl = Math.min(headLength, length * 0.82);
  const hw = headWidth;
  const bx = x2 - ux * hl;
  const by = y2 - uy * hl;
  return {
    bx,
    by,
    c1x: bx - uy * (hw / 2),
    c1y: by + ux * (hw / 2),
    c2x: bx + uy * (hw / 2),
    c2y: by - ux * (hw / 2),
    shaftEndX: bx + ux * Math.min(1.5, hl * 0.2),
    shaftEndY: by + uy * Math.min(1.5, hl * 0.2),
  };
}

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

export function drawScene2D(ctx: CanvasRenderingContext2D, scene: Scene2D): void {
  const { width, height } = scene;
  ctx.save();
  ctx.clearRect(0, 0, width, height);
  if (scene.background) {
    ctx.fillStyle = scene.background;
    ctx.fillRect(0, 0, width, height);
  }

  for (const line of scene.lines) {
    ctx.save();
    ctx.strokeStyle = line.color;
    ctx.lineWidth = line.width;
    if (line.dash) ctx.setLineDash(line.dash);
    ctx.beginPath();
    ctx.moveTo(line.x1, line.y1);
    ctx.lineTo(line.x2, line.y2);
    ctx.stroke();
    ctx.restore();
  }

  for (const dot of scene.dots) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(dot.x, dot.y, dot.r, 0, Math.PI * 2);
    ctx.fillStyle = dot.fill;
    ctx.fill();
    if (dot.stroke) {
      ctx.strokeStyle = dot.stroke;
      ctx.lineWidth = dot.strokeWidth ?? 1;
      ctx.stroke();
    }
    ctx.restore();
  }

  for (const arrow of scene.arrows) {
    const head = arrowHead(
      arrow.x1,
      arrow.y1,
      arrow.x2,
      arrow.y2,
      arrow.headLength,
      arrow.headWidth,
    );
    if (!head) continue;
    ctx.save();
    ctx.globalAlpha = arrow.opacity;
    ctx.strokeStyle = arrow.color;
    ctx.fillStyle = arrow.color;
    ctx.lineWidth = arrow.lineWidth;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(arrow.x1, arrow.y1);
    ctx.lineTo(head.shaftEndX, head.shaftEndY);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(arrow.x2, arrow.y2);
    ctx.lineTo(head.c1x, head.c1y);
    ctx.lineTo(head.c2x, head.c2y);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  for (const label of scene.labels) {
    ctx.save();
    ctx.fillStyle = label.color;
    ctx.font = `${label.weight} ${label.size}px ${label.family}`;
    ctx.textAlign = label.align;
    ctx.textBaseline = label.baseline;
    ctx.fillText(label.text, label.x, label.y);
    ctx.restore();
  }

  for (const pill of scene.pills) {
    ctx.save();
    ctx.shadowColor = "rgba(20, 35, 30, 0.10)";
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 2;
    roundRectPath(ctx, pill.x, pill.y, pill.width, pill.height, 8);
    ctx.fillStyle = pill.fill;
    ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.strokeStyle = pill.stroke;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = pill.textColor;
    ctx.font = `${pill.fontWeight} ${pill.fontSize}px ${pill.font}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(pill.text, pill.x + pill.width / 2, pill.y + pill.height / 2 + 0.5);
    ctx.restore();
  }

  for (const handle of scene.handles) {
    const radius = (handle.selected ? 7.5 : 6) + (handle.hovered || handle.dragging ? 1.5 : 0);
    ctx.save();
    ctx.shadowColor = "rgba(20, 35, 30, 0.24)";
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 2;
    ctx.beginPath();
    ctx.arc(handle.x, handle.y, radius, 0, Math.PI * 2);
    if (handle.selected || handle.dragging) {
      ctx.fillStyle = handle.color;
      ctx.fill();
      ctx.shadowColor = "transparent";
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
      ctx.strokeStyle = "rgba(255, 253, 248, 0.96)";
      ctx.lineWidth = 2.2;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(handle.x, handle.y, 2.3, 0, Math.PI * 2);
      ctx.fillStyle = "#ffffff";
      ctx.fill();
    } else {
      ctx.fillStyle = "#fffdf8";
      ctx.fill();
      ctx.shadowColor = "transparent";
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
      ctx.strokeStyle = handle.color;
      ctx.lineWidth = 2.3;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(handle.x, handle.y, 2.5, 0, Math.PI * 2);
      ctx.fillStyle = handle.color;
      ctx.fill();
    }
    ctx.restore();
  }

  if (scene.legend) drawLegendCanvas(ctx, scene.legend);
  ctx.restore();
}

function drawLegendCanvas(ctx: CanvasRenderingContext2D, legend: SceneLegend): void {
  ctx.save();
  ctx.shadowColor = "rgba(20, 35, 30, 0.08)";
  ctx.shadowBlur = 14;
  ctx.shadowOffsetY = 4;
  roundRectPath(ctx, legend.x, legend.y, legend.width, legend.height, 11);
  ctx.fillStyle = "rgba(255, 253, 248, 0.96)";
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.strokeStyle = "rgba(26, 40, 35, 0.10)";
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = MUTED;
  ctx.font = `600 10.5px ${UI_FONT}`;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText(legend.title, legend.x + 12, legend.y + 10);

  const barX = legend.x + 12;
  const barY = legend.y + 30;
  const barW = legend.width - 24;
  const barH = 7;
  const gradient = ctx.createLinearGradient(barX, 0, barX + barW, 0);
  legend.stops.forEach((color, index) => gradient.addColorStop(index / Math.max(1, legend.stops.length - 1), color));
  roundRectPath(ctx, barX, barY, barW, barH, 3.5);
  ctx.fillStyle = gradient;
  ctx.fill();

  ctx.fillStyle = MUTED;
  ctx.font = `500 10px ${MONO_FONT}`;
  ctx.textBaseline = "top";
  ctx.textAlign = "left";
  ctx.fillText(legend.minLabel, barX, barY + 12);
  ctx.textAlign = "right";
  ctx.fillText(legend.maxLabel, barX + barW, barY + 12);
  ctx.restore();
}

export function renderScene2DToCanvas(scene: Scene2D, pixelRatio = 1): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(scene.width * pixelRatio));
  canvas.height = Math.max(1, Math.round(scene.height * pixelRatio));
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    drawScene2D(ctx, scene);
  }
  return canvas;
}

// ---------------------------------------------------------------------------
// SVG serializer
// ---------------------------------------------------------------------------

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function n(value: number): string {
  return Number(value.toFixed(2)).toString();
}

function svgFontFamily(family: string): string {
  if (family === MONO_FONT) return "'JetBrains Mono', 'SFMono-Regular', Menlo, monospace";
  return "'DM Sans', 'Segoe UI', sans-serif";
}

function svgAnchor(align: TextAlign): string {
  return align === "left" ? "start" : align === "right" ? "end" : "middle";
}

function svgBaselineY(y: number, baseline: TextBaseline, size: number): number {
  if (baseline === "top") return y + size * 0.82;
  if (baseline === "middle") return y + size * 0.35;
  return y;
}

export function scene2DToSvg(
  scene: Scene2D,
  output?: { width: number; height: number },
): string {
  const parts: string[] = [];
  const defs: string[] = [];
  const outputWidth = output?.width ?? scene.width;
  const outputHeight = output?.height ?? scene.height;
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${n(outputWidth)}" height="${n(outputHeight)}" viewBox="0 0 ${n(scene.width)} ${n(scene.height)}" role="img" aria-label="Vector graph">`,
  );

  if (scene.legend) {
    const legend = scene.legend;
    defs.push(
      `<linearGradient id="field-magnitude" x1="0" y1="0" x2="1" y2="0">${legend.stops
        .map(
          (color, index) =>
            `<stop offset="${n((index / Math.max(1, legend.stops.length - 1)) * 100)}%" stop-color="${color}"/>`,
        )
        .join("")}</linearGradient>`,
    );
  }
  parts.push(`<defs><filter id="pill-shadow" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="2" stdDeviation="3" flood-color="#14231e" flood-opacity="0.12"/></filter>${defs.join("")}</defs>`);

  if (scene.background) {
    parts.push(`<rect x="0" y="0" width="${n(scene.width)}" height="${n(scene.height)}" fill="${scene.background}"/>`);
  }

  for (const line of scene.lines) {
    parts.push(
      `<line x1="${n(line.x1)}" y1="${n(line.y1)}" x2="${n(line.x2)}" y2="${n(line.y2)}" stroke="${line.color}" stroke-width="${n(line.width)}"${line.dash ? ` stroke-dasharray="${line.dash.join(" ")}"` : ""}/>`,
    );
  }

  for (const dot of scene.dots) {
    parts.push(
      `<circle cx="${n(dot.x)}" cy="${n(dot.y)}" r="${n(dot.r)}" fill="${dot.fill}"${dot.stroke ? ` stroke="${dot.stroke}" stroke-width="${n(dot.strokeWidth ?? 1)}"` : ""}/>`,
    );
  }

  for (const arrow of scene.arrows) {
    const head = arrowHead(
      arrow.x1,
      arrow.y1,
      arrow.x2,
      arrow.y2,
      arrow.headLength,
      arrow.headWidth,
    );
    if (!head) continue;
    parts.push(
      `<g opacity="${n(arrow.opacity)}" stroke="${arrow.color}" fill="${arrow.color}" stroke-linecap="round" stroke-linejoin="round">` +
        `<line x1="${n(arrow.x1)}" y1="${n(arrow.y1)}" x2="${n(head.shaftEndX)}" y2="${n(head.shaftEndY)}" stroke-width="${n(arrow.lineWidth)}"/>` +
        `<polygon points="${n(arrow.x2)},${n(arrow.y2)} ${n(head.c1x)},${n(head.c1y)} ${n(head.c2x)},${n(head.c2y)}" stroke="none"/>` +
        `</g>`,
    );
  }

  for (const label of scene.labels) {
    parts.push(
      `<text x="${n(label.x)}" y="${n(svgBaselineY(label.y, label.baseline, label.size))}" fill="${label.color}" font-family="${svgFontFamily(label.family)}" font-size="${n(label.size)}" font-weight="${label.weight}" text-anchor="${svgAnchor(label.align)}">${escapeXml(label.text)}</text>`,
    );
  }

  for (const pill of scene.pills) {
    parts.push(
      `<g filter="url(#pill-shadow)">` +
        `<rect x="${n(pill.x)}" y="${n(pill.y)}" width="${n(pill.width)}" height="${n(pill.height)}" rx="8" fill="${pill.fill}" stroke="${pill.stroke}" stroke-width="1"/>` +
        `<text x="${n(pill.x + pill.width / 2)}" y="${n(pill.y + pill.height / 2 + pill.fontSize * 0.35)}" fill="${pill.textColor}" font-family="${svgFontFamily(pill.font)}" font-size="${n(pill.fontSize)}" font-weight="${pill.fontWeight}" text-anchor="middle">${escapeXml(pill.text)}</text>` +
        `</g>`,
    );
  }

  for (const handle of scene.handles) {
    const radius = (handle.selected ? 7.5 : 6) + (handle.hovered || handle.dragging ? 1.5 : 0);
    if (handle.selected || handle.dragging) {
      parts.push(
        `<circle cx="${n(handle.x)}" cy="${n(handle.y)}" r="${n(radius)}" fill="${handle.color}" stroke="#fffdf8" stroke-width="2.2"/>` +
          `<circle cx="${n(handle.x)}" cy="${n(handle.y)}" r="2.3" fill="#ffffff"/>`,
      );
    } else {
      parts.push(
        `<circle cx="${n(handle.x)}" cy="${n(handle.y)}" r="${n(radius)}" fill="#fffdf8" stroke="${handle.color}" stroke-width="2.3"/>` +
          `<circle cx="${n(handle.x)}" cy="${n(handle.y)}" r="2.5" fill="${handle.color}"/>`,
      );
    }
  }

  if (scene.legend) {
    const legend = scene.legend;
    const barX = legend.x + 12;
    const barY = legend.y + 30;
    const barW = legend.width - 24;
    parts.push(
      `<g>` +
        `<rect x="${n(legend.x)}" y="${n(legend.y)}" width="${n(legend.width)}" height="${n(legend.height)}" rx="11" fill="#fffdf8" fill-opacity="0.96" stroke="#1a28231a" stroke-width="1"/>` +
        `<text x="${n(legend.x + 12)}" y="${n(legend.y + 22)}" fill="${MUTED}" font-family="${svgFontFamily(UI_FONT)}" font-size="10.5" font-weight="600" text-anchor="start">${escapeXml(legend.title)}</text>` +
        `<rect x="${n(barX)}" y="${n(barY)}" width="${n(barW)}" height="7" rx="3.5" fill="url(#field-magnitude)"/>` +
        `<text x="${n(barX)}" y="${n(barY + 21)}" fill="${MUTED}" font-family="${svgFontFamily(MONO_FONT)}" font-size="10" font-weight="500" text-anchor="start">${escapeXml(legend.minLabel)}</text>` +
        `<text x="${n(barX + barW)}" y="${n(barY + 21)}" fill="${MUTED}" font-family="${svgFontFamily(MONO_FONT)}" font-size="10" font-weight="500" text-anchor="end">${escapeXml(legend.maxLabel)}</text>` +
        `</g>`,
    );
  }

  parts.push("</svg>");
  return parts.join("\n");
}
