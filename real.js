/* real.js — draws DEPOT and SNOW VALLEY with photographed CC0 materials, scanned rocks / cars / barriers and trees baked from scanned ones (vendor/maps/, made by
   tools/build-map-assets.mjs). Everything solid still comes from shared.js: this file only changes what you see. Real.load(id, cb) fetches the files of a map,
   Real.build(group, id) makes the world, Real.update(t, dt, camera) once per frame while it is shown. Until the files are there (or if they can't be
   fetched) visuals.js draws the old painted version. Helpers for leaves and geometry are shared with island.js (Island.kit). */
const Real = (() => {
'use strict';
const DIR = 'vendor/maps/', ISL = 'vendor/island/', TAU = Math.PI * 2;
let V, renderer, touch = false, K = null, cur = null;
const T = {}, G = {}, TREE = {}, SKY = {}, wait = {}, done = {}, M = {}, uSun = { value: new THREE.Vector3(0, 1, 0) };
const clamp = (v, a, b) => v < a ? a : v > b ? b : v, mix = (a, b, t) => a + (b - a) * t, sst = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const h2 = Shared.hash2;
const vn = (x, y) => { const i = Math.floor(x), j = Math.floor(y); let f = x - i, g = y - j; f = f * f * (3 - 2 * f); g = g * g * (3 - 2 * g); return mix(mix(h2(i, j), h2(i + 1, j), f), mix(h2(i, j + 1), h2(i + 1, j + 1), f), g); };
let seed = 5; const rnd = (a = 0, b = 1) => { seed = (seed * 16807) % 2147483647; return a + (seed - 1) / 2147483646 * (b - a); };

/* ================= FILES ================= */
const NEED = {
  depot: { sky: 'sky_depot', tex: ['brick', 'wall', 'conc', 'floor', 'cont', 'roof', 'ground', 'dirt', 'gravel', 'wood', 'firbark'], arm: ['brick', 'floor', 'cont', 'roof'], isl: ['grass'], glb: ['car', 'barrierA', 'barrierB', 'ac', 'drum', 'rockA', 'rockD', 'stump'], tree: ['firA', 'firB', 'broad'] },
  snow: { sky: 'sky_snow', tex: ['snow', 'snowtrod', 'rock', 'wood', 'logs', 'stone', 'cont', 'firbark'], arm: ['cont'], isl: [], glb: ['car', 'drum', 'rockA', 'rockB', 'rockD', 'stump'], tree: ['firA', 'firB'] },
};
const once = {}, get = (k, f) => once[k] || (once[k] = f());
function init(o) { V = o.V; renderer = o.renderer; touch = o.touch; K = Island.kit; }
function load(id, progress) {
  if (wait[id]) return wait[id]; const N = NEED[id]; let n = 0, tot = 0; const l = [], step = p => { tot++; l.push(p.then(r => { n++; if (progress) progress(n / tot); return r; })); };
  const TL = new THREE.TextureLoader(), GL = new THREE.GLTFLoader(); GL.setMeshoptDecoder(THREE.MeshoptDecoder);
  const tex = (dir, k, m) => step(get(dir + k + m, () => Assets.load(TL, `${dir}${k}_${m}.jpg`).then(t => { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = touch ? 2 : 8; if (m === 'c') t.colorSpace = THREE.SRGBColorSpace; (T[k] || (T[k] = {}))[m] = t; })));
  for (const k of N.tex) { tex(DIR, k, 'c'); tex(DIR, k, 'n'); if (N.arm.includes(k)) tex(DIR, k, 'r'); } for (const k of N.isl) { tex(ISL, k, 'c'); tex(ISL, k, 'n'); }
  for (const k of [...N.glb, ...N.tree]) step(get(k, () => Assets.load(GL, DIR + k + '.glb').then(g => { G[k] = g; })));
  for (const k of N.tree) step(get(k + 'cards', () => Promise.all([Assets.get(DIR + k + '.json').then(r => r.json()), Assets.load(TL, DIR + k + '.webp')]).then(([c, t]) => { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = touch ? 2 : 8; TREE[k] = { c, t }; })));
  step(get(N.sky, () => Promise.all([Assets.get(DIR + N.sky + '.json').then(r => r.json()), Assets.load(TL, DIR + N.sky + '.jpg'), Assets.load(new THREE.HDRLoader(), DIR + N.sky + '.hdr')]).then(([j, t, hdr]) => { t.wrapS = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; SKY[id] = { sun: new THREE.Vector3(...j.sun), t, env: makeEnv(hdr) }; })));
  return (wait[id] = Promise.all(l).then(() => { done[id] = true; }));
}
/* the light of the whole sky without the sun itself (that is the directional light's job) */
function makeEnv(t) {
  const a = t.image.data, H = t.type === THREE.HalfFloatType, max = H ? THREE.DataUtils.toHalfFloat(10) : 10; for (let i = 0; i < a.length; i++) if ((i & 3) !== 3 && a[i] > max) a[i] = max;
  t.mapping = THREE.EquirectangularReflectionMapping; t.needsUpdate = true; const p = new THREE.PMREMGenerator(renderer), e = p.fromEquirectangular(t).texture; p.dispose(); return e;
}

/* ================= MATERIALS ================= */
const NOISE = 'float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }\nfloat vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }\n';
/* adds to a standard material: vW = the place in the world, `color` runs on diffuseColor, `rough` on roughnessFactor, `nor` on normal (gN = the smooth normal in the world) */
function patch(m, id, o) {
  const old = m.onBeforeCompile, key = m.customProgramCacheKey.call(m), first = !m.userData.real; m.userData.real = true;
  m.onBeforeCompile = (s, r) => {
    if (old) old.call(m, s, r); if (o.uni) Object.assign(s.uniforms, o.uni);
    if (first) {
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW;').replace('#include <project_vertex>', '#include <project_vertex>\n{ vec4 q = vec4(transformed, 1.0);\n#ifdef USE_INSTANCING\nq = instanceMatrix * q;\n#endif\nvW = (modelMatrix * q).xyz; }');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vW;\n' + NOISE + '//DECL').replace('#include <normal_fragment_maps>', 'vec3 gN = inverseTransformDirection(normal, viewMatrix);\n#include <normal_fragment_maps>\n//NOR').replace('#include <color_fragment>', '#include <color_fragment>\n//COL').replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n//ROU');
    }
    for (const [k, v] of [['//DECL', o.decl], ['//COL', o.color], ['//ROU', o.rough], ['//NOR', o.nor]]) if (v) s.fragmentShader = s.fragmentShader.replace(k, v + '\n' + k);
  };
  m.customProgramCacheKey = () => key + '|' + id; return m;
}
const SNOWC = 'vec3(0.80, 0.85, 0.92)';
/* snow on everything that faces up (k = how much: 0.5 = a dusting, 1 = thick) */
const snowy = (m, k = 0.8) => patch(m, 'snowy' + k, { nor: `{ float snX = gN.x * gN.x / max(gN.x * gN.x + gN.z * gN.z, 0.0001), sn = smoothstep(${(0.95 - k * 0.55).toFixed(2)}, ${(1.12 - k * 0.55).toFixed(2)}, gN.y + (mix(vn(vW.xy * 1.1 + vW.z * 0.2), vn(vW.zy * 1.1 + vW.x * 0.2), snX) - 0.5) * 0.34 + (mix(vn(vW.xy * 4.3 + vW.z), vn(vW.zy * 4.3 + vW.x), snX) - 0.5) * 0.2); diffuseColor.rgb = mix(diffuseColor.rgb, ${SNOWC}, sn); roughnessFactor = mix(roughnessFactor, 0.9, sn); metalnessFactor *= 1.0 - sn; normal = normalize(mix(normal, (viewMatrix * vec4(gN, 0.0)).xyz, sn * 0.75)); }` });
/* years of weather: splashed dirt at the foot, streaks from above, large light and dark areas so the picture does not repeat visibly */
const grime = (m, k = 1) => patch(m, 'grime' + k, { color: `{ float side = vW.x + vW.z, hh = vW.y; float a = vn(vec2(side * 0.35, hh * 0.3) + 3.0), st = vn(vec2(side * 3.2, hh * 0.22)) * vn(vec2(side * 9.0, hh * 0.5 + 5.0)); diffuseColor.rgb *= mix(1.0, 0.72 + 0.5 * a, ${k.toFixed(2)}); diffuseColor.rgb *= 1.0 - ${(0.55 * k).toFixed(2)} * smoothstep(0.3, 0.75, st); float ft = smoothstep(0.9, 0.0, hh + vn(vec2(side * 1.7, 2.0)) * 0.5) * ${(0.6 * k).toFixed(2)}; diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.085, 0.068, 0.045), ft); }` });
/* paint that has come off: brown rust in spots and along the lower edge */
const rusty = (m, k = 1) => patch(m, 'rusty' + k, { color: `float gR = smoothstep(0.62, 0.78, vn(vec2(vW.x + vW.z, vW.y + vW.z * 0.8) * 1.3) * 0.55 + vn(vec2(vW.x + vW.z, vW.y * 0.6 + vW.z * 0.8) * 7.0) * 0.4 + ${(0.12 * k).toFixed(2)} * smoothstep(0.7, 0.0, vW.y)); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.065, 0.028) * (0.6 + 0.8 * vn(vec2(vW.x + vW.z, vW.y) * 23.0)), gR * 0.9);`, rough: 'roughnessFactor = mix(roughnessFactor, 0.95, gR);' });
const rep = (t, k, r = 0) => { const c = t.clone(); c.repeat.set(k, k); c.rotation = r; c.needsUpdate = true; return c; };
function pm(k, scale, o = {}, turn = 0) {                             // a photographed material; scale = pictures per UV unit
  const t = T[k], m = new THREE.MeshStandardMaterial(Object.assign({ map: rep(t.c, scale, turn), normalMap: rep(t.n, scale, turn), roughness: 0.95, metalness: 0 }, o)); if (t.r) { m.roughnessMap = rep(t.r, scale, turn); m.roughness = o.roughness === undefined ? 1 : o.roughness; } return m;
}
const rgb = (r, g, b) => new THREE.Color(r, g, b);
const PAINT = [rgb(1.0, 0.16, 0.09), rgb(0.12, 0.34, 0.75), rgb(0.12, 0.5, 0.24), rgb(1.25, 0.62, 0.1), rgb(0.62, 0.64, 0.66)];
/* the materials visuals.js uses for its boxes, exchanged for photographed ones (V.mesh, V.addLogs, V.decorBuildings and the lobby then use them by themselves) */
function materials(id) {
  if (M[id]) return; M[id] = true; const W = V.M;
  if (!M.steel) { M.steel = grime(new THREE.MeshStandardMaterial({ color: rgb(0.2, 0.21, 0.22), roughness: 0.55, metalness: 0.6 }), 0.6); M.dark = new THREE.MeshStandardMaterial({ color: rgb(0.02, 0.02, 0.022), roughness: 0.7 }); W.glass = new THREE.MeshStandardMaterial({ color: rgb(0.012, 0.018, 0.022), roughness: 0.06, metalness: 0, envMapIntensity: 1.6 }); }
  if (id === 'depot') {
    W.brick = grime(pm('brick', 1.15), 0.9); W.conc = grime(pm('conc', 0.8, { color: rgb(1.25, 1.24, 1.2) }), 0.7); W.roof = patch(grime(pm('roof', 1.6, { color: rgb(1.1, 1.05, 1.0), metalness: 0.35 }), 0.8), 'ceil', { nor: `if (gN.y < -0.5) { float rb = abs(fract(vW.x * 0.4) - 0.5) * 2.0, fw = fwidth(vW.x) * 0.8; diffuseColor.rgb = vec3(0.34, 0.35, 0.34) * (0.8 + 0.3 * vn(vW.xz * 0.5)) * mix(0.55, 1.0, smoothstep(0.05, 0.09 + fw, rb)); normal = normalize((viewMatrix * vec4(gN, 0.0)).xyz); metalnessFactor = 0.0; roughnessFactor = 0.9; }` }); W.frame = grime(new THREE.MeshStandardMaterial({ color: rgb(0.42, 0.44, 0.42), roughness: 0.7 }), 0.8);
    M.wall = grime(pm('wall', 1, { color: rgb(1.12, 1.12, 1.08) }), 0.8); M.floor = pm('floor', 1); M.wood = grime(pm('wood', 1, { color: rgb(1.7, 1.45, 1.15) }), 0.35);
  } else {
    W.snowb = W.snowroof = snowMat(); W.berm = W.snowb; W.rock = W.cliffR0 = rockMat(); W.cliffR = rockMat(); W.wood = pm('wood', 0.9, { color: rgb(2.3, 2.05, 1.8) });
    W.logR = grime(pm('logs', 0.5, { color: rgb(2.05, 1.95, 1.8), vertexColors: true }, Math.PI / 2), 0.4); W.log = W.logR; W.trim = snowy(pm('wood', 0.8, { color: rgb(1.0, 0.85, 0.72) }), 0.55); W.stone = snowy(pm('stone', 0.9), 0.7); W.metalSnow = snowy(M.steel.clone(), 0.7);
    M.woodS = snowy(pm('wood', 1, { color: rgb(1.6, 1.35, 1.1) }), 0.75);
  }
}
/* snow by its place in the world, so neighbouring pieces fit together: the photograph at two sizes, the sides of a drift from the side */
const SNOWF = `vec3 snowCol(vec3 c){ float l = dot(c, vec3(0.333)); return mix(0.62, l, 0.55) * vec3(1.32, 1.42, 1.56); } vec3 snowTex(sampler2D t, vec2 p){ return texture2D(t, p * 0.42).rgb * 0.6 + texture2D(t, p.yx * 0.093 + 0.31).rgb * 0.4; }`;
function snowMat() {
  return M.snowT || (M.snowT = patch(new THREE.MeshStandardMaterial({ roughness: 0.88 }), 'snow', { uni: { tSn: { value: T.snow.c }, tSnN: { value: T.snow.n } }, decl: 'uniform sampler2D tSn, tSnN;\n' + SNOWF,
    nor: `{ vec3 a = abs(gN); vec2 p = a.y > 0.55 ? vW.xz : a.x > a.z ? vW.zy : vW.xy; vec3 c = snowTex(tSn, p); diffuseColor.rgb = snowCol(c); vec3 n = texture2D(tSnN, p * 0.42).rgb * 2.0 - 1.0; vec3 w = normalize(gN + vec3(n.x, 0.0, -n.y) * 0.45); normal = normalize((viewMatrix * vec4(w, 0.0)).xyz); }` }));
}

/* bare rock by its place in the world, from the side it faces, at two sizes; the photograph is of brown rock, ours is grey */
const ROCKN = `vec3 rockC, rockW; { vec3 a = abs(gN); vec2 p = a.y > 0.7 ? vW.xz : a.x > a.z ? vW.zy : vW.xy; vec3 c = texture2D(g2, p * 0.15).rgb * 0.45 + texture2D(g2, p * 0.041 + 0.2).rgb * 0.55; rockC = mix(vec3(dot(c, vec3(0.45, 0.4, 0.15))), c, 0.18) * vec3(0.95, 1.0, 1.08); rockC *= 0.95 + 0.7 * smoothstep(0.05, 0.4, dot(rockC, vec3(0.333))); vec3 n = (texture2D(n2, p * 0.15).rgb * 0.5 + texture2D(n2, p * 0.041 + 0.2).rgb * 0.5) * 2.0 - 1.0; rockW = normalize(gN + (a.y > 0.7 ? vec3(n.x, 0.0, -n.y) : a.x > a.z ? vec3(0.0, n.y, n.x) : vec3(n.x, n.y, 0.0)) * 0.9); }\n`;
const rockMat = () => snowy(patch(new THREE.MeshStandardMaterial({ roughness: 0.95 }), 'rock', { uni: { g2: { value: T.rock.c }, n2: { value: T.rock.n } }, decl: 'uniform sampler2D g2, n2;', nor: ROCKN + 'diffuseColor.rgb = rockC; normal = normalize((viewMatrix * vec4(rockW, 0.0)).xyz);' }), 0.95);
const grey = (m, k) => patch(m, 'grey' + k, { color: `diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.4, 0.45, 0.15))) * vec3(0.94, 1.0, 1.08), ${k.toFixed(2)});` });

/* ================= GROUND ================= */
/* 8 pixels of every 2 metres: R = path, G = concrete, B = shade next to walls and under trees, A = trodden / bare */
function groundMap(id) {
  const H = Shared.HALF + 6, n = 1024, a = new Uint8Array(n * n * 4), sc = n / (2 * H), F = [new Float32Array(n * n), new Float32Array(n * n), new Float32Array(n * n), new Float32Array(n * n)], boxes = Shared.boxes;
  const each = (x0, x1, z0, z1, f) => { for (let j = Math.max(0, Math.floor((z0 + H) * sc)); j <= Math.min(n - 1, Math.ceil((z1 + H) * sc)); j++) for (let i = Math.max(0, Math.floor((x0 + H) * sc)); i <= Math.min(n - 1, Math.ceil((x1 + H) * sc)); i++) f((i + 0.5) / sc - H, (j + 0.5) / sc - H, j * n + i); };
  const up = (c, q, v) => { if (v > F[c][q]) F[c][q] = v; };
  for (const b of boxes) { if (!b.visual || b.minY - Shared.heightAt(b.cx, b.cz) > 0.6 || b.top - b.minY < 0.4) continue; const R = Math.min(1.5, 0.45 + (b.top - b.minY) * 0.35); each(b.minX - R, b.maxX + R, b.minZ - R, b.maxZ + R, (x, z, q) => { const d = Math.hypot(Math.max(0, Math.abs(x - b.cx) - b.sx / 2), Math.max(0, Math.abs(z - b.cz) - b.sz / 2)); up(2, q, (id === 'snow' ? 0.3 : 0.72) * (1 - sst(0, R, d))); up(3, q, 0.6 * (1 - sst(0.1, R * 0.9, d))); }); }
  for (const t of Shared.trees) each(t.x - 3, t.x + 3, t.z - 3, t.z + 3, (x, z, q) => { const d = Math.hypot(x - t.x, z - t.z) / t.sc; up(2, q, (id === 'snow' ? 0.25 : 0.45) * (1 - sst(0.2, 2.4, d))); up(3, q, 0.85 * (1 - sst(0.5, 2.0, d))); });
  const seg = (x0, z0, x1, z1, w, k = 1) => { const L = Math.hypot(x1 - x0, z1 - z0) || 1, ux = (x1 - x0) / L, uz = (z1 - z0) / L; each(Math.min(x0, x1) - w - 2, Math.max(x0, x1) + w + 2, Math.min(z0, z1) - w - 2, Math.max(z0, z1) + w + 2, (x, z, q) => { const s = clamp((x - x0) * ux + (z - z0) * uz, 0, L), wob = (vn(s * 0.12 + x0, x1) - 0.5) * 2.4, o = (x - x0) * -uz + (z - z0) * ux + wob, d = s <= 0 || s >= L ? Math.hypot(x - x0 - ux * s, z - z0 - uz * s) : Math.abs(o); up(0, q, k * (1 - sst(w * 0.55, w, d))); }); };
  if (id === 'depot') {
    for (const q of [1, -1]) {
      const E = Shared.HALF, Z = Shared.spawnZ; seg(0, q * 9, 0, q * E, 4.2); seg(q * 13, 0, q * E, 0, 4.2); seg(-24, q * Z, 24, q * Z, 7.5);
      for (const [x0, z0, x1, z1, w, k] of [[-30.5, 1, -30.5, 7.5, 2.2, 1], [-35, 20.5, -31, 24.6, 2.0, 1], [-31, 24.6, -12, 24.6, 2.2, 0.8], [-31, 24.5, -31, 35, 2.0, 0.9], [35, 23, 30, 25.4, 2.0, 1], [30, 25.4, 12, 23, 2.2, 0.8], [28, 19, 23, 17.5, 1.8, 0.8], [34.8, 26.5, 34.8, 36, 1.9, 0.9], [-31, 35, -23, 43, 2.2, 0.8], [34.8, 36, 24, 43, 2.2, 0.8], [-43.5, 16.5, -45, 25, 1.8, 0.8], [-45, 25, -43, 37, 1.8, 0.7], [44, 2, 44, 26, 2.0, 0.8]]) seg(q * x0, q * z0, q * x1, q * z1, w, k);
      each(Math.min(q * 11, q * 20), Math.max(q * 11, q * 20), Math.min(q * 1.5, q * 7.5), Math.max(q * 1.5, q * 7.5), (x, z, i) => up(1, i, 1 - sst(-0.1, 0.1, Math.max(Math.abs(x - q * 15.3) - 4, Math.abs(z - q * 4.5) - 2.6) + (vn(x, z) - 0.5) * 0.6)));
    }
    for (const b of boxes) if (b.pad) each(b.minX - 0.3, b.maxX + 0.3, b.minZ - 0.3, b.maxZ + 0.3, (x, z, q) => up(1, q, 1 - sst(-0.05, 0.25, Math.max(Math.abs(x - b.cx) - b.sx / 2, Math.abs(z - b.cz) - b.sz / 2) + (vn(x * 1.3, z * 1.3) - 0.5) * 0.3)));
    for (const b of Shared.buildings) { const w = b.w / 2 + 1.6, d = b.d / 2 + 1.6; each(b.cx - w - 1, b.cx + w + 1, b.cz - d - 1, b.cz + d + 1, (x, z, q) => { const e = Math.max(Math.abs(x - b.cx) - w, Math.abs(z - b.cz) - d) + (vn(x * 0.9, z * 0.9) - 0.5) * 0.7; up(1, q, 1 - sst(-0.12, 0.05, e)); }); }
  } else for (const s of [1, -1]) for (const l of [[-40, 32, -18, 48], [-18, 53, -18, 38], [-18, 38, -4, 20], [-40, 32, -56, 44], [-29, 27, -20, 14], [-51, 27, -64, 0], [-64, 0, -64, -24], [-64, -24, -34, -43], [-18, 53, 12, 70], [12, 70, 24, 57], [32, 43, 24, 26], [24, 26, 18, 14], [-18, 66, -14, 76], [40, 57, 56, 60], [-64, 0, -76, -8]]) seg(l[0] * s, l[1] * s, l[2] * s, l[3] * s, 1.7, 0.95);
  for (let i = 0; i < n * n; i++) for (let c = 0; c < 4; c++) a[i * 4 + c] = clamp(F[c][i] * 255, 0, 255);
  const t = new THREE.DataTexture(a, n, n, THREE.RGBAFormat); t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true; return { t, a, n, H, sc };
}
const at = (g, x, z, c) => { const i = Math.floor((x + g.H) * g.sc), j = Math.floor((z + g.H) * g.sc); return i < 0 || j < 0 || i >= g.n || j >= g.n ? 0 : g.a[(j * g.n + i) * 4 + c] / 255; };
function depotGround(g) {
  const uni = { tM: { value: g.t }, g0: { value: T.grass.c }, n0: { value: T.grass.n }, g1: { value: T.ground.c }, n1: { value: T.ground.n }, g2: { value: T.dirt.c }, n2: { value: T.dirt.n }, g3: { value: T.gravel.c }, g4: { value: T.floor.c } };
  return patch(new THREE.MeshStandardMaterial({ roughness: 1 }), 'depotG', { uni, decl: 'uniform sampler2D tM, g0, n0, g1, n1, g2, n2, g3, g4; vec3 gNm; float gWet;',
    color: `{ vec2 P = vW.xz, uv = (P + ${g.H.toFixed(1)}) / ${(2 * g.H).toFixed(1)}; vec4 s = max(abs(P.x), abs(P.y)) < ${(g.H - 0.5).toFixed(1)} ? texture2D(tM, uv) : vec4(0.0);
      float a = vn(P * 0.16) * 0.55 + vn(P * 0.63 + 9.0) * 0.3 + vn(P * 2.3) * 0.15, b = vn(P * 0.045 + 7.0), c = vn(P * 0.021 + 31.0);
      vec3 gr = texture2D(g0, P * 0.42).rgb, gm = texture2D(g0, P.yx * 0.071 + 0.37).rgb; gr *= mix(vec3(1.0), gm / max(0.04, dot(gm, vec3(0.333))) * 0.9, 0.35); gr = mix(vec3(dot(gr, vec3(0.333))), gr, 0.5) * vec3(0.46, 0.56, 0.24);
      vec3 fg = texture2D(g1, P * 0.31).rgb; fg = mix(vec3(dot(fg, vec3(0.333))), fg, 0.72) * vec3(0.41, 0.45, 0.28);
      vec3 d = texture2D(g2, P * 0.36).rgb * mix(vec3(1.0), texture2D(g2, P.yx * 0.083).rgb * 4.2, 0.35) * vec3(1.15, 1.08, 0.98), v = texture2D(g3, P * 0.3).rgb * vec3(0.72, 0.68, 0.62), f = texture2D(g4, P * 0.33).rgb * vec3(1.25, 1.22, 1.15);
      float bare = smoothstep(0.35, 0.75, s.a + (a - 0.5) * 0.7), ow = smoothstep(0.35, 0.62, b + (a - 0.5) * 0.6), pa = smoothstep(0.25, 0.6, s.r + (a - 0.5) * 0.45), co = s.g;
      vec3 col = mix(gr, fg, ow); vec3 nm = mix(texture2D(n0, P * 0.42).rgb, texture2D(n1, P * 0.31).rgb, ow); col = mix(col, mix(fg * 0.8, d, 0.55), bare); 
      float tr = smoothstep(0.25, 0.75, vn(P * 0.34 + 3.0)); vec3 dv = mix(d, v, tr * 0.75); col = mix(col, dv, pa); nm = mix(nm, texture2D(n2, P * 0.36).rgb, max(pa, bare * 0.6)); col *= mix(vec3(0.82, 0.86, 0.8), vec3(1.12, 1.07, 1.0), c * 0.6 + b * 0.4);
      f *= 0.72 + 0.5 * vn(P * 0.5); f = mix(f, dv * 0.9, 0.7 * smoothstep(0.62, 0.8, a + 0.12 * vn(P * 5.0))); float jo = min(abs(fract(P.x / 3.0) - 0.5), abs(fract(P.y / 3.0) - 0.5)); f *= mix(0.55, 1.0, smoothstep(0.0, 0.008, 0.5 - max(abs(fract(P.x / 3.0) - 0.5), abs(fract(P.y / 3.0) - 0.5)))); col = mix(col, f, co); nm = mix(nm, vec3(0.5, 0.5, 1.0), co * 0.85);
      gWet = smoothstep(0.66, 0.72, vn(P * 0.27 + 17.0) + (a - 0.5) * 0.25) * pa * (1.0 - co); float damp = smoothstep(0.52, 0.7, vn(P * 0.27 + 17.0) + (a - 0.5) * 0.25) * pa * (1.0 - co); col *= 1.0 - 0.45 * damp; col = mix(col, vec3(0.035, 0.03, 0.022), gWet * 0.85);
      float hi = smoothstep(26.0, 60.0, vW.y); float out1 = smoothstep(${(g.H - 4).toFixed(1)}, ${(g.H + 24).toFixed(1)}, max(abs(P.x), abs(P.y))); col *= mix(1.0, 0.62, out1); col = mix(col, vec3(0.16, 0.155, 0.14) * (0.6 + 0.8 * a), hi * 0.6); col *= 1.0 - s.b * 0.62; gNm = nm * 2.0 - 1.0; diffuseColor.rgb = col; }`,
    rough: 'roughnessFactor = mix(0.97, 0.04, gWet);', nor: '{ vec3 w = normalize(gN + vec3(gNm.x, 0.0, -gNm.y) * 0.85 * (1.0 - gWet)); normal = normalize((viewMatrix * vec4(w, 0.0)).xyz); }' });
}
function snowGround(g) {
  const uni = { tM: { value: g.t }, tSn: { value: T.snow.c }, tSnN: { value: T.snow.n }, g1: { value: T.snowtrod.c }, n1: { value: T.snowtrod.n }, g2: { value: T.rock.c }, n2: { value: T.rock.n } };
  return patch(new THREE.MeshStandardMaterial({ roughness: 0.9 }), 'snowG', { uni, decl: 'uniform sampler2D tM, tSn, tSnN, g1, n1, g2, n2; vec3 gNm;\n' + SNOWF,
    color: `{ vec2 P = vW.xz, uv = (P + ${g.H.toFixed(1)}) / ${(2 * g.H).toFixed(1)}; vec4 s = max(abs(P.x), abs(P.y)) < ${(g.H - 0.5).toFixed(1)} ? texture2D(tM, uv) : vec4(0.0);
      float a = vn(P * 0.4) * 0.6 + vn(P * 2.1) * 0.4;
      vec3 c = snowTex(tSn, P); c = snowCol(c); vec3 nm = texture2D(tSnN, P * 0.42).rgb;
      float tr = smoothstep(0.3, 0.75, s.r + (a - 0.5) * 0.5) * 0.85 + smoothstep(0.45, 0.9, s.a + (a - 0.5) * 0.8) * 0.35; vec3 t = texture2D(g1, P * 0.45).rgb; t = mix(t * vec3(1.05, 1.1, 1.16), c, 0.45); c = mix(c, t, clamp(tr, 0.0, 1.0)); nm = mix(nm, texture2D(n1, P * 0.45).rgb, tr * 0.8);
      float wind = sin(dot(P, vec2(1.9, 0.9)) + 3.0 * vn(P * 0.35)); nm.xy += (vec2(wind * 0.06, 0.0) + (vec2(vn(P * 0.9), vn(P * 0.9 + 50.0)) - 0.5) * 0.3) * (1.0 - tr);
      c *= 1.0 - s.b * vec3(0.42, 0.36, 0.28); gNm = nm * 2.0 - 1.0; diffuseColor.rgb = c; }`,
    nor: ROCKN + 'float sa = vn(vW.xz * 0.4) * 0.6 + vn(vW.xz * 2.1) * 0.4, sf = smoothstep(105.0, 150.0, max(abs(vW.x), abs(vW.z))), rs = max(smoothstep(0.80, 0.62, gN.y + (sa - 0.5) * 0.25), sf * smoothstep(0.90, 0.72, gN.y + (sa - 0.5) * 0.35)); diffuseColor.rgb = mix(diffuseColor.rgb, rockC, rs); { vec3 w = normalize(gN + vec3(gNm.x, 0.0, -gNm.y) * 0.75); normal = normalize((viewMatrix * vec4(w, 0.0)).xyz); }' });
}
function makeLake(group) {
  const m = patch(new THREE.MeshStandardMaterial({ roughness: 0.1, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, envMapIntensity: 1.1 }), 'lake', { uni: { tSn: { value: T.snow.c } },
    decl: 'uniform sampler2D tSn; float gS;' + SNOWF + ` vec2 hh2(vec2 p){ return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453); }
      float crack(vec2 p, float w){ vec2 g = floor(p), f = fract(p), mr, mg; float md = 8.0; for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) { vec2 o = vec2(float(i), float(j)), r = o + hh2(g + o) - f; float d = dot(r, r); if (d < md) { md = d; mr = r; mg = o; } } md = 8.0; for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) { vec2 o = mg + vec2(float(i), float(j)), r = o + hh2(g + o) - f; if (dot(mr - r, mr - r) > 0.00001) md = min(md, dot(0.5 * (mr + r), normalize(r - mr))); } return 1.0 - smoothstep(0.0, w + fwidth(p.x) * 0.8, md); }`,
    color: `{ vec2 P = vW.xz, q = P + vec2(vn(P * 0.8), vn(P * 0.8 + 40.0)) * 0.9; float a = vn(P * 0.13) * 0.6 + vn(P * 0.55 + 5.0) * 0.4, b = vn(P * 1.7) * 0.7 + vn(P * 6.0) * 0.3, e = length(P / vec2(25.5, 18.0)) + (vn(P * 0.5) - 0.5) * 0.16;
      vec3 c = mix(vec3(0.014, 0.055, 0.085), vec3(0.075, 0.18, 0.24), smoothstep(0.25, 0.8, a)); c = mix(c, vec3(0.25, 0.36, 0.42), 0.3 * smoothstep(0.5, 0.9, b)); gS = smoothstep(0.56, 0.74, vn(P * vec2(0.16, 0.3) + 21.0) * 0.75 + b * 0.25 + smoothstep(0.72, 0.98, e) * 0.5); if (gS < 0.97 && e < 1.0) { float cr = crack(q * 0.13, 0.0035) * (0.35 + 0.65 * vn(P * 0.4 + 9.0)) + 0.5 * crack(q * 0.41 + 7.0, 0.005) * smoothstep(0.4, 0.62, a) + 0.25 * crack(q * 1.5, 0.012) * smoothstep(0.6, 0.78, vn(P * 0.22 + 60.0)); c = mix(c, vec3(0.62, 0.76, 0.83), clamp(cr, 0.0, 1.0) * 0.6); }
      vec3 s = snowCol(snowTex(tSn, P)); c = mix(c, s, gS * 0.94); diffuseColor.rgb = c; diffuseColor.a = 1.0 - smoothstep(0.9, 1.0, e); }`, rough: 'roughnessFactor = mix(0.1 + 0.25 * vn(vW.xz * 0.7), 0.9, gS);' });
  const me = new THREE.Mesh(new THREE.PlaneGeometry(58, 42), m); me.rotation.x = -Math.PI / 2; me.position.y = 0.025; me.receiveShadow = true; me.renderOrder = 1; group.add(me);
}

/* ================= PROPS ================= */
const parts = {};
function partsOf(k) {                                                  // the meshes of a glb, moved so that the whole thing fills the box -0.5..0.5 / 0..1 / -0.5..0.5; `long` = its long side is x
  if (parts[k]) return parts[k]; const sc = G[k].scene, l = [], bb = new THREE.Box3(); sc.updateMatrixWorld(true);
  sc.traverse(n => { if (!n.isMesh) return; const g = n.geometry.clone(); for (const a of Object.keys(g.attributes)) { const q = g.attributes[a]; if (q.isInterleavedBufferAttribute || !(q.array instanceof Float32Array)) { const f = new Float32Array(q.count * q.itemSize); for (let i = 0; i < q.count; i++) for (let j = 0; j < q.itemSize; j++) f[i * q.itemSize + j] = q.getComponent(i, j); g.setAttribute(a, new THREE.BufferAttribute(f, q.itemSize)); } } g.applyMatrix4(n.matrixWorld); g.computeBoundingBox(); bb.union(g.boundingBox); l.push([g, n.material]); });
  const s = bb.getSize(new THREE.Vector3()), c = bb.getCenter(new THREE.Vector3()); for (const [g] of l) { g.translate(-c.x, -bb.min.y, -c.z); g.scale(1 / s.x, 1 / s.y, 1 / s.z); g.computeBoundingSphere(); } return (parts[k] = { l, long: s.x >= s.z, s });
}
const mats = {};
function modelMat(k, m, tint, snow, id) { const key = k + id + m.uuid; if (mats[key]) return mats[key]; const c = m.clone(); if (tint) c.color.copy(tint); c.envMapIntensity = 1; if (k === 'drum') { c.metalness = 0.2; rusty(c, 1); } if (/^rock/.test(k)) grey(c, 0.85); if (snow) snowy(c, snow); return (mats[key] = c); }
function fit(k, b, o = {}) {                                           // the model stretched to the size of the collision box b
  const p = partsOf(k), g = new THREE.Group(), h = b.top - b.minY, along = b.sx >= b.sz, turn = o.free ? false : p.long !== along, w = o.w || 1; for (const [geo, m] of p.l) { const me = new THREE.Mesh(geo, modelMat(k, m, o.tint, o.snow, o.id || '')); me.castShadow = me.receiveShadow = true; g.add(me); }
  if (turn) { g.rotation.y = Math.PI / 2; g.scale.set(b.sz * w, h * (o.h || 1), b.sx * w); } else g.scale.set(b.sx * w, h * (o.h || 1), b.sz * w); if (o.flip) g.rotation.y += Math.PI; const r = new THREE.Group(); r.add(g); return r;
}
function pose(p, o) { const g = new THREE.Group(), r = new THREE.Group(); for (const [geo, m] of partsOf(p.k).l) { const me = new THREE.Mesh(geo, modelMat(p.k, m, o.tint, o.snow, o.id)); me.castShadow = me.receiveShadow = true; g.add(me); } g.scale.set(p.x, p.h, p.z); g.rotation.y = p.a; r.add(g); return r; }      // a rock or a car the way shared.js says it stands (bullets hit the same shape)
const TARP = [rgb(1.0, 1.0, 1.0), rgb(1.5, 1.35, 1.0), rgb(0.8, 1.15, 0.8)], DRUM = [rgb(2.6, 0.5, 0.3), rgb(1, 1, 1), rgb(0.9, 1.5, 0.5), rgb(3.0, 1.9, 0.4)];
let crateG = null;
function crateGeo() {                                                  // a plank box: boards, corner posts, battens and a diagonal on every side (1 x 1 x 1, standing on 0)
  if (crateG) return crateG; const a = new K.Acc(), s = 1.4, bx = (x0, y0, z0, x1, y1, z1, t, u = 1) => a.box(x0, y0, z0, x1, y1, z1, s * u, (nx, ny, nz, x, y) => 0.75 + 0.25 * y, [t, t * 0.97, t * 0.93]);
  for (let i = 0; i < 6; i++) { const y0 = 0.05 + i * 0.151, t = 0.72 + h2(i, 4) * 0.3; bx(-0.47, y0, -0.47, 0.47, y0 + 0.145, 0.47, t); } for (const x of [-1, 1]) for (const z of [-1, 1]) bx(x * 0.455 - 0.045, 0, z * 0.455 - 0.045, x * 0.455 + 0.045, 1, z * 0.455 + 0.045, 0.95);
  for (const y of [0, 0.9]) { for (const z of [-1, 1]) bx(-0.41, y, z * 0.48 - 0.02, 0.41, y + 0.1, z * 0.48 + 0.02, 0.9); for (const x of [-1, 1]) bx(x * 0.48 - 0.02, y, -0.41, x * 0.48 + 0.02, y + 0.1, 0.41, 0.86); }
  for (const x of [-1, 1]) bx(x * 0.36 - 0.05, 0.955, -0.45, x * 0.36 + 0.05, 0.995, 0.45, 0.95); for (let i = 0; i < 6; i++) bx(-0.45, 0.93, -0.45 + i * 0.151, 0.45, 0.968, -0.45 + i * 0.151 + 0.145, 0.78 + h2(i, 9) * 0.3);
  const w = 0.045, dg = (P, Q, n) => { const d = [Q[0] - P[0], Q[1] - P[1], Q[2] - P[2]], l = Math.hypot(...d), e = [d[1] * n[2] - d[2] * n[1], d[2] * n[0] - d[0] * n[2], d[0] * n[1] - d[1] * n[0]].map(q => q / l * w), f = (p, k) => p.map((q, i) => q + e[i] * k); a.face([f(P, 1), f(P, -1), f(Q, -1), f(Q, 1)], [[0, 0], [0, 0.07], [0.7, 0.07], [0.7, 0]], [1, 1, 1, 1], [0.85, 0.82, 0.78]); };
  for (const q of [1, -1]) { dg([-0.41 * q, 0.1, 0.492 * q], [0.41 * q, 0.9, 0.492 * q], [0, 0, q]); dg([0.492 * q, 0.1, 0.41 * q], [0.492 * q, 0.9, -0.41 * q], [q, 0, 0]); } return (crateG = a.geo());
}
const contM = [], drumG = {};
/* the paint is in the corners (vertex colours), not in the material: so containers and drums of all colours share a material and join() makes one mesh of them */
const dye = (g, c) => { let a = g.attributes.color; if (!a) g.setAttribute('color', a = new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 3).fill(1), 3)); for (let i = 0; i < a.count; i++) a.setXYZ(i, a.getX(i) * c.r, a.getY(i) * c.g, a.getZ(i) * c.b); return g; };
function contMats() { const snow = V.theme.snow, id = snow ? 1 : 0; if (!contM[id]) { const sm = pm('cont', 1, { color: rgb(2.6, 2.6, 2.6), roughness: 0.75, metalness: 0.15, vertexColors: true }), fr = new THREE.MeshStandardMaterial({ color: rgb(0.42, 0.42, 0.42), roughness: 0.6, metalness: 0.2, vertexColors: true }); rusty(sm, 1); rusty(fr, 1.4); contM[id] = [snow ? snowy(sm, 0.8) : sm, snow ? snowy(fr, 0.8) : fr]; } return contM[id]; }
/* a container you can go into (b = its roof, b.open: see buildDepot in shared.js): thin corrugated sides, a plank floor, and the doors folded back against the sides */
function openContainer(b, c) {
  const { ax, len, ends } = b.open, h = b.top, x = len / 2, z = 1.3, s = new K.Acc(), f = new K.Acc(), w = new K.Acc(), g = new THREE.Group(), one = (a, x0, y0, z0, x1, y1, z1, t = 1, u = 2.2) => a.box(x0, y0, z0, x1, y1, z1, u, null, [t, t, t]);
  for (const Z of [-1, 1]) one(s, -x + 0.06, 0.1, Z > 0 ? z - 0.08 : -z + 0.02, x - 0.06, h - 0.06, Z > 0 ? z - 0.02 : -z + 0.08); one(s, -x + 0.02, h - 0.09, -z + 0.03, x - 0.02, h - 0.02, z - 0.03); one(w, -x + 0.05, 0, -z + 0.06, x - 0.05, 0.035, z - 0.06, 0.8, 1.4);
  [-1, 1].forEach((X, i) => { const o = ends[i]; for (const Z of [-1, 1]) { one(f, X > 0 ? x - 0.12 : -x, 0, Z > 0 ? z - 0.1 : -z, X > 0 ? x : -x + 0.12, h, Z > 0 ? z : -z + 0.1); if (o) { const l = 1.2, a = X > 0 ? x - l : -x, y = Z * (z + 0.045); one(s, a, 0.14, y - 0.025, a + l, h - 0.12, y + 0.025, 0.9); for (const q of [0.3, 0.75]) f.tube([[a + l * q, 0.16, Z * (z + 0.085), 0.018], [a + l * q, h - 0.14, Z * (z + 0.085), 0.018]], 6, 1, [2.2, 2.2, 2.2]); } }
    one(f, X > 0 ? x - 0.1 : -x, h - 0.14, -z, X > 0 ? x : -x + 0.1, h, z); if (!o) one(s, X > 0 ? x - 0.08 : -x + 0.02, 0.1, -z + 0.08, X > 0 ? x - 0.02 : -x + 0.08, h - 0.1, z - 0.08); });
  for (const Z of [-1, 1]) { one(f, -x, h - 0.1, Z > 0 ? z - 0.07 : -z, x, h, Z > 0 ? z : -z + 0.07); one(f, -x, 0, Z > 0 ? z - 0.07 : -z, x, 0.12, Z > 0 ? z : -z + 0.07); }
  M.wood.vertexColors = true; const M2 = contMats(); for (const [a, m] of [[s, M2[0]], [f, M2[1]], [w, M.wood]]) { const me = new THREE.Mesh(m === M.wood ? a.geo() : dye(a.geo(), PAINT[c]), m); me.castShadow = me.receiveShadow = true; g.add(me); } if (!ax) g.rotation.y = -Math.PI / 2; return g;
}
function planks(b) {                                                   // boards side by side, a little uneven, on two bearers
  const a = new K.Acc(), ax = b.sx > b.sz, L = Math.max(b.sx, b.sz), W = Math.min(b.sx, b.sz), h = b.top - b.minY, n = Math.round(W / 0.24), P = (u0, y0, v0, u1, y1, v1, t) => ax ? a.box(u0, y0, v0, u1, y1, v1, 1.4, null, [t, t, t]) : a.box(v0, y0, u0, v1, y1, u1, 1.4, null, [t, t, t]);
  for (let i = 0; i < n; i++) { const v = -W / 2 + i * W / n, t = 0.75 + h2(i, b.cx) * 0.35; P(-L / 2 + h2(b.cz, i) * 0.12, h - 0.055, v + 0.006, L / 2 - h2(i, 5) * 0.12, h - h2(i, 3) * 0.008, v + W / n - 0.006, t); } for (const v of [-W * 0.3, W * 0.3]) P(-L / 2 + 0.05, -0.04, v - 0.05, L / 2 - 0.05, h - 0.055, v + 0.05, 0.7);
  M.wood.vertexColors = true; const me = new THREE.Mesh(a.geo(), M.wood); me.castShadow = me.receiveShadow = true; return me;
}
function container(b, c) {                                             // corrugated sides between steel posts and rails, castings in the corners, two doors with locking bars at one end
  const h = b.top - b.minY, L = Math.max(b.sx, b.sz), W = Math.min(b.sx, b.sz), g = new THREE.Group(), M2 = contMats();
  const s = new K.Acc(), f = new K.Acc(), x = L / 2, z = W / 2, i = 0.05, one = (a, x0, y0, z0, x1, y1, z1, t = 1) => a.box(x0, y0, z0, x1, y1, z1, 2.2, null, [t, t, t]);
  one(s, -x + i, 0.12, -z + i, x - 0.1, h - 0.06, z - i); for (const X of [-1, 1]) for (const Z of [-1, 1]) { one(f, X > 0 ? x - 0.16 : -x, 0, Z > 0 ? z - 0.12 : -z, X > 0 ? x : -x + 0.16, h, Z > 0 ? z : -z + 0.12); for (const y of [0, h - 0.13]) one(f, X > 0 ? x - 0.19 : -x - 0.008, y - (y ? 0 : 0.0), Z > 0 ? z - 0.17 : -z - 0.008, X > 0 ? x + 0.008 : -x + 0.19, y + 0.13, Z > 0 ? z + 0.008 : -z + 0.17, 0.7); }
  for (const Z of [-1, 1]) { one(f, -x, 0, Z > 0 ? z - 0.09 : -z, x, 0.16, Z > 0 ? z : -z + 0.09); one(f, -x, h - 0.1, Z > 0 ? z - 0.07 : -z, x, h, Z > 0 ? z : -z + 0.07); } for (const X of [-1, 1]) for (const y of [0, h - 0.12]) one(f, X > 0 ? x - 0.1 : -x, y, -z, X > 0 ? x : -x + 0.1, y + (y ? 0.12 : 0.16), z);
  for (const Z of [-1, 1]) { one(f, x - 0.1, 0.18, Z > 0 ? 0.012 : -z + 0.13, x - 0.045, h - 0.14, Z > 0 ? z - 0.13 : -0.012, 1.5); for (const q of [0.3, 0.72]) { const zz = Z * z * q; f.tube([[x - 0.025, 0.1, zz, 0.019], [x - 0.025, h - 0.08, zz, 0.019]], 6, 1, [2.2, 2.2, 2.2]); one(f, x - 0.045, 1.0, zz - 0.02, x - 0.005, 1.05, zz + 0.26 * Z, 2.2); for (const y of [0.4, 1.25, h - 0.45]) one(f, x - 0.045, y, zz - 0.045, x - 0.006, y + 0.06, zz + 0.045, 0.8); } }
  for (const [a, m] of [[s, M2[0]], [f, M2[1]]]) { const me = new THREE.Mesh(dye(a.geo(), PAINT[c]), m); me.castShadow = me.receiveShadow = true; g.add(me); } if (b.sz > b.sx) g.rotation.y = h2(b.cx, b.cz) < 0.5 ? Math.PI / 2 : -Math.PI / 2; else if (h2(b.cx, b.cz) < 0.5) g.rotation.y = Math.PI; return g;
}
/* a drift: snow blown over a box (cx, cz, sx, sz): highest inside, running out softly over `reach` metres; it follows the ground */
function drift(a, cx, cz, sx, sz, h, reach, base, st = 0.22, lump = 0.25) {
  const nx = Math.max(4, Math.min(60, Math.ceil((sx + 2 * reach) / st))), nz = Math.max(4, Math.min(60, Math.ceil((sz + 2 * reach) / st))), id = [], P = [], H = Shared.heightAt;
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) { const x = cx - sx / 2 - reach + (sx + 2 * reach) * i / nx, z = cz - sz / 2 - reach + (sz + 2 * reach) * j / nz, d = Math.hypot(Math.max(0, Math.abs(x - cx) - sx / 2), Math.max(0, Math.abs(z - cz) - sz / 2)), q = vn(x * 1.3, z * 1.3) * 0.65 + vn(x * 3.7, z * 3.7) * 0.35, gy = base === undefined ? H(x, z) : base, e = clamp(1 - d / reach * (0.8 + 0.5 * q), 0, 1); P.push([x, gy - 0.12 + (h + 0.12 - lump * h * (1 - q)) * e * e * (3 - 2 * e), z]); }
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) { const q = (x, z) => P[clamp(z, 0, nz) * (nx + 1) + clamp(x, 0, nx)], l = q(i - 1, j), r = q(i + 1, j), u = q(i, j - 1), d = q(i, j + 1), ax = r[0] - l[0], ay = r[1] - l[1], bz = d[2] - u[2], by = d[1] - u[1], n = [-ay * bz, ax * bz, -ax * by], m = Math.hypot(...n) || 1, p = q(i, j); id.push(a.v(...p, n[0] / m, n[1] / m, n[2] / m, 0, 0)); }
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const k = j * (nx + 1) + i; a.quad(id[k], id[k + nx + 1], id[k + nx + 2], id[k + 1]); }
}
let iceM = null;
function iceBlock(b) {                                                 // a sawn block of lake ice: uneven, clear blue in the middle, white with frost on top
  if (!iceM) iceM = patch(new THREE.MeshStandardMaterial({ color: rgb(0.1, 0.19, 0.24), roughness: 0.1, envMapIntensity: 1.3, emissive: rgb(0.006, 0.018, 0.024) }), 'ice', { nor: `{ float c = 0.8 * smoothstep(0.52, 0.8, vn(vec2(vW.x + vW.z, vW.y * 2.2) * 2.6) * 0.55 + vn(vec2(vW.x - vW.z, vW.y) * 11.0) * 0.45) + 0.6 * smoothstep(0.03, 0.0, abs(vn(vec2(vW.x + vW.z, vW.y + 3.0) * 1.9) - 0.5)), sn = smoothstep(0.55, 0.85, gN.y + (vn(vW.xz * 4.0) - 0.5) * 0.4); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.5, 0.63, 0.7), c * 0.5); diffuseColor.rgb = mix(diffuseColor.rgb, ${SNOWC}, sn); roughnessFactor = mix(roughnessFactor + c * 0.35, 0.9, sn); normal = normalize(normal + (vec3(vn(vW.xy * 5.0 + vW.z), vn(vW.yz * 5.0), vn(vW.zx * 5.0)) - 0.5) * 0.35); }` });
  const h = b.top - b.minY, g = new THREE.BoxGeometry(1, 1, 1, 6, 6, 6), p = g.attributes.position; for (let i = 0; i < p.count; i++) { let x = p.getX(i), y = p.getY(i), z = p.getZ(i); const e = [x, y, z].map(q => Math.abs(q) > 0.49 ? 1 : 0).reduce((q, w) => q + w), k = e > 1 ? 0.955 - 0.03 * (e - 2) : 1, n = 1 - 0.09 * vn((x + b.cx) * 2.3 + y * 3.1, (z + b.cz) * 2.3 - y * 1.7); p.setXYZ(i, x * k * n * b.sx, (y * (e > 1 ? 0.97 : 1) + 0.5) * h - 0.02, z * k * n * b.sz); } g.computeVertexNormals();
  const me = new THREE.Mesh(g, iceM); me.castShadow = me.receiveShadow = true; return me;
}
/* called by V.mesh for every box: something better than a box, or null = the box with its (photographed) material */
function mesh(b) {
  if (!b.mat || !M[V.theme.id]) return null; const k = b.mat.replace(/\d+$/, ''), v = parseInt((b.mat.match(/\d+$/) || [0])[0], 10), snow = V.theme.snow, r = h2(b.cx, b.cz); let o = null, y = b.minY;
  if (k === 'cont') o = container(b, v);
  else if (k === 'cside') return new THREE.Group();                   // (drawn with the roof)
  else if (k === 'copen') { o = openContainer(b, v); y = 0; }
  else if (k === 'plank' && !snow) o = planks(b);
  else if (k === 'crate') { o = new THREE.Group(); const me = new THREE.Mesh(crateGeo(), snow ? M.woodS : M.wood); me.material.vertexColors = true; me.scale.set(b.sx, b.top - b.minY, b.sz); me.rotation.y = Math.floor(r * 4) * Math.PI / 2; me.castShadow = me.receiveShadow = true; o.add(me); }
  else if (k === 'car' && G.car) o = pose(Shared.modelPose(b), { tint: TARP[v % 3], id: 'c' + v % 3 + snow, snow: snow && 0.95 });
  else if (k === 'barrel' && G.drum) { o = fit('drum', b, { id: 'd' + snow, tint: rgb(1, 1, 1), snow: snow && 0.8, free: true }); o.rotation.y = r * 6; o.traverse(q => { if (!q.isMesh) return; const id = q.geometry.uuid + v % 4; q.material.vertexColors = true; q.geometry = drumG[id] || (drumG[id] = dye(q.geometry.clone(), DRUM[v % 4])); }); }
  else if (k === 'ac' && G.ac) o = fit('ac', b, { flip: r < 0.5 });
  else if (k === 'jersey' && G.barrierA) { o = new THREE.Group(); const L = Math.max(b.sx, b.sz), n = Math.round(L / 1.67), ax = b.sx >= b.sz; for (let i = 0; i < n; i++) { const c = -L / 2 + (i + 0.5) * L / n, q = fit(h2(b.cx + i, b.cz) < 0.3 ? 'barrierA' : 'barrierB', { sx: ax ? L / n - 0.02 : b.sz, sz: ax ? b.sz : L / n - 0.02, minY: 0, top: b.top - b.minY }, { flip: h2(b.cz, i) < 0.5, tint: rgb(0.5, 0.5, 0.49), id: 'j' }); if (ax) q.position.x = c; else { q.position.z = c; } q.rotation.y = (h2(i, b.cx) - 0.5) * 0.03; o.add(q); } }
  else if (k === 'rock' && G.rockA) { const p = Shared.modelPose(b); o = pose(p, { tint: rgb(0.85, 0.85, 0.85), id: 'r' + snow, snow: snow && 0.85 }); y = p.y; }
  else if (k === 'ice') o = iceBlock(b);
  else if (k === 'snowb') { const a = new K.Acc(), s = 0.3; drift(a, b.cx, b.cz, b.sx - s, b.sz - s, b.top - Shared.heightAt(b.cx, b.cz), 0.7, undefined, 0.15, 0.08); const g = a.geo(); g.translate(-b.cx, -b.minY, -b.cz); o = new THREE.Mesh(g, snowMat()); o.castShadow = o.receiveShadow = true; }
  else if (k === 'conc' && b.top >= 6 && b.minY < 0.1 && !snow) { const L = Math.max(b.sx, b.sz), g = new THREE.BoxGeometry(b.sx, 6, b.sz); V.scaleUV(g, b.sx, 6, b.sz, 3); o = new THREE.Group(); const me = new THREE.Mesh(g, M.wall); me.position.y = 3; me.castShadow = me.receiveShadow = true; o.add(me); wire(o, b, L); }
  if (!o) return null; const w = new THREE.Group(); w.add(o); w.position.set(b.cx, y, b.cz); return w;
}
function wire(g, b, L) {                                               // leaning posts and barbed wire on top of the yard wall
  const a = new K.Acc(), ax = b.sx > b.sz, s = ax ? Math.sign(-b.cz) : Math.sign(-b.cx), P = (t, y, o) => ax ? [t, y, o * s] : [o * s, y, t]; for (let t = -L / 2 + 1; t < L / 2; t += 3) a.tube([[...P(t, 5.9, 0), 0.03], [...P(t, 6.45, 0), 0.03], [...P(t, 6.95, 0.35), 0.025]], 5, 1, [1, 1, 1], true);
  for (const [y, o] of [[6.35, 0.01], [6.65, 0.15], [6.92, 0.33]]) for (let t = -L / 2 + 1; t < L / 2 - 3; t += 3) a.tube([[...P(t, y, o), 0.009], [...P(t + 1.5, y - 0.05, o), 0.009], [...P(t + 3, y, o), 0.009]], 3, 1, [1, 1, 1]); M.steel.vertexColors = true; const me = new THREE.Mesh(a.geo(), M.steel); me.castShadow = true; g.add(me);
}

