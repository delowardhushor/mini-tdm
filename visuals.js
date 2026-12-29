/* Procedural art for the map: sky, terrain, textures (with bump maps), grass, trees, props, building details.
   Everything is generated at load time, no image files needed. Exposes global `Visuals`. */
const Visuals = (function () {
'use strict';
const V = {};
let TS = 512, IS_TOUCH = false;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const mix = (a, b, t) => a + (b - a) * t;
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const lin = h => new THREE.Color(h).convertSRGBToLinear();
V.lin = lin;
V.SUN = new THREE.Vector3(62, 52, 34);

/* ---------- noise ---------- */
function noiseField(size, g) {
  const L = new Float32Array(g * g); for (let i = 0; i < L.length; i++) L[i] = Math.random();
  const out = new Float32Array(size * size), s = g / size;
  for (let y = 0; y < size; y++) {
    const fy = y * s, iy = fy | 0, ty = fy - iy, sy = ty * ty * (3 - 2 * ty), y0 = (iy % g) * g, y1 = ((iy + 1) % g) * g;
    for (let x = 0; x < size; x++) {
      const fx = x * s, ix = fx | 0, tx = fx - ix, sx = tx * tx * (3 - 2 * tx), x0 = ix % g, x1 = (ix + 1) % g;
      const a = L[y0 + x0], b = L[y0 + x1], c = L[y1 + x0], d = L[y1 + x1];
      out[y * size + x] = a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
    }
  }
  return out;
}
function fbm(size, base, oct, pers = 0.5) {
  const out = new Float32Array(size * size); let amp = 1, tot = 0;
  for (let o = 0; o < oct; o++) { const f = noiseField(size, base << o); for (let i = 0; i < out.length; i++) out[i] += f[i] * amp; tot += amp; amp *= pers; }
  for (let i = 0; i < out.length; i++) out[i] /= tot; return out;
}
function hash2(a, b) { const n = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return n - Math.floor(n); }
function vnoise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy), b = hash2(ix + 1, iy), c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}
function fbm2(x, y, o = 4) { let a = 1, s = 0, t = 0, f = 1; for (let i = 0; i < o; i++) { s += vnoise(x * f, y * f) * a; t += a; a *= 0.5; f *= 2; } return s / t; }

function canvasFrom(size, px, post) {
  const c = document.createElement('canvas'); c.width = c.height = size; const g = c.getContext('2d');
  if (px) { const img = g.createImageData(size, size); px(img.data, size); g.putImageData(img, 0, 0); }
  if (post) post(g, size);
  return c;
}
function tex(c, srgb = true) {
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = IS_TOUCH ? 2 : 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t;
}
const grayBump = (S, f) => tex(canvasFrom(S, (d, s) => { for (let i = 0; i < s * s; i++) { const v = f(i) * 255; d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v; d[i * 4 + 3] = 255; } }), false);

