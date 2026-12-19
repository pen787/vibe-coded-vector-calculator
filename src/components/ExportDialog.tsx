import {
  Braces,
  FileCode2,
  Image as ImageIcon,
  LoaderCircle,
  Table2,
  X,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ExportFormat, WorkspaceDoc } from "../types";

export type ExportBackground = "paper" | "white" | "transparent";

export interface ExportSettings {
  fit: boolean;
  background: ExportBackground;
}

interface ExportDialogProps {
  open: boolean;
  workspace: WorkspaceDoc;
  onClose: () => void;
  onExport: (format: ExportFormat, settings: ExportSettings) => Promise<void>;
}

const FORMAT_LABELS: Record<ExportFormat, string> = {
  png: "PNG image",
  svg: "SVG image",
  csv: "CSV results",
  json: "Workspace JSON",
};

export function ExportDialog({ open, workspace, onClose, onExport }: ExportDialogProps) {
  const [format, setFormat] = useState<ExportFormat>("png");
  const [background, setBackground] = useState<ExportBackground>("paper");
  const [fit, setFit] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const previouslyFocused = useRef<HTMLElement | null>(null);
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const isImage = format === "png" || format === "svg";
  const svgAvailable = workspace.view === "2d";

  useEffect(() => {
    if (!open) return;
    previouslyFocused.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setFormat("png");
    setBackground("paper");
    setFit(true);
    setBusy(false);
    setError(null);
    const focusTimer = window.setTimeout(() => closeButtonRef.current?.focus(), 30);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        if (!busyRef.current) onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const root = dialogRef.current;
      if (!root) return;
      const focusable = Array.from(
        root.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => el.offsetParent !== null);
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener("keydown", onKeyDown);
      previouslyFocused.current?.focus?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const close = () => {
    if (!busy) onClose();
  };

  const runExport = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await onExport(format, { fit, background });
      onClose();
    } catch (exportError) {
      setError(
        exportError instanceof Error
          ? exportError.message
          : "Something went wrong while exporting. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  const formatOptions: Array<{
    id: ExportFormat;
    title: string;
    description: string;
    icon: ReactNode;
    available: boolean;
    hint?: string;
  }> = [
    {
      id: "png",
      title: "PNG image",
      description: "High-resolution image of the graph",
      icon: <ImageIcon size={19} />,
      available: true,
    },
    {
      id: "svg",
      title: "SVG image",
      description: "Crisp vector image of the 2D graph",
      icon: <FileCode2 size={19} />,
      available: svgAvailable,
      hint: svgAvailable ? undefined : "Switch to the 2D view first",
    },
    {
      id: "csv",
      title: "CSV results",
      description: "Values, magnitudes, and errors",
      icon: <Table2 size={19} />,
      available: true,
    },
    {
      id: "json",
      title: "Workspace JSON",
      description: "A re-importable copy of everything",
      icon: <Braces size={19} />,
      available: true,
    },
  ];

  return (
    <div
      className="modal-overlay"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div
        className="export-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-title"
        ref={dialogRef}
        data-modal-open="true"
      >
        <div className="export-head">
          <div>
            <span className="eyebrow">Share your work</span>
            <h2 id="export-title">Export workspace</h2>
            <p className="export-subtitle">
              {workspace.name || "Untitled workspace"} · {workspace.view === "3d" ? "3D space" : "2D plane"}
            </p>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={close}
            aria-label="Close export dialog"
            ref={closeButtonRef}
            disabled={busy}
          >
            <X size={18} />
          </button>
        </div>

        <div className="export-body">
          <span className="field-label" id="export-format-label">
            Format
          </span>
          <div className="format-grid" role="radiogroup" aria-labelledby="export-format-label">
            {formatOptions.map((option) => {
              const active = format === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={!option.available || busy}
                  className={`format-card ${active ? "active" : ""}`}
                  onClick={() => setFormat(option.id)}
                  title={option.hint}
                >
                  <span className="format-icon">{option.icon}</span>
                  <span className="format-copy">
                    <strong>{option.title}</strong>
                    <small>{option.hint ?? option.description}</small>
                  </span>
                  <span className={`radio-dot ${active ? "active" : ""}`} aria-hidden="true" />
                </button>
              );
            })}
          </div>

          {isImage ? (
            <div className="export-options">
              <div className="option-group">
                <span className="field-label">Background</span>
                <div className="segmented export-segmented" role="group" aria-label="Export background">
                  {(
                    [
                      ["paper", "Paper", "#fbfaf6"],
                      ["white", "White", "#ffffff"],
                      ["transparent", "Transparent", null],
                    ] as Array<[ExportBackground, string, string | null]>
                  ).map(([id, label, swatch]) => (
                    <button
                      key={id}
                      type="button"
                      className={background === id ? "active" : ""}
                      aria-pressed={background === id}
                      disabled={busy}
                      onClick={() => setBackground(id)}
                    >
                      <span
                        className={`swatch ${swatch ? "" : "swatch-transparent"}`}
                        style={swatch ? { background: swatch } : undefined}
                        aria-hidden="true"
                      />
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="option-group">
                <span className="field-label">Framing</span>
                <div className="segmented export-segmented" role="group" aria-label="Export framing">
                  <button
                    type="button"
                    className={fit ? "active" : ""}
                    aria-pressed={fit}
                    disabled={busy}
                    onClick={() => setFit(true)}
                  >
                    Fit everything
                  </button>
                  <button
                    type="button"
                    className={!fit ? "active" : ""}
                    aria-pressed={!fit}
                    disabled={busy}
                    onClick={() => setFit(false)}
                  >
                    Current view
                  </button>
                </div>
              </div>

              <p className="export-note">
                {format === "png"
                  ? "1600 × 1000 px PNG. For the 3D view, the export uses the current camera angle."
                  : "1600 × 1000 SVG with live text and vector shapes. Fonts use system fallbacks."}
              </p>
            </div>
          ) : (
            <div className="export-note-card">
              {format === "csv" ? (
                <>
                  <strong>What's included</strong>
                  <p>
                    Every row in the sheet with its input, symbolic form, numeric value, magnitude, and
                    any error. Opens directly in spreadsheets.
                  </p>
                </>
              ) : (
                <>
                  <strong>What's included</strong>
                  <p>
                    All definitions, anchor settings, view choice, and plot settings. Import the file
                    from the Workspaces panel to pick up exactly where you left off.
                  </p>
                </>
              )}
            </div>
          )}

          {error ? (
            <div className="export-error" role="alert">
              {error}
            </div>
          ) : null}
        </div>

        <div className="export-foot">
          <button type="button" className="btn btn-ghost" onClick={close} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={runExport} disabled={busy}>
            {busy ? <LoaderCircle size={15} className="spin" /> : null}
            {busy ? "Exporting…" : `Export ${FORMAT_LABELS[format]}`}
          </button>
        </div>
      </div>
    </div>
  );
}
