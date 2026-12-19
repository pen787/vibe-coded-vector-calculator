import {
  AlertCircle,
  Eye,
  EyeOff,
  MoveUpRight,
  SlidersHorizontal,
  Table2,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { formatNumber, parseLhs, type DefinitionResult, type EngineResult } from "../math/engine";
import { anchorOptions } from "../plot/plotData";
import { useAppStore } from "../store/useAppStore";
import type { Definition, ViewMode } from "../types";
import { MathTex } from "./MathTex";

interface DefinitionRowProps {
  def: Definition;
  result: DefinitionResult | undefined;
  allDefs: Definition[];
  engine: EngineResult;
  view: ViewMode;
  selected: boolean;
}

interface NumberDraftInputProps {
  value: number;
  onCommit: (value: number) => void;
  ariaLabel: string;
  className?: string;
  step?: number | "any";
}

/** Numeric input that allows free-form typing and commits only finite values. */
function NumberDraftInput({ value, onCommit, ariaLabel, className, step = "any" }: NumberDraftInputProps) {
  const [draft, setDraft] = useState(formatNumber(value));
  const focusedRef = useRef(false);
  const latestValueRef = useRef(value);
  latestValueRef.current = value;

  useEffect(() => {
    if (!focusedRef.current) setDraft(formatNumber(value));
  }, [value]);

  const parse = (raw: string): number | null => {
    if (raw.trim() === "") return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : null;
  };

  return (
    <input
      type="number"
      inputMode="decimal"
      className={`num-input ${className ?? ""}`}
      value={draft}
      step={step}
      aria-label={ariaLabel}
      onFocus={() => {
        focusedRef.current = true;
      }}
      onChange={(event) => {
        const raw = event.target.value;
        setDraft(raw);
        const parsed = parse(raw);
        if (parsed !== null) onCommit(parsed);
      }}
      onBlur={(event) => {
        focusedRef.current = false;
        const parsed = parse(event.target.value);
        if (parsed !== null) onCommit(parsed);
        // If the store normalizes the value, the prop effect will sync the draft.
        setDraft(formatNumber(latestValueRef.current));
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") {
          setDraft(formatNumber(latestValueRef.current));
          focusedRef.current = false;
          event.currentTarget.blur();
        }
      }}
    />
  );
}

