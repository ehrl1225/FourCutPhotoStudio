import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import dotenv from 'dotenv';
import express from 'express';
import type { Request, Response } from 'express';

dotenv.config();

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

// Resolve local archive directory strictly inside workspace or configured PHOTOS_DIR
const PHOTOS_ROOT = path.resolve(
  __dirname,
  process.env.PHOTOS_DIR && !process.env.PHOTOS_DIR.includes('..')
    ? process.env.PHOTOS_DIR
    : 'saved_photos'
);
const PRINT_SPOOL_DIR = path.join(PHOTOS_ROOT, '_print_spool');
const QR_SHARE_DIR = path.join(PHOTOS_ROOT, '_qr_shares');

for (const dir of [PHOTOS_ROOT, PRINT_SPOOL_DIR, QR_SHARE_DIR]) {
  fs.mkdirSync(dir, { recursive: true });
}

interface PrinterDevice {
  id: string;
  name: string;
  driver: 'cups' | 'windows' | 'win-dialog' | 'browser' | 'simulator';
  status: 'ready' | 'busy' | 'offline';
  isDefault: boolean;
  note: string;
}

interface PrintJob {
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
  filePath: string;
  thumbnailUrl: string;
  createdAt: string;
  updatedAt: string;
  error?: string;
}

interface QrRecord {
  id: string;
  filename: string;
  frameName: string;
  createdAt: number;
  expiresAt: number;
}

interface SessionMeta {
  sessionId: string;
  frameId: string;
  frameName: string;
  createdAt: string;
  cuts: string[];
  finalFile: string | null;
}

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{3,64}$/;
const SAFE_FILENAME_RE = /^[a-zA-Z0-9_.-]{3,80}$/;
const MAX_IMAGE_BYTES = 20 * 1024 * 1024; // 20 MB

const printJobs: PrintJob[] = [];
const qrStore = new Map<string, QrRecord>();
let isProcessingQueue = false;
let cachedSystemPrinters: PrinterDevice[] = [];

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function assertContainedPath(baseDir: string, targetPath: string): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  if (
    resolvedTarget !== resolvedBase &&
    !resolvedTarget.startsWith(resolvedBase + path.sep)
  ) {
    throw new Error('허용되지 않은 파일 경로입니다.');
  }
  return resolvedTarget;
}

function decodeImageDataUrl(dataUrl: string): { buffer: Buffer; ext: 'png' | 'jpg' } {
  if (typeof dataUrl !== 'string') {
    throw new Error('이미지 데이터가 올바르지 않습니다.');
  }
  const match = dataUrl.match(/^data:image\/(png|jpeg|jpg);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    throw new Error('PNG 또는 JPEG 형식의 이미지만 허용됩니다.');
  }
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length === 0 || buffer.length > MAX_IMAGE_BYTES) {
    throw new Error('이미지 크기가 제한(20MB)을 초과했습니다.');
  }
  // Verify magic bytes
  const isPng =
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47;
  const isJpg =
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff;
  if (!isPng && !isJpg) {
    throw new Error('유효한 PNG/JPEG 파일 시그니처가 아닙니다.');
  }
  return { buffer, ext: isPng ? 'png' : 'jpg' };
}

function isPrivateIpOrHost(hostname: string): boolean {
  const lower = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const allowLocalQr = process.env.ALLOW_LOCAL_QR_SERVER === 'true';

  // Always block cloud metadata & link-local addresses
  if (lower === 'metadata.google.internal' || lower === 'metadata.goog') {
    return true;
  }
  if (net.isIPv4(lower)) {
    const parts = lower.split('.').map(Number);
    if (parts[0] === 0 || (parts[0] === 169 && parts[1] === 254)) return true;
    if (!allowLocalQr) {
      if (parts[0] === 10 || parts[0] === 127) return true;
      if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
      if (parts[0] === 192 && parts[1] === 168) return true;
    }
    return false;
  }
  if (net.isIPv6(lower)) {
    if (lower === '::' || lower.startsWith('fe80')) return true;
    if (!allowLocalQr) {
      if (
        lower === '::1' ||
        lower.startsWith('fc') ||
        lower.startsWith('fd') ||
        lower.startsWith('::ffff:')
      ) {
        return true;
      }
    }
    return false;
  }
  if (!allowLocalQr) {
    if (
      lower === 'localhost' ||
      lower === '0.0.0.0' ||
      lower.endsWith('.local')
    ) {
      return true;
    }
  }
  return false;
}

