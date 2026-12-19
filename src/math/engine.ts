import {
  ConstantNode,
  FunctionNode,
  OperatorNode,
  SymbolNode,
  parse,
  simplify,
  type MathNode,
} from "mathjs";
import type { Definition, WorkspaceSettings } from "../types";

// ---------------------------------------------------------------------------
// Public result types
// ---------------------------------------------------------------------------

export type EngineKind = "scalar" | "vector" | "matrix" | "field" | "param";

export interface FieldSampler {
  domainDim: 2 | 3;
  outputDim: 2 | 3;
  args: string[];
  /** Returns output components, or null outside the field's real domain. */
  sample: (coords: number[]) => number[] | null;
}

export interface DisplayResult {
  tex: string | null;
  plain: string;
  numericText?: string;
  showApprox?: boolean;
}

export interface DefinitionResult {
  id: string;
  name: string;
  lhs: string;
  input: string;
  kind: EngineKind;
  status: "ok" | "error";
  error?: string;
  dim?: 2 | 3;
  /** Matrix dimensions, present when kind is "matrix". */
  matrix?: { rows: number; cols: number };
  numeric?: number | number[] | number[][] | null;
  display?: DisplayResult;
  sample?: FieldSampler;
  paramValue?: number;
}

export interface EngineResult {
  results: Record<string, DefinitionResult>;
  order: string[];
}

export class CalcError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CalcError";
  }
}

// ---------------------------------------------------------------------------
// LHS parsing and reserved names
// ---------------------------------------------------------------------------

export type LhsInfo =
  | { ok: true; name: string; args?: string[] }
  | { ok: false; error: string };

const SIMPLE_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;
const FIELD_LHS =
  /^([A-Za-z][A-Za-z0-9_]*)\s*\(\s*([A-Za-z][A-Za-z0-9_]*(?:\s*,\s*[A-Za-z][A-Za-z0-9_]*)*)\s*\)$/;

export const CONSTANT_NAMES = new Set(["pi", "e", "tau", "phi"]);

const SCALAR_FUNCTIONS = new Set([
  "sin",
  "cos",
  "tan",
  "asin",
  "acos",
  "atan",
  "atan2",
  "sinh",
  "cosh",
  "tanh",
  "asinh",
  "acosh",
  "atanh",
  "sqrt",
  "cbrt",
  "exp",
  "log",
  "log10",
  "log2",
  "floor",
  "ceil",
  "round",
  "sign",
  "min",
  "max",
  "pow",
  "mod",
  "abs",
]);

const VECTOR_FUNCTIONS = new Set([
  "dot",
  "cross",
  "norm",
  "magnitude",
  "unit",
  "normalize",
  "angle",
  "proj",
  "projection",
  "comp",
  "component",
]);

const MATRIX_FUNCTIONS = new Set([
  "det",
  "transpose",
  "inv",
  "identity",
  "rotation",
  "rot",
  "translate",
  "translation",
  "scale",
  "scaling",
  "shear",
  "apply",
  "transform",
]);

export const RESERVED_NAMES = new Set([
  ...CONSTANT_NAMES,
  ...SCALAR_FUNCTIONS,
  ...VECTOR_FUNCTIONS,
  ...MATRIX_FUNCTIONS,
  "Infinity",
  "NaN",
  "i",
  "true",
  "false",
  "null",
  "undefined",
]);

export function parseLhs(lhs: string): LhsInfo {
  const trimmed = lhs.trim();
  if (!trimmed) return { ok: false, error: "Add a name on the left of the equals sign." };
  if (SIMPLE_NAME.test(trimmed)) return { ok: true, name: trimmed };

  const fieldMatch = FIELD_LHS.exec(trimmed);
  if (fieldMatch) {
    const name = fieldMatch[1];
    const args = fieldMatch[2].split(",").map((arg) => arg.trim());
    const is2d = args.length === 2 && args[0] === "x" && args[1] === "y";
    const is3d = args.length === 3 && args[0] === "x" && args[1] === "y" && args[2] === "z";
    if (!is2d && !is3d) {
      return { ok: false, error: "Field arguments must be exactly (x, y) or (x, y, z)." };
    }
    return { ok: true, name, args };
  }

  if (trimmed.includes("(") || trimmed.includes(")")) {
    return { ok: false, error: "A field must look like F(x, y) or F(x, y, z)." };
  }
  return { ok: false, error: "Names must start with a letter and contain only letters, numbers, and underscores." };
}

// ---------------------------------------------------------------------------
// Tuple literal support: (1, 2, 3) -> [1, 2, 3]
// ---------------------------------------------------------------------------

/** Finds the index of the parenthesis/bracket that closes the one at `open`. */
function findMatching(source: string, open: number): number {
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === "(" || ch === "[" || ch === "{") depth += 1;
    else if (ch === ")" || ch === "]" || ch === "}") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** Splits `source` on commas that are not nested in parentheses or brackets. */
function splitTopLevel(source: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === "(" || ch === "[" || ch === "{") depth += 1;
    else if (ch === ")" || ch === "]" || ch === "}") depth -= 1;
    else if (ch === "," && depth === 0) {
      parts.push(source.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(source.slice(start));
  return parts;
}

function precededByFunctionName(source: string, open: number): boolean {
  const before = source.slice(0, open).trimEnd();
  return /[A-Za-z_][A-Za-z0-9_]*$/.test(before) && !/\d[A-Za-z_]$/.test(before);
}

function convertTuples(source: string): string {
  let out = "";
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (ch !== "(") {
      out += ch;
      i += 1;
      continue;
    }
    const close = findMatching(source, i);
    if (close < 0) {
      out += source.slice(i);
      break;
    }
    const inner = source.slice(i + 1, close);
    const after = source.slice(close + 1, close + 2);
    if (after === "(") {
      // e.g. f(x)(y) — not supported by mathjs as a call anyway; keep as-is.
      out += source.slice(i, close + 1);
    } else if (precededByFunctionName(source, i)) {
      // Function call: commas at this level separate arguments, not tuple items.
      const args = splitTopLevel(inner);
      out += `(${args.map((arg) => convertTuples(arg)).join(",")})`;
    } else {
      const items = splitTopLevel(inner);
      if (items.length > 1) {
        out += `[${items.map((item) => convertTuples(item)).join(",")}]`;
      } else {
        out += `(${convertTuples(inner)})`;
      }
    }
    i = close + 1;
  }
  return out;
}

/** Converts tuple literals such as (1, 2, 3) into mathjs-compatible arrays. */
export function normalizeExpression(source: string): string {
  return convertTuples(source.trim());
}

