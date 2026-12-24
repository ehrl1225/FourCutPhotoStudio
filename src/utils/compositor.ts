import type { FrameDefinition, PaperSize, PhotoFilter } from '../types';

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`이미지를 불러올 수 없습니다: ${src.slice(0, 80)}`));
    img.src = src;
  });
}

function getCanvasFilterString(filter: PhotoFilter, brightness: number): string {
  const bVal = Math.max(0.75, Math.min(1.25, 1 + brightness / 100));
  switch (filter) {
    case 'soft-film':
      return `brightness(${(bVal * 1.03).toFixed(2)}) contrast(0.95) saturate(0.92)`;
    case 'warm-winter':
      return `brightness(${(bVal * 1.02).toFixed(2)}) contrast(1.04) saturate(1.08) sepia(0.12)`;
    case 'mono':
      return `brightness(${bVal.toFixed(2)}) contrast(1.12) grayscale(1)`;
    case 'none':
    default:
      return brightness === 0 ? 'none' : `brightness(${bVal.toFixed(2)})`;
  }
}

/**
 * Draws a source image into a target rectangle using crisp center-crop "cover" fit.
 */
function drawImageCover(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number
): void {
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  if (!srcW || !srcH) return;

  const srcRatio = srcW / srcH;
  const dstRatio = dw / dh;

  let sx = 0;
  let sy = 0;
  let sw = srcW;
  let sh = srcH;

  if (srcRatio > dstRatio) {
    sw = srcH * dstRatio;
    sx = (srcW - sw) / 2;
  } else {
    sh = srcW / dstRatio;
    sy = (srcH - sh) / 2;
  }

  ctx.save();
  ctx.beginPath();
  ctx.rect(dx, dy, dw, dh);
  ctx.clip();
  ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
  ctx.restore();
}

/**
 * Composites 4 captured cuts into the exact pixel coordinates of the chosen frame.
 */
export async function compositeFourCut(
  frame: FrameDefinition,
  photos: Array<string | null>,
  filter: PhotoFilter = 'none',
  brightness = 0,
  overlayUrl?: string | null
): Promise<string> {
  const canvas = document.createElement('canvas');
  canvas.width = frame.canvasWidth;
  canvas.height = frame.canvasHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('브라우저 캔버스 컨텍스트를 초기화할 수 없습니다.');
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const [frameImg, overlayImg, ...loadedPhotos] = await Promise.all([
    loadImage(frame.imageUrl),
    overlayUrl ? loadImage(overlayUrl).catch(() => null) : Promise.resolve(null),
    ...photos.map((p) => (p ? loadImage(p).catch(() => null) : Promise.resolve(null))),
  ]);

  // Fill neutral white base
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const drawSlots = () => {
    const cssFilter = getCanvasFilterString(filter, brightness);
    frame.slots.forEach((slot, idx) => {
      const photo = loadedPhotos[idx];
      if (photo) {
        ctx.save();
        ctx.filter = cssFilter;
        drawImageCover(ctx, photo, slot.x, slot.y, slot.width, slot.height);
        ctx.restore();
      } else {
        ctx.fillStyle = '#F4F4F5';
        ctx.fillRect(slot.x, slot.y, slot.width, slot.height);
      }
    });
  };

  if (frame.compositeMode === 'under-frame') {
    // Transparent PNG frame: draw photos behind, frame graphic on top
    drawSlots();
    ctx.drawImage(frameImg, 0, 0, canvas.width, canvas.height);
  } else {
    // Opaque PNG frame: draw frame background first, then place photos cleanly inside exact slots
    ctx.drawImage(frameImg, 0, 0, canvas.width, canvas.height);
    drawSlots();
  }

  // Optional transparent character/sticker overlay drawn crisp above all 4 slots
  if (overlayImg) {
    ctx.save();
    if (brightness !== 0) {
      const bVal = Math.max(0.75, Math.min(1.25, 1 + brightness / 100));
      ctx.filter = `brightness(${bVal.toFixed(2)})`;
    }
    ctx.drawImage(overlayImg, 0, 0, canvas.width, canvas.height);
    ctx.restore();
  }

  return canvas.toDataURL('image/png', 1.0);
}

