(() => {
'use strict';
const S = Shared;
const { boxes, HALF, resolve, groundAt, worldShot, hasLOS, clamp, angDiff, TAU, LEAN_EYE, LEAN_BODY, LEAN_TILT } = S;
const AUTO = /[?&]auto/.test(location.search);
const $ = id => document.getElementById(id);
const rand = (a, b) => a + Math.random() * (b - a);
const nowS = () => performance.now() / 1000;
const IS_TOUCH = matchMedia('(pointer:coarse)').matches;
if (IS_TOUCH) document.body.classList.add('touch');
document.body.dataset.state = 'menu';

/* ================= RENDERER / LIGHTING ================= */
const canvas = $('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(IS_TOUCH ? 1 : Math.min(devicePixelRatio, 1.5));
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputEncoding = THREE.sRGBEncoding;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
const scene = new THREE.Scene();
const V = Visuals.init({ touch: IS_TOUCH }), lin = V.lin;
V.makeSky(scene);
scene.fog = new THREE.Fog(new THREE.Color(0.74, 0.82, 0.87).convertSRGBToLinear(), 60, 340);
const camera = new THREE.PerspectiveCamera(78, 1, 0.05, 900); camera.rotation.order = 'YXZ'; scene.add(camera);
scene.add(new THREE.HemisphereLight(lin(0xb9d2f0), lin(0x56603f), 0.9));
const sun = new THREE.DirectionalLight(lin(0xfff0d6), 1.9);
sun.position.copy(V.SUN).multiplyScalar(1.4); sun.castShadow = true; sun.shadow.mapSize.set(IS_TOUCH ? 1024 : 2048, IS_TOUCH ? 1024 : 2048);
Object.assign(sun.shadow.camera, { left: -78, right: 78, top: 78, bottom: -78, near: 10, far: 260 }); sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.03;
scene.add(sun);
function resize() { renderer.setSize(innerWidth, innerHeight, false); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); }
addEventListener('resize', resize); resize();

/* ================= WORLD ================= */
const world = new THREE.Group(); scene.add(world);
world.add(V.makeTerrain()); V.addPaths(world);
for (const b of boxes) if (b.visual) world.add(V.mesh(b));
V.addTrees(world, S.trees);
V.addGrass(world, boxes, IS_TOUCH ? 500 : 1800);
V.addClutter(world, boxes, S.trees);
V.addForest(world, IS_TOUCH ? 140 : 380);
V.decorBuildings(world, S.buildings);

/* ---- lobby backdrop (shown instead of the world while in the lobby) ---- */
const stage = new THREE.Group(); stage.visible = false; scene.add(stage);
(function buildStage() {
  const rep = (mat, n) => { for (const t of [mat.map, mat.bumpMap]) { t.repeat.set(n, n); t.needsUpdate = true; } return mat; };
  const mk = (t, n, bs) => { const m = new THREE.MeshStandardMaterial({ map: t.map.clone(), bumpMap: t.bump.clone(), bumpScale: bs, roughness: 0.95 }); return rep(m, n); };
  const disc = new THREE.Mesh(new THREE.CircleGeometry(26, 56), mk(V.T.grass, 6, 0.5)); disc.rotation.x = -Math.PI / 2; disc.receiveShadow = true; stage.add(disc);
  const plat = new THREE.Mesh(new THREE.CircleGeometry(6, 44), mk(V.T.dirt, 2.5, 0.4)); plat.rotation.x = -Math.PI / 2; plat.position.y = 0.02; plat.receiveShadow = true; stage.add(plat);
  const prop = (cx, cz, sx, sz, top, mat, tile, minY = 0) => stage.add(V.mesh({ cx, cz, sx, sz, top, minY, mat, tile }));
  prop(-6, -8, 8, 2.4, 2.6, 'cont1', 2.6); prop(2.8, -8.4, 8, 2.4, 2.6, 'cont3', 2.6); prop(10, -6.5, 2.4, 6, 2.6, 'cont0', 2.6);
  prop(-6.8, -1.6, 1.2, 1.2, 1.2, 'crate', 1.2); prop(-6.5, -0.3, 1.2, 1.2, 1.2, 'crate', 1.2); prop(-6.7, -1.0, 1.2, 1.2, 2.4, 'crate', 1.2, 1.2);
  prop(6.8, -1.8, 1.2, 1.2, 1.2, 'crate', 1.2); prop(7.1, -0.5, 1.2, 1.2, 1.2, 'crate', 1.2);
  prop(0, -4.4, 5, 0.7, 1.0, 'jersey', 2); prop(-9, 2.5, 0.62, 0.62, 0.95, 'barrel0', 1); prop(-9.7, 3.3, 0.62, 0.62, 0.95, 'barrel2', 1); prop(9, 3, 0.62, 0.62, 0.95, 'barrel1', 1);
  [[-12, -5, 0, 1.2], [13, -3, 1, 1.0], [-14, 4, 2, 1.3], [15, 5, 0, 1.1], [-10, -12, 2, 1.4], [16, -10, 1, 1.2], [-4, -14, 0, 1.5], [6, -14, 2, 1.3], [-18, -2, 1, 1.4], [19, 1, 2, 1.3]]
    .forEach(([x, z, v, sc]) => { const t = V.treeStatic(v, sc); t.position.set(x, 0, z); stage.add(t); });
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 4.5, 8), V.M.metal); pole.position.set(4.6, 2.25, -3.2); pole.castShadow = true; stage.add(pole);
  const flag = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 1), new THREE.MeshStandardMaterial({ color: lin(0x2f6fd6), side: THREE.DoubleSide, roughness: 0.9 })); flag.position.set(5.4, 3.9, -3.2); stage.add(flag);
})();

/* ================= AUDIO ================= */
let AC = null, master = null, noiseBuf = null;
function initAudio() {
  if (AC) { if (AC.state === 'suspended') AC.resume(); return; }
  try {
    AC = new (window.AudioContext || window.webkitAudioContext)(); master = AC.createGain(); master.gain.value = 0.55; master.connect(AC.destination);
    noiseBuf = AC.createBuffer(1, AC.sampleRate * 0.6, AC.sampleRate); const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  } catch (e) { AC = null; }
}
function sOut(vol, pan) {
  const g = AC.createGain(); g.gain.value = vol;
  if (AC.createStereoPanner) { const p = AC.createStereoPanner(); p.pan.value = clamp(pan, -1, 1); g.connect(p); p.connect(master); } else g.connect(master);
  return g;
}
function sNoise(out, t, dur, f0, f1, type = 'lowpass', gain = 1) {
  const n = AC.createBufferSource(); n.buffer = noiseBuf; n.playbackRate.value = 0.8 + Math.random() * 0.4;
  const f = AC.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const e = AC.createGain(); e.gain.setValueAtTime(gain, t); e.gain.exponentialRampToValueAtTime(0.001, t + dur);
  n.connect(f); f.connect(e); e.connect(out); n.start(t); n.stop(t + dur + 0.02);
}
function sTone(out, t, dur, f0, f1, type = 'sine', gain = 1) {
  const o = AC.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const e = AC.createGain(); e.gain.setValueAtTime(gain, t); e.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(e); e.connect(out); o.start(t); o.stop(t + dur + 0.02);
}
function sfxShot(vol, pan) { if (!AC || vol < 0.02) return; const t = AC.currentTime, o = sOut(vol, pan); sNoise(o, t, 0.16, 6000, 500, 'lowpass', 1); sTone(o, t, 0.1, 160, 45, 'sine', 1.1); sNoise(o, t, 0.05, 3000, 1500, 'highpass', 0.3); }
function sfxReload() { if (!AC) return; const t = AC.currentTime, o = sOut(0.5, 0); sNoise(o, t + 0.1, 0.05, 2500, 1200, 'bandpass', 1); sNoise(o, t + 0.8, 0.06, 3000, 1000, 'bandpass', 1); sNoise(o, t + 1.7, 0.08, 1800, 700, 'bandpass', 1.2); }
function sfxEmpty() { if (!AC) return; const t = AC.currentTime, o = sOut(0.4, 0); sNoise(o, t, 0.04, 3000, 1500, 'bandpass', 1); }
function sfxHit(head, kill) { if (!AC) return; const t = AC.currentTime, o = sOut(0.35, 0); sTone(o, t, 0.07, head ? 1900 : 1300, head ? 1500 : 1000, 'square', 0.5); if (kill) sTone(o, t + 0.07, 0.12, 900, 500, 'square', 0.5); }
function sfxHurt() { if (!AC) return; const t = AC.currentTime, o = sOut(0.7, 0); sTone(o, t, 0.18, 120, 50, 'sine', 1); sNoise(o, t, 0.1, 1200, 300, 'lowpass', 0.6); }
function sfxThrow() { if (!AC) return; const t = AC.currentTime, o = sOut(0.4, 0); sNoise(o, t, 0.18, 900, 2500, 'bandpass', 0.7); }
function sfxBoom(vol, pan) { if (!AC || vol < 0.02) return; const t = AC.currentTime, o = sOut(vol, pan); sNoise(o, t, 0.9, 3500, 120, 'lowpass', 1.6); sTone(o, t, 0.6, 110, 28, 'sine', 1.8); sNoise(o, t, 0.12, 6000, 1500, 'highpass', 0.5); }
function sfxStep(vol) { if (!AC) return; const t = AC.currentTime, o = sOut(vol, 0); sNoise(o, t, 0.07, 700, 200, 'lowpass', 1); }

/* ================= STATE ================= */
let state = 'menu';              // menu | connecting | lobby | playing | ended
function setState(v) { state = v; document.body.dataset.state = v; }
let locked = AUTO || IS_TOUCH, ws = null, myId = -1, myTeam = 0, ep = 0;
let clockOff = 0, clockInit = false, matchLeft = 300, nextIn = 0, targetScore = 30;
const score = [0, 0];
const info = new Map();          // id -> {name,team,bot,kills,deaths}
const remotes = new Map();       // id -> render proxy of another player/bot
const P = { x: 0, y: 0, z: 0, vx: 0, vz: 0, vy: 0, yaw: 0, pitch: 0, r: 0.4, h: 1.8, eye: 1.65, hp: 100, alive: false, onGround: true, crouch: false, respawnT: 0, shots: 0, hits: 0, hs: 0, team: 0, lean: 0 };
let lastKillerName = '';

