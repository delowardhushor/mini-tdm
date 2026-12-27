/* island.js — draws Saint Martin (the layout and everything solid comes from map-stmartin.js, the textures and models from vendor/island/).
   Photographed CC0 materials (Poly Haven), the sky picture + its HDR version as light, a height-splatted terrain, a sea with depth colours, foam and sky reflections,
   procedural coconut palms / keya / fishing boats / houses, and a carpet of grass that follows the camera.
   Island.load(cb) fetches the files, Island.build(group) makes the world, Island.update(t, dt, camera) once per frame while it is shown. */
const Island = (() => {
'use strict';
const DIR = 'vendor/island/', TAU = Math.PI * 2, N = 724, O = 362;
let V, renderer, touch = false, D = null, ready = null, sky = null, envRT = null, done = false;
const T = {}, G = {}, uT = { value: 0 }, SUN = new THREE.Vector3(0.553, 0.743, 0.377).normalize(), uSun = { value: SUN };        // the direction of the sun in the sky picture
const clamp = (v, a, b) => v < a ? a : v > b ? b : v, mix = (a, b, t) => a + (b - a) * t, sst = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
let seed = 7; const rnd = (a = 0, b = 1) => { seed = (seed * 16807) % 2147483647; return a + (seed - 1) / 2147483646 * (b - a); };
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);

/* ================= FILES ================= */
const TEXN = ['beach', 'sand', 'wet', 'coral', 'grass', 'path', 'palmbark', 'bamboo', 'tin', 'tinworn', 'tinrust', 'plaster', 'plasterblue', 'plasteryellow', 'planksblue', 'planks', 'thatch', 'concrete', 'stonewall'], ARM = ['bamboo', 'tin', 'tinworn', 'tinrust'];
const GLBS = ['rockA', 'rockB', 'rockC', 'stones', 'treeA0', 'treeA1', 'treeB0', 'treeB1', 'shrubA', 'fern', 'plant', 'crate', 'chair', 'basket', 'barrel', 'tyre', 'buoy', 'bench', 'table'];
function init(o) { V = o.V; renderer = o.renderer; touch = o.touch; }
function load(progress) {
  if (ready) return ready;
  let n = 0, tot = 0; const step = p => { tot++; return p.then(r => { n++; if (progress) progress(n / tot); return r; }); };
  const TL = new THREE.TextureLoader(), GL = new THREE.GLTFLoader(); GL.setMeshoptDecoder(THREE.MeshoptDecoder);
  const tex = (f, srgb) => step(TL.loadAsync(DIR + f).then(t => { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = touch ? 2 : 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; }));
  const l = [];
  for (const k of TEXN) { T[k] = {}; l.push(tex(k + '_c.jpg', true).then(t => { T[k].c = t; }), tex(k + '_n.jpg').then(t => { T[k].n = t; })); if (ARM.includes(k)) l.push(tex(k + '_r.jpg').then(t => { T[k].r = t; })); }
  l.push(tex('sky.jpg', true).then(t => { t.wrapT = THREE.ClampToEdgeWrapping; T.sky = t; }));
  l.push(step(new THREE.HDRLoader().loadAsync(DIR + 'sky.hdr').then(t => { T.hdr = t; })));
  for (const k of GLBS) l.push(step(GL.loadAsync(DIR + k + '.glb').then(g => { G[k] = g; })));
  return (ready = Promise.all(l).then(() => { makeEnv(); done = true; }));
}
/* the light that comes from the whole sky (the sun itself is cut out: that is the directional light's job) */
function makeEnv() {
  const t = T.hdr, a = t.image.data, H = t.type === THREE.HalfFloatType, max = H ? THREE.DataUtils.toHalfFloat(14) : 14;
  for (let i = 0; i < a.length; i++) if ((i & 3) !== 3 && a[i] > max) a[i] = max;                    // (half floats sort like whole numbers)
  t.mapping = THREE.EquirectangularReflectionMapping; t.needsUpdate = true;
  const p = new THREE.PMREMGenerator(renderer); envRT = p.fromEquirectangular(t); p.dispose();
}

/* ================= GEOMETRY HELPERS ================= */
/* collects quads / boxes / tubes and turns them into one mesh */
class Acc {
  constructor() { this.p = []; this.n = []; this.u = []; this.c = []; this.i = []; }
  v(x, y, z, nx, ny, nz, u, v, c = 1, g = c, b = c) { this.p.push(x, y, z); this.n.push(nx, ny, nz); this.u.push(u, v); this.c.push(c, g, b); return this.p.length / 3 - 1; }
  tri(a, b, c) { this.i.push(a, b, c); }
  quad(a, b, c, d) { this.i.push(a, b, c, a, c, d); }
  /* four corners (counter-clockwise from the front), uv in metres / s */
  face(P, uv, col = [1, 1, 1, 1], tint = [1, 1, 1]) {
    const e1 = [P[1][0] - P[0][0], P[1][1] - P[0][1], P[1][2] - P[0][2]], e2 = [P[P.length - 1][0] - P[0][0], P[P.length - 1][1] - P[0][1], P[P.length - 1][2] - P[0][2]];
    let nx = e1[1] * e2[2] - e1[2] * e2[1], ny = e1[2] * e2[0] - e1[0] * e2[2], nz = e1[0] * e2[1] - e1[1] * e2[0]; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    const k = P.map((q, i) => this.v(q[0], q[1], q[2], nx, ny, nz, uv[i][0], uv[i][1], col[i] * tint[0], col[i] * tint[1], col[i] * tint[2])); this.tri(k[0], k[1], k[2]); if (k.length > 3) this.tri(k[0], k[2], k[3]);
  }
  /* axis-aligned box; s = metres per texture; shade(nx, ny, nz, x, y, z) = how dark a corner is */
  box(x0, y0, z0, x1, y1, z1, s, shade, tint, skip = '') {
    const f = (P, nx, ny, nz, U) => this.face(P, P.map(U), P.map(q => shade ? shade(nx, ny, nz, q[0], q[1], q[2]) : 1), tint);
    if (!skip.includes('E')) f([[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], 1, 0, 0, q => [-q[2] / s, q[1] / s]);
    if (!skip.includes('W')) f([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], -1, 0, 0, q => [q[2] / s, q[1] / s]);
    if (!skip.includes('S')) f([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], 0, 0, 1, q => [q[0] / s, q[1] / s]);
    if (!skip.includes('N')) f([[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], 0, 0, -1, q => [-q[0] / s, q[1] / s]);
    if (!skip.includes('T')) f([[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], 0, 1, 0, q => [q[0] / s, -q[2] / s]);
    if (!skip.includes('B')) f([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], 0, -1, 0, q => [q[0] / s, q[2] / s]);
  }
  /* a tube along points [x, y, z, radius] */
  tube(pts, sides = 6, s = 1, tint = [1, 1, 1], cap = false) {
    let prev = -1, len = 0;
    for (let k = 0; k < pts.length; k++) {
      const a = pts[Math.max(0, k - 1)], b = pts[Math.min(pts.length - 1, k + 1)], d = V3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize(), sx = V3(0, 0, 1).cross(d); if (sx.lengthSq() < 0.01) sx.set(1, 0, 0).cross(d); sx.normalize(); const sy = d.clone().cross(sx), q = pts[k];
      if (k) len += Math.hypot(q[0] - pts[k - 1][0], q[1] - pts[k - 1][1], q[2] - pts[k - 1][2]);
      const at = this.p.length / 3;
      for (let i = 0; i <= sides; i++) { const w = i / sides * TAU, c = Math.cos(w), t = Math.sin(w), nx = sx.x * c + sy.x * t, ny = sx.y * c + sy.y * t, nz = sx.z * c + sy.z * t; this.v(q[0] + nx * q[3], q[1] + ny * q[3], q[2] + nz * q[3], nx, ny, nz, i / sides * Math.max(1, Math.round(q[3] * 6.3 / s)), len / s, ...tint); }
      if (prev >= 0) for (let i = 0; i < sides; i++) this.quad(prev + i, prev + i + 1, at + i + 1, at + i);
      if (cap && k === pts.length - 1) { const c = this.v(q[0], q[1], q[2], d.x, d.y, d.z, 0.5, 0.5, ...tint); for (let i = 0; i < sides; i++) this.tri(at + i, at + i + 1, c); }
      prev = at;
    }
  }
  geo() {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setIndex(this.p.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(this.i, 1) : new THREE.Uint16BufferAttribute(this.i, 1)); g.computeBoundingSphere(); return g;
  }
}
const MATS = {};
const WM = { w_conc: ['concrete', 2.6, 0xffffff], w_plaster: ['plaster', 2.6, [1.2, 1.2, 1.15]], w_yellow: ['plasteryellow', 2.4, [1.55, 1.45, 1.3]], w_blue: ['plasterblue', 2.4, [1.3, 1.3, 1.3]], w_stone: ['stonewall', 2.2, 0xffffff], w_bamboo: ['bamboo', 1.7, 0xffffff], w_tin: ['tin', 1.7, 0xffffff], w_tinworn: ['tinworn', 1.9, 0xffffff], w_planks: ['planks', 1.7, 0xffffff], w_planksblue: ['planksblue', 1.9, 0xffffff], tin: ['tin', 1.7, 0xffffff], tinworn: ['tinworn', 1.9, 0xffffff], tinrust: ['tinrust', 1.9, 0xffffff], thatch: ['thatch', 1.5, 0xffffff], bark: ['palmbark', 1, 0xffffff] };
function mat(k, o = {}) {
  const id = k + JSON.stringify(o); if (MATS[id]) return MATS[id];
  const [t, s, c] = WM[k], tx = T[t], metal = !!tx.r && t !== 'bamboo';
  const m = new THREE.MeshStandardMaterial(Object.assign({ map: tx.c, normalMap: tx.n, roughnessMap: tx.r || null, metalnessMap: metal ? tx.r : null, roughness: tx.r ? 1 : 0.92, metalness: metal ? 0.75 : 0, color: Array.isArray(c) ? 0xffffff : c, vertexColors: true }, o)); m.userData.s = s; if (Array.isArray(c)) m.color.setRGB(...c); return (MATS[id] = m);
}

/* ================= TERRAIN ================= */
let splat = null, hgt = null;
/* per square metre: R = path, G = field, B = shade (under trees and houses), A = distance to the shore (−60 … +60 m); a second picture holds the height */
function makeSplat() {
  const a = new Uint8Array(N * N * 4), h = new Uint8Array(N * N), I = D.island, sh = new Float32Array(N * N), H = Shared.heightAt;
  const blob = (x, z, r, k, ex = 0) => { const L = ex * 0.9, dx = -SUN.x / 0.67 * L, dz = -SUN.z / 0.67 * L; for (const [cx, cz, kk] of ex ? [[x, z, k * 0.45], [x + dx * 0.55, z + dz * 0.55, k * 0.7], [x + dx, z + dz, k]] : [[x, z, k]]) for (let j = Math.floor(cz - r); j <= cz + r + 1; j++) for (let i = Math.floor(cx - r); i <= cx + r + 1; i++) { const q = (j + O) * N + i + O; if (q < 0 || q >= sh.length) continue; const v = kk * (1 - sst(0.35, 1, Math.hypot(i + 0.5 - cx, j + 0.5 - cz) / r)); sh[q] = 1 - (1 - sh[q]) * (1 - v); } };
  for (const p of I.palms) blob(p.x, p.z, 3.4 * p.s, 0.5, 6.4 * p.s); for (const t of I.trees) blob(t.x, t.z, 1.9 * t.s, 0.75, 2.2 * t.s); for (const k of I.keya) blob(k.x, k.z, 1.7 * k.s, 0.6); for (const k of I.shrubs) blob(k.x, k.z, 0.8 * k.s, 0.35);
  for (const b of I.houses) { const e = 1.6; for (let j = Math.floor(b.z - b.d / 2 - 3); j <= b.z + b.d / 2 + 3; j++) for (let i = Math.floor(b.x - b.w / 2 - 3); i <= b.x + b.w / 2 + 3; i++) { const o = Math.hypot(Math.max(0, Math.abs(i + 0.5 - b.x - 0.7 * -SUN.x) - b.w / 2), Math.max(0, Math.abs(j + 0.5 - b.z - 0.7 * -SUN.z) - b.d / 2)), q = (j + O) * N + i + O, v = 0.6 * (1 - sst(0, e + 1, o)); sh[q] = 1 - (1 - sh[q]) * (1 - v); } }
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = i - O + 0.5, z = j - O + 0.5, q = j * N + i, hh = H(x, z); h[q] = clamp(hh * 64, 0, 255);
    const d = I.shore(x, z); a[q * 4 + 3] = clamp((d + 60) / 120 * 255, 0, 255); a[q * 4 + 2] = sh[q] * 255;
    if (d > 0) { a[q * 4] = (1 - sst(0.7, 2.4, I.pathDist(x, z))) * 255; for (const f of I.FIELDS) { const o = Math.max(Math.abs(x - f[0]) - f[2] / 2, Math.abs(z - f[1]) - f[3] / 2); if (o < 0.5) a[q * 4 + 1] = Math.max(a[q * 4 + 1], (1 - sst(-0.6, 0.5, o)) * 255); } }
    for (const b of I.houses) if (Math.abs(b.x - x) < b.w / 2 + 2 && Math.abs(b.z - z) < b.d / 2 + 2) a[q * 4] = Math.max(a[q * 4], 190);          // trodden ground around the houses
  }
  const mk = (data, f) => { const t = new THREE.DataTexture(data, N, N, f); t.minFilter = t.magFilter = THREE.LinearFilter; t.unpackAlignment = 1; t.needsUpdate = true; return t; };
  splat = mk(a, THREE.RGBAFormat); splat.userData = { a }; hgt = mk(h, THREE.RedFormat);
}
const LAYERS = ['beach', 'sand', 'wet', 'coral', 'grass', 'path'];
function layerArray(k, srgb) {
  const S = touch ? 512 : 1024, d = new Uint8Array(S * S * 4 * LAYERS.length), c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d', { willReadFrequently: true });
  LAYERS.forEach((n, i) => { g.drawImage(T[n][k].image, 0, 0, S, S); d.set(g.getImageData(0, 0, S, S).data, i * S * S * 4); });
  const t = new THREE.DataArrayTexture(d, S, S, LAYERS.length); t.format = THREE.RGBAFormat; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = touch ? 2 : 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; return t;
}
const NOISE = 'float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }\nfloat vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }\n';
function makeTerrain(group) {
  makeSplat();
  const m = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 }), U = { tC: { value: layerArray('c', true) }, tN: { value: layerArray('n', false) }, tS: { value: splat } };
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, U);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvW = (modelMatrix * vec4(position, 1.0)).xyz;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vW; uniform highp sampler2DArray tC, tN; uniform sampler2D tS; vec3 gNor; float gWet;
      ${NOISE}`)
      .replace('#include <map_fragment>', `
        vec2 P = vW.xz; vec4 sp = texture2D(tS, (P + ${O}.0) / ${N}.0); float d = sp.a * 120.0 - 60.0;
        float n1 = vn(P * 0.16) * 0.55 + vn(P * 0.63 + 9.0) * 0.3 + vn(P * 2.3) * 0.15, n2 = vn(P * 0.045 + 7.0), n3 = vn(P * 0.021 + 31.0);
        float w[6]; float hh = vW.y + (n1 - 0.5) * 0.16;
        float wet = 1.0 - smoothstep(${D.sea.toFixed(2)} + 0.04, ${D.sea.toFixed(2)} + 0.34, hh);
        float gr = smoothstep(13.0, 23.0, d + (n1 - 0.5) * 20.0) * (1.0 - 0.75 * smoothstep(0.66, 0.84, n2 + (n1 - 0.5) * 0.5));
        float pa = smoothstep(0.3, 0.7, sp.r + (n1 - 0.5) * 0.5);
        float co = smoothstep(0.52, 0.68, vn(P * 0.19 + 3.0) * 0.65 + n1 * 0.4) * (1.0 - smoothstep(-1.0, 5.0, d));
        float dry = smoothstep(8.0, 15.0, d);
        w[4] = gr * (1.0 - pa); w[5] = pa; float r = (1.0 - gr) * (1.0 - pa); w[3] = r * co; r *= 1.0 - co; w[2] = r * wet; r *= 1.0 - wet; w[1] = r * dry; w[0] = r * (1.0 - dry);
        float sc[6]; sc[0] = 0.27; sc[1] = 0.33; sc[2] = 0.3; sc[3] = 0.26; sc[4] = 0.42; sc[5] = 0.36;
        vec2 px = dFdx(P), py = dFdy(P); vec3 col = vec3(0.0), nr = vec3(0.0);
        for (int i = 0; i < 6; i++) if (w[i] > 0.015) {
          vec2 uv = P * sc[i]; vec3 a = textureGrad(tC, vec3(uv, float(i)), px * sc[i], py * sc[i]).rgb, b = textureGrad(tC, vec3(uv.yx * 0.173 + 0.37, float(i)), px * sc[i] * 0.173, py * sc[i] * 0.173).rgb;
          if (i == 0) a = mix(a, vec3(dot(a, vec3(0.333))) * vec3(1.28, 1.08, 0.82), 0.6) * 1.55; if (i == 1) a *= vec3(1.02, 0.99, 0.93); if (i == 2) a = mix(a, vec3(dot(a, vec3(0.333))) * vec3(1.2, 1.05, 0.85), 0.55) * 1.35; if (i == 3) a = mix(a, vec3(dot(a, vec3(0.333))) * vec3(1.12, 1.02, 0.86), 0.7); if (i == 4) a = mix(vec3(dot(a, vec3(0.333))), a, 0.35) * vec3(0.6, 0.82, 0.3) * 0.98;
          col += w[i] * a * mix(vec3(1.0), b / max(0.04, dot(b, vec3(0.333))) * (0.62 + 0.75 * dot(b, vec3(0.333)) / (dot(a, vec3(0.333)) + 0.05) * 0.5), 0.4);
          nr += w[i] * (textureGrad(tN, vec3(uv, float(i)), px * sc[i], py * sc[i]).rgb * 2.0 - 1.0);
        }
        col *= mix(vec3(0.86, 0.9, 0.84), vec3(1.1, 1.06, 1.0), n3 * 0.6 + n2 * 0.4);
        col = mix(col, col * vec3(1.35, 1.12, 0.95), w[4] * 0.6 * smoothstep(0.45, 0.75, n2));                                   // drier patches
        if (sp.g > 0.02) { float row = smoothstep(0.25, 0.75, 0.5 + 0.5 * sin(P.x * 5.2 + sin(P.y * 0.8) * 0.3)); vec3 soil = vec3(0.16, 0.1, 0.055) * (0.6 + n1 * 0.8), veg = vec3(0.05, 0.15, 0.025) * (0.5 + n1); col = mix(col, mix(soil, veg, row * smoothstep(0.3, 0.55, vn(P * 2.8))), smoothstep(0.2, 0.7, sp.g)); }
        gWet = clamp(wet, 0.0, 1.0) * (1.0 - gr); col *= mix(1.0, 0.62, gWet * smoothstep(${D.sea.toFixed(2)} + 0.3, ${D.sea.toFixed(2)} - 0.1, hh));
        float farK = smoothstep(48.0, 72.0, length(vW - cameraPosition)); col *= 1.0 - sp.b * mix(0.22, 0.62, farK);
        gNor = nr; diffuseColor.rgb = col;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(0.97, 0.32, gWet);')
      .replace('#include <normal_fragment_maps>', 'vec3 wn = normalize((vec4(normal, 0.0) * viewMatrix).xyz); wn = normalize(wn + vec3(gNor.x, 0.0, -gNor.y) * 0.95); normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);');
  };
  const C = 45, H = Shared.heightAt, chunks = [];
  const grid = (x0, z0, st) => {                                        // one chunk, with a skirt all around that hides the gaps to a coarser neighbour
    const n = Math.round(C / st), w = n + 3, p = new Float32Array(w * w * 3), nn = new Float32Array(w * w * 3), ix = [];
    for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) {
      const sk = i === 0 || j === 0 || i === w - 1 || j === w - 1, x = x0 + clamp(i - 1, 0, n) * st, z = z0 + clamp(j - 1, 0, n) * st, q = (j * w + i) * 3, e = Math.max(1, st * 0.7);
      p[q] = x; p[q + 1] = H(x, z) - (sk ? 0.8 : 0); p[q + 2] = z; const nx = H(x - e, z) - H(x + e, z), nz = H(x, z - e) - H(x, z + e), l = Math.hypot(nx, 2 * e, nz); nn[q] = nx / l; nn[q + 1] = 2 * e / l; nn[q + 2] = nz / l;
      if (i < w - 1 && j < w - 1) { const a = j * w + i; ix.push(a, a + w, a + 1, a + 1, a + w, a + w + 1); }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nn, 3)); g.setIndex(ix); g.computeBoundingSphere(); return g;
  };
  for (let z = -360; z < 360; z += C) for (let x = -360; x < 360; x += C) {
    let top = 0; for (let j = 0; j <= C; j += 5) for (let i = 0; i <= C; i += 5) top = Math.max(top, H(x + i, z + j)); if (top < 0.35) continue;          // only deep sea here
    const lo = new THREE.Mesh(grid(x, z, 3), m), c = { x: x + C / 2, z: z + C / 2, X: x, Z: z, lo, hi: null, grid }; lo.receiveShadow = true; group.add(lo); chunks.push(c);
  }
  return { m, chunks };
}

