/* Shared between browser (window.Shared) and Node server (require).
   Map layout, collision physics, ray queries, nav grid + A*. No rendering code here. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Shared = factory();
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const TAU = Math.PI * 2;
function angDiff(a, b) { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; }

const HALF = 60, STEP = 0.38;
let seed = 1337;
const srand = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

/* ================= MAP ================= */
const boxes = [], trees = [], buildings = [];
function B(cx, cz, sx, sz, top, mat, tile = 2, minY = 0, visual = true) {
  boxes.push({ minX: cx - sx / 2, maxX: cx + sx / 2, minZ: cz - sz / 2, maxZ: cz + sz / 2, minY, top, cx, cz, sx, sz, mat, tile, visual });
}
function wall(x1, z1, x2, z2, t, top, mat, gaps = [], tile = 2, minY = 0) {
  const alongX = Math.abs(z2 - z1) < 1e-6;
  const a = alongX ? Math.min(x1, x2) : Math.min(z1, z2), b = alongX ? Math.max(x1, x2) : Math.max(z1, z2);
  const fixed = alongX ? z1 : x1;
  const gs = gaps.slice().sort((p, q) => p[0] - q[0]); let cur = a; const segs = [];
  for (const g of gs) { if (g[0] > cur) segs.push([cur, g[0]]); cur = Math.max(cur, g[1]); }
  if (cur < b) segs.push([cur, b]);
  for (const [s, e] of segs) { const c = (s + e) / 2, l = e - s; if (alongX) B(c, fixed, l, t, top, mat, tile, minY); else B(fixed, c, t, l, top, mat, tile, minY); }
}
const gap = (c, w) => [c - w / 2, c + w / 2];
function building(cx, cz, w, d, o = {}) {
  buildings.push({ cx, cz, w, d, h: o.h || 3.6, t: 0.7, N: o.N || [], S: o.S || [], E: o.E || [], W: o.W || [] });
  const h = o.h || 3.6, t = 0.7, x0 = cx - w / 2, x1 = cx + w / 2, z0 = cz - d / 2, z1 = cz + d / 2, mat = o.mat || 'brick';
  wall(x0 - t / 2, z0, x1 + t / 2, z0, t, h, mat, o.N || []); wall(x0 - t / 2, z1, x1 + t / 2, z1, t, h, mat, o.S || []);
  wall(x0, z0, x0, z1, t, h, mat, o.W || []); wall(x1, z0, x1, z1, t, h, mat, o.E || []);
  B(cx, cz, w + t, d + t, h + 0.4, 'roof', 3, h);
  if (o.parapet) {
    const ph = h + 1.4, pm = h + 0.4, e = x1 + t / 2 - 0.15, wx = x0 - t / 2 + 0.15, n = z0 - t / 2 + 0.15, s = z1 + t / 2 - 0.15;
    wall(wx, n, e, n, 0.3, ph, 'conc', [], 2, pm); wall(wx, s, e, s, 0.3, ph, 'conc', [], 2, pm);
    wall(wx, n, wx, s, 0.3, ph, 'conc', [], 2, pm); wall(e, n, e, s, 0.3, ph, 'conc', o.parapet.E || [], 2, pm);
  }
}
const crate = (x, z, s = 1.2, base = 0) => B(x, z, s, s, base + s, 'crate', s, base);

