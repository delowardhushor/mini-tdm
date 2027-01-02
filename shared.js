/* Shared between browser (window.Shared) and Node server (require).
   Map layout, collision physics, ray queries, nav grid + A*. No rendering code here. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./map-stmartin.js'), require('./shapes.js'));
  else root.Shared = factory(root.StMartin, root.Shapes);
})(typeof self !== 'undefined' ? self : this, function (StMartin, Shapes) {
'use strict';
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const TAU = Math.PI * 2;
function angDiff(a, b) { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; }

let HALF = 60, SPAWNZ = 52;                                           // size of the arena (metres from the middle to a wall) and the z of the team spawns: both set per map
const STEP = 0.38;
let seed = 1337;
const srand = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

/* ================= MAPS ================= */
/* Every map is built once (deterministically, so the browser and the server end up with the identical layout) and cached. setMap(id) swaps the
   cached data into the live arrays below (boxes, trees, buildings, POIS, nav grid, heightfield), so everything else in this file - and every
   script that destructured `boxes` - keeps working on whichever map is active. The server calls setMap for the room it is handling. */
const boxes = [], trees = [], buildings = [], POIS = [];
const MAP_INFO = {
  depot: { name: 'DEPOT', tag: 'Warehouse yard: 3-storey houses, container stacks, planks from roof to roof' },
  snow: { name: 'SNOW VALLEY', tag: 'Frozen lake, log cabins, watchtowers, pine forest and snowy hills', lake: [0, 0, 22, 15] },
  stmartin: { name: 'SAINT MARTIN', tag: 'Coral island: coconut palms, bazar, jetty and Chera Dip. 24 players, one squad left', br: true },
};
const MAP_IDS = Object.keys(MAP_INFO);
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
/* integer hash noise: same numbers in every JS engine (Math.sin based hashes can differ a little between browsers) */
function ih(x, y) { let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263)) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
function vnoise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = ih(ix, iy), b = ih(ix + 1, iy), c = ih(ix, iy + 1), d = ih(ix + 1, iy + 1);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}
function fbm2(x, y, o = 4) { let a = 1, s = 0, t = 0, f = 1; for (let i = 0; i < o; i++) { s += vnoise(x * f, y * f) * a; t += a; a *= 0.5; f *= 2; } return s / t; }

/* ---- terrain: a 1 m height grid over the arena (maps without hills have none). Heights are never below 0. ---- */
let hf = null, hfMax = 0;
function hfSample(h, x, z) {                                       // bilinear height from a height grid (null = flat); the grid carries its own size: h.N samples per side, h.O = offset
  if (!h) return 0;
  const HF_N = h.N; let u = x + h.O, v = z + h.O; const m = HF_N - 1.001;
  u = u < 0 ? 0 : u > m ? m : u; v = v < 0 ? 0 : v > m ? m : v;
  const iu = u | 0, iv = v | 0, fu = u - iu, fv = v - iv, i = iv * HF_N + iu;
  return (h[i] * (1 - fu) + h[i + 1] * fu) * (1 - fv) + (h[i + HF_N] * (1 - fu) + h[i + HF_N + 1] * fu) * fv;
}
const hAt = (x, z) => hfSample(hf, x, z);
let SEA = 0, SWIM = 0;                                               // sea level of the map (0 = no sea) and how high the feet of someone who swims are (the head stays above the water)
const SWIM_D = 1.4;
function rayTerrain(ox, oy, oz, dx, dy, dz, tmax) {
  if (!hf || (dy >= 0 && oy > hfMax) || oy < hAt(ox, oz)) return -1;
  let tp = 0, t0 = 0; if (dy < 0 && oy > hfMax + 12) { t0 = tp = (hfMax + 1 - oy) / dy; if (t0 > tmax) return -1; }      // from high up (plane, parachute): skip the empty air
  for (let t = t0 + 0.7; ; t += 0.7) {
    if (t > tmax) t = tmax;
    const x = ox + dx * t, y = oy + dy * t, z = oz + dz * t;
    if ((dy >= 0 && y > hfMax) || x < -HALF - 1 || x > HALF + 1 || z < -HALF - 1 || z > HALF + 1) return -1;
    if (y < hAt(x, z)) {
      let lo = tp, hi = t;
      for (let k = 0; k < 6; k++) { const m = (lo + hi) / 2; if (oy + dy * m < hAt(ox + dx * m, oz + dz * m)) hi = m; else lo = m; }
      return hi;
    }
    if (t >= tmax) return -1;
    tp = t;
  }
}

function B(cx, cz, sx, sz, top, mat, tile = 2, minY = 0, visual = true) {
  const b = { minX: cx - sx / 2, maxX: cx + sx / 2, minZ: cz - sz / 2, maxZ: cz + sz / 2, minY, top, cx, cz, sx, sz, mat, tile, visual, q: 0, sh: null, walk: false };      // sh: bullets hit this shape instead of the box · walk: only stops bodies, not bullets
  boxes.push(b); return b;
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
  if (o.hatch) {                                                    // holes in the roof: [x0, x1, z0, z1], one per half (left and right of the middle)
    const X0 = x0 - t / 2, X1 = x1 + t / 2, Z0 = z0 - t / 2, Z1 = z1 + t / 2, R = (a, b, c, e) => B((a + b) / 2, (c + e) / 2, b - a, e - c, h + 0.4, o.roof || 'roof', 3, h);
    for (const [a, b, H] of [[X0, cx, o.hatch.find(q => q[0] < cx)], [cx, X1, o.hatch.find(q => q[0] > cx)]]) { if (!H) { R(a, b, Z0, Z1); continue; } R(a, b, Z0, H[2]); R(a, b, H[3], Z1); R(a, H[0], H[2], H[3]); R(H[1], b, H[2], H[3]); }
  } else B(cx, cz, w + t, d + t, h + 0.4, o.roof || 'roof', 3, h);
  if (o.parapet) {
    const ph = h + 1.4, pm = h + 0.4, e = x1 + t / 2 - 0.15, wx = x0 - t / 2 + 0.15, n = z0 - t / 2 + 0.15, s = z1 + t / 2 - 0.15;
    wall(wx, n, e, n, 0.3, ph, 'conc', [], 2, pm); wall(wx, s, e, s, 0.3, ph, 'conc', [], 2, pm);
    wall(wx, n, wx, s, 0.3, ph, 'conc', o.parapet.W || [], 2, pm); wall(e, n, e, s, 0.3, ph, 'conc', o.parapet.E || [], 2, pm);
  }
}
const crate = (x, z, s = 1.2, base = 0) => B(x, z, s, s, base + s, 'crate', s, base);

/* a house with several floors: walls with real window openings (sill + lintel), slabs, and switch-back stairs (10 steps of 0.32 m per flight: you walk up, no jumping)
   inside along one wall. Every flight has a hole in the slab above it. The roof is walkable (low parapet). Everything is given relative to the centre of the building
   (doors: { N|S|E|W: [centres along that wall] } on the ground floor, crates: [x, z, floor]); rot = -1 builds it turned by 180 degrees. */
