/* SAINT MARTIN — the map of the Classic (battle royale) mode, after the real island (Narikel Jinjira, Bangladesh): a long coral island of coconut palms, a wide north with the
   jetty and the bazar, the narrow Golachipa in the middle, Dakshin Para in the south and little Chera Dip behind a strip of shallow water. ~620 m from end to end.
   Loaded by shared.js on both sides (browser: window.StMartin, Node: require). No rendering here: the data in `island` tells island.js what to draw,
   the boxes made with api.B are what you bump into / shoot at. Same numbers on every machine (integer noise and a seeded random only). */
(function (root, factory) { if (typeof module === 'object' && module.exports) module.exports = factory(); else root.StMartin = factory(); })(typeof self !== 'undefined' ? self : this, function () {
'use strict';
return function (U) {                                               // U = { fbm2, sstep, clamp, srand, B, buildings, trees, POIS, hAt }
const { fbm2, sstep, clamp, srand, B } = U, HALF = 360, SEA = 2.0, WADE = SEA - 0.95;      // WADE: the deepest sea floor you can still stand on (water to the chest)
const rnd = (a, b) => a + srand() * (b - a), pick = a => a[Math.min(a.length - 1, (srand() * a.length) | 0)];

/* ---- shape: a spine [z, x of the middle, half width], plus round islets ---- */
const SPINE = [[-332, -12, 0], [-318, -11, 36], [-300, -9, 66], [-268, -6, 104], [-222, 0, 128], [-172, 5, 118], [-132, 10, 88], [-97, 14, 56], [-66, 16, 41], [-34, 15, 49], [10, 8, 73], [56, 0, 83], [100, -4, 71], [140, -4, 49], [172, 0, 41], [202, 6, 47], [226, 10, 36], [246, 14, 16], [256, 15, 0]];
const ISLETS = [[20, 296, 27, 21], [-14, 316, 15, 12], [44, 322, 11, 9]];
function shore(x, z) {                                              // metres inland (> 0) or out at sea (< 0), roughly
  let d = -60;
  const n0 = SPINE[1], n1 = SPINE[SPINE.length - 2];                 // both ends are rounded off (half ellipses)
  if (z <= n0[0]) d = Math.max(d, (1 - Math.hypot((x - n0[1]) / n0[2], (z - n0[0]) / (n0[0] - SPINE[0][0]))) * n0[2]); else if (z >= n1[0]) d = Math.max(d, (1 - Math.hypot((x - n1[1]) / n1[2], (z - n1[0]) / (SPINE[SPINE.length - 1][0] - n1[0]))) * n1[2]);
  else for (let i = 2; i < SPINE.length - 1; i++) if (z < SPINE[i][0]) {
    const a = SPINE[i - 1], b = SPINE[i], t = (z - a[0]) / (b[0] - a[0]), s = t * t * (3 - 2 * t), w = a[2] + (b[2] - a[2]) * s, cx = a[1] + (b[1] - a[1]) * s;
    d = Math.max(d, w - Math.abs(x - cx)); break;
  }
  for (const [ix, iz, rx, rz] of ISLETS) d = Math.max(d, (1 - Math.hypot((x - ix) / rx, (z - iz) / rz)) * Math.min(rx, rz));
  return d + (fbm2(x * 0.021 + 40, z * 0.021 + 40, 3) - 0.5) * 26 + (fbm2(x * 0.09 + 9, z * 0.09 + 3, 2) - 0.5) * 5;
}

/* ---- ways and fields (drawn on the ground, kept free of trees) ---- */
const PATHS = [
  [[-6, -300], [0, -255], [6, -214], [8, -165], [12, -125], [16, -90], [17, -60], [14, -30], [8, 10], [2, 55], [-2, 100], [-2, 140], [2, 170], [6, 200], [11, 232]],
  [[6, -214], [60, -214], [116, -214]], [[8, -165], [-50, -168], [-104, -172]], [[0, -255], [-55, -245], [-82, -212], [-50, -168]], [[12, -125], [60, -150], [84, -184], [60, -214]], [[8, 10], [54, 16]], [[2, 55], [-54, 62]], [[0, -255], [52, -262]],
];
const FIELDS = [[44, -181, 22, 14], [-28, -200, 24, 18], [-34, 22, 22, 26], [34, 66, 22, 26], [-30, -118, 18, 16]];      // watermelon and rice plots [x, z, w, d]
function pathDist(x, z) {
  let best = 99; for (const P of PATHS) for (let i = 1; i < P.length; i++) {
    const a = P[i - 1], b = P[i], dx = b[0] - a[0], dz = b[1] - a[1], t = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz), 0, 1), d = Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t); if (d < best) best = d;
  } return best;
}

/* ---- places (names on the map; houses are scattered around them) ---- */
const PLACES = [
  { n: 'JETTY GHAT', b: 'জেটি ঘাট', x: 128, z: -214 }, { n: 'BAZAR', b: 'বাজার', x: 62, z: -214 }, { n: 'UTTAR PARA', b: 'উত্তর পাড়া', x: 8, z: -276 }, { n: 'WEST BEACH RESORT', b: 'পশ্চিম বিচ', x: -92, z: -186 },
  { n: 'MAJHER PARA', b: 'মাঝের পাড়া', x: 44, z: -140 }, { n: 'CYCLONE SHELTER', b: 'আশ্রয়কেন্দ্র', x: -14, z: -146 }, { n: 'GOLACHIPA', b: 'গলাচিপা', x: 16, z: -62 }, { n: 'SCHOOL', b: 'স্কুল', x: 36, z: 28 },
  { n: 'KEYA BON', b: 'কেয়া বন', x: -44, z: 74 }, { n: 'DAKSHIN PARA', b: 'দক্ষিণ পাড়া', x: 4, z: 112 }, { n: 'COAST GUARD', b: 'কোস্ট গার্ড', x: 6, z: 200 }, { n: 'CHERA DIP', b: 'ছেঁড়া দ্বীপ', x: 20, z: 298 },
];

