export type CameraPreset = "iso" | "top" | "front" | "side";

export interface ExportImageOptions {
  width: number;
  height: number;
  fit: boolean;
  /** null = transparent background. */
  background: string | null;
}

export interface Plot2DHandle {
  fit(): void;
  zoomBy(factor: number): void;
  exportPng(options: ExportImageOptions): Promise<Blob>;
  exportSvg(options: ExportImageOptions): string;
}

export interface Plot3DHandle {
  fit(): void;
  setView(preset: CameraPreset): void;
  exportPng(options: ExportImageOptions): Promise<Blob>;
}
