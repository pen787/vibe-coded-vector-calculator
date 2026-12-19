import { describe, expect, it } from "vitest";
import { createTemplate, DEFAULT_SETTINGS } from "../lib/templates";
import type { Definition, WorkspaceDoc } from "../types";
import { useAppStore } from "./useAppStore";

let counter = 0;
function def(lhs: string, expression = "", extra: Partial<Definition> = {}): Definition {
  counter += 1;
  return {
    id: `s${counter}`,
    lhs,
    expression,
    color: "#0b7a63",
    visible: true,
    anchorId: null,
    ...extra,
  };
}

function fresh(definitions: Definition[], name = "Test workspace", view: "2d" | "3d" = "2d"): WorkspaceDoc {
  const workspace: WorkspaceDoc = {
    schemaVersion: 1,
    id: `ws_test_${counter++}`,
    name,
    createdAt: 1,
    updatedAt: 1,
    view,
    definitions,
    settings: { ...DEFAULT_SETTINGS },
  };
  useAppStore.setState({
    workspaces: [workspace],
    currentId: workspace.id,
    ready: true,
    saveState: "saved",
    selectedId: null,
    sidebarOpen: true,
    past: [],
    future: [],
    lastCommit: null,
    gizmoDrag: null,
  });
  return workspace;
}

function current(): WorkspaceDoc {
  const state = useAppStore.getState();
  return state.workspaces.find((ws) => ws.id === state.currentId) as WorkspaceDoc;
}