/* ================= TREES ================= */
/* every bough is one bent card (3 x 3 points); lift = boughs below this height are left out (so nothing hides the fight at eye level); few = every 2nd bough, bigger (far away) */
const treeG = {};
function treeGeo(k, lift, few) {
  const id = k + lift + few; if (treeG[id]) return treeG[id]; const { c } = TREE[k], a = new K.Acc(), n = c.n, H = c.h, broad = k === 'broad', cy = broad ? H * 0.68 : 0;
  const copies = few ? [0, 1.4, 2.9] : broad ? [0, 1.3, 2.7, 4.1] : [0, 1.25, 2.55, 4.2]; copies.forEach((turn, ci) => c.cards.forEach((q0, i) => {
    const tc = Math.cos(turn), ts = Math.sin(turn), up = ci ? (ci % 2 ? 0.24 : -0.2) * (broad ? 0.6 : 1) : 0, q = q0.slice(); for (const o of [1, 4, 7]) { q[o] = q0[o] * tc - q0[o + 2] * ts; q[o + 2] = q0[o] * ts + q0[o + 2] * tc; } q[2] += up; if (!broad && ci && q[2] > H - 0.7) return;
    const [cell, x, y, z, ux, uy, uz, vx, vy, vz, a0, a1, b0, b1, ...h9] = q; if (y < lift || (few && i % 2)) return; const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, s = few ? 1.35 : broad ? 0.8 : 1, CX = cell % n, CY = cell / n | 0, id = [];
    for (let j = 0; j < 3; j++) for (let e = 0; e < 3; e++) { const A = mix(a0, a1, e / 2) * s, B = mix(b0, b1, j / 2) * s, h = h9[j * 3 + e], X = x + ux * A + vx * B + nx * h, Y = y + uy * A + vy * B + ny * h, Z = z + uz * A + vz * B + nz * h, r = Math.hypot(X, Z) || 1; let ox = X / r * 0.7 + nx * 0.4, oy = broad ? (Y - cy) / H * 2.2 + 0.4 : 0.6 + ny * 0.4, oz = Z / r * 0.7 + nz * 0.4; const l = Math.hypot(ox, oy, oz) || 1; ox /= l; oy /= l; oz /= l; const deep = broad ? sst(0, 1.5, Math.hypot(X, Y - cy, Z)) : sst(0.1, 1.9 * (1.12 - Y / H), r), sh = mix(0.42, 1.08, deep) * mix(0.75, 1.08, Y / H); id.push(a.v(X, Y, Z, ox, oy, oz, (CX + e / 2) / n, 1 - (CY + j / 2) / n, sh)); }
    for (const [p, r] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { const o = r * 3 + p; a.quad(id[o], id[o + 1], id[o + 4], id[o + 3]); }
  })); return (treeG[id] = a.geo());
}
const leafMs = {};
function leafMat(k, snow) {
  const id = k + snow; if (leafMs[id]) return leafMs[id]; const t = TREE[k].t, m = new THREE.MeshStandardMaterial({ map: t, alphaTest: k === 'broad' ? 0.5 : 0.36, alphaToCoverage: !touch, vertexColors: true, roughness: 0.8, side: THREE.DoubleSide, envMapIntensity: 0.75, color: k === 'broad' ? rgb(0.5, 0.62, 0.36) : snow ? rgb(0.27, 0.39, 0.3) : rgb(0.36, 0.5, 0.36) });
  K.clearView(K.frontNormals(K.sway(m, k === 'broad' ? 0.005 : 0.006, 0.004))); const px = TREE[k].c.n * 256;
  return (leafMs[id] = patch(m, 'leaf' + snow, { color: `{ vec2 px = vMapUv * ${px.toFixed(1)}; float ld = 0.5 * log2(max(max(dot(dFdx(px), dFdx(px)), dot(dFdy(px), dFdy(px))), 1.0)); diffuseColor.a *= 1.0 + ld * ${k === 'broad' ? '0.06' : '0.2'}; }` + (snow ? `{ vec3 g = normalize(cross(dFdx(vW), dFdy(vW))); if (dot(g, cameraPosition - vW) < 0.0) g = -g; float q = vn(vMapUv * ${(px / 9).toFixed(1)}) * 0.6 + vn(vMapUv * ${(px / 28).toFixed(1)}) * 0.4, sn = smoothstep(0.42, 0.6, q + g.y * 0.42 + 0.05); diffuseColor.rgb = mix(diffuseColor.rgb, ${SNOWC} * 0.95, sn * 0.95); }` : '') }));
}
let barkM = null;
const cutG = {};
function trunkParts(k, lift) { const id = k + lift, l = cutG[id] || (cutG[id] = partsRaw(k).map(([g0]) => { if (!lift || k === 'broad') return g0; const g = g0.clone(), p = g.attributes.position, ix = g.index.array, o = []; for (let i = 0; i < ix.length; i += 3) { let far = 0, y = 0; for (let j = 0; j < 3; j++) { far = Math.max(far, Math.hypot(p.getX(ix[i + j]), p.getZ(ix[i + j]))); y = Math.max(y, p.getY(ix[i + j])); } if (y > lift || far < 0.42) o.push(ix[i], ix[i + 1], ix[i + 2]); } g.setIndex(o); return g; })); return l.map(g => [g, barkM || (barkM = K.sway(pm('firbark', 1, { color: rgb(0.85, 0.85, 0.85) }), 0.012))]); }
const raw = {};
function partsRaw(k) { if (raw[k]) return raw[k]; const l = [], sc = G[k].scene; sc.updateMatrixWorld(true); sc.traverse(n => { if (!n.isMesh) return; const g = n.geometry.clone(); for (const a of Object.keys(g.attributes)) { const q = g.attributes[a], f = new Float32Array(q.count * q.itemSize); for (let i = 0; i < q.count; i++) for (let j = 0; j < q.itemSize; j++) f[i * q.itemSize + j] = q.getComponent(i, j); g.setAttribute(a, new THREE.BufferAttribute(f, q.itemSize)); } g.applyMatrix4(n.matrixWorld); l.push([g, n.material]); }); return (raw[k] = l); }
const KIND = ['firA', 'firB', 'broad'], SIZE = { firA: 0.98, firB: 0.98, broad: 1.75 }, LIFT = { firA: 1.9, firB: 1.9, broad: 0 };
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _c = new THREE.Color();
const coreG = {}, coreM = {};
function core(k) {                                                      // the dark inside of a fir, for the ones far away
  const snow = V.theme.snow; if (!coreG[k]) { const a = new K.Acc(), P = [], H = TREE[k].c.h; for (let i = 0; i <= 9; i++) { const y = mix(0.9, H * 0.84, i / 9); P.push([0, y, 0, mix(1.05, 0.04, i / 9)], [0, y + 0.4, 0, mix(0.6, 0.03, i / 9)]); } a.tube([[0, -0.6, 0, 0.13], [0, 0.88, 0, 0.12], ...P], 7, 1); coreG[k] = a.geo(); }
  return [coreG[k], coreM[snow] || (coreM[snow] = snow ? snowy(new THREE.MeshStandardMaterial({ color: rgb(0.022, 0.036, 0.025), roughness: 1, envMapIntensity: 0.6 }), 0.9) : new THREE.MeshStandardMaterial({ color: rgb(0.02, 0.036, 0.016), roughness: 1, envMapIntensity: 0.6 }))];
}
function plant(group, k, list, o = {}) {                               // list = [{ x, y, z, s, h }]
  if (!list.length) return; const snow = V.theme.snow, geo = treeGeo(k, o.lift || 0, !!o.few), P = [[geo, leafMat(k, snow)], ...(o.core ? [core(k)] : []), ...(o.trunk === false ? [] : trunkParts(k, o.lift || 0))];
  for (const [g, m] of P) { const me = new THREE.InstancedMesh(g, m, list.length); list.forEach((t, i) => { _e.set(0, h2(t.x, t.z) * TAU, 0); me.setMatrixAt(i, _m.compose(_p.set(t.x, t.y, t.z), _q.setFromEuler(_e), _s.set(t.s, t.s * t.h, t.s))); if (m.map === TREE[k].t) { const a = h2(t.z, t.x), b = h2(t.x + 9, t.z); me.setColorAt(i, _c.setRGB(mix(0.8, 1.2, a), mix(0.85, 1.12, b), mix(0.8, 1.1, a))); } }); me.castShadow = !!o.shadow; me.receiveShadow = true; me.frustumCulled = !!o.cull; if (o.cull) me.computeBoundingSphere(); group.add(me);
    if (o.shadow && m.map === TREE[k].t) me.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: m.map, alphaTest: 0.4, side: THREE.DoubleSide }); }
}
function trees(group) {
  const by = {}; for (const t of Shared.trees) { const p = Shared.treePose(t, V.theme.snow); (by[p.k] || (by[p.k] = [])).push(p); }
  for (const k in by) plant(group, k, by[k], { lift: LIFT[k], shadow: true, few: touch });
  /* the woods outside the walls: dense near the edge, running up the hills, with clearings */
  seed = 77; const H = Shared.HALF, F = V.theme.height, out = { firA: [], firB: [] }, want = (V.theme.snow ? 800 : 1300) * (touch ? 0.35 : 1); let n = 0, g = 0; while (n < want && g++ < want * 12) { const a = rnd(0, TAU), r = H + 12 + Math.pow(rnd(), 1.35) * 190, x = Math.cos(a) * r * 1.12, z = Math.sin(a) * r * 1.12, d = Math.max(Math.abs(x), Math.abs(z)); if (d < H + (V.theme.snow ? 17 : 7) || vn(x * 0.035 + 5, z * 0.035) < 0.27) continue; const y = F(x, z); if (y > 85) continue; const e = F(x + 2, z) - y, f = F(x, z + 2) - y; if (Math.hypot(e, f) > 2.6) continue; n++; out[rnd() < 0.6 ? 'firA' : 'firB'].push({ x, y: y - 0.4, z, s: rnd(1.2, 2.5), h: rnd(1.0, 1.35) }); }
  for (const k in out) { const nr = out[k].filter(t => Math.max(Math.abs(t.x), Math.abs(t.z)) < H + 45), fr = out[k].filter(t => !nr.includes(t)); for (let q = 0; q < 12; q++) { const in12 = t => Math.floor((Math.atan2(t.z, t.x) / TAU + 0.5) * 11.999) === q; plant(group, k, nr.filter(in12), { core: true, trunk: false, cull: true }); plant(group, k, fr.filter(in12), { few: true, core: true, trunk: false, cull: true }); } }          // in twelve slices, so the ones behind you are not drawn
}
function treeStatic(v, sc) { const k = KIND[V.theme.snow ? v % 2 : v % 3], g = new THREE.Group(); plant(g, k, [{ x: 0, y: 0, z: 0, s: sc * SIZE[k], h: 1 }], { shadow: true }); return g; }