// ---------------------------------------------------------------------------
// AST helpers and symbolic values
// ---------------------------------------------------------------------------

const node = {
  sym(name: string): MathNode {
    return new (SymbolNode as unknown as new (name: string) => MathNode)(name);
  },
  num(value: number): MathNode {
    return new (ConstantNode as unknown as new (value: number) => MathNode)(value);
  },
  op(operator: string, fn: string, args: MathNode[]): MathNode {
    return new (OperatorNode as unknown as new (...a: unknown[]) => MathNode)(operator, fn, args);
  },
  fn(name: string, args: MathNode[]): MathNode {
    return new (FunctionNode as unknown as new (...a: unknown[]) => MathNode)(name, args);
  },
};

interface DomainGuard {
  node: MathNode;
  message: string;
}

interface ScalarValue {
  kind: "scalar";
  comp: MathNode;
  guards: DomainGuard[];
}

interface VectorValue {
  kind: "vector";
  dim: 2 | 3;
  comps: MathNode[];
  guards: DomainGuard[];
}

interface MatrixValue {
  kind: "matrix";
  rows: number;
  cols: number;
  entries: MathNode[][];
  guards: DomainGuard[];
}

interface FieldValue {
  kind: "field";
  defId: string;
  name: string;
}

type Value = ScalarValue | VectorValue | MatrixValue | FieldValue;

const scalar = (comp: MathNode, guards: DomainGuard[] = []): ScalarValue => ({
  kind: "scalar",
  comp,
  guards,
});
const vector = (comps: MathNode[], guards: DomainGuard[] = []): VectorValue => ({
  kind: "vector",
  dim: comps.length as 2 | 3,
  comps,
  guards,
});
const matrix = (entries: MathNode[][], guards: DomainGuard[] = []): MatrixValue => ({
  kind: "matrix",
  rows: entries.length,
  cols: entries[0]?.length ?? 0,
  entries,
  guards,
});

function sumNodes(nodes: MathNode[], start = 0): MathNode {
  if (nodes.length === 0) return node.num(0);
  let acc = nodes[0];
  for (let i = 1; i < nodes.length; i += 1) acc = node.op("+", "add", [acc, nodes[i]]);
  return acc;
}

function dotNode(a: MathNode[], b: MathNode[]): MathNode {
  return sumNodes(a.map((ai, i) => node.op("*", "multiply", [ai, b[i]])));
}

function normNode(comps: MathNode[]): MathNode {
  return node.fn("sqrt", [dotNode(comps, comps)]);
}

function crossNode(a: MathNode[], b: MathNode[]): MathNode[] {
  return [
    node.op("-", "subtract", [
      node.op("*", "multiply", [a[1], b[2]]),
      node.op("*", "multiply", [a[2], b[1]]),
    ]),
    node.op("-", "subtract", [
      node.op("*", "multiply", [a[2], b[0]]),
      node.op("*", "multiply", [a[0], b[2]]),
    ]),
    node.op("-", "subtract", [
      node.op("*", "multiply", [a[0], b[1]]),
      node.op("*", "multiply", [a[1], b[0]]),
    ]),
  ];
}

function fieldUsageError(): CalcError {
  return new CalcError("A vector field can't be used as a value. Plot it directly, or use its formula in another calculation.");
}

function valueKindName(value: Value): string {
  if (value.kind === "vector") return `${value.dim}D vector`;
  if (value.kind === "matrix") return `${value.rows}×${value.cols} matrix`;
  return value.kind;
}

function expectScalar(value: Value, context: string): ScalarValue {
  if (value.kind === "field") throw fieldUsageError();
  if (value.kind !== "scalar") {
    throw new CalcError(`${context} expects a scalar, but received a ${valueKindName(value)}.`);
  }
  return value;
}

function expectVector(value: Value, context: string): VectorValue {
  if (value.kind === "field") throw fieldUsageError();
  if (value.kind !== "vector") {
    throw new CalcError(`${context} expects a vector, but received a ${valueKindName(value)}.`);
  }
  return value;
}

function expectMatrix(value: Value, context: string): MatrixValue {
  if (value.kind === "field") throw fieldUsageError();
  if (value.kind !== "matrix") {
    throw new CalcError(`${context} expects a matrix, but received a ${valueKindName(value)}.`);
  }
  return value;
}

function multiplyMatrixNodes(a: MathNode[][], b: MathNode[][]): MathNode[][] {
  const cols = b[0].length;
  return a.map((row) =>
    Array.from({ length: cols }, (_, j) =>
      sumNodes(row.map((entry, k) => node.op("*", "multiply", [entry, b[k][j]]))),
    ),
  );
}

function matrixTimesVector(m: MatrixValue, v: VectorValue, context: string): VectorValue {
  const guards = [...m.guards, ...v.guards];
  const dim = v.dim;
  const product = (columns: MathNode[]) =>
    m.entries.map((row) =>
      sumNodes(row.map((entry, index) => node.op("*", "multiply", [entry, columns[index]]))),
    );

  // Ordinary linear map: the result dimension is the matrix's row count.
  if (m.cols === dim && (m.rows === 2 || m.rows === 3)) {
    return vector(product(v.comps), guards);
  }
  // Homogeneous affine map: lift a 2D point with a 3×3 matrix, or a 3D point
  // with a 4×4 matrix, then divide by the resulting w coordinate.
  if (m.rows === dim + 1 && m.cols === dim + 1) {
    const homogeneous = product([...v.comps, node.num(1)]);
    const w = homogeneous[dim];
    const comps = homogeneous
      .slice(0, dim)
      .map((component) => node.op("/", "divide", [component, w]));
    return vector(comps, [
      ...guards,
      { node: w, message: "This affine transform sends the point to infinity (w = 0)." },
    ]);
  }
  throw new CalcError(
    `${context}: a ${m.rows}×${m.cols} matrix can't transform a ${dim}D vector. ` +
      `A linear map needs column count ${dim} and 2 or 3 rows; an affine map needs a ${dim + 1}×${dim + 1} homogeneous matrix.`,
  );
}

function minorEntries(entries: MathNode[][], skipRow: number, skipCol: number): MathNode[][] {
  return entries
    .filter((_, row) => row !== skipRow)
    .map((row) => row.filter((_, col) => col !== skipCol));
}

