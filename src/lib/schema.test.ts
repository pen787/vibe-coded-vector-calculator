import { describe, expect, it } from "vitest";
import { createTemplate } from "./templates";
import {
  parseWorkspace,
  parseWorkspaceJson,
  serializeWorkspace,
} from "./schema";

describe("workspace schema", () => {
  it("round-trips every built-in template", () => {
    for (const kind of ["blank", "2d", "3d", "field", "transform"] as const) {
      const workspace = createTemplate(kind);
      const parsed = parseWorkspace(JSON.parse(serializeWorkspace(workspace)));
      expect(parsed).toEqual(workspace);
    }
  });

  it("fills in default settings from older or minimal files", () => {
    const base = createTemplate("2d");
    const raw = JSON.parse(JSON.stringify(base)) as Record<string, unknown>;
    delete raw.settings;
    const parsed = parseWorkspace(raw);
    expect(parsed.settings).toEqual(base.settings);
    expect(parsed.definitions).toHaveLength(base.definitions.length);
  });

  it("adds gizmo defaults to workspaces saved before handles existed", () => {
    const base = createTemplate("2d");
    const raw = JSON.parse(JSON.stringify(base)) as { settings: Record<string, unknown> };
    delete raw.settings.gizmoEnabled;
    delete raw.settings.gizmoSnap;
    delete raw.settings.gizmoStep;
    const parsed = parseWorkspace(raw);
    expect(parsed.settings.gizmoEnabled).toBe(true);
    expect(parsed.settings.gizmoSnap).toBe(true);
    expect(parsed.settings.gizmoStep).toBe(0.5);
  });

  it("repairs dangling anchors and out-of-range parameters", () => {
    const base = createTemplate("field");
    base.definitions[1].anchorId = "missing";
    base.definitions[0].param = { value: 99, min: 5, max: -5, step: 0.5 };
    const parsed = parseWorkspace(base);
    expect(parsed.definitions[1].anchorId).toBeNull();
    expect(parsed.definitions[0].param).toEqual({ value: 5, min: -5, max: 5, step: 0.5 });
  });

  it("rejects malformed files with clear errors", () => {
    expect(() => parseWorkspace(null)).toThrow(/doesn't look like/i);
    expect(() => parseWorkspace({ hello: "world" })).toThrow(/isn't a valid/i);
    expect(() => parseWorkspaceJson("{not json")).toThrow(/valid JSON/i);
    expect(() => parseWorkspaceJson("[]")).toThrow(/doesn't look like/i);

    const duplicate = createTemplate("2d");
    duplicate.definitions[1].id = duplicate.definitions[0].id;
    expect(() => parseWorkspace(duplicate)).toThrow(/duplicate row identifiers/i);
  });

  it("rejects invalid setting ranges", () => {
    const base = createTemplate("field");
    base.settings.fieldDensity = 100;
    expect(() => parseWorkspace(base)).toThrow(/isn't a valid/i);

    const base2 = createTemplate("field");
    (base2.settings as unknown as { angleUnit: string }).angleUnit = "grad";
    expect(() => parseWorkspace(base2)).toThrow(/isn't a valid/i);

    const base3 = createTemplate("field");
    base3.settings.gizmoStep = 0;
    expect(() => parseWorkspace(base3)).toThrow(/isn't a valid/i);
  });
});
