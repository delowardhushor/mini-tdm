/* Measures the scanned rocks and cars, so that bullets stop where the stone is and not where the box around it is:
     node tools/build-shapes.mjs          reads vendor/maps/*.glb and vendor/island/*.glb, writes shapes.js
   Every model is looked at from above in N x N squares; per square: how high the stone reaches and how far down it goes (0..250 of the height, 255 = nothing there). */
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core'; import { ALL_EXTENSIONS } from '@gltf-transform/extensions'; import { MeshoptDecoder } from 'meshoptimizer';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), N = 40, SUB = 3; await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const LIST = { rockA: 'maps', rockB: 'maps', rockD: 'maps', car: 'maps', 'island/rockA': 'island', 'island/rockB': 'island', 'island/rockC': 'island' }, out = [];
for (const [k, dir] of Object.entries(LIST)) {
  const doc = await io.read(path.join(root, 'vendor', dir, k.split('/').pop() + '.glb')), T = [], lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
  for (const node of doc.getRoot().listNodes()) { const me = node.getMesh(); if (!me) continue; const m = node.getWorldMatrix();
    for (const p of me.listPrimitives()) { const a = p.getAttribute('POSITION'), ix = p.getIndices(), n = ix ? ix.getCount() : a.getCount(), v = [];
      for (let i = 0; i < a.getCount(); i++) { const [x, y, z] = a.getElement(i, []), q = [0, 1, 2].map(r => m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r]); v.push(q); for (let r = 0; r < 3; r++) { lo[r] = Math.min(lo[r], q[r]); hi[r] = Math.max(hi[r], q[r]); } }
      for (let i = 0; i < n; i += 3) T.push([0, 1, 2].map(j => v[ix ? ix.getScalar(i + j) : i + j])); } }
  const size = hi.map((h, r) => h - lo[r]), M = N * SUB, top = new Float32Array(M * M).fill(-1), bot = new Float32Array(M * M).fill(9);
  for (const t of T) {                                               // upright lines through every triangle
    const p = t.map(q => [(q[0] - lo[0]) / size[0] * M - 0.5, (q[1] - lo[1]) / size[1], (q[2] - lo[2]) / size[2] * M - 0.5]), [a, b, c] = p, D = (b[0] - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (b[2] - a[2]); if (Math.abs(D) < 1e-9) continue;
    for (let j = Math.max(0, Math.ceil(Math.min(a[2], b[2], c[2]))); j <= Math.min(M - 1, Math.max(a[2], b[2], c[2])); j++) for (let i = Math.max(0, Math.ceil(Math.min(a[0], b[0], c[0]))); i <= Math.min(M - 1, Math.max(a[0], b[0], c[0])); i++) {
      const u = ((i - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (j - a[2])) / D, w = ((b[0] - a[0]) * (j - a[2]) - (i - a[0]) * (b[2] - a[2])) / D; if (u < -1e-6 || w < -1e-6 || u + w > 1 + 1e-6) continue;
      const y = a[1] + u * (b[1] - a[1]) + w * (c[1] - a[1]), q = j * M + i; if (y > top[q]) top[q] = y; if (y < bot[q]) bot[q] = y; } }
  const d = new Uint8Array(N * N * 2).fill(255); let full = 0;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { let n = 0, h = 0, l = 9; for (let q = 0; q < SUB; q++) for (let w = 0; w < SUB; w++) { const e = (j * SUB + q) * M + i * SUB + w; if (top[e] < 0) continue; n++; h += top[e]; l = Math.min(l, bot[e]); } if (n * 2 < SUB * SUB) continue; full++; d[(j * N + i) * 2] = Math.round(h / n * 250); d[(j * N + i) * 2 + 1] = l < 0.12 ? 0 : Math.round(l * 250); }
  console.log(k, T.length + ' triangles', size.map(q => q.toFixed(2)).join(' x '), Math.round(full / N / N * 100) + '% of the square');
  out.push(`  '${k}': { min: [${lo.map(q => +q.toFixed(4))}], size: [${size.map(q => +q.toFixed(4))}], d: '${Buffer.from(d).toString('base64')}' }`);
}
fs.writeFileSync(path.join(root, 'shapes.js'), `/* made by tools/build-shapes.mjs: the shapes of the scanned rocks and cars, for bullets and lines of sight. ${N} x ${N} squares seen from above, two bytes each: top, underside */
(function (root, s) { if (typeof module === 'object' && module.exports) module.exports = s; else root.Shapes = s; })(typeof self !== 'undefined' ? self : this, { N: ${N},
${out.join(',\n')}
});\n`);
console.log('shapes.js', (fs.statSync(path.join(root, 'shapes.js')).size / 1024 | 0) + ' KB');