/* ================= GRASS (depot): the same tuft for the same square metre every time, only around the camera ================= */
const st = { grass: null, map: null, sky: null };
function makeGrass(group, g) {
  if (touch) return; const [c, x] = K.canvas2(256, 128), CAP = 14000, R = 30; seed = 41; x.lineCap = 'round'; for (let i = 0; i < 110; i++) { const p = rnd(12, 244), l = rnd(0.35, 0.95) * 128, ln = rnd(-34, 34), v = mix(120, 250, i / 109) * rnd(0.88, 1); x.strokeStyle = `rgb(${v | 0},${v | 0},${v * 0.86 | 0})`; x.lineWidth = rnd(1.6, 3.2); x.beginPath(); x.moveTo(p, 130); x.quadraticCurveTo(p + ln * 0.15, 128 - l * 0.7, clamp(p + ln, 2, 254), 128 - l); x.stroke(); }
  const a = new K.Acc(); for (let i = 0; i < 3; i++) { const w = i * 1.047 + 0.2, X = Math.cos(w) * 0.34, Z = Math.sin(w) * 0.34, n = [Z * 0.5, 0.95, -X * 0.5], u = i % 2; a.quad(a.v(-X, -0.03, -Z, ...n, u, 0, 0.5), a.v(X, -0.03, Z, ...n, 1 - u, 0, 0.5), a.v(X, 0.3, Z, ...n, 1 - u, 1, 1.15), a.v(-X, 0.3, -Z, ...n, u, 1, 1.15)); }
  const m = K.calm(K.frontNormals(K.sway(new THREE.MeshStandardMaterial({ map: K.cutTex(c), alphaTest: 0.45, alphaToCoverage: true, color: rgb(0.13, 0.17, 0.055), roughness: 0.85, vertexColors: true, side: THREE.DoubleSide }), 0.5)), 4, 24), me = new THREE.InstancedMesh(a.geo(), m, CAP); me.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 3), 3); me.frustumCulled = false; me.receiveShadow = true; me.count = 0; group.add(me); st.grass = { me, R, CAP, x: 1e9, z: 1e9, g };
}
function fillGrass(cam) {
  const G = st.grass; if (!G) return; const cx = cam.position.x, cz = cam.position.z, me = G.me; if (cam.position.y > 40 || Island.low) { me.visible = false; G.x = 1e9; return; } me.visible = true; if (Math.hypot(cx - G.x, cz - G.z) < 3) return; G.x = cx; G.z = cz;
  const A = me.instanceMatrix.array, C = me.instanceColor.array, q = 0.46, L = Shared.HALF - 0.4; let n = 0; for (let j = Math.floor((cz - G.R) / q); j <= (cz + G.R) / q && n < G.CAP; j++) for (let i = Math.floor((cx - G.R) / q); i <= (cx + G.R) / q && n < G.CAP; i++) {
    const r = h2(i, j), x = (i + r) * q, z = (j + h2(j + 911, i)) * q, d = Math.hypot(x - cx, z - cz); if (d > G.R || Math.abs(x) > L || Math.abs(z) > L) continue; const pa = at(G.g, x, z, 0), co = at(G.g, x, z, 1), sh = at(G.g, x, z, 2); if (co > 0.2 || pa > 0.45 || sh > 0.62) continue; const b = vn(x * 0.09, z * 0.09), tall = sst(0.45, 0.75, b); if (h2(i + 77, j + 33) > (1 - pa * 1.8) * mix(0.62, 1, tall)) continue;
    const r3 = h2(i * 3 + 5, j * 7 + 1), s = (0.36 + r3 * 0.5 + tall * 0.6) * (1 - sst(G.R * 0.7, G.R, d) * 0.85), w = r * TAU, c = Math.cos(w) * s, e = Math.sin(w) * s, o = n * 16; A[o] = c; A[o + 1] = 0; A[o + 2] = -e; A[o + 3] = 0; A[o + 4] = 0; A[o + 5] = s; A[o + 6] = 0; A[o + 7] = 0; A[o + 8] = e; A[o + 9] = 0; A[o + 10] = c; A[o + 11] = 0; A[o + 12] = x; A[o + 13] = 0; A[o + 14] = z; A[o + 15] = 1; const t = vn(x * 0.2, z * 0.2); C[n * 3] = 0.85 + t * 0.7; C[n * 3 + 1] = 0.85 + r3 * 0.3; C[n * 3 + 2] = 0.8 + r * 0.3; n++;
  } me.count = n; me.instanceMatrix.needsUpdate = me.instanceColor.needsUpdate = true;
}

