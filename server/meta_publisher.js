// Direct Meta Graph API v21.0 Auto-Publisher (Facebook Page Video & Instagram Business Reels) — Rp 0 / Gratis

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function getMetaPublishConfig() {
  const token = (process.env.META_PAGE_ACCESS_TOKEN || '').trim();
  const fbPageId = (process.env.META_FB_PAGE_ID || '').trim();
  const igUserId = (process.env.META_IG_USER_ID || '').trim();
  const graphVersion = (process.env.META_GRAPH_VERSION || 'v21.0').trim();
  return {
    configured: Boolean(token && (fbPageId || igUserId)),
    hasFacebook: Boolean(token && fbPageId),
    hasInstagram: Boolean(token && igUserId),
    fbPageId,
    igUserId,
    graphVersion,
  };
}

export function isMetaPublishConfigured() {
  return getMetaPublishConfig().configured;
}

async function publishFacebookVideo({ graphBase, fbPageId, token, videoUrl, caption }) {
  const body = new URLSearchParams({
    file_url: videoUrl,
    description: caption,
    access_token: token,
  });
  const res = await fetch(`${graphBase}/${encodeURIComponent(fbPageId)}/videos`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    signal: AbortSignal.timeout(60000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    throw new Error(data?.error?.message || `Facebook API HTTP ${res.status}`);
  }
  return data.id || null;
}

async function publishInstagramReels({ graphBase, igUserId, token, videoUrl, caption }) {
  // 1. Buat media container Reels
  const createBody = new URLSearchParams({
    media_type: 'REELS',
    video_url: videoUrl,
    caption,
    share_to_feed: 'true',
    access_token: token,
  });
  const createRes = await fetch(`${graphBase}/${encodeURIComponent(igUserId)}/media`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: createBody,
    signal: AbortSignal.timeout(45000),
  });
  const created = await createRes.json().catch(() => ({}));
  if (!createRes.ok || created.error || !created.id) {
    throw new Error(created?.error?.message || `IG container gagal (HTTP ${createRes.status})`);
  }
  const containerId = created.id;

  // 2. Poll status container hingga FINISHED (maks ±3 menit)
  const maxWaitMs = 3 * 60 * 1000;
  const started = Date.now();
  let ready = false;
  while (Date.now() - started < maxWaitMs) {
    await sleep(5000);
    const stRes = await fetch(
      `${graphBase}/${encodeURIComponent(containerId)}?fields=status_code,status&access_token=${encodeURIComponent(token)}`,
      { signal: AbortSignal.timeout(15000) }
    );
    const st = await stRes.json().catch(() => ({}));
    const code = String(st.status_code || '').toUpperCase();
    if (code === 'FINISHED') {
      ready = true;
      break;
    }
    if (code === 'ERROR' || code === 'EXPIRED') {
      throw new Error(`IG Reels processing gagal (${code}): ${st.status || 'unknown'}`);
    }
  }
  if (!ready) {
    throw new Error('IG Reels container timeout setelah 3 menit.');
  }

  // 3. Publish container
  const pubBody = new URLSearchParams({
    creation_id: containerId,
    access_token: token,
  });
  const pubRes = await fetch(`${graphBase}/${encodeURIComponent(igUserId)}/media_publish`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: pubBody,
    signal: AbortSignal.timeout(30000),
  });
  const published = await pubRes.json().catch(() => ({}));
  if (!pubRes.ok || published.error || !published.id) {
    throw new Error(published?.error?.message || `IG media_publish gagal (HTTP ${pubRes.status})`);
  }
  return published.id;
}

/**
 * Posting video MP4 langsung ke Facebook Page & Instagram Reels via Meta Graph API.
 */
export async function publishToMeta({ videoUrl, caption = '' }) {
  const cfg = getMetaPublishConfig();
  const token = (process.env.META_PAGE_ACCESS_TOKEN || '').trim();
  if (!cfg.configured) {
    return {
      success: false,
      error: 'META_PAGE_ACCESS_TOKEN serta META_FB_PAGE_ID / META_IG_USER_ID belum diisi di .env.',
    };
  }
  if (!/^https:\/\//i.test(String(videoUrl || ''))) {
    return {
      success: false,
      error: `videoUrl harus HTTPS publik agar bisa diambil server Meta (saat ini: ${videoUrl}). Isi PUBLIC_BASE_URL di .env.`,
    };
  }

  const graphBase = `https://graph.facebook.com/${cfg.graphVersion}`;
  const safeCaption = String(caption || '').slice(0, 2200);
  const errors = [];
  let facebookPostId = null;
  let instagramPostId = null;

  const jobs = [];
  if (cfg.hasFacebook) {
    jobs.push(
      publishFacebookVideo({ graphBase, fbPageId: cfg.fbPageId, token, videoUrl, caption: safeCaption })
        .then((id) => { facebookPostId = id; })
        .catch((e) => { errors.push(`Facebook: ${e.message}`); })
    );
  }
  if (cfg.hasInstagram) {
    jobs.push(
      publishInstagramReels({ graphBase, igUserId: cfg.igUserId, token, videoUrl, caption: safeCaption })
        .then((id) => { instagramPostId = id; })
        .catch((e) => { errors.push(`Instagram: ${e.message}`); })
    );
  }

  await Promise.all(jobs);

  const anySuccess = Boolean(facebookPostId || instagramPostId);
  return {
    success: anySuccess,
    facebookPostId,
    instagramPostId,
    error: errors.length ? errors.join(' | ') : null,
  };
}