function tall(cx, cz, w, d, o, rot = 1) {
  const F = o.floors || 2, fh = 3.2, t = 0.7, mat = o.mat || 'log', slab = o.slab || 'wood', doors = o.doors || {}, x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2;
  const X = lx => cx + rot * lx, Z = lz => cz + rot * lz;
  const lB = (lx, lz, sx, sz, top, m, tile, minY) => B(X(lx), Z(lz), sx, sz, top, m, tile, minY);
  const lWall = (a1, b1, a2, b2, th, top, m, gaps, tile, minY) => {
    const alongX = Math.abs(b2 - b1) < 1e-6, wg = gaps.map(([p, q]) => { const P = alongX ? X(p) : Z(p), Q = alongX ? X(q) : Z(q); return [Math.min(P, Q), Math.max(P, Q)]; });
    wall(X(a1), Z(b1), X(a2), Z(b2), th, top, m, wg, tile, minY);
  };
  const wins = (a, b, ds) => { const r = []; for (let c = a + 2.2; c <= b - 2.2; c += 4.0) if (!ds.some(q => Math.abs(q - c) < 2.6)) r.push(c); return r; };
  const ops = [], op = (alongX, fixed, c, ow, y0, y1) => ops.push({ alongX, x: alongX ? X(c) : X(fixed), z: alongX ? Z(fixed) : Z(c), w: ow, y0, y1 });   // window / door openings (for the frames drawn by visuals.js)
  const rails = [];                                                   // railings to draw: { x1, z1, y1, x2, z2, y2 } = both ends of the handrail (world), see visuals.js
  const bld = { kind: 'tall', cx, cz, w, d, F, fh, t, ops, rails, rot }; buildings.push(bld);      // (bld.entry / route / roofHole are filled in below: they are only for the bots)
  const land = w >= 12 ? 1.9 : 1.0;                                // free floor in front of the bottom step (so you can walk up to the stairs), also the landing at the top of the 2nd flight
  const xi0 = x0 + t / 2, xi1 = x1 - t / 2, zi0 = z0 + t / 2, zi1 = z1 - t / 2, L = Math.min(w - t - land - 1.2, 6.4), n = 10, rise = fh / n, run = L / n, xa = xi0 + land, xb = xa + L;
  for (let f = 0; f < F; f++) {
    const base = f * fh, top = base + fh;
    for (const [side, ax1, az1, ax2, az2, a, b] of [['N', x0 - t / 2, z0, x1 + t / 2, z0, x0, x1], ['S', x0 - t / 2, z1, x1 + t / 2, z1, x0, x1], ['W', x0, z0, x0, z1, z0, z1], ['E', x1, z0, x1, z1, z0, z1]]) {
      const alongX = side === 'N' || side === 'S', fixed = alongX ? az1 : ax1, ds = f === 0 ? (doors[side] || []) : [], ws = wins(a, b, doors[side] || []).filter(c => side === 'N' ? c - 0.9 > xb + 0.3 : side === 'W' || side === 'E' ? c - 0.9 > z0 + 4.4 + 0.5 : true);
      lWall(ax1, az1, ax2, az2, t, top, mat, ds.map(c => gap(c, 3)).concat(ws.map(c => gap(c, 1.8))), 2, base);
      const piece = (c, len, yt, yb) => alongX ? lB(c, fixed, len, t, yt, mat, 2, yb) : lB(fixed, c, t, len, yt, mat, 2, yb);
      for (const c of ws) { piece(c, 1.8, base + 0.95, base); piece(c, 1.8, top, base + 2.3); }    // window: sill below, lintel above
      for (const c of ds) piece(c, 3, top, base + 2.4);                                            // door lintel
      for (const c of ws) op(alongX, fixed, c, 1.8, base + 0.95, base + 2.3); for (const c of ds) op(alongX, fixed, c, 3, base, base + 2.4);
    }
  }
  const hd = 3 * run - 0.5;                                         // the slab above a flight ends here: low enough that your head clears it (the underside is 2.9 m up) while you are still under it, going up and going down
  const lane = k => (k % 2 === 0 ? [z0 + 0.4, z0 + 2.4] : [z0 + 2.4, z0 + 4.4]);
  const rect = (ax, bx, az, bz, top, minY, m) => { if (bx - ax > 0.01 && bz - az > 0.01) lB((ax + bx) / 2, (az + bz) / 2, bx - ax, bz - az, top, m, 1.6, minY); };
  for (let k = 1; k <= F; k++) {                                   // slab at level k*fh with the hole above flight k-1
    const k0 = k - 1, dir = k0 % 2 === 0 ? 1 : -1, [lz0, lz1] = lane(k0), hx0 = dir > 0 ? xa + hd : xa, hx1 = dir > 0 ? xb : xb - hd, lvl = k * fh;
    const roof = k === F, m = roof ? (o.roof || 'snowroof') : slab, ax0 = roof ? x0 - t / 2 : xi0, ax1 = roof ? x1 + t / 2 : xi1, az0 = roof ? z0 - t / 2 : zi0, az1 = roof ? z1 + t / 2 : zi1;
    rect(ax0, hx0, az0, az1, lvl, lvl - 0.3, m); rect(hx1, ax1, az0, az1, lvl, lvl - 0.3, m); rect(hx0, hx1, az0, lz0, lvl, lvl - 0.3, m); rect(hx0, hx1, lz1, az1, lvl, lvl - 0.3, m);
  }
  {                                                               // where the bots walk: the foot of the stairs, then up every flight, off the last one onto the roof (world coordinates; y = floor level there)
    const zc = k => (lane(k)[0] + lane(k)[1]) / 2, route = [];
    for (let k = 0; k < F; k++) {
      const dir = k % 2 === 0 ? 1 : -1, xs = dir > 0 ? xa : xb, xe = dir > 0 ? xb : xa;
      route.push({ x: X(xs + dir * 0.15), z: Z(zc(k)), y: k * fh }, { x: X(xe - dir * 0.25), z: Z(zc(k)), y: (k + 1) * fh });
      if (k < F - 1) route.push({ x: X(xe + dir * 0.7), z: Z(zc(k)), y: (k + 1) * fh }, { x: X(xe + dir * 0.7), z: Z(zc(k + 1)), y: (k + 1) * fh });          // walk past the end of the flight, turn into the next lane, back onto the next flight
    }
    const kl = F - 1, dl = kl % 2 === 0 ? 1 : -1, xl = dl > 0 ? xb : xa, [lz0l, lz1l] = lane(kl);
    route.push({ x: X(xl + dl * 0.9), z: Z(zc(kl)), y: F * fh }, { x: X(xl + dl * 0.9), z: Z(0), y: F * fh });          // off the stairs, then to the middle of the roof (away from the stair well)
    bld.route = route; bld.entry = { x: X(xa - land / 2), z: Z(z0 + 1.4) };
    bld.doorIn = []; for (const [side, c] of Object.entries(doors).flatMap(([sd, l]) => l.map(c => [sd, c]))) bld.doorIn.push(side === 'N' ? { x: X(c), z: Z(z0 + 1.7) } : side === 'S' ? { x: X(c), z: Z(z1 - 1.7) } : side === 'W' ? { x: X(x0 + 1.7), z: Z(c) } : { x: X(x1 - 1.7), z: Z(c) });    // just inside every ground-floor door
    const hx0l = dl > 0 ? xa + hd : xa, hx1l = dl > 0 ? xb : xb - hd, qa = X(hx0l - 0.6), qb = X(hx1l + 0.6), qc = Z(lz0l - 0.6), qd = Z(lz1l + 0.6);
    bld.roofHole = { minX: Math.min(qa, qb), maxX: Math.max(qa, qb), minZ: Math.min(qc, qd), maxZ: Math.max(qc, qd) };     // the stair well in the roof (+ a margin)
  }
  for (let k = 0; k < F; k++) {                                    // stairs
    const dir = k % 2 === 0 ? 1 : -1, [lz0, lz1] = lane(k), base = k * fh;
    for (let i = 1; i <= n; i++) { const sx0 = dir > 0 ? xa + (i - 1) * run : xb - i * run; lB(sx0 + run / 2, (lz0 + lz1) / 2, run, lz1 - lz0, base + i * rise, slab, 2, base); }
  }
  /* railings: a 1 m guard along every open side of a flight (not on the wall side) and around the stair well in the floor above, so you can't walk or fall off the stairs.
     They are solid for movement (b.rail: you can't vault them) and a thin wooden panel to look at. */
  const RH = 1.0, RT = 0.1;
  const rail = (ax, bx, az, bz, top, minY) => { if (bx - ax < 0.01 || bz - az < 0.01) return; B(X((ax + bx) / 2), Z((az + bz) / 2), bx - ax, bz - az, top, null, 1, minY, false); boxes[boxes.length - 1].rail = true; };
  const drawRail = (xa1, za1, ya, xb1, zb1, yb) => rails.push({ x1: X(xa1), z1: Z(za1), y1: ya, x2: X(xb1), z2: Z(zb1), y2: yb });
  for (let k = 0; k < F; k++) {
    const dir = k % 2 === 0 ? 1 : -1, [lz0, lz1] = lane(k), base = k * fh, wallN = lz0 - zi0 < 0.2;
    for (let i = 2; i <= n; i++) {                                 // along the flight (the first step is the way on, from the 2nd on the drop gets real)
      const sx0 = dir > 0 ? xa + (i - 1) * run : xb - i * run, st = base + i * rise, mn = base + (i - 1) * rise;
      if (!wallN) rail(sx0, sx0 + run, lz0, lz0 + RT, st + RH, mn);
      rail(sx0, sx0 + run, lz1 - RT, lz1, st + RH, mn);
    }
    const hy = x => base + rise + (dir > 0 ? x - xa : xb - x) / run * rise + RH, xs = dir > 0 ? xa + run : xb - run, xe = dir > 0 ? xb : xa;       // handrail: parallel to the nosings of the steps
    if (!wallN) drawRail(xs, lz0 + RT / 2, hy(xs), xe, lz0 + RT / 2, hy(xe));
    drawRail(xs, lz1 - RT / 2, hy(xs), xe, lz1 - RT / 2, hy(xe));
    /* the stair well in the slab above this flight: a guard on the end where you could walk into it (the other end is where you step off) and on the long sides that don't
       have a wall or the next flight next to them */
    const lvl = (k + 1) * fh, hx0 = dir > 0 ? xa + hd : xa, hx1 = dir > 0 ? xb : xb - hd, last = k + 1 >= F;
    const hz = lvl + RH;
    if (dir > 0) { rail(hx0 - RT, hx0, lz0, lz1, hz, lvl); drawRail(hx0 - RT / 2, lz0, hz, hx0 - RT / 2, lz1 + RT / 2, hz); } else { rail(hx1, hx1 + RT, lz0, lz1, hz, lvl); drawRail(hx1 + RT / 2, lz0, hz, hx1 + RT / 2, lz1 + RT / 2, hz); }
    if (dir > 0 && last) { rail(hx0, hx1, lz1, lz1 + RT, hz, lvl); drawRail(hx0, lz1 + RT / 2, hz, hx1, lz1 + RT / 2, hz); }
    if (dir < 0) { rail(hx0, hx1, lz1, lz1 + RT, hz, lvl); drawRail(hx0, lz1 + RT / 2, hz, hx1, lz1 + RT / 2, hz); if (last) { rail(hx0, hx1, lz0 - RT, lz0, hz, lvl); drawRail(hx0, lz0 - RT / 2, hz, hx1, lz0 - RT / 2, hz); } }
  }
  if (o.parapet !== false) { const ph = F * fh + 1.0, pm = F * fh, e = x1 + t / 2 - 0.15, wx = x0 - t / 2 + 0.15, nn = z0 - t / 2 + 0.15, s = z1 + t / 2 - 0.15;
    lWall(wx, nn, e, nn, 0.3, ph, mat, [], 2, pm); lWall(wx, s, e, s, 0.3, ph, mat, [], 2, pm); lWall(wx, nn, wx, s, 0.3, ph, mat, [], 2, pm); lWall(e, nn, e, s, 0.3, ph, mat, [], 2, pm); }
  for (const [x, z, fl] of o.crates || []) { const b0 = fl * fh; lB(x, z, 1.2, 1.2, b0 + 1.2, 'crate', 1.2, b0); }
}

/* ---- DEPOT: a flat, crowded warehouse yard ----
   Point-symmetric like Snow Valley: everything is given once, for s = 1, and stands there a second time turned by 180 degrees, (x,z) -> (-x,-z).
   Ways up: a crate next to a container (jump: 1.2 m), a crate on top of it to the second one (5.2 m), the stairs of the hall, a plank from the hall's roof to the long container and one
   from there into a window on the first floor of the 3-storey house. Everything that can be climbed is climbed in steps of 2 m at most (findMantle in client.js). ---- */