/* ---- houses: worked out first (the ground is levelled under them) ---- */
const houses = [], pads = [];
function raw(x, z) {                                                // the natural ground
  const d = shore(x, z);
  if (d < 0) { const reef = fbm2(x * 0.05 + 7, z * 0.05 + 2, 3) - 0.5; let h = SEA + d * 0.052 + reef * Math.min(1.1, -d * 0.05); const sb = 1 - Math.hypot((x - 17) / 30, (z - 268) / 30); if (sb > 0) h = Math.max(h, SEA - 0.62 + sb * 0.25 + reef * 0.4); return Math.max(0.02, Math.min(h, SEA - 0.02)); }      // reef flat, and the sand bar you can wade across to Chera Dip
  const beach = sstep(0, 17, d), dune = sstep(11, 18, d) * (1 - sstep(18, 30, d)), inl = sstep(18, 46, d);
  return SEA - 0.02 + beach * 1.15 + dune * (0.35 + 0.6 * fbm2(x * 0.06, z * 0.06, 2)) + inl * (0.25 + 1.5 * fbm2(x * 0.017 + 3, z * 0.017 + 8, 3)) + (fbm2(x * 0.22, z * 0.22, 2) - 0.5) * 0.16 * beach;
}
function pad(x, z, w, d, y, soft = 5) { const p = { x, z, w: w / 2 + 0.9, d: d / 2 + 0.9, y: y === undefined ? raw(x, z) : y, soft }; pads.push(p); return p.y; }
function free(x, z, w, d, gap = 3, way = 1.6) {
  if (shore(x, z) < 12 + Math.max(w, d) / 2) return false;
  for (const h of houses) if (Math.abs(h.x - x) < (h.w + w) / 2 + gap && Math.abs(h.z - z) < (h.d + d) / 2 + gap) return false;
  for (const f of FIELDS) if (Math.abs(f[0] - x) < (f[2] + w) / 2 + 1 && Math.abs(f[1] - z) < (f[3] + d) / 2 + 1) return false;
  for (const [ox, oz] of [[0, 0], [-w / 2, -d / 2], [w / 2, -d / 2], [-w / 2, d / 2], [w / 2, d / 2]]) if (pathDist(x + ox, z + oz) < way) return false;
  return true;
}
const add = h => { h.y = pad(h.x, h.z, h.w + (h.porch ? 3 : 0), h.d + (h.porch ? 3 : 0)); houses.push(h); return h; };
const toPath = (x, z) => { let b = 'S', bd = 1e9; for (const [k, dx, dz] of [['N', 0, -1], ['S', 0, 1], ['E', 1, 0], ['W', -1, 0]]) { const d = pathDist(x + dx * 7, z + dz * 7); if (d < bd) { bd = d; b = k; } } return b; };
function village(x, z, rx, rz, n, kinds) {
  for (let i = 0, t = 0; i < n && t < 400; t++) {
    const a = srand() * 6.2832, r = Math.sqrt(srand()), hx = Math.round(x + Math.cos(a) * r * rx), hz = Math.round(z + Math.sin(a) * r * rz), k = pick(kinds);
    const [w, d] = k === 'cottage' ? [6, 6] : k === 'brick' ? pick([[10, 8], [8, 8], [12, 8]]) : k === 'hut' ? pick([[6, 6], [6, 8]]) : pick([[8, 6], [10, 6], [8, 8], [6, 8]]);
    if (!free(hx, hz, w, d)) continue; i++;
    add({ kind: k, x: hx, z: hz, w, d, h: k === 'brick' ? 3.0 : k === 'hut' ? 2.4 : 2.6, door: toPath(hx, hz), col: (srand() * 4) | 0, porch: k === 'cottage' || srand() < 0.35 });
  }
}
let laid = false;
function layout() {
  if (laid) return; laid = true; U.reseed(20713);
  add({ kind: 'shelter', x: -16, z: -146, w: 20, d: 10, h: 3.3 });
  add({ kind: 'resort', x: -84, z: -190, w: 18, d: 10, h: 3.1 }); add({ kind: 'resort', x: 40, z: -276, w: 18, d: 10, h: 3.1 });
  add({ kind: 'school', x: 38, z: 30, w: 26, d: 8, h: 3.2, door: 'N' }); add({ kind: 'brick', x: 34, z: 8, w: 10, d: 8, h: 3, door: 'S', col: 0, sign: ['হাসপাতাল', 'HOSPITAL'] });
  add({ kind: 'brick', x: -6, z: 198, w: 12, d: 8, h: 3, door: 'E', col: 0, sign: ['কোস্ট গার্ড', 'COAST GUARD'] }); add({ kind: 'tower', x: 24, z: 208, w: 6, d: 6, h: 4.2 }); add({ kind: 'tower', x: 104, z: -190, w: 6, d: 6, h: 4.2 }); add({ kind: 'tower', x: 20, z: 296, w: 6, d: 6, h: 4.2 });
  for (let i = 0; i < 9; i++) for (const s of [-1, 1]) { const x = 24 + i * 9 + (s > 0 ? 3 : 0); if (free(x, -214 + s * 8, 6, 6, 1.4, 2.2)) add({ kind: 'shop', x, z: -214 + s * 8, w: 6, d: 6, h: 2.7, door: s > 0 ? 'N' : 'S', col: (srand() * 5) | 0, sign: SHOPS[(i * 2 + (s > 0 ? 1 : 0)) % SHOPS.length] }); }
  for (let i = 0; i < 6; i++) { const x = -110 + (i % 2) * 11, z = -168 + (i >> 1) * 11 - (i > 3 ? 48 : 0); if (free(x, z, 6, 6, 2)) add({ kind: 'cottage', x, z, w: 6, d: 6, h: 2.6, door: 'W', col: 0, porch: true }); }
  village(4, -278, 74, 24, 16, ['tin', 'tin', 'hut', 'brick']); village(52, -146, 36, 24, 13, ['tin', 'hut', 'brick', 'tin']); village(-54, -140, 30, 18, 7, ['hut', 'tin', 'cottage']); village(-62, -226, 34, 24, 7, ['tin', 'cottage', 'brick']);
  village(18, -60, 18, 34, 6, ['tin', 'hut']); village(8, 8, 46, 34, 7, ['tin', 'brick', 'hut']); village(-2, 108, 46, 32, 16, ['tin', 'hut', 'tin', 'brick']); village(6, 176, 24, 26, 6, ['hut', 'tin']); village(-40, 66, 26, 18, 3, ['hut']);
  pad(118, -214, 16, 8, 3.55, 9);                                   // where the jetty begins
}
const SHOPS = [['চা স্টল', 'TEA STALL'], ['শুঁটকি ঘর', 'DRY FISH'], ['নারিকেল জিঞ্জিরা', 'RESTAURANT'], ['ডাব ঘর', 'GREEN COCONUT'], ['মুদি দোকান', 'GROCERY'], ['ঝিনুক মার্কেট', 'SHELL GIFTS'], ['ফার্মেসি', 'PHARMACY'], ['সাইকেল ভাড়া', 'CYCLE RENT'], ['মাছ বাজার', 'FISH MARKET']];