/* ---------- textures ---------- */
function grassTex() {
  const S = TS, f1 = fbm(S, 3, 5), f2 = fbm(S, 10, 3), f3 = fbm(S, 40, 2);
  const map = tex(canvasFrom(S, (d, s) => {
    for (let i = 0; i < s * s; i++) {
      const t = sstep(0.32, 0.72, f1[i]);
      let r = mix(62, 124, t), g = mix(86, 116, t), b = mix(34, 62, t);
      const k = 1 + (f2[i] - 0.5) * 0.6 + (f3[i] - 0.5) * 0.32, j = 1 + (Math.random() - 0.5) * 0.1;
      d[i * 4] = r * k * j; d[i * 4 + 1] = g * k * j; d[i * 4 + 2] = b * k * j; d[i * 4 + 3] = 255;
    }
  }, (g, s) => {
    for (let i = 0; i < s * s / 70; i++) {
      const x = Math.random() * s, y = Math.random() * s, l = 3 + Math.random() * 8, a = Math.random() * 6.283;
      g.strokeStyle = Math.random() < 0.5 ? 'rgba(18,32,10,.32)' : 'rgba(158,164,86,.28)'; g.lineWidth = 1;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
    }
  }));
  return { map, bump: grayBump(S, i => f2[i] * 0.5 + f3[i] * 0.5) };
}
function dirtTex() {
  const S = TS, f1 = fbm(S, 4, 5), f2 = fbm(S, 24, 3);
  const pebbles = [];
  const map = tex(canvasFrom(S, (d, s) => {
    for (let i = 0; i < s * s; i++) {
      const t = f1[i], k = 1 + (f2[i] - 0.5) * 0.28, j = 1 + (Math.random() - 0.5) * 0.08;
      d[i * 4] = mix(86, 126, t) * k * j; d[i * 4 + 1] = mix(70, 104, t) * k * j; d[i * 4 + 2] = mix(52, 78, t) * k * j; d[i * 4 + 3] = 255;
    }
  }, (g, s) => {
    for (let i = 0; i < s * s / 260; i++) {
      const x = Math.random() * s, y = Math.random() * s, r = 1 + Math.random() * 3, v = 80 + Math.random() * 90;
      g.fillStyle = `rgba(${v},${v * 0.92},${v * 0.8},.3)`; g.beginPath(); g.ellipse(x, y, r, r * 0.75, Math.random() * 3, 0, 6.283); g.fill();
    }
  }));
  return { map, bump: grayBump(S, i => f1[i] * 0.65 + f2[i] * 0.35) };
}
function concreteTex() {
  const S = TS, f1 = fbm(S, 3, 4), f2 = fbm(S, 12, 3);
  const map = tex(canvasFrom(S, (d, s) => {
    for (let i = 0; i < s * s; i++) {
      const v = mix(138, 170, f1[i]) * (1 + (f2[i] - 0.5) * 0.1) * (1 + (Math.random() - 0.5) * 0.03);
      d[i * 4] = v; d[i * 4 + 1] = v * 0.99; d[i * 4 + 2] = v * 0.95; d[i * 4 + 3] = 255;
    }
  }, (g, s) => {
    for (let i = 0; i < 90; i++) {                                    // vertical weather stains
      const x = Math.random() * s, l = 40 + Math.random() * 160, w = 2 + Math.random() * 7;
      const gr = g.createLinearGradient(0, 0, 0, l); gr.addColorStop(0, 'rgba(50,46,40,.16)'); gr.addColorStop(1, 'rgba(50,46,40,0)');
      g.save(); g.translate(x, Math.random() * s); g.fillStyle = gr; g.fillRect(0, 0, w, l); g.restore();
    }
    for (let i = 0; i < s * s / 2500; i++) { g.fillStyle = 'rgba(60,58,54,.22)'; g.fillRect(Math.random() * s, Math.random() * s, 1 + Math.random() * 2, 1 + Math.random() * 2); }
    g.strokeStyle = 'rgba(60,58,54,.55)'; g.lineWidth = 3; g.strokeRect(1, 1, s - 2, s - 2);
  }));
  return { map, bump: grayBump(S, i => f1[i] * 0.8 + f2[i] * 0.2) };
}
function brickTex() {
  const S = TS, rows = 16, bh = S / rows, bw = S / 8, f1 = fbm(S, 5, 4), f2 = fbm(S, 30, 2);
  const pal = [[150, 70, 50], [166, 86, 60], [134, 62, 46], [172, 102, 72], [120, 58, 44], [146, 78, 58]];
  const cells = [];
  for (let r = 0; r < rows; r++) { const off = (r % 2) * bw / 2; for (let c = -1; c < 9; c++) cells.push({ x: c * bw + off, y: r * bh, p: pal[(Math.random() * pal.length) | 0], l: 0.88 + Math.random() * 0.24 }); }
  const draw = (g, bump) => {
    g.fillStyle = bump ? '#303030' : '#b8b0a0'; g.fillRect(0, 0, S, S);
    for (const b of cells) {
      if (bump) g.fillStyle = `rgb(${190 + Math.random() * 50},${190 + Math.random() * 50},${190 + Math.random() * 50})`;
      else g.fillStyle = `rgb(${b.p[0] * b.l | 0},${b.p[1] * b.l | 0},${b.p[2] * b.l | 0})`;
      g.fillRect(b.x + 2, b.y + 2, bw - 4, bh - 4);
    }
  };
  const mapC = canvasFrom(S, null, g => {
    draw(g, false);
    const img = g.getImageData(0, 0, S, S), d = img.data;
    for (let i = 0; i < S * S; i++) { const k = (0.72 + f1[i] * 0.4) * (1 + (f2[i] - 0.5) * 0.25); d[i * 4] *= k; d[i * 4 + 1] *= k; d[i * 4 + 2] *= k; }
    g.putImageData(img, 0, 0);
  });
  const bumpC = canvasFrom(S, null, g => draw(g, true));
  return { map: tex(mapC), bump: tex(bumpC, false) };
}
function roofTex() {
  const S = TS, f1 = fbm(S, 4, 3), f2 = fbm(S, 8, 2), rib = S / 16;
  const map = tex(canvasFrom(S, (d, s) => {
    for (let y = 0; y < s; y++) {
      const ph = (y % rib) / rib, shade = 0.78 + 0.28 * Math.sin(ph * Math.PI);
      for (let x = 0; x < s; x++) {
        const i = y * s + x, rust = sstep(0.58, 0.8, f1[i]) * 0.8, v = 86 * shade * (1 + (f2[i] - 0.5) * 0.12);
        d[i * 4] = mix(v, 138, rust); d[i * 4 + 1] = mix(v * 1.04, 78, rust); d[i * 4 + 2] = mix(v * 1.1, 46, rust); d[i * 4 + 3] = 255;
      }
    }
  }));
  return { map, bump: tex(canvasFrom(S, (d, s) => { for (let y = 0; y < s; y++) { const v = (0.5 + 0.5 * Math.sin(((y % rib) / rib) * Math.PI)) * 255; for (let x = 0; x < s; x++) { const i = (y * s + x) * 4; d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255; } } }), false) };
}
function crateTex() {
  const S = TS, f1 = fbm(S, 6, 4), plank = S / 4;
  const mapC = canvasFrom(S, (d, s) => {
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const i = y * s + x, py = Math.floor(y / plank), grain = 0.5 + 0.5 * Math.sin(x * 0.18 + f1[i] * 9 + py * 3.1), k = (0.72 + f1[i] * 0.4) * (0.9 + grain * 0.2) * (0.94 + (py % 2) * 0.1);
      d[i * 4] = 176 * k; d[i * 4 + 1] = 124 * k; d[i * 4 + 2] = 70 * k; d[i * 4 + 3] = 255;
    }
  }, g => {
    g.fillStyle = 'rgba(40,24,10,.65)'; for (let p = 0; p < 4; p++) g.fillRect(0, p * plank, S, 3);
    g.strokeStyle = 'rgba(60,38,18,.9)'; g.lineWidth = 20; g.strokeRect(10, 10, S - 20, S - 20);
    g.lineWidth = 14; g.beginPath(); g.moveTo(14, 14); g.lineTo(S - 14, S - 14); g.moveTo(S - 14, 14); g.lineTo(14, S - 14); g.stroke();
    g.fillStyle = 'rgba(30,22,16,.9)'; for (const [x, y] of [[22, 22], [S - 22, 22], [22, S - 22], [S - 22, S - 22]]) { g.beginPath(); g.arc(x, y, 5, 0, 6.28); g.fill(); }
  });
  const bump = tex(canvasFrom(S, null, g => {
    g.fillStyle = '#9a9a9a'; g.fillRect(0, 0, S, S); g.fillStyle = '#222'; for (let p = 0; p < 4; p++) g.fillRect(0, p * plank, S, 4);
    g.fillStyle = '#d0d0d0'; g.strokeStyle = '#d0d0d0'; g.lineWidth = 20; g.strokeRect(10, 10, S - 20, S - 20);
    for (let i = 0; i < 400; i++) { g.fillStyle = `rgba(0,0,0,${Math.random() * 0.25})`; g.fillRect(Math.random() * S, Math.random() * S, 30 + Math.random() * 60, 1); }
  }), false);
  return { map: tex(mapC), bump };
}
function containerTex(hex, id) {
  const S = TS, f1 = fbm(S, 4, 5), f2 = fbm(S, 18, 3), c0 = new THREE.Color(hex), r0 = c0.r * 255, g0 = c0.g * 255, b0 = c0.b * 255, rib = S / 32;
  const map = tex(canvasFrom(S, (d, s) => {
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const i = y * s + x, ph = (x % rib) / rib, sh = 0.72 + 0.4 * Math.sin(ph * Math.PI);
      const wear = sstep(0.6, 0.85, f1[i]) * (0.15 + 0.45 * (y / s)), k = sh * (0.88 + f2[i] * 0.24);
      d[i * 4] = mix(r0 * k, 124, wear); d[i * 4 + 1] = mix(g0 * k, 66, wear); d[i * 4 + 2] = mix(b0 * k, 34, wear); d[i * 4 + 3] = 255;
    }
  }, (g, s) => {
    g.fillStyle = 'rgba(20,20,20,.5)'; g.fillRect(0, 0, s, 7); g.fillRect(0, s - 7, s, 7);
    g.fillStyle = 'rgba(245,245,240,.88)'; g.font = `bold ${s / 11 | 0}px Arial, sans-serif`; g.fillText('TDM ' + (4100 + id * 137), s * 0.08, s * 0.2);
    for (let i = 0; i < 80; i++) { g.strokeStyle = 'rgba(210,210,200,.12)'; g.beginPath(); const x = Math.random() * s, y = Math.random() * s; g.moveTo(x, y); g.lineTo(x + Math.random() * 40 - 20, y + Math.random() * 10); g.stroke(); }
  }));
  return { map, bump: tex(canvasFrom(S, (d, s) => { for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) { const v = (0.5 + 0.5 * Math.sin(((x % rib) / rib) * Math.PI)) * 255; const i = (y * s + x) * 4; d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255; } }), false) };
}
function barkTex() {
  const S = 256, f = fbm(S, 3, 4);
  const colv = new Float32Array(S); for (let x = 0; x < S; x++) colv[x] = Math.random();
  const map = tex(canvasFrom(S, (d, s) => { for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) { const i = y * s + x, k = 0.55 + 0.6 * colv[(x / 4 | 0) * 4 % S] * 0.6 + f[i] * 0.5; d[i * 4] = 92 * k; d[i * 4 + 1] = 70 * k; d[i * 4 + 2] = 50 * k; d[i * 4 + 3] = 255; } }));
  return { map, bump: grayBump(S, i => (i % S < 1 ? 0 : colv[((i % S) / 4 | 0) * 4 % S] * 0.7 + f[i] * 0.3)) };
}
function leafTex() {
  const S = 256, f1 = fbm(S, 6, 4), f2 = fbm(S, 24, 3);
  return tex(canvasFrom(S, (d, s) => { for (let i = 0; i < s * s; i++) { const k = 0.6 + f1[i] * 0.7 + (f2[i] - 0.5) * 0.5, y = Math.random() < 0.04 ? 1.35 : 1; d[i * 4] = 72 * k * y; d[i * 4 + 1] = 104 * k; d[i * 4 + 2] = 46 * k; d[i * 4 + 3] = 255; } }));
}
function bladeTex() {
  const S = 128;
  const c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d');
  for (let i = 0; i < 16; i++) {
    const x = 6 + Math.random() * (S - 12), h = S * (0.5 + Math.random() * 0.48), lean = (Math.random() - 0.5) * 26, w = 3 + Math.random() * 4;
    const gr = g.createLinearGradient(0, S, 0, S - h), dry = Math.random() < 0.22;
    gr.addColorStop(0, dry ? '#4a4a22' : '#2c4a1c'); gr.addColorStop(1, dry ? '#c2b36a' : '#8fb24e');
    g.fillStyle = gr; g.beginPath(); g.moveTo(x - w, S); g.quadraticCurveTo(x, S - h * 0.55, x + lean, S - h); g.quadraticCurveTo(x + w * 0.4, S - h * 0.5, x + w, S); g.fill();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function barrelTex() {
  const S = 128, f = fbm(S, 4, 4);
  return tex(canvasFrom(S, (d, s) => { for (let i = 0; i < s * s; i++) { const x = i % s, streak = 0.85 + 0.15 * Math.sin(x * 0.9 + f[i] * 6), v = (170 + f[i] * 85) * streak, rust = sstep(0.62, 0.85, f[i]); d[i * 4] = mix(v, 150, rust); d[i * 4 + 1] = mix(v, 80, rust); d[i * 4 + 2] = mix(v, 44, rust); d[i * 4 + 3] = 255; } }));
}

/* ---------- materials ---------- */
function std(t, o = {}) {
  const m = new THREE.MeshStandardMaterial(Object.assign({ map: t.map, bumpMap: t.bump, bumpScale: 0.35, roughness: 0.93, metalness: 0 }, o));
  return m;
}
V.init = function (opts) {
  IS_TOUCH = !!opts.touch; TS = IS_TOUCH ? 256 : 512;
  const T = { grass: grassTex(), dirt: dirtTex(), conc: concreteTex(), brick: brickTex(), roof: roofTex(), crate: crateTex(), bark: barkTex() };
  V.T = T;
  const M = V.M = {
    grass: std(T.grass, { vertexColors: true, bumpScale: 0.5 }), dirt: std(T.dirt, { bumpScale: 0.4 }),
    conc: std(T.conc, { bumpScale: 0.22 }), brick: std(T.brick, { bumpScale: 0.7 }), roof: std(T.roof, { roughness: 0.65, metalness: 0.05, bumpScale: 0.5 }),
    crate: std(T.crate, { bumpScale: 0.5, roughness: 0.85 }), bark: std(T.bark, { bumpScale: 0.8 }),
    leaf: new THREE.MeshStandardMaterial({ map: leafTex(), vertexColors: true, roughness: 0.95, side: THREE.DoubleSide }),
    glass: new THREE.MeshStandardMaterial({ color: lin(0x18242d), roughness: 0.55, metalness: 0, emissive: lin(0x0a1218) }),
    frame: new THREE.MeshStandardMaterial({ color: lin(0xcfcabd), roughness: 0.8 }),
    metal: new THREE.MeshStandardMaterial({ color: lin(0x7a7d80), roughness: 0.5, metalness: 0.35 }),
    dark: new THREE.MeshStandardMaterial({ color: lin(0x1b1c1f), roughness: 0.8 }),
    rubber: new THREE.MeshStandardMaterial({ color: lin(0x141414), roughness: 0.95 }),
  };
  ['#a8392b', '#2f5f8f', '#3d7a4a', '#c88a2b', '#6d6d72'].forEach((c, i) => { const t = containerTex(c, i); M['cont' + i] = std(t, { roughness: 0.7, metalness: 0.05, bumpScale: 0.6 }); M['cside' + i] = M['copen' + i] = M['cont' + i]; }); M.plank = std(T.crate, { bumpScale: 0.4, roughness: 0.9 });      // cside / copen: the walls and the roof of an open container
  // jersey barrier: extruded profile gets world-unit UVs, so use a coarser tiling of the concrete maps
  const jm = std(T.conc, { bumpScale: 0.2 }); jm.map = T.conc.map.clone(); jm.bumpMap = T.conc.bump.clone();
  for (const t of [jm.map, jm.bumpMap]) { t.repeat.set(0.35, 0.35); t.needsUpdate = true; } M.jersey = jm;
  V.barrelMap = barrelTex(); V.blade = bladeTex();
  V.timeU = { value: 0 };
  return V;
};

/* ---------- sky ---------- */
V.makeSky = function (scene) {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: V.skyU = { sunDir: { value: V.SUN.clone().normalize() }, time: V.timeU, uHor: { value: new THREE.Vector3(...V.theme.horizon) }, uZen: { value: new THREE.Vector3(...V.theme.zenith) }, uShade: { value: new THREE.Vector3(...V.theme.shade) }, uCl: { value: new THREE.Vector2(...V.theme.cloud) }, uSunStr: { value: V.theme.sunStr } },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = position; vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }',
    fragmentShader: `
      varying vec3 vDir; uniform vec3 sunDir; uniform float time; uniform vec3 uHor, uZen, uShade; uniform vec2 uCl; uniform float uSunStr;
      float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }
      float fbm(vec2 p){ float a = 0.5, s = 0.0; for(int i = 0; i < 5; i++){ s += a * n2(p); p *= 2.03; a *= 0.5; } return s; }
      void main(){
        vec3 d = normalize(vDir); float h = clamp(d.y, 0.0, 1.0);
        vec3 horizon = uHor, zenith = uZen;
        vec3 col = mix(horizon, zenith, pow(h, 0.5));
        float s = max(dot(d, normalize(sunDir)), 0.0);
        col += vec3(1.0, 0.82, 0.55) * (pow(s, 600.0) * 3.0 + pow(s, 14.0) * 0.22 + pow(s, 3.0) * 0.06) * uSunStr;
        if (d.y > 0.0) {
          vec2 uv = d.xz / (d.y + 0.22) * 0.8 + vec2(time * 0.006, time * 0.002);
          float c = smoothstep(uCl.x, uCl.y, fbm(uv * 1.5));
          float shade = fbm(uv * 1.5 + vec2(0.07, 0.05));
          vec3 cc = mix(vec3(1.0), uShade, clamp((c - shade) * 3.0 + 0.2, 0.0, 1.0));
          col = mix(col, cc, c * smoothstep(0.0, 0.18, d.y) * 0.92);
        }
        col = mix(col, horizon * 0.92, smoothstep(0.0, -0.12, d.y));
        col = pow(col, vec3(2.2));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(500, 32, 16), mat);
  sky.frustumCulled = false; sky.renderOrder = -1000; scene.add(sky); V.sky = sky;
  const gc = document.createElement('canvas'); gc.width = gc.height = 128; const g = gc.getContext('2d'), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.08, 'rgba(255,245,215,0.9)'); gr.addColorStop(0.25, 'rgba(255,215,150,0.35)'); gr.addColorStop(0.6, 'rgba(255,190,120,0.08)'); gr.addColorStop(1, 'rgba(255,170,100,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(gc), color: V.theme.glow, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, opacity: 0.6 }));
  glow.scale.setScalar(150); glow.renderOrder = -999; scene.add(glow); V.sunGlow = glow; V.glowBase = 0.6;      // sun glow follows the sun on the sky dome
  return sky;
};
V.rays = 0.8;                                   // strength of the light-shaft overlay (client.js updateRays)
/* ---------- themes: sky, light and fog per map ---------- */
V.themes = {
  depot: { id: 'depot', snow: false, real: { fog: [0.70, 0.77, 0.83, 70, 520], hemi: 0.45, sun: [0xffeed2, 2.25], exposure: 0.95, env: 0.85, sky: 1.15, rays: 0.5, post: { bloom: [0.2, 0.55, 2.6], vig: 0.22, sat: 1.08, con: 0.14, steady: true } }, sun: [62, 52, 34], horizon: [0.74, 0.82, 0.87], zenith: [0.18, 0.40, 0.74], shade: [0.66, 0.72, 0.82], cloud: [0.50, 0.82], sunStr: 1, glow: 0xffe2a8, glowBase: 0.6, rays: 0.8,
    fog: [0.74 * 0.92, 0.82 * 0.92, 0.87 * 0.92, 60, 340], hemi: [0xb9d2f0, 0x56603f, 0.9], sunLight: [0xfff0d6, 1.9], exposure: 1.0, coping: true, leaf: 'leaf', clutter: 'depot' },
  snow: { id: 'snow', snow: true, real: { fog: [0.72, 0.80, 0.90, 60, 460], hemi: 0.5, sun: [0xffeedd, 1.65], exposure: 0.8, env: 0.66, sky: 1.3, rays: 0.4, post: { bloom: [0.16, 0.5, 3.0], vig: 0.2, sat: 1.06, con: 0.12, steady: true } }, sun: [-58, 34, 44], horizon: [0.80, 0.86, 0.93], zenith: [0.40, 0.54, 0.76], shade: [0.60, 0.66, 0.77], cloud: [0.30, 0.62], sunStr: 0.4, glow: 0xfff0dc, glowBase: 0.32, rays: 0.3,
    fog: [0.80 * 0.95, 0.86 * 0.95, 0.93 * 0.95, 50, 330], hemi: [0xc4d8f0, 0xdfe8f4, 0.95], sunLight: [0xfff2e0, 1.0], exposure: 0.88, coping: false, leaf: 'leafSnow', clutter: 'snow' },
  /* Saint Martin: the sky, the sun and most of the light come from island.js (photographed sky); these numbers are the sun, the fog and the lobby */
  stmartin: { id: 'stmartin', snow: false, island: true, sun: [55.3, 74.3, 37.7], horizon: [0.62, 0.76, 0.88], zenith: [0.18, 0.40, 0.74], shade: [0.66, 0.72, 0.82], cloud: [0.50, 0.82], sunStr: 1, glow: 0xffe2a8, glowBase: 0, rays: 0.35,
    fog: [0.72, 0.82, 0.90, 160, 2600], hemi: [0xbcd8f5, 0xd8c7a0, 0.15], sunLight: [0xfff1da, 1.5], exposure: 1.0, coping: false, leaf: 'leaf', clutter: 'depot' },
};
V.theme = V.themes.depot;
V.setTheme = function (id) {
  const t = V.themes[id] || V.themes.depot;
  if (t.snow) V.initSnow();
  t.height = id === 'snow' ? Shared.mapDef('snow').height : V.heightAt;
  V.theme = t; V.snowAmt.value = t.snow ? 1 : 0.5; V.snowScale.value = t.snow ? 1 : 3; if (t.snow) V.snowCol.value.set(0.82, 0.86, 0.93); else V.snowCol.value.set(0.032, 0.07, 0.016);   // green maps: small sunlit tufts instead of snow V.SUN.set(t.sun[0], t.sun[1], t.sun[2]); V.rays = t.rays; V.glowBase = t.glowBase;
  if (V.skyU) {
    V.skyU.sunDir.value.copy(V.SUN).normalize(); V.skyU.uHor.value.set(...t.horizon); V.skyU.uZen.value.set(...t.zenith); V.skyU.uShade.value.set(...t.shade); V.skyU.uCl.value.set(...t.cloud); V.skyU.uSunStr.value = t.sunStr;
    V.sunGlow.material.color.setHex(t.glow);
  }
  V.fogColor = new THREE.Color(t.fog[0], t.fog[1], t.fog[2]).convertSRGBToLinear();
  return t;
};
V.horizonLinear = () => V.fogColor.clone();

/* ---------- snow map: textures + materials (built on first use) ---------- */
function snowTex() {
  const S = TS, f1 = fbm(S, 3, 5), f2 = fbm(S, 14, 3), f3 = fbm(S, 56, 2);
  const map = tex(canvasFrom(S, (d, s) => {
    for (let i = 0; i < s * s; i++) {
      const t = f1[i], k = 1 + (f2[i] - 0.5) * 0.12 + (f3[i] - 0.5) * 0.07, sp = Math.random() < 0.0012 ? 1.1 : 1;
      d[i * 4] = mix(206, 240, t) * k * sp; d[i * 4 + 1] = mix(220, 246, t) * k * sp; d[i * 4 + 2] = mix(238, 254, t) * k * sp; d[i * 4 + 3] = 255;
    }
  }));
  return { map, bump: grayBump(S, i => f2[i] * 0.55 + f3[i] * 0.45) };
}
function logTex() {
  const S = TS, rows = 8, bh = S / rows, f1 = fbm(S, 6, 4), f2 = fbm(S, 48, 2);
  const map = tex(canvasFrom(S, (d, s) => {
    for (let y = 0; y < s; y++) {
      const r = (y % bh) / bh, round = Math.sin(r * Math.PI), row = (y / bh) | 0, tone = 0.84 + hash2(row, 3) * 0.3;
      for (let x = 0; x < s; x++) {
        const i = y * s + x, k = (0.3 + 0.8 * Math.pow(round, 0.55)) * tone * (0.82 + 0.36 * f2[i]) * (0.88 + f1[i] * 0.24);
        d[i * 4] = 122 * k; d[i * 4 + 1] = 80 * k; d[i * 4 + 2] = 48 * k; d[i * 4 + 3] = 255;
      }
    }
  }));
  const bump = tex(canvasFrom(S, (d, s) => { for (let y = 0; y < s; y++) { const v = Math.pow(Math.sin(((y % bh) / bh) * Math.PI), 0.5) * 255; for (let x = 0; x < s; x++) { const i = (y * s + x) * 4; d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255; } } }), false);
  return { map, bump };
}
function plankTex() {
  const S = TS, rows = 4, ph = S / rows, f1 = fbm(S, 6, 4), f2 = fbm(S, 60, 2);
  const map = tex(canvasFrom(S, (d, s) => {
    for (let y = 0; y < s; y++) {
      const row = (y / ph) | 0, seam = (y % ph) < 3 ? 0.35 : 1, tone = 0.8 + hash2(row, 7) * 0.35;
      for (let x = 0; x < s; x++) { const i = y * s + x, k = seam * tone * (0.8 + 0.4 * f2[i]) * (0.82 + f1[i] * 0.3); d[i * 4] = 150 * k; d[i * 4 + 1] = 112 * k; d[i * 4 + 2] = 72 * k; d[i * 4 + 3] = 255; }
    }
  }));
  return { map, bump: grayBump(S, i => ((((i / S) | 0) % ph) < 3 ? 0.1 : 0.55 + f2[i] * 0.3)) };
}
function cliffTex() {
  const S = TS, f1 = fbm(S, 4, 5), f2 = fbm(S, 14, 3), f3 = fbm(S, 40, 3), cols = 12, ledges = 7;
  const colv = new Float32Array(cols), rowv = new Float32Array(ledges + 1); for (let i = 0; i < cols; i++) colv[i] = Math.random(); for (let i = 0; i <= ledges; i++) rowv[i] = Math.random();
  const map = tex(canvasFrom(S, (d, s) => {
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const i = y * s + x, cx = ((x / s * cols) | 0) % cols, ry = Math.min(ledges, (y / s * ledges) | 0), blk = 0.86 + 0.16 * colv[cx] + 0.1 * rowv[ry];       // rock slabs: each one a bit lighter / darker
      const edgeX = Math.abs((x / s * cols) % 1 - 0.5) > 0.47 ? 0.72 : 1, edgeY = ((y / s * ledges) % 1) > 0.94 ? 0.72 : 1, t = f1[i] * 0.6 + f3[i] * 0.4, k = blk * edgeX * edgeY * (0.88 + f2[i] * 0.24);
      let r = mix(86, 126, t) * k, g = mix(88, 126, t) * k, b = mix(94, 134, t) * k;
      const sn = Math.max(sstep(0.22, 0.0, y / s + (f1[i] - 0.5) * 0.12), sstep(0.8, 0.92, f2[i]) * 0.5 * sstep(0.8, 0.2, y / s));          // snow on the top edge and in the cracks
      r = mix(r, 238, sn); g = mix(g, 243, sn); b = mix(b, 251, sn);
      d[i * 4] = r; d[i * 4 + 1] = g; d[i * 4 + 2] = b; d[i * 4 + 3] = 255;
    }
  }));
  return { map, bump: grayBump(S, i => f1[i] * 0.5 + f3[i] * 0.5) };
}
function boulderTex() {
  const S = TS, f1 = fbm(S, 5, 5), f2 = fbm(S, 22, 3), f3 = fbm(S, 64, 2);
  const map = tex(canvasFrom(S, (d, s) => {
    for (let i = 0; i < s * s; i++) { const t = f1[i] * 0.55 + f2[i] * 0.3 + f3[i] * 0.15, k = 0.85 + f3[i] * 0.3; d[i * 4] = mix(70, 128, t) * k; d[i * 4 + 1] = mix(72, 128, t) * k; d[i * 4 + 2] = mix(78, 136, t) * k; d[i * 4 + 3] = 255; }
  }));
  return { map, bump: grayBump(S, i => f1[i] * 0.4 + f2[i] * 0.3 + f3[i] * 0.3) };
}
function leafSnowTex() {
  const S = 256, f1 = fbm(S, 7, 4), f2 = fbm(S, 26, 3);
  return tex(canvasFrom(S, (d, s) => {
    for (let i = 0; i < s * s; i++) {
      const sn = sstep(0.46, 0.6, f1[i] + (f2[i] - 0.5) * 0.25), k = 0.65 + f2[i] * 0.6;
      d[i * 4] = mix(44 * k, 238, sn); d[i * 4 + 1] = mix(72 * k, 244, sn); d[i * 4 + 2] = mix(50 * k, 251, sn); d[i * 4 + 3] = 255;
    }
  }));
}
function lakeTex() {
  const S = IS_TOUCH ? 256 : 512, f1 = fbm(S, 4, 4), f2 = fbm(S, 16, 3);
  return new THREE.CanvasTexture(canvasFrom(S, (d, s) => {
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const i = y * s + x, nx = (x / s - 0.5) * 2, ny = (y / s - 0.5) * 2, r = Math.hypot(nx, ny), a = 1 - sstep(0.7, 1.0, r + (f1[i] - 0.5) * 0.16), t = f2[i];
      d[i * 4] = mix(122, 206, t); d[i * 4 + 1] = mix(176, 230, t); d[i * 4 + 2] = mix(214, 246, t); d[i * 4 + 3] = a * 255;
    }
  }, (g, s) => {
    g.globalCompositeOperation = 'source-atop'; g.lineWidth = 1;
    for (let k = 0; k < 46; k++) {
      let x = s * (0.15 + Math.random() * 0.7), y = s * (0.15 + Math.random() * 0.7), a = Math.random() * 6.283; g.strokeStyle = `rgba(245,252,255,${0.18 + Math.random() * 0.3})`; g.beginPath(); g.moveTo(x, y);
      for (let n = 0; n < 7; n++) { a += (Math.random() - 0.5) * 1.1; x += Math.cos(a) * (10 + Math.random() * 30); y += Math.sin(a) * (10 + Math.random() * 30); g.lineTo(x, y); }
      g.stroke();
    }
  }));
}
V.initSnow = function () {
  if (V.T.snow) return;
  const T = V.T, M = V.M;
  T.snow = snowTex(); T.log = logTex(); T.plank = plankTex(); T.cliff = cliffTex();
  M.snow = std(T.snow, { vertexColors: true, bumpScale: 0.1, roughness: 0.95 });
  M.snowb = std(T.snow, { bumpScale: 0.15, roughness: 0.95 }); M.snowroof = M.snowb;
  M.log = std(T.log, { bumpScale: 1.0, roughness: 0.9 }); M.wood = std(T.plank, { bumpScale: 0.5, roughness: 0.9 });
  M.cliff = std(T.cliff, { bumpScale: 0.6, roughness: 1 }); M.rock = std(boulderTex(), { bumpScale: 0.8, roughness: 1 });
  M.ice = new THREE.MeshStandardMaterial({ color: lin(0xb4def4), roughness: 0.1, metalness: 0.1, transparent: true, opacity: 0.86 });
  M.leafSnow = new THREE.MeshStandardMaterial({ map: leafSnowTex(), vertexColors: true, roughness: 0.95, side: THREE.DoubleSide });
  const lt = lakeTex(); lt.colorSpace = THREE.SRGBColorSpace; V.lakeTex = lt;
};


/* ---------- terrain (flat arena + hills outside the walls) ---------- */
V.heightAt = function (x, z) {
  const d = Math.max(Math.abs(x), Math.abs(z)), k = sstep(76, 220, d); if (k <= 0) return 0;
  return k * (8 + fbm2(x * 0.011 + 7.3, z * 0.011 - 2.1, 5) * 92);
};
function depotTerrain() {
  const N = IS_TOUCH ? 110 : 190, SZ = 660;
  const g = new THREE.PlaneGeometry(SZ, SZ, N, N); g.rotateX(-Math.PI / 2);
  const p = g.attributes.position, col = new Float32Array(p.count * 3), c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i), h = V.heightAt(x, z); p.setY(i, h);
    const n = fbm2(x * 0.03 + 3, z * 0.03 + 9, 4), dry = sstep(0.55, 0.78, fbm2(x * 0.02 - 5, z * 0.02 + 1, 3)), rock = sstep(24, 52, h) * (0.5 + 0.5 * fbm2(x * 0.08, z * 0.08, 3));
    let r = mix(0.78, 1.12, n), gg = mix(0.82, 1.1, n), b = mix(0.74, 1.0, n);
    r = mix(r, 1.3, dry * 0.7); gg = mix(gg, 1.12, dry * 0.7); b = mix(b, 0.7, dry * 0.7);        // sun-dried patches
    r = mix(r, 1.35, rock); gg = mix(gg, 1.3, rock); b = mix(b, 1.25, rock);
    col[i * 3] = r * 0.7; col[i * 3 + 1] = gg * 0.7; col[i * 3 + 2] = b * 0.7;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.computeVertexNormals();
  const reps = SZ / 7;
  for (const t of [V.M.grass.map, V.M.grass.bumpMap]) t.repeat.set(reps, reps);
  const m = new THREE.Mesh(g, V.M.grass); m.receiveShadow = true; return m;
}
/* ---------- snow terrain: one mesh with a fine 1 m grid over the valley (the same lattice the physics heightfield uses) and a coarser one for the mountains outside ---------- */
function snowTerrain() {
  const fn = V.theme.height, R = Shared.HALF + 4, st = IS_TOUCH ? 2 : 1, side = []; let v = R, sp = st;
  while (v < 420) { sp *= 1.22; v += sp; side.push(v); }
  const xs = []; for (let i = side.length - 1; i >= 0; i--) xs.push(-side[i]); for (let a = -R; a <= R + 1e-6; a += st) xs.push(a); for (const s of side) xs.push(s);
  const N = xs.length, pos = new Float32Array(N * N * 3), uv = new Float32Array(N * N * 2), col = new Float32Array(N * N * 3), idx = new Uint32Array((N - 1) * (N - 1) * 6);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const x = xs[i], z = xs[j], k = j * N + i; pos[k * 3] = x; pos[k * 3 + 1] = fn(x, z); pos[k * 3 + 2] = z; uv[k * 2] = x / 9; uv[k * 2 + 1] = z / 9; }
  let q = 0; for (let j = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) { const a = j * N + i, b = a + 1, c = a + N, d = c + 1; idx[q++] = a; idx[q++] = c; idx[q++] = b; idx[q++] = b; idx[q++] = c; idx[q++] = d; }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(new THREE.BufferAttribute(idx, 1)); g.computeVertexNormals();
  const nor = g.attributes.normal;
  for (let k = 0; k < N * N; k++) {
    const x = pos[k * 3], h = pos[k * 3 + 1], z = pos[k * 3 + 2], ny = nor.getY(k), n = fbm2(x * 0.05 + 3, z * 0.05 + 9, 3), n2 = fbm2(x * 0.3, z * 0.3, 2);
    const rock = Math.max(sstep(0.84, 0.6, ny), sstep(30, 70, h) * (0.4 + 0.6 * n));
    const sh = 0.9 + 0.1 * n + (n2 - 0.5) * 0.06, blue = sstep(0.9, 0.6, ny) * 0.05;                  // slopes facing away from the light get a little blue
    col[k * 3] = mix(0.97 * sh - blue, 0.5, rock); col[k * 3 + 1] = mix(0.99 * sh - blue * 0.4, 0.48, rock); col[k * 3 + 2] = mix(1.0 * sh, 0.47, rock);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const m = new THREE.Mesh(g, V.M.snow); m.receiveShadow = true; return m;
}
V.makeTerrain = function () { return V.theme.snow ? snowTerrain() : depotTerrain(); };
/* the frozen lake: a glossy ice sheet with cracks, faded out at the edges */
V.addLake = function (group) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(55, 40), new THREE.MeshStandardMaterial({ map: V.lakeTex, transparent: true, roughness: 0.12, metalness: 0.15, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  m.rotation.x = -Math.PI / 2; m.position.y = 0.025; m.receiveShadow = true; m.renderOrder = 1; group.add(m);
};

/* ---------- snowfall: points that fall and drift inside a box that follows the camera (all moved on the GPU) ---------- */
V.makeSnowfall = function (scene) {
  const n = IS_TOUCH ? 600 : 1800, seed = new Float32Array(n * 3);
  for (let i = 0; i < seed.length; i++) seed[i] = Math.random();
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3)); g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 3));
  const u = { uTime: V.timeU, uCam: { value: new THREE.Vector3() }, uScale: { value: 700 } };
  const mat = new THREE.ShaderMaterial({ uniforms: u, transparent: true, depthWrite: false, fog: false,
    vertexShader: `uniform float uTime; uniform vec3 uCam; uniform float uScale; attribute vec3 aSeed; varying float vA;
      void main(){
        vec3 box = vec3(56.0, 30.0, 56.0), p = aSeed * box;
        p.y -= uTime * (1.4 + aSeed.x * 1.6); p.x += uTime * 1.6 + sin(uTime * 0.7 + aSeed.z * 30.0) * 1.1; p.z += cos(uTime * 0.6 + aSeed.x * 23.0) * 0.9;
        vec3 lo = uCam - vec3(box.x * 0.5, 8.0, box.z * 0.5);
        vec3 w = lo + mod(p - lo, box);
        vA = smoothstep(box.x * 0.5, box.x * 0.28, length(w.xz - uCam.xz)) * smoothstep(0.0, 1.5, w.y);
        vec4 mv = viewMatrix * vec4(w, 1.0);
        gl_PointSize = clamp((0.035 + aSeed.y * 0.03) * uScale / max(-mv.z, 0.1), 1.6, 8.0); gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `varying float vA; void main(){ float r = length(gl_PointCoord - 0.5) * 2.0; if (r > 1.0) discard; gl_FragColor = vec4(vec3(1.0), (1.0 - r * r) * 0.85 * vA); }` });
  const pts = new THREE.Points(g, mat); pts.frustumCulled = false; pts.renderOrder = 5; pts.visible = false; scene.add(pts);
  V.snowfall = { pts, update(camera) { u.uCam.value.copy(camera.position); u.uScale.value = innerHeight * (IS_TOUCH ? 1 : Math.min(devicePixelRatio || 1, 1.5)) / (2 * Math.tan(camera.fov * Math.PI / 360)); } };
};