/* ================= CHARACTER MODELS ================= */
const botMats = {};
function bm(c) { return botMats[c] || (botMats[c] = new THREE.MeshLambertMaterial({ color: lin(c) })); }
function nameSprite(txt, color, depth = false) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64; const g = c.getContext('2d');
  g.font = 'bold 34px system-ui,sans-serif'; g.textAlign = 'center'; g.lineWidth = 7; g.strokeStyle = 'rgba(0,0,0,.85)'; g.strokeText(txt, 128, 44); g.fillStyle = color; g.fillText(txt, 128, 44);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: depth, transparent: true, fog: false }));
  s.scale.set(1.6, 0.4, 1); s.position.y = 2.3; s.renderOrder = 10; return s;
}
// Realistic animated soldier (glTF, skinned + Idle/Walk/Run clips). Falls back to a simple blocky model if it can't load.
let soldier = null;
const modelReady = new Promise(res => {
  try { new THREE.GLTFLoader().load('vendor/Soldier.glb', g => { soldier = g; res(true); }, undefined, () => res(false)); } catch (e) { res(false); }
});
const rmCache = {};
function rm(col, metal = 0.2, rough = 0.6) { const k = col + '_' + metal + '_' + rough; return rmCache[k] || (rmCache[k] = new THREE.MeshStandardMaterial({ color: lin(col), metalness: metal, roughness: rough })); }
// Assault rifle with a red-dot sight, barrel toward +Z, ~0.95 m long. userData.sight = lens centre (for aiming).
function buildRifle(shadow = true) {
  const g = new THREE.Group();
  const steel = rm(0x4a4e55, 0.4, 0.5), steel2 = rm(0x5d626a, 0.4, 0.42), poly = rm(0x34373b, 0.05, 0.7), tan = rm(0x8c7a58, 0.05, 0.75), black = rm(0x26282c, 0.15, 0.6);
  const box = (w, h, d, m, x, y, z, rx = 0) => { const me = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); me.position.set(x, y, z); me.rotation.x = rx; me.castShadow = shadow; g.add(me); return me; };
  const cyl = (r, len, m, x, y, z, sx = 1, seg = 12, sh = 1) => { const me = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, seg), m); me.rotation.x = Math.PI / 2; me.scale.x = sx; me.scale.z = sh; me.position.set(x, y, z); me.castShadow = shadow; g.add(me); return me; };
  box(0.046, 0.062, 0.29, steel, 0, 0, 0.02);                    // receiver
  cyl(0.026, 0.27, steel2, 0, 0.022, 0.03, 1, 14, 0.62);        // rounded dust cover
  box(0.012, 0.03, 0.05, black, 0.026, 0.0, 0.07);               // ejection port shadow
  cyl(0.029, 0.23, tan, 0, 0.002, 0.275, 0.82, 14);             // handguard
  box(0.05, 0.012, 0.22, black, 0, -0.026, 0.275);               // handguard underside
  cyl(0.0085, 0.27, steel2, 0, 0.042, 0.28, 1, 8);               // gas tube
  box(0.022, 0.034, 0.04, steel, 0, 0.012, 0.415);               // gas block
  box(0.006, 0.03, 0.008, steel2, 0, 0.05, 0.43);                // front sight post
  cyl(0.0095, 0.2, steel2, 0, 0.004, 0.48, 1, 10);               // barrel
  cyl(0.0145, 0.06, black, 0, 0.004, 0.595, 1, 10);              // muzzle brake
  box(0.004, 0.012, 0.03, steel, 0.0145, 0.004, 0.595); box(0.004, 0.012, 0.03, steel, -0.0145, 0.004, 0.595);
  box(0.03, 0.098, 0.04, poly, 0, -0.078, -0.06, 0.38);          // pistol grip
  box(0.008, 0.006, 0.075, steel, 0, -0.052, 0.01);              // trigger guard
  box(0.006, 0.02, 0.006, steel, 0, -0.04, 0.02);                // trigger
  for (let i = 0; i < 5; i++) box(0.034, 0.046, 0.07, black, 0, -0.06 - i * 0.04, 0.095 + i * i * 0.0065, -i * 0.1);   // curved magazine
  g.userData.stock = [box(0.036, 0.072, 0.17, poly, 0, -0.012, -0.2, 0.05), box(0.04, 0.098, 0.022, black, 0, -0.03, -0.295, 0.05)];   // stock + butt pad
  box(0.012, 0.016, 0.03, steel2, 0.032, 0.014, 0.02);           // charging handle
  box(0.006, 0.018, 0.02, steel2, 0.025, 0.002, -0.04);          // selector lever
  // picatinny rail + red-dot sight
  box(0.024, 0.008, 0.16, steel2, 0, 0.047, 0.03);
  box(0.034, 0.016, 0.07, black, 0, 0.059, 0.03);                // sight base
  box(0.005, 0.04, 0.05, black, 0.027, 0.087, 0.03); box(0.005, 0.04, 0.05, black, -0.027, 0.087, 0.03);   // side walls
  const glass = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.036, 0.002), new THREE.MeshBasicMaterial({ color: 0x6fa8ff, transparent: true, opacity: 0.14, depthWrite: false, fog: false }));
  glass.position.set(0, 0.087, 0.052); glass.rotation.x = -0.12; g.add(glass);
  g.userData.sight = { y: 0.087, z: 0.03 };
  return g;
}
function makeRifle() {
  const g = buildRifle(true);
  const flash = new THREE.Mesh(new THREE.SphereGeometry(0.07, 6, 6), new THREE.MeshBasicMaterial({ color: 0xffd25a, fog: false })); flash.position.set(0, 0.004, 0.68); flash.visible = false; g.add(flash);
  g.userData.flash = flash; return g;
}
function makeSoldier(team) {
  const root = new THREE.Group(); root.rotation.order = 'YXZ';
  const model = THREE.SkeletonUtils.clone(soldier.scene);
  // the glTF soldier already faces -Z, which is the game's forward direction
  model.traverse(o => {
    if (!o.isMesh) return;
    o.castShadow = true; o.frustumCulled = false;
    if (o.material && o.material.name === 'VanguardBodyMat') { o.material = o.material.clone(); o.material.color.setHex(team === 0 ? 0x3f6fe8 : 0xe8442f); o.material.emissive = new THREE.Color(team === 0 ? 0x030d24 : 0x2a0803); }
  });
  root.add(model);
  // rifle is held at the right shoulder and follows the aim pitch; both arms are solved with two-bone IK onto its grips (see ch.aim)
  const rifle = makeRifle(); rifle.rotation.set(0, Math.PI, 0); rifle.position.set(0, 0, -0.28);   // barrel (+Z) -> game forward (-Z), butt at the shoulder
  const pivot = new THREE.Group(); pivot.rotation.order = 'YXZ'; pivot.position.set(0.17, 1.38, 0); pivot.add(rifle); root.add(pivot);
  const tcol = team === 0 ? 0x2f7bff : 0xff3322, bandM = new THREE.MeshBasicMaterial({ color: tcol, fog: false });
  for (const bn of ['mixamorigLeftArm', 'mixamorigRightArm']) {       // bright team armbands (geometry in cm: bone space)
    const arm = model.getObjectByName(bn); if (!arm) continue;
    const band = new THREE.Mesh(new THREE.CylinderGeometry(10, 10, 6.5, 14), bandM); band.position.y = 13; arm.add(band);
  }
  const mixer = new THREE.AnimationMixer(model), act = {};
  for (const c of soldier.animations) if (c.name === 'Idle' || c.name === 'Walk' || c.name === 'Run') act[c.name] = mixer.clipAction(c);
  let cur = null;
  const play = n => { const nx = act[n]; if (!nx || nx === cur) return; nx.reset().fadeIn(0.2).play(); if (cur) cur.fadeOut(0.2); cur = nx; };
  play('Idle'); if (act.Idle) act.Idle.time = Math.random() * act.Idle.getClip().duration;
  const ch = {
    root, flash: rifle.userData.flash,
    update(dt, speed, alive) {
      if (!alive) return;
      const w = speed < 0.3 ? 'Idle' : speed < 2.8 ? 'Walk' : 'Run'; play(w);
      if (cur) cur.timeScale = w === 'Walk' ? clamp(speed / 1.6, 0.6, 1.8) : w === 'Run' ? clamp(speed / 4.4, 0.7, 1.6) : 1;
      mixer.update(dt);
    },
    setCrouch(c) { model.scale.y = c ? 0.74 : 1; pivot.position.y = c ? 1.02 : 1.38; },
    aim(pitch) {                                   // call after the root has its final position/rotation for this frame
      pivot.rotation.set(-pitch, 0, 0); root.updateMatrixWorld(true);
      root.getWorldQuaternion(_rq);
      for (const arm of arms) {
        arm.grip.copy(arm.local); rifle.localToWorld(arm.grip);
        solveArm(arm, _pole.set(arm.side * 0.7, -1, 0.3).applyQuaternion(_rq));
      }
    },
  };
  const bn = n => model.getObjectByName('mixamorig' + n);
  const arms = [['Right', 1, new THREE.Vector3(0, -0.08, -0.06)], ['Left', -1, new THREE.Vector3(0, -0.045, 0.27)]]
    .map(([n, side, local]) => ({ up: bn(n + 'Arm'), fore: bn(n + 'ForeArm'), hand: bn(n + 'Hand'), side, local, grip: new THREE.Vector3() }))
    .filter(a => a.up && a.fore && a.hand);
  root.userData.char = ch; return ch;
}
const RIFLE = { pitch: -0.06, fwd: 0.34, up: -0.12, fx: 0.1 };
/* two-bone IK: bend `arm` so the hand reaches arm.grip, elbow pushed toward `pole` */
const _A = new THREE.Vector3(), _B = new THREE.Vector3(), _C = new THREE.Vector3(), _E = new THREE.Vector3(), _dir = new THREE.Vector3(), _perp = new THREE.Vector3(), _pole = new THREE.Vector3();
const _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _rq = new THREE.Quaternion(), _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3();
function swingBone(bone, from, to) {              // rotate a bone (world space) so direction `from` becomes `to`
  _q1.setFromUnitVectors(from, to); bone.getWorldQuaternion(_q2); _q2.premultiply(_q1);
  bone.parent.getWorldQuaternion(_q1).invert(); bone.quaternion.copy(_q1.multiply(_q2)); bone.updateMatrixWorld(true);
}
function solveArm(arm, pole) {
  arm.up.getWorldPosition(_A); arm.fore.getWorldPosition(_B); arm.hand.getWorldPosition(_C);
  const l1 = _A.distanceTo(_B), l2 = _B.distanceTo(_C);
  _dir.subVectors(arm.grip, _A); const d = clamp(_dir.length(), 0.05, (l1 + l2) * 0.999); _dir.normalize();
  const a = (d * d + l1 * l1 - l2 * l2) / (2 * d), h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  _perp.copy(pole).addScaledVector(_dir, -pole.dot(_dir)).normalize();
  _E.copy(_A).addScaledVector(_dir, a).addScaledVector(_perp, h);                 // desired elbow
  swingBone(arm.up, _v1.subVectors(_B, _A).normalize(), _v2.subVectors(_E, _A).normalize());
  arm.fore.getWorldPosition(_B); arm.hand.getWorldPosition(_C);
  swingBone(arm.fore, _v1.subVectors(_C, _B).normalize(), _v2.subVectors(arm.grip, _B).normalize());
}
function makeBlocky(team) {
  const root = new THREE.Group(); root.rotation.order = 'YXZ';
  const g = new THREE.Group(); root.add(g);
  const col = team === 0 ? 0x2f6fd6 : 0xd0432f, dark = team === 0 ? 0x1d3f78 : 0x6f2218, skin = 0xdfb28c, gunC = 0x2a2a2e;
  const add = (w, h, d, c, x, y, z, p = g) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), bm(c)); m.position.set(x, y, z); m.castShadow = true; p.add(m); return m; };
  add(0.5, 0.62, 0.28, col, 0, 1.14, 0); add(0.46, 0.22, 0.27, dark, 0, 0.76, 0);
  add(0.23, 0.25, 0.23, skin, 0, 1.6, 0); add(0.3, 0.13, 0.3, dark, 0, 1.72, 0);
  const legs = [];
  for (const s of [-1, 1]) { const lg = new THREE.Group(); lg.position.set(s * 0.13, 0.72, 0); add(0.2, 0.72, 0.22, dark, 0, -0.36, 0, lg); g.add(lg); legs.push(lg); }
  add(0.14, 0.6, 0.14, col, -0.34, 1.1, -0.2); add(0.14, 0.6, 0.14, col, 0.34, 1.1, -0.2);
  add(0.08, 0.13, 0.72, gunC, 0.05, 1.18, -0.55);
  const flash = new THREE.Mesh(new THREE.SphereGeometry(0.1, 6, 6), new THREE.MeshBasicMaterial({ color: 0xffd25a, fog: false })); flash.position.set(0.05, 1.2, -0.98); flash.visible = false; g.add(flash);
  let ph = 0;
  const ch = { root, flash, aim() {}, update(dt, speed, alive) { if (!alive) return; ph += speed * dt * 2.4; const sw = Math.sin(ph) * 0.75 * Math.min(1, speed / 3); legs[0].rotation.x = sw; legs[1].rotation.x = -sw; }, setCrouch(c) { g.scale.y = c ? 0.7 : 1; } };
  root.userData.char = ch; return ch;
}
function makeChar(team, name, showName, ally = true, marker = true) {
  const ch = soldier ? makeSoldier(team) : makeBlocky(team);
  const col = team === 0 ? 0x3d8bff : 0xff3a2a;
  if (marker) {                                   // diamond above the head: blue = teammate (visible through walls), red = enemy (only when in sight)
    const m = new THREE.Mesh(new THREE.OctahedronGeometry(0.13, 0), new THREE.MeshBasicMaterial({ color: col, fog: false, depthTest: ally, transparent: true, opacity: 0.95 }));
    m.scale.y = 1.4; m.position.y = 2.12; m.renderOrder = 9; ch.root.add(m);
  }
  if (showName) { const sp = nameSprite(name, ally ? '#7db4ff' : '#ff6a5a', !ally); sp.position.y = 2.42; ch.root.add(sp); }
  return ch;
}

