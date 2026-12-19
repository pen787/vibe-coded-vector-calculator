import { z } from "zod";
import type { WorkspaceDoc } from "../types";
import { DEFAULT_SETTINGS } from "./templates";

const ParamConfigSchema = z.object({
  value: z.number().finite(),
  min: z.number().finite(),
  max: z.number().finite(),
  step: z.number().finite().positive(),
});

const DefinitionSchema = z.object({
  id: z.string().min(1),
  lhs: z.string(),
  expression: z.string(),
  color: z.string(),
  visible: z.boolean(),
  anchorId: z.string().nullable(),
  param: ParamConfigSchema.optional(),
});

const SettingsSchema = z.object({
  angleUnit: z.enum(["rad", "deg"]),
  showComponents: z.boolean(),
  gizmoEnabled: z.boolean(),
  gizmoSnap: z.boolean(),
  gizmoStep: z.number().finite().min(0.001).max(1000),
  fieldDensity: z.number().int().min(4).max(24),
  fieldRange: z.number().min(1).max(30),
  fieldNormalize: z.boolean(),
  fieldColorByMagnitude: z.boolean(),
  fieldSlice3D: z.enum(["xy", "xz", "yz", "volume"]),
});

const WorkspaceSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  name: z.string(),
  createdAt: z.number().finite(),
  updatedAt: z.number().finite(),
  view: z.enum(["2d", "3d"]),
  definitions: z.array(DefinitionSchema),
  settings: SettingsSchema,
});

/**
 * Validates untrusted workspace data (imported JSON or older IndexedDB rows)
 * and fills in settings that were added after the first schema version.
 */
export function parseWorkspace(raw: unknown): WorkspaceDoc {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("That file doesn't look like a Resultant workspace.");
  }
  const input = raw as Record<string, unknown>;
  const candidate = {
    schemaVersion: 1,
    id: input.id,
    name: typeof input.name === "string" ? input.name : "Imported workspace",
    createdAt: typeof input.createdAt === "number" ? input.createdAt : Date.now(),
    updatedAt: typeof input.updatedAt === "number" ? input.updatedAt : Date.now(),
    view: input.view === "3d" ? "3d" : "2d",
    definitions: input.definitions,
    settings: {
      ...DEFAULT_SETTINGS,
      ...(input.settings && typeof input.settings === "object" ? input.settings : {}),
    },
  };
  let parsed: WorkspaceDoc;
  try {
    parsed = WorkspaceSchema.parse(candidate) as WorkspaceDoc;
  } catch (error) {
    if (error instanceof z.ZodError) {
      throw new Error("That file isn't a valid Resultant workspace. Some required fields are missing or invalid.");
    }
    throw error;
  }

  const ids = new Set<string>();
  for (const def of parsed.definitions) {
    if (ids.has(def.id)) {
      throw new Error("That workspace file contains duplicate row identifiers, so it can't be imported safely.");
    }
    ids.add(def.id);
  }

  // Repair soft inconsistencies rather than rejecting an otherwise usable file.
  for (const def of parsed.definitions) {
    if (def.anchorId && !ids.has(def.anchorId)) def.anchorId = null;
    if (def.param) {
      let { min, max, step, value } = def.param;
      if (min > max) [min, max] = [max, min];
      if (min === max) max = min + step;
      value = Math.min(max, Math.max(min, value));
      def.param = { min, max, step, value };
    }
  }
  return parsed;
}

export function parseWorkspaceJson(text: string): WorkspaceDoc {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("That file isn't valid JSON.");
  }
  return parseWorkspace(parsed);
}

export function serializeWorkspace(ws: WorkspaceDoc): string {
  return JSON.stringify(ws, null, 2);
}
