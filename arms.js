/* arms.js — the guns, the melee weapons and the first-person hands. Everything is made here from side profiles, lathes and tubes (no model files): bevelled edges, worn metal, stippled
   polymer and wood grain, lit with its own small studio light picture so metal looks like metal on every map.
   Arms.build(id, shadow) -> a group with the barrel toward +Z and the origin at the receiver; userData: sight (lens centre for aiming), stock[] (hidden while aiming), grip {r, l} (hands),
   hold (place at the shoulder in third person), muzzle (flash z), vmPos / vmRot (first-person offset). Arms.hands(id, sleeveMaterial) -> the hands for that weapon in view space (forward = -Z). */
const Arms = (() => {
'use strict';
const TAU = Math.PI * 2, V3 = (x, y, z) => new THREE.Vector3(x, y, z), cache = {}; let lin = null, renderer = null, env = null, M = null, seed = 5;
const rnd = (a = 0, b = 1) => { seed = (seed * 16807) % 2147483647; return a + seed / 2147483647 * (b - a); };
function init(o) { lin = o.lin; renderer = o.renderer; }

/* ---------- materials ---------- */
function studio() {                                    // a small light picture: blue-grey sky, warm ground, two soft lamps
  const c = document.createElement('canvas'); c.width = 128; c.height = 64; const g = c.getContext('2d'), a = g.createLinearGradient(0, 0, 0, 64);
  for (const [k, v] of [[0, '#c9d8ea'], [0.42, '#e4eaf0'], [0.5, '#9a9488'], [0.56, '#5c564c'], [1, '#2c2a26']]) a.addColorStop(k, v); g.fillStyle = a; g.fillRect(0, 0, 128, 64); g.filter = 'blur(2px)'; g.fillStyle = '#fff'; g.fillRect(18, 8, 26, 12); g.fillRect(84, 12, 16, 10);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.mapping = THREE.EquirectangularReflectionMapping; const p = new THREE.PMREMGenerator(renderer), e = p.fromEquirectangular(t).texture; p.dispose(); t.dispose(); return e;
}
function tex(draw, srgb) { const S = 256, c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d'); draw(g, S); const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; }
const speck = (g, S, base, amp, n = 1) => { const im = g.createImageData(S, S), d = im.data; for (let i = 0; i < S * S; i++) { const v = base + (Math.random() - 0.5) * amp; d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v; d[i * 4 + 3] = 255; } g.putImageData(im, 0, 0); if (n > 1) { g.imageSmoothingEnabled = true; g.globalAlpha = 0.6; g.drawImage(g.canvas, 0, 0, S / n, S / n, 0, 0, S, S); g.globalAlpha = 1; } };
function mats() {
  if (M) return M; env = studio();
  const worn = tex((g, S) => { speck(g, S, 226, 26, 6); for (let i = 0; i < 130; i++) { g.strokeStyle = `rgba(255,255,255,${rnd(0.04, 0.3)})`; g.lineWidth = rnd(0.4, 1.1); g.beginPath(); const x = rnd(0, S), y = rnd(0, S), a = rnd(-0.35, 0.35); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * rnd(8, 60), y + Math.sin(a) * 30); g.stroke(); } for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(30,24,18,${rnd(0.04, 0.16)})`; g.beginPath(); g.arc(rnd(0, S), rnd(0, S), rnd(3, 20), 0, TAU); g.fill(); } }, true);
  const rough = tex((g, S) => { speck(g, S, 175, 50, 8); for (let i = 0; i < 60; i++) { g.strokeStyle = `rgba(90,90,90,${rnd(0.1, 0.4)})`; g.beginPath(); const x = rnd(0, S), y = rnd(0, S); g.moveTo(x, y); g.lineTo(x + rnd(-40, 40), y + rnd(-8, 8)); g.stroke(); } });
  const grain = tex((g, S) => speck(g, S, 128, 120)), poly = tex((g, S) => speck(g, S, 225, 30, 4), true);
  const wood = tex((g, S) => { g.fillStyle = '#e8dccb'; g.fillRect(0, 0, S, S); for (let y = 0; y < S; y++) { const k = 0.5 + 0.5 * Math.sin(y * 0.33 + Math.sin(y * 0.07) * 5); g.fillStyle = `rgba(88,44,16,${0.1 + 0.32 * k * rnd(0.4, 1)})`; g.beginPath(); g.moveTo(0, y); for (let x = 0; x <= S; x += 16) g.lineTo(x, y + Math.sin(x / S * TAU + y * 0.02) * 3); g.lineTo(S, y + 1.5); g.lineTo(0, y + 1.5); g.fill(); } }, true);
  const cloth = tex((g, S) => { g.fillStyle = '#777'; g.fillRect(0, 0, S, S); for (let y = 0; y < S; y += 4) for (let x = 0; x < S; x += 4) { const k = (x / 4 + y / 4) % 2 ? 175 : 95; g.fillStyle = `rgb(${k},${k},${k})`; g.fillRect(x, y, 3, 3); } });
  const mk = (col, metalness, roughness, map, bump, bs) => new THREE.MeshStandardMaterial({ color: lin(col), metalness, roughness, map, roughnessMap: metalness > 0.3 ? rough : null, bumpMap: bump || null, bumpScale: bs || 0, envMap: env, envMapIntensity: 0.62 });
  M = { gun: mk(0x4b4f55, 0.75, 0.62, worn), dark: mk(0x2b2d31, 0.55, 0.68, worn), steel: mk(0x8a9097, 0.9, 0.42, worn), black: mk(0x1c1d20, 0.1, 0.78, poly, grain, 0.00012), poly: mk(0x2f3236, 0.05, 0.8, poly, grain, 0.00016), tan: mk(0x8a7a5b, 0.05, 0.8, poly, grain, 0.00014), green: mk(0x47543a, 0.05, 0.78, poly, grain, 0.00016), wood: mk(0x9a5a2c, 0.02, 0.5, wood), red: mk(0x8a5b24, 0.6, 0.4, worn),
    glove: mk(0x3a3c3a, 0, 0.92, null, cloth, 0.0003), palm: mk(0x24262a, 0, 0.75, null, grain, 0.0002), knuck: mk(0x17181a, 0.05, 0.55, null), hole: new THREE.MeshBasicMaterial({ color: 0x030303 }),
    glass: new THREE.MeshStandardMaterial({ color: 0x243848, metalness: 0.2, roughness: 0.05, transparent: true, opacity: 0.16, depthWrite: false, envMap: env, envMapIntensity: 0.8 }), lens: new THREE.MeshStandardMaterial({ color: 0x141c3a, metalness: 0.9, roughness: 0.08, envMap: env, envMapIntensity: 1.4 }) };
  M.cloth = cloth; M.camo = tex((g, S) => { g.fillStyle = '#b9b9b9'; g.fillRect(0, 0, S, S); const blot = (c, n, a, b) => { g.fillStyle = c; for (let i = 0; i < n; i++) { const x = rnd(0, S), y = rnd(0, S); for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) { const q = seed; g.beginPath(); for (let k = 0; k < 9; k++) { const w = k / 9 * TAU, R = rnd(a, b); g.lineTo(x + ox + Math.cos(w) * R * 1.7, y + oy + Math.sin(w) * R); } g.fill(); seed = q; } rnd(); } }; blot('#6f6f6f', 26, 9, 24); blot('#f2f2f2', 18, 6, 17); blot('#454545', 16, 4, 14); }, true); return M;
}

/* ---------- shapes: every function returns a plain geometry in gun space ---------- */
const flat = g => { const o = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(o.attributes)) if (!['position', 'normal', 'uv'].includes(k)) o.deleteAttribute(k); return o; };
/* a side view [[z, y] …] given a thickness in x, with bevelled edges */
function prof(pts, w, bev = 0.0025, x = 0) {
  const s = new THREE.Shape(); pts.forEach((p, i) => i ? s.lineTo(p[0], p[1]) : s.moveTo(p[0], p[1])); bev = Math.min(bev, w * 0.45);
  const g = new THREE.ExtrudeGeometry(s, { depth: Math.max(1e-4, w - bev * 2), bevelEnabled: true, bevelSize: bev, bevelOffset: -bev, bevelThickness: bev, bevelSegments: 2, steps: 1 }); g.translate(0, 0, bev - w / 2); g.rotateY(-Math.PI / 2); if (x) g.translate(x, 0, 0); return g;
}
const rbox = (w, h, d, x, y, z, rx = 0, bev = 0.002) => { const a = d / 2, b = h / 2, g = prof([[-a, -b], [a, -b], [a, b], [-a, b]], w, Math.min(bev, h * 0.4, d * 0.4)); if (rx) g.rotateX(rx); g.translate(x, y, z); return g; };
const cyl = (r, z0, z1, x = 0, y = 0, seg = 18, r2 = r) => { const g = new THREE.CylinderGeometry(r2, r, z1 - z0, seg); g.rotateX(Math.PI / 2); g.translate(x, y, (z0 + z1) / 2); return g; };
const pin = (r, w, y, z, x = 0) => { const g = new THREE.CylinderGeometry(r, r, w, 12); g.rotateZ(Math.PI / 2); g.translate(x, y, z); return g; };
const lathe = (pts, x = 0, y = 0, seg = 22) => { const g = new THREE.LatheGeometry(pts.map(p => new THREE.Vector2(p[1], p[0])), seg); g.rotateX(Math.PI / 2); g.translate(x, y, 0); return g; };       // pts = [z, radius], in growing z
const tube = (pts, r, seg = 8, n = 20) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(p => V3(...p))), n, r, seg, false);
const frame = (w, h, t, z0, z1, y, rad = 0.008) => {      // a rectangular ring around the line of sight
  const rr = (s, a, b, r) => { s.moveTo(-a + r, -b); s.lineTo(a - r, -b); s.quadraticCurveTo(a, -b, a, -b + r); s.lineTo(a, b - r); s.quadraticCurveTo(a, b, a - r, b); s.lineTo(-a + r, b); s.quadraticCurveTo(-a, b, -a, b - r); s.lineTo(-a, -b + r); s.quadraticCurveTo(-a, -b, -a + r, -b); return s; };
  const s = rr(new THREE.Shape(), w / 2 + t, h / 2 + t, rad + t); s.holes.push(rr(new THREE.Path(), w / 2, h / 2, rad)); const g = new THREE.ExtrudeGeometry(s, { depth: z1 - z0 - 0.003, bevelEnabled: true, bevelSize: 0.0012, bevelThickness: 0.0015, bevelSegments: 1, curveSegments: 5 }); g.translate(0, y, z0 + 0.0015); return g;
};
/* texture coordinates by the direction a face looks in, smooth normals where the angle is small */
function finish(list, uvS = 5) {
  const g = THREE.mergeGeometries(list.map(flat)), p = g.attributes.position, n = g.attributes.normal, u = g.attributes.uv, by = new Map(), F = new Float32Array(p.count * 3), a = V3(), b = V3(), c = V3();
  for (let i = 0; i < p.count; i += 3) { a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); c.fromBufferAttribute(p, i + 2); b.sub(a); c.sub(a); b.cross(c); const ar = b.length() || 1e-12; for (let k = 0; k < 3; k++) { F[(i + k) * 3] = b.x; F[(i + k) * 3 + 1] = b.y; F[(i + k) * 3 + 2] = b.z; const id = Math.round(p.getX(i + k) * 2e4) + '|' + Math.round(p.getY(i + k) * 2e4) + '|' + Math.round(p.getZ(i + k) * 2e4); if (!by.has(id)) by.set(id, []); by.get(id).push(i + k); } if (ar < 1e-14) F[i * 3 + 1] = 1e-9; }
  for (const l of by.values()) for (const i of l) { const x = F[i * 3], y = F[i * 3 + 1], z = F[i * 3 + 2], il = Math.hypot(x, y, z) || 1e-12; let sx = 0, sy = 0, sz = 0; for (const j of l) { const X = F[j * 3], Y = F[j * 3 + 1], Z = F[j * 3 + 2], jl = Math.hypot(X, Y, Z) || 1e-12; if ((x * X + y * Y + z * Z) / (il * jl) > 0.72) { sx += X; sy += Y; sz += Z; } } const s = Math.hypot(sx, sy, sz) || 1; n.setXYZ(i, sx / s, sy / s, sz / s); }
  for (let i = 0; i < p.count; i++) { const X = Math.abs(n.getX(i)), Y = Math.abs(n.getY(i)), Z = Math.abs(n.getZ(i)); if (X >= Y && X >= Z) u.setXY(i, p.getZ(i) * uvS, p.getY(i) * uvS); else if (Y >= Z) u.setXY(i, p.getZ(i) * uvS, p.getX(i) * uvS); else u.setXY(i, p.getX(i) * uvS, p.getY(i) * uvS); }
  return g;
}
/* the parts are collected per material and become one mesh each; 'stock' parts stay apart, because they are hidden while aiming */
class Gun { constructor() { this.b = new Map(); this.s = new Map(); } add(m, ...g) { const l = this.b.get(m) || []; l.push(...g); this.b.set(m, l); return this; } stock(m, ...g) { const l = this.s.get(m) || []; l.push(...g); this.s.set(m, l); return this; } }
const rail = (y, z0, z1, w = 0.021) => { const l = [rbox(w * 0.72, 0.005, z1 - z0, 0, y + 0.0015, (z0 + z1) / 2, 0, 0.0008)]; for (let z = z0 + 0.003; z < z1 - 0.004; z += 0.0102) l.push(prof([[z, y + 0.003], [z + 0.0055, y + 0.003], [z + 0.0055, y + 0.0085], [z, y + 0.0085]], w, 0.0006)); return l; };
/* holographic sight on a rail whose top is at `top`; the lens centre comes back for aiming */
function holo(G, m, top, z) {
  G.add(m.black, rbox(0.034, 0.014, 0.078, 0, top + 0.0085, z, 0, 0.003), frame(0.045, 0.036, 0.0034, z - 0.008, z + 0.03, top + 0.0415, 0.006), prof([[z - 0.039, top + 0.014], [z - 0.006, top + 0.014], [z - 0.006, top + 0.026], [z - 0.03, top + 0.021]], 0.036, 0.002));
  G.add(m.dark, pin(0.0055, 0.046, top + 0.0085, z - 0.022), pin(0.0045, 0.05, top + 0.0085, z + 0.02), rbox(0.04, 0.005, 0.012, 0, top + 0.002, z + 0.02)); const gl = new THREE.PlaneGeometry(0.045, 0.036); gl.rotateX(-0.1); gl.translate(0, top + 0.0415, z + 0.012); G.add(m.glass, gl); return { y: top + 0.0415, z };
}
function mag(z, y, w, d, len, curve, n = 9) {              // curved magazine: a strip along an arc, plus ribs
  const f = [], r = [], ribs = []; for (let i = 0; i <= n; i++) { const t = i / n, a = t * curve, L = len / Math.max(0.001, curve), c = curve ? [z + L * (1 - Math.cos(a)), y - L * Math.sin(a)] : [z, y - len * t], nx = Math.cos(a), ny = Math.sin(a); f.push([c[0] + nx * d / 2, c[1] + ny * d / 2]); r.push([c[0] - nx * d / 2, c[1] - ny * d / 2]); }
  for (let i = 1; i < n; i += 2) { const A = [f[i], r[i]], q = 0.0028; ribs.push(prof([[r[i][0] + 0.006, r[i][1] - q], [f[i][0] - 0.006, f[i][1] - q], [f[i][0] - 0.006, f[i][1] + q], [r[i][0] + 0.006, r[i][1] + q]], w + 0.0035, 0.0014)); }
  return [prof([...r, ...f.slice().reverse()], w, 0.003), ...ribs, rbox(w + 0.005, 0.008, d + 0.006, 0, (f[n][1] + r[n][1]) / 2, (f[n][0] + r[n][0]) / 2, -curve, 0.002)];
}
const guard = (z0, z1, y, d) => tube([[0, y, z0], [0, y - d * 0.8, z0 + 0.008], [0, y - d, (z0 + z1) / 2], [0, y - d * 0.75, z1 - 0.004], [0, y, z1]], 0.0028, 6, 18), trigger = (z, y) => tube([[0, y, z], [0, y - 0.011, z + 0.004], [0, y - 0.021, z - 0.001]], 0.0026, 6, 8);

const BUILD = {
  rifle(m) {
    const G = new Gun();
    G.add(m.gun, prof([[-0.112, 0.004], [0.156, 0.004], [0.156, 0.034], [0.148, 0.04], [-0.1, 0.04], [-0.112, 0.032]], 0.042, 0.007), prof([[-0.112, 0.004], [-0.112, -0.018], [-0.095, -0.032], [0.052, -0.036], [0.058, -0.068], [0.124, -0.068], [0.128, 0.004]], 0.036, 0.004), prof([[0.054, -0.052], [0.128, -0.052], [0.127, -0.07], [0.056, -0.072]], 0.041, 0.003));
    G.add(m.dark, ...rail(0.04, -0.1, 0.4), rbox(0.01, 0.017, 0.056, -0.0185, 0.018, 0.062, 0, 0.002), rbox(0.03, 0.011, 0.016, 0, 0.034, -0.116), rbox(0.056, 0.006, 0.008, 0, 0.036, -0.121), guard(-0.028, 0.054, -0.034, 0.03), pin(0.0045, 0.045, -0.02, -0.075), pin(0.004, 0.0405, -0.024, 0.035), pin(0.0055, 0.047, -0.012, -0.045), rbox(0.006, 0.006, 0.024, 0.0235, -0.012, -0.05), pin(0.008, 0.006, -0.018, 0.075, -0.021), pin(0.006, 0.012, 0.018, -0.02, -0.026));
    G.add(m.steel, rbox(0.004, 0.011, 0.046, -0.0225, 0.018, 0.062, 0, 0.001), trigger(0.012, -0.032));
    const oct = new THREE.CylinderGeometry(0.0285, 0.0285, 0.242, 8); oct.rotateY(Math.PI / 8); oct.rotateX(Math.PI / 2); oct.translate(0, 0.012, 0.278); G.add(m.poly, oct); for (let i = 0; i < 5; i++) for (const s of [-1, 1]) G.add(m.hole, pin(0.0052, 0.0014, 0.012, 0.19 + i * 0.043, s * 0.0265)); for (const s of [-1, 1]) G.add(m.black, ...[0, 1, 2, 3, 4, 5].map(i => rbox(0.004, 0.012, 0.005, s * 0.0235, -0.007, 0.2 + i * 0.034, 0, 0.001)));
    G.add(m.dark, lathe([[0.39, 0.0001], [0.39, 0.0105], [0.47, 0.0105], [0.472, 0.0085], [0.575, 0.0085], [0.576, 0.0118], [0.584, 0.0125], [0.632, 0.0125], [0.64, 0.0108], [0.64, 0.0055], [0.62, 0.005]], 0, 0.012)); for (let i = 0; i < 6; i++) { const a = i / 6 * TAU, g = rbox(0.003, 0.0035, 0.036, 0, 0.0125, 0.611, 0, 0.0005); g.rotateZ(a); g.translate(0, 0.012, 0); G.add(m.hole, g); }
    G.add(m.dark, prof([[0.424, 0.018], [0.456, 0.018], [0.452, 0.036], [0.444, 0.052], [0.436, 0.052], [0.428, 0.036]], 0.016, 0.003), rbox(0.0025, 0.012, 0.0025, 0, 0.056, 0.44));
    G.add(m.poly, prof([[-0.038, -0.032], [-0.092, -0.03], [-0.097, -0.044], [-0.124, -0.13], [-0.118, -0.137], [-0.078, -0.141], [-0.074, -0.134], [-0.068, -0.108], [-0.072, -0.092], [-0.058, -0.074], [-0.06, -0.06], [-0.046, -0.046]], 0.03, 0.007)); G.add(m.black, ...mag(0.091, -0.062, 0.024, 0.062, 0.135, 0.34));
    G.stock(m.gun, cyl(0.0145, -0.27, -0.112, 0, 0.016)); G.stock(m.poly, prof([[-0.182, 0.034], [-0.182, 0.002], [-0.2, -0.008], [-0.286, -0.088], [-0.31, -0.094], [-0.318, -0.088], [-0.318, 0.026], [-0.306, 0.038], [-0.24, 0.038]], 0.034, 0.007)); G.stock(m.black, prof([[-0.317, 0.03], [-0.331, 0.024], [-0.333, -0.088], [-0.317, -0.094]], 0.036, 0.004)); G.stock(m.hole, prof([[-0.23, -0.012], [-0.284, -0.062], [-0.284, -0.012]], 0.0346, 0.0001));
    const s = holo(G, m, 0.0485, 0.03); return [G, { sight: s, grip: { r: V3(0, -0.084, -0.085), l: V3(0, 0.012 - 0.03, 0.28) }, hold: [0, 0, -0.28], muzzle: 0.66, vmPos: [0, 0, 0], vmRot: [0, 0, 0] }];
  },
  ak47(m) {
    const G = new Gun();
    G.add(m.gun, prof([[-0.135, 0.02], [-0.142, -0.02], [-0.12, -0.03], [0.05, -0.03], [0.06, -0.04], [0.135, -0.04], [0.15, -0.026], [0.19, -0.022], [0.19, 0.024], [-0.135, 0.024]], 0.037, 0.003)); { const g = new THREE.CylinderGeometry(0.0185, 0.0185, 0.27, 16, 1, false, Math.PI / 2, Math.PI); g.rotateX(Math.PI / 2); g.scale(1, 1.15, 1); g.translate(0, 0.024, 0.0); const p = g.attributes.position; let up = 0; for (let i = 0; i < p.count; i++) up += p.getY(i) - 0.024; if (up < 0) { g.translate(0, -0.024, 0); g.rotateZ(Math.PI); g.translate(0, 0.024, 0); } G.add(m.gun, g); }
    for (let i = 0; i < 5; i++) G.add(m.gun, tube([[-0.019, 0.026, -0.11 + i * 0.024], [-0.013, 0.041, -0.11 + i * 0.024], [0, 0.0465, -0.11 + i * 0.024], [0.013, 0.041, -0.11 + i * 0.024], [0.019, 0.026, -0.11 + i * 0.024]], 0.0018, 5, 12));
    G.add(m.dark, prof([[0.135, 0.02], [0.2, 0.02], [0.2, 0.046], [0.186, 0.054], [0.15, 0.054], [0.135, 0.044]], 0.03, 0.004), rbox(0.004, 0.03, 0.11, -0.02, -0.004, 0.03, 0.18, 0.001), rbox(0.006, 0.02, 0.06, -0.0185, 0.012, 0.075), pin(0.004, 0.041, -0.018, -0.03), pin(0.004, 0.041, -0.018, 0.04), pin(0.0032, 0.04, -0.012, 0.13), guard(-0.03, 0.062, -0.028, 0.034), prof([[0.062, -0.03], [0.07, -0.03], [0.072, -0.058], [0.066, -0.06]], 0.018, 0.002));
    G.add(m.steel, trigger(0.014, -0.028), tube([[-0.018, 0.015, 0.09], [-0.034, 0.016, 0.092], [-0.042, 0.019, 0.095]], 0.0045, 8, 8), rbox(0.003, 0.012, 0.05, -0.0215, 0.012, 0.065, 0, 0.001));
    G.add(m.wood, prof([[0.202, -0.02], [0.23, -0.034], [0.35, -0.032], [0.392, -0.018], [0.392, 0.016], [0.202, 0.016]], 0.048, 0.012), prof([[0.206, 0.024], [0.39, 0.024], [0.386, 0.05], [0.36, 0.057], [0.23, 0.057], [0.21, 0.05]], 0.038, 0.012)); for (const s of [-1, 1]) for (let i = 0; i < 3; i++) G.add(m.hole, rbox(0.001, 0.005, 0.024, s * 0.0188, 0.04, 0.26 + i * 0.04, 0, 0.0002));
    G.add(m.dark, lathe([[0.19, 0.0001], [0.19, 0.0115], [0.41, 0.011], [0.42, 0.0092], [0.66, 0.0088]], 0, 0.004), cyl(0.0095, 0.39, 0.5, 0, 0.04), prof([[0.486, -0.008], [0.53, -0.008], [0.53, 0.018], [0.512, 0.05], [0.49, 0.05]], 0.022, 0.004), prof([[0.596, -0.008], [0.634, -0.008], [0.634, 0.014], [0.624, 0.05], [0.606, 0.05], [0.598, 0.014]], 0.02, 0.003), rbox(0.003, 0.026, 0.02, 0.0105, 0.061, 0.615), rbox(0.003, 0.026, 0.02, -0.0105, 0.061, 0.615), rbox(0.003, 0.018, 0.003, 0, 0.056, 0.615), prof([[0.392, -0.02], [0.404, -0.02], [0.404, 0.052], [0.392, 0.052]], 0.036, 0.004), lathe([[0.652, 0.0088], [0.654, 0.0125], [0.716, 0.0125], [0.724, 0.0105], [0.724, 0.005], [0.7, 0.005]], 0, 0.004), cyl(0.0024, 0.4, 0.655, 0, -0.0105, 6));
    G.add(m.black, prof([[-0.046, -0.028], [-0.092, -0.026], [-0.096, -0.04], [-0.124, -0.118], [-0.12, -0.127], [-0.082, -0.132], [-0.074, -0.124], [-0.06, -0.074], [-0.05, -0.048]], 0.028, 0.008)); G.add(m.dark, ...mag(0.1, -0.036, 0.026, 0.066, 0.205, 0.8, 11));
    G.stock(m.wood, prof([[-0.138, 0.018], [-0.142, -0.026], [-0.2, -0.04], [-0.35, -0.098], [-0.364, -0.094], [-0.362, 0.018], [-0.35, 0.024]], 0.037, 0.01)); G.stock(m.dark, prof([[-0.361, 0.02], [-0.369, 0.016], [-0.371, -0.094], [-0.361, -0.098]], 0.038, 0.003));
    G.add(m.dark, ...rail(0.0465, -0.03, 0.12)); const s = holo(G, m, 0.055, 0.05); return [G, { sight: s, grip: { r: V3(0, -0.08, -0.085), l: V3(0, -0.018, 0.305) }, hold: [0, 0, -0.3], muzzle: 0.74, vmPos: [0, 0, 0], vmRot: [0, 0, 0] }];
  },
  uzi(m) {
    const G = new Gun();
    G.add(m.gun, prof([[-0.12, -0.026], [0.215, -0.026], [0.215, 0.034], [0.205, 0.042], [-0.11, 0.042], [-0.12, 0.034]], 0.046, 0.005)); for (const s of [-1, 1]) for (const y of [-0.012, 0.0]) G.add(m.gun, rbox(0.004, 0.0045, 0.17, s * 0.0235, y, 0.09, 0, 0.0015)); G.add(m.dark, rbox(0.004, 0.022, 0.056, -0.0225, 0.02, 0.05), lathe([[0.212, 0.0001], [0.212, 0.0175], [0.222, 0.019], [0.244, 0.019], [0.25, 0.0165], [0.25, 0.0095], [0.345, 0.0095], [0.346, 0.0045], [0.33, 0.0045]], 0, 0.012), pin(0.004, 0.05, -0.016, -0.08), pin(0.004, 0.05, -0.016, 0.02), guard(-0.012, 0.076, -0.026, 0.034), rbox(0.05, 0.011, 0.012, 0, 0.035, 0.2), rbox(0.006, 0.026, 0.024, 0.017, 0.055, 0.195), rbox(0.006, 0.026, 0.024, -0.017, 0.055, 0.195)); G.add(m.steel, trigger(0.03, -0.024), rbox(0.003, 0.015, 0.05, -0.0242, 0.02, 0.05));
    G.add(m.black, prof([[0.076, -0.024], [0.2, -0.024], [0.196, -0.05], [0.18, -0.058], [0.09, -0.056], [0.078, -0.046]], 0.052, 0.008)); for (let i = 0; i < 6; i++) G.add(m.hole, rbox(0.0525, 0.018, 0.0035, 0, -0.04, 0.1 + i * 0.016, 0, 0.0002));
    G.add(m.poly, prof([[-0.056, -0.026], [-0.012, -0.026], [-0.01, -0.128], [-0.058, -0.128], [-0.062, -0.08]], 0.034, 0.006), prof([[-0.12, -0.026], [-0.062, -0.026], [-0.064, -0.036], [-0.112, -0.034]], 0.03, 0.004)); for (let i = 0; i < 7; i++) G.add(m.black, rbox(0.0355, 0.0035, 0.034, 0, -0.05 - i * 0.0105, -0.035, 0, 0.001)); G.add(m.dark, rbox(0.024, 0.115, 0.034, 0, -0.18, -0.034, 0, 0.003), rbox(0.028, 0.008, 0.04, 0, -0.24, -0.034));
    for (const s of [-1, 1]) G.stock(m.dark, tube([[s * 0.018, -0.014, -0.115], [s * 0.018, -0.012, -0.2], [s * 0.016, -0.016, -0.29], [s * 0.014, -0.03, -0.312]], 0.0042, 7, 14)); G.stock(m.dark, prof([[-0.308, 0.018], [-0.32, 0.018], [-0.322, -0.066], [-0.31, -0.07]], 0.034, 0.003)); G.add(m.dark, ...rail(0.042, -0.06, 0.12)); const s = holo(G, m, 0.0505, 0.02);
    return [G, { sight: s, grip: { r: V3(0, -0.078, -0.036), l: V3(0, -0.03, 0.14) }, hold: [0, -0.02, -0.24], muzzle: 0.37, vmPos: [0, 0.01, 0.05], vmRot: [0, 0, 0] }];
  },
  shotgun(m) {
    const G = new Gun();
    G.add(m.gun, prof([[-0.1, 0.03], [-0.115, 0.012], [-0.115, -0.02], [-0.09, -0.032], [0.18, -0.034], [0.196, -0.026], [0.196, 0.038], [-0.07, 0.038]], 0.04, 0.008)); G.add(m.dark, rbox(0.006, 0.018, 0.07, -0.0185, 0.014, 0.075), guard(-0.04, 0.05, -0.032, 0.034), pin(0.004, 0.043, -0.02, -0.03), pin(0.004, 0.043, -0.02, 0.05), rbox(0.026, 0.003, 0.075, 0, -0.0345, 0.11)); G.add(m.steel, rbox(0.003, 0.012, 0.058, -0.0215, 0.014, 0.075), trigger(0.002, -0.03));
    G.add(m.dark, lathe([[0.19, 0.0001], [0.19, 0.0175], [0.26, 0.0155], [0.27, 0.0142], [0.88, 0.0132], [0.883, 0.0128], [0.883, 0.0098], [0.83, 0.0098]], 0, 0.022), lathe([[0.19, 0.0001], [0.19, 0.0145], [0.67, 0.0145], [0.672, 0.0165], [0.7, 0.0165], [0.71, 0.012], [0.712, 0.0001]], 0, -0.016), prof([[0.676, -0.02], [0.694, -0.02], [0.694, 0.026], [0.676, 0.026]], 0.012, 0.002)); G.add(m.red, cyl(0.0028, 0.862, 0.872, 0, 0.0375, 8));
    G.add(m.wood, prof([[0.3, -0.04], [0.33, -0.046], [0.47, -0.046], [0.5, -0.038], [0.5, 0.004], [0.49, 0.008], [0.31, 0.008], [0.3, 0.002]], 0.05, 0.014)); for (let i = 0; i < 9; i++) G.add(m.wood, rbox(0.0525, 0.034, 0.007, 0, -0.02, 0.33 + i * 0.0165, 0, 0.003));
    G.add(m.wood, prof([[-0.112, 0.022], [-0.11, -0.026], [-0.085, -0.034], [-0.052, -0.034], [-0.07, -0.062], [-0.098, -0.118], [-0.128, -0.126], [-0.146, -0.116], [-0.135, -0.06], [-0.148, -0.012], [-0.15, 0.02]], 0.034, 0.011)); G.stock(m.wood, prof([[-0.144, 0.021], [-0.142, -0.046], [-0.2, -0.05], [-0.372, -0.108], [-0.384, -0.1], [-0.38, 0.0], [-0.24, 0.018]], 0.04, 0.012)); G.stock(m.black, prof([[-0.378, 0.004], [-0.4, 0.002], [-0.404, -0.106], [-0.382, -0.112]], 0.042, 0.006));
    G.add(m.dark, ...rail(0.036, -0.05, 0.13)); const s = holo(G, m, 0.0445, 0.03); return [G, { sight: s, grip: { r: V3(0, -0.078, -0.1), l: V3(0, -0.028, 0.4) }, hold: [0, 0, -0.3], muzzle: 0.9, vmPos: [0, 0, 0], vmRot: [0, 0, 0] }];
  },
  sniper(m) {
    const G = new Gun();
    G.add(m.green, prof([[-0.12, 0.012], [-0.13, -0.03], [-0.108, -0.04], [-0.14, -0.13], [-0.132, -0.142], [-0.09, -0.142], [-0.07, -0.06], [-0.05, -0.042], [0.0, -0.046], [0.03, -0.05], [0.19, -0.05], [0.22, -0.042], [0.46, -0.034], [0.474, -0.022], [0.474, 0.002], [0.2, 0.012]], 0.05, 0.011)); G.stock(m.green, prof([[-0.112, 0.012], [-0.122, -0.03], [-0.2, -0.05], [-0.23, -0.1], [-0.4, -0.12], [-0.412, -0.112], [-0.41, 0.012], [-0.3, 0.046], [-0.2, 0.046], [-0.17, 0.014]], 0.044, 0.01)); G.stock(m.black, prof([[-0.408, 0.016], [-0.432, 0.012], [-0.436, -0.116], [-0.41, -0.122]], 0.046, 0.006), rbox(0.045, 0.006, 0.085, 0, 0.047, -0.25)); G.stock(m.hole, prof([[-0.16, -0.012], [-0.16, -0.028], [-0.2, -0.038], [-0.215, -0.012]], 0.0446, 0.0001));
    G.add(m.gun, lathe([[-0.13, 0.0001], [-0.13, 0.019], [0.2, 0.0195], [0.205, 0.0175], [0.3, 0.0165], [0.42, 0.0125], [0.98, 0.0105]], 0, 0.02)); G.add(m.dark, lathe([[0.965, 0.0105], [0.97, 0.0155], [1.06, 0.0155], [1.07, 0.0135], [1.07, 0.006], [1.03, 0.006]], 0, 0.02), rbox(0.03, 0.05, 0.082, 0, -0.066, 0.075), guard(-0.05, 0.03, -0.044, 0.03), rbox(0.006, 0.016, 0.06, -0.0185, 0.022, 0.08)); for (const z of [0.99, 1.01, 1.03, 1.05]) G.add(m.hole, pin(0.004, 0.0318, 0.02, z)); G.add(m.steel, trigger(-0.008, -0.042), tube([[-0.016, 0.02, -0.055], [-0.04, 0.012, -0.056], [-0.06, -0.006, -0.06]], 0.0045, 8, 10)); { const b = new THREE.SphereGeometry(0.0105, 14, 10); b.translate(-0.064, -0.01, -0.061); G.add(m.black, b); }
    G.add(m.dark, ...rail(0.036, -0.09, 0.17)); const Y = 0.092; G.add(m.black, lathe([[-0.15, 0.0165], [-0.15, 0.0205], [-0.11, 0.0215], [-0.1, 0.0165], [-0.09, 0.0145], [0.02, 0.0145], [0.022, 0.019], [0.062, 0.019], [0.064, 0.0145], [0.15, 0.0145], [0.19, 0.0265], [0.262, 0.0275], [0.264, 0.0245], [0.252, 0.024]], 0, Y, 28), pin(0.0105, 0.058, Y, 0.042)); { const t = new THREE.CylinderGeometry(0.0105, 0.0105, 0.022, 16); t.translate(0, Y + 0.026, 0.042); G.add(m.black, t); } for (const z of [-0.045, 0.115]) G.add(m.dark, rbox(0.024, 0.044, 0.02, 0, 0.062, z), frame(0.0285, 0.0285, 0.004, z - 0.009, z + 0.009, Y, 0.0135));
    for (const [z, r, d] of [[0.254, 0.0243, 1], [-0.148, 0.0168, -1]]) { const c = new THREE.CircleGeometry(r, 24); if (d < 0) c.rotateY(Math.PI); c.translate(0, Y, z); G.add(m.lens, c); } for (const s of [-1, 1]) G.add(m.dark, tube([[s * 0.012, -0.03, 0.43], [s * 0.02, -0.036, 0.34], [s * 0.024, -0.038, 0.2]], 0.0052, 7, 8));
    return [G, { sight: { y: Y, z: 0.06 }, grip: { r: V3(0, -0.088, -0.1), l: V3(0, -0.022, 0.33) }, hold: [0, 0, -0.34], muzzle: 1.09, vmPos: [0, 0, 0.05], vmRot: [0, 0, 0] }];
  },
  knife(m) {
    const G = new Gun(); G.add(m.steel, prof([[0.066, -0.016], [0.2, -0.018], [0.262, -0.008], [0.292, 0.012], [0.24, 0.016], [0.066, 0.016]], 0.006, 0.0026)); G.add(m.dark, prof([[0.05, -0.028], [0.066, -0.03], [0.066, 0.026], [0.05, 0.024]], 0.018, 0.003), prof([[-0.072, -0.017], [-0.058, -0.02], [-0.058, 0.018], [-0.072, 0.014]], 0.026, 0.005), rbox(0.0068, 0.003, 0.13, 0, 0.004, 0.15, 0, 0.0004)); G.add(m.black, prof([[-0.058, -0.015], [0.05, -0.017], [0.05, 0.015], [0.0, 0.018], [-0.058, 0.015]], 0.026, 0.008)); for (let i = 0; i < 6; i++) G.add(m.black, rbox(0.0275, 0.034, 0.005, 0, 0, -0.045 + i * 0.016, 0, 0.002));
    return [G, { sight: { y: 0.02, z: 0 }, grip: { r: V3(0, -0.004, 0.0), l: null }, hold: [0, -0.12, -0.42], muzzle: 0.3, vmPos: [0.0, 0.05, 0.0], vmRot: [0.2, 0.45, 0.25] }];
  },
  pan(m) {
    const G = new Gun(); { const g = new THREE.LatheGeometry([[0.0001, -0.016], [0.108, -0.016], [0.124, -0.008], [0.14, 0.02], [0.1425, 0.021], [0.143, 0.018], [0.128, -0.012], [0.112, -0.021], [0.0001, -0.021]].reverse().map(p => new THREE.Vector2(p[0], p[1])), 40); g.translate(0, 0, 0.34); G.add(m.dark, g); } G.add(m.dark, prof([[0.12, -0.008], [0.21, 0.002], [0.215, 0.012], [0.12, 0.006]], 0.03, 0.004)); G.add(m.black, prof([[-0.1, -0.008], [0.0, -0.013], [0.125, -0.01], [0.125, 0.008], [0.0, 0.012], [-0.1, 0.01], [-0.108, 0.001]], 0.026, 0.007)); G.add(m.steel, pin(0.004, 0.028, 0.001, -0.09));
    return [G, { sight: { y: 0.02, z: 0 }, grip: { r: V3(0, 0, -0.02), l: null }, hold: [0, -0.1, -0.36], muzzle: 0.3, vmPos: [0.0, 0.05, 0.0], vmRot: [0.1, 0.3, 0.0] }];
  },
  fists() { return [new Gun(), { sight: { y: 0.02, z: 0 }, grip: { r: V3(0.02, -0.14, 0.27), l: V3(0.3, -0.13, 0.25) }, hold: [0, -0.06, -0.28], muzzle: 0.3, vmPos: [-0.03, 0.04, 0.02], vmRot: [0, 0, 0] }]; },
};
function build(id, shadow) {
  if (!cache[id]) { const [G, u] = BUILD[id](mats()); cache[id] = { b: [...G.b].map(([m, l]) => [m, finish(l)]), s: [...G.s].map(([m, l]) => [m, finish(l)]), u }; }
  const c = cache[id], g = new THREE.Group(), put = ([m, geo]) => { const me = new THREE.Mesh(geo, m); me.castShadow = shadow && !m.transparent; g.add(me); return me; }; c.b.forEach(put); const stock = c.s.map(put);
  Object.assign(g.userData, c.u, { stock }); return g;
}

/* ---------- hands (view space: forward = -Z, right = +X) ---------- */
const cap = (a, b, r0, r1 = r0) => {                       // a finger bone: a rounded, slightly tapered rod
  const A = V3(...a), B = V3(...b), d = B.clone().sub(A), L = d.length(), pts = []; for (let i = 0; i <= 5; i++) { const t = i / 5 * Math.PI / 2; pts.push(new THREE.Vector2(Math.sin(t) * r0, -Math.cos(t) * r0)); } for (let i = 0; i <= 5; i++) { const t = i / 5 * Math.PI / 2; pts.push(new THREE.Vector2(Math.cos(t) * r1, L + Math.sin(t) * r1)); }
  const g = new THREE.LatheGeometry(pts, 12); g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), d.normalize())); g.translate(...a); return g;
};
const chain = (p, r) => { const l = []; for (let i = 1; i < p.length; i++) l.push(cap(p[i - 1], p[i], r * (1.06 - (i - 1) * 0.07), r * (1.06 - i * 0.07))); return l; };
const blob = (x, y, z, a, b, c, rx = 0, ry = 0, rz = 0) => { const g = new THREE.SphereGeometry(1, 20, 14); g.scale(a, b, c); g.rotateX(rx); g.rotateY(ry); g.rotateZ(rz); g.translate(x, y, z); return g; };
function arm(from, to, r0, r1) {                          // sleeve with folds and a cuff, plus the wrist of the glove
  const A = V3(...from), B = V3(...to), d = B.clone().sub(A), L = d.length(), q = new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), d.clone().normalize()), put = pts => { const g = new THREE.LatheGeometry(pts.map(p => new THREE.Vector2(p[0], p[1])), 20); g.applyQuaternion(q); g.translate(...from); return g; };
  const s = [[0.0001, 0.05], [r0 * 0.99, 0.05], [r0 * 1.09, 0.054], [r0 * 1.1, 0.076], [r0 * 1.03, 0.08]]; for (let i = 1; i <= 14; i++) { const t = i / 14; s.push([r0 + (r1 - r0) * t + Math.sin(i * 2.4) * 0.0022 * (1 - t * 0.5), 0.08 + (L - 0.08) * t]); }
  return { sleeve: put(s), wrist: put([[r0 * 0.8, -0.02], [r0 * 0.86, 0.0], [r0 * 0.84, 0.02], [r0 * 0.94, 0.026], [r0 * 0.95, 0.048], [r0 * 0.88, 0.052], [r0 * 0.85, 0.075]]) };
}
function handGeo(kind) {                                 // origin = the middle of what is held
  const F = [], K = [], P = [], R = 0.0098; let A;
  if (kind === 'grip' || kind === 'handle') {              // the right hand around a pistol grip; handle = all four fingers around a horizontal handle
    const Y = kind === 'grip' ? [0.008, -0.013, -0.033] : [0.031, 0.01, -0.011, -0.031]; Y.forEach((y, i) => { const r = R * (1 - i * 0.05), s = i * 0.0015; F.push(...chain([[0.035, y + 0.003, 0.014], [0.035 - s, y, -0.018], [0.014, y - 0.003, -0.037 + s], [-0.018, y - 0.004, -0.03 + s], [-0.026, y - 0.004, -0.008]], r)); K.push(blob(0.041 - s, y + 0.001, -0.012, 0.0055, 0.0095, 0.012)); });
    if (kind === 'grip') { F.push(...chain([[0.034, 0.03, 0.012], [0.035, 0.036, -0.022], [0.027, 0.038, -0.052], [0.009, 0.036, -0.066]], R)); K.push(blob(0.041, 0.034, -0.012, 0.0055, 0.0095, 0.012)); }
    F.push(...chain([[0.018, 0.02, 0.04], [-0.012, 0.03, 0.034], [-0.025, 0.031, 0.008], [-0.025, 0.028, -0.018]], R * 1.12)); F.push(blob(0.029, 0.0, 0.018, 0.0155, 0.045, 0.032), blob(0.02, 0.012, 0.03, 0.02, 0.026, 0.018)); P.push(blob(0.021, -0.008, 0.02, 0.012, 0.036, 0.027)); A = kind === 'grip' ? [[0.029, -0.014, 0.04], [0.085, -0.15, 0.36], 0.03, 0.05] : [[0.026, -0.036, 0.016], [0.1, -0.4, -0.05], 0.03, 0.05];
  } else if (kind === 'under') {                         // the left hand under a handguard: palm below, fingers up on the far side, thumb along the near side
    [-0.031, -0.0105, 0.01, 0.03].forEach((z, i) => { const r = R * (i === 3 ? 0.9 : 1); F.push(...chain([[-0.004, -0.021, z + 0.004], [0.02, -0.0185, z], [0.0355, -0.001, z - 0.002], [0.037, 0.022, z - 0.003], [0.029, 0.037, z - 0.003]], r)); K.push(blob(0.032, -0.013, z, 0.0075, 0.0075, 0.0088, 0, 0, 0.8)); });
    F.push(...chain([[-0.022, -0.022, 0.032], [-0.036, -0.004, 0.012], [-0.0365, 0.014, -0.014], [-0.034, 0.02, -0.036]], R * 1.12)); F.push(blob(-0.009, -0.024, 0.004, 0.029, 0.013, 0.044, 0, 0, -0.15), blob(-0.018, -0.022, 0.026, 0.02, 0.015, 0.024)); P.push(blob(-0.006, -0.019, 0.002, 0.026, 0.011, 0.038)); A = [[-0.014, -0.026, 0.04], [-0.11, -0.19, 0.34], 0.03, 0.05];
  } else {                                               // a fist, knuckles forward
    [-0.0305, -0.0105, 0.0098, 0.029].forEach((x, i) => { const r = R * (i === 0 ? 0.92 : 1.02), u = i === 0 ? -0.004 : 0; F.push(...chain([[x * 0.94, 0.016, -0.002], [x, 0.0175 + u, -0.036], [x, -0.012, -0.045], [x, -0.021, -0.022], [x, -0.008, -0.013]], r)); K.push(blob(x, 0.022 + u, -0.033, 0.0088, 0.0062, 0.0098)); });
    F.push(...chain([[-0.032, -0.004, 0.016], [-0.04, -0.018, -0.012], [-0.022, -0.029, -0.034], [0.004, -0.031, -0.038]], R * 1.15)); F.push(blob(0, 0.004, -0.001, 0.039, 0.021, 0.034), blob(-0.02, -0.006, 0.008, 0.021, 0.02, 0.024)); P.push(blob(0, -0.009, 0.0, 0.032, 0.016, 0.03)); A = [[0, 0.002, 0.024], [0.055, -0.21, 0.66], 0.031, 0.062];
  }
  const a = arm(...A); F.push(a.wrist); return { glove: finish(F, 14), knuck: finish(K, 14), palm: finish(P, 14), sleeve: finish([a.sleeve], 9) };
}
const hg = {};
function hand(kind, sleeve, mirror) {
  const m = mats(), h = hg[kind] || (hg[kind] = handGeo(kind)), g = new THREE.Group(); for (const [k, ma] of [['glove', m.glove], ['knuck', m.knuck], ['palm', m.palm], ['sleeve', sleeve]]) g.add(new THREE.Mesh(h[k], ma)); if (mirror) g.scale.x = -1; return g;
}
/* both hands on weapon `id`, placed for a gun that sits at the origin and points down -Z */
function hands(id, sleeve) {
  const g = new THREE.Group(), u = build(id, false).userData, r = u.grip.r, l = u.grip.l; let R;
  if (id === 'fists') { R = hand('fist', sleeve); R.position.set(0.13, -0.1, -0.3); R.rotation.set(0.35, 0.16, -0.5); const L = hand('fist', sleeve, true); L.position.set(-0.19, -0.085, -0.35); L.rotation.set(0.35, -0.2, 0.5); g.add(R, L); return g; }
  if (id === 'knife' || id === 'pan') { R = hand('handle', sleeve); R.rotation.set(-Math.PI / 2 + 0.25, 0, 0); R.position.set(-r.x, r.y, -r.z); g.add(R); return g; }
  R = hand('grip', sleeve); R.position.set(-r.x, r.y, -r.z); R.rotation.x = 0.28; g.add(R); if (l) { const L = hand('under', sleeve); L.position.set(-l.x, l.y, -l.z); g.add(L); } return g;
}
return { init, build, hands, mats };
})();