/* ================= SMALL THINGS ================= */
function scatter(group, id, g) {                                          // loose stones and stumps next to trees and walls (nothing you could hide behind)
  const l = { rockD: [], stump: [] }, free = (x, z, p) => !Shared.boxes.some(b => b.minY < 1 + Shared.heightAt(x, z) && x > b.minX - p && x < b.maxX + p && z > b.minZ - p && z < b.maxZ + p); seed = 31; const L = Shared.HALF * 1.9; for (let i = 0; i < (touch ? 40 : 170); i++) { const x = rnd(-0.5, 0.5) * L, z = rnd(-0.5, 0.5) * L; if (!free(x, z, 0.4) || at(g, x, z, 1) > 0.1 || (id === 'snow' && Math.hypot(x / 25, z / 18) < 1)) continue; const s = Math.pow(rnd(), 3) * 0.38 + 0.08; l.rockD.push([x, z, s * 1.6, s * 0.8, s * 1.2]); }
  for (const [k, q] of Object.entries(l)) { if (!q.length || !G[k]) continue; for (const [g, m] of partsOf(k).l) { const me = new THREE.InstancedMesh(g, modelMat(k, m, id === 'snow' ? rgb(0.8, 0.8, 0.8) : rgb(0.6, 0.6, 0.6), id === 'snow' && 0.75, 'sc' + id), q.length); q.forEach(([x, z, a, b, c], i) => { _e.set(0, rnd(0, TAU), 0); me.setMatrixAt(i, _m.compose(_p.set(x, Shared.heightAt(x, z) - b * 0.25, z), _q.setFromEuler(_e), _s.set(a, b, c))); }); me.castShadow = !touch; me.receiveShadow = true; me.frustumCulled = false; group.add(me); } }
}
function depotDecor(group) {                                           // plinths, door frames and gutters of the brick buildings
  const a = new K.Acc(), s = new K.Acc(), bx = (A, x0, y0, z0, x1, y1, z1, t = 1) => A.box(Math.min(x0, x1), y0, Math.min(z0, z1), Math.max(x0, x1), y1, Math.max(z0, z1), 2, null, [t, t, t]);
  for (const b of Shared.buildings) { if (b.kind === 'tall') continue; const t = b.t / 2, h = b.h; for (const [ax, line, sg, p, q, gaps] of [[1, b.cz - b.d / 2, -1, b.cx - b.w / 2, b.cx + b.w / 2, b.N], [1, b.cz + b.d / 2, 1, b.cx - b.w / 2, b.cx + b.w / 2, b.S], [0, b.cx - b.w / 2, -1, b.cz - b.d / 2, b.cz + b.d / 2, b.W], [0, b.cx + b.w / 2, 1, b.cz - b.d / 2, b.cz + b.d / 2, b.E]]) {
    const o = (A, u0, u1, y0, y1, d0, d1, k) => ax ? bx(A, u0, y0, line + sg * d0, u1, y1, line + sg * d1, k) : bx(A, line + sg * d0, y0, u0, line + sg * d1, y1, u1, k); let c = p - t - 0.05; for (const [g0, g1] of gaps.slice().sort((x, y) => x[0] - y[0])) { o(a, c, g0, -0.05, 0.42, t - 0.02, t + 0.06, 0.8); c = g1; for (const [e, f] of [[g0 - 0.16, g0 + 0.015], [g1 - 0.015, g1 + 0.16]]) o(a, e, f, 0, h - 0.02, -t - 0.045, t + 0.045, 0.95); o(a, g0 - 0.3, g1 + 0.3, h - 0.28, h, -t - 0.055, t + 0.055, 0.9); } o(a, c, q + t + 0.05, -0.05, 0.42, t - 0.02, t + 0.06, 0.8);
    o(s, p - t - 0.1, q + t + 0.1, h + 0.24, h + 0.36, t + 0.01, t + 0.14, 1.4); const e = p + 0.25; if (!gaps.some(g => e > g[0] - 0.4 && e < g[1] + 0.4)) o(s, e - 0.05, e + 0.05, 0.05, h + 0.3, t + 0.02, t + 0.12, 1.2); } }
  V.M.conc.vertexColors = false; const cm = M.trimC || (M.trimC = grime(pm('conc', 1, { color: rgb(1.15, 1.14, 1.1), vertexColors: true }), 0.7)); M.steel.vertexColors = true; for (const [A, m] of [[a, cm], [s, M.steel]]) { const me = new THREE.Mesh(A.geo(), m); me.castShadow = me.receiveShadow = true; group.add(me); }
}
function snowDecor(group) {                                            // drifts along the foot of the houses, rocks and cars; icicles under the eaves
  const a = new K.Acc(), ic = [], H = Shared.heightAt; seed = 19;
  for (const b of Shared.buildings) { const t = b.t / 2 + 0.05, tall = b.kind === 'tall', ops = tall ? b.ops.filter(o => o.y0 < 0.5) : []; for (const [ax, line, sg, p, q, gaps] of [[1, b.cz - b.d / 2, -1, b.cx - b.w / 2, b.cx + b.w / 2, b.N], [1, b.cz + b.d / 2, 1, b.cx - b.w / 2, b.cx + b.w / 2, b.S], [0, b.cx - b.w / 2, -1, b.cz - b.d / 2, b.cz + b.d / 2, b.W], [0, b.cx + b.w / 2, 1, b.cz - b.d / 2, b.cz + b.d / 2, b.E]]) {
    const g = tall ? ops.filter(o => o.alongX === !!ax && Math.abs((ax ? o.z : o.x) - line) < 0.2).map(o => { const c = ax ? o.x : o.z; return [c - o.w / 2, c + o.w / 2]; }) : gaps, cut = [...g].sort((x, y) => x[0] - y[0]); let c = p; for (const [g0, g1] of [...cut, [q, q]]) { const l = g0 - c - 1.0; if (l > 0.8 && Math.hypot(b.cx, b.cz) > 5) { const m = (c + g0) / 2, h = rnd(0.28, 0.6); ax ? drift(a, m, line + sg * t, l, 0.1, h, 0.75) : drift(a, line + sg * t, m, 0.1, l, h, 0.75); } c = g1; }
    const y = tall ? b.F * b.fh - 0.24 : b.h - 0.02, e = tall ? t + 0.06 : t - 0.1; for (let u = p; u < q; u += rnd(0.12, 0.6)) { const L = Math.pow(rnd(), 2) * 0.5 + 0.08; ic.push(ax ? [u, y, line + sg * e, L] : [line + sg * e, y, u, L]); } } }
  for (const b of Shared.boxes) if (/^(rock|car|cont|barrel|crate)/.test(b.mat || '') && b.minY - H(b.cx, b.cz) < 0.4 && !Shared.buildings.some(q => Math.abs(b.cx - q.cx) < q.w / 2 && Math.abs(b.cz - q.cz) < q.d / 2)) drift(a, b.cx + 0.1, b.cz, Math.max(0.2, b.sx - 0.35), Math.max(0.2, b.sz - 0.35), rnd(0.2, 0.36), 1.15, undefined, 0.24);
  const me = new THREE.Mesh(a.geo(), snowMat()); me.receiveShadow = true; group.add(me);
  const g = new THREE.ConeGeometry(0.035, 1, 5); g.translate(0, -0.5, 0); const im = new THREE.InstancedMesh(g, new THREE.MeshStandardMaterial({ color: rgb(0.55, 0.72, 0.8), roughness: 0.08, envMapIntensity: 1.4 }), ic.length); ic.forEach(([x, y, z, l], i) => im.setMatrixAt(i, _m.compose(_p.set(x, y, z), _q.identity(), _s.set(0.6 + l, l, 0.6 + l)))); im.frustumCulled = false; group.add(im);
}