/* ================= FX ================= */
const tracers = [];
const trMat = new THREE.MeshBasicMaterial({ color: 0xffe9a0, transparent: true, opacity: 0.85, fog: false }), trGeo = new THREE.BoxGeometry(1, 1, 1);
const _a = new THREE.Vector3(), _b = new THREE.Vector3();
function tracer(ax, ay, az, bx, by, bz) {
  const len = Math.hypot(bx - ax, by - ay, bz - az); if (len < 1) return;
  const m = new THREE.Mesh(trGeo, trMat); scene.add(m);
  tracers.push({ m, ax, ay, az, dx: (bx - ax) / len, dy: (by - ay) / len, dz: (bz - az) / len, len, pos: 0 });
}
function updateTracers(dt) {
  for (let i = tracers.length - 1; i >= 0; i--) {
    const t = tracers[i]; t.pos += 260 * dt;
    const head = Math.min(t.pos, t.len), tail = Math.max(0, t.pos - 7);
    if (tail >= t.len) { scene.remove(t.m); tracers.splice(i, 1); continue; }
    _a.set(t.ax + t.dx * tail, t.ay + t.dy * tail, t.az + t.dz * tail); _b.set(t.ax + t.dx * head, t.ay + t.dy * head, t.az + t.dz * head);
    t.m.position.copy(_a).add(_b).multiplyScalar(0.5); t.m.scale.set(0.022, 0.022, Math.max(head - tail, 0.05)); t.m.lookAt(_b);
  }
}
const parts = [], pGeo = new THREE.BoxGeometry(0.07, 0.07, 0.07);
const pMats = { spark: new THREE.MeshBasicMaterial({ color: 0xffcf70, fog: false }), blood: new THREE.MeshBasicMaterial({ color: 0xb01010 }), smoke: new THREE.MeshBasicMaterial({ color: 0x333333 }) };
function burst(x, y, z, n, kind, spd) {
  for (let i = 0; i < n; i++) {
    const m = new THREE.Mesh(pGeo, pMats[kind]); m.position.set(x, y, z); scene.add(m);
    parts.push({ m, vx: rand(-1, 1) * spd * 0.5, vy: rand(0.2, 1) * spd * 0.8, vz: rand(-1, 1) * spd * 0.5, life: rand(0.25, 0.5) });
  }
}
function updateParts(dt) {
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i]; p.life -= dt; if (p.life <= 0) { scene.remove(p.m); parts.splice(i, 1); continue; }
    p.vy -= 14 * dt; p.m.position.x += p.vx * dt; p.m.position.y += p.vy * dt; p.m.position.z += p.vz * dt;
    if (p.m.position.y < 0.03) { p.m.position.y = 0.03; p.vy = 0; p.vx *= .8; p.vz *= .8; }
  }
}