/* ================= SEA AND SKY ================= */
function waveTex() {                                                   // a tileable normal map of small waves
  const S = 256, h = new Float32Array(S * S), w = []; for (let k = 0; k < 46; k++) { const a = rnd(0, TAU), f = 2 + Math.floor(Math.pow(rnd(), 1.4) * 17); w.push([Math.round(Math.cos(a) * f), Math.round(Math.sin(a) * f), rnd(0, TAU), 1 / Math.pow(f, 1.05)]); }
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { let s = 0; for (const [a, b, p, g] of w) { const q = Math.sin((x * a + y * b) / S * TAU + p); s += (1 - Math.abs(q)) * g; } h[y * S + x] = s; }
  const d = new Uint8Array(S * S * 4); for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const i = y * S + x, gx = h[y * S + (x + 1) % S] - h[y * S + (x + S - 1) % S], gy = h[((y + 1) % S) * S + x] - h[((y + S - 1) % S) * S + x], l = Math.hypot(gx, gy, 0.55); d[i * 4] = 127.5 - gx / l * 127; d[i * 4 + 1] = 127.5 - gy / l * 127; d[i * 4 + 2] = 127.5 + 0.55 / l * 127; d[i * 4 + 3] = clamp(h[i] * 38, 0, 255); }
  const t = new THREE.DataTexture(d, S, S, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true; return t;
}
const SKYF = `uniform sampler2D tSky; vec3 skyAt(vec3 d, float b){ float u = atan(d.z, d.x) / 6.2831853 + 0.5, v = acos(clamp(d.y, -1.0, 1.0)) / 3.14159265; vec2 uv = vec2(u, 1.0 - min(v / 0.5298, 0.999));
  vec2 gx = dFdx(uv), gy = dFdy(uv); if (abs(gx.x) > 0.5) gx.x = 0.0; if (abs(gy.x) > 0.5) gy.x = 0.0; return textureGrad(tSky, uv, gx + vec2(b, 0.0), gy + vec2(0.0, b)).rgb; }`;
