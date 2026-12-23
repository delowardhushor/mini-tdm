/* Turns skinned Mixamo characters ("FBX Binary", T-pose, in vendor/soilder/) into the two teams' soldiers: vendor/Swat.glb (Blue) and vendor/Medea.glb (Red).
   The new mesh hangs on a copy of Soldier.glb's skeleton: every bone keeps Soldier's rest ROTATION and only moves to the new character's joint, so every clip
   (vendor/anims.json and Soldier's Idle/Walk/Run) plays on it unchanged. Textures: 512 px, colour (+ normal map where there is one).
   Add a character to CHARS, then run from the repo folder (macOS, uses `sips`):   npm i --no-save three@0.160 && node tools/convert-char.mjs */
globalThis.self = globalThis; globalThis.window = globalThis; globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });
globalThis.document = { createElementNS: () => ({ style: {}, addEventListener() {}, removeEventListener() {}, set src(v) {} }) };
const THREE = await import('three'), { FBXLoader } = await import('three/examples/jsm/loaders/FBXLoader.js');
import fs from 'fs'; import os from 'os'; import path from 'path'; import { execFileSync } from 'child_process'; import { fileURLToPath } from 'url';
const P = fileURLToPath(new URL('../vendor/', import.meta.url)), san = n => n.replace(/:/g, '');

