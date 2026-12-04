import * as THREE from 'three';
import { AGENTS, DIVISIONS, agentsOf } from '../shared/roster.js';
import { box, mat, createCharacter } from './character.js';
import * as F from './furniture.js';

export const ROOM_W = 10;
export const ROOM_D = 8;
export const PITCH_X = 12.5;
export const PITCH_Z = 10.5;
export const WALL_H = 3.6;
const FLOOR_TOP = 0.1;

function tint(hex, amount) {
  const c = new THREE.Color(hex);
  c.offsetHSL(0, 0, amount);
  return `#${c.getHexString()}`;
}

function makeSign(text, color) {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 192;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 1024, 192);
  ctx.fillStyle = 'rgba(255,255,255,0.18)';
  ctx.fillRect(0, 150, 1024, 42);
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 92px system-ui, -apple-system, "Segoe UI", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text.toUpperCase(), 512, 88);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return new THREE.Mesh(new THREE.PlaneGeometry(4.6, 0.86), new THREE.MeshBasicMaterial({ map: tex }));
}

function place(parent, obj, x, y, z, ry = 0) {
  obj.position.set(x, y, z);
  obj.rotation.y = ry;
  parent.add(obj);
  return obj;
}

function buildShell(inner, color, title) {
  const wall = tint(color, 0.36);
  const trim = tint(color, -0.08);
  const floor = tint(color, 0.42);

  inner.add(box(ROOM_W, 0.2, ROOM_D, floor, 0, -FLOOR_TOP, 0));

  // dinding belakang & kiri
  inner.add(box(ROOM_W + 0.3, WALL_H, 0.3, wall, 0, WALL_H / 2, -ROOM_D / 2 - 0.15));
  inner.add(box(0.3, WALL_H, ROOM_D + 0.3, wall, -ROOM_W / 2 - 0.15, WALL_H / 2, 0));
  inner.add(box(ROOM_W + 0.3, 0.14, 0.34, trim, 0, WALL_H + 0.07, -ROOM_D / 2 - 0.15));
  inner.add(box(0.34, 0.14, ROOM_D + 0.3, trim, -ROOM_W / 2 - 0.15, WALL_H + 0.07, 0));
  inner.add(box(ROOM_W, 0.22, 0.05, trim, 0, 0.11, -ROOM_D / 2 + 0.03));
  inner.add(box(0.05, 0.22, ROOM_D, trim, -ROOM_W / 2 + 0.03, 0.11, 0));

  // dinding rendah depan (ada pintu) & kanan
  const seg = ROOM_W / 2 - 1;
  inner.add(box(seg, 0.5, 0.2, wall, -(1 + seg / 2), 0.25, ROOM_D / 2 + 0.1));
  inner.add(box(seg, 0.5, 0.2, wall, 1 + seg / 2, 0.25, ROOM_D / 2 + 0.1));
  inner.add(box(0.2, 0.5, ROOM_D + 0.2, wall, ROOM_W / 2 + 0.1, 0.25, 0.1));
  inner.add(box(2.0, 0.04, 0.9, '#3b4252', 0, 0.02, ROOM_D / 2 + 0.1));

  // papan nama divisi
  inner.add(box(4.8, 1.0, 0.08, trim, 0, 3.0, -ROOM_D / 2 + 0.04));
  place(inner, makeSign(title, tint(color, -0.02)), 0, 3.0, -ROOM_D / 2 + 0.1);

  // jendela di dinding kiri
  place(inner, F.windowPane(1.6, 1.3), -ROOM_W / 2 + 0.03, 2.0, -1.4, Math.PI / 2);
  place(inner, F.windowPane(1.6, 1.3), -ROOM_W / 2 + 0.03, 2.0, 1.8, Math.PI / 2);
}

