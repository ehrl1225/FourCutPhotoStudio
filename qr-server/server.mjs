import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express from 'express';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 4100);
const UPLOAD_API_KEY = (process.env.UPLOAD_API_KEY || '').trim();
const ALLOWED_ORIGIN = (process.env.ALLOWED_ORIGIN || '').trim();
const RETENTION_HOURS = Math.max(1, Number(process.env.RETENTION_HOURS || 24));
const STORAGE_DIR = path.resolve(__dirname, process.env.STORAGE_DIR || './uploads');
const MAX_IMAGE_BYTES = 20 * 1024 * 1024; // 20 MB

fs.mkdirSync(STORAGE_DIR, { recursive: true });

const records = new Map();

function escapeHtml(input) {
  return String(input)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function assertSafePath(baseDir, targetPath) {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  if (
    resolvedTarget !== resolvedBase &&
    !resolvedTarget.startsWith(resolvedBase + path.sep)
  ) {
    throw new Error('Invalid file path');
  }
  return resolvedTarget;
}

function parseImageDataUrl(dataUrl) {
  if (typeof dataUrl !== 'string') {
    throw new Error('Missing imageDataUrl');
  }
  const match = dataUrl.match(/^data:image\/(png|jpeg|jpg);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    throw new Error('Only PNG and JPEG data URLs are allowed');
  }
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length === 0 || buffer.length > MAX_IMAGE_BYTES) {
    throw new Error('Image size exceeds 20MB limit');
  }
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
    throw new Error('Invalid PNG/JPEG magic header');
  }
  return { buffer, ext: isPng ? 'png' : 'jpg' };
}

function timingSafeEquals(a, b) {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function purgeExpired() {
  const now = Date.now();
  for (const [id, rec] of records.entries()) {
    if (rec.expiresAt <= now) {
      const target = path.join(STORAGE_DIR, rec.filename);
      try {
        if (fs.existsSync(target)) fs.unlinkSync(target);
      } catch {
        // ignore
      }
      records.delete(id);
    }
  }
}

setInterval(purgeExpired, 15 * 60 * 1000).unref();

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '25mb' }));

