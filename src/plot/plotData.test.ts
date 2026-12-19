import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../lib/templates";
import { evaluateWorkspace } from "../math/engine";
import type { Definition, WorkspaceSettings } from "../types";
import { anchorOptions, buildPlotData, getPlotBounds } from "./plotData";

const settings: WorkspaceSettings = { ...DEFAULT_SETTINGS };

let counter = 0;
function def(lhs: string, expression = "", extra: Partial<Definition> = {}): Definition {
  counter += 1;
  return {
    id: `p${counter}`,
    lhs,
    expression,
    color: "#0b7a63",
    visible: true,
    anchorId: null,
    ...extra,
  };
}

function plot(defs: Definition[], view: "2d" | "3d" = "2d", overrides: Partial<WorkspaceSettings> = {}) {
  const engine = evaluateWorkspace(defs, { ...settings, ...overrides });
  return { engine, plot: buildPlotData(engine, defs, view) };
}

describe("buildPlotData", () => {
  it("resolves tail-to-tail anchors and embeds 2D vectors in 3D", () => {
    const a = def("a", "(2, 1)");
    const b = def("b", "(0, 1)", { anchorId: a.id });
    const flat = def("d", "(1, 1)");
    const spatial = def("c", "(1, 2, 3)");
    const defs = [a, b, flat, spatial];

    const two = plot(defs, "2d").plot;
    expect(two.vectors.map((v) => v.name)).toEqual(["a", "b", "d"]);
    expect(two.hidden3DCount).toBe(1);
    expect(two.vectors.find((v) => v.id === b.id)?.origin).toEqual([2, 1, 0]);
    expect(two.vectors.find((v) => v.id === b.id)?.tip).toEqual([2, 2, 0]);
    expect(two.vectors.find((v) => v.id === flat.id)?.components).toEqual([1, 1, 0]);

    const three = plot(defs, "3d").plot;
    expect(three.hidden3DCount).toBe(0);
    expect(three.vectors.map((v) => v.name)).toEqual(["a", "b", "d", "c"]);
    expect(three.vectors.find((v) => v.id === flat.id)?.tip).toEqual([1, 1, 0]);
    expect(three.vectors.find((v) => v.id === spatial.id)?.tip).toEqual([1, 2, 3]);
  });

  it("hides invisible rows and 3D fields in the 2D view", () => {
    const hidden = def("h", "(1, 0)", { visible: false });
    const field3d = def("F(x, y, z)", "(-y, x, 0)");
    const field2d = def("G(x, y)", "(-y, x)");
    const defs = [hidden, field3d, field2d];

    const two = plot(defs, "2d").plot;
    expect(two.vectors).toHaveLength(0);
    expect(two.fields.map((f) => f.name)).toEqual(["G"]);
    expect(two.hidden3DCount).toBe(1);

    const three = plot(defs, "3d").plot;
    expect(three.fields.map((f) => f.name)).toEqual(["F", "G"]);
    expect(three.hidden3DCount).toBe(0);
  });

  it("falls back to the origin for cyclic or missing anchors", () => {
    const a = def("a", "(1, 0)");
    const b = def("b", "(0, 1)");
    a.anchorId = b.id;
    b.anchorId = a.id;
    const missing = def("m", "(1, 1)", { anchorId: "does-not-exist" });
    const chain = def("c", "(2, 0)", { anchorId: a.id });
    const plotData = plot([a, b, missing, chain], "2d").plot;

    const byName = new Map(plotData.vectors.map((v) => [v.name, v]));
    // Members of a cyclic anchor chain, and rows anchored into that chain,
    // all fall back to the origin instead of chasing the loop.
    expect(byName.get("a")?.origin).toEqual([0, 0, 0]);
    expect(byName.get("b")?.origin).toEqual([0, 0, 0]);
    expect(byName.get("m")?.origin).toEqual([0, 0, 0]);
    expect(byName.get("c")?.origin).toEqual([0, 0, 0]);
  });

  it("marks only plain tuple vectors as directly editable", () => {
    const a = def("a", "(2, 1)");
    const b = def("b", "(1, 2)", { anchorId: a.id });
    const c = def("c", "a + b");
    const m = def("M", "[[1, 0], [0, 1]]");
    const w = def("w", "M * a");
    const three = def("u", "(1, 2, 3)");
    const plotData = plot([a, b, c, m, w, three], "3d").plot;
    const editable = Object.fromEntries(plotData.vectors.map((v) => [v.name, v.editable]));
    expect(editable).toEqual({ a: true, b: true, c: false, w: false, u: true });
    // Matrices and scalars are not part of the plotted vector list.
    expect(plotData.vectors.map((v) => v.name).sort()).toEqual(["a", "b", "c", "u", "w"]);
  });

  it("skips invalid rows without affecting valid ones", () => {
    const good = def("a", "(2, 1)");
    const bad = def("b", "a + (1, 2, 3)");
    const defs = [good, bad];
    const plotData = plot(defs, "2d").plot;
    expect(plotData.vectors.map((v) => v.name)).toEqual(["a"]);
    expect(plotData.hasAnyPlottable).toBe(true);
  });
});

describe("anchorOptions", () => {
  it("excludes self, hidden rows, other dimensions and cycles", () => {
    const a = def("a", "(1, 0)");
    const b = def("b", "(0, 1)", { anchorId: a.id });
    const c = def("c", "(1, 1)");
    const hidden = def("h", "(2, 2)", { visible: false });
    const spatial = def("s", "(1, 2, 3)");
    const defs = [a, b, c, hidden, spatial];
    const engine = evaluateWorkspace(defs, settings);

    const optionsForA = anchorOptions(defs, engine, a.id, "2d").map((o) => o.name);
    // b is already anchored after a; anchoring a after b would create a loop.
    expect(optionsForA).toEqual(["c"]);

    const optionsForC = anchorOptions(defs, engine, c.id, "2d").map((o) => o.name);
    expect(optionsForC.sort()).toEqual(["a", "b"]);

    const optionsForSpatial = anchorOptions(defs, engine, spatial.id, "2d");
    expect(optionsForSpatial).toHaveLength(0);

    const threeOptions = anchorOptions(defs, engine, spatial.id, "3d").map((o) => o.name);
    expect(threeOptions).toEqual([]);
  });
});

describe("getPlotBounds", () => {
  it("covers vector tips, origins and field domains", () => {
    const a = def("a", "(2, 1)");
    const b = def("b", "(1, 2)", { anchorId: a.id });
    const two = plot([a, b], "2d").plot;
    const bounds = getPlotBounds(two, 4);
    expect(bounds.min[0]).toBe(0);
    expect(bounds.max[0]).toBe(3);
    expect(bounds.min[1]).toBe(0);
    expect(bounds.max[1]).toBe(3);

    const field = def("F(x, y)", "(-y, x)");
    const withField = plot([field], "2d", { fieldRange: 3 }).plot;
    const fieldBounds = getPlotBounds(withField, 3);
    expect(fieldBounds.min.slice(0, 2)).toEqual([-3, -3]);
    expect(fieldBounds.max.slice(0, 2)).toEqual([3, 3]);
  });
});
