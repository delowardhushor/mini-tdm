/* Converts the Mixamo FBX animations in vendor/soilder/ into vendor/anims.json (the extra soldier clips the game plays: crouch, prone, backwards, jump, death...).
   Each clip is retargeted onto vendor/Soldier.glb's skeleton (the glb is Z-up / faces -Z, Mixamo FBX is Y-up / faces +Z), moving clips are made "in place".
   Add a new FBX to MAP below, then run (from the repo folder):   npm i --no-save three@0.160 && node tools/convert-anims.mjs
   (`three` from npm is only needed by this script; the game loads vendor/anims.json).  Don't commit the skinned Idle.fbx (115 MB): only skin-less FBX are read. */
globalThis.self = globalThis; globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import fs from 'fs'; import { fileURLToPath } from 'url';
const P = fileURLToPath(new URL('../vendor/', import.meta.url));
const san = n => n.replace(/:/g, '');
const gb = fs.readFileSync(P + 'Soldier.glb');
const gltf = await new Promise((res, rej) => new GLTFLoader().parse(gb.buffer.slice(gb.byteOffset, gb.byteOffset + gb.byteLength), '', res, rej));
gltf.scene.updateMatrixWorld(true);
const bonesOf = root => { const o = {}; root.traverse(n => { if (n.isBone) o[san(n.name)] = n; }); return o; };
const G = bonesOf(gltf.scene), names = Object.keys(G);
const gRest = {}; for (const n of names) gRest[n] = G[n].getWorldQuaternion(new THREE.Quaternion());
const gParentW = new THREE.Quaternion(); G.mixamorigHips.parent.getWorldQuaternion(gParentW);
const gHipsH = G.mixamorigHips.getWorldPosition(new THREE.Vector3()).y * 100;       // cm
const F = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI), Fi = F.clone().invert();
const MAP = {                                    // file -> [name, loop (1 = repeats), inPlace (1 = drop the clip's own forward travel; the game moves the player)]
  'Rifle Idle': ['idle', 1], 'Idle Crouching': ['crouch_idle', 1], 'Crouch Walking': ['crouch_walk', 1], 'Walk Crouching Backward': ['crouch_walk_back', 1],
  'Walk Crouching Left': ['crouch_strafe_left', 1], 'Crouch Walk Strafe Right': ['crouch_strafe_right', 1], 'Prone Idle': ['prone_idle', 1], 'Prone Forward': ['prone_crawl', 1],
  'Walking Backwards': ['walk_back', 1],
  'Idle To Running': ['run_start', 0, 1],
  'Rifle Run': ['run', 1],
  'Run Backward': ['run_back', 1], 'Run Left': ['run_left', 1], 'Run Right': ['run_right', 1],
  'Crawling': ['knock_crawl', 1],                 // knocked down (Classic): crawling without the rifle
  'Flying': ['fly', 1],                           // falling from the plane (Classic)
  'Pick Up Item': ['pickup', 0, 1], 'Punching': ['punch', 0, 1],      // played on the upper body only, over whatever the legs do
  'Run And Throw Grenade': ['throw', 0, 1, [0.9, 2.2]], 'Throw Grenade': ['prone_throw', 0, 1, [1.2, 2.5]],                               // also the upper body only, and just the throw itself: [from, to] in the clip, without the legs
  'Reloading': ['reload', 0], 'Reload': ['crouch_reload', 0], 'Prone Reloading': ['prone_reload', 0], 'Rifle Jump': ['jump', 0], 'Death': ['death', 0],
};
const FPS = 30, r4 = v => Math.round(v * 1e4) / 1e4, r2 = v => Math.round(v * 100) / 100;
const out = { clips: [] };
for (const [file, [name, loop, inPlace, part]] of Object.entries(MAP)) {
  const fb = fs.readFileSync(P + 'soilder/' + file + '.fbx');
  const fbx = new FBXLoader().parse(fb.buffer.slice(fb.byteOffset, fb.byteOffset + fb.byteLength), '');
  fbx.updateMatrixWorld(true);
  const Fb = bonesOf(fbx), fRest = {}; for (const n of names) fRest[n] = Fb[n].getWorldQuaternion(new THREE.Quaternion());
  const fHipsH = Fb.mixamorigHips.getWorldPosition(new THREE.Vector3()).y, ratio = gHipsH / fHipsH;
  const clip = fbx.animations[0], mixer = new THREE.AnimationMixer(fbx); mixer.clipAction(clip).play();
  const from = part ? part[0] : 0, dur = part ? part[1] - from : clip.duration, nF = Math.max(2, Math.round(dur * FPS) + 1), times = [], q = {}, hp = [];
  for (const n of names) q[n] = [];
  const hipsT = clip.tracks.find(t => /Hips\.position/.test(t.name)), hipsInt = hipsT.createInterpolant();
  for (let i = 0; i < nF; i++) {
    const t = Math.min(dur, i / FPS); times.push(t); mixer.setTime(Math.min(from + t, clip.duration - 1e-4)); fbx.updateMatrixWorld(true);
    const W = {};
    for (const n of names) {                                         // world rotation of the glb bone = F * (fbx world delta from rest) * F^-1 * glb rest world
      const wf = Fb[n].getWorldQuaternion(new THREE.Quaternion());
      const D = wf.multiply(fRest[n].clone().invert());
      W[n] = F.clone().multiply(D).multiply(Fi).multiply(gRest[n]);
    }
    for (const n of names) {
      const pb = G[n].parent, pw = pb && pb.isBone ? W[san(pb.name)] : gParentW;
      q[n].push(pw.clone().invert().multiply(W[n]));
    }
    hp.push(new THREE.Vector3(...hipsInt.evaluate(from + t)));                       // fbx hips local position, cm
  }
  // hips position -> glb Character frame (cm, z up): in place (no travel) for loops; death/jump keep their own movement
  const T = times[times.length - 1], h0 = hp[0], hN = hp[hp.length - 1];
  const travel = Math.hypot(hN.x - h0.x, hN.z - h0.z) * ratio;       // cm travelled in one loop
  const pos = hp.map((p, i) => {
    let dx = p.x - h0.x, dz = p.z - h0.z;
    if (loop) { const f = T ? times[i] / T : 0; dx -= (hN.x - h0.x) * f; dz -= (hN.z - h0.z) * f; }
    if (inPlace) dx = dz = 0;
    dx *= ratio; dz *= ratio;                                           // fbx world offset (cm) -> glb proportions
    const X = -dx, Z = -dz, Y = p.y * ratio;                            // rotate 180 deg about Y (the glb faces -Z)
    return [X, -Z, Y];                                                  // Character frame: x, -z, y(up)
  });
  const tracks = [];
  /* keyframe reduction (Douglas-Peucker on the animation curve): drop keys that the interpolation between their neighbours reproduces within 0.6 degrees / 0.3 cm: ~3x fewer keys, looks identical */
  const reduce = (cnt, err) => { const keep = new Set([0, cnt - 1]), go = (a, b) => { let w = -1, wi = -1; for (let i = a + 1; i < b; i++) { const e = err(a, b, i); if (e > w) { w = e; wi = i; } } if (wi >= 0 && w > 1) { keep.add(wi); go(a, wi); go(wi, b); } }; go(0, cnt - 1); return [...keep].sort((x, y) => x - y); };
  const qerr = (arr) => (a, b, i) => { const u = (times[i] - times[a]) / ((times[b] - times[a]) || 1); return arr[a].clone().slerp(arr[b], u).angleTo(arr[i]) / 0.0105; };
  const perr = (a, b, i) => { const u = (times[i] - times[a]) / ((times[b] - times[a]) || 1); return Math.hypot(...[0, 1, 2].map(k => pos[a][k] + (pos[b][k] - pos[a][k]) * u - pos[i][k])) / 0.3; };
  for (const n of names) {
    if (part && /Leg|Foot|Toe/.test(n)) continue;
    const arr = q[n]; let flat = true;
    for (let i = 1; i < arr.length; i++) { if (arr[i].angleTo(arr[0]) > 0.003) { flat = false; break; } }
    for (let i = 1; i < arr.length; i++) if (arr[i].dot(arr[i - 1]) < 0) arr[i].set(-arr[i].x, -arr[i].y, -arr[i].z, -arr[i].w);   // shortest path
    if (flat) tracks.push({ n: n + '.quaternion', t: [0], v: arr[0].toArray().map(r4) });
    else { const k = reduce(arr.length, qerr(arr)); tracks.push({ n: n + '.quaternion', t: k.map(i => r4(times[i])), v: k.flatMap(i => arr[i].toArray().map(r4)) }); }
  }
  { const k = reduce(pos.length, perr); tracks.push({ n: 'mixamorigHips.position', t: k.map(i => r4(times[i])), v: k.flatMap(i => pos[i].map(r2)) }); }
  out.clips.push({ name, loop, dur: r4(dur), speed: r4(loop ? travel / 100 / clip.duration : 0), tracks });
  console.log(name.padEnd(20), 'dur', dur.toFixed(2), 'frames', nF, 'ratio', ratio.toFixed(3), 'speed m/s', (travel / 100 / clip.duration).toFixed(2), 'hips y', r2(pos[0][2]), '..', r2(Math.min(...pos.map(p => p[2]))));
}
fs.writeFileSync(P + 'anims.json', JSON.stringify(out));
console.log('written', (fs.statSync(P + 'anims.json').size / 1024).toFixed(0), 'KB');
