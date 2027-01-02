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
THREE.ColorManagement.enabled = false;               // colours in this code are given in linear space (V.lin), textures say themselves that they are sRGB
{ const C = THREE.ShaderChunk; C.bumpmap_pars_fragment = C.bumpmap_pars_fragment.replace('normalize( dFdx( surf_pos.xyz ) )', 'dFdx( surf_pos.xyz )').replace('normalize( dFdy( surf_pos.xyz ) )', 'dFdy( surf_pos.xyz )'); }   // bump strength in metres (as the two old maps were tuned), not per screen pixel
const LK = Math.PI;                                  // light strength: three used to multiply by pi itself, the current version does not
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
const scene = new THREE.Scene();
const V = Visuals.init({ touch: IS_TOUCH }), lin = V.lin;
V.setTheme('depot'); V.makeSky(scene); V.makeSnowfall(scene);
scene.fog = new THREE.Fog(V.fogColor.clone(), 60, 340);
const camera = new THREE.PerspectiveCamera(78, 1, 0.05, 900); Island.init({ V, renderer, touch: IS_TOUCH }); Real.init({ V, renderer, touch: IS_TOUCH }); V.real = Real; Arms.init({ lin, renderer });
 camera.rotation.order = 'YXZ'; scene.add(camera);
FX.init({ scene, camera, renderer, touch: IS_TOUCH });
/* graphics setting: 'high' = post-processing (bloom, vignette, MSAA; see post.js), 'medium' = plain rendering at a lower resolution (much cooler), 'low' = for weak computers
   (lower resolution still, no grass, smaller and rarer shadows). Phones always use low. */
let gfx = IS_TOUCH ? 'low' : 'medium'; try { const g = localStorage.getItem('tdm_gfx'); if (!IS_TOUCH && (g === 'low' || g === 'medium' || g === 'high')) gfx = g; } catch (e) {}
let fpsCap = 60;                                     // the other setting: 60 or 30 frames a second
const prMax = () => IS_TOUCH ? 1 : Math.min(devicePixelRatio, gfx === 'high' ? 1.5 : gfx === 'medium' ? 1.25 : 0.9);
renderer.setPixelRatio(prMax());
/* the shadow picture is not drawn anew for every frame (it is about a third of all the drawing): on High every frame, on Medium and phones every 2nd, on Low every 3rd */
renderer.shadowMap.autoUpdate = false; let shadowN = 0;
function shadowTick() { if (++shadowN >= (IS_TOUCH || gfx === 'medium' ? 2 : gfx === 'low' ? 3 : 1)) { shadowN = 0; renderer.shadowMap.needsUpdate = true; } }
Post.init(renderer, scene, camera, innerWidth, innerHeight, renderer.getPixelRatio());
const worlds = {};
const hemi = new THREE.HemisphereLight(lin(0xb9d2f0), lin(0x56603f), 0.9 * LK); scene.add(hemi);
const sun = new THREE.DirectionalLight(lin(0xfff0d6), 1.9 * LK);
sun.position.copy(V.SUN).multiplyScalar(1.4); sun.castShadow = true; sun.shadow.mapSize.set(IS_TOUCH ? 1024 : 2048, IS_TOUCH ? 1024 : 2048);
Object.assign(sun.shadow.camera, { left: -72, right: 72, top: 72, bottom: -72, near: 10, far: 260 }); sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.03;
scene.add(sun, sun.target);
/* the shadow box follows the player on big maps (snapped to whole texels so shadows do not shimmer) */
const oldSun = V.SUN.clone(), _sx = new THREE.Vector3(), _sy = new THREE.Vector3(), _st = new THREE.Vector3();
function updateSun() {
  if (V.theme.island || realOn()) {                  // a box around the spot in front of you, moved in whole shadow texels as the light sees them
    const R = IS_TOUCH ? 45 : 75, st = 2 * R / sun.shadow.mapSize.x * 4, up = Math.max(0, camera.position.y - S.heightAt(camera.position.x, camera.position.z) - 20);
    camera.getWorldDirection(_st); _st.y = 0; _st.normalize().multiplyScalar(R * 0.55).add(camera.position); _st.y = Math.min(camera.position.y, 6);
    const SN = V.theme.island ? Island.SUN : Real.sun(mapId); _sx.set(0, 1, 0).cross(SN).normalize(); _sy.copy(SN).cross(_sx); const a = Math.round(_st.dot(_sx) / st) * st - _st.dot(_sx), b = Math.round(_st.dot(_sy) / st) * st - _st.dot(_sy);
    _st.addScaledVector(_sx, a).addScaledVector(_sy, b); sun.target.position.copy(_st); sun.position.copy(_st).addScaledVector(SN, 130); sun.castShadow = up < 60; return;
  }
  const big = S.HALF > 70, tx = big ? Math.round(camera.position.x / 0.5) * 0.5 : 0, tz = big ? Math.round(camera.position.z / 0.5) * 0.5 : 0;
  sun.target.position.set(tx, 0, tz); sun.position.set(tx, 0, tz).addScaledVector(V.SUN, 1.4);
}
/* every map has its own sky, light and fog (see V.themes in visuals.js) */
const realBad = {}, realOn = id => !!V.theme.real && Real.ready(id || mapId);                    // Depot / Snow Valley with their photographed materials (real.js); before that, or without the files: the painted version
function applyTheme(id) {
  const t = V.setTheme(id), re = realOn(id) ? t.real : null; if (re) { Real.use(id, scene, re.sky); V.fogColor.setRGB(re.fog[0], re.fog[1], re.fog[2]).convertSRGBToLinear(); } else if (t.island) Island.kit.uSun.value = Island.SUN;
  scene.fog.color.copy(V.fogColor); scene.fog.near = (re || t).fog[3]; scene.fog.far = (re || t).fog[4];
  hemi.color.copy(lin(t.hemi[0])); hemi.groundColor.copy(lin(t.hemi[1])); hemi.intensity = (re ? re.hemi : t.hemi[2]) * LK;
  sun.color.copy(lin((re ? re.sun : t.sunLight)[0])); sun.intensity = (re ? re.sun : t.sunLight)[1] * LK;
  const isl = !!t.island || !!re, SN = re ? Real.sun(id) : Island.SUN, R = isl ? (IS_TOUCH ? 45 : 75) : 72, ms = IS_TOUCH || gfx === 'low' ? 1024 : isl && gfx === 'high' ? 4096 : 2048, sc = sun.shadow.camera;
  V.SUN.copy(isl ? SN : oldSun); if (isl) V.SUN.multiplyScalar(100); sun.position.copy(V.SUN).multiplyScalar(1.4); sun.target.position.set(0, 0, 0); V.rays = re ? re.rays : isl ? t.rays : 0.8; V.glowBase = isl ? 0 : 0.6; if (V.skyU) V.skyU.sunDir.value.copy(V.SUN).normalize();
  Object.assign(sc, { left: -R, right: R, top: R, bottom: -R, near: 10, far: 260 }); sc.updateProjectionMatrix(); sun.castShadow = true; sun.shadow.normalBias = isl ? 0.05 : 0.03;
  if (sun.shadow.mapSize.x !== ms) { sun.shadow.mapSize.set(ms, ms); if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; } }
  renderer.shadowMap.needsUpdate = true;
  camera.near = isl ? 0.08 : 0.05; camera.far = t.island ? 14000 : 900; camera.updateProjectionMatrix();
  Post.setLook(re ? re.post : isl ? { bloom: [0.22, 0.55, 2.6], vig: 0.2, sat: 1.1, con: 0.12, steady: true } : {});
  islandLook();
  renderer.toneMappingExposure = (re || t).exposure; V.snowfall.pts.visible = t.snow; FX.setSnow(t.snow);
}
/* the photographed sky and its light, once the files are there (until then the painted sky) */
function islandLook() { const on = !!V.theme.island && Island.ready && worlds.stmartin, re = realOn() && V.theme.real; if (V.sky) V.sky.visible = !on && !re; if (V.sunGlow) V.sunGlow.visible = !V.theme.island && !re; if (Real.sky) Real.sky.visible = !!re; if (Island.sky) Island.sky.visible = !!on; scene.environment = on ? Island.env : re ? Real.env(mapId) : null; scene.environmentIntensity = re ? re.env : 0.9; if (V.theme.island) hemi.intensity = V.theme.hemi[2] * LK * (on ? 1 : 7); }
/* god rays: a CSS light-shaft overlay anchored on the sun's screen position (desktop only; blocked sun = faint) */
const raysEl = $('rays'), _rp = new THREE.Vector3(), _rd = new THREE.Vector3(), _rs = new THREE.Vector3(); let raysA = 0, raysRot = 0;
function updateRays(dt, on) {
  if (IS_TOUCH || !raysEl) return;
  if (gfx !== 'high') { raysA = 0; if (raysEl.style.opacity !== '0') raysEl.style.opacity = '0'; return; }          // a full-window CSS layer redrawn every frame: High only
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
addEventListener('resize', resize); resize(); Post.enable(gfx === 'high'); Island.low = gfx === 'low';

/* ================= WORLD ================= */
/* One group per map, built the first time that map is played (Shared and the theme must already be switched to it: setMapId). `world` is the group of the current map. */
let world = null, mapId = null;
function buildWorld(id) {
  const g = new THREE.Group(); scene.add(g);
  if (V.theme.island) { Island.build(g, scene); return g; }
  if (realOn(id)) { Real.build(g, id); return g; }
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
  if (V.theme.island && !Island.ready) { loadIsland(); wantWorld = true; return; }                      // the files are still coming: loadIsland calls this again
  if (V.theme.real && !Real.ready(id) && !realBad[id]) { loadReal(id); wantWorld = true; return; }
  wantWorld = false; if (world) world.visible = false;
  world = worlds[id] || (worlds[id] = buildWorld(id)); world.visible = true; if (V.theme.island) islandLook();
}
let wantWorld = false, islLoading = false;
/* ---- loading screen: the picture of the map over the whole window while its files come, the world is built and drawn once (so START does not stall later).
   Seen in the lobby and in a match. When the page opens (boot) it has its own picture and stays until the home screen is complete: map, soldier, first frames.
   On the home screen another map loads quietly and the background changes once, when everything is there (homeMapTo). ---- */
const TIPS = ['Teammates always have a badge on the screen, even through walls.', 'Hold a grenade to cook it: it blows up sooner after the throw.', 'Lean around a corner and you show much less of yourself.', 'Smoke hides you: nobody sees your name through it.', 'Stand close to a window and jump to climb through.', 'On Saint Martin you can jump over the railing of a balcony.',
  'Shots to the head hurt most.', 'Middle click marks a place or an enemy for your team.', 'Stand still before you shoot: moving spreads your shots.', 'A knocked teammate can be revived: stay next to them and hold the use key.'];
/* the keys as they are set right now; somebody who is here for the first time sees these first */
const keyTips = () => { const K = a => Binds.key(a); return [`Move with ${['fwd', 'left', 'back', 'right'].map(K).join(' ')}, run with ${K('sprint')}, jump with ${K('jump')}.`, `${K('crouch')} crouches, ${K('prone')} lies down. Both make your shots steadier.`, `${K('reload')} reloads. The right mouse button aims.`,
  `Hold ${K('nade')} for a grenade, ${K('smoke')} for smoke or ${K('molo')} for a molotov, then click to throw it.`, `${K('use')} picks up a gun. Hold it next to a knocked teammate to revive them.`, `${K('leanL')} and ${K('leanR')} lean around corners.`, 'All keys can be changed in the settings.']; };
let loadId = null, warm = 0, warmDone = null, tipN = 0, cold = 0; try { if (localStorage.getItem('tdm_seen')) tipN = Math.random() * 99 | 0; } catch (e) {}
const warmed = new Set();                              // maps that were drawn once already, so entering them does not stall
const nextTip = () => { const l = IS_TOUCH ? TIPS : [...keyTips(), ...TIPS]; return l[tipN++ % l.length]; };
const pic = (id, small) => `vendor/ui/${id}${small ? '-s' : ''}.webp`;
function loadShow(id) {
  const box = $('islLoad'); if (loadId === id && !box.classList.contains('done')) return; loadId = id; box.classList.remove('done', 'err'); $('ldGo').hidden = true;
  if (!boot) loadPic(id); $('ldTip').textContent = nextTip(); loadBar(0);
}
function loadPic(id) {
  $('ldBg').style.backgroundImage = `url(${pic(id)}),url(${pic(id, true)})`; $('ldName').textContent = S.MAP_INFO[id].name; $('ldTag').textContent = S.MAP_INFO[id].tag;
}
function loadBar(p) { $('islBar').style.width = (p * 100).toFixed(0) + '%'; $('ldPct').textContent = p >= 1 ? (boot ? 'Almost ready' : 'Building the map') : Math.floor(p * 100) + '%'; }
function loadHide(id) { if (mapId !== id) return; if (boot) { bootMap = true; bootEnd(); } else $('islLoad').classList.add('done'); }
/* the page has opened: the map and the soldier are there. A few more frames behind the picture, then it fades out */
let boot = true, bootMap = false, modelDone = false;
function bootEnd() { if (!boot || !bootMap || !modelDone) return; let n = 5; const f = () => { if (n--) requestAnimationFrame(f); else if (boot) { $('islLoad').classList.add('done'); bootOff(); } }; f(); }
function bootOff() { if (!boot) return; boot = false; $('ldGo').hidden = true; $('islLoad').classList.remove('boot'); if (!$('islLoad').classList.contains('done') && loadId) loadPic(loadId); initAudio(); }
setTimeout(() => { if (boot && $('ldGo').hidden) { $('ldGo').textContent = 'Continue without waiting'; $('ldGo').hidden = false; } }, 25000);          // a slow connection: nobody has to sit here
$('ldGo').onclick = () => { if ($('islLoad').classList.contains('err')) location.reload(); else { $('islLoad').classList.add('done'); bootOff(); } };
/* the files are there (or failed): build the world behind the loading screen, draw it for a few frames, then lift the curtain */
function finishLoad(id) {
  loadBar(1); setTimeout(() => {
    if (mapId !== id) return; if (V.theme.real && !realBad[id]) { applyTheme(id); buildStage(id); }
    const lob = state === 'lobby' || (boot && state !== 'playing'); useWorld(id); if (lob) { warm = 5; warmDone = () => { warmed.add(id); loadHide(id); }; } else setTimeout(() => loadHide(id), 60);
  }, 60);
}
setInterval(() => { if (!$('islLoad').classList.contains('done') && !$('islLoad').classList.contains('err')) $('ldTip').textContent = nextTip(); }, 5000);
/* ~10 MB of textures and models for Depot or Snow Valley; if they can't be fetched the painted map is used */
const isIsl = id => id === 'stmartin', fetching = {}, fetched = {}, mapHere = id => isIsl(id) ? Island.ready : Real.ready(id) || !!realBad[id];          // mapHere = the files of this map are complete
function fetchMap(id) {                               // the files of one map, asked for once, whoever needs them. Whoever is waiting for them sees how far it is
  const p = v => { fetched[id] = v; if (mapId === id) loadBar(v * 0.99); else if (soon === id) soonText(); };
  return fetching[id] || (fetching[id] = isIsl(id) ? Island.load(p) : Real.load(id, p).then(() => { Real.materials(id); }, e => { console.warn('map files', e); realBad[id] = true; }));
}
const realBusy = {};
function loadReal(id) {
  if (mapId === id) { loadShow(id); loadBar((fetched[id] || 0) * 0.99); } if (realBusy[id]) return; realBusy[id] = true;
  fetchMap(id).then(() => { realBusy[id] = false; if (mapId === id) finishLoad(id); });
}
function loadIsland() {                               // ~20 MB of textures and models, fetched when somebody picks the map
  if (!Island.ready) { loadShow('stmartin'); loadBar((fetched.stmartin || 0) * 0.99); } if (islLoading) return; islLoading = true;
  fetchMap('stmartin').then(() => { if (V.theme.island) finishLoad('stmartin'); }).catch(e => { console.warn('island files', e); $('islLoad').classList.add('err'); $('ldTip').textContent = 'The map could not be loaded. Check the connection and try again.'; $('ldPct').textContent = ''; $('ldGo').textContent = 'Try again'; $('ldGo').hidden = false; });
}

/* another map for the home screen: the old background stays until the new map is complete, then it changes once */
let soon = null;                                       // the map the home screen is waiting for
function homeMapTo(id) {
  if (boot || id === mapId || mapHere(id)) { soon = null; setMapId(id); return; }
  if (soon === id) return; soon = id; const done = () => { if (soon !== id) return; soon = null; if (state === 'menu') { setMapId(id); refreshHome(); } }; fetchMap(id).then(done, done);
}
const soonPct = () => soon ? `, loading ${Math.floor((fetched[soon] || 0) * 100)}%` : '';
function soonText() { const e = $('modeBtn').querySelector('small'); if (e && state === 'menu') e.textContent = e.dataset.t + soonPct(); }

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
  mapId = id; S.setMap(id); applyTheme(id); buildStage(id); mmImg = null; document.body.classList.toggle('island', !!V.theme.island || !!V.theme.real); warm = 0;
  if (V.theme.island ? !Island.ready : V.theme.real && !Real.ready(id) && !realBad[id]) V.theme.island ? loadIsland() : loadReal(id); else if (!worlds[id]) { loadShow(id); finishLoad(id); } else $('islLoad').classList.add('done');
  if (world && world.visible) useWorld(id);
}
let mmImg = null;
/* what START plays: chosen on the home screen and kept on this device. map 'any' = wherever people are; the home screen then shows one of the mode's maps, which is also used for a new room */
const choice = { mode: S.MODE.classic ? 'classic' : S.MODES[0].id, size: 4, map: 'any' };
try { const o = JSON.parse(localStorage.getItem('tdm_pick') || 'null'); if (o && S.MODE[o.mode]) { choice.mode = o.mode; if ([1, 2, 4].includes(o.size)) choice.size = o.size; if (S.MAP_INFO[o.map]) choice.map = o.map; } } catch (e) {}
const anyMap = {}; for (const m of S.MODES) anyMap[m.id] = m.maps[Math.random() * m.maps.length | 0];
/* your party (see "friends and party" below). Somebody in the party of another player sees and plays what the leader chose */
const PT = { ws: null, tries: 0, t: 0, off: false, friends: null, ok: 1, asks: [], sent: [], met: [], members: [], choice: null, invites: [], go: null, sure: '', note: 0, moreAsks: 0, count: 0, look: false, online: null, room: 0 };
const ptMe = () => PT.members.find(m => m.me), follows = () => !!ptMe() && !ptMe().lead, pick = () => follows() && PT.choice && S.MODE[PT.choice.mode] ? PT.choice : choice;
const homeMap = (c = pick()) => S.MODE[c.mode].maps.includes(c.map) ? c.map : S.MODE[c.mode].maps.includes(c.show) ? c.show : anyMap[c.mode];
const mapName = id => S.MAP_INFO[id].name.toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
setMapId(homeMap());

/* ================= AUDIO ================= */
let AC = null, noiseBuf = null, sfxBuf = null, SFX = null, pingBuf = null;      // sfxBuf = every recorded sound in one buffer, SFX = where each piece is (see tools/build-sfx.mjs)
function initAudio() {
  if (AC) { if (AC.state === 'suspended') AC.resume(); return; }
  try {
    AC = new (window.AudioContext || window.webkitAudioContext)(); Aud.init(AC); applyAudioPrefs();
    Aud.setOcclusion(w => !hasLOS(camera.position.x, camera.position.y, camera.position.z, w.x, w.y, w.z));   // a wall between you and a sound muffles it
    Assets.get('vendor/sound/ping.mp3').then(r => r.arrayBuffer()).then(b => new Promise((res, rej) => AC.decodeAudioData(b, res, rej))).then(b => { pingBuf = b; }).catch(() => {});   // the voice line for a ping (until it is loaded the chime plays)
    noiseBuf = AC.createBuffer(1, AC.sampleRate * 0.6, AC.sampleRate); const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    Promise.all([Assets.get('vendor/sound/sfx.json').then(r => r.json()), Assets.get('vendor/sound/sfx.mp3').then(r => r.arrayBuffer()).then(b => new Promise((res, rej) => AC.decodeAudioData(b, res, rej)))]).then(([man, buf]) => {
      const d = buf.getChannelData(0); let k = 0; while (k < d.length && Math.abs(d[k]) < 0.4) k++;          // every decoder shifts mp3 audio a little: the click at the start tells how much
      man.d = k < d.length ? Math.max(0, k / buf.sampleRate - man.marker) : 0; SFX = man; sfxBuf = buf;
    }).catch(() => {});                                                      // until it is loaded (or if it is missing) the synthesised sounds play
  } catch (e) { AC = null; }
}
/* ---- music on the home screen, in the room list and in the lobby: "Prepare to Fight" by Basil (CC0). Browsers only allow sound after the first click or key, so it starts there.
   It is fetched after the home screen is complete. Quieter while somebody is in voice chat, silent in a match and when the page is not visible ---- */