function buildDepot() {
  const two = f => { f(1); f(-1); };
  const cr = (x, z, base = 0, size = 1.2) => two(s => crate(s * x, s * z, size, base));
  const cont = (x, z, ax, c, len = 8, base = 0) => two(s => B(s * x, s * z, ax ? len : 2.6, ax ? 2.6 : len, base + 2.6, 'cont' + (s > 0 ? c : (c + 2) % 5), 2.6, base));      // ax: its long side runs along x
  /* an open container you can walk through (or into: ends = [the end on the negative side is open, the other one]): thin walls and a roof. The roof carries the picture of the whole thing (real.js) */
  const hollow = (x, z, ax, c, ends = [1, 1], len = 8) => two(s => {
    const X = s * x, Z = s * z, k = s > 0 ? c : (c + 2) % 5, t = 0.1, h = 2.48, e = s > 0 ? ends : [ends[1], ends[0]], b = (u, v, su, sv, top, m, y) => ax ? B(X + u, Z + v, su, sv, top, m + k, 2.6, y) : B(X + v, Z + u, sv, su, top, m + k, 2.6, y);
    for (const q of [-1, 1]) { b(0, q * (1.3 - t / 2), len, t, h, 'cside', 0); if (!e[q > 0 ? 1 : 0]) b(q * (len / 2 - t / 2), 0, t, 2.6 - 2 * t, h, 'cside', 0); }
    const r = b(0, 0, len, 2.6, 2.6, 'copen', h); r.open = { ax, len, ends: e }; r.pad = true;
  });
  const jersey = (x, z, ax = true, n = 2) => two(s => B(s * x, s * z, ax ? n * 1.67 : 0.7, ax ? 0.7 : n * 1.67, 1.0, 'jersey', 2));                          // n = blocks of 1.67 m
  const low = (x, z, sx, sz, h = 1.15) => two(s => B(s * x, s * z, sx, sz, h, 'conc', 2));
  const culvert = (x, z, ax, len = 4) => two(s => {                    // a square concrete pipe: crouch and you fit in
    for (const q of [-1, 1]) B(s * x + (ax ? 0 : q * 0.8), s * z + (ax ? q * 0.8 : 0), ax ? len : 0.2, ax ? 0.2 : len, 1.4, 'conc', 2); B(s * x, s * z, ax ? len : 1.8, ax ? 1.8 : len, 1.6, 'conc', 2, 1.4).pad = true;
  });
  const booth = (x, z) => two(s => {                                   // a guard's booth, 3 x 3 m: a door towards the middle of the map, a window on the three other sides
    const X = s * x, Z = s * z, t = 0.2, r = 1.4, H = 2.4; wall(X - r, Z - s * r, X + r, Z - s * r, t, H, 'conc', [gap(X, 2)]);
    const win = (ax, u, v) => { const w = (m, y0, y1, l, o = 0) => ax ? B(u + o, v, l, t, y1, m, 2, y0) : B(u, v + o, t, l, y1, m, 2, y0); w('conc', 0, 1.0, 2 * r); w('conc', 2.0, H, 2 * r); for (const q of [-1, 1]) w('conc', 1.0, 2.0, 0.6, q * (r - 0.3)); };
    win(true, X, Z + s * r); win(false, X - r, Z); win(false, X + r, Z); B(X, Z, 3.4, 3.4, H + 0.15, 'conc', 2, H).pad = true;
  });
  const plank = (x0, x1, z0, z1, top) => two(s => B(s * (x0 + x1) / 2, s * (z0 + z1) / 2, x1 - x0, z1 - z0, top, 'plank', 2, top - 0.12));

  // the wall around it
  B(0, -HALF - 0.5, HALF * 2 + 2, 1, 6, 'conc', 4); B(0, HALF + 0.5, HALF * 2 + 2, 1, 6, 'conc', 4);
  B(-HALF - 0.5, 0, 1, HALF * 2, 6, 'conc', 4); B(HALF + 0.5, 0, 1, HALF * 2, 6, 'conc', 4);

  // the hall in the middle: stairs up to the roof on two sides, a hatch over a stack of crates in either half
  building(0, 0, 24, 16, { h: 3.6, parapet: { E: [gap(4.5, 3.4), gap(-6.9, 1.6)], W: [gap(-4.5, 3.4), gap(6.9, 1.6)] }, hatch: [[-9.95, -8.05, 2.1, 5.4], [8.05, 9.95, -5.4, -2.1]],
    N: [gap(0, 4), gap(8, 3)], S: [gap(0, 4), gap(-8, 3)], W: [gap(2.5, 3)], E: [gap(-2.5, 3)] });
  two(s => {
    wall(s * -4, s * -8, s * -4, s * -3, 0.4, 3.6, 'conc'); wall(s * -12, s * -5, s * -6, s * -5, 0.4, 3.6, 'conc', [gap(s * -8.5, 2.2)]);
    for (let i = 1; i <= 11; i++) B(s * (17.85 - (i - 0.5) * 0.5), s * 4.5, 0.5, 3.4, i * 4 / 11, 'conc', 2);           // stairs you can walk up
    B(s * -4, s * 5.4, 1.4, 1.0, 4.9, 'ac', 1, 4.0); B(s * 6.5, s * -2, 1.0, 1.4, 4.9, 'ac', 1, 4.0);
  });
  cr(-9, 2.95, 0, 1.3); cr(-9, 4.3, 0, 1.3); cr(-9, 4.3, 1.3, 1.3); cr(1.5, 5.8); cr(4.2, 2.6); cr(1.2, 2.2, 4.0);

  // the houses at the sides: 3 storeys on the left of either team, 2 on the right
  const office = { floors: 3, mat: 'brick', slab: 'conc', roof: 'roof', doors: { S: [0], N: [4.5], W: [2.5] }, crates: [[-5.2, 4.2, 0], [5.3, 4.3, 0], [-5.4, 0.6, 1], [1.5, 4.3, 1], [5.3, 4.2, 2], [-5.4, 3.4, 2]] };
  tall(-35, 14, 14, 11, office, 1); tall(35, -14, 14, 11, office, -1);
  const store = { floors: 2, mat: 'brick', slab: 'conc', roof: 'roof', doors: { S: [0], W: [2], E: [2] }, crates: [[-4.4, 3.6, 0], [4.5, 3.8, 1], [-4.5, 1.2, 1]] };
  tall(35, 17, 12, 10, store, 1); tall(-35, -17, 12, 10, store, -1);

  // the way over the yard: hall roof - plank - crate - long container - plank - window of the 3-storey house
  cont(-21.5, 10.5, false, 1, 12); cr(-21.5, 17.15); cr(-19.55, 12); cr(-20.95, 6.9, 2.6);
  plank(-20.7, -12.3, 6.2, 7.6, 3.92); two(s => B(s * -22.2, s * 14.7, 1.0, 1.2, 3.08, 'crate', 1.2, 2.6)); plank(-27.7, -21.8, 14.1, 15.3, 3.2);

  // on the left: a gate (one container on top of two)
  cont(-25, 28, true, 0); cont(-37, 28, true, 3); cont(-31, 28, true, 2, 8, 2.6); cr(-20.35, 28.2); cr(-26.35, 28, 2.6); cr(-41.65, 28.3); cr(-35.65, 28, 2.6);
  // on the right: a stack of two, and one next to the booth
  cont(27, 29, true, 2); cont(28, 29, true, 0, 6, 2.6); cr(22.35, 29.2); cr(24.3, 29, 2.6); cont(-19.5, -20.5, false, 1); cr(-21.45, -19);
  // south of the hall, on both sides of the road
  cont(-13, 29, false, 4); cr(-11.05, 27.5); hollow(9.5, 29, true, 2); cr(9, 30.95);
  // in front of the spawns: a row that keeps the roofs from looking in
  cont(-13.5, 37.5, true, 3); cont(13.5, 37.5, true, 1); cont(-26.5, 37.5, true, 0); cont(26.5, 37.5, true, 4); cont(0, 35, true, 4, 6);
  cr(-13.5, 39.45); cr(15, 39.45); cr(-26.5, 35.55); cr(26.5, 35.55); cr(3.65, 34.8); low(-37, 38, 3, 0.6, 1.5); low(37, 38, 3, 0.6, 1.5);

  // small places to hide: concrete blocks, pipes, corners, booths, drums, cars, rocks (not 'rock1': its scan is not among the files of this map)
  jersey(-2.6, 25.5); jersey(5, 20.5, false); jersey(-7.5, 17.5); jersey(3.5, 13.2); jersey(20.5, 12.5); jersey(-27.2, 1.6, false); jersey(-17, 1.4, false, 1); jersey(-41, 2.6); jersey(-34, 23.6); jersey(-47, 21, false); jersey(35.5, 26.2); jersey(47, 17, false); jersey(24.5, 21, false); jersey(-46, 34);
  culvert(-13.8, 21.5, true); culvert(9.5, 23.6, false); culvert(-44.6, 8, false); culvert(47.4, 2.4, true);
  for (const [x, z, a, b] of [[-1.8, 30, 1, 1], [17.8, 27, -1, 1], [-47, 27.5, 1, -1], [47, 29, -1, -1], [-32, 4.2, 1, -1]]) { low(x, z, 2.2, 0.4); low(x + a * 0.9, z + b * 0.9, 0.4, 1.4); }          // a corner of low wall
  booth(13.5, 20.5); booth(-47, 15.5);
  for (const [x, z] of [[-6, 11.8], [8.3, 17.4], [24.5, 5.5], [-39.5, -3.4], [43.5, 24.5], [-20.5, 24.5]]) { cr(x, z); cr(x + 1.3, z + 0.2); }
  cr(-5.4, 11.9, 1.2); cr(44.1, 24.6, 1.2); cr(25.1, 5.6, 1.2);
  [[-30, 32.4], [22.3, 26.6], [23.1, 26.2], [14.2, 8.3], [14.9, 8.9], [-43.3, 18.6], [-16.2, 28.4], [33.4, 31.6], [-43.6, -0.6], [-42.8, -1.2], [-24.4, -2.6], [45.6, 33.4]]
    .forEach(([x, z], i) => two(s => B(s * x, s * z, 0.62, 0.62, 0.95, 'barrel' + (i + (s < 0 ? 1 : 0)) % 4, 1)));
  two(s => { B(s * -24.6, s * 22.2, 4.4, 1.9, 1.5, s > 0 ? 'car0' : 'car1', 1); B(s * 18, s * 33, 4.4, 1.9, 1.5, 'car2', 1); B(s * 49.6, s * 11.5, 1.9, 4.4, 1.5, s > 0 ? 'car1' : 'car0', 1); });
  [[-49.2, 32, 2.4, 2.2, 1.7, 0], [48.6, 38, 2.6, 2.4, 1.8, 3], [-49.6, 9.5, 2.0, 2.2, 1.5, 2], [49.4, 22.5, 2.2, 2.0, 1.6, 3], [-38.5, 34, 2.2, 2.0, 1.5, 0]].forEach(([x, z, sx, sz, h, v]) => two(s => B(s * x, s * z, sx, sz, h, 'rock' + v, 3)));

  // where the bots like to go (in the middle of a square of the grid)
  for (const [x, z] of [[1.5, 15.5], [-17.5, 4.5], [-29.5, 25.5], [-31.5, 31.5], [-45.5, 12.5], [-24.5, 3.5], [32.5, 24.5], [34.5, 34.5], [23.5, 17.5], [44.5, 20.5], [2.5, 31.5], [-19.5, 34.5], [20.5, 35.5], [-47.5, 0.5], [-42.5, 37.5], [11.5, 11.5], [-8.5, 26.5], [-35.5, 17.5], [35.5, 19.5]]) two(s => POIS.push([s * x, s * z])); POIS.push([0, 0]);

  // trees (deterministic, also in pairs): two pairs in the middle, the others along the edges. None on the two roads that cross in the middle: there they hid the fight around the hall
  let n = 0, mid = 0;
  for (let tries = 0; n < 12 && tries < 6000; tries++) {
    const x = (srand() - .5) * (HALF * 2 - 6), z = (srand() - .5) * (HALF * 2 - 30), inner = Math.abs(x) < 40 && Math.abs(z) < 27;
    if ((inner && mid > 1) || Math.abs(x) < 11 || Math.abs(z) < 7.5 || POIS.some(q => Math.hypot(q[0] - x, q[1] - z) < 2.5) || trees.some(t => Math.hypot(t.x - x, t.z - z) < 9)) continue;
    if (boxes.some(b => { const m = b.top > 3 ? 3.2 : 2; return x > b.minX - m && x < b.maxX + m && z > b.minZ - m && z < b.maxZ + m; })) continue;
    const sc = 0.8 + srand() * 0.7; if (inner) mid++;
    for (const s of [1, -1]) { n++; trees.push({ x: s * x, z: s * z, y: 0, sc, n }); B(s * x, s * z, 0.5 * sc, 0.5 * sc, 3, null, 1, 0, false); }
  }
}

/* ---- SNOW VALLEY: a big walled-in valley (180 x 180 m) with real hills, a frozen lake, cabins, 2-3 storey buildings with stairs and windows, lookout towers.
   The layout is point-symmetric (x,z) -> (-x,-z), so both teams get the same map. Flat zones (spawns, lake, buildings) are exactly at height 0, the hills and dunes between them rise up to ~6 m. ---- */
const SNOW_HALF = 90;
const SNOW = (function () {
  const HL = SNOW_HALF;
  const mirror = l => l.concat(l.map(a => [-a[0], -a[1]].concat(a.slice(2))));
  const mirrorZ = l => l.concat(l.map(a => [a[0], -a[1], -a[2]].concat(a.slice(3))));
  const hills = mirror([[-55, -8, 19, 5.2], [-2, -48, 11, 4.0], [-72, 40, 12, 3.8], [22, -22, 8, 2.2], [-38, 0, 9, 1.8]]);            // [x, z, radius, height]
  const flats = mirrorZ([['e', 0, 0, 22, 15, 10], ['r', 0, HL - 8, 34, 10, 8], ['r', -40, 24, 12, 9, 8], ['r', 32, 50, 15, 8, 8], ['r', -64, -30, 7, 7, 8], ['r', -18, 60, 9, 7, 8], ['r', 62, -10, 7.5, 5, 8], ['r', -70, 62, 7.5, 5, 8], ['r', -77, -8, 3.6, 10.5, 9]]);
  const zdist = (z, x, zz) => {                                      // metres outside a flat zone (<= 0 inside)
    if (z[0] === 'e') return (Math.hypot((x - z[1]) / z[3], (zz - z[2]) / z[4]) - 1) * Math.min(z[3], z[4]);
    const dx = Math.abs(x - z[1]) - z[3], dz = Math.abs(zz - z[2]) - z[4];
    return Math.hypot(Math.max(dx, 0), Math.max(dz, 0)) + Math.min(Math.max(dx, dz), 0);
  };
  const sym = f => (x, z) => (f(x, z) + f(-x, -z)) / 2;
  const drift = sym((x, z) => fbm2(x * 0.04 + 5.3, z * 0.04 - 2.1, 4)), ripple = sym((x, z) => fbm2(x * 0.28 + 1.7, z * 0.28 + 8.2, 2));
  function inner(x, z) {
    let m = 1; for (const f of flats) { const d = zdist(f, x, z); if (d < f[5]) m = Math.min(m, sstep(0, f[5], d)); }
    if (m <= 0) return 0;
    let h = 0; for (const k of hills) { const d2 = ((x - k[0]) * (x - k[0]) + (z - k[1]) * (z - k[1])) / (k[2] * k[2]); if (d2 < 1) h += k[3] * (1 - d2) * (1 - d2); }
    h += 1.7 * sstep(0.46, 0.7, drift(x, z)) + 0.16 * ripple(x, z);
    return h * m;
  }
  /* the whole landscape: the playable valley, blended into big mountains outside the cliff walls (used by the renderer too) */
  function full(x, z) {
    const d = Math.max(Math.abs(x), Math.abs(z)), o = sstep(HL + 16, HL + 160, d), v = d < HL - 2 ? 1 : 1 - sstep(HL - 2, HL + 12, d);
    return inner(x, z) * v + (o > 0 ? o * (14 + fbm2(x * 0.011 + 7.3, z * 0.011 - 2.1, 5) * 85) : 0);
  }
  return { full, inner, flats, hills };
})();