export function DefinitionRow({ def, result, allDefs, engine, view, selected }: DefinitionRowProps) {
  const select = useAppStore((state) => state.select);
  const renameDefinition = useAppStore((state) => state.renameDefinition);
  const updateDefinition = useAppStore((state) => state.updateDefinition);
  const updateParam = useAppStore((state) => state.updateParam);
  const removeDefinition = useAppStore((state) => state.removeDefinition);

  const [lhsDraft, setLhsDraft] = useState(def.lhs);
  useEffect(() => {
    setLhsDraft(def.lhs);
  }, [def.lhs]);

  const lhsInfo = parseLhs(def.lhs);
  const friendlyName = result?.name || (lhsInfo.ok ? lhsInfo.name : def.lhs) || "definition";
  const isParam = Boolean(def.param);
  const kind = result?.kind ?? "scalar";
  const isField = kind === "field";
  const isMatrix = kind === "matrix";
  const isOk = result?.status === "ok";
  const isHidden = !isParam && !isMatrix && !def.visible;

  const anchors = useMemo(
    () => (isOk && kind === "vector" ? anchorOptions(allDefs, engine, def.id, view) : []),
    [allDefs, engine, def.id, view, isOk, kind],
  );
  const anchorSelectable = Boolean(def.anchorId && anchors.some((option) => option.id === def.anchorId));

  const commitLhs = () => {
    const next = lhsDraft.trim();
    if (!next) {
      setLhsDraft(def.lhs);
      return;
    }
    if (next !== def.lhs) renameDefinition(def.id, next);
    setLhsDraft(next);
  };

  const handleLhsKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") event.currentTarget.blur();
    if (event.key === "Escape") {
      setLhsDraft(def.lhs);
      event.currentTarget.blur();
    }
  };

  let kindLabel = "";
  if (isOk) {
    if (kind === "vector") kindLabel = `${result.dim}D vector`;
    else if (kind === "field") kindLabel = `${result.dim}D field`;
    else if (kind === "matrix" && result.matrix) {
      kindLabel = `${result.matrix.rows}×${result.matrix.cols} matrix`;
    } else if (kind === "param") kindLabel = "parameter";
    else kindLabel = "scalar";
  }

  let magnitudeText: string | null = null;
  if (isOk && kind === "vector" && Array.isArray(result.numeric)) {
    const values = result.numeric as number[];
    magnitudeText = `|${result.name}| = ${formatNumber(Math.hypot(...values))}`;
  }

  const display = result?.display;
  const showApprox = Boolean(isOk && display?.showApprox && display.numericText);
  const lhsWidth = `${Math.min(24, Math.max(3, lhsDraft.length + 2.2))}ch`;

  return (
    <div
      className={`def-row ${selected ? "selected" : ""} ${isHidden ? "is-hidden" : ""} ${isParam ? "is-param" : ""} ${isMatrix ? "is-matrix" : ""}`}
      data-def-id={def.id}
      role="group"
      aria-label={`${def.lhs} definition`}
      onPointerDown={() => select(def.id)}
    >
      <div className="def-top">
        {isParam ? (
          <span className="param-mark" aria-hidden="true">
            <SlidersHorizontal size={13} />
          </span>
        ) : isMatrix ? (
          <span className="matrix-mark" aria-hidden="true">
            <Table2 size={13} />
          </span>
        ) : (
          <input
            type="color"
            className="color-swatch"
            value={/^#[0-9a-fA-F]{6}$/.test(def.color) ? def.color : "#0b7a63"}
            onChange={(event) => updateDefinition(def.id, { color: event.target.value }, `color:${def.id}`)}
            aria-label={`Color for ${friendlyName}`}
            title="Arrow color"
          />
        )}

        <input
          className="lhs-input"
          value={lhsDraft}
          onChange={(event) => setLhsDraft(event.target.value)}
          onBlur={commitLhs}
          onKeyDown={handleLhsKey}
          style={{ width: lhsWidth }}
          aria-label="Name or field signature"
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
        />
        <span className="equals-sign" aria-hidden="true">
          =
        </span>

        {isParam && def.param ? (
          <NumberDraftInput
            className="param-value-input"
            value={def.param.value}
            onCommit={(value) => updateParam(def.id, { value }, `param-value:${def.id}`)}
            ariaLabel={`Value of ${friendlyName}`}
            step={def.param.step}
          />
        ) : (
          <input
            className="expr-input"
            value={def.expression}
            onChange={(event) =>
              updateDefinition(def.id, { expression: event.target.value }, `expr:${def.id}`)
            }
            placeholder={
              isField
                ? "e.g. (-y, x, 0)"
                : isMatrix
                  ? "e.g. [[0, -1], [1, 0]]"
                  : "e.g. 2a + b"
            }
            aria-label={`${friendlyName} expression`}
            spellCheck={false}
            autoComplete="off"
            autoCapitalize="off"
          />
        )}
      </div>

      {isParam && def.param ? (
        <>
          <div className="param-slider-row">
            <span className="param-bound">{formatNumber(def.param.min)}</span>
            <input
              type="range"
              className="param-slider"
              min={def.param.min}
              max={def.param.max}
              step={def.param.step}
              value={Math.min(def.param.max, Math.max(def.param.min, def.param.value))}
              onChange={(event) =>
                updateParam(def.id, { value: Number(event.target.value) }, `param-value:${def.id}`)
              }
              aria-label={`Adjust ${friendlyName}`}
            />
            <span className="param-bound">{formatNumber(def.param.max)}</span>
          </div>
          <details className="param-details">
            <summary>Range &amp; step</summary>
            <div className="param-range-grid">
              <label>
                <span>Min</span>
                <NumberDraftInput
                  value={def.param.min}
                  onCommit={(value) => updateParam(def.id, { min: value }, `param-min:${def.id}`)}
                  ariaLabel={`Minimum for ${friendlyName}`}
                />
              </label>
              <label>
                <span>Max</span>
                <NumberDraftInput
                  value={def.param.max}
                  onCommit={(value) => updateParam(def.id, { max: value }, `param-max:${def.id}`)}
                  ariaLabel={`Maximum for ${friendlyName}`}
                />
              </label>
              <label>
                <span>Step</span>
                <NumberDraftInput
                  value={def.param.step}
                  onCommit={(value) =>
                    updateParam(def.id, { step: value > 0 ? value : 0.1 }, `param-step:${def.id}`)
                  }
                  ariaLabel={`Step for ${friendlyName}`}
                />
              </label>
            </div>
          </details>
          <div className="row-footer param-footer">
            <div className="row-meta">
              <span className="kind-badge kind-param">parameter</span>
              <span className="result-mag">stays symbolic in formulas</span>
            </div>
            <div className="row-actions">
              <button
                type="button"
                className="icon-btn tiny danger"
                title={`Delete ${friendlyName}`}
                aria-label={`Delete ${friendlyName}`}
                onClick={() => removeDefinition(def.id)}
              >
                <Trash2 size={14} />
              </button>
            </div>
          </div>
        </>
      ) : (
        <>
          <div className="row-result-line">
            {isOk && display ? (
              <div className="result-body">
                <MathTex
                  tex={display.tex}
                  fallback={display.plain}
                  className="result-math"
                />
                {showApprox ? (
                  <span className="result-approx" title="Numeric value for the current parameters">
                    ≈ {display.numericText}
                  </span>
                ) : null}
              </div>
            ) : (
              <div className="row-error" role="note">
                <AlertCircle size={14} aria-hidden="true" />
                <span>{result?.error ?? "Could not evaluate this definition."}</span>
              </div>
            )}
          </div>

          <div className="row-footer">
            <div className="row-meta">
              {isOk ? <span className={`kind-badge kind-${kind}`}>{kindLabel}</span> : null}
              {magnitudeText ? <span className="result-mag">{magnitudeText}</span> : null}
            </div>
            <div className="row-actions">
              {isOk && kind === "vector" && (anchors.length > 0 || def.anchorId) ? (
                <label
                  className="anchor-control"
                  title="Start this vector at the tip of another vector"
                >
                  <MoveUpRight size={13} aria-hidden="true" />
                  <select
                    value={anchorSelectable ? (def.anchorId ?? "") : ""}
                    onChange={(event) =>
                      updateDefinition(def.id, { anchorId: event.target.value || null })
                    }
                    aria-label={`Anchor for ${friendlyName}`}
                  >
                    <option value="">from origin</option>
                    {anchors.map((option) => (
                      <option key={option.id} value={option.id}>
                        after {option.name}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}

              {!isMatrix ? (
                <button
                  type="button"
                  className="icon-btn tiny"
                  title={def.visible ? `Hide ${friendlyName} from the graph` : `Show ${friendlyName} on the graph`}
                  aria-label={def.visible ? `Hide ${friendlyName}` : `Show ${friendlyName}`}
                  aria-pressed={def.visible}
                  onClick={() => updateDefinition(def.id, { visible: !def.visible })}
                >
                  {def.visible ? <Eye size={14} /> : <EyeOff size={14} />}
                </button>
              ) : null}
              <button
                type="button"
                className="icon-btn tiny danger"
                title={`Delete ${friendlyName}`}
                aria-label={`Delete ${friendlyName}`}
                onClick={() => removeDefinition(def.id)}
              >
                <Trash2 size={14} />
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
