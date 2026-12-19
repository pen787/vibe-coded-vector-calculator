import { describe, expect, it } from "vitest";
import { evaluateWorkspace } from "../math/engine";
import { createTemplate } from "./templates";
import { buildResultsCsv, safeFilename } from "./export";

describe("results CSV", () => {
  it("includes parameters, matrices, vectors, and magnitudes", () => {
    const workspace = createTemplate("transform");
    const engine = evaluateWorkspace(workspace.definitions, workspace.settings);
    const csv = buildResultsCsv(workspace, engine);
    const lines = csv.split("\r\n");

    expect(lines[0]).toBe("name,type,input,symbolic,numeric,magnitude,error");
    expect(lines[1]).toMatch(/^theta,parameter,theta = 30,theta,30,,$/);
    expect(lines[2]).toMatch(/^M,2×2 matrix,M = rotation\(theta\),/);
    expect(lines[2]).toContain('"[[0.8660254, -0.5], [0.5, 0.8660254]]"');
    expect(lines[3]).toBe('v,2D vector,"v = (2, 1)","(2, 1)","(2, 1)",2.236068,');
    expect(lines[4]).toContain("w,2D vector,w = M * v,");
    expect(lines[4]).toContain(",2.236068,");
  });

  it("escapes commas and quotes in inputs", () => {
    const workspace = createTemplate("2d");
    const engine = evaluateWorkspace(workspace.definitions, workspace.settings);
    const csv = buildResultsCsv(workspace, engine);
    expect(csv).toContain('c,2D vector,c = a + b,"(4, 3)","(4, 3)",5,');
    expect(csv).not.toContain("undefined");
  });

  it("makes safe download file names", () => {
    expect(safeFilename("  My Workspace!  ")).toBe("my-workspace");
    expect(safeFilename("***")).toBe("resultant-workspace");
  });
});