function addSeat(inner, chars, agent, x, z, opts) {
  const { deskW, deskD, color, index, laptopColor } = opts;
  const chairColor = tint(color, -0.18);
  place(inner, F.chair(chairColor), x, 0, z);
  const deskGroup = place(inner, F.desk(deskW, deskD), x, 0, z + deskD / 2 + 0.35);
  place(deskGroup, F.laptop(laptopColor), 0, 0, -0.2);
  place(deskGroup, F.mug(['#ffffff', '#ffd68a', '#cde8ff', '#f7c6d9'][index % 4]), deskW / 2 - 0.4, 0, 0.1);
  if (agent.leader) {
    deskGroup.add(box(0.5, 0.1, 0.04, color, -deskW / 2 + 0.55, 0.96, deskD / 2 - 0.12));
  }
  const ch = createCharacter(agent, color, index);
  ch.setHome(x, 0, z);
  inner.add(ch.root);
  chars.push(ch);
  return { ch, deskGroup };
}

// Rute koordinat dari meja kerja ke Pantry (di world x = 12.5, z = 0) melalui koridor
function makePantryRoute(cx, cz, deskX, deskZ, spotIndex) {
  const pts = [];

  // 1. Geser dari meja ke lorong dalam ruangan
  if (deskZ < -1.0) {
    pts.push([1.6, deskZ]);
    pts.push([1.6, 1.2]);
  } else {
    pts.push([deskX, 1.2]);
  }
  pts.push([0, 1.5]);

  // 2. Keluar melewati pintu depan ruangan (local z = 4.3)
  pts.push([0, 4.3]);

  // 3. Masuk ke koridor depan ruangan (local z = 5.25)
  pts.push([0, 5.25]);

  // 4. Jalan di koridor menuju depan pintu Pantry (world x = 12.5, z = 5.25)
  if (cz < 0) {
    // Baris belakang (Direksi / Manager / Social): turun lewat koridor tengah-kanan lalu ke depan Pantry
    if (cx < 12.5) {
      pts.push([6.25 - cx, 5.25]);
      pts.push([6.25 - cx, 5.25 - cz]);
      pts.push([12.5 - cx, 5.25 - cz]);
    } else {
      // Social Media (cx = 12.5, cz = -10.5): lewat koridor samping kanan (x = 6.25) supaya tidak menabrak tembok belakang Pantry
      pts.push([6.25 - cx, 5.25]);
      pts.push([6.25 - cx, 5.25 - cz]);
      pts.push([12.5 - cx, 5.25 - cz]);
    }
  } else {
    // Baris tengah (Content / Sales, cz = 0): langsung geser ke timur di koridor depan (world z = 5.25)
    pts.push([12.5 - cx, 5.25 - cz]);
  }

  // 5. Masuk ke pintu depan Pantry (world x = 12.5, z = 4.2)
  pts.push([12.5 - cx, 4.2 - cz]);

  // 6. Spot santai di dalam Pantry (world center x = 12.5, z = 0)
  // Spot 0: Mesin Kopi, Spot 1: Sofa Santai, Spot 2: Dispenser Air
  const spots = [
    [15.5 - cx, -2.7 - cz],
    [12.5 - cx, -1.3 - cz],
    [16.2 - cx, -2.0 - cz],
  ];
  pts.push(spots[spotIndex % spots.length]);

  return pts;
}