/* ================= HUD ================= */
const el = { sB: $('sB'), sR: $('sR'), timer: $('timer'), hp: $('hp'), hpbar: $('hpbar'), mag: $('mag'), ammo: $('ammo'), gren: $('gren'), rdot: $('rdot'), nades: $('nades'), feed: $('feed'), msg: $('msg'), flash: $('flash'), dirs: $('dirs'), hit: $('hit'), cross: $('cross'), board: $('board'), resp: $('respawn'), mm: $('mm') };
const mmc = el.mm.getContext('2d');
let msgTO = 0, hitTO = 0, flashTO = 0;
function showMsg(txt, color = '#fff', dur = 1800) { el.msg.textContent = txt; el.msg.style.color = color; el.msg.style.opacity = 1; clearTimeout(msgTO); msgTO = setTimeout(() => el.msg.style.opacity = 0, dur); }
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function feed(aId, vId, head, gren) {
  const a = info.get(aId), v = info.get(vId); if (!a || !v) return;
  const d = document.createElement('div'), c = e => `<span class="${e.team === 0 ? 'b' : 'r'}">${esc(e.name)}</span>`;
  d.innerHTML = `${c(a)}<span class="k">${gren ? '💣' : head ? '🎯' : '⌖'}</span>${c(v)}`;
  el.feed.appendChild(d); while (el.feed.children.length > 6) el.feed.removeChild(el.feed.firstChild);
  setTimeout(() => d.remove(), 6000);
}
function hitmarker(head, kill) { el.hit.className = 'on' + (kill ? ' kill' : head ? ' head' : ''); clearTimeout(hitTO); hitTO = setTimeout(() => el.hit.className = '', 90); }
function damageFlash() { el.flash.classList.add('on'); clearTimeout(flashTO); flashTO = setTimeout(() => el.flash.classList.remove('on'), 150); }
function dirIndicator(ax, az) {
  const rx = ax - P.x, rz = az - P.z, fx = -Math.sin(P.yaw), fz = -Math.cos(P.yaw), rgx = Math.cos(P.yaw), rgz = -Math.sin(P.yaw);
  const ang = Math.atan2(rx * rgx + rz * rgz, rx * fx + rz * fz);
  const d = document.createElement('div'); d.className = 'dir'; d.style.transform = `rotate(${ang}rad)`; el.dirs.appendChild(d);
  requestAnimationFrame(() => requestAnimationFrame(() => d.style.opacity = 0)); setTimeout(() => d.remove(), 1400);
}
function fmtTime(s) { s = Math.max(0, Math.ceil(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }
function boardHTML() {
  const mk = (team, cls, label) => {
    const rows = [...info.entries()].filter(([, e]) => e.team === team).sort((a, b) => b[1].kills - a[1].kills);
    return `<table class="bt ${cls}"><tr><th>${label} — ${score[team]}</th><th>KILLS</th><th>DEATHS</th></tr>${rows.map(([id, e]) => `<tr class="${id === myId ? 'me' : ''}"><td>${esc(e.name)}${e.bot ? ' <small style="opacity:.5">BOT</small>' : ''}</td><td>${e.kills}</td><td>${e.deaths}</td></tr>`).join('')}</table>`;
  };
  return mk(0, 'b', 'BLUE TEAM') + mk(1, 'r', 'RED TEAM');
}
let showBoard = false, boardT = 0, tlT = 0;
function updateTeamLists() {
  for (const team of [0, 1]) {
    const rows = [...info.entries()].filter(([, e]) => e.team === team);
    const alive = id => id === myId ? P.alive : (remotes.get(id) || {}).alive;
    const n = rows.filter(([id]) => alive(id)).length;
    $('tl' + team).innerHTML = `<h4>${team === 0 ? 'BLUE' : 'RED'} · ${n}/${rows.length}</h4>` + rows.map(([id, e]) =>
      `<div class="p${id === myId ? ' me' : ''}${alive(id) ? '' : ' dead'}"><span>${esc(e.name)}</span><i>${e.kills}</i></div>`).join('');
  }
}

/* ================= VIEWMODEL ================= */
const gun = { nades: 2, mag: 30, ammo: 30, rate: 0.092, reloadT: 2.1, cd: 0, reloading: 0 };
let nadeCD = 0, bloom = 0, adsT = 0, sprintT = 0, vmKick = 0, walkT = 0, stepT = 0, deathCam = 0, camShake = 0, flashT = 0;
const keys = {}; let mouseDown = false, ads = false, sens = 1;

/* ---- third-person view (V): camera behind the shoulder, your own soldier is drawn. Aiming (ADS) switches back to first person ---- */
let tp = false, tpView = false, tpDist = 0, selfChar = null, selfTeam = -1;
const TP = { dist: 3.2, side: 0.55, up: 0.25 };
function toggleView() { tp = !tp; showMsg(tp ? 'THIRD PERSON' : 'FIRST PERSON', '#fff', 900); }
function updateSelf(dt) {
  if (!tpView) { if (selfChar) selfChar.root.visible = false; return; }
  if (!selfChar || selfTeam !== myTeam) {
    if (selfChar) scene.remove(selfChar.root);
    selfChar = makeChar(myTeam, '', false, true, false); selfTeam = myTeam; scene.add(selfChar.root);
  }
  const ch = selfChar, m = ch.root;
  m.visible = tpDist > 1.0;                                   // camera squeezed against a wall: hide the body so it doesn't fill the screen
  ch.update(dt, Math.hypot(P.vx, P.vz), true); ch.setCrouch(P.crouch);
  m.rotation.set(0, P.yaw, -P.lean * LEAN_TILT);
  m.position.set(P.x + Math.cos(P.yaw) * P.lean * LEAN_BODY, P.y, P.z - Math.sin(P.yaw) * P.lean * LEAN_BODY);
  ch.aim(P.pitch); ch.flash.visible = flashT > 0;
}
let SIGHT = { y: 0.086, z: 0.03 }, STOCK = [];
const vm = new THREE.Group(); vm.scale.setScalar(0.8); camera.add(vm);
const muzzle = new THREE.Object3D(), flashMat = new THREE.MeshBasicMaterial({ map: null, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, opacity: 0 });
let flashMesh, flashLight, sleeveMat;
(function () {
  const skin = new THREE.MeshStandardMaterial({ color: lin(0xd9a888), roughness: 0.85, metalness: 0 }), glove = new THREE.MeshStandardMaterial({ color: lin(0x4a4d4a), roughness: 0.9, metalness: 0 });
  sleeveMat = new THREE.MeshStandardMaterial({ color: lin(0x1f4fa0), roughness: 0.95, metalness: 0 });
  const rifle = buildRifle(false); rifle.rotation.y = Math.PI; vm.add(rifle);        // vm looks down -Z
  SIGHT = rifle.userData.sight; STOCK = rifle.userData.stock;
  const add = (w, h, d, m, x, y, z, rx = 0, rz = 0) => { const me = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); me.position.set(x, y, z); me.rotation.x = rx; me.rotation.z = rz; vm.add(me); return me; };
  add(0.048, 0.06, 0.07, glove, 0.0, -0.085, 0.07, 0.38);                 // right hand on the grip
  add(0.026, 0.026, 0.05, glove, 0.0, -0.045, 0.01);                      // trigger finger
  add(0.07, 0.05, 0.11, glove, 0.0, -0.034, -0.27);                       // left hand under the handguard
  add(0.034, 0.03, 0.07, glove, 0.0, -0.01, -0.3);                        // left thumb over
  add(0.056, 0.056, 0.16, sleeveMat, 0.02, -0.13, 0.16, -0.35);            // right forearm
  add(0.058, 0.058, 0.16, sleeveMat, -0.01, -0.075, -0.18, 0.2);        // left forearm
  muzzle.position.set(0, 0.004, -0.66); vm.add(muzzle);
  const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'); const gr = g.createRadialGradient(32, 32, 2, 32, 32, 32); gr.addColorStop(0, '#fff'); gr.addColorStop(.3, '#ffd060'); gr.addColorStop(1, 'rgba(255,120,0,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  flashMat.map = new THREE.CanvasTexture(c);
  flashMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.28, 0.28), flashMat); flashMesh.position.set(0, 0.004, -0.7); vm.add(flashMesh);
  flashLight = new THREE.PointLight(0xffb050, 0, 12); flashLight.position.set(0, 0.05, -0.8); vm.add(flashLight);
  vm.traverse(o => { if (o.isMesh) o.renderOrder = 5; });
})();

/* ================= LOBBY ================= */
const lobby = { players: [], leader: -1 }, lobbyChars = new Map(); let lobbyT = 0;
function labelSprite(text, color) { const sp = nameSprite(text, color); sp.scale.set(2.1, 0.52, 1); sp.position.y = 2.2; return sp; }
function refreshLobby() {
  const n = lobby.players.length, amLeader = lobby.leader === myId, ld = lobby.players.find(p => p.id === lobby.leader);
  const mine = lobby.players.find(p => p.id === myId);
  if (mine && mine.team !== myTeam) { myTeam = P.team = mine.team; sleeveMat.color.copy(lin(myTeam === 0 ? 0x1f4fa0 : 0x9a2e22)); }
  const t0 = lobby.players.filter(p => p.team === 0), t1 = lobby.players.filter(p => p.team === 1);
  $('lbCount').textContent = `PLAYERS ${n}/8`;
  const col = (list, team) => `<div class="lbcol t${team}"><h3>${team === 0 ? 'BLUE TEAM' : 'RED TEAM'} · ${list.length}</h3>` + list.map(p =>
    `<span class="pill${p.id === lobby.leader ? ' lead' : ''}${p.id === myId ? ' me' : ''}">${p.id === lobby.leader ? '👑 ' : ''}${esc(p.name)}${p.id === myId ? ' (you)' : ''}` +
    (amLeader ? `<button class="mv" data-id="${p.id}" data-team="${1 - team}"${(team === 0 ? t1 : t0).length >= 4 ? ' disabled' : ''}>${team === 0 ? '→' : '←'}</button>` : '') + `</span>`).join('') + '</div>';
  $('lbList').innerHTML = col(t0, 0) + col(t1, 1);
  $('startBtn').style.display = amLeader ? 'inline-block' : 'none';
  $('lbWait').textContent = amLeader ? 'Use the arrows to move players between teams (max 4 each). Empty slots are filled with bots.' : `Waiting for ${ld ? ld.name : 'the leader'} to start the match…`;
  $('lbInvite').textContent = `Friends join at: ${location.host}`;
  const ids = new Set(lobby.players.map(p => p.id));
  for (const [id, c] of lobbyChars) if (!ids.has(id)) { stage.remove(c.char.root); lobbyChars.delete(id); }
  for (const team of [0, 1]) (team === 0 ? t0 : t1).forEach((p, i, arr) => {
    let c = lobbyChars.get(p.id);
    if (c && c.team !== team) { stage.remove(c.char.root); lobbyChars.delete(p.id); c = null; }
    if (!c) { const char = makeChar(team, '', false, true, false); stage.add(char.root); c = { char, label: null, team }; lobbyChars.set(p.id, c); }
    if (c.label) c.char.root.remove(c.label);
    const lead = p.id === lobby.leader;
    c.label = labelSprite((lead ? '★ ' : '') + p.name, lead ? '#ffd24a' : p.id === myId ? '#ffffff' : team === 0 ? '#9fc4ff' : '#ff9a8a'); c.char.root.add(c.label);
    // blue squad on the left, red squad on the right, facing each other
    const x = (team === 0 ? -1 : 1) * (0.9 + i * 0.85), z = -i * 0.4;
    c.char.root.position.set(x, 0, z); c.char.root.rotation.set(0, Math.PI + (team === 0 ? 0.75 : -0.75), 0);
  });
}
function enterLobby() {
  setState('lobby');
  if (document.exitPointerLock) document.exitPointerLock();
  $('pause').classList.remove('on'); $('end').classList.remove('on'); el.board.style.display = 'none'; el.resp.style.display = 'none';
  for (const r of remotes.values()) scene.remove(r.mesh);
  remotes.clear(); info.clear(); clearNades();
  P.alive = false; mouseDown = false; ads = false; vm.visible = false; tpView = false; if (selfChar) selfChar.root.visible = false;
  world.visible = false; stage.visible = true;
  refreshLobby();
}
function enterGameUI() {
  world.visible = true; stage.visible = false;
  if (!IS_TOUCH) { lockPointer(); setTimeout(() => { if (!locked && state === 'playing') $('pause').classList.add('on'); }, 300); }
}
function updateLobby(dt) {
  lobbyT += dt;
  for (const c of lobbyChars.values()) { c.char.update(dt, 0, true); c.char.aim(0); }
  if (camera.fov !== 46) { camera.fov = 46; camera.updateProjectionMatrix(); }
  camera.position.set(Math.sin(lobbyT * 0.25) * 0.9, 1.5, 7.2); camera.lookAt(0, 1.05, 0);
}

