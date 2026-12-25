(() => {
'use strict';
const S = Shared;
const { boxes, resolve, groundAt, worldShot, rayWorld, hasLOS, clamp, angDiff, TAU, LEAN_EYE, LEAN_BODY, LEAN_TILT, POSE_H, WEAPONS, WIDX, NADE_SPEED, NADE_TOTAL, AMMO, ITEMS, itemName, SMOKE_FUSE, MOLO_FUSE } = S;
const WB = {}; for (const w of WEAPONS) WB[w.id] = w;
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
V.setTheme('depot'); V.makeSky(scene); V.makeSnowfall(scene);
scene.fog = new THREE.Fog(V.fogColor.clone(), 60, 340);
const camera = new THREE.PerspectiveCamera(78, 1, 0.05, 900); camera.rotation.order = 'YXZ'; scene.add(camera);
FX.init({ scene, camera, renderer, touch: IS_TOUCH });
/* graphics setting: 'high' = post-processing (bloom, vignette, MSAA; see post.js), 'low' = plain rendering. Phones always use low. */
let gfx = IS_TOUCH ? 'low' : 'high'; try { const g = localStorage.getItem('tdm_gfx'); if (!IS_TOUCH && (g === 'low' || g === 'high')) gfx = g; } catch (e) {}
Post.init(renderer, scene, camera, innerWidth, innerHeight, renderer.getPixelRatio());
const hemi = new THREE.HemisphereLight(lin(0xb9d2f0), lin(0x56603f), 0.9); scene.add(hemi);
const sun = new THREE.DirectionalLight(lin(0xfff0d6), 1.9);
sun.position.copy(V.SUN).multiplyScalar(1.4); sun.castShadow = true; sun.shadow.mapSize.set(IS_TOUCH ? 1024 : 2048, IS_TOUCH ? 1024 : 2048);
Object.assign(sun.shadow.camera, { left: -72, right: 72, top: 72, bottom: -72, near: 10, far: 260 }); sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.03;
scene.add(sun, sun.target);
/* the shadow box follows the player on big maps (snapped to whole texels so shadows do not shimmer) */
function updateSun() {
  const big = S.HALF > 70, tx = big ? Math.round(camera.position.x / 0.5) * 0.5 : 0, tz = big ? Math.round(camera.position.z / 0.5) * 0.5 : 0;
  sun.target.position.set(tx, 0, tz); sun.position.set(tx, 0, tz).addScaledVector(V.SUN, 1.4);
}
/* every map has its own sky, light and fog (see V.themes in visuals.js) */
function applyTheme(id) {
  const t = V.setTheme(id);
  scene.fog.color.copy(V.fogColor); scene.fog.near = t.fog[3]; scene.fog.far = t.fog[4];
  hemi.color.copy(lin(t.hemi[0])); hemi.groundColor.copy(lin(t.hemi[1])); hemi.intensity = t.hemi[2];
  sun.color.copy(lin(t.sunLight[0])); sun.intensity = t.sunLight[1]; sun.position.copy(V.SUN).multiplyScalar(1.4); sun.target.position.set(0, 0, 0);
  renderer.toneMappingExposure = t.exposure; V.snowfall.pts.visible = t.snow; FX.setSnow(t.snow);
}
/* god rays: a CSS light-shaft overlay anchored on the sun's screen position (desktop only; blocked sun = faint) */
const raysEl = $('rays'), _rp = new THREE.Vector3(), _rd = new THREE.Vector3(), _rs = new THREE.Vector3(); let raysA = 0, raysRot = 0;
function updateRays(dt, on) {
  if (IS_TOUCH || !raysEl) return;
  let target = 0;
  if (on && V.rays > 0) {
    _rs.copy(V.SUN).normalize(); camera.getWorldDirection(_rd); camera.getWorldPosition(_rp);
    const f = _rd.dot(_rs);
    if (f > 0.3) {
      const k = clamp((f - 0.3) / 0.62, 0, 1), blocked = S.rayWorld(_rp, _rs, 300) < 300;
      target = V.rays * k * k * (3 - 2 * k) * (blocked ? 0.28 : 1);
      _rp.addScaledVector(_rs, 400).project(camera);
      raysEl.style.setProperty('--rx', ((_rp.x * 0.5 + 0.5) * innerWidth).toFixed(0) + 'px'); raysEl.style.setProperty('--ry', ((-_rp.y * 0.5 + 0.5) * innerHeight).toFixed(0) + 'px');
    }
  }
  raysA += (target - raysA) * Math.min(1, dt * 4);
  if (raysA < 0.01) { if (raysEl.style.opacity !== '0') raysEl.style.opacity = '0'; return; }
  raysRot += dt * 2; raysEl.style.setProperty('--rot', raysRot.toFixed(1) + 'deg'); raysEl.style.opacity = raysA.toFixed(3);
}
function resize() { renderer.setSize(innerWidth, innerHeight, false); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); Post.resize(innerWidth, innerHeight, renderer.getPixelRatio()); }
addEventListener('resize', resize); resize(); Post.enable(gfx === 'high');

/* ================= WORLD ================= */
/* One group per map, built the first time that map is played (Shared and the theme must already be switched to it: setMapId). `world` is the group of the current map. */
const worlds = {}; let world = null, mapId = null;
function buildWorld(id) {
  const g = new THREE.Group(); scene.add(g);
  g.add(V.makeTerrain());
  if (V.theme.snow) V.addLake(g); else V.addPaths(g);
  const logs = V.theme.snow ? V.addLogs(g, boxes) : null;                 // log walls -> real round logs (one mesh)
  for (const b of boxes) if (b.visual && !(logs && logs.has(b)) && !(V.theme.snow && b.mat === 'cliff')) g.add(V.mesh(b));
  if (V.theme.snow) V.addCliffs(g);                                         // rock faces instead of the flat cliff boxes
  V.addTrees(g, S.trees);
  if (!V.theme.snow) V.addGrass(g, boxes, IS_TOUCH ? 500 : 1800);
  V.addClutter(g, boxes, S.trees);
  V.addForest(g, V.theme.snow ? (IS_TOUCH ? 90 : 220) : (IS_TOUCH ? 140 : 380));          // the snow valley is more open
  V.decorBuildings(g, S.buildings);
  return g;
}
function useWorld(id) {
  if (world) world.visible = false;
  world = worlds[id] || (worlds[id] = buildWorld(id)); world.visible = true;
}

/* ---- lobby backdrop (shown instead of the world while in the lobby) ---- */
const stage = new THREE.Group(); stage.visible = false; scene.add(stage);
let stageProps = null;                                          // the backdrop (ground + props); the lobby soldiers are children of `stage` itself
function buildStage(id) {
  if (stageProps) stage.remove(stageProps);
  const sp = stageProps = new THREE.Group(); stage.add(sp); const snow = id === 'snow';
  const rep = (mat, n) => { for (const t of [mat.map, mat.bumpMap]) { t.repeat.set(n, n); t.needsUpdate = true; } return mat; };
  const mk = (t, n, bs) => { const m = new THREE.MeshStandardMaterial({ map: t.map.clone(), bumpMap: t.bump.clone(), bumpScale: bs, roughness: 0.95 }); return rep(m, n); };
  const disc = new THREE.Mesh(new THREE.CircleGeometry(26, 56), snow ? mk(V.T.snow, 6, 0.4) : mk(V.T.grass, 6, 0.5)); disc.rotation.x = -Math.PI / 2; disc.receiveShadow = true; sp.add(disc);
  const plat = new THREE.Mesh(new THREE.CircleGeometry(6, 44), snow ? new THREE.MeshStandardMaterial({ map: V.lakeTex, transparent: true, roughness: 0.15, metalness: 0.15 }) : mk(V.T.dirt, 2.5, 0.4));
  plat.rotation.x = -Math.PI / 2; plat.position.y = 0.02; plat.receiveShadow = true; sp.add(plat);
  const prop = (cx, cz, sx, sz, top, mat, tile, minY = 0) => sp.add(V.mesh({ cx, cz, sx, sz, top, minY, mat, tile }));
  if (snow) {
    prop(-7, -8, 3.4, 3.0, 2.4, 'rock1', 3); prop(4, -9, 3.0, 3.2, 2.8, 'rock0', 3); prop(11, -6, 2.6, 2.8, 1.9, 'rock2', 3); prop(-12, -3.5, 2.6, 2.4, 1.7, 'rock3', 3);
    prop(0, -4.6, 6, 1.0, 1.3, 'snowb', 3); prop(-8.4, 0.5, 5, 1.0, 1.3, 'snowb', 3); prop(8.6, -0.5, 4, 1.0, 1.3, 'snowb', 3);
    prop(-3, -6.3, 2, 1.6, 1.5, 'ice', 1.5); prop(1.5, -6.6, 1.6, 2, 1.5, 'ice', 1.5);
    prop(-6.8, 3.2, 1.2, 1.2, 1.2, 'crate', 1.2); prop(-6.4, 4.5, 1.2, 1.2, 1.2, 'crate', 1.2); prop(7, 3.4, 0.62, 0.62, 0.95, 'barrel0', 1); prop(7.7, 4.1, 0.62, 0.62, 0.95, 'barrel2', 1);
    [[-14, -8, 0, 1.5], [14, -9, 1, 1.3], [-17, -1, 1, 1.4], [18, -2, 0, 1.6], [-10, -14, 0, 1.7], [9, -14, 1, 1.4], [-20, 5, 1, 1.5], [21, 4, 0, 1.4], [-3, -15, 1, 1.3], [16, 6, 1, 1.2]]
      .forEach(([x, z, v, sc]) => { const t = V.treeStatic(v, sc); t.position.set(x, 0, z); sp.add(t); });
  } else {
    prop(-6, -8, 8, 2.4, 2.6, 'cont1', 2.6); prop(2.8, -8.4, 8, 2.4, 2.6, 'cont3', 2.6); prop(10, -6.5, 2.4, 6, 2.6, 'cont0', 2.6);
    prop(-6.8, -1.6, 1.2, 1.2, 1.2, 'crate', 1.2); prop(-6.5, -0.3, 1.2, 1.2, 1.2, 'crate', 1.2); prop(-6.7, -1.0, 1.2, 1.2, 2.4, 'crate', 1.2, 1.2);
    prop(6.8, -1.8, 1.2, 1.2, 1.2, 'crate', 1.2); prop(7.1, -0.5, 1.2, 1.2, 1.2, 'crate', 1.2);
    prop(0, -4.4, 5, 0.7, 1.0, 'jersey', 2); prop(-9, 2.5, 0.62, 0.62, 0.95, 'barrel0', 1); prop(-9.7, 3.3, 0.62, 0.62, 0.95, 'barrel2', 1); prop(9, 3, 0.62, 0.62, 0.95, 'barrel1', 1);
    [[-12, -5, 0, 1.2], [13, -3, 1, 1.0], [-14, 4, 2, 1.3], [15, 5, 0, 1.1], [-10, -12, 2, 1.4], [16, -10, 1, 1.2], [-4, -14, 0, 1.5], [6, -14, 2, 1.3], [-18, -2, 1, 1.4], [19, 1, 2, 1.3]]
      .forEach(([x, z, v, sc]) => { const t = V.treeStatic(v, sc); t.position.set(x, 0, z); sp.add(t); });
  }
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 4.5, 8), V.M.metal); pole.position.set(4.6, 2.25, -3.2); pole.castShadow = true; sp.add(pole);
  const flag = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 1), new THREE.MeshStandardMaterial({ color: lin(0x2f6fd6), side: THREE.DoubleSide, roughness: 0.9 })); flag.position.set(5.4, 3.9, -3.2); sp.add(flag);
}
/* switch everything that depends on the map: collision data (shared.js), sky / light / fog, the lobby backdrop. The 3D world itself is built when a match is entered (enterGameUI). */
function setMapId(id) {
  if (!id || !S.MAP_INFO[id] || id === mapId) return;
  mapId = id; S.setMap(id); applyTheme(id); buildStage(id); mmImg = null;
  if (world && world.visible) useWorld(id);
}
let mmImg = null;
setMapId('depot'); useWorld('depot');

/* ================= AUDIO ================= */
let AC = null, noiseBuf = null, sfxBuf = null, SFX = null, pingBuf = null;      // sfxBuf = every recorded sound in one buffer, SFX = where each piece is (see tools/build-sfx.mjs)
function initAudio() {
  if (AC) { if (AC.state === 'suspended') AC.resume(); return; }
  try {
    AC = new (window.AudioContext || window.webkitAudioContext)(); Aud.init(AC); applyAudioPrefs();
    Aud.setOcclusion(w => !hasLOS(camera.position.x, camera.position.y, camera.position.z, w.x, w.y, w.z));   // a wall between you and a sound muffles it
    fetch('vendor/sound/ping.mp3').then(r => r.arrayBuffer()).then(b => new Promise((res, rej) => AC.decodeAudioData(b, res, rej))).then(b => { pingBuf = b; }).catch(() => {});   // the voice line for a ping (until it is loaded the chime plays)
    noiseBuf = AC.createBuffer(1, AC.sampleRate * 0.6, AC.sampleRate); const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    Promise.all([fetch('vendor/sound/sfx.json').then(r => r.json()), fetch('vendor/sound/sfx.mp3').then(r => r.arrayBuffer()).then(b => new Promise((res, rej) => AC.decodeAudioData(b, res, rej)))]).then(([man, buf]) => {
      const d = buf.getChannelData(0); let k = 0; while (k < d.length && Math.abs(d[k]) < 0.4) k++;          // every decoder shifts mp3 audio a little: the click at the start tells how much
      man.d = k < d.length ? Math.max(0, k / buf.sampleRate - man.marker) : 0; SFX = man; sfxBuf = buf;
    }).catch(() => {});                                                      // until it is loaded (or if it is missing) the synthesised sounds play
  } catch (e) { AC = null; }
}
function sOut(vol, where, opts) { return Aud.out(vol, where, opts); }      // where: null/number = centre/pan, {x,y,z} = a spot in the world (see audio.js)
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
/* ---- recorded sounds: shots, reload, steps, bullet whizzes, explosion, heartbeat are cut from real recordings and packed into vendor/sound/sfx.mp3 (125 KB; made by tools/build-sfx.mjs).
   All gun sounds are made from the 3 shots + reload by changing pitch and length (lower + longer = heavier gun). ---- */
/* play part of the recording. rate = pitch/speed, dur = seconds of the file to use (the end fades out so the room echo that was recorded with it is cut off) */
function sSample(off, dur, rate, vol, where, opts, fade = 0.12) {
  const t = AC.currentTime, real = dur / rate, o = sOut(vol, where, opts), src = AC.createBufferSource(), e = AC.createGain();
  src.buffer = sfxBuf; src.playbackRate.value = rate;
  e.gain.setValueAtTime(1, t); e.gain.setValueAtTime(1, t + Math.max(0, real - fade)); e.gain.linearRampToValueAtTime(0.0001, t + real);
  src.connect(e); e.connect(o); src.start(t, off + SFX.d, dur); src.stop(t + real + 0.02);
}
/* [pitch, length, volume, fade, which shots may be used] per weapon: rifle, AK-47, UZI, shotgun, sniper */
const SHOT_MAP = [[1.0, 0.34, 1.0, 0.16, [0, 1, 2]], [0.82, 0.42, 1.1, 0.2, [0, 1, 2]], [1.32, 0.2, 0.85, 0.1, [0, 1]], [0.6, 0.7, 1.25, 0.35, [2]], [0.68, 1.15, 1.2, 0.6, [2]]];
function sfxShot(vol, where, wi = 0) {
  if (!AC || vol < 0.02) return;
  if (!sfxBuf) { sfxShotSynth(vol, where, wi); return; }
  const [rate, len, k, fade, shots] = SHOT_MAP[wi] || SHOT_MAP[0];
  sSample(SFX.shots[shots[(Math.random() * shots.length) | 0]][0], len, rate * rand(0.97, 1.03), vol * k * 0.8, where, { ref: wi === 3 || wi === 4 ? 16 : wi === 2 ? 7 : 11, roll: 1.1, rev: 0.25 }, fade);   // loud guns carry further
}
/* gunshot = a sharp CRACK (very short, bright noise: what your ear reads as "a gun"), a short mid BODY, a small low "thump" that dies fast (no long pitch-drop: that is what made it sound like a drum)
   and a quiet TAIL. Every shot is a little different (random filter/pitch) so a burst doesn't sound like one sample repeated. */
function sfxShotSynth(vol, where, wi = 0) {                       // fallback (recording not loaded)
  if (!AC || vol < 0.02) return; const t = AC.currentTime, v = rand(0.92, 1.08), o = sOut(vol, where, { ref: wi === 3 || wi === 4 ? 16 : wi === 2 ? 7 : 11, roll: 1.1, rev: 0.35 });   // loud guns carry further
  switch (wi) {
    case 1: sNoise(o, t, 0.012, 9000 * v, 3500, 'highpass', 1.5); sNoise(o, t, 0.085, 2600 * v, 350, 'bandpass', 1.3); sNoise(o, t + 0.01, 0.05, 900, 200, 'lowpass', 0.9); sTone(o, t, 0.045, 110 * v, 60, 'triangle', 0.5); sNoise(o, t + 0.03, 0.26, 1300, 180, 'lowpass', 0.22); break;       // AK-47: heavier, more body
    case 2: sNoise(o, t, 0.009, 10000 * v, 4000, 'highpass', 1.4); sNoise(o, t, 0.05, 3400 * v, 700, 'bandpass', 1.1); sTone(o, t, 0.03, 160 * v, 90, 'triangle', 0.3); sNoise(o, t + 0.02, 0.14, 1800, 300, 'lowpass', 0.16); break;                                                           // UZI: snappy, light
    case 3: sNoise(o, t, 0.02, 8000 * v, 2500, 'highpass', 1.6); sNoise(o, t, 0.16, 1800 * v, 160, 'bandpass', 1.5); sNoise(o, t, 0.1, 700, 120, 'lowpass', 1.2); sTone(o, t, 0.08, 90 * v, 45, 'triangle', 0.8); sNoise(o, t + 0.05, 0.4, 1000, 120, 'lowpass', 0.3); break;                // shotgun: wide boom
    case 4: sNoise(o, t, 0.014, 10000 * v, 4000, 'highpass', 1.8); sNoise(o, t, 0.12, 2800 * v, 300, 'bandpass', 1.5); sTone(o, t, 0.07, 95 * v, 50, 'triangle', 0.7); sNoise(o, t + 0.04, 0.55, 1400, 100, 'lowpass', 0.4); break;                                                         // sniper: loud crack, long rumble
    default: sNoise(o, t, 0.011, 9500 * v, 3500, 'highpass', 1.4); sNoise(o, t, 0.07, 2800 * v, 400, 'bandpass', 1.2); sNoise(o, t + 0.008, 0.04, 800, 200, 'lowpass', 0.7); sTone(o, t, 0.04, 120 * v, 65, 'triangle', 0.4); sNoise(o, t + 0.025, 0.2, 1400, 200, 'lowpass', 0.18);   // rifle
  }
}
function sfxSwing(vol = 0.5, where = 0) { if (!AC) return; const t = AC.currentTime, o = sOut(vol, where, { ref: 3, roll: 1.6 }); sNoise(o, t, 0.16, 500, 3500, 'bandpass', 0.9); }
function sfxReload(total = 2.1, where = 0) {                      // total = how long the reload takes (the recording is sped up / slowed down to fit); where = a world position for other players' reloads
  if (!AC) return;
  if (sfxBuf) { const [rt, rl] = SFX.reload[0], rate = clamp(rl / total, 0.75, 1.6); sSample(rt, rl, rate, where ? 0.9 : 0.6, where, where ? { ref: 3, roll: 1.5, rev: 0.2 } : null, 0.1); return; }
  const t = AC.currentTime, o = sOut(0.5, 0); sNoise(o, t + 0.1, 0.05, 2500, 1200, 'bandpass', 1); sNoise(o, t + 0.8, 0.06, 3000, 1000, 'bandpass', 1); sNoise(o, t + 1.7, 0.08, 1800, 700, 'bandpass', 1.2);
}
function sfxEmpty() { if (!AC) return; const t = AC.currentTime, o = sOut(0.4, 0); sNoise(o, t, 0.04, 3000, 1500, 'bandpass', 1); }
function sfxHit(head, kill) { if (!AC) return; const t = AC.currentTime, o = sOut(0.35, 0); sTone(o, t, 0.07, head ? 1900 : 1300, head ? 1500 : 1000, 'square', 0.5); if (kill) sTone(o, t + 0.07, 0.12, 900, 500, 'square', 0.5); }
function sfxHurt() { if (!AC) return; const t = AC.currentTime, o = sOut(0.7, 0); sTone(o, t, 0.18, 120, 50, 'sine', 1); sNoise(o, t, 0.1, 1200, 300, 'lowpass', 0.6); }
function sfxThrow() { if (!AC) return; const t = AC.currentTime, o = sOut(0.4, 0); sNoise(o, t, 0.18, 900, 2500, 'bandpass', 0.7); }
function sfxPin() { if (!AC) return; const t = AC.currentTime, o = sOut(0.5, 0); sNoise(o, t, 0.03, 3500, 2500, 'bandpass', 1.2); sNoise(o, t + 0.09, 0.05, 2500, 1500, 'bandpass', 1); }
function sfxTick(urgent) { if (!AC) return; const t = AC.currentTime, o = sOut(0.3, 0); sTone(o, t, 0.05, urgent ? 1900 : 1400, urgent ? 1700 : 1200, 'square', 0.4); }
function sfxBoom(vol, where) {
  if (!AC || vol < 0.02) return;
  if (sfxBuf) { sSample(SFX.boom[0][0] + 0.01, 1.75, rand(0.95, 1.05), vol * 0.62, where, { ref: 28, roll: 0.9, rev: 0.6 }, 0.55); return; }                  // the recording (the end fades out)
  const t = AC.currentTime, o = sOut(vol, where, { ref: 28, roll: 0.9, rev: 1.0 }); sNoise(o, t, 0.9, 3500, 120, 'lowpass', 1.6); sTone(o, t, 0.6, 110, 28, 'sine', 1.8); sNoise(o, t, 0.12, 6000, 1500, 'highpass', 0.5);
}
function sfxTink(vol) { if (!AC) return; const t = AC.currentTime, o = sOut(vol, 0); sTone(o, t, 0.05, rand(4200, 5200), rand(2800, 3400), 'triangle', 0.6); }
function sfxPick() { if (!AC) return; const t = AC.currentTime, o = sOut(0.45, 0); sNoise(o, t, 0.07, 1400, 3200, 'bandpass', 0.9); sNoise(o, t + 0.07, 0.04, 2600, 1600, 'bandpass', 0.8); }           // cloth rustle + click
function sfxAllyDown() { if (!AC) return; const t = AC.currentTime, o = sOut(0.4, 0); sTone(o, t, 0.13, 880, 820, 'triangle', 0.7); sTone(o, t + 0.15, 0.22, 620, 560, 'triangle', 0.7); }   // a teammate was knocked
function sfxHealed() { if (!AC) return; const t = AC.currentTime, o = sOut(0.3, 0); sTone(o, t, 0.12, 660, 700, 'sine', 0.6); sTone(o, t + 0.1, 0.2, 990, 1050, 'sine', 0.6); }
function sfxSmoke(where) {                                         // the canister pops and hisses
  if (!AC) return; const t = AC.currentTime, o = sOut(0.75, where, { ref: 8, roll: 1.2, rev: 0.25 });
  sNoise(o, t, 0.08, 1600, 400, 'lowpass', 1.2); sNoise(o, t + 0.03, 2.6, 5200, 1800, 'highpass', 0.45); sNoise(o, t + 0.05, 2.0, 2200, 700, 'bandpass', 0.3);
}
function sfxMolo(where) {                                         // the bottle shatters and the fuel catches with a whoosh
  if (!AC) return; const t = AC.currentTime, o = sOut(0.85, where, { ref: 8, roll: 1.1, rev: 0.4 });
  sNoise(o, t, 0.12, 7000, 3000, 'highpass', 0.9); sTone(o, t, 0.05, rand(3200, 4200), 2400, 'triangle', 0.5); sTone(o, t + 0.04, 0.05, rand(4400, 5600), 3000, 'triangle', 0.4);
  sNoise(o, t + 0.05, 0.9, 500, 1400, 'bandpass', 1.0); sNoise(o, t + 0.08, 0.5, 220, 90, 'lowpass', 1.5);
}
function sfxCrackle(where) { if (!AC) return; const t = AC.currentTime, o = sOut(rand(0.12, 0.3), where, { ref: 6, roll: 1.3, rev: 0.2 }); sNoise(o, t, rand(0.015, 0.05), rand(2500, 5500), 1200, 'bandpass', 1.1); }
function sfxPing(enemy) {                                          // the voice line (vendor/sound/ping.mp3); a short two-note chime until it is loaded
  if (!AC) return;
  if (pingBuf) { const src = AC.createBufferSource(); src.buffer = pingBuf; src.connect(sOut(1, 'dry')); src.start(); return; }
  const t = AC.currentTime, o = sOut(0.4, 0);
  if (enemy) { sTone(o, t, 0.09, 880, 860, 'square', 0.35); sTone(o, t + 0.11, 0.14, 1180, 1160, 'square', 0.35); }
  else { sTone(o, t, 0.1, 740, 760, 'triangle', 0.7); sTone(o, t + 0.09, 0.18, 1110, 1130, 'triangle', 0.7); }
}
let lastWhizI = -1;
function sfxWhiz(where) {                                          // bullet passing close to your head
  if (!AC) return;
  if (sfxBuf) { let i; do i = (Math.random() * SFX.whiz.length) | 0; while (i === lastWhizI); lastWhizI = i; sSample(SFX.whiz[i][0], 0.24, rand(0.95, 1.08), 0.85, where, { ref: 3, roll: 1, rev: 0.15 }, 0.09); return; }
  const t = AC.currentTime, o = sOut(0.9, where, { ref: 3, roll: 1, rev: 0.2 }); sNoise(o, t, 0.14, 4200, 1400, 'bandpass', 1.4); sTone(o, t, 0.1, 1800, 700, 'sine', 0.25);
}
/* heartbeat (low health): goes around the muffling filter, straight to the speakers, so it stays clear while the world sounds are blurred */
let lastHeart = -1;
function sfxHeart(vol) {
  if (!AC || !sfxBuf) return;
  let i; do i = (Math.random() * SFX.heart.length) | 0; while (i === lastHeart && SFX.heart.length > 1); lastHeart = i;
  sSample(SFX.heart[i][0], 0.58, 1, vol, 'dry', null, 0.14);
}
/* footsteps: 10 clean concrete steps (levelled to the same loudness when packed). One is picked at random (never the same twice in a row)
   and played a little higher / lower so a run of steps doesn't sound like one sample on repeat. */
