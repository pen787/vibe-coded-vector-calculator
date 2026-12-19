import { formatNumber } from "../math/engine";

const NUMBER = "[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?";
const TUPLE_PATTERN = new RegExp(
  `^\\(\\s*(${NUMBER})\\s*,\\s*(${NUMBER})(?:\\s*,\\s*(${NUMBER}))?\\s*\\)$`,
);

/**
 * Parses a vector expression that is a plain numeric tuple, such as
 * "(3, 1)" or "(-1.5, 2, 0)". Derived expressions like "a + b" return null:
 * they have no independent handle and move through their inputs instead.
 */
export function parseLiteralVector(expression: string): number[] | null {
  const match = TUPLE_PATTERN.exec(expression.trim());
  if (!match) return null;
  const values = [match[1], match[2], match[3]]
    .filter((part): part is string => part !== undefined)
    .map(Number);
  if (values.length < 2 || values.length > 3) return null;
  if (values.some((value) => !Number.isFinite(value))) return null;
  return values.map((value) => (Object.is(value, -0) ? 0 : value));
}

/** Formats components as a tuple literal that parseLiteralVector accepts. */
export function formatVectorLiteral(values: number[]): string {
  return `(${values.map((value) => formatNumber(Object.is(value, -0) ? 0 : value)).join(", ")})`;
}

/**
 * Snaps a world-space coordinate to the nearest multiple of step. Offsets are
 * allowed (for example anchoring a vector at another tip): only the position
 * being dragged is rounded. Returns a normal number with float noise removed.
 */
export function snapToStep(value: number, step: number, enabled: boolean): number {
  if (!enabled || !Number.isFinite(step) || step <= 0) {
    return cleanFloat(value);
  }
  const snapped = Math.round(value / step) * step;
  return cleanFloat(snapped);
}

/** Removes tiny floating-point residue such as 0.30000000000000004 and -0. */
export function cleanFloat(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const cleaned = Number(value.toFixed(10));
  return Object.is(cleaned, -0) || Math.abs(cleaned) < 1e-12 ? 0 : cleaned;
}

export function clampGizmoStep(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  return Math.min(1000, Math.max(0.001, cleanFloat(value)));
}