/* ---------- dirt paths (soft edged decals) ---------- */
function pathTex(kind) {
  const S = 256, f = fbm(S, 6, 4);
  const c = canvasFrom(S, (d, s) => {
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const i = y * s + x, u = x / s, v = y / s, nz = (f[i] - 0.5) * 0.22;
      let a = kind === 'strip' ? sstep(0.0, 0.3, Math.min(u, 1 - u) + nz) : sstep(0.0, 0.5, 1 - Math.hypot((u - 0.5) * 2, (v - 0.5) * 2) + nz);
      const k = 0.8 + f[i] * 0.4;
      d[i * 4] = 112 * k; d[i * 4 + 1] = 92 * k; d[i * 4 + 2] = 68 * k; d[i * 4 + 3] = a * 255;
    }
  });
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
V.addPaths = function (group) {
  const strip = pathTex('strip'), pad = pathTex('pad');
  const mk = (t, w, d, x, z, ry, rep) => {
    const tt = t.clone(); tt.needsUpdate = true; tt.repeat.set(1, rep);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshStandardMaterial({ map: tt, transparent: true, roughness: 1, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    m.rotation.x = -Math.PI / 2; m.rotation.z = ry; m.position.set(x, 0.02, z); m.receiveShadow = true; m.renderOrder = 1; group.add(m);
  };
  mk(strip, 9, 126, 0, 0, 0, 12); mk(strip, 9, 126, 0, 0, Math.PI / 2, 12);
  mk(pad, 56, 18, 0, 52, 0, 1); mk(pad, 56, 18, 0, -52, 0, 1);
};

/* ---------- mesh helpers ---------- */
function scaleUV(geo, sx, sh, sz, tile) {
  const uv = geo.attributes.uv, dims = [[sz, sh], [sz, sh], [sx, sz], [sx, sz], [sx, sh], [sx, sh]];
  for (let f = 0; f < 6; f++) for (let v = 0; v < 4; v++) { const i = f * 4 + v; uv.setXY(i, uv.getX(i) * dims[f][0] / tile, uv.getY(i) * dims[f][1] / tile); }
  uv.needsUpdate = true;
}
V.scaleUV = scaleUV;
function merge(list) {
  const pos = [], nor = [], uv = [], col = [];
  for (const it of list) {
    const g = it.geo.index ? it.geo.toNonIndexed() : it.geo.clone();
    if (it.matrix) g.applyMatrix4(it.matrix);
    const p = g.attributes.position, n = g.attributes.normal, u = g.attributes.uv;
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i)); nor.push(n.getX(i), n.getY(i), n.getZ(i)); uv.push(u ? u.getX(i) : 0, u ? u.getY(i) : 0);
      const c = it.color ? it.color(p.getX(i), p.getY(i), p.getZ(i)) : [1, 1, 1]; col.push(c[0], c[1], c[2]);
    }
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return out;
}
const shadowed = o => { o.traverse(c => { if (c.isMesh) { c.castShadow = true; c.receiveShadow = true; } }); return o; };