describe("workspace store editing and history", () => {
  it("coalesces rapid edits with the same key into one undo step", () => {
    const a = def("a", "(2, 1)");
    fresh([a]);
    const store = useAppStore.getState();

    store.updateDefinition(a.id, { expression: "(5, 5)" }, `expr:${a.id}`);
    store.updateDefinition(a.id, { expression: "(7, 7)" }, `expr:${a.id}`);
    expect(useAppStore.getState().past).toHaveLength(1);
    expect(current().definitions[0].expression).toBe("(7, 7)");

    store.updateDefinition(a.id, { color: "#ff0000" });
    expect(useAppStore.getState().past).toHaveLength(2);

    store.undo();
    expect(current().definitions[0].expression).toBe("(7, 7)");
    expect(current().definitions[0].color).toBe("#0b7a63");
    store.undo();
    expect(current().definitions[0].expression).toBe("(2, 1)");
    store.redo();
    expect(current().definitions[0].expression).toBe("(7, 7)");
    store.redo();
    expect(current().definitions[0].color).toBe("#ff0000");
    store.undo();
    store.undo();
    expect(useAppStore.getState().future).toHaveLength(2);
    store.updateDefinition(a.id, { expression: "(9, 9)" }, `expr:${a.id}`);
    expect(useAppStore.getState().future).toHaveLength(0);
  });

  it("keeps every update of one gizmo drag in a single undo step", () => {
    const a = def("a", "(2, 1)");
    fresh([a]);
    const store = useAppStore.getState();
    store.beginGizmoDrag(`gizmo:${a.id}`);
    store.updateDefinition(a.id, { expression: "(2.5, 1)" }, `gizmo:${a.id}`);
    store.updateDefinition(a.id, { expression: "(3, 1)" }, `gizmo:${a.id}`);
    store.updateDefinition(a.id, { expression: "(3.5, 1)" }, `gizmo:${a.id}`);
    store.endGizmoDrag();

    expect(useAppStore.getState().past).toHaveLength(1);
    expect(useAppStore.getState().gizmoDrag).toBeNull();
    expect(current().definitions[0].expression).toBe("(3.5, 1)");
    useAppStore.getState().undo();
    expect(current().definitions[0].expression).toBe("(2, 1)");
    expect(useAppStore.getState().future).toHaveLength(1);
  });

  it("does not create history for a drag that never moves", () => {
    const a = def("a", "(2, 1)");
    fresh([a]);
    useAppStore.getState().beginGizmoDrag(`gizmo:${a.id}`);
    useAppStore.getState().endGizmoDrag();
    expect(useAppStore.getState().past).toHaveLength(0);
    expect(useAppStore.getState().gizmoDrag).toBeNull();
  });

  it("does not treat view switching as a history step", () => {
    const a = def("a", "(2, 1)");
    fresh([a]);
    useAppStore.getState().updateDefinition(a.id, { expression: "(3, 3)" }, `expr:${a.id}`);
    useAppStore.getState().setView("3d");
    expect(current().view).toBe("3d");
    expect(useAppStore.getState().past).toHaveLength(1);
    useAppStore.getState().undo();
    expect(current().definitions[0].expression).toBe("(2, 1)");
    expect(useAppStore.getState().future).toHaveLength(1);
  });

  it("rewrites plain-name references on rename but respects field coordinates", () => {
    const x = def("x", "(1, 0)");
    const b = def("b", "x + (0, 1)");
    const field = def("F(x, y)", "(x, y)");
    fresh([x, b, field]);

    useAppStore.getState().renameDefinition(x.id, "w");
    const defs = current().definitions;
    expect(defs[0].lhs).toBe("w");
    expect(defs[1].expression).toBe("w + (0, 1)");
    // Inside F(x, y), x is the field's own coordinate, not the renamed vector.
    expect(defs[2].expression).toBe("(x, y)");
  });

  it("does not rewrite references when the new name is already taken", () => {
    const x = def("x", "(1, 0)");
    const y = def("y", "(0, 1)");
    const b = def("b", "x + y");
    fresh([x, y, b]);
    useAppStore.getState().renameDefinition(x.id, "y");
    expect(current().definitions[0].lhs).toBe("y");
    expect(current().definitions[2].expression).toBe("x + y");
  });

  it("clears anchors that point at a deleted definition", () => {
    const a = def("a", "(1, 0)");
    const b = def("b", "(0, 1)", { anchorId: a.id });
    const c = def("c", "(1, 1)");
    fresh([a, b, c]);
    useAppStore.getState().select(a.id);
    useAppStore.getState().removeDefinition(a.id);

    const defs = current().definitions;
    expect(defs.map((d) => d.lhs)).toEqual(["b", "c"]);
    expect(defs[0].anchorId).toBeNull();
    // Selection moved off the deleted row? It is cleared.
    expect(useAppStore.getState().selectedId).toBeNull();
  });

  it("clamps parameter values and keeps ranges valid", () => {
    const t = def("t", "", { param: { value: 1, min: -5, max: 5, step: 0.1 } });
    fresh([t]);
    useAppStore.getState().updateParam(t.id, { value: 99 }, "value");
    expect(current().definitions[0].param?.value).toBe(5);
    useAppStore.getState().updateParam(t.id, { max: -10 }, "max");
    expect(current().definitions[0].param).toMatchObject({ min: -10.1, max: -10, value: -10 });
    useAppStore.getState().updateParam(t.id, { step: -3 }, "step");
    const param = current().definitions[0].param!;
    expect(param.step).toBe(0.1);
    expect(param.min).toBeLessThan(param.max);
    expect(param.value).toBeGreaterThanOrEqual(param.min);
    expect(param.value).toBeLessThanOrEqual(param.max);
  });
});

