import {
  Box,
  CloudCheck,
  CloudOff,
  Download,
  LoaderCircle,
  PanelLeft,
  Redo2,
  Square,
  Undo2,
} from "lucide-react";
import type { SaveState } from "../store/useAppStore";
import type { ViewMode } from "../types";

interface TopBarProps {
  workspaceName: string;
  view: ViewMode;
  saveState: SaveState;
  canUndo: boolean;
  canRedo: boolean;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  onRenameWorkspace: (name: string) => void;
  onSetView: (view: ViewMode) => void;
  onUndo: () => void;
  onRedo: () => void;
  onExport: () => void;
}

function BrandMark() {
  return (
    <svg className="brand-mark" viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="9" fill="#17392f" />
      <path
        d="M8.5 23.5 23 9M15.5 9H23v7.5"
        fill="none"
        stroke="#8fe3cd"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="9" cy="23" r="2.2" fill="#f4a37b" />
    </svg>
  );
}

export function TopBar({
  workspaceName,
  view,
  saveState,
  canUndo,
  canRedo,
  sidebarOpen,
  onToggleSidebar,
  onRenameWorkspace,
  onSetView,
  onUndo,
  onRedo,
  onExport,
}: TopBarProps) {
  const titleWidth = `${Math.min(34, Math.max(8, workspaceName.length + 1))}ch`;

  return (
    <header className="topbar">
      <div className="topbar-left">
        <button
          type="button"
          className="icon-btn"
          onClick={onToggleSidebar}
          aria-label={sidebarOpen ? "Hide sidebar" : "Show sidebar"}
          aria-pressed={sidebarOpen}
          title={sidebarOpen ? "Hide sidebar" : "Show sidebar"}
        >
          <PanelLeft size={18} strokeWidth={1.9} />
        </button>
        <div className="brand" aria-label="Resultant">
          <BrandMark />
          <span className="brand-name">Resultant</span>
        </div>
        <span className="topbar-divider" aria-hidden="true" />
        <input
          className="workspace-title"
          value={workspaceName}
          onChange={(event) => onRenameWorkspace(event.target.value)}
          onBlur={(event) => {
            if (!event.target.value.trim()) onRenameWorkspace("Untitled workspace");
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
          style={{ width: titleWidth }}
          aria-label="Workspace name"
          placeholder="Untitled workspace"
          spellCheck={false}
        />
      </div>

      <div className="topbar-center">
        <div className="view-switch" role="group" aria-label="Graph view">
          <button
            type="button"
            className={`view-option ${view === "2d" ? "active" : ""}`}
            aria-pressed={view === "2d"}
            onClick={() => onSetView("2d")}
            title="Plot on the 2D plane"
          >
            <Square size={14} strokeWidth={2} />
            <span>2D</span>
            <span className="view-option-detail">plane</span>
          </button>
          <button
            type="button"
            className={`view-option ${view === "3d" ? "active" : ""}`}
            aria-pressed={view === "3d"}
            onClick={() => onSetView("3d")}
            title="Plot in 3D space"
          >
            <Box size={15} strokeWidth={2} />
            <span>3D</span>
            <span className="view-option-detail">space</span>
          </button>
        </div>
      </div>

      <div className="topbar-right">
        <div className="history-buttons" role="group" aria-label="History">
          <button
            type="button"
            className="icon-btn"
            onClick={onUndo}
            disabled={!canUndo}
            aria-label="Undo"
            title="Undo (Ctrl/⌘ Z)"
          >
            <Undo2 size={17} strokeWidth={1.9} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={onRedo}
            disabled={!canRedo}
            aria-label="Redo"
            title="Redo (Ctrl/⌘ Shift Z)"
          >
            <Redo2 size={17} strokeWidth={1.9} />
          </button>
        </div>

        <span
          className={`save-state save-${saveState}`}
          role="status"
          aria-live="polite"
          title={
            saveState === "error"
              ? "Browser storage is unavailable. Your work remains in this session."
              : "Workspaces are saved locally in this browser."
          }
        >
          {saveState === "saving" ? (
            <>
              <LoaderCircle size={14} className="spin" /> <span>Saving…</span>
            </>
          ) : saveState === "error" ? (
            <>
              <CloudOff size={14} /> <span>Not saved</span>
            </>
          ) : saveState === "saved" ? (
            <>
              <CloudCheck size={14} /> <span>Saved</span>
            </>
          ) : null}
        </span>

        <button type="button" className="btn btn-primary export-btn" onClick={onExport}>
          <Download size={15} strokeWidth={2.1} />
          <span>Export</span>
        </button>
      </div>
    </header>
  );
}
