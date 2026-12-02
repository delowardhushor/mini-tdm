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
  if (srgb) t.encoding = THREE.sRGBEncoding; return t;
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
  const t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; return t;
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
  ['#a8392b', '#2f5f8f', '#3d7a4a', '#c88a2b', '#6d6d72'].forEach((c, i) => { const t = containerTex(c, i); M['cont' + i] = std(t, { roughness: 0.7, metalness: 0.05, bumpScale: 0.6 }); });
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
    uniforms: { sunDir: { value: V.SUN.clone().normalize() }, time: V.timeU },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = position; vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }',
    fragmentShader: `
      varying vec3 vDir; uniform vec3 sunDir; uniform float time;
      float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }
      float fbm(vec2 p){ float a = 0.5, s = 0.0; for(int i = 0; i < 5; i++){ s += a * n2(p); p *= 2.03; a *= 0.5; } return s; }
      void main(){
        vec3 d = normalize(vDir); float h = clamp(d.y, 0.0, 1.0);
        vec3 horizon = vec3(0.74, 0.82, 0.87), zenith = vec3(0.18, 0.40, 0.74);
        vec3 col = mix(horizon, zenith, pow(h, 0.5));
        float s = max(dot(d, normalize(sunDir)), 0.0);
        col += vec3(1.0, 0.82, 0.55) * (pow(s, 600.0) * 3.0 + pow(s, 14.0) * 0.22 + pow(s, 3.0) * 0.06);
        if (d.y > 0.0) {
          vec2 uv = d.xz / (d.y + 0.22) * 0.8 + vec2(time * 0.006, time * 0.002);
          float c = smoothstep(0.50, 0.82, fbm(uv * 1.5));
          float shade = fbm(uv * 1.5 + vec2(0.07, 0.05));
          vec3 cc = mix(vec3(1.0), vec3(0.66, 0.72, 0.82), clamp((c - shade) * 3.0 + 0.2, 0.0, 1.0));
          col = mix(col, cc, c * smoothstep(0.0, 0.18, d.y) * 0.92);
        }
        col = mix(col, horizon * 0.92, smoothstep(0.0, -0.12, d.y));
        col = pow(col, vec3(2.2));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <encodings_fragment>
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(500, 32, 16), mat);
  sky.frustumCulled = false; sky.renderOrder = -1000; scene.add(sky); V.sky = sky;
  const gc = document.createElement('canvas'); gc.width = gc.height = 128; const g = gc.getContext('2d'), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.08, 'rgba(255,245,215,0.9)'); gr.addColorStop(0.25, 'rgba(255,215,150,0.35)'); gr.addColorStop(0.6, 'rgba(255,190,120,0.08)'); gr.addColorStop(1, 'rgba(255,170,100,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(gc), color: 0xffe2a8, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, opacity: 0.6 }));
  glow.scale.setScalar(150); glow.renderOrder = -999; scene.add(glow); V.sunGlow = glow; V.glowBase = 0.6;      // sun glow follows the sun on the sky dome
  return sky;
};
V.rays = 0.8;                                   // strength of the light-shaft overlay (client.js updateRays)
V.horizonLinear = () => new THREE.Color(0.74 * 0.92, 0.82 * 0.92, 0.87 * 0.92).convertSRGBToLinear();

/* ---------- terrain (flat arena + hills outside the walls) ---------- */
V.heightAt = function (x, z) {
  const d = Math.max(Math.abs(x), Math.abs(z)), k = sstep(76, 220, d); if (k <= 0) return 0;
  return k * (8 + fbm2(x * 0.011 + 7.3, z * 0.011 - 2.1, 5) * 92);
};
V.makeTerrain = function () {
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
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.encoding = THREE.sRGBEncoding; t.anisotropy = 4; return t;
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
function pineGeo(variant) {
  const layers = variant === 0 ? 7 : 5, H = variant === 0 ? 7.4 : 5.8, baseR = variant === 0 ? 1.55 : 1.9, parts = [];
  for (let i = 0; i < layers; i++) {
    const t = i / (layers - 1), r = mix(baseR, 0.28, t * 0.95) * (0.92 + hash2(i, variant) * 0.2), hh = mix(1.9, 1.15, t), y = 1.5 + t * (H - 2.2) + hh / 2;
    const cone = new THREE.ConeGeometry(r, hh, 11, 2, true); jitter(cone, 0.14, i * 7 + variant, true);
    parts.push({ geo: cone, matrix: new THREE.Matrix4().makeTranslation(0, y, 0), color: (x, yy) => { const k = 0.55 + 0.65 * ((yy - (y - hh / 2)) / hh); return [k * 0.95, k, k * 0.9]; } });
  }
  return merge(parts);
}
function broadGeo() {
  const parts = [], blobs = [[0, 4.5, 0, 1.5], [1.1, 3.9, 0.4, 1.15], [-1.0, 4.0, -0.5, 1.2], [0.2, 5.3, 0.9, 1.05], [-0.4, 4.3, 1.2, 1.1], [0.7, 4.9, -1.0, 1.0], [-1.2, 4.9, 0.6, 0.95]];
  blobs.forEach(([x, y, z, r], i) => {
    const s = new THREE.SphereGeometry(r, 12, 9); jitter(s, 0.2, i * 5, false);
    parts.push({ geo: s, matrix: new THREE.Matrix4().makeTranslation(x, y, z), color: (px, py, pz) => { const k = 0.5 + 0.65 * clamp((py - 3) / 3, 0, 1) * (0.8 + 0.4 * hash2(px * 4, pz * 4)); return [k, k * 1.02, k * 0.92]; } });
  });
  return merge(parts);
}
function trunkGeo(variant) {
  const parts = [];
  const h = variant === 2 ? 3.8 : variant === 0 ? 3.0 : 2.4, tr = new THREE.CylinderGeometry(variant === 2 ? 0.16 : 0.1, variant === 2 ? 0.34 : 0.26, h, 8, 3); jitter(tr, 0.06, variant * 3, true);
  parts.push({ geo: tr, matrix: new THREE.Matrix4().makeTranslation(0, h / 2, 0) });
  if (variant === 2) for (const [rz, ry] of [[0.7, 0.4], [-0.6, 2.4]]) {
    const b = new THREE.CylinderGeometry(0.05, 0.1, 1.5, 6);
    const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0, ry, rz)); m.setPosition(0, 3.0, 0); parts.push({ geo: b, matrix: m });
  }
  return merge(parts);
}
let treeCache = null;
function treeParts() {
  if (treeCache) return treeCache;
  treeCache = [0, 1, 2].map(v => ({ foliage: v === 2 ? broadGeo() : pineGeo(v), trunk: trunkGeo(v) }));
  return treeCache;
}
V.addTrees = function (group, list) {
  const parts = treeParts(), byV = [[], [], []];
  for (const t of list) byV[t.n % 3].push(t);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), pv = new THREE.Vector3(), c = new THREE.Color();
  byV.forEach((arr, v) => {
    if (!arr.length) return;
    const fol = new THREE.InstancedMesh(parts[v].foliage, V.M.leaf, arr.length), trk = new THREE.InstancedMesh(parts[v].trunk, V.M.bark, arr.length);
    arr.forEach((t, i) => {
      const sc = t.sc * (0.95 + hash2(t.x, t.z) * 0.3);
      e.set(0, hash2(t.z, t.x) * 6.28, 0); q.setFromEuler(e); s.set(sc, sc * (0.92 + hash2(t.x * 2, t.z) * 0.2), sc); pv.set(t.x, 0, t.z);
      m4.compose(pv, q, s); fol.setMatrixAt(i, m4); trk.setMatrixAt(i, m4);
      c.setRGB(0.85 + hash2(t.x, 3) * 0.35, 0.9 + hash2(t.z, 5) * 0.25, 0.8 + hash2(t.x, t.z) * 0.3); fol.setColorAt(i, c);
    });
    fol.castShadow = trk.castShadow = true; fol.frustumCulled = trk.frustumCulled = false; group.add(trk, fol);
  });
};
V.treeStatic = function (variant, sc) {
  const p = treeParts()[variant % 3], g = new THREE.Group();
  const f = new THREE.Mesh(p.foliage, V.M.leaf), t = new THREE.Mesh(p.trunk, V.M.bark); f.castShadow = t.castShadow = true;
  g.add(t, f); g.scale.setScalar(sc); return g;
};
V.addForest = function (group, count) {
  const parts = treeParts(), geo = parts[0].foliage, arr = [];
  let guard = 0; while (arr.length < count && guard++ < count * 6) {
    const a = Math.random() * 6.283, r = 84 + Math.random() * 150, x = Math.cos(a) * r * 1.0, z = Math.sin(a) * r;
    if (Math.max(Math.abs(x), Math.abs(z)) < 80) continue;
    const h = V.heightAt(x, z); if (h > 60) continue; arr.push([x, h, z]);
  }
  const mesh = new THREE.InstancedMesh(geo, V.M.leaf, arr.length), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), c = new THREE.Color();
  arr.forEach(([x, h, z], i) => {
    const sc = 2.2 + Math.random() * 3.2; e.set(0, Math.random() * 6.28, 0); q.setFromEuler(e); s.set(sc, sc * (0.9 + Math.random() * 0.4), sc);
    m4.compose(new THREE.Vector3(x, h - 0.3, z), q, s); mesh.setMatrixAt(i, m4);
    const k = 0.55 + Math.random() * 0.35; c.setRGB(k * 0.85, k, k * 0.8); mesh.setColorAt(i, c);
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
  const rockM = new THREE.MeshStandardMaterial({ map: V.T.conc.map, bumpMap: V.T.conc.bump, bumpScale: 0.6, color: lin(0xa8a49c), roughness: 1 });
  const rockG = new THREE.DodecahedronGeometry(0.3, 1); jitter(rockG, 0.25, 4, false);
  const bushG = new THREE.SphereGeometry(0.55, 9, 7); jitter(bushG, 0.22, 9, false);
  const nR = IS_TOUCH ? 30 : 60, nB = IS_TOUCH ? 14 : 26;
  const rocks = new THREE.InstancedMesh(rockG, rockM, nR), bushes = new THREE.InstancedMesh(bushG, V.M.leaf, nB);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), c = new THREE.Color();
  const free = (x, z, pad) => { for (const b of boxes) if (b.minY < 1 && x > b.minX - pad && x < b.maxX + pad && z > b.minZ - pad && z < b.maxZ + pad) return false; return Math.abs(x) > 5 && Math.abs(z) > 5; };
  const place = (mesh, n, sMin, sMax, yOff, near) => {
    let i = 0, g = 0;
    while (i < n && g++ < n * 60) {
      let x, z;
      if (near && Math.random() < 0.7) { const t = trees[(Math.random() * trees.length) | 0]; x = t.x + (Math.random() - 0.5) * 3.2; z = t.z + (Math.random() - 0.5) * 3.2; }
      else { x = (Math.random() - 0.5) * 112; z = (Math.random() - 0.5) * 112; }
      if (!free(x, z, near ? 0.3 : 0.15)) continue;
      const sc = sMin + Math.random() * (sMax - sMin); e.set(Math.random() * 0.4, Math.random() * 6.28, Math.random() * 0.4); q.setFromEuler(e); s.set(sc * (0.8 + Math.random() * 0.5), sc * (0.55 + Math.random() * 0.5), sc * (0.8 + Math.random() * 0.5));
      m4.compose(new THREE.Vector3(x, yOff * sc, z), q, s); mesh.setMatrixAt(i, m4);
      const k = 0.6 + Math.random() * 0.5; c.setRGB(k, k, k * 0.95); mesh.setColorAt(i, c); i++;
    }
    mesh.count = i; mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = false; group.add(mesh);
  };
  place(rocks, nR, 0.5, 1.5, 0.12, true);
  // bush uses vertex colours from leaf material -> give geometry a colour attribute
  const cc = new Float32Array(bushG.attributes.position.count * 3).fill(0.75); bushG.setAttribute('color', new THREE.BufferAttribute(cc, 3));
  place(bushes, nB, 0.8, 1.5, 0.35, true);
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
const PROPS = { car: carMesh, barrel: barrelMesh, ac: acMesh, jersey: jerseyMesh };

V.mesh = function (b) {
  const key = b.mat ? b.mat.replace(/\d+$/, '') : '';
  if (PROPS[key]) { const o = PROPS[key](b, parseInt((b.mat.match(/\d+$/) || [0])[0], 10)); o.position.set(b.cx, b.minY, b.cz); return o; }
  const sh = b.top - b.minY, geo = new THREE.BoxGeometry(b.sx, sh, b.sz); scaleUV(geo, b.sx, sh, b.sz, b.tile);
  const m = new THREE.Mesh(geo, V.M[b.mat]); m.position.set(b.cx, b.minY + sh / 2, b.cz); m.castShadow = true; m.receiveShadow = true; return m;
};

/* ---------- building details: windows + perimeter coping ---------- */
V.decorBuildings = function (group, list) {
  const M = V.M, g = new THREE.BoxGeometry(1, 1, 1);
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
        P(o + 0.04, 1.6, 1.4, 0.08, M.frame, wy);            // frame (border visible around the glass)
        P(o + 0.085, 1.2, 1.0, 0.05, M.glass, wy);             // glass (in front of the frame plate)
        P(o + 0.1, 0.07, 1.0, 0.07, M.frame, wy);              // vertical mullion
        P(o + 0.1, 1.2, 0.07, 0.07, M.frame, wy);              // horizontal mullion
        P(o + 0.13, 1.8, 0.09, 0.3, M.frame, wy - 0.76);       // sill
      }
    }
  }
  // perimeter wall coping
  const cap = (x, z, sx, sz) => box(sx, 0.25, sz, M.conc, x, 6.12, z);
  cap(0, -60.5, 124, 1.5); cap(0, 60.5, 124, 1.5); cap(-60.5, 0, 1.5, 122); cap(60.5, 0, 1.5, 122);
};

const _cd = new THREE.Vector3(), _sd = new THREE.Vector3();
V.update = function (t, camera) {
  V.timeU.value = t; if (!V.sky) return; V.sky.position.copy(camera.position);
  if (V.sunGlow) {                                 // glow flares up when you look at the sun
    _sd.copy(V.SUN).normalize(); V.sunGlow.position.copy(camera.position).addScaledVector(_sd, 440);
    camera.getWorldDirection(_cd); const f = Math.max(0, _cd.dot(_sd));
    V.sunGlow.material.opacity = V.glowBase * (0.4 + 0.6 * f * f * f); V.sunGlow.scale.setScalar(150 + 140 * f * f * f);
  }
};
return V;
})();