/**
 * Generates a high-resolution 4x6 photo printer calibration & test sheet.
 */
export function generatePrinterTestPage(
  printerName: string,
  paperSize: PaperSize,
  borderless: boolean
): string {
  const w = 1200;
  const h = 1800;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, w, h);

  // Outer crop & bleed frame
  ctx.strokeStyle = '#18181B';
  ctx.lineWidth = 4;
  ctx.strokeRect(36, 36, w - 72, h - 72);

  // Corner registration marks
  const marks: Array<[number, number]> = [
    [36, 36],
    [w - 36, 36],
    [36, h - 36],
    [w - 36, h - 36],
  ];
  ctx.strokeStyle = '#E11D48';
  ctx.lineWidth = 5;
  for (const [mx, my] of marks) {
    ctx.beginPath();
    ctx.moveTo(mx - 20, my);
    ctx.lineTo(mx + 20, my);
    ctx.moveTo(mx, my - 20);
    ctx.lineTo(mx, my + 20);
    ctx.stroke();
  }

  // Header typography
  ctx.fillStyle = '#09090B';
  ctx.font = '700 54px sans-serif';
  ctx.fillText('네컷 스튜디오 — 프린터 테스트 시트', 84, 150);

  ctx.fillStyle = '#52525B';
  ctx.font = '500 28px monospace';
  const nowStr = new Date().toLocaleString('ko-KR');
  ctx.fillText(`PRINTER : ${printerName}`, 84, 215);
  ctx.fillText(`PAPER   : ${paperSize.toUpperCase()} / ${borderless ? 'BORDERLESS' : 'FIT'}`, 84, 258);
  ctx.fillText(`TIME    : ${nowStr}`, 84, 301);

  // Color calibration bars (CMYK + RGB)
  const swatches = [
    { label: 'C', color: '#06B6D4' },
    { label: 'M', color: '#EC4899' },
    { label: 'Y', color: '#FACC15' },
    { label: 'K', color: '#18181B' },
    { label: 'R', color: '#EF4444' },
    { label: 'G', color: '#22C55E' },
    { label: 'B', color: '#3B82F6' },
  ];
  const barW = (w - 168) / swatches.length;
  swatches.forEach((s, i) => {
    const x = 84 + i * barW;
    ctx.fillStyle = s.color;
    ctx.fillRect(x, 370, barW - 10, 220);
    ctx.fillStyle = '#18181B';
    ctx.font = '700 26px monospace';
    ctx.fillText(s.label, x + 12, 628);
  });

  // Grayscale 10-step wedge
  const steps = 10;
  const stepW = (w - 168) / steps;
  for (let i = 0; i < steps; i++) {
    const v = Math.round((i / (steps - 1)) * 255);
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    ctx.fillRect(84 + i * stepW, 690, stepW - 4, 130);
    ctx.strokeStyle = '#D4D4D8';
    ctx.lineWidth = 1;
    ctx.strokeRect(84 + i * stepW, 690, stepW - 4, 130);
  }

  // Simulated 4-cut alignment wireframe preview
  ctx.fillStyle = '#18181B';
  ctx.font = '600 30px sans-serif';
  ctx.fillText('4컷 슬롯 정렬 검증 (2:3 포토 용지)', 84, 910);

  const previewSlots = [
    { label: 'CUT 01', x: 84, y: 1030, sw: 480, sh: 300 },
    { label: 'CUT 02', x: 636, y: 950, sw: 480, sh: 300 },
    { label: 'CUT 03', x: 84, y: 1360, sw: 480, sh: 300 },
    { label: 'CUT 04', x: 636, y: 1280, sw: 480, sh: 300 },
  ];
  for (const s of previewSlots) {
    ctx.fillStyle = '#F4F4F5';
    ctx.fillRect(s.x, s.y, s.sw, s.sh);
    ctx.strokeStyle = '#71717A';
    ctx.lineWidth = 3;
    ctx.strokeRect(s.x, s.y, s.sw, s.sh);
    ctx.fillStyle = '#27272A';
    ctx.font = '700 36px monospace';
    ctx.fillText(s.label, s.x + 170, s.y + 162);
  }

  ctx.fillStyle = '#71717A';
  ctx.font = '500 22px sans-serif';
  ctx.fillText('4개 모서리의 빨간 십자 마크가 잘리지 않으면 여백 설정이 정상입니다.', 84, h - 78);

  return canvas.toDataURL('image/png', 1.0);
}