async function discoverSystemPrinters(): Promise<PrinterDevice[]> {
  const printers: PrinterDevice[] = [];

  try {
    if (process.platform === 'win32') {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          'Get-Printer | Select-Object Name, PrinterStatus, Default | ConvertTo-Json -Compress',
        ],
        { timeout: 3500 }
      );
      const parsed = JSON.parse(stdout.trim() || '[]');
      const list = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of list) {
        if (item && typeof item.Name === 'string' && item.Name.trim()) {
          printers.push({
            id: `win:${item.Name.trim()}`,
            name: item.Name.trim(),
            driver: 'windows',
            status: 'ready',
            isDefault: Boolean(item.Default),
            note: 'Windows 로컬 프린터 스풀러',
          });
        }
      }
    } else {
      const { stdout } = await execFileAsync('lpstat', ['-p', '-d'], {
        timeout: 2500,
      });
      const defaultMatch = stdout.match(/system default destination:\s*(.+)/i);
      const defaultName = defaultMatch ? defaultMatch[1].trim() : '';
      const lines = stdout.split('\n');
      for (const line of lines) {
        const m = line.match(/^printer\s+(\S+)\s+(.*)$/i);
        if (m) {
          const pName = m[1].trim();
          const detail = m[2].toLowerCase();
          printers.push({
            id: `cups:${pName}`,
            name: pName,
            driver: 'cups',
            status: detail.includes('disabled') ? 'offline' : 'ready',
            isDefault: pName === defaultName,
            note: 'CUPS 로컬 비동기 프린터',
          });
        }
      }
    }
  } catch {
    // OS spooler unavailable (e.g., cloud preview container or no CUPS installed)
  }

  cachedSystemPrinters = printers;

  const detectedNames = printers.slice(0, 3).map((p) => p.name);
  const detectedSuffix =
    detectedNames.length > 0 ? ` (감지된 프린터: ${detectedNames.join(', ')})` : '';

  const result: PrinterDevice[] = [];

  if (process.platform === 'win32') {
    result.push(
      {
        id: 'win:photo-print-wizard',
        name: 'Windows 사진 인쇄 창 (사진 미리보기 · 드라이버 속성)',
        driver: 'win-dialog',
        status: 'ready',
        isDefault: true,
        note: `Windows 기본 '사진 인쇄' 창을 열어 프린터·용지·드라이버 옵션을 확인한 뒤 출력합니다${detectedSuffix}`,
      },
      {
        id: 'win:os-print-dialog',
        name: 'Windows 기본 인쇄 대화상자 (프린터 · 드라이버 기본 설정)',
        driver: 'win-dialog',
        status: 'ready',
        isDefault: false,
        note: `Windows 표준 인쇄 창을 띄워 [기본 설정]에서 설치된 프린터 드라이버 앱을 거쳐 출력합니다${detectedSuffix}`,
      },
      {
        id: 'win:photos-app',
        name: 'Windows 사진 앱으로 열기 (사진 앱에서 Ctrl+P 인쇄)',
        driver: 'win-dialog',
        status: 'ready',
        isDefault: false,
        note: 'Windows 사진 앱으로 완성본을 열어 확인한 뒤 Ctrl+P로 인쇄합니다',
      }
    );
  } else if (process.platform === 'darwin') {
    result.push({
      id: 'mac:preview-app',
      name: 'macOS 미리보기 앱으로 열기 (Cmd+P 인쇄)',
      driver: 'win-dialog',
      status: 'ready',
      isDefault: false,
      note: `macOS 미리보기 앱으로 완성본을 열어 Cmd+P 인쇄 창에서 출력합니다${detectedSuffix}`,
    });
  }

  result.push({
    id: 'browser:dialog',
    name: '운영체제 시스템 인쇄 창 (미리보기 · 4×6 인치)',
    driver: 'browser',
    status: 'ready',
    isDefault: process.platform !== 'win32',
    note: `운영체제/브라우저 인쇄 창을 열어 프린터와 드라이버 설정을 선택한 뒤 출력합니다${detectedSuffix}`,
  });

  return result;
}

