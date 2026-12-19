import { parseLhs, RESERVED_NAMES } from "../math/engine";
import type {
  Definition,
  TemplateKind,
  ViewMode,
  WorkspaceDoc,
  WorkspaceSettings,
} from "../types";
import { VECTOR_COLORS, makeId, nextColor } from "./ids";

export const DEFAULT_SETTINGS: WorkspaceSettings = {
  angleUnit: "deg",
  showComponents: false,
  gizmoEnabled: true,
  gizmoSnap: true,
  gizmoStep: 0.5,
  fieldDensity: 12,
  fieldRange: 4,
  fieldNormalize: false,
  fieldColorByMagnitude: true,
  fieldSlice3D: "xy",
};

function makeDef(
  lhs: string,
  expression: string,
  colorIndex: number,
  extra: Partial<Definition> = {},
): Definition {
  return {
    id: makeId("def"),
    lhs,
    expression,
    color: VECTOR_COLORS[colorIndex % VECTOR_COLORS.length],
    visible: true,
    anchorId: null,
    ...extra,
  };
}

function makeParam(name: string, value: number, min: number, max: number, step: number): Definition {
  return {
    id: makeId("def"),
    lhs: name,
    expression: String(value),
    color: "#69766f",
    visible: true,
    anchorId: null,
    param: { value, min, max, step },
  };
}

export function createTemplate(kind: TemplateKind, viewForBlank: ViewMode = "2d"): WorkspaceDoc {
  const now = Date.now();
  const base = {
    schemaVersion: 1 as const,
    id: makeId("ws"),
    createdAt: now,
    updatedAt: now,
    settings: { ...DEFAULT_SETTINGS },
  };

  if (kind === "2d") {
    const a = makeDef("a", "(3, 1)", 0);
    const b = makeDef("b", "(1, 2)", 1, { anchorId: a.id });
    const c = makeDef("c", "a + b", 2);
    const p = makeDef("p", "proj(b, a)", 3);
    const theta = makeDef("theta", "angle(a, b)", 4);
    const d = makeDef("d", "dot(a, b)", 5);
    return {
      ...base,
      name: "2D playground",
      view: "2d",
      definitions: [a, b, c, p, theta, d],
    };
  }

  if (kind === "3d") {
    const a = makeDef("a", "(2, 1, 1)", 0);
    const b = makeDef("b", "(-1, 2, 0)", 1, { anchorId: a.id });
    const c = makeDef("c", "a + b", 2);
    const n = makeDef("n", "cross(a, b)", 3);
    const theta = makeDef("theta", "angle(a, b)", 4);
    return {
      ...base,
      name: "3D mechanics",
      view: "3d",
      definitions: [a, b, c, n, theta],
    };
  }

  if (kind === "field") {
    const w = makeParam("w", 1, -2, 2, 0.1);
    const field = makeDef("F(x, y)", "(-w * y, w * x)", 0);
    const v = makeDef("v", "(2, 1)", 1);
    const speed = makeDef("speed", "norm(v)", 4);
    return {
      ...base,
      name: "Vortex field",
      view: "2d",
      definitions: [w, field, v, speed],
      settings: { ...base.settings, fieldDensity: 13, fieldRange: 4 },
    };
  }

  if (kind === "transform") {
    const theta = makeParam("theta", 30, 0, 360, 5);
    const m = makeDef("M", "rotation(theta)", 3);
    const v = makeDef("v", "(2, 1)", 0);
    const w = makeDef("w", "M * v", 1);
    return {
      ...base,
      name: "Transform lab",
      view: "2d",
      definitions: [theta, m, v, w],
    };
  }

  // A friendly starter rather than an intimidating empty canvas.
  const starter = makeDef("a", viewForBlank === "3d" ? "(2, 1, 1)" : "(2, 1)", 0);
  return {
    ...base,
    name: "Untitled workspace",
    view: viewForBlank,
    definitions: [starter],
    settings: { ...base.settings, angleUnit: "deg" },
  };
}

/** Deep-copies a workspace with fresh ids while preserving anchor relationships. */
export function duplicateWorkspace(ws: WorkspaceDoc): WorkspaceDoc {
  const now = Date.now();
  const idMap = new Map<string, string>();
  for (const def of ws.definitions) idMap.set(def.id, makeId("def"));
  return {
    ...ws,
    id: makeId("ws"),
    name: `${ws.name} copy`,
    createdAt: now,
    updatedAt: now,
    settings: { ...ws.settings },
    definitions: ws.definitions.map((def) => ({
      ...def,
      id: idMap.get(def.id) as string,
      anchorId: def.anchorId ? (idMap.get(def.anchorId) ?? null) : null,
      param: def.param ? { ...def.param } : undefined,
    })),
  };
}