function buildSnow() {
  const H = SNOW.full, HL = SNOW_HALF, SZ = HL - 8;
  const G = (cx, cz, sx, sz, h, mat, tile = 2) => {                  // a prop that stands on whatever ground is under it: it reaches `h` above the highest point, and down below the lowest
    const hs = [H(cx, cz), H(cx - sx / 2, cz - sz / 2), H(cx + sx / 2, cz - sz / 2), H(cx - sx / 2, cz + sz / 2), H(cx + sx / 2, cz + sz / 2)], hi = Math.max(...hs), lo = Math.min(...hs);
    B(cx, cz, sx, sz, hi + h, mat, tile, hi > 0.05 ? lo - 0.3 : 0);
  };
  const two = f => { f(1); f(-1); };                                // every feature twice, rotated 180 degrees around the middle
  const neg = l => l.map(([a, b]) => [-b, -a]);
  const cabin = (cx, cz, w, d, o) => { building(cx, cz, w, d, o); building(-cx, -cz, w, d, Object.assign({}, o, { N: neg(o.S || []), S: neg(o.N || []), E: neg(o.W || []), W: neg(o.E || []) })); };

  // rock cliffs around the valley
  B(0, -HL - 0.5, HL * 2 + 2, 1, 12, 'cliff', 12); B(0, HL + 0.5, HL * 2 + 2, 1, 12, 'cliff', 12);
  B(-HL - 0.5, 0, 1, HL * 2, 12, 'cliff', 12); B(HL + 0.5, 0, 1, HL * 2, 12, 'cliff', 12);

  // the big buildings (each exists twice, turned 180 degrees)
  const lodge = { floors: 3, doors: { S: [-6, 6], E: [3], W: [3] }, crates: [[-5.6, 3.5, 0], [-4.2, 3.9, 0], [6, -1, 1], [-6, 3.5, 1], [5, 3.5, 2], [-6, -1, 2], [-6, 4.8, 2]] };           // ski lodge, 3 floors
  tall(-40, 24, 18, 12, lodge, 1); tall(40, -24, 18, 12, lodge, -1);
  const barracks = { floors: 2, doors: { S: [-6, 6], E: [2], W: [2] }, crates: [[-8, 3.3, 0], [8.4, 3.4, 0], [6, 3.3, 1], [-6, 1, 1]] };                                                 // barracks, 2 floors
  tall(32, 50, 24, 10, barracks, 1); tall(-32, -50, 24, 10, barracks, -1);
  const lookout = { floors: 3, doors: { S: [0] }, crates: [[2.4, 2.2, 1]] };                                                                                                          // lookout tower, 3 floors
  tall(-64, -30, 8, 8, lookout, 1); tall(64, 30, 8, 8, lookout, -1);
  // small log cabins and the ice-fishing hut in the middle of the frozen lake
  cabin(-18, 60, 12, 9, { h: 3.4, mat: 'log', roof: 'snowroof', N: [gap(-18, 3)], S: [gap(-21, 4)], E: [gap(62, 3)], W: [gap(58, 3)] });
  building(0, 0, 5, 4, { h: 2.6, mat: 'log', roof: 'snowroof', N: [gap(0, 2)], S: [gap(0, 2)] });
  two(s => { crate(s * -21.5, s * 62.5); crate(s * -15, s * 57.5); crate(s * -15, s * 58.8); });
  // 3 m watchtowers (platform at 3 m, climb the 1 m steps by jumping)
  const tower = (cx, cz, dx) => {
    for (const [a, b] of [[-1.8, -1.8], [1.8, -1.8], [-1.8, 1.8], [1.8, 1.8]]) B(cx + a, cz + b, 0.45, 0.45, 2.9, 'log', 1);
    B(cx, cz, 4.6, 4.6, 3.0, 'wood', 2, 2.7);
    wall(cx - dx * 2.2, cz - 2.3, cx - dx * 2.2, cz + 2.3, 0.2, 4.0, 'log', [], 2, 3.0);
    wall(cx - 2.3, cz - 2.2, cx + 2.3, cz - 2.2, 0.2, 4.0, 'log', [], 2, 3.0); wall(cx - 2.3, cz + 2.2, cx + 2.3, cz + 2.2, 0.2, 4.0, 'log', [], 2, 3.0);
    B(cx + dx * 3.2, cz, 1.8, 2.4, 2.0, 'wood', 2); B(cx + dx * 5.0, cz, 1.8, 2.4, 1.0, 'wood', 2);
  };
  tower(62, -10, -1); tower(-62, 10, 1); tower(-70, 62, 1); tower(70, -62, -1);
  // cargo containers dug into the western / eastern slope
  two(s => { B(s * -77, s * -3, 2.6, 8, 2.6, 'cont0', 2.6); B(s * -77, s * -13, 2.6, 8, 2.6, 'cont3', 2.6); B(s * -73.8, s * -8, 2.6, 8, 2.6, 'cont1', 2.6); G(s * -73.5, s * -2, 1.2, 1.2, 1.2, 'crate', 1.2); G(s * -73.5, s * -14.5, 1.2, 1.2, 1.2, 'crate', 1.2); });
  // snow walls (cover) and snow forts
  two(s => {
    for (const x of [-16, 16]) G(s * x, s * (SZ - 8), 9, 1.0, 1.4, 'snowb', 3);
    for (const x of [-30, 30]) { G(s * x, s * (SZ - 8), 1.2, 1.2, 1.2, 'crate', 1.2); G(s * (x + 1.3), s * (SZ - 8), 1.2, 1.2, 1.2, 'crate', 1.2); }
    [[-9, 18, 6, 1.0], [-30, 2, 1.0, 6], [14, 24, 5, 1.0], [-8, 40, 1.0, 5], [-62, 40, 6, 1.0], [-14, -34, 6, 1.0], [-52, 22, 1.0, 6], [-26, 44, 7, 1.0], [44, 8, 1.0, 5], [-70, 24, 6, 1.0], [-4, 66, 6, 1.0]].forEach(([x, z, sx, sz]) => G(s * x, s * z, sx, sz, 1.3, 'snowb', 3));
    G(s * 52, s * 28, 6, 1.0, 1.4, 'snowb', 3); G(s * 49.5, s * 31.2, 1.0, 5, 1.4, 'snowb', 3); G(s * 54.5, s * 31.2, 1.0, 5, 1.4, 'snowb', 3);       // a U-shaped snow fort
  });
  // boulders, ice blocks around the lake, fuel drums, snowed-in cars
  two(s => {
    [[-26, -12, 2.8, 3.0, 2.2, 0], [-56, 18, 3.4, 2.8, 2.4, 1], [-20, 36, 2.8, 2.6, 2.0, 2], [-4, -52, 3.2, 3.0, 2.6, 3], [-82, 30, 3.0, 3.4, 2.4, 1], [30, 14, 2.6, 2.8, 1.9, 2], [-14, 70, 3.0, 2.8, 2.2, 0],
     [-56, -40, 3.6, 3.0, 2.8, 1], [-2, 34, 2.4, 2.4, 1.8, 3], [-58, 54, 3.0, 3.0, 2.2, 2], [10, -30, 3.2, 3.4, 2.4, 0], [-34, 62, 2.6, 2.8, 2.0, 1]].forEach(([x, z, sx, sz, h, v]) => G(s * x, s * z, sx, sz, h, 'rock' + v, 3));
    [[-16, -9, 2.0, 1.6], [-5, -12, 1.6, 2.0], [7, -11.5, 2.2, 1.6], [-18, 4, 1.6, 2.2], [-10, 10.5, 2.0, 1.6], [-2, 6, 1.6, 1.6]].forEach(([x, z, sx, sz]) => B(s * x, s * z, sx, sz, 1.5, 'ice', 1.5));
    [[-50, 6], [-50.8, 6.9], [-49.6, 7.1]].forEach(([x, z], i) => G(s * x, s * z, 0.62, 0.62, 0.95, 'barrel' + (i % 4), 1));
    G(s * -26, s * 33, 1.9, 4.4, 1.5, 'car' + (s > 0 ? 0 : 1), 1); G(s * 56, s * -34, 4.4, 1.9, 1.5, 'car2', 1);
  });
  // pine forest (mirrored pairs, deterministic)
  let n = 0, tries = 0; const placed = [];
  while (n < 80 && tries++ < 8000) {
    const x = (srand() - 0.5) * (HL * 2 - 8), z = (srand() - 0.5) * (HL * 2 - 8);
    if (Math.hypot(x / 25, z / 18) < 1 || (Math.abs(x) < 38 && Math.abs(z) > HL - 22)) continue;                 // not on the lake or in the spawn yards
    let ok = true;
    for (const b of boxes) { if (b.visual !== false && x > b.minX - 2.8 && x < b.maxX + 2.8 && z > b.minZ - 2.8 && z < b.maxZ + 2.8) { ok = false; break; } }
    if (ok) for (const p of placed) if (Math.hypot(p[0] - x, p[1] - z) < 8 || Math.hypot(p[0] + x, p[1] + z) < 8) { ok = false; break; }
    if (!ok) continue;
    placed.push([x, z]); const sc = 0.85 + srand() * 0.75;
    for (const s of [1, -1]) { const y = H(s * x, s * z); n++; trees.push({ x: s * x, z: s * z, y, sc, n }); B(s * x, s * z, 0.5 * sc, 0.5 * sc, y + 3, null, 1, y - 0.6, false); }
  }
  POIS.push([0, 22], [0, -22], [-30, 14], [30, -14], [-40, 38], [40, -38], [-26, 24], [26, -24], [0, 8], [-60, 4], [60, -4], [-26, -18], [26, 18], [-14, 44], [14, -44], [-66, -14], [66, 14], [0, 60], [0, -60], [-70, 48], [70, -48], [20, 40], [-20, -40], [50, 40], [-50, -40], [-18, 72], [18, -72], [-72, -42], [72, 42]);
}

const MAPS = {
  depot: { build: buildDepot, height: null, flood: true, half: 52, spawnZ: 45, bg: 'rgba(60,80,50,.5)' },
  snow: { build: buildSnow, height: SNOW.full, half: SNOW_HALF, spawnZ: SNOW_HALF - 8, bg: 'rgba(214,226,238,.55)' },
};
if (StMartin) MAPS.stmartin = StMartin({ fbm2, sstep, clamp, srand, reseed: v => { seed = v; }, B, boxes, buildings, trees, POIS, hAt }); else { delete MAP_INFO.stmartin; MAP_IDS.splice(MAP_IDS.indexOf('stmartin'), 1); }

/* ================= MODES ================= */
/* Every mode in one place: the server, the home screen, the mode cards and the custom room all read this table. A mode that plays by rules that exist already is one more line here.
   maps: where it can be played · sizes: people in a team the player can choose from (one entry = nothing to choose) · pic: the map on its card
   oneLife: no respawn inside a round, knock and revive, an inventory · br: battle royale (plane, loot, zone, many squads)
   wait: seconds START looks for people before the match begins · late: START may bring people into a match that is already running */
const MODES = [
  { id: 'quick', name: 'Quick Fight', info: '4 against 4, 5 minutes', text: 'Team deathmatch with every weapon from the start. First to 30 kills.', maps: ['depot', 'snow'], sizes: [4], pic: 'depot', oneLife: false, br: false, wait: 0, late: true },
  { id: 'rounds', name: 'Round Based', info: '4 against 4, first to 3 rounds', text: 'One life per round. Revive teammates who are knocked down.', maps: ['depot', 'snow'], sizes: [4], pic: 'snow', oneLife: true, br: false, wait: 0, late: true },
  { id: 'classic', name: 'Classic', info: '24 players, battle royale', text: 'Jump from the plane, find weapons, stay inside the zone. The last team wins.', maps: ['stmartin'], sizes: [1, 2, 4], pic: 'stmartin', oneLife: true, br: true, wait: 20, late: false },
].map(m => ({ ...m, maps: m.maps.filter(id => MAP_IDS.includes(id)) })).filter(m => m.maps.length);
const MODE = Object.fromEntries(MODES.map(m => [m.id, m]));