const TALL = 1.83;                                                             // Soldier.glb, metres
/* png = index of the picture inside the FBX; cut = see-through where the colour picture is transparent (hair, lashes). Listed per FBX material, in the file's order. */
const CHARS = {
  Swat: { file: 'Swat', mat: mesh => /head/i.test(mesh) ? [{ colour: 0, normal: 4 }, { colour: 1, normal: 5 }] : [{ colour: 0, normal: 4 }] },     // the "head" mesh is helmet (body pictures) + face     // body colour, head colour, 2x specular, body normal, head normal
  Medea: { file: 'Medea By M. Arrebola', mat: () => [{ colour: 1 }, { colour: 1, cut: true }], band: 6.5 },     // band: armband radius in cm, for thin arms
};
function convert(id, C) {
const src = fs.readFileSync(P + 'Soldier.glb'), j = JSON.parse(src.toString('utf8', 20, 20 + src.readUInt32LE(12)));
const nodes = j.nodes.map(n => { const o = new THREE.Object3D(); if (n.translation) o.position.fromArray(n.translation); if (n.rotation) o.quaternion.fromArray(n.rotation); if (n.scale) o.scale.fromArray(n.scale); return o; });
j.nodes.forEach((n, i) => (n.children || []).forEach(c => nodes[i].add(nodes[c])));
const scene = new THREE.Group(); j.scenes[0].nodes.forEach(i => scene.add(nodes[i])); scene.updateMatrixWorld(true);
const byName = {}; j.nodes.forEach((n, i) => { byName[san(n.name || '')] = i; });

const fb = fs.readFileSync(P + 'soilder/' + C.file + '.fbx');
const fbx = new FBXLoader().parse(fb.buffer.slice(fb.byteOffset, fb.byteOffset + fb.byteLength), ''); fbx.updateMatrixWorld(true);
const fBone = {}, meshes = []; fbx.traverse(n => { if (n.isBone && !fBone[san(n.name)]) fBone[san(n.name)] = n; if (n.isSkinnedMesh) meshes.push(n); });
const F = new THREE.Matrix4().makeRotationY(Math.PI);                           // Mixamo faces +Z, the game's soldier -Z
const fPos = n => fBone[n].getWorldPosition(new THREE.Vector3()).applyMatrix4(F);
/* every character stands as tall as Soldier (the hitboxes are the same for both teams). Its hips may then sit higher or lower than Soldier's: `hips` is that ratio,
   the game scales the clips' hip movement by it so the feet stay on the ground */
const tall = new THREE.Box3(); for (const m of meshes) { m.geometry.computeBoundingBox(); tall.union(m.geometry.boundingBox.clone().applyMatrix4(m.bindMatrix)); }
const k = TALL / (tall.max.y - tall.min.y), hips = fPos('mixamorigHips').y * k / nodes[byName.mixamorigHips].getWorldPosition(new THREE.Vector3()).y;

/* move the joints (parents first: traverse order) */
const indexOf = new Map(nodes.map((o, i) => [o, i])), restQ = nodes.map(o => o.getWorldQuaternion(new THREE.Quaternion())), restS = nodes.map(o => o.getWorldScale(new THREE.Vector3()));
scene.traverse(o => {
  const i = indexOf.get(o); if (i === undefined) return;
  const name = san(j.nodes[i].name || ''); if (!name.startsWith('mixamorig') || !fBone[name]) return;
  const w = new THREE.Matrix4().compose(fPos(name).multiplyScalar(k), restQ[i], restS[i]);
  new THREE.Matrix4().copy(o.parent.matrixWorld).invert().multiply(w).decompose(o.position, o.quaternion, o.scale); o.updateMatrixWorld(true);
  j.nodes[i].translation = o.position.toArray();
});
scene.updateMatrixWorld(true);

/* the file being written */
const out = { asset: { version: '2.0' }, scene: 0, scenes: j.scenes, nodes: j.nodes, meshes: [], materials: [], textures: [], images: [], samplers: [{}], accessors: [], bufferViews: [], skins: [], buffers: [{}] };
const chunks = []; let at = 0;
function view(data) { const b = Buffer.from(data.buffer, data.byteOffset, data.byteLength), pad = (4 - b.length % 4) % 4; out.bufferViews.push({ buffer: 0, byteOffset: at, byteLength: b.length }); chunks.push(b, Buffer.alloc(pad)); at += b.length + pad; return out.bufferViews.length - 1; }
function accessor(arr, type, componentType, extra = {}) { const n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[type]; out.accessors.push({ bufferView: view(arr), componentType, count: arr.length / n, type, ...extra }); return out.accessors.length - 1; }

const joints = j.skins[0].joints, slot = new Map(joints.map((n, i) => [san(j.nodes[n].name), i]));
const ibm = new Float32Array(joints.length * 16); joints.forEach((n, i) => new THREE.Matrix4().copy(nodes[n].matrixWorld).invert().toArray(ibm, i * 16));
out.skins.push({ joints, inverseBindMatrices: accessor(ibm, 'MAT4', 5126) });
const slotFor = bone => { for (let b = bone; b; b = b.parent) if (slot.has(san(b.name))) return slot.get(san(b.name)); return slot.get('mixamorigHips'); };     // bones Soldier doesn't have: give the weight to the parent

/* textures: cut the PNGs out of the FBX (order in the file: body colour, head colour, body specular, head specular, body normal, head normal) */
const pngs = []; for (let i = 0; (i = fb.indexOf(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), i)) >= 0;) { const e = fb.indexOf('IEND', i) + 8; pngs.push(fb.subarray(i, e)); i = e; }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'char-'));
const made = new Map();
function texture(i, png) {                                                 // png = keep the alpha channel
  const key = i + (png ? 'a' : ''); if (made.has(key)) return { index: made.get(key) };
  const a = path.join(tmp, key + '.png'), b = path.join(tmp, key + (png ? '_s.png' : '.jpg')); fs.writeFileSync(a, pngs[i]);
  execFileSync('sips', ['-Z', '512', ...(png ? [] : ['-s', 'format', 'jpeg', '-s', 'formatOptions', '82']), a, '--out', b], { stdio: 'ignore' });
  out.images.push({ bufferView: view(fs.readFileSync(b)), mimeType: png ? 'image/png' : 'image/jpeg' }); out.textures.push({ source: out.images.length - 1, sampler: 0 }); made.set(key, out.textures.length - 1); return { index: out.textures.length - 1 };
}