let bins = null;                                                    // pads by 16 m squares: the height function is asked half a million times
function height(x, z) {
  layout(); if (!bins) { bins = new Map(); for (const p of pads) for (let i = Math.floor((p.x - p.w - p.soft) / 16); i <= Math.floor((p.x + p.w + p.soft) / 16); i++) for (let j = Math.floor((p.z - p.d - p.soft) / 16); j <= Math.floor((p.z + p.d + p.soft) / 16); j++) { const k = i * 1000 + j; if (!bins.has(k)) bins.set(k, []); bins.get(k).push(p); } }
  let h = raw(x, z); const l = bins.get(Math.floor(x / 16) * 1000 + Math.floor(z / 16));
  if (l) for (const p of l) { const o = Math.hypot(Math.max(0, Math.abs(x - p.x) - p.w), Math.max(0, Math.abs(z - p.z) - p.d)); if (o < p.soft) h += (p.y - h) * (1 - sstep(0, p.soft, o)); }
  return h;
}

/* ---- building it ---- */
const island = { SEA, WADE, PATHS, FIELDS, PLACES, houses, roofs: [], signs: [], props: [], palms: [], trees: [], keya: [], shrubs: [], rocks: [], boats: [], posts: [], frames: [], loot: [], racks: [], lamps: [], jetty: null, shore, pathDist, isLand: (x, z) => shore(x, z) > 4 };
const T = 0.2;                                                      // wall thickness
/* one wall with openings [middle, width, from, to] (from 0 = a door); along x when z1 = z2 */
function wall(x1, z1, x2, z2, y, h, mat, ops = []) {
  const ax = z1 === z2, a = ax ? x1 : z1, b = ax ? x2 : z2, fix = ax ? z1 : x1; let cur = a;
  const seg = (s, e, y0, y1) => { if (e - s > 0.02 && y1 - y0 > 0.02) { if (ax) B((s + e) / 2, fix, e - s, T, y1, mat, 2, y0); else B(fix, (s + e) / 2, T, e - s, y1, mat, 2, y0); } };
  for (const [c, w, o0, o1] of ops.slice().sort((p, q) => p[0] - q[0])) {
    seg(cur, c - w / 2, y, y + h); if (o0 > 0) seg(c - w / 2, c + w / 2, y, y + o0); seg(c - w / 2, c + w / 2, y + o1, y + h); cur = c + w / 2;
    island.frames.push({ x: ax ? c : fix, z: ax ? fix : c, ax, w, y0: y + o0, y1: y + o1, door: o0 === 0 });
  }
  seg(cur, b, y, y + h);
}
const rail = (x, z, sx, sz, y0, y1) => { B(x, z, sx, sz, y1, 'rail', 1, y0); const l = U.boxes[U.boxes.length - 1]; l.rail = true; };
const box = (x, z, sx, sz, y0, y1, mat) => B(x, z, sx, sz, y1, mat, 2, y0);
const HB = { crate: [0.82, 0.41, 0.35], barrel: [0.56, 0.56, 0.88], table: [2.4, 1.1, 0.96], chair: 0, basket: 0, tyre: 0, buoy: 0, bench: [1.16, 0.5, 0.5] };     // solid props [x, z, height]
function prop(k, x, z, y, rot = 0, s = 1) { island.props.push({ k, x, y, z, rot, s }); const b = HB[k]; if (b) { const q = Math.abs(Math.round(rot / (Math.PI / 2))) % 2; box(x, z, (q ? b[1] : b[0]) * s, (q ? b[0] : b[1]) * s, y, y + b[2] * s, null); U.boxes[U.boxes.length - 1].visual = false; } }
const lootAt = (x, y, z, w) => island.loot.push({ x, y, z, w });
const doorC = (c, off = 0) => Math.floor(c + off) + 0.5;            // doors sit on the middle of a 1 m square: the bots' walking grid sees them
function shell(h, mat, o = {}) {                                    // four walls: door (and window) on the door side, windows elsewhere
  const { x, z, w, d, y } = h, x0 = x - w / 2, x1 = x + w / 2, z0 = z - d / 2, z1 = z + d / 2, H = h.h, win = (c, k = 1.1) => [c, k, 1.0, 2.0], S = { N: [], S: [], E: [], W: [] };
  for (const k of ['N', 'S', 'E', 'W']) {
    const lx = k === 'N' || k === 'S', c = lx ? x : z, L = lx ? w : d;
    if (k === h.door) { const dc = doorC(c, L > 7 ? -1.5 : -0.5); S[k].push([dc, 1.5, 0, 2.15]); if (L > 7) S[k].push(win(dc + 3)); }
    else if (h.back && k === h.back) S[k].push([doorC(c), 1.5, 0, 2.15]);
    else if (L >= 6) { if (L >= 10) S[k].push(win(c - L / 4), win(c + L / 4)); else S[k].push(win(c)); }
  }
  h.y0 = y; h.y = y + 0.14; box(x, z, w + 0.5, d + 0.5, y - 0.6, h.y, 'w_conc');
  wall(x0, z0, x1, z0, h.y, H, mat, S.N); wall(x0, z1, x1, z1, h.y, H, mat, S.S); wall(x0, z0, x0, z1, h.y, H, mat, S.W); wall(x1, z0, x1, z1, h.y, H, mat, S.E);
  U.buildings.push({ cx: x, cz: z, w, d, h: H, t: T, N: [], S: [], E: [], W: [], island: true });
}
function inside(h, y, n, wgt, x = h.x, z = h.z, w = h.w, d = h.d) { for (let i = 0; i < n; i++) lootAt(x + rnd(-w / 2 + 0.9, w / 2 - 0.9), y, z + rnd(-d / 2 + 0.9, d / 2 - 0.9), wgt); }
function furnish(h) {                                               // a few things against the walls, away from the door
  const s = h.door === 'N' ? 1 : -1, ns = h.door === 'N' || h.door === 'S', n = 1 + ((srand() * 3) | 0);
  for (let i = 0; i < n; i++) {
    const k = pick(['crate', 'crate', 'table', 'barrel', 'chair', 'basket', 'bench']), e = 0.75; let px, pz, r = 0;
    if (ns) { pz = h.z + s * (h.d / 2 - e); px = h.x + (i - (n - 1) / 2) * 2.3; } else { px = h.x + (h.door === 'W' ? 1 : -1) * (h.w / 2 - e); pz = h.z + (i - (n - 1) / 2) * 2.3; r = Math.PI / 2; }
    if (Math.abs(px - h.x) > h.w / 2 - 0.5 || Math.abs(pz - h.z) > h.d / 2 - 0.5) continue; prop(k, px, pz, h.y, r);
  }
}
/* stairs: n steps of 0.3 m from (x, z) in direction (dx, dz), w wide */
function stairs(x, z, dx, dz, n, y, w, run = 0.34) { for (let i = 0; i < n; i++) { const cx = x + dx * run * (i + 0.5), cz = z + dz * run * (i + 0.5); box(cx, cz, dx ? run : w, dz ? run : w, Math.max(y - 0.4, y + 0.3 * (i + 1) - 0.62), y + 0.3 * (i + 1), 'w_conc'); } }

