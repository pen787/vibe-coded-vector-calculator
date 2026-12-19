export const VECTOR_COLORS = [
  "#0b7a63",
  "#d45d3b",
  "#3f5fbf",
  "#9a4fb5",
  "#b7791f",
  "#0c8696",
  "#c13b63",
  "#5b7f2a",
];

export function makeId(prefix = "id"): string {
  const random =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${random}`;
}

export function nextColor(used: string[]): string {
  const counts = new Map<string, number>();
  for (const color of used) counts.set(color, (counts.get(color) ?? 0) + 1);
  let best = VECTOR_COLORS[0];
  let bestCount = Number.POSITIVE_INFINITY;
  for (const color of VECTOR_COLORS) {
    const count = counts.get(color) ?? 0;
    if (count < bestCount) {
      best = color;
      bestCount = count;
    }
  }
  return best;
}