let lastStep = -1;
function sfxStep(vol, where, run = false) {
  if (!AC) return;
  if (sfxBuf) {
    let i; do i = (Math.random() * SFX.steps.length) | 0; while (i === lastStep); lastStep = i;
    sSample(SFX.steps[i][0], 0.3, (run ? 1.1 : 1) * (V.theme.snow ? 0.8 : 1) * rand(0.94, 1.06), vol * (where ? 1 : 0.55) * (V.theme.snow ? 0.75 : 0.9), where || 0, where ? { ref: 3.5, roll: 1.1, rev: 0.25 } : null, 0.12);
    return;
  } const t = AC.currentTime, k = where ? 1 : 0.55, v = rand(0.85, 1.15), o = sOut(vol * k, where || 0, where ? { ref: 3.5, roll: 1.1, rev: 0.3 } : null);
  sTone(o, t, 0.1, 120 * v, 55, 'sine', 0.9);
  sNoise(o, t, 0.07, 1900 * v, 800, 'bandpass', 1.1);
  sNoise(o, t, 0.025, 4200 * v, 2800, 'highpass', 0.55);
}

/* ================= STATE ================= */
let state = 'menu';              // menu | connecting | lobby | playing | ended
function setState(v) { state = v; document.body.dataset.state = v; if ((v === 'rooms' || v === 'menu' || v === 'connecting') && Voice.on) Voice.leave(); }
let locked = AUTO || IS_TOUCH, ws = null, myId = -1, myTeam = 0, ep = 0;
let clockOff = 0, clockInit = false, matchLeft = 300, nextIn = 0, targetScore = 30;
const score = [0, 0];
const info = new Map();          // id -> {name,team,bot,kills,deaths}
const remotes = new Map();       // id -> render proxy of another player/bot
const P = { x: 0, y: 0, z: 0, vx: 0, vz: 0, vy: 0, yaw: 0, pitch: 0, r: 0.4, h: 1.8, eye: 1.65, hp: 100, alive: false, onGround: true, crouch: false, prone: false, respawnT: 0, shots: 0, hits: 0, hs: 0, team: 0, lean: 0, knocked: false };
let lastKillerName = '';
/* ---- game mode. 'quick' = TDM (respawn, every weapon, first to 30). 'classic' = rounds (first to 3), loot on the ground, knock + revive, medkits, shrinking zone ---- */
let mode = 'quick', roundNo = 0, roundPost = false, zone = null, cOpt = { gl: 0, zn: 0 };   // cOpt (server switches): gl = Classic guns lie on the ground (start with fists, ammo counted), zn = shrinking zone
const gunLoot = () => mode === 'classic' && !!cOpt.gl;      // zone: {a:[x,z,r] now, b:[x,z,r] next, s/e: server time it shrinks from a to b, dps}
const inv = { g: [], m: null, mg: {}, am: {}, med: 0, band: 0, v: 0, h: 0 };   // Classic inventory (the server's copy wins)
let healing = null, reviving = null, revivedBy = null;                // {t0, d, label}: progress bars
let specId = -1;                                                      // Classic, dead: the teammate you are watching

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
let soldier = null; const teamModel = [null, null];       // both teams wear Swat.glb (on Soldier's skeleton, so the same animations), Red with its blue parts repainted (redMap); `soldier` if it doesn't load
const redMaps = new Map();
function redMap(tex) {                                     // a copy of a colour texture with only the blue cloth turned red (the dark gear and the skin stay)
  let t = redMaps.get(tex); if (t) return t;
  const c = document.createElement('canvas'); c.width = tex.image.width; c.height = tex.image.height;
  const g = c.getContext('2d'); g.drawImage(tex.image, 0, 0);
  const img = g.getImageData(0, 0, c.width, c.height), d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], gr = d[i + 1], b = d[i + 2], k = Math.min(1, Math.max(0, (b - r - 12) / 18));      // how blue this pixel is, 0..1
    if (!k) continue;
    const l = 0.299 * r + 0.587 * gr + 0.114 * b;                                                     // keeps the folds and shading
    d[i] = r + (l * 1.2 - r) * k; d[i + 1] = gr + (l * 0.34 - gr) * k; d[i + 2] = b + (l * 0.34 - b) * k;
  }
  g.putImageData(img, 0, 0);
  t = tex.clone(); t.image = c; t.needsUpdate = true; redMaps.set(tex, t); return t;
}
/* extra animations (crouch, prone, strafe, backwards, jump, death, knocked crawl) made from Mixamo FBX files and retargeted onto this skeleton: vendor/anims.json.
   clip.userData = { loop, speed (m/s the legs cover per loop, to match the playback rate to how fast someone really moves) } */
let extraClips = [];
function buildClips(A) {
  return A.clips.map(c => {
    const clip = new THREE.AnimationClip(c.name, c.dur, c.tracks.map(t => new (t.n.endsWith('.quaternion') ? THREE.QuaternionKeyframeTrack : THREE.VectorKeyframeTrack)(t.n, t.t, t.v)));
    clip.userData = { loop: !!c.loop, speed: c.speed || 0 }; return clip;
  });
}
const modelReady = new Promise(res => {
  try {
    new THREE.GLTFLoader().load('vendor/Soldier.glb', g => {
      soldier = g;
      const swat = new Promise(ok => new THREE.GLTFLoader().load('vendor/Swat.glb', m => { teamModel[0] = teamModel[1] = m; ok(); }, undefined, () => ok()));
      const an = fetch('vendor/anims.json').then(r => r.json()).then(A => { extraClips = buildClips(A); }).catch(() => {});      // without the file the soldier still works (old Idle/Walk/Run)
      Promise.all([swat, an]).then(() => res(true));
    }, undefined, () => res(false));
  } catch (e) { res(false); }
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
/* ---- other weapons. All: barrel toward +Z, origin near the receiver. userData: sight (ADS lens), stock[] (hidden while aiming), grip {r,l} hand targets,
   hold = where the weapon sits relative to the shoulder in third person, muzzle = flash z, vmPos/vmRot = first-person pose offset ---- */
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
function kit(shadow) {
  const g = new THREE.Group();
  const box = (w, h, d, m, x, y, z, rx = 0) => { const me = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); me.position.set(x, y, z); me.rotation.x = rx; me.castShadow = shadow; g.add(me); return me; };
  const cyl = (r, len, m, x, y, z, sx = 1, seg = 12, sh = 1) => { const me = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, seg), m); me.rotation.x = Math.PI / 2; me.scale.x = sx; me.scale.z = sh; me.position.set(x, y, z); me.castShadow = shadow; g.add(me); return me; };
  const dsteel = rm(0x5d626a, 0.4, 0.42), dblack = rm(0x26282c, 0.15, 0.6);
  // red-dot sight on a rail sitting on `top` (the receiver's top surface) at z; returns the lens centre for aiming down sights
  const redDot = (top, z) => {
    box(0.024, 0.008, 0.16, dsteel, 0, top + 0.004, z); box(0.034, 0.016, 0.07, dblack, 0, top + 0.016, z);
    box(0.005, 0.04, 0.05, dblack, 0.027, top + 0.044, z); box(0.005, 0.04, 0.05, dblack, -0.027, top + 0.044, z);
    const glass = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.036, 0.002), new THREE.MeshBasicMaterial({ color: 0x6fa8ff, transparent: true, opacity: 0.14, depthWrite: false, fog: false }));
    glass.position.set(0, top + 0.044, z + 0.022); glass.rotation.x = -0.12; g.add(glass);
    return { y: top + 0.044, z };
  };
  return { g, box, cyl, redDot };
}
function buildAK(shadow) {
  const { g, box, cyl, redDot } = kit(shadow);
  const steel = rm(0x3d4045, 0.5, 0.45), dark = rm(0x24262a, 0.2, 0.6), wood = rm(0x7a4e2a, 0.05, 0.75), woodD = rm(0x5e3a1f, 0.05, 0.8);
  box(0.048, 0.07, 0.32, steel, 0, 0, 0.02); box(0.044, 0.012, 0.3, dark, 0, 0.04, 0.03);       // receiver + dust cover
  cyl(0.011, 0.42, steel, 0, 0.014, 0.45, 1, 10); cyl(0.0085, 0.3, steel, 0, 0.05, 0.36, 1, 8);  // barrel + gas tube
  box(0.03, 0.04, 0.05, steel, 0, 0.03, 0.58); box(0.006, 0.035, 0.008, dark, 0, 0.065, 0.6);    // front sight base + post
  const sightAK = redDot(0.046, 0.05);                                                            // red-dot sight on the dust cover
  cyl(0.016, 0.07, dark, 0, 0.014, 0.67, 1, 10);                                                  // muzzle device
  cyl(0.028, 0.22, wood, 0, -0.004, 0.32, 0.8, 12); box(0.045, 0.026, 0.2, woodD, 0, 0.034, 0.32);   // wooden handguard
  box(0.032, 0.1, 0.04, woodD, 0, -0.08, -0.06, 0.3); box(0.008, 0.006, 0.075, steel, 0, -0.052, 0.01);   // grip + trigger guard
  for (let i = 0; i < 5; i++) box(0.034, 0.05, 0.07, dark, 0, -0.06 - i * 0.045, 0.1 + i * i * 0.012, -i * 0.14);   // banana magazine
  g.userData.stock = [box(0.038, 0.085, 0.2, wood, 0, -0.01, -0.22, 0.06), box(0.04, 0.1, 0.02, dark, 0, -0.03, -0.33, 0.06)];
  Object.assign(g.userData, { sight: sightAK, grip: { r: V3(0, -0.08, -0.06), l: V3(0, -0.04, 0.32) }, hold: [0, 0, -0.3], muzzle: 0.72, vmPos: [0, 0, 0], vmRot: [0, 0, 0] });
  return g;
}
function buildUzi(shadow) {
  const { g, box, cyl, redDot } = kit(shadow);
  const steel = rm(0x4a4e55, 0.45, 0.5), dark = rm(0x26282c, 0.2, 0.6), poly = rm(0x34373b, 0.05, 0.7);
  box(0.06, 0.085, 0.3, steel, 0, 0, 0.04); box(0.05, 0.02, 0.3, dark, 0, 0.052, 0.04);          // body + top cover
  cyl(0.011, 0.12, steel, 0, 0.01, 0.25, 1, 10); box(0.03, 0.04, 0.03, dark, 0, 0.065, 0.19);   // barrel + front sight base
  const sightUzi = redDot(0.062, 0.02);          // red-dot sight on the top cover
  box(0.034, 0.14, 0.05, poly, 0, -0.11, -0.03, 0.08); box(0.034, 0.13, 0.045, dark, 0, -0.2, -0.04, 0.08);   // grip + long straight magazine
  box(0.008, 0.006, 0.07, steel, 0, -0.052, 0.07);                                                  // trigger guard
  g.userData.stock = [box(0.012, 0.012, 0.2, steel, 0, 0.0, -0.22), box(0.03, 0.07, 0.012, steel, 0, -0.02, -0.33)];   // folded-out wire stock
  Object.assign(g.userData, { sight: sightUzi, grip: { r: V3(0, -0.11, -0.03), l: V3(0, -0.05, 0.17) }, hold: [0, -0.02, -0.24], muzzle: 0.38, vmPos: [0, 0.01, 0.05], vmRot: [0, 0, 0] });
  return g;
}
function buildShotgun(shadow) {
  const { g, box, cyl, redDot } = kit(shadow);
  const steel = rm(0x45494f, 0.5, 0.45), steel2 = rm(0x5d626a, 0.45, 0.4), dark = rm(0x26282c, 0.15, 0.6), wood = rm(0x7a4e2a, 0.05, 0.75), woodD = rm(0x5e3a1f, 0.05, 0.8);
  box(0.052, 0.08, 0.3, steel, 0, 0, 0.05); const sightSG = redDot(0.044, 0.03);                  // receiver + red-dot sight
  cyl(0.019, 0.74, steel2, 0, 0.022, 0.51, 1, 12); cyl(0.016, 0.5, steel, 0, -0.022, 0.4, 1, 12);   // barrel + magazine tube
  box(0.062, 0.052, 0.22, woodD, 0, -0.03, 0.4); box(0.006, 0.014, 0.006, steel2, 0, 0.047, 0.86);   // pump forend + bead sight
  box(0.03, 0.1, 0.04, wood, 0, -0.08, -0.07, 0.3); box(0.008, 0.006, 0.075, steel, 0, -0.052, 0.01);
  g.userData.stock = [box(0.04, 0.09, 0.22, wood, 0, -0.02, -0.22, 0.07), box(0.044, 0.11, 0.025, dark, 0, -0.035, -0.34, 0.07)];
  Object.assign(g.userData, { sight: sightSG, grip: { r: V3(0, -0.08, -0.07), l: V3(0, -0.05, 0.4) }, hold: [0, 0, -0.3], muzzle: 0.9, vmPos: [0, 0, 0], vmRot: [0, 0, 0] });
  return g;
}
function buildSniper(shadow) {
  const { g, box, cyl } = kit(shadow);
  const steel = rm(0x3b3f45, 0.5, 0.45), steel2 = rm(0x5d626a, 0.45, 0.4), dark = rm(0x1d1f22, 0.2, 0.6), poly = rm(0x2d3a2a, 0.05, 0.7), black = rm(0x111214, 0.3, 0.5);
  box(0.05, 0.075, 0.34, steel, 0, 0, 0.02); cyl(0.013, 0.72, dark, 0, 0.012, 0.66, 1, 12); cyl(0.02, 0.3, steel, 0, 0.012, 0.46, 1, 12); cyl(0.018, 0.08, black, 0, 0.012, 1.04, 1, 10);   // receiver, barrel, shroud, brake
  cyl(0.026, 0.3, black, 0, 0.095, 0.06, 1, 16); cyl(0.034, 0.07, black, 0, 0.095, 0.22, 1, 16); cyl(0.03, 0.05, black, 0, 0.095, -0.1, 1, 16);                                        // scope
  box(0.02, 0.04, 0.03, steel2, 0, 0.065, 0.0); box(0.02, 0.04, 0.03, steel2, 0, 0.065, 0.14);                                                                                       // scope mounts
  const lens = new THREE.Mesh(new THREE.CircleGeometry(0.028, 16), new THREE.MeshBasicMaterial({ color: 0x4a7cff, transparent: true, opacity: 0.55, fog: false })); lens.position.set(0, 0.095, 0.258); g.add(lens);
  box(0.06, 0.012, 0.012, steel2, 0.04, 0.015, -0.02); box(0.016, 0.016, 0.016, black, 0.075, 0.015, -0.02);                                                                           // bolt handle
  g.userData.stock = [box(0.045, 0.1, 0.26, poly, 0, -0.02, -0.28, 0.04), box(0.04, 0.03, 0.18, poly, 0, 0.04, -0.28, 0.04), box(0.046, 0.12, 0.025, black, 0, -0.04, -0.42, 0.04)];
  box(0.03, 0.1, 0.04, poly, 0, -0.08, -0.08, 0.3); box(0.034, 0.06, 0.07, black, 0, -0.06, 0.05); box(0.008, 0.006, 0.075, steel, 0, -0.052, 0.0);
  Object.assign(g.userData, { sight: { y: 0.095, z: 0.06 }, grip: { r: V3(0, -0.08, -0.08), l: V3(0, -0.04, 0.35) }, hold: [0, 0, -0.34], muzzle: 1.1, vmPos: [0, 0, 0.05], vmRot: [0, 0, 0] });
  return g;
}
function buildKnife(shadow) {
  const { g, box, cyl } = kit(shadow);
  const blade = rm(0xc9ced6, 0.8, 0.25), steel = rm(0x6b7077, 0.6, 0.4), black = rm(0x1a1b1d, 0.1, 0.7);
  box(0.008, 0.034, 0.2, blade, 0, 0, 0.17); box(0.008, 0.03, 0.06, blade, 0, -0.004, 0.3, -0.18); box(0.01, 0.01, 0.2, steel, 0, 0.02, 0.17);   // blade, tip, spine
  box(0.014, 0.055, 0.016, steel, 0, -0.004, 0.065); cyl(0.0165, 0.12, black, 0, -0.004, 0.0, 1, 10); cyl(0.02, 0.02, steel, 0, -0.004, -0.07, 1, 10);   // guard, handle, pommel
  g.userData.stock = [];
  Object.assign(g.userData, { sight: { y: 0.02, z: 0 }, grip: { r: V3(0, -0.004, 0.0), l: null }, hold: [0, -0.12, -0.42], muzzle: 0.3, vmPos: [0.0, 0.05, 0.0], vmRot: [0.2, 0.45, 0.25] });
  return g;
}
function buildPan(shadow) {
  const { g, box, cyl } = kit(shadow);
  const iron = rm(0x2b2d31, 0.6, 0.45), inner = rm(0x1a1b1e, 0.4, 0.5), black = rm(0x161617, 0.1, 0.7);
  cyl(0.014, 0.26, black, 0, 0, 0.04, 1, 10); box(0.026, 0.02, 0.05, iron, 0, 0, 0.19);                      // handle + neck
  const pm = new THREE.Mesh(new THREE.CylinderGeometry(0.135, 0.12, 0.03, 22), iron); pm.position.set(0, 0, 0.33); pm.castShadow = shadow; g.add(pm);   // pan body (flat)
  const pi = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.115, 0.006, 22), inner); pi.position.set(0, 0.014, 0.33); g.add(pi);
  g.userData.stock = [];
  Object.assign(g.userData, { sight: { y: 0.02, z: 0 }, grip: { r: V3(0, 0, -0.02), l: null }, hold: [0, -0.1, -0.36], muzzle: 0.3, vmPos: [0.0, 0.05, 0.0], vmRot: [0.1, 0.3, 0.0] });
  return g;
}
function buildFists(shadow) {                       // nothing in the hands: the "grips" are where the two fists are held up in front of the chest
  const { g } = kit(shadow);
  g.userData.stock = [];
  Object.assign(g.userData, { sight: { y: 0.02, z: 0 }, grip: { r: V3(0.02, -0.14, 0.27), l: V3(0.3, -0.13, 0.25) }, hold: [0, -0.06, -0.28], muzzle: 0.3, vmPos: [-0.03, 0.04, 0.02], vmRot: [0, 0, 0] });
  return g;
}
const WEAPON_BUILD = { rifle: buildRifle, ak47: buildAK, uzi: buildUzi, shotgun: buildShotgun, sniper: buildSniper, knife: buildKnife, pan: buildPan, fists: buildFists };
function makeWeapon(id, shadow = true) {
  const g = WEAPON_BUILD[id](shadow), u = g.userData;
  if (id === 'rifle') Object.assign(u, { grip: { r: V3(0, -0.08, -0.06), l: V3(0, -0.045, 0.27) }, hold: [0, 0, -0.28], muzzle: 0.68, vmPos: [0, 0, 0], vmRot: [0, 0, 0] });
  const flash = FX.makeFlash(id === 'shotgun' || id === 'sniper' ? 0.06 : 0.045);
  flash.position.set(0, 0.004, u.muzzle); flash.visible = false; g.add(flash); u.flash = flash;
  const gren = new THREE.Group();                      // shown instead of the weapon while the grenade is held (third person)
  gren.add(new THREE.Mesh(new THREE.SphereGeometry(0.058, 10, 8), rm(0x3b4a2c, 0.2, 0.7)));
  { const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.035, 8), rm(0x777a80, 0.5, 0.4)); cap.position.y = 0.06; gren.add(cap); }
  gren.position.set(u.grip.r.x, u.grip.r.y + 0.03, u.grip.r.z + 0.02); gren.visible = false; g.add(gren); u.gren = gren;
  return g;
}
/* melee swing animation: raise, chop down, recover. p = 0..1 -> pitch offset (positive = pointing down) */
function swingAng(p) { return p < 0.3 ? -0.9 * (p / 0.3) : p < 0.55 ? -0.9 + 1.5 * ((p - 0.3) / 0.25) : 0.6 * (1 - (p - 0.55) / 0.45); }
const HIT_C = new THREE.Color(1, 0.92, 0.85);
/* A clip for another character: Soldier's own clips also carry its bone positions, so only the rotations and the hips' movement may apply (or the body is stretched to
   Soldier's proportions), and the hips' movement is scaled to this character's leg length (`hips`, set by tools/convert-char.mjs) */