const Music = { el: null, g: null, vol: 0.5, asked: false, now: 0 }; try { const v = parseFloat(localStorage.getItem('tdm_music')); if (v >= 0 && v <= 1) Music.vol = v; } catch (e) {}
function musicTick() {
  const want = !boot && (atHome() || state === 'rooms' || state === 'lobby') && !document.hidden && AC && AC.state === 'running' ? Music.vol * aPrefs.vol * (Voice.on ? 0.25 : 1) : 0, M = Music;
  if (want && !M.asked) { M.asked = true; Assets.get('vendor/sound/lobby.mp3').then(r => { if (!r.ok) throw new Error(r.status); return r.blob(); }).then(b => { const el = new Audio(URL.createObjectURL(b)); el.loop = true; M.g = AC.createGain(); M.g.gain.value = 0; AC.createMediaElementSource(el).connect(M.g); M.g.connect(AC.destination); M.el = el; }).catch(e => console.warn('music', e)); }
  if (!M.el) return; if (M.el.currentTime > 121.3) M.el.currentTime = 0;          // (the file ends with a moment of silence)
  if (want !== M.now) { M.g.gain.setTargetAtTime(want, AC.currentTime, want > M.now ? 0.5 : 0.18); M.now = want; M.off = performance.now(); if (want) M.el.play().catch(() => { M.now = 0; }); }
  if (!want && !M.el.paused && performance.now() - M.off > 1200) M.el.pause();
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
let state = 'menu';              // menu | connecting | waiting (START is looking for people) | rooms | lobby | playing | ended
const atHome = () => state === 'menu' || state === 'connecting' || state === 'waiting';
function setState(v) { state = v; if (boot && (v === 'playing' || v === 'lobby')) bootOff(); document.body.dataset.state = v; if ((v === 'rooms' || v === 'menu' || v === 'connecting') && Voice.on) Voice.leave(); }
let locked = AUTO || IS_TOUCH, ws = null, myId = -1, myTeam = 0, ep = 0;
let clockOff = 0, clockInit = false, matchLeft = 300, nextIn = 0, targetScore = 30;
const score = [0, 0];
const info = new Map();          // id -> {name,team,bot,k,kills,deaths}   k = logged in with Khelowar
const khMark = e => (e.k ? '<i class="kh" role="img" aria-label="Logged in with Khelowar" title="Logged in with Khelowar"></i>' : '');      // a guest can type any name, this mark cannot be typed
const remotes = new Map();       // id -> render proxy of another player/bot
const P = { x: 0, y: 0, z: 0, vx: 0, vz: 0, vy: 0, yaw: 0, pitch: 0, r: 0.4, h: 1.8, eye: 1.65, hp: 100, alive: false, onGround: true, crouch: false, prone: false, respawnT: 0, shots: 0, hits: 0, hs: 0, team: 0, lean: 0, knocked: false };
let lastKillerName = '';
/* ---- game mode. the table is MODES in shared.js. 'quick' = TDM (respawn, every weapon, first to 30). 'rounds' = Round Based (one life per round, first to 3, knock + revive, medkits).
   'classic' = Classic: battle royale on the island (squads of four jump from a plane with empty hands, loot, shrinking zone, the last squad wins) ---- */
let sqSize = 4;                                                       // Classic: how many people a team has (1 solo, 2 duo, 4 squad), chosen in the lobby
let mode = 'quick', roundNo = 0, roundPost = false, zone = null, cOpt = { gl: 0, zn: 0 };   // cOpt (server switches): gl = Classic guns lie on the ground (start with fists, ammo counted), zn = shrinking zone
const tac = () => S.MODE[mode].oneLife, br = () => S.MODE[mode].br;       // tac: one life, knock + revive, medkits · br: the battle royale
const gunLoot = () => tac() && !!cOpt.gl;      // zone: {a:[x,z,r] now, b:[x,z,r] next, s/e: server time it shrinks from a to b, dps}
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
  t = tex.clone(); t.source = new THREE.TextureSource(c); t.needsUpdate = true; redMaps.set(tex, t); return t;       // (its own source: a cloned texture shares the picture with the original)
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
    Assets.load(new THREE.GLTFLoader(), 'vendor/Soldier.glb').then(g => {
      soldier = g;
      const swat = Assets.load(new THREE.GLTFLoader(), 'vendor/Swat.glb').then(m => { teamModel[0] = teamModel[1] = m; }, () => {});
      const an = Assets.get('vendor/anims.json').then(r => r.json()).then(A => { extraClips = buildClips(A); }).catch(() => {});      // without the file the soldier still works (old Idle/Walk/Run)
      Promise.all([swat, an]).then(() => res(true));
    }, () => res(false));
  } catch (e) { res(false); }
});
const rmCache = {};
function rm(col, metal = 0.2, rough = 0.6) { const k = col + '_' + metal + '_' + rough; return rmCache[k] || (rmCache[k] = new THREE.MeshStandardMaterial({ color: lin(col), metalness: metal, roughness: rough })); }
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
/* the weapons themselves are made in arms.js */
function makeWeapon(id, shadow = true) {
  const g = Arms.build(id, shadow), u = g.userData;
  const flash = FX.makeFlash(id === 'shotgun' || id === 'sniper' ? 0.06 : 0.045);
  flash.position.set(0, 0.004, u.muzzle); flash.visible = false; g.add(flash); u.flash = flash;
  return Post.fast(g);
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
  let wg = null, curW = '', held = 0, pose = 0, downed = false;
  const applyHeld = () => { if (!wg) return; const off = (cast > 0.3 || (held && !OV.throw)) && !(OV.throw && wg.userData.grip.l); for (const c of wg.children) if (c !== wg.userData.flash) c.visible = !off; };      // a gun stays in the left hand while the right one throws; a knife or a pan is put away
  const tcol = team === 0 ? 0x2f7bff : 0xff3322, bandM = new THREE.MeshBasicMaterial({ color: tcol, fog: false }), bands = [];
  for (const bn of ['mixamorigLeftArm', 'mixamorigRightArm']) {       // bright team armbands (geometry in cm: bone space)
    const arm = model.getObjectByName(bn); if (!arm) continue;
    const r = (own && own.scene.userData.band) || 10;
    const band = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 6.5, 14), bandM); band.position.y = 13; arm.add(band); bands.push(band);
  }
  const mixer = new THREE.AnimationMixer(model), act = {};
  for (const c of soldier.animations) if (c.name === 'Idle' || c.name === 'Walk' || c.name === 'Run') act[c.name] = mixer.clipAction(own ? ownClip(c, own) : c);
  for (const c of extraClips) { const a = mixer.clipAction(own ? ownClip(c, own) : c); if (!c.userData.loop) { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; } act[c.name] = a; }
  const RUN = act.run ? 'run' : 'Run';                                                   // the Mixamo rifle run if it is there, else the glTF one
  const rich = !!(act.death && act.prone_idle && act.crouch_idle && act.idle);        // the full set of Mixamo animations is there
  /* a short move of the upper body (punch, grab) laid over whatever the legs do: the bones are put back before the next frame of the normal animation */
  const OV = {}, ovSave = []; let ov = null;
  const hipB = model.getObjectByName('mixamorigHips'), ovHip = {}, _oq = new THREE.Quaternion();
  for (const n of ['punch', 'pickup', 'throw', 'prone_throw']) if (act[n]) { ovHip[n] = act[n].getClip().tracks.find(t => t.name === 'mixamorigHips.quaternion').createInterpolant(); OV[n] = act[n].getClip().tracks.filter(t => /(Spine\d?|Neck|Head|Shoulder|Arm|Hand)\.quaternion$/.test(t.name) || (/throw/.test(n) && /RightHand/.test(t.name))).map(t => ({ b: model.getObjectByName(t.name.slice(0, -11)), f: t.createInterpolant(), low: /Spine\.q/.test(t.name), arm: /(Shoulder|Arm|Hand\w*)\.q/.test(t.name) })).filter(q => q.b); }
  const ovUndo = () => { for (let i = ovSave.length - 1; i >= 0; i--) ovSave[i][0].quaternion.copy(ovSave[i][1]); ovSave.length = 0; };      // backwards: a bone can be in the list twice
  const ovPose = (n, t, w, armsOnly) => { for (const o of OV[n]) { if (armsOnly && !o.arm) continue; ovSave.push([o.b, o.b.quaternion.clone()]); _oq.fromArray(o.f.evaluate(t)); if (o.low) _oq.premultiply(_q1.fromArray(ovHip[n].evaluate(t))).premultiply(_q1.copy(hipB.quaternion).invert()); o.b.quaternion.slerp(_oq, w); } };      // (the lean of the clip's hips goes into the spine: the real hips belong to the legs)
  /* The clips only know straight ahead, back, left and right (walking: ahead and back; crouched: ahead, back and left). To go any way in between, the hips and legs are turned
     to where the body really goes, and the spine turns back by the same angle, a third in each of its three joints, so chest and gun keep pointing ahead. Without this the
     feet slide over the ground. */
  const spineB = ['Spine', 'Spine1', 'Spine2'].map(n => model.getObjectByName('mixamorig' + n)).filter(Boolean), hipsFrame = new THREE.Quaternion(), _sr = new THREE.Quaternion(), _st1 = new THREE.Quaternion(), _sax = new THREE.Vector3();
  const RUNS = { [RUN]: 0, run_right: Math.PI / 2, run_back: Math.PI, run_left: -Math.PI / 2 };                  // where the legs of a clip go, seen from the chest (right = +)
  const WAYS = { ...RUNS, Walk: 0, walk_back: Math.PI, crouch_walk: 0, crouch_walk_back: Math.PI, crouch_strafe_left: -Math.PI / 2 }, wrapA = a => Math.atan2(Math.sin(a), Math.cos(a));
  const runClip = a => Math.abs(a) < 1.4 ? RUN : a > 0 && a < 1.95 ? 'run_right' : a < 0 && a > -2.75 ? 'run_left' : 'run_back';      // (not even: in the clips to the side the hips are already turned to the right)
  let steer = 0, steerT = 0, way = 0, backing = false, still = 9, slow = 9, going = 0, bodyYaw = 0;
  if (hipB) { root.updateMatrixWorld(true); hipB.parent.getWorldQuaternion(hipsFrame).premultiply(root.getWorldQuaternion(_st1).invert()); }
  const turnBone = (b, ang) => { ovSave.push([b, b.quaternion.clone()]); _sax.set(0, 1, 0).applyQuaternion(_st1.copy(_sr).invert()); b.quaternion.premultiply(_st1.setFromAxisAngle(_sax, ang)); _sr.multiply(b.quaternion); };
  const steerLegs = dt => {
    const y = root.rotation.y, d = Math.atan2(Math.sin(y - bodyYaw), Math.cos(y - bodyYaw)); bodyYaw = y; if (steerT && Math.abs(d) < 0.5) steer = clamp(steer + d, -2, 2);      // the body turns, the legs go on to where they were going
    steer += (steerT - steer) * Math.min(1, dt * 14); if (Math.abs(steer) < 0.01 || !hipB || spineB.length < 3) return; _sr.copy(hipsFrame); turnBone(hipB, -steer); for (const b of spineB) turnBone(b, steer / 3); };
  /* empty hands: the fists are up in front of the chin, the way the punch starts, instead of holding a gun that is not there */
  let guard = 0; const guarding = () => curW === 'fists' && !!OV.punch && !!OV.punch.length && !downed && pose !== 2 && !ch.loose;
  const ovDraw = dt => { if (!ov) return; ov.t += dt; const u = ov.t / ov.d; if (u >= 1) { ov = null; return; } ovPose(ov.n, ov.a + (ov.b - ov.a) * u, Math.min(1, u / 0.18, (1 - u) / 0.25), false); };
  /* grenades: while the pin is pulled (held: 1 frag, 2 smoke, 3 molotov) the right arm goes back with it, toss() swings it out. step: 0-1 arm goes back, 1-2 swing, 2-3 follow through; cast = how much of the body follows the clip */
  let cast = 0, step = 0, tossing = false; const handB = model.getObjectByName('mixamorigRightHand'), inHand = [];
  const showNade = k => {
    if (k && !inHand[k] && handB) { const g = nadeModel(k), u = 1 / handB.getWorldScale(_v1).x; g.scale.setScalar(u * NADE_HAND[k][0]); g.position.set(NADE_HAND[k][1] * u, NADE_HAND[k][2] * u, NADE_HAND[k][3] * u); g.rotation.set(NADE_HAND[k][4], 0, NADE_HAND[k][5]); g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } }); handB.add(g); inHand[k] = g; }
    inHand.forEach((g, i) => { g.visible = i === k; });
  };
  const throwDraw = (dt, alive) => {
    if (!alive || downed || ch.loose || ch.force || !OV.throw) { if (cast || tossing) { cast = step = 0; tossing = false; applyHeld(); } showNade(alive && !downed && !ch.loose ? held : 0); return; }
    if (tossing) { step += dt / (step < 2 ? 0.1 : 0.45); if (step >= 3) { tossing = false; step = 0; } } else if (held) step = Math.min(1, step + dt / 0.3);
    const on = tossing ? step < 2.5 : held > 0, was = cast; cast = clamp(cast + (on ? tossing ? 20 : 7 : -5) * dt, 0, 1); if (!cast && !(held && !tossing)) { step = 0; tossing = false; }
    if (cast !== was) applyHeld(); showNade(tossing ? 0 : held);
    if (cast > 0) { const n = pose === 2 && OV.prone_throw ? 'prone_throw' : 'throw', C = THROW[n], i = Math.min(2, step | 0); ovPose(n, C[i] + (C[i + 1] - C[i]) * (step - i), cast * cast * (3 - 2 * cast), false); }
  };
  let cur = null, curName = '', clock = 0, runStartAt = -9, gunDown = false, gunV = 0;
  const play = (n, fade = 0.2) => {
    const nx = act[n]; if (!nx || nx === cur) return; nx.reset().fadeIn(fade).play();
    if (cur && WAYS[n] !== undefined && WAYS[curName] !== undefined) { const u = cur.time / cur.getClip().duration; nx.time = (Math.abs(wrapA(WAYS[n] - WAYS[curName])) > 1.8 ? 1 - u : u) * nx.getClip().duration; }      // go on with the same foot: in all of these the left one is on the ground halfway (the other way round: the same step, backwards)
    if (cur) cur.fadeOut(fade); cur = nx; curName = n;
  };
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
    setHeld(k) { if (k === held) return; held = k; applyHeld(); },               // the grenade in the hand (0 = none)
    toss() { tossing = true; step = 1; },
    setKnocked(on) { if (on === downed) return; downed = on; pivot.visible = !on; },   // knocked down: no weapon, the arms are left to the crawl animation
    hit(f) { for (const m of bodyMats) m.emissive.copy(m.userData.base).lerp(HIT_C, f); },      // f 1 -> white flash, 0 -> normal
    rich, get anim() { return curName; }, force: '',
    move(n) { const C = MOVES[n]; if (OV[n] && OV[n].length && pose === 0 && !downed && !(ov && ov.n === n && ov.t < ov.d * 0.6)) ov = { n, t: 0, a: C[0], b: C[1], d: C[2] }; },      // 'punch' / 'pickup'
    get busy() { return !!ov; },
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
      still = speed < 0.3 ? still + dt : 0; slow = speed < 2.5 ? slow + dt : 0;            // (changing direction passes through 0 for a moment: that is not standing still, and not walking)
      let w, rev = false; steerT = 0;                                       // rev = the clip runs backwards
      if (ch.force && alive && act[ch.force]) w = ch.force;                // (falling from the plane)
      else if (!alive) w = pose === 2 ? 'prone_idle' : 'death';                 // someone who died lying down just stays down
      else if (air && pose === 0) w = 'jump';
      else if (downed && act.knock_crawl) { w = 'knock_crawl'; rev = fwd < -0.2; }               // knocked: on hands and knees (held still when not moving)
      else if (reloadT > 0 && speed < 1 && !air && act[pose === 2 ? 'prone_reload' : pose === 1 ? 'crouch_reload' : 'reload']) w = pose === 2 ? 'prone_reload' : pose === 1 ? 'crouch_reload' : 'reload';   // standing still: the reload animation (moving: just the walk)
      else if (still > 0.1 || (speed < 0.3 && /idle$/.test(curName))) w = pose === 2 ? 'prone_idle' : pose === 1 ? 'crouch_idle' : 'idle';
      else if (pose === 2) { w = 'prone_crawl'; rev = fwd < -0.2 && -fwd > Math.abs(side); }
      else {
        if (speed >= 0.3) going = Math.atan2(side, fwd); const a = going, ad = Math.abs(a), from = q => Math.atan2(Math.sin(a - q), Math.cos(a - q)); let to = 0;      // a = where the body goes, seen from where it looks (right = +); to = where the clip goes
        if (pose === 1) {                                                                                                   // 60 deg either side of forward = forward, behind = backwards, between = sideways (to the right: the clip to the left, backwards; the one to the right is far too slow)
          if (ad < 1.05) w = 'crouch_walk'; else if (ad > 2.1) { w = 'crouch_walk_back'; to = Math.PI; } else { w = 'crouch_strafe_left'; rev = a > 0; to = a > 0 ? Math.PI / 2 : -Math.PI / 2; }
        } else {
          if (RUNS[curName] !== undefined || curName === 'run_start' ? slow < 0.15 : speed > 3) { w = runClip(a); if (w !== curName && (runClip(wrapA(a + 0.15)) === curName || runClip(wrapA(a - 0.15)) === curName)) w = curName; to = RUNS[w]; }      // running: a clip for each side (kept a little longer, so it does not flicker between two)
          else {
            backing = ad > 2.0 || (ad > 1.15 && Math.abs(from(Math.PI) - steer) < Math.abs(a - steer) - (backing ? -0.3 : 0.3));      // walking sideways: forwards or backwards, whichever needs the smaller turn of the hips (left, right, left: the legs just change direction)
            w = 'Walk'; if (backing) { to = Math.PI; if (ad < 2.2) rev = true; else w = 'walk_back'; }      // the same clip played backwards: going left, right, left it never has to change to another one
          }
        }
        { const d = wrapA(to - way), k = Math.abs(d) > 1.8 || WAYS[curName] === undefined ? d : clamp(d, -8 * dt, 8 * dt); way += k; if (k !== d) steer = wrapA(steer - k); }      // from one clip to the next one beside it: the hips turn along while the clips fade into each other (0.2 s)
        steerT = wrapA(a - way);
        if (w === RUN && !rev && act.run_start) {                                                                                   // breaking into a sprint: the "idle to running" start, then the run loop
          if (curName === 'run_start') { if (cur.time < cur.getClip().duration - 0.05) w = 'run_start'; }
          else if (RUNS[curName] === undefined && speed > 3.6 && clock > runStartAt + 3) { w = 'run_start'; runStartAt = clock; }
        }
      }
      clock += dt; play(w, w === 'death' ? 0.08 : 0.2);
      if (cur) { const sp = (cur.getClip().userData || {}).speed; cur.timeScale = !alive ? (w === 'prone_idle' ? 0 : 1.7) : w === 'fly' ? 1 : w === 'knock_crawl' ? (speed < 0.2 ? 0 : clamp(speed / sp, 0.5, 2.4)) : reloadT > 0 && /reload$/.test(w) ? clamp(cur.getClip().duration / reloadT, 0.5, 4) : sp > 0.2 ? clamp(speed / sp, RUNS[w] !== undefined ? 0.4 : 0.5, w === 'walk_back' ? 2.8 : 2.4) : w === 'Walk' ? clamp(speed / 1.6, 0.6, 1.9) : w === 'Run' ? clamp(speed / 4.4, 0.7, 1.6) : 1; if (rev && alive) cur.timeScale = -cur.timeScale; }
      ovUndo(); mixer.update(dt); steerLegs(dt);
      guard = alive ? clamp(guard + (guarding() ? dt : -dt) * 6, 0, 1) : 0; if (guard > 0) ovPose('punch', MOVES.guard, guard, pose !== 0);
      if (alive && pose === 0) ovDraw(dt); else ov = null;
      throwDraw(dt, alive);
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
      let rx = -pitch + (swing > 0 && curW !== 'fists' ? swingAng(swing) : 0);
      const reach = wg ? wg.userData.muzzle - wg.position.z : 0;
      if (room < reach) rx = Math.max(rx, Math.acos(clamp(room / reach, 0, 1)));
      const free = cast * cast * (3 - 2 * cast); if (free > 0) rx += (GUN_LOW - rx) * free;                 // throwing: the gun hangs in the left hand
      pivot.rotation.set(rx, 0, 0); root.updateMatrixWorld(true);
      if (free > 0 && wg && wg.userData.grip.l && curW !== 'fists') { const L = arms.find(a => a.side < 0); if (L) { root.worldToLocal(L.hand.getWorldPosition(_v1)); root.worldToLocal(wg.localToWorld(_v2.copy(L.local))); pivot.position.addScaledVector(_v1.sub(_v2), free); pivot.updateMatrixWorld(true); } }
      root.getWorldQuaternion(_rq);
      for (const arm of arms) {
        if (ov && (ov.n === 'punch' || curW === 'fists' || arm.side === MOVES.pickup[3])) continue;          // this arm belongs to the punch / the grab
        if (guarding()) continue;                                                   // empty hands: nothing to hold on to
        if (!arm.local || (freeHand && arm.side < 0 && curName.endsWith('reload'))) continue;
        const own = arm.side > 0 ? free : 0; if (own >= 1) continue; if (own > 0) { _t1.copy(arm.up.quaternion); _t2.copy(arm.fore.quaternion); }      // (the right arm throws)
        arm.grip.copy(arm.local); wg.localToWorld(arm.grip);
        solveArm(arm, _pole.set(arm.side * 0.7, -1, 0.3).applyQuaternion(_rq));
        if (own > 0) { arm.up.quaternion.slerp(_t1, own); arm.fore.quaternion.slerp(_t2, own); }
      }
    },
  };
  const bn = n => model.getObjectByName('mixamorig' + n);
  const arms = [['Right', 1, new THREE.Vector3(0, -0.08, -0.06)], ['Left', -1, new THREE.Vector3(0, -0.045, 0.27)]]
    .map(([n, side, local]) => ({ up: bn(n + 'Arm'), fore: bn(n + 'ForeArm'), hand: bn(n + 'Hand'), side, local, grip: new THREE.Vector3() }))
    .filter(a => a.up && a.fore && a.hand);
  ch.setWeapon('rifle');
  root.userData.char = ch; ch.bands = bands; return ch;
}
const MOVES = { guard: 0.2, punch: [0.1, 0.9, 0.5], pickup: [0.12, 1.1, 0.8, 1] };          // part of the clip [from, to], how long it takes, the arm that lets go of the gun
const THROW = { throw: [0.1, 0.55, 0.8, 1.25], prone_throw: [0.1, 0.52, 0.75, 1.25] }, GUN_LOW = -0.55;      // moments in the clip: arm starts to go back, is back, lets go, follow through ends
const NADE_HAND = [0, [1, 0, 0.09, 0.03, 0, 0], [0.8, 0, 0.09, 0.03, 0, 0], [0.8, 0, 0.09, 0.03, 0, 0]];           // size, place in the hand, turn
function nadeModel(k) {
  if (k === 2) return smokeCan(); if (k === 3) return moloBottle();
  const g = new THREE.Group(), cap = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.035, 8), rm(0x777a80, 0.5, 0.4)); cap.position.y = 0.05; g.add(new THREE.Mesh(new THREE.SphereGeometry(0.048, 10, 8), rm(0x3b4a2c, 0.2, 0.7)), cap); return g;
}
const RIFLE = { pitch: -0.06, fwd: 0.34, up: -0.12, fx: 0.1 };
/* two-bone IK: bend `arm` so the hand reaches arm.grip, elbow pushed toward `pole` */
const _A = new THREE.Vector3(), _B = new THREE.Vector3(), _C = new THREE.Vector3(), _E = new THREE.Vector3(), _dir = new THREE.Vector3(), _perp = new THREE.Vector3(), _pole = new THREE.Vector3();
const _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _t1 = new THREE.Quaternion(), _t2 = new THREE.Quaternion(), _rq = new THREE.Quaternion(), _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3();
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
  const ch = { root, flash, aim() {}, setWeapon() {}, setHeld() {}, toss() {}, setKnocked() {}, update(dt, speed, alive) { if (!alive) return; ph += speed * dt * 2.4; const sw = Math.sin(ph) * 0.75 * Math.min(1, speed / 3); legs[0].rotation.x = sw; legs[1].rotation.x = -sw; }, setCrouch(c) { g.scale.y = c ? 0.7 : 1; }, setPose(p) { g.scale.y = p === 2 ? 0.35 : p === 1 ? 0.7 : 1; } };
  root.userData.char = ch; return ch;
}
const look = team => br() ? (team === myTeam ? 0 : 1) : team === 0 ? 0 : 1;          // which uniform / colour a team has on your screen (Classic: your squad blue, every other squad red)
const sleeveCol = () => sleeveMat.color.copy(lin(look(myTeam) === 0 ? 0x4a6594 : 0x8c3d33));
function makeChar(team, name, showName, ally = true, marker = true) {
  team = look(team);
  const ch = soldier ? makeSoldier(team) : makeBlocky(team);
  const col = team === 0 ? 0x3d8bff : 0xff3a2a;
  ch.marks = [];                                  // overlay bits (diamond, name) that can be hidden for enemies (lobby option)
  if (marker) {                                   // diamond above the head: blue = teammate (visible through walls), red = enemy (only when in sight)
    const m = new THREE.Mesh(new THREE.OctahedronGeometry(0.13, 0), new THREE.MeshBasicMaterial({ color: col, fog: false, depthTest: ally, transparent: true, opacity: 0.95 }));
    m.scale.y = 1.4; m.position.y = 2.12; m.renderOrder = 9; ch.root.add(m); ch.marks.push(m);
  }
  if (showName) { const sp = nameSprite(name, ally ? '#7db4ff' : '#ff6a5a', !ally); sp.position.y = 2.42; ch.root.add(sp); ch.marks.push(sp); }
  Post.fast(ch.root); return ch;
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
  const d = document.createElement('div'), c = e => `<span class="${e.team < 0 ? 'k' : look(e.team) === 0 ? 'b' : 'r'}">${esc(e.name)}</span>`;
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
  if (br()) {                                      // Classic: your squad, and the best shooters of the match (not who is still alive)
    const all = [...info.entries()].sort((a, b) => b[1].kills - a[1].kills), row = ([id, e], n) => `<tr class="${id === myId ? 'me' : ''}"><td>${n ? n + '. ' : ''}${esc(e.name)}${e.bot ? ' <small style="opacity:.5">BOT</small>' : khMark(e)}</td><td>${e.kills}</td></tr>`;
    return `<table class="bt b"><tr><th>${sqSize > 1 ? 'YOUR SQUAD' : 'YOU'}</th><th>KILLS</th></tr>${all.filter(q => q[1].team === myTeam).map(q => row(q, 0)).join('')}</table><table class="bt r"><tr><th>TOP KILLS — ${all.length} PLAYERS</th><th>KILLS</th></tr>${all.slice(0, 8).map((q, i) => row(q, i + 1)).join('')}</table>`;
  }
  const mk = (team, cls, label) => {
    const rows = [...info.entries()].filter(([, e]) => e.team === team).sort((a, b) => b[1].kills - a[1].kills);
    return `<table class="bt ${cls}"><tr><th>${label} — ${score[team]}</th><th>KILLS</th><th>DEATHS</th></tr>${rows.map(([id, e]) => `<tr class="${id === myId ? 'me' : ''}"><td>${esc(e.name)}${e.bot ? ' <small style="opacity:.5">BOT</small>' : khMark(e)}</td><td>${e.kills}</td><td>${e.deaths}</td></tr>`).join('')}</table>`;
  };
  return mk(0, 'b', 'BLUE TEAM') + mk(1, 'r', 'RED TEAM');
}
const SIZE_NAME = { 1: 'Solo', 2: 'Duo', 4: 'Squad' };
const teamName = t => sqSize > 1 ? 'SQUAD ' + (t + 1) : ([...info.values()].find(e => e.team === t) || { name: 'PLAYER ' + (t + 1) }).name.toUpperCase();      // solo: a team is one player
const SQ_COL = ['#ffb02e', '#4fc3ff', '#7bd34a', '#e07be0'];      // the four members of your squad on the map
let showBoard = false, boardT = 0, tlT = 0;
function updateTeamLists() {
  if (br()) {                                      // Classic: only your squad, with health bars
    const L = [...info.entries()].filter(([, e]) => e.team === myTeam); $('tl1').innerHTML = '';
    $('tl0').innerHTML = `<h4>${sqSize > 1 ? 'SQUAD ' + (myTeam + 1) : 'SOLO'}</h4>` + L.map(([id, e], i) => { const me = id === myId, q = me ? P : remotes.get(id) || {}, al = q.alive, kn = me ? P.knocked : q.kn, hp = al ? clamp((me ? P.hp : q.hp) || 0, 0, 100) : 0; return `<div class="p sq${me ? ' me' : ''}${al ? kn ? ' kn' : '' : ' dead'}"><span><u style="background:${SQ_COL[i % 4]}">${i + 1}</u>${esc(e.name)}${(me ? Voice.localTalking : Voice.isTalking(id)) ? ' 🔊' : ''}</span><i>${e.kills}</i><b><em style="width:${hp}%;background:${kn ? '#ff5a44' : '#7bd34a'}"></em></b></div>`; }).join('');
    return;
  }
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
const keys = {}; let mouseDown = false, ads = false, adsHeld = false, adsOn = false, sens = 1, proneOn = false, jumpBlock = false;

/* aiming down the sights comes first: holding the button (adsHeld) ends a sprint at once, and when something is in the way for a moment (reloading, changing the weapon, a grenade, a medkit)
   the sights come up by themselves as soon as it is over. On a phone the button switches it on and off. */
function adsOff() { ads = adsOn = adsHeld = false; if (IS_TOUCH) $('tbAds').classList.remove('on'); }
/* ---- third-person view (V): camera behind the shoulder, your own soldier is drawn. Aiming (ADS) switches back to first person ---- */
let tp = false, tpView = false, tpDist = 0, selfChar = null, selfTeam = -1;
const TP = { dist: 2.3, side: 0.52, up: 0.2 };
function toggleView() { if (specOn) { specBehind = !specBehind; showMsg(specBehind ? 'VIEW FROM BEHIND' : 'THEIR OWN VIEW', '#fff', 900); return; } tp = !tp; showMsg(tp ? 'THIRD PERSON' : 'FIRST PERSON', '#fff', 900); }
function updateSelf(dt) {
  airSelf(dt); if (!tpView) { if (selfChar) selfChar.root.visible = false; return; }
  if (!selfChar || selfTeam !== look(myTeam)) {
    if (selfChar) scene.remove(selfChar.root);
    selfChar = makeChar(myTeam, '', false, true, false); selfTeam = look(myTeam); scene.add(selfChar.root);
  }
  const ch = selfChar, m = ch.root;
  m.visible = tpDist > 1.0;                                   // camera squeezed against a wall: hide the body so it doesn't fill the screen
  if (P.air > 1) { airPose(ch, m, P, dt, P.vx, P.vz); return; }
  ch.setPose(P.prone ? 2 : P.crouch ? 1 : 0); ch.setKnocked(P.knocked);
  { const sy = Math.sin(P.yaw), cy = Math.cos(P.yaw); ch.update(dt, Math.hypot(P.vx, P.vz), true, -P.vx * sy - P.vz * cy, P.vx * cy - P.vz * sy, !P.onGround, gun.reloading > 0 ? gun.reloadT : 0); }
  m.rotation.set(0, P.yaw, -P.lean * LEAN_TILT);
  m.position.set(P.x + Math.cos(P.yaw) * P.lean * LEAN_BODY, P.y, P.z - Math.sin(P.yaw) * P.lean * LEAN_BODY);
  ch.setWeapon(curId); ch.setHeld(cooking ? cookKind === 'frag' ? 1 : cookKind === 'smoke' ? 2 : 3 : 0); ch.aim(P.pitch, swingT > 0 ? clamp(1 - swingT / swingDur, 0, 1) : 0, true); ch.flash.visible = flashT > 0 && !cur.melee;
}
let SIGHT = { y: 0.086, z: 0.03 }, STOCK = [];
const vm = new THREE.Group(); vm.scale.setScalar(0.8); camera.add(vm);
const muzzle = new THREE.Object3D(), flashMat = new THREE.MeshBasicMaterial({ map: null, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, opacity: 0 });
let flashMesh, flashLight, sleeveMat, vmGun = null, vmHands = null;
(function () {
  const am = Arms.mats(); sleeveMat = new THREE.MeshStandardMaterial({ color: lin(0x3b4f73), roughness: 0.95, metalness: 0, map: am.camo, bumpMap: am.cloth, bumpScale: 0.0005 });
  muzzle.position.set(0, 0.004, -0.66); vm.add(muzzle);
  flashMat.map = FX.starTex();
  flashMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.36), flashMat); flashMesh.position.set(0, 0.004, -0.7); vm.add(flashMesh);
  flashLight = new THREE.PointLight(0xffb050, 0, 12, 0); flashLight.position.set(0, 0.05, -0.8); vm.add(flashLight);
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
  if (vmHands) vm.remove(vmHands); vmHands = Arms.hands(id, sleeveMat); vmHands.traverse(o => { if (o.isMesh) o.renderOrder = 5; }); vm.add(vmHands); Post.fast(vm);
}
function renderWbar() {
  $('wbar').innerHTML = loadoutIds.map((id, i) => `<div class="wi${id === curId ? ' sel' : ''}" data-w="${id}"><b>${i + 1}</b>${WB[id].name}</div>`).join('');
  $('wname').textContent = cur.name; $('ammoSub').style.display = cur.melee ? 'none' : '';
}
/* choose a weapon from the leader's loadout (Classic: from what you carry). fromServer = the server told us (respawn / pick-up): no echo */
function selectWeapon(id, fromServer) {
  if (specOn && !P.alive && !fromServer) return;
  if (fromServer) mineW = null;                        // (what you watched no longer matters: this is your own weapon)
  if (!WB[id] || (!fromServer && (!loadoutIds.includes(id) || id === curId || P.knocked))) return;
  if (gunLoot()) { if (!cur.melee && gun.reloading <= 0) inv.mg[curId] = gun.ammo; }
  else if (!fromServer && !cur.melee) ammoBy[curId] = gun.ammo;
  curId = id; cur = WB[id];
  gun.mag = cur.melee ? 0 : cur.mag; gun.rate = cur.rate; gun.reloadT = cur.reload || 0;
  gun.ammo = cur.melee ? 0 : gunLoot() ? (inv.mg[id] | 0) : (fromServer || ammoBy[id] == null ? cur.mag : ammoBy[id]);
  gun.reloading = 0; gun.cd = 0.45; swapT = 0.45; ads = false; if (IS_TOUCH) adsOff(); vmDip = 1; swingT = 0; firedHeld = true;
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
  mode = S.MODE[md] ? md : 'quick'; document.body.classList.toggle('classic', tac()); document.body.classList.toggle('br', br()); document.body.classList.toggle('solo', br() && sqSize === 1);
  $('goal').textContent = br() ? S.MODE[mode].name.toUpperCase() : tac() ? `ROUND ${Math.max(1, roundNo)} · FIRST TO 3` : `FIRST TO ${targetScore}`;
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
const lobby = { players: [], leader: -1, st: 'lobby', tl: 0, t0: 0, rname: '', mode: 'quick' }, lobbyChars = new Map(); let lobbyT = 0, lobbyWide = 0, moving = -1;      // moving = the player who is being put into another squad
let lobbyLo = WEAPONS.filter(w => !w.hidden).map(w => w.id);          // the leader's weapon list (Quick Fight: your weapon bar; Classic: what lies on the ground)
function labelSprite(text, color) { const sp = nameSprite(text, color); sp.scale.set(1.15, 0.285, 1); sp.position.y = 2.06; return sp; }
function refreshLobby() {
  const n = lobby.players.length, amLeader = lobby.leader === myId, ld = lobby.players.find(p => p.id === lobby.leader);
  const mine = lobby.players.find(p => p.id === myId);
  if (mine && mine.team !== myTeam) { myTeam = P.team = mine.team; sleeveCol(); }
  const inMatch = lobby.st === 'playing', ending = lobby.st === 'ended', meIn = mine && mine.ig;
  const LM = S.MODE[lobby.mode] || S.MODES[0], cl = LM.br, rd = LM.oneLife && !cl, off = amLeader ? '' : ' disabled', idle = !inMatch && !ending;
  $('lbTitle').textContent = lobby.rname || 'Custom room'; $('lbCount').textContent = `${S.MAP_INFO[mapId].name} · ${LM.name}${cl ? ' ' + SIZE_NAME[sqSize] : ''} · ${n} of 8 players`;
  const by = new Map(); for (const p of lobby.players) { if (!by.has(p.team)) by.set(p.team, []); by.get(p.team).push(p); }
  if (!idle || !lobby.players.some(p => p.id === moving)) moving = -1;
  const canMove = p => idle && (cl ? sqSize > 1 && (amLeader || p.id === myId) : amLeader), mv = p => cl
    ? `<button class="mv${p.id === moving ? ' on' : ''}" data-id="${p.id}" data-pick="1" title="${p.id === myId ? 'Choose your squad' : 'Move to another squad'}">⇄</button>`
    : `<button class="mv" data-id="${p.id}" data-team="${1 - p.team}" title="Move to the other team"${(by.get(1 - p.team) || []).length >= 4 ? ' disabled' : ''}>${p.team === 0 ? '↓' : '↑'}</button>`;
  const pill = p => `<div class="pill${p.id === lobby.leader ? ' lead' : ''}${p.id === myId ? ' me' : ''}" data-pid="${p.id}"><span class="nm">${p.id === lobby.leader ? '👑 ' : ''}${esc(p.name)}${khMark(p)}${p.id === myId ? ' <small>you</small>' : ''}</span>${p.vc ? '<i class="mic">🎤</i>' : ''}` +
    (idle ? '' : `<i class="stt ${p.ig ? 'ig' : 'lb'}">${p.ig ? 'In game' : 'Lobby'}</i>`) + (amLeader && p.id !== myId ? `<button class="crown" data-id="${p.id}" title="Make ${esc(p.name)} the leader">👑</button>` : '') + (canMove(p) ? mv(p) : '') + '</div>';
  const none = t => `<div class="pill empty"><span class="nm">${t}</span></div>`, bots = lobby.bots !== false, mvP = lobby.players.find(p => p.id === moving);
  if (cl && sqSize === 1) $('lbList').innerHTML = `<div class="lbcol t0"><h3>Everyone for themselves<i>${n}/8</i></h3>${lobby.players.map(pill).join('')}${bots ? none(`and ${24 - n} bots`) : ''}</div>`;
  else if (cl) {                                     // the squads with people in them; while somebody is being moved also where they can go
    let html = [...by.keys()].sort((a, b) => a - b).map(t => { const l = by.get(t), fr = sqSize - l.length; return `<div class="lbcol${t === myTeam ? ' t0' : ' t1'}"><h3>Squad ${t + 1}<i>${l.length}/${sqSize}</i></h3>${l.map(pill).join('')}` +
      (fr ? mvP && mvP.team !== t ? `<button class="here" data-id="${moving}" data-team="${t}">Move ${mvP.id === myId ? 'me' : esc(mvP.name)} here</button>` : none(bots ? fr > 1 ? fr + ' bots' : 'Bot' : fr > 1 ? fr + ' free places' : 'Free place') : '') + '</div>'; }).join('');
    if (mvP && by.get(mvP.team).length > 1) { let t = 0; while (by.has(t)) t++; html += `<button class="here" data-id="${moving}" data-team="${t}">New squad</button>`; }
    const rest = 24 / sqSize - by.size; $('lbList').innerHTML = html + (bots && !mvP ? `<p class="lb-note">and ${rest} squads of bots</p>` : '');
  } else $('lbList').innerHTML = [0, 1].map(t => { const l = by.get(t) || []; return `<div class="lbcol t${t}"><h3>${t === 0 ? 'Blue team' : 'Red team'}<i>${l.length}/4</i></h3>${l.map(pill).join('')}${none(bots ? 'Bot' : 'Free place').repeat(Math.max(0, 4 - l.length))}</div>`; }).join('');
  $('startBtn').style.display = amLeader && idle ? 'block' : 'none';
  $('joinBtn').style.display = inMatch && !meIn ? 'block' : 'none';
  lobbyWaitText(amLeader, ld);
  if (!$('lbInvite')._t) $('lbInvite').textContent = `Invite: ${inviteHost}`;
  const chip = (cls, on, data, text) => `<button class="wchip ${cls} ${on ? 'on' : 'off'}" ${data} aria-pressed="${!!on}"${off}>${text}</button>`;
  $('lbWeapons').innerHTML = `<section><h3>Map${amLeader ? '' : '<i>the leader chooses</i>'}</h3><div class="maps">` + S.MAP_IDS.map(id => `<button class="mapcard${id === mapId ? ' on' : ''}" data-map="${id}" style="background-image:url(${pic(id, true)})" aria-pressed="${id === mapId}"${off}><b>${esc(S.MAP_INFO[id].name)}</b></button>`).join('') + `</div><p class="lb-note">${esc(S.MAP_INFO[mapId].tag)}</p></section>` +
    `<section><h3>Game mode</h3><div class="seg">` + S.MODES.map(m => chip('mode', lobby.mode === m.id, `data-mode="${m.id}"`, m.name)).join('') +
    `</div>` + (cl ? `<h3 class="sub">Team size</h3><div class="seg">` + LM.sizes.map(k => chip('size', sqSize === k, `data-size="${k}"`, SIZE_NAME[k])).join('') + '</div>' : '') + `<p class="lb-note">${cl ? 'Battle royale: ' + (sqSize === 1 ? 'everyone jumps onto the island alone. The last one standing wins.' : `${sqSize === 2 ? 'pairs' : 'squads of four'} jump onto the island. The last ${sqSize === 2 ? 'pair' : 'squad'} standing wins.`) + (bots ? ' Bots fill up to 24 players.' : ' No bots: only the people in this lobby.')
      : rd ? `One life per round, first team to 3 rounds. Health does not come back by itself. Hold ${esc(Binds.key('use'))} next to a knocked teammate to revive them.`
      : 'Team deathmatch with every weapon from the start. First to 30 kills, or the most after 5 minutes.'}</p></section>` +
    `<section><h3>${cl && cOpt.gl ? 'Weapons on the ground' : 'Weapons'}</h3><div class="guns">` + WEAPONS.filter(w => !w.hidden).map(w => chip('', lobbyLo.includes(w.id), `data-w="${w.id}"`, w.name)).join('') + '</div></section>' +
    '<section>' + chip('sw', lobby.bots !== false, 'data-bots="1"', 'Bots fill empty places') + chip('sw', lobby.marks !== false, 'data-marks="1"', 'Markers above enemies') + '</section>';
  const ids = new Set(lobby.players.map(p => p.id));
  for (const [id, c] of lobbyChars) if (!ids.has(id)) { stage.remove(c.char.root); lobbyChars.delete(id); }
  /* where they stand. One team: around the first one. Several: half of them to the left, half to the right, turned towards each other, squads with a small gap in between */
  const order = [...lobby.players].sort((a, b) => a.team - b.team), split = by.size > 1, half = split ? cl ? Math.ceil(n / 2) : (by.get(0) || []).length : 0; lobbyWide = 0;
  order.forEach((p, k) => {
    const lk = look(p.team), left = split ? k < half : lk === 0, i = split ? left ? half - 1 - k : k - half : k; let gap = 0;
    if (split && cl && sqSize > 1) for (let q = left ? half - 1 : half; q !== k; q += left ? -1 : 1) if (order[q].team !== order[q + (left ? -1 : 1)].team) gap += 0.3;
    let c = lobbyChars.get(p.id);
    if (c && c.look !== lk) { stage.remove(c.char.root); lobbyChars.delete(p.id); c = null; }
    if (!c) { const char = makeChar(p.team, '', false, true, false); for (const b of char.bands || []) b.visible = false; stage.add(char.root); c = { char, label: null, look: lk }; lobbyChars.set(p.id, c); }
    if (c.label) c.char.root.remove(c.label);
    const lead = p.id === lobby.leader;
    c.label = labelSprite((lead ? '★ ' : '') + p.name, lead ? '#ffd24a' : p.id === myId ? '#ffffff' : lk === 0 ? '#9fc4ff' : '#ff9a8a'); c.char.root.add(c.label); if (i & 1) c.label.position.y += 0.24;      // every second name a little higher, so long names do not cover each other
    const x = split ? (left ? -1 : 1) * (0.55 + i * 0.72 + gap) : (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.95, z = -(split ? i : Math.ceil(i / 2)) * 0.55; lobbyWide = Math.max(lobbyWide, Math.abs(x));
    c.char.root.position.set(x, 0, z); c.char.root.rotation.set(0, Math.PI + (left ? 0.8 : -0.8), 0);
  });
}
function lobbyWaitText(amLeader = lobby.leader === myId, ld = lobby.players.find(p => p.id === lobby.leader)) {
  $('lbWait').textContent = lobby.st === 'playing' ? `A match is running (${fmtTime(lobby.tl - (nowS() - lobby.t0))} left). Join to play along.`
    : lobby.st === 'ended' ? 'The match is ending. Back to the lobby in a moment.'
    : amLeader ? '' : `Waiting for ${ld ? ld.name : 'the leader'} to start the match…`;
}
/* out of the match or the lobby: nothing of it stays on the screen or in the scene; the 3D stage is shown instead of the world */
function clearMatch() {
  if (document.exitPointerLock) document.exitPointerLock();
  for (const id of ['pause', 'end', 'menu', 'rooms', 'disc']) $(id).classList.remove('on');
  el.board.style.display = 'none'; el.resp.style.display = 'none';
  for (const r of remotes.values()) { scene.remove(r.mesh); if (r.chute) scene.remove(r.chute); }
  remotes.clear(); info.clear(); clearNades();
  cooking = false; P.alive = false; mouseDown = false; adsOff(); vm.visible = false; tpView = false; if (selfChar) selfChar.root.visible = false;
  if (world) world.visible = false; stage.visible = true; clearClassic();
  watchOff(); updateMarks(false); updateMates(false); burnT = burnLvl = 0; updateBurn(0, false); P.prot = 0; protOn = false; document.body.classList.remove('prot'); $('prot').style.display = 'none';          // these are only looked after while a match is drawn
}
function clearStage() { for (const c of lobbyChars.values()) stage.remove(c.char.root); lobbyChars.clear(); }
function enterLobby() { setState('lobby'); clearMatch(); refreshLobby(); }
function enterGameUI() {
  $('menu').classList.remove('on'); closeSheets(); try { localStorage.setItem('tdm_seen', '1'); } catch (e) {}
  useWorld(mapId); stage.visible = false;
  if (!wantWorld && !warmed.has(mapId)) { loadShow(mapId); loadBar(1); cold = 6; }          // the first look at a map stalls for a moment: behind the loading screen
  if (!IS_TOUCH) { lockPointer(); setTimeout(() => { if (!locked && state === 'playing') $('pause').classList.add('on'); }, 300); }
}
/* the lobby of the island map: the players stand on the west beach of the real map (the painted backdrop until the files are loaded) */
const LOBBY_AT = [-120.6, -209.3, 1.05], _lc = new THREE.Vector3(), _ll = new THREE.Vector3();
function lobbyStage() {
  const on = !!V.theme.island && Island.ready; if (on && !worlds.stmartin) { worlds.stmartin = buildWorld('stmartin'); islandLook(); }
  if (worlds.stmartin) worlds.stmartin.visible = on; if (stageProps) stageProps.visible = !on;
  if (on) { stage.position.set(LOBBY_AT[0], S.heightAt(LOBBY_AT[0], LOBBY_AT[1]), LOBBY_AT[1]); stage.rotation.y = LOBBY_AT[2]; } else { stage.position.set(0, 0, 0); stage.rotation.y = 0; }
  return on;
}
function updateLobby(dt) {
  lobbyT += dt; if (state === 'lobby' && lobby.st === 'playing' && (lobbyT * 2 | 0) !== ((lobbyT - dt) * 2 | 0)) lobbyWaitText();
  for (const c of lobbyChars.values()) { c.char.update(dt, 0, true); c.char.aim(0); }
  if (camera.fov !== 46) { camera.fov = 46; camera.updateProjectionMatrix(); }
  const isl = lobbyStage(), inLobby = state === 'lobby'; if (!isl && warm <= 0 && world) world.visible = false; if (warm > 0) { world.visible = true; if (!isl) stage.visible = false; if (--warm === 0) { if (!isl) world.visible = false; stage.visible = true; const f = warmDone; warmDone = null; if (f) f(); } else if (!isl) { camera.position.set(0, S.heightAt(0, S.spawnZ) + 4, S.spawnZ); camera.lookAt(0, 1, 0); updateSun(); return; } }
  const L = $('lobby').querySelector('.lb-left').getBoundingClientRect(), Rr = $('lobby').querySelector('.lb-right').getBoundingClientRect(), team = !inLobby && lobbyWide > 0.1, l = inLobby ? L.right : team ? document.querySelector('.hm-play').getBoundingClientRect().right : 0, r = inLobby ? Rr.left : team ? document.querySelector('.hm-right').getBoundingClientRect().left : innerWidth, free = Math.max(120, r - l);          // (alone on the home screen: in the middle of the window)
  const need = lobbyWide < 0.1 || (inLobby && lobby.players.length < 2) ? 2.0 : 1.9 + lobbyWide * 2, half = Math.tan(23 * Math.PI / 180), dist = Math.max(5.0, need / (2 * half * free / innerHeight)), shift = ((innerWidth - l - r) / 2) / innerHeight * 2 * half * dist;      // the middle of the free space, not of the window
  _lc.set(shift + Math.sin(lobbyT * 0.25) * 0.35, 1.45, dist); _ll.set(shift, 0.95, 0);
  if (isl) { stage.updateMatrixWorld(true); stage.localToWorld(_lc); stage.localToWorld(_ll); }
  camera.position.copy(_lc); camera.lookAt(_ll);
  for (const c of lobbyChars.values()) { const p = c.char.root.position; if (isl) { _lc.set(p.x, 0, p.z); stage.localToWorld(_lc); p.y = S.heightAt(_lc.x, _lc.z) - stage.position.y; } else p.y = 0; }
  if (isl) { updateSun(); Island.update(nowS(), dt, camera, scene.fog.color, scene.fog.near, scene.fog.far); }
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
  catch (e) { return goHome('The connection could not be opened. Try again.'); }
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
    if (state === 'connecting' || state === 'waiting') goHome(opened ? 'The connection was lost. Try again.' : 'The server cannot be reached. Try again in a moment.');
    else if (state !== 'menu') { ws = null; setState('menu'); clearMatch(); clearStage(); closeSheets(); $('disc').classList.add('on'); }
  };
  ws.onerror = () => {};
}
function setStatus(t, bad) { $('status').textContent = t || ''; $('status').classList.toggle('bad', !!bad); }

/* ================= HOME SCREEN ================= */
let want = '', playN = 0, waitEnd = 0, acctName = '';          // want = what to do when the server says "you are in no room": 'play' | 'party' | 'rooms' | 'room' | 'back'
const homeName = () => acctName || $('name').value.trim().slice(0, 14) || 'Player';
function refreshHome() {
  const c = pick(), M = S.MODE[c.mode], busy = state !== 'menu', wait = !busy && follows(), go = $('goBtn');
  const line = [M.sizes.length > 1 ? SIZE_NAME[c.size] : '', M.maps.length > 1 && !M.maps.includes(c.map) ? 'Any map' : mapName(homeMap())].filter(Boolean).join(', ');
  $('modeBtn').innerHTML = `<span class="mb-pic" style="background-image:url(${pic(homeMap())})"></span><span class="mb-row"><span><b>${esc(M.name)}</b><small data-t="${esc(line)}">${esc(line + (busy ? '' : soonPct()))}</small></span><i>Change</i></span>`;
  for (const id of ['modeBtn', 'name', 'customBtn']) $(id).disabled = busy || (wait && id === 'modeBtn');
  go.disabled = wait; go.textContent = busy ? 'CANCEL' : wait ? `${(PT.members.find(m => m.lead) || {}).name} starts the match` : 'START'; go.classList.toggle('stop', busy);
}
/* the soldiers on the home screen: you and your party, without the coloured armbands: there is no team yet */
function homeSoldier() {
  if (!atHome() || !soldier) return; const all = PT.members.length ? [...PT.members].sort((a, b) => b.me - a.me) : [{ name: homeName(), me: 1 }], n = all.length;
  for (const [k, c] of lobbyChars) if (k >= 0 || -k > n) { stage.remove(c.char.root); lobbyChars.delete(k); }
  lobbyWide = (n - 1) / 2;
  all.forEach((m, i) => {
    let c = lobbyChars.get(-1 - i); if (c && c.ready !== modelDone) { stage.remove(c.char.root); c = null; }                 // made before the uniform and the animations were loaded
    if (!c) { c = { char: makeChar(look(0) === 0 ? 0 : myTeam, '', false, true, false), label: null, look: 0, ready: modelDone }; for (const b of c.char.bands || []) b.visible = false; stage.add(c.char.root); lobbyChars.set(-1 - i, c); }
    if (c.label) { c.char.root.remove(c.label); c.label.material.map.dispose(); c.label.material.dispose(); } c.label = labelSprite((m.lead ? '★ ' : '') + m.name, m.lead ? '#ffd24a' : m.me ? '#ffffff' : '#9fc4ff'); c.char.root.add(c.label);
    const x = (i % 2 ? 1 : -1) * Math.ceil(i / 2) + (n % 2 ? 0 : -0.5); if (i & 1) c.label.position.y += 0.24;           // you in the middle, the others next to you, every second name a little higher
    c.char.root.position.set(x, 0, -Math.abs(x) * 0.35); c.char.root.rotation.set(0, Math.PI + 0.8, 0);
  });
}
/* back to the home screen from anywhere. text = why, if something went wrong */
function goHome(text) {
  const old = ws; ws = null; want = ''; playN++; if (old) try { old.close(); } catch (e) {}
  setState('menu'); clearMatch(); closeSheets(); $('menu').classList.add('on'); setStatus(text, !!text); homeMapTo(homeMap()); refreshHome(); homeSoldier(); startPoll(); showLevel();
}
/* START looks for people */
function waitText() {
  if (state !== 'waiting') return; const s = Math.ceil(waitEnd - nowS()), n = lobby.players.length;
  const own = PT.members.length && !(S.MODE[lobby.mode] || {}).wait;
  setStatus(s <= 0 ? 'Starting' : own ? `Waiting for your party, ${s} s` : `Looking for players, ${s} s${n > 1 ? `. ${n} found` : ''}`);
}
setInterval(waitText, 250);
function leaveMatch() {                                         // a START match has no lobby behind it: straight home
  $('pause').classList.remove('on'); if (!lobby.auto) { net({ type: 'leave_game' }); return; } net({ type: 'leave_room' }); goHome();
}
/* the screens over the home screen and the pause menu: choose a mode, settings */
function closeSheets() { for (const id of ['modes', 'settings', 'profile', 'friends']) $(id).classList.remove('on'); Binds.stop(); lookAround(false); }
const pickRow = (name, key, list) => `<div><span>${name}</span><div class="pick">${list.map(([v, t, off]) => `<button data-key="${key}" data-v="${v}"${off ? ' disabled title="Your party is bigger"' : ''} class="${String(choice[key]) === String(v) ? 'on' : ''}" aria-pressed="${String(choice[key]) === String(v)}">${esc(t)}</button>`).join('')}</div></div>`;
function drawModes() {
  const M = S.MODE[choice.mode]; if (M.maps.length > 1 && !M.maps.includes(choice.map)) choice.map = 'any';
  $('modeCards').innerHTML = S.MODES.map(m => `<button class="mcard${m === M ? ' on' : ''}" data-mode="${m.id}" aria-pressed="${m === M}"><i style="background-image:url(${pic(m.pic)})"></i><span><b>${esc(m.name)}</b><em>${esc(m.info)}</em>${esc(m.text)}</span></button>`).join('');
  $('modeOpts').innerHTML = (M.sizes.length > 1 ? pickRow('Team size', 'size', M.sizes.map(k => [k, SIZE_NAME[k], k < PT.members.length])) : '') + (M.maps.length > 1 ? pickRow('Map', 'map', [['any', 'Any map'], ...M.maps.map(id => [id, mapName(id)])]) : '');
}
$('modes').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b || b.id) return;
  if (b.dataset.mode) choice.mode = b.dataset.mode; else if (b.dataset.key === 'size') choice.size = +b.dataset.v; else if (b.dataset.key === 'map') choice.map = b.dataset.v; else return;
  const again = b.dataset.mode ? `[data-mode="${b.dataset.mode}"]` : `[data-v="${b.dataset.v}"]`; drawModes(); $('modes').querySelector(again).focus();
});
function modesDone() { closeSheets(); tellChoice(); try { localStorage.setItem('tdm_pick', JSON.stringify(choice)); } catch (e) {} if (state === 'menu') homeMapTo(homeMap()); refreshHome(); }          // (the map's files are only fetched now, not while somebody looks around)
$('modeBtn').onclick = () => { drawModes(); $('modes').classList.add('on'); $('modesDone').focus(); };
$('modesDone').onclick = modesDone;
function setTab(id) { for (const b of document.querySelectorAll('#setTabs button')) { b.classList.toggle('on', b.dataset.tab === id); b.setAttribute('aria-pressed', b.dataset.tab === id); } for (const q of document.querySelectorAll('.set-pg')) q.hidden = q.dataset.page !== id; }
$('setTabs').onclick = e => { const b = e.target.closest('button'); if (b) { Binds.stop(); setTab(b.dataset.tab); } };
for (const b of document.querySelectorAll('[data-open-settings]')) b.onclick = () => { Binds.stop(); drawPicks(); $('settings').classList.add('on'); $('setDone').focus(); };
$('setDone').onclick = closeSheets; setTab('graphics');
addEventListener('keydown', e => { if (e.code !== 'Escape') return; if ($('modes').classList.contains('on')) modesDone(); else if (['settings', 'profile', 'friends'].some(id => $(id).classList.contains('on'))) closeSheets(); });
/* ---- friends and party (party.js on the server). Only with an account: a second connection, open as long as the page is ---- */
const ptSend = o => { if (PT.ws && PT.ws.readyState === 1) PT.ws.send(JSON.stringify(o)); };
function tellChoice() { ptSend({ type: 'choice', mode: choice.mode, map: choice.map, show: S.MODE[choice.mode].maps.includes(choice.map) ? choice.map : anyMap[choice.mode], size: choice.size }); }
function ptConnect() {
  clearTimeout(PT.t); let w; try { w = PT.ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/party'); } catch (e) { return; }
  w.onopen = () => { PT.tries = 0; tellChoice(); if (PT.look) ptSend({ type: 'look', on: 1 }); };
  w.onmessage = ev => { let m; try { m = JSON.parse(ev.data); } catch (e) { return; } if (PT.ws === w) onParty(m); };
  w.onclose = () => {
    if (PT.ws !== w) return; PT.ws = null; PT.friends = PT.online = null; if (PT.members.length) { PT.members = []; partyChanged(); } drawFriends();
    if (!PT.off) PT.t = setTimeout(ptConnect, Math.min(30000, 1500 * 2 ** PT.tries++));
  };
}
function onParty(m) {
  if (m.type === 'friends') { PT.friends = m.friends; PT.ok = m.ok; PT.asks = m.asks; PT.moreAsks = m.moreAsks; PT.sent = m.sent; PT.met = m.met; drawFriends(); }
  else if (m.type === 'party') { if (PT.look && !PT.members.length && m.members.length) closeSheets(); PT.members = m.members; PT.choice = m.choice; partyChanged(); }          // (the request was accepted: back to the home screen, where the party stands)
  else if (m.type === 'count') { PT.count = m.n; drawFriends(); }
  else if (m.type === 'online') { PT.online = m; drawOnline(); }
  else if (m.type === 'invited' || m.type === 'wants') { const wants = m.type === 'wants'; PT.invites = PT.invites.filter(i => i.name !== m.name || i.wants !== wants).concat({ name: m.name, wants, until: Date.now() + m.s * 1000 }); setTimeout(drawInvite, m.s * 1000 + 50); drawInvite(); }
  else if (m.type === 'note') ptNote(m.text, m.bad);
  else if (m.type === 'elsewhere') { PT.off = true; ptNote('The game is open in another window. Friends and party are shown there.', true); }
  else if (m.type === 'go') { if (state !== 'menu' && state !== 'rooms') return; PT.go = m; if (state === 'rooms') goHome(); closeSheets(); play('party'); }
}
function ptNote(text, bad) {
  const all = [$('frNote'), $('onNote')]; for (const n of all) { n.textContent = text; n.classList.toggle('bad', !!bad); } clearTimeout(PT.note);
  const home = state === 'menu' && !$('friends').classList.contains('on'); if (home) setStatus(text, bad); PT.note = setTimeout(() => { for (const n of all) n.textContent = ''; if (home && state === 'menu' && $('status').textContent === text) setStatus(''); }, 6000);
}
/* somebody came or left, or the leader chose something else */
function partyChanged() {
  const n = PT.members.length, M = S.MODE[choice.mode]; if (!follows() && M.sizes.length > 1 && choice.size < n) { choice.size = M.sizes.find(k => k >= n) || choice.size; tellChoice(); }
  if (state === 'menu') homeMapTo(homeMap()); refreshHome(); homeSoldier(); drawFriends(); if ($('modes').classList.contains('on')) { if (follows()) closeSheets(); else drawModes(); }
}
const ST_NAME = { home: 'Online', waiting: 'Looking for a match', match: 'In a match', room: 'In a custom room', off: 'Offline' };
const frRow = (name, sub, cls, btns = '') => `<div class="fr"><span class="${cls}">${esc(name)}${sub ? `<small>${sub}</small>` : ''}</span><div>${btns}</div></div>`;
const frBtn = (what, name, text, cls = '', off = false) => `<button data-fr="${what}" data-n="${esc(name)}"${cls ? ` class="${cls}"` : ''}${off ? ' disabled' : ''}>${text}</button>`;
const frInvite = f => f.pt ? frBtn('', f.name, 'In your party', '', true) : f.inv ? frBtn('', f.name, 'Invited', '', true) : f.st === 'home' && PT.members.length < 4 ? frBtn('invite', f.name, 'Invite', 'go') : '';
const putHtml = (id, h) => { const el = $(id); if (el.was !== h) { el.was = h; el.innerHTML = h; } };      // only when it changed: a new button in the middle of a click would lose the click
const keepFocus = draw => {                                      // the keyboard stays on the same button when a list is drawn again
  const a = document.activeElement, w = a && a.dataset.fr, n = w && a.dataset.n; draw(); if (!w || document.activeElement === a) return;
  const b = [...document.querySelectorAll(`[data-fr="${w}"]`)].find(q => q.dataset.n === n); if (b) b.focus();
};
function drawFriends() { keepFocus(friendsHtml); if (PT.look) drawOnline(); }
function friendsHtml() {
  const on = !!PT.friends, rank = { home: 0, waiting: 1, match: 2, room: 2, off: 9 }, all = on ? [...PT.friends].sort((a, b) => rank[a.st] - rank[b.st] || a.name.localeCompare(b.name)) : [], here = all.filter(f => f.st !== 'off'), me = ptMe();
  $('ptBox').hidden = !me; if (me) putHtml('ptBox', `<h3>Party<i>${PT.members.length} of 4</i></h3>` + PT.members.map(m => frRow(m.name, m.st === 'home' || (m.me && m.st !== 'home') ? '' : m.st === 'off' ? 'Connecting…' : ST_NAME[m.st], m.lead ? 'lead' : '', m.me ? frBtn('leave', m.name, 'Leave') : me.lead ? frBtn('kick', m.name, 'Remove') : '')).join(''));
  $('frBox').hidden = !on; if (on) putHtml('frBox', `<h3>Friends<i>${here.length} online</i></h3>` + (all.length ? here.filter(f => !f.pt).slice(0, me ? 2 : 4).map(f => frRow(f.name, ST_NAME[f.st], f.st === 'home' ? 'on' : '', frInvite(f))).join('') : '<p>Add friends to see when they are online and play in one team.</p>')
    + `<button id="onOpen" data-fr="online"><span class="dt">Find players${PT.count ? `, ${PT.count} online` : ''}</span><span class="ph">Players${PT.count ? `, ${PT.count}` : ''}</span></button>`
    + `<button id="frOpen" data-fr="open"${PT.asks.length ? ' class="new"' : ''}>${PT.asks.length ? `<span class="dt">${PT.asks.length + PT.moreAsks} friend request${PT.asks.length > 1 ? 's' : ''}</span><span class="ph">${PT.asks.length + PT.moreAsks} request${PT.asks.length > 1 ? 's' : ''}</span>` : all.length ? `<span class="dt">All friends</span><span class="ph">Friends, ${here.length}</span>` : 'Add friends'}</button>`);
  putHtml('frAll', `<h3>${all.length ? `${here.length} of ${all.length} online` : 'Your friends'}</h3>` + (!on ? `<p>${PT.off ? 'Shown in the other window.' : 'Connecting…'}</p>` : !PT.ok && !all.length ? '<p>Khelowar did not answer. Trying again in a moment.</p>' : !all.length ? '<p>Nobody yet. Add somebody by their gamer name, or after you played together.</p>'
    : all.map(f => frRow(f.name, ST_NAME[f.st], f.st === 'home' ? 'on' : f.st === 'off' ? 'off' : '', frInvite(f) + frBtn('remove', f.name, PT.sure === f.name ? 'Really remove?' : 'Remove'))).join('')));
  const part = (title, l, row) => l.length ? `<h3>${title}</h3>${l.map(row).join('')}` : '';
  putHtml('frMore', part('Friend requests', PT.asks, n => frRow(n, '', '', frBtn('accept', n, 'Accept', 'go') + frBtn('decline', n, 'No'))) + (PT.moreAsks ? `<p>And ${PT.moreAsks} more. They come up when you have answered these.</p>` : '') + part('You played with', PT.met, n => frRow(n, '', '', frBtn('ask', n, 'Add'))) + part('Waiting for an answer', PT.sent, n => frRow(n, '', '', frBtn('cancel', n, 'Cancel'))));
}
/* ---- find players: who else is online, parties with a free place, custom rooms. The server sends it while it is open, a limited number of rows ---- */
function lookAround(on) { if (PT.look === on) return; PT.look = on; if (!on) PT.online = null; ptSend({ type: 'look', on: on ? 1 : 0 }); }
function openFriends(tab) {
  const el = $('friends'), was = el.classList.contains('on'); $('frTitle').textContent = tab === 'online' ? 'Find players' : 'Friends'; $('frPage').hidden = tab === 'online'; $('onPage').hidden = tab !== 'online';
  for (const b of $('frTabs').children) { const on = b.dataset.fr === (tab === 'online' ? 'online' : 'open'); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }
  lookAround(tab === 'online'); drawFriends(); el.classList.add('on'); el.scrollTop = 0; if (!was) $('frDone').focus(); if (tab !== 'online') ptSend({ type: 'refresh' });
}
const gameLine = g => { const M = S.MODE[g.mode] || S.MODES[0]; return [M.name, M.sizes.length > 1 ? SIZE_NAME[g.size] : '', M.maps.length > 1 && M.maps.includes(g.map) ? mapName(g.map) : ''].filter(Boolean).join(', '); };
const askBtn = (o, text) => PT.members.length ? '' : o.ask ? frBtn('', o.name, 'Asked', '', true) : frBtn('want', o.name, text, 'go');
function onlineHtml() {
  const d = PT.online; if (!d) { const wait = `<h3>Players online</h3><p>${PT.off ? 'Shown in the other window.' : 'Connecting…'}</p>`; putHtml('onAll', wait); putHtml('onRooms', ''); return; }
  const friend = n => PT.asks.includes(n) ? frBtn('accept', n, 'Accept friend') : PT.sent.includes(n) ? frBtn('', n, 'Request sent', '', true) : frBtn('ask', n, 'Add friend');
  putHtml('onAll', `<h3>Players online<i>${d.list.length < d.n ? `${d.list.length} of ${d.n}` : d.n || ''}</i></h3>` + (d.list.length ? d.list.map(o => frRow(o.name, o.mine ? 'In your party' : o.st === 'home' && o.pt ? `In a party, ${o.pt} of 4` : ST_NAME[o.st], o.st === 'home' ? 'on' : '', friend(o.name) + (o.st === 'home' && !o.pt ? askBtn(o, 'Play together') : ''))).join('')
    : '<p>Nobody else is online right now. Your friends are on the other page, and guests without a login are not shown.</p>') + (d.list.length < d.n ? '<button class="wide" data-fr="next">Show others</button>' : ''));
  putHtml('onRooms', '<h3>Parties with a free place</h3>' + (d.parties.length ? (PT.members.length ? '<p>You are in a party. Leave it to join another one.</p>' : '') + d.parties.map(q => frRow(`${q.name}'s party`, `${q.n} of 4, ${gameLine(q)}`, '', askBtn(q, 'Ask to join'))).join('') : '<p>None right now.</p>')
    + '<h3>Custom rooms</h3>' + (d.rooms.length ? d.rooms.map(r => frRow(r.name, `${r.n} of ${r.max}, ${gameLine(r)}${r.st === 'lobby' ? '' : ', match running'}`, '', frBtn('room', String(r.id), 'Join', 'go'))).join('') : '<p>No open room. You can make one with Custom room on the home screen.</p>'));
}
const drawOnline = () => keepFocus(onlineHtml);
function drawInvite() {
  PT.invites = PT.invites.filter(i => i.until > Date.now()); const i = PT.invites[0], box = $('invite'); box.hidden = !i;
  if (i) putHtml('invite', i.wants ? `<span>${esc(i.name)} wants to play with you</span>${frBtn('take', i.name, 'ACCEPT')}${frBtn('no', i.name, 'Not now')}` : `<span>${esc(i.name)} invites you to play together</span>${frBtn('join', i.name, 'JOIN')}${frBtn('refuse', i.name, 'Not now')}`);
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-fr]'); if (!b || b.disabled) return; const w = b.dataset.fr, name = b.dataset.n;
  if (w === 'open' || w === 'online') openFriends(w);
  else if (w === 'next') ptSend({ type: 'look', on: 1, next: 1 });
  else if (w === 'room') { PT.room = +name; closeSheets(); play('room'); }
  else if (w === 'remove' && PT.sure !== name) { PT.sure = name; drawFriends(); setTimeout(() => { if (PT.sure === name) { PT.sure = ''; drawFriends(); } }, 4000); }
  else if (['join', 'refuse', 'take', 'no'].includes(w)) { const wants = w === 'take' || w === 'no'; PT.invites = PT.invites.filter(i => i.name !== name || i.wants !== wants); drawInvite(); if (w === 'join' || w === 'take') closeSheets(); ptSend({ type: w, name }); }
  else if (['invite', 'kick', 'leave', 'want'].includes(w)) ptSend({ type: w, name });
  else if (w) { PT.sure = ''; ptSend({ type: 'friend', do: w, name }); }
});
$('frAdd').onsubmit = e => { e.preventDefault(); const n = $('frName').value.trim(); if (!n) return; ptSend({ type: 'friend', do: 'ask', name: n }); $('frName').value = ''; };
$('frDone').onclick = closeSheets;
/* ---- profile: your level, totals and matches in this game. Khelowar keeps them, our server asks for them (/auth/profile) ---- */
const PF = { mode: '', run: 0, who: null, modes: null, list: null, more: false, busy: false, err: 0 };
const pfAsk = async (q = {}) => { const r = await fetch('/auth/profile?' + new URLSearchParams(q), { cache: 'no-store' }); if (!r.ok) throw r.status; return r.json(); };
function drawWho() { if (acctName) $('hmWho').innerHTML = esc(acctName) + (PF.who ? `<small>Level ${PF.who.level}</small>` : ''); }
function showLevel() { if (acctName) pfAsk().then(d => { PF.who = d.player; drawWho(); }).catch(() => {}); }          // (next to the name on the home screen; without an answer it is left out)
async function loadProfile(older) {
  const run = ++PF.run, q = {}; if (PF.mode) q.mode = PF.mode; if (older) q.before = PF.list[PF.list.length - 1].endedAt; else PF.list = null;
  PF.busy = true; PF.err = 0; drawProfile();
  try { const d = await pfAsk(q); if (run !== PF.run) return; PF.list = older ? PF.list.concat(d.matches) : d.matches; PF.more = d.more; PF.who = d.player; if (d.modes) PF.modes = d.modes; drawWho(); }
  catch (e) { if (run !== PF.run) return; PF.err = typeof e === 'number' ? e : 1; }
  PF.busy = false; drawProfile();
}
function ago(iso) {
  const t = new Date(iso), now = new Date(), m = (now - t) / 60000; if (m < 1) return 'Just now'; if (m < 60) return `${Math.floor(m)} min ago`; if (m < 1440) return `${Math.floor(m / 60)} h ago`;
  const y = new Date(now); y.setDate(y.getDate() - 1); return t.toDateString() === y.toDateString() ? 'Yesterday' : t.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(t.getFullYear() !== now.getFullYear() && { year: 'numeric' }) });
}
const playTime = s => s < 3600 ? `${Math.round(s / 60)} min` : `${Math.floor(s / 3600)} h ${Math.round(s % 3600 / 60)} min`;
function matchRow(m) {
  const M = S.MODE[m.mode], win = m.finished && m.won, num = v => v === undefined ? '–' : v;
  const res = !m.finished ? ['Left early', ''] : m.place ? [m.place === 1 ? 'Winner' : '#' + m.place, m.places ? `of ${m.places}${m.size > 1 ? ' teams' : ''}` : ''] : [win ? 'Won' : m.score && m.score[0] === m.score[1] ? 'Draw' : 'Lost', m.score ? m.score.join(' : ') : ''];
  const where = [M && M.sizes.length > 1 && SIZE_NAME[m.size], m.map && (S.MAP_INFO[m.map] ? mapName(m.map) : m.map)].filter(Boolean).join(', ');
  return `<tr class="${win ? 'win' : ''}"><td>${res[0]}<small>${res[1]}</small></td><td>${esc(M ? M.name : m.mode)}<small>${esc(where)}</small></td><td class="n">${m.kills}<small>${m.botKills ? `+${m.botKills} bots` : ''}</small></td><td class="n">${m.deaths}</td><td class="n">${num(m.headshots)}</td><td class="n">${num(m.damage)}</td><td class="n">${m.xp ? '+' + m.xp : '–'}</td><td title="${new Date(m.endedAt).toLocaleString('en-GB')}">${ago(m.endedAt)}<small>${playTime(Math.max(60, m.seconds))}</small></td></tr>`;
}
function drawProfile() {
  const box = $('pfIn'), at = [$('profile').scrollTop, box.querySelector('.pf-list') ? box.querySelector('.pf-list').scrollTop : 0]; $('pfName').textContent = acctName || 'Profile';
  if (!acctName || PF.err === 401 || PF.err === 410) {
    const gone = PF.err === 410;
    box.innerHTML = `<div class="pf-msg">${gone ? 'This Khelowar account no longer exists. Log out in the settings, or log in with another one.' : 'Log in to keep your matches, earn XP and go up in level. Guests play the same game, but nothing is saved.'}<br><a class="kh-login" href="/auth/login">Login with Khelowar</a></div>`; return;
  }
  const w = PF.who, t = { matches: 0, wins: 0, kills: 0, botKills: 0, rivalDeaths: 0, headshots: 0, seconds: 0 }; for (const m of PF.modes || []) if (!PF.mode || m.mode === PF.mode) for (const k in t) t[k] += m[k];
  const ok = !!PF.modes, stat = (name, v, sub = '') => `<div><dt>${name}</dt><dd>${ok ? v : '–'}<small>${ok ? sub : ''}</small></dd></div>`;
  const list = PF.err && !PF.list ? `<div class="pf-msg">Your matches could not be loaded.<br><button class="wide" data-pf="again">Try again</button></div>`
    : !PF.list ? '<div class="pf-msg">Loading your matches…</div>'
    : !PF.list.length ? `<div class="pf-msg">${PF.mode ? `No ${esc(S.MODE[PF.mode].name)} matches yet.` : 'No matches yet. Press START on the home screen to play your first one.'}</div>`
    : `<table><thead><tr><th>Result</th><th>Match</th><th class="n">Kills</th><th class="n">Deaths</th><th class="n">Headshots</th><th class="n">Damage</th><th class="n">XP</th><th>When</th></tr></thead><tbody>${PF.list.map(matchRow).join('')}</tbody></table>${PF.more ? `<button class="more" data-pf="older"${PF.busy ? ' disabled' : ''}>${PF.busy ? 'Loading…' : PF.err ? 'That did not work. Try again' : 'Show older matches'}</button>` : ''}`;
  box.innerHTML = (w ? `<div class="pf-lv"><b>Level ${w.level}</b><i><u style="width:${Math.round(100 * (w.xp - w.from) / (w.to - w.from))}%"></u></i><span>${w.to - w.xp} XP to level ${w.level + 1}</span></div>` : '')
    + `<div class="pick">${[['', 'All modes'], ...S.MODES.map(m => [m.id, m.name])].map(([id, n]) => `<button data-pf="mode" data-v="${id}" class="${id === PF.mode ? 'on' : ''}" aria-pressed="${id === PF.mode}">${esc(n)}</button>`).join('')}</div>`
    + `<dl class="pf-st">${stat('Matches', t.matches)}${stat('Win rate', t.matches ? Math.round(100 * t.wins / t.matches) + '%' : '–', t.wins ? `${t.wins} won` : '')}${stat('K/D', t.kills + t.rivalDeaths ? (t.kills / Math.max(1, t.rivalDeaths)).toFixed(2) : '–', 'without bots')}${stat('Kills', t.kills, t.botKills ? `+${t.botKills} bots` : '')}${stat('Headshots', t.headshots, 'with bots')}${stat('Time played', playTime(t.seconds))}</dl>`
    + `<div class="pf-list" tabindex="0" aria-label="Your matches">${list}</div>`;
  $('profile').scrollTop = at[0]; if (PF.list) box.querySelector('.pf-list').scrollTop = at[1];
}
$('pfIn').addEventListener('click', e => {
  const b = e.target.closest('[data-pf]'); if (!b) return; const w = b.dataset.pf;
  if (w === 'mode') { PF.mode = b.dataset.v; loadProfile(); $('pfIn').querySelector(`[data-v="${PF.mode}"]`).focus(); } else if (w === 'older') loadProfile(true); else if (w === 'again') loadProfile();
});
$('pfBtn').onclick = () => { PF.mode = ''; $('profile').classList.add('on'); $('pfDone').focus(); if (acctName) loadProfile(); else drawProfile(); };
$('pfDone').onclick = closeSheets;
/* the choices in the settings are <select>s (the code that reads them stays simple), shown as buttons */
const picks = [...document.querySelectorAll('.sens select')].map(sl => { const box = document.createElement('div'); box.className = 'pick'; sl.after(box);
  box.onclick = e => { const b = e.target.closest('button'); if (!b || sl.value === b.dataset.v) return; sl.value = b.dataset.v; sl.dispatchEvent(new Event('change', { bubbles: true })); drawPicks(); box.querySelector('.on').focus(); }; return [sl, box]; });