function usedNames(definitions: Definition[]): Set<string> {
  const used = new Set<string>();
  for (const def of definitions) {
    const info = parseLhs(def.lhs);
    if (info.ok) used.add(info.name);
  }
  return used;
}

const VECTOR_LETTERS = "abcdefghijklmnopqrstuvwxyz".split("");
const PARAM_LETTERS = ["t", "s", "k", "m", "n", "p", "q", "r", "u", "w"];
const FIELD_LETTERS = ["F", "G", "H", "P", "Q", "R", "S", "T", "U", "V", "W"];
const MATRIX_LETTERS = ["M", "N", "A", "B", "C", "D", "E", "J", "K", "L"];

function firstFree(candidates: string[], used: Set<string>): string {
  for (const name of candidates) {
    if (!used.has(name) && !RESERVED_NAMES.has(name)) return name;
  }
  const base = candidates[candidates.length - 1];
  for (let i = 2; i < 1000; i += 1) {
    if (!used.has(`${base}${i}`) && !RESERVED_NAMES.has(`${base}${i}`)) return `${base}${i}`;
  }
  return makeId("n");
}

export function nextDefinitionName(definitions: Definition[], kind: "vector" | "param" | "field" | "matrix"): string {
  const used = usedNames(definitions);
  if (kind === "field") return firstFree(FIELD_LETTERS, used);
  if (kind === "matrix") return firstFree(MATRIX_LETTERS, used);
  if (kind === "param") return firstFree(PARAM_LETTERS, used);
  return firstFree(VECTOR_LETTERS, used);
}

const VECTOR_PRESETS_2D = ["(2, 1)", "(-1, 3)", "(3, -2)", "(1, -2)", "(4, 2)", "(-2, -1)"];
const VECTOR_PRESETS_3D = ["(2, 1, 1)", "(-1, 2, 0)", "(1, -2, 2)", "(0, 1, 3)", "(-2, -1, 1)", "(3, 0, -2)"];

export function nextVectorExpression(definitions: Definition[], view: ViewMode): string {
  const vectors = definitions.filter((def) => {
    const info = parseLhs(def.lhs);
    return info.ok && !info.args && !def.param;
  });
  const presets = view === "3d" ? VECTOR_PRESETS_3D : VECTOR_PRESETS_2D;
  return presets[vectors.length % presets.length];
}

export function makeVectorDefinition(definitions: Definition[], view: ViewMode, id = makeId("def")): Definition {
  const name = nextDefinitionName(definitions, "vector");
  return {
    id,
    lhs: name,
    expression: nextVectorExpression(definitions, view),
    color: nextColor(definitions.filter((def) => !def.param).map((def) => def.color)),
    visible: true,
    anchorId: null,
  };
}

export function makeParamDefinition(definitions: Definition[], id = makeId("def")): Definition {
  return {
    id,
    lhs: nextDefinitionName(definitions, "param"),
    expression: "1",
    color: "#69766f",
    visible: true,
    anchorId: null,
    param: { value: 1, min: -5, max: 5, step: 0.1 },
  };
}

export function makeFieldDefinition(definitions: Definition[], view: ViewMode, id = makeId("def")): Definition {
  const name = nextDefinitionName(definitions, "field");
  return {
    id,
    lhs: view === "3d" ? `${name}(x, y, z)` : `${name}(x, y)`,
    expression: view === "3d" ? "(-y, x, 0)" : "(-y, x)",
    color: nextColor(definitions.map((def) => def.color)),
    visible: true,
    anchorId: null,
  };
}

export function makeMatrixDefinition(definitions: Definition[], view: ViewMode, id = makeId("def")): Definition {
  const name = nextDefinitionName(definitions, "matrix");
  return {
    id,
    lhs: name,
    expression:
      view === "3d"
        ? "[[1, 0, 0], [0, 1, 0], [0, 0, 1]]"
        : "[[1, 0], [0, 1]]",
    color: nextColor(definitions.map((def) => def.color)),
    visible: true,
    anchorId: null,
  };
}
