/* Shrinks vendor/Soldier.glb: its two 1024x1024 textures (colour + normal map) are cut to 512x512 JPEGs (the soldier is only ~150 px tall on screen), ~2.1 MB -> ~1.6 MB.
   macOS only (uses `sips`).  Run once:  node tools/optimize-glb.mjs     (run it again and it does nothing: it only touches images bigger than 512 px; the full-size original is in git history) */
import fs from 'fs'; import os from 'os'; import path from 'path'; import { execFileSync } from 'child_process';
const file = new URL('../vendor/Soldier.glb', import.meta.url).pathname, b = fs.readFileSync(file), jl = b.readUInt32LE(12);
const j = JSON.parse(b.toString('utf8', 20, 20 + jl)), binOff = 20 + jl + 8, binLen = b.readUInt32LE(20 + jl), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'glb-'));
const swap = new Map(); let changed = 0;
(j.images || []).forEach((im, i) => {
  const v = j.bufferViews[im.bufferView], src = path.join(tmp, i + '.jpg'), out = path.join(tmp, i + '_s.jpg');
  fs.writeFileSync(src, b.subarray(binOff + (v.byteOffset || 0), binOff + (v.byteOffset || 0) + v.byteLength));
  const px = +/pixelWidth: (\d+)/.exec(execFileSync('sips', ['-g', 'pixelWidth', src]).toString())[1];
  if (px <= 512) return;
  execFileSync('sips', ['-Z', '512', '-s', 'format', 'jpeg', '-s', 'formatOptions', '82', src, '--out', out]); swap.set(im.bufferView, fs.readFileSync(out)); changed++;
});
if (!changed) { console.log('nothing to do'); process.exit(0); }
const parts = []; let at = 0;
j.bufferViews.forEach((v, k) => {
  const d = swap.get(k) || b.subarray(binOff + (v.byteOffset || 0), binOff + (v.byteOffset || 0) + v.byteLength);
  v.byteOffset = at; v.byteLength = d.length; parts.push(d); at += d.length; const pad = (4 - at % 4) % 4; if (pad) { parts.push(Buffer.alloc(pad)); at += pad; }
});
j.buffers[0].byteLength = at;
let js = Buffer.from(JSON.stringify(j)); js = Buffer.concat([js, Buffer.alloc((4 - js.length % 4) % 4, 0x20)]);
const bin = Buffer.concat(parts), head = Buffer.alloc(12), c1 = Buffer.alloc(8), c2 = Buffer.alloc(8);
head.write('glTF', 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + js.length + 8 + bin.length, 8);
c1.writeUInt32LE(js.length, 0); c1.write('JSON', 4); c2.writeUInt32LE(bin.length, 0); c2.write('BIN\0', 4);
fs.writeFileSync(file, Buffer.concat([head, c1, js, c2, bin]));
console.log('Soldier.glb', (b.length / 1024).toFixed(0), 'KB ->', (fs.statSync(file).size / 1024).toFixed(0), 'KB');