/** Cofactor-expansion determinant, shared by det() and inv(). */
function determinantNode(entries: MathNode[][]): MathNode {
  const n = entries.length;
  if (n === 1) return entries[0][0];
  let acc: MathNode | null = null;
  for (let col = 0; col < n; col += 1) {
    let term: MathNode = node.op("*", "multiply", [
      entries[0][col],
      determinantNode(minorEntries(entries, 0, col)),
    ]);
    if (col % 2 === 1) term = node.op("-", "unaryMinus", [term]);
    acc = acc === null ? term : node.op("+", "add", [acc, term]);
  }
  return acc ?? node.num(0);
}

function inverseMatrix(m: MatrixValue): MatrixValue {
  const n = m.rows;
  const det = determinantNode(m.entries);
  const inverse: MathNode[][] = [];
  for (let row = 0; row < n; row += 1) {
    inverse.push([]);
    for (let col = 0; col < n; col += 1) {
      let cofactor = determinantNode(minorEntries(m.entries, col, row));
      if ((row + col) % 2 === 1) cofactor = node.op("-", "unaryMinus", [cofactor]);
      inverse[row].push(node.op("/", "divide", [cofactor, det]));
    }
  }
  return matrix(inverse, [
    ...m.guards,
    { node: det, message: "This matrix is singular, so it has no inverse." },
  ]);
}

function expectSameDim(a: VectorValue, b: VectorValue, context: string): void {
  if (a.dim !== b.dim) {
    throw new CalcError(
      `${context} needs vectors of the same dimension (got ${a.dim}D and ${b.dim}D).`,
    );
  }
}

interface EvalContext {
  fieldArgs?: Set<string>;
}

class Evaluator {
  private readonly defs: Definition[];
  private readonly settings: WorkspaceSettings;
  private readonly groups = new Map<string, Definition[]>();
  private readonly results = new Map<string, DefinitionResult>();
  private readonly values = new Map<string, Value>();
  private readonly visiting = new Set<string>();
  private readonly paramScope: Record<string, number> = {};
  private readonly order: string[] = [];

  constructor(defs: Definition[], settings: WorkspaceSettings) {
    this.defs = defs;
    this.settings = settings;

    for (const def of defs) {
      const info = parseLhs(def.lhs);
      if (info.ok) {
        const list = this.groups.get(info.name) ?? [];
        list.push(def);
        this.groups.set(info.name, list);
      }
    }

    for (const def of defs) {
      if (!def.param) continue;
      const info = parseLhs(def.lhs);
      if (!info.ok || info.args || RESERVED_NAMES.has(info.name)) continue;
      if ((this.groups.get(info.name)?.length ?? 0) !== 1) continue;
      if (Number.isFinite(def.param.value)) this.paramScope[info.name] = def.param.value;
    }
  }

  run(): EngineResult {
    const results: Record<string, DefinitionResult> = {};
    for (const def of this.defs) {
      const result = this.evalDef(def);
      results[def.id] = result;
      this.order.push(def.id);
    }
    return { results, order: this.order };
  }