async function dispatchJobToOsPrinter(job: PrintJob): Promise<void> {
  if (
    job.printerId === 'win:photo-print-wizard' ||
    job.printerId === 'win:os-print-dialog' ||
    job.printerId === 'win:photos-app'
  ) {
    if (process.platform !== 'win32') {
      throw new Error('Windows 인쇄 창은 Windows 환경에서만 사용할 수 있습니다.');
    }
    const mode =
      job.printerId === 'win:os-print-dialog'
        ? 'os-dialog'
        : job.printerId === 'win:photos-app'
          ? 'photos-app'
          : 'wizard';
    const psScript = `
$ErrorActionPreference = 'Stop'
$filePath = $env:FOURCUT_PRINT_FILE
$mode = $env:FOURCUT_DIALOG_MODE
$borderless = ($env:FOURCUT_BORDERLESS -eq '1')

if (-not (Test-Path -LiteralPath $filePath)) {
  throw '출력할 이미지 파일을 찾을 수 없습니다.'
}

function Convert-ToPrintJpeg([string]$srcPath) {
  if ([System.IO.Path]::GetExtension($srcPath).ToLowerInvariant() -ne '.png') {
    return $srcPath
  }
  try {
    Add-Type -AssemblyName System.Drawing
    $jpgPath = [System.IO.Path]::ChangeExtension($srcPath, '.jpg')
    $srcImg = [System.Drawing.Image]::FromFile($srcPath)
    try {
      $bmp = New-Object System.Drawing.Bitmap($srcImg.Width, $srcImg.Height)
      try {
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        try {
          $g.Clear([System.Drawing.Color]::White)
          $g.DrawImage($srcImg, 0, 0, $srcImg.Width, $srcImg.Height)
        } finally {
          $g.Dispose()
        }
        $jpegCodec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1
        if ($null -ne $jpegCodec) {
          $encParams = New-Object System.Drawing.Imaging.EncoderParameters(1)
          $encParams.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]98)
          $bmp.Save($jpgPath, $jpegCodec, $encParams)
        } else {
          $bmp.Save($jpgPath, [System.Drawing.Imaging.ImageFormat]::Jpeg)
        }
      } finally {
        $bmp.Dispose()
      }
    } finally {
      $srcImg.Dispose()
    }
    if (Test-Path -LiteralPath $jpgPath) {
      return $jpgPath
    }
  } catch {
    return $srcPath
  }
  return $srcPath
}

function Show-NativeOsPrintDialog([string]$imgPath, [bool]$isBorderless) {
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing
  [System.Windows.Forms.Application]::EnableVisualStyles()

  $img = [System.Drawing.Image]::FromFile($imgPath)
  $doc = New-Object System.Drawing.Printing.PrintDocument
  $dlg = New-Object System.Windows.Forms.PrintDialog
  $owner = New-Object System.Windows.Forms.Form

  try {
    $doc.DocumentName = 'FourCut Studio Photo'
    $doc.DefaultPageSettings.Landscape = $false
    if ($isBorderless) {
      $doc.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(0, 0, 0, 0)
    }
    $doc.add_PrintPage({
      param($sender, $e)
      $e.Graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
      $e.Graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
      $bounds = if ($isBorderless) { $e.PageBounds } else { $e.MarginBounds }
      $scaleX = $bounds.Width / $img.Width
      $scaleY = $bounds.Height / $img.Height
      $scale = [Math]::Min($scaleX, $scaleY)
      $drawW = [int]([Math]::Round($img.Width * $scale))
      $drawH = [int]([Math]::Round($img.Height * $scale))
      $drawX = $bounds.Left + [int](($bounds.Width - $drawW) / 2)
      $drawY = $bounds.Top + [int](($bounds.Height - $drawH) / 2)
      $e.Graphics.DrawImage($img, $drawX, $drawY, $drawW, $drawH)
      $e.HasMorePages = $false
    })

    $dlg.UseEXDialog = $true
    $dlg.AllowSomePages = $false
    $dlg.AllowSelection = $false
    $dlg.AllowCurrentPage = $false
    $dlg.Document = $doc

    $owner.TopMost = $true
    $owner.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen
    $owner.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::None
    $owner.Opacity = 0
    $owner.ShowInTaskbar = $false
    $owner.Size = New-Object System.Drawing.Size(1, 1)
    $owner.Show()
    $owner.Activate()

    $result = $dlg.ShowDialog($owner)
    if ($result -eq [System.Windows.Forms.DialogResult]::OK) {
      $doc.Print()
    }
  } finally {
    $owner.Close()
    $owner.Dispose()
    $dlg.Dispose()
    $doc.Dispose()
    $img.Dispose()
  }
}

$printPath = Convert-ToPrintJpeg $filePath

if ($mode -eq 'photos-app') {
  Start-Process -FilePath $printPath
  exit 0
}

if ($mode -eq 'os-dialog') {
  Show-NativeOsPrintDialog $printPath $borderless
  exit 0
}

$wizardOpened = $false
try {
  $wia = New-Object -ComObject WIA.CommonDialog
  try {
    $wia.ShowPhotoPrintingWizard($printPath)
    $wizardOpened = $true
  } catch {
    $refPath = $printPath
    $wia.ShowPhotoPrintingWizard([ref]$refPath)
    $wizardOpened = $true
  }
} catch {
  $wizardOpened = $false
}

if (-not $wizardOpened) {
  Show-NativeOsPrintDialog $printPath $borderless
}
`;
    await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-STA', '-Command', psScript],
      {
        timeout: 10 * 60 * 1000,
        env: {
          ...process.env,
          FOURCUT_PRINT_FILE: job.filePath,
          FOURCUT_DIALOG_MODE: mode,
          FOURCUT_BORDERLESS: job.borderless ? '1' : '0',
        },
      }
    );
    return;
  }

  if (job.printerId === 'mac:preview-app') {
    if (process.platform !== 'darwin') {
      throw new Error('macOS 미리보기 앱은 macOS 환경에서만 사용할 수 있습니다.');
    }
    await execFileAsync('open', ['-a', 'Preview', job.filePath], { timeout: 10000 });
    return;
  }

  throw new Error('지원되는 운영체제 인쇄 창 방식을 선택해주세요.');
}

async function processPrintQueue(): Promise<void> {
  if (isProcessingQueue) return;
  isProcessingQueue = true;

  try {
    while (true) {
      const nextJob = printJobs.find((j) => j.status === 'queued');
      if (!nextJob) break;

      nextJob.status = 'spooling';
      nextJob.progress = 20;
      nextJob.updatedAt = new Date().toISOString();

      try {
        await dispatchJobToOsPrinter(nextJob);
        nextJob.status = 'completed';
        nextJob.progress = 100;
        nextJob.updatedAt = new Date().toISOString();
      } catch (err) {
        nextJob.status = 'failed';
        nextJob.progress = 0;
        nextJob.error =
          err instanceof Error ? err.message : '프린터 전송 중 오류가 발생했습니다.';
        nextJob.updatedAt = new Date().toISOString();
      }
    }
  } finally {
    isProcessingQueue = false;
  }
}

function getBaseOrigin(req: Request): string {
  if (process.env.APP_URL && /^https?:\/\//i.test(process.env.APP_URL)) {
    return process.env.APP_URL.replace(/\/$/, '');
  }
  const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'http';
  const host = (req.headers['x-forwarded-host'] as string) || req.get('host') || `localhost:${PORT}`;
  return `${proto}://${host}`;
}

function purgeExpiredQrFiles(): void {
  const now = Date.now();
  for (const [id, rec] of qrStore.entries()) {
    if (rec.expiresAt <= now) {
      const target = path.join(QR_SHARE_DIR, rec.filename);
      try {
        if (fs.existsSync(target)) fs.unlinkSync(target);
      } catch {
        // ignore cleanup error
      }
      qrStore.delete(id);
    }
  }
}

