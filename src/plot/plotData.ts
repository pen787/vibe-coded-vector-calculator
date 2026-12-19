import { parseLiteralVector } from "../lib/gizmo";
import type { EngineResult, FieldSampler } from "../math/engine";
import type { Definition, ViewMode } from "../types";

export type Vec3 = [number, number, number];

export interface PlotVector {
  id: string;
  name: string;
  color: string;
  /** Original vector dimension: 2D vectors are embedded on z = 0 in 3D view. */
  dim: 2 | 3;
  components: Vec3;
  origin: Vec3;
  tip: Vec3;
  anchorId: string | null;
  /** True when the row is a plain numeric tuple and can be dragged directly. */
  editable: boolean;
}

export interface PlotField {
  id: string;
  name: string;
  color: string;
  domainDim: 2 | 3;
  outputDim: 2 | 3;
  sampler: FieldSampler;
}

export interface PlotData {
  view: ViewMode;
  vectors: PlotVector[];
  fields: PlotField[];
  hidden3DCount: number;
  hasAnyPlottable: boolean;
}

export interface PlotBounds {
  min: Vec3;
  max: Vec3;
}

function asTriple(values: number[], dim: 2 | 3): Vec3 | null {
  if (dim === 3) {
    if (values.length !== 3 || values.some((v) => !Number.isFinite(v))) return null;
    return [values[0], values[1], values[2]];
  }
  if (values.length !== 2 || values.some((v) => !Number.isFinite(v))) return null;
  return [values[0], values[1], 0];
}

export function buildPlotData(
  engine: EngineResult,
  definitions: Definition[],
  view: ViewMode,
): PlotData {
  const rawVectors = new Map<string, PlotVector>();
  const fields: PlotField[] = [];
  let hidden3DCount = 0;
  let hasAnyPlottable = false;

  for (const def of definitions) {
    const result = engine.results[def.id];
    if (!result || result.status !== "ok") continue;
    if (!def.visible) continue;

    if (result.kind === "vector" && result.dim) {
      if (view === "2d" && result.dim === 3) {
        hidden3DCount += 1;
        hasAnyPlottable = true;
        continue;
      }
      const numeric = Array.isArray(result.numeric) ? (result.numeric as number[]) : [];
      const triple = asTriple(numeric, result.dim);
      if (!triple) continue;
      const literal = parseLiteralVector(def.expression);
      rawVectors.set(def.id, {
        id: def.id,
        name: result.name,
        color: def.color,
        dim: result.dim,
        components: triple,
        origin: [0, 0, 0],
        tip: triple,
        anchorId: def.anchorId,
        editable: literal !== null && literal.length === result.dim,
      });
      hasAnyPlottable = true;
    } else if (result.kind === "field" && result.sample) {
      if (view === "2d" && result.sample.domainDim === 3) {
        hidden3DCount += 1;
        hasAnyPlottable = true;
        continue;
      }
      fields.push({
        id: def.id,
        name: result.name,
        color: def.color,
        domainDim: result.sample.domainDim,
        outputDim: result.sample.outputDim,
        sampler: result.sample,
      });
      hasAnyPlottable = true;
    }
  }

  // Resolve tip-to-tail origins. Cycles (which can only arrive via imported
  // data or an interrupted edit) fall back to the origin safely.
  const resolved = new Map<string, PlotVector>();
  const resolving = new Set<string>();

  const anchorChainLoops = (id: string): boolean => {
    const seen = new Set<string>([id]);
    let cursor = rawVectors.get(id)?.anchorId ?? null;
    while (cursor) {
      if (seen.has(cursor)) return true;
      seen.add(cursor);
      cursor = rawVectors.get(cursor)?.anchorId ?? null;
    }
    return false;
  };

  const resolve = (id: string): PlotVector | null => {
    const existing = resolved.get(id);
    if (existing) return existing;
    const vector = rawVectors.get(id);
    if (!vector || resolving.has(id)) return null;
    resolving.add(id);
    let origin: Vec3 = [0, 0, 0];
    if (
      vector.anchorId &&
      rawVectors.has(vector.anchorId) &&
      !anchorChainLoops(id)
    ) {
      const anchorVector = resolve(vector.anchorId);
      if (anchorVector) origin = anchorVector.tip;
    }
    resolving.delete(id);
    const result: PlotVector = {
      ...vector,
      origin,
      tip: [origin[0] + vector.components[0], origin[1] + vector.components[1], origin[2] + vector.components[2]],
    };
    resolved.set(id, result);
    return result;
  };

  const vectors: PlotVector[] = [];
  for (const id of rawVectors.keys()) {
    const vector = resolve(id);
    if (vector) vectors.push(vector);
  }

  // Keep the declaration order from the calculation sheet.
  const order = new Map(definitions.map((def, index) => [def.id, index]));
  vectors.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  fields.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));

  return { view, vectors, fields, hidden3DCount, hasAnyPlottable };
}

/** Returns the vector ids that `defId` can safely anchor behind. */
export function anchorOptions(
  definitions: Definition[],
  engine: EngineResult,
  defId: string,
  view: ViewMode,
): Array<{ id: string; name: string }> {
  const source = engine.results[defId];
  if (!source || source.status !== "ok" || source.kind !== "vector" || !source.dim) return [];
  const dim = source.dim;
  if (view === "2d" && dim === 3) return [];

  const byId = new Map(definitions.map((def) => [def.id, def]));
  const options: Array<{ id: string; name: string }> = [];
  for (const candidate of definitions) {
    if (candidate.id === defId || !candidate.visible) continue;
    const result = engine.results[candidate.id];
    if (!result || result.status !== "ok" || result.kind !== "vector" || result.dim !== dim) continue;
    // Adding this anchor must not create a loop in the anchor chain.
    let cursor: Definition | undefined = candidate;
    let safe = true;
    const seen = new Set<string>([candidate.id]);
    while (cursor?.anchorId) {
      if (cursor.anchorId === defId) {
        safe = false;
        break;
      }
      if (seen.has(cursor.anchorId)) {
        safe = false;
        break;
      }
      seen.add(cursor.anchorId);
      cursor = byId.get(cursor.anchorId);
    }
    if (safe) options.push({ id: candidate.id, name: result.name });
  }
  return options;
}

export function getPlotBounds(plot: PlotData, fieldRange: number): PlotBounds {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  let any = false;

  const add = (point: Vec3) => {
    any = true;
    for (let i = 0; i < 3; i += 1) {
      min[i] = Math.min(min[i], point[i]);
      max[i] = Math.max(max[i], point[i]);
    }
  };

  add([0, 0, 0]);
  for (const vector of plot.vectors) {
    add(vector.origin);
    add(vector.tip);
  }

  for (const field of plot.fields) {
    const r = fieldRange;
    if (field.domainDim === 2) {
      add([-r, -r, 0]);
      add([r, r, 0]);
    } else if (plot.view === "3d") {
      add([-r, -r, -r]);
      add([r, r, r]);
    }
  }

  if (!any) {
    min.splice(0, 3, -3, -3, -3);
    max.splice(0, 3, 3, 3, 3);
  }
  return { min, max };
}