(function buildMap() {
  // perimeter
  B(0, -HALF - 0.5, HALF * 2 + 2, 1, 6, 'conc', 4); B(0, HALF + 0.5, HALF * 2 + 2, 1, 6, 'conc', 4);
  B(-HALF - 0.5, 0, 1, HALF * 2, 6, 'conc', 4); B(HALF + 0.5, 0, 1, HALF * 2, 6, 'conc', 4);
  // main building
  building(0, 0, 24, 16, { h: 3.6, parapet: { E: [gap(4.5, 3.4)] },
    N: [gap(0, 4), gap(8, 3)], S: [gap(0, 4), gap(-9, 3)], W: [gap(0, 4)], E: [gap(-3, 3)] });
  wall(-4, -8, -4, -3, 0.4, 3.6, 'conc'); wall(4, 8, 4, 3, 0.4, 3.6, 'conc'); wall(-12, -5, -6, -5, 0.4, 3.6, 'conc', [gap(-9, 2)]);
  crate(-9, 3); crate(-9, 4.3); crate(-9.0, 3.65, 1.2, 1.2); crate(8, -4); crate(9.3, -4); crate(7, 5.5);
  // stairs up to roof (1m steps)
  B(12.35 + 0.9, 4.5, 1.8, 3.4, 3, 'conc', 2); B(12.35 + 2.7, 4.5, 1.8, 3.4, 2, 'conc', 2); B(12.35 + 4.5, 4.5, 1.8, 3.4, 1, 'conc', 2);
  // small buildings
  building(-34, 14, 12, 10, { h: 3.2, N: [gap(-34, 3)], S: [gap(-36, 4)], E: [gap(14, 4)], W: [] });
  building(34, -16, 12, 10, { h: 3.2, S: [gap(34, 3)], N: [gap(36, 4)], W: [gap(-16, 4)], E: [] });
  crate(-37, 11); crate(37, -19); crate(-31.5, 16.5); crate(31.5, -13.5);
  // containers
  [[-28, -30, 8, 2.6, 0], [-28, -26, 8, 2.6, 1], [28, 30, 8, 2.6, 2], [28, 34, 8, 2.6, 3], [-14, 32, 2.6, 8, 4], [16, -32, 2.6, 8, 0],
   [44, 6, 2.6, 8, 1], [-44, -8, 2.6, 8, 2], [-44, 30, 8, 2.6, 3], [44, -36, 8, 2.6, 4], [-20, -12, 2.6, 6, 1], [20, 12, 2.6, 6, 2]]
    .forEach(([x, z, sx, sz, c]) => B(x, z, sx, sz, 2.6, 'cont' + c, 2.6));
  // barriers
  [[-18, 14], [18, -14], [-12, -22], [12, 22], [0, 26], [0, -26], [-26, 0], [26, 0], [-8, 40], [8, -40]].forEach(([x, z]) => B(x, z, 5, 0.7, 1.0, 'jersey', 2));
  // crate clusters
  [[-8, -22], [8, 22], [22, -6], [-22, 6], [-40, -20], [40, 20], [-6, 12], [6, -12]].forEach(([x, z]) => { crate(x, z); crate(x + 1.3, z + 0.2); crate(x + 0.6, z + 0.1, 1.2, 1.2); });
  // spawn cover
  [[-16, 44], [16, 44], [-16, -44], [16, -44]].forEach(([x, z]) => B(x, z, 9, 0.6, 1.5, 'conc', 2));
  [[-30, 44], [30, 44], [-30, -44], [30, -44]].forEach(([x, z]) => { crate(x, z); crate(x + 1.3, z); });
  // oil drums (small solid props)
  [[-34, -28], [-34.8, -27.1], [-33.6, -26.8], [-42, 16], [-42.7, 17], [25.3, -5.5], [26, -6.4], [36, 22], [36.9, 22.8], [36.3, 23.8], [-6.5, -13], [-7.3, -12.4]]
    .forEach(([x, z], i) => B(x, z, 0.62, 0.62, 0.95, 'barrel' + (i % 4), 1));
  // parked cars
  B(-22, 22, 1.9, 4.4, 1.5, 'car0', 1); B(23, -22, 4.4, 1.9, 1.5, 'car1', 1); B(6, 38, 4.4, 1.9, 1.5, 'car2', 1);
  // rooftop AC units on the main building (walkable roof is at y=4.0)
  B(-8, -3.5, 1.4, 1.0, 4.9, 'ac', 1, 4.0); B(-3, 4.5, 1.4, 1.0, 4.9, 'ac', 1, 4.0); B(5, -4.5, 1.4, 1.0, 4.9, 'ac', 1, 4.0);
  // trees (deterministic)
  let n = 0, tries = 0;
  while (n < 42 && tries++ < 2000) {
    const x = (srand() - .5) * 112, z = (srand() - .5) * 84;
    let ok = true;
    for (const b of boxes) { if (x > b.minX - 3 && x < b.maxX + 3 && z > b.minZ - 3 && z < b.maxZ + 3) { ok = false; break; } }
    if (!ok) continue; n++;
    const sc = 0.8 + srand() * 0.7;
    trees.push({ x, z, sc, n });
    B(x, z, 0.5 * sc, 0.5 * sc, 3, null, 1, 0, false);
  }
})();

