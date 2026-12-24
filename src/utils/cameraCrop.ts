import type { CameraCrop } from '../types';

export const DEFAULT_CAMERA_CROP: CameraCrop = {
  top: 0,
  bottom: 0,
  left: 0,
  right: 0,
};

export interface SafeCropRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export function sanitizeCropValue(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(2000, Math.round(value)));
}

export function normalizeCameraCrop(crop?: Partial<CameraCrop> | null): CameraCrop {
  return {
    top: sanitizeCropValue(crop?.top ?? 0),
    bottom: sanitizeCropValue(crop?.bottom ?? 0),
    left: sanitizeCropValue(crop?.left ?? 0),
    right: sanitizeCropValue(crop?.right ?? 0),
  };
}

export function hasActiveCameraCrop(crop?: CameraCrop | null): boolean {
  if (!crop) return false;
  return crop.top > 0 || crop.bottom > 0 || crop.left > 0 || crop.right > 0;
}

/**
 * Computes a guaranteed-valid crop rectangle (at least 32x32 px remaining)
 * inside a raw camera frame of sourceWidth x sourceHeight.
 */
export function getSafeCameraCrop(
  sourceWidth: number,
  sourceHeight: number,
  crop?: CameraCrop | null
): SafeCropRect {
  const safeW = Math.max(32, Math.round(sourceWidth || 0));
  const safeH = Math.max(32, Math.round(sourceHeight || 0));
  const minRemaining = 32;

  const raw = normalizeCameraCrop(crop);
  const left = Math.min(raw.left, Math.max(0, safeW - minRemaining));
  const right = Math.min(raw.right, Math.max(0, safeW - left - minRemaining));
  const top = Math.min(raw.top, Math.max(0, safeH - minRemaining));
  const bottom = Math.min(raw.bottom, Math.max(0, safeH - top - minRemaining));

  return {
    sx: left,
    sy: top,
    sw: Math.max(minRemaining, safeW - left - right),
    sh: Math.max(minRemaining, safeH - top - bottom),
    top,
    bottom,
    left,
    right,
  };
}

export function formatCropSummary(crop?: CameraCrop | null): string {
  const c = normalizeCameraCrop(crop);
  const parts: string[] = [];
  if (c.top > 0) parts.push(`상${c.top}`);
  if (c.bottom > 0) parts.push(`하${c.bottom}`);
  if (c.left > 0) parts.push(`좌${c.left}`);
  if (c.right > 0) parts.push(`우${c.right}`);
  return parts.length > 0 ? `${parts.join('/')}px` : '';
}

export function sanitizeCameraBrightness(value?: number | null): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(-40, Math.min(40, Math.round(value)));
}

export function getCameraBrightnessCssFilter(brightness?: number | null): string {
  const b = sanitizeCameraBrightness(brightness);
  if (b === 0) return 'none';
  const factor = Math.max(0.55, Math.min(1.55, 1 + b / 100));
  return `brightness(${factor.toFixed(2)})`;
}

export function sanitizeCountdownSeconds(value?: number | null): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 3;
  return Math.max(0, Math.min(30, Math.round(value)));
}