/**
 * Draws a live animated studio test card onto a canvas when no physical camera is attached.
 */
export function drawVirtualStudioFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  elapsedMs: number,
  badgeText = 'STUDIO TEST CAM'
): void {
  const t = elapsedMs / 1000;

  // Soft studio backdrop gradient
  const grad = ctx.createLinearGradient(0, 0, width, height);
  grad.addColorStop(0, '#1C1B22');
  grad.addColorStop(0.5, '#2A2430');
  grad.addColorStop(1, '#161A20');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Subtle animated softbox key light glow
  const glowX = width * (0.5 + Math.sin(t * 0.8) * 0.14);
  const glowY = height * (0.38 + Math.cos(t * 0.6) * 0.08);
  const rad = ctx.createRadialGradient(glowX, glowY, 20, glowX, glowY, width * 0.45);
  rad.addColorStop(0, 'rgba(255, 228, 214, 0.28)');
  rad.addColorStop(0.55, 'rgba(225, 29, 72, 0.10)');
  rad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = rad;
  ctx.fillRect(0, 0, width, height);

  // Stylized portrait silhouette / winter studio subject
  const cx = width / 2;
  const cy = height * 0.56;
  const bob = Math.sin(t * 2.1) * 8;

  // Shoulders
  ctx.fillStyle = '#E4E4E7';
  ctx.beginPath();
  ctx.ellipse(cx, cy + height * 0.28 + bob * 0.5, width * 0.2, height * 0.18, 0, Math.PI, 0);
  ctx.fill();

  // Scarf
  ctx.fillStyle = '#E11D48';
  ctx.beginPath();
  ctx.roundRect(cx - width * 0.09, cy + height * 0.09 + bob * 0.8, width * 0.18, height * 0.055, 16);
  ctx.fill();

  // Head
  ctx.fillStyle = '#FDE6D8';
  ctx.beginPath();
  ctx.arc(cx, cy - height * 0.02 + bob, Math.min(width, height) * 0.14, 0, Math.PI * 2);
  ctx.fill();

  // Smiling eyes & mouth
  ctx.fillStyle = '#27272A';
  ctx.beginPath();
  ctx.arc(cx - width * 0.04, cy - height * 0.03 + bob, 6, 0, Math.PI * 2);
  ctx.arc(cx + width * 0.04, cy - height * 0.03 + bob, 6, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#27272A';
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(cx, cy + height * 0.005 + bob, 20, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.stroke();

  // Subtle snowfall dots
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  for (let i = 0; i < 18; i++) {
    const sx = ((i * 197 + t * 24 * ((i % 3) + 1)) % width);
    const sy = ((i * 131 + t * 48 * ((i % 2) + 1)) % height);
    ctx.beginPath();
    ctx.arc(sx, sy, (i % 3) + 2, 0, Math.PI * 2);
    ctx.fill();
  }

  // Minimal camera HUD text at top-left
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.font = '600 18px monospace';
  ctx.fillText(badgeText, 28, 40);
  ctx.fillStyle = 'rgba(255,255,255,0.48)';
  ctx.font = '500 14px monospace';
  ctx.fillText(new Date().toLocaleTimeString('ko-KR'), 28, 64);
}
