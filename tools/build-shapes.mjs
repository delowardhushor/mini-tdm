/* Measures the scanned rocks and cars, the boats and props of the island and the trunks of the trees, so that bullets stop where the stone is and not where the box around it is:
     node tools/build-shapes.mjs          reads vendor/maps/*.glb, vendor/island/*.glb and island.js, writes shapes.js
   Every model is looked at from above in N x N squares; per square: how high the stone reaches and how far down it goes (0..250 of the height, 255 = nothing there). */
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core'; import { ALL_EXTENSIONS } from '@gltf-transform/extensions'; import { MeshoptDecoder } from 'meshoptimizer';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), N40 = 40, SUB = 3; await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const LIST = { rockA: 'maps', rockB: 'maps', rockD: 'maps', car: 'maps', 'island/rockA': 'island', 'island/rockB': 'island', 'island/rockC': 'island', 'prop/table': 'island', 'prop/bench': 'island',
  'prop/boat': 'made', 'prop/van': 'made', 'prop/tank': 'made', 'prop/nets': 'made', 'prop/coconuts': 'made', 'prop/lounger': 'made' }, out = [];      // made = built by island.js, not a file
/* FLOOR = below this part of the height a thing counts as standing on the ground; 1 = always (a heap: nothing to shoot through under it) */
const FLOOR = { 'prop/table': 0.02, 'prop/bench': 0.02, 'prop/boat': 0.01, 'prop/van': 0.02, 'prop/tank': 1, 'prop/nets': 1, 'prop/coconuts': 1, 'prop/lounger': 0.02 };
const { createRequire } = await import('node:module'); globalThis.window = globalThis; (0, eval)(fs.readFileSync(path.join(root, 'vendor/three.bundle.js'), 'utf8')); globalThis.Shared = createRequire(import.meta.url)('../shared.js'); const Isl = (0, eval)(fs.readFileSync(path.join(root, 'island.js'), 'utf8') + '\n;Island');
const FINE = { 'prop/boat': 80 };                                     // long and steep: smaller squares
for (const [k, dir] of Object.entries(LIST)) {
  const N = FINE[k] || N40;
  const T = [], lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; if (dir === 'made') for (const t of Isl.solid(k.split('/').pop())) { T.push(t); for (const q of t) for (let r = 0; r < 3; r++) { lo[r] = Math.min(lo[r], q[r]); hi[r] = Math.max(hi[r], q[r]); } }
  else { const doc = await io.read(path.join(root, 'vendor', dir, k.split('/').pop() + '.glb')); for (const node of doc.getRoot().listNodes()) { const me = node.getMesh(); if (!me) continue; const m = node.getWorldMatrix();
    for (const p of me.listPrimitives()) { const a = p.getAttribute('POSITION'), ix = p.getIndices(), n = ix ? ix.getCount() : a.getCount(), v = [];
      for (let i = 0; i < a.getCount(); i++) { const [x, y, z] = a.getElement(i, []), q = [0, 1, 2].map(r => m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r]); v.push(q); for (let r = 0; r < 3; r++) { lo[r] = Math.min(lo[r], q[r]); hi[r] = Math.max(hi[r], q[r]); } }
      for (let i = 0; i < n; i += 3) T.push([0, 1, 2].map(j => v[ix ? ix.getScalar(i + j) : i + j])); } } }
  const size = hi.map((h, r) => h - lo[r]), M = N * SUB, top = new Float32Array(M * M).fill(-1), bot = new Float32Array(M * M).fill(9);
  for (const t of T) {                                               // upright lines through every triangle
    const p = t.map(q => [(q[0] - lo[0]) / size[0] * M - 0.5, (q[1] - lo[1]) / size[1], (q[2] - lo[2]) / size[2] * M - 0.5]), [a, b, c] = p, D = (b[0] - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (b[2] - a[2]); if (Math.abs(D) < 1e-9) continue;
    for (let j = Math.max(0, Math.ceil(Math.min(a[2], b[2], c[2]))); j <= Math.min(M - 1, Math.max(a[2], b[2], c[2])); j++) for (let i = Math.max(0, Math.ceil(Math.min(a[0], b[0], c[0]))); i <= Math.min(M - 1, Math.max(a[0], b[0], c[0])); i++) {
      const u = ((i - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (j - a[2])) / D, w = ((b[0] - a[0]) * (j - a[2]) - (i - a[0]) * (b[2] - a[2])) / D; if (u < -1e-6 || w < -1e-6 || u + w > 1 + 1e-6) continue;
      const y = a[1] + u * (b[1] - a[1]) + w * (c[1] - a[1]), q = j * M + i; if (y > top[q]) top[q] = y; if (y < bot[q]) bot[q] = y; } }
  const d = new Uint8Array(N * N * 2).fill(255); let full = 0;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { let n = 0, h = 0, l = 9; for (let q = 0; q < SUB; q++) for (let w = 0; w < SUB; w++) { const e = (j * SUB + q) * M + i * SUB + w; if (top[e] < 0) continue; n++; h += top[e]; l = Math.min(l, bot[e]); } if (n * 2 < SUB * SUB) continue; full++; d[(j * N + i) * 2] = Math.round(h / n * 250); d[(j * N + i) * 2 + 1] = l < (FLOOR[k] ?? 0.12) ? 0 : Math.round(l * 250); }
  console.log(k, T.length + ' triangles', size.map(q => q.toFixed(2)).join(' x '), Math.round(full / N / N * 100) + '% of the square');
  out.push(`  '${k}': { min: [${lo.map(q => +q.toFixed(4))}], size: [${size.map(q => +q.toFixed(4))}],${N === N40 ? '' : ` n: ${N},`} d: '${Buffer.from(d).toString('base64')}' }`);
}
/* ---- trunks: stems as lists of x, y, z, radius (model space, metres). The scanned trees are cut into slices from the ground up, the ones island.js makes tell us their own ---- */
const trunks = {}, r3 = v => +v.toFixed(3);
for (const k of ['firA', 'firB', 'broad']) {
  const doc = await io.read(path.join(root, 'vendor/maps', k + '.glb')), T = []; for (const node of doc.getRoot().listNodes()) { const me = node.getMesh(); if (!me) continue; const m = node.getWorldMatrix();
    for (const p of me.listPrimitives()) { const a = p.getAttribute('POSITION'), ix = p.getIndices(), n = ix ? ix.getCount() : a.getCount(), v = []; for (let i = 0; i < a.getCount(); i++) { const [x, y, z] = a.getElement(i, []); v.push([0, 1, 2].map(r => m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r])); } for (let i = 0; i < n; i += 3) T.push([0, 1, 2].map(j => v[ix ? ix.getScalar(i + j) : i + j])); } }
  const pts = []; let c = [0, 0], cr = 0, ly = 0;
  for (let y = 0.02; y < 6; y += y < 0.6 ? 0.15 : 0.3) {
    const seg = [], up = new Map(), key = p => p.map(q => Math.round(q * 1e3)).join(), find = q => { while (up.get(q) !== q) q = up.get(q); return q; };
    for (const t of T) { const q = []; for (let i = 0; i < 3; i++) { let a = t[i], b = t[(i + 1) % 3]; if ((a[1] < y) === (b[1] < y)) continue; if (a[1] > b[1]) [a, b] = [b, a]; const f = (y - a[1]) / (b[1] - a[1]); q.push([a[0] + (b[0] - a[0]) * f, a[2] + (b[2] - a[2]) * f]); } if (q.length === 2) { const [A, B] = q.map(key); for (const k of [A, B]) if (!up.has(k)) up.set(k, k); up.set(find(A), find(B)); seg.push([q[0], q[1], A]); } }
    const by = new Map(); for (const g of seg) { const k = find(g[2]); if (!by.has(k)) by.set(k, []); by.get(k).push(g); }
    let best = null; for (const l of by.values()) { let w = 0, x = 0, z = 0, r = 0; for (const [a, b] of l) { const d = Math.hypot(a[0] - b[0], a[1] - b[1]); w += d; x += (a[0] + b[0]) / 2 * d; z += (a[1] + b[1]) / 2 * d; } if (!w) continue; x /= w; z /= w; for (const [a, b] of l) r += Math.hypot((a[0] + b[0]) / 2 - x, (a[1] + b[1]) / 2 - z) * Math.hypot(a[0] - b[0], a[1] - b[1]) / w; const off = Math.hypot(x - c[0], z - c[1]); const s = off + (cr ? Math.abs(r - cr) * 1.5 : -r); if (off < (y - ly) * 0.55 + 0.04 && r > 0.012 && (!cr || (r > cr * 0.55 && r < cr * 1.45)) && (!best || s < best[3])) best = [x, z, r, s]; }                // the slice that carries on the stem below it, not a branch next to it
    if (!best) continue; c = best; cr = best[2]; ly = y; pts.push([best[0], y, best[1], best[2]]); if (cr < 0.016) break;
  }
  pts.unshift([pts[0][0], -0.6, pts[0][2], pts[0][3]]); trunks[k] = [pts]; console.log('trunk', k, pts.length + ' points, radius', pts.map(p => p[3].toFixed(2)).join(' '));
}
trunks.mast = [Isl.MAST]; {
  for (const [k, n] of [['palm', 3], ['koroi', 2], ['mango', 2], ['krishna', 2], ['badam', 2], ['jhau', 2], ['bamboo', 2], ['supari', 1]]) for (let v = 0; v < n; v++) {
    const l = Isl.stems(k, v).map((P, i) => { const min = k === 'bamboo' ? 0.03 : i ? 0.08 : 0.04; let e = P.findIndex(p => p[3] < min || p[1] > 9); if (e < 0) e = P.length; else if (e > 0 && P[e][1] <= 9) { const a = P[e - 1], b = P[e], f = (a[3] - min) / (a[3] - b[3]); P = [...P.slice(0, e), a.map((q, j) => q + (b[j] - q) * f)]; e++; } return P.slice(0, e); }).filter(P => P.length > 1);
    trunks[k + v] = l; console.log('trunk', k + v, l.length + ' stems'); } }
fs.writeFileSync(path.join(root, 'shapes.js'), `/* made by tools/build-shapes.mjs: the shapes of the scanned rocks and cars and of the boats and props of the island, for bullets and lines of sight. ${N40} x ${N40} squares (or n x n) seen from above, two bytes each: top, underside.
   trunks = the stems of every kind of tree: x, y, z, radius from the ground up */
(function (root, s) { if (typeof module === 'object' && module.exports) module.exports = s; else root.Shapes = s; })(typeof self !== 'undefined' ? self : this, { N: ${N40},
${out.join(',\n')},
  trunks: {
${Object.entries(trunks).map(([k, l]) => `    ${k}: ${JSON.stringify(l.map(P => P.flat().map(r3)))}`).join(',\n')}
  }
});\n`);
console.log('shapes.js', (fs.statSync(path.join(root, 'shapes.js')).size / 1024 | 0) + ' KB');
