import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { open as openNativeDialog } from '@tauri-apps/plugin-dialog';
import type {
  ArchivedSession,
  PrintJob,
  PrinterDevice,
  QrSettings,
} from '../types';
import {
  pickLocalSaveDirectory,
  supportsDirectoryPicker,
  type LocalDirectoryHandle,
} from '../utils/localFolder';

export type RuntimeKind = 'tauri' | 'web';

export function isTauriRuntime(): boolean {
  return (
    typeof window !== 'undefined' &&
    '__TAURI_INTERNALS__' in window
  );
}

export function getRuntimeKind(): RuntimeKind {
  return isTauriRuntime() ? 'tauri' : 'web';
}

export interface PrinterDiscoveryResult {
  printers: PrinterDevice[];
  platform: string;
  photosDir: string;
  defaultExternalQrUrl: string;
}

export interface EnqueuePrintParams {
  imageDataUrl: string;
  printerId: string;
  printerName: string;
  paperSize: string;
  copies: number;
  borderless: boolean;
  sessionId: string;
  frameName: string;
  isTestPage: boolean;
}

export interface QrUploadResult {
  id: string;
  downloadUrl: string;
  fileUrl: string;
  expiresAt: string;
  target: 'local' | 'external';
}

export interface QrTestResult {
  ok: boolean;
  target: 'local' | 'external';
  statusCode: number;
  latencyMs: number;
  activePhotos?: number;
  sampleDownloadUrl?: string;
  message: string;
}

export async function testQrServerBridge(
  qrSettings: QrSettings
): Promise<QrTestResult> {
  if (isTauriRuntime()) {
    return invoke<QrTestResult>('test_qr_server', {
      externalServerUrl: qrSettings.externalServerUrl,
      externalApiKey: qrSettings.externalApiKey,
    });
  }

  const res = await fetch('/api/qr/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode: qrSettings.mode,
      externalServerUrl:
        qrSettings.mode === 'external' ? qrSettings.externalServerUrl : '',
      externalApiKey:
        qrSettings.mode === 'external' ? qrSettings.externalApiKey : '',
    }),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'QR 서버 API 테스트에 실패했습니다.');
  }
  return data as QrTestResult;
}

/**
 * Generates a lightweight JPEG thumbnail (~6KB) for fast print queue previews in Tauri IPC.
 */
async function createCompactThumbnail(dataUrl: string): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const targetW = 140;
      const targetH = Math.max(140, Math.round((img.height / Math.max(1, img.width)) * targetW));
      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, targetW, targetH);
      resolve(canvas.toDataURL('image/jpeg', 0.78));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

export async function discoverPrintersBridge(): Promise<PrinterDiscoveryResult | null> {
  if (isTauriRuntime()) {
    return invoke<PrinterDiscoveryResult>('discover_printers');
  }
  const res = await fetch('/api/printers');
  if (!res.ok) return null;
  return res.json();
}