/* ================= QUERIES / PHYSICS ================= */
function rayBox(ox, oy, oz, dx, dy, dz, b, tmax) {
  let t0 = 0, t1 = tmax, a, c, t;
  if (Math.abs(dx) < 1e-9) { if (ox < b.minX || ox > b.maxX) return -1; } else { a = (b.minX - ox) / dx; c = (b.maxX - ox) / dx; if (a > c) { t = a; a = c; c = t; } if (a > t0) t0 = a; if (c < t1) t1 = c; if (t0 > t1) return -1; }
  if (Math.abs(dy) < 1e-9) { if (oy < b.minY || oy > b.top) return -1; } else { a = (b.minY - oy) / dy; c = (b.top - oy) / dy; if (a > c) { t = a; a = c; c = t; } if (a > t0) t0 = a; if (c < t1) t1 = c; if (t0 > t1) return -1; }
  if (Math.abs(dz) < 1e-9) { if (oz < b.minZ || oz > b.maxZ) return -1; } else { a = (b.minZ - oz) / dz; c = (b.maxZ - oz) / dz; if (a > c) { t = a; a = c; c = t; } if (a > t0) t0 = a; if (c < t1) t1 = c; if (t0 > t1) return -1; }
  return t0;
}
function rayWorld(o, d, tmax) {
  let best = tmax;
  for (let i = 0; i < boxes.length; i++) { const t = rayBox(o.x, o.y, o.z, d.x, d.y, d.z, boxes[i], best); if (t >= 0 && t < best) best = t; }
  if (d.y < -1e-6) { const t = -o.y / d.y; if (t > 0 && t < best) best = t; }
  return best;
}
function hasLOS(ax, ay, az, bx, by, bz) {
  const dx = bx - ax, dy = by - ay, dz = bz - az, len = Math.hypot(dx, dy, dz); if (len < 0.01) return true;
  const ix = dx / len, iy = dy / len, iz = dz / len;
  for (let i = 0; i < boxes.length; i++) { const t = rayBox(ax, ay, az, ix, iy, iz, boxes[i], len - 0.05); if (t >= 0) return false; }
  return true;
}
function resolve(e) {
  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i];
    if (e.y + STEP >= b.top || e.y + e.h <= b.minY) continue;
    if (e.x < b.minX - e.r || e.x > b.maxX + e.r || e.z < b.minZ - e.r || e.z > b.maxZ + e.r) continue;
    const cx = clamp(e.x, b.minX, b.maxX), cz = clamp(e.z, b.minZ, b.maxZ);
    const dx = e.x - cx, dz = e.z - cz, d2 = dx * dx + dz * dz;
    if (d2 >= e.r * e.r) continue;
    if (d2 > 1e-8) { const d = Math.sqrt(d2), p = (e.r - d) / d; e.x += dx * p; e.z += dz * p; }
    else { const l = e.x - b.minX, r = b.maxX - e.x, u = e.z - b.minZ, n = b.maxZ - e.z, m = Math.min(l, r, u, n);
      if (m === l) e.x = b.minX - e.r; else if (m === r) e.x = b.maxX + e.r; else if (m === u) e.z = b.minZ - e.r; else e.z = b.maxZ + e.r; }
  }
}
function groundAt(e) {
  let g = 0;
  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i];
    if (b.top > e.y + STEP || b.top <= g) continue;
    if (e.x > b.minX - 0.05 && e.x < b.maxX + 0.05 && e.z > b.minZ - 0.05 && e.z < b.maxZ + 0.05) g = b.top;
  }
  return g;
}
/* body poses: 0 standing, 1 crouching, 2 prone (lying flat, head toward the facing direction). e.crouch is true for both crouch and prone, e.prone only for prone. */
const POSE_H = [1.8, 1.2, 0.6];
const eyeH = e => e.prone ? 0.5 : e.crouch ? 1.12 : 1.65;          // eye height above the feet
const midH = e => e.prone ? 0.3 : e.crouch ? 0.8 : 1.25;           // where bots aim at (chest)
function raySphere(o, d, cx, cy, cz, rr, tmax) {
  const ox = o.x - cx, oy = o.y - cy, oz = o.z - cz, b = ox * d.x + oy * d.y + oz * d.z, c = ox * ox + oy * oy + oz * oz - rr * rr, disc = b * b - c;
  if (disc < 0) return -1; const t = -b - Math.sqrt(disc); return t > 0 && t < tmax ? t : -1;
}
function hitEnt(e, o, d, tmax) {
  if (e.prone) {                                                    // lying down: a head sphere in front and a row of body spheres behind it, along the facing direction
    const fx = -Math.sin(e.yaw), fz = -Math.cos(e.yaw), th = raySphere(o, d, e.x + fx * 0.78, e.y + 0.26, e.z + fz * 0.78, 0.2, tmax);
    let tb = -1; for (const k of [0.4, 0.05, -0.3, -0.65, -0.95]) { const t = raySphere(o, d, e.x + fx * k, e.y + 0.24, e.z + fz * k, 0.27, tmax); if (t > 0 && (tb < 0 || t < tb)) tb = t; }
    if (th < 0 && tb < 0) return null;
    if (th >= 0 && (tb < 0 || th <= tb + 0.4)) return { t: th, head: true };
    return { t: tb, head: false };
  }
  let th = -1;
  { const cx = e.x, cy = e.y + e.h - 0.2, cz = e.z, rr = 0.24; const ox = o.x - cx, oy = o.y - cy, oz = o.z - cz;
    const b = ox * d.x + oy * d.y + oz * d.z, c = ox * ox + oy * oy + oz * oz - rr * rr, disc = b * b - c;
    if (disc >= 0) { const t = -b - Math.sqrt(disc); if (t > 0 && t < tmax) th = t; } }
  let tb = -1;
  { const ox = o.x - e.x, oz = o.z - e.z, a = d.x * d.x + d.z * d.z;
    if (a > 1e-9) { const b = ox * d.x + oz * d.z, c = ox * ox + oz * oz - 0.42 * 0.42, disc = b * b - a * c;
      if (disc >= 0) { const sq = Math.sqrt(disc); for (const t of [(-b - sq) / a, (-b + sq) / a]) { if (t > 0 && t < tmax) { const y = o.y + d.y * t; if (y >= e.y && y <= e.y + e.h - 0.3) { tb = t; break; } } } } } }
  if (th < 0 && tb < 0) return null;
  if (th >= 0 && (tb < 0 || th <= tb + 0.4)) return { t: th, head: true };
  return { t: tb, head: false };
}
// list: entities with x,y,z,h,alive,team. Ignores shooter and teammates.
function worldShot(list, shooter, o, d, maxT) {
  let bt = rayWorld(o, d, maxT), best = null, head = false;
  for (const e of list) {
    if (e === shooter || !e.alive || e.team === shooter.team) continue;
    const h = hitEnt(e, o, d, bt);
    if (h && h.t < bt) { bt = h.t; best = e; head = h.head; }
  }
  return { t: bt, ent: best, head };
}