function drawPicks() { for (const [sl, box] of picks) box.innerHTML = [...sl.options].map(o => `<button data-v="${o.value}" class="${o.value === sl.value ? 'on' : ''}" aria-pressed="${o.value === sl.value}">${esc(o.textContent)}</button>`).join(''); }

/* ---- the list of custom rooms ---- */
function enterRooms() { setState('rooms'); clearMatch(); clearStage(); $('rooms').classList.add('on'); $('roomsErr').textContent = ''; $('createBtn').disabled = false; }
function renderRooms(m) {
  const list = m.list.slice().sort((a, b) => a.id - b.id);
  $('roomList').innerHTML = list.length ? list.map(r => {
    const live = r.st === 'playing', ended = r.st === 'ended', full = r.n >= r.max;
    const status = live ? `<span class="rs live">IN MATCH · ${fmtTime(r.tl)} left</span>` : ended ? '<span class="rs">MATCH ENDING</span>' : '<span class="rs lob">WAITING</span>';
    return `<div class="rrow"><div class="rpic" style="background-image:url(${pic(S.MAP_INFO[r.map] ? r.map : 'depot', true)})"></div><div class="rmain"><div class="rname">${esc(r.name)}</div><div class="rsub">${status}<span>${esc((S.MAP_INFO[r.map] || S.MAP_INFO.depot).name)}</span><span class="rs${r.mode === 'quick' ? '' : ' cl'}">${esc(((S.MODE[r.mode] || S.MODES[0]).name + ((S.MODE[r.mode] || S.MODES[0]).sizes.length > 1 ? ' · ' + (SIZE_NAME[r.size] || 'Squad') : '')).toUpperCase())}</span><span>${r.n}/${r.max} players</span>${r.leader ? `<span>👑 ${esc(r.leader)}</span>` : ''}</div></div>` +
      `<button class="rjoin" data-room="${r.id}"${full ? ' disabled' : ''}>${full ? 'FULL' : live ? 'JOIN MATCH' : 'JOIN'}</button></div>`;
  }).join('') : '<div class="rempty">No custom rooms yet. Make the first one and invite your friends.</div>';
  const full = m.used >= m.cap; $('roomsSub').textContent = full ? 'ALL ROOMS ARE IN USE, A NEW ONE IS NOT POSSIBLE RIGHT NOW' : 'JOIN A ROOM OR MAKE YOUR OWN'; $('createBtn').style.display = full ? 'none' : '';
}
function onMsg(m) {
  switch (m.type) {
    case 'home': goHome(); break;                                                       // the match of a START room is over
    case 'rooms':
      if (want === 'party') { want = ''; net({ type: 'play', party: 1 }); break; }
      if (want === 'play') { want = ''; net({ type: 'play', mode: choice.mode, size: choice.size, map: choice.map, show: homeMap() }); break; }
      if (want === 'room') { want = ''; net({ type: 'join_room', room: PT.room }); break; }
      if (want === 'back') { goHome('That match is over.'); break; }
      if (atHome() && want !== 'rooms') break; want = '';
      if (state !== 'rooms') enterRooms(); renderRooms(m); if (AUTO && !autoRoom) { autoRoom = true; net({ type: 'create_room' }); } break;      // a 'rooms' message means "you are not in a lobby"
    case 'err': if (state === 'rooms') { $('roomsErr').textContent = m.text; $('createBtn').disabled = false; } else if (atHome()) goHome(m.text); else showMsg(m.text, '#ffcf5a', 2500); break;
    case 'welcome':
      want = ''; lobby.auto = !!m.auto; myId = m.id; myTeam = P.team = m.team; targetScore = m.target || 30; score[0] = m.sc[0]; score[1] = m.sc[1]; matchLeft = m.tl;
      sleeveCol();
      netReset(m.t);
      setMapId(m.map); lobby.leader = m.leader; lobby.room = m.room; lobby.bots = m.bots !== false; lobby.marks = m.marks !== false; lobby.mode = m.mode || 'quick'; if (m.size) sqSize = m.size; if (m.lo) lobbyLo = m.lo.slice(); if (m.copt) cOpt = m.copt;
      setMode(lobby.mode);
      if (gunLoot()) { resetInv(); loadoutIds = ['fists']; selectWeapon('fists', true); } else setLoadout(m.lo);
      $('rooms').classList.remove('on'); setStatus('');
      if (m.state === 'playing') { setState('playing'); enterGameUI(); if (!tac()) showMsg('YOU JOINED THE SQUAD — GOOD LUCK', '#6aa8ff', 3000); }
      else if (m.auto) { lobby.players = []; setState('waiting'); waitEnd = nowS() + m.wait; refreshHome(); waitText(); }
      else { enterLobby(); if (AUTO) { const q = new URLSearchParams(location.search); if (q.get('map')) net({ type: 'set_map', map: q.get('map') }); if (q.get('mode')) net({ type: 'set_mode', mode: q.get('mode') }); if (q.get('size')) net({ type: 'set_size', n: +q.get('size') }); if (q.has('start')) setTimeout(() => net({ type: 'start_match' }), 500); } }
      break;
    case 'lobby':
      Voice.sync(m.players, myId);
      setMapId(m.map); lobby.bots = m.bots !== false; lobby.marks = m.marks !== false; lobby.players = m.players; lobby.leader = m.leader; lobby.st = m.st; lobby.tl = m.tl; lobby.t0 = nowS(); lobby.rname = m.rname; lobby.mode = m.mode || 'quick'; if (m.size) sqSize = m.size; if (m.copt) cOpt = m.copt;
      if (state === 'waiting') { waitEnd = nowS() + (m.wait || 0); waitText(); }
      if (state === 'lobby' || state === 'rooms' || state === 'waiting') setMode(lobby.mode);                 // the match's first spawns arrive before its 'start' message
      if (m.weapons) { lobbyLo = m.weapons.slice(); if (!gunLoot() || state === 'lobby') setLoadout(m.weapons); }
      { const mine = m.players.find(p => p.id === myId); if (mine && mine.team !== myTeam) { myTeam = P.team = mine.team; sleeveCol(); } }
      if (m.back && state !== 'lobby' && state !== 'connecting' && state !== 'rooms') enterLobby(); else if (state === 'lobby') refreshLobby();
      break;
    case 'roster': onRoster(m.list); break;
    case 'rtc': Voice.signal(m.from, m.data); break;                          // voice-chat set-up message from another player
    case 's': onSnap(m); break;
    case 'pong': onPong(m); break;
    case 'spawn':
      P.x = m.x; P.y = m.y; P.z = m.z; P.yaw = m.yaw; P.pitch = 0; P.vx = P.vz = P.vy = 0; ep = m.ep; P.hp = 100; P.alive = true; P.prot = m.prot || 0;
      P.air = 0; if (P.knocked) setKnocked(false); proneOn = false; healing = reviving = revivedBy = null; specId = -1;
      if (tac()) { resetInv(); if (gunLoot()) loadoutIds = ['fists']; }                         // Classic: the inventory follows in an 'inv' message (with gun loot: empty hands)
      cooking = false; for (const k in ammoBy) delete ammoBy[k]; if (m.w) selectWeapon(m.w, true); swapT = 0; gun.cd = 0; vmDip = 0;      // you respawn with the weapon you died with; every weapon has a full mag again
      if (loadoutIds.length > 1 && !gunLoot()) { const wb = $('wbar'); wb.classList.remove('pulse'); void wb.offsetWidth; wb.classList.add('pulse'); }   // reminder: pick a weapon from the bar
      gun.ammo = gunLoot() ? 0 : gun.mag; gun.reloading = 0; gun.nades = m.n == null ? 2 : m.n; gun.smokes = m.s == null ? 1 : m.s; gun.molos = m.mo == null ? 2 : m.mo; burnT = 0; nadeCD = 0; bloom = 0; deathCam = 0; el.resp.style.display = 'none';
      break;
    case 'inv': applyInv(m); break;
    case 'grab': { const r = remotes.get(m.id), c = m.id === myId ? selfChar : r && r.mesh.userData.char; if (c && c.move) c.move('pickup'); break; }
    case 'toss': { const r = remotes.get(m.id), c = r && r.mesh.userData.char; if (c && c.toss) c.toss(); break; }          // (your own: throwNadeLocal)
    case 'loot': if (m.box) addCrate(m.box); if (m.all) setLoot(m.all); for (const r of m.add || []) addLoot(r); for (const id of m.rm || []) rmLoot(id); break;
    case 'picked': sfxPick(); pickNote(`${m.n > 1 && !WB[m.k] ? m.n + ' × ' : ''}${itemName(m.k)}`); break;
    case 'zone': zone = { a: m.a, b: m.b, s: m.s, e: m.e, dps: m.dps, ph: m.ph }; if (m.ph > 0 && P.alive) showMsg('⚠ THE NEXT ZONE IS MARKED ON THE MAP', '#9fc4ff', 2500); break;
    case 'plane': plane = m; break;
    case 'aboard': P.prot = 0; P.air = 1; P.alive = true; P.yaw = Math.atan2(-plane.dx, -plane.dz); P.pitch = -0.32; askJump = 0; banner('SAINT MARTIN', 'PICK A PLACE ON THE MAP ' + (IS_TOUCH ? '' : '[' + Binds.key('map') + '] ') + 'AND JUMP', '#fff', 4500); break;
    case 'jumped': Object.assign(P, { x: m.x, y: m.y, z: m.z, vx: m.vx, vz: m.vz, vy: -5, ep: m.ep, air: 2, onGround: false }); ep = m.ep; bigMap(false); break;
    case 'squad_out': myOf = m.of; if (m.team === myTeam) { myRank = m.rank; banner(`#${m.rank} OF ${m.of}`, sqSize > 1 ? 'YOUR SQUAD IS OUT' : 'YOU ARE OUT', '#ff9a6a', 5000); } else if (sqSize > 1) { const d = document.createElement('div'); d.innerHTML = `<span class="k">SQUAD ${m.team + 1} IS OUT · ${m.rank - 1} LEFT</span>`; el.feed.appendChild(d); setTimeout(() => d.remove(), 6000); } break;
    case 'winner': if (m.team === myTeam) { myRank = 1; banner(lastOne(), 'SAINT MARTIN IS YOURS', '#ffcf5a', 5000); } else banner(`${teamName(m.team)} WINS`, '', '#fff', 4000); break;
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
      if (m.copt) cOpt = m.copt; if (m.size) sqSize = m.size; setMode(m.mode); if (m.lo) lobbyLo = m.lo.slice();
      if (tac()) { roundNo = 0; resetInv(); } if (br()) { plane = null; zone = null; myRank = 0; P.air = 0; } sleeveCol();
      if (gunLoot()) { loadoutIds = ['fists']; selectWeapon('fists', true); } else if (m.lo) setLoadout(m.lo);
      setState('playing'); $('end').classList.remove('on'); el.feed.innerHTML = ''; P.shots = P.hits = P.hs = 0;
      enterGameUI(); if (!br()) showMsg(tac() ? 'ROUND BASED — ONE LIFE PER ROUND · NO HEALTH REGEN' : 'MATCH STARTED — GOOD LUCK', '#fff', 3000); break;
    case 'xp': $('endXp').textContent = `+${m.xp} XP on Khelowar`; break;
    case 'end': $('endXp').textContent = ''; setState('ended'); score[0] = m.sc[0]; score[1] = m.sc[1]; nextIn = m.next; bigMap(false); showEnd(m.br); break;
  }
}
function onRoster(list) {
  const ids = new Set(list.map(e => e.id));
  for (const [id, r] of remotes) if (!ids.has(id)) { scene.remove(r.mesh); if (r.chute) scene.remove(r.chute); remotes.delete(id); }
  for (const id of [...info.keys()]) if (!ids.has(id)) info.delete(id);
  for (const e of list) {
    const old = info.get(e.id), had = remotes.get(e.id); if (had && (had.look !== look(e.team) || had.team !== e.team)) { scene.remove(had.mesh); if (had.chute) scene.remove(had.chute); remotes.delete(e.id); }
    info.set(e.id, { name: e.name, team: e.team, bot: e.bot, k: e.k, kills: old ? old.kills : 0, deaths: old ? old.deaths : 0 });
    if (e.id === myId || remotes.has(e.id)) continue;
    const mesh = makeChar(e.team, e.name, true, e.team === myTeam).root; mesh.visible = false; scene.add(mesh);
    remotes.set(e.id, { id: e.id, team: e.team, look: look(e.team), air: 0, chute: null, mesh, buf: [], x: 0, y: 0, z: 0, yaw: 0, h: 1.8, alive: false, crouch: false, prone: false, speed: 0, ep: -1, walkPh: 0, deadT: 0, goneT: 9, flashT: 0, lastShot: -99, seen: false });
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
    r.buf.push({ t: m.t, x: a[1], y: a[2], z: a[3], yaw: a[4], alive: !!a[6], crouch: !!a[7], pose: a[7] | 0, speed: a[10], ep: a[11], lean: a[12] || 0, pitch: a[13] || 0, wi: a[14] | 0, prot: a[15] | 0, fl: a[16] | 0, hp: a[5], air: a[17] | 0, view: a[18] | 0, am: a[19] });
    if (r.buf.length > 24) r.buf.shift();
  }
}
let lastWhiz = 0;
function onShot(m) {
  if (m.id === myId) return;                         // own tracer is drawn locally
  const r = remotes.get(m.id); if (r) { r.flashT = 0.05; r.lastShot = nowS(); }
  if (specFP && m.id === E.id) {                     // you look through the shooter's eyes: flash, kick and casing on the gun in front of you, the tracer leaves its muzzle
    if (!m.n) { const heavy = cur.kick > 0.02; vmKick = Math.min(vmKick + (heavy ? 2 : 1), heavy ? 2.6 : 1.6); camShake = heavy ? 0.012 : 0.004; flashT = 0.045; _d.set(m.b[0] - m.a[0], m.b[1] - m.a[1], m.b[2] - m.a[2]).normalize(); ejectCasing(); }
    camera.updateMatrixWorld(true); muzzle.getWorldPosition(_a); tracer(_a.x, _a.y, _a.z, m.b[0], m.b[1], m.b[2]);
  } else tracer(m.a[0], m.a[1], m.a[2], m.b[0], m.b[1], m.b[2]);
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
  const r = remotes.get(m.id); if (r) { r.swing0 = nowS(); r.lastShot = nowS(); const c = r.mesh.userData.char; if (r.wid === 'fists' && c.move) c.move('punch'); }
  if (specFP && m.id === E.id && cur.melee) { if (curId === 'fists') fistN++; swingT = swingDur = cur.rate * 0.9; }
  if (r) sfxSwing(0.9, { x: r.x, y: r.y + 1.2, z: r.z });
  if (r && r.team !== myTeam) soundPing(r.id + 'm', r.x, r.z, 'step', 16);
}
function setDead(killer) {
  if (!P.alive) return;
  cooking = false; P.alive = false; P.prot = 0; P.hp = 0; P.respawnT = 4; deathCam = 0; lastKillerName = killer; mouseDown = false; adsOff();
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
  setLoot(m.loot); setCrates(m.box); healing = reviving = revivedBy = null; cooking = false;
  for (const r of remotes.values()) r.kn = false;
  if (!tac() || br() !== !!cOpt.br) setMode(cOpt.br ? 'classic' : 'rounds');          // (normally known from 'welcome' or 'start')
  if (br()) { if (m.join) { banner('MATCH RUNNING', 'YOU PLAY IN THE NEXT ONE — WATCHING', '#9fc4ff', 3500); specT = 0; } return; }
  if (m.join) banner('YOU ARE IN', 'YOU PLAY FROM THE NEXT ROUND — WATCHING YOUR TEAM', '#9fc4ff', 3500);
  else banner(`ROUND ${m.r}`, `BLUE ${m.sc[0]}  —  ${m.sc[1]} RED  ·  FIRST TO 3${gunLoot() ? ' · FIND A WEAPON!' : ''}`, '#fff', 3500);
}
function onRoundEnd(m) {
  roundPost = true; score[0] = m.sc[0]; score[1] = m.sc[1]; cooking = false; healing = reviving = null;
  const win = m.w === myTeam, t = m.w < 0 ? 'ROUND DRAW' : win ? 'ROUND WON' : 'ROUND LOST';
  banner(t, `BLUE ${m.sc[0]}  —  ${m.sc[1]} RED${m.over ? '' : '  ·  NEXT ROUND IN ' + m.next + 's'}`, m.w < 0 ? '#fff' : win ? '#7bd34a' : '#ff5a4a', Math.max(2000, (m.next - 0.6) * 1000));
}

