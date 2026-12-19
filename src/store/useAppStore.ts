import { create } from "zustand";
import { loadStoredWorkspaces, saveStoredWorkspaces } from "../lib/db";
import { makeId } from "../lib/ids";
import {
  createTemplate,
  duplicateWorkspace,
  makeFieldDefinition,
  makeMatrixDefinition,
  makeParamDefinition,
  makeVectorDefinition,
} from "../lib/templates";
import { parseLhs, RESERVED_NAMES } from "../math/engine";
import type {
  Definition,
  ParamConfig,
  TemplateKind,
  ViewMode,
  WorkspaceDoc,
  WorkspaceSettings,
} from "../types";

export type SaveState = "idle" | "saving" | "saved" | "error";
export type NewDefinitionKind = "vector" | "param" | "field" | "matrix";

interface CommitOptions {
  history?: boolean;
  /** Consecutive edits with the same key within a short window share one undo step. */
  coalesce?: string;
}

interface AppState {
  workspaces: WorkspaceDoc[];
  currentId: string;
  ready: boolean;
  saveState: SaveState;
  selectedId: string | null;
  sidebarOpen: boolean;
  past: WorkspaceDoc[];
  future: WorkspaceDoc[];
  lastCommit: { key: string; time: number } | null;
  /** One active pointer drag keeps its live edits in a single undo step. */
  gizmoDrag: { key: string; pushed: boolean } | null;

  init: () => Promise<void>;
  setSaveState: (state: SaveState) => void;
  setSidebarOpen: (open: boolean) => void;
  select: (id: string | null) => void;
  beginGizmoDrag: (key: string) => void;
  endGizmoDrag: () => void;

  commit: (mutator: (ws: WorkspaceDoc) => WorkspaceDoc, options?: CommitOptions) => void;
  undo: () => void;
  redo: () => void;

  switchWorkspace: (id: string) => void;
  createWorkspace: (kind: TemplateKind) => string;
  duplicateCurrent: () => void;
  deleteWorkspace: (id: string) => void;
  renameWorkspace: (name: string) => void;
  importWorkspace: (ws: WorkspaceDoc) => string;

  setView: (view: ViewMode) => void;
  updateSettings: (patch: Partial<WorkspaceSettings>, coalesce?: string) => void;

  addDefinition: (kind: NewDefinitionKind) => string;
  updateDefinition: (id: string, patch: Partial<Definition>, coalesce?: string) => void;
  updateParam: (id: string, patch: Partial<ParamConfig>, coalesce?: string) => void;
  removeDefinition: (id: string) => void;
  renameDefinition: (id: string, newLhs: string) => void;
}

const HISTORY_LIMIT = 60;
const COALESCE_WINDOW_MS = 900;
const LAST_WORKSPACE_KEY = "resultant:last-workspace";

let initStarted = false;

function rememberCurrentWorkspace(id: string): void {
  try {
    window.localStorage.setItem(LAST_WORKSPACE_KEY, id);
  } catch {
    // Local storage can be unavailable in private modes; IndexedDB still works.
  }
}

function readRememberedWorkspace(): string | null {
  try {
    return window.localStorage.getItem(LAST_WORKSPACE_KEY);
  } catch {
    return null;
  }
}

function currentOf(state: AppState): WorkspaceDoc | undefined {
  return state.workspaces.find((ws) => ws.id === state.currentId);
}

