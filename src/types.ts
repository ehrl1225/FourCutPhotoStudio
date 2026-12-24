export type AppStep = 'setup' | 'frame' | 'capture' | 'result';

export type CompositeMode = 'over-frame' | 'under-frame';

export type PhotoFilter = 'none' | 'soft-film' | 'warm-winter' | 'mono';

export type PaperSize = '4x6' | '2x6-double' | 'a4';

export interface FrameSlot {
  index: number; // 1..4
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FrameDefinition {
  id: string;
  name: string;
  description: string;
  imageUrl: string;
  canvasWidth: number;
  canvasHeight: number;
  compositeMode: CompositeMode;
  slots: FrameSlot[];
  isCustom?: boolean;
}

export interface FrameOverlay {
  id: string;
  name: string;
  description: string;
  imageUrl: string;
}

export interface CameraDeviceInfo {
  deviceId: string;
  label: string;
}

export interface CameraCrop {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface CameraConfig {
  deviceId: string;
  resolution: 'fhd' | 'hd' | 'uhd';
  mirror: boolean;
  countdownSeconds: number; // 0 = 수동 셔터, 1..30초
  soundEnabled: boolean;
  useVirtualTestCamera: boolean;
  crop: CameraCrop;
  brightness: number; // -40 .. +40 (%)
}

export type PrinterDriver = 'cups' | 'windows' | 'win-dialog' | 'browser' | 'simulator';

export interface PrinterDevice {
  id: string;
  name: string;
  driver: PrinterDriver;
  status: 'ready' | 'busy' | 'offline';
  isDefault: boolean;
  note: string;
}

export interface PrintSettings {
  printerId: string;
  printerName: string;
  driver: PrinterDriver;
  paperSize: PaperSize;
  copies: number;
  borderless: boolean;
  brightness: number; // -15 .. +15
}

export interface PrintJob {
  id: string;
  sessionId: string;
  frameName: string;
  printerId: string;
  printerName: string;
  paperSize: string;
  copies: number;
  borderless: boolean;
  isTestPage: boolean;
  status: 'queued' | 'spooling' | 'printing' | 'completed' | 'failed';
  progress: number;
  thumbnailUrl: string;
  createdAt: string;
  updatedAt: string;
  error?: string;
}

export interface QrSettings {
  mode: 'builtin' | 'external';
  externalServerUrl: string;
  externalApiKey: string;
}

export interface QrShareResult {
  id: string;
  downloadUrl: string;
  fileUrl: string;
  expiresAt: string;
  target: 'local' | 'external';
  qrDataUrl: string;
}

export interface ArchivedSession {
  sessionId: string;
  frameId: string;
  frameName: string;
  createdAt: string;
  cuts: string[];
  finalFile: string | null;
  finalUrl: string | null;
  cutUrls: string[];
}