function makeSea(group) {
  const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, fog: false, uniforms: { t: uT, tW: { value: waveTex() }, tS: { value: splat }, tH: { value: hgt }, tSky: { value: T.sky }, sun: uSun, uFog: { value: new THREE.Color() }, uFogR: { value: new THREE.Vector2(200, 1500) } },
    vertexShader: '#include <common>\n#include <logdepthbuf_pars_vertex>\nvarying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: `varying vec3 vW; uniform float t; uniform sampler2D tW, tS, tH; uniform vec3 sun, uFog; uniform vec2 uFogR; ${NOISE} ${SKYF}
      void main(){
        vec2 P = vW.xz, uv = (P + ${O}.0) / ${N}.0; bool inside = uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0;
        float d = inside ? texture2D(tS, uv).a * 120.0 - 60.0 : -60.0, depth = ${D.sea.toFixed(2)} - (inside ? texture2D(tH, uv).r * 3.984 : 0.0);
        if (inside) { vec2 e = min(uv, 1.0 - uv); float k = smoothstep(0.0, 0.06, min(e.x, e.y)); d = mix(-60.0, d, k); depth = mix(2.0, depth, k); }
        if (depth < -0.12) discard;      // dry land: never water, whatever the depth buffer says from high up
        float dist = length(vW - cameraPosition); vec3 V = (cameraPosition - vW) / dist;
        vec2 a = texture2D(tW, P * 0.115 + vec2(0.021, 0.013) * t).xy - 0.5, b = texture2D(tW, P.yx * 0.047 + vec2(-0.012, 0.009) * t).xy - 0.5, c = texture2D(tW, P * 0.0103 + vec2(0.0021, -0.0016) * t).xy - 0.5;
        float calm = mix(0.35, 1.0, smoothstep(0.0, 1.2, depth)), nf = 1.0 / (1.0 + dist * 0.006);
        vec3 n = normalize(vec3((a.x * 0.55 * nf + b.x * 0.6 * mix(nf, 1.0, 0.4) + c.x * 0.7) * calm, 1.55, (a.y * 0.55 * nf + b.y * 0.6 * mix(nf, 1.0, 0.4) + c.y * 0.7) * calm));
        float D = max(0.0, depth) + max(0.0, -d - 22.0) * 0.13 + vn(P * 0.03) * 0.5 * smoothstep(0.8, 2.0, depth);
        vec3 deep = vec3(0.006, 0.085, 0.17), shal = vec3(0.03, 0.5, 0.49); vec3 body = mix(shal, vec3(0.012, 0.21, 0.30), smoothstep(0.7, 2.4, D)); body = mix(body, deep, smoothstep(2.0, 6.5, D));
        float reef = smoothstep(0.5, 0.75, vn(P * 0.06 + 3.0) * 0.7 + vn(P * 0.21) * 0.3) * smoothstep(-55.0, -20.0, d) * smoothstep(0.5, 1.5, depth); body *= 1.0 - reef * 0.42;
        float fr = 0.02 + 0.98 * pow(1.0 - max(dot(n, V), 0.0), 5.0); fr = min(fr, 0.75);
        vec3 r = reflect(-V, n); r.y = abs(r.y) + 0.02; vec3 refl = skyAt(normalize(r), 0.008) * 0.95;
        float s = max(dot(normalize(r), sun), 0.0); vec3 glit = vec3(1.0, 0.93, 0.8) * (pow(s, 900.0) * 26.0 + pow(s, 90.0) * 0.5);
        float al = 1.0 - exp(-D * 1.25 - 0.06); fr *= mix(0.45, 1.0, smoothstep(0.0, 0.5, depth));
        vec3 col = mix(body, refl, fr);
        // foam: lines that run up the beach, a soft edge, and white water where the reef breaks the swell
        float fx = vn(P * 0.9 + t * 0.15) * 0.45 + vn(P * 2.9 - t * 0.3) * 0.25 + vn(P * 8.0 + t * 0.4) * 0.17 + vn(P * 21.0) * 0.13, ph = depth * 7.5 + t * 0.75 + vn(P * 0.07) * 7.0, line = pow(0.5 + 0.5 * sin(ph), 22.0) * (1.0 - smoothstep(0.1, 0.95, depth)) * smoothstep(0.02, 0.12, depth);
        float foam = line * smoothstep(0.42, 0.66, fx) + (1.0 - smoothstep(0.0, 0.035, depth)) * smoothstep(0.3, 0.6, fx) * 0.75;
        float br = smoothstep(0.86, 0.99, 0.5 + 0.5 * sin(d * 0.55 + t * 0.55 + vn(P * 0.035) * 9.0)) * smoothstep(-34.0, -26.0, d) * (1.0 - smoothstep(-20.0, -13.0, d)); foam += br * smoothstep(0.5, 0.72, vn(P * 0.28 + t * 0.05) * 0.5 + fx * 0.5) * 0.9;
        foam = clamp(foam, 0.0, 1.0); col = mix(col, vec3(0.92, 0.96, 0.97), foam); al = max(max(al, fr), foam * 0.95);
        col += glit * (1.0 - foam);
        float f = smoothstep(uFogR.x, uFogR.y, dist); col = mix(col, uFog, f); al = max(al, f);
        gl_FragColor = vec4(col, al);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }` });
  m.extensions = { derivatives: true };
  // small squares near the camera, big ones far out: two triangles of 24 km would make the depth too inexact (boats and beach under water when seen from the plane)
  const L = [-12000, -6000, -3000, -1600]; for (let i = -10; i <= 10; i++) L.push(i * 100); L.push(1600, 3000, 6000, 12000);
  const pos = [], idx = [], n = L.length; for (const z of L) for (const x of L) pos.push(x, 0, z);
  for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) { const a = j * n + i; idx.push(a, a + n, a + 1, a + 1, a + n, a + n + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); const sea = new THREE.Mesh(g, m); sea.position.y = D.sea; sea.renderOrder = 1; group.add(sea); return sea;
}
function makeSky(scene) {
  if (sky) return;
  const m = new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false, uniforms: { tSky: { value: T.sky }, sun: uSun, uFog: { value: new THREE.Color() } }, vertexShader: 'varying vec3 d; void main(){ d = position; vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }',
    fragmentShader: `varying vec3 d; uniform vec3 sun, uFog; ${SKYF} void main(){ vec3 n = normalize(d); vec3 c = skyAt(normalize(vec3(n.x, max(n.y, 0.02), n.z)), 0.0); c = mix(c * vec3(1.1, 1.22, 1.24), c, smoothstep(0.1, 0.5, c.r)); c *= 1.12 + 1.5 * smoothstep(0.6, 1.0, dot(c, vec3(0.333))); c = mix(uFog, c, smoothstep(-0.01, 0.1, n.y)); float s = max(dot(n, sun), 0.0); c += vec3(1.0, 0.9, 0.72) * (pow(s, 2600.0) * 40.0 + pow(s, 220.0) * 0.9 + pow(s, 14.0) * 0.1); gl_FragColor = vec4(c, 1.0);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}` });
  sky = new THREE.Mesh(new THREE.SphereGeometry(500, 48, 24), m); sky.frustumCulled = false; sky.renderOrder = -1000; scene.add(sky);
}

/* ================= HOUSES ================= */
function makeHouses(group) {
  const cells = new Map(), I = D.island, C = 110, acc = (k, x, z) => { const id = k + '|' + Math.floor(x / C) + '|' + Math.floor(z / C); let a = cells.get(id); if (!a) cells.set(id, a = { k, a: new Acc() }); return a.a; };
  const inside = (x, y, z) => I.houses.some(h => Math.abs(x - h.x) < h.w / 2 - 0.05 && Math.abs(z - h.z) < h.d / 2 - 0.05 && y > h.y - 0.1 && y < h.y + (h.kind === 'shelter' || h.kind === 'resort' ? 6.4 : h.h + 0.02));
  const near = new Map(); I.houses.forEach(h => near.set(h, 1));
  for (const b of Shared.mapData('stmartin').boxes) {
    if (!b.visual || !b.mat) continue; const x0 = b.minX, x1 = b.maxX, z0 = b.minZ, z1 = b.maxZ, y0 = b.minY, y1 = b.top;
    if (b.mat === 'rail') { const ax = b.sx > b.sz, L = ax ? b.sx : b.sz, n = Math.max(1, Math.round(L / 1.6)), a = acc('w_conc', b.cx, b.cz); for (let i = 0; i <= n; i++) { const q = -L / 2 + 0.05 + (L - 0.1) * i / n, x = ax ? b.cx + q : b.cx, z = ax ? b.cz : b.cz + q; a.box(x - 0.045, y0, z - 0.045, x + 0.045, y1, z + 0.045, 2.6); } for (const [h, t] of [[y1 - 0.07, 0.07], [y0 + 0.48, 0.05]]) a.box(ax ? x0 : b.cx - 0.04, h, ax ? b.cz - 0.04 : z0, ax ? x1 : b.cx + 0.04, h + t, ax ? b.cz + 0.04 : z1, 2.6); continue; }
    if (!WM[b.mat]) continue;
    const a = acc(b.mat, b.cx, b.cz), m = 0.12, F = { E: inside(x1 + m, (y0 + y1) / 2, b.cz), W: inside(x0 - m, (y0 + y1) / 2, b.cz), S: inside(b.cx, (y0 + y1) / 2, z1 + m), N: inside(b.cx, (y0 + y1) / 2, z0 - m), T: inside(b.cx, y1 + m, b.cz), B: inside(b.cx, y0 - m, b.cz) };
    const sh = (nx, ny, nz, x, y) => { const k = nx > 0 ? 'E' : nx < 0 ? 'W' : nz > 0 ? 'S' : nz < 0 ? 'N' : ny > 0 ? 'T' : 'B'; let v = F[k] ? 0.64 : 1; if (!ny && !F[k]) v *= y < y0 + 0.05 && y1 - y0 > 1.8 ? 0.8 : 1; if (ny < 0) v *= 0.6; return v; };
    const thin = Math.min(b.sx, b.sz) > 1.5 && y1 - y0 < 0.9; a.box(x0, y0, z0, x1, y1, z1, WM[b.mat][1], sh, undefined, thin ? '' : '');
  }
  /* roofs */
  const slab = (a, P, s, along, tint) => {                               // a sloping sheet with a thin edge; `along` = uv direction
    const e1 = V3(P[1][0] - P[0][0], P[1][1] - P[0][1], P[1][2] - P[0][2]), e2 = V3(P[3][0] - P[0][0], P[3][1] - P[0][1], P[3][2] - P[0][2]), l1 = e1.length(), l2 = e2.length(), nn = e1.clone().cross(e2).normalize(), th = along, Q = P.map(q => [q[0] - nn.x * th, q[1] - nn.y * th, q[2] - nn.z * th]);
    const w1 = Math.hypot(P[2][0] - P[3][0], P[2][1] - P[3][1], P[2][2] - P[3][2]), o = (l1 - w1) / 2, uv = [[0, 0], [l1 / s, 0], [(l1 - o) / s, l2 / s], [o / s, l2 / s]];
    a.face(P, uv, [0.92, 0.92, 1, 1], tint); a.face([Q[1], Q[0], Q[3], Q[2]], [uv[1], uv[0], uv[3], uv[2]], [0.45, 0.45, 0.45, 0.45], tint); for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; a.face([Q[i], Q[j], P[j], P[i]], [[0, 0], [1, 0], [1, 0.1], [0, 0.1]], [0.6, 0.6, 0.6, 0.6], tint); }
  };
  for (const r of I.roofs) {
    const th = r.mat === 'thatch' ? 0.2 : 0.035, a = acc(r.mat, r.x, r.z), s = WM[r.mat][1];
    if (r.k === 'gable') {
      const L = (r.ax ? r.w : r.d) / 2, W = (r.ax ? r.d : r.w) / 2, y0 = r.y, y1 = r.y + r.rise, q = (l, w, y) => r.ax ? [r.x + l, y, r.z + w] : [r.x + w, y, r.z - l];
      slab(a, [q(-L, W, y0), q(L, W, y0), q(L, 0, y1), q(-L, 0, y1)], s, th); slab(a, [q(L, -W, y0), q(-L, -W, y0), q(-L, 0, y1), q(L, 0, y1)], s, th);
      const g = acc(r.mat === 'thatch' ? 'w_bamboo' : 'w_tinworn', r.x, r.z), l = L - 0.62, w = W - 0.55, yy = y0 + 0.1, yt = y1 - 0.12; for (const e of [1, -1]) { const A = q(e * l, e * w, yy), B = q(e * l, -e * w, yy), C2 = q(e * l, 0, yt); g.face([A, B, C2], [[0, 0], [w * 1.1, 0], [w * 0.55, 0.8]], [0.85, 0.85, 0.85]); g.face([B, A, C2], [[0, 0], [w * 1.1, 0], [w * 0.55, 0.8]], [0.45, 0.45, 0.45]); }
      acc('w_planks', r.x, r.z).tube([[...q(-L - 0.03, 0, y1 + 0.02), 0.06], [...q(L + 0.03, 0, y1 + 0.02), 0.06]], 6, 1, [0.7, 0.7, 0.7], true);
    } else if (r.k === 'hip') {
      const X = r.w / 2, Z = r.d / 2, y0 = r.y - 0.25, y1 = r.y + r.rise, t = 0.35, c = (x, z, y) => [r.x + x, y, r.z + z];
      slab(a, [c(-X, Z, y0), c(X, Z, y0), c(t, t, y1), c(-t, t, y1)], s, th); slab(a, [c(X, Z, y0), c(X, -Z, y0), c(t, -t, y1), c(t, t, y1)], s, th); slab(a, [c(X, -Z, y0), c(-X, -Z, y0), c(-t, -t, y1), c(t, -t, y1)], s, th); slab(a, [c(-X, -Z, y0), c(-X, Z, y0), c(-t, t, y1), c(-t, -t, y1)], s, th);
      a.box(r.x - t, y1 - 0.12, r.z - t, r.x + t, y1 + 0.1, r.z + t, s);
    } else if (r.k === 'awning') { const w = r.w / 2, z0 = r.z - r.s * 0.95, z1 = r.z + r.s * 1.0, y0 = r.y + 0.38, y1 = r.y - 0.05, P = r.s > 0 ? [[r.x - w, y1, z1], [r.x + w, y1, z1], [r.x + w, y0, z0], [r.x - w, y0, z0]] : [[r.x + w, y1, z1], [r.x - w, y1, z1], [r.x - w, y0, z0], [r.x + w, y0, z0]]; slab(a, P, s, th); }
    else { const v = { N: [0, -1], S: [0, 1], E: [1, 0], W: [-1, 0] }[r.side], ns = v[0] === 0, L = (ns ? r.w : r.d) / 2 + 0.4, o = (ns ? r.d : r.w) / 2, y0 = r.y - 0.02, y1 = r.y - 0.5, e = o + 2.05, i = o + 0.1, k = v[0] + v[1] > 0 ? 1 : -1, q = (l, u, y) => ns ? [r.x + l * k, y, r.z + v[1] * u] : [r.x + v[0] * u, y, r.z - l * k]; slab(a, [q(-L, e, y1), q(L, e, y1), q(L, i, y0), q(-L, i, y0)], s, th); }
  }
  /* frames around doors and windows, shutters; posts */
  for (const f of I.frames) {
    const a = acc(f.x % 3 > 1 ? 'w_planksblue' : 'w_planks', f.x, f.z), w = f.w / 2, t = 0.07, e = 0.14, bx = (l0, l1, y0, y1, q0 = -e, q1 = e) => f.ax ? a.box(f.x + l0, y0, f.z + q0, f.x + l1, y1, f.z + q1, 1.7) : a.box(f.x + q0, y0, f.z + l0, f.x + q1, y1, f.z + l1, 1.7);
    bx(-w, -w + t, f.y0, f.y1); bx(w - t, w, f.y0, f.y1); bx(-w, w, f.y1 - t, f.y1); if (!f.door) { bx(-w - 0.05, w + 0.05, f.y0, f.y0 + 0.06, -e - 0.05, e + 0.05); const o = inside(f.ax ? f.x : f.x + 0.6, f.y0 + 0.3, f.ax ? f.z + 0.6 : f.z) ? -1 : 1; if (f.w < 1.3) for (const s of [-1, 1]) bx(s > 0 ? w + 0.02 : -w - 0.56, s > 0 ? w + 0.56 : -w - 0.02, f.y0 + 0.02, f.y1 - 0.02, o > 0 ? 0.12 : -0.16, o > 0 ? 0.16 : -0.12); }
  }
  for (const p of I.posts) acc('w_bamboo', p.x, p.z).tube([[p.x, p.y0 - 0.2, p.z, 0.06], [p.x, p.y1, p.z, 0.05]], 7, 0.6);
  /* below the jetty: rows of concrete piles and beams, and the lamps on top */
  { const J = I.jetty; for (let x = J.x0 + 6; x < J.x1 + 12; x += 6) { const w = x > J.x1 - 1 ? 8 : 1.9, a = acc('w_conc', x, J.zc); for (const s of [-1, 0, 1]) { if (!s && w < 3) continue; a.tube([[x, -0.4, J.zc + s * w, 0.2], [x, J.y - 0.3, J.zc + s * w, 0.2]], 9, 2.6, [0.8, 0.8, 0.8]); } a.box(x - 0.18, J.y - 0.7, J.zc - w - 0.4, x + 0.18, J.y - 0.33, J.zc + w + 0.4, 2.6, null, [0.75, 0.75, 0.75]); }
    for (const l of I.lamps) { const a = acc('w_tinworn', l.x, l.z); a.tube([[l.x, l.y, l.z, 0.05], [l.x, l.y + 4.2, l.z, 0.04], [l.x, l.y + 4.5, l.z + 0.5, 0.035], [l.x, l.y + 4.5, l.z + 1.1, 0.035]], 7, 1, [0.5, 0.5, 0.5]); a.box(l.x - 0.09, l.y + 4.42, l.z + 0.85, l.x + 0.09, l.y + 4.52, l.z + 1.35, 1, null, [0.9, 0.9, 0.9]); } }
  /* racks with drying fish (shutki) */
  for (const r of I.racks) { const a = acc('w_bamboo', r.x, r.z), f = acc('w_tin', r.x, r.z); for (const dz of [-3, 0, 3]) for (const s of [-1, 1]) a.tube([[r.x + s * 0.9, r.y - 0.2, r.z + dz, 0.045], [r.x + s * 0.15, r.y + 2, r.z + dz, 0.035]], 6, 0.6); for (const [dx, y] of [[-0.42, 1.25], [0.42, 1.25], [0, 1.85]]) { a.tube([[r.x + dx, r.y + y, r.z - 3.3, 0.03], [r.x + dx, r.y + y, r.z + 3.3, 0.03]], 5, 0.6); for (let i = 0; i < 26; i++) { const z = r.z - 3 + i * 0.235 + rnd(-0.04, 0.04), l = rnd(0.2, 0.42), t = rnd(0.5, 0.95); f.face([[r.x + dx, r.y + y - l, z - 0.02], [r.x + dx, r.y + y - l * 0.75, z + 0.05], [r.x + dx, r.y + y, z + 0.012], [r.x + dx, r.y + y - l * 0.6, z - 0.055]], [[0, 0], [0.1, 0], [0.1, 0.2], [0, 0.2]], [1, 1, 1, 1], [t, t * 0.82, t * 0.6]); } } }
  for (const { k, a } of cells.values()) { const m = new THREE.Mesh(a.geo(), mat(k, k === 'w_tin' ? { side: THREE.DoubleSide } : {})); m.castShadow = m.receiveShadow = true; group.add(m); }
}
function makeSigns(group) {
  const I = D.island, W = 1024, rows = I.signs.length, H = 96, c = document.createElement('canvas'); c.width = W; c.height = H * rows; const g = c.getContext('2d'), a = new Acc(), F = "'Noto Sans Bengali','Kohinoor Bangla','Bangla Sangam MN','Bangla MN','Nirmala UI','Vrinda',system-ui,sans-serif";
  I.signs.forEach((s, i) => {
    const y = i * H, tw = Math.min(W, H * s.w / s.h); g.fillStyle = s.bg; g.fillRect(0, y, W, H); g.strokeStyle = 'rgba(255,236,170,.85)'; g.lineWidth = 5; g.strokeRect(6, y + 6, tw - 12, H - 12);
    g.textAlign = 'center'; g.textBaseline = 'middle'; const one = tw < 560; let f1 = one ? 40 : 46; g.fillStyle = '#fff4c8'; const fit = (t, f, w) => { do g.font = `700 ${f}px ${F}`; while (g.measureText(t).width > w && --f > 12); };
    if (one) { fit(s.t[0], f1, tw - 40); g.fillText(s.t[0], tw / 2, y + 34); g.fillStyle = '#fff'; fit(s.t[1], 26, tw - 40); g.fillText(s.t[1], tw / 2, y + 71); } else { fit(s.t[0], f1, tw * 0.5); g.fillText(s.t[0], tw * 0.28, y + H / 2 + 2); g.fillStyle = '#fff'; fit(s.t[1], 34, tw * 0.42); g.fillText(s.t[1], tw * 0.75, y + H / 2); }
    g.globalAlpha = 0.14; g.fillStyle = '#5a3a1a'; for (let k = 0; k < 26; k++) g.fillRect(rnd(0, tw), y + rnd(0, H), rnd(2, 40), rnd(1, 3)); g.globalAlpha = 1;
    const n = { N: [0, -1], S: [0, 1], E: [1, 0], W: [-1, 0] }[s.face], ux = n[1], uz = -n[0], w = s.w / 2, h = s.h / 2, U = tw / W, v0 = 1 - (y + H - 1) / c.height, v1 = 1 - (y + 1) / c.height, q = (l, yy, o) => [s.x + ux * l + n[0] * o, s.y + yy, s.z + uz * l + n[1] * o];
    a.face([q(-w, -h, 0.05), q(w, -h, 0.05), q(w, h, 0.05), q(-w, h, 0.05)], [[0, v0], [U, v0], [U, v1], [0, v1]]); if (s.gate) a.face([q(w, -h, -0.05), q(-w, -h, -0.05), q(-w, h, -0.05), q(w, h, -0.05)], [[0, v0], [U, v0], [U, v1], [0, v1]]); else a.face([q(w, -h, -0.03), q(-w, -h, -0.03), q(-w, h, -0.03), q(w, h, -0.03)], [[0, v0], [0.004, v0], [0.004, v0], [0, v0]], [0.5, 0.5, 0.5, 0.5]);
    for (const e of [-1, 1]) a.face([q(-w, e * h, 0.05), q(w, e * h, 0.05), q(w, e * h, -0.05), q(-w, e * h, -0.05)].slice(0).sort(() => 0), [[0, v0], [0.004, v0], [0.004, v0], [0, v0]], [0.6, 0.6, 0.6, 0.6]);
  });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; const m = new THREE.Mesh(a.geo(), new THREE.MeshStandardMaterial({ map: t, roughness: 0.55, vertexColors: true, side: THREE.DoubleSide })); m.castShadow = m.receiveShadow = true; group.add(m);
}

/* ================= PLANTS ================= */
/* wind: everything instanced sways a little, more the higher it is */
function sway(m, amt, flutter = 0) {
  m.onBeforeCompile = s => {
    s.uniforms.uT = uT;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uT;').replace('#include <begin_vertex>', `#include <begin_vertex>
      #ifdef USE_INSTANCING
      { vec3 ip = instanceMatrix[3].xyz; float ph = ip.x * 0.17 + ip.z * 0.23, k = ${amt.toFixed(4)} * position.y * abs(position.y) * 0.1; float w = sin(uT * 1.1 + ph) + 0.5 * sin(uT * 2.3 + ph * 1.7);
        transformed.x += w * k; transformed.z += cos(uT * 0.9 + ph) * k * 0.6; transformed.y += sin(uT * 3.1 + position.x * 1.7 + position.z * 1.3 + ph) * ${flutter.toFixed(4)} * length(position.xz); }
      #endif`);
  };
  m.customProgramCacheKey = () => 'sway' + amt + '|' + flutter; return m;
}
function frondTex() {                                                  // one palm frond seen from above, stalk along the middle (alpha cut-out)
  const W = 512, H = 256, c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d'); g.fillStyle = 'rgba(70,95,28,0)'; g.fillRect(0, 0, W, H);
  for (let i = 0; i < 84; i++) { const t = i / 83, x = 18 + t * 470, s = i % 2 ? 1 : -1, l = (H / 2 - 6) * Math.pow(Math.sin(Math.PI * clamp(t * 0.86 + 0.12, 0, 1)), 0.6), k = rnd(0.75, 1.2), lean = 30 + 44 * t; g.fillStyle = `rgb(${104 * k | 0},${134 * k | 0},${52 * k | 0})`; g.beginPath(); g.moveTo(x - 3, H / 2); g.quadraticCurveTo(x + lean * 0.35 + 2.5, H / 2 + s * l * 0.5, x + lean, H / 2 + s * l); g.quadraticCurveTo(x + lean * 0.35 - 3.5, H / 2 + s * l * 0.5, x - 8, H / 2); g.fill(); }
  g.fillStyle = '#8a8a3a'; g.beginPath(); g.moveTo(0, H / 2 - 5); g.lineTo(W - 14, H / 2 - 1); g.lineTo(W - 14, H / 2 + 1); g.lineTo(0, H / 2 + 5); g.fill();
  const im = g.getImageData(0, 0, W, H), d = im.data; for (let i = 0; i < d.length; i += 4) if (d[i + 3] < 8) { d[i] = 104; d[i + 1] = 134; d[i + 2] = 52; } g.putImageData(im, 0, 0);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
/* one coconut palm (three shapes): trunk, crown of drooping fronds, coconuts. lod 0 = every leaflet is a blade, 1 = folded cards */
function palmGeo(v, lod) {
  seed = 100 + v * 77; const tr = new Acc(), lf = new Acc(), nut = new Acc(), H = 7, bend = [0.9, 1.5, 0.35][v], n = lod ? 5 : 13, pts = []; let top;
  for (let i = 0; i <= n; i++) { const t = i / n, x = bend * t * t, r = 0.13 + 0.12 * Math.pow(1 - t, 5) + 0.02 * (1 - t); pts.push([x, H * t - 0.3 * (1 - t), Math.sin(t * 3) * 0.12 * v, r]); } top = pts[n]; tr.tube(pts, lod ? 5 : 9, 0.85, [0.95, 0.92, 0.88]);
  const NF = lod ? 15 : 21, P = [top[0], top[1] - 0.05, top[2]];
  for (let f = 0; f < NF; f++) {
    const u = f / (NF - 1), az = f * 2.399 + rnd(-0.2, 0.2), L = rnd(3.5, 4.3) * mix(1, 0.86, u), dead = f < (lod ? 1 : 2), e0 = dead ? -0.7 : mix(-0.05, 1.25, Math.pow(u, 0.85)) + rnd(-0.1, 0.1), dr = dead ? 0.8 : mix(1.35, 1.55, 1 - u), S = lod ? 5 : 12, ca = Math.cos(az), sa = Math.sin(az), line = [];
    let x = P[0], y = P[1], z = P[2]; for (let i = 0; i <= S; i++) { const t = i / S, e = e0 - dr * t * t - 0.25 * t; line.push([x, y, z, e, t]); const st = L / S; x += Math.cos(e) * ca * st; y += Math.sin(e) * st; z += Math.cos(e) * sa * st; }
    const base = dead ? [0.62, 0.45, 0.2] : [mix(0.62, 1.05, u), mix(0.78, 1.05, u), mix(0.5, 0.75, u)], px = -sa, pz = ca;
    if (lod) {
      for (const s of [-1, 1]) { let a = -1, b = -1; for (const [X, Y, Z, e, t] of line) { const w = 0.78 * Math.pow(Math.sin(Math.PI * clamp(t * 0.86 + 0.12, 0, 1)), 0.5), hang = -0.42 * w, nx = ca * 0.25 + px * s * 0.35, nz = sa * 0.25 + pz * s * 0.35, k = mix(0.72, 1.05, t), c = base.map(q => q * k), i0 = lf.v(X, Y, Z, nx, 0.85, nz, t, 0.5, ...c), i1 = lf.v(X + px * s * w, Y + hang, Z + pz * s * w, nx, 0.8, nz, t, s > 0 ? 1 : 0, ...c); if (a >= 0) lf.quad(a, i0, i1, b); a = i0; b = i1; } }
    } else {
      for (let i = 1; i <= S; i++) { const A = line[i - 1], B = line[i], r0 = mix(0.035, 0.008, A[4]), r1 = mix(0.035, 0.008, B[4]), c = [0.62, 0.6, 0.26]; const a = lf.v(A[0] - px * r0, A[1], A[2] - pz * r0, 0, 1, 0, 0.02, 0.5, ...c), b = lf.v(A[0] + px * r0, A[1], A[2] + pz * r0, 0, 1, 0, 0.02, 0.5, ...c), d = lf.v(B[0] - px * r1, B[1], B[2] - pz * r1, 0, 1, 0, 0.02, 0.5, ...c), e = lf.v(B[0] + px * r1, B[1], B[2] + pz * r1, 0, 1, 0, 0.02, 0.5, ...c); lf.quad(a, b, e, d); }
      const M = 34; for (let j = 0; j < M; j++) {
        const t = 0.1 + 0.9 * j / (M - 1), q = t * S, i = Math.min(S - 1, q | 0), k = q - i, A = line[i], B = line[i + 1], X = mix(A[0], B[0], k), Y = mix(A[1], B[1], k), Z = mix(A[2], B[2], k), e = mix(A[3], B[3], k), l = 0.92 * Math.pow(Math.sin(Math.PI * clamp(t * 0.86 + 0.12, 0, 1)), 0.55) * rnd(0.88, 1.1), fw = 0.35 + 0.45 * t, fx = Math.cos(e) * ca, fy = Math.sin(e), fz = Math.cos(e) * sa;
        for (const s of [-1, 1]) {
          const hang = 0.5 + rnd(-0.1, 0.28) + (dead ? 0.7 : 0), dx = px * s * (1 - hang * 0.35) + fx * fw, dy = fy * fw - hang * 0.62, dz = pz * s * (1 - hang * 0.35) + fz * fw, dl = Math.hypot(dx, dy, dz), w = 0.036, sh = rnd(0.72, 1.12), c = base.map(o => o * sh), nx = ca * 0.2 + px * s * 0.45, nz = sa * 0.2 + pz * s * 0.45, N3 = [nx, 0.8, nz];
          const mx = X + dx / dl * l * 0.5, my = Y + dy / dl * l * 0.5 + 0.04, mz = Z + dz / dl * l * 0.5, a = lf.v(X, Y, Z, ...N3, 0.02, 0.5, ...c.map(o => o * 0.7)), b = lf.v(mx - fx * w, my - fy * w, mz - fz * w, ...N3, 0.02, 0.5, ...c), d = lf.v(mx + fx * w, my + fy * w, mz + fz * w, ...N3, 0.02, 0.5, ...c), g = lf.v(X + dx / dl * l, Y + dy / dl * l - 0.05, Z + dz / dl * l, ...N3, 0.02, 0.5, ...c.map(o => o * 1.15)); lf.tri(a, b, d); lf.tri(b, g, d);
        }
      }
    }
  }
  if (!lod) for (let i = 0; i < 6; i++) { const a = rnd(0, TAU), r = rnd(0.16, 0.3), g = new THREE.IcosahedronGeometry(0.13, 1), p = g.attributes.position, gr = rnd() < 0.7, X = P[0] + Math.cos(a) * r, Y = P[1] - rnd(0.12, 0.42), Z = P[2] + Math.sin(a) * r; for (let k = 0; k < p.count; k += 3) { const q = [0, 1, 2].map(o => { const x = p.getX(k + o), y = p.getY(k + o), z = p.getZ(k + o); return nut.v(X + x, Y + y * 1.25, Z + z, x / 0.13, y / 0.13, z / 0.13, 0.02, 0.5, ...(gr ? [0.75, 1.1, 0.35] : [1.3, 0.8, 0.3])); }); nut.tri(...q); } }
  return { trunk: tr.geo(), leaf: lf.geo(), nut: lod ? null : nut.geo() };
}
function keyaGeo() {                                                   // screw pine: prop roots, two or three short stems, rosettes of long sword leaves
  seed = 555; const st = new Acc(), lf = new Acc();
  for (const [az, L, r] of [[0.3, 1.5, 1], [2.4, 1.1, 0.85], [4.4, 1.9, 1.1]]) {
    const ca = Math.cos(az), sa = Math.sin(az), tx = ca * L * 0.45, tz = sa * L * 0.45, ty = L * 0.85; st.tube([[ca * 0.1, -0.1, sa * 0.1, 0.09], [tx * 0.5, ty * 0.55, tz * 0.5, 0.075], [tx, ty, tz, 0.07]], 6, 0.6, [0.8, 0.74, 0.62]);
    for (let i = 0; i < 4; i++) { const a = az + i * 1.57, q = 0.5; st.tube([[tx * q, ty * q, tz * q, 0.03], [tx * q + Math.cos(a) * 0.45, -0.1, tz * q + Math.sin(a) * 0.45, 0.025]], 4, 0.5, [0.75, 0.68, 0.55]); }
    for (let i = 0; i < 30; i++) {
      const u = i / 29, a = i * 2.399, e0 = mix(0.05, 1.35, u), l = rnd(1.0, 1.45) * r, c2 = Math.cos(a), s2 = Math.sin(a), px = -s2, pz = c2, dr = mix(1.7, 0.9, u); let x = tx, y = ty + u * 0.12, z = tz, pa = -1, pb = -1, pc = -1; const k = rnd(0.7, 1.1) * mix(0.7, 1.15, u), c = [0.5 * k, 0.78 * k, 0.32 * k];
      for (let j = 0; j <= 4; j++) { const t = j / 4, e = e0 - dr * t * t, w = 0.055 * r * (1 - t * t * 0.96), m = lf.v(x, y - w * 0.5, z, c2 * 0.3, 0.8, s2 * 0.3, 0, 0, ...c.map(q => q * 0.8)), p = lf.v(x + px * w, y, z + pz * w, c2 * 0.3 + px * 0.5, 0.8, s2 * 0.3 + pz * 0.5, 0, 0, ...c), q = lf.v(x - px * w, y, z - pz * w, c2 * 0.3 - px * 0.5, 0.8, s2 * 0.3 - pz * 0.5, 0, 0, ...c); if (j) { lf.quad(pa, m, p, pb); lf.quad(pc, q, m, pa); } pa = m; pb = p; pc = q; x += Math.cos(e) * c2 * l / 4; y += Math.sin(e) * l / 4; z += Math.cos(e) * s2 * l / 4; }
    }
  }
  return { trunk: st.geo(), leaf: lf.geo() };
}
function tuftGeo(blades, h, w) {
  const a = new Acc(); for (let i = 0; i < blades; i++) { const az = rnd(0, TAU), r = rnd(0, 0.24), l = h * rnd(0.55, 1.1), ln = rnd(0.1, 0.5) * l, c = Math.cos(az), s = Math.sin(az), x = c * r, z = s * r, px = -s * w, pz = c * w, k = rnd(0.8, 1.15), g = q => [0.95 * k * q, 1.0 * k * q, 0.8 * k * q], n = [c * 0.25, 0.95, s * 0.25]; const p = [a.v(x - px, -0.03, z - pz, ...n, 0, 0, ...g(0.55)), a.v(x + px, -0.03, z + pz, ...n, 0, 0, ...g(0.55)), a.v(x + c * ln * 0.35 - px * 0.7, l * 0.6, z + s * ln * 0.35 - pz * 0.7, ...n, 0, 0, ...g(0.9)), a.v(x + c * ln * 0.35 + px * 0.7, l * 0.6, z + s * ln * 0.35 + pz * 0.7, ...n, 0, 0, ...g(0.9)), a.v(x + c * ln, l, z + s * ln, ...n, 0, 0, ...g(1.2))]; a.quad(p[0], p[1], p[3], p[2]); a.tri(p[2], p[3], p[4]); }
  return a.geo();
}

/* ---- instanced sets that are refilled as the camera moves: list = [{x, y, z, s, ...}], levels = [{ parts: [[geometry, material]], to: distance, shadow }] ---- */
const sets = [], _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _c = new THREE.Color();
function addSet(group, list, levels, o = {}) {
  for (const p of list) { _e.set(p.tx || 0, p.rot || 0, p.tz || 0, 'YXZ'); p.m = new THREE.Matrix4().compose(_p.set(p.x, p.y, p.z), _q.setFromEuler(_e), _s.setScalar(p.s || 1)); }
  const L = levels.map(l => ({ to: l.to, n: 0, meshes: l.parts.map(([g, m, sh]) => { const cap = Math.max(1, Math.min(list.length, l.cap || list.length)), me = new THREE.InstancedMesh(g, m, cap); me.frustumCulled = false; me.castShadow = !!l.shadow && sh !== false; me.receiveShadow = true; me.count = 0; if (list[0] && list[0].col) me.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3); group.add(me); return me; }), cap: Math.max(1, Math.min(list.length, l.cap || list.length)) }));
  sets.push({ list, L, r: o.r || 6, keep: o.keep || 45 });
}
const shadowOnly = (m) => { const o = sway(new THREE.MeshBasicMaterial({ map: m && m.map || null, alphaTest: m && m.map ? 0.4 : 0, side: THREE.DoubleSide, colorWrite: false, depthWrite: false }), 0.02); o.shadowSide = THREE.DoubleSide; return o; };
const _fd = new THREE.Vector3(); let lx = 1e9, lz = 1e9, ldx = 0, ldz = 0, ly = 0;
function fillSets(cam) {
  cam.getWorldDirection(_fd); const fl = Math.hypot(_fd.x, _fd.z) || 1, fx = _fd.x / fl, fz = _fd.z / fl, cx = cam.position.x, cz = cam.position.z, cy = cam.position.y, down = Math.abs(_fd.y) > 0.75;
  if (Math.hypot(cx - lx, cz - lz) < 2.5 && Math.abs(cy - ly) < 4 && fx * ldx + fz * ldz > 0.985) return; lx = cx; lz = cz; ly = cy; ldx = fx; ldz = fz; const zoom = 70 / Math.max(12, cam.fov);
  for (const S of sets) {
    for (const l of S.L) l.n = 0;
    for (const p of S.list) {
      const dx = p.x - cx, dz = p.z - cz, d = Math.hypot(dx, dz, cy - p.y), a = dx * fx + dz * fz;
      if (!down && d > S.keep && a < d * 0.42 - S.r) continue;                         // well behind you or far to the side (45 m around you stays: its shadows reach into the picture)
      const l = S.L.find(q => d < q.to * zoom && q.n < q.cap); if (!l) continue;
      for (const me of l.meshes) { p.m.toArray(me.instanceMatrix.array, l.n * 16); if (p.col) p.col.toArray(me.instanceColor.array, l.n * 3); } l.n++;
    }
    for (const l of S.L) for (const me of l.meshes) { me.count = l.n; me.visible = l.n > 0; if (l.n) { me.instanceMatrix.clearUpdateRanges(); me.instanceMatrix.addUpdateRange(0, l.n * 16); me.instanceMatrix.needsUpdate = true; if (me.instanceColor) me.instanceColor.needsUpdate = true; } }
  }
}
/* the meshes of a glb as [geometry in model space, material] (one entry per primitive), or per top-level node when split */
function partsOf(k, o = {}) {
  const sc = G[k].scene; sc.updateMatrixWorld(true); const out = [];
  sc.traverse(n => { if (!n.isMesh) return; const g = n.geometry.clone(); for (const a of Object.keys(g.attributes)) { const at = g.attributes[a]; if (at.isInterleavedBufferAttribute || !(at.array instanceof Float32Array)) { const f = new Float32Array(at.count * at.itemSize); for (let i = 0; i < at.count; i++) for (let j = 0; j < at.itemSize; j++) f[i * at.itemSize + j] = at.getComponent(i, j); g.setAttribute(a, new THREE.BufferAttribute(f, at.itemSize)); } } g.applyMatrix4(n.matrixWorld);
    let m = n.material; if (m.transparent || m.alphaTest || m.alphaMode === 'BLEND' || o.leaf) { m = m.clone(); if (m.transparent || o.leaf) { m.transparent = false; m.alphaTest = 0.38; m.side = THREE.DoubleSide; m.depthWrite = true; } } m.envMapIntensity = 1; out.push([g, m, n]); });
  return out;
}

