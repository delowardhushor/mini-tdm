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
  [[6, -214], [60, -214], [116, -214]], [[8, -165], [-50, -168], [-104, -172]], [[0, -255], [-55, -245], [-82, -212], [-50, -168]], [[12, -125], [60, -150], [84, -184], [60, -214]], [[8, 10], [54, 16]], [[2, 55], [-54, 62]],
  [[97, -214], [93, -236], [76, -256], [48, -268], [18, -274], [-3, -280], [-34, -274], [-55, -245]],      // the resort road: right after the jetty, along the north of the island
];
const FIELDS = [[44, -181, 22, 14, 0], [-28, -200, 24, 18, 0]];      // plots [x, z, w, d, kind]: 0 watermelon, rice: 1 just planted (under water), 2 green, 3 ripe. The rice fields in the middle are added by paddies()
function pathDist(x, z) {
  let best = 99; for (const P of PATHS) for (let i = 1; i < P.length; i++) {
    const a = P[i - 1], b = P[i], dx = b[0] - a[0], dz = b[1] - a[1], t = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz), 0, 1), d = Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t); if (d < best) best = d;
  } return best;
}

/* ---- places (names on the map; houses are scattered around them) ---- */
const PLACES = [
  { n: 'JETTY GHAT', b: 'জেটি ঘাট', x: 128, z: -214 }, { n: 'BAZAR', b: 'বাজার', x: 62, z: -214 }, { n: 'RESORT PARA', b: 'রিসোর্ট পাড়া', x: 8, z: -280 }, { n: 'WEST BEACH RESORT', b: 'পশ্চিম বিচ', x: -92, z: -186 },
  { n: 'MAJHER PARA', b: 'মাঝের পাড়া', x: 44, z: -140 }, { n: 'CYCLONE SHELTER', b: 'আশ্রয়কেন্দ্র', x: -14, z: -146 }, { n: 'GOLACHIPA', b: 'গলাচিপা', x: 16, z: -100 }, { n: 'DHAN KHET', b: 'ধান ক্ষেত', x: 6, z: -30 }, { n: 'SCHOOL', b: 'স্কুল', x: 36, z: 28 },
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
function free(x, z, w, d, gap = 3, way = 1.6, coast = false) {
  if (!coast && shore(x, z) < 12 + Math.max(w, d) / 2) return false;
  for (const h of houses) if (Math.abs(h.x - x) < (h.w + w) / 2 + gap && Math.abs(h.z - z) < (h.d + d) / 2 + gap) return false;
  for (const f of FIELDS) if (Math.abs(f[0] - x) < (f[2] + w) / 2 + 1 && Math.abs(f[1] - z) < (f[3] + d) / 2 + 1) return false;
  for (const [ox, oz] of [[0, 0], [-w / 2, -d / 2], [w / 2, -d / 2], [-w / 2, d / 2], [w / 2, d / 2], [0, -d / 2], [0, d / 2], [-w / 2, 0], [w / 2, 0]]) if (pathDist(x + ox, z + oz) < way) return false;
  return true;
}
const add = h => { h.y = pad(h.x, h.z, h.w + (h.porch ? 3 : 0), h.d + (h.porch ? 3 : 0)); if (h.kind === 'tower') pad(h.x, h.z + 5, 3, 7, h.y); houses.push(h); return h; };
const toPath = (x, z) => { let b = 'S', bd = 1e9; for (const [k, dx, dz] of [['N', 0, -1], ['S', 0, 1], ['E', 1, 0], ['W', -1, 0]]) { const d = pathDist(x + dx * 7, z + dz * 7); if (d < bd) { bd = d; b = k; } } return b; };
function village(x, z, rx, rz, n, kinds) {
  for (let i = 0, t = 0; i < n && t < 400; t++) {
    const a = srand() * 6.2832, r = Math.sqrt(srand()), hx = Math.round(x + Math.cos(a) * r * rx), hz = Math.round(z + Math.sin(a) * r * rz), k = pick(kinds);
    const [w, d] = k === 'cottage' ? [6, 6] : k === 'brick' ? pick([[10, 8], [8, 8], [12, 8]]) : k === 'hut' ? pick([[6, 6], [6, 8]]) : pick([[8, 6], [10, 6], [8, 8], [6, 8]]);
    if (!free(hx, hz, w, d)) continue; i++;
    add({ kind: k, x: hx, z: hz, w, d, h: k === 'brick' ? 3.0 : k === 'hut' ? 2.4 : 2.6, door: toPath(hx, hz), col: (srand() * 4) | 0, porch: k === 'cottage' || srand() < 0.35 });
  }
}
/* resorts of two and three floors on both sides of the resort road, the first ones right behind the jetty. [length, floors, colour, name] */
const HOTELS = [[20, 3, 'w_white', ['সাগর কুঞ্জ', 'SAGOR KUNJO']], [15, 3, 'w_sky', ['ঢেউ রিসোর্ট', 'DHEU RESORT']], [20, 2, 'w_cream', ['শঙ্খচিল', 'SHONKHOCHIL']], [25, 3, 'w_lemon', ['নারিকেল ছায়া', 'NARIKEL CHHAYA']], [15, 2, 'w_pink', ['ঝিনুক কুটির', 'JHINUK KUTIR']], [20, 3, 'w_mint', ['প্রবাল বাড়ি', 'PROBAL BARI']], [20, 2, 'w_white', ['বালুচর', 'BALUCHOR']],
  [15, 3, 'w_cream', ['জোছনা বিলাস', 'JOSNA BILASH']], [25, 2, 'w_sky', ['নীল জল', 'NIL JOL']], [15, 2, 'w_orange', ['সূর্যাস্ত', 'SURJASTO']], [20, 3, 'w_pink', ['দ্বীপ নিবাস', 'DWIP NIBASH']], [15, 3, 'w_white', ['কাঁকড়া ঘর', 'KAKRA GHOR']], [20, 2, 'w_mint', ['মেঘ বালিকা', 'MEGH BALIKA']], [15, 2, 'w_lemon', ['তারা ভরা রাত', 'TARA BHORA RAT']]];
const DEEP = 7, GAL = 1.9, TOW = 4.4, STO = 3.3;                      // room depth, gallery, stair tower, floor to floor
function hotels() {
  HOTELS.forEach(([L, F, mat, name], i) => {
    for (let t = 0; t < 1500; t++) {
      const near = i < 7, x = Math.round(near ? rnd(34, 100) : rnd(-96, 98)), z = Math.round(near ? rnd(-272, -230) : rnd(-318, -230)), beach = shore(x, z) < 34;
      const door = near ? toPath(x, z) : beach ? (Math.abs(x) > Math.abs(z + 262) * 1.6 ? (x > 0 ? 'E' : 'W') : z < -262 ? 'N' : 'S') : toPath(x, z), road = near ? pathDist(x, z) : 0, sw = door === 'E' || door === 'W', A = L + TOW + 0.6, Q = DEEP + GAL + 0.6, w = sw ? Q : A, d = sw ? A : Q;
      if ([[-1, -1], [1, -1], [-1, 1], [1, 1]].some(([a, b]) => shore(x + a * w / 2, z + b * d / 2) < 11) || road > (t < 1200 ? 13 : 99) || !free(x, z, w, d, 3.6, 2.6, true)) continue;
      add({ kind: 'hotel', x, z, w, d, L, F, h: F * STO, door, mat, name }); break;
    }
  });
}
/* rice: rows of plots on both sides of the road for some 200 m, with raised banks between them */
function paddies() {
  const px = z => { const P = PATHS[0]; for (let i = 1; i < P.length; i++) if (z < P[i][1]) { const a = P[i - 1], b = P[i]; return a[0] + (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]); } return 0; };
  for (let z0 = -116; z0 < 88;) {
    const d = Math.round(rnd(13, 18)), z = z0 + d / 2;
    for (const s of [-1, 1]) {
      let x0 = Math.max(s * px(z0), s * px(z0 + d)) + 3.4;
      for (let c = 0; c < 26; c++) {
        let w = Math.round(rnd(14, 21)); const fits = w => Math.min(shore(s * (x0 + w), z0), shore(s * (x0 + w), z), shore(s * (x0 + w), z0 + d)) > 14.5; while (w > 7 && !fits(w)) w--; if (w <= 7) break;
        const hit = w => { const x = s * (x0 + w / 2); return houses.some(h => Math.abs(h.x - x) < (h.w + w) / 2 + 2.6 && Math.abs(h.z - z) < (h.d + d) / 2 + 2.6) || [-1, -0.5, 0, 0.5, 1].some(a => [-1, -0.5, 0, 0.5, 1].some(b => pathDist(x + a * w / 2, z + b * d / 2) < 1.9)); };
        while (w > 8 && hit(w)) w--; if (hit(w)) { x0 += 2; continue; } const x = s * (x0 + w / 2); x0 += w + 1.7;
        const q = srand(), k = q < 0.2 ? 1 : q < 0.72 ? 2 : 3; FIELDS.push([x, z, w, d, k]); pads.push({ x, z, w: w / 2 - 0.2, d: d / 2 - 0.2, y: raw(x, z) - 0.2, soft: 1.1 });
      }
    }
    z0 += d + 1.7;
  }
}
let laid = false;
function layout() {
  if (laid) return; laid = true; U.reseed(20713);
  add({ kind: 'shelter', x: -16, z: -146, w: 20, d: 10, h: 3.3 });
  add({ kind: 'resort', x: -84, z: -190, w: 18, d: 10, h: 3.1 });
  add({ kind: 'school', x: 38, z: 30, w: 26, d: 8, h: 3.2, door: 'N' }); add({ kind: 'brick', x: 34, z: 8, w: 10, d: 8, h: 3, door: 'S', col: 0, sign: ['হাসপাতাল', 'HOSPITAL'] });
  add({ kind: 'brick', x: -6, z: 198, w: 12, d: 8, h: 3, door: 'E', col: 0, sign: ['কোস্ট গার্ড', 'COAST GUARD'] }); add({ kind: 'tower', x: 24, z: 208, w: 6, d: 6, h: 4.2 }); add({ kind: 'tower', x: 104, z: -190, w: 6, d: 6, h: 4.2 }); add({ kind: 'tower', x: 20, z: 296, w: 6, d: 6, h: 4.2 });
  for (let i = 0; i < 11; i++) for (const s of [-1, 1]) { const x = 18 + i * 7 + (s > 0 ? 3 : 0); if (free(x, -214 + s * 8, 6, 6, 0.6, 2.2)) add({ kind: 'shop', x, z: -214 + s * 8, w: 6, d: 6, h: 2.7, door: s > 0 ? 'N' : 'S', col: (srand() * 5) | 0, sign: SHOPS[(i * 2 + (s > 0 ? 1 : 0)) % SHOPS.length] }); }
  hotels();
  for (let i = 0; i < 6; i++) { const x = -110 + (i % 2) * 11, z = -168 + (i >> 1) * 11 - (i > 3 ? 48 : 0); if (free(x, z, 6, 6, 2)) add({ kind: 'cottage', x, z, w: 6, d: 6, h: 2.6, door: 'W', col: 0, porch: true }); }
  village(-50, -290, 50, 20, 4, ['cottage']); village(52, -146, 36, 24, 13, ['tin', 'hut', 'brick', 'tin']); village(-54, -140, 30, 18, 7, ['hut', 'tin', 'cottage']); village(-62, -226, 34, 24, 6, ['tin', 'cottage', 'brick']);
  village(16, -96, 16, 12, 3, ['tin', 'hut']); village(-16, -40, 9, 10, 2, ['hut', 'tin']); village(-44, 26, 10, 9, 2, ['tin', 'hut']); village(52, 58, 8, 9, 1, ['tin', 'hut']);      // a few homesteads among the rice
  village(-2, 114, 46, 28, 16, ['tin', 'hut', 'tin', 'brick']); village(6, 176, 24, 26, 6, ['hut', 'tin']); village(-40, 80, 26, 12, 2, ['hut']);
  paddies();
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
const island = { SEA, WADE, PATHS, FIELDS, PLACES, houses, roofs: [], signs: [], props: [], palms: [], trees: [], keya: [], shrubs: [], rocks: [], boats: [], posts: [], frames: [], loot: [], racks: [], lamps: [], poles: [], wires: [], flags: [], ship: null, jetty: null, shore, pathDist, isLand: (x, z) => shore(x, z) > 4 };
const T = 0.2;                                                      // wall thickness
/* one wall with openings [middle, width, from, to] (from 0 = a door); along x when z1 = z2 */
function wall(x1, z1, x2, z2, y, h, mat, ops = []) {
  const ax = z1 === z2, a = ax ? x1 : z1, b = ax ? x2 : z2, fix = ax ? z1 : x1; let cur = a;
  const seg = (s, e, y0, y1) => { if (e - s > 0.02 && y1 - y0 > 0.02) { if (ax) B((s + e) / 2, fix, e - s, T, y1, mat, 2, y0); else B(fix, (s + e) / 2, T, e - s, y1, mat, 2, y0); } };
  for (const [c, w, o0, o1] of ops.slice().sort((p, q) => p[0] - q[0])) {
    seg(cur, c - w / 2, y, y + h); if (o0 > 0) seg(c - w / 2, c + w / 2, y, y + o0); seg(c - w / 2, c + w / 2, y + o1, y + h); cur = c + w / 2;
    island.frames.push({ x: ax ? c : fix, z: ax ? fix : c, ax, w, y0: y + o0, y1: y + o1, fl: y, door: o0 === 0, mat });
  }
  seg(cur, b, y, y + h);
}
const rail = (x, z, sx, sz, y0, y1) => { B(x, z, sx, sz, y1, 'rail', 1, y0); const l = U.boxes[U.boxes.length - 1]; l.rail = true; };
const box = (x, z, sx, sz, y0, y1, mat) => B(x, z, sx, sz, y1, mat, 2, y0);
const HB = { crate: [0.82, 0.41, 0.35], barrel: [0.56, 0.56, 0.88], table: [2.4, 1.1, 0.96], chair: 0, basket: 0, tyre: 0, buoy: 0, bench: [1.16, 0.5, 0.5],
  bed: [1.5, 2.05, 0.55], tank: [1.3, 1.3, 1.6], stall: [2.4, 1.2, 0.95], van: [1.15, 2.5, 0.72], umbrella: [0.14, 0.14, 2.4], lounger: [0.7, 1.9, 0.42], coconuts: [1.5, 1.2, 0.62], drum: [0.6, 0.6, 0.9], nets: [2, 1.4, 0.55], pot: [0.5, 0.5, 0.6] };     // solid props [x, z, height]
function prop(k, x, z, y, rot = 0, s = 1) { island.props.push({ k, x, y, z, rot, s }); const b = HB[k]; if (b) { const q = Math.abs(Math.round(rot / (Math.PI / 2))) % 2; box(x, z, (q ? b[1] : b[0]) * s, (q ? b[0] : b[1]) * s, y, y + b[2] * s, null); const l = U.boxes[U.boxes.length - 1]; l.visual = false; l.model = [k, x, y, z, rot, s]; } }
const body = (x, z, sx, sz, y0, y1) => { const b = B(x, z, sx, sz, y1, null, 2, y0, false); b.walk = true; return b; };      // only stops bodies: bullets meet the real shape (shared.js, addShapes)
/* the wooden boat, t = -1 (stern) .. 1 (bow): place along it, half width, height of the edge and of the keel. island.js draws it from this, tools/build-shapes.mjs measures that */
island.hull = t => { const u = Math.abs(t), up = t > 0 ? 2.1 : 1.35; return { x: t * 5.25 * (1 + 0.04 * u), w: 1.32 * Math.pow(Math.max(0, 1 - Math.pow(u, 2.3)), 0.62) + 0.03, top: 0.98 + up * Math.pow(u, 3.4), bot: 0.02 + (up + 0.35) * Math.pow(u, 5.5) }; };
/* the sheets of a roof as four corners each (counter-clockwise from above) and how thick they are: drawn by island.js, and bullets stop at the same sheets */
island.sheets = r => {
  const th = r.mat === 'thatch' ? 0.2 : 0.035;
  if (r.k === 'gable') { const L = (r.ax ? r.w : r.d) / 2, W = (r.ax ? r.d : r.w) / 2, y0 = r.y, y1 = r.y + r.rise, q = (l, w, y) => r.ax ? [r.x + l, y, r.z + w] : [r.x + w, y, r.z - l]; return { th, P: [[q(-L, W, y0), q(L, W, y0), q(L, 0, y1), q(-L, 0, y1)], [q(L, -W, y0), q(-L, -W, y0), q(-L, 0, y1), q(L, 0, y1)]], ends: [1, -1].map(e => [q(e * (L - 0.62), e * (W - 0.55), y0 + 0.1), q(e * (L - 0.62), -e * (W - 0.55), y0 + 0.1), q(e * (L - 0.62), 0, y1 - 0.12)]) }; }
  if (r.k === 'hip') { const X = r.w / 2, Z = r.d / 2, y0 = r.y - 0.25, y1 = r.y + r.rise, t = 0.35, c = (x, z, y) => [r.x + x, y, r.z + z]; return { th, P: [[c(-X, Z, y0), c(X, Z, y0), c(t, t, y1), c(-t, t, y1)], [c(X, Z, y0), c(X, -Z, y0), c(t, -t, y1), c(t, t, y1)], [c(X, -Z, y0), c(-X, -Z, y0), c(-t, -t, y1), c(t, -t, y1)], [c(-X, -Z, y0), c(-X, Z, y0), c(-t, t, y1), c(-t, -t, y1)]], ends: [] }; }
  if (r.k === 'awning') { const w = r.w / 2, z0 = r.z - r.s * 0.95, z1 = r.z + r.s * 1.0, y0 = r.y + 0.38, y1 = r.y - 0.05; return { th, P: [r.s > 0 ? [[r.x - w, y1, z1], [r.x + w, y1, z1], [r.x + w, y0, z0], [r.x - w, y0, z0]] : [[r.x + w, y1, z1], [r.x - w, y1, z1], [r.x - w, y0, z0], [r.x + w, y0, z0]]], ends: [] }; }
  const v = { N: [0, -1], S: [0, 1], E: [1, 0], W: [-1, 0] }[r.side], ns = v[0] === 0, L = (ns ? r.w : r.d) / 2 + 0.4, o = (ns ? r.d : r.w) / 2, y0 = r.y - 0.02, y1 = r.y - 0.5, e = o + 2.05, i = o + 0.1, k = v[0] + v[1] > 0 ? 1 : -1, q = (l, u, y) => ns ? [r.x + l * k, y, r.z + v[1] * u] : [r.x + v[0] * u, y, r.z - l * k]; return { th, P: [[q(-L, e, y1), q(L, e, y1), q(L, i, y0), q(-L, i, y0)]], ends: [] };
};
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
function stairs(x, z, dx, dz, n, y, w, run = 0.37) { const m = n * 2, q = run / 2, up = 0.15; for (let i = 0; i < m; i++) { const cx = x + dx * q * (i + 0.5), cz = z + dz * q * (i + 0.5); box(cx, cz, dx ? q : w, dz ? q : w, Math.max(y - 0.4, y + up * (i + 1) - 0.5), y + up * (i + 1), 'w_conc'); } }      // (low steps: a body is wider than one step, two of them must not be higher than you can step up)

/* a resort in its own directions: a along the front, b from the back to the gallery side (h.door is where the gallery looks). Rooms side by side on every floor, all opening
   on the gallery; a stair tower at the end goes up to the flat roof */
function hotel(h) {
  const { x, z, L, F, door, mat: m } = h, y = h.y, g = y + 0.14, oa = -TOW / 2, ob = -GAL / 2, a1 = L / 2, b1 = DEEP / 2 + GAL, H = STO - 0.22, roof = g + F * STO, rot = { S: 0, N: Math.PI, E: Math.PI / 2, W: -Math.PI / 2 }[door], side = door === 'E' || door === 'W';
  const tr = (a, b) => { a += oa; b += ob; return door === 'S' ? [x + a, z + b] : door === 'N' ? [x - a, z - b] : door === 'E' ? [x + b, z - a] : [x - b, z + a]; };
  const span = (a0, b0, a2, b2) => { const p = tr(a0, b0), q = tr(a2, b2); return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1])]; };
  const bx = (a0, b0, a2, b2, y0, y1, mt) => box(...span(a0, b0, a2, b2), y0, y1, mt), rl = (a0, b0, a2, b2, yy) => rail(...span(a0, b0, a2, b2), yy, yy + 1);
  const wl = (a0, b0, a2, b2, yy, hh, ops = []) => { const p = tr(a0, b0), q = tr(a2, b2), al = b0 === b2, o = ops.map(([c, w, o0, o1]) => { const e = al ? tr(c, b0) : tr(a0, c), v = al === !side ? e[0] : e[1]; return [o0 ? v : doorC(v), w, o0, o1]; }); if (al === !side) wall(Math.min(p[0], q[0]), p[1], Math.max(p[0], q[0]), p[1], yy, hh, m, o); else wall(p[0], Math.min(p[1], q[1]), p[0], Math.max(p[1], q[1]), yy, hh, m, o); };
  const n = Math.round(L / 5), rw = L / n, bi = DEEP / 2, loot = (a, b, yy, w) => { const p = tr(a, b); lootAt(p[0], yy, p[1], w); }, put = (k, a, b, yy, rr = 0) => { const p = tr(a, b); prop(k, p[0], p[1], yy, rot + rr); };
  h.y0 = y; h.y = g; h.roof = roof; { const q = span(-a1, -bi, a1, bi); h.in = [q[0] - q[2] / 2, q[0] + q[2] / 2, q[1] - q[3] / 2, q[1] + q[3] / 2, roof - 0.3]; }
  bx(-a1 - 0.3, -bi - 0.3, a1 + TOW + 0.1, b1 + 0.3, y - 0.8, g, 'w_tile');
  for (let k = 0; k < F; k++) {
    const f = g + k * STO, room = i => -a1 + rw * (i + 0.5), ids = [...Array(n).keys()];
    wl(-a1, bi, a1, bi, f, H, ids.flatMap(i => [[room(i) - 0.7, 1.5, 0, 2.15], [room(i) + 1.4, 1.3, 0.95, 2.1]])); wl(-a1, -bi, a1, -bi, f, H, ids.map(i => [room(i), 1.7, 0.95, 2.1]));
    wl(-a1, -bi, -a1, bi, f, H, [[0, 1.5, 0.95, 2.1]]); wl(a1, -bi, a1, bi, f, H, [[-1.2, 1.4, 0.95, 2.1]]);
    for (let i = 1; i < n; i++) if (k || i !== 1) wl(-a1 + rw * i, -bi, -a1 + rw * i, bi, f, H);
    bx(-a1 - 0.12, -bi - 0.12, a1, b1, f + H, f + STO, 'w_trim');
    for (let i = 0; i <= n; i++) { const a = Math.min(a1 - 0.16, Math.max(-a1 + 0.16, -a1 + rw * i)); bx(a - 0.14, b1 - 0.3, a + 0.14, b1 - 0.02, f, f + H, 'w_trim'); }
    if (k) { rl(-a1, b1 - 0.1, a1 + 1.2, b1 - 0.02, f); rl(-a1 + 0.02, bi, -a1 + 0.1, b1, f); }
    for (const i of ids) {                                            // furniture against the back wall, chairs on the gallery
      const c = room(i); if (!k && i < 2) { put('table', c, -1.6, f); put('chair', c - 0.8, -0.3, f, rnd(0, 6)); put('chair', c + 1, -2.7, f, rnd(0, 6)); } else { put('bed', c + (srand() < 0.5 ? 1.2 : -1.2), -bi + 1.2, f); if (srand() < 0.5) put('bench', c, 1.6, f, 0); }
      if (k ? srand() < 0.6 : srand() < 0.3) put('chair', c + 0.4, bi + 0.65, f, rnd(-0.6, 0.6)); loot(c + rnd(-0.6, 0.6), rnd(-0.4, 1.8), f, k ? 1.5 : 1.9); if (srand() < 0.45) loot(c + rnd(-1.5, 1.5), rnd(0.2, 2.4), f, 1.2);
    }
  }
  /* the stair tower: two flights of six steps a floor, the last ones come out on the roof */
  const ta = a1 + 1.2, tb = ta + 2.035, te = a1 + TOW, b0 = b1 - 3.1;
  for (let k = 0; k < F; k++) {
    const f = g + k * STO; for (let i = 0; i < 11; i++) { const q = 2.035 / 11, u = 0.15 * (i + 1); bx(ta + q * i, b1 - 1.5, ta + q * (i + 1), b1, f + u - 0.34, f + u, 'w_tile'); bx(tb - q * (i + 1), b0, tb - q * i, b0 + 1.5, f + 1.65 + u - 0.34, f + 1.65 + u, 'w_tile'); }
    bx(tb, b0, te, b1, f + 1.45, f + 1.65, 'w_tile'); bx(a1, b0, ta, b1, f + STO - 0.2, f + STO, 'w_tile'); wl(te, b0, te, b1, f, STO, [[(b0 + b1) / 2, 1.2, 2.5, 3.2]]); wl(ta, b1, te, b1, f, STO); wl(a1, b0, te, b0, f, STO);
  }
  wl(te, b0, te, b1, roof, 2.4); wl(ta, b1, te, b1, roof, 2.4); wl(a1, b0, te, b0, roof, 2.4); bx(a1 - 0.1, b0 - 0.2, te + 0.2, b1 + 0.2, roof + 2.4, roof + 2.6, 'w_tile'); rl(ta, b1 - 1.5, ta + 0.08, b1, roof); rl(a1, b1 - 0.1, ta, b1 - 0.02, roof);
  bx(-a1 - 0.12, -bi - 0.12, a1, -bi + 0.03, roof, roof + 0.85, m); bx(-a1 - 0.12, -bi, -a1 + 0.03, b1, roof, roof + 0.85, m); bx(-a1, b1 - 0.15, a1, b1, roof, roof + 0.85, m); bx(a1 - 0.15, -bi, a1, b0, roof, roof + 0.85, m);
  put('tank', -a1 + 1.2, -bi + 1.3, roof); if (F > 2) put('tank', -a1 + 2.8, -bi + 1.3, roof); put('chair', 0.6, 1, roof, 1); loot(-a1 + 3, 2, roof, 1.6); loot(a1 - 3, -1, roof, 1.6);
  const s1 = tr(-0.4, b1 + 0.1), s2 = tr(-1, b1 - 0.35); island.signs.push({ x: s1[0], y: g + STO + 0.42, z: s1[1], face: door, w: Math.min(8, L * 0.45), h: 0.9, t: h.name, bg: ['#17507a', '#a3271d', '#1c5c3c', '#8a4b10', '#5a2470'][Math.abs(x) % 5] }, { x: s2[0], y: roof + 1.5, z: s2[1], face: door, w: Math.min(9, L * 0.5), h: 1.25, t: h.name, bg: ['#0d4f6e', '#7a1f18', '#174a33'][Math.abs(z) % 3] });
  for (const i of [-1, 1]) if (srand() < 0.8) put('pot', i * (a1 - 1.6), b1 + 0.8, y);
  U.buildings.push({ cx: x, cz: z, w: h.w, d: h.d, h: roof - g, t: T, N: [], S: [], E: [], W: [], island: true });
}
/* the ghat: a passenger ship at the pier (you can go on board), stalls, parked vans, umbrellas; poles with electric wires along the roads */
function ghat(at) {
  const J = island.jetty, y = J.y, sx = 178, sz = J.zc - J.w / 2 - 0.35 - 3.4, d = y + 0.02, ship = island.ship = { x: sx, z: sz, L: 36, W: 6.8, y: d };
  /* the hull, t = 0 (stern) .. 1 (bow): it gets narrow and the deck rises toward the bow. In slices, for bodies and bullets alike */
  const sec = ship.sec = t => { const u = Math.max(0, (t - 0.62) / 0.38), v = Math.max(0, (0.1 - t) / 0.1); return { x: sx - 18 + 36 * t, w: Math.max(0.04, 3.4 * (1 - Math.pow(u, 2.2)) * (1 - 0.16 * v * v)), top: y + 0.02 + 0.95 * Math.pow(u, 1.6), k: 1 - 0.35 * u }; };
  const slice = (x0, x1, lean) => {                                 // the stem leans forward: lower down the hull ends earlier, so there it takes four layers (o = height from the deck)
    const p = sec((x0 + 18) / 36), q = sec((x1 + 18) / 36), m = sec(((x0 + x1) / 2 + 18) / 36); if (!lean) { box(sx + (x0 + x1) / 2, sz, x1 - x0, m.w * 2, SEA - 1.6, m.top, null); return; }
    for (const [o0, o1] of [[-9, -1.45], [-1.45, -1], [-1, -0.5], [-0.5, 0]]) { const o = Math.max(-1.7, (o0 + o1) / 2), at2 = r => r.x + (1 - r.k) * (o + 0.3) * 1.6, a = at2(p), b = at2(q); box((a + b) / 2, sz, b - a, m.w * 2 * (o < -1 ? 0.93 : 0.98), o0 < -2 ? SEA - 1.6 : m.top + o0, m.top + o1, null); }
  };
  for (let i = 0; i < 3; i++) slice(-18 + i * 1.2, -16.8 + i * 1.2); slice(-14.4, 6); for (let i = 0; i < 24; i++) slice(6 + i * 0.5, 6.5 + i * 0.5, true);
  const c0 = sx - 10.5, c1 = sx + 7.5, H = 2.4, win = []; for (let q = c0 + 2; q < c1 - 1; q += 2.2) win.push([q, 1.3, 0.95, 1.9]);
  wall(c0, sz - 2.2, c1, sz - 2.2, d, H, 'w_ship', win); wall(c0, sz + 2.2, c1, sz + 2.2, d, H, 'w_ship', win); wall(c0, sz - 2.2, c0, sz + 2.2, d, H, 'w_ship', [[doorC(sz), 1.4, 0, 2.1]]); wall(c1, sz - 2.2, c1, sz + 2.2, d, H, 'w_ship', [[doorC(sz), 1.4, 0, 2.1]]);
  const u = d + H + 0.18; box((c0 + c1) / 2, sz, c1 - c0 + 0.6, 5.6, d + H, u, 'w_ship'); stairs(c0 - 0.3 - 9 * 0.36, sz + 1.6, 1, 0, 9, u - 2.7, 1.1, 0.36);      // steps from the stern to the upper deck
  for (const s of [-1, 1]) rail((c0 + c1) / 2, sz + s * 2.72, c1 - c0 + 0.6, 0.06, u, u + 1); rail(c1 + 0.27, sz, 0.06, 5.5, u, u + 1); rail(c0 - 0.27, sz - 0.9, 0.06, 3.6, u, u + 1);
  box(sx + 4.2, sz, 3.4, 3, u, u + 2.2, 'w_ship'); box(sx + 4.2, sz, 4, 3.6, u + 2.2, u + 2.35, 'w_ship'); box(sx - 5, sz, 9, 5, u + 2.25, u + 2.33, 'w_ship'); for (const a of [-9.2, -0.8]) for (const b of [-2.3, 2.3]) box(sx + a, sz + b, 0.1, 0.1, u, u + 2.25, 'w_ship');
  rail(sx - 3, sz - 3.32, 18, 0.06, d, d + 1); rail(sx - 10, sz + 3.32, 8, 0.06, d, d + 1); rail(sx + 3.5, sz + 3.32, 5, 0.06, d, d + 1);
  ship.rails = [-1, 1].map(s => { const l = []; for (let x = 6; x <= 16; x += 0.5) { const q = sec((x + 18) / 36); l.push([sx + x, q.top, sz + s * (q.w - 0.08)]); if (x < 16) { const m = sec((x + 18.25) / 36); rail(sx + x + 0.25, sz + s * (m.w - 0.08), 0.5, 0.06, m.top, m.top + 1); U.boxes[U.boxes.length - 1].visual = false; } } return l; }); { const q = sec(34 / 36); rail(sx + 16, sz, 0.06, q.w * 2 - 0.16, q.top, q.top + 1); }      // round the bow they follow the hull: short pieces that stop you, drawn as one bent railing
  box(sx - 2.6, sz + 3.55, 1.6, 0.9, d - 0.1, d + 0.03, 'w_planks');
  for (const s of [-1, 1]) island.signs.push({ x: sx - 1.5, y: u + 0.5, z: sz + s * 2.8, face: s > 0 ? 'S' : 'N', w: 7, h: 0.8, t: ['এম ভি সাগর কন্যা', 'MV SAGOR KONNA'], bg: '#17507a' });
  for (let i = 0; i < 6; i++) { prop('bench', c0 + 2.4 + i * 2.6, sz - 1.4, d); if (i % 2) prop('bench', c0 + 2.4 + i * 2.6, sz + 1.4, d, Math.PI); } for (const [a, b, yy, w] of [[-7, 0.2, d, 2], [-1, 0, d, 2], [5, 0.3, d, 2], [12, 0.6, d, 1.5], [-13, -1.4, d, 1.5], [-7, 0, u, 2.4], [-1, -1, u, 2.4]]) lootAt(sx + a, yy, sz + b, w);
  for (let i = 0; i < 9; i++) for (const s of [-1, 1]) island.flags.push({ x: J.x0 + 12 + i * 11.5, y: y, z: J.zc + s * 2.46, h: 3, c: (i + (s > 0 ? 2 : 0)) % 5 });
  /* the bazar street: stalls in two loose rows, strings of paper flags across it */
  let k = 0; for (let q = 22; q < 104; q += 4.6) { const s = k % 2 ? 1 : -1; if (srand() < 0.78 && pathDist(q, -214) < 5) { prop('stall', q, -214 + s * 2.75, at(q, -214 + s * 2.75), s > 0 ? Math.PI : 0); island.props[island.props.length - 1].c = (srand() * 6) | 0; } k++; }
  for (let q = 21; q < 101; q += 8) island.wires.push({ a: [q, at(q, -219.4) + 3.5, -219.3], b: [q + 3, at(q, -208.6) + 3.5, -208.7], flags: true, sag: 0.45 });
  const ok = (x, z, r) => !houses.some(h => Math.abs(h.x - x) < h.w / 2 + r && Math.abs(h.z - z) < h.d / 2 + r) && !island.props.some(p => Math.hypot(p.x - x, p.z - z) < r + 1.1) && shore(x, z) > 6;
  const some = (kk, n, x0, x1, z0, z1, r, o = {}) => { for (let i = 0, t = 0; i < n && t < 300; t++) { const x = rnd(x0, x1), z = rnd(z0, z1); if (!ok(x, z, r) || Math.abs(z - J.zc) < 1.8) continue; prop(kk, x, z, at(x, z), ((srand() * 4) | 0) * Math.PI / 2); island.props[island.props.length - 1].c = (srand() * 6) | 0; if (o.loot && srand() < 0.5) lootAt(x + 1.4, at(x + 1.4, z), z, 1); i++; } };
  some('van', 9, 88, 112, -232, -198, 1.2); some('stall', 7, 98, 112, -238, -192, 1.5, { loot: 1 }); some('coconuts', 6, 94, 113, -236, -196, 0.9); some('nets', 5, 104, 122, -246, -186, 1.1); some('drum', 9, 98, 118, -244, -188, 0.5); some('crate', 6, 98, 114, -236, -194, 0.6);
  for (const [px, pz] of [[60, -258], [10, -272], [-30, -268], [6, -160], [6, 60], [0, 120]]) some('van', 1, px - 8, px + 8, pz - 6, pz + 6, 1.4);
  /* the beach of the resorts: umbrellas with two loungers */
  for (let i = 0, t = 0; i < 26 && t < 3000; t++) { const x = rnd(-125, 125), z = rnd(-326, -170), e = shore(x, z); if (e < 7.5 || e > 12 || Math.abs(z - J.zc) < 16 && x > 0 || (z > -225 && x > 0) || !ok(x, z, 2.2)) continue; const yy = at(x, z), rr = Math.abs(x) > Math.abs(z + 262) * 1.4 ? Math.PI / 2 : 0; prop('umbrella', x, z, yy); island.props[island.props.length - 1].c = (srand() * 6) | 0; for (const s of [-1, 1]) { const lx = x + (rr ? 0 : s * 1), lz = z + (rr ? s * 1 : 0); prop('lounger', lx, lz, at(lx, lz), rr ? (x > 0 ? Math.PI / 2 : -Math.PI / 2) : Math.PI); } i++; }
  /* electric poles */
  const line = (P, step, off) => { let last = null, left = 6; for (let i = 1; i < P.length; i++) { const [ax, az] = P[i - 1], [bx2, bz] = P[i], l = Math.hypot(bx2 - ax, bz - az), dx = (bx2 - ax) / l, dz = (bz - az) / l; let q = left; for (; q < l; q += step) { const x = ax + dx * q - dz * off, z = az + dz * q + dx * off; if (houses.some(h => Math.abs(h.x - x) < h.w / 2 + 0.6 && Math.abs(h.z - z) < h.d / 2 + 0.6) || shore(x, z) < 8) { last = null; continue; } const y0 = at(x, z); island.poles.push({ x, y: y0, z, h: 6.6, dx, dz }); B(x, z, 0.24, 0.24, y0 + 6.6, null, 1, y0 - 0.5, false); if (last) for (const s of [-0.5, 0, 0.5]) island.wires.push({ a: [last.x - last.dz * s, last.y + 6.35, last.z + last.dx * s], b: [x - dz * s, y0 + 6.35, z + dx * s], sag: 0.55 }); last = island.poles[island.poles.length - 1]; } left = q - l; } };
  line(PATHS[0], 23, 2.7); line(PATHS[PATHS.length - 1], 21, -2.9);
}

