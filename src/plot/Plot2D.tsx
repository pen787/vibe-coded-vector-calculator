import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { cleanFloat, formatVectorLiteral, snapToStep } from "../lib/gizmo";
import { formatNumber } from "../math/engine";
import type { WorkspaceSettings } from "../types";
import type { ExportImageOptions, Plot2DHandle } from "./exportTypes";
import type { PlotData, PlotVector } from "./plotData";
import { getPlotBounds } from "./plotData";
import {
  buildScene2D,
  drawScene2D,
  fitCamera2D,
  renderScene2DToCanvas,
  scene2DToSvg,
  type Camera2D,
} from "./render2d";

export type { ExportImageOptions, Plot2DHandle } from "./exportTypes";

interface Plot2DProps {
  plot: PlotData;
  settings: WorkspaceSettings;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  fitSignal: number;
  onGizmoStart: (id: string) => void;
  onGizmoChange: (id: string, values: number[]) => void;
  onGizmoEnd: () => void;
}

interface DragState {
  pointerId: number;
  startX: number;
  startY: number;
  camX: number;
  camY: number;
  moved: boolean;
}

interface GizmoDragState {
  pointerId: number;
  vectorId: string;
  /** World position of the vector's tail (origin or anchor tip). */
  origin: [number, number];
  lastComponents: [number, number];
}

const CLAMP_SCALE_MIN = 1.5;
const CLAMP_SCALE_MAX = 5000;
const HANDLE_HIT_RADIUS = 16;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Distance from point p to segment ab, in screen pixels. */
function distanceToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq < 1e-9) return Math.hypot(px - ax, py - ay);
  let t = ((px - ax) * dx + (py - ay) * dy) / lengthSq;
  t = clamp(t, 0, 1);
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

