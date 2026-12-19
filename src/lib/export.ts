import type { EngineResult } from "../math/engine";
import { formatNumber } from "../math/engine";
import type { WorkspaceDoc } from "../types";
import { serializeWorkspace } from "./schema";

export function safeFilename(name: string): string {
  const cleaned = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || "resultant-workspace";
}

export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Give the browser a moment to start the download before revoking the URL.
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function workspaceJsonBlob(workspace: WorkspaceDoc): Blob {
  return new Blob([serializeWorkspace(workspace)], { type: "application/json" });
}

export function svgBlob(svg: string): Blob {
  return new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
}

function csvCell(value: string): string {
  if (/[",\n\r]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

export function buildResultsCsv(workspace: WorkspaceDoc, engine: EngineResult): string {
  const header = ["name", "type", "input", "symbolic", "numeric", "magnitude", "error"];
  const rows: string[][] = [header];
  for (const def of workspace.definitions) {
    const result = engine.results[def.id];
    if (!result) continue;
    let type: string = result.kind;
    if (result.kind === "vector" && result.dim) type = `${result.dim}D vector`;
    else if (result.kind === "field" && result.dim) type = `${result.dim}D vector field`;
    else if (result.kind === "matrix" && result.matrix) type = `${result.matrix.rows}×${result.matrix.cols} matrix`;
    else if (result.kind === "scalar") type = "scalar";
    else if (result.kind === "param") type = "parameter";

    const input = def.param ? `${def.lhs} = ${formatNumber(def.param.value)}` : `${def.lhs} = ${def.expression}`;
    let numeric = "";
    let magnitude = "";
    if (result.status === "ok" && result.numeric !== null && result.numeric !== undefined) {
      if (Array.isArray(result.numeric)) {
        if (result.kind === "matrix") {
          const grid = result.numeric as number[][];
          numeric = `[${grid
            .map((row) => `[${row.map((value) => formatNumber(value)).join(", ")}]`)
            .join(", ")}]`;
        } else {
          const values = result.numeric as number[];
          numeric = `(${values.map((value) => formatNumber(value)).join(", ")})`;
          magnitude = formatNumber(Math.hypot(...values));
        }
      } else {
        numeric = formatNumber(result.numeric as number);
      }
    }
    rows.push([
      result.name,
      type,
      input,
      result.display?.plain ?? "",
      numeric,
      magnitude,
      result.error ?? "",
    ]);
  }
  return rows
    .map((row) => row.map((cell) => csvCell(cell)).join(","))
    .join("\r\n");
}