/* ================= NETWORK ================= */
const serverNow = () => nowS() + clockOff;
const renderTime = () => serverNow() - 0.1;      // remote players are drawn 100ms in the past
function net(obj) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); }

function connect(name) {
  setState('connecting'); setStatus('Connecting…');
  try { ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host); }
  catch (e) { return fail('Could not open connection'); }
  let opened = false;
  ws.onopen = () => { opened = true; net({ type: 'join', name }); };
  ws.onmessage = ev => { let m; try { m = JSON.parse(ev.data); } catch (e) { return; } onMsg(m); };
  ws.onclose = () => { if (state === 'connecting') fail(opened ? 'Server is full (8/8 players)' : 'Could not reach server'); else if (state !== 'menu') { setState('menu'); document.exitPointerLock && document.exitPointerLock(); $('pause').classList.remove('on'); $('end').classList.remove('on'); $('disc').classList.add('on'); } };
  ws.onerror = () => {};
}
function setStatus(t) { $('status').textContent = t || ''; }
function fail(t) { setState('menu'); ws = null; setStatus(t); $('menu').classList.add('on'); $('playBtn').disabled = false; document.exitPointerLock && document.exitPointerLock(); }

function onMsg(m) {
  switch (m.type) {
    case 'welcome':
      myId = m.id; myTeam = P.team = m.team; targetScore = m.target || 30; score[0] = m.sc[0]; score[1] = m.sc[1]; matchLeft = m.tl;
      sleeveMat.color.copy(lin(myTeam === 0 ? 0x1f4fa0 : 0x9a2e22));
      clockOff = m.t - nowS(); clockInit = true;
      lobby.leader = m.leader; $('menu').classList.remove('on'); setStatus('');
      if (m.state === 'playing') { setState('playing'); enterGameUI(); showMsg('YOU JOINED THE SQUAD — GOOD LUCK', '#6aa8ff', 3000); }
      else enterLobby();
      break;
    case 'lobby':
      lobby.players = m.players; lobby.leader = m.leader;
      { const mine = m.players.find(p => p.id === myId); if (mine && mine.team !== myTeam) { myTeam = P.team = mine.team; sleeveMat.color.copy(lin(myTeam === 0 ? 0x1f4fa0 : 0x9a2e22)); } }
      if (m.back && state !== 'lobby' && state !== 'connecting') enterLobby(); else if (state === 'lobby') refreshLobby();
      break;
    case 'roster': onRoster(m.list); break;
    case 's': onSnap(m); break;
    case 'spawn':
      P.x = m.x; P.y = m.y; P.z = m.z; P.yaw = m.yaw; P.pitch = 0; P.vx = P.vz = P.vy = 0; ep = m.ep; P.hp = 100; P.alive = true;
      gun.ammo = gun.mag; gun.reloading = 0; gun.cd = 0; gun.nades = m.n == null ? 2 : m.n; nadeCD = 0; bloom = 0; deathCam = 0; el.resp.style.display = 'none';
      break;
    case 'shot': onShot(m); break;
    case 'nades': gun.nades = m.n; break;
    case 'boom': onBoom(m); break;
    case 'hit': P.hits++; if (m.h) P.hs++; hitmarker(!!m.h, !!m.k); sfxHit(!!m.h, !!m.k); break;
    case 'dmg': damageFlash(); dirIndicator(m.ax, m.az); sfxHurt(); break;
    case 'kill': {
      feed(m.a, m.v, m.h, m.g);
      const v = info.get(m.v), a = info.get(m.a);
      if (m.v === myId) setDead(m.a === m.v ? 'your own grenade' : a ? a.name : '');
      if (m.a === myId && m.v !== myId && v) showMsg(`ELIMINATED ${v.name.toUpperCase()}${m.g ? '  💣 GRENADE' : m.h ? '  🎯 HEADSHOT' : ''}`, '#ffcf5a');
      break;
    }
    case 'start':
      setState('playing'); $('end').classList.remove('on'); el.feed.innerHTML = ''; P.shots = P.hits = P.hs = 0;
      enterGameUI(); showMsg('MATCH STARTED — GOOD LUCK', '#fff', 2500); break;
    case 'end': setState('ended'); score[0] = m.sc[0]; score[1] = m.sc[1]; nextIn = m.next; showEnd(); break;
  }
}
function onRoster(list) {
  const ids = new Set(list.map(e => e.id));
  for (const [id, r] of remotes) if (!ids.has(id)) { scene.remove(r.mesh); remotes.delete(id); }
  for (const id of [...info.keys()]) if (!ids.has(id)) info.delete(id);
  for (const e of list) {
    const old = info.get(e.id);
    info.set(e.id, { name: e.name, team: e.team, bot: e.bot, kills: old ? old.kills : 0, deaths: old ? old.deaths : 0 });
    if (e.id === myId || remotes.has(e.id)) continue;
    const mesh = makeChar(e.team, e.name, true, e.team === myTeam).root; mesh.visible = false; scene.add(mesh);
    remotes.set(e.id, { id: e.id, team: e.team, mesh, buf: [], x: 0, y: 0, z: 0, yaw: 0, h: 1.8, alive: false, crouch: false, speed: 0, ep: -1, walkPh: 0, deadT: 0, flashT: 0, lastShot: -99, seen: false });
  }
}
function onSnap(m) {
  syncNades(m.g || []);
  const off = m.t - nowS();
  if (!clockInit || Math.abs(off - clockOff) > 0.5) { clockOff = off; clockInit = true; } else clockOff += (off - clockOff) * 0.08;
  score[0] = m.sc[0]; score[1] = m.sc[1]; matchLeft = m.tl;
  for (const a of m.e) {
    const id = a[0], i = info.get(id); if (i) { i.kills = a[8]; i.deaths = a[9]; }
    if (id === myId) { P.hp = a[5]; if (!a[6] && P.alive && state !== 'menu') setDead(''); continue; }
    const r = remotes.get(id); if (!r) continue;
    r.buf.push({ t: m.t, x: a[1], y: a[2], z: a[3], yaw: a[4], alive: !!a[6], crouch: !!a[7], speed: a[10], ep: a[11], lean: a[12] || 0, pitch: a[13] || 0 });
    if (r.buf.length > 24) r.buf.shift();
  }
}
function onShot(m) {
  if (m.id === myId) return;                         // own tracer is drawn locally
  const r = remotes.get(m.id); if (r) { r.flashT = 0.05; r.lastShot = nowS(); }
  tracer(m.a[0], m.a[1], m.a[2], m.b[0], m.b[1], m.b[2]);
  if (m.k === 1) burst(m.b[0], m.b[1], m.b[2], 5, 'blood', 3); else if (m.k === 0) burst(m.b[0], m.b[1], m.b[2], 4, 'spark', 3);
  const dx = m.a[0] - P.x, dz = m.a[2] - P.z, dd = Math.hypot(dx, dz), pan = (dx * Math.cos(P.yaw) - dz * Math.sin(P.yaw)) / (dd + 1);
  sfxShot(clamp(1.1 / (1 + dd * 0.09), 0, 0.8), pan);
}
function setDead(killer) {
  if (!P.alive) return;
  P.alive = false; P.hp = 0; P.respawnT = 4; deathCam = 0; lastKillerName = killer; mouseDown = false; ads = false;
  el.resp.style.display = 'block';
}

/* ---- remote interpolation ---- */
function updateRemotes(dt) {
  const rt = renderTime();
  for (const r of remotes.values()) {
    const buf = r.buf; if (!buf.length) continue;
    let a, b, f = 0;
    if (rt <= buf[0].t) a = b = buf[0];
    else if (rt >= buf[buf.length - 1].t) a = b = buf[buf.length - 1];
    else { for (let i = buf.length - 1; i > 0; i--) if (buf[i - 1].t <= rt) { a = buf[i - 1]; b = buf[i]; f = (rt - a.t) / ((b.t - a.t) || 1); break; } }
    if (a.ep !== b.ep) { a = b; f = 0; }                       // respawn: don't slide across the map
    r.x = a.x + (b.x - a.x) * f; r.y = a.y + (b.y - a.y) * f; r.z = a.z + (b.z - a.z) * f;
    r.yaw = a.yaw + angDiff(a.yaw, b.yaw) * f; r.lean = (a.lean || 0) + ((b.lean || 0) - (a.lean || 0)) * f; r.pitch = (a.pitch || 0) + ((b.pitch || 0) - (a.pitch || 0)) * f;
    const c = f >= 0.5 ? b : a; r.alive = c.alive; r.crouch = c.crouch; r.speed = b.speed; r.h = r.crouch ? 1.2 : 1.8;
    const m = r.mesh, ch = m.userData.char;
    if (!r.alive) {
      r.deadT += dt; const p = Math.min(r.deadT / 0.45, 1); m.rotation.set(p * Math.PI / 2 * 0.98, r.yaw, 0); m.position.set(r.x, r.y + p * 0.12, r.z); ch.flash.visible = false;
    } else {
      r.deadT = 0; ch.update(dt, r.speed, true); ch.setCrouch(r.crouch);
      m.rotation.set(0, r.yaw, -r.lean * LEAN_TILT); m.position.set(r.x + Math.cos(r.yaw) * r.lean * LEAN_BODY, r.y, r.z - Math.sin(r.yaw) * r.lean * LEAN_BODY); ch.aim(r.pitch || 0);
      if (r.flashT > 0) { r.flashT -= dt; ch.flash.visible = r.flashT > 0; } else ch.flash.visible = false;
    }
    m.visible = true;
  }
}