/* ---------- trees ---------- */
function jitter(geo, amp, seed, radial) {
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), n = (hash2(x * 3.1 + seed, z * 2.7 + y * 1.9) - 0.5) * 2 * amp;
    if (radial) { const l = Math.hypot(x, z) || 1; p.setX(i, x + x / l * n); p.setZ(i, z + z / l * n); } else { p.setX(i, x * (1 + n)); p.setY(i, y * (1 + n)); p.setZ(i, z * (1 + n)); }
  }
  geo.computeVertexNormals();
}
/* spruce: a stack of drooping skirts of needles (alpha-cut so the lower edge breaks up into hanging branch tips); snow lies in clumps on the upward-facing side (shader) */
function spruceTex() {
  const W = 512, H = 256, c = document.createElement('canvas'), m = document.createElement('canvas'); c.width = m.width = W; c.height = m.height = H;
  const g = c.getContext('2d'), gm = m.getContext('2d'); gm.fillStyle = '#000'; gm.fillRect(0, 0, W, H); g.lineCap = gm.lineCap = 'round';
  const green = k => `hsl(${130 + Math.random() * 22},${28 + Math.random() * 18}%,${7 + k * 13 + Math.random() * 9}%)`;
  const wrap = f => { for (const dx of [-W, 0, W]) f(dx); };
  g.fillStyle = 'rgb(13,28,19)'; g.fillRect(0, 0, W, H * 0.6);                                // the dense inside of the skirt
  const frond = (x, y0, len, ang) => {                                                             // a hanging branch tip with needles
    const dx = Math.sin(ang), dy = Math.cos(ang);
    wrap(o => {
      for (let s = 0; s < len; s += 2.4) {
        const px = x + o + dx * s, py = y0 + dy * s, k = s / len, nl = (8 + Math.random() * 6) * (1 - 0.45 * k);
        for (const sd of [-1, 1]) { const b = ang + sd * (0.6 + Math.random() * 0.4); g.strokeStyle = green(0.3 + 0.7 * k); g.lineWidth = 1.4 + Math.random() * 0.9; g.beginPath(); g.moveTo(px, py); g.lineTo(px + Math.sin(b) * nl, py + Math.cos(b) * nl); g.stroke(); }
      }
    });
  };
  for (let i = 0; i < 1400; i++) {                                                                 // needle texture on the solid part
    const x = Math.random() * W, y = Math.random() * H * 0.6, a = Math.random() * 6.283, l = 5 + Math.random() * 7;
    g.strokeStyle = green(Math.random() * 0.5); g.lineWidth = 1.2 + Math.random(); g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
  }
  for (let x = 0; x < W; x += 7 + Math.random() * 6) frond(x, H * (0.35 + Math.random() * 0.2), H * (0.3 + Math.random() * 0.3), (Math.random() - 0.5) * 0.5);
  for (let x = 0; x < W; x += 16 + Math.random() * 12) frond(x, H * (0.05 + Math.random() * 0.15), H * (0.25 + Math.random() * 0.25), (Math.random() - 0.5) * 0.7);
  const gs = () => (Math.random() + Math.random() + Math.random() - 1.5) / 1.5;
  for (let i = 0; i < 170; i++) {                                                                  // snow: clusters of small soft clumps, more on the upper part, fewer at the tips
    const cx = Math.random() * W, cy = H * Math.pow(Math.random(), 1.3) * 0.8, n = 5 + Math.random() * 10;
    for (let k = 0; k < n; k++) {
      const x = cx + gs() * 16, y = cy + gs() * 7, r = 2 + Math.random() * 4.5, a = 0.5 + Math.random() * 0.5;
      wrap(o => { const gr = gm.createRadialGradient(x + o, y, 0, x + o, y, r * 1.7); gr.addColorStop(0, `rgba(255,255,255,${a})`); gr.addColorStop(0.6, `rgba(255,255,255,${a * 0.7})`); gr.addColorStop(1, 'rgba(255,255,255,0)');
        gm.fillStyle = gr; gm.beginPath(); gm.ellipse(x + o, y, r * 1.7, r, 0, 0, 6.283); gm.fill(); });
    }
  }
  gm.strokeStyle = 'rgba(0,0,0,.55)'; gm.lineWidth = 1;                                            // needles poking through the snow
  for (let i = 0; i < 2600; i++) { const x = Math.random() * W, y = Math.random() * H, a = Math.PI / 2 + (Math.random() - 0.5) * 1.6, l = 3 + Math.random() * 6; gm.beginPath(); gm.moveTo(x, y); gm.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); gm.stroke(); }
  const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = IS_TOUCH ? 2 : 8; map.wrapS = THREE.RepeatWrapping;
  const mask = new THREE.CanvasTexture(m); mask.anisotropy = IS_TOUCH ? 2 : 8; mask.wrapS = THREE.RepeatWrapping;
  return { map, mask };
}
V.snowAmt = { value: 0 }; V.snowCol = { value: new THREE.Vector3(0.82, 0.86, 0.93) }; V.snowScale = { value: 1 };
function spruceMat() {
  if (V.M.spruce) return V.M.spruce;
  const t = spruceTex(), m = new THREE.MeshStandardMaterial({ map: t.map, vertexColors: true, roughness: 0.9, side: THREE.DoubleSide, alphaTest: 0.4 });
  m.alphaToCoverage = !IS_TOUCH;
  m.onBeforeCompile = sh => {
    sh.uniforms.snowMap = { value: t.mask }; sh.uniforms.uSnow = V.snowAmt; sh.uniforms.uSnowCol = V.snowCol; sh.uniforms.uSnowScale = V.snowScale;
    sh.fragmentShader = 'uniform sampler2D snowMap; uniform float uSnow; uniform vec3 uSnowCol; uniform float uSnowScale;\n' + sh.fragmentShader.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      { vec3 upV = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
        float mk = texture2D(snowMap, vMapUv * uSnowScale).r, sn = smoothstep(0.25, 0.75, mk) * smoothstep(0.1, 0.6, dot(normal, upV)) * uSnow;
        diffuseColor.rgb = mix(diffuseColor.rgb, uSnowCol * (0.8 + 0.3 * mk), sn); roughnessFactor = mix(roughnessFactor, 0.75, sn); }`);
  };
  V.M.spruceDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: t.map, alphaTest: 0.4 });
  return (V.M.spruce = m);
}
/* H = height, R = radius of the lowest skirt; o: layers, seg = segments around, sl = segments down the slope */
function spruceGeo(H, R, o) {
  const P = [], N = [], U = [], C = [], I = [], seed = o.seed || 0, rnd = (a, b) => hash2(a * 13.1 + seed * 5.3, b * 7.7 + seed);
  const nL = o.layers, yTop = H - 0.25, yLow = 1.55;
  for (let li = 0; li < nL; li++) {
    const t = li / (nL - 1), yt = mix(yTop, yLow, Math.pow(t, 0.9)) + (rnd(li, 1) - 0.5) * 0.15;      // t = 0 top layer, 1 lowest
    const Rl = 0.18 + (R - 0.18) * Math.pow(t, 0.95) * (0.9 + 0.2 * rnd(li, 2)), drop = mix(0.55, 0.62, t) * Rl + mix(0.35, 0.25, t);
    const rep = Math.max(1, Math.round(Rl * 6.283 / 2.4)), base = P.length / 3, off = rnd(li, 3), seg = o.seg;
    for (let j = 0; j <= o.sl; j++) for (let i = 0; i <= seg; i++) {
      const s = j / o.sl, th = i / seg * 6.283, jit = 1 + (hash2(li * 9.1 + Math.round(i % seg), seed + 2.7) - 0.5) * 0.24 * s;
      const r = (0.04 + (Rl - 0.04) * s) * jit, y = yt - drop * (0.4 * s + 0.6 * s * s) * (0.92 + 0.16 * hash2(i % seg, li + seed)), sl = drop * (0.4 + 1.2 * s) / Math.max(0.2, Rl);
      const nx = Math.cos(th) * sl, ny = 1, nz = Math.sin(th) * sl, nl = Math.hypot(nx, ny, nz);
      P.push(Math.cos(th) * r, y, Math.sin(th) * r); N.push(nx / nl, ny / nl, nz / nl); U.push(i / seg * rep + off, s);
      const k = mix(0.45, 1.05, Math.pow(s, 0.8)) * mix(1.0, 0.8, t); C.push(k, k, k);
    }
    for (let j = 0; j < o.sl; j++) for (let i = 0; i < seg; i++) { const a = base + j * (seg + 1) + i, b = a + 1, c = a + seg + 1, d = c + 1; I.push(a, b, c, b, d, c); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); g.setIndex(I);
  g.computeBoundingSphere(); return g;
}
/* broad-leaved trees and bushes: the crown is a cloud of alpha-cut leaf-cluster cards; their normals point away from the middle of the crown so the light falls on it like on one round mass */
function leafCardTex() {
  const S = 256, c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d');
  g.strokeStyle = 'rgb(70,52,34)'; g.lineCap = 'round';
  for (let i = 0; i < 7; i++) { const a = Math.random() * 6.283; g.lineWidth = 2; g.beginPath(); g.moveTo(S / 2, S / 2); g.lineTo(S / 2 + Math.cos(a) * S * 0.36, S / 2 + Math.sin(a) * S * 0.36); g.stroke(); }
  for (let i = 0; i < 230; i++) {
    const r = Math.pow(Math.random(), 0.65) * S * 0.42, a = Math.random() * 6.283, x = S / 2 + Math.cos(a) * r, y = S / 2 + Math.sin(a) * r, la = a + (Math.random() - 0.5) * 1.4;
    const lit = 1 - r / (S * 0.42) * 0.35, L = (16 + Math.random() * 22) * lit, w = 6 + Math.random() * 4, l = 11 + Math.random() * 6;
    g.save(); g.translate(x, y); g.rotate(la);
    const gr = g.createLinearGradient(0, -w, 0, w); gr.addColorStop(0, `hsl(${88 + Math.random() * 22},${42 + Math.random() * 18}%,${L + 8}%)`); gr.addColorStop(1, `hsl(${92 + Math.random() * 20},${40 + Math.random() * 15}%,${L}%)`);
    g.fillStyle = gr; g.beginPath(); g.moveTo(-l, 0); g.quadraticCurveTo(0, -w, l, 0); g.quadraticCurveTo(0, w, -l, 0); g.fill();
    g.strokeStyle = `rgba(20,40,10,.35)`; g.lineWidth = 0.8; g.beginPath(); g.moveTo(-l, 0); g.lineTo(l, 0); g.stroke();
    g.restore();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = IS_TOUCH ? 2 : 8; return t;
}
function leafCardMat() {
  if (V.M.leafCard) return V.M.leafCard;
  const t = leafCardTex(), m = new THREE.MeshStandardMaterial({ map: t, vertexColors: true, roughness: 0.85, side: THREE.DoubleSide, alphaTest: 0.5 });
  m.alphaToCoverage = !IS_TOUCH;
  m.onBeforeCompile = sh => {                                        // keep the crown normal on both sides of a card (no flip for the back face)
    sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', 'float faceDirection = gl_FrontFacing ? 1.0 : - 1.0;\nvec3 normal = normalize( vNormal );\nvec3 nonPerturbedNormal = normal;');
  };
  V.M.leafDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: t, alphaTest: 0.5 });
  return (V.M.leafCard = m);
}
/* blobs: [x, y, z, r] spheres of the crown, cen = middle of the crown, dens = cards per square metre of blob cross-section */
function crownGeo(blobs, cen, o) {
  const P = [], N = [], U = [], C = [], I = [], seed = o.seed || 0; let q = 0;
  const rnd = () => { q++; return hash2(q * 1.731 + seed, q * 0.917 + seed * 3.1); };
  for (const [bx, by, bz, br] of blobs) {
    const n = Math.max(6, Math.round(br * br * o.dens));
    for (let k = 0; k < n; k++) {
      let dx, dy, dz; do { dx = rnd() * 2 - 1; dy = rnd() * 2 - 1; dz = rnd() * 2 - 1; } while (dx * dx + dy * dy + dz * dz > 1);
      const rr = Math.pow(dx * dx + dy * dy + dz * dz, 0.5), push = 0.55 + 0.45 * Math.pow(rr, 0.5), px = bx + dx * br * push, py = by + dy * br * push * 0.85, pz = bz + dz * br * push;
      const s = o.size * (0.75 + 0.5 * rnd());
      // the card faces roughly outwards, with a random tilt and spin
      let ox = px - cen[0], oy = (py - cen[1]) * 0.6 + 0.35, oz = pz - cen[2]; const ol = Math.hypot(ox, oy, oz) || 1; ox /= ol; oy /= ol; oz /= ol;
      let fx = ox + (rnd() - 0.5) * 1.6, fy = oy + (rnd() - 0.5) * 1.6, fz = oz + (rnd() - 0.5) * 1.6; const fl = Math.hypot(fx, fy, fz) || 1; fx /= fl; fy /= fl; fz /= fl;
      let ux = 0, uy = 1, uz = 0; if (Math.abs(fy) > 0.9) { ux = 1; uy = 0; }
      let ax = uy * fz - uz * fy, ay = uz * fx - ux * fz, az = ux * fy - uy * fx; const al = Math.hypot(ax, ay, az); ax /= al; ay /= al; az /= al;
      let bx2 = fy * az - fz * ay, by2 = fz * ax - fx * az, bz2 = fx * ay - fy * ax;
      const sp = rnd() * 6.283, cs = Math.cos(sp), sn = Math.sin(sp), Ax = ax * cs + bx2 * sn, Ay = ay * cs + by2 * sn, Az = az * cs + bz2 * sn, Bx = bx2 * cs - ax * sn, By = by2 * cs - ay * sn, Bz = bz2 * cs - az * sn;
      const deep = 0.45 + 0.55 * rr, k2 = deep * (0.75 + 0.35 * clamp((py - cen[1]) / 2.5 + 0.5, 0, 1)), base = P.length / 3;
      let nx = px - cen[0], ny = (py - cen[1]) + 0.5, nz = pz - cen[2]; const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
      for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const a = (u - 0.5) * s, b = (v - 0.5) * s;
        P.push(px + Ax * a + Bx * b, py + Ay * a + By * b, pz + Az * a + Bz * b); N.push(nx, ny, nz); U.push(u, v); C.push(k2, k2, k2);
      }
      I.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); g.setIndex(I);
  g.computeBoundingSphere(); return g;
}
function broadGeo() {
  const blobs = [[0, 4.6, 0, 1.75], [1.3, 4.0, 0.4, 1.3], [-1.2, 4.1, -0.5, 1.35], [0.2, 5.6, 0.9, 1.2], [-0.5, 4.4, 1.4, 1.25], [0.8, 5.1, -1.2, 1.15], [-1.4, 5.1, 0.7, 1.1], [0.1, 6.2, -0.2, 0.95]];
  return crownGeo(blobs, [0, 4.7, 0], { dens: IS_TOUCH ? 11 : 17, size: 1.45, seed: 2 });
}
function trunkGeo(variant) {
  const parts = [];
  const h = variant === 2 ? 3.8 : SPRUCE[variant].H * 0.8, tr = new THREE.CylinderGeometry(variant === 2 ? 0.16 : 0.035, variant === 2 ? 0.34 : 0.21, h + 0.4, 8, 4); jitter(tr, 0.05, variant * 3, true);
  parts.push({ geo: tr, matrix: new THREE.Matrix4().makeTranslation(0, h / 2 - 0.2, 0) });
  if (variant === 2) for (const [rz, ry] of [[0.7, 0.4], [-0.6, 2.4], [0.55, 4.3], [-0.5, 1.3]]) {
    const b = new THREE.CylinderGeometry(0.05, 0.1, 1.5, 6);
    const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0, ry, rz)); m.setPosition(0, 3.0, 0); parts.push({ geo: b, matrix: m });
  }
  return merge(parts);
}
const SPRUCE = [{ H: 8.0, R: 2.1 }, { H: 6.4, R: 2.3 }];
const foliageMat = v => v === 2 ? leafCardMat() : spruceMat();
let treeCache = null;
function treeParts() {
  if (treeCache) return treeCache;
  const q = IS_TOUCH ? { layers: 8, seg: 10, sl: 2 } : { layers: 11, seg: 16, sl: 3 };
  treeCache = [0, 1, 2].map(v => ({ foliage: v === 2 ? broadGeo() : spruceGeo(SPRUCE[v].H, SPRUCE[v].R, Object.assign({ seed: v }, q)), trunk: trunkGeo(v) }));
  return treeCache;
}
V.addTrees = function (group, list) {
  const parts = treeParts(), byV = [[], [], []];
  for (const t of list) byV[V.theme.snow ? t.n % 2 : t.n % 3].push(t);        // the snow map only has pines
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), pv = new THREE.Vector3(), c = new THREE.Color();
  byV.forEach((arr, v) => {
    if (!arr.length) return;
    const fol = new THREE.InstancedMesh(parts[v].foliage, foliageMat(v), arr.length), trk = new THREE.InstancedMesh(parts[v].trunk, V.M.bark, arr.length);
    arr.forEach((t, i) => {
      const sc = t.sc * (0.95 + hash2(t.x, t.z) * 0.3);
      e.set(0, hash2(t.z, t.x) * 6.28, 0); q.setFromEuler(e); s.set(sc, sc * (0.92 + hash2(t.x * 2, t.z) * 0.2), sc); pv.set(t.x, t.y || 0, t.z);
      m4.compose(pv, q, s); fol.setMatrixAt(i, m4); trk.setMatrixAt(i, m4);
      if (v === 2) c.setRGB(0.85 + hash2(t.x, 3) * 0.35, 0.9 + hash2(t.z, 5) * 0.25, 0.8 + hash2(t.x, t.z) * 0.3); else { const k = 0.85 + hash2(t.x, 3) * 0.3; c.setRGB(k * (0.95 + hash2(t.z, 5) * 0.1), k, k * (0.95 + hash2(t.x, t.z) * 0.1)); }
      fol.setColorAt(i, c);
    });
    fol.customDepthMaterial = v < 2 ? V.M.spruceDepth : V.M.leafDepth;
    fol.castShadow = trk.castShadow = true; fol.frustumCulled = trk.frustumCulled = false; group.add(trk, fol);
  });
};
V.treeStatic = function (variant, sc) {
  if (V.real && V.real.treeReady()) return V.real.treeStatic(variant, sc);
  const p = treeParts()[variant % 3], g = new THREE.Group();
  const f = new THREE.Mesh(p.foliage, foliageMat(variant % 3)), t = new THREE.Mesh(p.trunk, V.M.bark); f.castShadow = t.castShadow = true; f.customDepthMaterial = variant % 3 < 2 ? V.M.spruceDepth : V.M.leafDepth;
  g.add(t, f); g.scale.setScalar(sc); return g;
};
V.addForest = function (group, count) {
  const geo = V.forestGeo || (V.forestGeo = spruceGeo(8.0, 2.1, { seed: 7, layers: 10, seg: 10, sl: 2 })), arr = [];
  let guard = 0; while (arr.length < count && guard++ < count * 6) {
    const a = Math.random() * 6.283, r = Shared.HALF + 24 + Math.random() * 160, x = Math.cos(a) * r * 1.0, z = Math.sin(a) * r;
    if (Math.max(Math.abs(x), Math.abs(z)) < Shared.HALF + 20) continue;
    const h = V.theme.height(x, z); if (h > 60) continue; arr.push([x, h, z]);
  }
  const mesh = new THREE.InstancedMesh(geo, spruceMat(), arr.length), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), c = new THREE.Color();
  arr.forEach(([x, h, z], i) => {
    const sc = 2.2 + Math.random() * 3.2; e.set(0, Math.random() * 6.28, 0); q.setFromEuler(e); s.set(sc, sc * (0.9 + Math.random() * 0.4), sc);
    m4.compose(new THREE.Vector3(x, h - 0.3, z), q, s); mesh.setMatrixAt(i, m4);
    const k = 0.7 + Math.random() * 0.3; c.setRGB(k * 0.95, k, k * 0.95); mesh.setColorAt(i, c);
  });
  mesh.frustumCulled = false; group.add(mesh);
};

/* ---------- grass blades (instanced, swaying) ---------- */
V.addGrass = function (group, boxes, count) {
  const w = 0.42, h = 0.42, a = new THREE.PlaneGeometry(w, h); a.translate(0, h / 2, 0);
  const b = a.clone(); b.rotateY(Math.PI / 2);
  const geo = merge([{ geo: a }, { geo: b }]);
  const mat = new THREE.MeshLambertMaterial({ map: V.blade, alphaTest: 0.5, side: THREE.DoubleSide, vertexColors: false });
  mat.onBeforeCompile = sh => {
    sh.uniforms.uTime = V.timeU;
    sh.vertexShader = 'uniform float uTime;\n' + sh.vertexShader.replace('#include <begin_vertex>',
      `#include <begin_vertex>
       #ifdef USE_INSTANCING
       float sw = sin(uTime * 1.7 + instanceMatrix[3].x * 0.6 + instanceMatrix[3].z * 0.45) * 0.07 * uv.y;
       transformed.x += sw; transformed.z += sw * 0.6;
       #endif`);
  };
  const mesh = new THREE.InstancedMesh(geo, mat, count), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), c = new THREE.Color();
  let n = 0, guard = 0;
  while (n < count && guard++ < count * 8) {
    const x = (Math.random() - 0.5) * 118, z = (Math.random() - 0.5) * 118;
    const onRoad = Math.abs(x) < 4.5 || Math.abs(z) < 4.5 || (Math.abs(x) < 28 && Math.abs(z) > 44);
    if (onRoad && Math.random() < 0.9) continue;
    let bad = false;
    for (const bx of boxes) { if (bx.minY < 1 && x > bx.minX - 0.5 && x < bx.maxX + 0.5 && z > bx.minZ - 0.5 && z < bx.maxZ + 0.5) { bad = true; break; } }
    if (bad) continue;
    const sc = 0.6 + Math.random() * 1.0; e.set(0, Math.random() * 6.28, 0); q.setFromEuler(e); s.set(sc, sc * (0.7 + Math.random() * 0.8), sc);
    m4.compose(new THREE.Vector3(x, 0, z), q, s); mesh.setMatrixAt(n, m4);
    const k = 0.62 + Math.random() * 0.5; c.setRGB(k, k * (0.95 + Math.random() * 0.1), k * 0.72); mesh.setColorAt(n, c); n++;
  }
  mesh.count = n; mesh.frustumCulled = false; group.add(mesh);
};

