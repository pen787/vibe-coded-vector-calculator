import { describe, expect, it } from "vitest";
import type { Definition, WorkspaceSettings } from "../types";
import { evaluateWorkspace, formatNumber, normalizeExpression, parseLhs } from "./engine";

const settings: WorkspaceSettings = {
  angleUnit: "rad",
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

let counter = 0;
function def(lhs: string, expression = "", extra: Partial<Definition> = {}): Definition {
  counter += 1;
  return {
    id: `d${counter}`,
    lhs,
    expression,
    color: "#0b7a63",
    visible: true,
    anchorId: null,
    ...extra,
  };
}

function run(defs: Definition[], overrides: Partial<WorkspaceSettings> = {}) {
  return evaluateWorkspace(defs, { ...settings, ...overrides });
}

function byName(result: ReturnType<typeof run>, name: string) {
  const found = Object.values(result.results).find((item) => item.name === name);
  if (!found) throw new Error(`No result named ${name}`);
  return found;
}

describe("normalizeExpression", () => {
  it("converts tuple literals to arrays without touching function arguments", () => {
    expect(normalizeExpression("(1, 2, 3)")).toBe("[1, 2, 3]");
    expect(normalizeExpression("2 * (1, 2) + (x, y)")).toBe("2 * [1, 2] + [x, y]");
    expect(normalizeExpression("max(1, 2) + sin(3)")).toBe("max(1, 2) + sin(3)");
    expect(normalizeExpression("(sin(1), cos(2))")).toBe("[sin(1), cos(2)]");
    expect(normalizeExpression("(-y, x, 0)")).toBe("[-y, x, 0]");
  });
});

describe("parseLhs", () => {
  it("accepts simple names and 2D/3D field signatures", () => {
    expect(parseLhs("a")).toEqual({ ok: true, name: "a" });
    expect(parseLhs("F(x, y)")).toEqual({ ok: true, name: "F", args: ["x", "y"] });
    expect(parseLhs("G(x, y, z)")).toEqual({ ok: true, name: "G", args: ["x", "y", "z"] });
  });

  it("rejects invalid field arguments and names", () => {
    expect(parseLhs("F(x, z)").ok).toBe(false);
    expect(parseLhs("F(x)").ok).toBe(false);
    expect(parseLhs("2a").ok).toBe(false);
    expect(parseLhs("").ok).toBe(false);
  });
});

describe("vector algebra", () => {
  it("adds and scales 2D vectors, including implicit multiplication", () => {
    const result = run([
      def("a", "(3, 1)"),
      def("b", "(1, 2)"),
      def("c", "2a - b"),
      def("half", "c / 2"),
      def("neg", "-a"),
    ]);
    expect(byName(result, "c").numeric).toEqual([5, 0]);
    expect(byName(result, "half").numeric).toEqual([2.5, 0]);
    expect(byName(result, "neg").numeric).toEqual([-3, -1]);
    expect(byName(result, "c").dim).toBe(2);
  });

  it("computes dot products, norms, unit vectors, angles and projections", () => {
    const result = run(
      [
        def("a", "(3, 4)"),
        def("b", "(1, 0)"),
        def("d", "dot(a, b)"),
        def("m", "norm(a)"),
        def("u", "unit(a)"),
        def("theta", "angle(a, b)"),
        def("p", "proj(a, b)"),
        def("c", "comp(a, b)"),
      ],
      { angleUnit: "deg" },
    );
    expect(byName(result, "d").numeric).toBe(3);
    expect(byName(result, "m").numeric).toBe(5);
    expect(byName(result, "u").numeric).toEqual([0.6, 0.8]);
    expect(byName(result, "theta").numeric).toBeCloseTo(53.13010235, 6);
    expect(byName(result, "p").numeric).toEqual([3, 0]);
    expect(byName(result, "c").numeric).toBe(3);
    // Long numeric simplifications are replaced by a readable numeric value.
    expect(byName(result, "theta").display?.plain).toBe("53.1301");
    expect(byName(result, "theta").display?.showApprox).toBe(false);
    expect(byName(result, "theta").display?.tex).toBe("53.1301");
  });

  it("replaces unreadable long numeric simplifications with a clean value", () => {
    const result = run([def("v", "(1, 2)"), def("m", "norm(v)"), def("v2", "(3, 1)"), def("m2", "norm(v2)")]);
    expect(byName(result, "m").numeric).toBeCloseTo(2.2360679775, 8);
    expect(byName(result, "m").display?.plain).toBe("2.236068");
    expect(byName(result, "m").display?.numericText).toBe("2.236068");
    expect(byName(result, "m").display?.showApprox).toBe(false);
    // The simplifier evaluates sqrt(10) to a long decimal too; users see a clean value.
    expect(byName(result, "m2").display?.plain).toBe("3.162278");
    expect(byName(result, "m2").display?.showApprox).toBe(false);
  });

  it("computes 3D cross products and 2D scalar cross products", () => {
    const result = run([
      def("a", "(1, 0, 0)"),
      def("b", "(0, 1, 0)"),
      def("n", "cross(a, b)"),
      def("u", "(2, 0)"),
      def("v", "(0, 3)"),
      def("area", "cross(u, v)"),
      def("p", "3a + b - u", {}),
    ]);
    expect(byName(result, "n").numeric).toEqual([0, 0, 1]);
    expect(byName(result, "area").numeric).toBe(6);
    expect(byName(result, "p").status).toBe("error");
  });

  it("keeps parameters symbolic and substitutes them numerically", () => {
    const defs = [
      def("t", "", { param: { value: 1.5, min: -5, max: 5, step: 0.1 } }),
      def("u", "(t, 2t, 0)"),
      def("s", "2t + 1"),
      def("w", "s * u"),
    ];
    const first = run(defs);
    expect(byName(first, "u").numeric).toEqual([1.5, 3, 0]);
    expect(byName(first, "u").display?.plain).toContain("t");
    expect(byName(first, "u").display?.numericText).toBe("(1.5, 3, 0)");
    expect(byName(first, "u").display?.showApprox).toBe(true);
    expect(byName(first, "w").numeric).toEqual([6, 12, 0]);

    defs[0].param!.value = 2;
    const second = run(defs);
    expect(byName(second, "u").numeric).toEqual([2, 4, 0]);
    expect(byName(second, "w").numeric).toEqual([10, 20, 0]);
  });

  it("resolves references regardless of definition order", () => {
    const result = run([def("c", "a + b"), def("a", "(1, 2)"), def("b", "(3, 4)")]);
    expect(byName(result, "c").numeric).toEqual([4, 6]);
  });
});

describe("errors and diagnostics", () => {
  it("reports unknown names, type errors and dimension mismatches", () => {
    const result = run([
      def("a", "(1, 2)"),
      def("u", "(1, 2, 3)"),
      def("bad1", "a + u"),
      def("bad2", "a * u"),
      def("bad3", "a + 1"),
      def("bad4", "missing + 1"),
      def("bad5", "(1, 2, 3, 4)"),
    ]);
    expect(byName(result, "bad1").error).toMatch(/same dimension/i);
    expect(byName(result, "bad2").error).toMatch(/can't multiply two vectors/i);
    expect(byName(result, "bad3").error).toMatch(/scalar and a vector/i);
    expect(byName(result, "bad4").error).toMatch(/Unknown name/);
    expect(byName(result, "bad5").error).toMatch(/2 or 3 components/i);
  });

  it("detects cycles and duplicate names", () => {
    const result = run([
      def("a", "b + 1"),
      def("b", "a + 1"),
      def("c", "(1, 2)"),
      def("c", "(3, 4)"),
      def("d", "c + (1, 1)"),
    ]);
    expect(byName(result, "a").error).toMatch(/circular/i);
    expect(byName(result, "b").error).toMatch(/circular/i);
    const cs = Object.values(result.results).filter((r) => r.name === "c");
    expect(cs.every((r) => /more than once/.test(r.error ?? ""))).toBe(true);
    expect(byName(result, "d").error).toMatch(/more than once/);
  });

  it("reports domain errors for division by zero, zero directions and projections", () => {
    const result = run([
      def("z", "(0, 0)"),
      def("o", "(1, 0)"),
      def("inf", "1 / 0"),
      def("unitZ", "unit(z)"),
      def("angleZ", "angle(z, o)"),
      def("projZ", "proj(o, z)"),
      def("sqrtNeg", "sqrt(-1)"),
      def("ok", "o + (1, 1)"),
    ]);
    expect(byName(result, "inf").status).toBe("error");
    expect(byName(result, "unitZ").error).toMatch(/zero vector/i);
    expect(byName(result, "angleZ").error).toMatch(/angle is undefined/i);
    expect(byName(result, "projZ").error).toMatch(/zero vector/i);
    expect(byName(result, "sqrtNeg").status).toBe("error");
    expect(byName(result, "ok").numeric).toEqual([2, 1]);
  });

  it("rejects reserved names and reports field signature problems", () => {
    const result = run([
      def("sin", "2"),
      def("F(x, z)", "(x, z)"),
      def("G(x, y)", "(x, y, 0)"),
      def("badField", "x + 1"),
    ]);
    expect(byName(result, "sin").error).toMatch(/reserved/);
    expect(byName(result, "F").error).toMatch(/exactly \(x, y\)/);
    expect(byName(result, "G").error).toMatch(/must return a 2D vector/i);
  });
});

describe("vector fields", () => {
  it("samples fields with parameters, coordinates and safe domain skips", () => {
    const result = run([
      def("w", "", { param: { value: 2, min: -5, max: 5, step: 0.1 } }),
      def("F(x, y)", "(-w * y, w * x)"),
      def("G(x, y)", "unit((x, y))"),
      def("H(x, y, z)", "(x, y, z)"),
    ]);
    const f = byName(result, "F");
    expect(f.status).toBe("ok");
    expect(f.kind).toBe("field");
    expect(f.sample?.sample([1, 3])).toEqual([-6, 2]);
    expect(f.sample?.domainDim).toBe(2);

    const g = byName(result, "G");
    expect(g.status).toBe("ok");
    expect(g.sample?.sample([0, 0])).toBeNull();
    expect(g.sample?.sample([3, 4])).toEqual([0.6, 0.8]);

    expect(byName(result, "H").sample?.sample([1, 2, 3])).toEqual([1, 2, 3]);
  });

  it("prevents fields from being used as ordinary values", () => {
    const result = run([
      def("F(x, y)", "(-y, x)"),
      def("a", "F"),
      def("b", "F + 1"),
      def("c", "(1, 2)"),
      def("d", "dot(F, c)"),
      def("call", "F(1, 2)"),
    ]);
    expect(byName(result, "a").error).toMatch(/can't be used as a value/i);
    expect(byName(result, "b").error).toMatch(/can't be used as a value/i);
    expect(byName(result, "d").error).toMatch(/can't be used as a value/i);
    expect(byName(result, "call").error).toMatch(/can't be called|can't be used/i);
  });
});

describe("formatting", () => {
  it("formats numbers compactly", () => {
    expect(formatNumber(0)).toBe("0");
    expect(formatNumber(-0)).toBe("0");
    expect(formatNumber(3.1415926535)).toBe("3.141593");
    expect(formatNumber(1200000)).toBe("1200000");
    expect(formatNumber(0.000000123456)).toBe("1.23456e-7");
  });
});

describe("matrices and transformations", () => {
  it("parses nested-array matrix literals in both syntaxes and displays them", () => {
    const result = run([
      def("M", "[[1, 2], [3, 4]]"),
      def("A", "((1, 2), (3, 4))"),
      def("neg", "-M"),
      def("sum", "M + A"),
      def("scaled", "M / 2"),
    ]);
    const m = byName(result, "M");
    expect(m.kind).toBe("matrix");
    expect(m.matrix).toEqual({ rows: 2, cols: 2 });
    expect(m.numeric).toEqual([
      [1, 2],
      [3, 4],
    ]);
    expect(m.display?.plain).toBe("[[1, 2], [3, 4]]");
    expect(m.display?.showApprox).toBe(false);
    expect(m.display?.tex).toContain("\\begin{pmatrix}");
    expect(byName(result, "A").numeric).toEqual(m.numeric);
    expect(byName(result, "neg").numeric).toEqual([
      [-1, -2],
      [-3, -4],
    ]);
    expect(byName(result, "sum").numeric).toEqual([
      [2, 4],
      [6, 8],
    ]);
    expect(byName(result, "scaled").numeric).toEqual([
      [0.5, 1],
      [1.5, 2],
    ]);
  });

  it("multiplies matrices by vectors, including rectangular and affine forms", () => {
    const result = run([
      def("R", "[[0, -1], [1, 0]]"),
      def("v", "(2, 1)"),
      def("w", "R * v"),
      def("w2", "transform(R, v)"),
      def("w3", "apply(R, v)"),
      def("R3", "[[1, 0, 0], [0, 0, -1], [0, 1, 0]]"),
      def("u", "(1, 2, 3)"),
      def("u2", "R3 * u"),
      def("tall", "[[1, 2], [3, 4], [5, 6]]"),
      def("tallV", "tall * v"),
      def("wide", "[[1, 0, 0], [0, 1, 0]]"),
      def("wideV", "wide * u"),
      def("T", "translate(2, 3)"),
      def("tv", "T * (1, 1)"),
      def("T4", "[[1, 0, 0, 5], [0, 1, 0, -1], [0, 0, 1, 2], [0, 0, 0, 1]]"),
      def("tv3", "T4 * u"),
      def("P", "[[1, 0, 2], [0, 1, 4], [0, 0, 2]]"),
      def("pv", "P * (1, 2)"),
    ]);
    expect(byName(result, "w").kind).toBe("vector");
    expect(byName(result, "w").numeric).toEqual([-1, 2]);
    expect(byName(result, "w2").numeric).toEqual([-1, 2]);
    expect(byName(result, "w3").numeric).toEqual([-1, 2]);
    expect(byName(result, "u2").dim).toBe(3);
    expect(byName(result, "u2").numeric).toEqual([1, -3, 2]);
    expect(byName(result, "tallV").numeric).toEqual([4, 10, 16]);
    expect(byName(result, "tallV").dim).toBe(3);
    expect(byName(result, "wideV").dim).toBe(2);
    expect(byName(result, "wideV").numeric).toEqual([1, 2]);
    expect(byName(result, "tv").numeric).toEqual([3, 4]);
    expect(byName(result, "tv3").numeric).toEqual([6, 1, 5]);
    expect(byName(result, "pv").numeric).toEqual([1.5, 3]);
  });

  it("computes matrix products, determinants, transposes and inverses", () => {
    const result = run([
      def("A", "[[1, 2], [3, 4]]"),
      def("B", "[[5, 6], [7, 8]]"),
      def("C", "[[1, 2, 3], [4, 5, 6]]"),
      def("AB", "A * B"),
      def("AC", "A * C"),
      def("dA", "det(A)"),
      def("dC", "det(C)"),
      def("CT", "transpose(C)"),
      def("invA", "inv(A)"),
      def("invAC", "inv(C)"),
      def("ident", "A * invA"),
      def("signChange", "A * B + 2 * A - B"),
      def("B3", "[[1, 2, 3], [0, 1, 4], [5, 6, 0]]"),
      def("det3", "det(B3)"),
      def("inv3", "inv(B3)"),
      def("ident3", "B3 * inv3"),
    ]);
    expect(byName(result, "AB").numeric).toEqual([
      [19, 22],
      [43, 50],
    ]);
    expect(byName(result, "AC").matrix).toEqual({ rows: 2, cols: 3 });
    expect(byName(result, "AC").numeric).toEqual([
      [9, 12, 15],
      [19, 26, 33],
    ]);
    expect(byName(result, "dA").numeric).toBe(-2);
    expect(byName(result, "dC").error).toMatch(/square matrix/i);
    expect(byName(result, "invAC").error).toMatch(/square matrix/i);
    expect(byName(result, "CT").matrix).toEqual({ rows: 3, cols: 2 });
    expect(byName(result, "CT").numeric).toEqual([
      [1, 4],
      [2, 5],
      [3, 6],
    ]);
    const inverse = byName(result, "invA");
    expect(inverse.kind).toBe("matrix");
    expect(inverse.numeric).toEqual([
      [-2, 1],
      [1.5, -0.5],
    ]);
    const identity = byName(result, "ident").numeric as number[][];
    expect(identity[0][0]).toBeCloseTo(1, 10);
    expect(identity[0][1]).toBeCloseTo(0, 10);
    expect(identity[1][0]).toBeCloseTo(0, 10);
    expect(identity[1][1]).toBeCloseTo(1, 10);
    expect(byName(result, "signChange").numeric).toEqual([
      [16, 20],
      [42, 50],
    ]);
    // 3×3 determinant and inverse use the same cofactor expansion.
    expect(byName(result, "det3").numeric).toBe(1);
    expect(byName(result, "inv3").numeric).toEqual([
      [-24, 18, 5],
      [20, -15, -4],
      [-5, 4, 1],
    ]);
    const identity3 = byName(result, "ident3").numeric as number[][];
    for (let row = 0; row < 3; row += 1) {
      for (let col = 0; col < 3; col += 1) {
        expect(identity3[row][col]).toBeCloseTo(row === col ? 1 : 0, 10);
      }
    }
  });

  it("builds identity, rotation, scaling, translation and shear mats", () => {
    const deg = run(
      [
        def("I", "identity(2)"),
        def("I3", "identity(3)"),
        def("R90", "rotation(90)"),
        def("R30", "rot(30)"),
        def("S2", "scale(2, 3)"),
        def("S3", "scale(2, 3, 4)"),
        def("T", "translate(1, 2)"),
        def("H", "shear(0.5, 0)"),
        def("R90v", "rotation(90) * (1, 0)"),
        def("R90display", "[[rotation(90)], [x]]"),
      ],
      { angleUnit: "deg" },
    );
    expect(byName(deg, "I").numeric).toEqual([
      [1, 0],
      [0, 1],
    ]);
    expect(byName(deg, "I3").matrix).toEqual({ rows: 3, cols: 3 });

    const r90 = byName(deg, "R90");
    const r90v = r90.numeric as number[][];
    expect(r90v[0][0]).toBeCloseTo(0, 12);
    expect(r90v[0][1]).toBeCloseTo(-1, 12);
    expect(r90v[1][0]).toBeCloseTo(1, 12);
    expect(r90v[1][1]).toBeCloseTo(0, 12);
    // Constant-only entries with floating residue are displayed cleanly.
    expect(r90.display?.plain).toBe("[[0, -1], [1, 0]]");
    expect(r90.display?.showApprox).toBe(false);

    const r30 = byName(deg, "R30").numeric as number[][];
    expect(r30[0][0]).toBeCloseTo(Math.sqrt(3) / 2, 10);
    expect(r30[0][1]).toBeCloseTo(-0.5, 10);
    const r90vResult = byName(deg, "R90v").numeric as number[];
    expect(r90vResult[0]).toBeCloseTo(0, 12);
    expect(r90vResult[1]).toBeCloseTo(1, 12);
    expect(byName(deg, "S2").numeric).toEqual([
      [2, 0],
      [0, 3],
    ]);
    expect(byName(deg, "S3").matrix).toEqual({ rows: 3, cols: 3 });
    expect(byName(deg, "T").numeric).toEqual([
      [1, 0, 1],
      [0, 1, 2],
      [0, 0, 1],
    ]);
    expect(byName(deg, "H").numeric).toEqual([
      [1, 0.5],
      [0, 1],
    ]);
    // matrix literals with stray syntax are rejected, not silently coerced.
    expect(byName(deg, "R90display").error).toBeTruthy();

    const rad = run([def("R", "rotation(pi / 2)"), def("rv", "R * (1, 0)")], {
      angleUnit: "rad",
    });
    const rvResult = byName(rad, "rv").numeric as number[];
    expect(rvResult[0]).toBeCloseTo(0, 12);
    expect(rvResult[1]).toBeCloseTo(1, 12);

    const param = run([
      def("t", "", { param: { value: 2, min: -5, max: 5, step: 0.1 } }),
      def("R", "rotation(t)"),
      def("v", "(1, 0)"),
      def("w", "R * v"),
    ]);
    expect((byName(param, "w").numeric as number[])[0]).toBeCloseTo(-0.4161468365, 6);
    expect(byName(param, "R").display?.plain).toContain("cos");
    expect(byName(param, "R").display?.showApprox).toBe(true);
  });

  it("attaches affine and singular guards", () => {
    const result = run([
      def("v", "(0, 1)"),
      def("Q", "[[1, 0, 0], [0, 1, 0], [1, 0, 0]]"),
      def("bad", "Q * v"),
      def("ok", "Q * (2, 1)"),
      def("S", "[[1, 2], [2, 4]]"),
      def("invS", "inv(S)"),
    ]);
    expect(byName(result, "bad").error).toMatch(/infinity|w = 0/i);
    expect(byName(result, "ok").numeric).toEqual([1, 0.5]);
    expect(byName(result, "invS").error).toMatch(/singular/i);
  });

  it("uses matrices inside vector fields", () => {
    const result = run([
      def("R", "[[0, -1], [1, 0]]"),
      def("F(x, y)", "R * (x, y)"),
      def("T", "translate(2, 3)"),
      def("G(x, y)", "T * (x, y)"),
      def("R3", "[[1, 0, 0], [0, 0, -1], [0, 1, 0]]"),
      def("H(x, y, z)", "R3 * (x, y, z)"),
    ]);
    expect(byName(result, "F").sample?.sample([1, 0])).toEqual([0, 1]);
    expect(byName(result, "F").sample?.sample([2, 3])).toEqual([-3, 2]);
    expect(byName(result, "G").sample?.sample([0, 0])).toEqual([2, 3]);
    expect(byName(result, "G").sample?.sample([1, 1])).toEqual([3, 4]);
    expect(byName(result, "H").sample?.sample([1, 2, 3])).toEqual([1, -3, 2]);
  });

  it("reports clear errors for invalid matrix shapes and operations", () => {
    const result = run([
      def("A", "[[1, 2], [3, 4]]"),
      def("oneRow", "[[1, 2, 3]]"),
      def("fiveRows", "[[1, 2], [3, 4], [5, 6], [7, 8], [9, 10]]"),
      def("shortRow", "[[1, 2], [3]]"),
      def("ragged", "[[1, 2], [3, 4, 5]]"),
      def("nested", "[[[1, 2], [3, 4]], [[5, 6], [7, 8]]]"),
      def("mixed", "[[1, 2], 3]"),
      def("v", "(1, 2)"),
      def("scalarEntry", "[[1, 2], [3, v]]"),
      def("C", "[[1, 2, 3], [4, 5, 6]]"),
      def("addScalar", "A + 1"),
      def("addSizes", "A + C"),
      def("mulSizes", "C * A"),
      def("vecRight", "(1, 2) * A"),
      def("divByMatrix", "A / A"),
      def("scalarOverMatrix", "1 / A"),
      def("powMatrix", "A ^ 2"),
      def("badInv", "inv(identity(5))"),
      def("badRot", "rotation(1, 2)"),
      def("badScale", "scale(1, 2, 3, 4)"),
    ]);
    expect(byName(result, "oneRow").error).toMatch(/2 to 4 rows/i);
    expect(byName(result, "fiveRows").error).toMatch(/2 to 4 rows/i);
    expect(byName(result, "shortRow").error).toMatch(/2 to 4 numbers/i);
    expect(byName(result, "ragged").error).toMatch(/same number of entries/i);
    expect(byName(result, "nested").error).toMatch(/nested matrices/i);
    expect(byName(result, "mixed").error).toMatch(/matrix literal must contain only rows/i);
    expect(byName(result, "scalarEntry").error).toMatch(/matrix entries must be scalar/i);
    expect(byName(result, "addScalar").error).toMatch(/can't add a matrix and a scalar/i);
    expect(byName(result, "addSizes").error).toMatch(/same size/i);
    expect(byName(result, "mulSizes").error).toMatch(/column count to match the right row count/i);
    expect(byName(result, "vecRight").error).toMatch(/matrix first|transform\(M, v\)/i);
    expect(byName(result, "divByMatrix").error).toMatch(/can't divide by a matrix/i);
    expect(byName(result, "scalarOverMatrix").error).toMatch(/can't divide by a matrix/i);
    expect(byName(result, "powMatrix").error).toMatch(/supported for matrices/i);
    expect(byName(result, "badInv").error).toMatch(/whole number from 2 to 4/i);
    expect(byName(result, "badRot").error).toMatch(/expects 1 argument/i);
    expect(byName(result, "badScale").error).toMatch(/expects 2–3 arguments/i);
  });
});