function build() {
  layout(); U.reseed(90210); const at = U.hAt;
  for (const k of ['roofs', 'signs', 'props', 'palms', 'trees', 'keya', 'shrubs', 'rocks', 'boats', 'posts', 'frames', 'loot', 'racks', 'lamps', 'poles', 'wires', 'flags']) island[k].length = 0;
  for (const h of houses) {
    const { x, z, w, d } = h; if (h.y0 !== undefined) h.y = h.y0;
    if (h.kind === 'hotel') { hotel(h); continue; }
    if (h.kind === 'shelter' || h.kind === 'resort') {
      const F = h.h, y = h.y, g = y + 0.14, x0 = x - w / 2, x1 = x + w / 2, z0 = z - d / 2, z1 = z + d / 2, m = h.kind === 'shelter' ? 'w_yellow' : 'w_plaster', top = g + F, top2 = top + 0.22 + 2.9; h.y0 = y; h.y = g;
      box(x, z, w + 0.6, d + 0.6, y - 0.6, g, 'w_conc');
      if (h.kind === 'shelter') { for (let i = 0; i < 5; i++) for (const s of [-1, 0, 1]) box(x0 + 0.4 + i * (w - 0.8) / 4, z + s * (d / 2 - 0.4), 0.45, 0.45, g, top, 'w_conc'); inside(h, g, 6, 1.2); }      // open ground floor on pillars, as they are built there
      else { wall(x0, z0, x1, z0, g, F, m, [[doorC(x - 6), 1.5, 0, 2.15], [x, 1.4, 1, 2], [doorC(x + 5), 1.5, 0, 2.15]]); wall(x0, z1, x1, z1, g, F, m, [[doorC(x - 1), 1.5, 0, 2.15], [x - 6, 1.4, 1, 2], [x + 6, 1.4, 1, 2]]); wall(x0, z0, x0, z1, g, F, m, [[z, 1.4, 1, 2]]); wall(x1, z0, x1, z1, g, F, m, [[z, 1.4, 1, 2]]); wall(x - 3, z0, x - 3, z1, g, F, m, [[doorC(z), 1.5, 0, 2.15]]); wall(x + 3, z0, x + 3, z1, g, F, m, [[doorC(z), 1.5, 0, 2.15]]); inside(h, g, 9, 2.2); }
      box(x, z, w + 0.3, d + 0.3, top, top + 0.22, 'w_conc'); const f = top + 0.22, bal = 1.8;                                  // first floor: a gallery along the south side, rooms behind it
      box(x, z1 + bal / 2 + 0.15, w + 0.3, bal, top, f, 'w_conc'); for (let i = 0; i < 5; i++) box(x0 + 0.2 + i * (w - 0.4) / 4, z1 + bal, 0.25, 0.25, y - 0.4, top, 'w_conc');
      wall(x0, z0, x1, z0, f, 2.9, m, [[x - w / 3, 1.4, 1, 2], [x, 1.4, 1, 2], [x + w / 3, 1.4, 1, 2]]); wall(x0, z1, x1, z1, f, 2.9, m, [[doorC(x - 6), 1.5, 0, 2.15], [x + 1, 1.4, 1, 2], [doorC(x + 5), 1.5, 0, 2.15]]); wall(x0, z0, x0, z1, f, 2.9, m, [[z, 1.4, 1, 2]]); wall(x1, z0, x1, z1, f, 2.9, m, [[z, 1.4, 1, 2]]); wall(x, z0, x, z1, f, 2.9, m, [[doorC(z), 1.5, 0, 2.15]]);
      const n = Math.round((f - y) / 0.3), run = n * 0.37; stairs(x1 + 0.15 + run, z1 + bal / 2 + 0.15, -1, 0, n, f - n * 0.3, 1.7);      // stairs up to the gallery from the east
      rail(x, z1 + bal + 0.12, w + 0.3, 0.08, f, f + 1); rail(x0 - 0.1, z1 + bal / 2 + 0.15, 0.08, bal, f, f + 1);
      box(x, z, w + 0.9, d + 0.9, top2, top2 + 0.22, 'w_conc'); box(x, z1 + bal / 2 + 0.3, w + 0.9, bal, top2, top2 + 0.22, 'w_conc'); inside(h, f, 9, 2.6);
      island.signs.push({ x, y: top + 0.65, z: z1 + bal + 0.2, face: 'S', w: 7, h: 0.8, t: h.kind === 'shelter' ? ['ঘূর্ণিঝড় আশ্রয়কেন্দ্র', 'CYCLONE SHELTER'] : x < 0 ? ['নীল দিগন্ত রিসোর্ট', 'NIL DIGANTA RESORT'] : ['প্রবাল রিসোর্ট', 'PROBAL RESORT'], bg: h.kind === 'shelter' ? '#1c5c3c' : '#17507a' });
      U.buildings.push({ cx: x, cz: z, w, d, h: top2 - g, t: T, N: [], S: [], E: [], W: [], island: true }); prop('table', x - 6, z - 2, f, 0); prop('chair', x + 6, z - 2, f, 2.1); prop('crate', x + 8, z - 3.6, g, 0); prop('barrel', x - 8, z - 3.8, g, 0);
      continue;
    }
    if (h.kind === 'tower') {                                       // look-out: a platform on concrete legs, one flight of stairs, a tin roof
      const y = h.y, n = 12, f = y + n * 0.3; h.y0 = y; for (const a of [-1, 1]) for (const b of [-1, 1]) box(x + a * 1.9, z + b * 1.9, 0.35, 0.35, y - 0.5, f + 2.4, 'w_conc');
      box(x, z, 4.4, 4.4, f - 0.22, f, 'w_conc'); stairs(x + 0.9, z + 2.2 + n * 0.37, 0, -1, n, y, 1.4); rail(x, z - 2.15, 4.4, 0.08, f, f + 1); rail(x - 2.15, z, 0.08, 4.4, f, f + 1); rail(x + 2.15, z, 0.08, 4.4, f, f + 1); rail(x - 1, z + 2.15, 2.3, 0.08, f, f + 1);
      island.roofs.push({ k: 'gable', x, z, w: 5.4, d: 5.4, y: f + 2.4, rise: 0.9, ax: true, mat: 'tinrust' }); body(x, z, 5, 5, f + 2.4, f + 2.6); lootAt(x - 1, f, z - 1, 3); lootAt(x + 0.8, f, z - 0.6, 2); U.buildings.push({ cx: x, cz: z, w: 4.4, d: 4.4, h: 6, t: T, N: [], S: [], E: [], W: [], island: true }); continue;
    }
    if (h.kind === 'school') {
      const y = h.y; h.y0 = y; h.y = y + 0.3; const g = h.y, x0 = x - w / 2, x1 = x + w / 2, z0 = z - d / 2, z1 = z + d / 2, m = 'w_yellow'; box(x, z, w + 0.6, d + 0.6, y - 0.6, g, 'w_conc'); box(x, z0 - 1.3, w + 0.6, 2, y - 0.6, g - 0.04, 'w_conc');
      wall(x0, z0, x1, z0, g, h.h, m, [-1, 0, 1].flatMap(i => [[doorC(x + i * 8.6 - 2), 1.5, 0, 2.15], [x + i * 8.6 + 1.6, 1.8, 1, 2.1]])); wall(x0, z1, x1, z1, g, h.h, m, [-1, 0, 1].flatMap(i => [[x + i * 8.6 - 2, 1.8, 1, 2.1], [x + i * 8.6 + 2, 1.8, 1, 2.1]])); wall(x0, z0, x0, z1, g, h.h, m, []); wall(x1, z0, x1, z1, g, h.h, m, [[doorC(z), 1.5, 0, 2.15]]);
      for (const i of [-1, 1]) wall(x + i * 4.3, z0, x + i * 4.3, z1, g, h.h, m, [[doorC(z, 1), 1.5, 0, 2.15]]); for (let i = 0; i < 6; i++) box(x0 + 0.3 + i * (w - 0.6) / 5, z0 - 2.1, 0.22, 0.22, y - 0.4, g + h.h - 0.3, 'w_conc');
      body(x, z - 1, w + 0.4, d + 2.6, g + h.h, g + h.h + 0.2); island.roofs.push({ k: 'gable', x, z: z - 1, w: w + 1.4, d: d + 3.6, y: g + h.h - 0.05, rise: 1.7, ax: true, mat: 'tin' }); U.buildings.push({ cx: x, cz: z, w, d, h: h.h, t: T, N: [], S: [], E: [], W: [], island: true });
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
    const flat = h.kind === 'brick' && h.col !== 3; if (flat) box(x, z, w + T, d + T, h.y + h.h, h.y + h.h + 0.2, 'w_conc'); else body(x, z, w + T, d + T, h.y + h.h, h.y + h.h + 0.1);         // ceiling
    if (flat) { for (const [a, b, sx, sz] of [[0, -1, w + 0.2, 0.15], [0, 1, w + 0.2, 0.15], [-1, 0, 0.15, d + 0.2], [1, 0, 0.15, d + 0.2]]) box(x + a * w / 2, z + b * d / 2, sx, sz, h.y + h.h + 0.2, h.y + h.h + 0.55, 'w_conc'); }
    else island.roofs.push({ k: h.kind === 'cottage' ? 'hip' : 'gable', x, z, w: w + 1.2, d: d + 1.2, y: h.y + h.h - 0.1, rise: h.kind === 'cottage' ? 2.6 : 1.5, ax: w >= d, mat: h.kind === 'cottage' || (h.kind === 'hut' && h.col < 2) ? 'thatch' : ['tin', 'tinworn', 'tinrust', 'tinworn'][h.col % 4] });
  }
  for (const r of island.roofs) if (r.k === 'gable' || r.k === 'hip') {
    const n = Math.ceil(r.rise / 0.37); for (let i = 0; i < n; i++) { const c = 1 - (i + 0.5) / n, hip = r.k === 'hip'; body(r.x, r.z, r.ax && !hip ? r.w : r.w * c, r.ax || hip ? r.d * c : r.d, r.y + r.rise * i / n, r.y + r.rise * (i + 0.5) / n + 0.04); }
  }
  /* the jetty: a long concrete pier with a wide head, as at the real ghat */
  { const zc = -214, x0 = 112, x1 = 214, y = 3.72, w = 5; box((x0 + x1) / 2, zc, x1 - x0, w, y - 0.35, y, 'w_conc'); box(x1 + 6, zc, 12, 18, y - 0.35, y, 'w_conc');
    const gang = 178 - 2.6; rail((x0 + 8 + gang - 1) / 2, zc - w / 2 + 0.08, gang - 1 - x0 - 8, 0.1, y, y + 1); rail((gang + 1 + x1) / 2, zc - w / 2 + 0.08, x1 - gang - 1, 0.1, y, y + 1);      // a gap for the gangway of the ship
    for (const s of [-1, 1]) { if (s > 0) rail((x0 + 8 + x1) / 2, zc + s * (w / 2 - 0.08), x1 - x0 - 8, 0.1, y, y + 1); rail(x1 + 6, zc + s * 8.95, 12, 0.1, y, y + 1); rail(x1 + 0.05, zc + s * 5.8, 0.1, 6.4, y, y + 1); } rail(x1 + 11.95, zc, 0.1, 18, y, y + 1);
    island.jetty = { zc, x0, x1, y, w, head: [x1 + 6, zc, 12, 18] }; for (let i = 0; i < 5; i++) lootAt(x0 + 14 + i * 21, y, zc + rnd(-1.5, 1.5), 1); for (let i = 0; i < 5; i++) lootAt(x1 + rnd(2, 10), y, zc + rnd(-7, 7), 2);
    prop('crate', x1 + 3, zc - 6, y); prop('crate', x1 + 3.9, zc - 6.1, y, 0.2); prop('barrel', x1 + 9, zc + 6, y); prop('barrel', x1 + 9.7, zc + 6.3, y); prop('tyre', x1 + 11, zc + 3, y + 0.3, 1.57); prop('bench', x0 + 40, zc - 1.9, y, 0); prop('bench', x0 + 70, zc + 1.9, y, 3.1416); for (let i = 0; i < 5; i++) island.lamps.push({ x: x0 + 10 + i * 23, y, z: zc - 2.2 });
    island.signs.push({ x: x0 + 1, y: y + 3.2, z: zc, face: 'W', w: 5.4, h: 1.1, t: ['সেন্ট মার্টিন জেটি ঘাট', 'WELCOME TO SAINT MARTIN'], bg: '#0d4f6e', gate: true }); for (const s of [-1, 1]) box(x0 + 1, zc + s * 2.75, 0.25, 0.25, y - 0.8, y + 3.8, 'w_conc'); }
  ghat(at);
  /* fishing boats: some pulled up on the sand, some at anchor. Bodies meet eight boxes that follow the hull, bullets the hull itself */
  const boat = (x, z, ax, land, s = 1) => { const y = land ? at(x, z) - 0.12 : SEA - 0.42, W = 2.7 * s, turn = x * 7 % 2 > 1, f = (ax ? 1 : -1) * (turn ? -1 : 1); island.boats.push({ x, y, z, ax, s, col: (srand() * 5) | 0, land, rot: (ax ? 0 : Math.PI / 2) + (turn ? Math.PI : 0) });
    for (const [a, b] of [[-1, -0.9], [-0.9, -0.72], [-0.72, -0.48], [-0.48, 0.48], [0.48, 0.72], [0.72, 0.86], [0.86, 0.95], [0.95, 1]]) { const p = island.hull(a), q = island.hull(b), m = island.hull((a + b) / 2), k = f * (p.x + q.x) / 2 * s, l = (q.x - p.x) * s, w = m.w * 2 * s, lo = Math.min(p.bot, q.bot); body(ax ? x + k : x, ax ? z : z + k, ax ? l : w, ax ? w : l, lo < 0.1 ? y - 0.5 : y + lo * s, y + (m.top - 0.08) * s); }
    if (land) { lootAt(ax ? x : x + W / 2 + 0.8, at(x, z), ax ? z + W / 2 + 0.8 : z, 1.3); } };
  let k = 0; for (let t = 0; t < 900 && k < 17; t++) { const z = Math.round(rnd(-300, 236)), e = srand() < 0.72 ? 1 : -1; let x = 15; while (shore(x, z) > 5.5 && Math.abs(x) < 170) x += e; if (Math.abs(z + 214) < 12 && e > 0) continue; if (island.boats.some(b => Math.hypot(b.x - x, b.z - z) < 9)) continue; const d = shore(x, z); if (d < 3.5 || d > 7) continue; boat(x, z, srand() < 0.4, true, rnd(0.85, 1.1)); k++; }
  for (const [x, z] of [[150, -208.2], [166, -208.4], [183, -208.2], [199, -208.5]]) boat(x, z, true, false, 1.15);      // tied up along the pier
  for (const [x, z] of [[176, -196], [196, -240], [160, -244], [184, -178], [152, -186], [208, -188], [222, -238], [168, -168], [140, -178], [212, -258], [180, -256], [236, -200], [146, -256], [150, -120], [118, -96], [-160, -220], [-140, -110], [96, 40], [104, 84], [74, 170], [-96, 40]]) if (shore(x, z) < -14) boat(x, z, srand() < 0.5, false, rnd(0.9, 1.25));
  /* coral rock: thick on the west and south beaches, everywhere on Chera Dip */
  const RB = { rockA: [[0, -2, 2, 2.1, 1.05], [-0.25, -4, 1.5, 1.1, 0.8], [0.5, 0.25, 1.1, 1.6, 1], [-0.25, 2, 1.6, 2, 0.9]], rockB: [[-3, 0.5, 2, 4, 1.15], [-1, 0.5, 2, 3, 1.15], [1.5, -0.25, 1, 1.6, 0.85], [2.8, 1.25, 2.4, 1.5, 0.85]], rockC: [[0, -0.25, 2, 2.5, 1], [-1.2, 0.25, 0.6, 1.5, 0.9]], stones: [] };
  function rock(x, z, kind, s) { const q = (srand() * 4) | 0, y = at(x, z) - 0.06; island.rocks.push({ k: kind, x, y, z, q, s }); for (const [bx, bz, bw, bd, bh] of RB[kind]) { const c = [1, 0, -1, 0][q], n = [0, 1, 0, -1][q], rx = bx * c + bz * n, rz = -bx * n + bz * c, sw = q % 2; B(x + rx * s, z + rz * s, (sw ? bd : bw) * s, (sw ? bw : bd) * s, y + bh * s, null, 2, y - 1, false).walk = true; } }
  const clear = (x, z, r) => { for (const h of houses) if (Math.abs(h.x - x) < h.w / 2 + r && Math.abs(h.z - z) < h.d / 2 + r + (h.kind === 'hotel' && r > 2 ? 2.2 : 0) + (h.kind === 'resort' || h.kind === 'shelter'  || h.kind === 'tower' ? 4 : 0)) return false; return true; };
  let n = 0; for (let t = 0; t < 9000 && n < 175; t++) {
    const x = rnd(-170, 170), z = rnd(-335, 340), d = shore(x, z); if (d < -15 || d > 9) continue; const west = x < 0, south = z > 150, cd = z > 262; if (srand() > (cd ? 1 : south ? 0.7 : west ? 0.6 : 0.16)) continue;
    if ((Math.abs(z + 214) < 10 && x > 60) || island.boats.some(b => Math.hypot(b.x - x, b.z - z) < 10) || island.rocks.some(r => Math.hypot(r.x - x, r.z - z) < (cd ? 5.5 : 7)) || (cd && Math.hypot(x - 20, z - 302) < 9)) continue;
    rock(x, z, pick(['rockA', 'rockB', 'rockC', 'rockC', 'stones', 'stones']), rnd(0.75, 1.5)); n++;
  }
  for (const [x, z] of [[-30, -96], [44, -96], [-44, 4], [56, 96], [-40, 130], [30, 150], [-64, -160], [84, -240], [-24, -316], [-90, -262], [66, -120]]) if (clear(x, z, 5) && pathDist(x, z) > 6) rock(x, z, 'rockC', rnd(1.5, 1.9));     // inland cover
  /* plants */
  const taken = new Map(), key = (x, z) => Math.floor(x / 6) * 1000 + Math.floor(z / 6), near = (x, z, r) => { for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const p of taken.get(key(x + i * 6, z + j * 6)) || []) if (Math.hypot(p[0] - x, p[1] - z) < r) return true; return false; }, put = (x, z) => { const q = key(x, z); if (!taken.has(q)) taken.set(q, []); taken.get(q).push([x, z]); };
  const inField = (x, z, m) => FIELDS.some(f => Math.abs(f[0] - x) < f[2] / 2 + m && Math.abs(f[1] - z) < f[3] / 2 + m), offBoat = (x, z) => !island.boats.some(b => b.land && Math.hypot(b.x - x, b.z - z) < 6.5);
  const pier = (x, z) => x > 84 && Math.abs(z + 214) < 16, spot = (x, z, r, c, w) => clear(x, z, c) && pathDist(x, z) > w && !inField(x, z, 0.7) && !near(x, z, r) && offBoat(x, z) && !pier(x, z) && !propAt(x, z);
  const propAt = (x, z) => island.props.some(p => Math.abs(p.x - x) < 2 && Math.abs(p.z - z) < 2) || island.poles.some(p => Math.hypot(p.x - x, p.z - z) < 1.6);
  /* trees: k = kind, H = height, R = crown. Real groves: the crowns touch, kinds are mixed, open grass in between */
  const TR = island.trees, tree = (k, x, z, s, trunk) => { put(x, z); const y = at(x, z) - 0.08; TR.push({ k, x, y, z, s, rot: rnd(0, 6.283), v: (srand() * 2) | 0 }); if (trunk) { B(x, z, trunk * s, trunk * s, y + 5, null, 1, y - 1, false); U.trees.push({ x, z, y, sc: s, n: 900 + TR.length }); } };
  const wood = (x, z) => fbm2(x * 0.034 + 170, z * 0.034 + 60, 2), far = (l, x, z, r) => !l.some(p => Math.hypot(p.x - x, p.z - z) < r);
  { const big = []; for (let t = 0; t < 6000 && big.length < 46; t++) { const x = rnd(-120, 120), z = rnd(-312, 225), d = shore(x, z), p = pathDist(x, z); if (d < 24 || p > 26 || !far(big, x, z, 13) || !spot(x, z, 4, 3.4, 3.2)) continue; big.push({ x, z }); tree('koroi', x, z, rnd(0.8, 1.2), 0.85); } }      // the big old trees by the road
  n = 0; for (let t = 0; t < 16000 && n < 330; t++) { const x = rnd(-150, 150), z = rnd(-330, 245), d = shore(x, z); if (d < 9.5 || d > 27 || fbm2(x * 0.03 + 11, z * 0.03 + 77, 2) < 0.47 || !spot(x, z, 2.5, 2.2, 2.6)) continue; tree('jhau', x, z, rnd(0.82, 1.28), 0.34); n++; }      // jhau (casuarina): tall rows behind the beach
  n = 0; for (let t = 0; t < 30000 && n < 400; t++) {
    const x = rnd(-125, 125), z = rnd(-314, 240), d = shore(x, z), q = wood(x, z); if (d < 13 || (z < -224 && pathDist(x, z) < 9 && srand() < 0.75) || (z > -118 && z < 88 && d > 26 && srand() < 0.8) || srand() > (q - 0.47) * 7 + (d < 24 ? 0.12 : 0.02) || !spot(x, z, 3.3, 2.1, 2.6)) continue;
    const k = d < 30 && srand() < 0.55 ? 'badam' : z < -225 && srand() < 0.35 ? 'krishna' : srand() < 0.09 ? 'krishna' : srand() < 0.62 ? 'mango' : 'badam'; tree(k, x, z, rnd(0.86, 1.22), 0.46); n++;
  }
  for (const h of houses) {                                           // around the houses: banana, betel palms, a mango tree for shade
    if (!['tin', 'hut', 'cottage', 'brick', 'school'].includes(h.kind)) continue; const g = srand(), m = g < 0.5 ? 5 : g < 0.85 ? 8 : 0, kk = srand() < 0.55 ? 'banana' : 'supari', a0 = rnd(0, 6.283);
    for (let i = 0, t = 0; i < m && t < 60; t++) { const a = a0 + rnd(-0.75, 0.75), r = Math.max(h.w, h.d) / 2 + rnd(1.6, 5), x = h.x + Math.cos(a) * r, z = h.z + Math.sin(a) * r; if (shore(x, z) < 12 || !spot(x, z, kk === 'banana' ? 1.5 : 1.1, 1, 2)) continue; tree(kk, x, z, rnd(0.75, 1.2), kk === 'supari' ? 0.2 : 0); i++; }
    for (let t = 0; t < 20; t++) { const a = a0 + 3 + rnd(-1, 1), r = Math.max(h.w, h.d) / 2 + rnd(2.6, 5), x = h.x + Math.cos(a) * r, z = h.z + Math.sin(a) * r; if (shore(x, z) < 14 || !spot(x, z, 3, 2.2, 2.4)) continue; tree(srand() < 0.7 ? 'mango' : 'krishna', x, z, rnd(0.84, 1.08), 0.46); break; }
  }
  n = 0; for (let t = 0; t < 4000 && n < 34; t++) { const x = rnd(-110, 110), z = rnd(-300, 220), d = shore(x, z); if (d < 20 || !spot(x, z, 3, 2, 2.6) || !far(TR.filter(q => q.k === 'bamboo'), x, z, 9)) continue; tree('bamboo', x, z, rnd(0.8, 1.2), 1.1); n++; }
  n = 0; for (let t = 0; t < 40000 && n < 1000; t++) {                // coconut palms: thick along the shore and in groves, a third of them tall
    const x = rnd(-150, 150), z = rnd(-330, 325), d = shore(x, z); if (d < 9) continue; const grove = fbm2(x * 0.03 + 70, z * 0.03 + 20, 2); if (srand() > (d < 28 ? 0.45 : 0.03) + (grove - 0.47) * 4) continue;
    if (!spot(x, z, 2.1, 1.5, 2.4)) continue; put(x, z); const y = at(x, z) - 0.05, s = srand() < 0.34 ? rnd(1.3, 1.8) : rnd(0.96, 1.3), sea = d < 30 ? 1 : 0;
    island.palms.push({ x, y, z, s, rot: rnd(0, 6.283), v: (srand() * 3) | 0, lean: rnd(0.02, 0.1) + sea * rnd(0, 0.1) }); B(x, z, 0.32, 0.32, y + 6 * s, null, 1, y - 1, false); U.trees.push({ x, z, y, sc: s, n }); n++;
  }
  n = 0; for (let t = 0; t < 9000 && n < 330; t++) {                 // keya (screw pine) hedges behind the beach
    const x = rnd(-150, 150), z = rnd(-330, 330), d = shore(x, z), bon = Math.hypot((x + 50) / 24, (z - 78) / 26) < 1; if (d < 9 || (!bon && (d > 22 || fbm2(x * 0.05 + 5, z * 0.05 + 90, 2) < 0.5))) continue;
    if (!clear(x, z, 2) || pathDist(x, z) < 2.6 || near(x, z, bon ? 2.4 : 2.1) || !offBoat(x, z)) continue; put(x, z); island.keya.push({ x, y: at(x, z) - 0.05, z, s: rnd(0.75, 1.35), rot: rnd(0, 6.283) }); n++;
  }
  n = 0; for (let t = 0; t < 20000 && n < 760; t++) { const x = rnd(-150, 150), z = rnd(-330, 325), d = shore(x, z); if (d < 13 || (wood(x, z) < 0.46 && srand() < 0.75) || !clear(x, z, 0.9) || pathDist(x, z) < 1.9 || inField(x, z, 0.5) || near(x, z, 0.9)) continue; put(x, z); island.shrubs.push({ x, y: at(x, z) - 0.03, z, s: rnd(0.7, 1.3), rot: rnd(0, 6.283), v: srand() }); n++; }
  /* yards: fences, drying racks for shutki, barrels, chairs */
  for (let t = 0, r = 0; t < 500 && r < 12; t++) { const z = Math.round(rnd(-300, 230)), e = srand() < 0.6 ? 1 : -1; let x = 12; while (shore(x, z) > 15 && Math.abs(x) < 160) x += e; if (!clear(x, z, 4) || pathDist(x, z) < 4 || near(x, z, 3) || Math.abs(z + 214) < 10 || !offBoat(x, z) || island.racks.some(q => Math.hypot(q.x - x, q.z - z) < 14)) continue; put(x, z); const y = at(x, z); island.racks.push({ x, y, z, ax: false }); lootAt(x + 1.6, y, z, 1); r++; }
  for (const h of houses) if (!['tower', 'shop', 'hotel'].includes(h.kind) && srand() < 0.5) { const s = srand() < 0.5 ? -1 : 1, x = h.x + s * (h.w / 2 + 1.3), z = h.z + rnd(-h.d / 2 + 0.6, h.d / 2 - 0.6); if (h.door === (s > 0 ? 'E' : 'W') || !clear(x, z, 0.4) || near(x, z, 1)) continue; prop(pick(['barrel', 'crate', 'tyre', 'basket', 'chair', 'barrel']), x, z, at(x, z) + 0.01, rnd(0, 6.283)); }
  for (const p of PLACES) { for (let i = 0; i < 7; i++) { const x = p.x + rnd(-20, 20), z = p.z + rnd(-20, 20); if (shore(x, z) > 6 && clear(x, z, 0.8) && !near(x, z, 1)) lootAt(x, at(x, z), z, 0.7); } U.POIS.push([p.x, p.z]); }
}
return { half: HALF, spawnZ: 40, height, build, island, sea: SEA, wade: WADE, fineNav: true, start: [6, -214], bg: 'rgba(20,70,95,.6)' };
};
});
