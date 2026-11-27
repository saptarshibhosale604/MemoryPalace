import * as THREE from './node_modules/three/build/three.module.js';
const $ = s => document.querySelector(s);

/* =========== CONSTANTS =========== */
const ROOM_W = 12, ROOM_D = 10, ROOM_H = 4;
const CORRIDOR_W = 4, CORRIDOR_D = 3, CORRIDOR_H = 4;
const GRID_SIZE = ROOM_W + CORRIDOR_W;  // 16 - center-to-center distance
const FLOOR_H = ROOM_H + 1;             // 5 - vertical floor-to-floor spacing
const EW_CORR_LEN = GRID_SIZE - ROOM_W; // 4
const NS_CORR_LEN = GRID_SIZE - ROOM_D; // 6
const STAIR_X0 = 1.7, STAIR_X1 = 4.9, STAIR_Z0 = 2.9, STAIR_Z1 = 4.7;
const stairSpec = gy => (gy & 1)
  ? { minX: -STAIR_X1, maxX: -STAIR_X0, startX: -STAIR_X0, endX: -STAIR_X1, dir: -1 }
  : { minX: STAIR_X0, maxX: STAIR_X1, startX: STAIR_X0, endX: STAIR_X1, dir: 1 };
const EYE = 1.7;
const PAL = ['#e8b86d', '#7cc4e8', '#a98de8', '#7fd6a4', '#e88d9b', '#e8d97c', '#ff9f43', '#43d9ff'];
const uid = () => Math.random().toString(36).slice(2, 9);

/* =========== STATE =========== */
let S = { rooms: [], cards: [] };
/* Room structure:
   { id, name, color, gx, gz, gy, x, y, z }  // gx,gz,gy = grid coords; x,y,z = world coords (floor center)
*/
let st, loaded = false, fatalErr = false;
const save = () => { if (!loaded) return; clearTimeout(st); st = setTimeout(() => palace.save(S), 400); };
addEventListener('beforeunload', () => { if (loaded) palace.saveSync(S); });

/* =========== DATA HELPERS =========== */
const links = c => {
  const s = new Set(c.links || []);
  for (const m of (c.body || '').matchAll(/\[\[([^\]]+)\]\]/g)) {
    const t = S.cards.find(x => x.title.toLowerCase() === m[1].trim().toLowerCase());
    if (t) s.add(t.id);
  }
  s.delete(c.id); return [...s];
};
const backlinks = c => S.cards.filter(x => links(x).includes(c.id));
const roomAtGrid = (gx, gz, gy = 0) => S.rooms.find(r => r.gx === gx && r.gz === gz && (r.gy ?? 0) === gy);
const roomOfPoint = (x, y, z) => {
  let best = null, bestDist = Infinity;
  for (const r of S.rooms) {
    const d = Math.hypot(x - r.x, y - ((r.y ?? 0) + ROOM_H / 2), z - r.z);
    if (d < bestDist) { bestDist = d; best = r; }
  }
  return best;
};
const roomOfCard = c => roomOfPoint(c.p[0], c.p[1], c.p[2]);
const currentRoom = () => {
  const feetY = cam.position.y - EYE;
  return S.rooms.find(r =>
    Math.abs(cam.position.x - r.x) < ROOM_W / 2 &&
    Math.abs(cam.position.z - r.z) < ROOM_D / 2 &&
    feetY >= (r.y ?? 0) - 0.5 && feetY <= (r.y ?? 0) + ROOM_H + 0.5
  ) || null;
};

/* =========== SEED DATA =========== */
function seed() {
  const rooms = [
    { id: uid(), name: 'Entrance Hall', color: PAL[0], gx: 0, gz: 0, gy: 0, x: 0, y: 0, z: 0 },
    { id: uid(), name: 'Library', color: PAL[1], gx: 1, gz: 0, gy: 0, x: GRID_SIZE, y: 0, z: 0 }
  ];
  const wall = (r, x, t, b, tags) => ({
    id: uid(), title: t, body: b, tags, links: [],
    p: [r.x + x, 1.9, r.z - ROOM_D/2 + 0.12],
    n: [0, 0, 1], yaw: 0
  });
  return { rooms, cards: [
    wall(rooms[0], -3, 'Welcome', 'Walk with WASD, aim the crosshair at a wall or floor and press N to pin a card. Link ideas with [[Method of Loci]] or press L on two cards.', 'intro'),
    wall(rooms[0], 0, 'Search & Fly', 'Press Ctrl+K, type a few letters, hit Enter and glide to the card. See [[Welcome]].', 'intro,search'),
    wall(rooms[0], 3, 'Backlinks', 'Amber arcs show links; arrowheads point at the target. Open a card to see what links to it.', 'intro'),
    wall(rooms[1], -2, 'Method of Loci', 'Place facts at imagined spots along a familiar route, then walk the route to recall. Related: [[Spaced Repetition]].', 'memory'),
    wall(rooms[1], 2, 'Spaced Repetition', 'Review at growing intervals. Pairs well with [[Method of Loci]].', 'memory,learning')
  ]};
}

