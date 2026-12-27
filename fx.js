/* Combat effects: GPU particle systems (dust / smoke / sparks / fire / blood), bullet-hole + scorch decals,
   shell casings, star-shaped muzzle flashes and the grenade explosion. Needs THREE, shared.js (boxes, groundAt) and FX.init(). */
const FX = (() => {
  const { boxes, groundAt, heightAt } = Shared;
  const TAU = Math.PI * 2, rnd = (a, b) => a + Math.random() * (b - a);
  let scene = null, camera = null, renderer = null, TOUCH = false;
  const _sz = new THREE.Vector2(), _q = new THREE.Quaternion(), _n = new THREE.Vector3(), Z = new THREE.Vector3(0, 0, 1);
  const rgb = h => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255];
  const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  const ctex = c => { const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; };

  /* ---------- procedural textures (lazy) ---------- */
  const T = {};
  function starTex() {
    if (T.star) return T.star;
    const c = canvas(128, 128), g = c.getContext('2d'), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, '#fff'); gr.addColorStop(0.1, '#fff2b8'); gr.addColorStop(0.3, 'rgba(255,160,50,0.55)'); gr.addColorStop(1, 'rgba(255,100,0,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    g.translate(64, 64);
    for (let k = 0; k < 8; k++) {
      g.save(); g.rotate(k * Math.PI / 4 + (k % 2 ? 0.2 : 0)); const L = k % 2 ? 34 : 62, w = k % 2 ? 3 : 4.5;
      const lg = g.createLinearGradient(0, 0, L, 0); lg.addColorStop(0, 'rgba(255,255,230,1)'); lg.addColorStop(0.5, 'rgba(255,200,90,0.6)'); lg.addColorStop(1, 'rgba(255,140,30,0)');
      g.fillStyle = lg; g.beginPath(); g.moveTo(0, -w); g.lineTo(L, 0); g.lineTo(0, w); g.closePath(); g.fill(); g.restore();
    }
    return (T.star = ctex(c));
  }
  function streakTex() {
    if (T.streak) return T.streak;
    const c = canvas(128, 64), g = c.getContext('2d'); g.translate(0, 32); g.scale(1, 0.42);
    const gr = g.createRadialGradient(10, 0, 0, 10, 0, 118); gr.addColorStop(0, '#fff'); gr.addColorStop(0.25, 'rgba(255,225,140,0.9)'); gr.addColorStop(0.6, 'rgba(255,140,30,0.35)'); gr.addColorStop(1, 'rgba(255,90,0,0)');
    g.fillStyle = gr; g.fillRect(0, -80, 128, 160);
    return (T.streak = ctex(c));
  }
  function holeTex() {
    if (T.hole) return T.hole;
    const c = canvas(64, 64), g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(4,4,4,1)'); gr.addColorStop(0.2, 'rgba(8,8,8,0.97)'); gr.addColorStop(0.3, 'rgba(26,24,21,0.7)'); gr.addColorStop(0.55, 'rgba(46,42,36,0.25)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64); g.strokeStyle = 'rgba(18,16,14,0.4)'; g.lineWidth = 1.2;
    for (let i = 0; i < 8; i++) { const a = Math.random() * TAU, l = rnd(10, 28); g.beginPath(); g.moveTo(32, 32); g.lineTo(32 + Math.cos(a) * l, 32 + Math.sin(a) * l); g.stroke(); }
    return (T.hole = ctex(c));
  }
  function scorchTex() {
    if (T.scorch) return T.scorch;
    const c = canvas(128, 128), g = c.getContext('2d'), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(4,4,4,0.9)'); gr.addColorStop(0.4, 'rgba(10,8,6,0.65)'); gr.addColorStop(0.75, 'rgba(22,18,14,0.22)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 26; i++) { const a = Math.random() * TAU, r = rnd(18, 52), s = rnd(4, 11); g.fillStyle = `rgba(8,6,4,${rnd(0.12, 0.3)})`; g.beginPath(); g.arc(64 + Math.cos(a) * r, 64 + Math.sin(a) * r, s, 0, TAU); g.fill(); }
    g.strokeStyle = 'rgba(8,6,4,0.3)'; g.lineWidth = 2;
    for (let i = 0; i < 14; i++) { const a = Math.random() * TAU, l = rnd(30, 60); g.beginPath(); g.moveTo(64 + Math.cos(a) * 14, 64 + Math.sin(a) * 14); g.lineTo(64 + Math.cos(a) * l, 64 + Math.sin(a) * l); g.stroke(); }
    return (T.scorch = ctex(c));
  }

  /* ---------- GPU particle system (one Points object per blend mode) ---------- */
  const VS = `attribute float aSize; attribute float aAlpha; attribute float aSeed; attribute vec3 aColor; uniform float uScale;
varying float vA; varying float vS; varying vec3 vC;
void main(){ vA=aAlpha; vS=aSeed; vC=aColor; vec4 mv=modelViewMatrix*vec4(position,1.0); gl_PointSize=clamp(aSize*uScale/max(-mv.z,0.05),0.0,320.0); gl_Position=projectionMatrix*mv; }`;
  const FS = `uniform float uPow; uniform float uNoise; varying float vA; varying float vS; varying vec3 vC;
float h(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
float nz(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1.0,0.0)),f.x),mix(h(i+vec2(0.0,1.0)),h(i+vec2(1.0,1.0)),f.x),f.y); }
void main(){ vec2 d=gl_PointCoord-0.5; float r=length(d)*2.0; if(r>=1.0) discard;
  float a=pow(1.0-r,uPow); a*=mix(1.0,0.35+1.1*nz(d*5.0+vS*19.0),uNoise); gl_FragColor=vec4(vC,clamp(a,0.0,1.0)*vA); }`;

  function PSys(max, additive, pw, noise) {
    const P = [], free = [];
    const pos = new Float32Array(max * 3), col = new Float32Array(max * 3), siz = new Float32Array(max), alp = new Float32Array(max), sd = new Float32Array(max);
    const geo = new THREE.BufferGeometry(), attr = (a, n, name) => { const b = new THREE.BufferAttribute(a, n); b.setUsage(THREE.DynamicDrawUsage); geo.setAttribute(name, b); return b; };
    const aP = attr(pos, 3, 'position'), aC = attr(col, 3, 'aColor'), aS = attr(siz, 1, 'aSize'), aA = attr(alp, 1, 'aAlpha'), aD = attr(sd, 1, 'aSeed');
    geo.setDrawRange(0, 0);
    const mat = new THREE.ShaderMaterial({ uniforms: { uScale: { value: 700 }, uPow: { value: pw }, uNoise: { value: noise } }, vertexShader: VS, fragmentShader: FS, transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending });
    const pts = new THREE.Points(geo, mat); pts.frustumCulled = false; pts.renderOrder = additive ? 4 : 3; pts.visible = false;
    return {
      pts, mat,
      emit(o) {
        if (P.length >= max) return;
        const p = free.pop() || {};
        p.x = o.x; p.y = o.y; p.z = o.z; p.vx = o.vx || 0; p.vy = o.vy || 0; p.vz = o.vz || 0; p.age = 0; p.life = o.life; p.s0 = o.s0; p.s1 = o.s1 == null ? o.s0 : o.s1;
        p.c0 = o.c0; p.c1 = o.c1 || o.c0; p.a = o.a == null ? 1 : o.a; p.drag = o.drag || 0; p.grav = o.grav || 0; p.fp = o.fp || 1; p.seed = Math.random();
        P.push(p);
      },
      clear() { for (const p of P) free.push(p); P.length = 0; pts.visible = false; geo.setDrawRange(0, 0); },
      update(dt) {
        for (let i = P.length - 1; i >= 0; i--) {
          const p = P[i]; p.age += dt;
          if (p.age >= p.life) { free.push(p); P[i] = P[P.length - 1]; P.pop(); continue; }
          const k = Math.exp(-p.drag * dt); p.vx *= k; p.vy = p.vy * k - p.grav * dt; p.vz *= k;
          p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
          const fl = heightAt(p.x, p.z) + 0.03; if (p.y < fl) { p.y = fl; if (p.vy < 0) p.vy *= -0.3; p.vx *= 0.7; p.vz *= 0.7; }
        }
        const n = P.length; pts.visible = n > 0; if (!n) return;
        for (let i = 0; i < n; i++) {
          const p = P[i], t = p.age / p.life, e = 1 - (1 - t) * (1 - t), i3 = i * 3;
          pos[i3] = p.x; pos[i3 + 1] = p.y; pos[i3 + 2] = p.z;
          col[i3] = p.c0[0] + (p.c1[0] - p.c0[0]) * t; col[i3 + 1] = p.c0[1] + (p.c1[1] - p.c0[1]) * t; col[i3 + 2] = p.c0[2] + (p.c1[2] - p.c0[2]) * t;
          siz[i] = p.s0 + (p.s1 - p.s0) * e; alp[i] = p.a * Math.min(1, p.age * 18) * Math.pow(1 - t, p.fp); sd[i] = p.seed;
        }
        aP.needsUpdate = aC.needsUpdate = aS.needsUpdate = aA.needsUpdate = aD.needsUpdate = true; geo.setDrawRange(0, n);
      },
    };
  }
  let smoke = null, fire = null;                     // smoke = normal blending (dust, smoke, blood, debris), fire = additive (sparks, flames)

  /* ---------- decals ---------- */
  function Decals(max) {
    const list = []; let idx = 0; const geo = new THREE.PlaneGeometry(1, 1);
    return {
      add(x, y, z, nx, ny, nz, size, tex, life, op) {
        let d = list[idx];
        if (!d) {
          const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, fog: true });
          const m = new THREE.Mesh(geo, mat); m.renderOrder = 2; scene.add(m); d = list[idx] = { m, mat, age: 0, life: 0, op: 1 };
        }
        idx = (idx + 1) % max;
        _n.set(nx, ny, nz); _q.setFromUnitVectors(Z, _n); d.m.quaternion.copy(_q); d.m.rotateZ(Math.random() * TAU);
        d.m.position.set(x + nx * 0.012, y + ny * 0.012, z + nz * 0.012); d.m.scale.set(size, size, 1);
        d.age = 0; d.life = life; d.op = op; d.mat.opacity = op; d.m.visible = true;
      },
      update(dt) { for (const d of list) { if (!d.m.visible) continue; d.age += dt; const left = d.life - d.age; if (left <= 0) { d.m.visible = false; continue; } if (left < 3) d.mat.opacity = d.op * left / 3; } },
      clear() { for (const d of list) d.m.visible = false; },
    };
  }
  let holes = null, scorches = null;

  /* ---------- surface lookup (the server only sends the hit point) ---------- */
  const SN = { x: 0, y: 1, z: 0, ground: true };
  function surfNormal(x, y, z) {
    let best = 1e9, nx = 0, ny = 1, nz = 0; const e = 0.08;
    const near = Shared.near(x, z);
    for (let i = 0; i < near.length; i++) {
      const b = near[i];
      if (x < b.minX - e || x > b.maxX + e || z < b.minZ - e || z > b.maxZ + e || y < b.minY - e || y > b.top + e) continue;
      let d;
      if ((d = Math.abs(x - b.minX)) < best) { best = d; nx = -1; ny = 0; nz = 0; }
      if ((d = Math.abs(x - b.maxX)) < best) { best = d; nx = 1; ny = 0; nz = 0; }
      if ((d = Math.abs(z - b.minZ)) < best) { best = d; nx = 0; ny = 0; nz = -1; }
      if ((d = Math.abs(z - b.maxZ)) < best) { best = d; nx = 0; ny = 0; nz = 1; }
      if ((d = Math.abs(y - b.top)) < best) { best = d; nx = 0; ny = 1; nz = 0; }
      if ((d = Math.abs(y - b.minY)) < best) { best = d; nx = 0; ny = -1; nz = 0; }
    }
    SN.ground = y - heightAt(x, z) < 0.12 && best > 0.03;
    if (SN.ground || best > 0.12) { nx = (heightAt(x - 1, z) - heightAt(x + 1, z)) * 0.5; nz = (heightAt(x, z - 1) - heightAt(x, z + 1)) * 0.5; ny = 1; const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l; }     // up (tilted on a hill)
    SN.x = nx; SN.y = ny; SN.z = nz; return SN;
  }

  /* ---------- shell casings ---------- */
  const casings = []; let cGeo = null, cBrass = null, cRed = null, lastTink = 0; const _g = { x: 0, y: 0, z: 0 };
  function casing(pos, vel, kind) {
    if (!cGeo) { cGeo = new THREE.CylinderGeometry(0.0065, 0.0065, 0.036, 6); cBrass = new THREE.MeshStandardMaterial({ color: 0xc9a13a, metalness: 0.85, roughness: 0.32 }); cRed = new THREE.MeshStandardMaterial({ color: 0xb02a20, metalness: 0.1, roughness: 0.6 }); }
    if (casings.length >= (TOUCH ? 14 : 30)) { const o = casings.shift(); scene.remove(o.m); }
    const m = new THREE.Mesh(cGeo, kind === 1 ? cRed : cBrass); m.castShadow = false; m.scale.setScalar(kind === 1 ? 1.7 : kind === 2 ? 1.6 : 1);
    m.position.copy(pos); m.rotation.set(rnd(0, TAU), rnd(0, TAU), rnd(0, TAU)); scene.add(m);
    casings.push({ m, vx: vel.x, vy: vel.y, vz: vel.z, sx: rnd(-20, 20), sy: rnd(-20, 20), sz: rnd(-20, 20), age: 0, rest: false, bounced: false });
  }
  function updateCasings(dt) {
    for (let i = casings.length - 1; i >= 0; i--) {
      const c = casings[i], m = c.m; c.age += dt;
      if (c.age > 7) { scene.remove(m); casings.splice(i, 1); continue; }
      if (c.age > 6) m.scale.multiplyScalar(0.9);
      if (c.rest) continue;
      c.vy -= 15 * dt; m.position.x += c.vx * dt; m.position.y += c.vy * dt; m.position.z += c.vz * dt;
      m.rotation.x += c.sx * dt; m.rotation.y += c.sy * dt; m.rotation.z += c.sz * dt;
      _g.x = m.position.x; _g.y = m.position.y; _g.z = m.position.z;
      const g = groundAt(_g) + 0.01;
      if (m.position.y <= g && c.vy < 0) {
        m.position.y = g;
        if (c.vy < -1.3) {
          c.vy *= -0.3; c.vx *= 0.5; c.vz *= 0.5; c.sx *= 0.5; c.sy *= 0.5; c.sz *= 0.5;
          if (!c.bounced) { c.bounced = true; const t = performance.now(); if (api.onTink && t - lastTink > 70) { lastTink = t; api.onTink(0.14); } }
        } else { c.vy = 0; c.vx *= 0.7; c.vz *= 0.7; c.sx *= 0.6; c.sy *= 0.6; c.sz *= 0.6; if (Math.abs(c.vx) + Math.abs(c.vz) < 0.15) { c.rest = true; m.rotation.x = Math.PI / 2; m.rotation.z = rnd(0, TAU); } }
      }
    }
  }

  /* ---------- muzzle flash model (a Group: toggle .visible, spin .rotation.z) ---------- */
  let fMats = null;
  function makeFlash(s) {
    if (!fMats) { const o = { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide }; fMats = { star: new THREE.MeshBasicMaterial(Object.assign({ map: starTex() }, o)), streak: new THREE.MeshBasicMaterial(Object.assign({ map: streakTex() }, o)) }; }
    const g = new THREE.Group(), star = new THREE.Mesh(new THREE.PlaneGeometry(s * 4, s * 4), fMats.star); star.position.z = s * 0.5; g.add(star);
    const gs = new THREE.PlaneGeometry(s * 9, s * 2.6).rotateY(-Math.PI / 2).translate(0, 0, s * 4.5);
    g.add(new THREE.Mesh(gs, fMats.streak)); const m2 = new THREE.Mesh(gs, fMats.streak); m2.rotation.z = Math.PI / 2; g.add(m2);
    g.visible = false; g.traverse(o => { o.renderOrder = 6; }); return g;
  }

  /* ---------- effects ---------- */
  let DUST = rgb(0xb4ac9c), DIRT = rgb(0x85755d);
  const SMOKE0 = rgb(0x4a4743), SMOKE1 = rgb(0x8a867f), BLOOD = rgb(0x8c0a0a), BLOOD2 = rgb(0x5a0606), CHIP = rgb(0x6d6a64);
  const SP0 = rgb(0xfff0b0), SP1 = rgb(0xff6a1a), F0 = rgb(0xfff0c0), F1 = rgb(0xff5a10);

  function impact(x, y, z, lite) {
    if (!scene) return;
    const n = surfNormal(x, y, z), nx = n.x, ny = n.y, nz = n.z, ground = n.ground, col = ground ? DIRT : DUST;
    holes.add(x, y, z, nx, ny, nz, rnd(0.15, 0.22), holeTex(), 28, ground ? 0.85 : 1);
    for (let i = lite ? 1 : 2; i--;) {
      const sp = rnd(0.8, 2);
      smoke.emit({ x: x + nx * 0.03, y: y + ny * 0.03, z: z + nz * 0.03, vx: nx * sp + rnd(-0.5, 0.5), vy: ny * sp + rnd(0.2, 0.8), vz: nz * sp + rnd(-0.5, 0.5), life: rnd(0.45, 0.85), s0: 0.1, s1: rnd(0.4, 0.65), c0: col, c1: col, a: ground ? 0.5 : 0.42, drag: 3, grav: -0.4 });
    }
    if (!ground) for (let i = lite ? 1 : 4; i--;) {
      const sp = rnd(2, 6);
      fire.emit({ x, y, z, vx: nx * sp + rnd(-2, 2), vy: ny * sp + rnd(-1, 2.5), vz: nz * sp + rnd(-2, 2), life: rnd(0.14, 0.3), s0: 0.06, s1: 0.015, c0: SP0, c1: SP1, a: 1, drag: 0.6, grav: 14, fp: 0.6 });
    }
    for (let i = lite ? 1 : 3; i--;) {
      const sp = rnd(2, 5);
      smoke.emit({ x, y, z, vx: nx * sp + rnd(-1.5, 1.5), vy: ny * sp + rnd(0, 2.5), vz: nz * sp + rnd(-1.5, 1.5), life: rnd(0.35, 0.7), s0: 0.035, s1: 0.03, c0: ground ? DIRT : CHIP, a: 1, drag: 0.5, grav: 16, fp: 0.4 });
    }
  }
  function blood(x, y, z, head, dx, dy, dz) {      // (dx,dy,dz) = unit direction the bullet was travelling (optional)
    if (!scene) return;
    const dir = dx !== undefined, q = TOUCH ? 0.6 : 1, k = head ? 1.5 : 1;
    // spray that carries on through the body, along the bullet direction
    for (let i = Math.round((head ? 16 : 10) * q); i--;) {
      const sp = rnd(2.5, 7) * k;
      smoke.emit({ x, y, z, vx: (dir ? dx * sp : 0) + rnd(-1.8, 1.8), vy: (dir ? dy * sp : 0) + rnd(-0.3, 2.2) + 0.4, vz: (dir ? dz * sp : 0) + rnd(-1.8, 1.8),
        life: rnd(0.45, 0.95), s0: 0.075, s1: 0.04, c0: BLOOD, a: 0.95, drag: 0.8, grav: 13, fp: 0.35 });
    }
    // splash back toward the shooter
    if (dir) for (let i = Math.round(4 * q); i--;) {
      const sp = rnd(1.2, 3.2);
      smoke.emit({ x, y, z, vx: -dx * sp + rnd(-1, 1), vy: -dy * sp + rnd(0, 1.6), vz: -dz * sp + rnd(-1, 1), life: rnd(0.35, 0.7), s0: 0.06, s1: 0.035, c0: BLOOD, a: 0.9, drag: 1, grav: 12, fp: 0.4 });
    }
    // red mist that hangs in the air
    for (let i = head ? 3 : 2; i--;) {
      smoke.emit({ x, y, z, vx: (dir ? dx * 1.6 : 0) + rnd(-0.6, 0.6), vy: rnd(0, 0.9), vz: (dir ? dz * 1.6 : 0) + rnd(-0.6, 0.6), life: rnd(0.4, 0.7), s0: 0.2, s1: head ? 0.95 : 0.7, c0: BLOOD2, c1: BLOOD, a: 0.6, drag: 2.4, fp: 1.2 });
    }
    // quick bright flash so the hit reads at a glance (bigger on a headshot)
    fire.emit({ x, y, z, life: head ? 0.16 : 0.1, s0: head ? 0.5 : 0.28, s1: head ? 1.2 : 0.7, c0: rgb(0xff3a24), c1: rgb(0x90100a), a: 0.7, fp: 1.4 });
  }

  const rings = []; let ringGeo = null;
  function boom(x, y, z) {
    if (!scene) return;
    const q = TOUCH ? 0.55 : 1, cnt = n => Math.max(2, Math.round(n * q)), gy = groundAt({ x, y: y + 0.6, z }), nearGround = y - gy < 2;
    // flash
    fire.emit({ x, y: y + 0.4, z, life: 0.14, s0: 5, s1: 9, c0: [1, 1, 0.9], c1: F1, a: 1, fp: 1.6 });
    // fireball
    for (let i = cnt(18); i--;) {
      const a = rnd(0, TAU), sp = rnd(1.5, 7), up = rnd(0.5, 5);
      fire.emit({ x: x + rnd(-0.4, 0.4), y: y + rnd(0.1, 0.7), z: z + rnd(-0.4, 0.4), vx: Math.cos(a) * sp, vy: up, vz: Math.sin(a) * sp, life: rnd(0.4, 0.8), s0: rnd(0.9, 1.5), s1: rnd(3.2, 4.8), c0: F0, c1: F1, a: 0.9, drag: 3.2, grav: -3, fp: 1.4 });
    }
    // rising smoke column
    for (let i = cnt(30); i--;) {
      const a = rnd(0, TAU), sp = rnd(0.4, 3.2);
      smoke.emit({ x: x + rnd(-0.5, 0.5), y: y + rnd(0.2, 0.9), z: z + rnd(-0.5, 0.5), vx: Math.cos(a) * sp, vy: rnd(2, 6.5), vz: Math.sin(a) * sp, life: rnd(1.8, 3.6), s0: rnd(1, 1.6), s1: rnd(4.5, 7), c0: SMOKE0, c1: SMOKE1, a: 0.8, drag: 1.5, grav: -0.9, fp: 1 });
    }
    // sparks
    for (let i = cnt(44); i--;) {
      const a = rnd(0, TAU), sp = rnd(7, 22), up = rnd(-0.1, 1);
      fire.emit({ x, y: y + 0.4, z, vx: Math.cos(a) * sp * (1 - up * 0.5), vy: up * sp, vz: Math.sin(a) * sp * (1 - up * 0.5), life: rnd(0.5, 1.2), s0: 0.1, s1: 0.03, c0: SP0, c1: SP1, a: 1, drag: 0.35, grav: 22, fp: 0.7 });
    }
    // debris + dust shock ring on the ground
    for (let i = cnt(14); i--;) {
      const a = rnd(0, TAU), sp = rnd(3, 9);
      smoke.emit({ x, y: y + 0.3, z, vx: Math.cos(a) * sp, vy: rnd(5, 13), vz: Math.sin(a) * sp, life: rnd(1.1, 2), s0: 0.14, s1: 0.1, c0: nearGround ? DIRT : CHIP, a: 1, drag: 0.3, grav: 20, fp: 0.3 });
    }
    if (nearGround) {
      for (let i = cnt(20); i--;) {
        const a = (i / cnt(20)) * TAU + rnd(-0.15, 0.15), sp = rnd(9, 15);
        smoke.emit({ x, y: gy + 0.35, z, vx: Math.cos(a) * sp, vy: rnd(0.2, 1.2), vz: Math.sin(a) * sp, life: rnd(0.6, 1.0), s0: 0.9, s1: 3.2, c0: DIRT, c1: DUST, a: 0.55, drag: 3.4, grav: -0.2 });
      }
      if (!ringGeo) ringGeo = new THREE.RingGeometry(0.82, 1, 44).rotateX(-Math.PI / 2);
      const mat = new THREE.MeshBasicMaterial({ color: 0xffe2b0, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide });
      const m = new THREE.Mesh(ringGeo, mat); m.position.set(x, gy + 0.08, z); m.renderOrder = 4; scene.add(m); rings.push({ m, t: 0 });
      scorches.add(x, gy, z, 0, 1, 0, rnd(4.2, 5.4), scorchTex(), 60, 0.85);
    }
  }
  function updateRings(dt) {
    for (let i = rings.length - 1; i >= 0; i--) {
      const r = rings[i]; r.t += dt; const f = r.t / 0.45;
      if (f >= 1) { scene.remove(r.m); r.m.material.dispose(); rings.splice(i, 1); continue; }
      r.m.scale.setScalar(1 + f * 9); r.m.material.opacity = 0.6 * (1 - f) * (1 - f);
    }
  }

  /* ---------- smoke grenade clouds ----------
     Big soft camera-facing puffs, all drawn by one instanced mesh (point sprites have a size limit, so they'd leave holes up close).
     Each cloud grows for SMOKE_GROW s, sits there and thins out over the last SMOKE_FADE s. Puffs very close to the camera fade out
     (no hard cut at the near plane); inside the cloud the game lays a grey screen over everything (smokeAt). */
  const { SMOKE_GROW, SMOKE_FADE, smokeRadius, smokeBlocks: sBlocks } = Shared;
  const CVS = `attribute vec3 iPos; attribute vec4 iDat; varying vec2 vUv; varying float vA; varying float vSh; varying float vSeed;
void main(){ float c=cos(iDat.z), s=sin(iDat.z); vec2 p=vec2(position.x*c-position.y*s, position.x*s+position.y*c)*iDat.x;
  vec3 R=vec3(viewMatrix[0][0],viewMatrix[1][0],viewMatrix[2][0]), U=vec3(viewMatrix[0][1],viewMatrix[1][1],viewMatrix[2][1]);
  vec4 mv=viewMatrix*vec4(iPos+R*p.x+U*p.y,1.0); vUv=uv; vSh=iDat.w; vSeed=fract(iDat.z*0.37);
  vA=iDat.y*smoothstep(0.25,2.4,-mv.z); gl_Position=projectionMatrix*mv; }`;
  const CFS = `varying vec2 vUv; varying float vA; varying float vSh; varying float vSeed;
float h(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
float nz(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1.0,0.0)),f.x),mix(h(i+vec2(0.0,1.0)),h(i+vec2(1.0,1.0)),f.x),f.y); }
void main(){ vec2 d=vUv-0.5; float r=length(d)*2.0; if(r>=1.0) discard;
  float n=nz(d*3.0+vSeed*41.0)*0.6+nz(d*7.0-vSeed*17.0)*0.4;
  float a=clamp(pow(1.0-r,1.15)*(0.45+0.9*n),0.0,1.0)*vA; if(a<0.004) discard;
  gl_FragColor=vec4(vec3(vSh)*(0.92+0.16*(0.5+d.y)),a); }`;
  const clouds = []; let cloudMesh = null, cP = null, cD = null, CMAX = 0;
  const nowC = () => performance.now() / 1000;
  function initClouds() {
    CMAX = TOUCH ? 160 : 300;
    const base = new THREE.PlaneGeometry(1, 1), geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index; geo.setAttribute('position', base.attributes.position); geo.setAttribute('uv', base.attributes.uv);
    cP = new THREE.InstancedBufferAttribute(new Float32Array(CMAX * 3), 3); cD = new THREE.InstancedBufferAttribute(new Float32Array(CMAX * 4), 4);
    cP.setUsage(THREE.DynamicDrawUsage); cD.setUsage(THREE.DynamicDrawUsage); geo.setAttribute('iPos', cP); geo.setAttribute('iDat', cD); geo.instanceCount = 0;
    cloudMesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({ vertexShader: CVS, fragmentShader: CFS, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    cloudMesh.frustumCulled = false; cloudMesh.renderOrder = 3; cloudMesh.visible = false; scene.add(cloudMesh);
  }
  /* a smoke grenade went off at (x,y,z): the cloud lasts `dur` s; `age` = how long ago (someone joining sees a cloud that is already there) */
  function smokeCloud(x, y, z, dur, age = 0) {
    if (!scene) return;
    const t0 = nowC() - age, n = TOUCH ? 24 : 40, puffs = [];
    for (let i = 0; i < n; i++) {
      const a = rnd(0, TAU), rr = Math.pow(Math.random(), 0.7) * 4.4, hh = rnd(0.2, 3.6) * (1 - rr / 9);
      puffs.push({ ox: Math.cos(a) * rr, oy: hh, oz: Math.sin(a) * rr, s: rnd(3.4, 5.6), rot: rnd(0, TAU), vr: rnd(-0.1, 0.1), sh: rnd(0.6, 0.76), ph: rnd(0, TAU) });
    }
    clouds.push({ x, y, z, t0, end: t0 + dur, puffs });
    if (age < 0.5) {                                  // the pop: a quick white gush out of the canister
      for (let i = TOUCH ? 8 : 16; i--;) { const a = rnd(0, TAU), sp = rnd(2, 6); smoke.emit({ x, y: y + 0.2, z, vx: Math.cos(a) * sp, vy: rnd(1, 4), vz: Math.sin(a) * sp, life: rnd(0.8, 1.6), s0: 0.6, s1: 2.6, c0: [0.85, 0.86, 0.87], c1: [0.7, 0.71, 0.72], a: 0.7, drag: 2.5, grav: -0.6 }); }
    }
  }
  function updateClouds() {
    if (!cloudMesh) return;
    const now = nowC(); let k = 0;
    for (let i = clouds.length - 1; i >= 0; i--) if (now >= clouds[i].end) clouds.splice(i, 1);
    for (const c of clouds) {
      const age = now - c.t0, g = 1 - Math.pow(1 - Math.min(1, age / SMOKE_GROW), 2.2), fade = clamp01((c.end - now) / SMOKE_FADE), A = 0.94 * fade * Math.min(1, age * 2.5);
      for (const p of c.puffs) {
        if (k >= CMAX) break;
        const sp = 0.3 + 0.7 * g, wob = Math.sin(now * 0.25 + p.ph) * 0.35, i3 = k * 3, i4 = k * 4;
        cP.array[i3] = c.x + p.ox * sp + wob; cP.array[i3 + 1] = c.y + 0.3 + p.oy * (0.35 + 0.65 * g) + Math.sin(now * 0.18 + p.ph * 2) * 0.15; cP.array[i3 + 2] = c.z + p.oz * sp - wob * 0.6;
        cD.array[i4] = p.s * (0.4 + 0.6 * g) * (1 + (1 - fade) * 0.25); cD.array[i4 + 1] = A; cD.array[i4 + 2] = p.rot + now * p.vr; cD.array[i4 + 3] = p.sh;
        k++;
      }
    }
    cloudMesh.geometry.instanceCount = k; cloudMesh.visible = k > 0;
    if (k) { cP.needsUpdate = true; cD.needsUpdate = true; }
  }
  const clamp01 = v => v < 0 ? 0 : v > 1 ? 1 : v;
  /* how deep the point is inside smoke: 0 = clear air, 1 = the thick of it */
  function smokeAt(x, y, z) {
    const now = nowC(); let best = 0;
    for (const c of clouds) {
      const r = smokeRadius(c, now); if (r < 0.5) continue;
      const d = Math.hypot(x - c.x, (y - c.y - 1.6) * 1.4, z - c.z);
      best = Math.max(best, clamp01((1 - d / (r * 1.05)) * 1.8));
    }
    return best;
  }

  /* ---------- molotov fire ----------
     A patch of burning ground: flames (additive particles) over the whole disc, black smoke and embers rising off it, a flickering light and a scorch mark.
     The disc shrinks over the last MOLO_FADE s, the same way the server shrinks the damage area, so what you see is where it burns. */
  const { MOLO_R, MOLO_FADE } = Shared, fires = [], FL0 = [1, 0.82, 0.3], FL1 = [0.92, 0.22, 0.04], FB0 = [1, 0.58, 0.08], FB1 = [0.72, 0.1, 0.02], BLK0 = [0.16, 0.15, 0.14], BLK1 = [0.36, 0.34, 0.32];
  let fireLight = null;
  function moloFire(x, y, z, dur, age = 0) {
    if (!scene) return;
    const t0 = nowC() - age; fires.push({ x, y, z, t0, end: t0 + dur, acc: 0, acc2: 0, acc3: 0 });
    if (age < 0.5) {                                  // the bottle breaks: a ball of flame and burning liquid thrown outwards
      fire.emit({ x, y: y + 0.4, z, life: 0.16, s0: 3, s1: 5.5, c0: [1, 0.95, 0.7], c1: FL1, a: 1, fp: 1.6 });
      for (let i = TOUCH ? 14 : 28; i--;) { const a = rnd(0, TAU), sp = rnd(2.5, 8); const o = { x, y: y + 0.2, z, vx: Math.cos(a) * sp, vy: rnd(0.6, 3.6), vz: Math.sin(a) * sp, life: rnd(0.45, 0.9), s0: rnd(0.6, 1.2), s1: 0.25, drag: 2.2, grav: 4, fp: 1.1 }; smoke.emit({ ...o, c0: FB0, c1: FB1, a: 0.92 }); fire.emit({ ...o, s0: o.s0 * 0.6, c0: FL0, c1: FL1, a: 0.7 }); }
      scorches.add(x, y, z, 0, 1, 0, rnd(5.2, 6.2), scorchTex(), 40, 0.8);
    }
  }
  const fireRad = (f, now) => MOLO_R * Math.min(1, (f.end - now) / MOLO_FADE) * Math.min(1, 0.35 + (now - f.t0) * 2.2);
  function updateFires(dt) {
    const now = nowC(); let nearest = null, nd = 1e9;
    for (let i = fires.length - 1; i >= 0; i--) if (now >= fires[i].end) fires.splice(i, 1);
    for (const f of fires) {
      const r = fireRad(f, now); if (r < 0.2) continue;
      const q = TOUCH ? 0.55 : 1, area = (r / MOLO_R) * (r / MOLO_R);
      f.acc += dt * 70 * q * area; f.acc2 += dt * 6 * q * area; f.acc3 += dt * 7 * q * area;
      while (f.acc >= 1) { f.acc--; const a = rnd(0, TAU), d = Math.sqrt(Math.random()) * r * 0.96, hx = f.x + Math.cos(a) * d, hz = f.z + Math.sin(a) * d, fy = Math.max(f.y, heightAt(hx, hz)); const o = { x: hx, y: fy + 0.05, z: hz, vx: rnd(-0.4, 0.4), vy: rnd(1.5, 3.6), vz: rnd(-0.4, 0.4), life: rnd(0.55, 1.1), s0: rnd(1.5, 2.2) * (0.55 + 0.45 * area), s1: 0.45, drag: 0.9, grav: -1.4, fp: 0.9 }; smoke.emit({ ...o, c0: FB0, c1: FB1, a: 0.9 }); if (Math.random() < 0.6) fire.emit({ ...o, s0: o.s0 * 0.55, life: o.life * 0.7, c0: FL0, c1: FL1, a: 0.7 }); }
      while (f.acc2 >= 1) { f.acc2--; const a = rnd(0, TAU), d = Math.sqrt(Math.random()) * r * 0.7; smoke.emit({ x: f.x + Math.cos(a) * d, y: f.y + 0.9, z: f.z + Math.sin(a) * d, vx: rnd(-0.4, 0.4), vy: rnd(1.4, 3), vz: rnd(-0.4, 0.4), life: rnd(1.6, 2.8), s0: 0.7, s1: rnd(2.2, 3.4), c0: BLK0, c1: BLK1, a: 0.4, drag: 0.7, grav: -0.9, fp: 1 }); }
      while (f.acc3 >= 1) { f.acc3--; const a = rnd(0, TAU), d = Math.sqrt(Math.random()) * r * 0.9; fire.emit({ x: f.x + Math.cos(a) * d, y: f.y + 0.3, z: f.z + Math.sin(a) * d, vx: rnd(-1, 1), vy: rnd(2.5, 6), vz: rnd(-1, 1), life: rnd(0.8, 1.5), s0: 0.07, s1: 0.025, c0: SP0, c1: SP1, a: 1, drag: 0.5, grav: 3, fp: 0.7 }); }
      const d = Math.hypot(f.x - camera.position.x, f.z - camera.position.z); if (d < nd) { nd = d; nearest = f; }
    }
    if (fireLight) {
      if (nearest && nd < 32) { fireLight.position.set(nearest.x, nearest.y + 1.3, nearest.z); fireLight.intensity = Math.PI * (14 + Math.sin(now * 23) * 3 + Math.sin(now * 37 + 1) * 3) * Math.min(1, (nearest.end - now) / MOLO_FADE) * Math.min(1, 1.4 - nd / 32); }
      else { fireLight.intensity = 0; fireLight.position.y = -50; }
    }
  }

  const api = {
    molo: moloFire, fireList: () => fires, fireRad: f => fireRad(f, nowC()),
    onTink: null, starTex, makeFlash, impact, blood, boom, casing,
    setSnow(on) { DUST = on ? rgb(0xe6edf6) : rgb(0xb4ac9c); DIRT = on ? rgb(0xd4dfec) : rgb(0x85755d); },      // dust and dirt turn into snow powder on the snow map
    smoke: smokeCloud, smokeAt, smokeBlocks: (ax, ay, az, bx, by, bz) => clouds.length > 0 && sBlocks(clouds, nowC(), ax, ay, az, bx, by, bz),
    init(o) {
      scene = o.scene; camera = o.camera; renderer = o.renderer; TOUCH = !!o.touch;
      smoke = PSys(TOUCH ? 320 : 700, false, 1.6, 0.9); fire = PSys(TOUCH ? 260 : 600, true, 2.2, 0.35);
      scene.add(smoke.pts); scene.add(fire.pts);
      holes = Decals(TOUCH ? 40 : 90); scorches = Decals(6);
      initClouds();
      fireLight = new THREE.PointLight(0xff8a30, 0, 20, 0); fireLight.position.set(0, -50, 0); scene.add(fireLight);
    },
    update(dt) {
      if (!scene) return;
      renderer.getDrawingBufferSize(_sz); const u = _sz.y / (2 * Math.tan(camera.fov * Math.PI / 360));
      smoke.mat.uniforms.uScale.value = fire.mat.uniforms.uScale.value = u;
      smoke.update(dt); fire.update(dt); holes.update(dt); scorches.update(dt); updateCasings(dt); updateRings(dt); updateClouds(); updateFires(dt);
    },
    clear() {
      if (!scene) return;
      smoke.clear(); fire.clear(); holes.clear(); scorches.clear(); clouds.length = 0; updateClouds(); fires.length = 0; if (fireLight) fireLight.intensity = 0;
      for (const c of casings) scene.remove(c.m); casings.length = 0;
      for (const r of rings) { scene.remove(r.m); r.m.material.dispose(); } rings.length = 0;
    },
  };
  return api;
})();