export async function enqueuePrintJobBridge(
  params: EnqueuePrintParams
): Promise<PrintJob> {
  if (isTauriRuntime()) {
    const thumbnailDataUrl = await createCompactThumbnail(params.imageDataUrl);
    return invoke<PrintJob>('enqueue_print_job', {
      imageDataUrl: params.imageDataUrl,
      thumbnailDataUrl,
      printerId: params.printerId,
      printerName: params.printerName,
      paperSize: params.paperSize,
      copies: params.copies,
      borderless: params.borderless,
      sessionId: params.sessionId,
      frameName: params.frameName,
      isTestPage: params.isTestPage,
    });
  }

  const res = await fetch('/api/print', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await res.json();
  if (!res.ok || !data.job) {
    throw new Error(data.error || '비동기 프린터 작업 등록에 실패했습니다.');
  }
  return data.job as PrintJob;
}

export async function getPrintJobsBridge(): Promise<PrintJob[]> {
  if (isTauriRuntime()) {
    return invoke<PrintJob[]>('get_print_jobs');
  }
  const res = await fetch('/api/print-jobs');
  if (!res.ok) return [];
  const data = await res.json();
  return Array.isArray(data.jobs) ? (data.jobs as PrintJob[]) : [];
}

export async function retryPrintJobBridge(jobId: string): Promise<void> {
  if (isTauriRuntime()) {
    await invoke<PrintJob>('retry_print_job', { jobId });
    return;
  }
  await fetch(`/api/print-jobs/${encodeURIComponent(jobId)}/retry`, {
    method: 'POST',
  });
}

export async function archiveCutBridge(params: {
  sessionId: string;
  cutIndex: number;
  imageDataUrl: string;
  frameId: string;
  frameName: string;
}): Promise<boolean> {
  if (isTauriRuntime()) {
    await invoke<string>('archive_cut', params);
    return true;
  }
  const res = await fetch('/api/archive/cut', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return res.ok;
}

export async function archiveFinalBridge(params: {
  sessionId: string;
  imageDataUrl: string;
  frameId: string;
  frameName: string;
}): Promise<boolean> {
  if (isTauriRuntime()) {
    await invoke<string>('archive_final', params);
    return true;
  }
  const res = await fetch('/api/archive/final', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return res.ok;
}

export async function listArchivedSessionsBridge(): Promise<{
  sessions: ArchivedSession[];
  photosDir: string;
}> {
  if (isTauriRuntime()) {
    return invoke<{ sessions: ArchivedSession[]; photosDir: string }>(
      'list_archived_sessions'
    );
  }
  const res = await fetch('/api/archive/sessions');
  if (!res.ok) return { sessions: [], photosDir: './saved_photos' };
  const data = await res.json();
  return {
    sessions: Array.isArray(data.sessions) ? data.sessions : [],
    photosDir: data.photosDir || './saved_photos',
  };
}

export async function openPhotosFolderBridge(sessionId?: string): Promise<string> {
  if (isTauriRuntime()) {
    return invoke<string>('open_photos_folder', {
      sessionId: sessionId || null,
    });
  }
  const res = await fetch('/api/archive/open-folder', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId: sessionId || '' }),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error || '저장 폴더를 열 수 없습니다.');
  }
  return String(data.path || '');
}

export async function pickSaveFolderBridge(): Promise<{
  nativePath?: string;
  browserHandle?: LocalDirectoryHandle | null;
} | null> {
  if (isTauriRuntime()) {
    const selected = await openNativeDialog({
      directory: true,
      multiple: false,
      title: '네컷 사진 자동 저장 폴더 선택',
    });
    if (typeof selected === 'string' && selected.trim()) {
      const updated = await invoke<string>('set_photos_dir', { path: selected });
      return { nativePath: updated };
    }
    return null;
  }

  if (supportsDirectoryPicker()) {
    const handle = await pickLocalSaveDirectory();
    if (handle) {
      return { browserHandle: handle };
    }
  }
  return null;
}

export function canPickSaveFolder(): boolean {
  return isTauriRuntime() || supportsDirectoryPicker();
}

export async function uploadPhotoForQrBridge(params: {
  imageDataUrl: string;
  frameName: string;
  qrSettings: QrSettings;
}): Promise<QrUploadResult> {
  if (isTauriRuntime()) {
    return invoke<QrUploadResult>('upload_qr_external', {
      imageDataUrl: params.imageDataUrl,
      frameName: params.frameName,
      externalServerUrl: params.qrSettings.externalServerUrl,
      externalApiKey: params.qrSettings.externalApiKey,
    });
  }

  const res = await fetch('/api/qr/upload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode: params.qrSettings.mode,
      imageDataUrl: params.imageDataUrl,
      frameName: params.frameName,
      externalServerUrl:
        params.qrSettings.mode === 'external'
          ? params.qrSettings.externalServerUrl
          : '',
      externalApiKey:
        params.qrSettings.mode === 'external'
          ? params.qrSettings.externalApiKey
          : '',
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'QR 코드 생성에 실패했습니다.');
  }
  return data as QrUploadResult;
}

export async function getFullscreenStateBridge(): Promise<boolean> {
  if (isTauriRuntime()) {
    try {
      return await getCurrentWindow().isFullscreen();
    } catch {
      return false;
    }
  }
  return Boolean(typeof document !== 'undefined' && document.fullscreenElement);
}

export async function setFullscreenStateBridge(fullscreen: boolean): Promise<boolean> {
  if (isTauriRuntime()) {
    try {
      await getCurrentWindow().setFullscreen(fullscreen);
      return await getCurrentWindow().isFullscreen();
    } catch {
      return fullscreen;
    }
  }

  if (typeof document === 'undefined') return false;
  try {
    if (fullscreen && !document.fullscreenElement) {
      await document.documentElement.requestFullscreen();
      return true;
    }
    if (!fullscreen && document.fullscreenElement) {
      await document.exitFullscreen();
      return false;
    }
    return Boolean(document.fullscreenElement);
  } catch {
    return Boolean(document.fullscreenElement);
  }
}
