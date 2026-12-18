import { agentById, agentsOf, divisionById } from '../shared/roster.js';
import { renderMarkdown } from './md.js';
import { getHistory, setHistory, clearHistory, streamChat, getCode } from './chat.js';

const $ = (id) => document.getElementById(id);
const initials = (name) => name.split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase();

export function createPanel({ onSelect, onClose, onStatus, onNeedCode, isDemo }) {
  const els = {
    avatar: $('avatar'),
    name: $('who-name'),
    role: $('who-role'),
    mates: $('mates'),
    messages: $('messages'),
    quick: $('quick'),
    form: $('composer'),
    input: $('input'),
    send: $('btn-send'),
    reset: $('btn-reset'),
    close: $('btn-close'),
  };

  let currentId = null;
  const live = new Map(); // agentId -> { text, el, abort }

  const scrollDown = (force = false) => {
    const m = els.messages;
    const near = m.scrollHeight - m.scrollTop - m.clientHeight < 140;
    if (force || near) m.scrollTop = m.scrollHeight;
  };

  function bubble(role, html, { text } = {}) {
    const wrap = document.createElement('div');
    wrap.className = `msg ${role}`;
    const b = document.createElement('div');
    b.className = 'bubble';
    if (role === 'user') b.textContent = text;
    else b.innerHTML = html;
    wrap.appendChild(b);
    if (role === 'assistant') {
      const tools = document.createElement('div');
      tools.className = 'tools';
      tools.innerHTML = '<button type="button" data-copy>Salin</button>';
      wrap.appendChild(tools);
    }
    return wrap;
  }

  const typingHtml = '<span class="typing" aria-label="Sedang mengetik"><i></i><i></i><i></i></span>';

  function paint(l) {
    if (!l.el) return;
    const b = l.el.querySelector('.bubble');
    b.innerHTML = l.text ? renderMarkdown(l.text) : typingHtml;
    scrollDown();
  }

  function renderEmpty(agent) {
    const first = agent.name.split(' ')[0];
    const e = document.createElement('div');
    e.className = 'empty';
    e.innerHTML = `<b>Halo, gue ${first}</b>${agent.role}. Tanya soal ${agent.focus}.`;
    els.messages.appendChild(e);
    els.quick.innerHTML = '';
    for (const q of agent.quick) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'q';
      btn.textContent = q;
      btn.addEventListener('click', () => submit(q));
      els.quick.appendChild(btn);
    }
  }

  async function render(agentId) {
    const agent = agentById(agentId);
    const div = divisionById(agent.division);
    document.body.style.setProperty('--c', div.color);
    els.avatar.style.setProperty('--c', div.color);
    els.avatar.textContent = initials(agent.name);
    els.name.textContent = agent.name;
    els.role.textContent = agent.role === div.name ? agent.role : `${agent.role} · ${div.name}`;

    // rekan satu divisi
    els.mates.innerHTML = '';
    const team = agentsOf(agent.division);
    if (team.length > 1) {
      for (const m of team) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'mate';
        b.style.setProperty('--c', div.color);
        b.setAttribute('aria-current', String(m.id === agentId));
        b.innerHTML = `<i>${initials(m.name)}</i>${m.name.split(' ')[0]}`;
        b.addEventListener('click', () => onSelect(m.id));
        els.mates.appendChild(b);
      }
    }

    els.messages.innerHTML = '';
    els.quick.innerHTML = '';
    const history = getHistory(agentId);
    const l = live.get(agentId);
    if (!history.length && !l) renderEmpty(agent);
    for (const m of history) {
      els.messages.appendChild(m.role === 'user' ? bubble('user', '', { text: m.content }) : bubble('assistant', renderMarkdown(m.content)));
    }
    if (l) {
      l.el = bubble('assistant', typingHtml);
      els.messages.appendChild(l.el);
      paint(l);
    }
    if (agentId === 'agnes') {
      // await agar card review muncul dulu baru scrollDown
      await loadAgnesReviewCard();
    }
    if (agentId === 'victor') {
      loadVictorRenderCard();
    }
    syncServerTasksForAgent(agentId);
    scrollDown(true);
    syncSend();
  }

  async function syncServerTasksForAgent(agentId) {
    if (!agentId) return;
    try {
      const res = await fetch('/api/agent/tasks', {
        headers: { 'x-access-code': getCode() },
      });
      if (!res.ok) return;
      const data = await res.json();
      if (!data.tasks || !Array.isArray(data.tasks)) return;

      // Urutkan secara kronologis (tugas lama di atas, tugas baru di bawah)
      const agentTasks = data.tasks.filter((t) => t.toId === agentId).reverse();
      if (!agentTasks.length) return;

      const currentHistory = getHistory(agentId);
      let updated = false;
      const newHistory = [...currentHistory];

      for (const t of agentTasks) {
        if (t.status === 'done' && t.result) {
          const userPrompt = t.fromId === 'agnes'
            ? `[🎖️ Instruksi Manajemen 1 Komando dari Agnes (Executive Manager)]:\n${t.task}`
            : `[Tugas Delegasi dari ${t.fromName} (${t.fromRole || 'Rekan'})]:\n${t.task}`;
          const alreadyExists = newHistory.some((m) => m.content === t.result || (m.role === 'user' && m.content === userPrompt));
          if (!alreadyExists) {
            newHistory.push({ role: 'user', content: userPrompt });
            newHistory.push({ role: 'assistant', content: t.result });
            updated = true;
          }
        }
      }

      if (updated || (currentHistory.length === 0 && newHistory.length > 0)) {
        setHistory(agentId, newHistory);
        if (currentId === agentId) {
          els.messages.innerHTML = '';
          for (const m of newHistory) {
            els.messages.appendChild(m.role === 'user' ? bubble('user', '', { text: m.content }) : bubble('assistant', renderMarkdown(m.content)));
          }
          if (agentId === 'agnes') loadAgnesReviewCard();
          if (agentId === 'victor') loadVictorRenderCard();
          scrollDown(true);
        }
      }

      const workingTask = agentTasks.find((t) => t.status === 'working');
      if (workingTask && currentId === agentId) {
        const existWorking = els.messages.querySelector('.task-working-badge');
        if (!existWorking) {
          const badge = document.createElement('div');
          badge.className = 'task-working-badge';
          badge.style.cssText = 'margin:10px 0;padding:8px 12px;background:#eff6ff;border:1px solid #bfdbfe;border-radius:8px;font-size:11.5px;color:#1e40af;';
          badge.innerHTML = `⚡ <strong>Sedang memproses tugas dari ${workingTask.fromName}:</strong><br><em>"${workingTask.task}"</em>`;
          els.messages.appendChild(badge);
          scrollDown(true);
        }
      }
    } catch (e) {
      console.warn('[syncServerTasksForAgent error]', e);
    }
  }

  async function loadAgnesReviewCard() {
    try {
      let targetId = null;
      const hashParts = location.hash.split('?');
      if (hashParts[1]) {
        const p = new URLSearchParams(hashParts[1]);
        targetId = p.get('review');
      }
      if (!targetId && location.search) {
        targetId = new URLSearchParams(location.search).get('review');
      }

      let post = null;
      if (targetId) {
        const res = await fetch(`/api/pipeline/post/${targetId}`, {
          headers: { 'x-access-code': getCode() },
        });
        if (res.ok) {
          const d = await res.json();
          post = d.post;
        }
      }

      if (!post) {
        const res = await fetch('/api/pipeline/pending', {
          headers: { 'x-access-code': getCode() },
        });
        if (res.ok) {
          const d = await res.json();
          post = d.posts?.[0] || null;
        }
      }

      if (!post || currentId !== 'agnes') return;

      // Bersihkan greeting kosong dan quick chips agar layar review bersih dan rapi
      els.messages.querySelector('.empty')?.remove();
      els.quick.innerHTML = '';

      const existingCard = els.messages.querySelector('.agnes-review-card');
      if (existingCard) existingCard.remove();

      const card = document.createElement('div');
      card.className = 'agnes-review-card';
      const isApproved = post.status === 'APPROVED';

      let rawVideoUrl = (post.post_url && !post.post_url.includes('mixkit.co')) ? post.post_url : '';
      const hasVideo = Boolean(rawVideoUrl);
      const videoSrc = hasVideo
        ? rawVideoUrl + (rawVideoUrl.includes('?') ? '' : '?t=' + (post.updated_at ? new Date(post.updated_at).getTime() : post.id))
        : '';

      card.innerHTML = `
        <div class="agnes-card-head">
          <div style="display:flex;align-items:center;gap:8px;">
            <span style="font-size:18px;">🎬</span>
            <div>
              <strong style="font-size:13.5px;color:#0f172a;">Review Konten #${post.id}</strong>
              <div style="font-size:11px;color:#64748b;">${post.topic || 'Lampu Navigate'} · ${post.platform || 'Instagram'}</div>
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:8px;">
            <span class="badge ${isApproved ? 'badge-approved' : 'badge-pending'}">${post.status}</span>
            <button type="button" id="btn-close-review-card" style="border:none;background:transparent;cursor:pointer;color:#94a3b8;font-size:16px;line-height:1;padding:2px 4px;" title="Tutup Card">✕</button>
          </div>
        </div>

        <div id="review-video-box" style="margin:10px 0;border-radius:12px;overflow:hidden;background:#000;border:1px solid var(--line);position:relative;${hasVideo ? '' : 'display:none;'}">
          <video id="review-video-player" controls playsinline preload="auto" style="width:100%;max-height:240px;display:block;object-fit:cover;" ${hasVideo ? `src="${videoSrc}"` : ''}></video>
          <div id="video-error-placeholder" style="display:none;position:absolute;inset:0;background:rgba(15,23,42,0.95);flex-direction:column;align-items:center;justify-content:center;padding:16px;text-align:center;color:#fff;">
            <span style="font-size:26px;margin-bottom:6px;">🎬</span>
            <strong style="font-size:12px;color:#facc15;margin-bottom:4px;">Video Tidak Dapat Diputar</strong>
            <p style="font-size:11px;color:#cbd5e1;margin:0;">Silakan unggah ulang file MP4 di bawah.</p>
          </div>
        </div>

        <div id="review-video-meta" style="display:${hasVideo ? 'flex' : 'none'};justify-content:space-between;align-items:center;margin-top:-6px;margin-bottom:8px;">
          <span style="font-size:11px;color:#16a34a;font-weight:600;">🎬 Video Siap Diputar</span>
          <a id="review-video-link" href="${rawVideoUrl || '#'}" target="_blank" style="font-size:11px;color:#0284c7;text-decoration:none;font-weight:600;">
            🔗 Buka Video di Tab Baru (MP4)
          </a>
        </div>

        <!-- Unggah Video Hasil AI Pembuat Konten (alur utama) -->
        <div style="margin-bottom:10px;padding:10px;background:#eff6ff;border:1.5px dashed #60a5fa;border-radius:10px;">
          <div style="font-size:11.5px;font-weight:700;color:#1e40af;margin-bottom:6px;">📤 Unggah MP4 hasil AI video (misal Google Flow) di sini, lalu klik APPROVE &amp; PUBLISH agar n8n otomatis posting ke Facebook &amp; Instagram.</div>
          <button type="button" id="btn-upload-main" style="width:100%;padding:9px 12px;background:#2563eb;color:#fff;border:none;border-radius:8px;font-weight:700;font-size:12px;cursor:pointer;">📤 Unggah Video MP4</button>
          <input type="file" id="input-upload-ugc" accept="video/mp4" style="display:none;" />
        </div>

        <div style="font-size:12px;color:#334155;background:#f8fafc;padding:10px;border-radius:10px;margin-bottom:8px;border:1px solid var(--line);line-height:1.4;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:4px;flex-wrap:wrap;">
            <strong style="color:#0f172a;font-size:11.5px;">📢 Caption Facebook / IG (Bisa Diedit Langsung):</strong>
            <div style="display:flex;gap:4px;">
              <button type="button" id="btn-gen-caption" style="padding:3px 7px;font-size:10.5px;background:#7c3aed;color:#fff;border:none;border-radius:5px;cursor:pointer;font-weight:600;">
                ✨ Buat Caption AI
              </button>
              <button type="button" id="btn-copy-adcopy" style="padding:3px 6px;font-size:10.5px;background:#e2e8f0;border:none;border-radius:5px;cursor:pointer;font-weight:600;">
                📋 Salin
              </button>
            </div>
          </div>
          <textarea id="agnes-caption-input" rows="5" style="width:100%;box-sizing:border-box;font-size:11.5px;color:#1e293b;background:#ffffff;padding:8px;border-radius:6px;border:1px solid #cbd5e1;font-family:inherit;line-height:1.45;resize:vertical;"></textarea>
        </div>

        <div style="font-size:11px;color:#475569;background:#f0fdf4;padding:6px 10px;border-radius:8px;margin-bottom:8px;border:1px solid #bbf7d0;">
          <b>Review Patrick:</b> ${(post.review_dewi || 'Konten siap dipublish').slice(0, 140)}...
        </div>

        <div style="display:flex;gap:8px;">
          <button type="button" id="btn-agnes-approve" class="btn-approve" ${isApproved ? 'disabled' : ''} style="flex:1;padding:10px;background:#10b981;color:#fff;border:none;border-radius:10px;font-weight:700;font-size:12px;cursor:pointer;">
            ${isApproved ? '✅ SUDAH DI-APPROVE' : '✅ APPROVE & PUBLISH'}
          </button>
          <button type="button" id="btn-agnes-revision" style="padding:10px 14px;background:#fef3c7;color:#92400e;border:1px solid #fde68a;border-radius:10px;font-weight:700;font-size:12px;cursor:pointer;">
            ✍️ Minta Revisi
          </button>
        </div>

        <!-- Form Inline Revisi Cepat Langsung di Kartu -->
        <div id="agnes-revision-box" style="display:none;margin-top:10px;background:#fffbeb;border:1px solid #fde68a;padding:10px;border-radius:10px;">
          <div style="font-size:11.5px;font-weight:700;color:#92400e;margin-bottom:6px;">✍️ Instruksi Revisi untuk Tim Agnes:</div>
          <textarea id="agnes-revision-input" rows="2" style="width:100%;padding:8px;border:1px solid #fcd34d;border-radius:6px;font-size:11px;resize:vertical;font-family:inherit;box-sizing:border-box;" placeholder="Tulis instruksi revisi (contoh: ubah naskah hook lebih heboh, perjelas watt dan garansi)..."></textarea>
          <div style="display:flex;gap:6px;justify-content:flex-end;margin-top:6px;">
            <button type="button" id="btn-cancel-revision" style="padding:5px 10px;font-size:11px;background:#f1f5f9;border:1px solid #cbd5e1;border-radius:6px;cursor:pointer;">Batal</button>
            <button type="button" id="btn-submit-revision-direct" style="padding:6px 12px;font-size:11px;background:#d97706;color:#fff;border:none;border-radius:6px;font-weight:700;cursor:pointer;">🚀 Kirim Revisi ke Agnes</button>
          </div>
        </div>

        <!-- OPSI TAMBAHAN: VIDEO AI UGC MODEL MANUSIA (HEDRA / KLING) -->
        <details style="margin-top:12px;background:#f8fafc;padding:10px;border-radius:10px;border:1px solid #e2e8f0;">
          <summary style="font-size:11px;font-weight:700;color:#64748b;cursor:pointer;">
            🛠️ Opsi Tambahan: Buat Talking Avatar di Hedra.com (Manual)
          </summary>
          <div style="margin-top:8px;">
            <div style="font-size:11px;color:#475569;line-height:1.4;margin-bottom:8px;">
              Jika ingin model berbicara realistis, unduh 2 bahan ini lalu unggah ke <b>Hedra.com</b>:
            </div>

            <!-- 1. Foto Model Pria Indonesia -->
            <div style="display:flex;gap:10px;align-items:center;background:#fff;padding:8px;border-radius:8px;border:1px solid #e2e8f0;margin-bottom:8px;">
              <img src="/api/ugc/download-model?preview=1" alt="Model Navigate 400W" style="width:50px;height:50px;border-radius:6px;object-fit:cover;border:1px solid #cbd5e1;flex-shrink:0;" />
              <div style="flex:1;min-width:0;">
                <div style="font-size:11px;font-weight:700;color:#1e293b;margin-bottom:2px;">1. Foto Model Pria Indonesia</div>
                <a href="/api/ugc/download-model" download="model-navigate-400w.png" style="padding:4px 8px;background:#15803d;color:#fff;border-radius:5px;font-size:10px;text-decoration:none;font-weight:600;display:inline-flex;align-items:center;gap:4px;">
                  📥 Unduh Foto PNG (51 KB)
                </a>
              </div>
            </div>

            <!-- 2. Voiceover Suara Ardi (Neural) -->
            <div style="background:#fff;padding:8px;border-radius:8px;border:1px solid #e2e8f0;margin-bottom:8px;">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
                <span style="font-size:11px;font-weight:700;color:#0369a1;">2. Suara Voiceover Ardi (Neural)</span>
                <a href="/api/ugc/download-audio" download="suara-navigate-400w.mp3" style="padding:4px 8px;background:#0284c7;color:#fff;border-radius:5px;font-size:10px;text-decoration:none;font-weight:600;display:inline-flex;align-items:center;gap:4px;">
                  📥 Unduh MP3
                </a>
              </div>
              <audio controls src="/api/ugc/download-audio?stream=1" style="width:100%;height:30px;outline:none;"></audio>
            </div>

            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;">
              <a href="https://www.hedra.com" target="_blank" style="padding:6px 10px;background:#7e22ce;color:#fff;border-radius:6px;font-size:11px;text-decoration:none;font-weight:600;display:inline-flex;align-items:center;gap:4px;">
                🌐 Buka Hedra.com (Gratis)
              </a>
            </div>

            <div style="border-top:1px dashed #cbd5e1;padding-top:8px;margin-top:6px;display:flex;align-items:center;justify-content:space-between;">
              <span style="font-size:11px;color:#334155;">Punya video hasil Hedra?</span>
              <button type="button" onclick="this.closest('.agnes-review-card')?.querySelector('#input-upload-ugc')?.click()" style="padding:5px 10px;background:#0f172a;color:#fff;border:none;border-radius:6px;font-size:11px;cursor:pointer;font-weight:600;">
                📤 Pasang Video ke Sini
              </button>
            </div>
          </div>
        </details>
      `;

      const videoPlayer = card.querySelector('#review-video-player');
      const videoBox = card.querySelector('#review-video-box');
      const videoMeta = card.querySelector('#review-video-meta');
      const videoLink = card.querySelector('#review-video-link');
      const videoErrorPlaceholder = card.querySelector('#video-error-placeholder');
      if (videoPlayer && videoErrorPlaceholder) {
        videoPlayer.addEventListener('error', () => {
          if (videoPlayer.getAttribute('src')) videoErrorPlaceholder.style.display = 'flex';
        });
      }

      card.querySelector('#input-upload-ugc')?.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = async () => {
          try {
            const res = await fetch('/api/pipeline/upload-video', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'x-access-code': getCode() },
              body: JSON.stringify({ postId: post.id, videoBase64: reader.result }),
            });
            const data = await res.json();
            if (data.success && data.videoUrl) {
              if (videoBox) videoBox.style.display = 'block';
              if (videoMeta) videoMeta.style.display = 'flex';
              if (videoLink) videoLink.href = data.videoUrl;
              if (videoErrorPlaceholder) videoErrorPlaceholder.style.display = 'none';
              if (videoPlayer) {
                videoPlayer.src = data.videoUrl + '?t=' + Date.now();
                videoPlayer.load();
                videoPlayer.play().catch(() => { });
              }
              alert('✅ Video MP4 berhasil dipasang ke Meja Agnes!');
            }
          } catch (err) {
            alert('Gagal mengunggah video: ' + err.message);
          }
        };
        reader.readAsDataURL(file);
      });

      card.querySelector('#btn-upload-main')?.addEventListener('click', () => {
        card.querySelector('#input-upload-ugc')?.click();
      });

      card.querySelector('#btn-close-review-card')?.addEventListener('click', () => {
        card.remove();
      });

      const captionInput = card.querySelector('#agnes-caption-input');
      if (captionInput) {
        captionInput.value = (post.final_content || post.draft_nadia || '').trim();
      }

      card.querySelector('#btn-gen-caption')?.addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        const old = btn.textContent;
        btn.disabled = true;
        btn.textContent = '⏳ Menulis...';
        try {
          const r = await fetch('/api/pipeline/generate-caption', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-access-code': getCode() },
            body: JSON.stringify({ postId: post.id, topic: post.topic }),
          });
          const data = await r.json();
          if (data.success && data.caption && captionInput) {
            captionInput.value = data.caption;
            btn.textContent = '✅ Siap!';
          } else {
            alert(data.error || 'Gagal membuat caption.');
            btn.textContent = old;
          }
        } catch (err) {
          alert('Gagal membuat caption: ' + err.message);
          btn.textContent = old;
        } finally {
          btn.disabled = false;
          setTimeout(() => { btn.textContent = old; }, 2000);
        }
      });

      card.querySelector('#btn-copy-adcopy')?.addEventListener('click', (e) => {
        const btn = e.currentTarget;
        const textToCopy = captionInput?.value || post.final_content || post.draft_nadia || '';
        if (navigator.clipboard) {
          navigator.clipboard.writeText(textToCopy).then(() => {
            btn.textContent = '✅ Tersalin!';
            setTimeout(() => { btn.textContent = '📋 Salin Naskah'; }, 2000);
          }).catch(() => { });
        }
      });

      card.querySelector('#btn-agnes-approve')?.addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        btn.textContent = 'Memproses...';
        try {
          const r = await fetch('/api/pipeline/approve', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-access-code': getCode() },
            body: JSON.stringify({
              postId: post.id,
              caption: captionInput?.value?.trim() || '',
            }),
          });
          const res = await r.json();
          if (res.success) {
            btn.textContent = res.publish?.sent ? '✅ APPROVED · Sedang diposting n8n...' : '✅ BERHASIL DI-APPROVE!';
            btn.style.background = '#059669';
            if (res.publish && !res.publish.sent) alert(res.message);
            const b = card.querySelector('.badge');
            if (b) {
              b.className = 'badge badge-approved';
              b.textContent = 'APPROVED';
            }
          } else {
            alert(res.error || 'Gagal approve');
            btn.disabled = false;
            btn.textContent = '✅ APPROVE & PUBLISH';
          }
        } catch {
          alert('Gagal menghubungi server.');
          btn.disabled = false;
          btn.textContent = '✅ APPROVE & PUBLISH';
        }
      });

      const revBox = card.querySelector('#agnes-revision-box');
      const revInput = card.querySelector('#agnes-revision-input');

      card.querySelector('#btn-agnes-revision')?.addEventListener('click', () => {
        if (revBox) {
          const isHidden = revBox.style.display === 'none';
          revBox.style.display = isHidden ? 'block' : 'none';
          if (isHidden && revInput) {
            revInput.focus();
          }
        }
        els.input.value = `Agnes, tolong instruksikan tim untuk revisi konten #${post.id} "${post.topic}": `;
        autosize();
        syncSend();
      });

      card.querySelector('#btn-cancel-revision')?.addEventListener('click', () => {
        if (revBox) revBox.style.display = 'none';
      });

      card.querySelector('#btn-submit-revision-direct')?.addEventListener('click', () => {
        const note = (revInput?.value || '').trim();
        const text = `Agnes, tolong instruksikan tim untuk revisi konten #${post.id} "${post.topic}": ${note || 'Tolong revisi naskah dan videonya.'}`;
        if (revBox) revBox.style.display = 'none';
        submit(text);
      });

      els.messages.appendChild(card);
      // Scroll ke card review Agnes agar langsung terlihat
      card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (e) {
      console.warn('[agnes review card error]', e);
    }
  }

  async function loadVictorRenderCard() {
    try {
      if (currentId !== 'victor') return;

      const existingCard = els.messages.querySelector('.victor-video-card');
      if (existingCard) existingCard.remove();

      let postId = 1795490268558;
      try {
        const res = await fetch('/api/pipeline/pending', {
          headers: { 'x-access-code': getCode() },
        });
        if (res.ok) {
          const d = await res.json();
          if (d.posts?.[0]?.id) postId = d.posts[0].id;
        }
      } catch { }

      const getLatestVictorText = () => {
        const victorHistory = getHistory('victor') || [];
        return [...victorHistory].reverse().find((m) => m.role === 'assistant')?.content?.trim() || '';
      };
      const getLatestUserPrompt = () => {
        const victorHistory = getHistory('victor') || [];
        return [...victorHistory].reverse().find((m) => m.role === 'user')?.content?.trim() || '';
      };

      let videoCfg = null;
      try {
        const q = encodeURIComponent(getLatestUserPrompt().slice(0, 80));
        const cfgRes = await fetch(`/api/pipeline/video-config${q ? `?q=${q}` : ''}`, {
          headers: { 'x-access-code': getCode() },
        });
        if (cfgRes.ok) videoCfg = await cfgRes.json();
      } catch { }

      const escHtml = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

      const extractPromptBlocks = (md) => {
        const blocks = [];
        const re = /#{1,6}\s*([^\n]*prompt[^\n]*)\r?\n+```[a-zA-Z0-9_-]*\r?\n([\s\S]*?)```/gi;
        let m;
        while ((m = re.exec(md)) !== null) {
          const title = m[1].replace(/[*_`]/g, '').trim();
          const body = m[2].trim();
          if (body) blocks.push({ title, body });
        }
        return blocks;
      };

      const latestVictorText = getLatestVictorText();
      const promptBlocks = extractPromptBlocks(latestVictorText);
      const promptButtonsHtml = promptBlocks.length
        ? `<div id="victor-scene-buttons" style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;">
            ${promptBlocks.map((b, i) => `
              <button type="button" class="btn-victor-scene-prompt" data-idx="${i}" style="flex:1;min-width:130px;padding:7px 10px;background:#0f766e;color:#fff;border:none;border-radius:6px;font-weight:600;font-size:11px;cursor:pointer;">
                Salin ${escHtml(b.title.replace(/^Prompt\s*(Google\s*Flow\s*[-–—]?\s*)?/i, 'Prompt '))}
              </button>
            `).join('')}
          </div>`
        : '';

      const falReady = Boolean(videoCfg?.fal?.configured);
      const elReady = Boolean(videoCfg?.elevenLabs?.configured);
      const metaReady = Boolean(videoCfg?.metaPublish?.configured);
      const driveImages = Array.isArray(videoCfg?.driveImages) ? videoCfg.driveImages : [];
      const defaultSceneCount = videoCfg?.fal?.defaultScenes || 3;
      const defaultClipDuration = videoCfg?.fal?.defaultClipDuration || '5';
      const costPer5s = videoCfg?.fal?.costPer5sUsd || 0.21;
      const calcTotalSec = (sc, dur) => sc * Number(dur || 5);
      const calcEstCost = (sc, dur) => (sc * costPer5s * (Number(dur || 5) / 5)).toFixed(2);

      const driveOptionsHtml = driveImages.map((img) =>
        `<option value="${escHtml(img.url)}">${escHtml(img.name)} (${escHtml(img.path || 'Drive')})</option>`
      ).join('');
      const supaOptionHtml = videoCfg?.supabaseDefaultImage
        ? `<option value="${escHtml(videoCfg.supabaseDefaultImage)}">Foto Produk Default (Supabase)</option>`
        : '';

      const card = document.createElement('div');
      card.className = 'victor-video-card';
      card.style.cssText = 'margin:14px 0 10px 0;padding:14px;background:#f8fafc;border:1.5px solid #0284c7;border-radius:12px;box-shadow:0 4px 12px rgba(2,132,199,0.1);';

      card.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
          <div style="font-weight:700;color:#0f172a;font-size:13px;">
            Studio Produksi Video AI — Victor
          </div>
          <div style="display:flex;gap:4px;flex-wrap:wrap;font-size:10px;font-weight:700;">
            <span style="padding:2px 7px;border-radius:4px;background:${falReady ? '#dcfce7' : '#fee2e2'};color:${falReady ? '#166534' : '#991b1b'};">
              Fal.ai: ${falReady ? 'Aktif' : 'Belum di-.env'}
            </span>
            <span style="padding:2px 7px;border-radius:4px;background:${elReady ? '#dbeafe' : '#f1f5f9'};color:${elReady ? '#1e40af' : '#475569'};">
              Suara: ${elReady ? 'ElevenLabs' : 'Edge-TTS'}
            </span>
            <span style="padding:2px 7px;border-radius:4px;background:${metaReady ? '#dcfce7' : '#f1f5f9'};color:${metaReady ? '#166534' : '#475569'};">
              Publish: ${metaReady ? 'Meta API' : 'Manual/n8n'}
            </span>
          </div>
        </div>

        <p style="font-size:11.5px;color:#334155;margin:0 0 10px 0;line-height:1.45;">
          Generate video Reels 9:16 langsung di website (Fal.ai Kling I2V + ${elReady ? 'ElevenLabs' : 'Edge-TTS'} + FFmpeg). Hasil otomatis masuk ke <b>Meja Agnes</b> untuk di-approve &amp; publish.
        </p>

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px;">
          <div>
            <label style="display:block;font-size:10.5px;font-weight:700;color:#475569;margin-bottom:3px;">Jumlah Scene</label>
            <select id="victor-scene-count" style="width:100%;padding:7px 8px;border:1px solid #cbd5e1;border-radius:6px;font-size:11.5px;background:#fff;color:#0f172a;">
              <option value="2" ${defaultSceneCount === 2 ? 'selected' : ''}>2 Scene (Singkat)</option>
              <option value="3" ${defaultSceneCount === 3 ? 'selected' : ''}>3 Scene (Hemat / Default)</option>
              <option value="4" ${defaultSceneCount === 4 ? 'selected' : ''}>4 Scene</option>
              <option value="5" ${defaultSceneCount === 5 ? 'selected' : ''}>5 Scene (Standar Reels)</option>
              <option value="6" ${defaultSceneCount === 6 ? 'selected' : ''}>6 Scene (Panjang)</option>
            </select>
          </div>
          <div>
            <label style="display:block;font-size:10.5px;font-weight:700;color:#475569;margin-bottom:3px;">Durasi per Scene</label>
            <select id="victor-clip-duration" style="width:100%;padding:7px 8px;border:1px solid #cbd5e1;border-radius:6px;font-size:11.5px;background:#fff;color:#0f172a;">
              <option value="5" ${defaultClipDuration === '5' ? 'selected' : ''}>5 detik / scene (Dinamis • $${costPer5s.toFixed(2)})</option>
              <option value="10" ${defaultClipDuration === '10' ? 'selected' : ''}>10 detik / scene (Panjang • $${(costPer5s * 2).toFixed(2)})</option>
            </select>
          </div>
        </div>

        <div style="margin-bottom:8px;">
          <label style="display:block;font-size:10.5px;font-weight:700;color:#475569;margin-bottom:3px;">Foto Produk Asli (Image-to-Video)</label>
          <select id="victor-product-photo" style="width:100%;padding:7px 8px;border:1px solid #cbd5e1;border-radius:6px;font-size:11.5px;background:#fff;color:#0f172a;">
            ${supaOptionHtml}
            ${driveOptionsHtml}
            <option value="" ${!supaOptionHtml && !driveOptionsHtml ? 'selected' : ''}>Tanpa Foto (Text-to-Video)</option>
          </select>
        </div>

        <div style="display:flex;gap:6px;margin-bottom:10px;">
          <input id="victor-custom-photo-url" type="url" placeholder="Opsional: tempel URL foto produk (Supabase / Drive)..." style="flex:1;padding:6px 8px;border:1px solid #cbd5e1;border-radius:6px;font-size:11px;background:#fff;color:#0f172a;" />
          <button type="button" id="btn-victor-search-drive" style="padding:6px 10px;background:#e2e8f0;color:#0f172a;border:none;border-radius:6px;font-size:11px;font-weight:600;cursor:pointer;white-space:nowrap;">Cari Foto Drive</button>
        </div>

        <button type="button" id="btn-victor-generate-ai" style="width:100%;padding:10px 14px;background:${falReady ? '#0284c7' : '#64748b'};color:#fff;border:none;border-radius:8px;font-weight:700;font-size:12.5px;cursor:pointer;box-shadow:0 2px 6px rgba(2,132,199,0.28);">
          ${falReady ? `Buat Video AI — ${calcTotalSec(defaultSceneCount, defaultClipDuration)} detik (~$${calcEstCost(defaultSceneCount, defaultClipDuration)})` : 'Isi FAL_KEY di .env untuk Aktifkan Render Video AI'}
        </button>

        <div id="victor-ai-progress-wrap" style="display:none;margin-top:10px;padding:10px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;">
          <div style="display:flex;justify-content:space-between;align-items:center;font-size:11px;font-weight:700;color:#0f172a;margin-bottom:6px;">
            <span id="victor-ai-status-text">Memulai produksi video AI...</span>
            <span id="victor-ai-percent">5%</span>
          </div>
          <div style="height:6px;background:#e2e8f0;border-radius:99px;overflow:hidden;">
            <div id="victor-ai-progress-bar" style="height:100%;width:5%;background:#0284c7;transition:width 0.3s ease;"></div>
          </div>
        </div>

        <div id="victor-ai-result-wrap" style="display:none;margin-top:10px;background:#0f172a;border-radius:10px;overflow:hidden;padding:8px;">
          <video id="victor-ai-video-player" controls playsinline style="width:100%;max-height:280px;display:block;border-radius:6px;background:#000;"></video>
          <div style="display:flex;gap:8px;margin-top:8px;">
            <a id="victor-ai-download-link" href="#" download style="flex:1;text-align:center;padding:7px 10px;background:#1e293b;color:#f8fafc;text-decoration:none;border-radius:6px;font-size:11.5px;font-weight:600;">Download MP4</a>
            <span style="flex:1;text-align:center;padding:7px 10px;background:#166534;color:#fff;border-radius:6px;font-size:11.5px;font-weight:600;">Tersimpan di Meja Agnes</span>
          </div>
        </div>

        <details style="margin-top:10px;background:#fff;border:1px solid #e2e8f0;border-radius:8px;padding:8px;">
          <summary style="font-size:11px;font-weight:700;color:#64748b;cursor:pointer;">
            Opsi Manual &amp; Draft Cepat Lokal (Salin Prompt / FFmpeg Draft)
          </summary>
          <div style="margin-top:8px;">
            ${promptButtonsHtml}
            <button type="button" id="btn-victor-copy-pack" style="width:100%;padding:8px 12px;margin-bottom:8px;background:#2563eb;color:#fff;border:none;border-radius:6px;font-weight:600;font-size:11px;cursor:pointer;">
              Salin Paket Konten Lengkap (Chat Victor)
            </button>
            <button type="button" id="btn-victor-render-direct" style="width:100%;padding:8px 12px;background:#64748b;color:#fff;border:none;border-radius:6px;font-weight:600;font-size:11px;cursor:pointer;">
              Render Draft Cepat Lokal (FFmpeg Slideshow)
            </button>
            <div id="victor-render-status" style="display:none;font-size:11px;color:#15803d;background:#dcfce7;border:1px solid #86efac;padding:8px 10px;border-radius:6px;margin-top:8px;text-align:center;line-height:1.4;"></div>
            <div id="victor-video-preview-wrap" style="display:none;margin-top:10px;border-radius:10px;overflow:hidden;background:#000;">
              <video id="victor-video-player" controls playsinline style="width:100%;max-height:240px;display:block;object-fit:cover;"></video>
            </div>
          </div>
        </details>
      `;

      // Cari foto produk lain di Google Drive
      const btnSearchDrive = card.querySelector('#btn-victor-search-drive');
      const photoSelect = card.querySelector('#victor-product-photo');
      btnSearchDrive?.addEventListener('click', async () => {
        const kw = window.prompt('Masukkan nama produk Navigate untuk dicari di Google Drive (mis. flood light 400w, highbay, panel):', getLatestUserPrompt().slice(0, 40) || 'flood light');
        if (!kw) return;
        btnSearchDrive.disabled = true;
        btnSearchDrive.textContent = 'Mencari...';
        try {
          const r = await fetch(`/api/pipeline/video-config?q=${encodeURIComponent(kw)}`, {
            headers: { 'x-access-code': getCode() },
          });
          const d = await r.json();
          const imgs = d.driveImages || [];
          if (imgs.length && photoSelect) {
            photoSelect.innerHTML = imgs.map((img) =>
              `<option value="${escHtml(img.url)}">${escHtml(img.name)} (${escHtml(img.path || 'Drive')})</option>`
            ).join('') + '<option value="">Tanpa Foto (Text-to-Video)</option>';
          } else {
            alert('Foto produk tidak ditemukan di Google Drive untuk kata kunci tersebut.');
          }
        } catch (e) {
          alert('Gagal mencari foto Google Drive: ' + e.message);
        } finally {
          btnSearchDrive.disabled = false;
          btnSearchDrive.textContent = 'Cari Foto Drive';
        }
      });

      // Tombol utama: Buat Video AI Langsung di Website
      const btnGenAi = card.querySelector('#btn-victor-generate-ai');
      const sceneSel = card.querySelector('#victor-scene-count');
      const durSel = card.querySelector('#victor-clip-duration');
      const progWrap = card.querySelector('#victor-ai-progress-wrap');
      const progText = card.querySelector('#victor-ai-status-text');
      const progPct = card.querySelector('#victor-ai-percent');
      const progBar = card.querySelector('#victor-ai-progress-bar');

      const syncGenLabel = () => {
        if (!btnGenAi || !falReady || btnGenAi.disabled) return;
        const sc = Number(sceneSel?.value || 3);
        const dur = durSel?.value || '5';
        btnGenAi.textContent = `Buat Video AI — ${calcTotalSec(sc, dur)} detik (~$${calcEstCost(sc, dur)})`;
      };
      sceneSel?.addEventListener('change', syncGenLabel);
      durSel?.addEventListener('change', syncGenLabel);

      btnGenAi?.addEventListener('click', async () => {
        const sceneCount = Number(sceneSel?.value || 3);
        const clipDuration = durSel?.value === '10' ? '10' : '5';
        const customUrl = (card.querySelector('#victor-custom-photo-url')?.value || '').trim();
        const selectedPhoto = customUrl || (card.querySelector('#victor-product-photo')?.value || '').trim();
        const scriptText = getLatestVictorText();
        const userPrompt = getLatestUserPrompt();

        btnGenAi.disabled = true;
        btnGenAi.style.opacity = '0.7';
        btnGenAi.textContent = `Mengirim ${sceneCount} scene × ${clipDuration} dtk ke Fal.ai...`;
        if (progWrap) progWrap.style.display = 'block';
        if (progText) progText.textContent = 'Menyiapkan naskah & prompt video...';
        if (progPct) progPct.textContent = '5%';
        if (progBar) { progBar.style.width = '5%'; progBar.style.background = '#0284c7'; }

        try {
          const res = await fetch('/api/pipeline/generate-ai-video', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-access-code': getCode() },
            body: JSON.stringify({
              postId,
              scriptText,
              userPrompt,
              sceneCount,
              clipDuration,
              productImageUrl: selectedPhoto,
            }),
          });
          const d = await res.json();
          if (!res.ok || !d.success) {
            throw new Error(d.error || `HTTP ${res.status}`);
          }
          if (progText) {
            progText.textContent = `Render ${d.sceneCount} scene × ${clipDuration} dtk (${d.durationSeconds} dtk total, ${d.mode}, ~$${d.estimatedCostUsd}) sedang berjalan...`;
          }
          if (progPct) progPct.textContent = '12%';
          if (progBar) progBar.style.width = '12%';
        } catch (err) {
          btnGenAi.disabled = false;
          btnGenAi.style.opacity = '1';
          syncGenLabel();
          if (progText) progText.textContent = 'Gagal: ' + err.message;
          if (progBar) { progBar.style.width = '100%'; progBar.style.background = '#dc2626'; }
        }
      });

      card.querySelectorAll('.btn-victor-scene-prompt').forEach((sceneBtn) => {
        sceneBtn.addEventListener('click', async () => {
          const idx = Number(sceneBtn.dataset.idx);
          const item = promptBlocks[idx];
          if (!item) return;
          const oldLabel = sceneBtn.innerHTML;
          try {
            await navigator.clipboard.writeText(item.body);
            sceneBtn.innerText = '✅ Tersalin!';
          } catch {
            sceneBtn.innerText = '❌ Gagal Salin';
          }
          setTimeout(() => { sceneBtn.innerHTML = oldLabel; }, 2000);
        });
      });

      const btnCopyPack = card.querySelector('#btn-victor-copy-pack');
      btnCopyPack?.addEventListener('click', async () => {
        const label = btnCopyPack.innerHTML;
        try {
          const latestText = getLatestVictorText();
          if (!latestText) throw new Error('Belum ada balasan naskah dari Victor di chat.');
          await navigator.clipboard.writeText(latestText);
          btnCopyPack.innerText = '✅ Naskah Victor Tersalin!';
        } catch (e) {
          btnCopyPack.innerText = '❌ Gagal Salin: ' + e.message;
        }
        setTimeout(() => { btnCopyPack.innerHTML = label; }, 2500);
      });

      const btn = card.querySelector('#btn-victor-render-direct');
      const statusBox = card.querySelector('#victor-render-status');
      const previewWrap = card.querySelector('#victor-video-preview-wrap');
      const player = card.querySelector('#victor-video-player');

      btn?.addEventListener('click', async () => {
        btn.disabled = true;
        btn.style.opacity = '0.7';
        btn.innerHTML = '⏳ Merender draft FFmpeg... (~5-15 detik)';
        if (statusBox) {
          statusBox.style.display = 'block';
          statusBox.innerText = 'Menggabungkan aset draft lokal...';
        }
        try {
          const res = await fetch('/api/pipeline/render-video', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-access-code': getCode() },
            body: JSON.stringify({ postId, duration: 25 }),
          });
          const d = await res.json();
          if (d.success && d.videoUrl) {
            btn.disabled = false;
            btn.style.opacity = '1';
            btn.style.background = '#059669';
            btn.innerHTML = '✅ Draft Berhasil Dibuat!';
            if (statusBox) {
              statusBox.innerText = `Selesai dalam ${(d.elapsedMs / 1000).toFixed(1)}s! Siap diputar di bawah.`;
            }
            if (previewWrap && player) {
              previewWrap.style.display = 'block';
              player.src = d.videoUrl + '?t=' + Date.now();
              player.load();
              player.play().catch(() => { });
            }
          } else {
            btn.disabled = false;
            btn.style.opacity = '1';
            btn.style.background = '#dc2626';
            btn.innerHTML = '❌ Gagal Render';
            if (statusBox) statusBox.innerText = d.error || 'Terjadi kesalahan saat merender.';
          }
        } catch (err) {
          btn.disabled = false;
          btn.style.opacity = '1';
          btn.style.background = '#dc2626';
          btn.innerHTML = '❌ Gagal Render';
          if (statusBox) statusBox.innerText = err.message;
        }
      });

      els.messages.appendChild(card);
      scrollDown(true);
    } catch (e) {
      console.warn('[victor render card error]', e);
    }
  }

  function syncSend() {
    const busy = live.has(currentId);
    els.send.disabled = busy || !els.input.value.trim();
    els.input.placeholder = busy ? `${agentById(currentId).name.split(' ')[0]} lagi ngetik…` : 'Tulis pesan…';
  }

  async function submit(text) {
    const id = currentId;
    text = (text || '').trim();
    if (!id || !text || live.has(id)) return;

    const history = getHistory(id);
    const sent = [...history, { role: 'user', content: text }];
    setHistory(id, sent);

    els.messages.querySelector('.empty')?.remove();
    els.quick.innerHTML = '';
    els.messages.appendChild(bubble('user', '', { text }));
    els.input.value = '';
    autosize();

    const l = { text: '', el: null, abort: new AbortController() };
    live.set(id, l);
    l.el = bubble('assistant', typingHtml);
    els.messages.appendChild(l.el);
    scrollDown(true);
    onStatus(id, 'working');
    syncSend();

    try {
      const full = await streamChat(id, sent, {
        signal: l.abort.signal,
        onText: (_t, all) => {
          l.text = all;
          if (!l.raf) {
            l.raf = requestAnimationFrame(() => {
              l.raf = 0;
              paint(l);
            });
          }
        },
      });
      setHistory(id, [...sent, { role: 'assistant', content: full }]);
      live.delete(id);
      if (l.el && currentId === id) {
        l.el.querySelector('.bubble').innerHTML = renderMarkdown(full);
        if (id === 'victor') loadVictorRenderCard();
      }
      onStatus(id, 'done');
    } catch (err) {
      live.delete(id);
      onStatus(id, 'idle');
      if (err.name === 'AbortError') {
        setHistory(id, sent.slice(0, -1));
      } else {
        // kembalikan teks ke kolom input supaya bisa dikirim ulang
        setHistory(id, sent.slice(0, -1));
        if (currentId === id) {
          l.el?.remove();
          const e = bubble('assistant', '');
          e.classList.add('error');
          e.querySelector('.bubble').textContent = err.message;
          e.querySelector('.tools')?.remove();
          els.messages.appendChild(e);
          els.input.value = text;
          autosize();
          scrollDown(true);
        }
        if (err.code === 401) onNeedCode();
      }
    } finally {
      if (currentId === id) syncSend();
    }
  }

  function autosize() {
    els.input.style.height = 'auto';
    els.input.style.height = `${Math.min(els.input.scrollHeight, 140)}px`;
  }

  // ---------- event ----------
  els.form.addEventListener('submit', (e) => {
    e.preventDefault();
    submit(els.input.value);
  });
  els.input.addEventListener('input', () => {
    autosize();
    syncSend();
  });
  els.input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      submit(els.input.value);
    }
  });
  els.close.addEventListener('click', () => onClose());
  els.reset.addEventListener('click', () => {
    if (!currentId) return;
    live.get(currentId)?.abort.abort();
    clearHistory(currentId);
    render(currentId);
  });
  els.messages.addEventListener('click', (e) => {
    const copyCode = e.target.closest('.copy');
    const copyMsg = e.target.closest('[data-copy]');
    const flash = (btn, t) => {
      const old = btn.textContent;
      btn.textContent = t;
      setTimeout(() => { btn.textContent = old; }, 1200);
    };
    const write = async (text, btn) => {
      try {
        await navigator.clipboard.writeText(text);
        flash(btn, 'Tersalin');
      } catch {
        flash(btn, 'Gagal');
      }
    };
    if (copyCode) write(copyCode.parentElement.querySelector('code').textContent, copyCode);
    else if (copyMsg) write(copyMsg.closest('.msg').querySelector('.bubble').innerText, copyMsg);
  });

  return {
    open(agentId) {
      currentId = agentId;
      render(agentId);
      if (isDemo()) document.getElementById('banner').hidden = false;
      setTimeout(() => {
        if (matchMedia('(hover: hover)').matches) els.input.focus({ preventScroll: true });
      }, 350);
    },
    close() {
      currentId = null;
    },
    get current() {
      return currentId;
    },
    // Dipanggil oleh main.js saat event SSE video_progress masuk
    updateVictorVideoProgress(data) {
      if (currentId !== 'victor') return;
      const progWrap = document.querySelector('#victor-ai-progress-wrap');
      const progText = document.querySelector('#victor-ai-status-text');
      const progPct = document.querySelector('#victor-ai-percent');
      const progBar = document.querySelector('#victor-ai-progress-bar');
      const btnGenAi = document.querySelector('#btn-victor-generate-ai');
      const resultWrap = document.querySelector('#victor-ai-result-wrap');
      const player = document.querySelector('#victor-ai-video-player');
      const dlLink = document.querySelector('#victor-ai-download-link');

      if (progWrap) progWrap.style.display = 'block';
      if (progText && data.message) progText.textContent = data.message;
      const pct = Math.max(0, Math.min(100, Number(data.percent || 0)));
      if (progPct) progPct.textContent = `${pct}%`;
      if (progBar) {
        progBar.style.width = `${pct}%`;
        progBar.style.background = data.stage === 'failed' ? '#dc2626' : (data.stage === 'completed' ? '#16a34a' : '#0284c7');
      }

      if (data.stage === 'completed' && data.videoUrl) {
        if (btnGenAi) {
          btnGenAi.disabled = false;
          btnGenAi.style.opacity = '1';
          btnGenAi.style.background = '#16a34a';
          btnGenAi.textContent = 'Video AI Selesai — Buat Video Baru Lagi';
        }
        if (resultWrap) resultWrap.style.display = 'block';
        if (dlLink) dlLink.href = data.videoUrl;
        if (player) {
          player.src = data.videoUrl + '?t=' + Date.now();
          player.load();
          player.play().catch(() => { });
        }
      } else if (data.stage === 'failed') {
        if (btnGenAi) {
          btnGenAi.disabled = false;
          btnGenAi.style.opacity = '1';
          btnGenAi.style.background = '#dc2626';
          btnGenAi.textContent = 'Render Gagal — Coba Lagi';
        }
      }
    },
    // Dipanggil oleh main.js saat event SSE video_rendered masuk
    refreshAgnesVideoCard(videoUrl) {
      if (currentId !== 'agnes') return;
      const videoPlayer = document.querySelector('#review-video-player');
      if (videoPlayer && videoUrl) {
        const errPlaceholder = document.querySelector('#video-error-placeholder');
        if (errPlaceholder) errPlaceholder.style.display = 'none';
        videoPlayer.src = videoUrl + '?t=' + Date.now();
        videoPlayer.load();
        videoPlayer.play().catch(() => { });
      } else {
        // Full card reload sebagai fallback
        loadAgnesReviewCard();
      }
    },
  };
}
