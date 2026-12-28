/* Downloads the CC0 assets of DEPOT and SNOW VALLEY from Poly Haven (polyhaven.com, public domain) and shrinks them for the browser into vendor/maps/.
     node tools/build-map-assets.mjs <cache dir> [name ...]          (no names = everything; several runs can work side by side on different names)
   Textures: 1k JPG (colour, normal, "arm" = occlusion / roughness / metal). Skies: JPG to look at + 1k HDR to light the scene; the direction of the sun goes into sky_*.json.
   Models: simplified, WebP textures, meshopt-compressed glb.
   Trees: a scanned tree has a million triangles of needles. The needles are sorted into boughs, every bough is drawn flat into one cell of a picture (a small software
   rasteriser, no GPU needed) and becomes one bent card in the game: 64 cards look like the scan and cost nothing. */
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { flatten, join, weld, simplifyPrimitive, prune, dedup, textureCompress, meshopt } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder, MeshoptSimplifier } from 'meshoptimizer';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), OUT = path.join(root, 'vendor', 'maps');
const [cache, ...only] = process.argv.slice(2); if (!cache) { console.error('usage: node tools/build-map-assets.mjs <cache dir> [name ...]'); process.exit(1); }
fs.mkdirSync(OUT, { recursive: true }); fs.mkdirSync(cache, { recursive: true });
const UA = { headers: { 'User-Agent': 'asset-fetch/1.0' } };
async function grab(url, to) {
  if (fs.existsSync(to)) return to; fs.mkdirSync(path.dirname(to), { recursive: true });
  const r = await fetch(url, UA); if (!r.ok) throw new Error(url + ' ' + r.status);
  const part = to + '.' + process.pid + '.part'; fs.writeFileSync(part, Buffer.from(await r.arrayBuffer())); fs.renameSync(part, to); return to;
}
const files = async id => { const f = path.join(cache, id + '.files.json'); await grab('https://api.polyhaven.com/files/' + id, f); return JSON.parse(fs.readFileSync(f)); };
const out = f => path.join(OUT, f), kb = f => (fs.statSync(out(f)).size / 1024 | 0) + ' KB';

/* name in the game: [Poly Haven id, maps, size, { grey: 1 = without colour, so the game can paint it; crop: [x, y, w, h] in parts of the picture; turn: degrees }] */
const TEX = {
  brick: ['brick_wall_001', 'cnr', 1024], wall: ['concrete_slab_wall_02', 'cn', 1024], conc: ['concrete_layers', 'cn', 1024], floor: ['concrete_floor_worn_001', 'cnr', 1024], cont: ['container_side', 'cnr', 1024, { grey: 1 }],
  roof: ['corrugated_iron_03', 'cnr', 1024], ground: ['forrest_ground_01', 'cn', 1024], dirt: ['forest_ground_04', 'cn', 1024], gravel: ['rocky_trail', 'cn', 1024],
  snow: ['snow_02', 'cn', 1024], snowtrod: ['snow_03', 'cn', 1024], rock: ['rock_face_03', 'cn', 1024], wood: ['weathered_brown_planks', 'cn', 1024], logs: ['wood_trunk_wall', 'cn', 1024], stone: ['rock_wall_12', 'cn', 1024], firbark: ['pine_bark', 'cn', 512],
};
async function texture(name) {
  const [id, maps, size, o = {}] = TEX[name], f = await files(id), src = { c: f.Diffuse || f.diff, n: f.nor_gl, r: f.arm || f.Rough };
  await Promise.all([...maps].map(async m => {
    const u = src[m]['1k'].jpg.url, p = await grab(u, path.join(cache, id, path.basename(u))); let im = sharp(p).resize(size, size); if (o.grey && m === 'c') im = im.greyscale().normalise({ lower: 1, upper: 99 }).toColourspace('srgb');
    await im.jpeg({ quality: m === 'n' ? 84 : 80, chromaSubsampling: m === 'n' ? '4:4:4' : '4:2:0', mozjpeg: true }).toFile(out(`${name}_${m}.jpg`));
  }));
  console.log('texture', name, [...maps].map(m => kb(`${name}_${m}.jpg`)).join(' '));
}