function uniqueWorkspaceName(base: string, workspaces: WorkspaceDoc[], ignoreId?: string): string {
  const trimmed = base.trim() || "Untitled workspace";
  const taken = new Set(workspaces.filter((ws) => ws.id !== ignoreId).map((ws) => ws.name));
  if (!taken.has(trimmed)) return trimmed;
  let index = 2;
  while (taken.has(`${trimmed} ${index}`)) index += 1;
  return `${trimmed} ${index}`;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Rewrites plain-name references when a definition is renamed. Field
 * definitions that bind the same name as a coordinate are left untouched,
 * because there the coordinate shadows the outer name.
 */
function renameReferences(defs: Definition[], id: string, oldLhs: string, newLhs: string): Definition[] {
  const oldInfo = parseLhs(oldLhs);
  const newInfo = parseLhs(newLhs);
  if (
    !oldInfo.ok ||
    !newInfo.ok ||
    oldInfo.args ||
    newInfo.args ||
    oldInfo.name === newInfo.name
  ) {
    return defs;
  }
  if (RESERVED_NAMES.has(newInfo.name)) return defs;

  const taken = defs.some((other) => {
    if (other.id === id) return false;
    const info = parseLhs(other.lhs);
    return info.ok && info.name === newInfo.name;
  });
  if (taken) return defs;

  const pattern = new RegExp(`\\b${escapeRegExp(oldInfo.name)}\\b`, "g");
  const newName = newInfo.name;
  return defs.map((other) => {
    if (other.id === id) return other;
    const info = parseLhs(other.lhs);
    if (info.ok && info.args?.includes(oldInfo.name)) return other;
    const next = other.expression.replace(pattern, newName);
    return next === other.expression ? other : { ...other, expression: next };
  });
}

export const useAppStore = create<AppState>((set, get) => ({
  workspaces: [],
  currentId: "",
  ready: false,
  saveState: "idle",
  selectedId: null,
  // On narrow viewports the sidebar is a drawer and starts closed.
  sidebarOpen: typeof window === "undefined" ? true : window.innerWidth > 1120,
  past: [],
  future: [],
  lastCommit: null,
  gizmoDrag: null,

  async init() {
    if (initStarted) return;
    initStarted = true;

    let stored: WorkspaceDoc[] = [];
    let loadFailed = false;
    try {
      stored = await loadStoredWorkspaces();
    } catch {
      loadFailed = true;
    }

    let workspaces = stored;
    let seeded = false;
    if (workspaces.length === 0) {
      workspaces = [
        createTemplate("2d"),
        createTemplate("3d"),
        createTemplate("field"),
        createTemplate("transform"),
      ];
      // Distinct creation times keep the starter order stable across reloads.
      const base = Date.now();
      workspaces.forEach((workspace, index) => {
        workspace.createdAt = base + index;
        workspace.updatedAt = base + index;
      });
      seeded = true;
    }

    const remembered = readRememberedWorkspace();
    const current = workspaces.find((workspace) => workspace.id === remembered) ?? workspaces[0];
    rememberCurrentWorkspace(current.id);

    set({
      workspaces,
      currentId: current.id,
      ready: true,
      saveState: seeded || loadFailed ? "idle" : "saved",
      selectedId: null,
      past: [],
      future: [],
      lastCommit: null,
      gizmoDrag: null,
    });

    if (seeded) {
      try {
        await saveStoredWorkspaces(workspaces);
        set({ saveState: "saved" });
      } catch {
        set({ saveState: "error" });
      }
    }
  },

  setSaveState(state) {
    set({ saveState: state });
  },

  setSidebarOpen(open) {
    set({ sidebarOpen: open });
  },

  select(id) {
    if (get().selectedId !== id) set({ selectedId: id });
  },

  beginGizmoDrag(key) {
    set({ gizmoDrag: { key, pushed: false }, lastCommit: null });
  },

  endGizmoDrag() {
    if (get().gizmoDrag) set({ gizmoDrag: null, lastCommit: null });
  },

  commit(mutator, options) {
    const state = get();
    const current = currentOf(state);
    if (!current) return;
    const history = options?.history ?? true;
    const coalesce = options?.coalesce;
    const now = Date.now();
    const activeDrag =
      history && coalesce && state.gizmoDrag?.key === coalesce ? state.gizmoDrag : null;

    let past = state.past;
    let future = state.future;
    let shouldPushHistory = history;
    let nextGizmoDrag = state.gizmoDrag;

    if (activeDrag) {
      // The first live edit of a drag pushes one snapshot; the rest are free.
      if (!activeDrag.pushed) {
        shouldPushHistory = true;
        nextGizmoDrag = { ...activeDrag, pushed: true };
      } else {
        shouldPushHistory = false;
      }
    } else if (
      history &&
      coalesce &&
      state.lastCommit?.key === coalesce &&
      now - state.lastCommit.time < COALESCE_WINDOW_MS &&
      state.past.length > 0
    ) {
      shouldPushHistory = false;
    }

    const updated = { ...mutator(current), updatedAt: now };
    if (shouldPushHistory) {
      past = [...state.past.slice(-(HISTORY_LIMIT - 1)), current];
      future = [];
    }

    let lastCommit: AppState["lastCommit"] = null;
    if (history && !activeDrag && coalesce) lastCommit = { key: coalesce, time: now };

    set({
      workspaces: state.workspaces.map((ws) => (ws.id === current.id ? updated : ws)),
      past,
      future,
      lastCommit,
      gizmoDrag: nextGizmoDrag,
    });
  },

  undo() {
    const state = get();
    const current = currentOf(state);
    if (!current || state.past.length === 0) return;
    const previous = state.past[state.past.length - 1];
    set({
      workspaces: state.workspaces.map((ws) => (ws.id === current.id ? previous : ws)),
      past: state.past.slice(0, -1),
      future: [current, ...state.future].slice(0, HISTORY_LIMIT),
      selectedId: previous.definitions.some((def) => def.id === state.selectedId)
        ? state.selectedId
        : null,
      lastCommit: null,
      gizmoDrag: null,
    });
  },

  redo() {
    const state = get();
    const current = currentOf(state);
    if (!current || state.future.length === 0) return;
    const next = state.future[0];
    set({
      workspaces: state.workspaces.map((ws) => (ws.id === current.id ? next : ws)),
      past: [...state.past, current].slice(-HISTORY_LIMIT),
      future: state.future.slice(1),
      selectedId: next.definitions.some((def) => def.id === state.selectedId)
        ? state.selectedId
        : null,
      lastCommit: null,
      gizmoDrag: null,
    });
  },

  switchWorkspace(id) {
    const state = get();
    if (id === state.currentId || !state.workspaces.some((ws) => ws.id === id)) return;
    rememberCurrentWorkspace(id);
    set({
      currentId: id,
      selectedId: null,
      past: [],
      future: [],
      lastCommit: null,
      gizmoDrag: null,
    });
  },

  createWorkspace(kind) {
    const state = get();
    const current = currentOf(state);
    const template = createTemplate(kind, current?.view ?? "2d");
    template.name = uniqueWorkspaceName(template.name, state.workspaces);
    rememberCurrentWorkspace(template.id);
    set({
      workspaces: [...state.workspaces, template],
      currentId: template.id,
      selectedId: null,
      past: [],
      future: [],
      lastCommit: null,
      gizmoDrag: null,
    });
    return template.id;
  },

  duplicateCurrent() {
    const state = get();
    const current = currentOf(state);
    if (!current) return;
    const copy = duplicateWorkspace(current);
    copy.name = uniqueWorkspaceName(copy.name, state.workspaces);
    rememberCurrentWorkspace(copy.id);
    set({
      workspaces: [...state.workspaces, copy],
      currentId: copy.id,
      selectedId: null,
      past: [],
      future: [],
      lastCommit: null,
      gizmoDrag: null,
    });
  },

  deleteWorkspace(id) {
    const state = get();
    if (!state.workspaces.some((ws) => ws.id === id)) return;
    let remaining = state.workspaces.filter((ws) => ws.id !== id);
    const deletingCurrent = id === state.currentId;
    if (remaining.length === 0) {
      remaining = [createTemplate("blank", currentOf(state)?.view ?? "2d")];
    }
    if (deletingCurrent) {
      rememberCurrentWorkspace(remaining[0].id);
      set({
        workspaces: remaining,
        currentId: remaining[0].id,
        selectedId: null,
        past: [],
        future: [],
        lastCommit: null,
        gizmoDrag: null,
      });
    } else {
      set({ workspaces: remaining });
    }
  },

  renameWorkspace(name) {
    get().commit((ws) => ({ ...ws, name }), { coalesce: "workspace-name" });
  },

  importWorkspace(ws) {
    const state = get();
    const now = Date.now();
    const imported: WorkspaceDoc = {
      ...ws,
      id: makeId("ws"),
      name: uniqueWorkspaceName(ws.name || "Imported workspace", state.workspaces),
      createdAt: now,
      updatedAt: now,
      definitions: ws.definitions.map((def) => ({
        ...def,
        id: makeId("def"),
        // Anchor ids are remapped below once every new id is known.
        anchorId: def.anchorId,
        param: def.param ? { ...def.param } : undefined,
      })),
      settings: { ...ws.settings },
    };
    // Remap anchor references using the original-to-new id mapping in order.
    const idMap = new Map<string, string>();
    ws.definitions.forEach((def, index) => idMap.set(def.id, imported.definitions[index].id));
    imported.definitions = imported.definitions.map((def, index) => ({
      ...def,
      anchorId: ws.definitions[index].anchorId
        ? (idMap.get(ws.definitions[index].anchorId!) ?? null)
        : null,
    }));
    rememberCurrentWorkspace(imported.id);
    set({
      workspaces: [...state.workspaces, imported],
      currentId: imported.id,
      selectedId: null,
      past: [],
      future: [],
      lastCommit: null,
      gizmoDrag: null,
    });
    return imported.id;
  },

  setView(view) {
    get().commit((ws) => (ws.view === view ? ws : { ...ws, view }), { history: false });
  },

  updateSettings(patch, coalesce) {
    get().commit(
      (ws) => ({ ...ws, settings: { ...ws.settings, ...patch } }),
      coalesce ? { coalesce } : { history: true },
    );
  },

  addDefinition(kind) {
    const state = get();
    const current = currentOf(state);
    if (!current) return "";
    const id = makeId("def");
    let def: Definition;
    if (kind === "vector") def = makeVectorDefinition(current.definitions, current.view, id);
    else if (kind === "param") def = makeParamDefinition(current.definitions, id);
    else if (kind === "matrix") def = makeMatrixDefinition(current.definitions, current.view, id);
    else def = makeFieldDefinition(current.definitions, current.view, id);

    get().commit(
      (ws) => ({ ...ws, definitions: [...ws.definitions, def] }),
      { history: true },
    );
    set({ selectedId: def.id });
    return def.id;
  },

  updateDefinition(id, patch, coalesce) {
    get().commit(
      (ws) => ({
        ...ws,
        definitions: ws.definitions.map((def) =>
          def.id === id ? { ...def, ...patch } : def,
        ),
      }),
      coalesce ? { coalesce } : { history: true },
    );
  },

  updateParam(id, patch, coalesce) {
    get().commit(
      (ws) => ({
        ...ws,
        definitions: ws.definitions.map((def) => {
          if (def.id !== id || !def.param) return def;
          const next = { ...def.param, ...patch };
          const step = Number.isFinite(next.step) && next.step > 0 ? next.step : 0.1;
          let min = Number.isFinite(next.min) ? next.min : -5;
          let max = Number.isFinite(next.max) ? next.max : 5;
          if (min > max) {
            // When min crosses max, move max with it (and vice versa below).
            if (patch.min !== undefined && patch.max === undefined) max = min + step;
            else min = max - step;
          }
          if (min === max) max = min + step;
          const value = Math.min(max, Math.max(min, Number.isFinite(next.value) ? next.value : min));
          return { ...def, param: { value, min, max, step }, expression: String(value) };
        }),
      }),
      coalesce ? { coalesce } : { history: true },
    );
  },

  removeDefinition(id) {
    get().commit((ws) => ({
      ...ws,
      definitions: ws.definitions
        .filter((def) => def.id !== id)
        .map((def) => (def.anchorId === id ? { ...def, anchorId: null } : def)),
    }));
    if (get().selectedId === id) set({ selectedId: null });
  },

  renameDefinition(id, newLhs) {
    const state = get();
    const current = currentOf(state);
    if (!current) return;
    const target = current.definitions.find((def) => def.id === id);
    if (!target) return;
    const lhs = newLhs.trim();
    if (lhs === target.lhs) return;
    get().commit((ws) => {
      let definitions = ws.definitions.map((def) =>
        def.id === id ? { ...def, lhs } : def,
      );
      definitions = renameReferences(definitions, id, target.lhs, lhs);
      return { ...ws, definitions };
    });
  },
}));

export function useCurrentWorkspace(): WorkspaceDoc | undefined {
  return useAppStore((state) => state.workspaces.find((ws) => ws.id === state.currentId));
}