export const Plot2D = forwardRef<Plot2DHandle, Plot2DProps>(function Plot2D(
  { plot, settings, selectedId, onSelect, fitSignal, onGizmoStart, onGizmoChange, onGizmoEnd },
  ref,
) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cursorRef = useRef<HTMLDivElement>(null);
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

  const sizeRef = useRef({ width: 0, height: 0, dpr: 1 });
  const cameraRef = useRef<Camera2D>({ cx: 0, cy: 0, scale: 80 });
  const hoverRef = useRef<string | null>(null);
  const hoverHandleRef = useRef<string | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const gizmoDragRef = useRef<GizmoDragState | null>(null);
  const dragGuideRef = useRef<{ id: string; label: string } | null>(null);
  const lastGizmoDownRef = useRef(0);
  const hasSizedRef = useRef(false);

  const redraw = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    const { width, height, dpr } = sizeRef.current;
    if (!canvas || !ctx || width <= 0 || height <= 0) return;
    const { plot: currentPlot, settings: currentSettings, selectedId: selected } = propsRef.current;
    const scene = buildScene2D({
      width,
      height,
      camera: cameraRef.current,
      plot: currentPlot,
      settings: currentSettings,
      selectedId: selected,
      hoverId: hoverRef.current,
      hoverHandleId: hoverHandleRef.current,
      dragHandle: dragGuideRef.current,
      showHandles: currentSettings.gizmoEnabled,
      background: undefined,
    });
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawScene2D(ctx, scene);
  };

  const computeFit = (width: number, height: number, forExport = false): Camera2D => {
    const { plot: currentPlot, settings: currentSettings } = propsRef.current;
    const bounds = getPlotBounds(currentPlot, currentSettings.fieldRange);
    return fitCamera2D(
      bounds,
      width,
      height,
      forExport ? 56 : 48,
      forExport ? 0 : 30,
    );
  };

  const fit = () => {
    const { width, height } = sizeRef.current;
    if (width <= 0 || height <= 0) return;
    cameraRef.current = computeFit(width, height);
    redraw();
  };

  const zoomAt = (factor: number, localX?: number, localY?: number) => {
    const { width, height } = sizeRef.current;
    if (width <= 0 || height <= 0) return;
    const camera = cameraRef.current;
    const mx = localX ?? width / 2;
    const my = localY ?? height / 2;
    const wx = camera.cx + (mx - width / 2) / camera.scale;
    const wy = camera.cy - (my - height / 2) / camera.scale;
    const nextScale = clamp(camera.scale * factor, CLAMP_SCALE_MIN, CLAMP_SCALE_MAX);
    cameraRef.current = {
      scale: nextScale,
      cx: wx - (mx - width / 2) / nextScale,
      cy: wy + (my - height / 2) / nextScale,
    };
    redraw();
  };

  const toExportCamera = (width: number, height: number, fitView: boolean): Camera2D => {
    if (fitView) return computeFit(width, height, true);
    const { width: cw, height: ch } = sizeRef.current;
    const scale = cw > 0 && ch > 0
      ? cameraRef.current.scale * Math.min(width / cw, height / ch)
      : cameraRef.current.scale;
    return { cx: cameraRef.current.cx, cy: cameraRef.current.cy, scale };
  };

  useImperativeHandle(ref, () => ({
    fit,
    zoomBy(factor: number) {
      zoomAt(factor);
    },
    exportPng(options: ExportImageOptions) {
      const { plot: currentPlot, settings: currentSettings } = propsRef.current;
      // Lay the graph out at on-screen proportions, then render at 2× so
      // strokes, labels, and hit geometry stay readable in the larger image.
      const scale = 2;
      const scene = buildScene2D({
        width: options.width / scale,
        height: options.height / scale,
        camera: toExportCamera(options.width / scale, options.height / scale, options.fit),
        plot: currentPlot,
        settings: currentSettings,
        selectedId: null,
        hoverId: null,
        background: options.background,
        showFieldLegend: true,
      });
      const canvas = renderScene2DToCanvas(scene, scale);
      return new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((blob) => {
          if (blob) resolve(blob);
          else reject(new Error("The browser couldn't create the image."));
        }, "image/png");
      });
    },
    exportSvg(options: ExportImageOptions) {
      const { plot: currentPlot, settings: currentSettings } = propsRef.current;
      const scale = 2;
      const scene = buildScene2D({
        width: options.width / scale,
        height: options.height / scale,
        camera: toExportCamera(options.width / scale, options.height / scale, options.fit),
        plot: currentPlot,
        settings: currentSettings,
        selectedId: null,
        hoverId: null,
        background: options.background,
        showFieldLegend: true,
      });
      return scene2DToSvg(scene, { width: options.width, height: options.height });
    },
  }));

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;

    const resize = () => {
      const rect = wrap.getBoundingClientRect();
      const width = Math.max(1, Math.floor(rect.width));
      const height = Math.max(1, Math.floor(rect.height));
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      sizeRef.current = { width, height, dpr };
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      if (!hasSizedRef.current) {
        hasSizedRef.current = true;
        cameraRef.current = computeFit(width, height);
      }
      redraw();
    };

    const observer = new ResizeObserver(resize);
    observer.observe(wrap);
    resize();
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Redraw when the math, selection, or styling changes.
  useEffect(() => {
    redraw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plot, settings, selectedId]);

  // Fit requested from the toolbar.
  useEffect(() => {
    if (fitSignal > 0) fit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitSignal]);

  // Non-passive wheel listener so trackpad pinch / wheel zoom can preventDefault.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      if (gizmoDragRef.current) return;
      const rect = canvas.getBoundingClientRect();
      const factor = clamp(Math.exp(-event.deltaY * 0.0015), 0.65, 1.5);
      zoomAt(factor, event.clientX - rect.left, event.clientY - rect.top);
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const localPoint = (event: { clientX: number; clientY: number }) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    return {
      x: event.clientX - (rect?.left ?? 0),
      y: event.clientY - (rect?.top ?? 0),
    };
  };

  const hitTest = (px: number, py: number): PlotVector | null => {
    const { width, height } = sizeRef.current;
    const camera = cameraRef.current;
    const sx = (x: number) => width / 2 + (x - camera.cx) * camera.scale;
    const sy = (y: number) => height / 2 - (y - camera.cy) * camera.scale;
    let best: PlotVector | null = null;
    let bestDistance = 13;
    // Reverse order matches visual stacking (later vectors draw on top).
    for (let i = propsRef.current.plot.vectors.length - 1; i >= 0; i -= 1) {
      const vector = propsRef.current.plot.vectors[i];
      const distance = distanceToSegment(
        px,
        py,
        sx(vector.origin[0]),
        sy(vector.origin[1]),
        sx(vector.tip[0]),
        sy(vector.tip[1]),
      );
      if (distance < bestDistance) {
        bestDistance = distance;
        best = vector;
      }
    }
    return best;
  };

  /** Returns the editable vector whose tip handle is nearest to the pointer. */
  const pickHandle = (px: number, py: number): PlotVector | null => {
    const { plot: currentPlot, selectedId: selected, settings: currentSettings } = propsRef.current;
    if (!currentSettings.gizmoEnabled) return null;
    const { width, height } = sizeRef.current;
    const camera = cameraRef.current;
    let best: PlotVector | null = null;
    let bestScore = Number.POSITIVE_INFINITY;
    for (const vector of currentPlot.vectors) {
      if (!vector.editable) continue;
      const hx = width / 2 + (vector.tip[0] - camera.cx) * camera.scale;
      const hy = height / 2 - (vector.tip[1] - camera.cy) * camera.scale;
      const distance = Math.hypot(px - hx, py - hy);
      if (distance > HANDLE_HIT_RADIUS) continue;
      // The selected vector's handle is drawn on top and gets a small preference.
      const score = distance - (vector.id === selected ? 4 : 0);
      if (score < bestScore) {
        bestScore = score;
        best = vector;
      }
    }
    return best;
  };

  const setCursorText = (text: string | null) => {
    const el = cursorRef.current;
    if (!el) return;
    if (text === null) {
      el.style.opacity = "0";
      return;
    }
    el.textContent = text;
    el.style.opacity = "1";
  };

  const updateCursorReadout = (px: number, py: number | null) => {
    if (px < 0 || py === null) {
      setCursorText(null);
      return;
    }
    const { width, height } = sizeRef.current;
    const camera = cameraRef.current;
    const wx = camera.cx + (px - width / 2) / camera.scale;
    const wy = camera.cy - (py - height / 2) / camera.scale;
    setCursorText(`x ${formatNumber(wx)}   y ${formatNumber(wy)}`);
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const point = localPoint(event);

    // Handles take priority over panning and arrow selection.
    const handle = pickHandle(point.x, point.y);
    if (handle) {
      event.preventDefault();
      lastGizmoDownRef.current = performance.now();
      const components: [number, number] = [handle.components[0], handle.components[1]];
      gizmoDragRef.current = {
        pointerId: event.pointerId,
        vectorId: handle.id,
        origin: [handle.origin[0], handle.origin[1]],
        lastComponents: components,
      };
      dragGuideRef.current = { id: handle.id, label: formatVectorLiteral(components) };
      hoverHandleRef.current = handle.id;
      hoverRef.current = null;
      propsRef.current.onGizmoStart(handle.id);
      event.currentTarget.setPointerCapture(event.pointerId);
      event.currentTarget.style.cursor = "grabbing";
      redraw();
      return;
    }

    dragRef.current = {
      pointerId: event.pointerId,
      startX: point.x,
      startY: point.y,
      camX: cameraRef.current.cx,
      camY: cameraRef.current.cy,
      moved: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.style.cursor = "grabbing";
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const point = localPoint(event);
    const gizmo = gizmoDragRef.current;

    if (gizmo && gizmo.pointerId === event.pointerId) {
      const { width, height } = sizeRef.current;
      const camera = cameraRef.current;
      const currentSettings = propsRef.current.settings;
      const worldX = camera.cx + (point.x - width / 2) / camera.scale;
      const worldY = camera.cy - (point.y - height / 2) / camera.scale;
      const tipX = snapToStep(worldX, currentSettings.gizmoStep, currentSettings.gizmoSnap);
      const tipY = snapToStep(worldY, currentSettings.gizmoStep, currentSettings.gizmoSnap);
      const compX = cleanFloat(tipX - gizmo.origin[0]);
      const compY = cleanFloat(tipY - gizmo.origin[1]);
      setCursorText(`tip  x ${formatNumber(tipX)}   y ${formatNumber(tipY)}`);

      const changed =
        Math.abs(compX - gizmo.lastComponents[0]) > 1e-9 ||
        Math.abs(compY - gizmo.lastComponents[1]) > 1e-9;
      if (changed) {
        const components: [number, number] = [compX, compY];
        gizmo.lastComponents = components;
        dragGuideRef.current = { id: gizmo.vectorId, label: formatVectorLiteral(components) };
        propsRef.current.onGizmoChange(gizmo.vectorId, components);
        redraw();
      }
      return;
    }

    updateCursorReadout(point.x, point.y);
    const drag = dragRef.current;
    if (drag && drag.pointerId === event.pointerId) {
      const dx = point.x - drag.startX;
      const dy = point.y - drag.startY;
      if (!drag.moved && Math.hypot(dx, dy) > 4) {
        drag.moved = true;
        hoverRef.current = null;
        hoverHandleRef.current = null;
      }
      if (drag.moved) {
        const camera = cameraRef.current;
        camera.cx = drag.camX - dx / camera.scale;
        camera.cy = drag.camY + dy / camera.scale;
        redraw();
      }
      return;
    }

    const handle = pickHandle(point.x, point.y);
    const hit = handle ? null : hitTest(point.x, point.y);
    const nextHandleHover = handle?.id ?? null;
    const nextHover = hit?.id ?? null;
    if (nextHandleHover !== hoverHandleRef.current || nextHover !== hoverRef.current) {
      hoverHandleRef.current = nextHandleHover;
      hoverRef.current = nextHover;
      redraw();
    }
    if (canvasRef.current) {
      canvasRef.current.style.cursor = handle ? "grab" : hit ? "pointer" : "grab";
    }
  };

  const finishPointer = (event: ReactPointerEvent<HTMLCanvasElement>, cancelled: boolean) => {
    const point = localPoint(event);
    const gizmo = gizmoDragRef.current;
    if (gizmo && gizmo.pointerId === event.pointerId) {
      gizmoDragRef.current = null;
      dragGuideRef.current = null;
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // Pointer capture may already be released by the browser.
      }
      propsRef.current.onGizmoEnd();
      const handle = cancelled ? null : pickHandle(point.x, point.y);
      hoverHandleRef.current = handle?.id ?? null;
      hoverRef.current = handle || cancelled ? null : (hitTest(point.x, point.y)?.id ?? null);
      if (canvasRef.current) {
        canvasRef.current.style.cursor = handle ? "grab" : hoverRef.current ? "pointer" : "grab";
      }
      redraw();
      return;
    }

    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // Pointer capture may already be released by the browser.
    }
    if (!drag.moved && !cancelled) {
      const hit = hitTest(point.x, point.y);
      propsRef.current.onSelect(hit?.id ?? null);
    }
    const hit = hitTest(point.x, point.y);
    if (canvasRef.current) canvasRef.current.style.cursor = hit ? "pointer" : "grab";
  };

  const handlePointerLeave = () => {
    if (dragRef.current || gizmoDragRef.current) return;
    updateCursorReadout(0, null);
    if (hoverRef.current !== null || hoverHandleRef.current !== null) {
      hoverRef.current = null;
      hoverHandleRef.current = null;
      redraw();
    }
  };

  return (
    <div className="plot2d-wrap" ref={wrapRef}>
      <canvas
        ref={canvasRef}
        className="plot2d-canvas"
        role="img"
        aria-label="Interactive 2D vector graph"
        aria-describedby="graph-summary"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(event) => finishPointer(event, false)}
        onPointerCancel={(event) => finishPointer(event, true)}
        onPointerLeave={handlePointerLeave}
        onDoubleClick={() => {
          if (performance.now() - lastGizmoDownRef.current < 450) return;
          fit();
        }}
      />
      <div className="plot-cursor-readout" ref={cursorRef} aria-hidden="true" />
    </div>
  );
});