/* ---------- small ground clutter: rocks + bushes (visual only) ---------- */
V.addClutter = function (group, boxes, trees) {
  const SNOWY = V.theme.snow, rockM = SNOWY ? V.M.rock : new THREE.MeshStandardMaterial({ map: V.T.conc.map, bumpMap: V.T.conc.bump, bumpScale: 0.6, color: lin(0xa8a49c), roughness: 1 });
  const rockG = new THREE.DodecahedronGeometry(0.3, 1); jitter(rockG, 0.25, 4, false);
  const bushG = crownGeo([[0, 0, 0, 0.62], [0.35, -0.05, 0.2, 0.45], [-0.3, -0.05, -0.2, 0.45]], [0, -0.25, 0], { dens: 32, size: 0.7, seed: 5 });
  const nR = IS_TOUCH ? 30 : 60, nB = SNOWY ? 0 : IS_TOUCH ? 14 : 26;
  const rocks = new THREE.InstancedMesh(rockG, rockM, nR), bushes = new THREE.InstancedMesh(bushG, leafCardMat(), nB); bushes.customDepthMaterial = V.M.leafDepth;
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), c = new THREE.Color();
  const free = (x, z, pad) => { for (const b of boxes) if (b.minY < 1 && x > b.minX - pad && x < b.maxX + pad && z > b.minZ - pad && z < b.maxZ + pad) return false; return Math.abs(x) > 5 && Math.abs(z) > 5; };
  const place = (mesh, n, sMin, sMax, yOff, near) => {
    let i = 0, g = 0;
    while (i < n && g++ < n * 60) {
      let x, z;
      if (near && Math.random() < 0.7) { const t = trees[(Math.random() * trees.length) | 0]; x = t.x + (Math.random() - 0.5) * 3.2; z = t.z + (Math.random() - 0.5) * 3.2; }
      else { x = (Math.random() - 0.5) * Shared.HALF * 1.87; z = (Math.random() - 0.5) * Shared.HALF * 1.87; }
      if (!free(x, z, near ? 0.3 : 0.15)) continue;
      const sc = sMin + Math.random() * (sMax - sMin); e.set(Math.random() * 0.4, Math.random() * 6.28, Math.random() * 0.4); q.setFromEuler(e); s.set(sc * (0.8 + Math.random() * 0.5), sc * (0.55 + Math.random() * 0.5), sc * (0.8 + Math.random() * 0.5));
      m4.compose(new THREE.Vector3(x, Shared.heightAt(x, z) + yOff * sc, z), q, s); mesh.setMatrixAt(i, m4);
      const k = 0.6 + Math.random() * 0.5; c.setRGB(k, k, k * 0.95); mesh.setColorAt(i, c); i++;
    }
    mesh.count = i; mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = false; group.add(mesh);
  };
  place(rocks, nR, 0.5, 1.5, 0.12, true);
  // bush uses vertex colours from leaf material -> give geometry a colour attribute
  if (nB) place(bushes, nB, 0.8, 1.5, 0.35, true);
};