function ownClip(c, own) {
  const made = own.clips || (own.clips = new Map()), k = own.scene.userData.hips || 1; let o = made.get(c); if (o) return o;
  const tracks = c.tracks.filter(t => t.name.endsWith('.quaternion') || t.name.endsWith('Hips.position')).map(t => { if (!t.name.endsWith('.position')) return t; const s = t.clone(); s.values = s.values.map(v => v * k); return s; });
  o = new THREE.AnimationClip(c.name, c.duration, tracks); o.userData = c.userData; made.set(c, o); return o;
}
function makeSoldier(team) {
  const root = new THREE.Group(); root.rotation.order = 'YXZ';
  const own = teamModel[team];
  const model = THREE.SkeletonUtils.clone((own || soldier).scene);
  // the glTF soldier already faces -Z, which is the game's forward direction
  const bodyMats = [];
  model.traverse(o => {
    if (!o.isMesh) return;
    o.castShadow = true; o.frustumCulled = false;
    if (o.material && o.material.name === 'VanguardBodyMat') { o.material = o.material.clone(); o.material.color.setHex(team === 0 ? 0x3f6fe8 : 0xe8442f); o.material.emissive = new THREE.Color(team === 0 ? 0x030d24 : 0x2a0803); o.material.userData.base = o.material.emissive.clone(); bodyMats.push(o.material); }
    if (o.material && /^Char/.test(o.material.name)) { o.material = o.material.clone(); o.material.emissive = new THREE.Color(0x000000); o.material.userData.base = o.material.emissive.clone(); if (team === 1 && o.material.map) o.material.map = redMap(o.material.map); bodyMats.push(o.material); }     // (Blue keeps the model's colours)
  });
  root.add(model);
  // rifle is held at the right shoulder and follows the aim pitch; both arms are solved with two-bone IK onto its grips (see ch.aim)
  const pivot = new THREE.Group(); pivot.rotation.order = 'YXZ'; pivot.position.set(0.17, 1.38, 0); root.add(pivot);
  let wg = null, curW = '', held = false, pose = 0, downed = false;
  const applyHeld = () => { if (!wg) return; for (const c of wg.children) { if (c === wg.userData.flash) continue; c.visible = c === wg.userData.gren ? held : !held; } };
  const tcol = team === 0 ? 0x2f7bff : 0xff3322, bandM = new THREE.MeshBasicMaterial({ color: tcol, fog: false });
  for (const bn of ['mixamorigLeftArm', 'mixamorigRightArm']) {       // bright team armbands (geometry in cm: bone space)
    const arm = model.getObjectByName(bn); if (!arm) continue;
    const r = (own && own.scene.userData.band) || 10;
    const band = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 6.5, 14), bandM); band.position.y = 13; arm.add(band);
  }
  const mixer = new THREE.AnimationMixer(model), act = {};
  for (const c of soldier.animations) if (c.name === 'Idle' || c.name === 'Walk' || c.name === 'Run') act[c.name] = mixer.clipAction(own ? ownClip(c, own) : c);
  for (const c of extraClips) { const a = mixer.clipAction(own ? ownClip(c, own) : c); if (!c.userData.loop) { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; } act[c.name] = a; }
  const RUN = act.run ? 'run' : 'Run';                                                   // the Mixamo rifle run if it is there, else the glTF one
  const rich = !!(act.death && act.prone_idle && act.crouch_idle && act.idle);        // the full set of Mixamo animations is there
  let cur = null, curName = '', clock = 0, runStartAt = -9, gunDown = false, gunV = 0;
  const play = (n, fade = 0.2) => { const nx = act[n]; if (!nx || nx === cur) return; nx.reset().fadeIn(fade).play(); if (cur) cur.fadeOut(fade); cur = nx; curName = n; };
  play(rich ? 'idle' : 'Idle'); if (cur && (cur.getClip().userData || {}).loop !== false) cur.time = Math.random() * cur.getClip().duration;
  const spine = model.getObjectByName('mixamorigSpine2'), pOff = new THREE.Vector3();
  if (rich && spine) { mixer.update(0); root.updateMatrixWorld(true); spine.getWorldPosition(_v1); root.worldToLocal(_v1); pOff.set(0, 1.38 - _v1.y, 0 - _v1.z); }   // keeps the rifle pivot where it was when standing, and moves it with the chest when crouching / lying
  const ch = {
    root, flash: null,
    setWeapon(id) {                                // swap the weapon in the soldier's hands (also re-targets the arm IK grips)
      if (id === curW) return; curW = id;
      if (wg) pivot.remove(wg);
      wg = makeWeapon(id, true); wg.rotation.set(0, Math.PI, 0);       // barrel (+Z) -> game forward (-Z)
      const h = wg.userData.hold; wg.position.set(h[0], h[1], h[2]); pivot.add(wg); ch.flash = wg.userData.flash;
      for (const a of arms) a.local = a.side > 0 ? wg.userData.grip.r : wg.userData.grip.l;
      applyHeld();
    },
    setHeld(on) { if (on === held) return; held = on; applyHeld(); },
    setKnocked(on) { if (on === downed) return; downed = on; pivot.visible = !on; },   // knocked down: no weapon, the arms are left to the crawl animation
    hit(f) { for (const m of bodyMats) m.emissive.copy(m.userData.base).lerp(HIT_C, f); },      // f 1 -> white flash, 0 -> normal
    rich, get anim() { return curName; },
    /* speed = m/s; fwd/side = movement relative to where the body faces (forward / to its right), air = jumping or falling, reloadT = seconds the current reload takes (0 = not reloading) */
    update(dt, speed, alive, fwd = 1, side = 0, air = false, reloadT = 0) {
      if (!rich) {
        if (!alive) return;
        const w = pose === 2 || speed < 0.3 ? 'Idle' : speed < 2.8 ? 'Walk' : 'Run'; play(w);
        if (cur) cur.timeScale = w === 'Walk' ? clamp(speed / 1.6, 0.6, 1.8) : w === 'Run' ? clamp(speed / 4.4, 0.7, 1.6) : 1;
        mixer.update(dt); return;
      }
      if (!alive) {                                                         // the rifle is not part of the skeleton: let it drop to the ground instead of hanging in the air where the body was
        if (!gunDown) { gunDown = true; gunV = 0; }
        gunV += 12 * dt; pivot.position.y = Math.max(0.07, pivot.position.y - gunV * dt);
        pivot.rotation.z += (1.45 - pivot.rotation.z) * Math.min(1, dt * 8); pivot.rotation.x *= Math.max(0, 1 - dt * 8);
      } else gunDown = false;
      let w;
      if (!alive) w = pose === 2 ? 'prone_idle' : 'death';                 // someone who died lying down just stays down
      else if (air && pose === 0) w = 'jump';
      else if (downed && act.knock_crawl) w = 'knock_crawl';               // knocked: on hands and knees (held still when not moving)
      else if (reloadT > 0 && speed < 1 && !air && act[pose === 2 ? 'prone_reload' : pose === 1 ? 'crouch_reload' : 'reload']) w = pose === 2 ? 'prone_reload' : pose === 1 ? 'crouch_reload' : 'reload';   // standing still: the reload animation (moving: just the walk)
      else if (speed < 0.3) w = pose === 2 ? 'prone_idle' : pose === 1 ? 'crouch_idle' : 'idle';
      else if (pose === 2) w = 'prone_crawl';
      else {
        const a = Math.atan2(side, fwd), ad = Math.abs(a), dir = ad < 1.05 ? 'f' : ad > 2.1 ? 'b' : a > 0 ? 'r' : 'l';       // 60 deg either side of forward = forward, behind = backwards, between = sideways
        if (pose === 1) w = dir === 'f' ? 'crouch_walk' : dir === 'b' ? 'crouch_walk_back' : dir === 'r' ? 'crouch_strafe_right' : 'crouch_strafe_left';
        else w = dir === 'b' ? 'walk_back' : speed < 2.8 ? 'Walk' : RUN;                                                     // (no standing strafe clip: sideways uses the forward gait)
        if (w === RUN && act.run_start) {                                                                                   // breaking into a sprint: the "idle to running" start, then the run loop
          if (curName === 'run_start') { if (cur.time < cur.getClip().duration - 0.05) w = 'run_start'; }
          else if (curName !== RUN && speed > 3.6 && clock > runStartAt + 3) { w = 'run_start'; runStartAt = clock; }
        }
      }
      clock += dt; play(w, w === 'death' ? 0.08 : 0.2);
      if (cur) { const sp = (cur.getClip().userData || {}).speed; cur.timeScale = !alive ? (w === 'prone_idle' ? 0 : 1) : w === 'knock_crawl' ? (speed < 0.2 ? 0 : clamp(speed / sp, 0.5, 2.4)) : reloadT > 0 && /reload$/.test(w) ? clamp(cur.getClip().duration / reloadT, 0.5, 4) : sp > 0.2 ? clamp(speed / sp, 0.5, 2.4) : w === 'Walk' ? clamp(speed / 1.6, 0.6, 1.8) : w === 'Run' ? clamp(speed / 4.4, 0.7, 1.6) : 1; }
      mixer.update(dt);
    },
    setPose(p) {                                   // 0 standing, 1 crouching, 2 prone: the body lies flat on its belly with the head pointing forward (-Z), centred on the root
      if (p === pose) return; pose = p;
      if (rich) return;                              // the animation itself lies down / crouches
      if (p === 2) { model.rotation.x = -Math.PI / 2; model.position.set(0, 0.14, 0.85); model.scale.y = 1; pivot.position.set(0.17, 0.3, -0.5); }
      else { model.rotation.x = 0; model.position.set(0, 0, 0); model.scale.y = p === 1 ? 0.74 : 1; pivot.position.set(0.17, p === 1 ? 1.02 : 1.38, 0); }
    },
    setCrouch(c) { ch.setPose(c ? 1 : 0); },
    aim(pitch, swing = 0, freeHand = false, room = Infinity) {          // room: free space ahead (m); a barrel longer than that is raised so it doesn't poke through the wall                     // freeHand: the left hand is left to the animation (reloading)                        // call after the root has its final position/rotation for this frame; swing 0..1 = melee animation
      if (downed) return;
      if (rich && spine) { root.updateMatrixWorld(true); spine.getWorldPosition(_v1); root.worldToLocal(_v1); pivot.position.set(0.17, _v1.y + pOff.y, _v1.z + pOff.z); }
      let rx = -pitch + (swing > 0 ? swingAng(swing) : 0);
      const reach = wg ? wg.userData.muzzle - wg.position.z : 0;
      if (room < reach) rx = Math.max(rx, Math.acos(clamp(room / reach, 0, 1)));
      pivot.rotation.set(rx, 0, 0); root.updateMatrixWorld(true);
      root.getWorldQuaternion(_rq);
      for (const arm of arms) {
        if (!arm.local || (freeHand && arm.side < 0 && curName.endsWith('reload'))) continue;
        arm.grip.copy(arm.local); wg.localToWorld(arm.grip);
        solveArm(arm, _pole.set(arm.side * 0.7, -1, 0.3).applyQuaternion(_rq));
      }
    },
  };
  const bn = n => model.getObjectByName('mixamorig' + n);
  const arms = [['Right', 1, new THREE.Vector3(0, -0.08, -0.06)], ['Left', -1, new THREE.Vector3(0, -0.045, 0.27)]]
    .map(([n, side, local]) => ({ up: bn(n + 'Arm'), fore: bn(n + 'ForeArm'), hand: bn(n + 'Hand'), side, local, grip: new THREE.Vector3() }))
    .filter(a => a.up && a.fore && a.hand);
  ch.setWeapon('rifle');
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
  const flash = FX.makeFlash(0.06); flash.rotation.y = Math.PI; flash.position.set(0.05, 1.2, -0.98); g.add(flash);
  let ph = 0;
  const ch = { root, flash, aim() {}, setWeapon() {}, setHeld() {}, setKnocked() {}, update(dt, speed, alive) { if (!alive) return; ph += speed * dt * 2.4; const sw = Math.sin(ph) * 0.75 * Math.min(1, speed / 3); legs[0].rotation.x = sw; legs[1].rotation.x = -sw; }, setCrouch(c) { g.scale.y = c ? 0.7 : 1; }, setPose(p) { g.scale.y = p === 2 ? 0.35 : p === 1 ? 0.7 : 1; } };
  root.userData.char = ch; return ch;
}
function makeChar(team, name, showName, ally = true, marker = true) {
  const ch = soldier ? makeSoldier(team) : makeBlocky(team);
  const col = team === 0 ? 0x3d8bff : 0xff3a2a;
  ch.marks = [];                                  // overlay bits (diamond, name) that can be hidden for enemies (lobby option)
  if (marker) {                                   // diamond above the head: blue = teammate (visible through walls), red = enemy (only when in sight)
    const m = new THREE.Mesh(new THREE.OctahedronGeometry(0.13, 0), new THREE.MeshBasicMaterial({ color: col, fog: false, depthTest: ally, transparent: true, opacity: 0.95 }));
    m.scale.y = 1.4; m.position.y = 2.12; m.renderOrder = 9; ch.root.add(m); ch.marks.push(m);
  }
  if (showName) { const sp = nameSprite(name, ally ? '#7db4ff' : '#ff6a5a', !ally); sp.position.y = 2.42; ch.root.add(sp); ch.marks.push(sp); }
  return ch;
}

/* ================= FX ================= */
const tracers = [];
const trCore = new THREE.MeshBasicMaterial({ color: 0xfff6d0, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }), trGlow = new THREE.MeshBasicMaterial({ color: 0xff9a30, transparent: true, opacity: 0.32, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }), trGeo = new THREE.BoxGeometry(1, 1, 1);
const _a = new THREE.Vector3(), _b = new THREE.Vector3();
function tracer(ax, ay, az, bx, by, bz) {
  const len = Math.hypot(bx - ax, by - ay, bz - az); if (len < 1) return;
  const m = new THREE.Group(), gl = new THREE.Mesh(trGeo, trGlow); gl.scale.set(4.5, 4.5, 1); m.add(new THREE.Mesh(trGeo, trCore), gl); scene.add(m);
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
let banTO = 0;                                     // big centred text (Classic: round start / round result)
function banner(t, sub = '', color = '#fff', dur = 3000) { $('banT').textContent = t; $('banT').style.color = color; $('banS').textContent = sub; $('banner').style.opacity = 1; clearTimeout(banTO); banTO = setTimeout(() => $('banner').style.opacity = 0, dur); }
function feed(aId, vId, head, gren, kn, zoneK) {      // kn = knocked down (not dead yet), zoneK = the zone did it
  const a = zoneK ? { name: 'ZONE', team: -1 } : info.get(aId), v = info.get(vId); if (!a || !v) return;
  const d = document.createElement('div'), c = e => `<span class="${e.team === 0 ? 'b' : e.team === 1 ? 'r' : 'k'}">${esc(e.name)}</span>`;
  d.innerHTML = `${c(a)}<span class="k">${kn ? '🔻 knocked' : gren === 2 ? '🔥' : gren ? '💣' : head ? '🎯' : '⌖'}</span>${c(v)}`;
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
    const alive = id => id === myId ? P.alive : (remotes.get(id) || {}).alive, kn = id => id === myId ? P.knocked : (remotes.get(id) || {}).kn;
    const n = rows.filter(([id]) => alive(id) && !kn(id)).length;
    $('tl' + team).innerHTML = `<h4>${team === 0 ? 'BLUE' : 'RED'} · ${n}/${rows.length}</h4>` + rows.map(([id, e]) =>
      `<div class="p${id === myId ? ' me' : ''}${alive(id) ? kn(id) ? ' kn' : '' : ' dead'}"><span>${kn(id) && alive(id) ? '🔻 ' : ''}${esc(e.name)}${(id === myId ? Voice.localTalking : Voice.isTalking(id)) ? ' 🔊' : ''}</span><i>${e.kills}</i></div>`).join('');
  }
}

/* ================= VIEWMODEL ================= */
const gun = { nades: 2, smokes: 1, molos: 2, mag: 30, ammo: 30, rate: 0.092, reloadT: 2.1, cd: 0, reloading: 0 };
let curId = 'rifle', cur = WB.rifle, loadoutIds = WEAPONS.filter(w => !w.hidden).map(w => w.id), swapT = 0, firedHeld = false, vmDip = 0, swingT = 0, swingDur = 0.45, VMP = [0, 0, 0], VMR = [0, 0, 0];
const ammoBy = {};                                   // remembered ammo per weapon until you respawn
let cooking = false, cook0 = 0, cookF = 0, cookTick = -1;     // grenade: pin pulled (cooking) since cook0, cookF = hand-raise animation 0..1
let nadeCD = 0, bloom = 0, adsT = 0, sprintT = 0, vmKick = 0, walkT = 0, stepT = 0, deathCam = 0, camShake = 0, flashT = 0;
const keys = {}; let mouseDown = false, ads = false, sens = 1, proneOn = false, jumpBlock = false;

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
  ch.setPose(P.prone ? 2 : P.crouch ? 1 : 0); ch.setKnocked(P.knocked);
  { const sy = Math.sin(P.yaw), cy = Math.cos(P.yaw); ch.update(dt, Math.hypot(P.vx, P.vz), true, -P.vx * sy - P.vz * cy, P.vx * cy - P.vz * sy, !P.onGround, gun.reloading > 0 ? gun.reloadT : 0); }
  m.rotation.set(0, P.yaw, -P.lean * LEAN_TILT);
  m.position.set(P.x + Math.cos(P.yaw) * P.lean * LEAN_BODY, P.y, P.z - Math.sin(P.yaw) * P.lean * LEAN_BODY);
  ch.setWeapon(curId); ch.setHeld(cooking); ch.aim(P.pitch, swingT > 0 ? clamp(1 - swingT / swingDur, 0, 1) : 0, true); ch.flash.visible = flashT > 0 && !cur.melee;
}
let SIGHT = { y: 0.086, z: 0.03 }, STOCK = [];
const vm = new THREE.Group(); vm.scale.setScalar(0.8); camera.add(vm);
const muzzle = new THREE.Object3D(), flashMat = new THREE.MeshBasicMaterial({ map: null, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, opacity: 0 });
let flashMesh, flashLight, sleeveMat, vmGun = null; const VH = {};
(function () {
  const skin = new THREE.MeshStandardMaterial({ color: lin(0xd9a888), roughness: 0.85, metalness: 0 }), glove = new THREE.MeshStandardMaterial({ color: lin(0x4a4d4a), roughness: 0.9, metalness: 0 });
  sleeveMat = new THREE.MeshStandardMaterial({ color: lin(0x1f4fa0), roughness: 0.95, metalness: 0 });
  const add = (w, h, d, m, rx = 0) => { const me = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); me.rotation.x = rx; vm.add(me); return me; };
  VH.rh = add(0.048, 0.06, 0.07, glove, 0.38); VH.trig = add(0.026, 0.026, 0.05, glove); VH.lh = add(0.07, 0.05, 0.11, glove); VH.lt = add(0.034, 0.03, 0.07, glove);   // hands + fingers (placed per weapon)
  VH.rf = add(0.056, 0.056, 0.16, sleeveMat, -0.35); VH.lf = add(0.058, 0.058, 0.16, sleeveMat, 0.2);                                                             // forearms
  muzzle.position.set(0, 0.004, -0.66); vm.add(muzzle);
  flashMat.map = FX.starTex();
  flashMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.36), flashMat); flashMesh.position.set(0, 0.004, -0.7); vm.add(flashMesh);
  flashLight = new THREE.PointLight(0xffb050, 0, 12); flashLight.position.set(0, 0.05, -0.8); vm.add(flashLight);
  vm.traverse(o => { if (o.isMesh) o.renderOrder = 5; });
})();
/* put weapon `id` in the first-person view: model, sight point, muzzle flash position and the hands on its grips */
function setViewWeapon(id) {
  if (vmGun) vm.remove(vmGun);
  const w = makeWeapon(id, false); w.rotation.y = Math.PI; vm.add(w); vmGun = w;           // vm looks down -Z
  w.traverse(o => { if (o.isMesh) o.renderOrder = 5; });
  const u = w.userData; SIGHT = u.sight; STOCK = u.stock || []; VMP = u.vmPos; VMR = u.vmRot;
  w.userData.flash.visible = false;
  muzzle.position.set(0, 0.004, -(u.muzzle - 0.02)); flashMesh.position.set(0, 0.004, -(u.muzzle + 0.02)); flashLight.position.set(0, 0.05, -(u.muzzle + 0.12));
  const r = u.grip.r, l = u.grip.l, P3 = (m, x, y, z) => m.position.set(x, y, z);
  P3(VH.rh, -r.x, r.y - 0.005, -r.z + 0.01); P3(VH.trig, -r.x, r.y + 0.035, -r.z - 0.05); P3(VH.rf, -r.x + 0.02, r.y - 0.05, -r.z + 0.1);
  VH.trig.visible = !WB[id].melee;
  for (const m of [VH.lh, VH.lt, VH.lf]) m.visible = !!l;
  if (l) { P3(VH.lh, -l.x, l.y + 0.011, -l.z); P3(VH.lt, -l.x, l.y + 0.035, -l.z - 0.03); P3(VH.lf, -l.x - 0.01, l.y - 0.03, -l.z + 0.09); }
}
function renderWbar() {
  $('wbar').innerHTML = loadoutIds.map((id, i) => `<div class="wi${id === curId ? ' sel' : ''}" data-w="${id}"><b>${i + 1}</b>${WB[id].name}</div>`).join('');
  $('wname').textContent = cur.name; $('ammoSub').style.display = cur.melee ? 'none' : '';
}
/* choose a weapon from the leader's loadout (Classic: from what you carry). fromServer = the server told us (respawn / pick-up): no echo */
function selectWeapon(id, fromServer) {
  if (!WB[id] || (!fromServer && (!loadoutIds.includes(id) || id === curId || P.knocked))) return;
  if (gunLoot()) { if (!cur.melee && gun.reloading <= 0) inv.mg[curId] = gun.ammo; }
  else if (!fromServer && !cur.melee) ammoBy[curId] = gun.ammo;
  curId = id; cur = WB[id];
  gun.mag = cur.melee ? 0 : cur.mag; gun.rate = cur.rate; gun.reloadT = cur.reload || 0;
  gun.ammo = cur.melee ? 0 : gunLoot() ? (inv.mg[id] | 0) : (fromServer || ammoBy[id] == null ? cur.mag : ammoBy[id]);
  gun.reloading = 0; gun.cd = 0.45; swapT = 0.45; ads = false; vmDip = 1; swingT = 0; firedHeld = true;
  setViewWeapon(id); renderWbar();
  if (!fromServer) { net({ type: 'wpn', w: id }); if (healing) cancelHeal(); }
}
function setLoadout(list) {
  if (!Array.isArray(list) || !list.length) return;
  loadoutIds = list.slice(); renderWbar();
  if (!loadoutIds.includes(curId)) selectWeapon(loadoutIds[0], true);
}
/* Classic: the server sent your inventory (after a pick-up, reload, heal, respawn). Weapon bar = guns, melee, fists. */
function applyInv(m) {
  if (!m.gl) {                                         // weapons come from the lobby loadout: only medkits & co. are counted
    inv.med = m.med | 0; inv.band = m.band | 0; inv.v = m.v | 0; inv.h = m.h | 0; gun.nades = m.n | 0; gun.smokes = m.s | 0; gun.molos = m.mo | 0;
    const ar = $('armor'); ar.innerHTML = (inv.v ? '<span>🦺 VEST</span>' : '') + (inv.h ? '<span>⛑ HELMET</span>' : ''); ar.style.display = inv.v || inv.h ? 'flex' : 'none';
    return;
  }
  inv.g = m.g || []; inv.m = m.m || null; inv.mg = Object.assign({}, m.mg); inv.am = Object.assign({}, m.am); inv.med = m.med | 0; inv.band = m.band | 0; inv.v = m.v | 0; inv.h = m.h | 0;
  gun.nades = m.n | 0; gun.smokes = m.s | 0; gun.molos = m.mo | 0;
  loadoutIds = [...inv.g, inv.m, 'fists'].filter(Boolean);
  if (m.w && m.w !== curId && WB[m.w]) selectWeapon(m.w, true);
  else {
    if (!cur.melee && gun.reloading > 0 && (inv.mg[curId] | 0) > gun.ammo) gun.reloading = 0;          // the server finished the reload first (its timer ends a little early): take its magazine
    if (!cur.melee && gun.reloading <= 0) gun.ammo = inv.mg[curId] | 0; renderWbar();
  }
  const ar = $('armor'); ar.innerHTML = (inv.v ? '<span>🦺 VEST</span>' : '') + (inv.h ? '<span>⛑ HELMET</span>' : ''); ar.style.display = inv.v || inv.h ? 'flex' : 'none';
}
function resetInv() { Object.assign(inv, { g: [], m: null, mg: {}, am: {}, med: 0, band: 0, v: 0, h: 0 }); $('armor').style.display = 'none'; }
function setMode(md) {
  mode = md === 'classic' ? 'classic' : 'quick'; document.body.classList.toggle('classic', mode === 'classic');
  $('goal').textContent = mode === 'classic' ? `ROUND ${Math.max(1, roundNo)} · FIRST TO 3` : `FIRST TO ${targetScore}`;
}
setViewWeapon('rifle'); renderWbar();

/* ================= VOICE CHAT UI ================= */
function voiceCanHear(p) {                         // lobby: everybody; during a match: only teammates who are also in the match (people sitting in the lobby are a separate group)
  const mine = lobby.players.find(q => q.id === myId); if (!mine) return false;
  if (!!mine.ig !== !!p.ig) return false;
  return mine.ig && lobby.st === 'playing' ? p.team === mine.team : true;
}
Voice.init({ send: net, canHear: voiceCanHear });
function voiceUI() {
  const b = $('voiceBtn'), off = $('voiceOff'), hud = $('micHud'); if (!b) return;
  b.textContent = !Voice.on ? '🎤 JOIN VOICE CHAT' : Voice.muted ? '🔇 MUTED — click to unmute' : '🎤 MIC ON — click to mute'; b.classList.toggle('on', Voice.on && !Voice.muted); b.classList.toggle('muted', Voice.on && Voice.muted);
  off.style.display = Voice.on ? 'inline-block' : 'none';
  hud.style.display = Voice.on ? 'block' : 'none'; hud.textContent = Voice.muted ? `🔇 MUTED [${Binds.key('mute')}]` : (Voice.localTalking ? '🎤 TALKING' : `🎤 MIC ON [${Binds.key('mute')}]`); hud.classList.toggle('talk', Voice.localTalking && !Voice.muted); hud.classList.toggle('muted', Voice.muted);
  for (const el of document.querySelectorAll('#lbList .pill[data-pid]')) { const id = +el.dataset.pid; el.classList.toggle('talk', id === myId ? Voice.localTalking : Voice.isTalking(id)); }
}
Voice.st.onChange = voiceUI;
function voiceMsg(t) { const el = $('voiceMsg'); el.textContent = t || ''; el.style.display = t ? 'block' : 'none'; }
$('voiceBtn').onclick = async () => {
  initAudio(); voiceMsg('');
  if (Voice.on) { Voice.toggleMute(); return; }
  if (!Voice.available()) {                          // plain http on another device: the browser blocks the microphone
    let port = 0; try { port = (await (await fetch('/status')).json()).https; } catch (e) {}
    voiceMsg(window.isSecureContext ? 'This browser has no microphone support.' : port ? `The microphone needs a secure page. Open https://${location.hostname}:${port} instead (the browser warns about the certificate once: Advanced → Proceed).` : 'The microphone needs a secure page (https). The host can run the server with openssl installed to get one.');
    return;
  }
  try { await Voice.join(); } catch (e) { voiceMsg(e && e.name === 'NotAllowedError' ? 'Microphone permission was denied. Allow it in the browser address bar and try again.' : e && e.name === 'NotFoundError' ? 'No microphone found.' : 'Could not start the microphone.'); }
  voiceUI();
};
$('voiceOff').onclick = () => { Voice.leave(); voiceUI(); };
{ const vv = parseFloat(localStorage.getItem('tdm_vvol')); if (vv >= 0 && vv <= 1) { $('vvol').value = vv; Voice.setVolume(vv); } }
$('vvol').addEventListener('input', e => Voice.setVolume(parseFloat(e.target.value)));
$('vvol').addEventListener('change', e => { try { localStorage.setItem('tdm_vvol', e.target.value); } catch (er) {} });