/* ================= NAV GRID + A* ================= */
const GN = 124, GO = 62;
const grid = new Uint8Array(GN * GN);
for (const b of boxes) {
  if (b.top < 0.7 || b.minY > 1.2) continue;
  const x0 = clamp(Math.floor(b.minX - 0.45 + GO), 0, GN - 1), x1 = clamp(Math.floor(b.maxX + 0.45 + GO), 0, GN - 1);
  const z0 = clamp(Math.floor(b.minZ - 0.45 + GO), 0, GN - 1), z1 = clamp(Math.floor(b.maxZ + 0.45 + GO), 0, GN - 1);
  for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) grid[z * GN + x] = 1;
}
const gS = new Float32Array(GN * GN), fS = new Float32Array(GN * GN), came = new Int32Array(GN * GN), seen = new Int32Array(GN * GN), closed = new Int32Array(GN * GN);
let stampC = 0; const heap = [];
function hpush(i) { heap.push(i); let k = heap.length - 1; while (k > 0) { const p = (k - 1) >> 1; if (fS[heap[p]] <= fS[heap[k]]) break; const t = heap[p]; heap[p] = heap[k]; heap[k] = t; k = p; } }
function hpop() { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let k = 0; for (;;) { let l = k * 2 + 1, r = l + 1, m = k; if (l < heap.length && fS[heap[l]] < fS[heap[m]]) m = l; if (r < heap.length && fS[heap[r]] < fS[heap[m]]) m = r; if (m === k) break; const t = heap[m]; heap[m] = heap[k]; heap[k] = t; k = m; } } return top; }
const cellOf = (x, z) => clamp(Math.floor(z + GO), 0, GN - 1) * GN + clamp(Math.floor(x + GO), 0, GN - 1);
function nearestFree(x, z) {
  const i = cellOf(x, z); if (!grid[i]) return i;
  const cx = i % GN, cz = (i / GN) | 0;
  for (let r = 1; r < 10; r++) {
    let best = -1, bd = 1e9;
    for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) { if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue; const nx = cx + dx, nz = cz + dz; if (nx < 0 || nz < 0 || nx >= GN || nz >= GN || grid[nz * GN + nx]) continue; const d = dx * dx + dz * dz; if (d < bd) { bd = d; best = nz * GN + nx; } }
    if (best >= 0) return best;
  }
  return -1;
}
function lineClear(ax, az, bx, bz) {
  const d = Math.hypot(bx - ax, bz - az), n = Math.ceil(d / 0.4);
  for (let i = 1; i < n; i++) { const t = i / n; if (grid[cellOf(ax + (bx - ax) * t, az + (bz - az) * t)]) return false; }
  return true;
}
const DX = [1, -1, 0, 0, 1, 1, -1, -1], DZ = [0, 0, 1, -1, 1, -1, 1, -1];
function findPath(sx, sz, gx, gz) {
  const s = nearestFree(sx, sz), g = nearestFree(gx, gz); if (s < 0 || g < 0) return [];
  stampC++; heap.length = 0;
  const gcx = g % GN, gcz = (g / GN) | 0;
  const hc = i => { const dx = Math.abs((i % GN) - gcx), dz = Math.abs(((i / GN) | 0) - gcz); return Math.max(dx, dz) + 0.4142 * Math.min(dx, dz); };
  gS[s] = 0; fS[s] = hc(s); seen[s] = stampC; came[s] = -1; hpush(s); let it = 0;
  while (heap.length && it++ < 15000) {
    const cur = hpop(); if (cur === g) break; if (closed[cur] === stampC) continue; closed[cur] = stampC;
    const cx = cur % GN, cz = (cur / GN) | 0;
    for (let k = 0; k < 8; k++) {
      const nx = cx + DX[k], nz = cz + DZ[k]; if (nx < 0 || nz < 0 || nx >= GN || nz >= GN) continue;
      const ni = nz * GN + nx; if (grid[ni]) continue;
      if (k >= 4 && (grid[cz * GN + nx] || grid[nz * GN + cx])) continue;
      const ng = gS[cur] + (k < 4 ? 1 : 1.4142);
      if (seen[ni] !== stampC || ng < gS[ni]) { seen[ni] = stampC; gS[ni] = ng; fS[ni] = ng + hc(ni); came[ni] = cur; hpush(ni); }
    }
  }
  if (seen[g] !== stampC) return [];
  const pts = []; let c = g; while (c !== -1 && c !== s) { pts.push({ x: (c % GN) - GO + 0.5, z: ((c / GN) | 0) - GO + 0.5 }); c = came[c]; }
  pts.reverse();
  const out = []; let cx = sx, cz = sz, i = 0;
  while (i < pts.length) { let j = pts.length - 1; while (j > i && !lineClear(cx, cz, pts[j].x, pts[j].z)) j--; out.push(pts[j]); cx = pts[j].x; cz = pts[j].z; i = j + 1; }
  return out;
}
/* grenade physics: a small bouncing ball that collides with the map boxes and the ground */
const GR = 0.12, GGRAV = 18;
function grenadeStep(g, dt) {
  const n = Math.max(1, Math.ceil(dt / (1 / 60))), h = dt / n;
  for (let s = 0; s < n; s++) {
    g.vy -= GGRAV * h;
    for (let ax = 0; ax < 3; ax++) {
      const k = 'xyz'[ax], vk = 'v' + k, old = g[k]; g[k] += g[vk] * h;
      let hit = false, ground = false;
      if (ax === 1 && g.y < GR) { g.y = GR; hit = ground = true; }
      else if (ax !== 1 && Math.abs(g[k]) > HALF - 0.3) { g[k] = old; hit = true; }
      else for (let i = 0; i < boxes.length; i++) {
        const b = boxes[i];
        if (g.x > b.minX - GR && g.x < b.maxX + GR && g.z > b.minZ - GR && g.z < b.maxZ + GR && g.y > b.minY - GR && g.y < b.top + GR) { g[k] = old; hit = true; break; }
      }
      if (!hit) continue;
      g[vk] = -g[vk] * (ground ? 0.38 : 0.45);
      if (ground && Math.abs(g.vy) < 1.3) g.vy = 0;
      if (ax === 1) { g.vx *= 0.72; g.vz *= 0.72; } else { const o = ax === 0 ? 'vz' : 'vx'; g[o] *= 0.85; }
    }
    if (g.y <= GR + 0.02) { const f = Math.exp(-3.5 * h); g.vx *= f; g.vz *= f; }
  }
}
/* peek / lean: sideways offset (metres) of the eye and of the body hit zone at full lean; the drawn body leans by BODY (shift) + TILT (radians) */
const LEAN_EYE = 1.0, LEAN_HIT = 0.7, LEAN_BODY = 0.45, LEAN_TILT = 0.28;
/* ================= WEAPONS (stats used by both the server and the client) =================
   dmg/head: body damage and headshot multiplier. rate: seconds between shots. spread/move/bloom/kick*: client-side accuracy + recoil.
   pellets/cone/falloff: shotgun. melee: range in metres. adsFov: zoom while aiming; scope: full-screen scope overlay. */