/* ---------- props (match the collider boxes in shared.js) ---------- */
const CAR_COL = [0x8e2f2a, 0x3c5a78, 0x5a6544], BARREL_COL = [0xa83a2a, 0x2f5f8f, 0x5b6b3a, 0xb8892a];
function carMesh(b, v) {
  const L = Math.max(b.sx, b.sz), W = Math.min(b.sx, b.sz), g = new THREE.Group(), inner = new THREE.Group(); g.add(inner);
  const paint = new THREE.MeshStandardMaterial({ color: lin(CAR_COL[v % 3]), roughness: 0.5, metalness: 0.2 });
  const add = (w, h, d, m, x, y, z) => { const me = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); me.position.set(x, y, z); inner.add(me); return me; };
  add(L, 0.5, W, paint, 0, 0.58, 0); add(L * 0.98, 0.18, W * 0.96, V.M.dark, 0, 0.34, 0);
  add(L * 0.52, 0.5, W * 0.9, paint, -L * 0.04, 1.08, 0);
  add(L * 0.47, 0.34, W * 0.93, V.M.glass, -L * 0.04, 1.1, 0); add(L * 0.3, 0.34, W * 0.915, V.M.glass, -L * 0.04, 1.1, 0).scale.x = 1.5;
  add(L * 0.55, 0.06, W * 0.92, paint, -L * 0.04, 1.36, 0);
  const hl = new THREE.MeshBasicMaterial({ color: 0xfff1c8 }), tl = new THREE.MeshBasicMaterial({ color: 0x8a1010 });
  add(0.05, 0.14, W * 0.7, hl, L / 2, 0.62, 0); add(0.05, 0.12, W * 0.7, tl, -L / 2, 0.66, 0);
  add(0.1, 0.16, W * 1.0, V.M.metal, L / 2 - 0.02, 0.36, 0); add(0.1, 0.16, W * 1.0, V.M.metal, -L / 2 + 0.02, 0.36, 0);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) { const w = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.24, 14), V.M.rubber); w.rotation.x = Math.PI / 2; w.position.set(sx * L * 0.31, 0.34, sz * (W / 2 - 0.05)); inner.add(w); }
  if (b.sz > b.sx) inner.rotation.y = Math.PI / 2; return shadowed(g);
}
function barrelMesh(b, v) {
  const g = new THREE.Group(), col = lin(BARREL_COL[v % 4]);
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.29, 0.29, 0.92, 16), new THREE.MeshStandardMaterial({ map: V.barrelMap, color: col, roughness: 0.55, metalness: 0.35 })); body.position.y = 0.46; g.add(body);
  for (const y of [0.12, 0.46, 0.8]) { const r = new THREE.Mesh(new THREE.TorusGeometry(0.295, 0.016, 6, 18), V.M.metal); r.rotation.x = Math.PI / 2; r.position.y = y; g.add(r); }
  const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 0.03, 16), V.M.metal); lid.position.y = 0.93; g.add(lid);
  g.rotation.y = hash2(b.cx, b.cz) * 6; return shadowed(g);
}
function acMesh(b) {
  const g = new THREE.Group(), h = b.top - b.minY;
  const body = new THREE.Mesh(new THREE.BoxGeometry(b.sx, h, b.sz), V.M.frame); body.position.y = h / 2; g.add(body);
  const fan = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.04, 20), V.M.dark); fan.position.set(0, h + 0.02, 0); g.add(fan);
  const grille = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.025, 6, 20), V.M.metal); grille.rotation.x = Math.PI / 2; grille.position.y = h + 0.03; g.add(grille);
  return shadowed(g);
}
function jerseyMesh(b) {
  const L = Math.max(b.sx, b.sz), sh = new THREE.Shape();
  sh.moveTo(-0.35, 0); sh.lineTo(0.35, 0); sh.lineTo(0.35, 0.2); sh.lineTo(0.17, 0.65); sh.lineTo(0.12, 1.0); sh.lineTo(-0.12, 1.0); sh.lineTo(-0.17, 0.65); sh.lineTo(-0.35, 0.2); sh.closePath();
  const geo = new THREE.ExtrudeGeometry(sh, { depth: L, bevelEnabled: false }); geo.translate(0, 0, -L / 2);
  const m = new THREE.Mesh(geo, V.M.jersey), g = new THREE.Group(); g.add(m); if (b.sx > b.sz) g.rotation.y = Math.PI / 2; return shadowed(g);
}
function boulderMesh(b, v) {
  const g = new THREE.Group(), H = b.top - b.minY, geo = new THREE.IcosahedronGeometry(1, 2); jitter(geo, 0.2, v * 13 + 5, false);
  const rock = new THREE.Mesh(geo, V.M.rock); rock.scale.set(b.sx * 0.56, H * 0.56, b.sz * 0.56); rock.position.y = H * 0.44; rock.rotation.y = hash2(b.cx, b.cz) * 6; g.add(rock);
  if (!V.theme.snow) return shadowed(g);
  const cap = new THREE.Mesh(geo, V.M.snowb); cap.scale.set(b.sx * 0.4, H * 0.2, b.sz * 0.4); cap.position.y = H * 0.84; cap.rotation.y = rock.rotation.y; g.add(cap);
  return shadowed(g);
}
function bermMesh(b) {                                               // a snow wall: rounded on top, like a drift (the collision box is the bounding box of this shape)
  const L = Math.max(b.sx, b.sz), W = Math.min(b.sx, b.sz), H = b.top - b.minY, sh = new THREE.Shape(), n = 22;
  for (let i = 0; i <= n; i++) { const a = Math.PI * i / n, cx = Math.cos(a), cy = Math.sin(a), x = Math.sign(cx) * Math.pow(Math.abs(cx), 0.45) * W / 2, y = Math.pow(cy, 0.45) * H; if (i === 0) sh.moveTo(x, 0); else sh.lineTo(x, y); }
  sh.lineTo(-W / 2, -0.4); sh.lineTo(W / 2, -0.4); sh.closePath();
  const geo = new THREE.ExtrudeGeometry(sh, { depth: L, bevelEnabled: false, steps: 1 }); geo.translate(0, 0, -L / 2);
  if (!V.M.berm) { const m = std(V.T.snow, { bumpScale: 0.2, roughness: 0.95 }); m.map = V.T.snow.map.clone(); m.bumpMap = V.T.snow.bump.clone(); for (const t of [m.map, m.bumpMap]) { t.repeat.set(0.25, 0.25); t.needsUpdate = true; } V.M.berm = m; }
  const m = new THREE.Mesh(geo, V.M.berm), g = new THREE.Group(); g.add(m); if (b.sx > b.sz) g.rotation.y = Math.PI / 2; return shadowed(g);
}
const PROPS = { car: carMesh, barrel: barrelMesh, ac: acMesh, jersey: jerseyMesh, rock: boulderMesh, snowb: bermMesh };

V.mesh = function (b) {
  const key = b.mat ? b.mat.replace(/\d+$/, '') : '';
  const re = V.real && V.real.mesh(b); if (re) return re;
  if (PROPS[key]) { const o = PROPS[key](b, parseInt((b.mat.match(/\d+$/) || [0])[0], 10)); o.position.set(b.cx, b.minY, b.cz); return o; }
  const sh = b.top - b.minY, geo = new THREE.BoxGeometry(b.sx, sh, b.sz); scaleUV(geo, b.sx, sh, b.sz, b.tile);
  const m = new THREE.Mesh(geo, V.M[b.mat]); m.position.set(b.cx, b.minY + sh / 2, b.cz); m.castShadow = true; m.receiveShadow = true; return m;
};