const meshNodes = j.nodes.map((n, i) => n.mesh !== undefined ? i : -1).filter(i => i >= 0);       // Soldier's two mesh nodes are reused
meshes.forEach((m, mi) => {
  const g = m.geometry, A = g.attributes, mats = C.mat(m.name), bind = new THREE.Matrix4().makeScale(k, k, k).multiply(F).multiply(m.bindMatrix), nm = new THREE.Matrix3().getNormalMatrix(bind);
  const seen = new Map(), pos = [], nor = [], uv = [], ji = [], wt = [], all = [], v = new THREE.Vector3(), bones = m.skeleton.bones.map(slotFor);
  for (let i = 0; i < A.position.count; i++) {
    const p = v.fromBufferAttribute(A.position, i).applyMatrix4(bind).toArray(), n = v.fromBufferAttribute(A.normal, i).applyMatrix3(nm).normalize().toArray();
    const t = [A.uv.getX(i), 1 - A.uv.getY(i)];
    const w = [0, 1, 2, 3].map(c => A.skinWeight.getComponent(i, c)), s = w.reduce((a, b) => a + b, 0) || 1, b = [0, 1, 2, 3].map(c => w[c] ? bones[A.skinIndex.getComponent(i, c)] : 0), ww = w.map(x => x / s);
    const key = [...p, ...n, ...t].map(x => x.toFixed(4)).join() + b.join();
    let id = seen.get(key); if (id === undefined) { id = seen.size; seen.set(key, id); pos.push(...p); nor.push(...n); uv.push(...t); ji.push(...b); wt.push(...ww); }
    all.push(id);
  }
  const box = new THREE.Box3().setFromArray(pos), big = seen.size > 65535;
  const attributes = { POSITION: accessor(new Float32Array(pos), 'VEC3', 5126, { min: box.min.toArray(), max: box.max.toArray() }), NORMAL: accessor(new Float32Array(nor), 'VEC3', 5126), TEXCOORD_0: accessor(new Float32Array(uv), 'VEC2', 5126), JOINTS_0: accessor(new Uint16Array(ji), 'VEC4', 5123), WEIGHTS_0: accessor(new Float32Array(wt), 'VEC4', 5126) };
  if (g.groups.some(q => q.materialIndex >= mats.length)) throw new Error(`${id}: ${m.name} has more materials than CHARS lists`);     // (or those triangles would silently vanish)
  const primitives = mats.map((look, mm) => {                              // one primitive per material (the FBX groups say which triangles are whose)
    const idx = g.groups.length ? g.groups.filter(q => q.materialIndex === mm).flatMap(q => all.slice(q.start, q.start + q.count)) : all;
    out.materials.push({ name: 'Char' + id + out.materials.length, pbrMetallicRoughness: { baseColorTexture: texture(look.colour, look.cut), metallicFactor: 0, roughnessFactor: 0.75 },
      ...(look.normal !== undefined ? { normalTexture: texture(look.normal) } : {}), ...(look.cut ? { alphaMode: 'MASK', alphaCutoff: 0.5, doubleSided: true } : {}) });
    return { material: out.materials.length - 1, attributes, indices: accessor(big ? new Uint32Array(idx) : new Uint16Array(idx), 'SCALAR', big ? 5125 : 5123) };
  });
  out.meshes.push({ name: m.name, primitives });
  Object.assign(out.nodes[meshNodes[mi]], { mesh: mi, skin: 0, name: m.name });
  console.log(m.name, all.length / 3, 'triangles,', seen.size, 'vertices, top', box.max.y.toFixed(2), 'm');
});
for (const i of meshNodes.slice(meshes.length)) { delete out.nodes[i].mesh; delete out.nodes[i].skin; }        // Soldier's spare mesh node

out.scenes = [{ ...j.scenes[0], extras: { hips, band: C.band || 10 } }];
out.buffers[0].byteLength = at;
let js = Buffer.from(JSON.stringify(out)); js = Buffer.concat([js, Buffer.alloc((4 - js.length % 4) % 4, 0x20)]);
const bin = Buffer.concat(chunks), head = Buffer.alloc(12), c1 = Buffer.alloc(8), c2 = Buffer.alloc(8);
head.write('glTF', 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + js.length + bin.length, 8);
c1.writeUInt32LE(js.length, 0); c1.write('JSON', 4); c2.writeUInt32LE(bin.length, 0); c2.write('BIN\0', 4);
fs.writeFileSync(P + id + '.glb', Buffer.concat([head, c1, js, c2, bin]));
console.log(id + '.glb', (fs.statSync(P + id + '.glb').size / 1024).toFixed(0), 'KB, scale', k.toFixed(4), 'hips', hips.toFixed(3));
}
for (const [id, C] of Object.entries(CHARS)) convert(id, C);