/* ================= BOATS ================= */
/* the wooden boat of the Bay of Bengal: a deep crescent, both ends swept up, painted bands. Length along X, the bow at +X */
function boatGeo(v) {
  const a = new Acc(), S = 26, R = 9, L = 5.25, col = [[[0.07, 0.24, 0.5], [0.85, 0.75, 0.2], [0.75, 0.1, 0.07]], [[0.6, 0.08, 0.05], [0.9, 0.9, 0.85], [0.06, 0.35, 0.25]], [[0.05, 0.33, 0.24], [0.9, 0.55, 0.1], [0.8, 0.8, 0.75]], [[0.12, 0.09, 0.07], [0.75, 0.6, 0.2], [0.1, 0.3, 0.55]], [[0.8, 0.62, 0.12], [0.1, 0.25, 0.5], [0.7, 0.1, 0.06]]][v];
  const sec = t => { const u = Math.abs(t), w = 1.32 * Math.pow(Math.max(0, 1 - Math.pow(u, 2.3)), 0.62) + 0.03, up = t > 0 ? 2.1 : 1.35, top = 0.98 + up * Math.pow(u, 3.4), bot = 0.02 + (up + 0.35) * Math.pow(u, 5.5); return { x: t * L * (1 + 0.04 * u), w, top, bot }; };
  const pt = (q, r, inn) => { const an = (r / R) * Math.PI, c = -Math.cos(an), s = Math.sin(an), k = inn ? 0.93 : 1; return [q.x, q.top - (q.top - q.bot) * Math.pow(s, 0.62) * (inn ? 0.93 : 1), c * q.w * k * (0.86 + 0.14 * Math.abs(c))]; };
  for (const inn of [false, true]) for (let i = 0; i < S; i++) for (let r = 0; r < R; r++) {
    const A = sec(i / S * 2 - 1), B = sec((i + 1) / S * 2 - 1), P = [pt(A, r, inn), pt(B, r, inn), pt(B, r + 1, inn), pt(A, r + 1, inn)], e = Math.min(r, R - 1 - r); const tint = inn ? [0.55, 0.42, 0.3] : e === 0 ? col[1] : e === 1 ? col[0] : e === 2 ? col[2] : [0.16, 0.12, 0.1], U = P.map((q, k) => [q[0] / 1.7, (r + (k > 1 ? 1 : 0)) * 0.22]), t2 = tint.map(c => c * 1.9); a.face(inn ? P : [P[1], P[0], P[3], P[2]], inn ? U : [U[1], U[0], U[3], U[2]], inn ? [0.7, 0.7, 0.7, 0.7] : [1, 1, 1, 1], t2);
  }
  for (const s of [-1, 1]) { const p = []; for (let i = 0; i <= S; i++) { const q = sec(i / S * 2 - 1); p.push([q.x, q.top + 0.03, s * q.w, 0.05]); } a.tube(p, 5, 1.2, [0.9, 0.7, 0.5]); }          // gunwale
  for (const x of [-3, -1.6, 0, 1.6, 3]) { const q = sec(x / L); a.box(x - 0.14, q.top - 0.2, -q.w + 0.05, x + 0.14, q.top - 0.13, q.w - 0.05, 1.7, null, [0.95, 0.8, 0.62]); }
  { const q = sec(-0.75); a.box(-4.5, q.top - 0.45, -q.w * 0.8, -3.2, q.top - 0.38, q.w * 0.8, 1.7, null, [0.8, 0.65, 0.5]); }
  a.tube([[-1.9, 0.4, 0, 0.055], [-1.9, 4.6, 0, 0.035]], 6, 1, [0.8, 0.7, 0.5]); const f = [[-1.9, 4.55, 0], [-1.9, 3.95, 0], [-2.75, 4.05, 0.1], [-2.72, 4.5, 0.12]], uv = [[0, 0], [0.1, 0], [0.1, 0.1], [0, 0.1]]; a.face(f, uv, [1, 1, 1, 1], [1.5, 0.12, 0.1]); a.face([f[3], f[2], f[1], f[0]], uv, [1, 1, 1, 1], [1.5, 0.12, 0.1]);
  return a.geo();
}