/* ---- remote interpolation ---- */
const BODY_T = 0.9;                                     // seconds a dead body can be seen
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
        let vx = (last.x - p.x) / span, vz = (last.z - p.z) / span; const sp = Math.hypot(vx, vz); if (sp > 9 && !last.air) { vx *= 9 / sp; vz *= 9 / sp; }
        const k = Math.min(rt - last.t, EXTRAP_MAX);
        _ex.x = tx + vx * k; _ex.z = tz + vz * k; _ex.y = ty; _ex.h = POSE_H[last.pose | 0]; resolve(_ex); tx = _ex.x; tz = _ex.z;   // not through walls
      }
    }
    /* smooth corrections: a jump in the target (a guess that was off, a burst after a stall) becomes an offset that fades in ~0.1 s, so they glide, not teleport */
    const cep = (f >= 0.5 ? b : a).ep;
    if (r.tx === undefined || r.oep !== cep) r.ox = r.oz = 0;
    else {
      const sx = tx - r.tx, sz = tz - r.tz, step = Math.hypot(sx, sz), maxStep = ((f >= 0.5 ? b : a).air ? 60 : 11) * dt + 0.01;
      if (step > 4) r.ox = r.oz = 0;                           // really far: just put them there
      else if (step > maxStep) { const k = 1 - maxStep / step; r.ox -= sx * k; r.oz -= sz * k; }
      const d = Math.exp(-dt / 0.1); r.ox *= d; r.oz *= d;
      const ol = Math.hypot(r.ox, r.oz); if (ol > 1.5) { r.ox *= 1.5 / ol; r.oz *= 1.5 / ol; }
    }
    r.oep = cep; r.tx = tx; r.tz = tz;
    r.x = tx + r.ox; r.y = ty; r.z = tz + r.oz;
    r.yaw = a.yaw + angDiff(a.yaw, b.yaw) * f; r.lean = (a.lean || 0) + ((b.lean || 0) - (a.lean || 0)) * f; r.pitch = (a.pitch || 0) + ((b.pitch || 0) - (a.pitch || 0)) * f;
    if (r.pvx === undefined || a.ep !== b.ep || Math.hypot(r.x - r.px, r.z - r.pz) > 2) { r.mvx = r.mvz = r.mvy = 0; }                       // first frame / respawn: no velocity
    else if (dt > 0) { const k = Math.min(1, dt * 9), kh = Math.min(1, dt * 18); r.mvx += ((r.x - r.px) / dt - r.mvx) * kh; r.mvz += ((r.z - r.pz) / dt - r.mvz) * kh; r.mvy += ((r.y - r.py) / dt - r.mvy) * k; }
    r.pvx = 1; r.px = r.x; r.py = r.y; r.pz = r.z;
    const c = f >= 0.5 ? b : a; r.alive = c.alive; r.crouch = c.crouch; r.prone = c.pose === 2; r.speed = b.speed; r.h = POSE_H[c.pose | 0]; r.kn = r.alive && !!(c.fl & 1); r.rvd = r.kn && !!(c.fl & 2); r.hp = c.hp; r.view = c.view; r.am = c.am; r.fl = c.fl; r.pose = c.pose;
    r.air = c.alive ? c.air : 0; const m = r.mesh, ch = m.userData.char;
    if (airRemote(r, dt)) continue;
    { const ally = r.team === myTeam, show = !ally && lobby.marks !== false && !FX.smokeBlocks(camera.position.x, camera.position.y, camera.position.z, r.x, r.y + 1.3, r.z);   // no enemy name tag through smoke; teammates have their badge (updateMates)
      for (const o of ch.marks) o.visible = show;
      if (r.knMark !== r.kn && ch.marks[0]) { r.knMark = r.kn; ch.marks[0].material.color.setHex(r.kn ? 0xff9a2a : look(r.team) === 0 ? 0x3d8bff : 0xff3a2a); } }   // knocked teammate: orange diamond
    ch.setKnocked(r.kn);
    if (!r.alive) {
      for (const o of ch.marks) o.visible = false; if (ch.hit && r.hitOn) { ch.hit(0); r.hitOn = false; }
      if ((r.goneT += dt) > BODY_T) { m.visible = false; ch.flash.visible = false; continue; }      // the body falls and is gone; what is left is the crate
      if (!r.deadFx) { r.deadFx = true; r.rlLeft = 0; FX.blood(r.x, r.y + 1.2, r.z, false); }
      if (ch.rich) {                                           // death animation: falls backwards, so turn the body to face the shooter and it drops away from them
        ch.setPose(r.prone ? 2 : r.crouch ? 1 : 0); ch.update(dt, 0, false);
        m.rotation.set(0, r.fall ? Math.atan2(r.fall[0], r.fall[1]) : r.yaw, 0); m.position.set(r.x, r.y, r.z); ch.flash.visible = false; m.visible = true; continue;
      }
      r.deadT += dt; const p = Math.min(r.deadT / 0.6, 1), e = 1 - Math.pow(1 - p, 2.4), A = (e + Math.sin(p * Math.PI) * 0.07 * (1 - p)) * Math.PI / 2 * 0.98;
      let df = -1, dr = 0; if (r.fall) { const sy = Math.sin(r.yaw), cy = Math.cos(r.yaw); df = -r.fall[0] * sy - r.fall[1] * cy; dr = r.fall[0] * cy - r.fall[1] * sy; }   // fall away from the shooter
      m.rotation.set(-df * A, r.yaw + (r.twist || 0) * e, -dr * A); m.position.set(r.x, r.y + e * 0.12, r.z); ch.flash.visible = false;
    } else {
      r.deadT = r.goneT = 0; r.deadFx = false; if (ch.hit) { const hf = r.hitT > 0 ? (r.hitT -= dt, Math.max(0, r.hitT) / 0.12) : 0; if (hf > 0 || r.hitOn) { ch.hit(hf); r.hitOn = hf > 0; } }
      ch.setPose(r.prone ? 2 : r.crouch ? 1 : 0);
      /* the speed you SEE, not r.speed: that one is the newest from the server, while the body is drawn a little in the past (the feet would stop before the body does) */
      { const sy = Math.sin(r.yaw), cy = Math.cos(r.yaw); ch.update(dt, Math.hypot(r.mvx, r.mvz), true, -r.mvx * sy - r.mvz * cy, r.mvx * cy - r.mvz * sy, r.mvy > 3.2 || r.mvy < -4.5, r.rlLeft > 0 ? r.rlTot : 0); }
      if (r.rlLeft > 0) r.rlLeft -= dt;
      ch.setHeld(r.view >> 2 & 3); ch.setWeapon(r.wid = (WEAPONS[c.wi | 0] || WEAPONS[0]).id);
      if (r.speed > 1.5 && !r.crouch) { r.stepT = (r.stepT || 0) - dt * (r.speed / 5); if (r.stepT <= 0) { r.stepT = 0.42; sfxStep((r.speed > 6 ? 2.6 : 1.7) * (r.team === myTeam ? 0.3 : 1), { x: r.x, y: r.y + 0.1, z: r.z }, r.speed > 6); if (r.team !== myTeam) soundPing(r.id + 's', r.x, r.z, 'step', r.speed > 6 ? 34 : 24); } }   // other players' footsteps, in 3D
      m.rotation.set(0, r.yaw, -r.lean * LEAN_TILT); m.position.set(r.x + Math.cos(r.yaw) * r.lean * LEAN_BODY, r.y, r.z - Math.sin(r.yaw) * r.lean * LEAN_BODY); { const sw = r.swing0 ? (nowS() - r.swing0) / 0.45 : 1; 
        if (r.far) { } else { const o = { x: m.position.x, y: r.y + (r.prone ? 0.3 : r.crouch ? 0.95 : 1.35), z: m.position.z }, room = rayWorld(o, { x: -Math.sin(r.yaw), y: 0, z: -Math.cos(r.yaw) }, 2) - 0.08;
        ch.aim(r.pitch || 0, sw > 0 && sw < 1 ? sw : 0, true, room); } }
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
const boomLight = new THREE.PointLight(0xff9040, 0, 28, 0); boomLight.position.set(0, -50, 0); scene.add(boomLight);
const fireGeo = new THREE.SphereGeometry(1, 14, 10);
function syncNades(list) {
  const seen = new Set();
  for (const [id, x, y, z, k] of list) {
    seen.add(id);
    let n = nadeMeshes.get(id);
    if (!n) { let m; if (k === 1) m = smokeCan(); else if (k === 2) m = moloBottle(); else { m = new THREE.Group(); m.add(new THREE.Mesh(nGeo, nMat)); const cap = new THREE.Mesh(nCap, nMat2); cap.position.y = 0.12; m.add(cap); } m.traverse(o => { if (o.isMesh) o.castShadow = true; }); m.position.set(x, y, z); scene.add(Post.fast(m)); n = { m, x, y, z }; nadeMeshes.set(id, n); }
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
  if (boomLight.intensity > 0) { boomLight.intensity = Math.max(0, boomLight.intensity - dt * 160 * LK); if (boomLight.intensity === 0) boomLight.position.y = -50; }
}
function clearNades() { for (const n of nadeMeshes.values()) scene.remove(n.m); nadeMeshes.clear(); for (const b of booms) scene.remove(b.m); booms.length = 0;
  for (const l of [tracers, parts]) { for (const o of l) scene.remove(o.m); l.length = 0; } boomLight.intensity = 0; boomLight.position.y = -50; FX.clear(); clearMarks(); }
function onBoom(m) {
  boomLight.position.set(m.x, m.y + 1.5, m.z); boomLight.intensity = 90 * LK;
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
  if (nadeCount(kind) <= 0) { if (kind !== 'frag' || tac()) showMsg(NADE_UI[kind][3], '#ddd', 800); return; }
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
  cooking = false; if (selfChar && selfChar.toss) selfChar.toss(); if (cookKind === 'smoke') gun.smokes--; else if (cookKind === 'molo') gun.molos--; else gun.nades--; nadeCD = 0.8; sfxThrow(); vmKick = 1; ads = false;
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
const vmMolo = moloBottle(); vmMolo.scale.setScalar(0.62); vmMolo.visible = false; camera.add(vmMolo); vmMolo.traverse(o => { o.renderOrder = 6; }); for (const o of [vmNade, vmSmoke, vmMolo]) Post.fast(o);
function updateCook(dt) {
  if (cooking && (!P.alive || P.knocked || state !== 'playing')) cooking = false;
  const smk = cookKind !== 'frag', molo = cookKind === 'molo', rem = molo ? MOLO_FUSE : smk ? SMOKE_FUSE : NADE_TOTAL - (nowS() - cook0);
  if (cooking && rem <= 0) cooking = false;           // it went off in your hand (the server decides)
  const held = specOn && specFP ? [null, vmNade, vmSmoke, vmMolo][(remotes.get(E.id) || {}).view >> 2 & 3] : null;
  cookF += ((cooking || held ? 1 : 0) - cookF) * Math.min(1, dt * 10);
  const box = $('cook');
  if (specOn) { box.style.display = 'none'; trajPts.visible = endPts.visible = false; for (const o of [vmNade, vmSmoke, vmMolo]) o.visible = o === held && cookF > 0.15; if (held) { held.position.set(0.17, -0.17 - (1 - cookF) * 0.3, -0.5); held.rotation.set(held === vmMolo ? 0.55 : 0.3, 0, Math.sin(nowS() * 3) * 0.12); } return; }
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
  const Q = specOn ? E : P;
  let s = cur.spread + Math.min(Math.hypot(Q.vx, Q.vz) / 8, 1) * cur.move + bloom;
  if (!Q.onGround) s += 0.035; if (Q.crouch) s *= 0.65; if (Q.prone) s *= 0.7; if (adsT > 0.5) s *= cur.adsMul || 0.45;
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
  if (melee) { if (curId === 'fists') { fistN++; if (selfChar) selfChar.move('punch'); } swingT = swingDur = cur.rate * 0.9; sfxSwing(0.5, 0); net({ type: 'fire', d: dir, rt }); return; }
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
  if (!tac() || state !== 'playing' || !P.alive || P.knocked || healing || reviving) return;
  if ((inv[k] | 0) <= 0) { showMsg(k === 'med' ? 'NO MEDKITS' : 'NO BANDAGES', '#ddd', 900); return; }
  if (P.hp >= (k === 'band' ? 75 : 100) - 0.5) { showMsg(k === 'band' && P.hp < 100 ? 'BANDAGES ONLY HEAL UP TO 75' : 'HEALTH IS FULL', '#ddd', 1100); return; }
  if (cooking) cancelCook(true);
  gun.reloading = 0; ads = false; mouseDown = false;
  healing = { t0: nowS(), d: ITEMS[k].t, label: k === 'med' ? 'USING MEDKIT' : 'USING BANDAGE' }; net({ type: 'heal', k });
}
function cancelHeal() { if (!healing) return; healing = null; net({ type: 'heal_cancel' }); }
let useTgt = null, near = [], pickSel = null, pickRest = 0;
const _ud = new THREE.Vector3();
/* Walking over things picks them up by itself (the server does that, see wanted() there); this is the same question for the list on the screen:
   'auto' = goes in the bag as soon as you are close, 'swap' = it would take the place of something you carry, so you have to press the key, '' = no use to you */
function wantItem(it) {
  const k = it.k, W = WB[k];
  if (W) return W.melee ? (!inv.m ? 'auto' : inv.m === k ? '' : 'swap') : inv.g.includes(k) || inv.g.length < 2 ? 'auto' : 'swap';
  if (AMMO[k]) return 'auto';
  if (k === 'nade' || k === 'smoke' || k === 'molo') return gun[k === 'nade' ? 'nades' : k === 'smoke' ? 'smokes' : 'molos'] < S.ITEMS[k].max ? 'auto' : '';
  if (k === 'med' || k === 'band') return inv[k] < S.ITEMS[k].max ? 'auto' : '';
  return k === 'vest' ? (inv.v ? '' : 'auto') : k === 'helm' ? (inv.h ? '' : 'auto') : 'swap';
}
function findUse() {                                   // what [F] would do right now: revive a knocked teammate next to you, else take the chosen item of the list
  useTgt = null; near = [];
  if (!tac() || state !== 'playing' || !P.alive || P.knocked || reviving || P.air) return;
  for (const r of remotes.values()) if (r.alive && r.kn && !r.rvd && r.team === myTeam && Math.hypot(r.x - P.x, r.z - P.z) < 2.1 && Math.abs(r.y - P.y) < 1.4) { useTgt = { rev: r.id }; return; }
  camera.getWorldDirection(_ud); let best = null, bs = -1e9;
  for (const it of loot.values()) {
    const d = Math.hypot(it.x - P.x, it.z - P.z); if (d > 2.3 || Math.abs(it.y - P.y) > 1.6 || it.wait > nowS() || !(it.w = wantItem(it))) continue;
    const ex = it.x - camera.position.x, ey = it.y + 0.1 - camera.position.y, ez = it.z - camera.position.z, l = Math.hypot(ex, ey, ez) || 1;
    near.push(it); const s = (ex * _ud.x + ey * _ud.y + ez * _ud.z) / l - d * 0.3 + (it.w === 'swap' ? 0.15 : 0); if (s > bs) { bs = s; best = it; }
  }
  if (!best) { pickSel = null; return; }
  near.sort((a, b) => a.id - b.id); const sel = near.find(q => q.id === pickSel); if (!sel) pickSel = null;       // (chosen with the wheel; otherwise the one you look at)
  useTgt = { it: sel || best };
}
function pickItem(it) { if (!it || !loot.has(it.id)) return; it.wait = nowS() + 0.6; pickSel = null; net({ type: 'pick', id: it.id }); }
function doUse(on) {
  if (!on) { if (reviving || reviveAsk) { net({ type: 'revive_stop' }); reviving = null; } reviveAsk = false; return; }
  if (!useTgt) return;
  if (useTgt.rev != null) { if (healing) cancelHeal(); if (cooking) cancelCook(true); gun.reloading = 0; reviveAsk = true; net({ type: 'revive_start', id: useTgt.rev }); return; }
  pickItem(useTgt.it);
}
/* the list of everything within reach: [F] takes the marked row, the wheel marks another one, on a phone you tap a row */
const LIST_MAX = IS_TOUCH ? 4 : 8; let listKey = '';
function drawNear() {
  const box = $('near'); if (!near.length) { if (listKey) { listKey = ''; box.style.display = 'none'; } return; }
  const sel = useTgt.it, i0 = clamp(near.indexOf(sel) - 4, 0, Math.max(0, near.length - LIST_MAX)), rows = near.slice(i0, i0 + LIST_MAX), cr = sel.c && crates.get(sel.c), old = W => W.melee ? inv.m : inv.g.includes(curId) ? curId : inv.g[0];
  const key = rows.map(q => q.id + ':' + q.n + q.w).join() + '|' + sel.id + '|' + curId + inv.g + inv.m + near.length; if (key === listKey) return; listKey = key;
  box.innerHTML = `<h4>${cr ? esc(cr.name.toUpperCase()) + '’S CRATE' : 'NEARBY'}${near.length > 1 && !IS_TOUCH ? '<i>WHEEL</i>' : ''}</h4>` + rows.map(it => { const W = WB[it.k]; return `<div class="nr${it === sel ? ' sel' : ''}" data-id="${it.id}">${it === sel && !IS_TOUCH ? `<b>${esc(Binds.key('use'))}</b>` : ''}<span>${esc(itemName(it.k))}${!W && it.n > 1 ? ' × ' + it.n : W && !W.melee && it.n ? ` (${it.n})` : ''}</span>${it.w === 'swap' && W ? `<em>${IS_TOUCH ? '⇄' : 'REPLACES'} ${esc(itemName(old(W)))}</em>` : ''}</div>`; }).join('') + (near.length > rows.length ? `<small>${near.length - rows.length} MORE</small>` : '');
  box.style.display = 'block';
}
$('near').addEventListener('touchstart', e => { const b = e.target.closest('.nr'); if (b) pickItem(loot.get(+b.dataset.id)); e.preventDefault(); e.stopPropagation(); }, { passive: false });
function pickNote(t) {                                 // what you just picked up, a few lines under each other
  const box = $('picks'), d = document.createElement('div'); d.textContent = '+ ' + t; box.appendChild(d); while (box.children.length > 5) box.firstChild.remove(); setTimeout(() => d.classList.add('out'), 1500); setTimeout(() => d.remove(), 1900);
}
let reviveAsk = false;

function updatePlayer(dt, ctl) {
  if (!P.alive) {
    proneOn = false; P.prone = false; P.lean = 0; deathCam = Math.min(deathCam + dt * 2, 1); P.respawnT = Math.max(0, P.respawnT - dt);
    if (tac()) { const sp = remotes.get(specId); el.resp.innerHTML = (sp && sp.alive && specOn ? 'WATCHING ' + esc(((info.get(specId) || {}).name || '').toUpperCase()) : roundPost ? 'ROUND OVER' : br() && myRank ? '#' + myRank + ' OF ' + myOf : 'ELIMINATED') + `<small>${sp && sp.alive && specOn ? (roundPost ? 'round over' : br() && myRank ? '#' + myRank + ' of ' + myOf : 'you are out') : lastKillerName ? 'by ' + esc(lastKillerName) + ' · ' : ''}${sp && sp.alive && specOn ? (IS_TOUCH ? ' · FIRE = next' : ` · click = next · ${esc(Binds.key('view'))} = ${specBehind ? 'their own view' : 'from behind'}`) : br() ? `the match goes on until one ${sqSize > 1 ? 'squad' : 'player'} is left` : 'you play again next round'}</small>`; }
    else el.resp.innerHTML = `Respawning in ${Math.max(1, Math.ceil(P.respawnT))}<small>${lastKillerName ? 'Eliminated by ' + esc(lastKillerName) : ''}</small>`;
    return;
  }
  const K = ctl ? keys : {};
  const kc = Binds.map;
  if (P.air) { airStep(dt, K, ctl); return; }
  let fwd = (K[kc.fwd] ? 1 : 0) - (K[kc.back] ? 1 : 0), str = (K[kc.right] ? 1 : 0) - (K[kc.left] ? 1 : 0);
  if (IS_TOUCH && ctl) { fwd = touch.moveY; str = touch.moveX; }
  if (reviving && Math.hypot(fwd, str) > 0.12) { doUse(false); showMsg('REVIVE STOPPED', '#ddd', 800); }      // walking away stops the revive
  if (reviving) fwd = str = 0;
  if (P.knocked) proneOn = true;                    // knocked: on the ground until someone revives you
  /* prone (the prone key toggles; crouch / Ctrl / jump stand you up again - Space doesn't jump on that press) */
  let stoodUp = false; const jumpHeld = !!(K[kc.jump] || (IS_TOUCH && ctl && touch.jump)); if (!jumpHeld) jumpBlock = false;
  if (proneOn && !P.knocked && (K[kc.jump] || K[kc.crouch] || K.ControlLeft || (IS_TOUCH && ctl && (touch.jump || touch.crouch)))) { proneOn = false; stoodUp = true; if (jumpHeld) jumpBlock = true; if (IS_TOUCH) { $('tbProne').classList.remove('on'); $('tbCrouch').classList.remove('on'); touch.crouch = false; } }
  const wade = S.sea ? clamp(S.sea - P.y, 0, S.SWIM_D) : 0; if (wade > 0.4 && proneOn && !P.knocked) proneOn = false;                  // how deep you stand in the sea
  P.prone = proneOn; P.crouch = proneOn || !!(K[kc.crouch] || K.ControlLeft || (IS_TOUCH && ctl && touch.crouch)); if (wade > 0.75 && !proneOn) P.crouch = false;
  const moving = Math.hypot(fwd, str) > 0.12;
  let wantLean = P.knocked ? 0 : ((K[kc.leanR] ? 1 : 0) - (K[kc.leanL] ? 1 : 0)) + (IS_TOUCH && ctl ? (touch.leanR ? 1 : 0) - (touch.leanL ? 1 : 0) : 0);
  wantLean = P.prone ? 0 : clamp(wantLean, -1, 1);                  // no leaning while lying down
  if (wantLean) {                                                    // can't lean into a wall
    const ey = P.y + P.eye, rx = Math.cos(P.yaw) * wantLean, rz = -Math.sin(P.yaw) * wantLean;
    if (!hasLOS(P.x, ey, P.z, P.x + rx * (LEAN_EYE + 0.15), ey, P.z + rz * (LEAN_EYE + 0.15))) wantLean = 0;
  }
  P.lean += (wantLean - P.lean) * Math.min(1, dt * 12);
  ads = adsHeld && !cur.melee && !cooking && !P.knocked && !healing && !reviving;
  const wantSprint = !(ads && gun.reloading <= 0) && (K[kc.sprint] || (IS_TOUCH && touch.moveY > 0.85 && Math.abs(touch.moveX) < 0.55)) && fwd > 0 && !P.crouch && !(mouseDown && (cur.melee || gun.ammo > 0)) && gun.reloading <= 0 && !healing;
  sprintT += ((wantSprint && moving ? 1 : 0) - sprintT) * Math.min(1, dt * 10);
  const sprinting = sprintT > 0.5;
  let speed = sprinting ? 8.2 : 5.3; if (P.crouch) speed = 2.6; if (P.prone) speed = 1.1; if (ads && gun.reloading <= 0) speed *= 0.6; if (gun.reloading > 0) speed *= 0.85; speed *= cur.speed;
  if (healing) speed = Math.min(speed, 1.6); if (P.knocked) speed = 0.95;                          // healing: a slow walk · knocked: a crawl
  if (wade > 0.25) speed *= 1 - 0.55 * clamp((wade - 0.25) / 1.0, 0, 1);
  let wx = 0, wz = 0;
  if (moving) { const l = Math.hypot(fwd, str), mg = Math.min(1, l), f = fwd / l * mg, s = str / l * mg; wx = -Math.sin(P.yaw) * f + Math.cos(P.yaw) * s; wz = -Math.cos(P.yaw) * f + -Math.sin(P.yaw) * s; }
  const acc = P.onGround ? (moving ? 14 : 10) : 2.5;
  P.vx += (wx * speed - P.vx) * Math.min(1, acc * dt); P.vz += (wz * speed - P.vz) * Math.min(1, acc * dt);
  if ((K[kc.jump] || (ctl && touch.jump)) && P.onGround && !stoodUp && !jumpBlock && !P.knocked) {
    const wv = findWindow(moving ? wx : 0, moving ? wz : 0);                  // a window right in front of you: jump = climb out of it (or in)
    const mt = wv ? null : findMantle(moving ? wx : 0, moving ? wz : 0);      // an obstacle right in front: jump = climb / vault it, not hop on the spot
    if (wv) { vault = wv; sfxStep(0.3); P.vx = P.vz = 0; }
    else if (mt) { P.vy = mt.vy; mantleT = 0.7; mantleX = mt.dx; mantleZ = mt.dz; sfxStep(0.35); } else P.vy = wade > 0.9 ? 3.2 : 7.3;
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
  adsOn = ads && gun.reloading <= 0 && swapT <= 0.15; adsT += ((adsOn ? 1 : 0) - adsT) * Math.min(1, dt * 12);
  gun.cd -= dt; swapT -= dt; nadeCD -= dt; if (!mouseDown) firedHeld = false; bloom = Math.max(0, bloom - dt * 0.05);
  if (gun.reloading > 0) { gun.reloading -= dt; if (gun.reloading <= 0) finishReloadLocal(); }
  if (healing && mouseDown) { cancelHeal(); showMsg('HEALING STOPPED', '#ddd', 700); firedHeld = true; }       // shooting stops the medkit
  if (ctl && mouseDown && gun.cd <= 0 && swapT <= 0 && gun.reloading <= 0 && !sprinting && !cooking && !P.knocked && !healing && !reviving && !(firedHeld && !cur.auto && !cur.melee)) { if (cur.melee || gun.ammo > 0) playerFire(); else { startReload(); if (gun.cd <= 0) { sfxEmpty(); gun.cd = 0.3; firedHeld = true; } } }
}
let specT = 0, healF = 0;
/* Mantle: pressing jump with a ledge in front of you (a crate, a low wall, a window sill, a stair side, a 1 m watchtower step ...) boosts the jump just high enough to get over it and pushes you
   forward, so you climb onto it (or vault it, if it is thin). Ledges must be between a step and ~2 m above your feet, with room for your head on top. Railings are not climbable this way (those of the island: findWindow). */
let mantleT = 0, mantleX = 0, mantleZ = 0;
const MANTLE_MAX = 2.0, MANTLE_REACH = 0.3;
function findMantle(mx, mz) {
  const ml = Math.hypot(mx, mz), look = [-Math.sin(P.yaw), -Math.cos(P.yaw)];
  const dirs = ml > 0.1 ? [[mx / ml, mz / ml], look] : [look];
  const boxes = S.near(P.x, P.z), minDy = S.STEP + 0.06;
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
/* Windows (the log houses and every house of the island): jump while facing a window, close to it, on the same floor = you climb crouched over the sill and out (or in from outside); out of an upper window you drop to the ground.
   A scripted move (no collision for 0.7 s): to the middle of the opening, then 1 m past the wall, then physics takes over again. */
let vault = null;
function findWindow(mx, mz) {
  const ml = Math.hypot(mx, mz), look = [-Math.sin(P.yaw), -Math.cos(P.yaw)], dirs = ml > 0.1 ? [[mx / ml, mz / ml], look] : [look];
  let best = null, bd = 1e9;
  if (S.island) for (const f of S.island.frames) {                           // the island: every window is in one list. fl = the floor inside; outside the ground may be a good bit lower
    if (f.door || f.w < 1 || f.y1 - f.y0 < 0.9 || Math.abs(P.x - f.x) > 2.2 || Math.abs(P.z - f.z) > 2.2 || P.y > f.fl + 0.5 || P.y < f.fl - 1.2) continue;
    const nx = f.ax ? 0 : 1, nz = f.ax ? 1 : 0, d = (P.x - f.x) * nx + (P.z - f.z) * nz, lat = f.ax ? P.x - f.x : P.z - f.z, wx = d >= 0 ? -nx : nx, wz = d >= 0 ? -nz : nz;
    if (Math.abs(d) > P.r + 0.95 || Math.abs(lat) > f.w / 2 + 0.25 || Math.abs(d) >= bd || !dirs.some(([dx, dz]) => dx * wx + dz * wz > 0.6)) continue;
    const m = Math.max(0, f.w / 2 - 0.45), l = clamp(lat, -m, m); bd = Math.abs(d);
    best = { t: 0, dur: 0.7, x0: P.x, y0: P.y, z0: P.z, dx: wx, dz: wz, ys: f.y0 + 0.05, kx: f.ax ? f.x + l : f.x, kz: f.ax ? f.z : f.z + l, ex: 0, ez: 0 }; const land = vaultLand(best); if (land > 0.25) { best = null; bd = 1e9; }                      // the next wall is right behind it: no way through
  }
  if (S.island) for (const b of S.near(P.x, P.z)) {                           // the railings of the island (galleries of the resorts, look-outs, ship, jetty): over the top and down on the other side
    if (b.mat !== 'rail' || P.y > b.minY + 0.6 || P.y < b.minY - 0.35) continue;
    const ax = b.sx > b.sz, cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2, L = (ax ? b.sx : b.sz) / 2, d = ax ? P.z - cz : P.x - cx, lat = ax ? P.x - cx : P.z - cz, wx = ax ? 0 : d >= 0 ? -1 : 1, wz = ax ? d >= 0 ? -1 : 1 : 0;
    if (Math.abs(d) > P.r + 0.6 || Math.abs(lat) > L + 0.1 || Math.abs(d) >= bd || !dirs.some(([dx, dz]) => dx * wx + dz * wz > 0.6)) continue;
    for (const o of [0, 0.45, -0.45]) {                                      // a pillar in the way: a bit to the side of it
      const m = Math.max(0, L - 0.35), l = clamp(lat + o, -m, m), v = { t: 0, dur: 0.65, rail: true, x0: P.x, y0: P.y, z0: P.z, dx: wx, dz: wz, ys: b.top + 0.05, kx: ax ? cx + l : cx, kz: ax ? cz : cz + l, ex: 0, ez: 0 };
      if ([-0.25, 0, 0.25].some(s => [0.2, 1].some(h => !hasLOS(v.kx - wx * 0.4 - wz * s, v.ys + h, v.kz - wz * 0.4 + wx * s, v.kx + wx * 0.85 - wz * s, v.ys + h, v.kz + wz * 0.85 + wx * s))) || vaultLand(v) > 0.25) continue;
      best = v; bd = Math.abs(d); break;
    }
  }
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
/* where you come down behind the window: the first of a few spots with nothing in the way (furniture). Sets v.ex / v.ez / v.ye, returns how badly the best spot is blocked */
function vaultLand(v) {
  let bd = 1e9;
  for (const [f, l] of [[0.85, 0], [1.15, 0], [0.85, 0.45], [0.85, -0.45], [1.15, 0.6], [1.15, -0.6], [1.5, 0], [0.65, 0]]) {
    const x = v.kx + v.dx * f - v.dz * l, z = v.kz + v.dz * f + v.dx * l, y = Math.max(v.ys - 0.75, Math.min(v.ys + 0.3, groundAt({ x, y: v.ys, z }))), e = { x, y, z, h: 1.8, r: P.r }; resolve(e);
    const d = Math.hypot(e.x - x, e.z - z) + (hasLOS(v.kx, v.ys + 0.35, v.kz, x, v.ys + 0.35, z) ? 0 : 5); if (d < bd - 0.02) { bd = d; v.ex = x; v.ez = z; v.ye = y; } if (bd < 0.05) break;
  }
  return bd;
}
function vaultStep(dt) {
  const v = vault, ease = x => x * x * (3 - 2 * x); v.t += dt;
  const u = Math.min(1, v.t / v.dur), a = ease(Math.min(1, u / 0.5)), b = ease(Math.max(0, (u - 0.5) / 0.5));
  P.x = u < 0.5 ? v.x0 + (v.kx - v.x0) * a : v.kx + (v.ex - v.kx) * b; P.z = u < 0.5 ? v.z0 + (v.kz - v.z0) * a : v.kz + (v.ez - v.kz) * b;
  if (v.ye === undefined) vaultLand(v);                                       // down again on the other side: rooms are low, standing up on the sill you would hit the ceiling
  P.y = v.y0 + (v.ys - v.y0) * ease(Math.min(1, u / 0.4)) + (v.ye - v.ys) * b; P.vx = P.vz = P.vy = 0; P.onGround = false;
  if (u >= 1) { P.vx = v.dx * 2.2; P.vz = v.dz * 2.2; sfxStep(0.3); vault = null; }
}
function spectate(dt) {                               // Classic, dead: after a moment the camera follows a teammate who is still in the round
  if (!tac() || P.alive || state !== 'playing') return null;
  specT -= dt; if (specT > 0) return null;
  let r = remotes.get(specId);
  if (!r || !r.alive) { specId = -1; const l = specList(); if (l.length) { r = l[0]; specId = r.id; } }
  return r && r.alive ? r : null;
}
const specList = () => { const a = [...remotes.values()].filter(q => q.alive && !(q.air === 1)), m = a.filter(q => q.team === myTeam); return m.length || !br() ? m : a; };      // your team; in Classic anybody once your squad is out
function nextSpec() {
  const list = specList(); if (!list.length) return;
  const i = list.findIndex(q => q.id === specId); specId = list[(i + 1) % list.length].id; specT = 0;
}
function updateCamera(dt) {
  camPlace(dt); Island.clear = tpView || (specOn && !specFP) ? tpDist : 0;                     // leaves in front of your soldier are not drawn
}
/* Watching somebody: E stands in for P in the camera code below, so you get exactly what they see: first person with their gun in front of you, down the sights or through the scope,
   or the camera behind them when they play that way (they send how they see the game, see `view` in shared.js). The view key switches to a camera that is always behind them. */
let specOn = false, specFP = false, specBehind = false, mineW = null;      // specFP = through their eyes right now, mineW = the weapon you held yourself
const E = { id: -1, x: 0, y: 0, z: 0, vx: 0, vz: 0, vy: 0, yaw: 0, pitch: 0, lean: 0, eye: 1.65, alive: true, onGround: true, crouch: false, prone: false, knocked: false, air: 0, hp: 100 };
function holdWeapon(id) { curId = id; cur = WB[id]; vmDip = 1; swingT = 0; setViewWeapon(id); setTxt('wname', cur.name); $('ammoSub').style.display = 'none'; }
function watchStep(r, dt) {
  const fresh = E.id !== r.id, k = fresh || Math.hypot(r.x - E.x, r.z - E.z) > 4 ? 1 : 1 - Math.exp(-dt * 26), ka = fresh ? 1 : 1 - Math.exp(-dt * 24);
  if (fresh) { E.id = r.id; if (mineW == null) mineW = curId; adsT = sprintT = vmKick = swingT = flashT = 0; sleeveMat.color.copy(lin(look(r.team) === 0 ? 0x4a6594 : 0x8c3d33)); document.body.classList.add('spec'); el.resp.style.display = 'block'; }
  E.x += (r.x - E.x) * k; E.y += (r.y - E.y) * k; E.z += (r.z - E.z) * k; E.yaw += angDiff(E.yaw, r.yaw) * ka; E.pitch += ((r.pitch || 0) - E.pitch) * ka; E.lean += ((r.lean || 0) - E.lean) * ka;
  E.vx = r.mvx || 0; E.vz = r.mvz || 0; E.vy = r.mvy || 0; E.knocked = r.kn; E.prone = r.prone; E.crouch = r.crouch; E.air = r.air; E.hp = r.hp; E.onGround = Math.abs(E.vy) < 3.2;
  E.eye += ((r.kn ? 0.6 : r.prone ? 0.5 : r.crouch ? 1.12 : 1.65) - E.eye) * (fresh ? 1 : Math.min(1, dt * 12));
  if (r.wid && r.wid !== curId) holdWeapon(r.wid);
  const aim = !!(r.view & 2) && !(r.rlLeft > 0) && !cur.melee, run = !aim && !r.crouch && !(r.rlLeft > 0) && r.speed > 6.4 * (cur.speed || 1);
  adsT += ((aim ? 1 : 0) - adsT) * Math.min(1, dt * 12); sprintT += ((run ? 1 : 0) - sprintT) * Math.min(1, dt * 10); walkT += dt * r.speed * (E.onGround ? 1.9 : 0);
  return E;
}
function watchOff() {                                  // back to your own eyes
  if (E.id < 0) return; E.id = -1; adsT = sprintT = vmKick = swingT = flashT = 0; document.body.classList.remove('spec'); sleeveCol(); $('ammoSub').style.display = '';
  if (mineW != null && mineW !== curId) holdWeapon(mineW); mineW = null; renderWbar();
}
const mix = (a, b, t) => a + (b - a) * t;
/* empty hands, first person: both fists up beside the chin (left one a little ahead); a punch sends one of them forward, right and left by turns, and brings it back */
const FIST = [{ p: [0.075, 0.0, 0.13], r: [1.05, 0.25, -0.5], q: [-0.1, 0.12, -0.24], s: [0.2, 0.12, -0.3] }, { p: [-0.375, 0.02, 0.06], r: [1.05, -0.3, 0.5], q: [-0.2, 0.12, -0.26], s: [0.2, -0.12, 0.3] }]; let fistN = 0;
function fistPose(p, sp) {
  if (!vmHands || vmHands.children.length < 2) return; const t = nowS(), k = p <= 0 ? 0 : p < 0.32 ? Math.sin(p / 0.32 * Math.PI / 2) : Math.pow(1 - (p - 0.32) / 0.68, 1.6);       // out fast, back slower
  FIST.forEach((f, i) => { const h = vmHands.children[i], on = i === (fistN & 1) ? k : 0, back = i === (fistN & 1) ? 0 : k, w = Math.sin(walkT + i * Math.PI) * 0.03 * sp, b = Math.sin(t * 1.9 + i * 0.9) * 0.004;
    h.position.set(mix(f.p[0], f.q[0], on) , mix(f.p[1], f.q[1], on) + b + w * 0.6 * (1 - on) - back * 0.02, mix(f.p[2], f.q[2], on) - w * (1 - on) + back * 0.04);
    h.rotation.set(mix(f.r[0], f.s[0], on), mix(f.r[1], f.s[1], on), mix(f.r[2], f.s[2], on)); });
}
function camPlace(dt) {
  P.pitch = clamp(P.pitch, -1.5, 1.5);
  const spc = spectate(dt); specOn = !!spc; specFP = false; if (!spc) watchOff(); const Q = spc ? watchStep(spc, dt) : P;            // Q = whose eyes
  if (Q.alive && Q.air && (Q.air > 1 || plane)) { airCamera(dt, Q); return; }
  const eye = Q.alive ? Q.eye : Q.eye * (1 - deathCam) + 0.25 * deathCam;
  const lo = Q.lean * LEAN_EYE;
  const hx = Q.x + Math.cos(Q.yaw) * lo, hy = Q.y + eye - Math.abs(Q.lean) * 0.05, hz = Q.z - Math.sin(Q.yaw) * lo;
  const out = Q.alive && (spc ? specBehind || (!!(spc.view & 1) && adsT < 0.35) : tp && adsT < 0.35); tpView = out && !spc; specFP = !!spc && !out;           // out = the camera is behind the soldier
  if (spc) { for (const o of spc.mesh.userData.char.marks) o.visible = false; if (specFP) spc.mesh.visible = false; }
  if (out) {                                                     // orbit behind the head, pulled in by walls / ground
    const cp = Math.cos(Q.pitch), fx = -Math.sin(Q.yaw) * cp, fy = Math.sin(Q.pitch), fz = -Math.cos(Q.yaw) * cp;
    const tx = Math.cos(Q.yaw) * TP.side - fx * TP.dist, ty = TP.up - fy * TP.dist, tz = -Math.sin(Q.yaw) * TP.side - fz * TP.dist, len = Math.hypot(tx, ty, tz);
    const ux = tx / len, uy = ty / len, uz = tz / len;
    const t = S.rayWorld({ x: hx, y: hy, z: hz }, { x: ux, y: uy, z: uz }, len + 0.3);
    tpDist = Math.min(len, Math.max(0.35, t - 0.3));
    camera.position.set(hx + ux * tpDist, Math.max(S.sea ? S.sea + 0.2 : 0.15, hy + uy * tpDist), hz + uz * tpDist);
  } else camera.position.set(hx, hy, hz);
  if (S.sea && camera.position.y < S.sea + 0.14) camera.position.y = S.sea + 0.14;                       // never under water
  camera.rotation.set(Q.pitch, Q.yaw, out ? 0 : Q.alive ? -Q.lean * 0.2 : deathCam * 0.9);
  if (camShake > 0) { camera.rotation.x += rand(-1, 1) * camShake; camera.rotation.y += rand(-1, 1) * camShake; camShake = Math.max(0, camShake - dt * 0.06); }
  const fov = 78 + ((cur.adsFov || 78) - 78) * (spc && out ? 0 : adsT) + sprintT * 4;
  if (Math.abs(camera.fov - fov) > 0.05) { camera.fov = fov; camera.updateProjectionMatrix(); }
  vmKick *= Math.exp(-dt * 14);
  const sp = Math.hypot(Q.vx, Q.vz) / 6;
  const bobX = Math.sin(walkT) * 0.006 * sp * (1 - adsT * 0.8), bobY = Math.abs(Math.cos(walkT)) * 0.008 * sp * (1 - adsT * 0.8);
  const VS = vm.scale.x, adsY = -SIGHT.y * VS, adsZ = -0.5 + SIGHT.z * VS;           // ADS: sight lens centre sits dead centre on screen
  let px = 0.15 * (1 - adsT) + bobX, py = -0.19 * (1 - adsT) + adsY * adsT + bobY, pz = -0.47 * (1 - adsT) + adsZ * adsT;
  px += VMP[0] * (1 - adsT); py += VMP[1] * (1 - adsT); pz += VMP[2] * (1 - adsT);
  let rx = VMR[0] * (1 - adsT), ry = VMR[1] * (1 - adsT), rz = VMR[2] * (1 - adsT);
  pz += vmKick * 0.045; rx += vmKick * 0.07;
  const bare = curId === 'fists'; if (!bare) { px -= sprintT * 0.06; py -= sprintT * 0.05; ry -= sprintT * 0.7; rx += sprintT * 0.15; }
  const rl = spc ? spc.rlLeft || 0 : gun.reloading; if (rl > 0) { const p = 1 - rl / (spc ? spc.rlTot : gun.reloadT), s = Math.sin(Math.PI * p); py -= s * 0.14; rx -= s * 0.55; rz += s * 0.3; }
  if (bare) { if (swingT > 0) swingT -= dt; fistPose(swingT > 0 ? clamp(1 - swingT / swingDur, 0, 1) : 0, sp); }
  else if (swingT > 0) { swingT -= dt; const p = clamp(1 - swingT / swingDur, 0, 1), a = swingAng(p); rx -= a; ry += a * 0.25; pz -= Math.sin(p * Math.PI) * 0.12; }   // knife / pan swing
  vmDip *= Math.exp(-dt * 7); py -= vmDip * 0.25 + cookF * 0.75; rx -= vmDip * 0.45 + cookF * 0.9;                                                                                           // weapon switch
  healF += (((spc ? spc.fl & 12 : healing || reviving) ? 1 : 0) - healF) * Math.min(1, dt * 8); py -= healF * 0.32; rx -= healF * 0.8;                                                                             // weapon lowered while healing / reviving
  vm.position.set(px, py, pz); vm.rotation.set(rx, ry, rz); vm.visible = Q.alive && !Q.knocked && !out && !(cur.scope && adsT > 0.85);
  for (const s of STOCK) s.visible = adsT < 0.3;                      // stock would block the sight picture
  flashT -= dt; if (flashT + dt > 0 && adsT < 0.4) { flashMat.opacity = 1;                              // no flash while aiming: it would cover what you shoot at (everybody else still sees it on your gun)
    flashMesh.rotation.z = Math.random() * TAU; flashMesh.scale.setScalar(rand(0.75, 1.35)); flashLight.intensity = 1.6 * LK; flashMesh.visible = true; }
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
    const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2); let o = 0;
    for (const g of geos) { pos.set(g.attributes.position.array, o * 3); if (g.attributes.normal) nor.set(g.attributes.normal.array, o * 3); if (g.attributes.uv) uv.set(g.attributes.uv.array, o * 2); o += g.attributes.position.count; g.dispose(); }
    const bg = new THREE.BufferGeometry(); bg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); bg.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); bg.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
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
  const [id, k, x, y, z, n, c] = r, old = loot.get(id);
  if (old) { old.n = n; return; } lootT = 0;
  if (c) { loot.set(id, { id, k, x, y, z, n, c, obj: null }); crateFill(c, 1); return; }                  // lies in a crate: only the crate is drawn
  const obj = lootModel(k), spin = (((id * 2654435761) >>> 0) / 4294967296) * TAU;
  obj.position.set(x, y + obj.userData.lift, z); obj.rotation.y = spin; lootGroup.add(obj);
  loot.set(id, { id, k, x, y, z, n, obj });
}
/* the crate a dead player leaves behind (a green light stands over it as long as something is in it) */
const crates = new Map(); let crateT = null;
function crateModel() {
  if (!crateT) {
    const g = new THREE.Group(), box = (w, h, d, col, x, y, z, ro = 0.8, me = 0.05) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), rm(col, me, ro)); m.position.set(x, y, z); g.add(m); };
    box(1.02, 0.46, 0.6, 0x6d5a3a, 0, 0.25, 0); box(1.08, 0.1, 0.66, 0x7d6845, 0, 0.53, 0); box(1.06, 0.06, 0.64, 0x54452c, 0, 0.05, 0);
    for (const x of [-0.36, 0.36]) { box(0.07, 0.62, 0.68, 0x3a3f3a, x, 0.29, 0, 0.45, 0.6); box(0.11, 0.09, 0.04, 0xb9a45a, x, 0.46, 0.345, 0.4, 0.7); }
    for (const x of [-0.545, 0.545]) box(0.04, 0.07, 0.26, 0x2c302c, x, 0.36, 0, 0.6, 0.4);
    for (const y of [0.16, 0.27, 0.38]) for (const z of [-0.302, 0.302]) box(1.02, 0.012, 0.006, 0x3d3220, 0, y, z);
    crateT = mergeTemplate(g);
  }
  const g = new THREE.Group(); g.add(crateT.clone());
  const l = new THREE.Mesh(crateLG, crateLM); l.position.y = 1.65; g.add(l); g.userData.light = l; return g;
}
const crateLG = new THREE.CylinderGeometry(0.16, 0.3, 2.2, 14, 1, true), crateLM = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false, vertexShader: 'varying float h; void main(){ h = uv.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }', fragmentShader: 'varying float h; void main(){ gl_FragColor = vec4(0.25, 1.0, 0.4, 0.3 * pow(1.0 - h, 1.6)); }' });
function addCrate([id, x, y, z, name]) { if (crates.has(id)) return; const obj = crateModel(); obj.position.set(x, y, z); obj.rotation.y = (id * 2.399) % TAU; obj.userData.light.visible = false; lootGroup.add(obj); crates.set(id, { id, x, y, z, name, obj, n: 0 }); }
function setCrates(list) { for (const c of crates.values()) lootGroup.remove(c.obj); crates.clear(); for (const b of list || []) addCrate(b); for (const it of loot.values()) if (it.c) crateFill(it.c, 1); }
function crateFill(id, d) { const c = crates.get(id); if (c) { c.n += d; c.obj.userData.light.visible = c.n > 0; } }
function rmLoot(id) { const it = loot.get(id); if (!it) return; if (it.obj) lootGroup.remove(it.obj); loot.delete(id); if (it.c) crateFill(it.c, -1); }
function setLoot(list) { for (const it of loot.values()) if (it.obj) lootGroup.remove(it.obj); loot.clear(); for (const r of list || []) addLoot(r); }
/* the zone: a glowing blue wall where the safe circle ends, and a white ring on the ground where the next one will be */
const zoneMat = new THREE.ShaderMaterial({ uniforms: { uT: { value: 0 }, uR: { value: 50 } }, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false,
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: 'uniform float uT; uniform float uR; varying vec2 vUv; void main(){ float h = vUv.y; float a = 0.42 * (1.0 - smoothstep(0.0, 0.8, h)) + 0.04; float st = 0.5 + 0.5 * sin(vUv.x * uR * 19.0 - uT * 1.5 + h * 24.0); a *= 0.65 + 0.35 * st; gl_FragColor = vec4(0.3, 0.56, 1.0, a); }' });
const zoneWall = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 60, 192, 1, true), zoneMat); zoneWall.position.y = 28; zoneWall.visible = false; zoneWall.renderOrder = 4; zoneWall.frustumCulled = false; scene.add(zoneWall);
const zoneRing = new THREE.Mesh(new THREE.RingGeometry(0.992, 1, 192).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false, fog: false }));
zoneRing.position.y = 0.06; zoneRing.visible = false; zoneRing.renderOrder = 4; scene.add(zoneRing);
const zoneNext = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 160, 1, true), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false, vertexShader: 'varying float h; void main(){ h = uv.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }', fragmentShader: 'varying float h; void main(){ gl_FragColor = vec4(1.0, 1.0, 1.0, 0.2 * pow(1.0 - h, 2.0)); }' }));   // Classic: the next circle, a low white curtain that follows the hills
zoneNext.visible = false; zoneNext.frustumCulled = false; zoneNext.renderOrder = 4; scene.add(zoneNext);
function zoneNow() {                                   // the circle right now (the server shrinks it on the same clock)
  const z = zone, t = serverNow();
  if (t <= z.s) return { x: z.a[0], z: z.a[1], r: z.a[2] };
  if (t >= z.e) return { x: z.b[0], z: z.b[1], r: z.b[2] };
  const f = (t - z.s) / (z.e - z.s); return { x: z.a[0] + (z.b[0] - z.a[0]) * f, z: z.a[1] + (z.b[1] - z.a[1]) * f, r: z.a[2] + (z.b[2] - z.a[2]) * f };
}
function clearClassic() {
  setLoot([]); setCrates([]); zone = null; healing = reviving = revivedBy = null; roundPost = false; useTgt = null; specId = -1;
  if (P.knocked) setKnocked(false);
  updateKnockMarks(false);
  zoneWall.visible = zoneRing.visible = zoneNext.visible = false; plane = null; P.air = 0; bigMap(false); airSelf(0);
  for (const id of ['use', 'prog', 'zoneHud']) $(id).style.display = 'none';
  $('zoneOv').style.opacity = 0; $('smokeOv').style.opacity = 0;
}
const setTxt = (id, t) => { const e = $(id); if (e.textContent !== t) e.textContent = t; };
/* teammates: a badge over the head (number and colour as in the squad list), name, distance and health. Always there, through walls and at any distance; off screen it sticks to
   the edge and points at them. Close to the crosshair it turns faint so it is not in the way of a shot. Knocked down: the ✚ marker below takes over. */