/* ================= LOBBY ================= */
let autoRoom = false;
const lobby = { players: [], leader: -1, st: 'lobby', tl: 0, t0: 0, rname: '', mode: 'quick' }, lobbyChars = new Map(); let lobbyT = 0;
let lobbyLo = WEAPONS.filter(w => !w.hidden).map(w => w.id);          // the leader's weapon list (Quick Fight: your weapon bar; Classic: what lies on the ground)
function labelSprite(text, color) { const sp = nameSprite(text, color); sp.scale.set(2.1, 0.52, 1); sp.position.y = 2.2; return sp; }
function refreshLobby() {
  const n = lobby.players.length, amLeader = lobby.leader === myId, ld = lobby.players.find(p => p.id === lobby.leader);
  const mine = lobby.players.find(p => p.id === myId);
  if (mine && mine.team !== myTeam) { myTeam = P.team = mine.team; sleeveMat.color.copy(lin(myTeam === 0 ? 0x1f4fa0 : 0x9a2e22)); }
  const t0 = lobby.players.filter(p => p.team === 0), t1 = lobby.players.filter(p => p.team === 1);
  const inMatch = lobby.st === 'playing', ending = lobby.st === 'ended', meIn = mine && mine.ig;
  $('lbCount').textContent = `${lobby.rname} · ${S.MAP_INFO[mapId].name} · PLAYERS ${n}/8`;
  const col = (list, team) => `<div class="lbcol t${team}"><h3>${team === 0 ? 'BLUE TEAM' : 'RED TEAM'} · ${list.length}</h3>` + list.map(p =>
    `<span class="pill${p.id === lobby.leader ? ' lead' : ''}${p.id === myId ? ' me' : ''}" data-pid="${p.id}">${p.id === lobby.leader ? '👑 ' : ''}${esc(p.name)}${p.id === myId ? ' (you)' : ''}${p.vc ? ' <i class="mic">🎤</i>' : ''}` +
    (inMatch || ending ? `<i class="stt ${p.ig ? 'ig' : 'lb'}">${p.ig ? 'IN GAME' : 'LOBBY'}</i>` : '') +
    (amLeader && !inMatch && !ending ? `<button class="mv" data-id="${p.id}" data-team="${1 - team}"${(team === 0 ? t1 : t0).length >= 4 ? ' disabled' : ''}>${team === 0 ? '→' : '←'}</button>` : '') +
    (amLeader && p.id !== myId ? `<button class="mk" data-id="${p.id}" title="Make leader">👑</button>` : '') + `</span>`).join('') + '</div>';
  $('lbList').innerHTML = col(t0, 0) + col(t1, 1);
  $('startBtn').style.display = amLeader && !inMatch && !ending ? 'inline-block' : 'none';
  $('joinBtn').style.display = inMatch && !meIn ? 'inline-block' : 'none';
  lobbyWaitText(amLeader, ld);
  $('lbInvite').textContent = `Friends join at: ${location.host}`;
  const cl = lobby.mode === 'classic';
  $('lbWeapons').innerHTML = `<div class="wl">MAP${amLeader ? ' — click to choose' : ''}</div><div class="maps">` + S.MAP_IDS.map(id => `<button class="mapcard${id === mapId ? ' on' : ''}" data-map="${id}"${amLeader ? '' : ' disabled'}><img src="${mapThumb(id)}" width="72" height="72" alt=""><span><b>${esc(S.MAP_INFO[id].name)}</b><small>${esc(S.MAP_INFO[id].tag)}</small></span></button>`).join('') + `</div>` +
    `<div class="wl" style="margin-top:6px">GAME MODE${amLeader ? ' — click to change' : ''}</div>` +
    [['quick', 'QUICK FIGHT'], ['classic', 'CLASSIC']].map(([id, nm]) => `<button class="wchip mode ${lobby.mode === id ? 'on' : 'off'}" data-mode="${id}"${amLeader ? '' : ' disabled'}>${nm}</button>`).join('') +
    `<div id="lbModeInfo">${cl ? (cOpt.gl ? 'Rounds · first team to 3 wins · start with empty hands — weapons, ammo, medkits, armour and grenades lie on the ground' : 'Rounds · first team to 3 wins · one life per round, no health regen — medkits lie on the ground')
        + ' · down = knocked: a teammate holds ' + Binds.key('use') + ' next to you to revive you' + (cOpt.zn ? ' · stay inside the shrinking zone' : '')
      : 'Team deathmatch · respawn · every weapon from the start · first to 30 kills or 5 minutes'}</div>` +
    `<div class="wl" style="margin-top:6px">${cl && cOpt.gl ? 'WEAPONS THAT CAN BE FOUND ON THE GROUND' : 'WEAPONS FOR THIS MATCH'}${amLeader ? ' — click to turn on / off' : ''}</div>` +
    WEAPONS.filter(w => !w.hidden).map(w => `<button class="wchip ${lobbyLo.includes(w.id) ? 'on' : 'off'}" data-w="${w.id}"${amLeader ? '' : ' disabled'}>${w.name}</button>`).join('') +
    `<div class="wl" style="margin-top:4px">FILL EMPTY SLOTS WITH BOTS · DIAMOND + NAME ABOVE ENEMIES${amLeader ? ' — click to change' : ''}</div>` +
    `<button class="wchip ${lobby.bots !== false ? 'on' : 'off'}" data-bots="1"${amLeader ? '' : ' disabled'}>BOTS ${lobby.bots !== false ? 'ON' : 'OFF'}</button>` +
    `<button class="wchip ${lobby.marks !== false ? 'on' : 'off'}" data-marks="1"${amLeader ? '' : ' disabled'}>ENEMY MARKERS ${lobby.marks !== false ? 'ON' : 'OFF'}</button>`;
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
function lobbyWaitText(amLeader = lobby.leader === myId, ld = lobby.players.find(p => p.id === lobby.leader)) {
  $('lbWait').textContent = lobby.st === 'playing' ? `A match is running (${fmtTime(lobby.tl - (nowS() - lobby.t0))} left) — press JOIN MATCH to jump back in`
    : lobby.st === 'ended' ? 'The match is ending — back to the lobby in a moment…'
    : amLeader ? `Use the arrows to move players between teams (max 4 each). 👑 hands the crown over. ${lobby.bots === false ? 'Bots are off — only real players.' : 'Empty slots are filled with bots.'}` : `Waiting for ${ld ? ld.name : 'the leader'} to start the ${lobby.mode === 'classic' ? 'Classic' : 'Quick Fight'} match…`;
}
function enterLobby() {
  setState('lobby');
  if (document.exitPointerLock) document.exitPointerLock();
  $('pause').classList.remove('on'); $('end').classList.remove('on'); el.board.style.display = 'none'; el.resp.style.display = 'none';
  for (const r of remotes.values()) scene.remove(r.mesh);
  remotes.clear(); info.clear(); clearNades();
  cooking = false; P.alive = false; mouseDown = false; ads = false; vm.visible = false; tpView = false; if (selfChar) selfChar.root.visible = false;
  world.visible = false; stage.visible = true; clearClassic();
  refreshLobby();
}
function enterGameUI() {
  useWorld(mapId); stage.visible = false;
  if (!IS_TOUCH) { lockPointer(); setTimeout(() => { if (!locked && state === 'playing') $('pause').classList.add('on'); }, 300); }
}
function updateLobby(dt) {
  lobbyT += dt; if (state === 'lobby' && lobby.st === 'playing' && (lobbyT * 2 | 0) !== ((lobbyT - dt) * 2 | 0)) lobbyWaitText();
  for (const c of lobbyChars.values()) { c.char.update(dt, 0, true); c.char.aim(0); }
  if (camera.fov !== 46) { camera.fov = 46; camera.updateProjectionMatrix(); }
  camera.position.set(Math.sin(lobbyT * 0.25) * 0.9, 1.5, 7.2); camera.lookAt(0, 2.0, 0);
}

/* ================= NETWORK ================= */
/* Clock + interpolation for remote players on a shaky link (e.g. Bangladesh -> a server in Europe over TCP: one lost packet stalls everything
   behind it for a few hundred ms, then it all arrives in a burst).
   - NET.base: server time minus the SMALLEST delay seen in the last NET_WIN seconds (= the max of t_server - t_arrival). Late packets can't drag it back.
   - NET.delay: how far behind base the remotes are drawn = the 95th percentile of how late snapshots came recently + one tick. Grows quickly
     after stalls, shrinks slowly once the link is calm again.
   - rClock: the time the remotes are drawn at. It never jumps: it runs up to 20% faster / slower until it reaches base - delay
     (it only jumps when the gap is over a second, e.g. the server clock moved on while you sat in the lobby).
   When the newest snapshot is older than rClock, remotes keep moving on their last velocity for up to EXTRAP_MAX (no freeze), and any jump
   when real data comes back is spread over ~0.1 s (see updateRemotes). */
const NET = { bin: false, gap: 1 / 30, lastT: 0, base: null, delay: 0.1, jit: 0, rtt: 0, rttOk: false, samples: [], n: 0, lastSnap: 0, stalls: 0, down: 0, up: 0, kbDown: 0, kbUp: 0, statT: nowS(), detail: false };
const NET_WIN = 8, DELAY_MIN = 0.07, DELAY_MAX = 0.35, EXTRAP_MAX = 0.25;
try { NET.detail = localStorage.getItem('tdm_netstat') === '1'; } catch (e) {}
let rClock = null, rWall = 0;
const serverNow = () => nowS() + clockOff;
const renderTime = () => rClock == null ? serverNow() - NET.delay : rClock;      // remote players are drawn this far in the past
function net(obj) { if (ws && ws.readyState === 1) { const s = JSON.stringify(obj); NET.up += s.length; ws.send(s); } }
function netReset(t) { NET.lastT = 0; NET.samples.length = 0; NET.base = null; NET.lastSnap = 0; clockOff = t - nowS(); clockInit = true; rClock = null; }
function netSnap(t) {
  const now = nowS(), off = t - now, s = NET.samples;
  if (NET.lastSnap && now - NET.lastSnap > 0.25) NET.stalls++;
  NET.lastSnap = now;
  if (NET.lastT && t > NET.lastT && t - NET.lastT < 0.5) NET.gap += (t - NET.lastT - NET.gap) * 0.1;      // server time between snapshots (1/30 s, 1/15 s when the server slows down for us)
  NET.lastT = t;
  if (NET.base != null && off > NET.base + 1) s.length = 0;                       // the server clock moved on (a new match after the lobby)
  s.push({ o: off, a: now });
  while (s[0].a < now - NET_WIN) s.shift();
  let base = -Infinity; for (const x of s) if (x.o > base) base = x.o;
  NET.base = clockOff = base; clockInit = true;
  if (++NET.n % 6 && s.length > 6) return;                                       // the buffer size is worked out ~5 times a second
  const late = s.map(x => base - x.o).sort((p, q) => p - q), p95 = late[Math.floor((late.length - 1) * 0.95)];
  NET.jit = p95;
  const target = clamp(p95 + Math.max(0.045, NET.gap * 1.35), DELAY_MIN, DELAY_MAX);
  NET.delay += (target - NET.delay) * (target > NET.delay ? 0.6 : 0.04);
}
function stepRenderClock() {
  const now = nowS(), dt = rWall ? Math.min(now - rWall, 1) : 0; rWall = now;
  if (NET.base == null) { rClock = null; return; }
  const target = now + NET.base - NET.delay;
  if (rClock == null || Math.abs(target - rClock) > 1) { rClock = target; return; }
  rClock += dt * (1 + clamp((target - rClock) * 2, -0.2, 0.2));
}
function onPong(m) {
  const s = nowS() - m.c; if (!(s >= 0 && s < 5)) return;
  NET.rtt = NET.rttOk ? NET.rtt + (s - NET.rtt) * 0.3 : s; NET.rttOk = true;
}
setInterval(() => { if (ws && ws.readyState === 1) net({ type: 'ping', c: +nowS().toFixed(4) }); }, 2000);
/* small network readout under the score bar: ping always, F3 for the details */
setInterval(() => {
  const now = nowS(), el2 = $('netstat'); if (!el2) return;
  const sec = Math.max(0.1, now - NET.statT); NET.kbDown = NET.down / 1024 / sec; NET.kbUp = NET.up / 1024 / sec; NET.down = NET.up = 0; NET.statT = now;
  if (!NET.rttOk) { el2.textContent = ''; return; }
  const ms = Math.round(NET.rtt * 1000), col = ms < 90 ? '#7bd34a' : ms < 170 ? '#f0b73a' : '#e5483a';
  el2.innerHTML = `<b style="color:${col}">${ms}</b> ms` + (NET.detail ? ` · jitter ${Math.round(NET.jit * 1000)} · buffer ${Math.round(NET.delay * 1000)} ms · ↓${NET.kbDown.toFixed(1)} ↑${NET.kbUp.toFixed(1)} KB/s · stalls ${NET.stalls}` : '');
}, 500);

/* random id of this browser tab, kept across reloads (sessionStorage): when the page is reloaded or the connection drops, the server hands you the same seat back (team, kills, deaths) */
function sessionToken() {
  try { let t = sessionStorage.getItem('tdm_tok'); if (!t) { t = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join(''); sessionStorage.setItem('tdm_tok', t); } return t; } catch (e) { return null; }
}
function connect(name) {
  setState('connecting'); setStatus('Connecting…');
  NET.bin = false;                                                        // position updates go as JSON until this server sends its first binary snapshot
  let sock; try { sock = ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host); }
  catch (e) { return fail('Could not open connection'); }
  let opened = false;
  ws.onopen = () => { opened = true; net({ type: 'hello', name, token: sessionToken() }); };       // the server answers with the list of lobbies
  ws.binaryType = 'arraybuffer';
  ws.onmessage = ev => {
    if (typeof ev.data !== 'string') {                                    // binary = a snapshot (see packSnap in shared.js); it also tells us this server reads binary position updates
      NET.down += ev.data.byteLength; NET.bin = true;
      const m = S.unpackSnap(new DataView(ev.data)); if (m) onMsg(m); return;
    }
    NET.down += ev.data.length; let m; try { m = JSON.parse(ev.data); } catch (e) { return; } onMsg(m);
  };
  ws.onclose = () => {
    if (sock !== ws) return;                                                // we closed it ourselves (BACK to the menu)
    if (state === 'connecting') fail(opened ? 'Connection closed' : 'Could not reach server');
    else if (state !== 'menu') { setState('menu'); document.exitPointerLock && document.exitPointerLock(); for (const id of ['pause', 'end', 'rooms']) $(id).classList.remove('on'); $('disc').classList.add('on'); }
  };
  ws.onerror = () => {};
}
function setStatus(t) { $('status').textContent = t || ''; }
function fail(t) { setState('menu'); ws = null; setStatus(t); startPoll(); $('menu').classList.add('on'); $('playBtn').disabled = false; document.exitPointerLock && document.exitPointerLock(); }

/* ---- room list ("live lobbies"): shown after the name screen ---- */
function enterRooms() {
  setState('rooms');
  if (document.exitPointerLock) document.exitPointerLock();
  for (const id of ['pause', 'end', 'menu']) $(id).classList.remove('on');
  el.board.style.display = 'none'; el.resp.style.display = 'none';
  for (const r of remotes.values()) scene.remove(r.mesh);
  remotes.clear(); info.clear(); clearNades();
  for (const c of lobbyChars.values()) stage.remove(c.char.root);
  lobbyChars.clear();
  cooking = false; P.alive = false; mouseDown = false; ads = false; vm.visible = false; tpView = false; if (selfChar) selfChar.root.visible = false;
  world.visible = false; stage.visible = true; clearClassic();
  $('rooms').classList.add('on'); $('roomsErr').textContent = ''; $('createBtn').disabled = false;
}
function renderRooms(m) {
  const list = m.list.slice().sort((a, b) => a.id - b.id);
  $('roomList').innerHTML = list.length ? list.map(r => {
    const live = r.st === 'playing', ended = r.st === 'ended', full = r.n >= r.max;
    const status = live ? `<span class="rs live">IN MATCH · ${fmtTime(r.tl)} left</span>` : ended ? '<span class="rs">MATCH ENDING</span>' : '<span class="rs lob">LOBBY</span>';
    return `<div class="rrow"><div class="rmain"><div class="rname">${esc(r.name)}</div><div class="rsub">${status}<span>🗺 ${esc((S.MAP_INFO[r.map] || S.MAP_INFO.depot).name)}</span>${r.mode === 'classic' ? '<span class="rs cl">CLASSIC</span>' : '<span class="rs">QUICK FIGHT</span>'}<span>${r.n}/${r.max} players</span>${r.leader ? `<span>👑 ${esc(r.leader)}</span>` : ''}</div></div>` +
      `<button class="rjoin" data-room="${r.id}"${full ? ' disabled' : ''}>${full ? 'FULL' : live ? 'JOIN MATCH' : 'JOIN'}</button></div>`;
  }).join('') : '<div class="rempty">No lobbies are running yet — create the first one!</div>';
  $('roomsSub').textContent = `${list.length} / ${m.cap} LOBBIES RUNNING`;
  $('createBtn').style.display = list.length >= m.cap ? 'none' : '';
}
function backToMenu() {
  const old = ws; ws = null; if (old) try { old.close(); } catch (e) {}
  setState('menu'); $('rooms').classList.remove('on'); $('menu').classList.add('on'); $('playBtn').disabled = false; setStatus(''); stage.visible = false; startPoll();
}

function onMsg(m) {
  switch (m.type) {
    case 'rooms': if (state !== 'rooms') enterRooms(); renderRooms(m); if (AUTO && !autoRoom) { autoRoom = true; net({ type: 'create_room' }); } break;      // a 'rooms' message means "you are not in a lobby"
    case 'err': if (state === 'rooms') { $('roomsErr').textContent = m.text; $('createBtn').disabled = false; } else showMsg(m.text, '#ffcf5a', 2500); break;
    case 'welcome':
      myId = m.id; myTeam = P.team = m.team; targetScore = m.target || 30; score[0] = m.sc[0]; score[1] = m.sc[1]; matchLeft = m.tl;
      sleeveMat.color.copy(lin(myTeam === 0 ? 0x1f4fa0 : 0x9a2e22));
      netReset(m.t);
      setMapId(m.map); lobby.leader = m.leader; lobby.room = m.room; lobby.bots = m.bots !== false; lobby.marks = m.marks !== false; lobby.mode = m.mode || 'quick'; if (m.lo) lobbyLo = m.lo.slice(); if (m.copt) cOpt = m.copt;
      setMode(lobby.mode);
      if (gunLoot()) { resetInv(); loadoutIds = ['fists']; selectWeapon('fists', true); } else setLoadout(m.lo);
      $('menu').classList.remove('on'); $('rooms').classList.remove('on'); setStatus('');
      if (m.state === 'playing') { setState('playing'); enterGameUI(); if (mode !== 'classic') showMsg('YOU JOINED THE SQUAD — GOOD LUCK', '#6aa8ff', 3000); }
      else { enterLobby(); if (AUTO) { const q = new URLSearchParams(location.search); if (q.get('map')) net({ type: 'set_map', map: q.get('map') }); if (q.get('mode')) net({ type: 'set_mode', mode: q.get('mode') }); if (q.has('start')) setTimeout(() => net({ type: 'start_match' }), 500); } }
      break;
    case 'lobby':
      Voice.sync(m.players, myId);
      setMapId(m.map); lobby.bots = m.bots !== false; lobby.marks = m.marks !== false; lobby.players = m.players; lobby.leader = m.leader; lobby.st = m.st; lobby.tl = m.tl; lobby.t0 = nowS(); lobby.rname = m.rname; lobby.mode = m.mode || 'quick'; if (m.copt) cOpt = m.copt;
      if (state === 'lobby' || state === 'rooms') setMode(lobby.mode);                 // the match's first spawns arrive before its 'start' message
      if (m.weapons) { lobbyLo = m.weapons.slice(); if (!gunLoot() || state === 'lobby') setLoadout(m.weapons); }
      { const mine = m.players.find(p => p.id === myId); if (mine && mine.team !== myTeam) { myTeam = P.team = mine.team; sleeveMat.color.copy(lin(myTeam === 0 ? 0x1f4fa0 : 0x9a2e22)); } }
      if (m.back && state !== 'lobby' && state !== 'connecting' && state !== 'rooms') enterLobby(); else if (state === 'lobby') refreshLobby();
      break;
    case 'roster': onRoster(m.list); break;
    case 'rtc': Voice.signal(m.from, m.data); break;                          // voice-chat set-up message from another player
    case 's': onSnap(m); break;
    case 'pong': onPong(m); break;
    case 'spawn':
      P.x = m.x; P.y = m.y; P.z = m.z; P.yaw = m.yaw; P.pitch = 0; P.vx = P.vz = P.vy = 0; ep = m.ep; P.hp = 100; P.alive = true; P.prot = m.prot || 0;
      if (P.knocked) setKnocked(false); proneOn = false; healing = reviving = revivedBy = null; specId = -1;
      if (mode === 'classic') { resetInv(); if (gunLoot()) loadoutIds = ['fists']; }                         // Classic: the inventory follows in an 'inv' message (with gun loot: empty hands)
      cooking = false; for (const k in ammoBy) delete ammoBy[k]; if (m.w) selectWeapon(m.w, true); swapT = 0; gun.cd = 0; vmDip = 0;      // you respawn with the weapon you died with; every weapon has a full mag again
      if (loadoutIds.length > 1 && !gunLoot()) { const wb = $('wbar'); wb.classList.remove('pulse'); void wb.offsetWidth; wb.classList.add('pulse'); }   // reminder: pick a weapon from the bar
      gun.ammo = gunLoot() ? 0 : gun.mag; gun.reloading = 0; gun.nades = m.n == null ? 2 : m.n; gun.smokes = m.s == null ? 1 : m.s; gun.molos = m.mo == null ? 2 : m.mo; burnT = 0; nadeCD = 0; bloom = 0; deathCam = 0; el.resp.style.display = 'none';
      break;
    case 'inv': applyInv(m); break;
    case 'loot': if (m.all) setLoot(m.all); for (const r of m.add || []) addLoot(r); for (const id of m.rm || []) rmLoot(id); break;
    case 'picked': sfxPick(); showMsg(`+ ${m.n > 1 && !WB[m.k] ? m.n + ' × ' : ''}${itemName(m.k)}`, '#cfe8ff', 1000); break;
    case 'zone': zone = { a: m.a, b: m.b, s: m.s, e: m.e, dps: m.dps, ph: m.ph }; if (m.ph > 0 && P.alive) showMsg('⚠ THE NEXT ZONE IS MARKED ON THE MAP', '#9fc4ff', 2500); break;
    case 'round': onRound(m); break;
    case 'round_end': onRoundEnd(m); break;
    case 'smoke': FX.smoke(m.x, m.y, m.z, m.d); sfxSmoke({ x: m.x, y: m.y + 0.4, z: m.z }); break;
    case 'molo': FX.molo(m.x, m.y, m.z, m.d); sfxMolo({ x: m.x, y: m.y + 0.4, z: m.z }); if (Math.hypot(m.x - P.x, m.z - P.z) > 10) soundPing('m' + (++boomN), m.x, m.z, 'boom', 60); break;
    case 'molos': for (const f of m.list) FX.molo(f[0], f[1], f[2], f[4], f[3]); break;                 // fires that were already burning when you joined
    case 'burn': burnT = Math.max(burnT, m.d); break;                                                     // you are on fire (the server says for how long)
    case 'mark': addMark(m); break;
    case 'smokes': for (const s of m.list) FX.smoke(s[0], s[1], s[2], s[4], s[3]); break;                 // clouds that were already there when you joined
    case 'heal': if (!healing) healing = { t0: nowS(), d: m.d, label: m.k === 'med' ? 'USING MEDKIT' : 'USING BANDAGE' }; break;
    case 'healed': healing = null; if (m.k) { sfxHealed(); showMsg(m.k === 'med' ? '✚ HEALED' : '🩹 BANDAGED', '#7bd34a', 900); } break;
    case 'rv': { const t = info.get(m.v), a = info.get(m.a);
      if (m.a === myId) reviveAsk = false, reviving = { t0: nowS(), d: m.d, label: `REVIVING ${t ? t.name.toUpperCase() : ''}`, id: m.v };
      if (m.v === myId) revivedBy = { t0: nowS(), d: m.d, label: `${a ? a.name.toUpperCase() : 'A TEAMMATE'} IS REVIVING YOU` };
      break; }
    case 'rv_end': if (m.a === myId) { if (reviveAsk && !reviving) showMsg("CAN'T REVIVE — GET CLOSER", '#ddd', 900); reviving = null; reviveAsk = false; } if (m.v === myId) revivedBy = null; break;
    case 'revived': {
      const r = remotes.get(m.v); if (r) r.kn = false;
      if (m.v === myId) { setKnocked(false); revivedBy = null; showMsg('YOU WERE REVIVED', '#7bd34a', 2000); sfxHealed(); }
      if (m.a === myId) { reviving = null; const t = info.get(m.v); showMsg(`REVIVED ${t ? t.name.toUpperCase() : ''}`, '#7bd34a', 1500); sfxHealed(); }
      break;
    }
    case 'shot': onShot(m); break;
    case 'swing': onSwing(m); break;
    case 'rl': { const r = remotes.get(m.id); if (r && m.id !== myId) { r.rlTot = r.rlLeft = m.t; sfxReload(m.t, { x: r.x, y: r.y + 1, z: r.z }); } break; }                      // someone started reloading
    case 'nades': gun.nades = m.n; if (m.s != null) gun.smokes = m.s; if (m.mo != null) gun.molos = m.mo; break;
    case 'boom': onBoom(m); break;
    case 'hit': P.hits++; if (m.h) P.hs++; hitmarker(!!m.h, !!(m.k || m.kn)); sfxHit(!!m.h, !!(m.k || m.kn)); break;
    case 'shield': showMsg('🛡 SPAWN PROTECTED', '#9fd2ff', 500); break;                     // the enemy you shot has just spawned
    case 'dmg': damageFlash(); dirIndicator(m.ax, m.az); sfxHurt(); P.prot = 0; break;              // the server only hurts you once your protection is over
    case 'kill': {
      feed(m.a, m.v, m.h, m.g, m.kn, m.z);
      const v = info.get(m.v), a = info.get(m.a);
      if (m.kn) {                                                              // knocked down, not dead (Classic)
        const r = remotes.get(m.v); if (r) r.kn = true;
        if (m.v === myId) setKnocked(true, m.z ? 'the zone' : m.a === m.v ? (m.g === 2 ? 'your own fire' : 'your own grenade') : a ? a.name : '');
        else if (v && v.team === myTeam) { sfxAllyDown(); if (m.a !== myId) showMsg(`✚ ${v.name.toUpperCase()} IS DOWN — HOLD ${Binds.key('use')} NEXT TO THEM TO REVIVE`, '#ff8a6a', 2600); }
        if (m.a === myId && m.v !== myId && v) showMsg(`KNOCKED DOWN ${v.name.toUpperCase()}${m.g === 2 ? '  🔥' : m.g ? '  💣' : m.h ? '  🎯' : ''}`, '#ffcf5a');
        break;
      }
      { const rv = remotes.get(m.v), at = m.a === myId ? P : remotes.get(m.a);
        if (rv) { rv.kn = false; rv.twist = rand(-0.35, 0.35); rv.fall = null; if (at && !m.g && at !== rv) { const dx = rv.x - at.x, dz = rv.z - at.z, l = Math.hypot(dx, dz); if (l > 0.05) rv.fall = [dx / l, dz / l]; } } }
      if (m.v === myId) setDead(m.z ? 'the zone' : m.a === m.v ? (m.g === 2 ? 'your own fire' : 'your own grenade') : a ? a.name : '');
      if (m.a === myId && m.v !== myId && v) showMsg(`${m.f ? 'FINISHED' : 'ELIMINATED'} ${v.name.toUpperCase()}${m.g === 2 ? '  🔥 BURNED' : m.g ? '  💣 GRENADE' : m.h ? '  🎯 HEADSHOT' : ''}`, '#ffcf5a');
      break;
    }
    case 'start':
      if (m.copt) cOpt = m.copt; setMode(m.mode); if (m.lo) lobbyLo = m.lo.slice();
      if (mode === 'classic') { roundNo = 0; resetInv(); }
      if (gunLoot()) { loadoutIds = ['fists']; selectWeapon('fists', true); } else if (m.lo) setLoadout(m.lo);
      setState('playing'); $('end').classList.remove('on'); el.feed.innerHTML = ''; P.shots = P.hits = P.hs = 0;
      enterGameUI(); showMsg(gunLoot() ? 'CLASSIC — FIND WEAPONS ON THE GROUND [' + Binds.key('use') + ']' : mode === 'classic' ? 'CLASSIC — ONE LIFE PER ROUND · NO HEALTH REGEN' : 'MATCH STARTED — GOOD LUCK', '#fff', 3000); break;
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
    remotes.set(e.id, { id: e.id, team: e.team, mesh, buf: [], x: 0, y: 0, z: 0, yaw: 0, h: 1.8, alive: false, crouch: false, prone: false, speed: 0, ep: -1, walkPh: 0, deadT: 0, flashT: 0, lastShot: -99, seen: false });
  }
}
function onSnap(m) {
  syncNades(m.g || []);
  netSnap(m.t);
  score[0] = m.sc[0]; score[1] = m.sc[1]; matchLeft = m.tl;
  for (const a of m.e) {
    const id = a[0], i = info.get(id); if (i) { i.kills = a[8]; i.deaths = a[9]; }
    if (id === myId) {
      P.hp = a[5];
      if (a[6] && P.alive) { const kn = !!((a[16] | 0) & 1); if (kn !== P.knocked) setKnocked(kn); }       // knocked hp = what is left before you bleed out
      if (!a[6] && P.alive && state !== 'menu') setDead('');
      continue;
    }
    const r = remotes.get(id); if (!r) continue;
    r.buf.push({ t: m.t, x: a[1], y: a[2], z: a[3], yaw: a[4], alive: !!a[6], crouch: !!a[7], pose: a[7] | 0, speed: a[10], ep: a[11], lean: a[12] || 0, pitch: a[13] || 0, wi: a[14] | 0, prot: a[15] | 0, fl: a[16] | 0, hp: a[5] });
    if (r.buf.length > 24) r.buf.shift();
  }
}
let lastWhiz = 0;
function onShot(m) {
  if (m.id === myId) return;                         // own tracer is drawn locally
  const r = remotes.get(m.id); if (r) { r.flashT = 0.05; r.lastShot = nowS(); }
  tracer(m.a[0], m.a[1], m.a[2], m.b[0], m.b[1], m.b[2]);
  if (m.k === 1) { { const bx = m.b[0] - m.a[0], by = m.b[1] - m.a[1], bz = m.b[2] - m.a[2], bl = Math.hypot(bx, by, bz) || 1; FX.blood(m.b[0], m.b[1], m.b[2], false, bx / bl, by / bl, bz / bl); } let nr = null, nd = 1.6; for (const q of remotes.values()) { if (!q.alive) continue; const d = Math.hypot(q.x - m.b[0], q.z - m.b[2]); if (d < nd && m.b[1] > q.y - 0.1 && m.b[1] < q.y + 2.1) { nd = d; nr = q; } } if (nr) nr.hitT = 0.12; } else if (m.k === 0) FX.impact(m.b[0], m.b[1], m.b[2], !!m.n);
  if (r && r.team !== myTeam) soundPing(m.id + 'g', m.a[0], m.a[2], 'shot', SHOT_HEAR[m.w | 0] || 80);
  if (!m.n) sfxShot(m.w === 3 || m.w === 4 ? 1.25 : 0.9, { x: m.a[0], y: m.a[1], z: m.a[2] }, m.w | 0);      // 3D: comes from the shooter's muzzle. Shotgun: one bang for all pellets
  if (!m.n && P.alive && nowS() - lastWhiz > 0.08) {                              // a bullet that passes close to your head: whizz from the closest point of its path
    const bx = m.b[0] - m.a[0], by = m.b[1] - m.a[1], bz = m.b[2] - m.a[2], hy = P.y + P.eye * 0.9;
    const tt = clamp(((P.x - m.a[0]) * bx + (hy - m.a[1]) * by + (P.z - m.a[2]) * bz) / (bx * bx + by * by + bz * bz || 1), 0, 1);
    const cx = m.a[0] + bx * tt, cy = m.a[1] + by * tt, cz = m.a[2] + bz * tt;
    if (Math.hypot(cx - P.x, cy - hy, cz - P.z) < 3.2 && tt > 0.02) { lastWhiz = nowS(); sfxWhiz({ x: cx, y: cy, z: cz }); }
  }
}
function onSwing(m) {                                // another player's knife / pan swing
  if (m.id === myId) return;
  const r = remotes.get(m.id); if (r) { r.swing0 = nowS(); r.lastShot = nowS(); }
  if (r) sfxSwing(0.9, { x: r.x, y: r.y + 1.2, z: r.z });
  if (r && r.team !== myTeam) soundPing(r.id + 'm', r.x, r.z, 'step', 16);
}
function setDead(killer) {
  if (!P.alive) return;
  cooking = false; P.alive = false; P.prot = 0; P.hp = 0; P.respawnT = 4; deathCam = 0; lastKillerName = killer; mouseDown = false; ads = false;
  if (P.knocked) setKnocked(false); healing = reviving = revivedBy = null; specId = -1; specT = 2.5;
  el.resp.style.display = 'block';
}
/* Classic: knocked down (0 HP but a teammate is still standing) -> crawl, can't shoot, bleed out unless revived */
function setKnocked(on, by) {
  if (P.knocked === on) return;
  P.knocked = on;
  if (on) { cooking = false; ads = false; mouseDown = false; healing = null; reviving = null; proneOn = true; gun.reloading = 0; P.prot = 0; showMsg(`KNOCKED DOWN${by ? ' BY ' + by.toUpperCase() : ''}`, '#ff6a5a', 2500); }
  else { proneOn = false; revivedBy = null; }
  canvas.classList.toggle('knocked', on); $('knockHud').style.display = on ? 'block' : 'none';
}
function onRound(m) {                                // Classic: a round starts (or you joined in the middle of one)
  if (m.copt) cOpt = m.copt; roundNo = m.r; score[0] = m.sc[0]; score[1] = m.sc[1]; roundPost = !!m.post;
  if (!m.join) clearNades();
  setLoot(m.loot); healing = reviving = revivedBy = null; cooking = false;
  for (const r of remotes.values()) r.kn = false;
  setMode('classic');
  if (m.join) banner('YOU ARE IN', 'YOU PLAY FROM THE NEXT ROUND — WATCHING YOUR TEAM', '#9fc4ff', 3500);
  else banner(`ROUND ${m.r}`, `BLUE ${m.sc[0]}  —  ${m.sc[1]} RED  ·  FIRST TO 3${gunLoot() ? ' · FIND A WEAPON!' : ''}`, '#fff', 3500);
}
function onRoundEnd(m) {
  roundPost = true; score[0] = m.sc[0]; score[1] = m.sc[1]; cooking = false; healing = reviving = null;
  const win = m.w === myTeam, t = m.w < 0 ? 'ROUND DRAW' : win ? 'ROUND WON' : 'ROUND LOST';
  banner(t, `BLUE ${m.sc[0]}  —  ${m.sc[1]} RED${m.over ? '' : '  ·  NEXT ROUND IN ' + m.next + 's'}`, m.w < 0 ? '#fff' : win ? '#7bd34a' : '#ff5a4a', Math.max(2000, (m.next - 0.6) * 1000));
}

