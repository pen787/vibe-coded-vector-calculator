import {
  ArrowUpRight,
  Box,
  Check,
  CircleAlert,
  LoaderCircle,
  Maximize2,
  Move,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import { CalcPanel } from "./components/CalcPanel";
import { ExportDialog, type ExportSettings } from "./components/ExportDialog";
import { Sidebar } from "./components/Sidebar";
import { TopBar } from "./components/TopBar";
import { saveStoredWorkspaces } from "./lib/db";
import {
  buildResultsCsv,
  downloadBlob,
  safeFilename,
  svgBlob,
  workspaceJsonBlob,
} from "./lib/export";
import { formatVectorLiteral } from "./lib/gizmo";
import { parseWorkspaceJson } from "./lib/schema";
import { evaluateWorkspace, formatNumber } from "./math/engine";
import { Plot2D } from "./plot/Plot2D";
import type { CameraPreset, Plot2DHandle, Plot3DHandle } from "./plot/exportTypes";
import { buildPlotData } from "./plot/plotData";
import { MAGNITUDE_STOPS, PAPER } from "./plot/render2d";
import { useAppStore, useCurrentWorkspace } from "./store/useAppStore";
import type { ExportFormat, ViewMode } from "./types";

// Three.js is only downloaded when someone opens the 3D view.
const Plot3D = lazy(async () => {
  const module = await import("./plot/Plot3D");
  return { default: module.Plot3D };
});

interface ToastState {
  message: string;
  tone: "success" | "error";
}

const IMAGE_WIDTH = 1600;
const IMAGE_HEIGHT = 1000;
const CAMERA_PRESETS: Array<{ id: CameraPreset; label: string; title: string }> = [
  { id: "iso", label: "Iso", title: "Isometric camera" },
  { id: "top", label: "Top", title: "Top view — look straight down the z axis" },
  { id: "front", label: "Front", title: "Front view — x and z axes" },
  { id: "side", label: "Side", title: "Side view — y and z axes" },
];

export default function App() {
  const ready = useAppStore((state) => state.ready);
  const workspaces = useAppStore((state) => state.workspaces);
  const workspace = useCurrentWorkspace();
  const selectedId = useAppStore((state) => state.selectedId);
  const sidebarOpen = useAppStore((state) => state.sidebarOpen);
  const saveState = useAppStore((state) => state.saveState);
  const canUndo = useAppStore((state) => state.past.length > 0);
  const canRedo = useAppStore((state) => state.future.length > 0);

  const init = useAppStore((state) => state.init);
  const setSidebarOpen = useAppStore((state) => state.setSidebarOpen);
  const setSaveState = useAppStore((state) => state.setSaveState);
  const select = useAppStore((state) => state.select);
  const undo = useAppStore((state) => state.undo);
  const redo = useAppStore((state) => state.redo);
  const renameWorkspace = useAppStore((state) => state.renameWorkspace);
  const setView = useAppStore((state) => state.setView);

  const plot2dRef = useRef<Plot2DHandle>(null);
  const plot3dRef = useRef<Plot3DHandle>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const saveGenerationRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);

  const [toast, setToast] = useState<ToastState | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [fitSignal, setFitSignal] = useState(0);

  const showToast = useCallback((message: string, tone: ToastState["tone"] = "success") => {
    setToast({ message, tone });
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3400);
  }, []);

  useEffect(() => {
    void init();
  }, [init]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  // The sidebar switches between a fixed rail and a drawer at 1120px.
  useEffect(() => {
    const query = window.matchMedia("(max-width: 1120px)");
    const onChange = (event: MediaQueryListEvent) => {
      setSidebarOpen(!event.matches);
    };
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, [setSidebarOpen]);

  // ---- Autosave to IndexedDB -------------------------------------------------
  useEffect(() => {
    if (!ready) return;
    const generation = ++saveGenerationRef.current;
    setSaveState("saving");
    const timer = window.setTimeout(async () => {
      try {
        await saveStoredWorkspaces(useAppStore.getState().workspaces);
        if (saveGenerationRef.current === generation) setSaveState("saved");
      } catch {
        if (saveGenerationRef.current === generation) setSaveState("error");
      }
    }, 450);
    return () => window.clearTimeout(timer);
  }, [workspaces, ready, setSaveState]);

  // ---- Undo / redo shortcuts --------------------------------------------------
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const modifier = event.metaKey || event.ctrlKey;
      if (!modifier || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key !== "z" && key !== "y") return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('[role="dialog"]')) return;
      event.preventDefault();
      if (key === "y" || (key === "z" && event.shiftKey)) useAppStore.getState().redo();
      else useAppStore.getState().undo();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // ---- Gizmo drags -----------------------------------------------------------
  const handleGizmoStart = useCallback((id: string) => {
    const store = useAppStore.getState();
    store.select(id);
    store.beginGizmoDrag(`gizmo:${id}`);
  }, []);

  const handleGizmoChange = useCallback((id: string, values: number[]) => {
    useAppStore
      .getState()
      .updateDefinition(id, { expression: formatVectorLiteral(values) }, `gizmo:${id}`);
  }, []);

  const handleGizmoEnd = useCallback(() => {
    useAppStore.getState().endGizmoDrag();
  }, []);

  const engine = useMemo(
    () =>
      workspace
        ? evaluateWorkspace(workspace.definitions, workspace.settings)
        : null,
    [workspace?.definitions, workspace?.settings],
  );

  const plot = useMemo(
    () =>
      workspace && engine
        ? buildPlotData(engine, workspace.definitions, workspace.view)
        : null,
    [engine, workspace?.definitions, workspace?.view],
  );

  const errorCount = useMemo(
    () =>
      engine
        ? Object.values(engine.results).filter((result) => result.status === "error").length
        : 0,
    [engine],
  );

  const graphSummary = useMemo(() => {
    if (!plot || !workspace) return "No graph loaded.";
    const parts: string[] = [];
    if (plot.vectors.length > 0) {
      const vectors = plot.vectors
        .map((vector) => {
          const values = vector.components.slice(0, vector.dim).map(formatNumber).join(", ");
          return `${vector.name} (${values})`;
        })
        .join("; ");
      parts.push(
        `${plot.vectors.length} plotted vector${plot.vectors.length === 1 ? "" : "s"}: ${vectors}`,
      );
    }
    if (plot.fields.length > 0) {
      parts.push(
        `${plot.fields.length} plotted vector field${plot.fields.length === 1 ? "" : "s"}`,
      );
    }
    if (plot.hidden3DCount > 0) {
      parts.push(`${plot.hidden3DCount} 3D item${plot.hidden3DCount === 1 ? " is" : "s are"} hidden in the 2D view`);
    }
    if (errorCount > 0) {
      parts.push(`${errorCount} definition${errorCount === 1 ? " has an error" : "s have errors"} and ${errorCount === 1 ? "is" : "are"} not plotted`);
    }
    return `${workspace.view === "2d" ? "2D plane" : "3D space"} graph. ${parts.length > 0 ? parts.join(". ") : "Nothing is plotted yet"}.`;
  }, [plot, workspace, errorCount]);

  // ---- Import ---------------------------------------------------------------
  const handleImportFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    try {
      if (file.size > 2_000_000) {
        throw new Error("That file is too large to be a Resultant workspace (2 MB max).");
      }
      const text = await file.text();
      const imported = parseWorkspaceJson(text);
      useAppStore.getState().importWorkspace(imported);
      showToast(`Imported “${imported.name || "workspace"}”`);
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : "Couldn't import that workspace.",
        "error",
      );
    }
  };

  // ---- Export ---------------------------------------------------------------
  const handleExport = async (format: ExportFormat, settings: ExportSettings) => {
    const state = useAppStore.getState();
    const ws = state.workspaces.find((item) => item.id === state.currentId);
    if (!ws) throw new Error("There is no workspace to export.");
    const base = safeFilename(ws.name);
    const background =
      settings.background === "transparent"
        ? null
        : settings.background === "white"
          ? "#ffffff"
          : PAPER;
    const imageOptions = {
      width: IMAGE_WIDTH,
      height: IMAGE_HEIGHT,
      fit: settings.fit,
      background,
    };

    if (format === "json") {
      downloadBlob(`${base}.resultant.json`, workspaceJsonBlob(ws));
      showToast("Workspace JSON exported");
      return;
    }

    if (format === "csv") {
      const freshEngine = evaluateWorkspace(ws.definitions, ws.settings);
      const csv = buildResultsCsv(ws, freshEngine);
      downloadBlob(`${base}-results.csv`, new Blob([csv], { type: "text/csv;charset=utf-8" }));
      showToast("Results CSV exported");
      return;
    }

    if (format === "svg") {
      if (ws.view !== "2d") throw new Error("Switch to the 2D view to export an SVG.");
      if (!plot2dRef.current) throw new Error("The 2D graph isn't ready yet. Try again in a moment.");
      const svg = plot2dRef.current.exportSvg(imageOptions);
      downloadBlob(`${base}.svg`, svgBlob(svg));
      showToast("SVG image exported");
      return;
    }

    if (ws.view === "2d") {
      if (!plot2dRef.current) throw new Error("The 2D graph isn't ready yet. Try again in a moment.");
      const blob = await plot2dRef.current.exportPng(imageOptions);
      downloadBlob(`${base}.png`, blob);
      showToast("PNG image exported");
    } else {
      if (!plot3dRef.current) throw new Error("The 3D view isn't ready yet. Try again in a moment.");
      const blob = await plot3dRef.current.exportPng(imageOptions);
      downloadBlob(`${base}.png`, blob);
      showToast("PNG image exported");
    }
  };

  if (!ready || !workspace || !engine || !plot) {
    return (
      <div className="loading-screen">
        <div className="loading-card">
          <span className="loading-mark" aria-hidden="true">
            <LoaderCircle size={22} className="spin" />
          </span>
          <div>
            <strong>Resultant</strong>
            <span>Opening your vector workbench…</span>
          </div>
        </div>
      </div>
    );
  }

  const hasPlottedContent = plot.vectors.length > 0 || plot.fields.length > 0;
  const hidden3DCount = plot.hidden3DCount;
  const hasEditableVectors = plot.vectors.some((vector) => vector.editable);
  const gizmoActive = workspace.settings.gizmoEnabled && hasEditableVectors;
  const show3DFieldLegend =
    workspace.view === "3d" &&
    plot.fields.length > 0 &&
    workspace.settings.fieldColorByMagnitude;

  return (
    <>
      <div className="app-shell">
        <TopBar
          workspaceName={workspace.name}
          view={workspace.view}
          saveState={saveState}
          canUndo={canUndo}
          canRedo={canRedo}
          sidebarOpen={sidebarOpen}
          onToggleSidebar={() => setSidebarOpen(!sidebarOpen)}
          onRenameWorkspace={renameWorkspace}
          onSetView={(view: ViewMode) => setView(view)}
          onUndo={undo}
          onRedo={redo}
          onExport={() => setExportOpen(true)}
        />

        <main className={`workspace-layout ${sidebarOpen ? "sidebar-open" : "sidebar-closed"}`}>
          <Sidebar
            workspace={workspace}
            engine={engine}
            open={sidebarOpen}
            onImportClick={() => fileInputRef.current?.click()}
          />

          <section className="stage" aria-label="Vector graph">
            <p id="graph-summary" className="sr-only">
              {graphSummary}
            </p>
            <div className="stage-surface">
              {workspace.view === "2d" ? (
                <Plot2D
                  key={`${workspace.id}-2d`}
                  ref={plot2dRef}
                  plot={plot}
                  settings={workspace.settings}
                  selectedId={selectedId}
                  onSelect={select}
                  fitSignal={fitSignal}
                  onGizmoStart={handleGizmoStart}
                  onGizmoChange={handleGizmoChange}
                  onGizmoEnd={handleGizmoEnd}
                />
              ) : (
                <Suspense
                  fallback={
                    <div className="plot-loading" role="status">
                      <LoaderCircle size={20} className="spin" />
                      <span>Loading 3D view…</span>
                    </div>
                  }
                >
                  <Plot3D
                    key={`${workspace.id}-3d`}
                    ref={plot3dRef}
                    plot={plot}
                    settings={workspace.settings}
                    selectedId={selectedId}
                    onSelect={select}
                    fitSignal={fitSignal}
                    onGizmoStart={handleGizmoStart}
                    onGizmoChange={handleGizmoChange}
                    onGizmoEnd={handleGizmoEnd}
                  />
                </Suspense>
              )}
            </div>

            {!hasPlottedContent ? (
              <div className="stage-empty">
                <div className="stage-empty-card">
                  <span className="stage-empty-icon">
                    {workspace.view === "2d" && hidden3DCount > 0 ? (
                      <Box size={22} />
                    ) : (
                      <ArrowUpRight size={22} />
                    )}
                  </span>
                  {workspace.view === "2d" && hidden3DCount > 0 ? (
                    <>
                      <strong>3D items are hidden in this view</strong>
                      <p>Switch to the 3D view to see them, or add a 2D vector in Calculations.</p>
                      <button type="button" className="btn btn-primary btn-small" onClick={() => setView("3d")}>
                        <Box size={14} />
                        Open 3D view
                      </button>
                    </>
                  ) : (
                    <>
                      <strong>Nothing to plot yet</strong>
                      <p>
                        {errorCount > 0
                          ? "Fix the highlighted rows in Calculations, or add a valid vector or field. Valid results appear here instantly."
                          : "Add a valid vector or field in Calculations. It will appear here instantly."}
                      </p>
                    </>
                  )}
                </div>
              </div>
            ) : null}

            {hidden3DCount > 0 && workspace.view === "2d" && hasPlottedContent ? (
              <div className="hidden-notice" role="status">
                <Box size={15} aria-hidden="true" />
                <span>
                  {hidden3DCount} 3D {hidden3DCount === 1 ? "item is" : "items are"} hidden in 2D view
                </span>
                <button type="button" onClick={() => setView("3d")}>
                  Open 3D
                </button>
              </div>
            ) : null}

            <div className="stage-tools" role="toolbar" aria-label={workspace.view === "2d" ? "2D graph controls" : "3D graph controls"}>
              {workspace.view === "2d" ? (
                <>
                  {hasEditableVectors ? (
                    <>
                      <button
                        type="button"
                        className={`tool-btn ${workspace.settings.gizmoEnabled ? "active" : ""}`}
                        aria-pressed={workspace.settings.gizmoEnabled}
                        aria-label="Toggle drag handles"
                        onClick={() =>
                          useAppStore
                            .getState()
                            .updateSettings({ gizmoEnabled: !workspace.settings.gizmoEnabled })
                        }
                        title={
                          workspace.settings.gizmoEnabled
                            ? "Hide drag handles"
                            : "Show drag handles"
                        }
                      >
                        <Move size={15} />
                        <span className="tool-label">Gizmos</span>
                      </button>
                      <span className="tool-divider" aria-hidden="true" />
                    </>
                  ) : null}
                  <button
                    type="button"
                    className="tool-btn"
                    onClick={() => plot2dRef.current?.zoomBy(1 / 1.22)}
                    aria-label="Zoom out"
                    title="Zoom out"
                  >
                    <ZoomOut size={16} />
                  </button>
                  <button
                    type="button"
                    className="tool-btn"
                    onClick={() => plot2dRef.current?.zoomBy(1.22)}
                    aria-label="Zoom in"
                    title="Zoom in"
                  >
                    <ZoomIn size={16} />
                  </button>
                  <span className="tool-divider" aria-hidden="true" />
                  <button
                    type="button"
                    className="tool-btn wide"
                    onClick={() => setFitSignal((value) => value + 1)}
                    title="Fit all plotted items in the view"
                  >
                    <Maximize2 size={15} />
                    <span>Fit</span>
                  </button>
                </>
              ) : (
                <>
                  <div className="camera-presets" role="group" aria-label="Camera presets">
                    {CAMERA_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        className="tool-btn text"
                        onClick={() => plot3dRef.current?.setView(preset.id)}
                        title={preset.title}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                  {hasEditableVectors ? (
                    <>
                      <span className="tool-divider" aria-hidden="true" />
                      <button
                        type="button"
                        className={`tool-btn ${workspace.settings.gizmoEnabled ? "active" : ""}`}
                        aria-pressed={workspace.settings.gizmoEnabled}
                        aria-label="Toggle drag handles"
                        onClick={() =>
                          useAppStore
                            .getState()
                            .updateSettings({ gizmoEnabled: !workspace.settings.gizmoEnabled })
                        }
                        title={
                          workspace.settings.gizmoEnabled
                            ? "Hide drag handles"
                            : "Show drag handles (select a numeric vector first)"
                        }
                      >
                        <Move size={15} />
                        <span className="tool-label">Gizmos</span>
                      </button>
                    </>
                  ) : null}
                  <span className="tool-divider" aria-hidden="true" />
                  <button
                    type="button"
                    className="tool-btn wide"
                    onClick={() => setFitSignal((value) => value + 1)}
                    title="Fit all plotted items in the view"
                  >
                    <Maximize2 size={15} />
                    <span>Fit</span>
                  </button>
                </>
              )}
            </div>

            {workspace.view === "3d" ? (
              <div className="stage-hint" aria-hidden="true">
                {gizmoActive
                  ? "Select a numeric vector, then drag its X/Y/Z gizmo · Drag background to orbit · Scroll to zoom"
                  : "Drag to orbit · Scroll to zoom · Right-drag to pan"}
              </div>
            ) : null}

            {show3DFieldLegend ? (
              <div className="field-legend" aria-label="Vector field magnitude legend">
                <span className="field-legend-title">Field magnitude |F|</span>
                <span
                  className="field-legend-bar"
                  style={{ background: `linear-gradient(90deg, ${MAGNITUDE_STOPS.join(", ")})` }}
                />
                <span className="field-legend-ends">
                  <span>weak</span>
                  <span>strong</span>
                </span>
              </div>
            ) : null}
          </section>

          <CalcPanel workspace={workspace} engine={engine} />
        </main>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={handleImportFile}
      />

      <ExportDialog
        open={exportOpen}
        workspace={workspace}
        onClose={() => setExportOpen(false)}
        onExport={handleExport}
      />

      {toast ? (
        <div className={`toast toast-${toast.tone}`} role={toast.tone === "error" ? "alert" : "status"}>
          {toast.tone === "error" ? <CircleAlert size={17} /> : <Check size={17} />}
          <span>{toast.message}</span>
          <button type="button" className="toast-close" aria-label="Dismiss notification" onClick={() => setToast(null)}>
            ×
          </button>
        </div>
      ) : null}
    </>
  );
}
