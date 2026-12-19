import {
  Box,
  Copy,
  Plus,
  RotateCw,
  Square,
  Trash2,
  Upload,
  Wind,
} from "lucide-react";
import { useEffect, useState } from "react";
import { clampGizmoStep } from "../lib/gizmo";
import { formatNumber, type EngineResult } from "../math/engine";
import { useAppStore } from "../store/useAppStore";
import type { FieldSliceMode, WorkspaceDoc, WorkspaceSettings } from "../types";

interface SidebarProps {
  workspace: WorkspaceDoc;
  engine: EngineResult;
  open: boolean;
  onImportClick: () => void;
}

interface SwitchRowProps {
  label: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

function SwitchRow({ label, description, checked, onChange }: SwitchRowProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      className="switch-row"
      onClick={() => onChange(!checked)}
    >
      <span className="switch-copy">
        <span className="switch-label">{label}</span>
        <span className="switch-description">{description}</span>
      </span>
      <span className={`switch ${checked ? "on" : ""}`} aria-hidden="true">
        <span className="switch-knob" />
      </span>
    </button>
  );
}

export function Sidebar({ workspace, engine, open, onImportClick }: SidebarProps) {
  const workspaces = useAppStore((state) => state.workspaces);
  const currentId = useAppStore((state) => state.currentId);
  const switchWorkspace = useAppStore((state) => state.switchWorkspace);
  const createWorkspace = useAppStore((state) => state.createWorkspace);
  const duplicateCurrent = useAppStore((state) => state.duplicateCurrent);
  const deleteWorkspace = useAppStore((state) => state.deleteWorkspace);
  const setSidebarOpen = useAppStore((state) => state.setSidebarOpen);
  const updateSettings = useAppStore((state) => state.updateSettings);

  const settings = workspace.settings;
  const fieldResults = Object.values(engine.results).filter((result) => result.kind === "field");
  const has3DField = fieldResults.some((result) => result.dim === 3);

  const patch = (value: Partial<WorkspaceSettings>, coalesce?: string) => {
    updateSettings(value, coalesce);
  };

  const [stepDraft, setStepDraft] = useState(formatNumber(settings.gizmoStep));
  useEffect(() => {
    setStepDraft(formatNumber(settings.gizmoStep));
  }, [settings.gizmoStep]);

  const commitStep = (raw: string) => {
    const parsed = Number(raw);
    if (raw.trim() !== "" && Number.isFinite(parsed) && parsed > 0) {
      const next = clampGizmoStep(parsed);
      patch({ gizmoStep: next }, "gizmo-step");
      setStepDraft(formatNumber(next));
    } else {
      setStepDraft(formatNumber(settings.gizmoStep));
    }
  };

  const deleteActive = () => {
    if (window.confirm(`Delete “${workspace.name}”? This can't be undone.`)) {
      deleteWorkspace(workspace.id);
    }
  };

  return (
    <>
      <button
        type="button"
        className={`sidebar-scrim ${open ? "visible" : ""}`}
        aria-label="Close sidebar"
        tabIndex={open ? 0 : -1}
        onClick={() => setSidebarOpen(false)}
      />
      <aside className={`sidebar ${open ? "open" : ""}`} aria-label="Workspaces and plot settings">
        <div className="sidebar-scroll">
          <section className="side-section">
            <div className="side-heading">
              <h2>Workspaces</h2>
              <div className="side-heading-actions">
                <button
                  type="button"
                  className="icon-btn small"
                  title="New workspace"
                  aria-label="New workspace"
                  onClick={() => createWorkspace("blank")}
                >
                  <Plus size={16} />
                </button>
                <button
                  type="button"
                  className="icon-btn small"
                  title="Import workspace JSON"
                  aria-label="Import workspace JSON"
                  onClick={onImportClick}
                >
                  <Upload size={15} />
                </button>
              </div>
            </div>

            <ul className="workspace-list">
              {workspaces.map((ws) => {
                const active = ws.id === workspace.id;
                return (
                  <li key={ws.id} className={`ws-item ${active ? "active" : ""}`}>
                    <button
                      type="button"
                      className="ws-item-main"
                      onClick={() => switchWorkspace(ws.id)}
                      aria-current={active ? "true" : undefined}
                    >
                      <span className="ws-item-icon" aria-hidden="true">
                        {ws.view === "3d" ? <Box size={15} /> : <Square size={14} />}
                      </span>
                      <span className="ws-item-copy">
                        <span className="ws-item-name">{ws.name || "Untitled workspace"}</span>
                        <span className="ws-item-meta">
                          {ws.definitions.length} {ws.definitions.length === 1 ? "item" : "items"} ·{" "}
                          {ws.view === "3d" ? "3D" : "2D"}
                        </span>
                      </span>
                    </button>
                    {active ? (
                      <span className="ws-item-actions">
                        <button
                          type="button"
                          className="icon-btn tiny"
                          title="Duplicate workspace"
                          aria-label="Duplicate workspace"
                          onClick={() => duplicateCurrent()}
                        >
                          <Copy size={13} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn tiny danger"
                          title="Delete workspace"
                          aria-label="Delete workspace"
                          onClick={deleteActive}
                        >
                          <Trash2 size={13} />
                        </button>
                      </span>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="side-section">
            <div className="side-heading">
              <h2>Templates</h2>
            </div>
            <div className="template-list">
              <button type="button" className="template-card" onClick={() => createWorkspace("2d")}>
                <span className="template-icon teal">
                  <Square size={14} />
                </span>
                <span className="template-copy">
                  <strong>2D playground</strong>
                  <small>Sum, projection, angle</small>
                </span>
                <Plus size={14} className="template-plus" aria-hidden="true" />
              </button>
              <button type="button" className="template-card" onClick={() => createWorkspace("3d")}>
                <span className="template-icon coral">
                  <Box size={15} />
                </span>
                <span className="template-copy">
                  <strong>3D mechanics</strong>
                  <small>Cross product and balance</small>
                </span>
                <Plus size={14} className="template-plus" aria-hidden="true" />
              </button>
              <button type="button" className="template-card" onClick={() => createWorkspace("field")}>
                <span className="template-icon indigo">
                  <Wind size={15} />
                </span>
                <span className="template-copy">
                  <strong>Vector field</strong>
                  <small>Vortex with a live parameter</small>
                </span>
                <Plus size={14} className="template-plus" aria-hidden="true" />
              </button>
              <button type="button" className="template-card" onClick={() => createWorkspace("transform")}>
                <span className="template-icon purple">
                  <RotateCw size={15} />
                </span>
                <span className="template-copy">
                  <strong>Transform lab</strong>
                  <small>Rotate a vector with a matrix</small>
                </span>
                <Plus size={14} className="template-plus" aria-hidden="true" />
              </button>
            </div>
          </section>

          <section className="side-section">
            <div className="side-heading">
              <h2>Plot settings</h2>
            </div>

            <div className="setting-block">
              <span className="setting-label">Angle unit</span>
              <div className="segmented" role="group" aria-label="Angle unit">
                <button
                  type="button"
                  className={settings.angleUnit === "deg" ? "active" : ""}
                  aria-pressed={settings.angleUnit === "deg"}
                  onClick={() => patch({ angleUnit: "deg" })}
                >
                  Degrees
                </button>
                <button
                  type="button"
                  className={settings.angleUnit === "rad" ? "active" : ""}
                  aria-pressed={settings.angleUnit === "rad"}
                  onClick={() => patch({ angleUnit: "rad" })}
                >
                  Radians
                </button>
              </div>
            </div>

            <SwitchRow
              label="Component guides"
              description="Dashed x/y legs on 2D vectors"
              checked={settings.showComponents}
              onChange={(checked) => patch({ showComponents: checked })}
            />

            <div className="gizmo-settings">
              <SwitchRow
                label="Drag handles"
                description="Move numeric vectors by their tips"
                checked={settings.gizmoEnabled}
                onChange={(checked) => patch({ gizmoEnabled: checked })}
              />
              {settings.gizmoEnabled ? (
                <div className="gizmo-options">
                  <SwitchRow
                    label="Snap to step"
                    description="Round dragged points to fixed increments"
                    checked={settings.gizmoSnap}
                    onChange={(checked) => patch({ gizmoSnap: checked })}
                  />
                  {settings.gizmoSnap ? (
                    <div className="step-control">
                      <label className="step-input-row">
                        <span className="setting-label">Step size</span>
                        <input
                          className="num-input step-input"
                          type="number"
                          inputMode="decimal"
                          min={0.001}
                          max={1000}
                          step="any"
                          value={stepDraft}
                          aria-label="Gizmo snap step"
                          onChange={(event) => setStepDraft(event.target.value)}
                          onBlur={(event) => commitStep(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") event.currentTarget.blur();
                            if (event.key === "Escape") {
                              setStepDraft(formatNumber(settings.gizmoStep));
                              event.currentTarget.blur();
                            }
                          }}
                        />
                      </label>
                      <div className="step-presets" role="group" aria-label="Snap step presets">
                        {[0.1, 0.25, 0.5, 1, 2].map((preset) => {
                          const active = Math.abs(settings.gizmoStep - preset) < 1e-9;
                          return (
                            <button
                              key={preset}
                              type="button"
                              className={active ? "active" : ""}
                              aria-pressed={active}
                              onClick={() => patch({ gizmoStep: preset }, "gizmo-step")}
                            >
                              {preset}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}
                  <p className="gizmo-note">
                    Only rows typed as plain tuples like <code>(3, 1)</code> get handles; derived
                    vectors follow their inputs. In 3D, select a vector and drag its X, Y, or Z
                    arrow.
                  </p>
                </div>
              ) : null}
            </div>

            {fieldResults.length > 0 ? (
              <div className="field-settings">
                <div className="field-settings-title">
                  <span>Vector fields</span>
                  <span className="count-pill">{fieldResults.length}</span>
                </div>

                <label className="range-field">
                  <span className="range-head">
                    <span>Arrow density</span>
                    <output>{settings.fieldDensity}</output>
                  </span>
                  <input
                    type="range"
                    min={4}
                    max={24}
                    step={1}
                    value={Math.min(24, Math.max(4, settings.fieldDensity))}
                    onChange={(event) => patch({ fieldDensity: Number(event.target.value) }, "field-density")}
                    aria-label="Vector field arrow density"
                  />
                </label>

                <label className="range-field">
                  <span className="range-head">
                    <span>Domain radius</span>
                    <output>±{settings.fieldRange}</output>
                  </span>
                  <input
                    type="range"
                    min={2}
                    max={16}
                    step={0.5}
                    value={Math.min(16, Math.max(2, settings.fieldRange))}
                    onChange={(event) => patch({ fieldRange: Number(event.target.value) }, "field-range")}
                    aria-label="Vector field domain radius"
                  />
                </label>

                <SwitchRow
                  label="Normalize arrows"
                  description="Equal length for every sample"
                  checked={settings.fieldNormalize}
                  onChange={(checked) => patch({ fieldNormalize: checked })}
                />
                <SwitchRow
                  label="Color by magnitude"
                  description="Sequential scale for |F|"
                  checked={settings.fieldColorByMagnitude}
                  onChange={(checked) => patch({ fieldColorByMagnitude: checked })}
                />

                {has3DField ? (
                  <label className="select-field">
                    <span className="setting-label">3D field placement</span>
                    <select
                      value={settings.fieldSlice3D}
                      onChange={(event) => patch({ fieldSlice3D: event.target.value as FieldSliceMode })}
                    >
                      <option value="xy">XY plane · z = 0</option>
                      <option value="xz">XZ plane · y = 0</option>
                      <option value="yz">YZ plane · x = 0</option>
                      <option value="volume">Sparse volume</option>
                    </select>
                    {workspace.view !== "3d" ? (
                      <small className="field-hint">3D fields appear in the 3D view.</small>
                    ) : null}
                  </label>
                ) : null}

                <p className="field-note">
                  Arrows are scaled to the grid spacing for readability. Turn on normalize for equal
                  lengths, or color by magnitude to compare strength.
                </p>
              </div>
            ) : null}
          </section>
        </div>

        <footer className="sidebar-footer">
          <span className="local-dot" aria-hidden="true" />
          <span>Local-first. Saved in this browser.</span>
        </footer>
      </aside>
    </>
  );
}