/* ================= GRENADES ================= */
const nadeMeshes = new Map(), booms = [];
const nGeo = new THREE.SphereGeometry(0.11, 10, 8), nCap = new THREE.CylinderGeometry(0.04, 0.04, 0.07, 8), nMat = new THREE.MeshLambertMaterial({ color: lin(0x3b4a2c) }), nMat2 = new THREE.MeshLambertMaterial({ color: lin(0x777a80) });
const boomLight = new THREE.PointLight(0xff9040, 0, 28); boomLight.position.set(0, -50, 0); scene.add(boomLight);
const fireGeo = new THREE.SphereGeometry(1, 14, 10);
function syncNades(list) {
  const seen = new Set();
  for (const [id, x, y, z] of list) {
    seen.add(id);
    let n = nadeMeshes.get(id);
    if (!n) { const m = new THREE.Group(); m.add(new THREE.Mesh(nGeo, nMat)); const cap = new THREE.Mesh(nCap, nMat2); cap.position.y = 0.12; m.add(cap); m.traverse(o => { if (o.isMesh) o.castShadow = true; }); m.position.set(x, y, z); scene.add(m); n = { m, x, y, z }; nadeMeshes.set(id, n); }
    n.x = x; n.y = y; n.z = z;
  }
  for (const [id, n] of nadeMeshes) if (!seen.has(id)) { scene.remove(n.m); nadeMeshes.delete(id); }
}
function updateNades(dt) {
  const k = Math.min(1, dt * 22);
  for (const n of nadeMeshes.values()) { const p = n.m.position; p.x += (n.x - p.x) * k; p.y += (n.y - p.y) * k; p.z += (n.z - p.z) * k; n.m.rotation.x += dt * 9; n.m.rotation.z += dt * 5; }
  for (let i = booms.length - 1; i >= 0; i--) {
    const b = booms[i]; b.t += dt; const f = b.t / 0.5;
    if (f >= 1) { scene.remove(b.m); b.m.material.dispose(); booms.splice(i, 1); continue; }
    b.m.scale.setScalar(0.6 + f * 4.2); b.m.material.opacity = 0.9 * (1 - f) * (1 - f);
  }
  if (boomLight.intensity > 0) { boomLight.intensity = Math.max(0, boomLight.intensity - dt * 160); if (boomLight.intensity === 0) boomLight.position.y = -50; }
}
function clearNades() { for (const n of nadeMeshes.values()) scene.remove(n.m); nadeMeshes.clear(); for (const b of booms) scene.remove(b.m); booms.length = 0; }
function onBoom(m) {
  const f = new THREE.Mesh(fireGeo, new THREE.MeshBasicMaterial({ color: 0xffa24a, transparent: true, opacity: 0.9, fog: false, depthWrite: false }));
  f.position.set(m.x, m.y + 0.3, m.z); scene.add(f); booms.push({ m: f, t: 0 });
  boomLight.position.set(m.x, m.y + 1.5, m.z); boomLight.intensity = 90;
  burst(m.x, m.y + 0.3, m.z, 26, 'spark', 12); burst(m.x, m.y + 0.3, m.z, 10, 'smoke', 5);
  const dx = m.x - P.x, dz = m.z - P.z, dd = Math.hypot(dx, dz), pan = (dx * Math.cos(P.yaw) - dz * Math.sin(P.yaw)) / (dd + 1);
  sfxBoom(clamp(1.6 / (1 + dd * 0.07), 0, 1.2), pan);
  if (dd < 24) camShake = Math.max(camShake, 0.035 * (1 - dd / 24));
}
function throwNadeLocal() {
  if (!P.alive || state !== 'playing' || gun.nades <= 0 || nadeCD > 0) return;
  camera.updateMatrixWorld(true); _d.set(0, 0, -1).applyQuaternion(camera.quaternion);
  net({ type: 'nade', d: [+_d.x.toFixed(4), +_d.y.toFixed(4), +_d.z.toFixed(4)] });
  gun.nades--; nadeCD = 0.8; sfxThrow(); vmKick = 1; ads = false;
}

/* ================= PLAYER ================= */
function curSpread() {
  let s = 0.0035 + Math.min(Math.hypot(P.vx, P.vz) / 8, 1) * 0.02 + bloom;
  if (!P.onGround) s += 0.035; if (P.crouch) s *= 0.65; if (adsT > 0.5) s *= 0.45; return s;
}
const _d = new THREE.Vector3(), _o = new THREE.Vector3();
function playerFire() {
  gun.ammo--; gun.cd = gun.rate; P.shots++;
  const sp = curSpread(), a = Math.random() * TAU, rr = Math.sqrt(Math.random()) * Math.tan(sp);
  camera.updateMatrixWorld(true);
  _d.set(Math.cos(a) * rr, Math.sin(a) * rr, -1).normalize().applyQuaternion(camera.quaternion);
  camera.getWorldPosition(_o);
  // local prediction for tracer / impact; the server decides the real hit
  const list = []; for (const r of remotes.values()) if (r.alive) list.push(r);
  if (tpView) {                                       // third person: find what the crosshair is on, then shoot from the eye toward that point
    const r0 = worldShot(list, { team: myTeam }, _o, _d, 300);
    const ax = _o.x + _d.x * r0.t, ay = _o.y + _d.y * r0.t, az = _o.z + _d.z * r0.t;
    const ex = P.x + Math.cos(P.yaw) * P.lean * LEAN_EYE, ey = P.y + P.eye, ez = P.z - Math.sin(P.yaw) * P.lean * LEAN_EYE;
    const dx = ax - ex, dy = ay - ey, dz = az - ez, l = Math.hypot(dx, dy, dz);
    if (l > 0.5) { _o.set(ex, ey, ez); _d.set(dx / l, dy / l, dz / l); }
  }
  const res = worldShot(list, { team: myTeam }, _o, _d, 300);
  const hx = _o.x + _d.x * res.t, hy = _o.y + _d.y * res.t, hz = _o.z + _d.z * res.t;
  if (tpView && selfChar) selfChar.flash.getWorldPosition(_a); else muzzle.getWorldPosition(_a);   // third person: from the soldier's rifle muzzle
  tracer(_a.x, _a.y, _a.z, hx, hy, hz);
  if (res.ent) burst(hx, hy, hz, res.head ? 9 : 6, 'blood', 3); else if (res.t < 299) burst(hx, hy, hz, 5, 'spark', 3);
  net({ type: 'fire', d: [+_d.x.toFixed(5), +_d.y.toFixed(5), +_d.z.toFixed(5)], rt: +renderTime().toFixed(3) });
  sfxShot(0.9, 0);
  bloom = Math.min(bloom + 0.0028, 0.032);
  const k = adsT > 0.5 ? 0.7 : 1;
  P.pitch += 0.0085 * k + rand(0, 0.004) * k; P.yaw += rand(-0.0035, 0.0035) * k;
  vmKick = Math.min(vmKick + 1, 1.6); camShake = 0.004; flashT = 0.045;
  if (gun.ammo <= 0) startReload();
}
function startReload() { if (gun.reloading > 0 || gun.ammo >= gun.mag || !P.alive) return; gun.reloading = gun.reloadT; sfxReload(); ads = false; }