describe("workspace store library actions", () => {
  it("adds vectors, parameters and fields with sensible defaults", () => {
    fresh([def("a", "(1, 0)")]);
    const store = useAppStore.getState();

    const vectorId = store.addDefinition("vector");
    const vector = current().definitions.find((d) => d.id === vectorId);
    expect(vector?.lhs).toBe("b");
    expect(useAppStore.getState().selectedId).toBe(vectorId);

    const paramId = store.addDefinition("param");
    const param = current().definitions.find((d) => d.id === paramId);
    expect(param?.lhs).toBe("t");
    expect(param?.param).toMatchObject({ value: 1, min: -5, max: 5 });

    const fieldId = store.addDefinition("field");
    const field = current().definitions.find((d) => d.id === fieldId);
    expect(field?.lhs).toBe("F(x, y)");
    expect(current().definitions).toHaveLength(4);

    const matrixId = store.addDefinition("matrix");
    const matrix = current().definitions.find((d) => d.id === matrixId);
    expect(matrix?.lhs).toBe("M");
    expect(matrix?.expression).toBe("[[1, 0], [0, 1]]");
    expect(current().definitions).toHaveLength(5);
  });

  it("creates a 3×3 identity matrix row when adding a matrix in 3D view", () => {
    fresh([def("a", "(1, 0, 0)")], "Test workspace", "3d");
    const id = useAppStore.getState().addDefinition("matrix");
    const added = current().definitions.find((d) => d.id === id);
    expect(added?.lhs).toBe("M");
    expect(added?.expression).toBe("[[1, 0, 0], [0, 1, 0], [0, 0, 1]]");
  });

  it("creates and switches to a blank workspace", () => {
    fresh([def("a", "(1, 0)")]);
    useAppStore.getState().setView("3d");
    const id = useAppStore.getState().createWorkspace("blank");
    const state = useAppStore.getState();
    expect(state.currentId).toBe(id);
    expect(state.workspaces).toHaveLength(2);
    const created = state.workspaces.find((ws) => ws.id === id) as WorkspaceDoc;
    expect(created.view).toBe("3d");
    expect(created.name).toBe("Untitled workspace");
    expect(created.definitions).toHaveLength(1);
    expect(created.definitions[0].expression).toBe("(2, 1, 1)");
  });

  it("duplicates the current workspace with fresh ids and remapped anchors", () => {
    const a = def("a", "(2, 1)");
    const b = def("b", "(1, 2)", { anchorId: a.id });
    fresh([a, b]);
    useAppStore.getState().duplicateCurrent();
    const state = useAppStore.getState();
    expect(state.workspaces).toHaveLength(2);
    const copy = state.workspaces.find((ws) => ws.id === state.currentId) as WorkspaceDoc;
    expect(copy.name).toBe("Test workspace copy");
    expect(copy.definitions[0].id).not.toBe(a.id);
    expect(copy.definitions[1].anchorId).toBe(copy.definitions[0].id);

    const original = state.workspaces[0];
    state.deleteWorkspace(copy.id);
    expect(useAppStore.getState().workspaces).toEqual([original]);
    expect(useAppStore.getState().currentId).toBe(original.id);
  });

  it("imports a workspace with new ids, remapped anchors and a unique name", () => {
    fresh([def("a", "(1, 0)")], "2D playground");
    const source = createTemplate("2d");
    const importedId = useAppStore.getState().importWorkspace(source);
    const state = useAppStore.getState();
    const imported = state.workspaces.find((ws) => ws.id === importedId) as WorkspaceDoc;
    expect(state.currentId).toBe(importedId);
    expect(imported.name).toBe("2D playground 2");
    expect(imported.definitions).toHaveLength(source.definitions.length);
    expect(imported.definitions[0].id).not.toBe(source.definitions[0].id);
    // b was anchored after a in the template; the link must survive remapping.
    expect(imported.definitions[1].anchorId).toBe(imported.definitions[0].id);
    expect(imported.definitions[0].anchorId).toBeNull();
  });

  it("deleting the only workspace leaves a fresh starter workspace", () => {
    const workspace = fresh([def("a", "(1, 0)")]);
    useAppStore.getState().deleteWorkspace(workspace.id);
    const state = useAppStore.getState();
    expect(state.workspaces).toHaveLength(1);
    expect(state.workspaces[0].id).not.toBe(workspace.id);
    expect(state.currentId).toBe(state.workspaces[0].id);
    expect(state.workspaces[0].definitions).toHaveLength(1);
  });
});