function build() {
  layout(); U.reseed(90210); const at = U.hAt;
  for (const k of ['roofs', 'signs', 'props', 'palms', 'trees', 'keya', 'shrubs', 'rocks', 'boats', 'posts', 'frames', 'loot', 'racks', 'lamps']) island[k].length = 0;
  for (const h of houses) {
    const { x, z, w, d } = h; if (h.y0 !== undefined) h.y = h.y0;
    if (h.kind === 'shelter' || h.kind === 'resort') {
      const F = h.h, y = h.y, g = y + 0.14, x0 = x - w / 2, x1 = x + w / 2, z0 = z - d / 2, z1 = z + d / 2, m = h.kind === 'shelter' ? 'w_yellow' : 'w_plaster', top = g + F, top2 = top + 0.22 + 2.9; h.y0 = y; h.y = g;
      box(x, z, w + 0.6, d + 0.6, y - 0.6, g, 'w_conc');
      if (h.kind === 'shelter') { for (let i = 0; i < 5; i++) for (const s of [-1, 0, 1]) box(x0 + 0.4 + i * (w - 0.8) / 4, z + s * (d / 2 - 0.4), 0.45, 0.45, g, top, 'w_conc'); inside(h, g, 6, 1.2); }      // open ground floor on pillars, as they are built there
      else { wall(x0, z0, x1, z0, g, F, m, [[doorC(x - 6), 1.5, 0, 2.15], [x, 1.4, 1, 2], [doorC(x + 5), 1.5, 0, 2.15]]); wall(x0, z1, x1, z1, g, F, m, [[doorC(x - 1), 1.5, 0, 2.15], [x - 6, 1.4, 1, 2], [x + 6, 1.4, 1, 2]]); wall(x0, z0, x0, z1, g, F, m, [[z, 1.4, 1, 2]]); wall(x1, z0, x1, z1, g, F, m, [[z, 1.4, 1, 2]]); wall(x - 3, z0, x - 3, z1, g, F, m, [[doorC(z), 1.5, 0, 2.15]]); wall(x + 3, z0, x + 3, z1, g, F, m, [[doorC(z), 1.5, 0, 2.15]]); inside(h, g, 9, 2.2); }
      box(x, z, w + 0.3, d + 0.3, top, top + 0.22, 'w_conc'); const f = top + 0.22, bal = 1.8;                                  // first floor: a gallery along the south side, rooms behind it
      box(x, z1 + bal / 2 + 0.15, w + 0.3, bal, top, f, 'w_conc'); for (let i = 0; i < 5; i++) box(x0 + 0.2 + i * (w - 0.4) / 4, z1 + bal, 0.25, 0.25, y - 0.4, top, 'w_conc');
      wall(x0, z0, x1, z0, f, 2.9, m, [[x - w / 3, 1.4, 1, 2], [x, 1.4, 1, 2], [x + w / 3, 1.4, 1, 2]]); wall(x0, z1, x1, z1, f, 2.9, m, [[doorC(x - 6), 1.5, 0, 2.15], [x + 1, 1.4, 1, 2], [doorC(x + 5), 1.5, 0, 2.15]]); wall(x0, z0, x0, z1, f, 2.9, m, [[z, 1.4, 1, 2]]); wall(x1, z0, x1, z1, f, 2.9, m, [[z, 1.4, 1, 2]]); wall(x, z0, x, z1, f, 2.9, m, [[doorC(z), 1.5, 0, 2.15]]);
      const n = Math.round((f - y) / 0.3), run = n * 0.34; stairs(x1 + 0.15 + run, z1 + bal / 2 + 0.15, -1, 0, n, f - n * 0.3, 1.7);      // stairs up to the gallery from the east
      rail(x, z1 + bal + 0.12, w + 0.3, 0.08, f, f + 1); rail(x0 - 0.1, z1 + bal / 2 + 0.15, 0.08, bal, f, f + 1);
      box(x, z, w + 0.9, d + 0.9, top2, top2 + 0.22, 'w_conc'); box(x, z1 + bal / 2 + 0.3, w + 0.9, bal, top2, top2 + 0.22, 'w_conc'); inside(h, f, 9, 2.6);
      island.signs.push({ x, y: top + 0.65, z: z1 + bal + 0.2, face: 'S', w: 7, h: 0.8, t: h.kind === 'shelter' ? ['ঘূর্ণিঝড় আশ্রয়কেন্দ্র', 'CYCLONE SHELTER'] : x < 0 ? ['নীল দিগন্ত রিসোর্ট', 'NIL DIGANTA RESORT'] : ['প্রবাল রিসোর্ট', 'PROBAL RESORT'], bg: h.kind === 'shelter' ? '#1c5c3c' : '#17507a' });
      U.buildings.push({ cx: x, cz: z, w, d, h: top2 - g, t: T, N: [], S: [], E: [], W: [], island: true }); prop('table', x - 6, z - 2, f, 0); prop('chair', x + 6, z - 2, f, 2.1); prop('crate', x + 8, z - 3.6, g, 0); prop('barrel', x - 8, z - 3.8, g, 0);
      continue;
    }
    if (h.kind === 'tower') {                                       // look-out: a platform on concrete legs, one flight of stairs, a tin roof
      const y = h.y, n = 12, f = y + n * 0.3; h.y0 = y; for (const a of [-1, 1]) for (const b of [-1, 1]) box(x + a * 1.9, z + b * 1.9, 0.35, 0.35, y - 0.5, f + 2.4, 'w_conc');
      box(x, z, 4.4, 4.4, f - 0.22, f, 'w_conc'); stairs(x + 0.9, z + 2.2 + n * 0.34, 0, -1, n, y, 1.4); rail(x, z - 2.15, 4.4, 0.08, f, f + 1); rail(x - 2.15, z, 0.08, 4.4, f, f + 1); rail(x + 2.15, z, 0.08, 4.4, f, f + 1); rail(x - 1, z + 2.15, 2.3, 0.08, f, f + 1);
      island.roofs.push({ k: 'gable', x, z, w: 5.4, d: 5.4, y: f + 2.4, rise: 0.9, ax: true, mat: 'tinrust' }); B(x, z, 5, 5, f + 2.6, null, 2, f + 2.4, false); lootAt(x - 1, f, z - 1, 3); lootAt(x + 0.8, f, z - 0.6, 2); U.buildings.push({ cx: x, cz: z, w: 4.4, d: 4.4, h: 6, t: T, N: [], S: [], E: [], W: [], island: true }); continue;
    }
    if (h.kind === 'school') {
      const y = h.y; h.y0 = y; h.y = y + 0.3; const g = h.y, x0 = x - w / 2, x1 = x + w / 2, z0 = z - d / 2, z1 = z + d / 2, m = 'w_yellow'; box(x, z, w + 0.6, d + 0.6, y - 0.6, g, 'w_conc'); box(x, z0 - 1.3, w + 0.6, 2, y - 0.6, g - 0.04, 'w_conc');
      wall(x0, z0, x1, z0, g, h.h, m, [-1, 0, 1].flatMap(i => [[doorC(x + i * 8.6 - 2), 1.5, 0, 2.15], [x + i * 8.6 + 1.6, 1.8, 1, 2.1]])); wall(x0, z1, x1, z1, g, h.h, m, [-1, 0, 1].flatMap(i => [[x + i * 8.6 - 2, 1.8, 1, 2.1], [x + i * 8.6 + 2, 1.8, 1, 2.1]])); wall(x0, z0, x0, z1, g, h.h, m, []); wall(x1, z0, x1, z1, g, h.h, m, [[doorC(z), 1.5, 0, 2.15]]);
      for (const i of [-1, 1]) wall(x + i * 4.3, z0, x + i * 4.3, z1, g, h.h, m, [[doorC(z, 1), 1.5, 0, 2.15]]); for (let i = 0; i < 6; i++) box(x0 + 0.3 + i * (w - 0.6) / 5, z0 - 2.1, 0.22, 0.22, y - 0.4, g + h.h - 0.3, 'w_conc');
      B(x, z - 1, w + 0.4, d + 2.6, g + h.h + 0.2, null, 2, g + h.h, false); island.roofs.push({ k: 'gable', x, z: z - 1, w: w + 1.4, d: d + 3.6, y: g + h.h - 0.05, rise: 1.7, ax: true, mat: 'tin' }); U.buildings.push({ cx: x, cz: z, w, d, h: h.h, t: T, N: [], S: [], E: [], W: [], island: true });
      for (const i of [-1, 0, 1]) { prop('table', x + i * 8.6 + 1, z + 1, g, 0); prop('bench', x + i * 8.6 + 1, z + 2.4, g, 0); } inside(h, g, 12, 2.4); island.signs.push({ x, y: g + 2.75, z: z0 - 2.25, face: 'N', w: 6.4, h: 0.7, t: ['সেন্ট মার্টিন প্রাথমিক বিদ্যালয়', 'PRIMARY SCHOOL'], bg: '#1c5c3c' }); continue;
    }
    const mat = h.kind === 'brick' ? ['w_plaster', 'w_blue', 'w_yellow', 'w_stone'][h.col] : h.kind === 'hut' || h.kind === 'cottage' ? 'w_bamboo' : h.kind === 'shop' ? ['w_planksblue', 'w_tin', 'w_blue', 'w_planks', 'w_tinworn'][h.col % 5] : ['w_tin', 'w_tinworn', 'w_planks', 'w_planksblue'][h.col % 4];
    if (h.kind === 'shop') {                                        // open front with a counter
      const y = h.y; h.y0 = y; h.y = y + 0.14; const g = h.y, x0 = x - w / 2, x1 = x + w / 2, s = h.door === 'N' ? -1 : 1, zf = z + s * d / 2, zb = z - s * d / 2; box(x, z, w + 0.5, d + 0.5, y - 0.6, g, 'w_conc');
      wall(x0, zf, x1, zf, g, h.h, mat, [[doorC(x, -1), 4 - 0.01, 0, 2.3]]); wall(x0, zb, x1, zb, g, h.h, mat, []); wall(x0, Math.min(zf, zb), x0, Math.max(zf, zb), g, h.h, mat); wall(x1, Math.min(zf, zb), x1, Math.max(zf, zb), g, h.h, mat, srand() < 0.5 ? [[z, 1.1, 1, 2]] : []);
      box(x + 1.6, z + s * 1.5, 0.6, 2.2, g, g + 0.95, 'w_planks'); for (const i of [-1, 1]) island.posts.push({ x: x + i * 2.8, z: zf + s * 1.7, y0: y, y1: g + 2.25 }); island.signs.push({ x, y: g + 2.88, z: zf + s * 1.78, face: h.door, w: 4.6, h: 0.72, t: h.sign, bg: ['#a3271d', '#17507a', '#1c5c3c', '#8a4b10', '#5a2470'][h.col % 5] });
      island.roofs.push({ k: 'awning', x, z: zf + s * 0.95, w: w + 0.3, d: 1.9, y: g + 2.3, s, mat: 'tinrust' }); prop('crate', x - 2.2, z - s * 2.2, g); if (srand() < 0.6) prop('barrel', x + 2.5, zf + s * 0.9, y); if (srand() < 0.6) prop('chair', x - 2.4, zf + s * 1.2, y, rnd(0, 6)); prop('basket', x + 1.6, z + s * 1.2, g + 0.95, 1.57);
      U.buildings.push({ cx: x, cz: z, w, d, h: h.h, t: T, N: [], S: [], E: [], W: [], island: true }); inside(h, g, 4, 2);
    } else {
      h.back = w * d >= 64 ? { N: 'S', S: 'N', E: 'W', W: 'E' }[h.door] : null; shell(h, mat); furnish(h); inside(h, h.y, h.kind === 'brick' ? 6 : 4, h.kind === 'brick' ? 2.4 : 2);
      if (h.porch) { const ns = h.door === 'N' || h.door === 'S', s = h.door === 'N' || h.door === 'W' ? -1 : 1; for (const i of [-1, 1]) island.posts.push(ns ? { x: x + i * (w / 2 - 0.1), z: z + s * (d / 2 + 1.7), y0: h.y0, y1: h.y + 2.1 } : { x: x + s * (w / 2 + 1.7), z: z + i * (d / 2 - 0.1), y0: h.y0, y1: h.y + 2.1 }); island.roofs.push({ k: 'porch', x, z, w, d, y: h.y + h.h, side: h.door, mat: h.kind === 'cottage' || h.kind === 'hut' ? 'thatch' : 'tinworn' }); }
      if (h.sign) { const s = { N: [0, -1], S: [0, 1], E: [1, 0], W: [-1, 0] }[h.door]; island.signs.push({ x: x + s[0] * (w / 2 + 0.16), y: h.y + 2.6, z: z + s[1] * (d / 2 + 0.16), face: h.door, w: 3.6, h: 0.6, t: h.sign, bg: '#17507a' }); }
    }
    const flat = h.kind === 'brick' && h.col !== 3; B(x, z, w + T, d + T, h.y + h.h + (flat ? 0.2 : 0.1), flat ? 'w_conc' : null, 2, h.y + h.h, flat);         // ceiling
    if (flat) { for (const [a, b, sx, sz] of [[0, -1, w + 0.2, 0.15], [0, 1, w + 0.2, 0.15], [-1, 0, 0.15, d + 0.2], [1, 0, 0.15, d + 0.2]]) box(x + a * w / 2, z + b * d / 2, sx, sz, h.y + h.h + 0.2, h.y + h.h + 0.55, 'w_conc'); }
    else island.roofs.push({ k: h.kind === 'cottage' ? 'hip' : 'gable', x, z, w: w + 1.2, d: d + 1.2, y: h.y + h.h - 0.1, rise: h.kind === 'cottage' ? 2.6 : 1.5, ax: w >= d, mat: h.kind === 'cottage' || (h.kind === 'hut' && h.col < 2) ? 'thatch' : ['tin', 'tinworn', 'tinrust', 'tinworn'][h.col % 4] });
  }
  for (const r of island.roofs) if (r.k === 'gable' || r.k === 'hip') {
    const n = Math.ceil(r.rise / 0.37); for (let i = 0; i < n; i++) { const c = 1 - (i + 0.5) / n, hip = r.k === 'hip'; B(r.x, r.z, r.ax && !hip ? r.w : r.w * c, r.ax || hip ? r.d * c : r.d, r.y + r.rise * (i + 0.5) / n + 0.04, null, 2, r.y + r.rise * i / n, false); }
  }
  /* the jetty: a long concrete pier with a wide head, as at the real ghat */
  { const zc = -214, x0 = 112, x1 = 214, y = 3.72, w = 5; box((x0 + x1) / 2, zc, x1 - x0, w, y - 0.35, y, 'w_conc'); box(x1 + 6, zc, 12, 18, y - 0.35, y, 'w_conc');
    for (const s of [-1, 1]) { rail((x0 + 8 + x1) / 2, zc + s * (w / 2 - 0.08), x1 - x0 - 8, 0.1, y, y + 1); rail(x1 + 6, zc + s * 8.95, 12, 0.1, y, y + 1); rail(x1 + 0.05, zc + s * 5.8, 0.1, 6.4, y, y + 1); } rail(x1 + 11.95, zc, 0.1, 18, y, y + 1);
    island.jetty = { zc, x0, x1, y, w, head: [x1 + 6, zc, 12, 18] }; for (let i = 0; i < 5; i++) lootAt(x0 + 14 + i * 21, y, zc + rnd(-1.5, 1.5), 1); for (let i = 0; i < 5; i++) lootAt(x1 + rnd(2, 10), y, zc + rnd(-7, 7), 2);
    prop('crate', x1 + 3, zc - 6, y); prop('crate', x1 + 3.9, zc - 6.1, y, 0.2); prop('barrel', x1 + 9, zc + 6, y); prop('barrel', x1 + 9.7, zc + 6.3, y); prop('tyre', x1 + 11, zc + 3, y + 0.3, 1.57); prop('bench', x0 + 40, zc - 1.9, y, 0); prop('bench', x0 + 70, zc + 1.9, y, 3.1416); for (let i = 0; i < 5; i++) island.lamps.push({ x: x0 + 10 + i * 23, y, z: zc - 2.2 });
    island.signs.push({ x: x0 + 1, y: y + 3.2, z: zc, face: 'W', w: 5.4, h: 1.1, t: ['সেন্ট মার্টিন জেটি ঘাট', 'WELCOME TO SAINT MARTIN'], bg: '#0d4f6e', gate: true }); for (const s of [-1, 1]) box(x0 + 1, zc + s * 2.75, 0.25, 0.25, y - 0.8, y + 3.8, 'w_conc'); }
  /* fishing boats: some pulled up on the sand (solid), some at anchor */
  const boat = (x, z, ax, land, s = 1) => { const y = land ? at(x, z) - 0.12 : SEA - 0.42, L = 10.5 * s, W = 2.7 * s; island.boats.push({ x, y, z, ax, s, col: (srand() * 5) | 0, land }); if (land) { const o = (k, l, w, h) => { B(ax ? x + k * s : x, ax ? z : z + k * s, ax ? l * s : w * s, ax ? w * s : l * s, y + h * s, null, 2, y - 0.5, false); }; o(0, 5.2, 2.5, 1.2); o(3.6, 2, 1.6, 1.75); o(-3.6, 2, 1.6, 1.6); lootAt(ax ? x : x + W / 2 + 0.8, at(x, z), ax ? z + W / 2 + 0.8 : z, 1.3); } };
  let k = 0; for (let t = 0; t < 900 && k < 17; t++) { const z = Math.round(rnd(-300, 236)), e = srand() < 0.72 ? 1 : -1; let x = 15; while (shore(x, z) > 5.5 && Math.abs(x) < 170) x += e; if (Math.abs(z + 214) < 12 && e > 0) continue; if (island.boats.some(b => Math.hypot(b.x - x, b.z - z) < 9)) continue; const d = shore(x, z); if (d < 3.5 || d > 7) continue; boat(x, z, srand() < 0.4, true, rnd(0.85, 1.1)); k++; }
  for (const [x, z] of [[176, -196], [196, -236], [160, -240], [184, -178], [152, -186], [150, -120], [118, -96], [-160, -220], [-140, -110], [96, 40], [104, 84], [74, 170], [-96, 40]]) if (shore(x, z) < -14) boat(x, z, srand() < 0.5, false, rnd(0.9, 1.25));
  /* coral rock: thick on the west and south beaches, everywhere on Chera Dip */
  const RB = { rockA: [[0, -2, 2, 2.1, 1.05], [-0.25, -4, 1.5, 1.1, 0.8], [0.5, 0.25, 1.1, 1.6, 1], [-0.25, 2, 1.6, 2, 0.9]], rockB: [[-3, 0.5, 2, 4, 1.15], [-1, 0.5, 2, 3, 1.15], [1.5, -0.25, 1, 1.6, 0.85], [2.8, 1.25, 2.4, 1.5, 0.85]], rockC: [[0, -0.25, 2, 2.5, 1], [-1.2, 0.25, 0.6, 1.5, 0.9]], stones: [] };
  function rock(x, z, kind, s) { const q = (srand() * 4) | 0, y = at(x, z) - 0.06; island.rocks.push({ k: kind, x, y, z, q, s }); for (const [bx, bz, bw, bd, bh] of RB[kind]) { const c = [1, 0, -1, 0][q], n = [0, 1, 0, -1][q], rx = bx * c + bz * n, rz = -bx * n + bz * c, sw = q % 2; B(x + rx * s, z + rz * s, (sw ? bd : bw) * s, (sw ? bw : bd) * s, y + bh * s, null, 2, y - 1, false); } }
  const clear = (x, z, r) => { for (const h of houses) if (Math.abs(h.x - x) < h.w / 2 + r && Math.abs(h.z - z) < h.d / 2 + r + (h.kind === 'resort' || h.kind === 'shelter' || h.kind === 'tower' ? 4 : 0)) return false; return true; };
  let n = 0; for (let t = 0; t < 9000 && n < 175; t++) {
    const x = rnd(-170, 170), z = rnd(-335, 340), d = shore(x, z); if (d < -15 || d > 9) continue; const west = x < 0, south = z > 150, cd = z > 262; if (srand() > (cd ? 1 : south ? 0.7 : west ? 0.6 : 0.16)) continue;
    if ((Math.abs(z + 214) < 10 && x > 60) || island.boats.some(b => Math.hypot(b.x - x, b.z - z) < 10) || island.rocks.some(r => Math.hypot(r.x - x, r.z - z) < (cd ? 5.5 : 7)) || (cd && Math.hypot(x - 20, z - 302) < 9)) continue;
    rock(x, z, pick(['rockA', 'rockB', 'rockC', 'rockC', 'stones', 'stones']), rnd(0.75, 1.5)); n++;
  }
  for (const [x, z] of [[-30, -96], [44, -96], [-44, 4], [56, 96], [-40, 130], [30, 150], [-64, -160], [84, -240], [-24, -316], [-90, -262], [66, -120]]) if (clear(x, z, 5) && pathDist(x, z) > 6) rock(x, z, 'rockC', rnd(1.5, 1.9));     // inland cover
  /* plants */
  const taken = new Map(), key = (x, z) => Math.floor(x / 6) * 1000 + Math.floor(z / 6), near = (x, z, r) => { for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const p of taken.get(key(x + i * 6, z + j * 6)) || []) if (Math.hypot(p[0] - x, p[1] - z) < r) return true; return false; }, put = (x, z) => { const q = key(x, z); if (!taken.has(q)) taken.set(q, []); taken.get(q).push([x, z]); };
  const inField = (x, z, m) => FIELDS.some(f => Math.abs(f[0] - x) < f[2] / 2 + m && Math.abs(f[1] - z) < f[3] / 2 + m), offBoat = (x, z) => !island.boats.some(b => b.land && Math.hypot(b.x - x, b.z - z) < 6.5);
  n = 0; for (let t = 0; t < 14000 && n < 760; t++) {                // coconut palms
    const x = rnd(-150, 150), z = rnd(-330, 325), d = shore(x, z); if (d < 9) continue; const grove = fbm2(x * 0.03 + 70, z * 0.03 + 20, 2); if (srand() > (d < 30 ? 0.9 : 0.25) + (grove - 0.45) * 2) continue;
    if (!clear(x, z, 1.5) || pathDist(x, z) < 2.4 || inField(x, z, 1) || near(x, z, 3) || !offBoat(x, z)) continue; put(x, z); const y = at(x, z) - 0.05, s = rnd(0.72, 1.2), sea = d < 34 ? 1 : 0;
    island.palms.push({ x, y, z, s, rot: rnd(0, 6.283), v: (srand() * 3) | 0, lean: rnd(0.03, 0.12) + sea * rnd(0, 0.12) }); B(x, z, 0.32, 0.32, y + 6 * s, null, 1, y - 1, false); U.trees.push({ x, z, y, sc: s, n }); n++;
  }
  n = 0; for (let t = 0; t < 5000 && n < 115; t++) {                 // broad-leaved trees and jhau (casuarina)
    const x = rnd(-130, 130), z = rnd(-310, 240), d = shore(x, z); if (d < 16 || !clear(x, z, 2.4) || pathDist(x, z) < 3 || inField(x, z, 2) || near(x, z, 5.5) || !offBoat(x, z)) continue; put(x, z);
    const y = at(x, z) - 0.1, s = rnd(1.35, 2.3), v = d < 40 && srand() < 0.7 ? 0 : (srand() * 2) | 0; island.trees.push({ x, y, z, s, rot: rnd(0, 6.283), v }); B(x, z, v ? 0.75 : 0.36, v ? 0.75 : 0.36, y + 3, null, 1, y - 1, false); U.trees.push({ x, z, y, sc: s * 0.9, n: n + 900 }); n++;
  }
  n = 0; for (let t = 0; t < 9000 && n < 330; t++) {                 // keya (screw pine) hedges behind the beach
    const x = rnd(-150, 150), z = rnd(-330, 330), d = shore(x, z), bon = Math.hypot((x + 50) / 24, (z - 78) / 26) < 1; if (d < 9 || (!bon && (d > 22 || fbm2(x * 0.05 + 5, z * 0.05 + 90, 2) < 0.5))) continue;
    if (!clear(x, z, 2) || pathDist(x, z) < 2.6 || near(x, z, bon ? 2.4 : 2.1) || !offBoat(x, z)) continue; put(x, z); island.keya.push({ x, y: at(x, z) - 0.05, z, s: rnd(0.75, 1.35), rot: rnd(0, 6.283) }); n++;
  }
  n = 0; for (let t = 0; t < 9000 && n < 420; t++) { const x = rnd(-150, 150), z = rnd(-330, 325), d = shore(x, z); if (d < 15 || !clear(x, z, 0.9) || pathDist(x, z) < 1.9 || inField(x, z, 0) || near(x, z, 1.3)) continue; put(x, z); island.shrubs.push({ x, y: at(x, z) - 0.03, z, s: rnd(0.8, 1.7), rot: rnd(0, 6.283), v: srand() }); n++; }
  /* yards: fences, drying racks for shutki, barrels, chairs */
  for (let t = 0, r = 0; t < 500 && r < 12; t++) { const z = Math.round(rnd(-300, 230)), e = srand() < 0.6 ? 1 : -1; let x = 12; while (shore(x, z) > 15 && Math.abs(x) < 160) x += e; if (!clear(x, z, 4) || pathDist(x, z) < 4 || near(x, z, 3) || Math.abs(z + 214) < 10 || !offBoat(x, z) || island.racks.some(q => Math.hypot(q.x - x, q.z - z) < 14)) continue; put(x, z); const y = at(x, z); island.racks.push({ x, y, z, ax: false }); lootAt(x + 1.6, y, z, 1); r++; }
  for (const h of houses) if (!['tower', 'shop'].includes(h.kind) && srand() < 0.5) { const s = srand() < 0.5 ? -1 : 1, x = h.x + s * (h.w / 2 + 1.3), z = h.z + rnd(-h.d / 2 + 0.6, h.d / 2 - 0.6); if (h.door === (s > 0 ? 'E' : 'W') || !clear(x, z, 0.4) || near(x, z, 1)) continue; prop(pick(['barrel', 'crate', 'tyre', 'basket', 'chair', 'barrel']), x, z, at(x, z) + 0.01, rnd(0, 6.283)); }
  for (const p of PLACES) { for (let i = 0; i < 7; i++) { const x = p.x + rnd(-20, 20), z = p.z + rnd(-20, 20); if (shore(x, z) > 6 && clear(x, z, 0.8) && !near(x, z, 1)) lootAt(x, at(x, z), z, 0.7); } U.POIS.push([p.x, p.z]); }
}
return { half: HALF, spawnZ: 40, height, build, island, sea: SEA, wade: WADE, fineNav: true, start: [6, -214], bg: 'rgba(20,70,95,.6)' };
};
});
