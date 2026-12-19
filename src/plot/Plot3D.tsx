import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { cleanFloat, formatVectorLiteral, snapToStep } from "../lib/gizmo";
import { formatNumber } from "../math/engine";
import type { WorkspaceSettings } from "../types";
import type { CameraPreset, ExportImageOptions, Plot3DHandle } from "./exportTypes";
import type { PlotBounds, PlotData, Vec3 } from "./plotData";
import { getPlotBounds } from "./plotData";
import { magnitudeColor } from "./render2d";

export type { CameraPreset, Plot3DHandle } from "./exportTypes";

interface Plot3DProps {
  plot: PlotData;
  settings: WorkspaceSettings;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  fitSignal: number;
  onGizmoStart: (id: string) => void;
  onGizmoChange: (id: string, values: number[]) => void;
  onGizmoEnd: () => void;
}

type GizmoAxis = "x" | "y" | "z";

const GIZMO_AXES: Record<
  GizmoAxis,
  { dir: THREE.Vector3; color: string; index: number }
> = {
  // These directions match toThree()'s basis, so they point toward +x, +y, +z in math space.
  x: { dir: new THREE.Vector3(1, 0, 0), color: "#d0573e", index: 0 },
  y: { dir: new THREE.Vector3(0, 0, -1), color: "#2f8f6f", index: 1 },
  z: { dir: new THREE.Vector3(0, 1, 0), color: "#4562c4", index: 2 },
};

interface GizmoDragState {
  pointerId: number;
  vectorId: string;
  axis: GizmoAxis;
  axisIndex: number;
  originMath: Vec3;
  startTipMath: Vec3;
  startComponents: number[];
  lastComponents: number[];
  axisStartThree: THREE.Vector3;
  axisDirThree: THREE.Vector3;
  startS: number;
}

interface LabelHandle {
  sprite: THREE.Sprite;
  aspect: number;
  factor: number;
  anchor: THREE.Vector3;
  axis: boolean;
  /** Selected editable vector: keep its pill clear of the axis gizmo. */
  gizmo: boolean;
}

interface FieldSample {
  start: THREE.Vector3;
  dir: THREE.Vector3;
  length: number;
  spacing: number;
  mag: number;
  fieldIndex: number;
}

const PRESET_DIRECTIONS: Record<CameraPreset, THREE.Vector3> = {
  iso: new THREE.Vector3(1.15, 0.92, 1.35).normalize(),
  top: new THREE.Vector3(0, 1, 0.035).normalize(),
  front: new THREE.Vector3(0, 0.001, 1).normalize(),
  side: new THREE.Vector3(1, 0.001, 0).normalize(),
};

const UP = new THREE.Vector3(0, 1, 0);

/** Math (x, y, z) → Three.js (x, z, -y), so math z is the vertical axis. */
function toThree(point: Vec3): THREE.Vector3 {
  return new THREE.Vector3(point[0], point[2], -point[1]);
}

function niceGridStep(extent: number): number {
  const raw = Math.max(extent / 4, 0.25);
  const power = Math.pow(10, Math.floor(Math.log10(raw)));
  const fraction = raw / power;
  const nice = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10;
  return nice * power;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function disposeObject(root: THREE.Object3D): void {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    const geometry = (mesh as unknown as { geometry?: THREE.BufferGeometry }).geometry;
    if (geometry) geometry.dispose();
    const material = (mesh as unknown as { material?: THREE.Material | THREE.Material[] }).material;
    const materials = Array.isArray(material) ? material : material ? [material] : [];
    for (const item of materials) {
      const map = (item as unknown as { map?: THREE.Texture | null }).map;
      if (map) map.dispose();
      item.dispose();
    }
  });
}

interface TextureResult {
  texture: THREE.CanvasTexture;
  aspect: number;
}