  private errorResult(def: Definition, error: string, kind?: EngineKind): DefinitionResult {
    const info = parseLhs(def.lhs);
    const looksLikeMatrix = /^\s*(?:\[\s*\[|\()\s*(?:\[|\()/.test(def.expression);
    const inferred: EngineKind =
      kind ??
      (def.param
        ? "param"
        : info.ok && info.args
          ? "field"
          : looksLikeMatrix
            ? "matrix"
            : "scalar");
    const leadingName = /^([A-Za-z][A-Za-z0-9_]*)/.exec(def.lhs.trim())?.[1];
    return {
      id: def.id,
      name: info.ok ? info.name : (leadingName ?? def.lhs),
      lhs: def.lhs,
      input: inputOf(def),
      kind: inferred,
      status: "error",
      error,
      paramValue: def.param?.value,
    };
  }

  private evalDef(def: Definition): DefinitionResult {
    const cached = this.results.get(def.id);
    if (cached) return cached;

    if (this.visiting.has(def.id)) {
      throw new CalcError("Circular reference detected.");
    }

    const info = parseLhs(def.lhs);
    if (!info.ok) {
      const res = this.errorResult(def, info.error);
      this.results.set(def.id, res);
      return res;
    }
    if (RESERVED_NAMES.has(info.name)) {
      const res = this.errorResult(def, `“${info.name}” is reserved. Pick another name.`);
      this.results.set(def.id, res);
      return res;
    }
    const group = this.groups.get(info.name) ?? [];
    if (group.length > 1) {
      const res = this.errorResult(def, `“${info.name}” is defined more than once.`);
      this.results.set(def.id, res);
      return res;
    }

    this.visiting.add(def.id);
    try {
      const result = def.param
        ? this.evalParam(def, info)
        : info.args
          ? this.evalField(def, info)
          : this.evalValueDef(def, info);
      this.results.set(def.id, result);
      return result;
    } catch (error) {
      const message = error instanceof CalcError ? error.message : "Could not evaluate this expression.";
      const res = this.errorResult(def, message, info.args ? "field" : undefined);
      this.results.set(def.id, res);
      return res;
    } finally {
      this.visiting.delete(def.id);
    }
  }

  private evalParam(def: Definition, info: Extract<LhsInfo, { ok: true }>): DefinitionResult {
    if (info.args) throw new CalcError("A parameter must have a simple name, not field arguments.");
    const value = def.param?.value;
    if (value === undefined || !Number.isFinite(value)) {
      throw new CalcError("This parameter needs a finite numeric value.");
    }
    const comp = node.sym(info.name);
    const valueNode: ScalarValue = { kind: "scalar", comp, guards: [] };
    this.values.set(def.id, valueNode);
    return {
      id: def.id,
      name: info.name,
      lhs: def.lhs,
      input: inputOf(def),
      kind: "param",
      status: "ok",
      numeric: value,
      paramValue: value,
      display: {
        tex: safeTex(comp),
        plain: info.name,
        numericText: formatNumber(value),
        showApprox: false,
      },
    };
  }

  private evalValueDef(def: Definition, info: Extract<LhsInfo, { ok: true }>): DefinitionResult {
    if (!def.expression.trim()) throw new CalcError("Enter an expression on the right.");
    const value = this.evaluateRhs(def.expression, {});
    if (value.kind === "field") throw fieldUsageError();
    this.values.set(def.id, value);

    if (value.kind === "matrix") {
      const numeric = this.numericMatrix(value.entries, value.guards);
      return {
        id: def.id,
        name: info.name,
        lhs: def.lhs,
        input: inputOf(def),
        kind: "matrix",
        status: "ok",
        matrix: { rows: value.rows, cols: value.cols },
        numeric,
        display: matrixDisplay(value.entries, numeric),
      };
    }

    if (value.kind === "scalar") {
      const numeric = this.numericValue([value.comp], value.guards) as number;
      const display = scalarDisplay(value.comp, numeric);
      return {
        id: def.id,
        name: info.name,
        lhs: def.lhs,
        input: inputOf(def),
        kind: "scalar",
        status: "ok",
        numeric,
        display,
      };
    }

    const numeric = this.numericValue(value.comps, value.guards) as number[];
    const display = vectorDisplay(value.comps, numeric);
    return {
      id: def.id,
      name: info.name,
      lhs: def.lhs,
      input: inputOf(def),
      kind: "vector",
      status: "ok",
      dim: value.dim,
      numeric,
      display,
    };
  }

  private evalField(def: Definition, info: Extract<LhsInfo, { ok: true }>): DefinitionResult {
    const args = info.args!;
    const domainDim = args.length as 2 | 3;
    if (!def.expression.trim()) throw new CalcError("Enter a vector expression for the field.");
    const value = this.evaluateRhs(def.expression, { fieldArgs: new Set(args) });
    if (value.kind === "field") throw fieldUsageError();
    if (value.kind !== "vector") {
      throw new CalcError(`A field must return a vector with ${domainDim} components.`);
    }
    if (value.dim !== domainDim) {
      throw new CalcError(
        `A ${domainDim}D field must return a ${domainDim}D vector (got a ${value.dim}D vector).`,
      );
    }
    this.values.set(def.id, value);

    // Fields are formulas, not single values, so no numeric approximation is
    // attached. A field may also be undefined at the origin (unit((x, y))).
    const display = vectorDisplay(value.comps, null);
    const sample = this.makeSampler(args, value);
    return {
      id: def.id,
      name: info.name,
      lhs: def.lhs,
      input: inputOf(def),
      kind: "field",
      status: "ok",
      dim: domainDim,
      numeric: null,
      display,
      sample,
    };
  }

  private makeSampler(args: string[], value: VectorValue): FieldSampler {
    const components = value.comps.map((comp) => comp.compile());
    const guards = value.guards.map((guard) => ({ ...guard, compiled: guard.node.compile() }));
    const baseScope = { ...this.paramScope };

    return {
      domainDim: args.length as 2 | 3,
      outputDim: value.dim,
      args,
      sample: (coords: number[]) => {
        const scope: Record<string, number> = { ...baseScope };
        args.forEach((arg, index) => {
          scope[arg] = coords[index];
        });
        try {
          for (const guard of guards) {
            const guardValue = realNumber(guard.compiled.evaluate(scope), guard.message);
            if (guardValue === 0) throw new CalcError(guard.message);
          }
          return components.map((component) =>
            realNumber(component.evaluate(scope), "This expression is undefined at this point."),
          );
        } catch {
          return null;
        }
      },
    };
  }

  private evaluateRhs(expression: string, ctx: EvalContext): Value {
    let parsed: MathNode;
    try {
      parsed = parse(normalizeExpression(expression));
    } catch (error) {
      const message = error instanceof Error ? error.message : "Syntax error.";
      throw new CalcError(cleanSyntaxMessage(message));
    }
    return this.evalNode(parsed, ctx);
  }

  private numericValue(comps: MathNode[], guards: DomainGuard[], extraScope: Record<string, number> = {}): number | number[] {
    const scope = { ...this.paramScope, ...extraScope };
    try {
      for (const guard of guards) {
        const value = realNumber(guard.node.compile().evaluate(scope), guard.message);
        if (value === 0) throw new CalcError(guard.message);
      }
      const values = comps.map((comp) =>
        realNumber(comp.compile().evaluate(scope), "This expression is undefined for the current values."),
      );
      return values.length === 1 ? values[0] : values;
    } catch (error) {
      if (error instanceof CalcError) throw error;
      throw new CalcError("This expression is undefined for the current values.");
    }
  }

  private numericMatrix(entries: MathNode[][], guards: DomainGuard[]): number[][] {
    const scope = { ...this.paramScope };
    try {
      for (const guard of guards) {
        const value = realNumber(guard.node.compile().evaluate(scope), guard.message);
        if (value === 0) throw new CalcError(guard.message);
      }
      return entries.map((row) =>
        row.map((entry) =>
          realNumber(
            entry.compile().evaluate(scope),
            "This matrix is undefined for the current values.",
          ),
        ),
      );
    } catch (error) {
      if (error instanceof CalcError) throw error;
      throw new CalcError("This matrix is undefined for the current values.");
    }
  }

  private resolveSymbol(name: string, ctx: EvalContext): Value {
    if (ctx.fieldArgs?.has(name)) return scalar(node.sym(name));
    if (CONSTANT_NAMES.has(name)) return scalar(node.sym(name));

    const group = this.groups.get(name);
    if (!group || group.length === 0) {
      const hint = name.length === 1 && "xyz".includes(name)
        ? " Coordinates like x and y are only available inside a field definition."
        : "";
      if (VECTOR_FUNCTIONS.has(name) || SCALAR_FUNCTIONS.has(name) || MATRIX_FUNCTIONS.has(name)) {
        throw new CalcError(`“${name}” is a function. Use it as ${name}(...).`);
      }
      throw new CalcError(`Unknown name “${name}”.${hint}`);
    }
    if (group.length > 1) throw new CalcError(`“${name}” is defined more than once.`);

    const target = group[0];
    const result = this.evalDef(target);
    if (result.status === "error") {
      throw new CalcError(`“${name}” is invalid: ${result.error}`);
    }
    if (result.kind === "field") {
      return { kind: "field", defId: target.id, name };
    }
    const value = this.values.get(target.id);
    if (!value) throw new CalcError(`“${name}” could not be evaluated.`);
    return value;
  }

  private evalNode(ast: MathNode, ctx: EvalContext): Value {
    const typed = ast as unknown as {
      type: string;
      value?: unknown;
      name?: string;
      content?: MathNode;
      args?: MathNode[];
      fn?: MathNode | string;
      op?: string;
      items?: MathNode[];
    };

    switch (typed.type) {
      case "ConstantNode": {
        if (typeof typed.value !== "number" || !Number.isFinite(typed.value)) {
          throw new CalcError("Only real numbers and vectors can be used.");
        }
        return scalar(node.num(typed.value));
      }
      case "ParenthesisNode": {
        return this.evalNode(typed.content!, ctx);
      }
      case "SymbolNode": {
        return this.resolveSymbol(typed.name ?? "", ctx);
      }
      case "ArrayNode": {
        const items = typed.items ?? [];
        const isArray = (item: MathNode) =>
          (item as unknown as { type?: string }).type === "ArrayNode";
        const rowFlags = items.map(isArray);

        if (rowFlags.some(Boolean)) {
          if (!rowFlags.every(Boolean)) {
            throw new CalcError(
              "A matrix literal must contain only rows, like [[1, 2], [3, 4]]. Mixing rows and single numbers isn't supported.",
            );
          }
          if (items.length < 2 || items.length > 4) {
            throw new CalcError(
              `A matrix must have 2 to 4 rows; this one has ${items.length}.`,
            );
          }
          const rows: MathNode[][] = [];
          const guards: DomainGuard[] = [];
          for (const rowNode of items) {
            const rowItems = (rowNode as unknown as { items?: MathNode[] }).items ?? [];
            if (rowItems.length < 2 || rowItems.length > 4) {
              throw new CalcError(
                `Each matrix row must have 2 to 4 numbers; this row has ${rowItems.length}.`,
              );
            }
            if (rows.length > 0 && rowItems.length !== rows[0].length) {
              throw new CalcError(
                "Every row of a matrix must have the same number of entries.",
              );
            }
            const rowValues: MathNode[] = [];
            for (const rowItem of rowItems) {
              if (isArray(rowItem)) {
                throw new CalcError("Nested matrices aren't supported.");
              }
              const value = this.evalNode(rowItem, ctx);
              if (value.kind === "field") throw fieldUsageError();
              if (value.kind !== "scalar") {
                throw new CalcError("Matrix entries must be scalar values.");
              }
              rowValues.push(value.comp);
              guards.push(...value.guards);
            }
            rows.push(rowValues);
          }
          return matrix(rows, guards);
        }

        const items2 = items;
        if (items2.length !== 2 && items2.length !== 3) {
          throw new CalcError(
            `A vector must have 2 or 3 components; this one has ${items2.length}.`,
          );
        }
        const comps: MathNode[] = [];
        const guards: DomainGuard[] = [];
        items2.forEach((item, index) => {
          const value = this.evalNode(item, ctx);
          if (value.kind === "field") throw fieldUsageError();
          if (value.kind !== "scalar") {
            throw new CalcError(
              `Component ${index + 1} is a ${valueKindName(value)}. Nested vectors aren't supported.`,
            );
          }
          comps.push(value.comp);
          guards.push(...value.guards);
        });
        return vector(comps, guards);
      }
      case "OperatorNode": {
        return this.evalOperator(typed.args ?? [], typed.op ?? "", ctx);
      }
      case "FunctionNode": {
        return this.evalFunction(typed, ctx);
      }
      default: {
        throw new CalcError("This kind of expression isn't supported here. Use numbers, vectors, and vector functions.");
      }
    }
  }

  private evalOperator(args: MathNode[], op: string, ctx: EvalContext): Value {
    if (args.length === 1) {
      const operand = this.evalNode(args[0], ctx);
      if (operand.kind === "field") throw fieldUsageError();
      if (op === "+") return operand;
      if (op === "-") {
        if (operand.kind === "scalar") {
          return scalar(node.op("-", "unaryMinus", [operand.comp]), operand.guards);
        }
        if (operand.kind === "matrix") {
          return matrix(
            operand.entries.map((row) =>
              row.map((entry) => node.op("-", "unaryMinus", [entry])),
            ),
            operand.guards,
          );
        }
        return vector(
          operand.comps.map((comp) => node.op("-", "unaryMinus", [comp])),
          operand.guards,
        );
      }
      throw new CalcError(`Operator “${op}” isn't supported in vector expressions.`);
    }

    if (args.length !== 2) throw new CalcError("This operator isn't supported in vector expressions.");
    const left = this.evalNode(args[0], ctx);
    const right = this.evalNode(args[1], ctx);
    if (left.kind === "field" || right.kind === "field") throw fieldUsageError();
    if (left.kind === "matrix" || right.kind === "matrix") {
      return this.evalMatrixOperator(op, left, right);
    }

    switch (op) {
      case "+":
      case "-": {
        const fn = op === "+" ? "add" : "subtract";
        const guards = [...left.guards, ...right.guards];
        if (left.kind === "scalar" && right.kind === "scalar") {
          return scalar(node.op(op, fn, [left.comp, right.comp]), guards);
        }
        if (left.kind === "vector" && right.kind === "vector") {
          expectSameDim(left, right, `Vector ${op === "+" ? "addition" : "subtraction"}`);
          return vector(
            left.comps.map((comp, i) => node.op(op, fn, [comp, right.comps[i]])),
            guards,
          );
        }
        throw new CalcError(
          op === "+"
            ? "Can't add a scalar and a vector. Multiply the vector by the scalar instead."
            : "Can't subtract a scalar and a vector.",
        );
      }
      case "*": {
        const guards = [...left.guards, ...right.guards];
        if (left.kind === "scalar" && right.kind === "scalar") {
          return scalar(node.op("*", "multiply", [left.comp, right.comp]), guards);
        }
        if (left.kind === "scalar" && right.kind === "vector") {
          return vector(
            right.comps.map((comp) => node.op("*", "multiply", [left.comp, comp])),
            guards,
          );
        }
        if (left.kind === "vector" && right.kind === "scalar") {
          return vector(
            left.comps.map((comp) => node.op("*", "multiply", [comp, right.comp])),
            guards,
          );
        }
        throw new CalcError(
          "Can't multiply two vectors directly. Use dot(u, v), cross(u, v), or scale one by a scalar.",
        );
      }
      case "/": {
        const denominator = expectScalar(right, "Division");
        const guards = [
          ...left.guards,
          ...denominator.guards,
          { node: denominator.comp, message: "Division by zero is undefined." },
        ];
        if (left.kind === "scalar") {
          return scalar(node.op("/", "divide", [left.comp, denominator.comp]), guards);
        }
        return vector(
          left.comps.map((comp) => node.op("/", "divide", [comp, denominator.comp])),
          guards,
        );
      }
      case "^": {
        const base = expectScalar(left, "Exponentiation");
        const exponent = expectScalar(right, "Exponentiation");
        return scalar(node.op("^", "pow", [base.comp, exponent.comp]), [
          ...base.guards,
          ...exponent.guards,
        ]);
      }
      default: {
        throw new CalcError(`Operator “${op || "unknown"}” isn't supported in vector expressions.`);
      }
    }
  }

  private evalMatrixOperator(op: string, left: Value, right: Value): Value {
    if (left.kind === "field" || right.kind === "field") throw fieldUsageError();

    if (op === "+" || op === "-") {
      const verb = op === "+" ? "add" : "subtract";
      if (left.kind !== "matrix" || right.kind !== "matrix") {
        const other = left.kind === "matrix" ? right : left;
        throw new CalcError(
          `Can't ${verb} a matrix and a ${valueKindName(other)}. Matrices only combine with matrices of the same size.`,
        );
      }
      if (left.rows !== right.rows || left.cols !== right.cols) {
        throw new CalcError(
          `Matrix ${op === "+" ? "addition" : "subtraction"} needs matrices of the same size (got ${left.rows}×${left.cols} and ${right.rows}×${right.cols}).`,
        );
      }
      const fn = op === "+" ? "add" : "subtract";
      return matrix(
        left.entries.map((row, rowIndex) =>
          row.map((entry, colIndex) =>
            node.op(op, fn, [entry, right.entries[rowIndex][colIndex]]),
          ),
        ),
        [...left.guards, ...right.guards],
      );
    }

    if (op === "*") {
      const guards = [...left.guards, ...right.guards];
      if (left.kind === "matrix" && right.kind === "scalar") {
        return matrix(
          left.entries.map((row) =>
            row.map((entry) => node.op("*", "multiply", [entry, right.comp])),
          ),
          guards,
        );
      }
      if (left.kind === "scalar" && right.kind === "matrix") {
        return matrix(
          right.entries.map((row) =>
            row.map((entry) => node.op("*", "multiply", [left.comp, entry])),
          ),
          guards,
        );
      }
      if (left.kind === "matrix" && right.kind === "matrix") {
        if (left.cols !== right.rows) {
          throw new CalcError(
            `Matrix multiplication needs the left column count to match the right row count (got ${left.rows}×${left.cols} and ${right.rows}×${right.cols}).`,
          );
        }
        return matrix(multiplyMatrixNodes(left.entries, right.entries), guards);
      }
      if (left.kind === "matrix" && right.kind === "vector") {
        return matrixTimesVector(left, right, "Matrix × vector");
      }
      if (left.kind === "vector" && right.kind === "matrix") {
        throw new CalcError(
          "Can't multiply a vector by a matrix on the right. Put the matrix first, for example M * v, or use transform(M, v).",
        );
      }
      throw new CalcError("This matrix multiplication isn't supported.");
    }

    if (op === "/") {
      if (left.kind === "matrix" && right.kind === "scalar") {
        return matrix(
          left.entries.map((row) =>
            row.map((entry) => node.op("/", "divide", [entry, right.comp])),
          ),
          [
            ...left.guards,
            ...right.guards,
            { node: right.comp, message: "Division by zero is undefined." },
          ],
        );
      }
      if (right.kind === "matrix") {
        throw new CalcError("Can't divide by a matrix. Multiply by inv(M) instead.");
      }
      throw new CalcError("Unsupported matrix division.");
    }

    throw new CalcError(`Operator “${op || "unknown"}” isn't supported for matrices.`);
  }

  private evalFunction(
    functionNode: { fn?: MathNode | string; args?: MathNode[] },
    ctx: EvalContext,
  ): Value {
    const fnNode = functionNode.fn;
    let name: string | null = null;
    if (typeof fnNode === "string") name = fnNode;
    else if (fnNode && (fnNode as unknown as { type: string }).type === "SymbolNode") {
      name = (fnNode as unknown as { name: string }).name;
    }
    if (!name) {
      throw new CalcError("Only simple named functions like norm(v) are supported.");
    }

    const argNodes = functionNode.args ?? [];
    const args = argNodes.map((arg) => this.evalNode(arg, ctx));
    if (args.some((arg) => arg.kind === "field")) throw fieldUsageError();

    const requireArity = (min: number, max = min) => {
      if (args.length < min || args.length > max) {
        throw new CalcError(
          `${name} expects ${min === max ? min : `${min}–${max}`} argument${max === 1 ? "" : "s"} (got ${args.length}).`,
        );
      }
    };

    switch (name) {
      case "dot": {
        requireArity(2);
        const a = expectVector(args[0], "dot");
        const b = expectVector(args[1], "dot");
        expectSameDim(a, b, "dot");
        return scalar(dotNode(a.comps, b.comps), [...a.guards, ...b.guards]);
      }
      case "cross": {
        requireArity(2);
        const a = expectVector(args[0], "cross");
        const b = expectVector(args[1], "cross");
        expectSameDim(a, b, "cross");
        const guards = [...a.guards, ...b.guards];
        if (a.dim === 2) {
          return scalar(
            node.op("-", "subtract", [
              node.op("*", "multiply", [a.comps[0], b.comps[1]]),
              node.op("*", "multiply", [a.comps[1], b.comps[0]]),
            ]),
            guards,
          );
        }
        return vector(crossNode(a.comps, b.comps), guards);
      }
      case "norm":
      case "magnitude": {
        requireArity(1);
        const v = expectVector(args[0], name);
        return scalar(normNode(v.comps), v.guards);
      }
      case "abs": {
        requireArity(1);
        if (args[0].kind === "vector") {
          return scalar(normNode(args[0].comps), args[0].guards);
        }
        return this.callScalarFunction(name, args);
      }
      case "unit":
      case "normalize": {
        requireArity(1);
        const v = expectVector(args[0], name);
        const length = normNode(v.comps);
        return vector(
          v.comps.map((comp) => node.op("/", "divide", [comp, length])),
          [...v.guards, { node: length, message: "The zero vector has no direction, so it can't be normalized." }],
        );
      }
      case "angle": {
        requireArity(2);
        const a = expectVector(args[0], "angle");
        const b = expectVector(args[1], "angle");
        expectSameDim(a, b, "angle");
        const lenA = normNode(a.comps);
        const lenB = normNode(b.comps);
        const ratio = node.op("/", "divide", [dotNode(a.comps, b.comps), node.op("*", "multiply", [lenA, lenB])]);
        const clamped = node.fn("min", [
          node.num(1),
          node.fn("max", [node.num(-1), ratio]),
        ]);
        let angle = node.fn("acos", [clamped]);
        if (this.settings.angleUnit === "deg") {
          angle = node.op("*", "multiply", [
            angle,
            node.op("/", "divide", [node.num(180), node.sym("pi")]),
          ]);
        }
        return scalar(angle, [
          ...a.guards,
          ...b.guards,
          { node: lenA, message: "The angle is undefined when a vector is zero." },
          { node: lenB, message: "The angle is undefined when a vector is zero." },
        ]);
      }
      case "proj":
      case "projection": {
        requireArity(2);
        const u = expectVector(args[0], name);
        const v = expectVector(args[1], name);
        expectSameDim(u, v, name);
        const vv = dotNode(v.comps, v.comps);
        const factor = node.op("/", "divide", [dotNode(u.comps, v.comps), vv]);
        return vector(
          v.comps.map((comp) => node.op("*", "multiply", [factor, comp])),
          [
            ...u.guards,
            ...v.guards,
            { node: vv, message: "Can't project onto the zero vector." },
          ],
        );
      }
      case "comp":
      case "component": {
        requireArity(2);
        const u = expectVector(args[0], name);
        const v = expectVector(args[1], name);
        expectSameDim(u, v, name);
        const length = normNode(v.comps);
        return scalar(
          node.op("/", "divide", [dotNode(u.comps, v.comps), length]),
          [
            ...u.guards,
            ...v.guards,
            { node: length, message: "The component along the zero vector is undefined." },
          ],
        );
      }
      case "apply":
      case "transform": {
        requireArity(2);
        const m = expectMatrix(args[0], name);
        const v = expectVector(args[1], name);
        return matrixTimesVector(m, v, name);
      }
      case "det": {
        requireArity(1);
        const m = expectMatrix(args[0], "det");
        if (m.rows !== m.cols) {
          throw new CalcError(`det expects a square matrix, but received a ${m.rows}×${m.cols} matrix.`);
        }
        return scalar(determinantNode(m.entries), m.guards);
      }
      case "transpose": {
        requireArity(1);
        const m = expectMatrix(args[0], "transpose");
        const entries = Array.from({ length: m.cols }, (_, row) =>
          Array.from({ length: m.rows }, (_, col) => m.entries[col][row]),
        );
        return matrix(entries, m.guards);
      }
      case "inv": {
        requireArity(1);
        const m = expectMatrix(args[0], "inv");
        if (m.rows !== m.cols) {
          throw new CalcError(`inv expects a square matrix, but received a ${m.rows}×${m.cols} matrix.`);
        }
        return inverseMatrix(m);
      }
      case "identity": {
        requireArity(1);
        const countArg = expectScalar(args[0], "identity");
        const count = this.numericValue([countArg.comp], countArg.guards) as number;
        if (!Number.isInteger(count) || count < 2 || count > 4) {
          throw new CalcError("identity(n) needs a whole number from 2 to 4.");
        }
        const entries = Array.from({ length: count }, (_, row) =>
          Array.from({ length: count }, (_, col) => node.num(row === col ? 1 : 0)),
        );
        return matrix(entries, []);
      }
      case "rotation":
      case "rot": {
        requireArity(1);
        const angle = expectScalar(args[0], name);
        const radians =
          this.settings.angleUnit === "deg"
            ? node.op("*", "multiply", [
                angle.comp,
                node.op("/", "divide", [node.sym("pi"), node.num(180)]),
              ])
            : angle.comp;
        const cos = node.fn("cos", [radians]);
        const sin = node.fn("sin", [radians]);
        return matrix(
          [
            [cos, node.op("-", "unaryMinus", [sin])],
            [sin, node.fn("cos", [radians])],
          ],
          angle.guards,
        );
      }
      case "translate":
      case "translation": {
        requireArity(2);
        const dx = expectScalar(args[0], name);
        const dy = expectScalar(args[1], name);
        return matrix(
          [
            [node.num(1), node.num(0), dx.comp],
            [node.num(0), node.num(1), dy.comp],
            [node.num(0), node.num(0), node.num(1)],
          ],
          [...dx.guards, ...dy.guards],
        );
      }
      case "scale":
      case "scaling": {
        requireArity(2, 3);
        const values = args.map((arg) => expectScalar(arg, name));
        const guards = values.flatMap((value) => value.guards);
        if (values.length === 2) {
          return matrix(
            [
              [values[0].comp, node.num(0)],
              [node.num(0), values[1].comp],
            ],
            guards,
          );
        }
        return matrix(
          [
            [values[0].comp, node.num(0), node.num(0)],
            [node.num(0), values[1].comp, node.num(0)],
            [node.num(0), node.num(0), values[2].comp],
          ],
          guards,
        );
      }
      case "shear": {
        requireArity(2);
        const kx = expectScalar(args[0], "shear");
        const ky = expectScalar(args[1], "shear");
        return matrix(
          [
            [node.num(1), kx.comp],
            [ky.comp, node.num(1)],
          ],
          [...kx.guards, ...ky.guards],
        );
      }
      default: {
        if (VECTOR_FUNCTIONS.has(name)) {
          throw new CalcError(`${name} received arguments of the wrong type.`);
        }
        if (MATRIX_FUNCTIONS.has(name)) {
          throw new CalcError(`${name} received arguments of the wrong type.`);
        }
        if (!SCALAR_FUNCTIONS.has(name)) {
          const group = this.groups.get(name);
          if (group && group.length === 1) {
            const target = this.evalDef(group[0]);
            if (target.kind === "field") {
              throw new CalcError(
                `Vector field “${name}” can't be called in an expression. Plot it directly.`,
              );
            }
          }
          throw new CalcError(`Unknown function “${name}”.`);
        }
        return this.callScalarFunction(name, args);
      }
    }
  }

  private callScalarFunction(name: string, args: Value[]): ScalarValue {
    if (name === "abs") {
      const only = args[0];
      if (only.kind === "field") throw fieldUsageError();
      if (only.kind !== "scalar") throw new CalcError("abs expects a scalar or a vector.");
      return scalar(node.fn("abs", [only.comp]), only.guards);
    }
    if (args.length === 0) throw new CalcError(`${name} expects at least one argument.`);
    const scalars = args.map((arg) => expectScalar(arg, name));
    return scalar(
      node.fn(name, scalars.map((arg) => arg.comp)),
      scalars.flatMap((arg) => arg.guards),
    );
  }
}

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------

function inputOf(def: Definition): string {
  return `${def.lhs} = ${def.param ? formatNumber(def.param.value) : def.expression}`;
}

function cleanSyntaxMessage(message: string): string {
  if (/Parenthesis \) expected|Unexpected end/.test(message)) return "There's an unfinished parenthesis or bracket.";
  if (/Unexpected operator|Unexpected part/.test(message)) return "Check the operators and commas in this expression.";
  if (/Value expected/.test(message)) return "A value is missing somewhere in this expression.";
  return `Syntax error: ${message}`;
}

function realNumber(value: unknown, message: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new CalcError(message);
  }
  return Object.is(value, -0) ? 0 : value;
}

/** Formats a number compactly with up to seven significant digits. */
export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return "undefined";
  if (value === 0) return "0";
  const abs = Math.abs(value);
  if (abs >= 1e9 || abs < 1e-6) {
    return value
      .toExponential(5)
      .replace(/\.?0+e/, "e")
      .replace("e+", "e");
  }
  const fixed = value.toPrecision(7);
  if (fixed.includes(".") && !fixed.includes("e")) {
    return fixed.replace(/\.?0+$/, "");
  }
  return fixed;
}

function safeSimplify(comp: MathNode): MathNode {
  try {
    return simplify(comp);
  } catch {
    return comp;
  }
}

function safeText(comp: MathNode): string {
  try {
    return comp.toString();
  } catch {
    return "?";
  }
}

function safeTex(comp: MathNode): string | null {
  try {
    return comp.toTex({ parenthesis: "auto" });
  } catch {
    return null;
  }
}

function tupleTex(comps: MathNode[]): string | null {
  if (comps.some((comp) => safeTex(comp) === null)) return null;
  const parts = comps.map((comp) => safeTex(comp) as string).join(",\\; ");
  return `\\left( ${parts} \\right)`;
}

function scalarDisplay(raw: MathNode, numeric: number): DisplayResult {
  const simplified = safeSimplify(raw);
  let plain = safeText(simplified);
  let tex = safeTex(simplified);
  const numericText = formatNumber(numeric);
  // Symbolic simplifiers sometimes turn numeric function evaluations into
  // long unreadable fractions such as 141.3716694115407 / pi. When the whole
  // result is numeric and the simplified form is a long decimal expression,
  // prefer the readable numeric value as the primary display.
  if (plain.length > 8 && /\d\.\d{7,}/.test(plain)) {
    plain = numericText;
    tex = numericText;
  }
  return {
    tex,
    plain,
    numericText,
    showApprox: plain !== numericText,
  };
}

function vectorDisplay(rawComps: MathNode[], numeric: number[] | null): DisplayResult {
  const simplified = rawComps.map((comp) => safeSimplify(comp));
  const plain = `(${simplified.map((comp) => safeText(comp)).join(", ")})`;
  const numericText = numeric
    ? `(${numeric.map((value) => formatNumber(value)).join(", ")})`
    : undefined;
  return {
    tex: tupleTex(simplified),
    plain,
    numericText,
    showApprox: numericText !== undefined && plain !== numericText,
  };
}

function symbolNames(comp: MathNode): string[] {
  const found: string[] = [];
  const visit = (current: MathNode) => {
    const typed = current as unknown as {
      type?: string;
      name?: string;
      args?: MathNode[];
      content?: MathNode;
      fn?: MathNode | string;
      items?: MathNode[];
    };
    switch (typed.type) {
      case "SymbolNode":
        if (typed.name) found.push(typed.name);
        break;
      case "OperatorNode":
        (typed.args ?? []).forEach(visit);
        break;
      case "FunctionNode":
        // The function name is not a free variable; only inspect its arguments.
        (typed.args ?? []).forEach(visit);
        break;
      case "ParenthesisNode":
        if (typed.content) visit(typed.content);
        break;
      case "ArrayNode":
        (typed.items ?? []).forEach(visit);
        break;
      default:
        break;
    }
  };
  visit(comp);
  return found;
}

/**
 * Chooses a readable display node for one matrix entry. Expressions containing
 * only constants get clean exact values where floating-point evaluation is
 * essentially zero or an integer (for example cos(π/2) → 0, sin(π/2) → 1).
 * Expressions with parameters or field coordinates stay symbolic.
 */
function displayEntryNode(
  raw: MathNode,
  numeric: number,
): { node: MathNode; plain: string; numericPlain: string } {
  const simplified = safeSimplify(raw);
  const plain = safeText(simplified);
  // Tiny residues from trig functions (cos(π/2) ≈ 6e-17) should read as 0.
  const numericPlain = formatNumber(Math.abs(numeric) < 1e-12 ? 0 : numeric);
  const onlyConstants = symbolNames(simplified).every((name) => CONSTANT_NAMES.has(name));
  if (onlyConstants) {
    if (Math.abs(numeric) < 1e-12) {
      return { node: node.num(0), plain: "0", numericPlain: "0" };
    }
    const rounded = Math.round(numeric);
    if (Math.abs(numeric - rounded) < 1e-12 && Math.abs(rounded) < 1e12) {
      const clean = formatNumber(rounded);
      return { node: node.num(rounded), plain: clean, numericPlain: clean };
    }
  }
  if (plain.length > 8 && /\d\.\d{7,}/.test(plain)) {
    const clean = formatNumber(numeric);
    return { node: node.num(Number(clean)), plain: clean, numericPlain: clean };
  }
  return { node: simplified, plain, numericPlain };
}

function matrixDisplay(rawEntries: MathNode[][], numeric: number[][]): DisplayResult {
  const displayEntries = rawEntries.map((row, rowIndex) =>
    row.map((entry, colIndex) => displayEntryNode(entry, numeric[rowIndex][colIndex])),
  );
  const plain = `[${displayEntries
    .map((row) => `[${row.map((entry) => entry.plain).join(", ")}]`)
    .join(", ")}]`;
  const numericText = `[${displayEntries
    .map((row) => `[${row.map((entry) => entry.numericPlain).join(", ")}]`)
    .join(", ")}]`;

  let tex: string | null = null;
  const texRows: string[] = [];
  let texOk = true;
  for (const row of displayEntries) {
    const cells = row.map((entry) => safeTex(entry.node));
    if (cells.some((cell) => cell === null)) {
      texOk = false;
      break;
    }
    texRows.push(cells.join(" & "));
  }
  if (texOk) tex = `\\begin{pmatrix} ${texRows.join(" \\\\ ")} \\end{pmatrix}`;

  return {
    tex,
    plain,
    numericText,
    showApprox: plain !== numericText,
  };
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

export function evaluateWorkspace(
  definitions: Definition[],
  settings: WorkspaceSettings,
): EngineResult {
  return new Evaluator(definitions, settings).run();
}

/** Returns the value of a vector/scalar result as a numeric array (for plotting). */
export function numericComponents(result: DefinitionResult): number[] | null {
  if (result.status !== "ok" || result.numeric === null || result.numeric === undefined) return null;
  if (Array.isArray(result.numeric)) {
    return result.numeric.every((value) => typeof value === "number")
      ? (result.numeric as number[])
      : null;
  }
  return [result.numeric];
}