function updatePlayer(dt, ctl) {
  if (!P.alive) { P.lean = 0; deathCam = Math.min(deathCam + dt * 2, 1); P.respawnT = Math.max(0, P.respawnT - dt); el.resp.innerHTML = `Respawning in ${Math.max(1, Math.ceil(P.respawnT))}<small>${lastKillerName ? 'Eliminated by ' + esc(lastKillerName) : ''}</small>`; return; }
  const K = ctl ? keys : {};
  let fwd = (K.KeyW ? 1 : 0) - (K.KeyS ? 1 : 0), str = (K.KeyD ? 1 : 0) - (K.KeyA ? 1 : 0);
  if (IS_TOUCH && ctl) { fwd = touch.moveY; str = touch.moveX; }
  P.crouch = !!(K.KeyC || K.ControlLeft || (IS_TOUCH && ctl && touch.crouch));
  const moving = Math.hypot(fwd, str) > 0.12;
  let wantLean = ((K.KeyE ? 1 : 0) - (K.KeyQ ? 1 : 0)) + (IS_TOUCH && ctl ? (touch.leanR ? 1 : 0) - (touch.leanL ? 1 : 0) : 0);
  wantLean = clamp(wantLean, -1, 1);
  if (wantLean) {                                                    // can't lean into a wall
    const ey = P.y + P.eye, rx = Math.cos(P.yaw) * wantLean, rz = -Math.sin(P.yaw) * wantLean;
    if (!hasLOS(P.x, ey, P.z, P.x + rx * (LEAN_EYE + 0.15), ey, P.z + rz * (LEAN_EYE + 0.15))) wantLean = 0;
  }
  P.lean += (wantLean - P.lean) * Math.min(1, dt * 12);
  const wantSprint = (K.ShiftLeft || (IS_TOUCH && touch.moveY > 0.85 && Math.abs(touch.moveX) < 0.55)) && fwd > 0 && !P.crouch && !(mouseDown && gun.ammo > 0) && gun.reloading <= 0;
  sprintT += ((wantSprint && moving ? 1 : 0) - sprintT) * Math.min(1, dt * 10);
  const sprinting = sprintT > 0.5;
  let speed = sprinting ? 8.2 : 5.3; if (P.crouch) speed = 2.6; if (ads) speed *= 0.6; if (gun.reloading > 0) speed *= 0.85;
  let wx = 0, wz = 0;
  if (moving) { const l = Math.hypot(fwd, str), mg = Math.min(1, l), f = fwd / l * mg, s = str / l * mg; wx = -Math.sin(P.yaw) * f + Math.cos(P.yaw) * s; wz = -Math.cos(P.yaw) * f + -Math.sin(P.yaw) * s; }
  const acc = P.onGround ? (moving ? 14 : 10) : 2.5;
  P.vx += (wx * speed - P.vx) * Math.min(1, acc * dt); P.vz += (wz * speed - P.vz) * Math.min(1, acc * dt);
  if ((K.Space || (ctl && touch.jump)) && P.onGround) { P.vy = 7.3; P.onGround = false; }
  P.h = P.crouch ? 1.2 : 1.8;
  const eyeT = P.crouch ? 1.12 : 1.65; P.eye += (eyeT - P.eye) * Math.min(1, dt * 12);
  P.x += P.vx * dt; P.z += P.vz * dt; resolve(P);
  P.x = clamp(P.x, -HALF + 0.4, HALF - 0.4); P.z = clamp(P.z, -HALF + 0.4, HALF - 0.4);
  P.vy -= 21 * dt; P.y += P.vy * dt;
  const g = groundAt(P);
  if (P.y <= g) { if (!P.onGround && P.vy < -6) { camShake = 0.012; sfxStep(0.4); } P.y = g; P.vy = 0; P.onGround = true; } else P.onGround = false;
  const sp = Math.hypot(P.vx, P.vz);
  if (P.onGround && sp > 1.5 && !P.crouch) { stepT -= dt * (sp / 5); if (stepT <= 0) { stepT = 0.42; sfxStep(sprinting ? 0.28 : 0.15); } }
  walkT += dt * sp * (P.onGround ? 1.9 : 0);
  adsT += ((ads && gun.reloading <= 0 && !sprinting ? 1 : 0) - adsT) * Math.min(1, dt * 12);
  gun.cd -= dt; nadeCD -= dt; bloom = Math.max(0, bloom - dt * 0.05);
  if (gun.reloading > 0) { gun.reloading -= dt; if (gun.reloading <= 0) { gun.ammo = gun.mag; gun.reloading = 0; } }
  if (ctl && mouseDown && gun.cd <= 0 && gun.reloading <= 0 && !sprinting) { if (gun.ammo > 0) playerFire(); else { startReload(); if (gun.cd <= 0) { sfxEmpty(); gun.cd = 0.3; } } }
}
function updateCamera(dt) {
  P.pitch = clamp(P.pitch, -1.5, 1.5);
  const eye = P.alive ? P.eye : P.eye * (1 - deathCam) + 0.25 * deathCam;
  const lo = P.lean * LEAN_EYE;
  const hx = P.x + Math.cos(P.yaw) * lo, hy = P.y + eye - Math.abs(P.lean) * 0.05, hz = P.z - Math.sin(P.yaw) * lo;
  tpView = tp && P.alive && adsT < 0.35;
  if (tpView) {                                                     // orbit behind the head, pulled in by walls / ground
    const cp = Math.cos(P.pitch), fx = -Math.sin(P.yaw) * cp, fy = Math.sin(P.pitch), fz = -Math.cos(P.yaw) * cp;
    const tx = Math.cos(P.yaw) * TP.side - fx * TP.dist, ty = TP.up - fy * TP.dist, tz = -Math.sin(P.yaw) * TP.side - fz * TP.dist, len = Math.hypot(tx, ty, tz);
    const ux = tx / len, uy = ty / len, uz = tz / len;
    const t = S.rayWorld({ x: hx, y: hy, z: hz }, { x: ux, y: uy, z: uz }, len + 0.3);
    tpDist = Math.min(len, Math.max(0.35, t - 0.3));
    camera.position.set(hx + ux * tpDist, Math.max(0.15, hy + uy * tpDist), hz + uz * tpDist);
  } else camera.position.set(hx, hy, hz);
  camera.rotation.set(P.pitch, P.yaw, tpView ? 0 : P.alive ? -P.lean * 0.2 : deathCam * 0.9);
  if (camShake > 0) { camera.rotation.x += rand(-1, 1) * camShake; camera.rotation.y += rand(-1, 1) * camShake; camShake = Math.max(0, camShake - dt * 0.06); }
  const fov = 78 + (52 - 78) * adsT + sprintT * 4;
  if (Math.abs(camera.fov - fov) > 0.05) { camera.fov = fov; camera.updateProjectionMatrix(); }
  vmKick *= Math.exp(-dt * 14);
  const sp = Math.hypot(P.vx, P.vz) / 6;
  const bobX = Math.sin(walkT) * 0.006 * sp * (1 - adsT * 0.8), bobY = Math.abs(Math.cos(walkT)) * 0.008 * sp * (1 - adsT * 0.8);
  const VS = vm.scale.x, adsY = -SIGHT.y * VS, adsZ = -0.5 + SIGHT.z * VS;           // ADS: sight lens centre sits dead centre on screen
  let px = 0.15 * (1 - adsT) + bobX, py = -0.19 * (1 - adsT) + adsY * adsT + bobY, pz = -0.47 * (1 - adsT) + adsZ * adsT;
  let rx = 0, ry = 0, rz = 0;
  pz += vmKick * 0.045; rx += vmKick * 0.07;
  px -= sprintT * 0.06; py -= sprintT * 0.05; ry -= sprintT * 0.7; rx += sprintT * 0.15;
  if (gun.reloading > 0) { const p = 1 - gun.reloading / gun.reloadT, s = Math.sin(Math.PI * p); py -= s * 0.14; rx -= s * 0.55; rz += s * 0.3; }
  vm.position.set(px, py, pz); vm.rotation.set(rx, ry, rz); vm.visible = P.alive && !tpView;
  for (const s of STOCK) s.visible = adsT < 0.3;                      // stock would block the sight picture
  if (flashT > 0) { flashT -= dt; flashMat.opacity = 1; flashMesh.rotation.z = Math.random() * TAU; flashLight.intensity = 1.6; flashMesh.visible = true; }
  else { flashMat.opacity = 0; flashLight.intensity = 0; flashMesh.visible = false; }
}

/* ================= MINIMAP ================= */
function drawMinimap() {
  const Sz = el.mm.width, c = Sz / 2, range = 42, s = c / range, cy = Math.cos(P.yaw), sy = Math.sin(P.yaw);
  mmc.setTransform(1, 0, 0, 1, 0, 0); mmc.clearRect(0, 0, Sz, Sz);
  const a = cy * s, bb = sy * s, cc = -sy * s, dd = cy * s;
  mmc.setTransform(a, bb, cc, dd, c - (P.x * a + P.z * cc), c - (P.x * bb + P.z * dd));
  mmc.fillStyle = 'rgba(60,80,50,.5)'; mmc.fillRect(-HALF, -HALF, HALF * 2, HALF * 2);
  for (const b of boxes) { if (b.top < 1 || b.minY > 2) continue; mmc.fillStyle = b.top > 3 ? 'rgba(210,210,210,.85)' : 'rgba(170,170,170,.7)'; mmc.fillRect(b.minX, b.minZ, b.maxX - b.minX, b.maxZ - b.minZ); }
  const now = nowS();
  for (const r of remotes.values()) {
    if (!r.alive) continue;
    const ally = r.team === myTeam;
    if (ally || now - r.lastShot < 1.6) { mmc.fillStyle = ally ? '#4f9bff' : '#ff4533'; mmc.beginPath(); mmc.arc(r.x, r.z, 6 / s, 0, TAU); mmc.fill(); }
  }
  mmc.setTransform(1, 0, 0, 1, 0, 0);
  mmc.fillStyle = 'rgba(255,255,255,.2)'; mmc.beginPath(); mmc.moveTo(c, c); mmc.arc(c, c, c, -Math.PI / 2 - 0.6, -Math.PI / 2 + 0.6); mmc.closePath(); mmc.fill();
  mmc.fillStyle = '#fff'; mmc.beginPath(); mmc.moveTo(c, c - 12); mmc.lineTo(c + 8, c + 9); mmc.lineTo(c, c + 4); mmc.lineTo(c - 8, c + 9); mmc.closePath(); mmc.fill();
}

/* ================= SCREENS / INPUT ================= */
function showEnd() {
  const w = score[0] > score[1] ? 0 : score[1] > score[0] ? 1 : -1;
  const win = w === myTeam, draw = w === -1;
  $('endTitle').textContent = draw ? 'DRAW' : win ? 'VICTORY' : 'DEFEAT';
  $('endTitle').style.color = draw ? '#fff' : win ? '#7bd34a' : '#ff5a4a';
  $('endSub').textContent = `BLUE ${score[0]}  —  ${score[1]} RED`;
  $('endboard').innerHTML = boardHTML();
  const me = info.get(myId) || { kills: 0, deaths: 0 }, acc = P.shots ? Math.round(P.hits / P.shots * 100) : 0;
  $('stats').innerHTML = `Kills <b>${me.kills}</b> &nbsp;·&nbsp; Deaths <b>${me.deaths}</b> &nbsp;·&nbsp; Headshots <b>${P.hs}</b> &nbsp;·&nbsp; Accuracy <b>${acc}%</b>`;
  $('end').classList.add('on'); el.board.style.display = 'none';
}
function lockPointer() { if (AUTO || IS_TOUCH) return; try { const r = canvas.requestPointerLock(); if (r && r.catch) r.catch(() => {}); } catch (e) {} }