/* ---- nav grid (bots) ---- */
let GN = 204, GO = 102;                                             // squares per side and the offset: covers arenas up to +-100 m (bigger maps bring their own size)
let grid = new Uint8Array(GN * GN);
/* the big island: a square is blocked when its middle is too close to something solid (so a 1.5 m door is a way through), or when the sea there is too deep to wade. On a deck (the jetty) you walk above the water. */
function makeFineGrid(def, list) {
  const n = def.half * 2 + 4, o = def.half + 2, g = new Uint8Array(n * n), lvl = new Float32Array(n * n), M = 0.42, J = def.island && def.island.jetty;
  const deck = (x, z) => J && ((x > J.x0 && x < J.x1 + 1 && Math.abs(z - J.zc) < J.w / 2 - 0.4) || (Math.abs(x - J.head[0]) < J.head[2] / 2 - 0.4 && Math.abs(z - J.head[1]) < J.head[3] / 2 - 0.4));
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const x = i - o + 0.5, z = j - o + 0.5, d = deck(x, z), h = d ? J.y : hAt(x, z); lvl[j * n + i] = h; if (h < def.wade || Math.abs(x) > def.half - 1 || Math.abs(z) > def.half - 1) g[j * n + i] = 1; }
  for (const b of list) {
    const x0 = Math.max(0, Math.ceil(b.minX - M + o - 0.5)), x1 = Math.min(n - 1, Math.floor(b.maxX + M + o - 0.5)), z0 = Math.max(0, Math.ceil(b.minZ - M + o - 0.5)), z1 = Math.min(n - 1, Math.floor(b.maxZ + M + o - 0.5));
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) { const l = lvl[z * n + x]; if (b.top - l >= 0.7 && b.minY - l <= 1.2) g[z * n + x] = 1; }
  }
  const st = [], s0 = (Math.floor(def.start[1]) + o) * n + Math.floor(def.start[0]) + o; st.push(s0); g[s0] = 2;          // only squares you can walk to from the middle of the island count as free (no closed-in pockets: a search for one would look at the whole map)
  while (st.length) { const i = st.pop(); for (const d of [1, -1, n, -n]) if (g[i + d] === 0) { g[i + d] = 2; st.push(i + d); } }
  for (let i = 0; i < g.length; i++) g[i] = g[i] === 2 ? 0 : 1;
  return { g, n, o };
}
function makeGrid(list, from) {
  const GN = 204, GO = 102, g = new Uint8Array(GN * GN);
  for (const b of list) {
    const gh = hAt(b.cx, b.cz);
    if (b.top - gh < 0.7 || b.minY - gh > 1.2) continue;
    const x0 = clamp(Math.floor(b.minX - 0.45 + GO), 0, GN - 1), x1 = clamp(Math.floor(b.maxX + 0.45 + GO), 0, GN - 1);
    const z0 = clamp(Math.floor(b.minZ - 0.45 + GO), 0, GN - 1), z1 = clamp(Math.floor(b.maxZ + 0.45 + GO), 0, GN - 1);
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) g[z * GN + x] = 1;
  }
  if (from) {                                                       // only squares you can walk to from the spawn count as free (no closed-in pockets: a search for one would look at the whole map)
    const st = [(from + GO) * GN + GO]; g[st[0]] = 2; while (st.length) { const i = st.pop(); for (const d of [1, -1, GN, -GN]) if (g[i + d] === 0) { g[i + d] = 2; st.push(i + d); } } for (let i = 0; i < g.length; i++) g[i] = g[i] === 2 ? 0 : 1;
  }
  return g;
}
/* ---- boxes sorted into 8 m squares, so a query only looks at what is close (the island has thousands of boxes). near = with a margin of 3 m around every box, for
   everything that asks "what is around this point" (bodies, grenades, the ground); ray = without the margin, walked square by square. Both keep the order of `boxes`. ---- */
/* ---- rocks and cars are not boxes: bullets, lines of sight and the camera use the shape measured from the scan (shapes.js, tools/build-shapes.mjs); bodies still walk against the box.
   A shape = squares seen from above with the height of the top and of the underside. It lies in the world as: place + turned by `a` around y ( u * E + O ), u = 0..1 in the model. ---- */
const hash2 = (x, y) => { let h = (Math.imul(Math.round(x * 97), 374761393) + Math.imul(Math.round(y * 89), 668265263)) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const cells = {};
function shapeCells(k) { if (cells[k]) return cells[k]; const s = Shapes[k].d; if (typeof Buffer !== 'undefined') return (cells[k] = new Uint8Array(Buffer.from(s, 'base64'))); const b = atob(s), d = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) d[i] = b.charCodeAt(i); return (cells[k] = d); }
function makeShape(k, x, y, z, a, E, O) {
  const c = Math.round(Math.cos(a)), s = Math.round(Math.sin(a)), px = [O[0], O[0] + E[0]], pz = [O[2], O[2] + E[2]], X = [], Z = [];           // only quarter turns
  for (const i of px) for (const j of pz) { X.push(x + c * i + s * j); Z.push(z - s * i + c * j); }
  return { k, N: Shapes[k].n || Shapes.N, d: shapeCells(k), x, y, z, c, s, E, O, minX: Math.min(...X), maxX: Math.max(...X), minZ: Math.min(...Z), maxZ: Math.max(...Z), minY: y + O[1], top: y + O[1] + E[1], rail: false, q: 0 };
}
/* how the scan of a rock or a car stands in its collision box; real.js draws it exactly like this */
function modelPose(b) {
  const m = /^(rock|car)(\d*)$/.exec(b.mat || ''); if (!m) return null; const rock = m[1] === 'rock', k = rock ? ['rockA', 'rockB', 'rockA', 'rockD'][m[2] % 4] : 'car', sz = Shapes[k].size;
  const w = rock ? 1.12 : 1.02, y = b.minY - (rock ? 0.15 : 0), h = (b.top - y) * (rock ? 1.03 : 1.02), turn = (sz[0] >= sz[2]) !== (b.sx >= b.sz), flip = hash2(b.cx, b.cz) < 0.5;
  return { k, y, h, w, turn, flip, x: (turn ? b.sz : b.sx) * w, z: (turn ? b.sx : b.sz) * w, a: (turn ? Math.PI / 2 : 0) + (flip ? Math.PI : 0) };
}
/* ---- trunks: the stems of every kind of tree (Shapes.trunks) standing in the world, for the same three things; a body walks against a box as wide as the trunk is down there ----
   treePose = which tree stands at a place of Depot / Snow Valley and how big; real.js draws it exactly like this */
