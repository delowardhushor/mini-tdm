/* Packs every sound the game uses into ONE small file: vendor/sound/sfx.mp3 (+ sfx.json = where each piece is).
   The long recordings in vendor/sound/ are only the source material (the game never loads them): this script cuts out the parts that are used
   (single shots, reload, steps, bullet whizzes, explosion, heartbeat), mixes them to mono, resamples to 32 kHz and encodes 64 kbps MP3 (~100 KB instead of ~2 MB).
   Needs macOS (afconvert, to read the mp3 sources) and lamejs:   npm i --no-save lamejs && node tools/build-sfx.mjs
   Cut points are in the SRC list below: [name, source file, start s, length s, gain].  If you swap a source file, look at its waveform and change the numbers. */
import fs from 'fs'; import os from 'os'; import path from 'path'; import { execFileSync } from 'child_process'; import { createRequire } from 'module';
const require = createRequire(import.meta.url), lamejs = new Function(fs.readFileSync(require.resolve('lamejs/lame.min.js'), 'utf8') + ';return lamejs;')();      // (the bundled build: the plain `require('lamejs')` is broken)
const D = new URL('../vendor/sound/', import.meta.url).pathname, SR = 32000;
const F = { gun: 'sovetsky_rastov72-m249-sound-effects-244559.mp3', foot: 'freesound_community-concrete-footsteps-2wav-14794.mp3', whiz: 'dennish18-bullet-passing-by-fast-146492.mp3', boom: 'freesound_community-medium-explosion-40472.mp3', heart: 'soundreality-heart-beat-137135.mp3' };
const SRC = {
  shots: [['gun', 0.033, 0.45, 1], ['gun', 0.845, 0.45, 1], ['gun', 1.752, 1.2, 1]],
  reload: [['gun', 9.15, 2.95, 1]],
  steps: [[0.54, 1.3], [8.6, 1.36], [10.57, 2.0], [11.09, 2.3], [13.44, 1.07], [14.4, 0.81], [15.35, 0.81], [19.07, 1.58], [20.23, 1.67], [17.24, 2.7]].map(([t, g]) => ['foot', t, 0.32, g]),
  whiz: [0.78, 1.35, 1.62, 1.85, 3.15, 3.35, 3.79, 4.0].map(t => ['whiz', t, 0.26, 1]),
  boom: [['boom', 0.0, 1.8, 1]],
  heart: [0.68, 1.70, 2.69].map(t => ['heart', t, 0.62, 0.8]),
};
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sfx-')), cache = {};
function load(key) {                                                    // decode a source to mono float samples
  if (cache[key]) return cache[key];
  const wav = path.join(tmp, key + '.wav'); execFileSync('afconvert', ['-f', 'WAVE', '-d', 'LEI16', path.join(D, F[key]), wav]);
  const b = fs.readFileSync(wav); let o = 12, sr = 0, ch = 0, data;
  while (o < b.length) { const id = b.toString('ascii', o, o + 4), sz = b.readUInt32LE(o + 4); if (id === 'fmt ') { ch = b.readUInt16LE(o + 10); sr = b.readUInt32LE(o + 12); } if (id === 'data') { data = b.subarray(o + 8, o + 8 + sz); break; } o += 8 + sz; }
  const n = data.length / 2 / ch, m = new Float32Array(n);
  for (let i = 0; i < n; i++) { let s = 0; for (let c = 0; c < ch; c++) s += data.readInt16LE((i * ch + c) * 2) / 32768; m[i] = s / ch; }
  return (cache[key] = { m, sr });
}
function cut({ m, sr }, t0, len) {                                       // windowed-sinc resample of [t0, t0+len] to SR (low-passed so nothing aliases)
  const n = Math.round(len * SR), out = new Float32Array(n), fc = Math.min(SR, sr) / 2 * 0.92, T = 24;
  for (let i = 0; i < n; i++) {
    const t = t0 + i / SR, c = t * sr; let s = 0;
    for (let k = Math.floor(c) - T; k <= Math.ceil(c) + T; k++) { if (k < 0 || k >= m.length) continue; const x = (c - k) / sr, w = 0.5 + 0.5 * Math.cos(Math.PI * (c - k) / (T + 1)), a = Math.PI * 2 * fc * x; s += m[k] * w * (x === 0 ? 2 * fc : Math.sin(a) / (Math.PI * x)) / sr; }
    out[i] = s;
  }
  return out;
}
const parts = [], man = { marker: 0.1, sr: SR }; let cur = 0.3;                // 0.3 s of lead-in holds the calibration click
const placed = []; const place = (samples) => { const t = cur; placed.push([Math.round(t * SR), samples]); cur += samples.length / SR + 0.06; return t; };
for (const [name, list] of Object.entries(SRC)) man[name] = list.map(([k, t0, len, g]) => {
  const s = cut(load(k), t0, len); for (let i = 0; i < s.length; i++) { const fi = Math.min(1, i / (SR * 0.002)), fo = Math.min(1, (s.length - i) / (SR * 0.006)); s[i] *= g * fi * fo; }
  return [+place(s).toFixed(3), +len.toFixed(2)];
});
const total = Math.ceil((cur + 0.1) * SR), pcm = new Float32Array(total);
for (let i = 0; i < SR * 0.005; i++) pcm[Math.round(SR * 0.1) + i] = 0.9 * Math.sin(2 * Math.PI * 2000 * i / SR);   // calibration click at 0.1 s: the game finds it and learns how far this decoder shifts the audio
for (const [at, s] of placed) pcm.set(s, at);
let pk = 0; for (const v of pcm) pk = Math.max(pk, Math.abs(v)); const norm = pk > 0.98 ? 0.98 / pk : 1; if (norm < 1) console.log('scaled by', norm.toFixed(2), 'to avoid clipping'); man.scale = +norm.toFixed(3);
const i16 = new Int16Array(total); for (let i = 0; i < total; i++) i16[i] = Math.max(-32768, Math.min(32767, Math.round(pcm[i] * norm * 32767)));
const enc = new lamejs.Mp3Encoder(1, SR, 64), chunks = [];
for (let i = 0; i < total; i += 1152) { const b = enc.encodeBuffer(i16.subarray(i, i + 1152)); if (b.length) chunks.push(Buffer.from(b)); }
chunks.push(Buffer.from(enc.flush()));
fs.writeFileSync(D + 'sfx.mp3', Buffer.concat(chunks)); fs.writeFileSync(D + 'sfx.json', JSON.stringify(man));
console.log('sfx.mp3', (fs.statSync(D + 'sfx.mp3').size / 1024).toFixed(0), 'KB,', (total / SR).toFixed(1), 's;  sfx.json', fs.statSync(D + 'sfx.json').size, 'bytes');