/* ---------- round logs: every 'log' wall box becomes a stack of real logs (rows on a fixed height grid so neighbouring pieces line up),
   wall ends that meet another wall at a corner stick out like a notched log cabin, posts become upright logs, exposed tops get a ridge of snow ---------- */
function stretchNoise(S, gx, gy) {                                   // tileable noise with gx cells across and gy cells down (streaks)
  const L = new Float32Array(gx * gy); for (let i = 0; i < L.length; i++) L[i] = Math.random();
  const out = new Float32Array(S * S);
  for (let y = 0; y < S; y++) {
    const fy = y / S * gy, iy = fy | 0, ty = fy - iy, sy = ty * ty * (3 - 2 * ty), y0 = (iy % gy) * gx, y1 = ((iy + 1) % gy) * gx;
    for (let x = 0; x < S; x++) {
      const fx = x / S * gx, ix = fx | 0, tx = fx - ix, sx = tx * tx * (3 - 2 * tx), x0 = ix % gx, x1 = (ix + 1) % gx;
      const a = L[y0 + x0], b = L[y0 + x1], c = L[y1 + x0], d = L[y1 + x1]; out[y * S + x] = a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
    }
  }
  return out;
}
function roundLogTex() {                                             // x = along the log, y = around it
  const S = TS, n1 = stretchNoise(S, 3, 24), n2 = stretchNoise(S, 6, 90), n3 = fbm(S, 16, 3);
  const c = canvasFrom(S, (d, s) => {
    for (let i = 0; i < s * s; i++) {
      const t = n1[i] * 0.5 + n2[i] * 0.35 + n3[i] * 0.15, grey = sstep(0.55, 0.85, n3[i]) * 0.35, k = 0.78 + t * 0.42;
      d[i * 4] = mix(112, 128, grey) * k; d[i * 4 + 1] = mix(80, 112, grey) * k; d[i * 4 + 2] = mix(54, 92, grey) * k; d[i * 4 + 3] = 255;
    }
  }, (g, s) => {
    g.lineCap = 'round';
    for (let k = 0; k < 40; k++) {                                   // drying cracks along the grain
      let x = Math.random() * s, y = Math.random() * s; const len = 40 + Math.random() * 220;
      g.strokeStyle = `rgba(38,24,14,${0.45 + Math.random() * 0.4})`; g.lineWidth = 0.8 + Math.random() * 1.4; g.beginPath(); g.moveTo(x, y);
      for (let q = 0; q < len; q += 12) { x += 12; y += (Math.random() - 0.5) * 2.5; g.lineTo(x, y); }
      g.stroke();
    }
    for (let k = 0; k < 7; k++) {                                    // knots
      const x = Math.random() * s, y = Math.random() * s, r = 2 + Math.random() * 3, gr = g.createRadialGradient(x, y, 0, x, y, r * 1.8);
      gr.addColorStop(0, 'rgba(52,32,18,.8)'); gr.addColorStop(1, 'rgba(52,32,18,0)'); g.fillStyle = gr; g.beginPath(); g.ellipse(x, y, r * 2.2, r * 1.3, 0, 0, 6.283); g.fill();
    }
  });
  const map = tex(c), bc = document.createElement('canvas'); bc.width = bc.height = S; const bg = bc.getContext('2d'); bg.filter = 'grayscale(1)'; bg.drawImage(c, 0, 0);
  return { map, bump: tex(bc, false) };
}
function logMats() {
  if (V.M.logR) return;
  const t = roundLogTex();
  V.M.logR = new THREE.MeshStandardMaterial({ map: t.map, bumpMap: t.bump, bumpScale: 0.9, roughness: 0.9, vertexColors: true });
  V.M.trim = std(V.T.plank, { color: lin(0x6e5a48), bumpScale: 0.4, roughness: 0.85 });
  V.M.stone = std(boulderTex(), { bumpScale: 1.0, roughness: 1, color: lin(0xd4d0cc) });
}
function meshBuf() {
  const B = { P: [], N: [], U: [], C: [], I: [] };
  B.geo = () => {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(B.P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(B.N, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(B.U, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(B.C, 3)); g.setIndex(B.I); g.computeBoundingSphere(); return g;
  };
  return B;
}
/* an (elliptic) log along axis ax ('x', 'z' or 'y') from a0 to a1; c1/c2 = centre in the two other axes (for 'x': y, z; 'z': y, x; 'y': x, z), r1/r2 the radii there.
   th0..th1 = the part of the circle (half a log for snow ridges), caps = draw the end discs */
function logInto(B, ax, a0, a1, c1, c2, r1, r2, o) {
  const seg = o.seg, ls = Math.max(1, Math.round((a1 - a0) / 1.6)), th0 = o.th0 == null ? -Math.PI / 2 : o.th0, th1 = o.th1 == null ? th0 + 6.2832 : o.th1, full = th1 - th0 > 6.2, tint = o.tint || [1, 1, 1], uo = o.uo || 0;
  const put = (a, dp, dq, nA, nP, nQ, u, v, k) => {                // the 'x' frame (a, p, q) = (x, y, z), turned (a proper rotation, so the winding stays right) for the other axes
    if (ax === 'x') { B.P.push(a, c1 + dp, c2 + dq); B.N.push(nA, nP, nQ); } else if (ax === 'z') { B.P.push(c2 - dq, c1 + dp, a); B.N.push(-nQ, nP, nA); } else { B.P.push(c1 - dp, a, c2 + dq); B.N.push(-nP, nA, nQ); }
    B.U.push(u, v); B.C.push(tint[0] * k, tint[1] * k, tint[2] * k);
  };
  const base = B.P.length / 3, ring = seg + 1;
  for (let j = 0; j <= ls; j++) {
    const s = j / ls, a = a0 + (a1 - a0) * s, w = 1 + (o.wob ? (hash2(a * 3.1 + c1, c2 * 2.3) - 0.5) * 0.07 : 0);
    for (let i = 0; i <= seg; i++) {
      const th = th0 + (th1 - th0) * i / seg, cs = Math.cos(th), sn = Math.sin(th), nl = Math.hypot(sn / r1, cs / r2);
      put(a, r1 * sn * w, r2 * cs * w, 0, sn / r1 / nl, cs / r2 / nl, (a - a0) / 2.4 + uo, full ? i / seg : 0.5 + 0.5 * cs, 1);
    }
  }
  for (let j = 0; j < ls; j++) for (let i = 0; i < seg; i++) { const p = base + j * ring + i, q = p + ring; B.I.push(p, q, p + 1, p + 1, q, q + 1); }
  if (o.caps) for (const [a, dir] of [[a0, -1], [a1, 1]]) {         // end discs: light end grain with a darker rim
    const ce = B.P.length / 3; put(a, 0, 0, dir, 0, 0, uo + 0.3, 0.5, 0.85);
    for (let i = 0; i <= seg; i++) { const th = th0 + (th1 - th0) * i / seg; put(a, r1 * Math.sin(th), r2 * Math.cos(th), dir, 0, 0, uo + 0.3, 0.5, 0.6); }
    for (let i = 0; i < seg; i++) { if (dir > 0) B.I.push(ce, ce + 2 + i, ce + 1 + i); else B.I.push(ce, ce + 1 + i, ce + 2 + i); }
  }
}
V.addLogs = function (group, list) {
  logMats();
  const done = new Set(), logs = list.filter(b => b.visual && b.mat === 'log'), B = meshBuf(), Sn = meshBuf(), SP = 3.2 / 9, EXT = 0.3, seg = IS_TOUCH ? 7 : 11;
  const info = logs.map(b => { const ax = b.sx >= b.sz ? 'x' : 'z'; return { b, ax, a0: ax === 'x' ? b.minX : b.minZ, a1: ax === 'x' ? b.maxX : b.maxZ, c: ax === 'x' ? b.cz : b.cx, T: ax === 'x' ? b.sz : b.sx }; });
  const cornerEnd = (w, ae, dir) => {                                // a perpendicular wall at this end? -> the log runs through it and sticks out
    for (const p of info) {
      if (p === w || p.ax === w.ax || p.b.minY >= w.b.top - 0.05 || p.b.top <= w.b.minY + 0.05) continue;
      if (Math.abs(p.c - ae) <= p.T / 2 + 0.05 && w.c >= p.a0 - 0.05 && w.c <= p.a1 + 0.05) return p.c + dir * (p.T / 2 + EXT);
    }
    return ae;
  };
  const above = b => list.some(p => p !== b && p.mat && p.visual !== false && p.minY >= b.top - 0.35 && p.minY <= b.top + 0.6 && p.minX < b.maxX - 0.05 && p.maxX > b.minX + 0.05 && p.minZ < b.maxZ - 0.05 && p.maxZ > b.minZ + 0.05);
  for (const w of info) {
    const b = w.b, h = b.top - b.minY;
    done.add(b);
    if (Math.max(b.sx, b.sz) < 1.3 * Math.min(b.sx, b.sz) && h > 1.5 * b.sx) {                       // a post: one upright log
      const r = Math.min(b.sx, b.sz) / 2; logInto(B, 'y', b.minY, b.top, b.cx, b.cz, r, r, { seg, caps: true, tint: [0.92, 0.9, 0.88] });
      if (!above(b)) logInto(Sn, 'y', b.top - 0.02, b.top + 0.1, b.cx, b.cz, r + 0.03, r + 0.03, { seg, caps: true });
      continue;
    }
    const c0 = cornerEnd(w, w.a0, -1), c1 = cornerEnd(w, w.a1, 1);
    for (let k = Math.floor(b.minY / SP + 1e-6); k * SP < b.top - 1e-6; k++) {
      const y0 = Math.max(b.minY, k * SP), y1 = Math.min(b.top, (k + 1) * SP); if (y1 - y0 < 0.05) continue;
      const low = y1 < 0.45 && b.minY < 0.05, a0 = low ? w.a0 : c0, a1 = low ? w.a1 : c1;
      const hh = hash2(w.c * 1.7 + k, w.a0 * 0.9), tn = 0.8 + hh * 0.3, j = (a0 !== w.a0 || a1 !== w.a1) ? (hash2(k, w.c) - 0.5) * 0.12 : 0;   // corner logs: ends a bit uneven
      logInto(B, w.ax, a0 - (a0 !== w.a0 ? j : 0), a1 + (a1 !== w.a1 ? j : 0), (y0 + y1) / 2, w.c, (y1 - y0) / 2 * 1.16, w.T / 2 * (0.97 + 0.06 * hh),
        { seg, caps: true, wob: true, uo: hh * 7, tint: [tn, tn * (0.97 + 0.05 * hash2(k, w.a1)), tn * 0.95] });
    }
    if (!above(b)) logInto(Sn, w.ax, c0 + 0.05, c1 - 0.05, b.top - 0.03, w.c, 0.13, w.T / 2 + 0.06, { seg, th0: 0, th1: Math.PI, caps: true });
  }
  const m = new THREE.Mesh(B.geo(), V.M.logR); m.castShadow = m.receiveShadow = true; group.add(m);
  const s = new THREE.Mesh(Sn.geo(), V.M.snowb); s.castShadow = s.receiveShadow = true; group.add(s);
  return done;
};

/* ---------- the rock walls around the snow valley: a real rock face (displaced, leaning back a little, ledges) with a snowy top that runs back into the mountains.
   Visual only: the collision box of each wall stays where it was, the rock never comes inside it. Snow lies on every surface that faces up (shader). ---------- */
function snowCover(mat, mask, lo, hi, scale) {
  mat.onBeforeCompile = sh => {
    sh.uniforms.snowMask = { value: mask };
    sh.fragmentShader = 'uniform sampler2D snowMask;\n' + sh.fragmentShader.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      { vec3 upV = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
        float m = texture2D(snowMask, vMapUv * ${scale.toFixed(3)}).r;
        float sn = smoothstep(${lo.toFixed(3)}, ${hi.toFixed(3)}, dot(normalize(vNormal), upV) + (m - 0.5) * 0.7);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.9, 0.96), sn); roughnessFactor = mix(roughnessFactor, 0.85, sn); }`);
  };
  return mat;
}
V.addCliffs = function (group) {
  const HL = Shared.HALF, F = 20, T = 9, step = IS_TOUCH ? 2.0 : 1.2, a0 = -HL - 14, nA = Math.ceil((2 * HL + 28) / step);
  if (!V.M.cliffR) {
    const f = fbm(256, 6, 4), mask = grayBump(256, i => f[i]);
    V.M.cliffR = snowCover(new THREE.MeshStandardMaterial({ map: V.M.rock.map, bumpMap: V.M.rock.bumpMap, bumpScale: 0.7, roughness: 1, color: lin(0xc8c6c4) }), mask, 0.45, 0.62, 0.25);
  }
  for (let side = 0; side < 4; side++) {
    const P = [], U = [], I = [], sd = side * 17.3, cols = nA + 1, rows = F + T + 1;
    for (let i = 0; i <= nA; i++) {
      const a = a0 + i * step, topH = 12.6 + 3.2 * fbm2(a * 0.025 + sd, 3.1, 3) + 1.5 * fbm2(a * 0.11, sd, 2);
      let o = 0, y = 0, arc = 0, px = 0, py = 0;
      for (let j = 0; j < rows; j++) {
        if (j <= F) {                                                // the rock face, bottom (below the ground) to top
          const s = j / F; y = mix(-1.5, topH, s);
          const n1 = fbm2(a * 0.06 + sd, y * 0.09, 4), n2 = fbm2(a * 0.23, y * 0.35 + sd, 2), ledge = Math.pow(Math.abs(Math.sin(y * 0.55 + n1 * 4)), 6);
          const n3 = fbm2(a * 0.6 + sd, y * 0.5, 2);
          o = 0.15 + 2.4 * n1 + 1.1 * n2 + 0.35 * n3 + 0.8 * ledge * fbm2(a * 0.05, y * 0.2 + sd, 2) * 2 + s * s * 2.2;
        } else {                                                     // the top: back into the mountains
          const s = (j - F) / T, k = s * s; o = o + mix(1.2, 4.5, s); y = topH + 0.6 + (fbm2(a * 0.05 + sd, o * 0.07, 3) - 0.5) * 3 + k * 6;
        }
        if (j > 0) arc += Math.hypot(o - px, y - py); px = o; py = y;
        let x, z;
        if (side === 0) { x = a; z = -HL - o; } else if (side === 1) { x = -a; z = HL + o; } else if (side === 2) { x = -HL - o; z = -a; } else { x = HL + o; z = a; }
        P.push(x, y, z); U.push(a / 10, arc / 10);
      }
    }
    for (let i = 0; i < nA; i++) for (let j = 0; j < rows - 1; j++) { const p = i * rows + j, q = p + rows; I.push(p, q, p + 1, q, q + 1, p + 1); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); g.setIndex(I); g.computeVertexNormals();
    const m = new THREE.Mesh(g, V.M.cliffR); m.castShadow = m.receiveShadow = true; group.add(m);
  }
};

/* ---------- building details: windows + perimeter coping ---------- */
/* a railing, drawn from the two ends of its handrail r = { x1, z1, y1, x2, z2, y2 }: a wooden handrail on wooden posts with a cap, a bottom and a middle rail and thin round-ish dark iron bars between them.
   The handrail is parallel to the steps (it slopes along a flight); the bars stand on the steps (their foot is hidden in them). */
function railing(trim, iron, bx, r) {
  const RH = 1.0, dx = r.x2 - r.x1, dy = r.y2 - r.y1, dz = r.z2 - r.z1, len = Math.hypot(dx, dy, dz), hl = Math.hypot(dx, dz), sloped = Math.abs(dy) > 0.05, bury = sloped ? 0.34 : 0.12;
  if (len < 0.3) return;
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), new THREE.Vector3(dx / len, dy / len, dz / len));
  const at = (u, off) => [r.x1 + dx * u, r.y1 + dy * u + off, r.z1 + dz * u];
  const bar = (arr, u0, u1, off, th, wd) => {                                   // a bar along the line from u0 to u1 (0..1), off = height relative to the handrail top
    const a = at(u0, off), b = at(u1, off), l = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), g = new THREE.BoxGeometry(l, th, wd);
    V.scaleUV(g, l, th, wd, 1);
    arr.push({ geo: g, matrix: new THREE.Matrix4().compose(new THREE.Vector3((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2), q, new THREE.Vector3(1, 1, 1)) });
  };
  bar(trim, 0, 1, -0.04, 0.07, 0.11);                                           // handrail
  bar(iron, 0, 1, -0.5, 0.035, 0.035);                                          // middle rail
  bar(iron, 0, 1, -RH + 0.16, 0.04, 0.05);                                      // bottom rail
  const nb = Math.max(2, Math.round(hl / 0.2));
  for (let k = 0; k <= nb; k++) {                                               // bars
    const u = k / nb, p = at(u, 0), top = p[1] - 0.06, bot = p[1] - RH - bury;
    bx(iron, p[0], (top + bot) / 2, p[2], 0.028, top - bot, 0.028, 1);
  }
  const np = Math.max(1, Math.round(hl / 1.4));
  for (let k = 0; k <= np; k++) {                                               // posts with a cap
    const u = k / np, p = at(u, 0), top = p[1] + 0.03, bot = p[1] - RH - bury;
    bx(trim, p[0], (top + bot) / 2, p[2], 0.1, top - bot, 0.1, 1); bx(trim, p[0], top + 0.025, p[2], 0.15, 0.05, 0.15, 1);
  }
}
/* trims of the houses with floors (and the log cabins of Snow Valley; `own` = other materials, for the brick houses of Depot): frames around every window / door (both faces), a plank band at every floor line and a cornice under the roof, a stone plinth at the bottom */
function houseDecor(group, list, own) {
  if (!own) logMats();
  const trim = [], stone = [], floor = [], iron = [];
  const bx = (arr, cx, cy, cz, sx, sy, sz, tile) => { const g = new THREE.BoxGeometry(sx, sy, sz); scaleUV(g, sx, sy, sz, tile); g.translate(cx, cy, cz); arr.push({ geo: g }); };
  const sideBox = (arr, alongX, line, a, e, out, y, h, dep, tile) => { const c = (a + e) / 2, l = e - a; if (l < 0.05) return; if (alongX) bx(arr, c, y, line + out, l, h, dep, tile); else bx(arr, line + out, y, c, dep, h, l, tile); };
  for (const b of list) {
    const tall = b.kind === 'tall', t = b.t, x0 = b.cx - b.w / 2, x1 = b.cx + b.w / 2, z0 = b.cz - b.d / 2, z1 = b.cz + b.d / 2;
    const sides = [[true, z0, -1, x0, x1], [true, z1, 1, x0, x1], [false, x0, -1, z0, z1], [false, x1, 1, z0, z1]];
    const doors = [];
    if (!own) bx(floor, b.cx, 0.012, b.cz, b.w - t, 0.03, b.d - t, 1.5);                  // wooden floor inside
    for (const r of b.rails || []) railing(trim, iron, bx, r);                   // stair / stair-well railings (the collision boxes of them are invisible)
    if (tall) {
      for (const o of b.ops) {
        const door = o.y0 < 0.5; if (door) doors.push(o);
        for (const sd of [-1, 1]) {
          const P = (al, y, sa, sy, dep, out) => o.alongX ? bx(trim, o.x + al, y, o.z + sd * (t / 2 + out), sa, sy, dep, 1) : bx(trim, o.x + sd * (t / 2 + out), y, o.z + al, dep, sy, sa, 1);
          P(-(o.w / 2 + 0.08), (o.y0 + o.y1) / 2 + 0.05, 0.16, o.y1 - o.y0 + 0.1, 0.1, 0.04); P(o.w / 2 + 0.08, (o.y0 + o.y1) / 2 + 0.05, 0.16, o.y1 - o.y0 + 0.1, 0.1, 0.04);
          P(0, o.y1 + 0.1, o.w + 0.36, 0.2, 0.12, 0.05);
          if (!door) P(0, o.y0 - 0.05, o.w + 0.4, 0.1, 0.26, 0.08);
        }
      }
      for (let k = 1; k <= b.F; k++) {                              // floor bands + cornice (log houses: stop short of the corners, where the log ends cross)
        const y = k * b.fh - 0.04, h = k === b.F ? 0.36 : 0.24;
        const m = own ? 0 : t, c = own ? 0.1 : 0;                    // (brick: right round the corner)
        for (const [ax, line, sg, a, e] of sides) sideBox(trim, ax, line, a - t / 2 + m - (ax ? c : 0), e + t / 2 - m + (ax ? c : 0), sg * (t / 2 + 0.05), y, h, 0.1, 1);
      }
    } else for (const [ax, line, , ,] of sides) { const gs = ax ? (line === z0 ? b.N : b.S) : (line === x0 ? b.W : b.E); for (const gp of gs) doors.push({ alongX: ax, x: ax ? (gp[0] + gp[1]) / 2 : line, z: ax ? line : (gp[0] + gp[1]) / 2, w: gp[1] - gp[0] }); }
    for (const [ax, line, sg, a, e] of sides) {                     // stone plinth, open at the doors
      const gaps = doors.filter(o => o.alongX === ax && Math.abs((ax ? o.z : o.x) - line) < 0.2).map(o => { const c = ax ? o.x : o.z; return [c - o.w / 2, c + o.w / 2]; }).sort((p, q) => p[0] - q[0]);
      let cur = a - t / 2 - 0.14; const end = e + t / 2 + 0.14;
      for (const [p, q] of gaps) { sideBox(stone, ax, line, cur, p, sg * (t / 2 + 0.05), 0.1, 0.7, 0.2, 1.2); cur = q; }
      sideBox(stone, ax, line, cur, end, sg * (t / 2 + 0.05), 0.1, 0.7, 0.2, 1.2);
    }
  }
  const Q = own || { trim: V.M.trim, stone: V.M.stone, iron: V.M.dark }; for (const [arr, m] of [[trim, Q.trim], [stone, Q.stone], [floor, V.M.wood], [iron, Q.iron]]) if (arr.length) { const me = new THREE.Mesh(merge(arr), m); me.castShadow = me.receiveShadow = true; group.add(me); }
}
V.decorBuildings = function (group, list) {
  if (V.theme.snow) houseDecor(group, list); else if (list.some(b => b.kind === 'tall')) houseDecor(group, list.filter(b => b.kind === 'tall'), { trim: V.M.frame, stone: V.M.conc, iron: V.M.metal });
  list = list.filter(b => b.kind !== 'tall');
  const M = V.M, g = new THREE.BoxGeometry(1, 1, 1), FR = V.theme.snow ? (logMats(), M.trim) : M.frame;
  const box = (w, h, d, m, x, y, z) => { const me = new THREE.Mesh(g, m); me.scale.set(w, h, d); me.position.set(x, y, z); me.castShadow = true; me.receiveShadow = true; group.add(me); };
  for (const b of list) {
    const sides = [
      { ax: 'x', fixed: b.cz - b.d / 2, out: -1, a: b.cx - b.w / 2, e: b.cx + b.w / 2, gaps: b.N },
      { ax: 'x', fixed: b.cz + b.d / 2, out: 1, a: b.cx - b.w / 2, e: b.cx + b.w / 2, gaps: b.S },
      { ax: 'z', fixed: b.cx - b.w / 2, out: -1, a: b.cz - b.d / 2, e: b.cz + b.d / 2, gaps: b.W },
      { ax: 'z', fixed: b.cx + b.w / 2, out: 1, a: b.cz - b.d / 2, e: b.cz + b.d / 2, gaps: b.E },
    ];
    for (const s of sides) {
      const span = s.e - s.a - 3.6, n = Math.max(0, Math.floor(span / 3.4));
      for (let i = 0; i < n; i++) {
        const c = s.a + 1.8 + span * (i + 0.5) / n;
        if (s.gaps.some(gp => c > gp[0] - 1.7 && c < gp[1] + 1.7)) continue;
        const o = b.t / 2, wy = 1.95, along = s.ax === 'x';
        const P = (dist, w, h, d, m, y) => along ? box(w, h, d, m, c, y, s.fixed + s.out * dist) : box(d, h, w, m, s.fixed + s.out * dist, y, c);
        P(o + 0.04, 1.6, 1.4, 0.08, FR, wy);                 // frame (border visible around the glass)
        P(o + 0.085, 1.2, 1.0, 0.05, M.glass, wy);             // glass (in front of the frame plate)
        P(o + 0.1, 0.07, 1.0, 0.07, FR, wy);                   // vertical mullion
        P(o + 0.1, 1.2, 0.07, 0.07, FR, wy);                   // horizontal mullion
        P(o + 0.13, 1.8, 0.09, 0.3, FR, wy - 0.76);            // sill
      }
    }
  }
  // perimeter wall coping (concrete walls only)
  if (V.theme.coping) { const HL = Shared.HALF, cap = (x, z, sx, sz) => box(sx, 0.25, sz, M.conc, x, 6.12, z); for (const q of [-1, 1]) { cap(0, q * (HL + 0.5), HL * 2 + 4, 1.5); cap(q * (HL + 0.5), 0, 1.5, HL * 2 + 2); } }
};

const _cd = new THREE.Vector3(), _sd = new THREE.Vector3();
V.update = function (t, camera) {
  V.timeU.value = t; if (!V.sky) return; V.sky.position.copy(camera.position);
  if (V.snowfall && V.snowfall.pts.visible) V.snowfall.update(camera);
  if (V.sunGlow) {                                 // glow flares up when you look at the sun
    _sd.copy(V.SUN).normalize(); V.sunGlow.position.copy(camera.position).addScaledVector(_sd, 440);
    camera.getWorldDirection(_cd); const f = Math.max(0, _cd.dot(_sd));
    V.sunGlow.material.opacity = V.glowBase * (0.4 + 0.6 * f * f * f); V.sunGlow.scale.setScalar(150 + 140 * f * f * f);
  }
};
return V;
})();
