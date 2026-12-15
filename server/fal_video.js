// Direct Fal.ai Kling v2.5 Turbo Standard video generator (Image-to-Video & Text-to-Video)
import { existsSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_I2V_MODEL = 'fal-ai/kling-video/v2.5-turbo/standard/image-to-video';
const DEFAULT_T2V_MODEL = 'fal-ai/kling-video/v2.5-turbo/standard/text-to-video';
const DEFAULT_NEGATIVE_PROMPT = 'blur, distortion, low quality, text, watermark, logo, deformed product';

const PROJECT_ROOT = fileURLToPath(new URL('..', import.meta.url));

export function getFalConfig() {
  const key = (process.env.FAL_KEY || '').trim();
  const i2vModel = (process.env.FAL_I2V_MODEL || DEFAULT_I2V_MODEL).trim();
  const t2vModel = (process.env.FAL_T2V_MODEL || process.env.FAL_VIDEO_MODEL || DEFAULT_T2V_MODEL).trim();
  const defaultScenes = Math.max(1, Math.min(8, Number(process.env.FAL_DEFAULT_SCENES) || 3));
  const defaultClipDuration = String(process.env.FAL_CLIP_DURATION || '5') === '10' ? '10' : '5';
  return {
    configured: Boolean(key),
    i2vModel,
    t2vModel,
    defaultScenes,
    defaultClipDuration,
    costPer5sUsd: /\/pro\//i.test(i2vModel) ? 0.35 : 0.21,
  };
}

function guessMime(pathOrUrl = '') {
  const ext = extname(String(pathOrUrl).split('?')[0]).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  return 'image/jpeg';
}

function extractDriveFileId(url = '') {
  const s = String(url);
  const m1 = s.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/);
  if (m1) return m1[1];
  const m2 = s.match(/drive\.google\.com\/(?:uc|thumbnail|open)\?[^#]*\bid=([a-zA-Z0-9_-]+)/);
  if (m2) return m2[1];
  return null;
}

/**
 * Normalisasi input foto produk agar pasti bisa dibaca oleh server Fal.ai:
 * - Google Drive URL → diunduh via Drive API / thumbnail lalu diubah menjadi data URI base64.
 * - Path lokal (/videos/... atau /assets/...) → dibaca dari disk menjadi data URI base64.
 * - URL publik HTTPS (Supabase Storage, dll.) → diteruskan langsung.
 */
async function resolveFalImageInput(rawUrl) {
  const url = String(rawUrl || '').trim();
  if (!url) return null;
  if (url.startsWith('data:image/')) return url;

  // Path lokal di dist/videos atau server/assets
  if (url.startsWith('/videos/') || url.startsWith('/assets/')) {
    const localPath = url.startsWith('/videos/')
      ? join(PROJECT_ROOT, 'dist', url.replace(/^\/+/, ''))
      : join(PROJECT_ROOT, 'server', url.replace(/^\/+/, ''));
    if (!existsSync(localPath)) {
      throw new Error(`File foto lokal tidak ditemukan: ${url}`);
    }
    const buf = readFileSync(localPath);
    return `data:${guessMime(localPath)};base64,${buf.toString('base64')}`;
  }

  // Google Drive URL → konversi ke base64 agar Fal.ai tidak mentok halaman redirect Drive
  const driveId = extractDriveFileId(url);
  if (driveId) {
    const driveKey = (process.env.GOOGLE_DRIVE_API_KEY || '').trim();
    const candidates = [
      driveKey ? `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveId)}?alt=media&key=${encodeURIComponent(driveKey)}` : null,
      `https://drive.google.com/thumbnail?id=${encodeURIComponent(driveId)}&sz=w1200`,
      `https://drive.google.com/uc?export=download&id=${encodeURIComponent(driveId)}`,
    ].filter(Boolean);

    for (const candidate of candidates) {
      try {
        const res = await fetch(candidate, { redirect: 'follow', signal: AbortSignal.timeout(15000) });
        if (!res.ok) continue;
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        if (!ct.startsWith('image/')) continue;
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > 2000) {
          return `data:${ct.split(';')[0]};base64,${buf.toString('base64')}`;
        }
      } catch {}
    }
    throw new Error(`Gagal mengunduh foto produk dari Google Drive (id: ${driveId}). Pastikan file dibagikan publik.`);
  }

  if (/^https?:\/\//i.test(url)) return url;
  throw new Error(`Format URL foto produk tidak valid: ${url}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function submitAndWaitClip({ falKey, model, prompt, imageInput, duration, sceneNumber, onStatus }) {
  const headers = {
    Authorization: `Key ${falKey}`,
    'Content-Type': 'application/json',
  };
  const body = {
    prompt,
    duration: String(duration || '5'),
    aspect_ratio: '9:16',
    negative_prompt: DEFAULT_NEGATIVE_PROMPT,
  };
  if (imageInput) {
    body.image_url = imageInput;
  }

  const submitRes = await fetch(`https://queue.fal.run/${model}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });

  if (!submitRes.ok) {
    const errText = await submitRes.text().catch(() => '');
    throw new Error(`Fal.ai submit gagal untuk Scene ${sceneNumber} (HTTP ${submitRes.status}): ${errText.slice(0, 220)}`);
  }

  const queued = await submitRes.json();
  const statusUrl = queued.status_url;
  const responseUrl = queued.response_url;
  if (!statusUrl || !responseUrl) {
    const directUrl = queued?.video?.url || queued?.video_url;
    if (directUrl) return { scene_number: sceneNumber, url: directUrl };
    throw new Error(`Fal.ai tidak mengembalikan status_url untuk Scene ${sceneNumber}.`);
  }

  onStatus?.('IN_QUEUE');

  const maxWaitMs = 15 * 60 * 1000;
  const started = Date.now();
  while (Date.now() - started < maxWaitMs) {
    await sleep(6000);
    const stRes = await fetch(statusUrl, {
      headers: { Authorization: `Key ${falKey}` },
      signal: AbortSignal.timeout(15000),
    });
    if (!stRes.ok) continue;
    const st = await stRes.json();
    const state = String(st.status || '').toUpperCase();
    onStatus?.(state);

    if (state === 'COMPLETED') {
      const outRes = await fetch(responseUrl, {
        headers: { Authorization: `Key ${falKey}` },
        signal: AbortSignal.timeout(20000),
      });
      if (!outRes.ok) {
        const t = await outRes.text().catch(() => '');
        throw new Error(`Gagal ambil hasil Scene ${sceneNumber} (HTTP ${outRes.status}): ${t.slice(0, 180)}`);
      }
      const out = await outRes.json();
      const videoUrl = out?.video?.url || out?.video_url || out?.data?.video?.url;
      if (!videoUrl) {
        throw new Error(`Fal.ai tidak mengembalikan URL video untuk Scene ${sceneNumber}.`);
      }
      return { scene_number: sceneNumber, url: videoUrl };
    }

    if (state === 'FAILED' || state === 'CANCELLED') {
      throw new Error(`Render Fal.ai Scene ${sceneNumber} gagal (${state}): ${st.error || 'unknown error'}`);
    }
  }

  throw new Error(`Render Fal.ai Scene ${sceneNumber} timeout melebihi 15 menit.`);
}

/**
 * Generate semua klip scene secara paralel langsung via Fal.ai API.
 */
export async function generateFalVideoClips({
  scenes = [],
  productImageUrls = [],
  clipDuration = '5',
  onProgress = () => {},
}) {
  const cfg = getFalConfig();
  const falKey = (process.env.FAL_KEY || '').trim();
  if (!falKey) {
    throw new Error('FAL_KEY belum diisi di file .env. Isi FAL_KEY dari fal.ai terlebih dahulu.');
  }
  if (!Array.isArray(scenes) || scenes.length === 0) {
    throw new Error('Daftar scene kosong.');
  }

  // Resolusi foto produk (support 1 foto atau multi-angle 1 foto per scene)
  const rawImages = (Array.isArray(productImageUrls) ? productImageUrls : [productImageUrls])
    .map((u) => String(u || '').trim())
    .filter(Boolean);

  let resolvedImages = [];
  if (rawImages.length > 0) {
    onProgress({
      stage: 'preparing_images',
      percent: 8,
      message: `Menyiapkan ${rawImages.length} foto produk asli untuk Image-to-Video...`,
    });
    resolvedImages = await Promise.all(rawImages.map((u) => resolveFalImageInput(u)));
  }

  const isI2V = resolvedImages.length > 0;
  const model = isI2V ? cfg.i2vModel : cfg.t2vModel;
  const total = scenes.length;
  let completed = 0;

  onProgress({
    stage: 'rendering_clips',
    percent: 15,
    completed: 0,
    total,
    mode: isI2V ? 'image-to-video' : 'text-to-video',
    model,
    message: `Mengirim ${total} scene ke Fal.ai (${isI2V ? 'Image-to-Video' : 'Text-to-Video'}) secara paralel...`,
  });

  const clipResults = await Promise.all(
    scenes.map(async (scene, idx) => {
      const sceneNum = Number(scene.scene_number) || idx + 1;
      const imageInput = isI2V ? resolvedImages[idx % resolvedImages.length] : null;
      const result = await submitAndWaitClip({
        falKey,
        model,
        prompt: String(scene.ai_video_prompt_en || scene.action_id || '').trim(),
        imageInput,
        duration: clipDuration,
        sceneNumber: sceneNum,
        onStatus: (state) => {
          if (state === 'COMPLETED') {
            completed += 1;
            const pct = 15 + Math.round((completed / total) * 60);
            onProgress({
              stage: 'rendering_clips',
              percent: pct,
              completed,
              total,
              message: `Klip AI selesai ${completed}/${total} scene...`,
            });
          }
        },
      });
      return {
        scene_number: sceneNum,
        url: result.url,
        overlay_text: scene.overlay_text || '',
      };
    })
  );

  clipResults.sort((a, b) => a.scene_number - b.scene_number);

  return {
    clips: clipResults,
    model,
    mode: isI2V ? 'image-to-video' : 'text-to-video',
    estimatedCostUsd: Number((total * cfg.costPer5sUsd * (Number(clipDuration) / 5)).toFixed(2)),
  };
}