const mates = new Map(), _mv = new THREE.Vector3();
function edgeSpot(v, MX, MY, MB = MY) {                        // projected point -> x, y in -1..1 kept inside the edge, out = it is off screen
  let x = v.x, y = v.y; const behind = v.z > 1; if (behind) return { x: clamp(-x, -MX, MX), y: -MB, out: true };                    // behind you: at the bottom, on the side to turn to
  const out = Math.abs(x) > MX || Math.abs(y) > MY; if (out) { const k = 1 / Math.max(Math.abs(x) / MX, Math.abs(y) / MY, 1e-4); if (k < 1) { x *= k; y *= k; } } return { x, y, out };
}
function updateMates(on) {
  const seen = new Set(), atEdge = [];
  if (on) { camera.updateMatrixWorld(true); let i = -1; const view = specOn ? specId : -1;
    for (const [id, e] of info) {
      if (e.team !== myTeam) continue; i++; const r = remotes.get(id); if (id === myId || !r || !r.alive || r.kn || r.air === 1 || r.x === undefined || id === view) continue;
      seen.add(id); let d = mates.get(id);
      if (!d) { d = document.createElement('div'); d.className = 'mate'; d.innerHTML = '<div class="nm"></div><div class="ic"><i></i><u></u></div><div class="ds"></div><div class="bb"><i></i></div>'; $('mates').appendChild(d); mates.set(id, d); }
      _mv.set(r.x, r.y + (r.h || 1.8) + 0.42, r.z); const me = specOn ? E : P, dist = Math.hypot(r.x - me.x, r.y - me.y, r.z - me.z), q = edgeSpot(_mv.project(camera), 0.93, 0.8, 0.5), mid = !q.out && Math.hypot(q.x * camera.aspect, q.y) < 0.16, sx = (q.x * 0.5 + 0.5) * innerWidth; let sy = (-q.y * 0.5 + 0.5) * innerHeight;
      if (q.out) { for (let n = 0; n < 4; n++) for (const o of atEdge) if (Math.abs(o[0] - sx) < 34 && Math.abs(o[1] - sy) < 46) sy = o[1] + (o[1] > innerHeight * 0.7 ? -46 : 46); atEdge.push([sx, sy]); }      // two on the same side: one below the other
      d.style.transform = `translate(${sx.toFixed(1)}px,${sy.toFixed(1)}px)`; d.style.opacity = mid ? 0.35 : 1;
      if (d._out !== q.out) { d._out = q.out; d.classList.toggle('edge', q.out); } if (q.out) d.children[1].children[1].style.transform = `rotate(${Math.atan2(q.x * camera.aspect, q.y).toFixed(2)}rad)`;
      const col = br() ? SQ_COL[i % 4] : '#4fa8ff'; if (d._col !== col) { d._col = col; d.style.setProperty('--c', col); }
      setEl(d.children[0], e.name || ''); setEl(d.children[1].firstChild, String(i + 1)); setEl(d.children[2], Math.round(dist) + ' m'); const hp = clamp(r.hp || 0, 0, 100) | 0; if (d._hp !== hp) { d._hp = hp; d.children[3].firstChild.style.width = hp + '%'; d.children[3].firstChild.style.background = hp < 35 ? '#ff5a44' : '#7bd34a'; }
    } }
  for (const [id, d] of mates) if (!seen.has(id)) { d.remove(); mates.delete(id); }
}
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
    const me = specOn ? E : P, dist = Math.hypot(r.x - me.x, r.z - me.z), nm = ((info.get(r.id) || {}).name || '').toUpperCase();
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
  const PR = br() ? 420 : 220, res = worldShot(list, { team: myTeam }, _o, d, PR);
  if (res.t >= PR - 1) { showMsg('NOTHING TO MARK', '#ddd', 600); return; }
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
    setEl(mk.el.children[2], Math.round(Math.hypot(mk.x - (specOn ? E : P).x, mk.z - (specOn ? E : P).z)) + ' m');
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
let zoneHurtT = 0, lootT = 0, winT = 0, winAt = false;
function updateClassic(dt, inGame) {                   // per frame: zone wall + HUD, pick-up prompt, progress bars, smoke screen
  const cl = tac() && inGame;
  lootGroup.visible = inGame && !!world && world.visible;
  if (br()) { lootT -= dt; if (lootT <= 0) { lootT = 0.25; const c = camera.position, f = 78 / camera.fov; for (const it of loot.values()) if (it.obj) { const d = Math.hypot(it.x - c.x, it.y - c.y, it.z - c.z); it.obj.visible = d < 55 * f; } for (const q of crates.values()) q.obj.visible = Math.hypot(q.x - c.x, q.y - c.y, q.z - c.z) < 170 * f; } }
  updateKnockMarks(cl && !roundPost);
  const out = cl && zone && P.alive && !P.air && (() => { const c = zoneNow(); return Math.hypot(P.x - c.x, P.z - c.z) > c.r; })();
  if (cl && zone) {
    const c = zoneNow(), t = serverNow();
    zoneWall.visible = c.r > 0.3; zoneWall.scale.set(Math.max(0.3, c.r), 1, Math.max(0.3, c.r)); zoneWall.position.x = c.x; zoneWall.position.z = c.z; zoneMat.uniforms.uT.value = t; zoneMat.uniforms.uR.value = Math.min(c.r, 90); zoneWall.scale.y = br() ? 4 : 1; zoneWall.position.y = br() ? 118 : 28;
    if (br()) { zoneNext.visible = t < zone.e && zone.b[2] > 0.3; zoneNext.scale.set(Math.max(0.3, zone.b[2]), 9, Math.max(0.3, zone.b[2])); zoneNext.position.set(zone.b[0], 5.5, zone.b[1]); }
    zoneRing.visible = !br() && t < zone.e && zone.b[2] > 0.3; zoneRing.scale.setScalar(Math.max(0.3, zone.b[2])); zoneRing.position.x = zone.b[0]; zoneRing.position.z = zone.b[1];
    const hud = $('zoneHud'); hud.style.display = roundPost ? 'none' : 'block';
    const msg = t < zone.s ? `◯ ZONE SHRINKS IN ${fmtTime(zone.s - t)}` : t < zone.e ? '◯ ZONE SHRINKING' : '◯ FINAL ZONE';
    setTxt('zoneHud', out ? `⚠ OUTSIDE THE ZONE  −${zone.dps} HP/s  ·  ${Math.ceil(Math.hypot(P.x - c.x, P.z - c.z) - c.r)} m` : msg); hud.classList.toggle('out', !!out);
    if (out) { zoneHurtT -= dt; if (zoneHurtT <= 0) { zoneHurtT = 1; sfxHurt(); } }
  } else { zoneWall.visible = zoneRing.visible = zoneNext.visible = false; $('zoneHud').style.display = 'none'; }
  $('zoneOv').style.opacity = out ? 1 : 0;
  { const sm = inGame ? FX.smokeAt(camera.position.x, camera.position.y, camera.position.z) : 0; $('smokeOv').style.opacity = (sm * 0.93).toFixed(3); }
  // [F] prompt
  findUse();
  const u = $('use');
  if (useTgt && useTgt.rev != null) {
    u.style.display = 'block';
    const k = Binds.key('use');
    setHtml(u, `<b>${esc(k)}</b>HOLD TO REVIVE ${esc(((info.get(useTgt.rev) || {}).name || '').toUpperCase())}`);
  } else {                                             // nothing to do here, but a window or a railing you could climb over
    if ((winT -= dt) <= 0) { winT = 0.2; winAt = inGame && state === 'playing' && P.alive && !P.air && !P.knocked && P.onGround && !vault && !near.length && findWindow(0, 0); }
    u.style.display = winAt ? 'block' : 'none'; if (winAt) setHtml(u, `<b>${IS_TOUCH ? 'JUMP' : esc(Binds.key('jump'))}</b>${winAt.rail ? 'OVER THE RAILING' : 'CLIMB THROUGH'}`);
  }
  drawNear();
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

/* ================= CLASSIC: PLANE, FREE FALL, PARACHUTE, ISLAND MAP ================= */
/* P.air: 0 on the ground, 1 in the plane (the server moves you), 2 free fall, 3 parachute (you steer; the server is told in the pose byte). plane = the server's 'plane' message. */
let plane = null, askJump = 0, myRank = 0, myOf = 6, jumpEdge = false, planeObj = null, selfChute = null, windN = null, mapOn = false;
const FALL = () => (plane && plane.fall) || [40, 21, 6.8, 11.5, 55];
const lastOne = () => sqSize > 1 ? 'LAST SQUAD STANDING' : 'LAST ONE STANDING';
const planePos = t => { const d = (t - plane.t0) * plane.v; return { x: plane.x + plane.dx * d, z: plane.z + plane.dz * d }; };
const altitude = () => P.y - Math.max(S.sea || 0, groundAt(P));
function airStep(dt, K, ctl) {
  const kc = Binds.map, [FV, FH, CV, CH, CAT] = FALL(), now = serverNow();
  let fwd = (K[kc.fwd] ? 1 : 0) - (K[kc.back] ? 1 : 0), str = (K[kc.right] ? 1 : 0) - (K[kc.left] ? 1 : 0); if (IS_TOUCH && ctl) { fwd = touch.moveY; str = touch.moveX; }
  const jh = !!(K[kc.jump] || K[kc.use] || (IS_TOUCH && ctl && touch.jump)), press = jh && !jumpEdge; jumpEdge = jh;
  ads = adsOn = false; adsT = 0; sprintT = 0; P.lean = 0; P.crouch = P.prone = proneOn = false; P.h = POSE_H[0]; P.eye = 1.65; P.onGround = false; firedHeld = true; gun.cd = 0.2;
  if (P.air === 1) {
    if (!plane) return; const q = planePos(now); P.x = q.x; P.z = q.z; P.y = plane.y; P.vx = plane.dx * plane.v; P.vz = plane.dz * plane.v; P.vy = 0;
    if (press && now >= plane.open && nowS() - askJump > 0.3) { askJump = nowS(); net({ type: 'jump' }); }
    return;
  }
  const l = Math.max(1, Math.hypot(fwd, str)), sy = Math.sin(P.yaw), cy = Math.cos(P.yaw), dive = P.air === 2 ? clamp(-P.pitch / 1.2, 0, 1) : 0;
  const H = P.air === 3 ? CH : FH * (1 - 0.6 * dive * dive), wx = (-sy * fwd + cy * str) / l * H, wz = (-cy * fwd - sy * str) / l * H, vy = P.air === 3 ? -CV * (1 + 0.3 * fwd) : -FV * (0.82 + 0.45 * dive), k = Math.min(1, dt * (P.air === 3 ? 1.8 : 1.3));
  P.vx += (wx - P.vx) * k; P.vz += (wz - P.vz) * k; P.vy += (vy - P.vy) * Math.min(1, dt * (P.air === 3 ? 2.4 : 0.9));
  P.x = clamp(P.x + P.vx * dt, -S.HALF + 0.5, S.HALF - 0.5); P.z = clamp(P.z + P.vz * dt, -S.HALF + 0.5, S.HALF - 0.5); P.y += P.vy * dt;
  const a = altitude(); if (a < 14) resolve(P);
  if (P.air === 2 && (a < CAT || (press && P.y < plane.y - 14))) { P.air = 3; if (AC) sNoise(sOut(0.9, 0), AC.currentTime, 0.5, 300, 1400, 'bandpass', 1.4); }
  const g = groundAt(P);
  if (P.y <= g + 0.03) { P.y = g; P.vy = 0; P.vx *= 0.3; P.vz *= 0.3; P.air = 0; P.onGround = true; jumpBlock = true; camShake = 0.014; sfxStep(0.6); P.pitch = clamp(P.pitch, -0.6, 0.5); if (br()) showMsg(IS_TOUCH ? 'FIND WEAPONS' : 'FIND WEAPONS — ' + Binds.key('use') + ' TO PICK UP', '#ffcf5a', 3000); }
}
function airCamera(dt, P) {                              // outside view: around the plane, behind the falling soldier, behind the parachute
  const a = P.air, D = a === 1 ? 40 : a === 2 ? 5.2 : 9.5, up = a === 1 ? 5 : a === 2 ? 1.2 : 3.6, cp = Math.cos(P.pitch), fx = -Math.sin(P.yaw) * cp, fy = Math.sin(P.pitch), fz = -Math.cos(P.yaw) * cp;
  const o = { x: P.x, y: P.y + up, z: P.z }; let d = D; if (P.y < 60) { const t = rayWorld(o, { x: -fx, y: -fy, z: -fz }, D + 0.4); d = Math.max(0.8, Math.min(D, t - 0.4)); }
  camera.position.set(o.x - fx * d, Math.max(o.y - fy * d, (S.sea || 0) + 0.4), o.z - fz * d); camera.rotation.set(P.pitch, P.yaw, 0);
  if (a === 2) { const s = clamp(-P.vy / 50, 0, 1) * 0.006; camera.rotation.x += rand(-1, 1) * s; camera.rotation.y += rand(-1, 1) * s; }
  const fov = a === 2 ? 78 + clamp(-P.vy / 50, 0, 1) * 12 : 74; if (Math.abs(camera.fov - fov) > 0.05) { camera.fov += (fov - camera.fov) * Math.min(1, dt * 5); camera.updateProjectionMatrix(); }
  tpView = a > 1 && !specOn; tpDist = d; vm.visible = false; flashMesh.visible = false; flashLight.intensity = 0; camShake = 0;
}
const FLY_TILT = 0;
/* the body in the air: falling = flat on the belly, tipped head-down in a dive; parachute = hanging upright under the canopy */
function airPose(ch, m, o, dt, vx, vz) {
  const sy = Math.sin(o.yaw), cy = Math.cos(o.yaw), f = -vx * sy - vz * cy, s = vx * cy - vz * sy; ch.setWeapon('fists'); ch.setKnocked(false); ch.loose = true;      // the arms belong to the fall / the straps
  o.tf = (o.tf || 0) + (f / 22 - (o.tf || 0)) * Math.min(1, dt * 4); o.ts = (o.ts || 0) + (s / 22 - (o.ts || 0)) * Math.min(1, dt * 4);
  if (o.air === 2 && ch.rich && extraClips.some(c => c.name === 'fly')) { ch.force = 'fly'; ch.setPose(0); ch.update(dt, 0, true, 0, 0, false, 0); ch.force = ''; m.rotation.set(FLY_TILT - Math.max(0, o.tf) * 0.35 - clamp(-(o.pitch || 0), 0, 1.2) * 0.4, o.yaw, -o.ts * 0.6); }
  else if (o.air === 2) { ch.setPose(2); ch.update(dt, 0, true, 0, 0, false, 0); m.rotation.set(-0.12 - Math.max(0, o.tf) * 0.7 - clamp(-(o.pitch || 0), 0, 1.2) * 0.45, o.yaw, -o.ts * 0.7); }
  else { ch.setPose(0); ch.update(dt, 0, true, 0, 0, true, 0); m.rotation.set(-o.tf * 0.35, o.yaw, -o.ts * 0.5); }
  m.position.set(o.x, o.y, o.z); ch.flash.visible = false; ch.loose = false;
}
function placeChute(c, o, dt) { c.visible = true; c.userData.k = Math.min(1, (c.userData.k || 0) + dt * 2.2); const k = c.userData.k, e = 1 - Math.pow(1 - k, 3); c.scale.set(0.15 + 0.85 * e, 0.5 + 0.5 * e, 0.15 + 0.85 * e); c.position.set(o.x, o.y, o.z); c.rotation.set(-(o.tf || 0) * 0.35, o.yaw, -(o.ts || 0) * 0.5); }
function airRemote(r, dt) {                           // true = this player is completely handled here
  const m = r.mesh, ch = m.userData.char;
  if (r.air === 1) { m.visible = false; if (r.chute) r.chute.visible = false; return true; }
  if (r.air > 1) {
    const ally = r.team === myTeam; for (const o of ch.marks) o.visible = false; airPose(ch, m, r, dt, r.mvx, r.mvz); m.visible = true;
    if (r.air === 3) { if (!r.chute) { r.chute = Island.makeChute(ally); scene.add(Post.fast(r.chute)); } placeChute(r.chute, r, dt); } else if (r.chute) r.chute.visible = false;
    r.wasAir = true; return true;
  }
  if (r.chute) { scene.remove(r.chute); r.chute = null; }
  if (r.wasAir) { r.wasAir = false; m.rotation.set(0, r.yaw, 0); }
  if (br() && r.alive) {                              // far away: the animation runs at a third of the frames
    r.far = Math.hypot(r.x - camera.position.x, r.y - camera.position.y, r.z - camera.position.z) * camera.fov / 78 > 90; r.fdt = (r.fdt || 0) + dt; r.fr = (r.fr | 0) + 1;
    if (r.far && r.fr % 3) { m.position.set(r.x, r.y, r.z); m.rotation.y = r.yaw; m.visible = true; return true; } r.fdt = 0;
  } else r.far = false;
  return false;
}
function airSelf(dt) {                                // every frame: the plane itself, your own parachute, engine and wind
  const t = plane ? serverNow() : 0, on = !!plane && t < plane.end + 14 && (state === 'playing' || state === 'ended') && br(); let eng = 0;
  if (on) {
    if (!planeObj) { planeObj = Island.makePlane(); scene.add(Post.fast(planeObj)); }
    const q = planePos(t); planeObj.position.set(q.x, plane.y + Math.sin(t * 0.7) * 0.4, q.z); planeObj.rotation.set(0, Math.atan2(-plane.dx, -plane.dz), Math.sin(t * 0.5) * 0.02); for (const p of planeObj.userData.props) p.rotation.z += dt * 38;
    eng = P.air === 1 && P.alive ? 0.32 : 0.3 * clamp(1 - Math.hypot(q.x - camera.position.x, plane.y - camera.position.y, q.z - camera.position.z) / 420, 0, 1);
  }
  if (planeObj) planeObj.visible = on;
  if (P.alive && P.air === 3 && br()) { if (!selfChute) { selfChute = Island.makeChute(true); scene.add(Post.fast(selfChute)); } placeChute(selfChute, P, dt); } else if (selfChute) { selfChute.visible = false; selfChute.userData.k = 0; }
  const wind = P.alive && P.air > 1 && state === 'playing' ? (P.air === 2 ? 0.16 + clamp(-P.vy / 50, 0, 1) * 0.3 : 0.12) : 0;
  if (AC && noiseBuf && (eng > 0.01 || wind > 0.01) && !windN) {
    const mk = (f, q, type) => { const s = AC.createBufferSource(), b = AC.createBiquadFilter(), g = AC.createGain(); s.buffer = noiseBuf; s.loop = true; b.type = type; b.frequency.value = f; b.Q.value = q; g.gain.value = 0; s.connect(b); b.connect(g); g.connect(sOut(1, 0)); s.start(); return { s, b, g }; };
    windN = { w: mk(700, 0.6, 'bandpass'), e: mk(150, 1.5, 'lowpass'), o: null }; const o = AC.createOscillator(), g = AC.createGain(); o.type = 'sawtooth'; o.frequency.value = 74; g.gain.value = 0.22; o.connect(g); g.connect(windN.e.b); o.start(); windN.o = o;
  }
  if (windN) { const c = AC.currentTime; windN.w.g.gain.setTargetAtTime(wind, c, 0.2); windN.w.b.frequency.setTargetAtTime(P.air === 2 ? 950 : 480, c, 0.3); windN.e.g.gain.setTargetAtTime(eng, c, 0.25); if (!on && wind < 0.01) { const w = windN; windN = null; w.w.g.gain.setTargetAtTime(0, c, 0.2); w.e.g.gain.setTargetAtTime(0, c, 0.2); for (const n of [w.w.s, w.e.s, w.o]) n.stop(c + 1.2); } }
}
const setHtml = (e, h) => { if (e._h !== h) { e._h = h; e.innerHTML = h; } };
function brHud() {                                    // the line at the bottom while you are in the air
  const h = $('airHud'); if (!P.air || !P.alive || state !== 'playing' || (P.air === 1 && !plane)) { h.style.display = 'none'; return; }
  h.style.display = 'block'; const t = serverNow(), J = IS_TOUCH ? '<b>JUMP</b>' : `<b>${esc(Binds.key('jump'))}</b>`, MK = IS_TOUCH ? '' : `<b>${esc(Binds.key('map'))}</b> `;
  if (P.air === 1) setHtml(h, t < plane.open ? `THE DOOR OPENS IN ${Math.ceil(plane.open - t)}<small>${MK}MAP OF THE ISLAND</small>` : `${IS_TOUCH ? '' : J + ' '}JUMP<small>EVERYBODY OUT IN ${Math.max(0, Math.ceil(plane.end - t))}${IS_TOUCH ? '' : ' · ' + MK + 'MAP'}</small>`);
  else setHtml(h, `${Math.max(0, Math.round(altitude()))} m<small>${P.air === 2 ? `${J} OPEN THE PARACHUTE · LOOK DOWN = FALL FASTER` : IS_TOUCH ? 'STEER WITH THE LEFT STICK' : 'STEER WITH ' + ['fwd', 'left', 'back', 'right'].map(a => Binds.key(a)).join(' ')}</small>`);
}
/* ---- the island as a picture (minimap, big map, lobby card) ---- */
let islBase = null;
function islandImage(md, ppm) {
  const I = md.island, HALF = md.half, n = HALF * 2 + 2, W = n * ppm;
  if (!islBase) {
    islBase = document.createElement('canvas'); islBase.width = islBase.height = n; const g = islBase.getContext('2d'), im = g.createImageData(n, n), d = im.data;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const x = i - HALF - 0.5, z = j - HALF - 0.5, h = S.hfSample(md.hf, x, z), s = h > 0.2 ? I.shore(x, z) : -99, o = (j * n + i) * 4; let c;
      if (h < md.sea) { const k = clamp((md.sea - h) / 1.9, 0, 1); c = [96 - 74 * k, 200 - 98 * k, 200 - 56 * k]; }
      else { const sl = S.hfSample(md.hf, x - 1, z - 1) - S.hfSample(md.hf, x + 1, z + 1), k = clamp(1 + sl * 0.35, 0.8, 1.15), q = clamp((s - 11) / 8, 0, 1), r = ((i * 7919 + j * 104729) % 13) / 13 * 8; c = [(222 - 116 * q + r) * k, (204 - 62 * q + r) * k, (160 - 88 * q + r) * k]; }
      d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; d[o + 3] = 255;
    }
    g.putImageData(im, 0, 0);
  }
  const c = document.createElement('canvas'); c.width = c.height = W; const g = c.getContext('2d'); g.drawImage(islBase, 0, 0, W, W); g.setTransform(ppm, 0, 0, ppm, (HALF + 1) * ppm, (HALF + 1) * ppm);
  for (const f of I.FIELDS) { g.fillStyle = ['rgba(122,104,62,.85)', 'rgba(116,150,120,.95)', 'rgba(96,152,46,.95)', 'rgba(206,176,72,.95)'][f[4] || 0]; g.fillRect(f[0] - f[2] / 2, f[1] - f[3] / 2, f[2], f[3]); }
  g.lineWidth = 3; g.lineJoin = g.lineCap = 'round'; g.strokeStyle = 'rgba(232,212,164,.95)'; for (const p of I.PATHS) { const q = p.pts || p; if (!Array.isArray(q) || !Array.isArray(q[0])) continue; g.beginPath(); q.forEach((v, i) => i ? g.lineTo(v[0], v[1]) : g.moveTo(v[0], v[1])); g.stroke(); }
  g.fillStyle = 'rgba(36,82,34,.75)'; for (const t of I.palms) { g.beginPath(); g.arc(t.x, t.z, 1.9, 0, TAU); g.fill(); } for (const t of I.trees) { g.fillStyle = t.k === 'krishna' ? 'rgba(170,60,30,.75)' : t.k === 'jhau' ? 'rgba(44,96,62,.75)' : 'rgba(30,74,30,.75)'; g.beginPath(); g.arc(t.x, t.z, ({ koroi: 6, mango: 3.2, badam: 3, krishna: 3.2, jhau: 1.6, bamboo: 2 }[t.k] || 1.2) * t.s, 0, TAU); g.fill(); }
  const J = I.jetty; g.fillStyle = '#d8d6cf'; g.fillRect(J.x0, J.zc - J.w / 2, J.x1 - J.x0, J.w); if (J.head) g.fillRect(J.head[0] - J.head[2] / 2, J.head[1] - J.head[3] / 2, J.head[2], J.head[3]);
  if (I.ship) { const q = I.ship; g.fillStyle = '#fff'; g.beginPath(); g.moveTo(q.x - q.L / 2, q.z - q.W / 2); g.lineTo(q.x + q.L * 0.3, q.z - q.W / 2); g.lineTo(q.x + q.L / 2, q.z); g.lineTo(q.x + q.L * 0.3, q.z + q.W / 2); g.lineTo(q.x - q.L / 2, q.z + q.W / 2); g.fill(); }
  for (const h of I.houses) { g.fillStyle = h.kind === 'shelter' || h.kind === 'resort' || h.kind === 'hotel' ? '#ece9e2' : h.kind === 'hut' || h.kind === 'cottage' ? '#8a6a44' : h.kind === 'shop' ? '#c9543c' : h.kind === 'tower' ? '#444' : '#b9c2c9'; g.fillRect(h.x - h.w / 2, h.z - h.d / 2, h.w, h.d); g.strokeStyle = 'rgba(0,0,0,.6)'; g.lineWidth = 0.6; g.strokeRect(h.x - h.w / 2, h.z - h.d / 2, h.w, h.d); }
  return { canvas: c, fill: null, hi: '#ddd', lo: '#bbb' };
}
const sqCol = id => { const l = [...info.entries()].filter(([, e]) => e.team === myTeam); return SQ_COL[Math.max(0, l.findIndex(q => q[0] === id)) % 4]; };
function drawPlanePath(g, u) {                        // the line the plane flies and where it is
  const a = planePos(plane.t0), b = planePos(plane.end + 5), t = serverNow(), q = planePos(t);
  g.strokeStyle = 'rgba(255,255,255,.85)'; g.lineWidth = 2 * u; g.setLineDash([8 * u, 6 * u]); g.beginPath(); g.moveTo(a.x, a.z); g.lineTo(b.x, b.z); g.stroke(); g.setLineDash([]);
  g.save(); g.translate(q.x, q.z); g.rotate(Math.atan2(plane.dx, -plane.dz)); g.scale(u, u); g.fillStyle = '#fff'; g.strokeStyle = '#123'; g.lineWidth = 1.5; g.beginPath(); for (const [x, y] of [[0, -13], [2.5, -5], [13, 1], [13, 4], [2.5, 2], [2, 9], [6, 12], [6, 14], [-6, 14], [-6, 12], [-2, 9], [-2.5, 2], [-13, 4], [-13, 1], [-2.5, -5]]) g.lineTo(x, y); g.closePath(); g.fill(); g.stroke(); g.restore();
}
function bigMap(on) { if (mapOn === on) return; mapOn = on; $('bigmap').classList.toggle('on', on); }
let bigImg = null;
function drawBigMap() {
  const c = $('bigmapC'), g = c.getContext('2d'), W = c.width, HALF = S.HALF, s = W / (HALF * 2), u = 1 / s * (W / Math.max(300, c.clientHeight || W)); if (!S.island) return; if (!bigImg) bigImg = mapImage('stmartin', 2).canvas;
  g.setTransform(s, 0, 0, s, W / 2, W / 2); g.drawImage(bigImg, -HALF - 1, -HALF - 1, HALF * 2 + 2, HALF * 2 + 2);
  g.strokeStyle = 'rgba(255,255,255,.16)'; g.lineWidth = u; g.fillStyle = 'rgba(255,255,255,.5)'; g.font = `700 ${11 * u}px system-ui,sans-serif`; g.textAlign = 'left'; g.textBaseline = 'top';
  for (let i = 1; i < 6; i++) { const q = -HALF + i * HALF / 3; g.beginPath(); g.moveTo(q, -HALF); g.lineTo(q, HALF); g.moveTo(-HALF, q); g.lineTo(HALF, q); g.stroke(); } for (let i = 0; i < 6; i++) { g.fillText('ABCDEF'[i], -HALF + i * HALF / 3 + 4 * u, -HALF + 4 * u); g.fillText(String(i + 1), -HALF + 4 * u, -HALF + i * HALF / 3 + 16 * u); }
  if (zone) {
    const z = zoneNow(); g.fillStyle = 'rgba(30,80,230,.3)'; g.beginPath(); g.rect(-HALF, -HALF, HALF * 2, HALF * 2); g.arc(z.x, z.z, Math.max(0.01, z.r), 0, TAU, true); g.fill('evenodd');
    g.lineWidth = 2.5 * u; g.strokeStyle = '#6ab0ff'; g.beginPath(); g.arc(z.x, z.z, Math.max(0.01, z.r), 0, TAU); g.stroke(); if (zone.b[2] > 0.3) { g.strokeStyle = '#fff'; g.beginPath(); g.arc(zone.b[0], zone.b[1], zone.b[2], 0, TAU); g.stroke(); }
  }
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
  for (const q of S.island.PLACES) { const o = { 'CYCLONE SHELTER': [-22, 6], 'MAJHER PARA': [20, 10], 'JETTY GHAT': [44, 18], 'BAZAR': [-2, 18] }[q.n] || [0, 0], p = { n: q.n, b: q.b, x: q.x + o[0], z: q.z + o[1] }; g.lineWidth = 3.5 * u; g.strokeStyle = 'rgba(10,25,20,.85)'; g.font = `700 ${14 * u}px 'Noto Sans Bengali','Kohinoor Bangla','Bangla Sangam MN','Nirmala UI',system-ui,sans-serif`; g.strokeText(p.b, p.x, p.z - 7 * u); g.fillStyle = '#fff'; g.fillText(p.b, p.x, p.z - 7 * u); g.font = `800 ${9.5 * u}px system-ui,sans-serif`; g.strokeText(p.n, p.x, p.z + 7 * u); g.fillStyle = '#ffe9a8'; g.fillText(p.n, p.x, p.z + 7 * u); }
  if (plane && serverNow() < plane.end + 1) drawPlanePath(g, u);
  for (const mk of marks.values()) { const a = 7 * u; g.fillStyle = mk.k === 'e' ? '#e43428' : '#ffce40'; g.strokeStyle = '#fff'; g.lineWidth = 1.5 * u; g.beginPath(); g.moveTo(mk.x, mk.z - a); g.lineTo(mk.x + a, mk.z); g.lineTo(mk.x, mk.z + a); g.lineTo(mk.x - a, mk.z); g.closePath(); g.fill(); g.stroke(); }
  const dot = (x, z, yaw, col, me) => { g.save(); g.translate(x, z); g.rotate(-yaw); g.scale(u, u); g.fillStyle = col; g.strokeStyle = '#fff'; g.lineWidth = 2; g.beginPath(); g.moveTo(0, -15); g.lineTo(6, -5); g.lineTo(-6, -5); g.closePath(); g.fill(); g.beginPath(); g.arc(0, 0, me ? 8 : 7, 0, TAU); g.fill(); g.stroke(); g.restore(); };
  for (const r of remotes.values()) if (r.alive && r.team === myTeam && r.air !== 1) dot(r.x, r.z, r.yaw, r.kn ? '#ff3b2a' : sqCol(r.id), false);
  if (P.alive && P.air !== 1) dot(P.x, P.z, P.yaw, sqCol(myId), true);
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
  const Q = specOn ? E : P; if (Math.hypot(x - Q.x, z - Q.z) > range) return;                   // too far to hear
  const now = nowS(), j = kind === 'boom' ? 0 : 1.8, jx = rand(-j, j), jz = rand(-j, j);   // a little fuzz: you hear roughly where, not exactly
  let p = pings.find(q => q.key === key);
  if (!p) { p = { key, kind, rx: x, rz: z }; pings.push(p); }
  p.x = x + jx; p.z = z + jz; p.t0 = now; p.life = PING_LIFE[kind]; p.sx = x; p.sz = z; p.range = range;      // sx, sz = without the fuzz, for the ring (close by, 2 m of fuzz would be a wrong direction)
}
/* ---- sound ring (as in PUBG) ---- around the crosshair, like a clock: 12 = in front of you, 3 = right, 6 = behind you. Yellow footprints = an enemy's steps, red bullets (further out) = an enemy's shots.
   Far away = pale and see-through, close = deep and solid (far -> near colour below), and a longer arc. Same sounds as the minimap. Sizes are in 1/1000 of the screen height; the elements are reused, never thrown away. */