const WEAPONS = [
  { id: 'rifle',   name: 'ASSAULT RIFLE', dmg: 27,  head: 2.1, rate: 0.092, mag: 30, reload: 2.1, auto: true,  ammo: 'a556', spread: 0.0035, move: 0.02, bloom: 0.0028, bloomMax: 0.032, kick: 0.0085, kickX: 0.0035, adsFov: 52, adsMul: 0.45, speed: 1 },
  { id: 'ak47',    name: 'AK-47',         dmg: 36,  head: 2.0, rate: 0.115, mag: 30, reload: 2.4, auto: true,  ammo: 'a762', spread: 0.0045, move: 0.025, bloom: 0.0045, bloomMax: 0.045, kick: 0.013, kickX: 0.006, adsFov: 55, adsMul: 0.5, speed: 0.97 },
  { id: 'uzi',     name: 'UZI',           dmg: 17,  head: 1.8, rate: 0.062, mag: 32, reload: 1.7, auto: true,  ammo: 'a9', spread: 0.006, move: 0.02, bloom: 0.0025, bloomMax: 0.04, kick: 0.005, kickX: 0.004, adsFov: 62, adsMul: 0.6, speed: 1.12 },
  { id: 'shotgun', name: 'SHOTGUN',       dmg: 15,  head: 1.5, rate: 0.85,  mag: 6,  reload: 2.6, auto: false, ammo: 'a12', spread: 0.004, move: 0.02, bloom: 0, bloomMax: 0, kick: 0.05, kickX: 0.01, adsFov: 64, adsMul: 0.6, speed: 0.95, pellets: 8, cone: 0.05, falloff: [7, 26, 0.12] },
  { id: 'sniper',  name: 'SNIPER',        dmg: 105, head: 2.5, rate: 1.35,  mag: 5,  reload: 3.0, auto: false, ammo: 'a300', spread: 0.035, move: 0.06, bloom: 0, bloomMax: 0, kick: 0.03, kickX: 0.004, adsFov: 16, adsMul: 0.025, speed: 0.88, scope: true },
  { id: 'knife',   name: 'KNIFE',         dmg: 50,  head: 1,   rate: 0.4,   melee: true, range: 2.2, speed: 1.18 },
  { id: 'pan',     name: 'FRYING PAN',    dmg: 80,  head: 1,   rate: 0.85,  melee: true, range: 2.4, speed: 1.0 },
  { id: 'fists',   name: 'FISTS',         dmg: 20,  head: 1,   rate: 0.5,   melee: true, range: 1.9, speed: 1.15, hidden: true },     // Classic: what you have before you find a weapon (never in the lobby's weapon list)
];
/* Classic mode loot. AMMO: one kind per gun (n = how many rounds one box on the ground holds). ITEMS: max = how many you can carry, t = seconds it takes to use. */
const AMMO = { a556: { name: '5.56 AMMO', n: 30, col: 0x4b7a3a }, a762: { name: '7.62 AMMO', n: 30, col: 0x9a6a2a }, a9: { name: '9MM AMMO', n: 40, col: 0x2f5f9a }, a12: { name: '12 GAUGE SHELLS', n: 10, col: 0xa8352c }, a300: { name: '.300 MAGNUM', n: 10, col: 0x6a3f8a } };
const ITEMS = { med: { name: 'MEDKIT', max: 4, t: 6 }, band: { name: 'BANDAGE', max: 10, t: 3.5 }, nade: { name: 'FRAG GRENADE', max: 4 }, smoke: { name: 'SMOKE GRENADE', max: 3 }, vest: { name: 'VEST' }, helm: { name: 'HELMET' } };
/* smoke grenade: pops SMOKE_FUSE s after the throw, the cloud grows for SMOKE_GROW s, lasts SMOKE_TIME s and thins out over the last SMOKE_FADE s */
const SMOKE_R = 5.4, SMOKE_TIME = 28, SMOKE_FUSE = 1.8, SMOKE_GROW = 2.5, SMOKE_FADE = 4;
function smokeRadius(s, now) { const a = now - s.t0, left = s.end - now; if (a < 0 || left <= 0) return 0; return SMOKE_R * Math.min(1, a / SMOKE_GROW) * Math.min(1, left / SMOKE_FADE); }
/* true when the line a->b passes through a smoke cloud (the cloud is treated as a squashed ball, wider than it is tall) */
function smokeBlocks(list, now, ax, ay, az, bx, by, bz) {
  for (const s of list) {
    const r = smokeRadius(s, now) * 0.85; if (r < 0.8) continue;
    const dx = bx - ax, dy = (by - ay) * 1.4, dz = bz - az, l2 = dx * dx + dy * dy + dz * dz;
    const px = s.x - ax, py = (s.y + 1.6 - ay) * 1.4, pz = s.z - az;
    const t = l2 > 1e-9 ? clamp((px * dx + py * dy + pz * dz) / l2, 0, 1) : 0;
    const qx = px - dx * t, qy = py - dy * t, qz = pz - dz * t;
    if (qx * qx + qy * qy + qz * qz < r * r) return true;
  }
  return false;
}
function itemName(k) { const w = WEAPONS.find(q => q.id === k); return w ? w.name : AMMO[k] ? AMMO[k].name : ITEMS[k] ? ITEMS[k].name : k; }
/* grenade: thrown at NADE_SPEED m/s; the fuse starts when the player pulls the pin (G) and lasts NADE_TOTAL seconds in total */
const NADE_SPEED = 23, NADE_TOTAL = 5;   // 18 -> 23 m/s: ~1.5x the old throw distance (range ~ v^2)
const WIDX = {}; WEAPONS.forEach((w, i) => { WIDX[w.id] = i; });
const POIS = [[0, 14], [0, -14], [-17, 0], [17, 0], [-34, 24], [-34, 4], [34, -6], [34, -26], [26, 24], [-26, -24], [0, 0], [-20, -34], [20, 34], [-24, 30], [24, -30], [0, 32], [0, -32], [-45, 0], [45, 0], [-10, 20], [10, -20]];

return { HALF, STEP, boxes, trees, buildings, clamp, angDiff, TAU, rayBox, rayWorld, hasLOS, resolve, groundAt, hitEnt, worldShot, findPath, POIS, grenadeStep, LEAN_EYE, LEAN_HIT, LEAN_BODY, LEAN_TILT, POSE_H, eyeH, midH, WEAPONS, WIDX, NADE_SPEED, NADE_TOTAL,
  AMMO, ITEMS, itemName, SMOKE_R, SMOKE_TIME, SMOKE_FUSE, SMOKE_GROW, SMOKE_FADE, smokeRadius, smokeBlocks };
});