/* ---- remote interpolation ---- */
const _ex = { x: 0, y: 0, z: 0, h: 1.8, r: 0.4 };
function updateRemotes(dt) {
  stepRenderClock();
  const rt = renderTime();
  for (const r of remotes.values()) {
    const buf = r.buf; if (!buf.length) continue;
    const last = buf[buf.length - 1];
    let a, b, f = 0;
    if (rt <= buf[0].t) a = b = buf[0];
    else if (rt >= last.t) a = b = last;
    else { for (let i = buf.length - 1; i > 0; i--) if (buf[i - 1].t <= rt) { a = buf[i - 1]; b = buf[i]; f = (rt - a.t) / ((b.t - a.t) || 1); break; } }
    if (a.ep !== b.ep) { a = b; f = 0; }                       // respawn: don't slide across the map
    let tx = a.x + (b.x - a.x) * f, ty = a.y + (b.y - a.y) * f, tz = a.z + (b.z - a.z) * f;
    if (a === last && rt > last.t && last.alive && buf.length > 1) {          // no newer snapshot yet (the link stalled): keep them moving for a moment instead of freezing
      const p = buf[buf.length - 2], span = last.t - p.t;
      if (p.ep === last.ep && p.alive && span > 0.001 && span < 0.3) {
        let vx = (last.x - p.x) / span, vz = (last.z - p.z) / span; const sp = Math.hypot(vx, vz); if (sp > 9) { vx *= 9 / sp; vz *= 9 / sp; }
        const k = Math.min(rt - last.t, EXTRAP_MAX);
        _ex.x = tx + vx * k; _ex.z = tz + vz * k; _ex.y = ty; _ex.h = POSE_H[last.pose | 0]; resolve(_ex); tx = _ex.x; tz = _ex.z;   // not through walls
      }
    }
    /* smooth corrections: a jump in the target (a guess that was off, a burst after a stall) becomes an offset that fades in ~0.1 s, so they glide, not teleport */
    const cep = (f >= 0.5 ? b : a).ep;
    if (r.tx === undefined || r.oep !== cep) r.ox = r.oz = 0;
    else {
      const sx = tx - r.tx, sz = tz - r.tz, step = Math.hypot(sx, sz), maxStep = 11 * dt + 0.01;
      if (step > 4) r.ox = r.oz = 0;                           // really far: just put them there
      else if (step > maxStep) { const k = 1 - maxStep / step; r.ox -= sx * k; r.oz -= sz * k; }
      const d = Math.exp(-dt / 0.1); r.ox *= d; r.oz *= d;
      const ol = Math.hypot(r.ox, r.oz); if (ol > 1.5) { r.ox *= 1.5 / ol; r.oz *= 1.5 / ol; }
    }
    r.oep = cep; r.tx = tx; r.tz = tz;
    r.x = tx + r.ox; r.y = ty; r.z = tz + r.oz;
    r.yaw = a.yaw + angDiff(a.yaw, b.yaw) * f; r.lean = (a.lean || 0) + ((b.lean || 0) - (a.lean || 0)) * f; r.pitch = (a.pitch || 0) + ((b.pitch || 0) - (a.pitch || 0)) * f;
    if (r.pvx === undefined || a.ep !== b.ep || Math.hypot(r.x - r.px, r.z - r.pz) > 2) { r.mvx = r.mvz = r.mvy = 0; }                       // first frame / respawn: no velocity
    else if (dt > 0) { const k = Math.min(1, dt * 9); r.mvx += ((r.x - r.px) / dt - r.mvx) * k; r.mvz += ((r.z - r.pz) / dt - r.mvz) * k; r.mvy += ((r.y - r.py) / dt - r.mvy) * k; }
    r.pvx = 1; r.px = r.x; r.py = r.y; r.pz = r.z;
    const c = f >= 0.5 ? b : a; r.alive = c.alive; r.crouch = c.crouch; r.prone = c.pose === 2; r.speed = b.speed; r.h = POSE_H[c.pose | 0]; r.kn = r.alive && !!(c.fl & 1); r.rvd = r.kn && !!(c.fl & 2); r.hp = c.hp;
    const m = r.mesh, ch = m.userData.char;
    { const ally = r.team === myTeam, show = (ally || lobby.marks !== false) && (ally || !FX.smokeBlocks(camera.position.x, camera.position.y, camera.position.z, r.x, r.y + 1.3, r.z)) && !(ally && r.kn);   // no enemy name tag through smoke; a knocked teammate gets the ✚ marker instead
      for (const o of ch.marks) o.visible = show;
      if (r.knMark !== r.kn && ch.marks[0]) { r.knMark = r.kn; ch.marks[0].material.color.setHex(r.kn ? 0xff9a2a : r.team === 0 ? 0x3d8bff : 0xff3a2a); } }   // knocked teammate: orange diamond
    ch.setKnocked(r.kn);
    if (!r.alive) {
      if (ch.hit && r.hitOn) { ch.hit(0); r.hitOn = false; }
      if (!r.deadFx) { r.deadFx = true; r.rlLeft = 0; FX.blood(r.x, r.y + 1.2, r.z, false); }
      if (ch.rich) {                                           // death animation: falls backwards, so turn the body to face the shooter and it drops away from them
        ch.setPose(r.prone ? 2 : r.crouch ? 1 : 0); ch.update(dt, 0, false);
        m.rotation.set(0, r.fall ? Math.atan2(r.fall[0], r.fall[1]) : r.yaw, 0); m.position.set(r.x, r.y, r.z); ch.flash.visible = false; m.visible = true; continue;
      }
      r.deadT += dt; const p = Math.min(r.deadT / 0.6, 1), e = 1 - Math.pow(1 - p, 2.4), A = (e + Math.sin(p * Math.PI) * 0.07 * (1 - p)) * Math.PI / 2 * 0.98;
      let df = -1, dr = 0; if (r.fall) { const sy = Math.sin(r.yaw), cy = Math.cos(r.yaw); df = -r.fall[0] * sy - r.fall[1] * cy; dr = r.fall[0] * cy - r.fall[1] * sy; }   // fall away from the shooter
      m.rotation.set(-df * A, r.yaw + (r.twist || 0) * e, -dr * A); m.position.set(r.x, r.y + e * 0.12, r.z); ch.flash.visible = false;
    } else {
      r.deadT = 0; r.deadFx = false; if (ch.hit) { const hf = r.hitT > 0 ? (r.hitT -= dt, Math.max(0, r.hitT) / 0.12) : 0; if (hf > 0 || r.hitOn) { ch.hit(hf); r.hitOn = hf > 0; } }
      ch.setPose(r.prone ? 2 : r.crouch ? 1 : 0);
      { const sy = Math.sin(r.yaw), cy = Math.cos(r.yaw); ch.update(dt, r.speed, true, -r.mvx * sy - r.mvz * cy, r.mvx * cy - r.mvz * sy, r.mvy > 3.2 || r.mvy < -4.5, r.rlLeft > 0 ? r.rlTot : 0); }
      if (r.rlLeft > 0) r.rlLeft -= dt;
      ch.setWeapon((WEAPONS[c.wi | 0] || WEAPONS[0]).id);
      if (r.speed > 1.5 && !r.crouch) { r.stepT = (r.stepT || 0) - dt * (r.speed / 5); if (r.stepT <= 0) { r.stepT = 0.42; sfxStep((r.speed > 6 ? 2.6 : 1.7) * (r.team === myTeam ? 0.3 : 1), { x: r.x, y: r.y + 0.1, z: r.z }, r.speed > 6); if (r.team !== myTeam) soundPing(r.id + 's', r.x, r.z, 'step', r.speed > 6 ? 34 : 24); } }   // other players' footsteps, in 3D
      m.rotation.set(0, r.yaw, -r.lean * LEAN_TILT); m.position.set(r.x + Math.cos(r.yaw) * r.lean * LEAN_BODY, r.y, r.z - Math.sin(r.yaw) * r.lean * LEAN_BODY); { const sw = r.swing0 ? (nowS() - r.swing0) / 0.45 : 1; 
        const o = { x: m.position.x, y: r.y + (r.prone ? 0.3 : r.crouch ? 0.95 : 1.35), z: m.position.z }, room = rayWorld(o, { x: -Math.sin(r.yaw), y: 0, z: -Math.cos(r.yaw) }, 2) - 0.08;
        ch.aim(r.pitch || 0, sw > 0 && sw < 1 ? sw : 0, true, room); }
      if (r.flashT > 0) { r.flashT -= dt; ch.flash.visible = r.flashT > 0; ch.flash.rotation.z = Math.random() * TAU; } else ch.flash.visible = false;
    }
    m.visible = true;
  }
}

/* ================= GRENADES ================= */
FX.onTink = sfxTink;
const nadeMeshes = new Map(), booms = [];
const nGeo = new THREE.SphereGeometry(0.11, 10, 8), nCap = new THREE.CylinderGeometry(0.04, 0.04, 0.07, 8), nMat = new THREE.MeshLambertMaterial({ color: lin(0x3b4a2c) }), nMat2 = new THREE.MeshLambertMaterial({ color: lin(0x777a80) });
const sGeo = new THREE.CylinderGeometry(0.06, 0.06, 0.19, 12), sMat = new THREE.MeshLambertMaterial({ color: lin(0x8d9296) }), sBand = new THREE.MeshLambertMaterial({ color: lin(0x3f8f4a) });
function smokeCan() {                                  // smoke grenade: grey canister with a green band
  const m = new THREE.Group(); m.add(new THREE.Mesh(sGeo, sMat));
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.062, 0.04, 12), sBand); band.position.y = 0.05; m.add(band);
  const cap = new THREE.Mesh(nCap, nMat2); cap.position.y = 0.12; m.add(cap); return m;
}
const mGlass = new THREE.MeshLambertMaterial({ color: lin(0x3c6b3a), transparent: true, opacity: 0.88 }), mRag = new THREE.MeshLambertMaterial({ color: lin(0xd9cfb0) }), mFlame = new THREE.MeshBasicMaterial({ color: 0xff6a10, fog: false });
function moloBottle() {                                // molotov: green glass bottle with a burning rag in the neck
  const m = new THREE.Group(), body = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.055, 0.16, 12), mGlass), neck = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.04, 0.08, 10), mGlass);
  neck.position.y = 0.12; m.add(body, neck);
  const rag = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.07, 8), mRag); rag.position.y = 0.185; m.add(rag);
  const fl = new THREE.Mesh(new THREE.ConeGeometry(0.032, 0.13, 8), mFlame); fl.position.y = 0.28; m.add(fl); m.userData.flame = fl; return m;
}
const boomLight = new THREE.PointLight(0xff9040, 0, 28); boomLight.position.set(0, -50, 0); scene.add(boomLight);
const fireGeo = new THREE.SphereGeometry(1, 14, 10);
function syncNades(list) {
  const seen = new Set();
  for (const [id, x, y, z, k] of list) {
    seen.add(id);
    let n = nadeMeshes.get(id);
    if (!n) { let m; if (k === 1) m = smokeCan(); else if (k === 2) m = moloBottle(); else { m = new THREE.Group(); m.add(new THREE.Mesh(nGeo, nMat)); const cap = new THREE.Mesh(nCap, nMat2); cap.position.y = 0.12; m.add(cap); } m.traverse(o => { if (o.isMesh) o.castShadow = true; }); m.position.set(x, y, z); scene.add(m); n = { m, x, y, z }; nadeMeshes.set(id, n); }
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
function clearNades() { for (const n of nadeMeshes.values()) scene.remove(n.m); nadeMeshes.clear(); for (const b of booms) scene.remove(b.m); booms.length = 0; FX.clear(); clearMarks(); }
function onBoom(m) {
  boomLight.position.set(m.x, m.y + 1.5, m.z); boomLight.intensity = 90;
  FX.boom(m.x, m.y, m.z);
  const dd = Math.hypot(m.x - P.x, m.z - P.z);
  sfxBoom(1.8, { x: m.x, y: m.y + 0.5, z: m.z });
  if (dd > 10) soundPing('b' + (++boomN), m.x, m.z, 'boom', 70);
  if (dd < 24) camShake = Math.max(camShake, 0.035 * (1 - dd / 24));
}
/* ---- PUBG-style grenade ----
   HOLD G: pin pulled, a NADE_TOTAL-second fuse starts (timer next to the crosshair + a dotted arc showing where it will blow up) and your weapon is swapped for the grenade.
   RELEASE G = put it back and your weapon returns. Click = throw (weapon returns too); it explodes when the fuse that is left runs out (mid-air if short). Held to 0 = it goes off in your hand. */
const _nd = new THREE.Vector3();
function nadeLaunch() {                               // start position + velocity, exactly like the server's throwNade
  camera.updateMatrixWorld(true); _nd.set(0, 0, -1).applyQuaternion(camera.quaternion);
  const dx = _nd.x, dy = _nd.y, dz = _nd.z, ox = P.x, oy = P.y + (P.prone ? 0.5 : P.crouch ? 1.12 : 1.65), oz = P.z;
  let sx = ox + dx * 0.55, sy = oy - 0.1 + dy * 0.55, sz = oz + dz * 0.55;
  if (!hasLOS(ox, oy, oz, sx, sy, sz)) { sx = ox; sy = oy; sz = oz; }
  return { d: [dx, dy, dz], g: { x: sx, y: sy, z: sz, vx: dx * NADE_SPEED + P.vx * 0.5, vy: dy * NADE_SPEED + 2.5, vz: dz * NADE_SPEED + P.vz * 0.5 } };
}
let cookKind = 'frag';                               // 'frag' (G, PUBG cooking) | 'smoke' (T: no fuse while you hold it, it pops SMOKE_FUSE s after the throw) | 'molo' (B: bursts into flames where it lands)
const NADE_UI = { frag: ['💣', 'nade', 'GRENADE', 'NO GRENADES'], smoke: ['💨', 'smoke', 'SMOKE', 'NO SMOKE GRENADES'], molo: ['🔥', 'molo', 'MOLOTOV', 'NO MOLOTOVS'] };
const nadeCount = k => k === 'smoke' ? gun.smokes : k === 'molo' ? gun.molos : gun.nades;
function startCook(kind = 'frag') {                  // G / T / B pressed (and held): the grenade replaces your weapon in your hand
  if (!P.alive || P.knocked || state !== 'playing' || cooking || healing || reviving) return;
  if (nadeCount(kind) <= 0) { if (kind !== 'frag' || mode === 'classic') showMsg(NADE_UI[kind][3], '#ddd', 800); return; }
  if (nadeCD > 0) return;
  cooking = true; cookKind = kind; cook0 = nowS(); cookTick = -1; ads = false; if (kind === 'frag') net({ type: 'nade_start' }); sfxPin();
  $('cookHint').textContent = `${NADE_UI[kind][0]} HOLD [${Binds.key(NADE_UI[kind][1])}] · [CLICK] THROW · RELEASE = PUT BACK`;
}
function cancelCook(notify) {
  if (!cooking) return; cooking = false;
  if (notify) { if (cookKind === 'frag') net({ type: 'nade_cancel' }); nadeCD = 0.4; showMsg(NADE_UI[cookKind][2] + ' PUT BACK', '#ddd', 900); }
}
function throwNadeLocal() {
  if (!cooking || !P.alive || state !== 'playing') return;
  if (cookKind === 'frag' && nowS() - cook0 >= NADE_TOTAL) { cooking = false; return; }
  const L = nadeLaunch();
  net({ type: 'nade', d: L.d.map(v => +v.toFixed(4)), k: cookKind === 'frag' ? undefined : cookKind });
  cooking = false; if (cookKind === 'smoke') gun.smokes--; else if (cookKind === 'molo') gun.molos--; else gun.nades--; nadeCD = 0.8; sfxThrow(); vmKick = 1; ads = false;
}
const dotTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 32; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.beginPath(); g.arc(16, 16, 14, 0, TAU); g.fill(); return new THREE.CanvasTexture(c); })();
const NP = 160, trajPos = new Float32Array(NP * 3), trajGeo = new THREE.BufferGeometry(), endPos = new Float32Array(3), endGeo = new THREE.BufferGeometry();
trajGeo.setAttribute('position', new THREE.BufferAttribute(trajPos, 3)); trajGeo.setDrawRange(0, 0); endGeo.setAttribute('position', new THREE.BufferAttribute(endPos, 3));
const trajPts = new THREE.Points(trajGeo, new THREE.PointsMaterial({ color: 0xffd070, size: 5, sizeAttenuation: false, map: dotTex, alphaTest: 0.4, transparent: true, fog: false }));
const endPts = new THREE.Points(endGeo, new THREE.PointsMaterial({ color: 0xff4a28, size: 17, sizeAttenuation: false, map: dotTex, alphaTest: 0.4, transparent: true, fog: false }));
for (const o of [trajPts, endPts]) { o.frustumCulled = false; o.visible = false; o.renderOrder = 8; scene.add(o); }
const vmNade = new THREE.Group();                      // grenade in your hand while the pin is pulled
vmNade.add(new THREE.Mesh(nGeo, nMat)); { const cap = new THREE.Mesh(nCap, nMat2); cap.position.y = 0.12; vmNade.add(cap); }
vmNade.scale.setScalar(1.1); vmNade.visible = false; camera.add(vmNade); vmNade.traverse(o => { o.renderOrder = 6; });
const vmSmoke = smokeCan(); vmSmoke.scale.setScalar(1.1); vmSmoke.visible = false; camera.add(vmSmoke); vmSmoke.traverse(o => { o.renderOrder = 6; });
const vmMolo = moloBottle(); vmMolo.scale.setScalar(0.62); vmMolo.visible = false; camera.add(vmMolo); vmMolo.traverse(o => { o.renderOrder = 6; });
function updateCook(dt) {
  if (cooking && (!P.alive || P.knocked || state !== 'playing')) cooking = false;
  const smk = cookKind !== 'frag', molo = cookKind === 'molo', rem = molo ? MOLO_FUSE : smk ? SMOKE_FUSE : NADE_TOTAL - (nowS() - cook0);
  if (cooking && rem <= 0) cooking = false;           // it went off in your hand (the server decides)
  cookF += ((cooking ? 1 : 0) - cookF) * Math.min(1, dt * 10);
  const box = $('cook');
  if (!cooking) { box.style.display = 'none'; trajPts.visible = endPts.visible = false; vmNade.visible = vmSmoke.visible = vmMolo.visible = false; return; }
  box.style.display = 'block';
  const urgent = !smk && rem < 1.5, sec = Math.ceil(rem);
  $('cookT').textContent = smk ? NADE_UI[cookKind][2] : rem.toFixed(1); $('cookBar').style.width = (smk ? 100 : rem / NADE_TOTAL * 100) + '%';
  box.classList.toggle('urgent', urgent);
  if (!smk && sec !== cookTick) { cookTick = sec; if (sec < NADE_TOTAL) sfxTick(urgent); }
  // dotted arc: simulate the throw with the physics the server uses, for as long as the fuse that is left
  const L = nadeLaunch(), g = L.g; let t = 0, n = 0;
  trajPos[0] = g.x; trajPos[1] = g.y; trajPos[2] = g.z; n = 1;
  while (t < rem - 1e-4 && n < NP && !(molo && g.land)) { const h = Math.min(0.0333, rem - t); S.grenadeStep(g, h); t += h; trajPos[n * 3] = g.x; trajPos[n * 3 + 1] = g.y; trajPos[n * 3 + 2] = g.z; n++; }
  trajGeo.setDrawRange(0, n); trajGeo.attributes.position.needsUpdate = true;
  endPos[0] = g.x; endPos[1] = Math.max(0.15, g.y); endPos[2] = g.z; endGeo.attributes.position.needsUpdate = true;
  trajPts.visible = endPts.visible = true;
  const hand = molo ? vmMolo : smk ? vmSmoke : vmNade; for (const o of [vmNade, vmSmoke, vmMolo]) if (o !== hand) o.visible = false;
  if (molo) { const f = vmMolo.userData.flame; f.scale.set(1 + Math.sin(nowS() * 31) * 0.15, 1 + Math.sin(nowS() * 23) * 0.3, 1); }
  hand.visible = cookF > 0.15 && !tpView;
  hand.position.set(0.17 + (urgent ? rand(-0.004, 0.004) : 0), -0.17 - (1 - cookF) * 0.3, -0.5); hand.rotation.set(molo ? 0.55 : 0.3, 0, Math.sin(nowS() * 3) * 0.12);
}