const TREE_KIND = ['firA', 'firB', 'broad'], TREE_SIZE = { firA: 0.98, firB: 0.98, broad: 1.75 }, lerp = (a, b, t) => a + (b - a) * t;
function treePose(t, snow) { const k = TREE_KIND[t.n % (snow ? 2 : 3)]; return { k, x: t.x, y: (t.y || 0) - 0.05, z: t.z, s: t.sc * TREE_SIZE[k] * lerp(0.95, 1.2, hash2(t.x, t.z)), h: lerp(0.95, 1.15, hash2(t.x * 2, t.z)), rot: hash2(t.x, t.z) * TAU, lean: 0 }; }
function makeTrunk(k, p) {                                            // stems: numbers in sevens: from x y z, to x y z ... see rayTrunk. lean = tipped over sideways (palms), before the turn
  const c = Math.cos(p.rot), s = Math.sin(p.rot), cl = Math.cos(p.lean), sl = Math.sin(p.lean), g = [], T = { tr: g, minX: 1e9, maxX: -1e9, minZ: 1e9, maxZ: -1e9, minY: 1e9, top: -1e9, rail: false, q: 0, low: null };
  for (const l of Shapes.trunks[k]) { let o = null;
    for (let i = 0; i < l.length; i += 4) {
      const X = l[i] * p.s, Y = l[i + 1] * p.s * p.h, Z = l[i + 2] * p.s, r = l[i + 3] * p.s, x1 = X * cl - Y * sl, y = X * sl + Y * cl + p.y, x = c * x1 + s * Z + p.x, z = -s * x1 + c * Z + p.z, q = [x, y, z, r];
      T.minX = Math.min(T.minX, x - r); T.maxX = Math.max(T.maxX, x + r); T.minZ = Math.min(T.minZ, z - r); T.maxZ = Math.max(T.maxZ, z + r); T.minY = Math.min(T.minY, y - r); T.top = Math.max(T.top, y + r);
      if (y < p.y + 1.7) { const w = T.low || (T.low = [1e9, -1e9, 1e9, -1e9]); w[0] = Math.min(w[0], x - r); w[1] = Math.max(w[1], x + r); w[2] = Math.min(w[2], z - r); w[3] = Math.max(w[3], z + r); }
      if (o) g.push(...o, ...q); o = q;
    } }
  return T;
}
/* a ray against the stems (each piece = a cone cut off at both ends); returns the distance or -1 */
function rayTrunk(ox, oy, oz, dx, dy, dz, T, tmax) {
  if (rayBox(ox, oy, oz, dx, dy, dz, T, tmax) < 0) return -1; const g = T.tr; let best = -1;
  for (let i = 0; i < g.length; i += 8) {
    let ax = g[i + 4] - g[i], ay = g[i + 5] - g[i + 1], az = g[i + 6] - g[i + 2]; const L = Math.sqrt(ax * ax + ay * ay + az * az) || 1e-6, r = g[i + 3], k = (g[i + 7] - r) / L; ax /= L; ay /= L; az /= L;
    const mx = ox - g[i], my = oy - g[i + 1], mz = oz - g[i + 2], m = mx * ax + my * ay + mz * az, d = dx * ax + dy * ay + dz * az, w = r + k * m, a = 1 - d * d - k * k * d * d, b = mx * dx + my * dy + mz * dz - m * d - w * k * d, c = mx * mx + my * my + mz * mz - m * m - w * w;
    if (c <= 0 && m >= 0 && m <= L) return 0;                           // already inside
    const D = b * b - a * c; if (D < 0 || Math.abs(a) < 1e-9) continue; const t = (-b - Math.sqrt(D)) / a, h = m + t * d;
    if (t >= 0 && t <= tmax && h >= 0 && h <= L && (best < 0 || t < best)) best = t;
  }
  return best;
}
function addTrunks(id, list, trees, island) {
  const at = new Map(), key = (x, z) => x.toFixed(3) + ',' + z.toFixed(3); if (!Shapes.trunks) return;
  if (island) { for (const t of island.palms) at.set(key(t.x, t.z), makeTrunk('palm' + t.v, { ...t, h: 1, lean: -t.lean })); for (const t of island.trees) { const k = Shapes.trunks[t.k + t.v] ? t.k + t.v : t.k + 0; if (Shapes.trunks[k]) at.set(key(t.x, t.z), makeTrunk(k, { ...t, h: 1, lean: 0 })); } }
  else for (const t of trees) { const p = treePose(t, id === 'snow'); at.set(key(t.x, t.z), makeTrunk(p.k, p)); }
  for (const b of list) { if (b.visual !== false) continue; const T = at.get(key(b.cx, b.cz)); if (!T) continue; b.sh = T; const w = T.low; if (T.tr.length > 8 * 40 || !w) continue; b.minX = Math.max(b.minX, w[0]); b.maxX = Math.min(b.maxX, w[1]); b.minZ = Math.max(b.minZ, w[2]); b.maxZ = Math.min(b.maxZ, w[3]); b.thin = b.maxX - b.minX < 0.45; }      // (a clump of bamboo keeps its box: nobody squeezes through)
}
/* a flat sheet (roofs): corners counter-clockwise from above and the thickness, kept as the planes around it: four numbers each, nx ny nz d, inside where n * p <= d */
function makeSheet(P, th) {
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], unit = v => { const l = Math.hypot(...v) || 1; return v.map(q => q / l); }, dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const n = unit(cross(sub(P[1], P[0]), sub(P[P.length - 1], P[0]))), all = [...P, ...P.map(q => q.map((v, i) => v - n[i] * th))], pl = [...n, dot(n, P[0]), ...n.map(v => -v), th - dot(n, P[0])];
  for (let i = 0; i < P.length; i++) { const e = unit(cross(sub(P[(i + 1) % P.length], P[i]), n)); pl.push(...e, dot(e, P[i])); }
  const lo = i => Math.min(...all.map(q => q[i])), hi = i => Math.max(...all.map(q => q[i])); return { pl, minX: lo(0), maxX: hi(0), minY: lo(1), top: hi(1), minZ: lo(2), maxZ: hi(2), rail: false, q: 0 };
}
function raySheet(ox, oy, oz, dx, dy, dz, S, tmax) {
  if (rayBox(ox, oy, oz, dx, dy, dz, S, tmax) < 0) return -1; const p = S.pl; let t0 = 0, t1 = tmax;
  for (let i = 0; i < p.length; i += 4) { const v = p[i] * dx + p[i + 1] * dy + p[i + 2] * dz, d = p[i + 3] - p[i] * ox - p[i + 1] * oy - p[i + 2] * oz; if (Math.abs(v) < 1e-9) { if (d < 0) return -1; continue; } const t = d / v; if (v < 0) { if (t > t0) t0 = t; } else if (t < t1) t1 = t; if (t0 > t1) return -1; }
  return t0;
}
function addShapes(list, island) {                                    // returns the shapes that belong to no single box
  for (const b of list) { const p = modelPose(b); if (p) b.sh = makeShape(p.k, b.cx, p.y, b.cz, p.a, [p.x, p.h, p.z], [-p.x / 2, 0, -p.z / 2]); }
  if (!island) return NONE;
  const own = (k, x, y, z, a, s) => makeShape(k, x, y, z, a, Shapes[k].size.map(v => v * s), Shapes[k].min.map(v => v * s)), out = [];      // in its own size
  for (const b of list) if (b.model && Shapes['prop/' + b.model[0]]) b.sh = own('prop/' + b.model[0], ...b.model.slice(1));
  for (const r of island.rocks) if (Shapes['island/' + r.k]) out.push(own('island/' + r.k, r.x, r.y, r.z, r.q * Math.PI / 2, r.s));
  for (const b of island.boats) out.push(own('prop/boat', b.x, b.y, b.z, b.rot, b.s), makeTrunk('mast', { ...b, h: 1, lean: 0 }));
  for (const r of island.roofs) { const { th, P, ends } = island.sheets(r); for (const p of P) out.push(makeSheet(p, th)); for (const p of ends) out.push(makeSheet(p, 0.03)); }
  for (const s of island.signs) { const n = { N: [0, -1], S: [0, 1], E: [1, 0], W: [-1, 0] }[s.face], q = (l, h) => [s.x + n[1] * l * s.w / 2 + n[0] * 0.05, s.y + h * s.h / 2, s.z - n[0] * l * s.w / 2 + n[1] * 0.05]; out.push(makeSheet([q(-1, -1), q(1, -1), q(1, 1), q(-1, 1)], 0.1)); }      // sign boards
  return out;
}
/* first place where a ray meets the shape, or -1: walks the squares under the ray and compares heights */
function rayShape(ox, oy, oz, dx, dy, dz, S, tmax) {
  const N = S.N, D = S.d, rx = ox - S.x, rz = oz - S.z, kx = N / S.E[0], kz = N / S.E[2], ky = 250 / S.E[1];
  const px = (S.c * rx - S.s * rz - S.O[0]) * kx, pz = (S.s * rx + S.c * rz - S.O[2]) * kz, py = (oy - S.y - S.O[1]) * ky, vx = (S.c * dx - S.s * dz) * kx, vz = (S.s * dx + S.c * dz) * kz, vy = dy * ky;
  let t0 = 0, t1 = tmax, a, b, q;
  if (Math.abs(vx) < 1e-9) { if (px < 0 || px >= N) return -1; } else { a = -px / vx; b = (N - px) / vx; if (a > b) { q = a; a = b; b = q; } if (a > t0) t0 = a; if (b < t1) t1 = b; }
  if (Math.abs(vz) < 1e-9) { if (pz < 0 || pz >= N) return -1; } else { a = -pz / vz; b = (N - pz) / vz; if (a > b) { q = a; a = b; b = q; } if (a > t0) t0 = a; if (b < t1) t1 = b; }
  if (Math.abs(vy) < 1e-9) { if (py < 0 || py > 250) return -1; } else { a = -py / vy; b = (250 - py) / vy; if (a > b) { q = a; a = b; b = q; } if (a > t0) t0 = a; if (b < t1) t1 = b; }
  if (t0 > t1) return -1;
  let i = clamp(Math.floor(px + vx * t0), 0, N - 1), j = clamp(Math.floor(pz + vz * t0), 0, N - 1), t = t0; const si = vx > 0 ? 1 : -1, sj = vz > 0 ? 1 : -1, ax = Math.abs(vx) < 1e-9 ? Infinity : 1 / Math.abs(vx), az = Math.abs(vz) < 1e-9 ? Infinity : 1 / Math.abs(vz);
  let nx = ax === Infinity ? Infinity : (i + (vx > 0 ? 1 : 0) - px) / vx, nz = az === Infinity ? Infinity : (j + (vz > 0 ? 1 : 0) - pz) / vz;
  for (;;) {
    const e = Math.min(nx, nz, t1), c = (j * N + i) * 2, hi = D[c];
    if (hi !== 255) { const lo = D[c + 1], y0 = py + vy * t, y1 = py + vy * e; if (y0 <= hi && y0 >= lo) return t; if (y0 > hi) { if (y1 <= hi) return Math.min(e, (hi - py) / vy); } else if (y1 >= lo) return Math.min(e, (lo - py) / vy); }
    if (e >= t1) return -1; t = e;
    if (nx < nz) { i += si; nx += ax; if (i < 0 || i >= N) return -1; } else { j += sj; nz += az; if (j < 0 || j >= N) return -1; }
  }
}
const HC = 8, HM = 3, NONE = [];
function makeHash(list, shapes = NONE) {
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (const b of list) { x0 = Math.min(x0, b.minX); x1 = Math.max(x1, b.maxX); z0 = Math.min(z0, b.minZ); z1 = Math.max(z1, b.maxZ); }
  if (!list.length) x0 = x1 = z0 = z1 = 0;
  x0 -= HM + 0.01; z0 -= HM + 0.01; const nx = Math.floor((x1 + HM - x0) / HC) + 1, nz = Math.floor((z1 + HM - z0) / HC) + 1, near = new Array(nx * nz).fill(NONE), ray = new Array(nx * nz).fill(NONE);
  const put = (arr, b, m) => { for (let j = Math.max(0, Math.floor((b.minZ - m - z0) / HC)), je = Math.min(nz - 1, Math.floor((b.maxZ + m - z0) / HC)); j <= je; j++) for (let i = Math.max(0, Math.floor((b.minX - m - x0) / HC)), ie = Math.min(nx - 1, Math.floor((b.maxX + m - x0) / HC)); i <= ie; i++) { const k = j * nx + i; if (arr[k] === NONE) arr[k] = []; arr[k].push(b); } };
  for (const b of list) { put(near, b, HM); if (!b.walk) put(ray, b.sh || b, 1e-4); } for (const s of shapes) put(ray, s, 1e-4);
  return { x0, z0, nx, nz, x1: x0 + nx * HC, z1: z0 + nz * HC, near, ray };
}
let hash = makeHash([]), stampQ = 0;
function near(x, z) { const i = Math.floor((x - hash.x0) / HC), j = Math.floor((z - hash.z0) / HC); return i < 0 || j < 0 || i >= hash.nx || j >= hash.nz ? NONE : hash.near[j * hash.nx + i]; }
const mapCache = {}; let curMap = null;
function activate(m) {
  boxes.length = 0; for (let i = 0; i < m.boxes.length; i++) boxes.push(m.boxes[i]);
  trees.length = 0; for (let i = 0; i < m.trees.length; i++) trees.push(m.trees[i]);
  buildings.length = 0; for (let i = 0; i < m.buildings.length; i++) buildings.push(m.buildings[i]);
  POIS.length = 0; for (let i = 0; i < m.pois.length; i++) POIS.push(m.pois[i]);
  grid = m.grid; GN = m.gn; GO = m.go; hash = m.hash; hf = m.hf; hfMax = m.hfMax; HALF = m.half; SPAWNZ = m.spawnZ; SEA = m.sea; SWIM = SEA ? SEA - SWIM_D : 0;
}
function mapData(id) {                                              // built once per map (without switching the live map)
  if (!MAPS[id]) id = 'depot';
  if (mapCache[id]) return mapCache[id];
  const keep = curMap && mapCache[curMap];
  const def = MAPS[id], saved = { b: boxes.slice(), t: trees.slice(), bl: buildings.slice(), p: POIS.slice(), hf, hfMax, half: HALF, sz: SPAWNZ };
  boxes.length = trees.length = buildings.length = POIS.length = 0; seed = 1337; hf = null; hfMax = 0; HALF = def.half; SPAWNZ = def.spawnZ;
  let nhf = null, nmax = 0;
  if (def.height) { const N = HALF * 2 + 3, O = HALF + 1; nhf = new Float32Array(N * N); nhf.N = N; nhf.O = O; for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const h = def.height(i - O, j - O); nhf[j * N + i] = h; if (h > nmax) nmax = h; } }
  hf = nhf; hfMax = nmax;                                           // the builder may ask about the ground
  def.build();
  const shapes = addShapes(boxes, def.island); addTrunks(id, boxes, trees, def.island);
  const ng = def.fineNav ? makeFineGrid(def, boxes) : { g: makeGrid(boxes, def.flood && def.spawnZ), n: 204, o: 102 };
  const m = { id, boxes: boxes.slice(), trees: trees.slice(), buildings: buildings.slice(), pois: POIS.slice(), grid: ng.g, gn: ng.n, go: ng.o, hash: makeHash(boxes, shapes), shapes, hf: nhf, hfMax: nmax, half: def.half, spawnZ: def.spawnZ, bg: def.bg, sea: def.sea || 0, island: def.island || null };
  mapCache[id] = m;
  // put back whatever was active
  boxes.length = 0; trees.length = 0; buildings.length = 0; POIS.length = 0;
  for (const x of saved.b) boxes.push(x); for (const x of saved.t) trees.push(x); for (const x of saved.bl) buildings.push(x); for (const x of saved.p) POIS.push(x);
  hf = saved.hf; hfMax = saved.hfMax; HALF = saved.half; SPAWNZ = saved.sz;
  return m;
}
function setMap(id) {
  if (!MAPS[id]) id = 'depot';
  if (curMap === id) return false;
  activate(mapData(id)); curMap = id; return true;
}
setMap('depot');

