import { ArrowUpRight, BookOpen, ChevronDown, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import type { EngineResult } from "../math/engine";
import { useAppStore, type NewDefinitionKind } from "../store/useAppStore";
import type { WorkspaceDoc } from "../types";
import { DefinitionRow } from "./DefinitionRow";

interface CalcPanelProps {
  workspace: WorkspaceDoc;
  engine: EngineResult;
}

interface FocusRequest {
  id: string;
  selector: string;
}

const SYNTAX_ITEMS: Array<[string, string]> = [
  ["(3, 1)", "2D vector — use three numbers for 3D"],
  ["2a - b", "Scaling and subtraction"],
  ["dot(a, b)", "Dot product → scalar"],
  ["cross(a, b)", "Cross product (2D gives a scalar)"],
  ["norm(v)", "Magnitude; abs(v) also works"],
  ["unit(v)", "Unit vector in the same direction"],
  ["angle(a, b)", "Angle using the workspace unit"],
  ["proj(u, v)", "Projection of u onto v"],
  ["comp(u, v)", "Scalar component of u along v"],
  ["F(x, y) = (-y, x)", "2D vector field; use x, y, z in 3D"],
  ["M = [[0, -1], [1, 0]]", "Matrix (2–4 rows and columns)"],
  ["M * v", "Transform a vector; 3×3 on 2D or 4×4 on 3D is affine"],
  ["det(M)", "Determinant of a square matrix"],
  ["transpose(M)", "Transpose"],
  ["inv(M)", "Inverse of a square matrix"],
  ["identity(2)", "Identity matrix of size 2, 3, or 4"],
  ["rotation(90)", "2×2 rotation (uses the workspace angle unit)"],
  ["translate(2, 3)", "3×3 affine translation matrix"],
  ["scale(2, 3)", "2×2 scaling (or scale(sx, sy, sz) for 3×3)"],
  ["shear(0.5, 0)", "2×2 shear matrix"],
];

export function CalcPanel({ workspace, engine }: CalcPanelProps) {
  const addDefinition = useAppStore((state) => state.addDefinition);
  const select = useAppStore((state) => state.select);
  const selectedId = useAppStore((state) => state.selectedId);
  const [focusRequest, setFocusRequest] = useState<FocusRequest | null>(null);

  useEffect(() => {
    if (!focusRequest) return;
    const row = document.querySelector<HTMLElement>(`[data-def-id="${focusRequest.id}"]`);
    const input = row?.querySelector<HTMLInputElement>(focusRequest.selector);
    if (row) {
      row.scrollIntoView({ block: "nearest" });
      select(focusRequest.id);
    }
    if (input) {
      input.focus();
      input.select?.();
    }
    setFocusRequest(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequest]);

  const add = (kind: NewDefinitionKind) => {
    const id = addDefinition(kind);
    setFocusRequest({ id, selector: kind === "param" ? ".param-value-input" : ".expr-input" });
  };

  const hasDefinitions = workspace.definitions.length > 0;

  return (
    <aside className="calc-panel" aria-label="Calculations">
      <div className="calc-header">
        <div className="calc-heading">
          <div className="calc-title-row">
            <h2>Calculations</h2>
            <span className="count-pill" aria-label={`${workspace.definitions.length} definitions`}>
              {workspace.definitions.length}
            </span>
          </div>
          <p>Define once. Every valid result is linked to the graph.</p>
        </div>
        <div className="add-row" role="group" aria-label="Add a calculation">
          <button
            type="button"
            className="add-btn"
            onClick={() => add("vector")}
            title="Add a vector (2D or 3D depending on its components)"
          >
            <Plus size={14} strokeWidth={2.4} />
            <span>Vector</span>
          </button>
          <button
            type="button"
            className="add-btn"
            onClick={() => add("param")}
            title="Add an adjustable parameter with a slider"
          >
            <Plus size={14} strokeWidth={2.4} />
            <span>Parameter</span>
          </button>
          <button
            type="button"
            className="add-btn"
            onClick={() => add("field")}
            title="Add a vector field. Use F(x, y) or F(x, y, z) as its name."
          >
            <Plus size={14} strokeWidth={2.4} />
            <span>Field</span>
          </button>
          <button
            type="button"
            className="add-btn"
            onClick={() => add("matrix")}
            title="Add a matrix, for example [[0, -1], [1, 0]]"
          >
            <Plus size={14} strokeWidth={2.4} />
            <span>Matrix</span>
          </button>
        </div>
      </div>

      <div className="calc-scroll">
        {hasDefinitions ? (
          <div className="def-list">
            {workspace.definitions.map((def) => (
              <DefinitionRow
                key={def.id}
                def={def}
                result={engine.results[def.id]}
                allDefs={workspace.definitions}
                engine={engine}
                view={workspace.view}
                selected={selectedId === def.id}
              />
            ))}
          </div>
        ) : (
          <div className="sheet-empty">
            <span className="sheet-empty-icon">
              <ArrowUpRight size={22} />
            </span>
            <strong>Start with a vector</strong>
            <p>Add a vector, a parameter, or a field above. Results appear here and on the graph instantly.</p>
          </div>
        )}

        <details className="syntax-help">
          <summary>
            <span className="syntax-summary-left">
              <BookOpen size={15} />
              <span>Syntax &amp; functions</span>
            </span>
            <ChevronDown size={15} className="details-chevron" />
          </summary>
          <div className="syntax-content">
            <dl className="syntax-list">
              {SYNTAX_ITEMS.map(([syntax, description]) => (
                <div key={syntax} className="syntax-item">
                  <dt>
                    <code>{syntax}</code>
                  </dt>
                  <dd>{description}</dd>
                </div>
              ))}
            </dl>
            <div className="syntax-notes">
              <p>
                <strong>Parameters</strong> stay symbolic in formulas. Drag a slider and only numeric
                values and the graph update.
              </p>
              <p>
                <strong>Errors</strong> are local: a broken row never stops unrelated vectors from
                plotting. Rotation and scaling are written as <code>2a</code> and <code>a / 2</code>.
              </p>
              <p>
                <strong>Angles</strong> follow the unit chosen in Plot settings. Vectors of different
                dimensions can't be combined directly.
              </p>
              <p>
                <strong>Matrices</strong> can transform vectors with <code>M * v</code> or{" "}
                <code>transform(M, v)</code>. A 3×3 matrix acts affinely on 2D points and a 4×4
                matrix on 3D points; derived vectors follow their inputs when dragged or when a
                parameter moves.
              </p>
            </div>
          </div>
        </details>
      </div>
    </aside>
  );
}