/* ================= PLAYER ================= */
function curSpread(cross) {
  let s = cur.spread + Math.min(Math.hypot(P.vx, P.vz) / 8, 1) * cur.move + bloom;
  if (!P.onGround) s += 0.035; if (P.crouch) s *= 0.65; if (P.prone) s *= 0.7; if (adsT > 0.5) s *= cur.adsMul || 0.45;
  if (cross && cur.cone) s += cur.cone;                // shotgun: crosshair shows the pellet cone
  return s;
}
const zoomSens = () => 1 - adsT * (cur.scope ? 0.85 : 0.45);
const _d = new THREE.Vector3(), _o = new THREE.Vector3(), _u = new THREE.Vector3(), _w = new THREE.Vector3(), _p = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
function playerFire() {
  const melee = !!cur.melee;
  if (!melee) { gun.ammo--; P.shots++; if (gunLoot()) inv.mg[curId] = gun.ammo; }
  gun.cd = cur.rate; firedHeld = true;
  const sp = melee ? 0 : curSpread(), a = Math.random() * TAU, rr = Math.sqrt(Math.random()) * Math.tan(sp);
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
  const rt = +renderTime().toFixed(3), dir = [+_d.x.toFixed(5), +_d.y.toFixed(5), +_d.z.toFixed(5)];
  if (melee) { swingT = swingDur = cur.rate * 0.9; sfxSwing(0.5, 0); net({ type: 'fire', d: dir, rt }); return; }
  const n = cur.pellets || 1;
  _u.crossVectors(_d, UP); if (_u.lengthSq() < 1e-4) _u.set(1, 0, 0); _u.normalize(); _w.crossVectors(_d, _u);      // basis for the shotgun cone
  muzzle.getWorldPosition(_a); if (tpView && selfChar) selfChar.flash.getWorldPosition(_a);                          // third person: from the soldier's gun muzzle
  for (let i = 0; i < n; i++) {
    _p.copy(_d);
    if (n > 1) { const ang = Math.random() * TAU, r2 = Math.sqrt(Math.random()) * cur.cone; _p.addScaledVector(_u, Math.cos(ang) * r2).addScaledVector(_w, Math.sin(ang) * r2).normalize(); }
    const res = worldShot(list, { team: myTeam }, _o, _p, 300);
    const hx = _o.x + _p.x * res.t, hy = _o.y + _p.y * res.t, hz = _o.z + _p.z * res.t;
    tracer(_a.x, _a.y, _a.z, hx, hy, hz);
    if (res.ent) { res.ent.hitT = 0.12; FX.blood(hx, hy, hz, res.head, _p.x, _p.y, _p.z); } else if (res.t < 299) FX.impact(hx, hy, hz, n > 1);
  }
  net({ type: 'fire', d: dir, rt });
  ejectCasing();
  sfxShot(0.9, 0, WIDX[curId]);
  bloom = Math.min(bloom + cur.bloom, cur.bloomMax);
  const k = adsT > 0.5 ? 0.7 : 1;
  P.pitch += cur.kick * k + rand(0, cur.kick * 0.45) * k; P.yaw += rand(-cur.kickX, cur.kickX) * k;
  const heavy = cur.kick > 0.02;
  vmKick = Math.min(vmKick + (heavy ? 2 : 1), heavy ? 2.6 : 1.6); camShake = heavy ? 0.012 : 0.004; flashT = 0.045;
  if (gun.ammo <= 0) startReload();
}
const _cp = new THREE.Vector3(), _cv = new THREE.Vector3(), _cr = new THREE.Vector3(), _cu = new THREE.Vector3();
function ejectCasing() {
  if (cur.melee) return;
  camera.updateMatrixWorld(true);
  if (tpView && selfChar) { selfChar.flash.getWorldPosition(_cp); _cp.addScaledVector(_d, -0.4); } else _cp.set(0.12, -0.08, -0.36).applyMatrix4(camera.matrixWorld);
  _cr.set(1, 0, 0).applyQuaternion(camera.quaternion); _cu.set(0, 1, 0).applyQuaternion(camera.quaternion);
  _cv.copy(_cr).multiplyScalar(rand(1.7, 3)).addScaledVector(_cu, rand(1.4, 2.6)).addScaledVector(_d, rand(-0.5, 0.6));
  FX.casing(_cp, _cv, cur.id === 'shotgun' ? 1 : cur.id === 'sniper' ? 2 : 0);
}
let noAmmoT = 0;
function startReload() {
  if (cooking || cur.melee || gun.reloading > 0 || gun.ammo >= gun.mag || !P.alive || P.knocked || reviving) return;
  if (gunLoot() && (inv.am[cur.ammo] | 0) <= 0) { if (nowS() - noAmmoT > 1.2) { noAmmoT = nowS(); showMsg(`NO ${AMMO[cur.ammo].name} — FIND SOME ON THE GROUND`, '#ff9a6a', 1400); } return; }   // Classic: reloading needs ammo you picked up
  if (healing) cancelHeal();
  gun.reloading = gun.reloadT; sfxReload(gun.reloadT); ads = false; net({ type: 'reload', t: +gun.reloadT.toFixed(2) });
}
function finishReloadLocal() {                         // the magazine is full again (Classic: out of the rounds you carry, the server does the same)
  if (gunLoot()) { const take = Math.min(gun.mag - gun.ammo, inv.am[cur.ammo] | 0); gun.ammo += take; inv.am[cur.ammo] = (inv.am[cur.ammo] | 0) - take; inv.mg[curId] = gun.ammo; }
  else gun.ammo = gun.mag;
  gun.reloading = 0;
}
/* ---- Classic: medkit / bandage, revive, pick up ---- */
function useHeal(k) {
  if (mode !== 'classic' || state !== 'playing' || !P.alive || P.knocked || healing || reviving) return;
  if ((inv[k] | 0) <= 0) { showMsg(k === 'med' ? 'NO MEDKITS' : 'NO BANDAGES', '#ddd', 900); return; }
  if (P.hp >= (k === 'band' ? 75 : 100) - 0.5) { showMsg(k === 'band' && P.hp < 100 ? 'BANDAGES ONLY HEAL UP TO 75' : 'HEALTH IS FULL', '#ddd', 1100); return; }
  if (cooking) cancelCook(true);
  gun.reloading = 0; ads = false; mouseDown = false;
  healing = { t0: nowS(), d: ITEMS[k].t, label: k === 'med' ? 'USING MEDKIT' : 'USING BANDAGE' }; net({ type: 'heal', k });
}
function cancelHeal() { if (!healing) return; healing = null; net({ type: 'heal_cancel' }); }
let useTgt = null, pickWait = 0;
const _ud = new THREE.Vector3();
function findUse() {                                   // what [F] would do right now: revive a knocked teammate next to you, else pick up the item you look at
  useTgt = null;
  if (mode !== 'classic' || state !== 'playing' || !P.alive || P.knocked || reviving) return;
  for (const r of remotes.values()) if (r.alive && r.kn && !r.rvd && r.team === myTeam && Math.hypot(r.x - P.x, r.z - P.z) < 2.1 && Math.abs(r.y - P.y) < 1.4) { useTgt = { rev: r.id }; return; }
  camera.getWorldDirection(_ud); let best = null, bs = -1e9;
  for (const it of loot.values()) {
    const d = Math.hypot(it.x - P.x, it.z - P.z); if (d > 2.3 || Math.abs(it.y - P.y) > 1.6 || it.wait > nowS()) continue;
    const ex = it.x - camera.position.x, ey = it.y + 0.1 - camera.position.y, ez = it.z - camera.position.z, l = Math.hypot(ex, ey, ez) || 1;
    const s = (ex * _ud.x + ey * _ud.y + ez * _ud.z) / l - d * 0.3; if (s > bs) { bs = s; best = it; }
  }
  if (best) useTgt = { it: best };
}
function doUse(on) {
  if (!on) { if (reviving || reviveAsk) { net({ type: 'revive_stop' }); reviving = null; } reviveAsk = false; return; }
  if (!useTgt) return;
  if (useTgt.rev != null) { if (healing) cancelHeal(); if (cooking) cancelCook(true); gun.reloading = 0; reviveAsk = true; net({ type: 'revive_start', id: useTgt.rev }); return; }
  const it = useTgt.it; it.wait = nowS() + 0.6; net({ type: 'pick', id: it.id });
}
let reviveAsk = false;

function updatePlayer(dt, ctl) {
  if (!P.alive) {
    proneOn = false; P.prone = false; P.lean = 0; deathCam = Math.min(deathCam + dt * 2, 1); P.respawnT = Math.max(0, P.respawnT - dt);
    if (mode === 'classic') { const sp = remotes.get(specId); el.resp.innerHTML = (roundPost ? 'ROUND OVER' : 'ELIMINATED') + `<small>${lastKillerName ? 'by ' + esc(lastKillerName) + ' · ' : ''}${sp && sp.alive ? 'watching ' + esc((info.get(specId) || {}).name || '') + ' · click = next teammate' : 'you play again next round'}</small>`; }
    else el.resp.innerHTML = `Respawning in ${Math.max(1, Math.ceil(P.respawnT))}<small>${lastKillerName ? 'Eliminated by ' + esc(lastKillerName) : ''}</small>`;
    return;
  }
  const K = ctl ? keys : {};
  const kc = Binds.map;
  let fwd = (K[kc.fwd] ? 1 : 0) - (K[kc.back] ? 1 : 0), str = (K[kc.right] ? 1 : 0) - (K[kc.left] ? 1 : 0);
  if (IS_TOUCH && ctl) { fwd = touch.moveY; str = touch.moveX; }
  if (reviving && Math.hypot(fwd, str) > 0.12) { doUse(false); showMsg('REVIVE STOPPED', '#ddd', 800); }      // walking away stops the revive
  if (reviving) fwd = str = 0;
  if (P.knocked) { proneOn = true; ads = false; }                    // knocked: on the ground until someone revives you
  /* prone (the prone key toggles; crouch / Ctrl / jump stand you up again - Space doesn't jump on that press) */
  let stoodUp = false; const jumpHeld = !!(K[kc.jump] || (IS_TOUCH && ctl && touch.jump)); if (!jumpHeld) jumpBlock = false;
  if (proneOn && !P.knocked && (K[kc.jump] || K[kc.crouch] || K.ControlLeft || (IS_TOUCH && ctl && (touch.jump || touch.crouch)))) { proneOn = false; stoodUp = true; if (jumpHeld) jumpBlock = true; if (IS_TOUCH) { $('tbProne').classList.remove('on'); $('tbCrouch').classList.remove('on'); touch.crouch = false; } }
  P.prone = proneOn; P.crouch = proneOn || !!(K[kc.crouch] || K.ControlLeft || (IS_TOUCH && ctl && touch.crouch));
  const moving = Math.hypot(fwd, str) > 0.12;
  let wantLean = P.knocked ? 0 : ((K[kc.leanR] ? 1 : 0) - (K[kc.leanL] ? 1 : 0)) + (IS_TOUCH && ctl ? (touch.leanR ? 1 : 0) - (touch.leanL ? 1 : 0) : 0);
  wantLean = P.prone ? 0 : clamp(wantLean, -1, 1);                  // no leaning while lying down
  if (wantLean) {                                                    // can't lean into a wall
    const ey = P.y + P.eye, rx = Math.cos(P.yaw) * wantLean, rz = -Math.sin(P.yaw) * wantLean;
    if (!hasLOS(P.x, ey, P.z, P.x + rx * (LEAN_EYE + 0.15), ey, P.z + rz * (LEAN_EYE + 0.15))) wantLean = 0;
  }
  P.lean += (wantLean - P.lean) * Math.min(1, dt * 12);
  const wantSprint = (K[kc.sprint] || (IS_TOUCH && touch.moveY > 0.85 && Math.abs(touch.moveX) < 0.55)) && fwd > 0 && !P.crouch && !(mouseDown && (cur.melee || gun.ammo > 0)) && gun.reloading <= 0 && !healing;
  sprintT += ((wantSprint && moving ? 1 : 0) - sprintT) * Math.min(1, dt * 10);
  const sprinting = sprintT > 0.5;
  let speed = sprinting ? 8.2 : 5.3; if (P.crouch) speed = 2.6; if (P.prone) speed = 1.1; if (ads) speed *= 0.6; if (gun.reloading > 0) speed *= 0.85; speed *= cur.speed;
  if (healing) speed = Math.min(speed, 1.6); if (P.knocked) speed = 0.95;                          // healing: a slow walk · knocked: a crawl
  let wx = 0, wz = 0;
  if (moving) { const l = Math.hypot(fwd, str), mg = Math.min(1, l), f = fwd / l * mg, s = str / l * mg; wx = -Math.sin(P.yaw) * f + Math.cos(P.yaw) * s; wz = -Math.cos(P.yaw) * f + -Math.sin(P.yaw) * s; }
  const acc = P.onGround ? (moving ? 14 : 10) : 2.5;
  P.vx += (wx * speed - P.vx) * Math.min(1, acc * dt); P.vz += (wz * speed - P.vz) * Math.min(1, acc * dt);
  if ((K[kc.jump] || (ctl && touch.jump)) && P.onGround && !stoodUp && !jumpBlock && !P.knocked) {
    const wv = findWindow(moving ? wx : 0, moving ? wz : 0);                  // a window right in front of you: jump = climb out of it (or in)
    const mt = wv ? null : findMantle(moving ? wx : 0, moving ? wz : 0);      // an obstacle right in front: jump = climb / vault it, not hop on the spot
    if (wv) { vault = wv; sfxStep(0.3); P.vx = P.vz = 0; }
    else if (mt) { P.vy = mt.vy; mantleT = 0.7; mantleX = mt.dx; mantleZ = mt.dz; sfxStep(0.35); } else P.vy = 7.3;
    P.onGround = false;
  }
  if (mantleT > 0) { mantleT -= dt; if (P.onGround) { mantleT = 0; P.vx *= 0.25; P.vz *= 0.25; } else { P.vx = mantleX * 3.2; P.vz = mantleZ * 3.2; } }      // while climbing you are pushed over the edge
  if (vault && (P.knocked || !P.alive)) vault = null;
  if (vault) P.crouch = true;                                                // you go through a window crouched
  P.h = POSE_H[P.prone ? 2 : P.crouch ? 1 : 0];
  const eyeT = P.knocked ? 0.6 : P.prone ? 0.5 : P.crouch ? 1.12 : 1.65; P.eye += (eyeT - P.eye) * Math.min(1, dt * 12);   // knocked: on hands and knees, head a bit higher than lying flat
  if (vault) vaultStep(dt);
  else {
    P.x += P.vx * dt; P.z += P.vz * dt; resolve(P);
    P.x = clamp(P.x, -S.HALF + 0.4, S.HALF - 0.4); P.z = clamp(P.z, -S.HALF + 0.4, S.HALF - 0.4);
    P.vy -= 21 * dt; P.y += P.vy * dt;
    if (P.vy > 0) { const ce = S.ceilingAt(P); if (P.y + P.h > ce - 0.01) { P.y = ce - P.h - 0.01; P.vy = 0; } }          // head against a ceiling: the jump stops there
    const g = groundAt(P);
    if (P.y <= g + (P.onGround && P.vy <= 0 ? 0.36 : 0)) { if (!P.onGround && P.vy < -6) { camShake = 0.012; sfxStep(0.4); } P.y = g; P.vy = 0; P.onGround = true; } else P.onGround = false;
  }
  const sp = Math.hypot(P.vx, P.vz);
  if (P.onGround && sp > 1.5 && !P.crouch) { stepT -= dt * (sp / 5); if (stepT <= 0) { stepT = 0.42; sfxStep(sprinting ? 0.28 : 0.15, 0, sprinting); } }
  walkT += dt * sp * (P.onGround ? 1.9 : 0);
  adsT += ((ads && gun.reloading <= 0 && !sprinting ? 1 : 0) - adsT) * Math.min(1, dt * 12);
  gun.cd -= dt; swapT -= dt; nadeCD -= dt; if (!mouseDown) firedHeld = false; bloom = Math.max(0, bloom - dt * 0.05);
  if (gun.reloading > 0) { gun.reloading -= dt; if (gun.reloading <= 0) finishReloadLocal(); }
  if (healing && mouseDown) { cancelHeal(); showMsg('HEALING STOPPED', '#ddd', 700); firedHeld = true; }       // shooting stops the medkit
  if (ctl && mouseDown && gun.cd <= 0 && swapT <= 0 && gun.reloading <= 0 && !sprinting && !cooking && !P.knocked && !healing && !reviving && !(firedHeld && !cur.auto && !cur.melee)) { if (cur.melee || gun.ammo > 0) playerFire(); else { startReload(); if (gun.cd <= 0) { sfxEmpty(); gun.cd = 0.3; firedHeld = true; } } }
}
let specT = 0, healF = 0;
/* Mantle: pressing jump with a ledge in front of you (a crate, a low wall, a window sill, a stair side, a 1 m watchtower step ...) boosts the jump just high enough to get over it and pushes you
   forward, so you climb onto it (or vault it, if it is thin). Ledges must be between a step and ~2 m above your feet, with room for your head on top. Railings are not climbable. */
let mantleT = 0, mantleX = 0, mantleZ = 0;
const MANTLE_MAX = 2.0, MANTLE_REACH = 0.3;
function findMantle(mx, mz) {
  const ml = Math.hypot(mx, mz), look = [-Math.sin(P.yaw), -Math.cos(P.yaw)];
  const dirs = ml > 0.1 ? [[mx / ml, mz / ml], look] : [look];
  const boxes = S.boxes, minDy = S.STEP + 0.06;
  for (const [dx, dz] of dirs) {
    const px = P.x + dx * (P.r + MANTLE_REACH), pz = P.z + dz * (P.r + MANTLE_REACH), qx = px + dx * 0.25, qz = pz + dz * 0.25;
    let best = null;
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i], dy = b.top - P.y;
      if (b.rail || dy < minDy || dy > MANTLE_MAX || b.minY > P.y + 0.6 || (best && b.top <= best.top)) continue;
      if (px < b.minX - 0.03 || px > b.maxX + 0.03 || pz < b.minZ - 0.03 || pz > b.maxZ + 0.03) continue;
      let free = true;                                                        // head room on top of it
      for (let j = 0; j < boxes.length && free; j++) {
        const c = boxes[j];
        if (c === b || c.top <= b.top + 0.1 || c.minY >= b.top + 1.5) continue;
        if (qx > c.minX - 0.3 && qx < c.maxX + 0.3 && qz > c.minZ - 0.3 && qz < c.maxZ + 0.3) free = false;
      }
      if (free) best = b;
    }
    if (best) return { dx, dz, vy: Math.max(7.3, Math.sqrt(2 * 21 * (best.top - P.y + 0.25))) };
  }
  return null;
}
/* Windows (the log houses): jump while facing a window, close to it, on the same floor = you climb crouched over the sill and out (or in from outside); out of an upper window you drop to the ground.
   A scripted move (no collision for 0.7 s): to the middle of the opening, then 1 m past the wall, then physics takes over again. */
let vault = null;
function findWindow(mx, mz) {
  const ml = Math.hypot(mx, mz), look = [-Math.sin(P.yaw), -Math.cos(P.yaw)], dirs = ml > 0.1 ? [[mx / ml, mz / ml], look] : [look];
  let best = null, bd = 1e9;
  for (const b of S.buildings) {
    if (b.kind !== 'tall' || Math.abs(P.x - b.cx) > b.w / 2 + 3 || Math.abs(P.z - b.cz) > b.d / 2 + 3) continue;
    for (const o of b.ops) {
      if (o.y0 < 0.5) continue;                                              // doors are open anyway
      const base = o.y0 - 0.95; if (Math.abs(P.y - base) > 0.5) continue;
      const nx = o.alongX ? 0 : 1, nz = o.alongX ? 1 : 0, d = (P.x - o.x) * nx + (P.z - o.z) * nz, side = d >= 0 ? 1 : -1, lat = o.alongX ? P.x - o.x : P.z - o.z;
      if (Math.abs(d) > b.t / 2 + P.r + 0.8 || Math.abs(lat) > o.w / 2 + 0.15) continue;
      const wx = -side * nx, wz = -side * nz;
      if (!dirs.some(([dx, dz]) => dx * wx + dz * wz > 0.6)) continue;
      if (Math.abs(d) < bd) { bd = Math.abs(d); best = { t: 0, dur: 0.7, x0: P.x, y0: P.y, z0: P.z, dx: wx, dz: wz, ys: base + 1.0,
        kx: o.alongX ? o.x + clamp(lat, -(o.w / 2 - 0.45), o.w / 2 - 0.45) : o.x, kz: o.alongX ? o.z : o.z + clamp(lat, -(o.w / 2 - 0.45), o.w / 2 - 0.45), ex: 0, ez: 0 }; best.ex = best.kx + wx * 1.0; best.ez = best.kz + wz * 1.0; }
    }
  }
  return best;
}
function vaultStep(dt) {
  const v = vault, ease = x => x * x * (3 - 2 * x); v.t += dt;
  const u = Math.min(1, v.t / v.dur), a = ease(Math.min(1, u / 0.5)), b = ease(Math.max(0, (u - 0.5) / 0.5));
  P.x = u < 0.5 ? v.x0 + (v.kx - v.x0) * a : v.kx + (v.ex - v.kx) * b; P.z = u < 0.5 ? v.z0 + (v.kz - v.z0) * a : v.kz + (v.ez - v.kz) * b;
  P.y = v.y0 + (v.ys - v.y0) * ease(Math.min(1, u / 0.4)); P.vx = P.vz = P.vy = 0; P.onGround = false;
  if (u >= 1) { P.vx = v.dx * 2.2; P.vz = v.dz * 2.2; sfxStep(0.3); vault = null; }
}
function spectate(dt) {                               // Classic, dead: after a moment the camera follows a teammate who is still in the round
  if (mode !== 'classic' || P.alive || state !== 'playing') return null;
  specT -= dt; if (specT > 0) return null;
  let r = remotes.get(specId);
  if (!r || !r.alive) { specId = -1; for (const q of remotes.values()) if (q.alive && q.team === myTeam) { specId = q.id; r = q; break; } }
  return r && r.alive ? r : null;
}
function nextSpec() {
  const list = [...remotes.values()].filter(q => q.alive && q.team === myTeam); if (!list.length) return;
  const i = list.findIndex(q => q.id === specId); specId = list[(i + 1) % list.length].id; specT = 0;
}
function updateCamera(dt) {
  P.pitch = clamp(P.pitch, -1.5, 1.5);
  const spc = spectate(dt);
  if (spc) {                                          // over the shoulder of the teammate you watch
    const sp = spc, yaw = sp.yaw, d = 3.6, ox = Math.sin(yaw) * d - Math.cos(yaw) * 0.6, oz = Math.cos(yaw) * d + Math.sin(yaw) * 0.6, hy = sp.y + (sp.prone ? 0.9 : 1.7);
    const len = Math.hypot(ox, 0.9, oz), t = S.rayWorld({ x: sp.x, y: hy, z: sp.z }, { x: ox / len, y: 0.9 / len, z: oz / len }, len + 0.3), k = Math.max(0.3, Math.min(len, t - 0.3)) / len;
    camera.position.set(sp.x + ox * k, hy + 0.9 * k, sp.z + oz * k); camera.rotation.set(-0.18 + (sp.pitch || 0) * 0.5, yaw, 0);
    if (Math.abs(camera.fov - 78) > 0.05) { camera.fov = 78; camera.updateProjectionMatrix(); }
    vm.visible = false; tpView = false; flashMesh.visible = false; flashLight.intensity = 0; return;
  }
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
  const fov = 78 + (cur.adsFov - 78) * adsT + sprintT * 4;
  if (Math.abs(camera.fov - fov) > 0.05) { camera.fov = fov; camera.updateProjectionMatrix(); }
  vmKick *= Math.exp(-dt * 14);
  const sp = Math.hypot(P.vx, P.vz) / 6;
  const bobX = Math.sin(walkT) * 0.006 * sp * (1 - adsT * 0.8), bobY = Math.abs(Math.cos(walkT)) * 0.008 * sp * (1 - adsT * 0.8);
  const VS = vm.scale.x, adsY = -SIGHT.y * VS, adsZ = -0.5 + SIGHT.z * VS;           // ADS: sight lens centre sits dead centre on screen
  let px = 0.15 * (1 - adsT) + bobX, py = -0.19 * (1 - adsT) + adsY * adsT + bobY, pz = -0.47 * (1 - adsT) + adsZ * adsT;
  px += VMP[0] * (1 - adsT); py += VMP[1] * (1 - adsT); pz += VMP[2] * (1 - adsT);
  let rx = VMR[0] * (1 - adsT), ry = VMR[1] * (1 - adsT), rz = VMR[2] * (1 - adsT);
  pz += vmKick * 0.045; rx += vmKick * 0.07;
  px -= sprintT * 0.06; py -= sprintT * 0.05; ry -= sprintT * 0.7; rx += sprintT * 0.15;
  if (gun.reloading > 0) { const p = 1 - gun.reloading / gun.reloadT, s = Math.sin(Math.PI * p); py -= s * 0.14; rx -= s * 0.55; rz += s * 0.3; }
  if (swingT > 0) { swingT -= dt; const p = clamp(1 - swingT / swingDur, 0, 1), a = swingAng(p); rx -= a; ry += a * 0.25; pz -= Math.sin(p * Math.PI) * 0.12; }   // knife / pan swing
  vmDip *= Math.exp(-dt * 7); py -= vmDip * 0.25 + cookF * 0.75; rx -= vmDip * 0.45 + cookF * 0.9;                                                                                           // weapon switch
  healF += ((healing || reviving ? 1 : 0) - healF) * Math.min(1, dt * 8); py -= healF * 0.32; rx -= healF * 0.8;                                                                             // weapon lowered while healing / reviving
  vm.position.set(px, py, pz); vm.rotation.set(rx, ry, rz); vm.visible = P.alive && !P.knocked && !tpView && !(cur.scope && adsT > 0.85);
  for (const s of STOCK) s.visible = adsT < 0.3;                      // stock would block the sight picture
  if (flashT > 0) { flashT -= dt; flashMat.opacity = 1; flashMesh.rotation.z = Math.random() * TAU; flashMesh.scale.setScalar(rand(0.75, 1.35)); flashLight.intensity = 1.6; flashMesh.visible = true; }
  else { flashMat.opacity = 0; flashLight.intensity = 0; flashMesh.visible = false; }
}