const SKIES = { sky_depot: 'kloofendal_38d_partly_cloudy_puresky', sky_snow: 'kloofendal_43d_clear_puresky' };
function readHDR(buf) {                                                // Radiance .hdr (new-style run lengths) -> { w, h, data: Float32 rgb }
  let p = 0, line = () => { let s = ''; while (buf[p] !== 10) s += String.fromCharCode(buf[p++]); p++; return s; }, l; while ((l = line()) !== '') if (l === undefined) break;
  const [, H, , W] = line().split(' '), h = +H, w = +W, data = new Float32Array(w * h * 3), row = new Uint8Array(w * 4);
  for (let y = 0; y < h; y++) {
    p += 4; for (let c = 0; c < 4; c++) for (let x = 0; x < w;) { let n = buf[p++]; if (n > 128) { n -= 128; const v = buf[p++]; while (n--) row[c * w + x++] = v; } else while (n--) row[c * w + x++] = buf[p++]; }
    for (let x = 0; x < w; x++) { const e = row[3 * w + x], k = e ? 2 ** (e - 136) : 0; for (let c = 0; c < 3; c++) data[(y * w + x) * 3 + c] = row[c * w + x] * k; }
  }
  return { w, h, data };
}
async function sky(name) {
  const id = SKIES[name], f = await files(id);
  const [hdr, jpg] = await Promise.all([grab(f.hdri['1k'].hdr.url, path.join(cache, id, '1k.hdr')), grab(f.tonemapped.url, path.join(cache, id, 'tm.jpg'))]);
  fs.copyFileSync(hdr, out(name + '.hdr'));
  const { w, h, data } = readHDR(fs.readFileSync(hdr)); let m = 0; for (let i = 0; i < data.length; i += 3) m = Math.max(m, data[i] + data[i + 1] + data[i + 2]);
  let sx = 0, sy = 0, sz = 0; const hz = [0, 0, 0]; let hn = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 3, v = data[i] + data[i + 1] + data[i + 2], th = (y + 0.5) / h * Math.PI, ph = ((x + 0.5) / w - 0.5) * 2 * Math.PI;
    if (v > m * 0.3) { sx += Math.sin(th) * Math.cos(ph) * v; sy += Math.cos(th) * v; sz += Math.sin(th) * Math.sin(ph) * v; }
    if (y > h * 0.47 && y < h * 0.495) { for (let c = 0; c < 3; c++) hz[c] += Math.min(data[i + c], 3); hn++; }
  }
  const n = Math.hypot(sx, sy, sz); fs.writeFileSync(out(name + '.json'), JSON.stringify({ sun: [sx / n, sy / n, sz / n].map(v => +v.toFixed(4)), horizon: hz.map(v => +(v / hn).toFixed(3)) }));
  const im = sharp(jpg, { limitInputPixels: false }), md = await im.metadata();
  await im.extract({ left: 0, top: 0, width: md.width, height: Math.round(md.height * 0.53) }).resize(4096, Math.round(2048 * 0.53)).jpeg({ quality: 86, mozjpeg: true }).toFile(out(name + '.jpg'));     // only the part above the horizon
  console.log('sky', name, kb(name + '.jpg'), kb(name + '.hdr'), fs.readFileSync(out(name + '.json'), 'utf8'));
}

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const triCount = p => (p.getIndices() ? p.getIndices().getCount() : p.getAttribute('POSITION').getCount()) / 3;
async function gltf(id) {
  const f = await files(id), g = f.gltf['1k'].gltf, dir = path.join(cache, id), main = path.join(dir, path.basename(g.url));
  await Promise.all([grab(g.url, main), ...Object.entries(g.include).map(([rel, v]) => { const to = path.resolve(dir, rel); if (!to.startsWith(path.resolve(dir) + path.sep)) throw new Error('bad path ' + rel); return grab(v.url, to); })]);
  await MeshoptEncoder.ready; await MeshoptDecoder.ready; await MeshoptSimplifier.ready;
  const doc = await io.read(main); doc.setLogger({ debug() {}, info() {}, warn: console.warn, error: console.error }); return doc;
}
async function save(doc, name, tex) {
  await doc.transform(prune({ keepAttributes: false }), dedup(), textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [tex, tex], quality: 82 }), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  await io.write(out(name + '.glb'), doc); let t = 0; for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) t += triCount(p); console.log('model', name, kb(name + '.glb'), 'tris', t);
}
/* tris = budget, tex = texture size */
const MODELS = {
  car: { id: 'covered_car', tris: 6000, tex: 1024 }, barrierA: { id: 'concrete_road_barrier', tris: 1500, tex: 1024 }, barrierB: { id: 'concrete_road_barrier_02', tris: 1500, tex: 1024 }, ac: { id: 'exterior_aircon_unit', tris: 5000, tex: 512, node: 0 }, drum: { id: 'barrel_03', tris: 1473, tex: 512 },
  rockA: { id: 'namaqualand_boulder_03', tris: 3500, tex: 1024 }, rockB: { id: 'namaqualand_boulder_04', tris: 3500, tex: 1024 }, rockD: { id: 'namaqualand_boulder_05', tris: 2500, tex: 512 }, stump: { id: 'tree_stump_01', tris: 1800, tex: 512 },
};
async function model(name) {
  const M = MODELS[name], doc = await gltf(M.id), r = doc.getRoot();
  if (M.node !== undefined) { const l = r.listNodes().filter(n => n.getMesh()); l.forEach((n, i) => { if (i !== M.node) n.dispose(); }); }
  await doc.transform(flatten(), join({ keepNamed: false, keepMeshes: false }), weld()); const used = new Set(r.listNodes().map(n => n.getMesh()).filter(Boolean)), prims = [...used].flatMap(m => m.listPrimitives()); let all = 0; for (const p of prims) all += triCount(p);
  if (M.tris < all) for (const p of prims) simplifyPrimitive(p, { simplifier: MeshoptSimplifier, ratio: M.tris / all, error: 0.05, lockBorder: false });
  await save(doc, name, M.tex);
}