setInterval(purgeExpiredQrFiles, 10 * 60 * 1000).unref();

async function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '25mb' }));

  // 1. Discover printers
  app.get('/api/printers', async (_req: Request, res: Response) => {
    const printers = await discoverSystemPrinters();
    res.json({
      printers,
      platform: process.platform,
      photosDir: PHOTOS_ROOT,
      defaultExternalQrUrl: process.env.EXTERNAL_QR_SERVER_URL || '',
    });
  });

  // 2. Enqueue asynchronous print job (returns 202 immediately so next shoot can begin)
  app.post('/api/print', async (req: Request, res: Response) => {
    try {
      const {
        imageDataUrl,
        printerId,
        printerName,
        paperSize = '4x6',
        copies = 1,
        borderless = true,
        sessionId = `session_${Date.now()}`,
        frameName = '네컷 프레임',
        isTestPage = false,
      } = req.body ?? {};

      const safeSession = SAFE_ID_RE.test(String(sessionId))
        ? String(sessionId)
        : `session_${Date.now()}`;
      const safeCopies = Math.max(1, Math.min(10, Math.floor(Number(copies) || 1)));
      const safePaper = ['4x6', '2x6-double', 'a4'].includes(String(paperSize))
        ? String(paperSize)
        : '4x6';

      const requestedPrinterId = String(printerId || 'win:photo-print-wizard');
      if (
        ![
          'win:photo-print-wizard',
          'win:os-print-dialog',
          'win:photos-app',
          'mac:preview-app',
        ].includes(requestedPrinterId)
      ) {
        res.status(400).json({
          error: '지원되는 운영체제 인쇄 창 방식을 선택해주세요.',
        });
        return;
      }

      const { buffer, ext } = decodeImageDataUrl(imageDataUrl);
      const jobId = `job_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
      const filename = `${jobId}.${ext}`;
      const filePath = assertContainedPath(PRINT_SPOOL_DIR, path.join(PRINT_SPOOL_DIR, filename));
      await fs.promises.writeFile(filePath, buffer);

      const nowIso = new Date().toISOString();
      const job: PrintJob = {
        id: jobId,
        sessionId: safeSession,
        frameName: String(frameName).slice(0, 80),
        printerId: requestedPrinterId,
        printerName: String(printerName || 'Windows 사진 인쇄 창').slice(0, 100),
        paperSize: safePaper,
        copies: safeCopies,
        borderless: Boolean(borderless),
        isTestPage: Boolean(isTestPage),
        status: 'queued',
        progress: 5,
        filePath,
        thumbnailUrl: `/api/print-jobs/${jobId}/preview`,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      printJobs.unshift(job);
      if (printJobs.length > 50) {
        printJobs.length = 50;
      }

      // Kick off background worker asynchronously without blocking HTTP response
      setImmediate(() => {
        void processPrintQueue();
      });

      res.status(202).json({
        job: { ...job, filePath: undefined },
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : '출력 요청을 처리할 수 없습니다.',
      });
    }
  });

  app.get('/api/print-jobs', (_req: Request, res: Response) => {
    res.json({
      jobs: printJobs.map((j) => ({ ...j, filePath: undefined })),
    });
  });

  app.get('/api/print-jobs/:id/preview', (req: Request, res: Response) => {
    const id = String(req.params.id || '');
    const job = printJobs.find((j) => j.id === id);
    if (!job || !fs.existsSync(job.filePath)) {
      res.status(404).json({ error: '출력 미리보기를 찾을 수 없습니다.' });
      return;
    }
    res.sendFile(job.filePath);
  });

  app.post('/api/print-jobs/:id/retry', (req: Request, res: Response) => {
    const id = String(req.params.id || '');
    const job = printJobs.find((j) => j.id === id);
    if (!job) {
      res.status(404).json({ error: '출력 작업을 찾을 수 없습니다.' });
      return;
    }
    job.status = 'queued';
    job.progress = 5;
    job.error = undefined;
    job.updatedAt = new Date().toISOString();
    setImmediate(() => {
      void processPrintQueue();
    });
    res.status(202).json({ job: { ...job, filePath: undefined } });
  });

  // 3. Local Photo Archive (auto-saves every single cut + final composite)
  app.post('/api/archive/cut', async (req: Request, res: Response) => {
    try {
      const { sessionId, cutIndex, imageDataUrl, frameId = '', frameName = '' } = req.body ?? {};
      if (!SAFE_ID_RE.test(String(sessionId || ''))) {
        res.status(400).json({ error: '올바르지 않은 세션 ID입니다.' });
        return;
      }
      const idx = Math.floor(Number(cutIndex));
      if (!Number.isFinite(idx) || idx < 1 || idx > 4) {
        res.status(400).json({ error: '컷 번호는 1~4 사이여야 합니다.' });
        return;
      }

      const { buffer, ext } = decodeImageDataUrl(imageDataUrl);
      const sessionDir = assertContainedPath(PHOTOS_ROOT, path.join(PHOTOS_ROOT, String(sessionId)));
      await fs.promises.mkdir(sessionDir, { recursive: true });

      const filename = `cut_${idx}.${ext}`;
      const filePath = assertContainedPath(sessionDir, path.join(sessionDir, filename));
      await fs.promises.writeFile(filePath, buffer);

      const metaPath = assertContainedPath(sessionDir, path.join(sessionDir, 'meta.json'));
      let meta: SessionMeta = {
        sessionId: String(sessionId),
        frameId: String(frameId).slice(0, 64),
        frameName: String(frameName).slice(0, 80),
        createdAt: new Date().toISOString(),
        cuts: [],
        finalFile: null,
      };
      if (fs.existsSync(metaPath)) {
        try {
          meta = JSON.parse(await fs.promises.readFile(metaPath, 'utf8')) as SessionMeta;
        } catch {
          // overwrite corrupted meta
        }
      }
      if (!meta.cuts.includes(filename)) {
        meta.cuts.push(filename);
        meta.cuts.sort();
      }
      if (frameId) meta.frameId = String(frameId).slice(0, 64);
      if (frameName) meta.frameName = String(frameName).slice(0, 80);
      await fs.promises.writeFile(metaPath, JSON.stringify(meta, null, 2), 'utf8');

      res.json({
        saved: true,
        url: `/api/archive/file/${encodeURIComponent(String(sessionId))}/${encodeURIComponent(filename)}`,
        relativePath: `${sessionId}/${filename}`,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : '개별 컷 저장에 실패했습니다.',
      });
    }
  });

  app.post('/api/archive/final', async (req: Request, res: Response) => {
    try {
      const { sessionId, imageDataUrl, frameId = '', frameName = '' } = req.body ?? {};
      if (!SAFE_ID_RE.test(String(sessionId || ''))) {
        res.status(400).json({ error: '올바르지 않은 세션 ID입니다.' });
        return;
      }

      const { buffer, ext } = decodeImageDataUrl(imageDataUrl);
      const sessionDir = assertContainedPath(PHOTOS_ROOT, path.join(PHOTOS_ROOT, String(sessionId)));
      await fs.promises.mkdir(sessionDir, { recursive: true });

      const filename = `final_4cut.${ext}`;
      const filePath = assertContainedPath(sessionDir, path.join(sessionDir, filename));
      await fs.promises.writeFile(filePath, buffer);

      const metaPath = assertContainedPath(sessionDir, path.join(sessionDir, 'meta.json'));
      let meta: SessionMeta = {
        sessionId: String(sessionId),
        frameId: String(frameId).slice(0, 64),
        frameName: String(frameName).slice(0, 80),
        createdAt: new Date().toISOString(),
        cuts: [],
        finalFile: filename,
      };
      if (fs.existsSync(metaPath)) {
        try {
          meta = JSON.parse(await fs.promises.readFile(metaPath, 'utf8')) as SessionMeta;
        } catch {
          // ignore
        }
      }
      meta.finalFile = filename;
      if (frameId) meta.frameId = String(frameId).slice(0, 64);
      if (frameName) meta.frameName = String(frameName).slice(0, 80);
      await fs.promises.writeFile(metaPath, JSON.stringify(meta, null, 2), 'utf8');

      res.json({
        saved: true,
        url: `/api/archive/file/${encodeURIComponent(String(sessionId))}/${encodeURIComponent(filename)}`,
        relativePath: `${sessionId}/${filename}`,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : '최종 사진 저장에 실패했습니다.',
      });
    }
  });

  app.get('/api/archive/sessions', async (_req: Request, res: Response) => {
    try {
      const entries = await fs.promises.readdir(PHOTOS_ROOT, { withFileTypes: true });
      const sessions: Array<SessionMeta & { finalUrl: string | null; cutUrls: string[] }> = [];

      for (const entry of entries) {
        if (!entry.isDirectory() || entry.name.startsWith('_')) continue;
        if (!SAFE_ID_RE.test(entry.name)) continue;
        const metaPath = assertContainedPath(
          PHOTOS_ROOT,
          path.join(PHOTOS_ROOT, entry.name, 'meta.json')
        );
        if (!fs.existsSync(metaPath)) continue;
        try {
          const meta = JSON.parse(await fs.promises.readFile(metaPath, 'utf8')) as SessionMeta;
          sessions.push({
            ...meta,
            finalUrl: meta.finalFile
              ? `/api/archive/file/${encodeURIComponent(meta.sessionId)}/${encodeURIComponent(meta.finalFile)}`
              : null,
            cutUrls: (meta.cuts || []).map(
              (c) => `/api/archive/file/${encodeURIComponent(meta.sessionId)}/${encodeURIComponent(c)}`
            ),
          });
        } catch {
          // skip unreadable session
        }
      }

      sessions.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
      res.json({ sessions: sessions.slice(0, 40), photosDir: PHOTOS_ROOT });
    } catch {
      res.json({ sessions: [], photosDir: PHOTOS_ROOT });
    }
  });

  app.post('/api/archive/open-folder', (req: Request, res: Response) => {
    try {
      const rawSessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId.trim() : '';
      let targetDir = PHOTOS_ROOT;
      if (rawSessionId) {
        if (!SAFE_ID_RE.test(rawSessionId)) {
          res.status(400).json({ error: '올바르지 않은 세션 폴더 이름입니다.' });
          return;
        }
        targetDir = assertContainedPath(PHOTOS_ROOT, path.join(PHOTOS_ROOT, rawSessionId));
      }
      if (!fs.existsSync(targetDir)) {
        res.status(404).json({ error: '열려는 저장 폴더를 찾을 수 없습니다.' });
        return;
      }

      if (process.platform === 'win32') {
        const child = spawn('explorer.exe', [targetDir], { detached: true, stdio: 'ignore' });
        child.unref();
        res.json({ ok: true, path: targetDir });
        return;
      }
      if (process.platform === 'darwin') {
        const child = spawn('open', [targetDir], { detached: true, stdio: 'ignore' });
        child.unref();
        res.json({ ok: true, path: targetDir });
        return;
      }
      if (process.env.DISPLAY || process.env.WAYLAND_DISPLAY) {
        const child = spawn('xdg-open', [targetDir], { detached: true, stdio: 'ignore' });
        child.unref();
        res.json({ ok: true, path: targetDir });
        return;
      }

      res.status(400).json({
        error:
          '현재 클라우드 웹 미리보기 환경에서는 PC 탐색기를 열 수 없습니다. Windows/macOS 데스크톱 앱에서 실행하면 저장 폴더가 바로 열립니다.',
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : '폴더를 여는 중 오류가 발생했습니다.',
      });
    }
  });

  app.get('/api/archive/file/:sessionId/:filename', (req: Request, res: Response) => {
    const sessionId = String(req.params.sessionId || '');
    const filename = String(req.params.filename || '');
    if (!SAFE_ID_RE.test(sessionId) || !SAFE_FILENAME_RE.test(filename)) {
      res.status(400).json({ error: '잘못된 파일 요청입니다.' });
      return;
    }
    try {
      const filePath = assertContainedPath(
        PHOTOS_ROOT,
        path.join(PHOTOS_ROOT, sessionId, filename)
      );
      if (!fs.existsSync(filePath)) {
        res.status(404).json({ error: '파일을 찾을 수 없습니다.' });
        return;
      }
      if (req.query.download === '1') {
        res.download(filePath, `${sessionId}_${filename}`);
      } else {
        res.sendFile(filePath);
      }
    } catch {
      res.status(403).json({ error: '접근할 수 없는 경로입니다.' });
    }
  });

  // 4. QR Share API Test & Upload (supports external standalone qr-server OR built-in local host)
  const TINY_TEST_PNG =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

  function resolveExternalDownloadUrl(
    configuredBase: string,
    returnedUrl: string | undefined,
    id: string | undefined,
    kind: 'd' | 'file'
  ): string {
    const cleanBase = configuredBase.replace(/\/$/, '');
    const fallback = id ? `${cleanBase}/${kind}/${encodeURIComponent(id)}` : cleanBase;
    if (!returnedUrl) return fallback;
    if (returnedUrl.includes('your-public-domain.example.com')) return fallback;
    try {
      const cfg = new URL(cleanBase);
      const ret = new URL(returnedUrl);
      // If user configured a local/LAN address and server explicitly advertises a real public HTTPS domain, keep server's public URL
      const cfgIsLocal =
        cfg.hostname === 'localhost' ||
        cfg.hostname === '127.0.0.1' ||
        cfg.hostname.startsWith('192.168.') ||
        cfg.hostname.startsWith('10.');
      const retIsLocal =
        ret.hostname === 'localhost' ||
        ret.hostname === '127.0.0.1' ||
        ret.hostname.startsWith('192.168.') ||
        ret.hostname.startsWith('10.');
      if (cfgIsLocal && !retIsLocal) {
        return returnedUrl;
      }
      // Otherwise keep the URL aligned with the exact server base the user configured
      if (id && (ret.origin !== cfg.origin || !ret.pathname.startsWith(cfg.pathname.replace(/\/$/, '')))) {
        return fallback;
      }
      return returnedUrl;
    } catch {
      return fallback;
    }
  }

  app.post('/api/qr/test', async (req: Request, res: Response) => {
    const started = Date.now();
    try {
      const { mode = 'auto', externalServerUrl = '', externalApiKey = '' } = req.body ?? {};
      const targetExternal =
        mode === 'builtin'
          ? ''
          : String(
              externalServerUrl ||
                (mode === 'auto' ? process.env.EXTERNAL_QR_SERVER_URL || '' : '')
            ).trim();

      if (!targetExternal) {
        if (mode === 'external') {
          res.status(400).json({ ok: false, error: '외부 QR 서버 URL을 먼저 입력해주세요.' });
          return;
        }
        const origin = getBaseOrigin(req);
        res.json({
          ok: true,
          target: 'local',
          statusCode: 200,
          latencyMs: Math.max(1, Date.now() - started),
          activePhotos: qrStore.size,
          message: `내장 QR 서버 정상 응답 (${origin})`,
        });
        return;
      }

      let parsedUrl: URL;
      try {
        parsedUrl = new URL(targetExternal);
      } catch {
        res.status(400).json({ ok: false, error: 'QR 서버 URL 형식이 올바르지 않습니다.' });
        return;
      }
      if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
        res.status(400).json({ ok: false, error: 'http 또는 https 주소만 사용할 수 있습니다.' });
        return;
      }
      if (isPrivateIpOrHost(parsedUrl.hostname)) {
        res.status(400).json({
          ok: false,
          error:
            '웹 서버 모드에서 로컬/사설 IP QR 서버를 테스트하려면 .env에 ALLOW_LOCAL_QR_SERVER=true를 설정하거나 Tauri 데스크톱 앱에서 실행하세요.',
        });
        return;
      }

      const base = `${parsedUrl.origin}${parsedUrl.pathname.replace(/\/$/, '')}`;
      let activePhotos: number | undefined;

      // Step 1: Check /health
      const healthRes = await fetch(`${base}/health`, {
        method: 'GET',
        signal: AbortSignal.timeout(8000),
      });
      if (!healthRes.ok) {
        res.status(502).json({
          ok: false,
          statusCode: healthRes.status,
          latencyMs: Date.now() - started,
          error: `/health 응답 오류 (HTTP ${healthRes.status})`,
        });
        return;
      }
      const healthJson = (await healthRes.json().catch(() => ({}))) as {
        activePhotos?: number;
      };
      if (typeof healthJson.activePhotos === 'number') {
        activePhotos = healthJson.activePhotos;
      }

      // Step 2: Verify /api/upload + optional x-api-key auth with 1x1 test PNG
      const apiKey = String(externalApiKey || process.env.EXTERNAL_QR_API_KEY || '').trim();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (apiKey) headers['x-api-key'] = apiKey;

      const uploadRes = await fetch(`${base}/api/upload`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          imageDataUrl: TINY_TEST_PNG,
          frameName: 'API 연결 테스트',
        }),
        signal: AbortSignal.timeout(10000),
      });

      const latencyMs = Date.now() - started;
      if (!uploadRes.ok) {
        const errText = await uploadRes.text().catch(() => '');
        const hint =
          uploadRes.status === 401
            ? 'API 키(x-api-key)가 서버의 UPLOAD_API_KEY와 일치하지 않습니다.'
            : `업로드 API 오류 (HTTP ${uploadRes.status}): ${errText.slice(0, 120)}`;
        res.status(uploadRes.status === 401 ? 401 : 502).json({
          ok: false,
          statusCode: uploadRes.status,
          latencyMs,
          error: hint,
        });
        return;
      }

      const uploadJson = (await uploadRes.json().catch(() => ({}))) as {
        id?: string;
        downloadUrl?: string;
      };
      res.json({
        ok: true,
        target: 'external',
        statusCode: uploadRes.status,
        latencyMs,
        activePhotos,
        sampleDownloadUrl: resolveExternalDownloadUrl(
          base,
          uploadJson.downloadUrl,
          uploadJson.id,
          'd'
        ),
        message: '외부 QR 서버 연결 및 업로드 인증 확인 완료',
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        latencyMs: Date.now() - started,
        error:
          err instanceof Error
            ? `서버 연결 실패: ${err.message}`
            : 'QR 서버에 연결할 수 없습니다.',
      });
    }
  });

  app.post('/api/qr/upload', async (req: Request, res: Response) => {
    try {
      const {
        mode = 'auto',
        imageDataUrl,
        frameName = '네컷 사진',
        externalServerUrl = '',
        externalApiKey = '',
      } = req.body ?? {};

      const { buffer, ext } = decodeImageDataUrl(imageDataUrl);
      const targetExternal =
        mode === 'builtin'
          ? ''
          : String(
              externalServerUrl ||
                (mode === 'auto' ? process.env.EXTERNAL_QR_SERVER_URL || '' : '')
            ).trim();

      if (mode === 'external' && !targetExternal) {
        res.status(400).json({ error: '외부 QR 서버 URL을 1단계 [장비 테스트]에서 먼저 입력해주세요.' });
        return;
      }

      // If an external internet-connected qr-server is configured, forward securely
      if (targetExternal) {
        let parsedUrl: URL;
        try {
          parsedUrl = new URL(targetExternal);
        } catch {
          res.status(400).json({ error: '외부 QR 서버 주소 형식이 올바르지 않습니다.' });
          return;
        }
        if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
          res.status(400).json({ error: '외부 QR 서버는 http 또는 https 주소여야 합니다.' });
          return;
        }
        if (isPrivateIpOrHost(parsedUrl.hostname)) {
          res.status(400).json({
            error:
              '웹 서버 모드에서 로컬/사설 IP QR 서버를 사용하려면 .env에 ALLOW_LOCAL_QR_SERVER=true를 설정하거나 Tauri 데스크톱 앱에서 실행하세요.',
          });
          return;
        }

        const base = `${parsedUrl.origin}${parsedUrl.pathname.replace(/\/$/, '')}`;
        const uploadEndpoint = `${base}/api/upload`;
        const apiKey = String(externalApiKey || process.env.EXTERNAL_QR_API_KEY || '').trim();
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
        };
        if (apiKey) {
          headers['x-api-key'] = apiKey;
        }

        const upstream = await fetch(uploadEndpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            imageDataUrl,
            frameName: String(frameName).slice(0, 80),
          }),
          signal: AbortSignal.timeout(15000),
        });

        if (!upstream.ok) {
          const text = await upstream.text().catch(() => '');
          res.status(502).json({
            error: `외부 QR 서버 응답 오류 (${upstream.status}): ${text.slice(0, 140)}`,
          });
          return;
        }

        const data = (await upstream.json()) as {
          id?: string;
          downloadUrl?: string;
          fileUrl?: string;
          expiresAt?: string;
        };
        if (!data.downloadUrl && !data.id) {
          res.status(502).json({ error: '외부 QR 서버에서 다운로드 URL을 반환하지 않았습니다.' });
          return;
        }

        const normalizedDownloadUrl = resolveExternalDownloadUrl(
          base,
          data.downloadUrl,
          data.id,
          'd'
        );
        const normalizedFileUrl = resolveExternalDownloadUrl(
          base,
          data.fileUrl,
          data.id,
          'file'
        );

        res.json({
          id: data.id || 'external',
          downloadUrl: normalizedDownloadUrl,
          fileUrl: normalizedFileUrl,
          expiresAt: data.expiresAt || new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
          target: 'external',
        });
        return;
      }

      // Built-in QR share fallback (works immediately in preview or public tunnel)
      const id = crypto.randomBytes(12).toString('hex');
      const filename = `${id}.${ext}`;
      const filePath = assertContainedPath(QR_SHARE_DIR, path.join(QR_SHARE_DIR, filename));
      await fs.promises.writeFile(filePath, buffer);

      const now = Date.now();
      const expiresAt = now + 24 * 60 * 60 * 1000;
      qrStore.set(id, {
        id,
        filename,
        frameName: String(frameName).slice(0, 80),
        createdAt: now,
        expiresAt,
      });

      const origin = getBaseOrigin(req);
      res.json({
        id,
        downloadUrl: `${origin}/d/${id}`,
        fileUrl: `${origin}/api/qr/file/${id}`,
        expiresAt: new Date(expiresAt).toISOString(),
        target: 'local',
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'QR 업로드에 실패했습니다.',
      });
    }
  });

  app.get('/api/qr/file/:id', (req: Request, res: Response) => {
    const id = String(req.params.id || '');
    if (!/^[a-f0-9]{16,32}$/.test(id)) {
      res.status(400).send('잘못된 요청입니다.');
      return;
    }
    const rec = qrStore.get(id);
    if (!rec || rec.expiresAt <= Date.now()) {
      res.status(404).send('만료되었거나 존재하지 않는 사진입니다.');
      return;
    }
    try {
      const filePath = assertContainedPath(QR_SHARE_DIR, path.join(QR_SHARE_DIR, rec.filename));
      if (!fs.existsSync(filePath)) {
        res.status(404).send('사진 파일을 찾을 수 없습니다.');
        return;
      }
      if (req.query.download === '1') {
        res.download(filePath, `fourcut_${id.slice(0, 8)}.png`);
      } else {
        res.sendFile(filePath);
      }
    } catch {
      res.status(403).send('접근이 거부되었습니다.');
    }
  });

  // Mobile-friendly download landing page when scanning QR code
  app.get('/d/:id', (req: Request, res: Response) => {
    const id = String(req.params.id || '');
    if (!/^[a-f0-9]{16,32}$/.test(id)) {
      res.status(400).send('잘못된 다운로드 링크입니다.');
      return;
    }
    const rec = qrStore.get(id);
    if (!rec || rec.expiresAt <= Date.now()) {
      res.status(404).send(`<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>만료된 사진 — 네컷 스튜디오</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0B0B0D;color:#F5F5F7;font-family:-apple-system,BlinkMacSystemFont,sans-serif;text-align:center;padding:24px}</style>
</head><body><div><h2>사진 보관 기간이 만료되었습니다</h2><p style="color:#A1A1AA">QR 다운로드 링크는 생성 후 24시간 동안 유효합니다.</p></div></body></html>`);
      return;
    }

    const safeTitle = escapeHtml(rec.frameName || '네컷 스튜디오 사진');
    const imgSrc = `/api/qr/file/${encodeURIComponent(id)}`;
    const dlHref = `/api/qr/file/${encodeURIComponent(id)}?download=1`;

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(`<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${safeTitle} — 네컷 스튜디오 다운로드</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      background: #0B0B0D;
      color: #F5F5F7;
      font-family: -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Noto Sans KR", sans-serif;
      display: flex;
      flex-direction: column;
      align-items: center;
      padding: 28px 20px 44px;
    }
    .wrap { width: 100%; max-width: 420px; display: flex; flex-direction: column; gap: 18px; }
    header { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 1px solid rgba(255,255,255,0.1); padding-bottom: 12px; }
    header h1 { font-size: 16px; margin: 0; font-weight: 600; }
    header span { font-size: 12px; color: #A1A1AA; }
    .frame-box { background: #141418; border: 1px solid rgba(255,255,255,0.08); border-radius: 14px; padding: 12px; }
    .frame-box img { width: 100%; height: auto; display: block; border-radius: 8px; }
    .btn {
      display: block; width: 100%; text-align: center; text-decoration: none;
      background: #E11D48; color: #fff; font-weight: 600; font-size: 15px;
      padding: 14px 20px; border-radius: 10px;
    }
    .hint { font-size: 12px; color: #A1A1AA; text-align: center; line-height: 1.6; margin: 0; }
  </style>
</head>
<body>
  <div class="wrap">
    <header>
      <h1>네컷 스튜디오</h1>
      <span>${safeTitle}</span>
    </header>
    <div class="frame-box">
      <img src="${imgSrc}" alt="${safeTitle}" />
    </div>
    <a class="btn" href="${dlHref}" download="fourcut_${encodeURIComponent(id.slice(0, 8))}.png">원본 고화질 사진 저장하기</a>
    <p class="hint">iPhone에서는 위 이미지를 길게 눌러 &ldquo;사진에 저장&rdquo;을 선택할 수도 있습니다.<br />링크는 촬영 후 24시간 동안 유지됩니다.</p>
  </div>
</body>
</html>`);
  });

  // 5. Mount Vite middleware in development or serve built dist/ in production
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[FourCut Studio] Server running on http://0.0.0.0:${PORT}`);
    console.log(`[FourCut Studio] Local photo archive: ${PHOTOS_ROOT}`);
  });
}

createApp().catch((err) => {
  console.error('Failed to start FourCut Studio server:', err);
  process.exit(1);
});