const RING = {
  step: { R: 228, far: [255, 244, 200], near: [255, 150, 0], svg: '<ellipse cx="-7" cy="-1" rx="4.6" ry="7.5"/><ellipse cx="-7" cy="11" rx="3.5" ry="3.6"/><ellipse cx="7" cy="-9" rx="4.6" ry="7.5"/><ellipse cx="7" cy="3" rx="3.5" ry="3.6"/>' },
  shot: { R: 305, far: [255, 200, 190], near: [225, 0, 0], svg: [-9, 0, 9].map(x => `<path d="M${x - 3} 5V-4Q${x - 3} -10 ${x} -14Q${x + 3} -10 ${x + 3} -4V5Z"/><path d="M${x - 3} 7.5h6v4h-6z"/>`).join('') } };
const RING_MAX = 6, RING_GAP = 0.22;                                 // at most this many of each kind; two of the same kind closer than this (radians) are shown as one, the nearest
for (const k in RING) RING[k].els = [];
function ringEl(kind, i) {
  const G = RING[kind]; if (G.els[i]) return G.els[i];
  const a = 0.25, x = (G.R * Math.sin(a)).toFixed(1), y = (G.R * (1 - Math.cos(a))).toFixed(1), d = document.createElement('div'); d.className = 'snd ' + kind;
  const arc = c => `<path class="${c}" pathLength="100" d="M-${x} ${y}A${G.R} ${G.R} 0 0 1 ${x} ${y}"/>`;
  d.innerHTML = `<svg viewBox="-90 -50 180 100">${arc('bk')}${arc('ar')}<g class="ic">${G.svg}</g></svg>`; $('sndRing').appendChild(d);
  return G.els[i] = { d, arcs: d.querySelectorAll('.bk,.ar'), ic: d.querySelector('.ic'), on: true, w: -1 };
}
function soundRing(dt) {
  const Q = specOn ? E : P, on = state === 'playing' && (specOn || P.alive), now = nowS(), cy = Math.cos(Q.yaw), sy = Math.sin(Q.yaw), ease = Math.min(1, dt * 12);
  for (const kind in RING) {
    const G = RING[kind], list = [];
    if (on) for (const p of pings) {
      const f = (now - p.t0) / p.life; if (p.kind !== kind || f >= 1) continue;
      p.rx += (p.sx - p.rx) * ease; p.rz += (p.sz - p.rz) * ease;                  // glides from one step to the next
      const dx = p.rx - Q.x, dz = p.rz - Q.z;
      list.push({ a: Math.atan2(cy * dx - sy * dz, -sy * dx - cy * dz), near: clamp(1 - Math.hypot(dx, dz) / p.range, 0, 1), f });
    }
    list.sort((p, q) => q.near - p.near); let n = 0;
    for (let i = 0; i < list.length && n < RING_MAX; i++) {
      const p = list[i]; let dup = false; for (let j = 0; j < i && !dup; j++) dup = list[j].shown && Math.abs(angDiff(list[j].a, p.a)) < RING_GAP; if (dup) continue;
      p.shown = true; const e = ringEl(kind, n++), w = Math.round(40 + 60 * p.near), k = (1.15 + 0.4 * p.near) * (IS_TOUCH ? 1.35 : 1);
      if (!e.on) { e.on = true; e.d.style.display = ''; }
      if (e.w !== w) { e.w = w; e.d.style.color = `rgb(${G.far.map((c, j) => Math.round(c + (G.near[j] - c) * p.near))})`; for (const c of e.arcs) { c.style.strokeDasharray = `${w} 200`; c.style.strokeDashoffset = (w - 100) / 2; } }
      e.d.style.transform = `rotate(${p.a.toFixed(3)}rad) translateY(calc(var(--u) * -${G.R}))`; e.d.style.opacity = ((0.3 + 0.7 * p.near) * Math.min(1, (1 - p.f) * 1.8)).toFixed(2);
      e.ic.setAttribute('transform', `translate(0 ${(-9 - 17 * k).toFixed(1)}) rotate(${(-p.a * 180 / Math.PI).toFixed(1)}) scale(${k.toFixed(2)})`);      // the picture stays upright
    }
    for (; n < G.els.length; n++) { const e = G.els[n]; if (e.on) { e.on = false; e.d.style.display = 'none'; } }
  }
}
function drawPings(c, s, cy, sy) {
  const now = nowS();
  for (let i = pings.length - 1; i >= 0; i--) {
    const p = pings[i], age = now - p.t0; if (age > p.life) { pings.splice(i, 1); continue; }
    const f = age / p.life, dx = p.x - (specOn ? E : P).x, dz = p.z - (specOn ? E : P).z;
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
  const md = S.mapData(id), info = S.MAP_INFO[id], HALF = md.half; if (md.island) return islandImage(md, ppm);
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
function drawMinimap() {
  const Q = specOn ? E : P;
  const Sz = el.mm.width, c = Sz / 2, range = br() ? (Q.air ? 190 : 85) : 42, s = c / range, cy = Math.cos(Q.yaw), sy = Math.sin(Q.yaw);
  mmc.setTransform(1, 0, 0, 1, 0, 0); mmc.clearRect(0, 0, Sz, Sz);
  const a = cy * s, bb = sy * s, cc = -sy * s, dd = cy * s;
  mmc.setTransform(a, bb, cc, dd, c - (Q.x * a + Q.z * cc), c - (Q.x * bb + Q.z * dd));
  if (!mmImg) mmImg = mapImage(mapId, 2);
  const HALF = S.HALF;
  if (mmImg.canvas) mmc.drawImage(mmImg.canvas, -HALF - 1, -HALF - 1, HALF * 2 + 2, HALF * 2 + 2); else { mmc.fillStyle = mmImg.fill; mmc.fillRect(-HALF, -HALF, HALF * 2, HALF * 2); }
  if (!S.island) for (const b of boxes) { if (b.top - S.heightAt(b.cx, b.cz) < 1 || b.minY - S.heightAt(b.cx, b.cz) > 2) continue; mmc.fillStyle = b.top - S.heightAt(b.cx, b.cz) > 3 ? mmImg.hi : mmImg.lo; mmc.fillRect(b.minX, b.minZ, b.maxX - b.minX, b.maxZ - b.minZ); }
  if (tac() && zone) {                   // Classic: blue outside the zone, white ring = the next zone
    const zc = zoneNow();
    mmc.fillStyle = 'rgba(40,90,230,.32)'; mmc.beginPath(); mmc.rect(Q.x - 1200, Q.z - 1200, 2400, 2400); mmc.arc(zc.x, zc.z, Math.max(0.01, zc.r), 0, TAU, true); mmc.fill('evenodd');
    mmc.lineWidth = 2.2 / s; mmc.strokeStyle = 'rgba(90,160,255,.95)'; mmc.beginPath(); mmc.arc(zc.x, zc.z, Math.max(0.01, zc.r), 0, TAU); mmc.stroke();
    mmc.strokeStyle = 'rgba(255,255,255,.9)'; mmc.setLineDash([5 / s, 4 / s]); mmc.beginPath(); mmc.arc(zone.b[0], zone.b[1], Math.max(0.01, zone.b[2]), 0, TAU); mmc.stroke(); mmc.setLineDash([]);
    const dz = Math.hypot(Q.x - zc.x, Q.z - zc.z);
    if (dz > zc.r && P.alive) { mmc.strokeStyle = 'rgba(255,255,255,.75)'; mmc.lineWidth = 1.5 / s; mmc.beginPath(); mmc.moveTo(Q.x, Q.z); mmc.lineTo(zc.x + (Q.x - zc.x) / dz * zc.r, zc.z + (Q.z - zc.z) / dz * zc.r); mmc.stroke(); }   // the way back in
  }
  if (plane && serverNow() < plane.end + 1) drawPlanePath(mmc, 1 / s);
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
    if (!ally) continue; const far = Math.hypot(r.x - Q.x, r.z - Q.z), k = Math.min(1, (c - 10) / s / Math.max(far, 0.01)), x = Q.x + (r.x - Q.x) * k, z = Q.z + (r.z - Q.z) * k;      // beyond the edge: kept on the rim, on their side
    if (ally && r.kn) {                                // knocked teammate: blinking red circle with a white cross
      const R = (now * 2.5 % 1 < 0.5 ? 9 : 7.5) / s, a = 5.5 / s, w = 1.8 / s;
      mmc.fillStyle = r.rvd ? '#3fa53a' : '#e0281c'; mmc.beginPath(); mmc.arc(x, z, R, 0, TAU); mmc.fill();
      mmc.fillStyle = '#fff'; mmc.fillRect(x - a, z - w, a * 2, w * 2); mmc.fillRect(x - w, z - a, w * 2, a * 2);
    } else if (ally) { mmc.fillStyle = br() ? sqCol(r.id) : '#4f9bff'; mmc.beginPath(); mmc.arc(x, z, 6 / s, 0, TAU); mmc.fill(); }
  }
  mmc.setTransform(1, 0, 0, 1, 0, 0);
  drawPings(c, s, cy, sy);
  mmc.fillStyle = 'rgba(255,255,255,.2)'; mmc.beginPath(); mmc.moveTo(c, c); mmc.arc(c, c, c, -Math.PI / 2 - 0.6, -Math.PI / 2 + 0.6); mmc.closePath(); mmc.fill();
  mmc.fillStyle = '#fff'; mmc.beginPath(); mmc.moveTo(c, c - 12); mmc.lineTo(c + 8, c + 9); mmc.lineTo(c, c + 4); mmc.lineTo(c - 8, c + 9); mmc.closePath(); mmc.fill();
}

/* ================= SCREENS / INPUT ================= */
function showEnd(e) {
  if (br() && e) {
    const rk = new Map(e.rank).get(myTeam) || myRank || e.of, win = rk === 1, me = info.get(myId) || { kills: 0 }, acc = P.shots ? Math.round(P.hits / P.shots * 100) : 0, W = (e.rank.find(q => q[1] === 1) || [-1])[0];
    $('endTitle').textContent = win ? lastOne() : `#${rk} OF ${e.of}`; $('endTitle').style.color = win ? '#ffcf5a' : '#fff';
    $('endSub').textContent = win ? 'SAINT MARTIN IS YOURS' : W >= 0 ? `${teamName(W)} WON THE MATCH` : score[1] > 1 ? `NO PEOPLE LEFT · ${score[1]} ${sqSize > 1 ? 'BOT SQUADS' : 'BOTS'} WERE STILL STANDING` : 'NOBODY SURVIVED';
    $('endboard').innerHTML = boardHTML(); $('stats').innerHTML = `Kills <b>${me.kills}</b> &nbsp;·&nbsp; Headshots <b>${P.hs}</b> &nbsp;·&nbsp; Accuracy <b>${acc}%</b>`;
    $('end').classList.add('on'); el.board.style.display = 'none'; return;
  }
  const w = score[0] > score[1] ? 0 : score[1] > score[0] ? 1 : -1;
  const win = w === myTeam, draw = w === -1;
  $('endTitle').textContent = draw ? 'DRAW' : win ? 'VICTORY' : 'DEFEAT';
  $('endTitle').style.color = draw ? '#fff' : win ? '#7bd34a' : '#ff5a4a';
  $('endSub').textContent = `${tac() ? 'ROUNDS  ·  ' : ''}BLUE ${score[0]}  —  ${score[1]} RED`;
  $('endboard').innerHTML = boardHTML();
  const me = info.get(myId) || { kills: 0, deaths: 0 }, acc = P.shots ? Math.round(P.hits / P.shots * 100) : 0;
  $('stats').innerHTML = `Kills <b>${me.kills}</b> &nbsp;·&nbsp; Deaths <b>${me.deaths}</b> &nbsp;·&nbsp; Headshots <b>${P.hs}</b> &nbsp;·&nbsp; Accuracy <b>${acc}%</b>`;
  $('end').classList.add('on'); el.board.style.display = 'none';
}
/* The browser may refuse to give us the mouse (for about a second after Esc, or while another tab is in front). So the pause menu only goes away once we really have it
   (pointerlockchange), a refused request is tried again for a moment, and pauseGuard brings the menu back if a match is running without mouse and without menu. */
let lockT = 0, freeT = 0;
function lockPointer(n = 0) {
  if (AUTO || IS_TOUCH) return; clearTimeout(lockT);
  const again = () => { if (n < 3) lockT = setTimeout(() => { if (!locked && state === 'playing' && document.hasFocus() && !$('settings').classList.contains('on')) lockPointer(n + 1); }, 500); };
  try { const r = canvas.requestPointerLock(); if (r && r.catch) r.catch(again); } catch (e) { again(); }
}
function pauseGuard(dt) { if (AUTO || IS_TOUCH || locked || state !== 'playing') { freeT = 0; return; } if ((freeT += dt) > 0.5) { freeT = 0; $('pause').classList.add('on'); } }

addEventListener('keydown', e => {
  if (e.target && e.target.tagName === 'INPUT') return;
  const kc = Binds.map;
  if (e.code === kc.board) { e.preventDefault(); showBoard = true; }
  if (e.repeat) return;
  keys[e.code] = true;
  if (e.code === 'F3') { e.preventDefault(); NET.detail = !NET.detail; try { localStorage.setItem('tdm_netstat', NET.detail ? '1' : '0'); } catch (er) {} }   // network details on / off
  if (e.code === kc.mute && Voice.on) { Voice.toggleMute(); showMsg(Voice.muted ? 'MIC MUTED' : 'MIC ON', '#fff', 800); }
  if (e.code === kc.map && state === 'playing' && br()) bigMap(!mapOn);
  if (P.air && P.alive && [kc.reload, kc.nade, kc.smoke, kc.molo, kc.heal, kc.band, kc.view, kc.prone].includes(e.code)) return;
  if (e.code === kc.prone && state === 'playing' && locked && P.alive && !P.knocked) { proneOn = !proneOn; showMsg(proneOn ? 'PRONE' : 'STANDING', '#fff', 500); }
  if (e.code === kc.reload && state === 'playing' && locked) startReload();
  if (e.code === kc.nade && state === 'playing' && locked) startCook();
  if (e.code === kc.smoke && state === 'playing' && locked) startCook('smoke');
  if (e.code === kc.molo && state === 'playing' && locked) startCook('molo');
  if (e.code === kc.ping && state === 'playing' && locked) doPing();
  if (e.code === kc.use && state === 'playing' && locked) doUse(true);
  if (e.code === kc.heal && state === 'playing' && locked) useHeal(br() && inv.band && P.hp < 74.5 && (!inv.med || P.hp > 45) ? 'band' : 'med');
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
addEventListener('blur', () => { for (const k in keys) keys[k] = false; mouseDown = false; adsOff(); cancelCook(true); doUse(false); });
canvas.addEventListener('mousedown', e => { if (!locked) { if (state === 'playing') lockPointer(); return; } if (e.button === 1) { e.preventDefault(); if (state === 'playing') doPing(); return; } if (e.button === 0 && !P.alive && tac() && state === 'playing') { nextSpec(); return; } if (e.button === 0) { if (cooking) { throwNadeLocal(); return; } mouseDown = true; } if (e.button === 2) adsHeld = true; });
addEventListener('wheel', e => { if (!locked || state !== 'playing') return;
  if (near.length > 1 && useTgt && useTgt.it) { const t = nowS(); if (t < pickRest) return; pickRest = t + 0.09; pickSel = near[(near.indexOf(useTgt.it) + (e.deltaY > 0 ? 1 : -1) + near.length) % near.length].id; return; }      // several things in reach: the wheel moves through the list
  if (loadoutIds.length < 2) return; const i = loadoutIds.indexOf(curId); selectWeapon(loadoutIds[(i + (e.deltaY > 0 ? 1 : -1) + loadoutIds.length) % loadoutIds.length]); }, { passive: true });
addEventListener('mouseup', e => { if (e.button === 0) mouseDown = false; if (e.button === 2) adsHeld = false; });
addEventListener('contextmenu', e => e.preventDefault());
addEventListener('mousemove', e => {
  if (!locked || state !== 'playing' || !P.alive) return;
  const k = 0.0022 * sens * zoomSens(); P.yaw -= e.movementX * k; P.pitch -= e.movementY * k;
});
document.addEventListener('pointerlockchange', () => {
  locked = document.pointerLockElement === canvas;
  if (!locked) { mouseDown = false; adsOff(); cancelCook(true); doUse(false); if (state === 'playing' || state === 'ended') $('pause').classList.add('on'); }
  else $('pause').classList.remove('on');
});
$('sens').addEventListener('input', e => sens = parseFloat(e.target.value));
if (IS_TOUCH) $('gfxRow').style.display = $('keyPart').style.display = 'none'; else { $('gfx').value = gfx === 'high' && !Post.on ? 'medium' : gfx; $('gfx').addEventListener('change', e => { gfx = e.target.value; Post.enable(gfx === 'high'); Island.low = gfx === 'low'; prNow = prMax(); renderer.setPixelRatio(prNow); resize(); applyTheme(mapId); try { localStorage.setItem('tdm_gfx', gfx); } catch (er) {} }); }
try { if (localStorage.getItem('tdm_fps') === '30') fpsCap = 30; } catch (e) {}
$('fps').value = fpsCap; $('fps').addEventListener('change', e => { fpsCap = +e.target.value; try { localStorage.setItem('tdm_fps', e.target.value); } catch (er) {} });
const aPrefs = { vol: 0.55, mode: 'hrtf' };
try { const v = parseFloat(localStorage.getItem('tdm_vol')), m = localStorage.getItem('tdm_amode'); if (v >= 0 && v <= 1) aPrefs.vol = v; if (m === 'stereo' || m === 'hrtf') aPrefs.mode = m; } catch (e) {}
function applyAudioPrefs() { Aud.setVolume(aPrefs.vol); Aud.setMode(aPrefs.mode); }
applyAudioPrefs(); $('vol').value = aPrefs.vol; $('amode').value = aPrefs.mode;
$('vol').addEventListener('input', e => { aPrefs.vol = parseFloat(e.target.value); applyAudioPrefs(); });
$('mvol').value = Music.vol; $('mvol').addEventListener('input', e => { Music.vol = parseFloat(e.target.value); try { localStorage.setItem('tdm_music', Music.vol); } catch (er) {} });
setInterval(musicTick, 300); document.addEventListener('visibilitychange', musicTick); for (const t of ['click', 'keydown', 'touchend']) addEventListener(t, () => { if (!AC || AC.state !== 'running') initAudio(); }, true);          // the first click or key switches the sound on
$('amode').addEventListener('change', e => { aPrefs.mode = e.target.value; applyAudioPrefs(); });
addEventListener('change', e => { if (e.target.id === 'vol' || e.target.id === 'amode') try { localStorage.setItem('tdm_vol', aPrefs.vol); localStorage.setItem('tdm_amode', aPrefs.mode); } catch (er) {} });
try { const n = localStorage.getItem('tdm_name'); if (n) $('name').value = n; const s = localStorage.getItem('tdm_sens'); if (s) { $('sens').value = s; sens = parseFloat(s); } } catch (e) {}
$('sens').addEventListener('change', e => { try { localStorage.setItem('tdm_sens', e.target.value); } catch (er) {} });
/* on-screen key labels follow the chosen controls */
Binds.refresh = () => {
  for (const [c, a] of [['kb-nade', 'nade'], ['kb-smoke', 'smoke'], ['kb-molo', 'molo'], ['kb-heal', 'heal']]) for (const n of document.querySelectorAll('.' + c)) n.textContent = Binds.key(a);
};
Binds.refresh();
/* ---- Login with Khelowar (khelowar.js on the server). Without a key on the server nothing of it is shown ---- */
fetch('/auth/me', { cache: 'no-store' }).then(r => r.json()).then(a => {
  acctName = a.name || ''; $('khLogin').hidden = !a.on || !!a.name; $('guest').hidden = !!a.name; $('hmWho').classList.toggle('g', !a.name); $('pfBtn').hidden = !a.on; $('acctTab').hidden = !a.name;
  if (a.name) { $('hmWho').textContent = $('acctName').textContent = a.name; $('acctLink').href = a.hub + '/profile'; homeSoldier(); showLevel(); ptConnect(); } else if (a.on) $('hmWho').textContent = 'Playing as a guest';
}).catch(() => {});
$('acctOut').onclick = () => fetch('/auth/logout', { method: 'POST' }).then(() => location.reload()).catch(() => { closeSheets(); setStatus('You are still logged in. Try again.', true); });
if (/[?&]login=failed/.test(location.search)) { setStatus('The login did not work. Try again, or play as a guest.', true); history.replaceState(null, '', '/'); }
function play(w = 'play') {                                     // 'play' = START, 'party' = your leader pressed START, 'rooms' = custom rooms, 'room' = straight into one of them, 'back' = to the seat you had before the connection broke
  if (state !== 'menu' || (w === 'play' && follows())) return; const run = ++playN, mine = () => run === playN, now = (w === 'play' || w === 'party') && !S.MODE[w === 'party' ? PT.go.mode : choice.mode].wait;       // now = the match begins at once
  const to = w === 'party' ? PT.go.map : w === 'play' ? homeMap() : null; let bad = false;       // the map it will be (nobody knows yet for custom rooms)
  if (!acctName) try { localStorage.setItem('tdm_name', homeName()); } catch (e) {}
  want = w; initAudio(); if (w === 'back' || (w === 'play' && now && mapHere(to) && !PT.members.length)) lockPointer();          // (with a party the match waits for the others: the mouse stays free for CANCEL)
  if (IS_TOUCH && w !== 'party') { try { const d = document.documentElement, f = d.requestFullscreen || d.webkitRequestFullscreen; if (f) { const r = f.call(d); if (r && r.catch) r.catch(() => {}); } if (screen.orientation && screen.orientation.lock) screen.orientation.lock('landscape').catch(() => {}); } catch (e) {} }
  setState('connecting'); refreshHome(); setStatus('Loading');
  Promise.race([modelReady, new Promise(r => setTimeout(r, 20000))]).then(async () => {
    if (to) fetchMap(to).catch(() => { bad = true; });
    while (to && mine() && !mapHere(to) && !bad) { setStatus(`Loading the map, ${Math.floor((fetched[to] || 0) * 100)}%`); await new Promise(r => setTimeout(r, 150)); }          // nobody should stand in a running match while the map is still on its way
    if (bad && mine()) return goHome('The map could not be loaded. Check the connection and reload the page.'); if (to && mine()) { soon = null; setMapId(to); }
    if (mine()) connect(homeName());
  });
}
$('goBtn').onclick = () => { if (state === 'menu') play(); else { net({ type: 'leave_room' }); goHome(); } };
$('customBtn').onclick = () => play('rooms');
let nameT = 0; $('name').addEventListener('input', () => { clearTimeout(nameT); nameT = setTimeout(homeSoldier, 250); });
$('lbList').addEventListener('click', e => { const b = e.target.closest('.mv,.here'); if (!b || b.disabled) return; if (b.dataset.pick) { moving = moving === +b.dataset.id ? -1 : +b.dataset.id; refreshLobby(); return; } moving = -1; net({ type: 'set_team', id: +b.dataset.id, team: +b.dataset.team }); });
$('lbWeapons').addEventListener('click', e => {
  const mc = e.target.closest('.mapcard'); if (mc && !mc.disabled) { net({ type: 'set_map', map: mc.dataset.map }); return; }
  const b = e.target.closest('.wchip'); if (!b || b.disabled) return;
  if (b.dataset.bots) { net({ type: 'set_bots', on: lobby.bots === false }); return; }
  if (b.dataset.marks) { net({ type: 'set_marks', on: lobby.marks === false }); return; }
  if (b.dataset.size) { net({ type: 'set_size', n: +b.dataset.size }); return; }
  if (b.dataset.mode) { if (b.dataset.mode !== lobby.mode) net({ type: 'set_mode', mode: b.dataset.mode }); return; }
  const id = b.dataset.w, list = lobbyLo.includes(id) ? lobbyLo.filter(x => x !== id) : [...lobbyLo, id];
  if (list.length) net({ type: 'set_weapons', list });                  // at least one weapon must stay on
});
$('wbar').addEventListener('mousedown', e => { const b = e.target.closest('.wi'); if (b) { selectWeapon(b.dataset.w); e.preventDefault(); } });
$('wbar').addEventListener('touchstart', e => { const b = e.target.closest('.wi'); if (b) selectWeapon(b.dataset.w); e.preventDefault(); e.stopPropagation(); }, { passive: false });
$('startBtn').onclick = () => { lockPointer(); net({ type: 'start_match' }); };
$('joinBtn').onclick = () => { lockPointer(); net({ type: 'join_match' }); };                  // from the lobby back into the running match
let inviteHost = location.host;                              // on the host's own computer "localhost" is no use to friends: show the address in the network
if (/^(localhost|127\.|\[::1\])/.test(location.hostname)) fetch('/status').then(q => q.json()).then(q => { if (q.lan) { inviteHost = q.lan + (location.port ? ':' + location.port : ''); if (!$('lbInvite')._t) $('lbInvite').textContent = `Invite: ${inviteHost}`; } }).catch(() => {});
$('lbInvite').onclick = async () => { const b = $('lbInvite'), url = `${location.protocol}//${inviteHost}`; let ok = false; try { await navigator.clipboard.writeText(url); ok = true; } catch (e) {} b.textContent = ok ? 'Address copied' : url; clearTimeout(b._t); b._t = setTimeout(() => { b._t = 0; b.textContent = `Invite: ${inviteHost}`; }, 2500); };
$('leaveLobbyBtn').onclick = () => net({ type: 'leave_room' });                                 // out of the lobby -> room list
$('lbList').addEventListener('click', e => { const b = e.target.closest('.crown'); if (b) net({ type: 'set_leader', id: +b.dataset.id }); });
$('roomList').addEventListener('click', e => { const b = e.target.closest('.rjoin'); if (b && !b.disabled) { $('roomsErr').textContent = ''; net({ type: 'join_room', room: +b.dataset.room }); } });
$('createBtn').onclick = () => { $('createBtn').disabled = true; net({ type: 'create_room' }); };
$('roomsBack').onclick = () => goHome();
$('leaveGameBtn').onclick = leaveMatch;                        // leave the running match: to the lobby of a custom room, or home
$('name').addEventListener('keydown', e => { if (e.key === 'Enter') play(); });
$('resumeBtn').onclick = () => { initAudio(); lockPointer(); };                               // (the menu closes when the mouse is ours: pointerlockchange)
$('pause').addEventListener('click', e => { if (e.target === $('pause')) lockPointer(); });
// show who is online on the menu
let pollT = 0;
function startPoll() { clearTimeout(pollT); poll(); }
function poll() {
  if (!atHome()) return;
  fetch('/status', { cache: 'no-store' }).then(r => r.json()).then(s => { if (!atHome()) return; const o = $('online'), n = s.names, me = state === 'waiting' ? n.indexOf((lobby.players.find(p => p.id === myId) || {}).name) : -1; if (me >= 0) n.splice(me, 1); o.hidden = !n.length || !!PT.friends; o.innerHTML = `<h3>${n.length} player${n.length === 1 ? '' : 's'} online</h3><p>${esc(n.slice(0, 12).join(', '))}${n.length > 12 ? ' and ' + (n.length - 12) + ' more' : ''}</p>`; }).catch(() => {});
  pollT = setTimeout(poll, 3000);
}
modelReady.then(() => { modelDone = true; homeSoldier(); bootEnd(); }); stage.visible = true; vm.visible = false; refreshHome(); drawPicks(); startPoll();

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
    if (a === 'fire') { if (on && !P.alive && tac()) nextSpec(); else if (cooking && on) throwNadeLocal(); else mouseDown = on; }
    else if (a === 'jump') touch.jump = on;
    else if (a === 'leanL') touch.leanL = on;
    else if (a === 'leanR') touch.leanR = on;
    else if (on && a === 'ads') { adsHeld = !adsHeld && !cur.melee; b.classList.toggle('on', adsHeld); }
    else if (on && a === 'prone') { if (P.knocked) return; proneOn = !proneOn && P.alive; b.classList.toggle('on', proneOn); }
    else if (on && a === 'crouch') { touch.crouch = !touch.crouch; b.classList.toggle('on', touch.crouch); }
    else if (on && a === 'reload') startReload();
    else if (a === 'nade') { if (on) startCook(); else if (cookKind === 'frag') cancelCook(true); }
    else if (a === 'smoke') { if (on) startCook('smoke'); else if (cookKind === 'smoke') cancelCook(true); }
    else if (a === 'molo') { if (on) startCook('molo'); else if (cookKind === 'molo') cancelCook(true); }
    else if (on && a === 'ping') doPing();
    else if (a === 'use') doUse(on);
    else if (on && a === 'map') bigMap(!mapOn);
    else if (on && a === 'heal') useHeal(inv.med && (P.hp > 74.5 || !inv.band) ? 'med' : 'band');           // one button: bandage while it can still help, else medkit
    else if (on && a === 'leave') { if (confirm('Leave the match?')) leaveMatch(); }          // hold the button like the G key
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
  const st = { type: 'st', x: P.x, y: P.y, z: P.z, yaw: P.yaw, pitch: P.pitch, vx: P.vx, vz: P.vz, c: (P.prone ? 2 : P.crouch ? 1 : 0) | (P.air > 1 ? P.air << 2 : 0) | (tp ? 16 : 0) | (adsOn ? 32 : 0) | (cooking ? cookKind === 'frag' ? 64 : cookKind === 'smoke' ? 128 : 192 : 0), l: P.lean, am: cur.melee ? 255 : Math.min(gun.ammo, 254), ep };
  if (NET.bin && ws && ws.readyState === 1) { const b = S.packSt(st); NET.up += b.byteLength; ws.send(b); }   // 28 bytes instead of ~150
  else net({ type: 'st', x: +P.x.toFixed(3), y: +P.y.toFixed(3), z: +P.z.toFixed(3), yaw: +P.yaw.toFixed(4), pitch: +P.pitch.toFixed(4), vx: +P.vx.toFixed(2), vz: +P.vz.toFixed(2), c: st.c, l: +P.lean.toFixed(2), am: st.am, ep });
}, 33);

/* when the frames take clearly longer than they should, the resolution goes down a step, with time to spare it goes up again */
let prNow = prMax(), qT = 0, qN = 0, qHold = 0, qCap = 0;
function autoRes(raw, cap) {
  const hv = V.theme.island || realOn(), top = prMax(), low = gfx === 'low' ? 0.6 : 0.7;
  if (!hv || state !== 'playing' || document.hidden || raw > 0.25 || cap !== qCap) { qCap = cap; qT = qN = 0; if (!hv && prNow !== top) { prNow = top; renderer.setPixelRatio(prNow); resize(); } return; }
  qT += raw; qN++; qHold -= raw; if (qT < 2) return; const ms = qT / qN * 1000, want = 1000 / cap; qT = qN = 0; let pr = prNow;
  if (ms > want * 1.25 && prNow > low) { pr = Math.max(low, prNow * 0.85); qHold = 25; } else if (ms < want * 1.04 && prNow < top && qHold <= 0) { pr = Math.min(top, prNow / 0.92); qHold = 12; }
  if (Math.abs(pr - prNow) > 0.01) { prNow = pr; renderer.setPixelRatio(pr); resize(); }
}
/* never much faster than the chosen frame rate (a 120 Hz screen would draw twice as much for nothing), and only 30 where nobody is aiming: menus, lobby, pause.
   It is a shortest time between two frames, so every 1st, 2nd or 3rd picture of the screen is used and the steps stay even (60, 75 and 90 Hz: all of them, 120 Hz: every 2nd). */
const minGap = cap => cap === 30 ? 25.5 : 10.7;
let last = performance.now();
let protOn = false;
function frame(now) {
  requestAnimationFrame(frame);
  const cap = state === 'playing' && locked ? fpsCap : 30;
  if (now - last < minGap(cap)) return;
  pauseGuard(Math.min(0.1, (now - last) / 1000)); shadowTick(); autoRes((now - last) / 1000, cap); const dt = clamp((now - last) / 1000, 0, 0.05); last = now; Voice.tick(dt);
  V.update(now / 1000, camera);
  if (state === 'lobby' || state === 'rooms' || atHome()) { updateLobby(dt); updateLowHp(dt, false); updateRays(dt, false); Post.render(dt); return; }
  if (warmDone) { const f = warmDone; warmDone = null; warm = 0; f(); }          // the match began while the lobby was still warming the map up: lift the loading screen here, or it would stay for good
  if (cold > 0 && --cold === 0) { warmed.add(mapId); loadHide(mapId); }
  updateSun();
  if (realOn()) Real.update(now / 1000, dt, camera, scene.fog.color);
  if (V.theme.island && Island.ready && world === worlds.stmartin) Island.update(now / 1000, dt, camera, scene.fog.color, scene.fog.near, scene.fog.far);
  const inGame = state === 'playing' || state === 'ended';
  if (inGame) {
    matchLeft -= dt;
    updatePlayer(dt, locked && state === 'playing');
    updateRemotes(dt);
    updateTracers(dt); updateParts(dt); updateNades(dt); FX.update(dt);
    if (state === 'ended') { nextIn = Math.max(0, nextIn - dt); $('endNext').textContent = `${lobby.auto ? 'BACK TO THE HOME SCREEN' : 'BACK TO THE LOBBY'} IN ${Math.ceil(nextIn)}`; }
  }
  updateCamera(dt); if (window.__g && __g.freeCam) { const c = __g.freeCam; camera.position.set(c[0], c[1], c[2]); camera.lookAt(c[3], c[4], c[5]); if (camera.fov !== (c[6] || 70)) { camera.fov = c[6] || 70; camera.updateProjectionMatrix(); } vm.visible = false; } updateSelf(dt); updateCook(dt); updateRays(dt, state === 'playing');
  updateLowHp(dt, state === 'playing');
  updateClassic(dt, inGame); updateBurn(dt, inGame); updateMarks(inGame); updateMates(inGame && state === 'playing' && !roundPost);
  if (P.prot > 0) P.prot = P.alive && inGame ? Math.max(0, P.prot - dt) : 0;
  { const on = P.prot > 0; if (on !== protOn) { protOn = on; document.body.classList.toggle('prot', on); $('prot').style.display = on ? 'block' : 'none'; } if (on) $('protT').textContent = P.prot.toFixed(1); }
  const hp = Math.max(0, Math.ceil(specOn ? E.hp : P.hp)), sam = specOn ? (remotes.get(E.id) || {}).am : 0;
  if (el.hp.textContent !== String(hp)) el.hp.textContent = hp;
  el.hpbar.style.width = hp + '%'; el.hpbar.style.background = (specOn ? E : P).knocked ? '#9a2a22' : hp > 60 ? '#7bd34a' : hp > 30 ? '#f0b73a' : '#e5483a';
  el.mag.textContent = cur.melee ? '—' : specOn ? (remotes.get(E.id) || {}).rlLeft > 0 ? 'RELOAD' : sam == null || sam === 255 ? '—' : sam : gun.reloading > 0 ? 'RELOAD' : gun.ammo;
  if (!cur.melee && !specOn) setTxt('ammoSub', gunLoot() ? '/ ' + (inv.am[cur.ammo] | 0) : '/ ∞');          // Classic: the rounds you carry for this gun
  el.ammo.classList.toggle('low', !cur.melee && (specOn ? sam : gun.ammo) <= Math.ceil(cur.mag * 0.27));
  if (el.nades.textContent !== String(gun.nades)) el.nades.textContent = gun.nades;
  $('nadeBox').classList.toggle('none', gun.nades <= 0);
  setTxt('smokes', String(gun.smokes | 0)); $('smokeBox').classList.toggle('none', (gun.smokes | 0) <= 0);
  setTxt('molos', String(gun.molos | 0)); $('moloBox').classList.toggle('none', (gun.molos | 0) <= 0);
  el.sB.textContent = score[0]; el.sR.textContent = score[1];
  if (inGame) {
    el.timer.textContent = fmtTime(matchLeft);
    const px = Math.tan(curSpread(true)) / Math.tan(camera.fov * Math.PI / 360) * innerHeight / 2;
    el.cross.style.setProperty('--g', (3 + (px || 2)).toFixed(1) + 'px');
    const eyes = specOn ? !E.air && !E.knocked : P.alive && !P.air, sight = specOn ? specFP && eyes : P.alive;
    el.cross.style.opacity = eyes ? (adsT < 0.5 || (specOn && !specFP) ? 1 : 0) : 0;
    el.rdot.style.opacity = sight && !cur.scope && !cur.melee ? clamp((adsT - 0.75) / 0.2, 0, 1) : 0;
    $('scope').style.opacity = sight && cur.scope ? clamp((adsT - 0.75) / 0.2, 0, 1) : 0;
    drawMinimap(); soundRing(dt); if (mapOn) drawBigMap(); if (br()) brHud();
    tlT -= dt; if (tlT <= 0) { updateTeamLists(); tlT = 0.25; }
    if (showBoard) { boardT -= dt; if (boardT <= 0) { el.board.innerHTML = '<h3>SCOREBOARD</h3>' + boardHTML(); el.board.style.display = 'block'; boardT = 0.3; } }
  }
  { const _f = camera.getWorldDirection(_lf), _u = _lu.set(0, 1, 0).applyQuaternion(camera.quaternion); Aud.listen(camera.position.x, camera.position.y, camera.position.z, _f.x, _f.y, _f.z, _u.x, _u.y, _u.z); }   // ears = the camera
  Post.render(dt);
}
const _lf = new THREE.Vector3(), _lu = new THREE.Vector3();
P.x = 0; P.z = S.spawnZ; P.alive = false;
requestAnimationFrame(frame);
window.__g = { Music, lobbyAt: LOBBY_AT, FIST, get vmHands() { return vmHands; }, set swingT(v) { swingT = v; }, NET, Island, renderer, sun, hemi, get world() { return world; }, get res() { return prNow; }, setMapId, useWorld, freeCam: null, get rClock() { return rClock; }, P, camera, S, V, scene, get mapId() { return mapId; }, get selfChar() { return selfChar; }, gun, sfxShot, sfxReload, sfxStep, sfxWhiz, sfxBoom, sfxHeart, get sfxBuf() { return sfxBuf; }, get SFX() { return SFX; }, get lowS() { return lowS; }, startCook, cancelCook, throwNadeLocal, get cooking() { return cooking; }, get adsT() { return adsT; }, selectWeapon, get cur() { return curId; }, WEAPONS, get loadout() { return loadoutIds; }, get soldierLoaded() { return !!soldier; }, rebuildLobby() { for (const c of lobbyChars.values()) stage.remove(c.char.root); lobbyChars.clear(); refreshLobby(); }, RIFLE, P, remotes, info, get state() { return state; }, score, play,
  onMsg, loot, crates, inv, get near() { return near; }, get tpView() { return tpView; }, get tp() { return tp; }, set tp(v) { tp = v; }, findWindow, get vault() { return vault; }, MOVES, THROW, NADE_HAND, TP, get plane() { return plane; }, bigMap, get mode() { return mode; }, get zone() { return zone; }, zoneNow, doUse, useHeal, findUse, get useTgt() { return useTgt; }, get healing() { return healing; }, get reviving() { return reviving; }, get revivedBy() { return revivedBy; }, set adsHeld(v) { adsHeld = v; }, keys, get sprintT() { return sprintT; }, nextSpec, get specId() { return specId; }, E, get specFP() { return specFP; }, get vm() { return vm; }, FX, net: m => net(m) };
if (AUTO) { $('name').value = 'Tester'; play('rooms'); }
else try { if (sessionStorage.getItem('tdm_back')) { sessionStorage.removeItem('tdm_back'); play('back'); } } catch (e) {}          // RECONNECT was pressed: straight back to the seat
})();