/* ================= BUILD ================= */
const st = { group: null, terr: null, sea: null, grass: null, boats: [] };
function build(group, scene) {
  D = Shared.mapDef('stmartin'); D = Object.assign({}, D, Shared.mapData('stmartin')); const I = D.island; st.group = group; seed = 7;
  st.terr = makeTerrain(group); st.sea = makeSea(group); makeSky(scene); makeHouses(group); makeSigns(group);
  /* palms */
  const ft = frondTex(), white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); white.needsUpdate = true;
  const bark = sway(mat('bark').clone(), 0.02), blade = sway(new THREE.MeshStandardMaterial({ color: new THREE.Color(0.098, 0.165, 0.034), roughness: 0.78, vertexColors: true, side: THREE.DoubleSide }), 0.02, 0.006), card = sway(new THREE.MeshStandardMaterial({ map: ft, color: 0xffffff, alphaTest: 0.46, alphaToCoverage: true, roughness: 0.7, vertexColors: true, side: THREE.DoubleSide }), 0.02), nutM = sway(new THREE.MeshStandardMaterial({ color: new THREE.Color(0.2, 0.17, 0.05), roughness: 0.6, vertexColors: true }), 0.02);
  const far = sway(new THREE.MeshStandardMaterial({ map: ft, color: 0xffffff, alphaTest: 0.2, alphaToCoverage: true, roughness: 0.85, vertexColors: true, side: THREE.DoubleSide }), 0.02); for (const m of [blade, card, far]) { frontNormals(m); m.envMapIntensity = 0.55; }
  const sh = shadowOnly(card);
  for (let v = 0; v < 3; v++) { const a = palmGeo(v, 0), b = palmGeo(v, 1), l = I.palms.filter(p => p.v === v).map(p => ({ x: p.x, y: p.y, z: p.z, s: p.s, rot: p.rot, tz: -p.lean, col: _c.setRGB(rnd(0.85, 1.2), rnd(0.88, 1.1), rnd(0.75, 1.1)).clone() })); addSet(group, l, touch ? [{ to: 260, parts: [[b.trunk, bark], [b.leaf, card]] }] : [{ to: 60, shadow: true, parts: [[a.trunk, bark], [a.leaf, blade, false], [a.nut, nutM, false], [b.leaf, sh]] }, { to: 92, shadow: true, parts: [[b.trunk, bark], [b.leaf, card]] }, { to: 1200, parts: [[b.trunk, bark], [b.leaf, far]] }], { r: 9, keep: 40 }); }
  /* keya */
  { const k = keyaGeo(), m = frontNormals(sway(new THREE.MeshStandardMaterial({ color: new THREE.Color(0.2, 0.34, 0.075), roughness: 0.6, vertexColors: true, side: THREE.DoubleSide }), 0.05)), l = I.keya.map(p => ({ ...p, col: _c.setRGB(rnd(0.85, 1.15), rnd(0.85, 1.1), rnd(0.8, 1.1)).clone() })); addSet(group, l, [{ to: 60, shadow: true, parts: [[k.trunk, bark], [k.leaf, m]] }, { to: touch ? 120 : 420, parts: [[k.leaf, m]] }], { keep: 25 }); }
  /* broad-leaved trees */
  ['treeA', 'treeB'].forEach((n, v) => { const p0 = partsOf(n + '0'), p1 = partsOf(n + '1'), mm = new Map(); for (const [, m] of p0) { m.alphaTest = m.alphaTest || 0; if (m.alphaTest) frontNormals(m); mm.set(m.name, m); } const room = t => { let d = 9; for (const h of I.houses) d = Math.min(d, Math.hypot(Math.max(0, Math.abs(t.x - h.x) - h.w / 2), Math.max(0, Math.abs(t.z - h.z) - h.d / 2))); return d; }, l = I.trees.filter(t => t.v === v).map(t => ({ ...t, s: Math.min(t.s, Math.max(0.55, room(t) / 2.3)), col: _c.setRGB(rnd(0.9, 1.1), rnd(0.95, 1.15), rnd(0.85, 1)).clone() })); const lo = p1.map(([g, m]) => [g, mm.get(m.name) || m]); const twice = ps => ps.concat(ps.filter(([, m]) => m.alphaTest > 0).map(([g, m]) => { g.computeBoundingBox(); const b = g.boundingBox, x = (b.min.x + b.max.x) / 2, z = (b.min.z + b.max.z) / 2, h = g.clone(); h.translate(-x, 0, -z); h.rotateY(2.2); h.translate(x, 0.12, z); return [h, m]; })); for (const m of mm.values()) if (m.alphaTest) m.color.setRGB(1.35, 1.4, 1.15); addSet(group, l, touch ? [{ to: 220, parts: lo }] : [{ to: 34, shadow: true, parts: p0.map(([g, m]) => m.alphaTest ? [g, m, false] : [g, m]).concat(twice(lo).filter(([, m]) => m.alphaTest).map(([g, m]) => [g, shadowOnly(m)]), twice(lo).filter(([, m]) => m.alphaTest).slice(-1)) }, { to: 62, shadow: true, parts: twice(lo) }, { to: 130, parts: twice(lo) }, { to: 900, parts: lo }], { r: 8 }); });
  /* shrubs, ferns: every model in the file is one variety */
  { const kinds = []; for (const k of ['shrubA', 'fern', 'plant']) { const by = new Map(); for (const [g, m, n] of partsOf(k)) { let top = n; while (top.parent && top.parent !== G[k].scene) top = top.parent; if (!by.has(top)) by.set(top, []); by.get(top).push([g, m]); } for (const parts of by.values()) { const bb = new THREE.Box3(); for (const [g] of parts) { g.computeBoundingBox(); bb.union(g.boundingBox); } const cx = (bb.min.x + bb.max.x) / 2, cz = (bb.min.z + bb.max.z) / 2; for (const [g, m] of parts) { g.translate(-cx, -bb.min.y, -cz); if (m.alphaTest) frontNormals(m); } kinds.push(parts); } }
    kinds.forEach((parts, i) => { const l = I.shrubs.filter((s, j) => j % kinds.length === i); if (l.length) addSet(group, l, [{ to: 32, shadow: true, parts }, { to: touch ? 45 : 85, parts }], { keep: 14, r: 2 }); }); }
  /* rocks, props */
  for (const k of ['rockA', 'rockB', 'rockC', 'stones']) { const parts = partsOf(k); for (const [, m] of parts) { m.color.setRGB(0.82, 0.78, 0.72); m.roughness = 1; } addSet(group, I.rocks.filter(r => r.k === k).map(r => ({ x: r.x, y: r.y, z: r.z, s: r.s, rot: r.q * Math.PI / 2 })), [{ to: 70, shadow: true, parts }, { to: 700, parts }], { r: 7, keep: 30 }); }
  for (const k of ['crate', 'chair', 'basket', 'barrel', 'tyre', 'buoy', 'bench', 'table']) { const l = I.props.filter(p => p.k === k); if (!l.length) continue; const parts = partsOf(k); if (k === 'tyre') for (const [g] of parts) { g.computeBoundingBox(); const b = g.boundingBox; if (b.max.y - b.min.y > 0.4) { g.rotateX(Math.PI / 2); g.computeBoundingBox(); g.translate(0, -g.boundingBox.min.y, 0); } } addSet(group, l, [{ to: 32, shadow: true, parts }, { to: 80, parts }], { keep: 12, r: 2 }); }
  /* boats */
  const deckG = (() => { const a = new Acc(), S = 16, y = 0.62; for (let i = 0; i < S; i++) { const t0 = (i / S * 2 - 1) * 0.86, t1 = ((i + 1) / S * 2 - 1) * 0.86, w = t => 1.18 * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(t) / 0.9, 2.3)), 0.62), x0 = t0 * 5.25, x1 = t1 * 5.25; a.face([[x0, y, w(t0)], [x1, y, w(t1)], [x1, y, -w(t1)], [x0, y, -w(t0)]], [[0, x0], [0, x1], [1.4, x1], [1.4, x0]], [0.7, 0.7, 0.7, 0.7]); } return a.geo(); })();
  const bm = mat('w_planks').clone(); bm.roughness = 0.6; for (let v = 0; v < 5; v++) { const g = boatGeo(v); for (const b of I.boats.filter(q => q.col === v)) { const m = new THREE.Mesh(g, bm); m.position.set(b.x, b.y, b.z); m.scale.setScalar(b.s); m.rotation.y = (b.ax ? 0 : Math.PI / 2) + (b.x * 7 % 2 > 1 ? Math.PI : 0); m.castShadow = m.receiveShadow = true; group.add(m); if (!b.land) { const dk = new THREE.Mesh(deckG, bm); dk.receiveShadow = true; m.add(dk); } if (!b.land) st.boats.push({ m, y: b.y, p: b.x }); } }
  makeGrass(group);
  lx = 1e9;
}
/* leaves are lit the same from both sides (otherwise the back of every leaf is black) and let a little light through */
function frontNormals(m) {
  const old = m.onBeforeCompile, key = m.customProgramCacheKey; m.onBeforeCompile = (s, r) => { if (old) old(s, r); s.uniforms.uSunD = uSun;
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 uSunD;').replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0')).replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.specularColor *= 0.45; material.specularColorBlended *= 0.45; material.specularF90 = 0.25;').replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n{ vec3 sd = normalize((viewMatrix * vec4(uSunD, 0.0)).xyz); totalEmissiveRadiance += diffuseColor.rgb * vec3(1.1, 1.05, 0.5) * (0.06 + 0.4 * pow(max(dot(normalize(vViewPosition), -sd), 0.0), 3.0)); }'); };
  const k0 = key ? key.call(m) : ''; m.customProgramCacheKey = () => 'leaf|' + k0; return m;
}