/* ================= JOINING ================= */
/* every wall piece, crate and barrier is a mesh of its own, and each one costs a draw call (twice: picture and shadow). Those that never move and share a material
   are joined into one per 30 m square (not one per map: what is behind you must still be left out). Looks the same. */
const CELL = 30;
function join(group) {
  group.updateMatrixWorld(true); const by = new Map(), box = new THREE.Box3(), c = new THREE.Vector3();
  group.traverse(o => {
    if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || !o.visible || Array.isArray(o.material) || o.material.transparent || o.renderOrder || o.customDepthMaterial || !o.frustumCulled || o.matrixWorld.determinant() <= 0) return;
    const g = o.geometry; if (Object.keys(g.morphAttributes).length) return;
    if (!g.boundingBox) g.computeBoundingBox(); box.copy(g.boundingBox).applyMatrix4(o.matrixWorld).getCenter(c);
    const key = [o.material.uuid, +o.castShadow, +o.receiveShadow, g.index ? 1 : 0, Object.keys(g.attributes).sort().map(a => a + g.attributes[a].itemSize), Math.floor(c.x / CELL), Math.floor(c.z / CELL)].join('|');
    (by.get(key) || by.set(key, []).get(key)).push(o);
  });
  for (const list of by.values()) {
    if (list.length < 2) continue;
    const parts = list.map(o => { const g = o.geometry.clone(); for (const a of Object.keys(g.attributes)) { const q = g.attributes[a], f = new Float32Array(q.count * q.itemSize); for (let i = 0; i < q.count; i++) for (let j = 0; j < q.itemSize; j++) f[i * q.itemSize + j] = q.getComponent(i, j); g.setAttribute(a, new THREE.BufferAttribute(f, q.itemSize)); } return g.applyMatrix4(o.matrixWorld); });
    const all = THREE.mergeGeometries(parts); parts.forEach(g => g.dispose()); if (!all) continue;
    const me = new THREE.Mesh(all, list[0].material); me.castShadow = list[0].castShadow; me.receiveShadow = list[0].receiveShadow; group.add(me);
    for (const o of list) o.removeFromParent();
  }
}