/* ================= QUERIES / PHYSICS ================= */
function rayBox(ox, oy, oz, dx, dy, dz, b, tmax) {
  if (b.rail) return -1;                                              // railings: you can see and shoot through them (they only stop walking)
  let t0 = 0, t1 = tmax, a, c, t;
  if (Math.abs(dx) < 1e-9) { if (ox < b.minX || ox > b.maxX) return -1; } else { a = (b.minX - ox) / dx; c = (b.maxX - ox) / dx; if (a > c) { t = a; a = c; c = t; } if (a > t0) t0 = a; if (c < t1) t1 = c; if (t0 > t1) return -1; }
  if (Math.abs(dy) < 1e-9) { if (oy < b.minY || oy > b.top) return -1; } else { a = (b.minY - oy) / dy; c = (b.top - oy) / dy; if (a > c) { t = a; a = c; c = t; } if (a > t0) t0 = a; if (c < t1) t1 = c; if (t0 > t1) return -1; }
  if (Math.abs(dz) < 1e-9) { if (oz < b.minZ || oz > b.maxZ) return -1; } else { a = (b.minZ - oz) / dz; c = (b.maxZ - oz) / dz; if (a > c) { t = a; a = c; c = t; } if (a > t0) t0 = a; if (c < t1) t1 = c; if (t0 > t1) return -1; }
  return t0;
}
/* nearest box along a ray (or tmax); any = stop at the first one found */
function rayBoxes(ox, oy, oz, dx, dy, dz, tmax, any) {
  const H = hash; let t0 = 0, t1 = tmax, a, c, t;
  if (Math.abs(dx) < 1e-9) { if (ox < H.x0 || ox >= H.x1) return tmax; } else { a = (H.x0 - ox) / dx; c = (H.x1 - ox) / dx; if (a > c) { t = a; a = c; c = t; } if (a > t0) t0 = a; if (c < t1) t1 = c; }
  if (Math.abs(dz) < 1e-9) { if (oz < H.z0 || oz >= H.z1) return tmax; } else { a = (H.z0 - oz) / dz; c = (H.z1 - oz) / dz; if (a > c) { t = a; a = c; c = t; } if (a > t0) t0 = a; if (c < t1) t1 = c; }
  if (t0 > t1) return tmax;
  let i = clamp(Math.floor((ox + dx * t0 - H.x0) / HC), 0, H.nx - 1), j = clamp(Math.floor((oz + dz * t0 - H.z0) / HC), 0, H.nz - 1), best = tmax;
  const si = dx > 0 ? 1 : -1, sj = dz > 0 ? 1 : -1, ax = Math.abs(dx) < 1e-9 ? Infinity : HC / Math.abs(dx), az = Math.abs(dz) < 1e-9 ? Infinity : HC / Math.abs(dz);
  let tx = ax === Infinity ? Infinity : (H.x0 + (i + (dx > 0 ? 1 : 0)) * HC - ox) / dx, tz = az === Infinity ? Infinity : (H.z0 + (j + (dz > 0 ? 1 : 0)) * HC - oz) / dz;
  const st = ++stampQ;
  for (;;) {
    const l = H.ray[j * H.nx + i];
    for (let k = 0; k < l.length; k++) { const b = l[k]; if (b.q === st) continue; b.q = st; t = b.tr ? rayTrunk(ox, oy, oz, dx, dy, dz, b, best) : b.d ? rayShape(ox, oy, oz, dx, dy, dz, b, best) : b.pl ? raySheet(ox, oy, oz, dx, dy, dz, b, best) : rayBox(ox, oy, oz, dx, dy, dz, b, best); if (t >= 0) { if (any) return t; if (t < best) best = t; } }
    if (Math.min(tx, tz) > best) return best;
    if (tx < tz) { i += si; tx += ax; if (i < 0 || i >= H.nx) return best; } else { j += sj; tz += az; if (j < 0 || j >= H.nz) return best; }
  }
}
function rayWorld(o, d, tmax) {
  let best = rayBoxes(o.x, o.y, o.z, d.x, d.y, d.z, tmax, false);
  if (hf) { const t = rayTerrain(o.x, o.y, o.z, d.x, d.y, d.z, best); if (t >= 0 && t < best) best = t; }
  if (d.y < -1e-6) { const t = -o.y / d.y; if (t > 0 && t < best) best = t; }
  return best;
}
function hasLOS(ax, ay, az, bx, by, bz) {
  const dx = bx - ax, dy = by - ay, dz = bz - az, len = Math.hypot(dx, dy, dz); if (len < 0.01) return true;
  const ix = dx / len, iy = dy / len, iz = dz / len;
  if (len > 0.05 && rayBoxes(ax, ay, az, ix, iy, iz, len - 0.05, true) < len - 0.05) return false;
  if (hf && rayTerrain(ax, ay, az, ix, iy, iz, len - 0.05) >= 0) return false;
  return true;
}
const RAIL_EXTRA = 1.8;
/* Lying down (or knocked) the body reaches far past the collision circle: keep the head and feet on this side of walls too, or they show on the other side.
   Lengths [head, feet] measured from the animations. A probe only ever pulls the centre AWAY from what it hits, so it can never push you through a wall. */
const REACH = { prone: [1.15, 1.25], knocked: [0.95, 1.0] };
function keepBodyOut(e) {
  const L = downed(e) ? REACH.knocked : REACH.prone, y = e.y + 0.45, boxes = near(e.x, e.z);
  for (const [sign, len] of [[1, L[0]], [-1, L[1]]]) {
    const dx = -Math.sin(e.yaw) * sign, dz = -Math.cos(e.yaw) * sign;
    let over = 0;
    for (const side of [0, 0.25, -0.25]) {                          // middle and both shoulders / feet
      const ox = e.x - dz * side, oz = e.z + dx * side;
      for (let i = 0; i < boxes.length; i++) { const t = rayBox(ox, y, oz, dx, 0, dz, boxes[i], len); if (t >= 0 && len - t > over) over = len - t; }
    }
    if (over <= 0) continue;
    for (const side of [0, 0.3, -0.3]) {                            // never back into (or through) something behind you
      const ox = e.x - dz * side, oz = e.z + dx * side;
      for (let i = 0; i < boxes.length; i++) { const t = rayBox(ox, y, oz, -dx, 0, -dz, boxes[i], over + e.r); if (t >= 0) over = Math.max(0, t - e.r); }
    }
    e.x -= dx * over; e.z -= dz * over; resolveCircle(e);
  }
}
function resolve(e) {
  resolveCircle(e);
  if (e.prone || downed(e)) keepBodyOut(e);
}
function resolveCircle(e) {
  const boxes = near(e.x, e.z);
  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i];
    if (e.y + STEP >= (b.rail ? b.top + RAIL_EXTRA : b.top) || e.y + e.h <= b.minY) continue;      // a railing stops you even in a jump (it only looks 1 m high)
    if (e.x < b.minX - e.r || e.x > b.maxX + e.r || e.z < b.minZ - e.r || e.z > b.maxZ + e.r) continue;
    const cx = clamp(e.x, b.minX, b.maxX), cz = clamp(e.z, b.minZ, b.maxZ);
    const dx = e.x - cx, dz = e.z - cz, d2 = dx * dx + dz * dz;
    if (d2 >= e.r * e.r) continue;
    if (d2 > 1e-8) { const d = Math.sqrt(d2), p = (e.r - d) / d; e.x += dx * p; e.z += dz * p; }
    else { const l = e.x - b.minX, r = b.maxX - e.x, u = e.z - b.minZ, n = b.maxZ - e.z, m = Math.min(l, r, u, n);
      if (m === l) e.x = b.minX - e.r; else if (m === r) e.x = b.maxX + e.r; else if (m === u) e.z = b.minZ - e.r; else e.z = b.maxZ + e.r; }
  }
}
/* the lowest underside of anything above your head that you are standing / jumping under (a floor slab, a lintel, a roof): a jump must stop there, otherwise the slab pushes you sideways like a wall and you pop out of the building */
function ceilingAt(e) {
  let c = 1e9; const head = e.y + e.h, boxes = near(e.x, e.z);
  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i];
    if (b.minY < head - 0.3 || b.minY >= c) continue;                    // (a little below the head too: the head may have just gone through during this frame's step)
    const dx = e.x - clamp(e.x, b.minX, b.maxX), dz = e.z - clamp(e.z, b.minZ, b.maxZ);
    if (dx * dx + dz * dz < e.r * e.r) c = b.minY;
  }
  return c;
}
function groundAt(e) {
  let g = hAt(e.x, e.z); const boxes = near(e.x, e.z); if (g < SWIM) g = SWIM;             // deep water: you float
  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i];
    if (b.top > e.y + STEP || b.top <= g) continue;
    if (e.x > b.minX - 0.05 && e.x < b.maxX + 0.05 && e.z > b.minZ - 0.05 && e.z < b.maxZ + 0.05) g = b.top;
  }
  return g;
}
/* body poses: 0 standing, 1 crouching, 2 prone (lying flat, head toward the facing direction). e.crouch is true for both crouch and prone, e.prone only for prone. */
const POSE_H = [1.8, 1.2, 0.6];
const downed = e => !!(e.knocked || e.kn);                          // knocked in Classic (server: e.knocked, client remotes: r.kn): on hands and knees
const eyeH = e => downed(e) ? 0.6 : e.prone ? 0.5 : e.crouch ? 1.12 : 1.65;          // eye height above the feet
const midH = e => downed(e) ? 0.45 : e.prone ? 0.3 : e.crouch ? 0.8 : 1.25;          // where bots aim at (chest)
function raySphere(o, d, cx, cy, cz, rr, tmax) {
  const ox = o.x - cx, oy = o.y - cy, oz = o.z - cz, b = ox * d.x + oy * d.y + oz * d.z, c = ox * ox + oy * oy + oz * oz - rr * rr, disc = b * b - c;
  if (disc < 0) return -1; const t = -b - Math.sqrt(disc); return t > 0 && t < tmax ? t : -1;
}
/* on the ground, as spheres along the facing direction: [forward, up, radius]. Measured from the animations (vendor/anims.json):
   prone = lying flat (prone_idle / prone_crawl); knocked = on hands and knees (knock_crawl: hips 0.45 m up, head 0.6 m up and 0.6 m in front) */