/* ---- grass around the camera: the same tuft for the same square metre every time ---- */
function makeGrass(group) {
  if (touch) return;
  const R = 32, CAP = 9000, m = frontNormals(sway(new THREE.MeshStandardMaterial({ color: new THREE.Color(0.115, 0.175, 0.045), roughness: 0.85, vertexColors: true, side: THREE.DoubleSide }), 0.5)), me = new THREE.InstancedMesh(tuftGeo(16, 0.27, 0.0068), m, CAP); me.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 3), 3); me.frustumCulled = false; me.receiveShadow = true; me.count = 0; group.add(me); st.grass = { me, R, CAP, x: 1e9, z: 1e9 };
}
const fr = x => x - Math.floor(x), h21 = (x, y) => { x = fr(x * 123.34); y = fr(y * 456.21); const d = x * (x + 45.32) + y * (y + 45.32); return fr((x + d) * (y + d)); }, vn = (x, y) => { const i = Math.floor(x), j = Math.floor(y); let f = x - i, g = y - j; f = f * f * (3 - 2 * f); g = g * g * (3 - 2 * g); return mix(mix(h21(i, j), h21(i + 1, j), f), mix(h21(i, j + 1), h21(i + 1, j + 1), f), g); };
const h2 = (x, y) => { let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263)) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
function fillGrass(cam) {
  const g = st.grass; if (!g) return; const cx = cam.position.x, cz = cam.position.z; if (cam.position.y > 40 || API.low) { g.me.visible = false; g.x = 1e9; return; } g.me.visible = true; if (Math.hypot(cx - g.x, cz - g.z) < 3) return; g.x = cx; g.z = cz;
  const a = splat.userData.a, I = D.island, M = g.me.instanceMatrix.array, C = g.me.instanceColor.array, st2 = 0.5, near = I.houses.filter(h => Math.abs(h.x - cx) < 52 && Math.abs(h.z - cz) < 52); let n = 0; const i0 = Math.floor((cx - g.R) / st2), i1 = Math.ceil((cx + g.R) / st2), j0 = Math.floor((cz - g.R) / st2), j1 = Math.ceil((cz + g.R) / st2);
  for (let j = j0; j <= j1 && n < g.CAP; j++) for (let i = i0; i <= i1 && n < g.CAP; i++) {
    const r1 = h2(i, j), x = (i + r1) * st2, z = (j + h2(j + 911, i)) * st2, d = Math.hypot(x - cx, z - cz); if (d > g.R) continue; const q = ((Math.floor(z + O)) * N + Math.floor(x + O)) * 4; if (q < 0 || q >= a.length) continue;
    const sh = a[q + 3] / 255 * 120 - 60; if (sh < 10 || a[q] > 70 || a[q + 1] > 60) continue; const r3 = h2(i * 3 + 5, j * 7 + 1), n1 = vn(x * 0.16, z * 0.16) * 0.55 + vn(x * 0.63 + 9, z * 0.63 + 9) * 0.3 + vn(x * 2.3, z * 2.3) * 0.15, n2 = vn(x * 0.045 + 7, z * 0.045 + 7), dens = sst(13, 23, sh + (n1 - 0.5) * 20) * (1 - 0.97 * sst(0.62, 0.8, n2 + (n1 - 0.5) * 0.5)); if (h2(i + 77, j + 33) > dens) continue;
    if (near.some(h => Math.abs(h.x - x) < h.w / 2 + 0.5 && Math.abs(h.z - z) < h.d / 2 + 0.5)) continue;
    const s = (0.6 + r3 * 0.8) * (1 - sst(g.R * 0.7, g.R, d) * 0.85), w = r1 * TAU, c = Math.cos(w) * s, si = Math.sin(w) * s, o = n * 16; M[o] = c; M[o + 1] = 0; M[o + 2] = -si; M[o + 3] = 0; M[o + 4] = 0; M[o + 5] = s; M[o + 6] = 0; M[o + 7] = 0; M[o + 8] = si; M[o + 9] = 0; M[o + 10] = c; M[o + 11] = 0; M[o + 12] = x; M[o + 13] = Shared.heightAt(x, z); M[o + 14] = z; M[o + 15] = 1;
    const t = h2(i >> 4, j >> 4); C[n * 3] = 0.8 + t * 0.55; C[n * 3 + 1] = 0.85 + r3 * 0.25; C[n * 3 + 2] = 0.8 + r1 * 0.3; n++;
  }
  g.me.count = n; g.me.instanceMatrix.needsUpdate = true; g.me.instanceColor.needsUpdate = true;
}