function buildDivisionRoom(div, scene, chars) {
  const room = new THREE.Group();
  const cx = (div.col - 1) * PITCH_X;
  const cz = (div.row - 1) * PITCH_Z;
  room.position.set(cx, 0, cz);
  const inner = new THREE.Group();
  inner.position.y = FLOOR_TOP;
  room.add(inner);

  buildShell(inner, div.color, div.name);
  { const rug = F.rug(5.2, 3.2, tint(div.color, 0.3)); rug.position.set(0, 0.0, 1.0); inner.add(rug); }

  const members = agentsOf(div.id);
  const leader = members.find((m) => m.leader);
  const team = members.filter((m) => !m.leader);
  const glowColors = { direksi: '#d8b4fe', manajer: '#bae6fd', social: '#fbcfe8', content: '#fed7aa', sales: '#bbf7d0' };
  const lc = glowColors[div.id] || '#8ec5ff';

  if (leader) {
    // Leader meja di belakang
    const L = addSeat(inner, chars, leader, 0, -3.0, { deskW: 2.6, deskD: 1.3, color: div.color, index: 0, laptopColor: lc });
    L.ch.roams = true;
    L.ch.isPantryBreak = true;
    L.ch.roamPath = makePantryRoute(cx, cz, 0, -3.0, chars.length);
    L.ch.routineT = 18 + (chars.length % 5) * 22 + Math.random() * 8;

    team.forEach((m, i) => {
      const tx = [-3.4, 0, 3.4][i] ?? (i * 2.2 - 2.2);
      const seat = addSeat(inner, chars, m, tx, 0.3, { deskW: 2.2, deskD: 1.2, color: div.color, index: i + 1, laptopColor: lc });
      seat.ch.roams = true;
      seat.ch.isPantryBreak = true;
      seat.ch.roamPath = makePantryRoute(cx, cz, tx, 0.3, chars.length);
      seat.ch.routineT = 25 + (chars.length % 7) * 24 + Math.random() * 10;
    });
    place(inner, F.clock(), 0, 2.3, -ROOM_D / 2 + 0.05);
    place(inner, F.plant(1), -4.3, 0, 3.3);
    place(inner, F.plant(1.15), 4.3, 0, 3.3);
    place(inner, F.plant(0.9), 4.4, 0, -3.5);
  } else {
    const m = members[0];
    if (m) {
      const S = addSeat(inner, chars, m, 0, -2.4, { deskW: 2.6, deskD: 1.3, color: div.color, index: 0, laptopColor: lc });
      S.ch.roams = true;
      S.ch.isPantryBreak = true;
      S.ch.roamPath = makePantryRoute(cx, cz, 0, -2.4, chars.length);
      S.ch.routineT = 20 + (chars.length % 6) * 20 + Math.random() * 8;
    }
    place(inner, F.clock(), 0, 2.3, -ROOM_D / 2 + 0.05);
    place(inner, F.plant(1), -4.3, 0, 3.3);
    place(inner, F.plant(1.1), 4.3, 0, 3.3);
  }

  // properti khas divisi
  const wallZ = -ROOM_D / 2 + 0.2;
  switch (div.id) {
    case 'direksi':
      place(inner, F.sofa(2.8, '#581c87'), -3.0, 0, -2.8);
      place(inner, F.table(1.4, 0.8, '#d9b98c'), -3.0, 0, -1.5);
      place(inner, F.bookshelf(2.2, 2.1), 3.3, 0, wallZ + 0.1);
      place(inner, F.whiteboard(2.4, 1.2), 3.3, 1.75, -ROOM_D / 2 + 0.06);
      break;
    case 'manajer':
      place(inner, F.chartWall(3.6, 1.9), -2.8, 1.75, -ROOM_D / 2 + 0.06);
      place(inner, F.bookshelf(2.2, 2.1), 3.5, 0, wallZ + 0.1);
      place(inner, F.filingCabinet(), -3.8, 0, 2.8);
      break;
    case 'social':
      place(inner, F.whiteboard(2.6, 1.3), -3.3, 1.75, -ROOM_D / 2 + 0.06);
      place(inner, F.ringLight(), -4.2, 0, 2.6, 0.5);
      place(inner, F.bookshelf(2.2, 2.1), 3.3, 0, wallZ + 0.1);
      break;
    case 'content':
      place(inner, F.whiteboard(2.6, 1.3), -3.3, 1.75, -ROOM_D / 2 + 0.06);
      place(inner, F.ringLight(), 3.8, 0, 2.5, -0.4);
      place(inner, F.deviceShelf(), 3.5, 0, wallZ + 0.2);
      break;
    case 'sales':
      place(inner, F.chartWall(3.4, 1.8), -2.8, 1.75, -ROOM_D / 2 + 0.06);
      place(inner, F.filingCabinet(), 3.8, 0, -3.2);
      place(inner, F.sofa(2.4, '#15803d'), -3.2, 0, -2.5);
      break;
    default:
  }

  scene.add(room);
  return { id: div.id, center: new THREE.Vector3(cx, 0, cz), group: room };
}