/* ================= WORLD ================= */
function build(group, id) {
  materials(id); const snow = id === 'snow', boxes = Shared.boxes, g = st[id] = { map: groundMap(id) }, terr = V.makeTerrain(); terr.material = snow ? snowGround(g.map) : depotGround(g.map); group.add(terr);
  const logs = snow ? V.addLogs(group, boxes) : null; if (snow) { makeLake(group); V.addCliffs(group); }
  for (const b of boxes) if (b.visual && !(logs && logs.has(b)) && !(snow && b.mat === 'cliff')) group.add(V.mesh(b));
  trees(group); V.decorBuildings(group, Shared.buildings); scatter(group, id, g.map); if (snow) snowDecor(group); else { depotDecor(group); makeGrass(group, g.map); }
  join(group);
}
/* the sky picture of the current map (one dome, its picture is exchanged) */
function use(id, scene, bright = 1) {
  cur = id; if (!SKY[id]) return; uSun.value.copy(SKY[id].sun); K.uSun.value = uSun.value;
  if (!st.sky) { st.sky = new THREE.Mesh(new THREE.SphereGeometry(500, 48, 24), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false, uniforms: { tSky: { value: null }, sun: uSun, uFog: { value: new THREE.Color() }, uK: { value: 1 } }, vertexShader: 'varying vec3 d; void main(){ d = position; vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }',
    fragmentShader: `varying vec3 d; uniform vec3 sun, uFog; uniform float uK; ${K.SKYF} void main(){ vec3 n = normalize(d); vec3 c = skyAt(normalize(vec3(n.x, max(n.y, 0.02), n.z)), 0.0); c *= uK * (1.0 + 1.3 * smoothstep(0.6, 1.0, dot(c, vec3(0.333)))); c = mix(uFog, c, smoothstep(0.0, 0.22, n.y)); float s = max(dot(n, sun), 0.0); c += vec3(1.0, 0.92, 0.78) * (pow(s, 2600.0) * 40.0 + pow(s, 220.0) * 0.8 + pow(s, 14.0) * 0.08); gl_FragColor = vec4(c, 1.0);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}` })); st.sky.frustumCulled = false; st.sky.renderOrder = -1000; scene.add(st.sky); }
  st.sky.material.uniforms.tSky.value = SKY[id].t; st.sky.material.uniforms.uK.value = bright;
}
function update(t, dt, cam, fogColor) { K.uT.value = t; if (st.sky) { st.sky.position.copy(cam.position); st.sky.material.uniforms.uFog.value.copy(fogColor); } if (cur === 'depot') fillGrass(cam); }
return { init, load, build, use, update, mesh, materials, treeStatic, st, ready: id => !!done[id], sun: id => SKY[id] && SKY[id].sun, env: id => SKY[id] && SKY[id].env, get sky() { return st.sky; }, treeReady: () => !!M[V.theme.id] };
})();