/* ================= CLASSIC: LOOT ON THE GROUND, ZONE, HUD ================= */
const loot = new Map();                                  // id -> { id, k, x, y, z, n, obj }
const lootGroup = new THREE.Group(); scene.add(lootGroup);              // (in the scene, not in a map's world group: shown while the world is)
const lootTpl = {};
/* bake a model into one mesh per material (a gun is ~25 little boxes: as loot that would be far too many draw calls) */
function mergeTemplate(root) {
  root.updateMatrixWorld(true);
  const groups = new Map(), toRoot = new THREE.Matrix4().copy(root.matrixWorld).invert(), mtx = new THREE.Matrix4();
  root.traverse(o => {
    if (!o.isMesh) return;
    for (let p = o; p; p = p.parent) if (!p.visible) return;
    const geo = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    geo.applyMatrix4(mtx.multiplyMatrices(toRoot, o.matrixWorld));
    if (!groups.has(o.material)) groups.set(o.material, []); groups.get(o.material).push(geo);
  });
  const out = new THREE.Group();
  for (const [mat, geos] of groups) {
    let n = 0; for (const g of geos) n += g.attributes.position.count;
    const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3); let o = 0;
    for (const g of geos) { pos.set(g.attributes.position.array, o * 3); if (g.attributes.normal) nor.set(g.attributes.normal.array, o * 3); o += g.attributes.position.count; g.dispose(); }
    const bg = new THREE.BufferGeometry(); bg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); bg.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    const m = new THREE.Mesh(bg, mat); m.castShadow = !mat.transparent; out.add(m);
  }
  return out;
}
function lootModel(k) {
  if (!lootTpl[k]) {
    const g = new THREE.Group(), add = (geo, col, x = 0, y = 0, z = 0, rough = 0.7, metal = 0.1) => { const m = new THREE.Mesh(geo, rm(col, metal, rough)); m.position.set(x, y, z); g.add(m); return m; };
    const box = (w, h, d, col, x, y, z, r, mt) => add(new THREE.BoxGeometry(w, h, d), col, x, y, z, r, mt);
    if (WB[k]) { const w = makeWeapon(k, false); w.rotation.set(0, 0, Math.PI / 2); w.scale.setScalar(1.15); g.add(w); }     // a gun lying on its side
    else if (AMMO[k]) { box(0.36, 0.17, 0.23, AMMO[k].col, 0, 0.085, 0); box(0.365, 0.06, 0.16, 0xd9d2b4, 0, 0.1, 0, 0.9, 0); box(0.3, 0.025, 0.19, 0x4d5157, 0, 0.18, 0, 0.5, 0.5); }   // ammo can, coloured per calibre
    else if (k === 'med') { box(0.44, 0.15, 0.31, 0xeeeeea, 0, 0.075, 0, 0.6, 0); box(0.22, 0.012, 0.065, 0xd2261c, 0, 0.156, 0, 0.6, 0); box(0.065, 0.012, 0.22, 0xd2261c, 0, 0.156, 0, 0.6, 0); box(0.14, 0.03, 0.03, 0x2b2d30, 0, 0.165, -0.12); }
    else if (k === 'band') { for (const dx of [-0.07, 0.07]) { const m = add(new THREE.CylinderGeometry(0.065, 0.065, 0.12, 14), 0xe8dcc0, dx, 0.065, 0, 0.95, 0); m.rotation.x = Math.PI / 2; } }
    else if (k === 'nade') { const m = add(nGeo, 0x3b4a2c, 0, 0.14, 0, 0.7, 0.2); m.scale.setScalar(1.3); add(nCap, 0x777a80, 0, 0.3, 0, 0.4, 0.5).scale.setScalar(1.3); }
    else if (k === 'smoke') { const c = smokeCan(); c.rotation.z = Math.PI / 2; c.position.y = 0.075; c.scale.setScalar(1.3); g.add(c); }
    else if (k === 'molo') { const b = add(new THREE.CylinderGeometry(0.05, 0.055, 0.16, 12), 0x3c6b3a, 0, 0.055, 0, 0.3, 0.1); b.rotation.z = Math.PI / 2; b.scale.setScalar(1.3); const n = add(new THREE.CylinderGeometry(0.02, 0.04, 0.08, 10), 0x3c6b3a, 0.17, 0.07, 0, 0.3, 0.1); n.rotation.z = Math.PI / 2; n.scale.setScalar(1.3); }
    else if (k === 'vest') { box(0.52, 0.1, 0.58, 0x55603e, 0, 0.05, 0); for (const dx of [-0.15, 0, 0.15]) box(0.12, 0.06, 0.12, 0x47512f, dx, 0.13, 0.15); box(0.1, 0.04, 0.2, 0x47512f, -0.18, 0.12, -0.24); box(0.1, 0.04, 0.2, 0x47512f, 0.18, 0.12, -0.24); }
    else if (k === 'helm') { add(new THREE.SphereGeometry(0.18, 16, 8, 0, TAU, 0, Math.PI / 2), 0x56603f, 0, 0.01, 0, 0.75, 0.1); add(new THREE.CylinderGeometry(0.2, 0.2, 0.02, 18), 0x4a5436, 0, 0.012, 0); }
    else box(0.25, 0.25, 0.25, 0x888888, 0, 0.125, 0);
    const t = mergeTemplate(g), bb = new THREE.Box3().setFromObject(t);
    t.userData.lift = -bb.min.y + 0.01; lootTpl[k] = t;
  }
  return lootTpl[k].clone();
}
function addLoot(r) {
  const [id, k, x, y, z, n] = r, old = loot.get(id);
  if (old) { old.n = n; return; }
  const obj = lootModel(k), spin = (((id * 2654435761) >>> 0) / 4294967296) * TAU;
  obj.position.set(x, y + obj.userData.lift, z); obj.rotation.y = spin; lootGroup.add(obj);
  loot.set(id, { id, k, x, y, z, n, obj });
}
function rmLoot(id) { const it = loot.get(id); if (!it) return; lootGroup.remove(it.obj); loot.delete(id); }
function setLoot(list) { for (const it of loot.values()) lootGroup.remove(it.obj); loot.clear(); for (const r of list || []) addLoot(r); }
/* the zone: a glowing blue wall where the safe circle ends, and a white ring on the ground where the next one will be */
const zoneMat = new THREE.ShaderMaterial({ uniforms: { uT: { value: 0 }, uR: { value: 50 } }, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false,
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: 'uniform float uT; uniform float uR; varying vec2 vUv; void main(){ float h = vUv.y; float a = 0.42 * (1.0 - smoothstep(0.0, 0.8, h)) + 0.04; float st = 0.5 + 0.5 * sin(vUv.x * uR * 19.0 - uT * 1.5 + h * 24.0); a *= 0.65 + 0.35 * st; gl_FragColor = vec4(0.3, 0.56, 1.0, a); }' });
const zoneWall = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 60, 192, 1, true), zoneMat); zoneWall.position.y = 28; zoneWall.visible = false; zoneWall.renderOrder = 4; zoneWall.frustumCulled = false; scene.add(zoneWall);
const zoneRing = new THREE.Mesh(new THREE.RingGeometry(0.992, 1, 192).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false, fog: false }));
zoneRing.position.y = 0.06; zoneRing.visible = false; zoneRing.renderOrder = 4; scene.add(zoneRing);
function zoneNow() {                                   // the circle right now (the server shrinks it on the same clock)
  const z = zone, t = serverNow();
  if (t <= z.s) return { x: z.a[0], z: z.a[1], r: z.a[2] };
  if (t >= z.e) return { x: z.b[0], z: z.b[1], r: z.b[2] };
  const f = (t - z.s) / (z.e - z.s); return { x: z.a[0] + (z.b[0] - z.a[0]) * f, z: z.a[1] + (z.b[1] - z.a[1]) * f, r: z.a[2] + (z.b[2] - z.a[2]) * f };
}
function clearClassic() {
  setLoot([]); zone = null; healing = reviving = revivedBy = null; roundPost = false; useTgt = null; specId = -1;
  if (P.knocked) setKnocked(false);
  updateKnockMarks(false);
  zoneWall.visible = zoneRing.visible = false;
  for (const id of ['use', 'prog', 'zoneHud']) $(id).style.display = 'none';
  $('zoneOv').style.opacity = 0; $('smokeOv').style.opacity = 0;
}
const setTxt = (id, t) => { const e = $(id); if (e.textContent !== t) e.textContent = t; };
/* knocked teammates: a pulsing ✚ above them (seen through walls) with name, distance and how long they can still bleed; off screen it sticks to the screen edge pointing at them. Green = someone is reviving them. */
const kMarks = new Map(), _kv = new THREE.Vector3();
const setEl = (el, t) => { if (el.textContent !== t) el.textContent = t; };
function updateKnockMarks(on) {
  const seen = new Set();
  if (on) for (const r of remotes.values()) {
    if (!r.alive || !r.kn || r.team !== myTeam) continue;
    seen.add(r.id);
    let d = kMarks.get(r.id);
    if (!d) { d = document.createElement('div'); d.className = 'kmark'; d.innerHTML = '<div class="ic">✚</div><div class="nm"></div><div class="ds"></div><div class="bb"><i></i></div>'; $('kmarks').appendChild(d); kMarks.set(r.id, d); }
    _kv.set(r.x, r.y + 1.0, r.z).project(camera);
    let x = _kv.x, y = _kv.y; const behind = _kv.z > 1, M = 0.86;
    if (behind) { x = -x; y = -y; }
    const out = behind || Math.abs(x) > M || Math.abs(y) > M;
    if (out) { const k = M / Math.max(Math.abs(x), Math.abs(y), 1e-4); if (behind || k < 1) { x *= k; y *= k; } }
    d.style.left = ((x * 0.5 + 0.5) * innerWidth).toFixed(1) + 'px'; d.style.top = ((-y * 0.5 + 0.5) * innerHeight).toFixed(1) + 'px';
    d.classList.toggle('rv', !!r.rvd); d.classList.toggle('edge', out);
    const dist = Math.hypot(r.x - P.x, r.z - P.z), nm = ((info.get(r.id) || {}).name || '').toUpperCase();
    setEl(d.children[1], r.rvd ? nm + ' · REVIVING' : nm); setEl(d.children[2], dist < 2.2 && !r.rvd && P.alive && !P.knocked ? `HOLD ${Binds.key('use')}` : Math.round(dist) + ' m');
    d.children[3].firstChild.style.width = clamp(r.hp | 0, 0, 100) + '%';
  }
  for (const [id, d] of kMarks) if (!seen.has(id)) { d.remove(); kMarks.delete(id); }
}
/* ---- ping ----
   X / middle click: a marker where you look, shown to the whole team for MARK_LIFE s (above the spot, with who and how far; off screen it sticks to the screen edge and the minimap).
   Aim at an enemy and it becomes a red ENEMY marker. One marker per person: a new ping replaces your old one. */
const MARK_LIFE = 7, marks = new Map(); let lastPingT = -9;
function doPing() {
  if (!P.alive || P.knocked || state !== 'playing' || nowS() - lastPingT < 0.45) return;
  lastPingT = nowS();
  camera.updateMatrixWorld(true); _nd.set(0, 0, -1).applyQuaternion(camera.quaternion); camera.getWorldPosition(_o);
  const d = { x: _nd.x, y: _nd.y, z: _nd.z }, list = []; for (const r of remotes.values()) if (r.alive) list.push(r);
  const res = worldShot(list, { team: myTeam }, _o, d, 220);
  if (res.t >= 219) { showMsg('NOTHING TO MARK', '#ddd', 600); return; }
  if (res.ent) net({ type: 'mark', k: 'e', x: +res.ent.x.toFixed(2), y: +(res.ent.y + 0.9).toFixed(2), z: +res.ent.z.toFixed(2) });
  else net({ type: 'mark', k: 'g', x: +(_o.x + d.x * res.t).toFixed(2), y: +(_o.y + d.y * res.t).toFixed(2), z: +(_o.z + d.z * res.t).toFixed(2) });
}
function addMark(m) {
  const old = marks.get(m.id); if (old) old.el.remove();
  const e = document.createElement('div'); e.className = 'mk' + (m.k === 'e' ? ' e' : '');
  e.innerHTML = `<div class="ic"><i>${m.k === 'e' ? '!' : '▼'}</i></div><div class="nm"></div><div class="ds"></div>`;
  e.children[1].textContent = ((m.k === 'e' ? 'ENEMY · ' : '') + ((info.get(m.id) || {}).name || '')).toUpperCase();
  $('marks').appendChild(e); marks.set(m.id, { x: m.x, y: m.y, z: m.z, k: m.k, t0: nowS(), el: e }); sfxPing(m.k === 'e');
}
function clearMarks() { for (const mk of marks.values()) mk.el.remove(); marks.clear(); }
function updateMarks(on) {
  const now = nowS();
  for (const [id, mk] of marks) {
    const age = now - mk.t0; if (!on || age > MARK_LIFE) { mk.el.remove(); marks.delete(id); continue; }
    _kv.set(mk.x, mk.y + (mk.k === 'e' ? 0.9 : 0.5), mk.z).project(camera);
    let x = _kv.x, y = _kv.y; const behind = _kv.z > 1, M = 0.86;
    if (behind) { x = -x; y = -y; }
    const out = behind || Math.abs(x) > M || Math.abs(y) > M;
    if (out) { const k = M / Math.max(Math.abs(x), Math.abs(y), 1e-4); if (behind || k < 1) { x *= k; y *= k; } }
    mk.el.style.left = ((x * 0.5 + 0.5) * innerWidth).toFixed(1) + 'px'; mk.el.style.top = ((-y * 0.5 + 0.5) * innerHeight).toFixed(1) + 'px';
    mk.el.classList.toggle('edge', out); mk.el.style.opacity = clamp((MARK_LIFE - age) / 1.2, 0, 1).toFixed(2);
    setEl(mk.el.children[2], Math.round(Math.hypot(mk.x - P.x, mk.z - P.z)) + ' m');
  }
}
/* ---- on fire: orange screen edges while the server says you burn, crackling next to fires ---- */
let burnT = 0, burnLvl = 0;
function updateBurn(dt, inGame) {
  burnT = P.alive && inGame ? Math.max(0, burnT - dt) : 0;
  burnLvl += ((burnT > 0 ? 1 : 0) - burnLvl) * Math.min(1, dt * 8);
  const ov = $('burnOv'); ov.style.opacity = burnLvl < 0.01 ? 0 : (burnLvl * (0.6 + 0.2 * Math.sin(nowS() * 17))).toFixed(3);
  if (!inGame) return;
  if (burnT > 0 && Math.random() < dt * 14) sfxCrackle(0);
  for (const f of FX.fireList()) { const dd = Math.hypot(f.x - P.x, f.z - P.z); if (dd < 26 && Math.random() < dt * 7) sfxCrackle({ x: f.x + rand(-2, 2), y: f.y + 0.4, z: f.z + rand(-2, 2) }); }
}
let zoneHurtT = 0;
function updateClassic(dt, inGame) {                   // per frame: zone wall + HUD, pick-up prompt, progress bars, smoke screen
  const cl = mode === 'classic' && inGame;
  lootGroup.visible = inGame && !!world && world.visible;
  updateKnockMarks(cl && !roundPost);
  const out = cl && zone && P.alive && (() => { const c = zoneNow(); return Math.hypot(P.x - c.x, P.z - c.z) > c.r; })();
  if (cl && zone) {
    const c = zoneNow(), t = serverNow();
    zoneWall.visible = c.r > 0.3; zoneWall.scale.set(Math.max(0.3, c.r), 1, Math.max(0.3, c.r)); zoneWall.position.x = c.x; zoneWall.position.z = c.z; zoneMat.uniforms.uT.value = t; zoneMat.uniforms.uR.value = c.r;
    zoneRing.visible = t < zone.e && zone.b[2] > 0.3; zoneRing.scale.setScalar(Math.max(0.3, zone.b[2])); zoneRing.position.x = zone.b[0]; zoneRing.position.z = zone.b[1];
    const hud = $('zoneHud'); hud.style.display = roundPost ? 'none' : 'block';
    const msg = t < zone.s ? `◯ ZONE SHRINKS IN ${fmtTime(zone.s - t)}` : t < zone.e ? '◯ ZONE SHRINKING' : '◯ FINAL ZONE';
    setTxt('zoneHud', out ? `⚠ OUTSIDE THE ZONE  −${zone.dps} HP/s  ·  ${Math.ceil(Math.hypot(P.x - c.x, P.z - c.z) - c.r)} m` : msg); hud.classList.toggle('out', !!out);
    if (out) { zoneHurtT -= dt; if (zoneHurtT <= 0) { zoneHurtT = 1; sfxHurt(); } }
  } else { zoneWall.visible = zoneRing.visible = false; $('zoneHud').style.display = 'none'; }
  $('zoneOv').style.opacity = out ? 1 : 0;
  { const sm = inGame ? FX.smokeAt(camera.position.x, camera.position.y, camera.position.z) : 0; $('smokeOv').style.opacity = (sm * 0.93).toFixed(3); }
  // [F] prompt
  findUse();
  const u = $('use');
  if (useTgt) {
    u.style.display = 'block';
    const k = Binds.key('use');
    if (useTgt.rev != null) u.innerHTML = `<b>${esc(k)}</b>HOLD TO REVIVE ${esc(((info.get(useTgt.rev) || {}).name || '').toUpperCase())}`;
    else { const it = useTgt.it, nm = itemName(it.k); u.innerHTML = `<b>${esc(k)}</b>PICK UP ${esc(nm)}${!WB[it.k] && it.n > 1 ? ' × ' + it.n : WB[it.k] && !WB[it.k].melee && it.n ? ' (' + it.n + ' loaded)' : ''}`; }
  } else u.style.display = 'none';
  // progress bar: healing / reviving someone / being revived
  const pr = healing || reviving || revivedBy;
  if (pr && cl) { const f = clamp((nowS() - pr.t0) / pr.d, 0, 1); $('prog').style.display = 'block'; setTxt('progT', `${pr.label}  ${Math.max(0, pr.d - (nowS() - pr.t0)).toFixed(1)}s`); $('progBar').style.width = (f * 100).toFixed(1) + '%'; }
  else $('prog').style.display = 'none';
  if (P.knocked) { $('knockBar').style.width = clamp(P.hp, 0, 100) + '%'; setTxt('knockSub', revivedBy ? revivedBy.label : 'Crawl to cover — a teammate can revive you'); }
  // items
  if (cl) {
    setTxt('medN', String(inv.med)); setTxt('bandN', String(inv.band));
    $('medBox').classList.toggle('none', !inv.med); $('bandBox').classList.toggle('none', !inv.band); $('bandBox').style.display = gunLoot() ? '' : 'none';
  }
}

/* ================= LOW HEALTH ================= */
/* Hurt badly (below LOW_HP): the world's sounds get blurred (a low-pass filter closes) and your heartbeat comes in, faster and louder the lower you are.
   It fades back as the health comes back. Dead / in the lobby: off. */
const LOW_HP = 45, LOW_HP_FULL = 12; let lowS = 0, ringS = 0, hbT = 0;
function updateLowHp(dt, active) {
  const want = active && P.alive ? clamp((LOW_HP - P.hp) / (LOW_HP - LOW_HP_FULL), 0, 1) : 0;
  lowS += (want - lowS) * Math.min(1, dt * (want > lowS ? 2.5 : 1.0));             // closes fast when you get hit, opens slowly as you recover
  if (lowS < 0.002) lowS = 0;
  Aud.setMuffle(lowS);
  ringS += (want - ringS) * Math.min(1, dt * (want > ringS ? 3 : 0.4));              // the ringing in your ears fades out even slower than the blur
  if (ringS < 0.003) ringS = 0;
  Aud.setRing(ringS);
  if (lowS > 0.03) { hbT -= dt; if (hbT <= 0) { sfxHeart(0.4 + 0.8 * lowS); hbT = 1.0 - 0.45 * lowS; } } else hbT = 0;
}

/* ================= MINIMAP ================= */
/* Sounds you can hear from ENEMIES leave a fading mark on the minimap where they came from (footsteps, gunshots, melee, explosions).
   Nothing is shown for an enemy that is silent. `key` = one source, so a repeated sound just refreshes its mark instead of stacking. */
const pings = [], SHOT_HEAR = [75, 85, 55, 90, 125], PING_LIFE = { step: 1.3, shot: 2.2, boom: 2.5 };
let boomN = 0;
function soundPing(key, x, z, kind, range) {
  if (Math.hypot(x - P.x, z - P.z) > range) return;                   // too far to hear
  const now = nowS(), j = kind === 'boom' ? 0 : 1.8, jx = rand(-j, j), jz = rand(-j, j);   // a little fuzz: you hear roughly where, not exactly
  let p = pings.find(q => q.key === key);
  if (!p) { p = { key, kind }; pings.push(p); }
  p.x = x + jx; p.z = z + jz; p.t0 = now; p.life = PING_LIFE[kind];
}
function drawPings(c, s, cy, sy) {
  const now = nowS();
  for (let i = pings.length - 1; i >= 0; i--) {
    const p = pings[i], age = now - p.t0; if (age > p.life) { pings.splice(i, 1); continue; }
    const f = age / p.life, dx = p.x - P.x, dz = p.z - P.z;
    let X = s * (cy * dx - sy * dz), Y = s * (sy * dx + cy * dz), edge = false; const l = Math.hypot(X, Y), lim = c - 9;
    if (l > lim) { X *= lim / l; Y *= lim / l; edge = true; }
    X += c; Y += c;
    const col = p.kind === 'step' ? '255,214,90' : p.kind === 'shot' ? '255,70,50' : '255,150,40', big = p.kind === 'step' ? 5 : 7;
    mmc.globalAlpha = (1 - f) * (edge ? 0.7 : 1);
    mmc.strokeStyle = `rgb(${col})`; mmc.lineWidth = 2.5; mmc.beginPath(); mmc.arc(X, Y, big + f * 16, 0, TAU); mmc.stroke();   // ring that spreads like a sound wave
    mmc.fillStyle = `rgb(${col})`; mmc.beginPath(); mmc.arc(X, Y, big * (edge ? 0.7 : 1), 0, TAU); mmc.fill();
  }
  mmc.globalAlpha = 1;
}
/* the ground of a map as a picture (hill shading for maps with terrain): used by the minimap (ppm = pixels per metre) and the lobby map cards */
function mapImage(id, ppm) {
  const md = S.mapData(id), info = S.MAP_INFO[id], HALF = md.half;
  if (!md.hf) return { canvas: null, fill: md.bg, hi: 'rgba(210,210,210,.85)', lo: 'rgba(170,170,170,.7)' };
  const n = HALF * 2 + 2, W = n * ppm, c = document.createElement('canvas'); c.width = c.height = W;
  const g = c.getContext('2d'), img = g.createImageData(W, W), d = img.data, lk = info.lake;
  for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) {
    const x = i / ppm - HALF - 1, z = j / ppm - HALF - 1, h = S.hfSample(md.hf, x, z), sl = S.hfSample(md.hf, x - 0.8, z - 0.8) - S.hfSample(md.hf, x + 0.8, z + 0.8);
    const k = clamp(0.93 + sl * 0.2, 0.62, 1.07); let r = 228, gg = 238, b = 249;
    if (lk && Math.hypot((x - lk[0]) / lk[2], (z - lk[1]) / lk[3]) < 1) { r = 150; gg = 200; b = 232; }
    if (Math.abs(x) > HALF || Math.abs(z) > HALF) { r = 84; gg = 86; b = 92; }
    const o = (j * W + i) * 4; d[o] = r * k; d[o + 1] = gg * k; d[o + 2] = b * k; d[o + 3] = 215;
  }
  g.putImageData(img, 0, 0);
  return { canvas: c, fill: null, hi: 'rgba(70,60,56,.92)', lo: 'rgba(98,98,108,.85)' };
}
const thumbs = {};
function mapThumb(id) {                                           // top-down picture of a whole map for the lobby cards
  if (thumbs[id]) return thumbs[id];
  const Z = 128, c = document.createElement('canvas'); c.width = c.height = Z; const g = c.getContext('2d'), md = S.mapData(id), HALF = md.half, img = mapImage(id, 1), sc = Z / (HALF * 2 + 2);
  g.scale(sc, sc); g.translate(HALF + 1, HALF + 1);
  if (img.canvas) { g.globalAlpha = 1; g.drawImage(img.canvas, -HALF - 1, -HALF - 1, HALF * 2 + 2, HALF * 2 + 2); } else { g.fillStyle = '#5b7a45'; g.fillRect(-HALF - 1, -HALF - 1, HALF * 2 + 2, HALF * 2 + 2); g.fillStyle = 'rgba(176,160,120,.55)'; g.fillRect(-4.5, -HALF, 9, HALF * 2); g.fillRect(-HALF, -4.5, HALF * 2, 9); }
  g.fillStyle = id === 'snow' ? '#16301c' : '#2f5a2a'; for (const t of md.trees) { g.beginPath(); g.arc(t.x, t.z, 1.7 * t.sc, 0, TAU); g.fill(); }
  const col = m => /^cont(\d)/.test(m) ? ['#b0392b', '#3b6aa0', '#3f8a4f', '#d19a35', '#7c7c82'][+m.slice(4)] : m === 'log' ? '#8a5a34' : m === 'brick' ? '#a5503a' : m === 'roof' ? '#5d5d62' : m === 'snowroof' ? '#f7fafd' : m === 'cliff' ? '#4e5058' : m === 'ice' ? '#bfe4f6' : /^rock/.test(m) ? '#8a8a90' : m === 'snowb' ? '#ffffff' : m === 'wood' ? '#a07a4a' : m === 'crate' ? '#b98a50' : m === 'conc' ? '#a8a8a8' : '#888';
  const list = md.boxes.filter(b => b.visual).sort((a, b) => a.top - b.top);
  for (const b of list) { if (b.top - S.hfSample(md.hf, b.cx, b.cz) < 0.8) continue; g.fillStyle = col(b.mat); g.fillRect(b.minX, b.minZ, b.maxX - b.minX, b.maxZ - b.minZ); if (b.mat === 'snowroof' || b.mat === 'roof') { g.strokeStyle = 'rgba(0,0,0,.45)'; g.lineWidth = 0.5; g.strokeRect(b.minX, b.minZ, b.maxX - b.minX, b.maxZ - b.minZ); } }
  g.setTransform(1, 0, 0, 1, 0, 0); g.strokeStyle = 'rgba(255,255,255,.55)'; g.lineWidth = 2; g.strokeRect(1, 1, Z - 2, Z - 2);
  return (thumbs[id] = c.toDataURL());
}
function drawMinimap() {
  const Sz = el.mm.width, c = Sz / 2, range = 42, s = c / range, cy = Math.cos(P.yaw), sy = Math.sin(P.yaw);
  mmc.setTransform(1, 0, 0, 1, 0, 0); mmc.clearRect(0, 0, Sz, Sz);
  const a = cy * s, bb = sy * s, cc = -sy * s, dd = cy * s;
  mmc.setTransform(a, bb, cc, dd, c - (P.x * a + P.z * cc), c - (P.x * bb + P.z * dd));
  if (!mmImg) mmImg = mapImage(mapId, 2);
  const HALF = S.HALF;
  if (mmImg.canvas) mmc.drawImage(mmImg.canvas, -HALF - 1, -HALF - 1, HALF * 2 + 2, HALF * 2 + 2); else { mmc.fillStyle = mmImg.fill; mmc.fillRect(-HALF, -HALF, HALF * 2, HALF * 2); }
  for (const b of boxes) { if (b.top - S.heightAt(b.cx, b.cz) < 1 || b.minY - S.heightAt(b.cx, b.cz) > 2) continue; mmc.fillStyle = b.top - S.heightAt(b.cx, b.cz) > 3 ? mmImg.hi : mmImg.lo; mmc.fillRect(b.minX, b.minZ, b.maxX - b.minX, b.maxZ - b.minZ); }
  if (mode === 'classic' && zone) {                   // Classic: blue outside the zone, white ring = the next zone
    const zc = zoneNow();
    mmc.fillStyle = 'rgba(40,90,230,.32)'; mmc.beginPath(); mmc.rect(P.x - 200, P.z - 200, 400, 400); mmc.arc(zc.x, zc.z, Math.max(0.01, zc.r), 0, TAU, true); mmc.fill('evenodd');
    mmc.lineWidth = 2.2 / s; mmc.strokeStyle = 'rgba(90,160,255,.95)'; mmc.beginPath(); mmc.arc(zc.x, zc.z, Math.max(0.01, zc.r), 0, TAU); mmc.stroke();
    mmc.strokeStyle = 'rgba(255,255,255,.9)'; mmc.setLineDash([5 / s, 4 / s]); mmc.beginPath(); mmc.arc(zone.b[0], zone.b[1], Math.max(0.01, zone.b[2]), 0, TAU); mmc.stroke(); mmc.setLineDash([]);
    const dz = Math.hypot(P.x - zc.x, P.z - zc.z);
    if (dz > zc.r && P.alive) { mmc.strokeStyle = 'rgba(255,255,255,.75)'; mmc.lineWidth = 1.5 / s; mmc.beginPath(); mmc.moveTo(P.x, P.z); mmc.lineTo(zc.x + (P.x - zc.x) / dz * zc.r, zc.z + (P.z - zc.z) / dz * zc.r); mmc.stroke(); }   // the way back in
  }
  for (const f of FX.fireList()) { const r = FX.fireRad(f); if (r < 0.3) continue; mmc.fillStyle = `rgba(255,${100 + ((nowS() * 9) % 1) * 50 | 0},20,.6)`; mmc.beginPath(); mmc.arc(f.x, f.z, r, 0, TAU); mmc.fill(); }     // molotov fire
  const now = nowS();
  for (const mk of marks.values()) {                   // pings: a diamond (yellow = go here, red = enemy) with a ring that spreads
    const age = now - mk.t0, a = (mk.k === 'e' ? 7 : 6) / s, col = mk.k === 'e' ? '228,52,40' : '255,206,64';
    mmc.strokeStyle = `rgba(${col},${(1 - (age * 1.3) % 1) * 0.9})`; mmc.lineWidth = 2 / s; mmc.beginPath(); mmc.arc(mk.x, mk.z, a * (1 + (age * 1.3) % 1 * 2.2), 0, TAU); mmc.stroke();
    mmc.fillStyle = `rgb(${col})`; mmc.strokeStyle = '#fff'; mmc.lineWidth = 1.4 / s; mmc.beginPath(); mmc.moveTo(mk.x, mk.z - a); mmc.lineTo(mk.x + a, mk.z); mmc.lineTo(mk.x, mk.z + a); mmc.lineTo(mk.x - a, mk.z); mmc.closePath(); mmc.fill(); mmc.stroke();
  }
  for (const r of remotes.values()) {
    if (!r.alive) continue;
    const ally = r.team === myTeam;
    if (ally && r.kn) {                                // knocked teammate: blinking red circle with a white cross
      const R = (now * 2.5 % 1 < 0.5 ? 9 : 7.5) / s, a = 5.5 / s, w = 1.8 / s;
      mmc.fillStyle = r.rvd ? '#3fa53a' : '#e0281c'; mmc.beginPath(); mmc.arc(r.x, r.z, R, 0, TAU); mmc.fill();
      mmc.fillStyle = '#fff'; mmc.fillRect(r.x - a, r.z - w, a * 2, w * 2); mmc.fillRect(r.x - w, r.z - a, w * 2, a * 2);
    } else if (ally) { mmc.fillStyle = '#4f9bff'; mmc.beginPath(); mmc.arc(r.x, r.z, 6 / s, 0, TAU); mmc.fill(); }
  }
  mmc.setTransform(1, 0, 0, 1, 0, 0);
  drawPings(c, s, cy, sy);
  mmc.fillStyle = 'rgba(255,255,255,.2)'; mmc.beginPath(); mmc.moveTo(c, c); mmc.arc(c, c, c, -Math.PI / 2 - 0.6, -Math.PI / 2 + 0.6); mmc.closePath(); mmc.fill();
  mmc.fillStyle = '#fff'; mmc.beginPath(); mmc.moveTo(c, c - 12); mmc.lineTo(c + 8, c + 9); mmc.lineTo(c, c + 4); mmc.lineTo(c - 8, c + 9); mmc.closePath(); mmc.fill();
}