function buildLounge(scene) {
  const room = new THREE.Group();
  room.position.set(PITCH_X, 0, 0);
  const inner = new THREE.Group();
  inner.position.y = FLOOR_TOP;
  room.add(inner);
  const color = '#e08e5a';
  buildShell(inner, color, 'Pantry');
  { const rug = F.rug(5.5, 3.6, '#f1d4b8'); rug.position.set(0, 0, 0.5); inner.add(rug); }
  place(inner, F.sofa(3.0, '#6b7a99'), 0, 0, -1.6);
  place(inner, F.table(1.5, 0.9, '#d9b98c'), 0, 0, 0.2);
  place(inner, F.mug('#ffffff'), -0.3, 0.0, 0.2);
  place(inner, F.coffeeMachine(), 3.6, 0, -3.4);
  place(inner, F.waterCooler(), 4.4, 0, -2.3);
  place(inner, F.bookshelf(2.2, 2.1), -3.3, 0, -ROOM_D / 2 + 0.3);
  place(inner, F.plant(1.2), -4.3, 0, 3.3);
  place(inner, F.plant(1), 4.3, 0, 3.3);
  scene.add(room);
  return room;
}

function createOfficeCat() {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  // Kucing oren low-poly ("Lumen")
  const orange = '#f59e0b';
  const darkOrange = '#d97706';
  const cream = '#fef3c7';

  // Badan & perut
  body.add(box(0.36, 0.24, 0.56, orange, 0, 0.24, 0));
  body.add(box(0.26, 0.14, 0.44, cream, 0, 0.17, 0.02));
  // Kepala
  body.add(box(0.30, 0.26, 0.28, orange, 0, 0.40, 0.30));
  body.add(box(0.20, 0.10, 0.06, cream, 0, 0.34, 0.44));
  // Telinga
  body.add(box(0.08, 0.11, 0.06, darkOrange, -0.09, 0.56, 0.28));
  body.add(box(0.08, 0.11, 0.06, darkOrange, 0.09, 0.56, 0.28));
  // Mata
  body.add(box(0.04, 0.05, 0.03, '#111827', -0.07, 0.43, 0.44));
  body.add(box(0.04, 0.05, 0.03, '#111827', 0.07, 0.43, 0.44));
  // 4 kaki
  const legs = [
    box(0.08, 0.16, 0.08, cream, -0.11, 0.08, 0.18),
    box(0.08, 0.16, 0.08, cream, 0.11, 0.08, 0.18),
    box(0.08, 0.16, 0.08, cream, -0.11, 0.08, -0.18),
    box(0.08, 0.16, 0.08, cream, 0.11, 0.08, -0.18),
  ];
  legs.forEach((l) => body.add(l));
  // Ekor
  const tail = new THREE.Group();
  tail.position.set(0, 0.32, -0.26);
  tail.add(box(0.07, 0.28, 0.07, darkOrange, 0, 0.14, -0.06));
  body.add(tail);

  // Hitbox untuk klik kucing
  const hit = new THREE.Mesh(
    new THREE.BoxGeometry(0.75, 0.85, 0.9),
    new THREE.MeshBasicMaterial({ visible: false }),
  );
  hit.position.set(0, 0.4, 0.05);
  hit.userData.agentId = 'cat_lumen';
  root.add(hit);

  const waypoints = [
    [6.25, 5.25],
    [12.5, 5.25],
    [12.5, 1.5],
    [14.2, -0.8],
    [12.5, 5.25],
    [0, 5.25],
    [-6.25, 5.25],
    [-6.25, -5.25],
    [6.25, -5.25],
  ];
  let wpIdx = 0;
  let pauseT = 0;
  let hopT = 0;
  root.position.set(waypoints[0][0], 0.02, waypoints[0][1]);

  return {
    root,
    hit,
    hop() { hopT = 0.45; },
    headAnchor(out) {
      root.getWorldPosition(out);
      out.y += 0.9;
      return out;
    },
    update(dt, t) {
      tail.rotation.z = Math.sin(t * 5.2) * 0.35;
      tail.rotation.x = -0.35 + Math.cos(t * 3.1) * 0.12;
      if (hopT > 0) {
        hopT = Math.max(0, hopT - dt);
        body.position.y = Math.sin((hopT / 0.45) * Math.PI) * 0.45;
      } else {
        body.position.y = 0;
      }
      if (pauseT > 0) {
        pauseT -= dt;
        legs.forEach((l) => { l.rotation.x = 0; });
        return;
      }
      const [tx, tz] = waypoints[wpIdx];
      const dx = tx - root.position.x;
      const dz = tz - root.position.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 0.18) {
        wpIdx = (wpIdx + 1) % waypoints.length;
        if (Math.random() < 0.45) pauseT = 2.5 + Math.random() * 3.5;
        return;
      }
      const speed = 2.1;
      const step = Math.min(dist, speed * dt);
      root.position.x += (dx / dist) * step;
      root.position.z += (dz / dist) * step;
      const targetAngle = Math.atan2(dx, dz);
      let diff = targetAngle - root.rotation.y;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      root.rotation.y += diff * Math.min(1, dt * 8);
      const sw = Math.sin(t * 11) * 0.35;
      legs[0].rotation.x = sw;
      legs[3].rotation.x = sw;
      legs[1].rotation.x = -sw;
      legs[2].rotation.x = -sw;
    },
  };
}