/* ================= FRAME ================= */
let k = 0;
function update(t, dt, cam, fogColor, fogNear, fogFar) {
  uT.value = t; if (sky) sky.position.copy(cam.position); if (!st.group) return;
  const u = st.sea.material.uniforms; u.uFog.value.copy(fogColor); u.uFogR.value.set(fogNear, fogFar); sky.material.uniforms.uFog.value.copy(fogColor); st.sea.position.x = Math.round(cam.position.x); st.sea.position.z = Math.round(cam.position.z);
  fillSets(cam); fillGrass(cam);
  let made = 0; for (const c of st.terr.chunks) {                       // fine ground close to you (made when you first come near, one piece a frame)
    const d = Math.hypot(Math.max(0, Math.abs(cam.position.x - c.x) - 22.5), Math.max(0, Math.abs(cam.position.z - c.z) - 22.5), Math.max(0, cam.position.y - 30)), hi = d < 60;
    if (hi && !c.hi && made < 1) { made++; c.hi = new THREE.Mesh(c.grid(c.X, c.Z, 1), st.terr.m); c.hi.receiveShadow = true; st.group.add(c.hi); }
    if (c.hi) { c.hi.visible = hi; c.lo.visible = !hi; }
  }
  for (const b of st.boats) { b.m.position.y = b.y + Math.sin(t * 0.8 + b.p) * 0.07; b.m.rotation.x = Math.sin(t * 0.63 + b.p * 1.3) * 0.035; b.m.rotation.z = Math.sin(t * 0.5 + b.p) * 0.02; }
}
/* the transport plane (nose toward -Z) and the parachute: used by the Classic mode in client.js */
function makePlane() {
  const g = new THREE.Group(), a = new Acc(), m = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.42, metalness: 0.35, side: THREE.DoubleSide }), W = [0.62, 0.66, 0.68], GR = [0.02, 0.2, 0.12], RD = [0.6, 0.03, 0.03], DK = [0.05, 0.06, 0.07];
  a.tube([[0, -0.35, -15.2, 0.25], [0, -0.2, -14.7, 0.95], [0, 0, -13.6, 1.65], [0, 0.05, -11.5, 2.15], [0, 0.05, -8, 2.25], [0, 0.05, 4, 2.25], [0, 0.5, 9, 1.75], [0, 1.05, 13.5, 0.95], [0, 1.5, 17, 0.3]], 22, 1, W, true);
  const band = (z0, z1, c, k) => a.tube([[0, 0.05, z0, k], [0, 0.05, z1, k]], 22, 1, c); band(-7.4, 3.6, GR, 2.262); a.tube([[0, 0.05, -3.2, 2.275], [0, 0.05, -1.4, 2.275]], 22, 1, RD);
  a.box(-1.25, 0.75, -13.55, 1.25, 1.35, -12.6, 1, null, DK); a.box(-1.9, 0.75, -12.75, 1.9, 1.3, -11.9, 1, null, DK); for (let i = 0; i < 6; i++) for (const s of [-1, 1]) a.box(s * 2.2 - 0.09, 0.75, -9 + i * 2.1, s * 2.2 + 0.09, 1.2, -8.55 + i * 2.1, 1, null, DK);
  const slab = (P, t, c) => { const U = P.map(() => [0, 0]), k = P.map(() => 1), lo = P.map(q => [q[0], q[1] - t, q[2]]); a.face(P, U, k, c); a.face(lo.slice().reverse(), U, k, c.map(q => q * 0.8)); for (let i = 0; i < P.length; i++) { const j = (i + 1) % P.length; a.face([lo[i], lo[j], P[j], P[i]], U.slice(0, 4), [1, 1, 1, 1], c); } };
  for (const s of [-1, 1]) {
    const o = q => s > 0 ? q : q.slice().reverse(); slab(o([[0, 2.45, -0.6], [s * 19, 2.75, 0.2], [s * 19, 2.75, -1.9], [0, 2.45, -4.6]]), 0.42, W); slab(o([[s * 16.4, 2.76, 0.12], [s * 19.05, 2.79, 0.24], [s * 19.05, 2.79, -1.94], [s * 16.4, 2.76, -2.32]]), 0.43, RD); slab(o([[0, 1.95, 16.6], [s * 7.2, 2.1, 16.4], [s * 7.2, 2.1, 14.8], [0, 1.95, 13.4]]), 0.22, W);
    for (const x of [5.4, 10.8]) { a.tube([[s * x, 1.9, -6.6, 0.35], [s * x, 1.9, -6.1, 0.62], [s * x, 1.95, -3, 0.62], [s * x, 2.1, -0.4, 0.25]], 14, 1, W); a.tube([[s * x, 1.9, -7.1, 0.03], [s * x, 1.9, -6.6, 0.26]], 10, 1, RD); }
    a.tube([[s * 2.1, -1.55, -3, 0.35], [s * 2.1, -1.55, -1.5, 0.7], [s * 2.1, -1.55, 1.5, 0.7], [s * 2.1, -1.55, 3.6, 0.25]], 12, 1, W);
  }
  const fin = [[0, 1.5, 11.2], [0, 1.9, 17.3], [0, 7.3, 18.2], [0, 7.3, 15.8]]; for (const s of [-0.16, 0.16]) { const P = fin.map(q => [s, q[1], q[2]]); a.face(s > 0 ? P : P.slice().reverse(), P.map(() => [0, 0]), [1, 1, 1, 1], W); const B = [[s * 1.05, 5.4, 14.05], [s * 1.05, 5.4, 17.85], [s * 1.05, 7.3, 18.2], [s * 1.05, 7.3, 15.8]]; a.face(s > 0 ? B : B.slice().reverse(), B.map(() => [0, 0]), [1, 1, 1, 1], GR); }
  const body = new THREE.Mesh(a.geo(), m); body.castShadow = true; g.add(body); const props = [], pm = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.6 }), disc = new THREE.MeshBasicMaterial({ color: 0x20252a, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false });
  for (const x of [-10.8, -5.4, 5.4, 10.8]) { const p = new THREE.Group(); p.position.set(x, 1.9, -6.85); for (let i = 0; i < 4; i++) { const b = new THREE.Mesh(new THREE.BoxGeometry(0.2, 2.1, 0.05), pm); b.position.set(-Math.sin(i * Math.PI / 2) * 1.05, Math.cos(i * Math.PI / 2) * 1.05, 0); b.rotation.set(0, 0.5, i * Math.PI / 2); p.add(b); } p.add(new THREE.Mesh(new THREE.CircleGeometry(2.1, 28), disc)); g.add(p); props.push(p); }
  g.userData.props = props; return g;
}
const chuteG = {};
function makeChute(ally) {
  if (!chuteG[ally]) {
    const a = new Acc(), ln = new Acc(), N = 20, K = 6, R = 3.7, Y = 6.4, col = ally ? [0.02, 0.2, 0.5] : [0.62, 0.12, 0.02];
    const pt = (i, k) => { const u = k / K, w = i / N * TAU, sc = 1 - 0.05 * Math.abs(Math.sin(i * Math.PI)), r = R * Math.sin(u * 1.42) / Math.sin(1.42) * sc; return [Math.cos(w) * r, Y + 1.9 * Math.cos(u * 1.52) - 0.1, Math.sin(w) * r]; };
    for (let i = 0; i < N; i++) for (let k = 0; k < K; k++) { const c = i % 2 ? [0.85, 0.85, 0.82] : col, P = [pt(i + 1, k + 1), pt(i, k + 1), pt(i, k), pt(i + 1, k)], U = P.map(() => [0, 0]); a.face(P, U, [0.92, 0.92, 1, 1], c); }
    for (let i = 0; i < N; i += 1) { const q = pt(i, K), s = q[0] < 0 ? -1 : 1; ln.tube([[s * 0.24, 1.5, 0.05, 0.011], [q[0], q[1], q[2], 0.011]], 3, 1, [0.75, 0.75, 0.72]); }
    chuteG[ally] = [a.geo(), ln.geo(), new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, side: THREE.DoubleSide, roughness: 0.8, emissive: ally ? 0x06121f : 0x1a0a04 }), new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.9 })];
  }
  const [c, l, m1, m2] = chuteG[ally], g = new THREE.Group(), top = new THREE.Mesh(c, m1); top.castShadow = true; g.add(top, new THREE.Mesh(l, m2)); return g;
}
const API = { low: false, init, load, makePlane, makeChute, build, update, SUN, get ready() { return done; }, get env() { return envRT ? envRT.texture : null; }, get sky() { return sky; }, st, sets };
return API;
})();