/* ================= SCREENS / INPUT ================= */
function showEnd() {
  const w = score[0] > score[1] ? 0 : score[1] > score[0] ? 1 : -1;
  const win = w === myTeam, draw = w === -1;
  $('endTitle').textContent = draw ? 'DRAW' : win ? 'VICTORY' : 'DEFEAT';
  $('endTitle').style.color = draw ? '#fff' : win ? '#7bd34a' : '#ff5a4a';
  $('endSub').textContent = `${mode === 'classic' ? 'ROUNDS  ·  ' : ''}BLUE ${score[0]}  —  ${score[1]} RED`;
  $('endboard').innerHTML = boardHTML();
  const me = info.get(myId) || { kills: 0, deaths: 0 }, acc = P.shots ? Math.round(P.hits / P.shots * 100) : 0;
  $('stats').innerHTML = `Kills <b>${me.kills}</b> &nbsp;·&nbsp; Deaths <b>${me.deaths}</b> &nbsp;·&nbsp; Headshots <b>${P.hs}</b> &nbsp;·&nbsp; Accuracy <b>${acc}%</b>`;
  $('end').classList.add('on'); el.board.style.display = 'none';
}
function lockPointer() { if (AUTO || IS_TOUCH) return; try { const r = canvas.requestPointerLock(); if (r && r.catch) r.catch(() => {}); } catch (e) {} }

addEventListener('keydown', e => {
  if (e.target && e.target.tagName === 'INPUT') return;
  const kc = Binds.map;
  if (e.code === kc.board) { e.preventDefault(); showBoard = true; }
  if (e.repeat) return;
  keys[e.code] = true;
  if (e.code === 'F3') { e.preventDefault(); NET.detail = !NET.detail; try { localStorage.setItem('tdm_netstat', NET.detail ? '1' : '0'); } catch (er) {} }   // network details on / off
  if (e.code === kc.mute && Voice.on) { Voice.toggleMute(); showMsg(Voice.muted ? 'MIC MUTED' : 'MIC ON', '#fff', 800); }
  if (e.code === kc.prone && state === 'playing' && locked && P.alive && !P.knocked) { proneOn = !proneOn; showMsg(proneOn ? 'PRONE' : 'STANDING', '#fff', 500); }
  if (e.code === kc.reload && state === 'playing' && locked) startReload();
  if (e.code === kc.nade && state === 'playing' && locked) startCook();
  if (e.code === kc.smoke && state === 'playing' && locked) startCook('smoke');
  if (e.code === kc.molo && state === 'playing' && locked) startCook('molo');
  if (e.code === kc.ping && state === 'playing' && locked) doPing();
  if (e.code === kc.use && state === 'playing' && locked) doUse(true);
  if (e.code === kc.heal && state === 'playing' && locked) useHeal('med');
  if (e.code === kc.band && state === 'playing' && locked) useHeal('band');
  if (/^Digit[1-7]$/.test(e.code) && state === 'playing' && locked) selectWeapon(loadoutIds[+e.code.slice(5) - 1]);
  if (e.code === kc.view && state === 'playing' && locked) toggleView();
  if (['Space', 'ArrowUp', 'ArrowDown', kc.jump, kc.board].includes(e.code)) e.preventDefault();
});
addEventListener('keyup', e => {
  keys[e.code] = false; const kc = Binds.map;
  if ((e.code === kc.nade && cookKind === 'frag') || (e.code === kc.smoke && cookKind === 'smoke') || (e.code === kc.molo && cookKind === 'molo')) cancelCook(true);       // releasing the key of the grenade you hold puts it back
  if (e.code === kc.use) doUse(false);
  if (e.code === Binds.map.board) { showBoard = false; el.board.style.display = 'none'; } });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; mouseDown = false; ads = false; cancelCook(true); doUse(false); });
canvas.addEventListener('mousedown', e => { if (!locked) return; if (e.button === 1) { e.preventDefault(); if (state === 'playing') doPing(); return; } if (e.button === 0 && !P.alive && mode === 'classic' && state === 'playing') { nextSpec(); return; } if (e.button === 0) { if (cooking) { throwNadeLocal(); return; } mouseDown = true; } if (e.button === 2) ads = gun.reloading <= 0 && !cur.melee && !cooking && !P.knocked && !healing && !reviving; });
addEventListener('wheel', e => { if (!locked || state !== 'playing' || loadoutIds.length < 2) return; const i = loadoutIds.indexOf(curId); selectWeapon(loadoutIds[(i + (e.deltaY > 0 ? 1 : -1) + loadoutIds.length) % loadoutIds.length]); }, { passive: true });
addEventListener('mouseup', e => { if (e.button === 0) mouseDown = false; if (e.button === 2) ads = false; });
addEventListener('contextmenu', e => e.preventDefault());
addEventListener('mousemove', e => {
  if (!locked || state !== 'playing' || !P.alive) return;
  const k = 0.0022 * sens * zoomSens(); P.yaw -= e.movementX * k; P.pitch -= e.movementY * k;
});
document.addEventListener('pointerlockchange', () => {
  locked = document.pointerLockElement === canvas;
  if (!locked) { mouseDown = false; ads = false; cancelCook(true); doUse(false); if (state === 'playing' || state === 'ended') $('pause').classList.add('on'); }
  else $('pause').classList.remove('on');
});
$('sens').addEventListener('input', e => sens = parseFloat(e.target.value));
if (IS_TOUCH) $('gfxRow').style.display = 'none'; else { $('gfx').value = Post.on ? 'high' : 'low'; $('gfx').addEventListener('change', e => { gfx = e.target.value; Post.enable(gfx === 'high'); try { localStorage.setItem('tdm_gfx', gfx); } catch (er) {} }); }
const aPrefs = { vol: 0.55, mode: 'hrtf' };
try { const v = parseFloat(localStorage.getItem('tdm_vol')), m = localStorage.getItem('tdm_amode'); if (v >= 0 && v <= 1) aPrefs.vol = v; if (m === 'stereo' || m === 'hrtf') aPrefs.mode = m; } catch (e) {}
function applyAudioPrefs() { Aud.setVolume(aPrefs.vol); Aud.setMode(aPrefs.mode); }
applyAudioPrefs(); $('vol').value = aPrefs.vol; $('amode').value = aPrefs.mode;
$('vol').addEventListener('input', e => { aPrefs.vol = parseFloat(e.target.value); applyAudioPrefs(); });
$('amode').addEventListener('change', e => { aPrefs.mode = e.target.value; applyAudioPrefs(); });
addEventListener('change', e => { if (e.target.id === 'vol' || e.target.id === 'amode') try { localStorage.setItem('tdm_vol', aPrefs.vol); localStorage.setItem('tdm_amode', aPrefs.mode); } catch (er) {} });
try { const n = localStorage.getItem('tdm_name'); if (n) $('name').value = n; const s = localStorage.getItem('tdm_sens'); if (s) { $('sens').value = s; sens = parseFloat(s); } } catch (e) {}
$('sens').addEventListener('change', e => { try { localStorage.setItem('tdm_sens', e.target.value); } catch (er) {} });
/* on-screen key labels follow the chosen controls */
Binds.refresh = () => {
  for (const [c, a] of [['kb-nade', 'nade'], ['kb-smoke', 'smoke'], ['kb-molo', 'molo'], ['kb-heal', 'heal']]) for (const n of document.querySelectorAll('.' + c)) n.textContent = Binds.key(a);
  const K = a => Binds.key(a);
  const move = ['fwd', 'left', 'back', 'right'].map(K).join(' ');
  const rows = [[move, 'Move'], ['MOUSE', 'Aim'], ['LEFT CLICK', 'Fire'], ['RIGHT CLICK', 'Aim down sights'], [K('sprint'), 'Sprint'], [K('crouch'), 'Crouch'],
    [K('prone'), 'Prone (lie down, you can shoot)'], [K('jump'), 'Jump / climb over / out of a window / stand up'], [K('reload'), 'Reload'], [K('leanL') + ' / ' + K('leanR'), 'Lean (peek) left / right'],
    ['HOLD ' + K('nade'), 'Cook grenade (release = put back)'], ['HOLD ' + K('smoke'), 'Smoke grenade'], ['HOLD ' + K('molo'), 'Molotov (bursts into flames where it lands)'], ['CLICK', '(holding a grenade) throw'],
    [K('ping') + ' / MIDDLE CLICK', 'Ping: mark where you look for your team (aim at an enemy = enemy marker)'],
    [K('use'), 'Classic: pick up · hold next to a knocked teammate = revive'], [K('heal'), 'Classic: use a medkit (heals to 100)'], ['1 – 7 / WHEEL', 'Pick weapon'], [K('view'), 'Third-person view'],
    [K('board'), 'Scoreboard'], ['ESC', 'Pause'], [K('mute'), 'Mute / unmute microphone']];
  $('keysHelp').innerHTML = rows.map(([k, t]) => `<div><b>${esc(k)}</b>${esc(t)}</div>`).join('');
};
Binds.refresh();
function play() {
  const name = ($('name').value || 'Player').trim().slice(0, 14) || 'Player';
  try { localStorage.setItem('tdm_name', name); } catch (e) {}
  initAudio(); $('playBtn').disabled = true; lockPointer();
  if (IS_TOUCH) { try { const d = document.documentElement, f = d.requestFullscreen || d.webkitRequestFullscreen; if (f) { const r = f.call(d); if (r && r.catch) r.catch(() => {}); } if (screen.orientation && screen.orientation.lock) screen.orientation.lock('landscape').catch(() => {}); } catch (e) {} }
  setStatus('Loading…'); Promise.race([modelReady, new Promise(r => setTimeout(r, 20000))]).then(() => connect(name));
}
$('playBtn').onclick = play;
$('lbList').addEventListener('click', e => { const b = e.target.closest('.mv'); if (b && !b.disabled) net({ type: 'set_team', id: +b.dataset.id, team: +b.dataset.team }); });
$('lbWeapons').addEventListener('click', e => {
  const mc = e.target.closest('.mapcard'); if (mc && !mc.disabled) { net({ type: 'set_map', map: mc.dataset.map }); return; }
  const b = e.target.closest('.wchip'); if (!b || b.disabled) return;
  if (b.dataset.bots) { net({ type: 'set_bots', on: lobby.bots === false }); return; }
  if (b.dataset.marks) { net({ type: 'set_marks', on: lobby.marks === false }); return; }
  if (b.dataset.mode) { if (b.dataset.mode !== lobby.mode) net({ type: 'set_mode', mode: b.dataset.mode }); return; }
  const id = b.dataset.w, list = lobbyLo.includes(id) ? lobbyLo.filter(x => x !== id) : [...lobbyLo, id];
  if (list.length) net({ type: 'set_weapons', list });                  // at least one weapon must stay on
});
$('wbar').addEventListener('mousedown', e => { const b = e.target.closest('.wi'); if (b) { selectWeapon(b.dataset.w); e.preventDefault(); } });
$('wbar').addEventListener('touchstart', e => { const b = e.target.closest('.wi'); if (b) selectWeapon(b.dataset.w); e.preventDefault(); e.stopPropagation(); }, { passive: false });
$('startBtn').onclick = () => { lockPointer(); net({ type: 'start_match' }); };
$('joinBtn').onclick = () => { lockPointer(); net({ type: 'join_match' }); };                  // from the lobby back into the running match
$('leaveLobbyBtn').onclick = () => net({ type: 'leave_room' });                                 // out of the lobby -> room list
$('lbList').addEventListener('click', e => { const b = e.target.closest('.mk'); if (b) net({ type: 'set_leader', id: +b.dataset.id }); });
$('roomList').addEventListener('click', e => { const b = e.target.closest('.rjoin'); if (b && !b.disabled) { $('roomsErr').textContent = ''; net({ type: 'join_room', room: +b.dataset.room }); } });
$('createBtn').onclick = () => { $('createBtn').disabled = true; net({ type: 'create_room' }); };
$('roomsBack').onclick = backToMenu;
$('leaveGameBtn').onclick = () => { $('pause').classList.remove('on'); net({ type: 'leave_game' }); };   // leave the running match, stay in the lobby
$('name').addEventListener('keydown', e => { if (e.key === 'Enter') play(); });
$('resumeBtn').onclick = () => { initAudio(); $('pause').classList.remove('on'); lockPointer(); };
$('pause').addEventListener('click', e => { if (e.target === $('pause')) { $('pause').classList.remove('on'); lockPointer(); } });
// show who is online on the menu
let pollT = 0;
function startPoll() { clearTimeout(pollT); poll(); }
function poll() {
  if (state !== 'menu') return;
  fetch('/status', { cache: 'no-store' }).then(r => r.json()).then(s => { if (state === 'menu') $('online').textContent = `${s.humans} player${s.humans === 1 ? '' : 's'} in ${s.rooms} lobb${s.rooms === 1 ? 'y' : 'ies'}` + (s.humans ? ' — ' + s.names.join(', ') : ''); }).catch(() => {});
  pollT = setTimeout(poll, 3000);
}
startPoll();

/* ================= TOUCH CONTROLS ================= */
const touch = { moveX: 0, moveY: 0, crouch: false, jump: false, leanL: false, leanR: false };
(function initTouch() {
  if (!IS_TOUCH) return;
  const root = $('touch'), joy = $('joy'), knob = $('joyKnob'), R = 55;
  let joyId = null, joyO = null, lookId = null, lookLast = null; const btnT = new Map();
  const homeJoy = () => { joy.style.left = '38px'; joy.style.top = (innerHeight - 190) + 'px'; knob.style.transform = 'translate(0,0)'; };
  homeJoy(); addEventListener('resize', homeJoy);
  const look = (dx, dy) => { if (!P.alive || state !== 'playing') return; const k = 0.0042 * sens * zoomSens(); P.yaw -= dx * k; P.pitch -= dy * k; };
  const press = (b, on) => {
    const a = b.dataset.act;
    if (a === 'fire') { if (on && !P.alive && mode === 'classic') nextSpec(); else if (cooking && on) throwNadeLocal(); else mouseDown = on; }
    else if (a === 'jump') touch.jump = on;
    else if (a === 'leanL') touch.leanL = on;
    else if (a === 'leanR') touch.leanR = on;
    else if (on && a === 'ads') { ads = !ads && gun.reloading <= 0 && !cur.melee; b.classList.toggle('on', ads); }
    else if (on && a === 'prone') { if (P.knocked) return; proneOn = !proneOn && P.alive; b.classList.toggle('on', proneOn); }
    else if (on && a === 'crouch') { touch.crouch = !touch.crouch; b.classList.toggle('on', touch.crouch); }
    else if (on && a === 'reload') startReload();
    else if (a === 'nade') { if (on) startCook(); else if (cookKind === 'frag') cancelCook(true); }
    else if (a === 'smoke') { if (on) startCook('smoke'); else if (cookKind === 'smoke') cancelCook(true); }
    else if (a === 'molo') { if (on) startCook('molo'); else if (cookKind === 'molo') cancelCook(true); }
    else if (on && a === 'ping') doPing();
    else if (a === 'use') doUse(on);
    else if (on && a === 'heal') useHeal(inv.med && (P.hp > 74.5 || !inv.band) ? 'med' : 'band');           // one button: bandage while it can still help, else medkit
    else if (on && a === 'leave') { if (confirm('Leave the match and go back to the lobby?')) net({ type: 'leave_game' }); }          // hold the button like the G key
    else if (on && a === 'view') { toggleView(); b.classList.toggle('on', tp); }
    if (a === 'fire' || a === 'jump' || a === 'leanL' || a === 'leanR' || a === 'nade' || a === 'smoke' || a === 'molo' || a === 'use') b.classList.toggle('down', on);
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
  const st = { type: 'st', x: P.x, y: P.y, z: P.z, yaw: P.yaw, pitch: P.pitch, vx: P.vx, vz: P.vz, c: P.prone ? 2 : P.crouch ? 1 : 0, l: P.lean, ep };
  if (NET.bin && ws && ws.readyState === 1) { const b = S.packSt(st); NET.up += b.byteLength; ws.send(b); }   // 27 bytes instead of ~150
  else net({ type: 'st', x: +P.x.toFixed(3), y: +P.y.toFixed(3), z: +P.z.toFixed(3), yaw: +P.yaw.toFixed(4), pitch: +P.pitch.toFixed(4), vx: +P.vx.toFixed(2), vz: +P.vz.toFixed(2), c: st.c, l: +P.lean.toFixed(2), ep });
}, 33);

let last = performance.now();
let protOn = false;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = clamp((now - last) / 1000, 0, 0.05); last = now; Voice.tick(dt);
  V.update(now / 1000, camera);
  if (state === 'lobby' || state === 'rooms') { updateLobby(dt); updateRays(dt, false); Post.render(dt); return; }
  updateSun();
  const inGame = state === 'playing' || state === 'ended';
  if (inGame) {
    matchLeft -= dt;
    updatePlayer(dt, locked && state === 'playing');
    updateRemotes(dt);
    updateTracers(dt); updateParts(dt); updateNades(dt); FX.update(dt);
    if (state === 'ended') { nextIn = Math.max(0, nextIn - dt); $('endNext').textContent = `NEXT MATCH IN ${Math.ceil(nextIn)}`; }
  }
  updateCamera(dt); updateSelf(dt); updateCook(dt); updateRays(dt, state === 'playing');
  updateLowHp(dt, state === 'playing');
  updateClassic(dt, inGame); updateBurn(dt, inGame); updateMarks(inGame);
  if (P.prot > 0) P.prot = P.alive && inGame ? Math.max(0, P.prot - dt) : 0;
  { const on = P.prot > 0; if (on !== protOn) { protOn = on; document.body.classList.toggle('prot', on); $('prot').style.display = on ? 'block' : 'none'; } if (on) $('protT').textContent = P.prot.toFixed(1); }
  const hp =Math.max(0, Math.ceil(P.hp));
  if (el.hp.textContent !== String(hp)) el.hp.textContent = hp;
  el.hpbar.style.width = hp + '%'; el.hpbar.style.background = P.knocked ? '#9a2a22' : hp > 60 ? '#7bd34a' : hp > 30 ? '#f0b73a' : '#e5483a';
  el.mag.textContent = cur.melee ? '—' : gun.reloading > 0 ? 'RELOAD' : gun.ammo;
  if (!cur.melee) setTxt('ammoSub', gunLoot() ? '/ ' + (inv.am[cur.ammo] | 0) : '/ ∞');          // Classic: the rounds you carry for this gun
  el.ammo.classList.toggle('low', !cur.melee && gun.ammo <= Math.ceil(cur.mag * 0.27));
  if (el.nades.textContent !== String(gun.nades)) el.nades.textContent = gun.nades;
  $('nadeBox').classList.toggle('none', gun.nades <= 0);
  setTxt('smokes', String(gun.smokes | 0)); $('smokeBox').classList.toggle('none', (gun.smokes | 0) <= 0);
  setTxt('molos', String(gun.molos | 0)); $('moloBox').classList.toggle('none', (gun.molos | 0) <= 0);
  el.sB.textContent = score[0]; el.sR.textContent = score[1];
  if (inGame) {
    el.timer.textContent = fmtTime(matchLeft);
    const px = Math.tan(curSpread(true)) / Math.tan(camera.fov * Math.PI / 360) * innerHeight / 2;
    el.cross.style.setProperty('--g', (3 + px).toFixed(1) + 'px');
    el.cross.style.opacity = P.alive ? (adsT < 0.5 ? 1 : 0) : 0;
    el.rdot.style.opacity = P.alive && !cur.scope && !cur.melee ? clamp((adsT - 0.75) / 0.2, 0, 1) : 0;
    $('scope').style.opacity = P.alive && cur.scope ? clamp((adsT - 0.75) / 0.2, 0, 1) : 0;
    drawMinimap();
    tlT -= dt; if (tlT <= 0) { updateTeamLists(); tlT = 0.25; }
    if (showBoard) { boardT -= dt; if (boardT <= 0) { el.board.innerHTML = '<h3>SCOREBOARD</h3>' + boardHTML(); el.board.style.display = 'block'; boardT = 0.3; } }
  }
  { const _f = camera.getWorldDirection(_lf), _u = _lu.set(0, 1, 0).applyQuaternion(camera.quaternion); Aud.listen(camera.position.x, camera.position.y, camera.position.z, _f.x, _f.y, _f.z, _u.x, _u.y, _u.z); }   // ears = the camera
  Post.render(dt);
}
const _lf = new THREE.Vector3(), _lu = new THREE.Vector3();
P.x = 0; P.z = S.spawnZ; P.alive = false;
requestAnimationFrame(frame);
window.__g = { NET, get rClock() { return rClock; }, P, camera, S, V, scene, get mapId() { return mapId; }, get selfChar() { return selfChar; }, gun, sfxShot, sfxReload, sfxStep, sfxWhiz, sfxBoom, sfxHeart, get sfxBuf() { return sfxBuf; }, get SFX() { return SFX; }, get lowS() { return lowS; }, startCook, cancelCook, throwNadeLocal, get cooking() { return cooking; }, get adsT() { return adsT; }, selectWeapon, get cur() { return curId; }, WEAPONS, get loadout() { return loadoutIds; }, get soldierLoaded() { return !!soldier; }, rebuildLobby() { for (const c of lobbyChars.values()) stage.remove(c.char.root); lobbyChars.clear(); refreshLobby(); }, RIFLE, P, remotes, info, get state() { return state; }, score, play,
  onMsg, loot, inv, get mode() { return mode; }, get zone() { return zone; }, zoneNow, doUse, useHeal, findUse, get useTgt() { return useTgt; }, get healing() { return healing; }, get reviving() { return reviving; }, get revivedBy() { return revivedBy; }, nextSpec, get specId() { return specId; }, FX, net: m => net(m) };
if (AUTO) { $('name').value = 'Tester'; play(); }
})();
