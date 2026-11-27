import * as THREE from './node_modules/three/build/three.module.js';
const $ = s => document.querySelector(s);

/* =========== CONSTANTS =========== */
const ROOM_W = 12, ROOM_D = 10, ROOM_H = 4;
const CORRIDOR_W = 4, CORRIDOR_D = 3, CORRIDOR_H = 4;
const GRID_SIZE = ROOM_W + CORRIDOR_W;  // 16 - center-to-center distance
const EW_CORR_LEN = GRID_SIZE - ROOM_W; // 4
const NS_CORR_LEN = GRID_SIZE - ROOM_D; // 6
const EYE = 1.7;
const PAL = ['#e8b86d', '#7cc4e8', '#a98de8', '#7fd6a4', '#e88d9b', '#e8d97c', '#ff9f43', '#43d9ff'];
const uid = () => Math.random().toString(36).slice(2, 9);

/* =========== STATE =========== */
let S = { rooms: [], cards: [] };
/* Room structure:
   { id, name, color, gx, gz, x, z }  // gx,gz = grid coords; x,z = world coords (center)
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
const roomAtGrid = (gx, gz) => S.rooms.find(r => r.gx === gx && r.gz === gz);
const roomOfCard = c => {
  // Find nearest room center
  let best = null, bestDist = Infinity;
  for (const r of S.rooms) {
    const d = Math.hypot(c.p[0] - r.x, c.p[2] - r.z);
    if (d < bestDist) { bestDist = d; best = r; }
  }
  return best;
};

/* =========== SEED DATA =========== */
function seed() {
  const rooms = [
    { id: uid(), name: 'Entrance Hall', color: PAL[0], gx: 0, gz: 0, x: 0, z: 0 },
    { id: uid(), name: 'Library', color: PAL[1], gx: 1, gz: 0, x: GRID_SIZE, z: 0 }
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
let mmVisible = true;
function toggleMinimap() {
  mmVisible = !mmVisible;
  mmCanvas.classList.toggle('visible', mmVisible);
  document.getElementById('minimap-legend').classList.toggle('visible', mmVisible);
  if (mmVisible) renderMinimap();
}
$('#minimap-toggle').onclick = e => { e.target.blur(); toggleMinimap(); };

function renderMinimap() {
  if (!mmVisible) return;
  const ctx = mmCtx;
  ctx.fillStyle = '#0a0c14'; ctx.fillRect(0, 0, MM_SIZE, MM_SIZE);
  
  // Compute bounds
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
  
  // Draw corridors first (under rooms)
  ctx.strokeStyle = '#3a4060';
  ctx.lineWidth = Math.max(2, CORRIDOR_D * scale);
  ctx.lineCap = 'butt';
  for (const r of S.rooms) {
    for (const [dgx, dgz] of [[1,0],[-1,0],[0,1],[0,-1]]) {
      const nr = roomAtGrid(r.gx + dgx, r.gz + dgz);
      if (nr && r.id < nr.id) { // draw once per pair
        ctx.beginPath();
        ctx.moveTo(wx(r.x), wz(r.z));
        ctx.lineTo(wx(nr.x), wz(nr.z));
        ctx.stroke();
      }
    }
  }
  
  // Draw rooms
  for (const r of S.rooms) {
    const rw = ROOM_W * scale, rd = ROOM_D * scale;
    ctx.fillStyle = r.color;
    ctx.fillRect(wx(r.x) - rw/2, wz(r.z) - rd/2, rw, rd);
    // Room name
    ctx.fillStyle = '#fff';
    ctx.font = `bold ${Math.max(8, Math.min(12, rw/4))}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(r.name, wx(r.x), wz(r.z) + 4);
  }
  
  // Draw cards
  for (const c of S.cards) {
    const r = roomOfCard(c);
    if (!r) continue;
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
  
  // Draw player
  ctx.fillStyle = '#00ff88';
  ctx.beginPath();
  ctx.arc(wx(cam.position.x), wz(cam.position.z), Math.max(3, 0.65*scale), 0, Math.PI*2);
  ctx.fill();
  // Direction indicator (camera forward is -sin(yaw), -cos(yaw))
  const dirLen = 2.5 * scale;
  ctx.strokeStyle = '#00ff88';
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

function buildWallZ(cx, z, hasDoor) {
  if (hasDoor) {
    const seg = (ROOM_W - CORRIDOR_D) / 2;
    for (const t of [-1, 1]) {
      box(seg, ROOM_H, 0.2, cx + t * (CORRIDOR_D/2 + seg/2), ROOM_H/2, z, 0x262b3d);
      box(0.08, 2.6, 0.26, cx + t * (CORRIDOR_D/2 - 0.04), 1.3, z, 0x454e70, false);
    }
    box(CORRIDOR_D, ROOM_H - 2.6, 0.2, cx, 2.6 + (ROOM_H - 2.6)/2, z, 0x262b3d);
    box(CORRIDOR_D, 0.08, 0.26, cx, 2.56, z, 0x454e70, false);
  } else {
    box(ROOM_W, ROOM_H, 0.2, cx, ROOM_H/2, z, 0x262b3d);
  }
}

function buildWallX(x, cz, hasDoor) {
  if (hasDoor) {
    const seg = (ROOM_D - CORRIDOR_D) / 2;
    for (const t of [-1, 1]) {
      box(0.2, ROOM_H, seg, x, ROOM_H/2, cz + t * (CORRIDOR_D/2 + seg/2), 0x262b3d);
      box(0.26, 2.6, 0.08, x, 1.3, cz + t * (CORRIDOR_D/2 - 0.04), 0x454e70, false);
    }
    box(0.2, ROOM_H - 2.6, CORRIDOR_D, x, 2.6 + (ROOM_H - 2.6)/2, cz, 0x262b3d);
    box(0.26, 0.08, CORRIDOR_D, x, 2.56, cz, 0x454e70, false);
  } else {
    box(0.2, ROOM_H, ROOM_D, x, ROOM_H/2, cz, 0x262b3d);
  }
}

function buildWorld() {
  clear(world); surfaces = [];
  
  // Floor, ceiling & walls for each room
  for (const r of S.rooms) {
    const cx = r.x, cz = r.z;
    box(ROOM_W, 0.2, ROOM_D, cx, -0.1, cz, 0x181c2a);
    box(ROOM_W, 0.2, ROOM_D, cx, ROOM_H + 0.1, cz, 0x121520, false);

    buildWallZ(cx, cz - ROOM_D/2, !!roomAtGrid(r.gx, r.gz - 1));
    buildWallZ(cx, cz + ROOM_D/2, !!roomAtGrid(r.gx, r.gz + 1));
    buildWallX(cx - ROOM_W/2, cz, !!roomAtGrid(r.gx - 1, r.gz));
    buildWallX(cx + ROOM_W/2, cz, !!roomAtGrid(r.gx + 1, r.gz));
    
    // Floor accent line
    box(ROOM_W - 1, 0.02, 0.12, cx, 0.01, cz, r.color, false);
    
    // Room light
    const L = new THREE.PointLight(0xfff0dd, 28, 20, 2);
    L.position.set(cx, ROOM_H - 0.5, cz);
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
    lb.position.set(cx, 3.35, cz - ROOM_D/2 + 0.11);
    world.add(lb);
  }
  
  // Build corridors between connected rooms
  for (const r of S.rooms) {
    for (const [dgx, dgz] of [[1,0],[0,1]]) { // only +X and +Z to avoid duplicates
      const nr = roomAtGrid(r.gx + dgx, r.gz + dgz);
      if (!nr) continue;
      
      const mx = (r.x + nr.x) / 2;
      const mz = (r.z + nr.z) / 2;
      
      if (dgx !== 0) { // East-West corridor
        box(EW_CORR_LEN, 0.2, CORRIDOR_D, mx, -0.1, mz, 0x181c2a);
        box(EW_CORR_LEN, 0.2, CORRIDOR_D, mx, ROOM_H + 0.1, mz, 0x121520, false);
        for (const t of [-1, 1]) {
          box(EW_CORR_LEN, ROOM_H, 0.2, mx, ROOM_H/2, mz + t * CORRIDOR_D/2, 0x262b3d);
        }
      } else { // North-South corridor
        box(CORRIDOR_D, 0.2, NS_CORR_LEN, mx, -0.1, mz, 0x181c2a);
        box(CORRIDOR_D, 0.2, NS_CORR_LEN, mx, ROOM_H + 0.1, mz, 0x121520, false);
        for (const t of [-1, 1]) {
          box(0.2, ROOM_H, NS_CORR_LEN, mx + t * CORRIDOR_D/2, ROOM_H/2, mz, 0x262b3d);
        }
      }
      
      // Corridor light
      const L = new THREE.PointLight(0xfff0dd, 18, 15, 2);
      L.position.set(mx, ROOM_H - 0.5, mz);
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

function inside(x, z) {
  const m = 0.35;
  // Check if point is inside any room or corridor (corridors overlap room doorways by m + 0.1)
  for (const r of S.rooms) {
    if (Math.abs(x - r.x) < ROOM_W/2 - m && Math.abs(z - r.z) < ROOM_D/2 - m) return true;
    for (const [dgx, dgz] of [[1,0],[0,1]]) {
      const nr = roomAtGrid(r.gx + dgx, r.gz + dgz);
      if (!nr) continue;
      const mx = (r.x + nr.x) / 2, mz = (r.z + nr.z) / 2;
      if (dgx !== 0) {
        if (Math.abs(x - mx) < EW_CORR_LEN/2 + m + 0.1 && Math.abs(z - mz) < CORRIDOR_D/2 - m) return true;
      } else {
        if (Math.abs(x - mx) < CORRIDOR_D/2 - m && Math.abs(z - mz) < NS_CORR_LEN/2 + m + 0.1) return true;
      }
    }
  }
  return false;
}

function flyTo(c) {
  const p = new THREE.Vector3().fromArray(c.p), n = new THREE.Vector3().fromArray(c.n);
  let to;
  if (n.y > 0.5) {
    const a = c.yaw || 0;
    to = p.clone().add(new THREE.Vector3(Math.sin(a) * 1.8, 1.9, Math.cos(a) * 1.8));
  } else {
    to = p.clone().addScaledVector(n, 2.6);
    to.y = Math.min(Math.max(p.y, 1.2), 2.4);
  }
  const d = p.clone().sub(to), ty = Math.atan2(-d.x, -d.z), tp = Math.atan2(d.y, Math.hypot(d.x, d.z));
  const dy = Math.atan2(Math.sin(ty - yaw), Math.cos(ty - yaw));
  fly = { t: 0, dur: Math.min(2.2, 0.7 + cam.position.distanceTo(to) / 30), from: cam.position.clone(), to, y0: yaw, y1: yaw + dy, p0: pitch, p1: tp };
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
  if (n.y < 0 || (n.y > 0 && h.point.y > 0.2)) return msg('Cards go on walls and floors');
  const p = h.point.clone().addScaledVector(n, 0.02);
  p.y = Math.max(0.02, Math.min(ROOM_H - 0.5, p.y));
  if (n.y === 0) p.y = Math.max(0.6, p.y);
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

/* =========== NEW ROOM AT CURSOR =========== */
async function newRoomAtCursor() {
  ray.setFromCamera(ctr, cam);
  const hit = ray.intersectObjects(surfaces, false)[0];
  if (!hit || hit.distance > 12) return msg('Aim at a wall or floor to place a new room');
  const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
  n.set(Math.round(n.x), Math.round(n.y), Math.round(n.z));
  if (n.y < -0.5) return msg('Aim at a wall or floor to place a new room');

  let bestRoom = null, bestDist = Infinity;
  for (const r of S.rooms) {
    const d = Math.hypot(hit.point.x - r.x, hit.point.z - r.z);
    if (d < bestDist) { bestDist = d; bestRoom = r; }
  }
  if (!bestRoom || Math.abs(hit.point.x - bestRoom.x) > ROOM_W/2 + 0.15 || Math.abs(hit.point.z - bestRoom.z) > ROOM_D/2 + 0.15) {
    return msg('Aim at a room wall or floor to place a new room');
  }

  let dgx = 0, dgz = 0;
  if (n.y === 0) {
    // Wall hit: place room outward behind the aimed wall
    dgx = -n.x; dgz = -n.z;
  } else {
    // Floor hit: pick direction from room center toward aimed point
    const dx = hit.point.x - bestRoom.x, dz = hit.point.z - bestRoom.z;
    if (Math.abs(dx) > Math.abs(dz)) dgx = dx > 0 ? 1 : -1;
    else dgz = dz > 0 ? 1 : -1;
  }
  if (!dgx && !dgz) return msg('Aim at a wall or floor to place a new room');

  const ngx = bestRoom.gx + dgx, ngz = bestRoom.gz + dgz;
  if (roomAtGrid(ngx, ngz)) return msg('Room already exists there');
  
  const name = await ask('Name the new room', 'Room ' + (S.rooms.length + 1));
  if (name == null) return;
  
  const newRoom = {
    id: uid(), name: name || 'Room', color: PAL[S.rooms.length % PAL.length],
    gx: ngx, gz: ngz, x: ngx * GRID_SIZE, z: ngz * GRID_SIZE
  };
  S.rooms.push(newRoom);
  buildWorld(); buildCards(); commit();
  msg('Room created at ' + (dgx === 1 ? 'East' : dgx === -1 ? 'West' : dgz === 1 ? 'South' : 'North'));
}

/* =========== RENAME ROOM =========== */
async function renameRoom() {
  // Find room player is in
  let currentRoom = null;
  for (const r of S.rooms) {
    if (Math.abs(cam.position.x - r.x) < ROOM_W/2 && Math.abs(cam.position.z - r.z) < ROOM_D/2) {
      currentRoom = r; break;
    }
  }
  if (!currentRoom) return msg('Stand in a room to rename it');
  const name = await ask('Rename room', currentRoom.name);
  if (name == null) return;
  currentRoom.name = name || currentRoom.name;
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
  else if (k === 'r') newRoomAtCursor();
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
    const free = !inside(p.x, p.z);
    if (free || inside(p.x + dx, p.z)) p.x += dx;
    if (free || inside(p.x, p.z + dz)) p.z += dz;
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
  // Ensure all rooms have valid, unique grid coords (migration for old/corrupted saves)
  let migrated = false;
  const used = new Set();
  for (const r of S.rooms) {
    if (Number.isInteger(r.gx) && Number.isInteger(r.gz)) {
      const key = `${r.gx},${r.gz}`;
      if (!used.has(key)) {
        used.add(key);
        const nx = r.gx * GRID_SIZE, nz = r.gz * GRID_SIZE;
        if (r.x !== nx || r.z !== nz) { r.x = nx; r.z = nz; migrated = true; }
        continue;
      }
    }
    r.gx = null; r.gz = null;
  }
  let nextGx = 0;
  for (const r of S.rooms) {
    if (r.gx === null || r.gz === null) {
      let gx = Number.isFinite(r.x) && r.x !== 0 ? Math.round(r.x / GRID_SIZE) : nextGx;
      let gz = Number.isFinite(r.z) && r.z !== 0 ? Math.round(r.z / GRID_SIZE) : 0;
      while (used.has(`${gx},${gz}`)) gx++;
      used.add(`${gx},${gz}`);
      r.gx = gx; r.gz = gz;
      r.x = gx * GRID_SIZE; r.z = gz * GRID_SIZE;
      nextGx = Math.max(nextGx, gx + 1);
      migrated = true;
    }
  }
  if (migrated) save();
  resize(); buildWorld(); buildCards(); buildArcs(); renderMinimap();
  renderer.setAnimationLoop(frame);
})();