/* =========== THREE.JS SETUP =========== */
const canvas = $('#c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0b0d14);
scene.fog = new THREE.Fog(0x0b0d14, 12, 60);
const cam = new THREE.PerspectiveCamera(70, 1, 0.05, 150);
cam.rotation.order = 'YXZ';
scene.add(new THREE.HemisphereLight(0xbfd0ff, 0x302838, 1.2));

const world = new THREE.Group(), cardsG = new THREE.Group(), arcsG = new THREE.Group();
scene.add(world, cardsG, arcsG);
let surfaces = [];
const meshes = new Map();
function disposeObj(o) { o.traverse(c => { c.geometry?.dispose(); if (c.material) { c.material.map?.dispose(); c.material.dispose(); } }); }
const clear = g => { for (const o of [...g.children]) { g.remove(o); disposeObj(o); } };

/* =========== MINIMAP =========== */
const mmCanvas = document.getElementById('minimap');
const mmCtx = mmCanvas.getContext('2d');
const MM_SIZE = 220;
mmCanvas.width = MM_SIZE; mmCanvas.height = MM_SIZE;
let mmVisible = true, mmFloor = 0, lastPlayerFloor = 0;
function toggleMinimap() {
  mmVisible = !mmVisible;
  mmCanvas.classList.toggle('visible', mmVisible);
  document.getElementById('minimap-legend').classList.toggle('visible', mmVisible);
  $('#floor-ctrl').classList.toggle('hidden', !mmVisible);
  if (mmVisible) renderMinimap();
}
$('#minimap-toggle').onclick = e => { e.target.blur(); toggleMinimap(); };
$('#fl-up').onclick = e => { e.target.blur(); mmFloor++; renderMinimap(); };
$('#fl-dn').onclick = e => { e.target.blur(); mmFloor--; renderMinimap(); };

function renderMinimap() {
  const cur = currentRoom();
  const pf = cur ? (cur.gy ?? 0) : Math.round((cam.position.y - EYE) / FLOOR_H);
  if (pf !== lastPlayerFloor) { mmFloor = pf; lastPlayerFloor = pf; }
  const lbl = $('#fl-lbl');
  if (lbl) lbl.textContent = mmFloor >= 0 ? `F${mmFloor + 1}` : `B${-mmFloor}`;
  if (!mmVisible) return;
  const ctx = mmCtx;
  ctx.fillStyle = '#0a0c14'; ctx.fillRect(0, 0, MM_SIZE, MM_SIZE);
  
  // Compute bounds across all rooms so stacked floors stay aligned
  let minX = 0, maxX = 0, minZ = 0, maxZ = 0;
  for (const r of S.rooms) {
    minX = Math.min(minX, r.x - ROOM_W/2 - CORRIDOR_W);
    maxX = Math.max(maxX, r.x + ROOM_W/2 + CORRIDOR_W);
    minZ = Math.min(minZ, r.z - ROOM_D/2 - CORRIDOR_W);
    maxZ = Math.max(maxZ, r.z + ROOM_D/2 + CORRIDOR_W);
  }
  const worldW = maxX - minX || 1;
  const worldD = maxZ - minZ || 1;
  const scale = Math.min(MM_SIZE / worldW, MM_SIZE / worldD) * 0.85;
  const ox = MM_SIZE/2 - (minX + maxX)/2 * scale;
  const oz = MM_SIZE/2 - (minZ + maxZ)/2 * scale;
  
  const wx = x => x * scale + ox;
  const wz = z => z * scale + oz; // -Z (North) at top, +Z (South) at bottom
  const floorRooms = S.rooms.filter(r => (r.gy ?? 0) === mmFloor);
  const floorRoomIds = new Set(floorRooms.map(r => r.id));
  
  // Draw corridors first (under rooms on this floor)
  ctx.strokeStyle = '#3a4060';
  ctx.lineWidth = Math.max(2, CORRIDOR_D * scale);
  ctx.lineCap = 'butt';
  for (const r of floorRooms) {
    for (const [dgx, dgz] of [[1,0],[-1,0],[0,1],[0,-1]]) {
      const nr = roomAtGrid(r.gx + dgx, r.gz + dgz, mmFloor);
      if (nr && r.id < nr.id) {
        ctx.beginPath();
        ctx.moveTo(wx(r.x), wz(r.z));
        ctx.lineTo(wx(nr.x), wz(nr.z));
        ctx.stroke();
      }
    }
  }
  
  // Draw rooms on active floor
  for (const r of floorRooms) {
    const rw = ROOM_W * scale, rd = ROOM_D * scale;
    const rx = wx(r.x) - rw/2, rz = wz(r.z) - rd/2;
    ctx.fillStyle = r.color;
    ctx.fillRect(rx, rz, rw, rd);
    // Vertical connection badges
    const hasUp = !!roomAtGrid(r.gx, r.gz, mmFloor + 1);
    const hasDn = !!roomAtGrid(r.gx, r.gz, mmFloor - 1);
    if (hasUp || hasDn) {
      ctx.fillStyle = '#0a0c14cc';
      ctx.font = `bold ${Math.max(8, Math.min(11, rw/4))}px sans-serif`;
      ctx.textAlign = 'right';
      ctx.fillText((hasUp ? '▲' : '') + (hasDn ? '▼' : ''), rx + rw - 3, rz + Math.max(10, rd * 0.28));
    }
    // Room name
    ctx.fillStyle = '#fff';
    ctx.font = `bold ${Math.max(8, Math.min(12, rw/4))}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(r.name, wx(r.x), wz(r.z) + 4);
  }
  
  // Draw cards on active floor
  for (const c of S.cards) {
    const r = roomOfCard(c);
    if (!r || !floorRoomIds.has(r.id)) continue;
    ctx.fillStyle = '#ffc861';
    ctx.beginPath();
    ctx.arc(wx(c.p[0]), wz(c.p[2]), Math.max(2, 0.45*scale), 0, Math.PI*2);
    ctx.fill();
    if (c === hover) {
      ctx.strokeStyle = '#ff4444';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }
  
  // Draw player (solid if on this floor, outline if on another floor)
  const sameFloor = pf === mmFloor;
  ctx.beginPath();
  ctx.arc(wx(cam.position.x), wz(cam.position.z), Math.max(3, 0.65*scale), 0, Math.PI*2);
  if (sameFloor) { ctx.fillStyle = '#00ff88'; ctx.fill(); }
  else { ctx.strokeStyle = '#00ff8888'; ctx.lineWidth = 1.5; ctx.stroke(); }
  const dirLen = 2.5 * scale;
  ctx.strokeStyle = sameFloor ? '#00ff88' : '#00ff8888';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(wx(cam.position.x), wz(cam.position.z));
  ctx.lineTo(wx(cam.position.x - Math.sin(yaw) * dirLen), wz(cam.position.z - Math.cos(yaw) * dirLen));
  ctx.stroke();
}

/* =========== WORLD BUILDING =========== */
function box(w, h, d, x, y, z, color, place = true) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color, roughness: 0.9 }));
  m.position.set(x, y, z); world.add(m); if (place) surfaces.push(m); return m;
}

function buildSlabWithHole(cx, y, cz, color, holeSpec) {
  if (!holeSpec) { box(ROOM_W, 0.2, ROOM_D, cx, y, cz, color, true); return; }
  const leftW = ROOM_W / 2 + holeSpec.minX;
  const rightW = ROOM_W / 2 - holeSpec.maxX;
  const holeW = holeSpec.maxX - holeSpec.minX;
  const holeCx = cx + (holeSpec.minX + holeSpec.maxX) / 2;
  const northD = ROOM_D / 2 + STAIR_Z0;
  const southD = ROOM_D / 2 - STAIR_Z1;
  box(leftW, 0.2, ROOM_D, cx - ROOM_W / 2 + leftW / 2, y, cz, color, true);
  box(rightW, 0.2, ROOM_D, cx + ROOM_W / 2 - rightW / 2, y, cz, color, true);
  box(holeW, 0.2, northD, holeCx, y, cz - ROOM_D / 2 + northD / 2, color, true);
  box(holeW, 0.2, southD, holeCx, y, cz + ROOM_D / 2 - southD / 2, color, true);
}

function buildStairs(cx, cy, cz, gy, accentColor) {
  const sp = stairSpec(gy);
  const steps = 12;
  const run = sp.maxX - sp.minX;
  const holeD = STAIR_Z1 - STAIR_Z0;
  const holeCx = cx + (sp.minX + sp.maxX) / 2;
  const holeCz = cz + (STAIR_Z0 + STAIR_Z1) / 2;
  const stepW = run / steps;
  const stepH = FLOOR_H / steps;
  for (let i = 0; i < steps; i++) {
    const sx = cx + sp.startX + sp.dir * (i + 0.5) * stepW;
    const sy = cy + (i + 0.5) * stepH;
    box(stepW + 0.04, stepH, holeD, sx, sy, holeCz, 0x2e354d, false);
    box(0.05, 0.03, holeD - 0.08, sx - sp.dir * (stepW / 2 - 0.03), cy + (i + 1) * stepH + 0.01, holeCz, accentColor, false);
  }
  // Vertical shaft collar between lower ceiling and upper floor
  const collarH = FLOOR_H - ROOM_H;
  const collarY = cy + ROOM_H + collarH / 2;
  box(run + 0.12, collarH, 0.12, holeCx, collarY, cz + STAIR_Z0 - 0.06, 0x262b3d, false);
  box(run + 0.12, collarH, 0.12, holeCx, collarY, cz + STAIR_Z1 + 0.06, 0x262b3d, false);
  box(0.12, collarH, holeD, cx + sp.minX - 0.06, collarY, holeCz, 0x262b3d, false);
  box(0.12, collarH, holeD, cx + sp.maxX + 0.06, collarY, holeCz, 0x262b3d, false);
  // Upper-floor safety railings (open on landing side at sp.endX)
  const railY = cy + FLOOR_H + 0.45;
  box(run + 0.06, 0.06, 0.06, holeCx, railY + 0.4, cz + STAIR_Z0, accentColor, false);
  box(run + 0.06, 0.06, 0.06, holeCx, railY + 0.4, cz + STAIR_Z1, accentColor, false);
  box(0.06, 0.06, holeD, cx + sp.startX, railY + 0.4, holeCz, accentColor, false);
  for (const px of [sp.minX, (sp.minX + sp.maxX) / 2, sp.maxX]) {
    box(0.06, 0.85, 0.06, cx + px, railY, cz + STAIR_Z0, 0x454e70, false);
    box(0.06, 0.85, 0.06, cx + px, railY, cz + STAIR_Z1, 0x454e70, false);
  }
  box(0.06, 0.85, 0.06, cx + sp.startX, railY, holeCz, 0x454e70, false);
  // Stairwell light
  const L = new THREE.PointLight(0xfff0dd, 16, 12, 2);
  L.position.set(holeCx, cy + ROOM_H + 0.5, holeCz);
  world.add(L);
}

function buildWallZ(cx, cy, z, hasDoor) {
  if (hasDoor) {
    const seg = (ROOM_W - CORRIDOR_D) / 2;
    for (const t of [-1, 1]) {
      box(seg, ROOM_H, 0.2, cx + t * (CORRIDOR_D/2 + seg/2), cy + ROOM_H/2, z, 0x262b3d);
      box(0.08, 2.6, 0.26, cx + t * (CORRIDOR_D/2 - 0.04), cy + 1.3, z, 0x454e70, false);
    }
    box(CORRIDOR_D, ROOM_H - 2.6, 0.2, cx, cy + 2.6 + (ROOM_H - 2.6)/2, z, 0x262b3d);
    box(CORRIDOR_D, 0.08, 0.26, cx, cy + 2.56, z, 0x454e70, false);
  } else {
    box(ROOM_W, ROOM_H, 0.2, cx, cy + ROOM_H/2, z, 0x262b3d);
  }
}

function buildWallX(x, cy, cz, hasDoor) {
  if (hasDoor) {
    const seg = (ROOM_D - CORRIDOR_D) / 2;
    for (const t of [-1, 1]) {
      box(0.2, ROOM_H, seg, x, cy + ROOM_H/2, cz + t * (CORRIDOR_D/2 + seg/2), 0x262b3d);
      box(0.26, 2.6, 0.08, x, cy + 1.3, cz + t * (CORRIDOR_D/2 - 0.04), 0x454e70, false);
    }
    box(0.2, ROOM_H - 2.6, CORRIDOR_D, x, cy + 2.6 + (ROOM_H - 2.6)/2, cz, 0x262b3d);
    box(0.26, 0.08, CORRIDOR_D, x, cy + 2.56, cz, 0x454e70, false);
  } else {
    box(0.2, ROOM_H, ROOM_D, x, cy + ROOM_H/2, cz, 0x262b3d);
  }
}

function buildWorld() {
  clear(world); surfaces = [];
  
  // Floor, ceiling & walls for each room
  for (const r of S.rooms) {
    const cx = r.x, cy = r.y ?? 0, cz = r.z, gy = r.gy ?? 0;
    const upper = roomAtGrid(r.gx, r.gz, gy + 1);
    const lower = roomAtGrid(r.gx, r.gz, gy - 1);
    buildSlabWithHole(cx, cy - 0.1, cz, 0x181c2a, lower ? stairSpec(gy - 1) : null);
    buildSlabWithHole(cx, cy + ROOM_H + 0.1, cz, 0x121520, upper ? stairSpec(gy) : null);

    buildWallZ(cx, cy, cz - ROOM_D/2, !!roomAtGrid(r.gx, r.gz - 1, gy));
    buildWallZ(cx, cy, cz + ROOM_D/2, !!roomAtGrid(r.gx, r.gz + 1, gy));
    buildWallX(cx - ROOM_W/2, cy, cz, !!roomAtGrid(r.gx - 1, r.gz, gy));
    buildWallX(cx + ROOM_W/2, cy, cz, !!roomAtGrid(r.gx + 1, r.gz, gy));
    
    if (upper) buildStairs(cx, cy, cz, gy, upper.color);

    // Floor accent line
    box(ROOM_W - 1, 0.02, 0.12, cx, cy + 0.01, cz, r.color, false);
    
    // Room light
    const L = new THREE.PointLight(0xfff0dd, 28, 20, 2);
    L.position.set(cx, cy + ROOM_H - 0.5, cz);
    world.add(L);
    
    // Room name sign
    const cv = document.createElement('canvas'); cv.width = 1024; cv.height = 160;
    const g = cv.getContext('2d');
    g.fillStyle = '#10131d'; g.fillRect(0, 0, 1024, 160);
    g.fillStyle = r.color; g.font = 'bold 84px system-ui,sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(r.name, 512, 85);
    const tx = new THREE.CanvasTexture(cv); tx.colorSpace = THREE.SRGBColorSpace;
    const lb = new THREE.Mesh(new THREE.PlaneGeometry(4, 0.625), new THREE.MeshBasicMaterial({ map: tx }));
    lb.position.set(cx, cy + 3.35, cz - ROOM_D/2 + 0.11);
    world.add(lb);
  }
  
  // Build corridors between horizontally connected rooms on the same floor
  for (const r of S.rooms) {
    const cy = r.y ?? 0, gy = r.gy ?? 0;
    for (const [dgx, dgz] of [[1,0],[0,1]]) { // only +X and +Z to avoid duplicates
      const nr = roomAtGrid(r.gx + dgx, r.gz + dgz, gy);
      if (!nr) continue;
      
      const mx = (r.x + nr.x) / 2;
      const mz = (r.z + nr.z) / 2;
      
      if (dgx !== 0) { // East-West corridor
        box(EW_CORR_LEN, 0.2, CORRIDOR_D, mx, cy - 0.1, mz, 0x181c2a);
        box(EW_CORR_LEN, 0.2, CORRIDOR_D, mx, cy + ROOM_H + 0.1, mz, 0x121520, false);
        for (const t of [-1, 1]) {
          box(EW_CORR_LEN, ROOM_H, 0.2, mx, cy + ROOM_H/2, mz + t * CORRIDOR_D/2, 0x262b3d);
        }
      } else { // North-South corridor
        box(CORRIDOR_D, 0.2, NS_CORR_LEN, mx, cy - 0.1, mz, 0x181c2a);
        box(CORRIDOR_D, 0.2, NS_CORR_LEN, mx, cy + ROOM_H + 0.1, mz, 0x121520, false);
        for (const t of [-1, 1]) {
          box(0.2, ROOM_H, NS_CORR_LEN, mx + t * CORRIDOR_D/2, cy + ROOM_H/2, mz, 0x262b3d);
        }
      }
      
      // Corridor light
      const L = new THREE.PointLight(0xfff0dd, 18, 15, 2);
      L.position.set(mx, cy + ROOM_H - 0.5, mz);
      world.add(L);
    }
  }
}

/* =========== CARDS =========== */
function wrap(g, text, maxW, maxLines) {
  const out = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const w of para.split(' ')) {
      const t = line ? line + ' ' + w : w;
      if (g.measureText(t).width > maxW && line) { out.push(line); line = w; } else line = t;
    }
    out.push(line);
  }
  const r = out.slice(0, maxLines);
  if (out.length > maxLines) r[maxLines - 1] += '…';
  return r;
}

function cardTexture(c) {
  const cv = document.createElement('canvas'); cv.width = 560; cv.height = 400;
  const g = cv.getContext('2d');
  const r = roomOfCard(c);
  const accent = r ? r.color : '#e8b86d';
  g.fillStyle = '#f4efe3'; g.fillRect(0, 0, 560, 400);
  g.fillStyle = accent; g.fillRect(0, 0, 560, 22);
  g.fillStyle = '#1b1d27'; g.font = 'bold 38px system-ui,sans-serif';
  let y = 78; for (const l of wrap(g, c.title, 510, 2)) { g.fillText(l, 25, y); y += 44; }
  g.fillStyle = '#3a3d4d'; g.font = '24px system-ui,sans-serif'; y += 8;
  for (const l of wrap(g, c.body || '', 510, Math.floor((350 - y) / 32))) { g.fillText(l, 25, y); y += 32; }
  g.fillStyle = '#8a6d2f'; g.font = '22px system-ui,sans-serif';
  g.fillText((c.tags || '').split(',').map(t => t.trim()).filter(Boolean).map(t => '#' + t).join('  '), 25, 382);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}

function refreshCard(c) {
  const old = meshes.get(c.id); if (old) { cardsG.remove(old); disposeObj(old); }
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 1), new THREE.MeshBasicMaterial({ map: cardTexture(c), transparent: true }));
  m.position.fromArray(c.p);
  if (c.n[1] > 0.5) { // floor
    m.rotation.set(-Math.PI / 2, c.yaw || 0, 0, 'YXZ');
  } else { // wall
    m.lookAt(m.position.clone().add(new THREE.Vector3().fromArray(c.n)));
  }
  m.userData.id = c.id; cardsG.add(m); meshes.set(c.id, m);
}
function buildCards() { clear(cardsG); meshes.clear(); S.cards.forEach(refreshCard); }

/* =========== BACKLINK ARCS =========== */
let arcsOn = true;
const anchor = c => new THREE.Vector3().fromArray(c.p).addScaledVector(new THREE.Vector3().fromArray(c.n), 0.15);
function buildArcs() {
  clear(arcsG); arcsG.visible = arcsOn;
  const by = new Map(S.cards.map(c => [c.id, c]));
  const mat = new THREE.MeshBasicMaterial({ color: 0xffc861, transparent: true, opacity: 0.85 });
  for (const a of S.cards) for (const id of links(a)) {
    const b = by.get(id); if (!b) continue;
    const A = anchor(a), B = anchor(b), M = A.clone().lerp(B, 0.5);
    M.y += 0.8 + A.distanceTo(B) * 0.25;
    const curve = new THREE.QuadraticBezierCurve3(A, M, B);
    arcsG.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 40, 0.014, 5), mat));
    const tan = curve.getTangent(1).normalize();
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.25, 10), mat);
    cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tan);
    cone.position.copy(B).addScaledVector(tan, -0.125); arcsG.add(cone);
  }
}
const commit = () => { buildArcs(); save(); renderMinimap(); };

/* =========== NAVIGATION & INPUT =========== */
let yaw = 0, pitch = 0, locked = false, ui = false, fly = null, hover = null, linkFrom = null;
const keys = new Set(), ray = new THREE.Raycaster(), ctr = new THREE.Vector2(0, 0);
cam.position.set(0, EYE, 3);

const lock = () => { try { const p = canvas.requestPointerLock(); p?.catch?.(() => {}); } catch {} };

function walkableY(x, z, feetY) {
  const m = 0.35;
  // 1. Check staircases connecting stacked rooms
  for (const r of S.rooms) {
    const gy = r.gy ?? 0, ry = r.y ?? 0;
    if (!roomAtGrid(r.gx, r.gz, gy + 1)) continue;
    const sp = stairSpec(gy);
    if (x >= r.x + sp.minX - 0.05 && x <= r.x + sp.maxX + 0.05 &&
        z >= r.z + STAIR_Z0 + m * 0.7 && z <= r.z + STAIR_Z1 - m * 0.7) {
      const t = Math.max(0, Math.min(1, ((x - r.x) - sp.startX) * sp.dir / (sp.maxX - sp.minX)));
      const sy = ry + t * FLOOR_H;
      if (Math.abs(feetY - sy) <= 0.85) return sy;
    }
  }
  // 2. Check room & same-floor corridor floors
  for (const r of S.rooms) {
    const gy = r.gy ?? 0, ry = r.y ?? 0;
    if (Math.abs(feetY - ry) > 0.85) continue;
    if (Math.abs(x - r.x) < ROOM_W/2 - m && Math.abs(z - r.z) < ROOM_D/2 - m) {
      if (roomAtGrid(r.gx, r.gz, gy - 1)) {
        const dn = stairSpec(gy - 1);
        const holeX0 = dn.dir === 1 ? dn.minX - m : dn.minX;
        const holeX1 = dn.dir === 1 ? dn.maxX : dn.maxX + m;
        if (x > r.x + holeX0 && x < r.x + holeX1 &&
            z > r.z + STAIR_Z0 - m && z < r.z + STAIR_Z1 + m) {
          continue; // stairwell opening in upper room floor
        }
      }
      if (roomAtGrid(r.gx, r.gz, gy + 1)) {
        const up = stairSpec(gy);
        const blkX0 = up.dir === 1 ? up.startX + 0.3 : up.endX - m;
        const blkX1 = up.dir === 1 ? up.endX + m : up.startX - 0.3;
        if (x > r.x + blkX0 && x < r.x + blkX1 &&
            z > r.z + STAIR_Z0 - m && z < r.z + STAIR_Z1 + m) {
          continue; // avoid clipping under raised stairs on lower floor
        }
      }
      return ry;
    }
    for (const [dgx, dgz] of [[1,0],[0,1]]) {
      const nr = roomAtGrid(r.gx + dgx, r.gz + dgz, gy);
      if (!nr) continue;
      const mx = (r.x + nr.x) / 2, mz = (r.z + nr.z) / 2;
      if (dgx !== 0) {
        if (Math.abs(x - mx) < EW_CORR_LEN/2 + m + 0.1 && Math.abs(z - mz) < CORRIDOR_D/2 - m) return ry;
      } else {
        if (Math.abs(x - mx) < CORRIDOR_D/2 - m && Math.abs(z - mz) < NS_CORR_LEN/2 + m + 0.1) return ry;
      }
    }
  }
  return null;
}

function flyToPoint(to, lookAt) {
  const d = lookAt.clone().sub(to), ty = Math.atan2(-d.x, -d.z), tp = Math.atan2(d.y, Math.hypot(d.x, d.z));
  const dy = Math.atan2(Math.sin(ty - yaw), Math.cos(ty - yaw));
  fly = { t: 0, dur: Math.min(2.2, 0.7 + cam.position.distanceTo(to) / 30), from: cam.position.clone(), to, y0: yaw, y1: yaw + dy, p0: pitch, p1: tp };
}

function flyTo(c) {
  const p = new THREE.Vector3().fromArray(c.p), n = new THREE.Vector3().fromArray(c.n);
  const r = roomOfCard(c);
  const ry = r ? (r.y ?? 0) : 0;
  let to;
  if (n.y > 0.5) {
    const a = c.yaw || 0;
    to = p.clone().add(new THREE.Vector3(Math.sin(a) * 1.8, 1.9, Math.cos(a) * 1.8));
  } else {
    to = p.clone().addScaledVector(n, 2.6);
    to.y = Math.min(Math.max(p.y, ry + 1.2), ry + 2.4);
  }
  flyToPoint(to, p);
}

function flyToRoom(r) {
  const ry = r.y ?? 0;
  flyToPoint(new THREE.Vector3(r.x, ry + EYE, r.z + 1.5), new THREE.Vector3(r.x, ry + 2.2, r.z - ROOM_D/2));
}

const clampPitch = v => Math.max(-1.4, Math.min(1.4, v));
addEventListener('mousemove', e => {
  if (!locked || fly || ui) return;
  yaw -= e.movementX * 0.0022;
  pitch = clampPitch(pitch - e.movementY * 0.0022);
});
document.addEventListener('pointerlockchange', () => { locked = document.pointerLockElement === canvas; });
canvas.addEventListener('click', () => { if (ui) return; if (!locked) lock(); else if (hover) openEditor(hover); });
addEventListener('keyup', e => keys.delete(e.code));
addEventListener('blur', () => keys.clear());

/* =========== PLACE CARD =========== */
function placeCard() {
  ray.setFromCamera(ctr, cam);
  const h = ray.intersectObjects(surfaces, false)[0];
  if (!h || h.distance > 9) return msg('Aim at a wall or the floor to pin a card');
  const n = h.face.normal.clone().transformDirection(h.object.matrixWorld);
  n.set(Math.round(n.x), Math.round(n.y), Math.round(n.z));
  const r = roomOfPoint(h.point.x, h.point.y, h.point.z);
  const ry = r ? (r.y ?? 0) : 0;
  if (n.y < 0 || (n.y > 0 && Math.abs(h.point.y - ry) > 0.25)) return msg('Cards go on walls and floors');
  const p = h.point.clone().addScaledVector(n, 0.02);
  p.y = Math.max(ry + 0.02, Math.min(ry + ROOM_H - 0.5, p.y));
  if (n.y === 0) p.y = Math.max(ry + 0.6, p.y);
  openEditor({ id: uid(), title: '', body: '', tags: '', links: [], p: p.toArray(), n: n.toArray(), yaw }, true);
}

/* =========== LINK MODE =========== */
function linkKey() {
  if (!hover) return msg('Aim at a card, then press L');
  if (!linkFrom) { linkFrom = hover; return; }
  if (hover !== linkFrom) {
    const i = linkFrom.links.indexOf(hover.id);
    i < 0 ? linkFrom.links.push(hover.id) : linkFrom.links.splice(i, 1); commit();
  }
  linkFrom = null;
}

/* =========== ROOM CREATION & VERTICAL NAV =========== */
async function createRoomAt(ngx, ngz, ngy, dirLabel) {
  if (roomAtGrid(ngx, ngz, ngy)) return msg('Room already exists there');
  const name = await ask('Name the new room', 'Room ' + (S.rooms.length + 1));
  if (name == null) return;
  const newRoom = {
    id: uid(), name: name || 'Room', color: PAL[S.rooms.length % PAL.length],
    gx: ngx, gz: ngz, gy: ngy, x: ngx * GRID_SIZE, y: ngy * FLOOR_H, z: ngz * GRID_SIZE
  };
  S.rooms.push(newRoom);
  buildWorld(); buildCards(); commit();
  msg(dirLabel === 'Above'
    ? `Room "${newRoom.name}" added above — walk stairs or press T / PgUp`
    : `Room created at ${dirLabel}`);
}

async function newRoomAtCursor() {
  ray.setFromCamera(ctr, cam);
  const hit = ray.intersectObjects(surfaces, false)[0];
  if (!hit || hit.distance > 12) return msg('Aim at a wall, floor, or ceiling to place a new room');
  const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
  n.set(Math.round(n.x), Math.round(n.y), Math.round(n.z));

  const bestRoom = roomOfPoint(hit.point.x, hit.point.y, hit.point.z);
  const ry = bestRoom ? (bestRoom.y ?? 0) : 0;
  if (!bestRoom ||
      Math.abs(hit.point.x - bestRoom.x) > ROOM_W/2 + 0.15 ||
      Math.abs(hit.point.z - bestRoom.z) > ROOM_D/2 + 0.15 ||
      hit.point.y < ry - 0.15 || hit.point.y > ry + ROOM_H + 0.25) {
    return msg('Aim at a room wall, floor, or ceiling to place a new room');
  }

  let dgx = 0, dgz = 0, dgy = 0;
  if (n.y < -0.5) {
    // Ceiling hit: place room directly above
    dgy = 1;
  } else if (n.y === 0) {
    // Wall hit: place room outward behind the aimed wall
    dgx = -n.x; dgz = -n.z;
  } else {
    // Floor hit: pick horizontal direction from room center toward aimed point
    const dx = hit.point.x - bestRoom.x, dz = hit.point.z - bestRoom.z;
    if (Math.abs(dx) > Math.abs(dz)) dgx = dx > 0 ? 1 : -1;
    else dgz = dz > 0 ? 1 : -1;
  }
  if (!dgx && !dgz && !dgy) return msg('Aim at a wall, floor, or ceiling to place a new room');

  const dirLabel = dgy === 1 ? 'Above' : dgx === 1 ? 'East' : dgx === -1 ? 'West' : dgz === 1 ? 'South' : 'North';
  await createRoomAt(bestRoom.gx + dgx, bestRoom.gz + dgz, (bestRoom.gy ?? 0) + dgy, dirLabel);
}

async function addRoomAbove() {
  const cur = currentRoom();
  if (!cur) return msg('Stand in a room (or aim at a ceiling + R) to add a room above');
  await createRoomAt(cur.gx, cur.gz, (cur.gy ?? 0) + 1, 'Above');
}

function goToTopRoom() {
  const cur = currentRoom();
  let candidates = cur ? S.rooms.filter(r => r.gx === cur.gx && r.gz === cur.gz) : [];
  let top = candidates.reduce((a, b) => (!a || (b.gy ?? 0) > (a.gy ?? 0)) ? b : a, null);
  if (!top || top === cur) {
    top = S.rooms.reduce((a, b) => (!a || (b.gy ?? 0) > (a.gy ?? 0)) ? b : a, null);
  }
  if (!top) return;
  if (top === cur) return msg(`Already in top room: ${top.name}`);
  flyToRoom(top);
  msg(`Flying to top room: ${top.name} (F${(top.gy ?? 0) + 1})`);
}

function goFloor(delta) {
  const cur = currentRoom();
  if (!cur) return msg('Stand in a room to move between floors');
  const next = roomAtGrid(cur.gx, cur.gz, (cur.gy ?? 0) + delta);
  if (!next) return msg(delta > 0 ? 'No room above this one' : 'No room below this one');
  flyToRoom(next);
  msg(`Flying to ${next.name} (F${(next.gy ?? 0) + 1})`);
}

/* =========== RENAME ROOM =========== */
async function renameRoom() {
  const cur = currentRoom();
  if (!cur) return msg('Stand in a room to rename it');
  const name = await ask('Rename room', cur.name);
  if (name == null) return;
  cur.name = name || cur.name;
  buildWorld(); buildCards(); save(); renderMinimap();
}

/* =========== KEY HANDLING =========== */
addEventListener('keydown', e => {
  if (fatalErr) return;
  if (ui) {
    if (e.key === 'Escape') closeUI();
    else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !$('#ed').classList.contains('hidden')) saveEd();
    return;
  }
  const k = e.key.toLowerCase();
  if (((e.ctrlKey || e.metaKey) && k === 'k') || k === '/') { e.preventDefault(); return openSearch(); }
  keys.add(e.code);
  if (k === 'n') placeCard();
  else if ((k === 'enter' || k === 'f') && hover) openEditor(hover);
  else if (k === 'l') linkKey();
  else if (k === 'b') { arcsOn = !arcsOn; arcsG.visible = arcsOn; msg(arcsOn ? 'Link arcs on' : 'Link arcs off'); }
  else if (k === 'r' && e.shiftKey) addRoomAbove();
  else if (k === 'r') newRoomAtCursor();
  else if (k === 't') goToTopRoom();
  else if (e.key === 'PageUp') { e.preventDefault(); goFloor(1); }
  else if (e.key === 'PageDown') { e.preventDefault(); goFloor(-1); }
  else if (k === 'f2') renameRoom();
  else if (k === 'm') toggleMinimap();
  else if (e.code === 'Numpad5' && !fly) pitch = 0;
  else if (k === 'escape') linkFrom = null;
});

/* =========== OVERLAYS (EDITOR, SEARCH, RENAME) =========== */
let editing = null, askRes = null, sel = 0, res = [];
function openUI(id) { ui = true; document.exitPointerLock(); $(id).classList.remove('hidden'); }
function closeUI() {
  ui = false; document.querySelectorAll('.ov').forEach(o => o.classList.add('hidden'));
  if (askRes) { askRes(null); askRes = null; } lock();
}
function openEditor(c, isNew) {
  editing = { c, isNew }; openUI('#ed');
  $('#t').value = c.title; $('#b').value = c.body; $('#g').value = c.tags;
  const bl = $('#bl'); bl.replaceChildren();
  const bs = isNew ? [] : backlinks(c);
  if (bs.length) {
    bl.append('Linked from: ');
    for (const b of bs) { const a = document.createElement('a'); a.textContent = b.title; a.onclick = () => { closeUI(); flyTo(b); }; bl.append(a); }
  }
  $('#dl').style.display = isNew ? 'none' : ''; $('#t').focus();
}
function saveEd() {
  const { c, isNew } = editing;
  c.title = $('#t').value.trim() || 'Untitled'; c.body = $('#b').value; c.tags = $('#g').value;
  if (isNew) S.cards.push(c);
  refreshCard(c); commit(); closeUI();
}
$('#sv').onclick = saveEd; $('#cn').onclick = closeUI;
$('#dl').onclick = () => {
  const c = editing.c, m = meshes.get(c.id);
  if (m) { cardsG.remove(m); disposeObj(m); meshes.delete(c.id); }
  S.cards = S.cards.filter(x => x !== c); commit(); closeUI();
};
function openSearch() { openUI('#sr'); $('#q').value = ''; sel = 0; renderResults(); $('#q').focus(); }
function renderResults() {
  const q = $('#q').value.toLowerCase().split(/\s+/).filter(Boolean);
  res = S.cards.map(c => {
    const t = c.title.toLowerCase(), g = (c.tags || '').toLowerCase(), b = (c.body || '').toLowerCase(); let s = 0;
    for (const w of q) { if (t.includes(w)) s += 3; else if (g.includes(w)) s += 2; else if (b.includes(w)) s += 1; else return null; }
    return { c, s };
  }).filter(Boolean).sort((a, b) => b.s - a.s).slice(0, 8).map(x => x.c);
  sel = Math.max(0, Math.min(sel, res.length - 1));
  $('#rs').replaceChildren(...res.map((c, i) => {
    const d = document.createElement('div'); d.className = 'it' + (i === sel ? ' on' : '');
    const r = roomOfCard(c);
    d.textContent = `${c.title} — ${r ? r.name : '?'}`; d.onmousedown = () => pick(c); return d;
  }));
}
const pick = c => { closeUI(); flyTo(c); };
$('#q').oninput = () => { sel = 0; renderResults(); };
$('#q').onkeydown = e => {
  if (e.key === 'ArrowDown') { sel++; renderResults(); e.preventDefault(); }
  else if (e.key === 'ArrowUp') { sel--; renderResults(); e.preventDefault(); }
  else if (e.key === 'Enter' && res[sel]) pick(res[sel]);
};
function ask(label, val) {
  return new Promise(r => { askRes = r; openUI('#rn'); $('#rl').textContent = label; $('#ri').value = val; $('#ri').focus(); $('#ri').select(); });
}
$('#ri').onkeydown = e => { if (e.key === 'Enter') { const r = askRes, v = $('#ri').value.trim(); askRes = null; closeUI(); r?.(v); } };

/* =========== MAIN LOOP =========== */
let flash = '', flashUntil = 0, shown = '', last = performance.now();
const msg = t => { flash = t; flashUntil = performance.now() + 2500; };
const ease = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
function resize() { renderer.setSize(innerWidth, innerHeight, false); cam.aspect = innerWidth / innerHeight; cam.updateProjectionMatrix(); }
addEventListener('resize', resize);

function frame(now) {
  const dt = Math.min((now - last) / 1000, 0.1); last = now;
  const p = cam.position;
  
  if (fly) {
    fly.t += dt / fly.dur; const k = ease(Math.min(fly.t, 1));
    p.lerpVectors(fly.from, fly.to, k); p.y += Math.sin(Math.PI * k) * 1.0;
    yaw = fly.y0 + (fly.y1 - fly.y0) * k; pitch = fly.p0 + (fly.p1 - fly.p0) * k;
    if (fly.t >= 1) fly = null;
  } else if (!ui) {
    const turnL = keys.has('Numpad4') || keys.has('Numpad7') || keys.has('Numpad1');
    const turnR = keys.has('Numpad6') || keys.has('Numpad9') || keys.has('Numpad3');
    const lookU = keys.has('Numpad8') || keys.has('Numpad7') || keys.has('Numpad9');
    const lookD = keys.has('Numpad2') || keys.has('Numpad1') || keys.has('Numpad3');
    const rot = 1.8 * dt;
    if (turnL !== turnR) yaw += (+turnL - +turnR) * rot;
    if (lookU !== lookD) pitch = clampPitch(pitch + (+lookU - +lookD) * rot);

    const f = +(keys.has('KeyW') || keys.has('ArrowUp')) - +(keys.has('KeyS') || keys.has('ArrowDown'));
    const r = +(keys.has('KeyD') || keys.has('ArrowRight')) - +(keys.has('KeyA') || keys.has('ArrowLeft'));
    const sp = (keys.has('ShiftLeft') ? 6 : 3.2) * dt;
    const dx = (-Math.sin(yaw) * f + Math.cos(yaw) * r) * sp;
    const dz = (-Math.cos(yaw) * f - Math.sin(yaw) * r) * sp;
    const feetY = p.y - EYE;
    const free = walkableY(p.x, p.z, feetY) === null;
    if (free || walkableY(p.x + dx, p.z, feetY) !== null) p.x += dx;
    if (free || walkableY(p.x, p.z + dz, feetY) !== null) p.z += dz;
    const targetFeetY = walkableY(p.x, p.z, feetY);
    if (targetFeetY !== null) {
      p.y += (targetFeetY + EYE - p.y) * Math.min(1, 18 * dt);
    }
  }
  
  cam.rotation.set(pitch, yaw, 0);
  
  // Hover detection
  ray.setFromCamera(ctr, cam);
  const h = ray.intersectObjects(cardsG.children, false)[0];
  const id = h && h.distance < 9 ? h.object.userData.id : null;
  if (id !== hover?.id) {
    if (hover) meshes.get(hover.id)?.scale.setScalar(1);
    hover = id ? S.cards.find(c => c.id === id) : null;
    if (hover) meshes.get(hover.id).scale.setScalar(1.06);
  }
  
  // Tooltip
  const want = now < flashUntil ? flash
    : linkFrom ? `Linking from "${linkFrom.title}" — aim at a target and press L`
    : hover ? `${hover.title}  ·  Enter edit  ·  L link`
    : '';
  if (want !== shown) { const t = $('#tip'); t.textContent = want; t.style.display = want ? 'block' : 'none'; shown = want; }
  
  renderer.render(scene, cam);
  renderMinimap();
}

$('#err-copy').onclick = () => navigator.clipboard?.writeText($('#err-sample').textContent);
$('#err-retry').onclick = () => location.reload();

/* =========== INIT =========== */
(async () => {
  const res = await palace.load();
  if (!res?.ok) {
    const errText = res?.error || 'Error: Data file is not there.';
    const sampleText = res?.sample || '';
    console.error(errText);
    if (sampleText) console.error('Sample data.json:\n' + sampleText);
    $('#err-msg').textContent = errText;
    $('#err-sample').textContent = sampleText;
    fatalErr = true;
    openUI('#err');
    return;
  }
  loaded = true;
  const d = res.data;
  S = d?.rooms?.length ? d : seed(); if (!d?.rooms?.length) save();
  // Ensure all rooms have valid, unique 3D grid coords (migration for old/corrupted saves)
  let migrated = false;
  const used = new Set();
  for (const r of S.rooms) {
    if (Number.isInteger(r.gx) && Number.isInteger(r.gz)) {
      const gy = Number.isInteger(r.gy) ? r.gy : 0;
      const key = `${r.gx},${r.gz},${gy}`;
      if (!used.has(key)) {
        used.add(key);
        const nx = r.gx * GRID_SIZE, ny = gy * FLOOR_H, nz = r.gz * GRID_SIZE;
        if (r.gy !== gy || r.x !== nx || r.y !== ny || r.z !== nz) {
          r.gy = gy; r.x = nx; r.y = ny; r.z = nz; migrated = true;
        }
        continue;
      }
    }
    r.gx = null; r.gz = null; r.gy = null;
  }
  let nextGx = 0;
  for (const r of S.rooms) {
    if (r.gx === null || r.gz === null || r.gy === null) {
      let gx = Number.isFinite(r.x) && r.x !== 0 ? Math.round(r.x / GRID_SIZE) : nextGx;
      let gz = Number.isFinite(r.z) && r.z !== 0 ? Math.round(r.z / GRID_SIZE) : 0;
      let gy = Number.isFinite(r.y) && r.y !== 0 ? Math.round(r.y / FLOOR_H) : 0;
      while (used.has(`${gx},${gz},${gy}`)) gx++;
      used.add(`${gx},${gz},${gy}`);
      r.gx = gx; r.gz = gz; r.gy = gy;
      r.x = gx * GRID_SIZE; r.y = gy * FLOOR_H; r.z = gz * GRID_SIZE;
      nextGx = Math.max(nextGx, gx + 1);
      migrated = true;
    }
  }
  if (migrated) save();
  resize(); buildWorld(); buildCards(); buildArcs(); renderMinimap();
  renderer.setAnimationLoop(frame);
})();