function makeVectorLabelTexture(name: string, color: string, selected: boolean): TextureResult {
  const height = 96;
  const fontSize = 44;
  const measureCanvas = document.createElement("canvas");
  const measureCtx = measureCanvas.getContext("2d");
  let textWidth = name.length * 28;
  if (measureCtx) {
    measureCtx.font = `700 ${fontSize}px "DM Sans", "Segoe UI", sans-serif`;
    textWidth = measureCtx.measureText(name).width;
  }
  const width = Math.max(112, Math.ceil(textWidth + 54));
  const canvas = document.createElement("canvas");
  canvas.width = width * 2;
  canvas.height = height * 2;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.scale(2, 2);
    const x = 5;
    const y = 5;
    const w = width - 10;
    const h = height - 10;
    const r = 22;
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
    ctx.fillStyle = selected ? color : "rgba(255, 253, 248, 0.96)";
    ctx.shadowColor = "rgba(15, 30, 25, 0.18)";
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 4;
    ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.strokeStyle = selected ? color : "rgba(26, 40, 35, 0.17)";
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.fillStyle = selected ? "#ffffff" : "#1a2823";
    ctx.font = `700 ${fontSize}px "DM Sans", "Segoe UI", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(name, width / 2, height / 2 + 2);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  return { texture, aspect: width / height };
}

function makeAxisLabelTexture(text: string, color: string): TextureResult {
  const width = 96;
  const height = 96;
  const canvas = document.createElement("canvas");
  canvas.width = width * 2;
  canvas.height = height * 2;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.scale(2, 2);
    ctx.font = '700 46px "DM Sans", "Segoe UI", sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = color;
    ctx.fillText(text, width / 2, height / 2 + 2);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  return { texture, aspect: width / height };
}

function makeFieldSamples(plot: PlotData, settings: WorkspaceSettings): { samples: FieldSample[]; maxMag: number } {
  const raw: Array<{
    point: Vec3;
    value: [number, number, number];
    mag: number;
    spacing: number;
    fieldIndex: number;
  }> = [];
  const range = clamp(settings.fieldRange, 1, 30);
  const density = clamp(Math.round(settings.fieldDensity), 4, 24);
  let maxMag = 0;

  plot.fields.forEach((field, fieldIndex) => {
    const addSample = (point: Vec3, spacing: number, coords: number[]) => {
      const value = field.sampler.sample(coords);
      if (!value) return;
      const fx = value[0] ?? 0;
      const fy = value[1] ?? 0;
      const fz = value[2] ?? 0;
      if (![fx, fy, fz].every(Number.isFinite)) return;
      const mag = Math.hypot(fx, fy, fz);
      if (!Number.isFinite(mag) || mag <= 1e-10) return;
      maxMag = Math.max(maxMag, mag);
      raw.push({ point, value: [fx, fy, fz], mag, spacing, fieldIndex });
    };

    if (field.domainDim === 2) {
      const n = density;
      const spacing = (2 * range) / n;
      for (let i = 0; i < n; i += 1) {
        for (let j = 0; j < n; j += 1) {
          const x = -range + spacing * (i + 0.5);
          const y = -range + spacing * (j + 0.5);
          addSample([x, y, 0], spacing, [x, y, 0]);
        }
      }
      return;
    }

    if (settings.fieldSlice3D === "volume") {
      const n = clamp(Math.round(density / 2), 3, 6);
      const spacing = (2 * range) / n;
      for (let i = 0; i < n; i += 1) {
        for (let j = 0; j < n; j += 1) {
          for (let k = 0; k < n; k += 1) {
            const x = -range + spacing * (i + 0.5);
            const y = -range + spacing * (j + 0.5);
            const z = -range + spacing * (k + 0.5);
            addSample([x, y, z], spacing, [x, y, z]);
          }
        }
      }
      return;
    }

    const n = clamp(Math.round(density * 0.85), 4, 18);
    const spacing = (2 * range) / n;
    for (let i = 0; i < n; i += 1) {
      for (let j = 0; j < n; j += 1) {
        const u = -range + spacing * (i + 0.5);
        const v = -range + spacing * (j + 0.5);
        let point: Vec3;
        if (settings.fieldSlice3D === "xz") point = [u, 0, v];
        else if (settings.fieldSlice3D === "yz") point = [0, u, v];
        else point = [u, v, 0];
        addSample(point, spacing, [point[0], point[1], point[2]]);
      }
    }
  });

  const baseLength = (spacing: number) => spacing * (settings.fieldNormalize ? 0.64 : 0.74);
  const samples: FieldSample[] = [];
  for (const item of raw) {
    const relative = item.mag / maxMag;
    const length = settings.fieldNormalize ? baseLength(item.spacing) : baseLength(item.spacing) * relative;
    if (length < item.spacing * 0.04) continue;
    const dir = new THREE.Vector3(item.value[0], item.value[2], -item.value[1]).normalize();
    samples.push({
      start: toThree(item.point),
      dir,
      length,
      spacing: item.spacing,
      mag: item.mag,
      fieldIndex: item.fieldIndex,
    });
  }
  return { samples, maxMag };
}

function quaternionForDirection(dir: THREE.Vector3): THREE.Quaternion {
  return new THREE.Quaternion().setFromUnitVectors(UP, dir);
}

interface FitFrame {
  target: THREE.Vector3;
  points: THREE.Vector3[];
}

/**
 * Collects everything that should be visible after "Fit": data bounds, the
 * floor grid corners, and the three axis labels. Fitting these points with
 * an exact perspective projection keeps the view tight without clipping.
 */
function buildFitFrame(plot: PlotData, settings: WorkspaceSettings): FitFrame {
  const bounds: PlotBounds = getPlotBounds(plot, settings.fieldRange);
  const extent = Math.max(
    bounds.max[0] - bounds.min[0],
    bounds.max[1] - bounds.min[1],
    bounds.max[2] - bounds.min[2],
    2,
  );
  const step = niceGridStep(extent);
  const half = step * Math.ceil((extent * 0.72) / step);
  const points: THREE.Vector3[] = [];
  const add = (x: number, y: number, z: number) => points.push(toThree([x, y, z]));

  for (const x of [bounds.min[0], bounds.max[0]]) {
    for (const y of [bounds.min[1], bounds.max[1]]) {
      for (const z of [bounds.min[2], bounds.max[2]]) add(x, y, z);
    }
  }
  for (const x of [-half, half]) {
    for (const y of [-half, half]) add(x, y, 0);
  }
  add(half * 0.92, 0, 0);
  add(0, half * 0.92, 0);
  add(0, 0, half * 0.92);
  // Center on everything being framed (grid + data), not just the data.
  const target = new THREE.Box3().setFromPoints(points).getCenter(new THREE.Vector3());
  return { target, points };
}

/** Smallest camera distance at which every fit point projects inside the view. */
function fitDistanceFor(
  frame: FitFrame,
  direction: THREE.Vector3,
  aspect: number,
  fovDegrees: number,
  margin = 0.82,
): number {
  const dir = direction.clone().normalize();
  const forward = dir.clone().negate();
  const upWorld =
    Math.abs(dir.y) > 0.985 ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(0, 1, 0);
  const right = new THREE.Vector3().crossVectors(forward, upWorld).normalize();
  const camUp = new THREE.Vector3().crossVectors(right, forward).normalize();
  const tanV = Math.tan(THREE.MathUtils.degToRad(fovDegrees) / 2);
  const tanH = tanV * Math.max(aspect, 0.2);
  let distance = 0;

  for (const point of frame.points) {
    const q = point.clone().sub(frame.target);
    const qx = Math.abs(q.dot(right));
    const qy = Math.abs(q.dot(camUp));
    const qz = q.dot(forward);
    distance = Math.max(
      distance,
      qx / (tanH * margin) - qz,
      qy / (tanV * margin) - qz,
    );
  }
  return Math.max(distance * 1.02, 1.5);
}

/**
 * Closest approach parameter s on the line p0 + s * dir to a camera ray.
 * Returns null when the axis is nearly parallel to the view direction.
 */
function closestAxisParameter(
  ray: THREE.Ray,
  p0: THREE.Vector3,
  dir: THREE.Vector3,
): number | null {
  const w0 = p0.clone().sub(ray.origin);
  const b = dir.dot(ray.direction);
  const denom = 1 - b * b;
  if (denom < 0.035) return null;
  const d = dir.dot(w0);
  const e = ray.direction.dot(w0);
  return (b * e - d) / denom;
}

function applyFitToCamera(
  camera: THREE.PerspectiveCamera,
  controls: OrbitControls,
  plot: PlotData,
  settings: WorkspaceSettings,
  aspect: number,
  direction?: THREE.Vector3,
): void {
  const frame = buildFitFrame(plot, settings);
  const dir = (direction ?? camera.position.clone().sub(controls.target)).normalize();
  if (!Number.isFinite(dir.x) || dir.lengthSq() < 1e-9) dir.copy(PRESET_DIRECTIONS.iso);
  const distance = fitDistanceFor(frame, dir, aspect, camera.fov);
  controls.target.copy(frame.target);
  camera.position.copy(frame.target).add(dir.multiplyScalar(distance));
  camera.near = Math.max(distance / 500, 0.001);
  camera.far = distance * 30 + 50;
  camera.aspect = aspect;
  camera.updateProjectionMatrix();
  controls.update();
}

export const Plot3D = forwardRef<Plot3DHandle, Plot3DProps>(function Plot3D(
  { plot, settings, selectedId, onSelect, fitSignal, onGizmoStart, onGizmoChange, onGizmoEnd },
  ref,
) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const propsRef = useRef({
    plot,
    settings,
    selectedId,
    onSelect,
    onGizmoStart,
    onGizmoChange,
    onGizmoEnd,
  });
  propsRef.current = { plot, settings, selectedId, onSelect, onGizmoStart, onGizmoChange, onGizmoEnd };

  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const dynamicRef = useRef<THREE.Group | null>(null);
  const labelsRef = useRef<LabelHandle[]>([]);
  const hitMeshesRef = useRef<THREE.Object3D[]>([]);
  const extentRef = useRef(3);
  const exportingRef = useRef(false);
  const startedRef = useRef(false);
  const gizmoRef = useRef<{ root: THREE.Group; tip: THREE.Vector3; vectorId: string } | null>(null);
  const gizmoAxisHitsRef = useRef<THREE.Object3D[]>([]);
  const gizmoAxisGroupsRef = useRef<Array<{ axis: GizmoAxis; group: THREE.Group }>>([]);
  const gizmoUsableAxesRef = useRef<Set<GizmoAxis>>(new Set());
  const gizmoDragRef = useRef<GizmoDragState | null>(null);

  const rebuildRef = useRef<((forExport?: boolean) => void) | null>(null);
  const fitRef = useRef<(() => void) | null>(null);
  const setViewRef = useRef<((preset: CameraPreset) => void) | null>(null);
  const exportRef = useRef<((options: ExportImageOptions) => Promise<Blob>) | null>(null);

  const [glError, setGlError] = useState(false);

  useImperativeHandle(ref, () => ({
    fit() {
      fitRef.current?.();
    },
    setView(preset: CameraPreset) {
      setViewRef.current?.(preset);
    },
    exportPng(options: ExportImageOptions) {
      if (!exportRef.current) return Promise.reject(new Error("The 3D view isn't ready yet."));
      return exportRef.current(options);
    },
  }));

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        alpha: true,
        preserveDrawingBuffer: true,
        powerPreference: "high-performance",
      });
    } catch {
      setGlError(true);
      return;
    }
    startedRef.current = true;
    setGlError(false);

    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 5000);
    const controls = new OrbitControls(camera, canvas);
    controls.enableDamping = true;
    controls.dampingFactor = 0.09;
    controls.rotateSpeed = 0.82;
    controls.zoomSpeed = 0.9;
    controls.panSpeed = 0.85;
    controls.screenSpacePanning = true;
    controls.minDistance = 0.05;
    controls.maxDistance = 5000;
    controls.mouseButtons = {
      LEFT: THREE.MOUSE.ROTATE,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.PAN,
    };

    sceneRef.current = scene;
    cameraRef.current = camera;
    rendererRef.current = renderer;
    controlsRef.current = controls;

    const sizeRef = { width: 1, height: 1 };
    let fittedOnce = false;

    /**
     * Keeps labels at a constant screen size, then resolves overlaps in screen
     * space. Offsetting labels along the camera's right/up axes makes the
     * collision handling work from every orbit angle, including top view.
     */
    const updateLabelScales = (
      viewportWidth: number = sizeRef.width,
      viewportHeight: number = sizeRef.height,
    ) => {
      camera.updateMatrixWorld();
      const width = Math.max(viewportWidth, 1);
      const height = Math.max(viewportHeight, 1);
      const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
      const tanH = tanV * Math.max(camera.aspect, 0.2);
      const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0).normalize();
      const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1).normalize();
      const placed: Array<{ x: number; y: number; w: number; h: number }> = [];

      for (const label of labelsRef.current) {
        if (!label.axis) continue;
        const distance = camera.position.distanceTo(label.anchor);
        const worldHeight = Math.max(distance * label.factor, 0.025);
        label.sprite.position.copy(label.anchor);
        label.sprite.scale.set(worldHeight * label.aspect, worldHeight, 1);
      }

      for (const label of labelsRef.current) {
        if (label.axis) continue;
        const distance = camera.position.distanceTo(label.anchor);
        const worldHeight = Math.max(distance * label.factor, 0.025);
        label.sprite.scale.set(worldHeight * label.aspect, worldHeight, 1);

        const projected = label.anchor.clone().project(camera);
        const heightPx = (label.factor / (2 * tanV)) * height;
        const widthPx = heightPx * label.aspect;
        const baseX = (projected.x * 0.5 + 0.5) * width;
        const baseY = (-projected.y * 0.5 + 0.5) * height;
        const w = widthPx + 5;
        const h = heightPx + 5;
        const candidates: Array<[number, number]> = [
          [0, 0],
          [0, -h],
          [0, h],
          [w * 0.55, 0],
          [-w * 0.55, 0],
          [w * 0.55, -h],
          [-w * 0.55, -h],
          [w * 0.55, h],
          [-w * 0.55, h],
          [0, -2 * h],
          [0, 2 * h],
        ];
        if (label.gizmo) {
          // The selected vector's pill sits beside the gizmo instead of on top of it.
          candidates.unshift(
            [-w * 1.15, -h * 0.15],
            [-w * 1.15, -h * 1.15],
            [-w * 1.15, h * 0.85],
            [-w * 1.15, -h * 2.4],
          );
        }
        let chosen: [number, number] = [0, 0];
        let chosenRect = { x: baseX - w / 2, y: baseY - h / 2, w, h };
        for (const [ox, oy] of candidates) {
          const rect = { x: baseX + ox - w / 2, y: baseY + oy - h / 2, w, h };
          if (rect.x < 2 || rect.y < 2 || rect.x + w > width - 2 || rect.y + h > height - 2) {
            continue;
          }
          const overlaps = placed.some(
            (other) =>
              !(
                rect.x + rect.w <= other.x ||
                other.x + other.w <= rect.x ||
                rect.y + rect.h <= other.y ||
                other.y + other.h <= rect.y
              ),
          );
          if (overlaps) continue;
          chosen = [ox, oy];
          chosenRect = rect;
          break;
        }
        placed.push(chosenRect);
        const worldPerPxX = (2 * distance * tanH) / width;
        const worldPerPxY = (2 * distance * tanV) / height;
        label.sprite.position
          .copy(label.anchor)
          .addScaledVector(right, chosen[0] * worldPerPxX)
          .addScaledVector(up, -chosen[1] * worldPerPxY);
      }
    };

    /**
     * Keeps the axis gizmo a comfortable, constant number of screen pixels
     * regardless of zoom, and hides axes pointing almost straight at the camera
     * (for example z in top view) so they never block the other handles.
     */
    const updateGizmoTransform = () => {
      const gizmo = gizmoRef.current;
      if (!gizmo) return;
      const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
      const distance = camera.position.distanceTo(gizmo.tip);
      const worldPerPx = (2 * distance * tanV) / Math.max(sizeRef.height, 1);
      const pixels = clamp(sizeRef.width * 0.13, 64, 88);
      gizmo.root.scale.setScalar(worldPerPx * pixels);
      const viewDir = camera.getWorldDirection(new THREE.Vector3());
      const usable = new Set<GizmoAxis>();
      for (const entry of gizmoAxisGroupsRef.current) {
        const parallel = Math.abs(GIZMO_AXES[entry.axis].dir.dot(viewDir)) > 0.965;
        entry.group.visible = !parallel;
        if (!parallel) usable.add(entry.axis);
      }
      gizmoUsableAxesRef.current = usable;
      gizmo.root.updateMatrixWorld(true);
    };

    const addLabel = (
      position: THREE.Vector3,
      name: string,
      color: string,
      selected: boolean,
      factor: number,
      gizmo = false,
    ) => {
      const { texture, aspect } = makeVectorLabelTexture(name, color, selected);
      const material = new THREE.SpriteMaterial({
        map: texture,
        transparent: true,
        depthTest: false,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(material);
      sprite.position.copy(position);
      sprite.renderOrder = 20;
      dynamic.add(sprite);
      labelsRef.current.push({
        sprite,
        aspect,
        factor,
        anchor: position.clone(),
        axis: false,
        gizmo,
      });
    };

    const addAxisLabel = (position: THREE.Vector3, text: string, color: string) => {
      const { texture, aspect } = makeAxisLabelTexture(text, color);
      const material = new THREE.SpriteMaterial({
        map: texture,
        transparent: true,
        depthTest: false,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(material);
      sprite.position.copy(position);
      sprite.renderOrder = 15;
      dynamic.add(sprite);
      labelsRef.current.push({
        sprite,
        aspect,
        factor: 0.032,
        anchor: position.clone(),
        axis: true,
        gizmo: false,
      });
    };

    const dynamic = new THREE.Group();
    scene.add(dynamic);
    dynamicRef.current = dynamic;

    const addArrow = (
      start: THREE.Vector3,
      vector: THREE.Vector3,
      color: THREE.ColorRepresentation,
      opts: {
        radius: number;
        headLength: number;
        headRadius: number;
        opacity?: number;
        transparent?: boolean;
        renderOrder?: number;
      },
    ): void => {
      const length = vector.length();
      if (length < 1e-8) return;
      const dir = vector.clone().normalize();
      const quat = quaternionForDirection(dir);
      const hl = Math.min(opts.headLength, length * 0.82);
      const shaftLength = Math.max(length - hl, length * 0.05);
      const material = new THREE.MeshBasicMaterial({
        color,
        transparent: opts.transparent ?? false,
        opacity: opts.opacity ?? 1,
        depthWrite: opts.opacity === undefined || opts.opacity >= 1,
      });

      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 10, 1), material);
      shaft.position.copy(start).addScaledVector(dir, shaftLength / 2);
      shaft.quaternion.copy(quat);
      shaft.scale.set(opts.radius, shaftLength, opts.radius);
      if (opts.renderOrder !== undefined) shaft.renderOrder = opts.renderOrder;
      dynamic.add(shaft);

      const head = new THREE.Mesh(new THREE.ConeGeometry(1, 1, 14, 1), material);
      head.position.copy(start).addScaledVector(dir, shaftLength + hl / 2);
      head.quaternion.copy(quat);
      head.scale.set(opts.headRadius, hl, opts.headRadius);
      if (opts.renderOrder !== undefined) head.renderOrder = opts.renderOrder;
      dynamic.add(head);
    };

    const addHitTarget = (start: THREE.Vector3, vector: THREE.Vector3, radius: number, vectorId: string) => {
      const length = vector.length();
      const material = new THREE.MeshBasicMaterial({
        transparent: true,
        opacity: 0,
        depthWrite: false,
        colorWrite: false,
        side: THREE.DoubleSide,
      });
      if (length < 1e-8) {
        const sphere = new THREE.Mesh(new THREE.SphereGeometry(radius * 2.2, 10, 8), material);
        sphere.position.copy(start);
        sphere.userData.vectorId = vectorId;
        dynamic.add(sphere);
        hitMeshesRef.current.push(sphere);
        return;
      }
      const dir = vector.clone().normalize();
      const quat = quaternionForDirection(dir);
      const cylinder = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 8, 1), material.clone());
      cylinder.position.copy(start).addScaledVector(dir, length / 2);
      cylinder.quaternion.copy(quat);
      cylinder.scale.set(radius, length, radius);
      cylinder.userData.vectorId = vectorId;
      dynamic.add(cylinder);
      hitMeshesRef.current.push(cylinder);

      const tip = new THREE.Mesh(new THREE.SphereGeometry(radius * 1.25, 10, 8), material.clone());
      tip.position.copy(start).add(vector);
      tip.userData.vectorId = vectorId;
      dynamic.add(tip);
      hitMeshesRef.current.push(tip);
    };

    const rebuildScene = (forExport = false) => {
      const currentPlot = propsRef.current.plot;
      const currentSettings = propsRef.current.settings;
      const selected = propsRef.current.selectedId;

      // Clear the previous dynamic content and release GPU resources.
      while (dynamic.children.length > 0) {
        const child = dynamic.children[0];
        dynamic.remove(child);
        disposeObject(child);
      }
      labelsRef.current = [];
      hitMeshesRef.current = [];
      gizmoAxisHitsRef.current = [];
      gizmoAxisGroupsRef.current = [];
      gizmoRef.current = null;
      gizmoUsableAxesRef.current = new Set();

      const bounds = getPlotBounds(currentPlot, currentSettings.fieldRange);
      const spanX = bounds.max[0] - bounds.min[0];
      const spanY = bounds.max[1] - bounds.min[1];
      const spanZ = bounds.max[2] - bounds.min[2];
      const extent = Math.max(spanX, spanY, spanZ, 2);
      extentRef.current = extent;
      const step = niceGridStep(extent);
      const half = step * Math.ceil((extent * 0.72) / step);

      // --- Grid on the math XY plane --------------------------------------
      const gridPoints: number[] = [];
      const n = Math.max(1, Math.round(half / step));
      for (let i = -n; i <= n; i += 1) {
        if (i === 0) continue;
        const offset = i * step;
        gridPoints.push(-half, 0, -offset, half, 0, -offset); // constant y (math)
        gridPoints.push(offset, 0, -half, offset, 0, half); // constant x (math)
      }
      if (gridPoints.length > 0) {
        const gridGeometry = new THREE.BufferGeometry();
        gridGeometry.setAttribute("position", new THREE.Float32BufferAttribute(gridPoints, 3));
        const grid = new THREE.LineSegments(
          gridGeometry,
          new THREE.LineBasicMaterial({ color: "#c8c6bb", transparent: true, opacity: 0.58 }),
        );
        dynamic.add(grid);
      }

      // --- Axes ------------------------------------------------------------
      const addAxisLine = (from: THREE.Vector3, to: THREE.Vector3, color: string) => {
        const geometry = new THREE.BufferGeometry().setFromPoints([from, to]);
        const line = new THREE.Line(
          geometry,
          new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.82 }),
        );
        dynamic.add(line);
      };
      addAxisLine(new THREE.Vector3(-half, 0, 0), new THREE.Vector3(half, 0, 0), "#c45b42");
      addAxisLine(new THREE.Vector3(0, 0, half), new THREE.Vector3(0, 0, -half), "#3f7f65");
      addAxisLine(new THREE.Vector3(0, -half, 0), new THREE.Vector3(0, half, 0), "#3f5fbf");
      addAxisLabel(new THREE.Vector3(half * 0.92, 0, 0), "x", "#b34d35");
      addAxisLabel(new THREE.Vector3(0, 0, -half * 0.92), "y", "#2f7459");
      addAxisLabel(new THREE.Vector3(0, half * 0.92, 0), "z", "#3550a8");

      // --- Vector fields (instanced glyphs) --------------------------------
      if (currentPlot.fields.length > 0) {
        const { samples } = makeFieldSamples(currentPlot, currentSettings);
        if (samples.length > 0) {
          const shaftGeo = new THREE.CylinderGeometry(1, 1, 1, 6, 1);
          const headGeo = new THREE.ConeGeometry(1, 1, 8, 1);
          const material = new THREE.MeshBasicMaterial({
            transparent: true,
            opacity: 0.93,
            depthWrite: false,
          });
          const shaftMesh = new THREE.InstancedMesh(shaftGeo, material, samples.length);
          const headMesh = new THREE.InstancedMesh(headGeo, material.clone(), samples.length);
          shaftMesh.frustumCulled = false;
          headMesh.frustumCulled = false;
          const matrix = new THREE.Matrix4();
          const color = new THREE.Color();
          const maxMag = Math.max(...samples.map((s) => s.mag), 1e-9);

          samples.forEach((sample, index) => {
            const length = sample.length;
            const spacing = sample.spacing;
            const headLength = Math.min(Math.max(length * 0.36, spacing * 0.1), spacing * 0.3, length * 0.7);
            const shaftLength = Math.max(length - headLength, length * 0.1);
            const shaftRadius = spacing * 0.022;
            const headRadius = headLength * 0.36;
            const quat = quaternionForDirection(sample.dir);

            matrix.compose(
              sample.start.clone().addScaledVector(sample.dir, shaftLength / 2),
              quat,
              new THREE.Vector3(shaftRadius, shaftLength, shaftRadius),
            );
            shaftMesh.setMatrixAt(index, matrix);

            matrix.compose(
              sample.start.clone().addScaledVector(sample.dir, shaftLength + headLength / 2),
              quat,
              new THREE.Vector3(headRadius, headLength, headRadius),
            );
            headMesh.setMatrixAt(index, matrix);

            const field = currentPlot.fields[sample.fieldIndex];
            const css = currentSettings.fieldColorByMagnitude
              ? magnitudeColor(sample.mag / maxMag)
              : field?.color ?? "#0b7a63";
            color.setStyle(css);
            shaftMesh.setColorAt(index, color);
            headMesh.setColorAt(index, color);
          });
          shaftMesh.instanceMatrix.needsUpdate = true;
          headMesh.instanceMatrix.needsUpdate = true;
          if (shaftMesh.instanceColor) shaftMesh.instanceColor.needsUpdate = true;
          if (headMesh.instanceColor) headMesh.instanceColor.needsUpdate = true;
          shaftMesh.renderOrder = 1;
          headMesh.renderOrder = 2;
          dynamic.add(shaftMesh);
          dynamic.add(headMesh);
        }
      }

      // --- Vectors ----------------------------------------------------------
      for (const vector of currentPlot.vectors) {
        const isSelected = vector.id === selected;
        const start = toThree(vector.origin);
        const tip = toThree(vector.tip);
        const delta = tip.clone().sub(start);
        const length = delta.length();
        const color = vector.color;
        const radius = extent * (isSelected ? 0.014 : 0.0085);
        const headLength = clamp(length * 0.22, extent * 0.03, extent * 0.072);
        const headRadius = Math.max(headLength * 0.43, radius * 2.1);

        // Drop line to the ground plane is a strong depth cue for 3D vectors.
        if (vector.dim === 3 && Math.abs(vector.tip[2]) > 1e-6) {
          const ground = new THREE.Vector3(tip.x, 0, tip.z);
          const dropGeometry = new THREE.BufferGeometry().setFromPoints([tip, ground]);
          const drop = new THREE.Line(
            dropGeometry,
            new THREE.LineDashedMaterial({
              color,
              transparent: true,
              opacity: isSelected ? 0.65 : 0.34,
              dashSize: extent * 0.035,
              gapSize: extent * 0.028,
            }),
          );
          drop.computeLineDistances();
          dynamic.add(drop);
          const foot = new THREE.Mesh(
            new THREE.SphereGeometry(extent * (isSelected ? 0.015 : 0.011), 10, 8),
            new THREE.MeshBasicMaterial({ color, transparent: true, opacity: isSelected ? 0.9 : 0.55 }),
          );
          foot.position.copy(ground);
          dynamic.add(foot);
        }

        if (length < 1e-8) {
          const dot = new THREE.Mesh(
            new THREE.SphereGeometry(extent * (isSelected ? 0.024 : 0.018), 16, 12),
            new THREE.MeshBasicMaterial({ color }),
          );
          dot.position.copy(start);
          dynamic.add(dot);
        } else {
          if (isSelected) {
            addArrow(start, delta, color, {
              radius: radius * 2.3,
              headLength: headLength * 1.42,
              headRadius: headRadius * 1.38,
              opacity: 0.22,
              transparent: true,
              renderOrder: 3,
            });
          }
          addArrow(start, delta, color, {
            radius,
            headLength: isSelected ? headLength * 1.12 : headLength,
            headRadius: isSelected ? headRadius * 1.08 : headRadius,
            renderOrder: 5,
          });
        }

        const hitRadius = Math.max(extent * 0.036, radius * 3.4);
        addHitTarget(start, delta, hitRadius, vector.id);

        // A small concentric knob marks vectors whose tips can be moved.
        if (!forExport && currentSettings.gizmoEnabled && vector.editable) {
          const knobRadius = extent * (isSelected ? 0.03 : 0.022);
          const outer = new THREE.Mesh(
            new THREE.SphereGeometry(knobRadius, 14, 10),
            new THREE.MeshBasicMaterial({ color, depthTest: false, depthWrite: false }),
          );
          outer.position.copy(tip);
          outer.renderOrder = 30;
          dynamic.add(outer);
          const inner = new THREE.Mesh(
            new THREE.SphereGeometry(knobRadius * 0.6, 14, 10),
            new THREE.MeshBasicMaterial({ color: "#fffdf8", depthTest: false, depthWrite: false }),
          );
          inner.position.copy(tip);
          inner.renderOrder = 31;
          dynamic.add(inner);
        }

        const labelOffset = new THREE.Vector3(extent * 0.035, extent * 0.045, extent * 0.035);
        const labelHasGizmo =
          isSelected && vector.editable && currentSettings.gizmoEnabled && !forExport;
        addLabel(tip.clone().add(labelOffset), vector.name, color, isSelected, 0.038, labelHasGizmo);
      }

      // --- Axis gizmo for the selected, directly editable vector ------------
      const selectedVector =
        !forExport && currentSettings.gizmoEnabled
          ? currentPlot.vectors.find((vector) => vector.id === selected && vector.editable)
          : undefined;
      if (selectedVector) {
        const tip = toThree(selectedVector.tip);
        const root = new THREE.Group();
        root.position.copy(tip);
        dynamic.add(root);
        const axes: GizmoAxis[] = selectedVector.dim === 2 ? ["x", "y"] : ["x", "y", "z"];
        for (const axis of axes) {
          const { dir, color } = GIZMO_AXES[axis];
          const axisGroup = new THREE.Group();
          root.add(axisGroup);
          const quat = quaternionForDirection(dir);
          const material = new THREE.MeshBasicMaterial({
            color,
            depthTest: false,
            depthWrite: false,
            transparent: true,
            opacity: 0.97,
          });
          const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.6, 10, 1), material);
          shaft.position.copy(dir).multiplyScalar(0.46);
          shaft.quaternion.copy(quat);
          shaft.renderOrder = 42;
          axisGroup.add(shaft);
          const head = new THREE.Mesh(new THREE.ConeGeometry(0.065, 0.24, 14, 1), material.clone());
          head.position.copy(dir).multiplyScalar(0.84);
          head.quaternion.copy(quat);
          head.renderOrder = 43;
          axisGroup.add(head);

          const hitMaterial = new THREE.MeshBasicMaterial({
            transparent: true,
            opacity: 0,
            depthTest: false,
            depthWrite: false,
            colorWrite: false,
          });
          const hitShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.92, 8, 1), hitMaterial);
          hitShaft.position.copy(dir).multiplyScalar(0.54);
          hitShaft.quaternion.copy(quat);
          hitShaft.userData.gizmoAxis = axis;
          hitShaft.userData.vectorId = selectedVector.id;
          axisGroup.add(hitShaft);
          gizmoAxisHitsRef.current.push(hitShaft);
          const hitHead = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 6), hitMaterial.clone());
          hitHead.position.copy(dir).multiplyScalar(0.9);
          hitHead.userData.gizmoAxis = axis;
          hitHead.userData.vectorId = selectedVector.id;
          axisGroup.add(hitHead);
          gizmoAxisHitsRef.current.push(hitHead);
          gizmoAxisGroupsRef.current.push({ axis, group: axisGroup });
        }
        gizmoRef.current = { root, tip: tip.clone(), vectorId: selectedVector.id };
        gizmoUsableAxesRef.current = new Set(axes);
      }

      updateLabelScales();
    };

    const setSize = () => {
      const rect = wrap.getBoundingClientRect();
      const width = Math.max(1, Math.floor(rect.width));
      const height = Math.max(1, Math.floor(rect.height));
      sizeRef.width = width;
      sizeRef.height = height;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      if (!fittedOnce) {
        fittedOnce = true;
        const frame = buildFitFrame(propsRef.current.plot, propsRef.current.settings);
        const direction = PRESET_DIRECTIONS.iso.clone();
        const distance = fitDistanceFor(frame, direction, camera.aspect, camera.fov);
        controls.target.copy(frame.target);
        camera.position.copy(frame.target).addScaledVector(direction, distance);
        camera.near = Math.max(distance / 500, 0.001);
        camera.far = distance * 30 + 50;
        camera.updateProjectionMatrix();
        controls.update();
      }
    };

    const resizeObserver = new ResizeObserver(setSize);
    resizeObserver.observe(wrap);

    const fit = () => {
      applyFitToCamera(
        camera,
        controls,
        propsRef.current.plot,
        propsRef.current.settings,
        sizeRef.width / Math.max(1, sizeRef.height),
      );
    };

    const setView = (preset: CameraPreset) => {
      applyFitToCamera(
        camera,
        controls,
        propsRef.current.plot,
        propsRef.current.settings,
        sizeRef.width / Math.max(1, sizeRef.height),
        PRESET_DIRECTIONS[preset].clone(),
      );
    };

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downX = 0;
    let downY = 0;
    let downButton = 0;
    let downPointerId = -1;
    let hoveredGizmoAxis: GizmoAxis | null = null;

    const setRayFromClient = (clientX: number, clientY: number): THREE.Ray => {
      const rect = canvas.getBoundingClientRect();
      pointer.x = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      pointer.y = -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      return raycaster.ray;
    };

    const pick = (clientX: number, clientY: number): string | null => {
      setRayFromClient(clientX, clientY);
      const hits = raycaster.intersectObjects(hitMeshesRef.current, false);
      for (const hit of hits) {
        const id = hit.object.userData.vectorId;
        if (typeof id === "string") return id;
      }
      return null;
    };

    const pickGizmoAxis = (
      clientX: number,
      clientY: number,
    ): { axis: GizmoAxis; vectorId: string } | null => {
      if (gizmoAxisHitsRef.current.length === 0) return null;
      scene.updateMatrixWorld(true);
      camera.updateMatrixWorld(true);
      setRayFromClient(clientX, clientY);
      const hits = raycaster.intersectObjects(gizmoAxisHitsRef.current, false);
      for (const hit of hits) {
        const axis = hit.object.userData.gizmoAxis as GizmoAxis | undefined;
        const vectorId = hit.object.userData.vectorId;
        if (
          axis &&
          typeof vectorId === "string" &&
          gizmoUsableAxesRef.current.has(axis)
        ) {
          return { axis, vectorId };
        }
      }
      return null;
    };

    const tooltip = tooltipRef.current;
    const positionTooltip = (clientX: number, clientY: number) => {
      if (!tooltip) return;
      const wrapRect = wrap.getBoundingClientRect();
      const width = tooltip.offsetWidth || 96;
      const height = tooltip.offsetHeight || 24;
      let x = clientX - wrapRect.left + 14;
      let y = clientY - wrapRect.top + 14;
      if (x + width > wrapRect.width - 8) x = clientX - wrapRect.left - width - 10;
      if (y + height > wrapRect.height - 8) y = clientY - wrapRect.top - height - 10;
      tooltip.style.left = `${Math.max(8, x)}px`;
      tooltip.style.top = `${Math.max(8, y)}px`;
    };
    const showTooltip = (text: string, clientX: number, clientY: number) => {
      if (!tooltip) return;
      tooltip.textContent = text;
      tooltip.style.opacity = "1";
      positionTooltip(clientX, clientY);
    };
    const hideTooltip = () => {
      if (tooltip) tooltip.style.opacity = "0";
    };
    const axisHint = (axis: GizmoAxis) => {
      const { gizmoSnap, gizmoStep } = propsRef.current.settings;
      return `Drag ${axis.toUpperCase()} · ${gizmoSnap ? `step ${formatNumber(gizmoStep)}` : "free"}`;
    };

    const onGizmoMove = (event: PointerEvent) => {
      const drag = gizmoDragRef.current;
      if (!drag || event.pointerId !== drag.pointerId) return;
      const ray = setRayFromClient(event.clientX, event.clientY);
      const s = closestAxisParameter(ray, drag.axisStartThree, drag.axisDirThree);
      if (s === null) return;
      const { gizmoSnap, gizmoStep } = propsRef.current.settings;
      const rawTipCoordinate = drag.startTipMath[drag.axisIndex] + (s - drag.startS);
      const snappedTip = snapToStep(rawTipCoordinate, gizmoStep, gizmoSnap);
      const next = [...drag.startComponents];
      next[drag.axisIndex] = cleanFloat(snappedTip - drag.originMath[drag.axisIndex]);
      showTooltip(formatVectorLiteral(next), event.clientX, event.clientY);
      if (Math.abs(next[drag.axisIndex] - drag.lastComponents[drag.axisIndex]) > 1e-9) {
        drag.lastComponents = next;
        propsRef.current.onGizmoChange(drag.vectorId, next);
      }
    };

    const finishGizmoDrag = (event: PointerEvent) => {
      const drag = gizmoDragRef.current;
      if (!drag || event.pointerId !== drag.pointerId) return;
      window.removeEventListener("pointermove", onGizmoMove);
      window.removeEventListener("pointerup", finishGizmoDrag);
      window.removeEventListener("pointercancel", finishGizmoDrag);
      try {
        canvas.releasePointerCapture(event.pointerId);
      } catch {
        // Pointer capture may already be released by the browser.
      }
      gizmoDragRef.current = null;
      propsRef.current.onGizmoEnd();
      hideTooltip();
      hoveredGizmoAxis = null;
      if (event.type === "pointercancel") {
        canvas.style.cursor = "grab";
        return;
      }
      const axisHit = pickGizmoAxis(event.clientX, event.clientY);
      if (axisHit) {
        canvas.style.cursor = "grab";
        showTooltip(axisHint(axisHit.axis), event.clientX, event.clientY);
      } else {
        const hit = pick(event.clientX, event.clientY);
        canvas.style.cursor = hit ? "pointer" : "grab";
      }
    };

    const beginGizmoDrag = (
      hit: { axis: GizmoAxis; vectorId: string },
      event: PointerEvent,
    ): boolean => {
      const vector = propsRef.current.plot.vectors.find(
        (item) => item.id === hit.vectorId && item.editable,
      );
      if (!vector) return false;
      const axisIndex = GIZMO_AXES[hit.axis].index;
      if (axisIndex >= vector.dim) return false;
      const axisStartThree = toThree(vector.tip);
      const axisDirThree = GIZMO_AXES[hit.axis].dir.clone();
      const ray = setRayFromClient(event.clientX, event.clientY);
      const startS = closestAxisParameter(ray, axisStartThree, axisDirThree);
      if (startS === null) return false;

      const startComponents = vector.components.slice(0, vector.dim);
      gizmoDragRef.current = {
        pointerId: event.pointerId,
        vectorId: vector.id,
        axis: hit.axis,
        axisIndex,
        originMath: [...vector.origin] as Vec3,
        startTipMath: [...vector.tip] as Vec3,
        startComponents,
        lastComponents: [...startComponents],
        axisStartThree,
        axisDirThree,
        startS,
      };
      propsRef.current.onGizmoStart(vector.id);
      try {
        canvas.setPointerCapture(event.pointerId);
      } catch {
        // Synthetic pointers may not support capture.
      }
      window.addEventListener("pointermove", onGizmoMove);
      window.addEventListener("pointerup", finishGizmoDrag);
      window.addEventListener("pointercancel", finishGizmoDrag);
      hoveredGizmoAxis = null;
      canvas.style.cursor = "grabbing";
      showTooltip(formatVectorLiteral(startComponents), event.clientX, event.clientY);
      return true;
    };

    const onGizmoPointerDown = (event: PointerEvent) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      const hit = pickGizmoAxis(event.clientX, event.clientY);
      if (!hit) return;
      if (!beginGizmoDrag(hit, event)) return;
      // Stop before OrbitControls or the selection handlers see this press.
      event.stopPropagation();
      event.preventDefault();
    };

    const onPointerDown = (event: PointerEvent) => {
      if (gizmoDragRef.current) return;
      downX = event.clientX;
      downY = event.clientY;
      downButton = event.button;
      downPointerId = event.pointerId;
    };

    const onPointerMove = (event: PointerEvent) => {
      if (gizmoDragRef.current) return;
      if (downPointerId === event.pointerId) return;
      const axisHit = pickGizmoAxis(event.clientX, event.clientY);
      if (axisHit) {
        hoveredGizmoAxis = axisHit.axis;
        canvas.style.cursor = "grab";
        showTooltip(axisHint(axisHit.axis), event.clientX, event.clientY);
        return;
      }
      if (hoveredGizmoAxis !== null) {
        hoveredGizmoAxis = null;
        hideTooltip();
      }
      const hit = pick(event.clientX, event.clientY);
      canvas.style.cursor = hit ? "pointer" : "grab";
    };

    const onPointerLeave = () => {
      if (gizmoDragRef.current) return;
      hoveredGizmoAxis = null;
      hideTooltip();
    };

    const onPointerUp = (event: PointerEvent) => {
      if (gizmoDragRef.current) return;
      if (downPointerId !== event.pointerId) return;
      const moved = Math.hypot(event.clientX - downX, event.clientY - downY);
      downPointerId = -1;
      if (downButton === 0 && moved < 5) {
        const hit = pick(event.clientX, event.clientY);
        propsRef.current.onSelect(hit);
        canvas.style.cursor = hit ? "pointer" : "grab";
      }
    };

    const onContextMenu = (event: MouseEvent) => event.preventDefault();

    wrap.addEventListener("pointerdown", onGizmoPointerDown, true);
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointercancel", onPointerUp);
    canvas.addEventListener("pointerleave", onPointerLeave);
    canvas.addEventListener("contextmenu", onContextMenu);

    const exportPng = (options: ExportImageOptions): Promise<Blob> => {
      return new Promise<Blob>((resolve, reject) => {
        const prevSize = renderer.getSize(new THREE.Vector2());
        const prevPixelRatio = renderer.getPixelRatio();
        const prevAspect = camera.aspect;
        const prevPosition = camera.position.clone();
        const prevTarget = controls.target.clone();
        const prevNear = camera.near;
        const prevFar = camera.far;
        const prevClear = renderer.getClearColor(new THREE.Color());
        const prevClearAlpha = renderer.getClearAlpha();
        const prevSelected = propsRef.current.selectedId;

        try {
          exportingRef.current = true;
          renderer.setPixelRatio(1);
          renderer.setSize(options.width, options.height, false);
          camera.aspect = options.width / options.height;
          camera.updateProjectionMatrix();

          if (options.fit) {
            const direction = prevPosition.clone().sub(prevTarget).normalize();
            applyFitToCamera(
              camera,
              controls,
              propsRef.current.plot,
              propsRef.current.settings,
              camera.aspect,
              direction,
            );
          }
          // Exports never include the selection halo or selected label styling.
          if (prevSelected !== null) {
            propsRef.current = { ...propsRef.current, selectedId: null };
            rebuildScene(true);
            propsRef.current = { ...propsRef.current, selectedId: prevSelected };
          } else {
            rebuildScene(true);
          }

          renderer.setClearColor(
            options.background ? new THREE.Color(options.background) : new THREE.Color("#000000"),
            options.background ? 1 : 0,
          );
          updateLabelScales(options.width, options.height);
          renderer.render(scene, camera);

          renderer.domElement.toBlob((blob) => {
            // Restore the interactive view before resolving.
            try {
              renderer.setPixelRatio(prevPixelRatio);
              renderer.setSize(prevSize.x, prevSize.y, false);
              camera.aspect = prevAspect;
              camera.position.copy(prevPosition);
              controls.target.copy(prevTarget);
              camera.near = prevNear;
              camera.far = prevFar;
              camera.updateProjectionMatrix();
              controls.update();
              renderer.setClearColor(prevClear, prevClearAlpha);
              rebuildScene();
              renderer.render(scene, camera);
            } finally {
              exportingRef.current = false;
            }
            if (blob) resolve(blob);
            else reject(new Error("The browser couldn't create the image."));
          }, "image/png");
        } catch (error) {
          exportingRef.current = false;
          reject(error instanceof Error ? error : new Error("Couldn't export the 3D view."));
        }
      });
    };

    rebuildRef.current = rebuildScene;
    fitRef.current = fit;
    setViewRef.current = setView;
    exportRef.current = exportPng;

    rebuildScene();
    setSize();

    let raf = 0;
    const animate = () => {
      raf = requestAnimationFrame(animate);
      if (exportingRef.current) return;
      controls.update();
      updateGizmoTransform();
      updateLabelScales();
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(raf);
      resizeObserver.disconnect();
      if (gizmoDragRef.current) {
        window.removeEventListener("pointermove", onGizmoMove);
        window.removeEventListener("pointerup", finishGizmoDrag);
        window.removeEventListener("pointercancel", finishGizmoDrag);
        propsRef.current.onGizmoEnd();
        gizmoDragRef.current = null;
      }
      wrap.removeEventListener("pointerdown", onGizmoPointerDown, true);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerUp);
      canvas.removeEventListener("pointerleave", onPointerLeave);
      canvas.removeEventListener("contextmenu", onContextMenu);
      controls.dispose();
      while (dynamic.children.length > 0) {
        const child = dynamic.children[0];
        dynamic.remove(child);
        disposeObject(child);
      }
      scene.remove(dynamic);
      renderer.dispose();
      rebuildRef.current = null;
      fitRef.current = null;
      setViewRef.current = null;
      exportRef.current = null;
      startedRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    rebuildRef.current?.();
  }, [plot, settings, selectedId]);

  useEffect(() => {
    if (fitSignal > 0) fitRef.current?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitSignal]);

  return (
    <div className="plot3d-wrap" ref={wrapRef}>
      <canvas
        ref={canvasRef}
        className="plot3d-canvas"
        role="img"
        aria-label="Interactive 3D vector graph. Drag to orbit, scroll to zoom, right-drag to pan."
        aria-describedby="graph-summary"
      />
      <div className="gizmo-tooltip" ref={tooltipRef} aria-hidden="true" />
      {glError ? (
        <div className="plot3d-fallback" role="alert">
          <strong>3D view needs WebGL.</strong>
          <span>Enable hardware acceleration or switch to the 2D view to keep working.</span>
        </div>
      ) : null}
    </div>
  );
});