/* node = which tree of the model, leaf = the material of the needles / leaves, flat = how much flatter than wide a bough is, n = cells per side, tris = triangles left for trunk and branches */
const TREES = {
  firA: { id: 'fir_sapling_medium', node: 0, leaf: /twigs/, flat: 2.3, n: 8, px: 256, tris: 2200, bright: 1.25 }, firB: { id: 'fir_sapling_medium', node: 1, leaf: /twigs/, flat: 2.3, n: 7, px: 256, tris: 1500, bright: 1.25 },
  broad: { id: 'tree_small_02', node: 0, leaf: /leaves|leaf/, flat: 1.2, n: 9, px: 256, tris: 2600, bright: 1.15 },
};
function eig(m) {                                                       // eigenvectors of a symmetric 3x3 (Jacobi), smallest first
  const a = m.map(r => r.slice()), v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let s = 0; s < 24; s++) for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
    if (Math.abs(a[p][q]) < 1e-12) continue; const t = 0.5 * Math.atan2(2 * a[p][q], a[q][q] - a[p][p]), c = Math.cos(t), n = Math.sin(t);
    for (let k = 0; k < 3; k++) { const x = a[k][p], y = a[k][q]; a[k][p] = c * x - n * y; a[k][q] = n * x + c * y; } for (let k = 0; k < 3; k++) { const x = a[p][k], y = a[q][k]; a[p][k] = c * x - n * y; a[q][k] = n * x + c * y; } for (let k = 0; k < 3; k++) { const x = v[k][p], y = v[k][q]; v[k][p] = c * x - n * y; v[k][q] = n * x + c * y; }
  }
  return [0, 1, 2].sort((i, j) => a[i][i] - a[j][j]).map(i => [v[0][i], v[1][i], v[2][i]]);
}
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], unit = a => { const l = Math.hypot(...a) || 1; return a.map(v => v / l); };
async function tree(name) {
  const M = TREES[name], doc = await gltf(M.id), r = doc.getRoot(), nodes = r.listNodes().filter(n => n.getMesh()), mesh = nodes[M.node].getMesh(); let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const leaf = mesh.listPrimitives().filter(p => M.leaf.test(p.getMaterial().getName())), P = [], U = [], I = [];
  for (const p of leaf) { const b = P.length / 3; for (const v of p.getAttribute('POSITION').getArray()) P.push(v); for (const v of p.getAttribute('TEXCOORD_0').getArray()) U.push(v); for (const v of p.getIndices().getArray()) I.push(v + b); }
  const nT = I.length / 3, C = new Float32Array(nT * 3); for (let t = 0; t < nT; t++) for (let k = 0; k < 3; k++) C[t * 3 + k] = (P[I[t * 3] * 3 + k] + P[I[t * 3 + 1] * 3 + k] + P[I[t * 3 + 2] * 3 + k]) / 3;
  const tx = leaf[0].getMaterial().getBaseColorTexture(), { data: D, info: { width: W, height: H, channels: ch } } = await sharp(Buffer.from(tx.getImage())).raw().toBuffer({ resolveWithObject: true });
  /* boughs: k-means over the middles of the triangles, heights count more (a bough is flat) */
  const K = M.n * M.n, cen = [], owner = new Uint16Array(nT), S = []; for (let i = 0; i < 24000; i++) S.push(rnd() * nT | 0);
  const d2 = (t, c) => (C[t * 3] - c[0]) ** 2 + ((C[t * 3 + 1] - c[1]) * M.flat) ** 2 + (C[t * 3 + 2] - c[2]) ** 2, near = t => { let b = 0, bd = 1e9; for (let i = 0; i < cen.length; i++) { const d = d2(t, cen[i]); if (d < bd) { bd = d; b = i; } } return [b, bd]; };
  while (cen.length < K) { let b = 0, bd = -1; for (let k = 0; k < 40; k++) { const t = S[rnd() * S.length | 0], d = cen.length ? near(t)[1] : 1; if (d > bd) { bd = d; b = t; } } cen.push([C[b * 3], C[b * 3 + 1], C[b * 3 + 2]]); }
  for (let it = 0; it < 14; it++) { const s = cen.map(() => [0, 0, 0, 0]); for (const t of S) { const q = s[near(t)[0]]; q[0] += C[t * 3]; q[1] += C[t * 3 + 1]; q[2] += C[t * 3 + 2]; q[3]++; } s.forEach((q, i) => { if (q[3]) cen[i] = [q[0] / q[3], q[1] / q[3], q[2] / q[3]]; }); }
  const by = cen.map(() => []); for (let t = 0; t < nT; t++) by[near(t)[0]].push(t);
  const px = M.px, SS = 3, big = px * SS, atlas = Buffer.alloc((M.n * px) ** 2 * 4), cards = []; let y1 = 0; for (let i = 1; i < P.length; i += 3) y1 = Math.max(y1, P[i]);
  by.forEach((tris, k) => {
    if (tris.length < 12) return; const c = [0, 0, 0]; for (const t of tris) for (let a = 0; a < 3; a++) c[a] += C[t * 3 + a] / tris.length;
    const m = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]; for (const t of tris) for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) m[a][b] += (C[t * 3 + a] - c[a]) * (C[t * 3 + b] - c[b]);
    let n = eig(m)[0]; if (n[1] < 0) n = n.map(v => -v); let o = [c[0], 0, c[2]]; const od = dot(o, n); let u = unit(o.map((v, i) => v - n[i] * od)); if (Math.hypot(c[0], c[2]) < 0.15) u = unit(cross([0, 0, 1], n)); const v = cross(n, u);          // u = away from the trunk, v = to the side, n = out of the bough (upwards)
    let a0 = 1e9, a1 = -1e9, b0 = 1e9, b1 = -1e9; const at = i => { const q = [P[i * 3] - c[0], P[i * 3 + 1] - c[1], P[i * 3 + 2] - c[2]]; return [dot(q, u), dot(q, v), dot(q, n)]; };
    for (const t of tris) for (let j = 0; j < 3; j++) { const q = at(I[t * 3 + j]); a0 = Math.min(a0, q[0]); a1 = Math.max(a1, q[0]); b0 = Math.min(b0, q[1]); b1 = Math.max(b1, q[1]); }
    const pad = 6 * SS, sx = (big - 2 * pad) / (a1 - a0), sy = (big - 2 * pad) / (b1 - b0), Z = new Float32Array(big * big).fill(-1e9), col = new Float32Array(big * big * 3), hs = new Float32Array(9), hw = new Float32Array(9);
    for (const t of tris) {
      const V = [0, 1, 2].map(j => { const i = I[t * 3 + j], q = at(i); return [(q[0] - a0) * sx + pad, (q[1] - b0) * sy + pad, q[2], U[i * 2], U[i * 2 + 1]]; }), ar = (V[1][0] - V[0][0]) * (V[2][1] - V[0][1]) - (V[1][1] - V[0][1]) * (V[2][0] - V[0][0]); if (Math.abs(ar) < 1e-6) continue;
      const gx = Math.min(2, Math.max(0, Math.round((V[0][0] - pad) / (big - 2 * pad) * 2))), gy = Math.min(2, Math.max(0, Math.round((V[0][1] - pad) / (big - 2 * pad) * 2))); hs[gy * 3 + gx] += V[0][2]; hw[gy * 3 + gx]++;
      const x0 = Math.max(0, Math.floor(Math.min(V[0][0], V[1][0], V[2][0]) - 0.3)), x1 = Math.min(big - 1, Math.ceil(Math.max(V[0][0], V[1][0], V[2][0]) + 0.3)), yy0 = Math.max(0, Math.floor(Math.min(V[0][1], V[1][1], V[2][1]) - 0.3)), yy1 = Math.min(big - 1, Math.ceil(Math.max(V[0][1], V[1][1], V[2][1]) + 0.3)), e = 0.35 / Math.sqrt(Math.abs(ar)) + 0.02;
      for (let y = yy0; y <= yy1; y++) for (let x = x0; x <= x1; x++) {
        const w1 = ((x + 0.5 - V[0][0]) * (V[2][1] - V[0][1]) - (y + 0.5 - V[0][1]) * (V[2][0] - V[0][0])) / ar, w2 = ((V[1][0] - V[0][0]) * (y + 0.5 - V[0][1]) - (V[1][1] - V[0][1]) * (x + 0.5 - V[0][0])) / ar, w0 = 1 - w1 - w2; if (w0 < -e || w1 < -e || w2 < -e) continue;
        const z = w0 * V[0][2] + w1 * V[1][2] + w2 * V[2][2], i = y * big + x; if (z <= Z[i]) continue;
        const uu = w0 * V[0][3] + w1 * V[1][3] + w2 * V[2][3], vv = w0 * V[0][4] + w1 * V[1][4] + w2 * V[2][4], ti = (Math.min(H - 1, (vv - Math.floor(vv)) * H | 0) * W + Math.min(W - 1, (uu - Math.floor(uu)) * W | 0)) * ch; if (ch === 4 ? D[ti + 3] < 110 : D[ti] + D[ti + 1] + D[ti + 2] < 42) continue;           // (JPG: black = nothing there)
        Z[i] = z; for (let q = 0; q < 3; q++) col[i * 3 + q] = (D[ti + q] / 255) ** 2.2;
      }
    }
    const zs = []; for (let i = 0; i < Z.length; i += 7) if (Z[i] > -1e8) zs.push(Z[i]); zs.sort((p, q) => p - q); const zl = zs[zs.length * 0.05 | 0], zh = zs[zs.length * 0.95 | 0] || zl + 1;
    const X = (k % M.n) * px, Y = (k / M.n | 0) * px, cell = new Float32Array(px * px * 4);
    for (let y = 0; y < px; y++) for (let x = 0; x < px; x++) { let s = [0, 0, 0], a = 0; for (let j = 0; j < SS; j++) for (let i = 0; i < SS; i++) { const q = (y * SS + j) * big + x * SS + i; if (Z[q] < -1e8) continue; const sh = 0.55 + 0.45 * Math.min(1, Math.max(0, (Z[q] - zl) / (zh - zl + 1e-6))); a++; for (let w = 0; w < 3; w++) s[w] += col[q * 3 + w] * sh; } const o = (y * px + x) * 4; if (a) for (let w = 0; w < 3; w++) cell[o + w] = s[w] / a; cell[o + 3] = a / (SS * SS); }
    for (let pass = 0; pass < 8; pass++) { const add = []; for (let y = 0; y < px; y++) for (let x = 0; x < px; x++) { const o = (y * px + x) * 4; if (cell[o] + cell[o + 1] + cell[o + 2] > 0) continue; const s = [0, 0, 0]; let w = 0; for (const [i, j] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const xx = x + i, yy = y + j; if (xx < 0 || yy < 0 || xx >= px || yy >= px) continue; const q = (yy * px + xx) * 4; if (cell[q] + cell[q + 1] + cell[q + 2] > 0) { w++; for (let e = 0; e < 3; e++) s[e] += cell[q + e]; } } if (w) add.push([o, s.map(e => e / w)]); } for (const [o, s] of add) for (let e = 0; e < 3; e++) cell[o + e] = s[e]; }       // colour a little past the edge, against dark seams
    for (let y = 0; y < px; y++) for (let x = 0; x < px; x++) { const o = (y * px + x) * 4, q = ((Y + y) * M.n * px + X + x) * 4; for (let w = 0; w < 3; w++) atlas[q + w] = Math.min(255, Math.round((Math.min(1, cell[o + w] * M.bright)) ** (1 / 2.2) * 255)); atlas[q + 3] = Math.min(255, Math.round(cell[o + 3] * 330)); }
    const h9 = [...hs].map((s, i) => hw[i] > 3 ? s / hw[i] : 0), pu = pad / sx, pv = pad / sy, f = q => +q.toFixed(3);
    cards.push([k, ...c.map(f), ...u.map(f), ...v.map(f), f(a0 - pu), f(a1 + pu), f(b0 - pv), f(b1 + pv), ...h9.map(f)]);
  });
  await sharp(atlas, { raw: { width: M.n * px, height: M.n * px, channels: 4 } }).webp({ quality: 84, alphaQuality: 90, exact: true }).toFile(out(name + '.webp'));
  fs.writeFileSync(out(name + '.json'), JSON.stringify({ n: M.n, h: +y1.toFixed(2), cards }));                    // card: cell, middle, u, v, from-to along u and v, heights of 3 x 3 points above the plane
  for (const p of leaf) mesh.removePrimitive(p); nodes.forEach((n, i) => { if (i !== M.node) n.dispose(); else n.setTranslation([0, 0, 0]); }); await doc.transform(prune(), weld());
  let all = 0; const wood = mesh.listPrimitives(); for (const p of wood) all += triCount(p); for (const p of wood) if (M.tris < all) simplifyPrimitive(p, { simplifier: MeshoptSimplifier, ratio: M.tris / all, error: 0.03, lockBorder: false });
  await save(doc, name, 512); console.log('tree', name, kb(name + '.webp'), 'triangles', nT, '->', cards.length * 8, 'wood', all, 'height', y1.toFixed(1));
}

const names = only.length ? only : [...Object.keys(SKIES), ...Object.keys(TEX), ...Object.keys(MODELS), ...Object.keys(TREES)]; let bad = 0;
for (const n of names) try { await (SKIES[n] ? sky(n) : TEX[n] ? texture(n) : MODELS[n] ? model(n) : TREES[n] ? tree(n) : Promise.reject(new Error('unknown name'))); } catch (e) { bad++; console.error('FAILED', n, e.stack.split('\n').slice(0, 3).join(' | ')); }
process.exit(bad ? 1 : 0);
