import { describe, expect, it } from "vitest";
import {
  clampGizmoStep,
  cleanFloat,
  formatVectorLiteral,
  parseLiteralVector,
  snapToStep,
} from "./gizmo";

describe("literal vector parsing", () => {
  it("recognizes plain numeric tuples in 2D and 3D", () => {
    expect(parseLiteralVector("(3, 1)")).toEqual([3, 1]);
    expect(parseLiteralVector("  ( -1.5 , 2e-1 , 0 )  ")).toEqual([-1.5, 0.2, 0]);
    expect(parseLiteralVector("(+2, .5)")).toEqual([2, 0.5]);
    expect(parseLiteralVector("(-0, 1)")).toEqual([0, 1]);
  });

  it("rejects derived expressions and malformed tuples", () => {
    expect(parseLiteralVector("a + b")).toBeNull();
    expect(parseLiteralVector("M * v")).toBeNull();
    expect(parseLiteralVector("(t, 2t)")).toBeNull();
    expect(parseLiteralVector("(1, 2, 3, 4)")).toBeNull();
    expect(parseLiteralVector("(1,)")).toBeNull();
    expect(parseLiteralVector("[1, 2]")).toBeNull();
    expect(parseLiteralVector("[[1, 2], [3, 4]]")).toBeNull();
    expect(parseLiteralVector("(1, x)")).toBeNull();
    expect(parseLiteralVector("")).toBeNull();
  });

  it("formats tuples that parse back to the same numbers", () => {
    expect(formatVectorLiteral([4.5, 2.5])).toBe("(4.5, 2.5)");
    expect(formatVectorLiteral([-0, 1, 2.25])).toBe("(0, 1, 2.25)");
    expect(parseLiteralVector(formatVectorLiteral([-1.2345678, 0.5, 100]))).toEqual([
      -1.234568, 0.5, 100,
    ]);
  });
});

describe("snap step", () => {
  it("rounds world coordinates to the nearest step", () => {
    expect(snapToStep(4.7, 0.5, true)).toBe(4.5);
    expect(snapToStep(4.7, 0.25, true)).toBe(4.75);
    expect(snapToStep(2.8, 1, true)).toBe(3);
    expect(snapToStep(-0.4, 0.5, true)).toBe(-0.5);
    expect(snapToStep(0.30000000000000004, 0.1, true)).toBe(0.3);
  });

  it("leaves values free when snapping is off or the step is invalid", () => {
    expect(snapToStep(4.7, 0.5, false)).toBe(4.7);
    expect(snapToStep(4.7, 0, true)).toBe(4.7);
    expect(snapToStep(4.7, Number.NaN, true)).toBe(4.7);
  });

  it("cleans floating-point noise and clamps custom steps", () => {
    expect(cleanFloat(0.1 + 0.2)).toBe(0.3);
    expect(cleanFloat(-0)).toBe(0);
    expect(clampGizmoStep(0)).toBe(0.001);
    expect(clampGizmoStep(Number.NaN)).toBe(0.5);
    expect(clampGizmoStep(5000)).toBe(1000);
    expect(clampGizmoStep(0.25)).toBe(0.25);
  });
});
