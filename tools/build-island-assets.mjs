/* Downloads the CC0 assets of the Saint Martin map from Poly Haven (polyhaven.com, public domain) and shrinks them for the browser into vendor/island/.
     node tools/build-island-assets.mjs <cache dir> [name ...]          (no names = everything; several runs can work side by side on different names)
   Textures: 1k JPG (colour, normal, "arm" = occlusion / roughness / metal). Sky: 4k JPG to look at + 1k HDR to light the scene.
   Rocks / props: simplified, textures as WebP, meshopt-compressed glb. Trees: every leaf is its own little mesh, so instead of collapsing edges (which ruins
   leaves) we keep one leaf in N and make it bigger; two levels of detail per tree. */
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { flatten, join, weld, simplifyPrimitive, prune, dedup, textureCompress, meshopt, clearNodeTransform } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder, MeshoptSimplifier } from 'meshoptimizer';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), OUT = path.join(root, 'vendor', 'island');
const [cache, ...only] = process.argv.slice(2); if (!cache) { console.error('usage: node tools/build-island-assets.mjs <cache dir> [name ...]'); process.exit(1); }
fs.mkdirSync(OUT, { recursive: true }); fs.mkdirSync(cache, { recursive: true });
const UA = { headers: { 'User-Agent': 'asset-fetch/1.0' } };
async function grab(url, to) {
  if (fs.existsSync(to)) return to; fs.mkdirSync(path.dirname(to), { recursive: true });
  const r = await fetch(url, UA); if (!r.ok) throw new Error(url + ' ' + r.status);
  fs.writeFileSync(to + '.part', Buffer.from(await r.arrayBuffer())); fs.renameSync(to + '.part', to); return to;
}
const files = async id => { const f = path.join(cache, id + '.files.json'); await grab('https://api.polyhaven.com/files/' + id, f); return JSON.parse(fs.readFileSync(f)); };
const kb = f => (fs.statSync(f).size / 1024 | 0) + ' KB';

/* name in the game: [Poly Haven id, maps, size] */
const TEX = {
  sand: ['sandy_gravel', 'cn', 1024], beach: ['coast_sand_01', 'cn', 1024], wet: ['damp_beach_sand', 'cn', 1024], coral: ['coral_ground_02', 'cn', 1024], grass: ['leafy_grass', 'cn', 1024], path: ['grass_path_2', 'cn', 1024],
  palmbark: ['palm_tree_bark', 'cn', 512], bamboo: ['bamboo_wall_02', 'cnr', 1024], tin: ['corrugated_iron', 'cnr', 1024], tinworn: ['worn_corrugated_iron', 'cnr', 1024], tinrust: ['rusty_corrugated_iron', 'cnr', 1024],
  plaster: ['painted_plaster_wall', 'cn', 1024], plasterblue: ['blue_plaster_weathered', 'cn', 1024], plasteryellow: ['yellow_plaster', 'cn', 1024], planksblue: ['blue_painted_planks', 'cn', 1024], planks: ['weathered_planks', 'cn', 1024],
  thatch: ['thatch_roof_angled', 'cn', 1024], concrete: ['dirty_concrete', 'cn', 1024], stonewall: ['coral_stone_wall', 'cn', 1024], bark: ['bark_brown_02', 'cn', 512],
};
async function texture(name) {
  const [id, maps, size] = TEX[name], f = await files(id);
  const src = { c: f.Diffuse || f.diff, n: f.nor_gl, r: f.arm || f.Rough };
  await Promise.all([...maps].map(async m => {
    const u = src[m]['1k'].jpg.url, p = await grab(u, path.join(cache, id, path.basename(u))), o = path.join(OUT, `${name}_${m}.jpg`);
    await sharp(p).resize(size, size).jpeg({ quality: m === 'n' ? 84 : 80, chromaSubsampling: m === 'n' ? '4:4:4' : '4:2:0', mozjpeg: true }).toFile(o);
  }));
  console.log('texture', name, [...maps].map(m => kb(path.join(OUT, `${name}_${m}.jpg`))).join(' '));
}
async function sky() {
  const id = 'kloofendal_48d_partly_cloudy_puresky', f = await files(id);
  const [hdr, jpg] = await Promise.all([grab(f.hdri['1k'].hdr.url, path.join(cache, id, '1k.hdr')), grab(f.tonemapped.url, path.join(cache, id, 'tm.jpg'))]);
  fs.copyFileSync(hdr, path.join(OUT, 'sky.hdr'));
  const im = sharp(jpg, { limitInputPixels: false }), m = await im.metadata();
  await im.extract({ left: 0, top: 0, width: m.width, height: Math.round(m.height * 0.53) }).resize(4096, Math.round(2048 * 0.53)).jpeg({ quality: 86, mozjpeg: true }).toFile(path.join(OUT, 'sky.jpg'));     // only the part above the horizon is ever seen
  console.log('sky', kb(path.join(OUT, 'sky.jpg')), kb(path.join(OUT, 'sky.hdr')));
}

