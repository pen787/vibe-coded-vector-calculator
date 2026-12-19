import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../lib/templates";
import { evaluateWorkspace } from "../math/engine";
import type { Definition, WorkspaceSettings } from "../types";
import { buildPlotData } from "./plotData";
import {
  buildScene2D,
  fitCamera2D,
  magnitudeColor,
  niceStep,
  scene2DToSvg,
  type Camera2D,
} from "./render2d";

let counter = 0;
function def(lhs: string, expression = "", extra: Partial<Definition> = {}): Definition {
  counter += 1;
  return {
    id: `r${counter}`,
    lhs,
    expression,
    color: "#0b7a63",
    visible: true,
    anchorId: null,
    ...extra,
  };
}

const settings: WorkspaceSettings = { ...DEFAULT_SETTINGS, fieldDensity: 8 };

function sceneFor(defs: Definition[], camera?: Camera2D, view: "2d" | "3d" = "2d") {
  const engine = evaluateWorkspace(defs, settings);
  const plot = buildPlotData(engine, defs, view);
  return buildScene2D({
    width: 800,
    height: 600,
    camera: camera ?? { cx: 2, cy: 1.5, scale: 100 },
    plot,
    settings,
    selectedId: null,
    hoverId: null,
  });
}

function overlapping(a: { x: number; y: number; width: number; height: number }, b: typeof a): boolean {
  return !(
    a.x + a.width <= b.x ||
    b.x + b.width <= a.x ||
    a.y + a.height <= b.y ||
    b.y + b.height <= a.y
  );
}

describe("2D scene", () => {
  it("draws one pill per vector and nudges overlapping labels apart", () => {
    const a = def("a", "(2, 1)");
    const b = def("b", "(1, 2)", { anchorId: a.id, color: "#d45d3b" });
    const c = def("c", "a + b", { color: "#3f5fbf" });
    const scene = sceneFor([a, b, c]);

    expect(scene.pills.map((p) => p.text)).toEqual(["a", "b", "c"]);
    // b and c share a tip; their pills must not sit on top of each other.
    for (let i = 0; i < scene.pills.length; i += 1) {
      for (let j = i + 1; j < scene.pills.length; j += 1) {
        expect(overlapping(scene.pills[i], scene.pills[j])).toBe(false);
      }
    }
    expect(scene.arrows.length).toBeGreaterThanOrEqual(3);
    expect(scene.background).toBe("#fbfaf6");
  });

  it("supports transparent backgrounds for export", () => {
    const vector = def("a", "(1, 1)");
    const scene = buildScene2D({
      width: 800,
      height: 600,
      camera: { cx: 0, cy: 0, scale: 100 },
      plot: buildPlotData(evaluateWorkspace([vector], settings), [vector], "2d"),
      settings,
      background: null,
    });
    expect(scene.background).toBeNull();
    expect(scene.arrows.length).toBeGreaterThan(0);
  });

  it("samples vector fields and adds a magnitude legend", () => {
    const field = def("F(x, y)", "(-y, x)", { color: "#0b7a63" });
    const scene = sceneFor([field]);
    const fieldArrows = scene.arrows.filter((arrow) => arrow.lineWidth < 2);
    expect(fieldArrows.length).toBeGreaterThan(20);
    expect(scene.legend).toBeDefined();
    expect(scene.legend?.title).toContain("|F|");
    expect(scene.lines.length).toBeGreaterThan(10);
    expect(scene.labels.some((label) => label.text === "x")).toBe(true);
  });

  it("draws component guides only when enabled", () => {
    const vector = def("a", "(2, 1)");
    const without = sceneFor([vector]);
    const plots = buildPlotData(evaluateWorkspace([vector], settings), [vector], "2d");
    const withGuides = buildScene2D({
      width: 800,
      height: 600,
      camera: { cx: 1, cy: 0.5, scale: 100 },
      plot: plots,
      settings: { ...settings, showComponents: true },
    });
    const dashed = (scene: typeof withGuides) => scene.lines.filter((line) => line.dash).length;
    expect(dashed(without)).toBe(0);
    expect(dashed(withGuides)).toBe(2);
  });

  it("draws interactive handles only for editable vectors and when requested", () => {
    const a = def("a", "(2, 1)");
    const b = def("b", "(1, 2)", { anchorId: a.id, color: "#d45d3b" });
    const c = def("c", "a + b");
    const defs = [a, b, c];
    const plot = buildPlotData(evaluateWorkspace(defs, settings), defs, "2d");
    const base = {
      width: 800,
      height: 600,
      camera: { cx: 2, cy: 1.5, scale: 100 } as Camera2D,
      plot,
      settings: { ...settings, showComponents: false },
    };

    const plain = buildScene2D(base);
    expect(plain.handles).toHaveLength(0);

    const withHandles = buildScene2D({
      ...base,
      selectedId: b.id,
      hoverHandleId: undefined,
      dragHandle: { id: a.id, label: "(3, 2)" },
      showHandles: true,
    });
    // c is derived, so only a and b get handles; b (selected) is drawn last.
    expect(withHandles.handles.map((h) => h.color)).toEqual(["#0b7a63", "#d45d3b"]);
    expect(withHandles.handles[1]).toMatchObject({ selected: true, hovered: false, dragging: false });
    expect(withHandles.handles[0]).toMatchObject({ selected: false, dragging: true });
    // Dragging adds dashed guide lines and a tuple pill.
    expect(withHandles.lines.filter((line) => line.dash).length).toBeGreaterThanOrEqual(2);
    expect(withHandles.pills.some((pill) => pill.text === "(3, 2)" && pill.fill === "#0b7a63")).toBe(true);
  });

  it("serializes to SVG at an arbitrary output size", () => {
    const a = def("a", "(2, 1)");
    const b = def("b", "(1, 2)", { anchorId: a.id });
    const c = def("c", "a + b");
    const scene = sceneFor([a, b, c]);
    const svg = scene2DToSvg(scene, { width: 1600, height: 1000 });
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain('width="1600"');
    expect(svg).toContain('height="1000"');
    expect(svg).toContain('viewBox="0 0 800 600"');
    expect(svg).toContain(">a</text>");
    expect(svg).toContain(">b</text>");
    expect(svg).not.toContain("<script");
  });
});

describe("camera and color helpers", () => {
  it("chooses readable 1/2/5 grid steps", () => {
    expect(niceStep(100)).toBe(1);
    expect(niceStep(40)).toBe(2);
    expect(niceStep(20)).toBe(5);
    expect(niceStep(0.02)).toBe(5000);
  });

  it("reserves a top inset so labels stay clear of the toolbar", () => {
    const bounds = { min: [-2, -2, 0] as [number, number, number], max: [2, 2, 0] as [number, number, number] };
    const plain = fitCamera2D(bounds, 800, 600, 48, 0);
    const inset = fitCamera2D(bounds, 800, 600, 48, 30);
    // Extra top room makes content slightly smaller and moves it down on screen.
    expect(inset.scale).toBeLessThan(plain.scale);
    expect(inset.cy).toBeGreaterThan(plain.cy);
  });

  it("interpolates the magnitude palette", () => {
    expect(magnitudeColor(0)).toBe("rgb(124, 196, 177)");
    expect(magnitudeColor(1)).toBe("rgb(7, 81, 74)");
    expect(magnitudeColor(2)).toBe("rgb(7, 81, 74)");
  });
});
