export type ViewMode = "2d" | "3d";
export type AngleUnit = "rad" | "deg";
export type FieldSliceMode = "xy" | "xz" | "yz" | "volume";

export interface ParamConfig {
  value: number;
  min: number;
  max: number;
  step: number;
}

export interface Definition {
  id: string;
  /** Left-hand side: "a" or "F(x, y)" or "F(x, y, z)". */
  lhs: string;
  /** Right-hand side. Unused for adjustable parameters, where param.value is authoritative. */
  expression: string;
  color: string;
  visible: boolean;
  anchorId: string | null;
  param?: ParamConfig;
}

export interface WorkspaceSettings {
  angleUnit: AngleUnit;
  showComponents: boolean;
  /** Show draggable tip handles (2D) and the axis gizmo (3D). */
  gizmoEnabled: boolean;
  /** Round dragged tip positions to multiples of gizmoStep. */
  gizmoSnap: boolean;
  gizmoStep: number;
  fieldDensity: number;
  fieldRange: number;
  fieldNormalize: boolean;
  fieldColorByMagnitude: boolean;
  fieldSlice3D: FieldSliceMode;
}

export interface WorkspaceDoc {
  schemaVersion: 1;
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  view: ViewMode;
  definitions: Definition[];
  settings: WorkspaceSettings;
}

export type TemplateKind = "blank" | "2d" | "3d" | "field" | "transform";

export type ExportFormat = "png" | "svg" | "json" | "csv";