/* single photographed leaves, cut out of the leaf sheet of a tree model (black around them), side by side in one picture: island.js paints whole twigs with them */
async function leaves() {
  const id = 'island_tree_02', f = await files(id), u = f.gltf['1k'].gltf.include['textures/island_tree_02_leaves_diff_1k.jpg'].url, src = await grab(u, path.join(cache, id, 'textures', path.basename(u)));
  const { data: d, info: { width: W, height: H, channels: C } } = await sharp(src).raw().toBuffer({ resolveWithObject: true }), lab = new Int32Array(W * H), list = [], on = i => d[i * C] + d[i * C + 1] + d[i * C + 2] > 60;
  for (let i = 0; i < W * H; i++) if (!lab[i] && on(i)) { const q = [i], o = { px: [], x0: W, x1: 0, y0: H, y1: 0 }; lab[i] = list.length + 1; while (q.length) { const k = q.pop(), x = k % W, y = k / W | 0; o.px.push(k); o.x0 = Math.min(o.x0, x); o.x1 = Math.max(o.x1, x); o.y0 = Math.min(o.y0, y); o.y1 = Math.max(o.y1, y); for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const X = x + a, Y = y + b, n = Y * W + X; if (X >= 0 && Y >= 0 && X < W && Y < H && !lab[n] && on(n)) { lab[n] = lab[i]; q.push(n); } } } list.push(o); }
  const L = list.filter(o => o.px.length > 6000 && o.y1 - o.y0 > 1.2 * (o.x1 - o.x0)).sort((a, b) => b.px.length - a.px.length).slice(0, 8), cw = 128, ch = 256, parts = [];
  for (const [i, o] of L.entries()) { const w = o.x1 - o.x0 + 1, h = o.y1 - o.y0 + 1, b = Buffer.alloc(w * h * 4); for (const k of o.px) { const q = ((k / W | 0) - o.y0) * w + k % W - o.x0; for (let c = 0; c < 3; c++) b[q * 4 + c] = d[k * C + c]; b[q * 4 + 3] = 255; } parts.push({ input: await sharp(b, { raw: { width: w, height: h, channels: 4 } }).resize(cw - 8, ch - 8, { fit: 'fill' }).png().toBuffer(), left: i * cw + 4, top: 4 }); }
  const o = path.join(OUT, 'leaves.webp'); await sharp({ create: { width: cw * L.length, height: ch, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(parts).webp({ quality: 88 }).toFile(o); console.log('leaves', L.length, kb(o));
}

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
/* triangles = budget per model; tex = texture size */
const MODELS = {
  rockA: { id: 'coast_land_rocks_02', tris: 5000, tex: 1024 }, rockB: { id: 'coast_land_rocks_03', tris: 5000, tex: 1024 }, rockC: { id: 'coast_rocks_05', tris: 5000, tex: 1024 }, stones: { id: 'sand_rocks_small_01', tris: 4000, tex: 1024 },
  fern: { id: 'fern_02', tris: 6300, tex: 512, split: true }, plant: { id: 'anthurium_botany_01', tris: 4200, tex: 512, split: true },
  crate: { id: 'wooden_crate_01', tris: 7000, tex: 512 }, chair: { id: 'plastic_monobloc_chair_01', tris: 1200, tex: 256 }, basket: { id: 'wicker_basket_01', tris: 7000, tex: 512 },
  barrel: { id: 'Barrel_01', tris: 1200, tex: 512 }, tyre: { id: 'old_tyre', tris: 900, tex: 256 }, buoy: { id: 'lifebuoy', tris: 1200, tex: 256 }, bench: { id: 'painted_wooden_bench', tris: 700, tex: 512 }, table: { id: 'painted_wooden_table', tris: 700, tex: 512 },
};
const triCount = p => (p.getIndices() ? p.getIndices().getCount() : p.getAttribute('POSITION').getCount()) / 3;
/* split a primitive into its connected pieces (leaves) and keep `want` triangles' worth of them, each scaled up around its own centre so the crown stays as dense as it was */
function thinLeaves(doc, prim, want0) {
  const idx = prim.getIndices().getArray(), P = prim.getAttribute('POSITION').getArray(), n = P.length / 3, up = new Int32Array(n); for (let i = 0; i < n; i++) up[i] = i;
  const find = a => { while (up[a] !== a) { up[a] = up[up[a]]; a = up[a]; } return a; };
  for (let i = 0; i < idx.length; i += 3) { const a = find(idx[i]), b = find(idx[i + 1]), c = find(idx[i + 2]); up[b] = a; up[find(c)] = a; }
  const comp = new Map(); for (let i = 0; i < idx.length; i += 3) { const r = find(idx[i]); let l = comp.get(r); if (!l) comp.set(r, l = []); l.push(i); }
  const list = [...comp.values()], total = idx.length / 3, over = Math.max(1, total / list.length / 3), want = want0 * over, keep = Math.min(1, want / total); let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pick = list.filter(() => rnd() < keep), grow = Math.min(3.2, Math.pow(1 / keep, 0.4)), map = new Map(), out = [], src = [], at = [];
  for (const tris of pick) {
    let cx = 0, cy = 0, cz = 0, m = 0; const vs = new Set(); for (const t of tris) for (let k = 0; k < 3; k++) vs.add(idx[t + k]);
    for (const v of vs) { cx += P[v * 3]; cy += P[v * 3 + 1]; cz += P[v * 3 + 2]; m++; } cx /= m; cy /= m; cz /= m;
    for (const v of vs) { map.set(v, src.length); src.push(v); at.push(cx + (P[v * 3] - cx) * grow, cy + (P[v * 3 + 1] - cy) * grow, cz + (P[v * 3 + 2] - cz) * grow); }
    for (const t of tris) out.push(map.get(idx[t]), map.get(idx[t + 1]), map.get(idx[t + 2]));
  }
  const np = doc.createPrimitive().setMaterial(prim.getMaterial()), buf = doc.getRoot().listBuffers()[0];
  for (const sem of prim.listSemantics()) {
    const a = prim.getAttribute(sem), arr = a.getArray(), k = a.getElementSize(); let o;
    if (sem === 'POSITION') o = new Float32Array(at); else { o = new arr.constructor(src.length * k); src.forEach((v, i) => { for (let j = 0; j < k; j++) o[i * k + j] = arr[v * k + j]; }); }
    np.setAttribute(sem, doc.createAccessor().setType(a.getType()).setArray(o).setNormalized(a.getNormalized()).setBuffer(buf));
  }
  np.setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(out)).setBuffer(buf));
  if (over > 1.5) simplifyPrimitive(np, { simplifier: MeshoptSimplifier, ratio: 1 / over, error: 1, lockBorder: false });       // a sprig is a curved card of dozens of triangles: 3 or 4 are enough
  console.log('   leaves', list.length, '->', pick.length, 'tris', total, '->', triCount(np), 'grow', grow.toFixed(2)); return np;
}
async function model(name) {
  const M = MODELS[name], f = await files(M.id), g = f.gltf['1k'].gltf, dir = path.join(cache, M.id), main = path.join(dir, path.basename(g.url));
  await Promise.all([grab(g.url, main), ...Object.entries(g.include).map(([rel, v]) => { const to = path.resolve(dir, rel); if (!to.startsWith(path.resolve(dir) + path.sep)) throw new Error('bad path ' + rel); return grab(v.url, to); })]);
  await MeshoptEncoder.ready; await MeshoptDecoder.ready; await MeshoptSimplifier.ready;
  const lods = M.leaves || [null];
  for (let L = 0; L < lods.length; L++) {
    const doc = await io.read(main); doc.setLogger({ debug() {}, info() {}, warn: console.warn, error: console.error });
    for (const e of doc.getRoot().listExtensionsUsed()) if (!/unlit|specular|transmission/i.test(e.extensionName) === false) e.dispose();
    if (M.split) for (const n of doc.getRoot().listNodes()) if (n.getMesh()) clearNodeTransform(n);       // variants lie side by side: each stays its own node, moved to the origin below
    if (!M.split) await doc.transform(flatten(), join({ keepNamed: false, keepMeshes: false }));
    await doc.transform(weld());
    let all = 0; const prims = doc.getRoot().listMeshes().flatMap(m => m.listPrimitives().map(p => [m, p])); for (const [, p] of prims) all += triCount(p);
    const isLeaf = p => { const m = p.getMaterial(); return !!m && (/leaf|leaves|branch|searsia/i.test(m.getName()) || m.getAlphaMode() !== 'OPAQUE'); };
    if (M.leaves) {
      const [lt, wt] = lods[L], leaf = prims.filter(q => isLeaf(q[1])), wood = prims.filter(q => !isLeaf(q[1])), sum = a => a.reduce((s, q) => s + triCount(q[1]), 0), sl = sum(leaf), sw = sum(wood);
      console.log('  ', name, 'LOD', L, 'leaf tris', sl, 'wood tris', sw, prims.map(q => q[1].getMaterial()?.getName() + ':' + triCount(q[1]) + (q[1].getMaterial()?.getAlphaMode() || '')).slice(0, 8).join(' '));
      for (const [m, p] of leaf) { const np = thinLeaves(doc, p, lt * triCount(p) / sl); m.removePrimitive(p); m.addPrimitive(np); p.dispose(); }
      for (const [, p] of wood) simplifyPrimitive(p, { simplifier: MeshoptSimplifier, ratio: Math.min(1, wt / sw), error: 0.06, lockBorder: false });
    } else if (M.tris < all) for (const [, p] of prims) simplifyPrimitive(p, { simplifier: MeshoptSimplifier, ratio: M.tris / all, error: 0.08, lockBorder: false });
    if (M.split) for (const n of doc.getRoot().listNodes()) if (n.getMesh()) for (const p of n.getMesh().listPrimitives()) {           // stand on the origin
      const a = p.getAttribute('POSITION'), arr = a.getArray().slice(); let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9, y0 = 1e9; for (let i = 0; i < arr.length; i += 3) { x0 = Math.min(x0, arr[i]); x1 = Math.max(x1, arr[i]); y0 = Math.min(y0, arr[i + 1]); z0 = Math.min(z0, arr[i + 2]); z1 = Math.max(z1, arr[i + 2]); }
      for (let i = 0; i < arr.length; i += 3) { arr[i] -= (x0 + x1) / 2; arr[i + 1] -= y0; arr[i + 2] -= (z0 + z1) / 2; } a.setArray(arr);
    }
    await doc.transform(prune({ keepAttributes: false }), dedup(), textureCompress({ encoder: sharp, targetFormat: 'webp', resize: L ? [16, 16] : [M.tex, M.tex], quality: 82 }), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
    const o = path.join(OUT, name + (lods.length > 1 ? L : '') + '.glb'); await io.write(o, doc);
    let t = 0; const nodes = doc.getRoot().listNodes().filter(n => n.getMesh()); for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) t += triCount(p);
    console.log('model', path.basename(o), kb(o), 'tris', all, '->', t, 'nodes', nodes.length);
  }
}
const names = only.length ? only : ['sky', 'leaves', ...Object.keys(TEX), ...Object.keys(MODELS)];
let bad = 0; const one = async n => { try { await (n === 'sky' ? sky() : n === 'leaves' ? leaves() : TEX[n] ? texture(n) : MODELS[n] ? model(n) : Promise.reject(new Error('unknown'))); } catch (e) { bad++; console.error('FAILED', n, e.stack.split('\n').slice(0, 3).join(' | ')); } };
const tx = names.filter(n => !MODELS[n]); await Promise.all(tx.map(one)); for (const n of names.filter(n => MODELS[n])) await one(n);
process.exit(bad ? 1 : 0);
