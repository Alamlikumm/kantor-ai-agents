import * as THREE from 'three';

// Ucapan santai unik tiap karyawan saat istirahat di Pantry
const PANTRY_LINES = {
  herfina: ['☕ nyeduh teh sambil pantau KPI', '🍵 rehat sebentar, cek laporan'],
  agnes: ['☕ ngopi dulu sebelum rekap harian', '🥤 recharge tenaga buat koordinasi tim'],
  patrick: ['☕ ngopi sambil cari ide tren konten', '🧋 brainstorming tema Reels baru'],
  charles: ['☕ seduh kopi cari inspirasi copy', '🍩 ngemil dulu biar hook makin tajam'],
  shenny: ['☕ nunggu jam prime time posting', '🥤 cek jadwal tayang sambil santai'],
  steve: ['☕ ngopi sambil baca grafik insight', '📊 istirahat mata habis cek performa'],
  victor: ['☕ nunggu render video sambil ngopi', '🎬 cari inspirasi shot kamera baru'],
  gavin: ['☕ istirahat mata habis pilih warna', '🎨 ngopi dulu biar desain makin rapi'],
  sean: ['☕ isi tenaga buat follow-up proyek', '🥤 rehat sebentar habis balas WA klien'],
};

const PANTRY_BANTER_PAIRS = [
  ['💬 Render kelar, ngopi dulu!', '💬 Gas, klien udah nungguin!'],
  ['💬 Buntu ide hook nih...', '💬 Ngopi dulu, nanti ketemu!'],
  ['💬 Stok 400W aman banget!', '💬 Mantap, siap promoin!'],
  ['💬 Kopi hari ini enak ya', '💬 Iya, bikin melek buat kejar target!'],
  ['💬 Kapan jam prime time?', '💬 Sore ini siap gass posting!'],
];

const CAT_LINES = [
  '🐾 meong~ minta whiskas Bos!',
  '🐾 nyari camilan di pantry~',
  '🐾 cek lampu Navigate nyala gak...',
  '🐾 meong~ semangat kerja ya!',
  '🐾 purrr~ empuk banget sofa pantry',
];

function pickPantryLine(id) {
  const list = PANTRY_LINES[id] || ['☕ rehat sebentar di pantry'];
  return list[Math.floor(Math.random() * list.length)];
}

// Tag nama (DOM) yang mengikuti kepala tiap karakter.
export function createTags(stage, container) {
  const items = new Map();
  const v = new THREE.Vector3();

  for (const c of stage.office.chars) {
    const el = document.createElement('div');
    el.className = 'tag';
    el.innerHTML = '<span class="s"></span><span class="n"></span><small></small><span class="st"></span>';
    el.querySelector('.n').textContent = c.agent.name;
    el.querySelector('small').textContent = c.agent.role;
    container.appendChild(el);
    const single = stage.office.chars.filter((x) => x.agent.division === c.agent.division).length === 1;
    items.set(c.agent.id, { c, el, st: el.querySelector('.st'), last: '', single, wasInPantry: false, pantryText: '' });
  }

  // Tag khusus Kucing Kantor "Lumen"
  const catEl = document.createElement('div');
  catEl.className = 'tag';
  catEl.innerHTML = '<span class="s" style="background:#f59e0b;"></span><span class="n">🐱 Lumen</span><small>Kucing Kantor</small><span class="st"></span>';
  const catSt = catEl.querySelector('.st');
  container.appendChild(catEl);
  let catBubbleUntil = 0;
  let catText = '';
  let lastBanterKey = '';

  function triggerCatBubble() {
    catText = CAT_LINES[Math.floor(Math.random() * CAT_LINES.length)];
    catBubbleUntil = performance.now() + 4500;
    catSt.textContent = catText;
  }

  let hoveredId = null;
  let selectedId = null;

  stage.onFrame(() => {
    const { w, h } = stage.size;
    const zoom = stage.zoom;
    const showAll = zoom >= 1.15;
    const showHeads = zoom >= 0.5;
    const now = performance.now();

    // Deteksi jika ada >= 2 karyawan barengan di Pantry → pasang obrolan lucu berpasangan
    const inPantryItems = [...items.values()].filter((it) => it.c.inPantry);
    if (inPantryItems.length >= 2) {
      const key = inPantryItems.map((it) => it.c.agent.id).sort().join('+');
      if (key !== lastBanterKey) {
        lastBanterKey = key;
        const pair = PANTRY_BANTER_PAIRS[Math.floor(Math.random() * PANTRY_BANTER_PAIRS.length)];
        inPantryItems[0].pantryText = pair[0];
        inPantryItems[1].pantryText = pair[1];
      }
    } else {
      lastBanterKey = '';
    }

    for (const [id, it] of items) {
      const { c, el } = it;
      const head = c.agent.leader;
      const single = it.single;
      const hasShout = Boolean(c.shoutTag);
      const active = c.status !== 'idle' || c.inPantry || hasShout || id === hoveredId || id === selectedId;
      const visible = active || showAll || (showHeads && (head || single));

      if (c.inPantry && !it.wasInPantry && inPantryItems.length < 2) {
        it.pantryText = pickPantryLine(id);
      }
      it.wasInPantry = Boolean(c.inPantry);

      c.headAnchor(v);
      v.project(stage.camera);
      const x = (v.x * 0.5 + 0.5) * w;
      const y = (-v.y * 0.5 + 0.5) * h;
      const inView = v.z > -1 && v.z < 1 && x > -80 && x < w + 80 && y > -40 && y < h + 40;

      const state = `${visible && inView ? 1 : 0}|${c.status}|${c.customTag || ''}|${c.shoutTag || ''}|${c.inPantry ? it.pantryText : ''}|${id === selectedId ? 1 : 0}`;
      if (state !== it.last) {
        it.last = state;
        el.classList.toggle('on', visible && inView);
        el.classList.toggle('working', c.status === 'working');
        el.classList.toggle('done', c.status === 'done');
        el.classList.toggle('selected', id === selectedId);
        it.st.textContent = c.shoutTag
          ? c.shoutTag
          : c.customTag
            ? `⚙️ ${c.customTag}`
            : (c.status === 'working'
              ? '⚙️ Sedang mengerjakan tugas…'
              : c.status === 'done'
                ? '✅ Tugas selesai!'
                : (c.inPantry ? it.pantryText : (c.walk > 0.4 ? 'jalan…' : '')));
      }
      if (visible && inView) {
        el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -100%)`;
      }
    }

    // Update posisi tag Kucing Kantor Lumen
    const cat = stage.office.cat;
    if (cat) {
      const catVisible = now < catBubbleUntil || hoveredId === 'cat_lumen';
      cat.headAnchor(v);
      v.project(stage.camera);
      const cx = (v.x * 0.5 + 0.5) * w;
      const cy = (-v.y * 0.5 + 0.5) * h;
      const catInView = v.z > -1 && v.z < 1 && cx > -80 && cx < w + 80 && cy > -40 && cy < h + 40;
      catEl.classList.toggle('on', catVisible && catInView);
      if (catVisible && catInView) {
        if (now >= catBubbleUntil) catSt.textContent = 'klik aku!';
        catEl.style.transform = `translate3d(${cx.toFixed(1)}px, ${cy.toFixed(1)}px, 0) translate(-50%, -100%)`;
      }
    }
  });

  return {
    setHovered(id) { hoveredId = id; },
    setSelected(id) { selectedId = id; },
    triggerCatBubble,
  };
}