const LYING = {
  prone: { head: [0.78, 0.26, 0.2], body: [[0.4, 0.24, 0.27], [0.05, 0.24, 0.27], [-0.3, 0.24, 0.27], [-0.65, 0.24, 0.27], [-0.95, 0.24, 0.27]] },
  knocked: { head: [0.6, 0.6, 0.18], body: [[0.36, 0.48, 0.24], [0.5, 0.14, 0.15], [0.02, 0.42, 0.25], [-0.32, 0.22, 0.21], [-0.68, 0.12, 0.16]] },
};
function hitEnt(e, o, d, tmax) {
  if (e.prone || downed(e)) {                                       // lying / crawling: a head sphere in front and a row of body spheres behind it
    const L = downed(e) ? LYING.knocked : LYING.prone, fx = -Math.sin(e.yaw), fz = -Math.cos(e.yaw), H = L.head;
    const th = raySphere(o, d, e.x + fx * H[0], e.y + H[1], e.z + fz * H[0], H[2], tmax);
    let tb = -1; for (const [k, y, r] of L.body) { const t = raySphere(o, d, e.x + fx * k, e.y + y, e.z + fz * k, r, tmax); if (t > 0 && (tb < 0 || t < tb)) tb = t; }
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
const GMAX = Math.max(204, ...Object.values(MAPS).map(m => m.fineNav ? m.half * 2 + 4 : 0)) ** 2;
const gS = new Float32Array(GMAX), fS = new Float32Array(GMAX), came = new Int32Array(GMAX), seen = new Int32Array(GMAX), closed = new Int32Array(GMAX);
let stampC = 0; const heap = [];
function hpush(i) { heap.push(i); let k = heap.length - 1; while (k > 0) { const p = (k - 1) >> 1; if (fS[heap[p]] <= fS[heap[k]]) break; const t = heap[p]; heap[p] = heap[k]; heap[k] = t; k = p; } }
function hpop() { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let k = 0; for (;;) { let l = k * 2 + 1, r = l + 1, m = k; if (l < heap.length && fS[heap[l]] < fS[heap[m]]) m = l; if (r < heap.length && fS[heap[r]] < fS[heap[m]]) m = r; if (m === k) break; const t = heap[m]; heap[m] = heap[k]; heap[k] = t; k = m; } } return top; }
const cellOf = (x, z) => clamp(Math.floor(z + GO), 0, GN - 1) * GN + clamp(Math.floor(x + GO), 0, GN - 1);
function nearestFree(x, z) {
  const i = cellOf(x, z); if (!grid[i]) return i;
  const cx = i % GN, cz = (i / GN) | 0;
  for (let r = 1; r < (SEA ? 40 : 10); r++) {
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
function findPath(sx, sz, gx, gz, cap = 60000) {
  const s = nearestFree(sx, sz), g = nearestFree(gx, gz); if (s < 0 || g < 0) return [];
  stampC++; heap.length = 0;
  const gcx = g % GN, gcz = (g / GN) | 0;
  const hc = i => { const dx = Math.abs((i % GN) - gcx), dz = Math.abs(((i / GN) | 0) - gcz); return Math.max(dx, dz) + 0.4142 * Math.min(dx, dz); };
  gS[s] = 0; fS[s] = hc(s); seen[s] = stampC; came[s] = -1; hpush(s); let it = 0;
  while (heap.length && it++ < cap) {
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
      let hit = false, ground = false, gy = 0;
      if (ax === 1 && g.y < GR + (gy = hAt(g.x, g.z))) { g.y = GR + gy; hit = ground = true; }
      else if (ax !== 1 && Math.abs(g[k]) > HALF - 0.3) { g[k] = old; hit = true; }
      else for (let i = 0, l = near(g.x, g.z); i < l.length; i++) {
        const b = l[i];
        if (g.x > b.minX - GR && g.x < b.maxX + GR && g.z > b.minZ - GR && g.z < b.maxZ + GR && g.y > b.minY - GR && g.y < b.top + GR) { g[k] = old; hit = true; break; }
      }
      if (!hit) continue;
      if (ax === 1 && g.vy < 0) g.land = true;                 // came down on something (the ground, a roof, a crate): a molotov bursts here
      g[vk] = -g[vk] * (ground ? 0.38 : 0.45);
      if (ground && Math.abs(g.vy) < 1.3) g.vy = 0;
      if (ax === 1) { g.vx *= 0.72; g.vz *= 0.72; } else { const o = ax === 0 ? 'vz' : 'vx'; g[o] *= 0.85; }
    }
    if (g.y <= GR + 0.02 + hAt(g.x, g.z)) { const f = Math.exp(-3.5 * h); g.vx *= f; g.vz *= f; }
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
const ITEMS = { med: { name: 'MEDKIT', max: 4, t: 6 }, band: { name: 'BANDAGE', max: 10, t: 3.5 }, nade: { name: 'FRAG GRENADE', max: 4 }, smoke: { name: 'SMOKE GRENADE', max: 3 }, molo: { name: 'MOLOTOV', max: 2 }, vest: { name: 'VEST' }, helm: { name: 'HELMET' } };
/* smoke grenade: pops SMOKE_FUSE s after the throw, the cloud grows for SMOKE_GROW s, lasts SMOKE_TIME s and thins out over the last SMOKE_FADE s */
const SMOKE_R = 5.4, SMOKE_TIME = 28, SMOKE_FUSE = 1.8, SMOKE_GROW = 2.5, SMOKE_FADE = 4;
/* molotov: bursts where it lands (or MOLO_FUSE s after the throw, whichever comes first); the fire burns MOLO_TIME s on a disc of radius MOLO_R and shrinks over the last MOLO_FADE s */
const MOLO_R = 3.3, MOLO_TIME = 9, MOLO_FUSE = 4, MOLO_FADE = 1.8;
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

const mapDef = id => ({ info: MAP_INFO[id], height: MAPS[id] && MAPS[id].height, island: MAPS[id] && MAPS[id].island || null });

/* ================= BINARY MESSAGES (the two hot paths, 30 a second each way) ================= */
/* JSON for these cost ~600 bytes a snapshot; binary ~210. All little-endian. Everything else stays JSON.
   Snapshot (server -> client), kind 1:
     head 13 B: u8 kind, u32 t (ms), u16 time left (x10), u16 score blue, u16 score red (Classic: players alive, squads left), u8 entities, u8 grenades
     entity 27 B: u32 id, i16 x (x80), i16 y (cm), i16 z (x80: reaches +-409 m), u16 yaw (0..2pi), i16 pitch (x10000), i8 lean (x100), u8 speed (x10), u8 hp,
                  u8 bits (1 alive, 2-4 pose<<1, 8 spawn protection, 16.. flags<<4), u8 weapon, u16 ep, u16 kills, u16 deaths,
                  u8 air (Classic: 0 on the ground, 1 in the plane, 2 free fall, 3 parachute) | view << 2, u8 rounds in the magazine (255 = not known)
                  view = how this player sees the game, for whoever watches them: 1 third person, 2 aiming down the sights, 4 / 8 / 12 grenade / smoke / molotov in the hand
     grenade 11 B: u32 id, i16 x, i16 y, i16 z (same scales), u8 kind (0 frag, 1 smoke, 2 molotov)
   unpackSnap returns the same shape the JSON snapshot had: { type: 's', t, tl, sc, e: [[id, x, y, z, yaw, hp, alive, pose, kills, deaths,
   speed, ep, lean, pitch, weapon, prot, flags, air, view, rounds]], g: [[id, x, y, z, kind]] }, so the code that reads it doesn't care which one came.
   Position (client -> server), kind 2, 28 B: u8 kind, u16 ep, f32 x, f32 y, f32 z, f32 yaw, i16 pitch (x10000), i16 vx, i16 vz (x100), u8 pose (+ air state << 2, view << 4), i8 lean (x100), u8 rounds in the magazine */
const SNAP_HEAD = 13, SNAP_ENT = 27, XZ = 80, SNAP_NADE = 11, ST_LEN = 28;
const i16 = v => clamp(Math.round(v), -32768, 32767), u16 = v => clamp(Math.round(v), 0, 65535), u8 = v => clamp(Math.round(v), 0, 255), i8 = v => clamp(Math.round(v), -128, 127);
function packSnap(t, tl, sc, ents, nades) {
  const ne = Math.min(ents.length, 255), ng = Math.min(nades.length, 255), buf = new ArrayBuffer(SNAP_HEAD + ne * SNAP_ENT + ng * SNAP_NADE), d = new DataView(buf);
  d.setUint8(0, 1); d.setUint32(1, Math.max(0, Math.round(t * 1000)) >>> 0, true); d.setUint16(5, u16(tl * 10), true); d.setUint16(7, u16(sc[0]), true); d.setUint16(9, u16(sc[1]), true);
  d.setUint8(11, ne); d.setUint8(12, ng);
  let o = SNAP_HEAD;
  for (let i = 0; i < ne; i++, o += SNAP_ENT) {
    const a = ents[i];
    d.setUint32(o, a[0] >>> 0, true); d.setInt16(o + 4, i16(a[1] * XZ), true); d.setInt16(o + 6, i16(a[2] * 100), true); d.setInt16(o + 8, i16(a[3] * XZ), true);
    d.setUint16(o + 10, Math.round(((a[4] % TAU) + TAU) % TAU / TAU * 65536) & 0xffff, true);
    d.setInt16(o + 12, i16(a[13] * 10000), true); d.setInt8(o + 14, i8(a[12] * 100)); d.setUint8(o + 15, u8(a[10] * 10)); d.setUint8(o + 16, u8(a[5]));
    d.setUint8(o + 17, (a[6] ? 1 : 0) | (a[7] & 3) << 1 | (a[15] ? 8 : 0) | (a[16] & 15) << 4); d.setUint8(o + 18, u8(a[14]));
    d.setUint16(o + 19, a[11] & 0xffff, true); d.setUint16(o + 21, u16(a[8]), true); d.setUint16(o + 23, u16(a[9]), true); d.setUint8(o + 25, a[17] & 3 | (a[18] & 15) << 2); d.setUint8(o + 26, u8(a[19]));
  }
  for (let i = 0; i < ng; i++, o += SNAP_NADE) {
    const g = nades[i];
    d.setUint32(o, g[0] >>> 0, true); d.setInt16(o + 4, i16(g[1] * XZ), true); d.setInt16(o + 6, i16(g[2] * 100), true); d.setInt16(o + 8, i16(g[3] * XZ), true); d.setUint8(o + 10, g[4] & 3);
  }
  return new Uint8Array(buf);
}
function unpackSnap(d) {
  if (d.byteLength < SNAP_HEAD || d.getUint8(0) !== 1) return null;
  const ne = d.getUint8(11), ng = d.getUint8(12); if (d.byteLength < SNAP_HEAD + ne * SNAP_ENT + ng * SNAP_NADE) return null;
  const m = { type: 's', t: d.getUint32(1, true) / 1000, tl: d.getUint16(5, true) / 10, sc: [d.getUint16(7, true), d.getUint16(9, true)], e: [], g: [] };
  let o = SNAP_HEAD;
  for (let i = 0; i < ne; i++, o += SNAP_ENT) {
    const yaw = d.getUint16(o + 10, true) / 65536 * TAU, b = d.getUint8(o + 17), av = d.getUint8(o + 25);
    m.e.push([d.getUint32(o, true), d.getInt16(o + 4, true) / XZ, d.getInt16(o + 6, true) / 100, d.getInt16(o + 8, true) / XZ, yaw > Math.PI ? yaw - TAU : yaw,
      d.getUint8(o + 16), b & 1, (b >> 1) & 3, d.getUint16(o + 21, true), d.getUint16(o + 23, true), d.getUint8(o + 15) / 10, d.getUint16(o + 19, true),
      d.getInt8(o + 14) / 100, d.getInt16(o + 12, true) / 10000, d.getUint8(o + 18), (b >> 3) & 1, b >> 4, av & 3, av >> 2, d.getUint8(o + 26)]);
  }
  for (let i = 0; i < ng; i++, o += SNAP_NADE) m.g.push([d.getUint32(o, true), d.getInt16(o + 4, true) / XZ, d.getInt16(o + 6, true) / 100, d.getInt16(o + 8, true) / XZ, d.getUint8(o + 10)]);
  return m;
}
function packSt(s) {
  const buf = new ArrayBuffer(ST_LEN), d = new DataView(buf);
  d.setUint8(0, 2); d.setUint16(1, s.ep & 0xffff, true); d.setFloat32(3, s.x, true); d.setFloat32(7, s.y, true); d.setFloat32(11, s.z, true); d.setFloat32(15, s.yaw, true);
  d.setInt16(19, i16(s.pitch * 10000), true); d.setInt16(21, i16(s.vx * 100), true); d.setInt16(23, i16(s.vz * 100), true); d.setUint8(25, u8(s.c)); d.setInt8(26, i8(s.l * 100)); d.setUint8(27, s.am == null ? 255 : u8(s.am));
  return buf;
}
function unpackSt(d) {
  if (d.byteLength < ST_LEN || d.getUint8(0) !== 2) return null;
  return { type: 'st', ep: d.getUint16(1, true), x: d.getFloat32(3, true), y: d.getFloat32(7, true), z: d.getFloat32(11, true), yaw: d.getFloat32(15, true),
    pitch: d.getInt16(19, true) / 10000, vx: d.getInt16(21, true) / 100, vz: d.getInt16(23, true) / 100, c: d.getUint8(25), l: d.getInt8(26) / 100, am: d.getUint8(27) };
}
return { hash2, modelPose, treePose, TREE_KIND, rayTrunk, rayShape, raySheet, rayBox, get HALF() { return HALF; }, get sea() { return SEA; }, get island() { return curMap && mapCache[curMap].island; }, get shapes() { return mapCache[curMap].shapes; }, SWIM_D, near, STEP, boxes, trees, buildings, MAP_INFO, MAP_IDS, MODES, MODE, mapData, mapDef, setMap, heightAt: hAt, hfSample, get map() { return curMap; }, get spawnZ() { return SPAWNZ; }, clamp, angDiff, TAU, rayBox, rayWorld, hasLOS, resolve, groundAt, ceilingAt, cellOf, blockedAt: (x, z) => grid[cellOf(x, z)] === 1, lineClear, hitEnt, worldShot, findPath, POIS, grenadeStep, LEAN_EYE, LEAN_HIT, LEAN_BODY, LEAN_TILT, POSE_H, eyeH, midH, WEAPONS, WIDX, NADE_SPEED, NADE_TOTAL,
  packSnap, unpackSnap, packSt, unpackSt, AMMO, ITEMS, itemName, SMOKE_R, SMOKE_TIME, SMOKE_FUSE, SMOKE_GROW, SMOKE_FADE, smokeRadius, smokeBlocks, MOLO_R, MOLO_TIME, MOLO_FUSE, MOLO_FADE };
});