if (ALLOWED_ORIGIN) {
  app.use((req, res, next) => {
    if (req.headers.origin === ALLOWED_ORIGIN) {
      res.setHeader('Access-Control-Allow-Origin', ALLOWED_ORIGIN);
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-api-key');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });
}

app.get('/health', (_req, res) => {
  res.json({ ok: true, activePhotos: records.size });
});

app.post('/api/upload', async (req, res) => {
  if (UPLOAD_API_KEY) {
    const provided = String(req.headers['x-api-key'] || '');
    if (!provided || !timingSafeEquals(provided, UPLOAD_API_KEY)) {
      res.status(401).json({ error: 'Invalid or missing x-api-key header' });
      return;
    }
  }

  try {
    const { imageDataUrl, frameName = '네컷 사진' } = req.body ?? {};
    const { buffer, ext } = parseImageDataUrl(imageDataUrl);
    const id = crypto.randomBytes(12).toString('hex');
    const filename = `${id}.${ext}`;
    const filePath = assertSafePath(STORAGE_DIR, path.join(STORAGE_DIR, filename));
    await fs.promises.writeFile(filePath, buffer);

    const now = Date.now();
    const expiresAt = now + RETENTION_HOURS * 60 * 60 * 1000;
    records.set(id, {
      id,
      filename,
      frameName: String(frameName).slice(0, 80),
      createdAt: now,
      expiresAt,
    });

    const rawConfiguredBase = (process.env.PUBLIC_BASE_URL || '').trim().replace(/\/$/, '');
    const configuredBase =
      rawConfiguredBase && !rawConfiguredBase.includes('your-public-domain.example.com')
        ? rawConfiguredBase
        : '';
    const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
      .split(',')[0]
      .trim();
    const forwardedHost = String(req.headers['x-forwarded-host'] || '')
      .split(',')[0]
      .trim();
    const proto = forwardedProto || req.protocol || 'http';
    const host = forwardedHost || req.get('host');
    const inferredBase = `${proto}://${host}`;
    const baseUrl = configuredBase || inferredBase;

    res.status(201).json({
      id,
      downloadUrl: `${baseUrl}/d/${id}`,
      fileUrl: `${baseUrl}/file/${id}`,
      expiresAt: new Date(expiresAt).toISOString(),
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Upload failed',
    });
  }
});

app.get('/file/:id', (req, res) => {
  const id = String(req.params.id || '');
  if (!/^[a-f0-9]{16,32}$/.test(id)) {
    res.status(400).send('Invalid photo ID');
    return;
  }
  const rec = records.get(id);
  if (!rec || rec.expiresAt <= Date.now()) {
    res.status(404).send('Photo expired or not found');
    return;
  }
  try {
    const filePath = assertSafePath(STORAGE_DIR, path.join(STORAGE_DIR, rec.filename));
    if (!fs.existsSync(filePath)) {
      res.status(404).send('File missing');
      return;
    }
    if (req.query.download === '1') {
      res.download(filePath, `fourcut_${id.slice(0, 8)}.png`);
    } else {
      res.sendFile(filePath);
    }
  } catch {
    res.status(403).send('Forbidden');
  }
});

app.get('/d/:id', (req, res) => {
  const id = String(req.params.id || '');
  if (!/^[a-f0-9]{16,32}$/.test(id)) {
    res.status(400).send('Invalid link');
    return;
  }
  const rec = records.get(id);
  if (!rec || rec.expiresAt <= Date.now()) {
    res.status(404).send(`<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>만료된 사진</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0B0B0D;color:#F5F5F7;font-family:-apple-system,sans-serif;text-align:center;padding:24px}</style>
</head><body><div><h2>보관 기간이 만료되었습니다</h2><p style="color:#A1A1AA">QR 링크는 생성 후 ${RETENTION_HOURS}시간 동안 유지됩니다.</p></div></body></html>`);
    return;
  }

  const title = escapeHtml(rec.frameName || '네컷 스튜디오');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(`<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title} — 사진 다운로드</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; background: #0B0B0D; color: #F5F5F7; font-family: -apple-system, BlinkMacSystemFont, "Noto Sans KR", sans-serif; display: flex; justify-content: center; padding: 28px 20px 44px; }
    .card { width: 100%; max-width: 420px; display: flex; flex-direction: column; gap: 18px; }
    header { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 1px solid rgba(255,255,255,0.1); padding-bottom: 12px; }
    header h1 { font-size: 16px; margin: 0; }
    header span { font-size: 12px; color: #A1A1AA; }
    .preview { background: #141418; border: 1px solid rgba(255,255,255,0.08); border-radius: 14px; padding: 12px; }
    .preview img { width: 100%; height: auto; border-radius: 8px; display: block; }
    .btn { display: block; width: 100%; text-align: center; text-decoration: none; background: #E11D48; color: #fff; font-weight: 600; font-size: 15px; padding: 14px 20px; border-radius: 10px; }
    .note { font-size: 12px; color: #A1A1AA; text-align: center; margin: 0; line-height: 1.6; }
  </style>
</head>
<body>
  <div class="card">
    <header><h1>네컷 스튜디오</h1><span>${title}</span></header>
    <div class="preview"><img src="/file/${encodeURIComponent(id)}" alt="${title}" /></div>
    <a class="btn" href="/file/${encodeURIComponent(id)}?download=1" download="fourcut_${encodeURIComponent(id.slice(0, 8))}.png">원본 고화질 사진 저장하기</a>
    <p class="note">iPhone에서는 이미지를 길게 눌러 &ldquo;사진에 저장&rdquo;할 수 있습니다.<br />업로드 후 ${RETENTION_HOURS}시간 뒤 자동 삭제됩니다.</p>
  </div>
</body>
</html>`);
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`[FourCut QR Server] Listening on http://0.0.0.0:${PORT}`);
  console.log(`[FourCut QR Server] Storage dir: ${STORAGE_DIR} (TTL: ${RETENTION_HOURS}h)`);
});