function addRoomNightLight(inner, nightLights) {
  // Lampu LED Navigate di dinding belakang ruangan (menyala saat Mode Malam)
  const fixtureMat = new THREE.MeshStandardMaterial({
    color: '#e2e8f0',
    emissive: '#fef08a',
    emissiveIntensity: 0,
    roughness: 0.4,
  });
  const bar = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.14, 0.22), fixtureMat);
  bar.position.set(0, WALL_H - 0.12, -ROOM_D / 2 + 0.24);
  inner.add(bar);

  const pt = new THREE.PointLight('#fff4d2', 0, 14, 1.5);
  pt.position.set(0, WALL_H - 0.5, 0);
  inner.add(pt);

  nightLights.push({ pt, fixtureMat });
}

export function buildOffice(scene) {
  const chars = [];
  const rooms = new Map();
  const nightLights = [];

  // lantai koridor / dasar (pas untuk grid 3x2: row 0 di z=-10.5 dan row 1 di z=0)
  const baseW = PITCH_X * 2 + ROOM_W + 5;
  const baseD = PITCH_Z + ROOM_D + 6;
  const baseCenterZ = -PITCH_Z / 2 + 0.5;
  const base = box(baseW, 0.4, baseD, '#d3dbe6', 0, -0.3, baseCenterZ);
  base.castShadow = false;
  scene.add(base);
  const edge = box(baseW + 1.2, 0.3, baseD + 1.2, '#aeb9c9', 0, -0.55, baseCenterZ);
  edge.castShadow = false;
  scene.add(edge);

  // jalur koridor (garis halus)
  for (let c = 0; c < 2; c += 1) {
    const x = (c - 0.5) * PITCH_X;
    const lane = box(0.12, 0.02, baseD - 2, '#c2ccda', x, -0.09, baseCenterZ);
    lane.castShadow = false;
    scene.add(lane);
  }

  DIVISIONS.forEach((d) => {
    const r = buildDivisionRoom(d, scene, chars);
    addRoomNightLight(r.group.children[0], nightLights);
    rooms.set(d.id, r);
  });
  const lounge = buildLounge(scene);
  addRoomNightLight(lounge.children[0], nightLights);

  const cat = createOfficeCat();
  scene.add(cat.root);

  const bounds = {
    minX: -(PITCH_X + ROOM_W / 2),
    maxX: PITCH_X + ROOM_W / 2,
    minZ: -(PITCH_Z + ROOM_D / 2),
    maxZ: ROOM_D / 2 + 2.5,
  };

  const byId = new Map(chars.map((c) => [c.agent.id, c]));
  const pickables = [...chars.map((c) => c.hit), cat.hit];

  let nightTarget = 0;
  let nightVal = 0;

  return {
    chars,
    cat,
    byId,
    rooms,
    pickables,
    bounds,
    setNight(on) {
      nightTarget = on ? 1 : 0;
    },
    update(dt, t) {
      for (const c of chars) c.update(dt, t);
      cat.update(dt, t);
      if (Math.abs(nightTarget - nightVal) > 0.005) {
        nightVal += (nightTarget - nightVal) * Math.min(1, dt * 4);
        for (const l of nightLights) {
          l.pt.intensity = nightVal * 16;
          l.fixtureMat.emissiveIntensity = nightVal * 2.4;
        }
      }
    },
  };
}

export { AGENTS, mat };