addEventListener('keydown', e => {
  if (e.target && e.target.tagName === 'INPUT') return;
  if (e.code === 'Tab') { e.preventDefault(); showBoard = true; }
  if (e.repeat) return;
  keys[e.code] = true;
  if (e.code === 'KeyR' && state === 'playing' && locked) startReload();
  if (e.code === 'KeyG' && state === 'playing' && locked) throwNadeLocal();
  if (e.code === 'KeyV' && state === 'playing' && locked) toggleView();
  if (['Space', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault();
});
addEventListener('keyup', e => { keys[e.code] = false; if (e.code === 'Tab') { showBoard = false; el.board.style.display = 'none'; } });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; mouseDown = false; ads = false; });
canvas.addEventListener('mousedown', e => { if (!locked) return; if (e.button === 0) mouseDown = true; if (e.button === 2) ads = gun.reloading <= 0; });
addEventListener('mouseup', e => { if (e.button === 0) mouseDown = false; if (e.button === 2) ads = false; });
addEventListener('contextmenu', e => e.preventDefault());
addEventListener('mousemove', e => {
  if (!locked || state !== 'playing' || !P.alive) return;
  const k = 0.0022 * sens * (1 - adsT * 0.45); P.yaw -= e.movementX * k; P.pitch -= e.movementY * k;
});
document.addEventListener('pointerlockchange', () => {
  locked = document.pointerLockElement === canvas;
  if (!locked) { mouseDown = false; ads = false; if (state === 'playing' || state === 'ended') $('pause').classList.add('on'); }
  else $('pause').classList.remove('on');
});
$('sens').addEventListener('input', e => sens = parseFloat(e.target.value));
try { const n = localStorage.getItem('tdm_name'); if (n) $('name').value = n; const s = localStorage.getItem('tdm_sens'); if (s) { $('sens').value = s; sens = parseFloat(s); } } catch (e) {}
$('sens').addEventListener('change', e => { try { localStorage.setItem('tdm_sens', e.target.value); } catch (er) {} });
function play() {
  const name = ($('name').value || 'Player').trim().slice(0, 14) || 'Player';
  try { localStorage.setItem('tdm_name', name); } catch (e) {}
  initAudio(); $('playBtn').disabled = true; lockPointer();
  if (IS_TOUCH) { try { const d = document.documentElement, f = d.requestFullscreen || d.webkitRequestFullscreen; if (f) { const r = f.call(d); if (r && r.catch) r.catch(() => {}); } if (screen.orientation && screen.orientation.lock) screen.orientation.lock('landscape').catch(() => {}); } catch (e) {} }
  setStatus('Loading…'); Promise.race([modelReady, new Promise(r => setTimeout(r, 20000))]).then(() => connect(name));
}
$('playBtn').onclick = play;
$('lbList').addEventListener('click', e => { const b = e.target.closest('.mv'); if (b && !b.disabled) net({ type: 'set_team', id: +b.dataset.id, team: +b.dataset.team }); });
$('startBtn').onclick = () => { lockPointer(); net({ type: 'start_match' }); };
$('name').addEventListener('keydown', e => { if (e.key === 'Enter') play(); });
$('resumeBtn').onclick = () => { initAudio(); $('pause').classList.remove('on'); lockPointer(); };
$('pause').addEventListener('click', e => { if (e.target === $('pause')) { $('pause').classList.remove('on'); lockPointer(); } });
// show who is online on the menu
(function poll() {
  if (state !== 'menu') return;
  fetch('/status', { cache: 'no-store' }).then(r => r.json()).then(s => { if (state === 'menu') $('online').textContent = `${s.humans}/${s.max} players online` + (s.humans ? ' — ' + s.names.join(', ') : ''); }).catch(() => {});
  setTimeout(poll, 3000);
})();

/* ================= TOUCH CONTROLS ================= */
const touch = { moveX: 0, moveY: 0, crouch: false, jump: false, leanL: false, leanR: false };
(function initTouch() {
  if (!IS_TOUCH) return;
  const root = $('touch'), joy = $('joy'), knob = $('joyKnob'), R = 55;
  let joyId = null, joyO = null, lookId = null, lookLast = null; const btnT = new Map();
  const homeJoy = () => { joy.style.left = '38px'; joy.style.top = (innerHeight - 190) + 'px'; knob.style.transform = 'translate(0,0)'; };
  homeJoy(); addEventListener('resize', homeJoy);
  const look = (dx, dy) => { if (!P.alive || state !== 'playing') return; const k = 0.0042 * sens * (1 - adsT * 0.45); P.yaw -= dx * k; P.pitch -= dy * k; };
  const press = (b, on) => {
    const a = b.dataset.act;
    if (a === 'fire') mouseDown = on;
    else if (a === 'jump') touch.jump = on;
    else if (a === 'leanL') touch.leanL = on;
    else if (a === 'leanR') touch.leanR = on;
    else if (on && a === 'ads') { ads = !ads && gun.reloading <= 0; b.classList.toggle('on', ads); }
    else if (on && a === 'crouch') { touch.crouch = !touch.crouch; b.classList.toggle('on', touch.crouch); }
    else if (on && a === 'reload') startReload();
    else if (on && a === 'nade') throwNadeLocal();
    else if (on && a === 'view') { toggleView(); b.classList.toggle('on', tp); }
    if (a === 'fire' || a === 'jump' || a === 'leanL' || a === 'leanR') b.classList.toggle('down', on);
  };
  root.addEventListener('touchstart', e => {
    e.preventDefault();
    for (const t of e.changedTouches) {
      const b = t.target.closest ? t.target.closest('[data-act]') : null;
      if (b) { btnT.set(t.identifier, { b, x: t.clientX, y: t.clientY }); press(b, true); }
      else if (t.clientX < innerWidth * 0.45 && joyId === null) { joyId = t.identifier; joyO = { x: t.clientX, y: t.clientY }; joy.style.left = (t.clientX - 70) + 'px'; joy.style.top = (t.clientY - 70) + 'px'; knob.style.transform = 'translate(0,0)'; }
      else if (lookId === null) { lookId = t.identifier; lookLast = { x: t.clientX, y: t.clientY }; }
    }
  }, { passive: false });
  root.addEventListener('touchmove', e => {
    e.preventDefault();
    for (const t of e.changedTouches) {
      if (t.identifier === joyId) { let dx = t.clientX - joyO.x, dy = t.clientY - joyO.y; const l = Math.hypot(dx, dy); if (l > R) { dx *= R / l; dy *= R / l; } knob.style.transform = `translate(${dx}px,${dy}px)`; touch.moveX = dx / R; touch.moveY = -dy / R; }
      else if (t.identifier === lookId) { look(t.clientX - lookLast.x, t.clientY - lookLast.y); lookLast = { x: t.clientX, y: t.clientY }; }
      else { const bt = btnT.get(t.identifier); if (bt && bt.b.dataset.act === 'fire') { look(t.clientX - bt.x, t.clientY - bt.y); bt.x = t.clientX; bt.y = t.clientY; } }
    }
  }, { passive: false });
  const end = e => {
    for (const t of e.changedTouches) {
      if (t.identifier === joyId) { joyId = null; touch.moveX = touch.moveY = 0; homeJoy(); }
      else if (t.identifier === lookId) lookId = null;
      const bt = btnT.get(t.identifier); if (bt) { press(bt.b, false); btnT.delete(t.identifier); }
    }
  };
  root.addEventListener('touchend', end); root.addEventListener('touchcancel', end);
})();

/* ================= MAIN LOOP ================= */
setInterval(() => {
  if (!P.alive || (state !== 'playing' && state !== 'ended')) return;
  net({ type: 'st', x: +P.x.toFixed(3), y: +P.y.toFixed(3), z: +P.z.toFixed(3), yaw: +P.yaw.toFixed(4), pitch: +P.pitch.toFixed(4), vx: +P.vx.toFixed(2), vz: +P.vz.toFixed(2), c: P.crouch ? 1 : 0, l: +P.lean.toFixed(2), ep });
}, 33);

let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = clamp((now - last) / 1000, 0, 0.05); last = now;
  V.update(now / 1000, camera);
  if (state === 'lobby') { updateLobby(dt); renderer.render(scene, camera); return; }
  const inGame = state === 'playing' || state === 'ended';
  if (inGame) {
    matchLeft -= dt;
    updatePlayer(dt, locked && state === 'playing');
    updateRemotes(dt);
    updateTracers(dt); updateParts(dt); updateNades(dt);
    if (state === 'ended') { nextIn = Math.max(0, nextIn - dt); $('endNext').textContent = `NEXT MATCH IN ${Math.ceil(nextIn)}`; }
  }
  updateCamera(dt); updateSelf(dt);
  const hp =Math.max(0, Math.ceil(P.hp));
  if (el.hp.textContent !== String(hp)) el.hp.textContent = hp;
  el.hpbar.style.width = hp + '%'; el.hpbar.style.background = hp > 60 ? '#7bd34a' : hp > 30 ? '#f0b73a' : '#e5483a';
  el.mag.textContent = gun.reloading > 0 ? 'RELOAD' : gun.ammo;
  el.ammo.classList.toggle('low', gun.ammo <= 8);
  if (el.nades.textContent !== String(gun.nades)) el.nades.textContent = gun.nades;
  el.gren.classList.toggle('none', gun.nades <= 0);
  el.sB.textContent = score[0]; el.sR.textContent = score[1];
  if (inGame) {
    el.timer.textContent = fmtTime(matchLeft);
    const px = Math.tan(curSpread()) / Math.tan(camera.fov * Math.PI / 360) * innerHeight / 2;
    el.cross.style.setProperty('--g', (3 + px).toFixed(1) + 'px');
    el.cross.style.opacity = P.alive ? (adsT < 0.5 ? 1 : 0) : 0;
    el.rdot.style.opacity = P.alive ? clamp((adsT - 0.75) / 0.2, 0, 1) : 0;
    drawMinimap();
    tlT -= dt; if (tlT <= 0) { updateTeamLists(); tlT = 0.25; }
    if (showBoard) { boardT -= dt; if (boardT <= 0) { el.board.innerHTML = '<h3>SCOREBOARD</h3>' + boardHTML(); el.board.style.display = 'block'; boardT = 0.3; } }
  }
  renderer.render(scene, camera);
}
P.x = 0; P.z = 52; P.alive = false;
requestAnimationFrame(frame);
window.__g = { get soldierLoaded() { return !!soldier; }, rebuildLobby() { for (const c of lobbyChars.values()) stage.remove(c.char.root); lobbyChars.clear(); refreshLobby(); }, RIFLE, P, remotes, info, get state() { return state; }, score, play };
if (AUTO) { $('name').value = 'Tester'; play(); }
})();
