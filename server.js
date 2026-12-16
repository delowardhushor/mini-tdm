'use strict';
/* Mini TDM — multiplayer server.
   Serves the game over HTTP and runs the matches over WebSocket (same port).
   Many rooms (lobbies) run side by side; each room is an independent game with its own leader, loadout, bots and match clock.
   Humans report their own movement; the server owns health, hits, kills, bots and the match clock. */
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os'), zlib = require('zlib');
const { WebSocketServer } = require('ws');
const S = require('./shared.js');
const { clamp, angDiff, hasLOS, resolve, groundAt, findPath, worldShot, rayWorld, grenadeStep, POIS, POSE_H, eyeH, midH, MAP_IDS, MAP_INFO } = S;

const PORT = parseInt(process.env.PORT, 10) || 3000;
const SPAWN_PROT = 5;                                           // seconds nobody can hurt you after (re)spawning
const REJOIN_GRACE = 90;                                         // seconds your seat (team, kills, deaths) is kept after a reload / dropped connection
const TEAM_SIZE = 4, MAX_HUMANS = 8, TARGET = 30, MATCH_TIME = 300, INTERMISSION = 12;
const MAX_ROOMS = parseInt(process.env.MAX_ROOMS, 10) || 6;      // each room runs its own 30 Hz simulation + bots, so cap them for small servers
const NADE_COUNT = 2, NADE_FUSE = 2.4 /* bots */, NADE_RADIUS = 7.5, NADE_DMG = 130;
const { LEAN_EYE, LEAN_HIT, WEAPONS, WIDX, NADE_SPEED, NADE_TOTAL } = S;
const WBY = {}; for (const w of WEAPONS) WBY[w.id] = w;                      // lean offset of the shooter's eye / of the body hit zone (metres)
const TICK = 1 / 30, REWIND_MAX = 0.4;
const rand = (a, b) => a + Math.random() * (b - a);
const rnd2 = v => Math.round(v * 100) / 100;

/* ================= HTTP (static) ================= */
const FILES = { '/': 'index.html', '/index.html': 'index.html', '/shared.js': 'shared.js', '/client.js': 'client.js', '/visuals.js': 'visuals.js', '/fx.js': 'fx.js', '/post.js': 'post.js', '/audio.js': 'audio.js', '/voice.js': 'voice.js', '/binds.js': 'binds.js' };
for (const f of ['three.min.js', 'GLTFLoader.js', 'SkeletonUtils.js', 'Soldier.glb', 'anims.json']) FILES['/vendor/' + f] = 'vendor/' + f;
for (const f of ['sfx.mp3', 'sfx.json']) FILES['/vendor/sound/' + f] = 'vendor/sound/' + f;                // all recorded sounds in one small file (tools/build-sfx.mjs)
try { for (const f of fs.readdirSync(path.join(__dirname, 'vendor', 'post'))) if (f.endsWith('.js')) FILES['/vendor/post/' + f] = 'vendor/post/' + f; } catch (e) {}   // post-processing scripts (three examples)
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.glb': 'model/gltf-binary', '.json': 'application/json; charset=utf-8', '.mp3': 'audio/mpeg' };
/* static files are read once (and gzip-compressed once if they are text: scripts, JSON, html shrink to ~25%), then re-read only when the file changes on disk */
const fileCache = new Map(), GZ_TYPES = new Set(['.html', '.js', '.json', '.glb']);
function fileEntry(f) {
  try {
    const full = path.join(__dirname, f), st = fs.statSync(full); let e = fileCache.get(f);
    if (!e || e.mtime !== st.mtimeMs || e.size !== st.size) {
      const raw = fs.readFileSync(full), gz = GZ_TYPES.has(path.extname(f)) && raw.length > 1024 ? zlib.gzipSync(raw, { level: 9 }) : null;
      e = { mtime: st.mtimeMs, size: st.size, raw, gz, etag: `"${st.size.toString(36)}-${Math.round(st.mtimeMs).toString(36)}"` }; fileCache.set(f, e);
    }
    return e;
  } catch (err) { return null; }
}
const handler = (req, res) => {
  const url = req.url.split('?')[0];
  if (url === '/status') {
    const all = [...rooms.values()].flatMap(r => r.ents.filter(e => !e.bot));
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ humans: all.length, rooms: rooms.size, maxRooms: MAX_ROOMS, names: all.map(h => h.name), https: TLS ? HTTPS_PORT : 0 }));
  }
  const f = FILES[url];
  if (!f) { res.writeHead(404); return res.end('Not found'); }
  const ent = fileEntry(f);
  if (!ent) { res.writeHead(500); return res.end('Error'); }
  const hdr = { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'ETag': ent.etag, 'Vary': 'Accept-Encoding' };   // no-cache = "ask before reusing": costs a tiny 304 instead of the whole file
  if (req.headers['if-none-match'] === ent.etag) { res.writeHead(304, hdr); return res.end(); }
  const gz = ent.gz && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
  if (gz) hdr['Content-Encoding'] = 'gzip';
  const body = gz ? ent.gz : ent.raw; hdr['Content-Length'] = body.length;
  res.writeHead(200, hdr); res.end(body);
};
/* The microphone (voice chat) only works on a "secure" page: http://localhost is fine, but friends on the LAN need https. So next to the plain
   http server we also run an https one with a self-signed certificate (made with the openssl that ships with macOS/Linux, stored in certs/,
   re-made when this computer's LAN addresses change). Browsers show a warning once: Advanced -> Proceed. NO_HTTPS=1 turns it off. */
const HTTPS_PORT = parseInt(process.env.HTTPS_PORT, 10) || PORT + 443;
const lanIps = () => Object.values(os.networkInterfaces()).flatMap(l => l || []).filter(i => i.family === 'IPv4' && !i.internal).map(i => i.address).sort();
function loadTls() {
  if (process.env.NO_HTTPS) return null;
  try {
    const dir = path.join(__dirname, 'certs'), kp = path.join(dir, 'key.pem'), cp = path.join(dir, 'cert.pem'), ipf = path.join(dir, 'ips.txt'), ips = lanIps().join(',');
    if (!(fs.existsSync(kp) && fs.existsSync(cp) && fs.existsSync(ipf) && fs.readFileSync(ipf, 'utf8') === ips)) {
      fs.mkdirSync(dir, { recursive: true });
      const cfg = path.join(dir, 'openssl.cnf');
      fs.writeFileSync(cfg, `[req]\ndistinguished_name=dn\nx509_extensions=v3\nprompt=no\n[dn]\nCN=Mini TDM\n[v3]\nsubjectAltName=${['DNS:localhost', 'IP:127.0.0.1', ...lanIps().map(i => 'IP:' + i)].join(',')}\n`);
      require('child_process').execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', kp, '-out', cp, '-days', '825', '-config', cfg], { stdio: 'ignore' });
      fs.writeFileSync(ipf, ips);
    }
    return { key: fs.readFileSync(kp), cert: fs.readFileSync(cp) };
  } catch (e) { console.log('  (https is off: ' + e.message + ')'); return null; }
}
const TLS = loadTls();
const server = http.createServer(handler);
const httpsServer = TLS ? require('https').createServer(TLS, handler) : null;
const wss = new WebSocketServer({ noServer: true, maxPayload: 16384 });      // 16 KB: voice-chat signalling (SDP) is a few KB
for (const sv of [server, httpsServer]) if (sv) sv.on('upgrade', (req, sock, head) => wss.handleUpgrade(req, sock, head, ws => wss.emit('connection', ws, req)));

/* ================= STATE ================= */
/* The game logic below works on the "current room". enter(room) loads that room's state into these module variables and save() stores
   it back, so every function (bots, combat, grenades...) stays room-agnostic. All entry points run inside inRoom(room, fn). */
const rooms = new Map(); let nextRoomId = 1, R = null;
let ents = [], T = 0, state = 'lobby', matchLeft = MATCH_TIME, endT = 0, score = [0, 0], grenades = [], loadout = [];
let nextId = 1, joinCounter = 0, nextGid = 1;
function mkRoom(name) {
  return { id: nextRoomId++, name, ents: [], T: 0, state: 'lobby', matchLeft: MATCH_TIME, endT: 0, score: [0, 0], grenades: [], loadout: WEAPONS.map(w => w.id), leaderId: -1, bots: true, marks: true, map: MAP_IDS[0], res: new Map(), matchNo: 0 };   // loadout = weapons the leader enabled; map = which map the match is played on
}
function enter(room) { R = room; S.setMap(room.map); ents = room.ents; T = room.T; state = room.state; matchLeft = room.matchLeft; endT = room.endT; score = room.score; grenades = room.grenades; loadout = room.loadout; }
function save() { if (!R) return; R.T = T; R.state = state; R.matchLeft = matchLeft; R.endT = endT; R.loadout = loadout; }
function inRoom(room, fn) { if (R && R !== room) save(); const prev = R; enter(room); try { return fn(); } finally { save(); if (prev && prev !== room) enter(prev); } }
const humans = () => ents.filter(e => !e.bot);                    // everybody in the room (in the match or sitting in the lobby)
const players = () => ents.filter(e => !e.bot && !e.away);        // humans that are actually in the match
const BOT_NAMES = [['Alpha', 'Bravo', 'Charlie', 'Delta'], ['Raider', 'Viper', 'Ghost', 'Hunter']];

function mkEnt(name, team, bot) {
  return { id: nextId++, join: joinCounter++, name, team, bot, x: 0, y: 0, z: 0, vx: 0, vz: 0, yaw: 0, pitch: 0, h: 1.8, r: 0.4, hp: 100, alive: false, kills: 0, deaths: 0,
    crouch: false, prone: false, speed: 0, lean: 0, nades: 0, lastNade: -99, cook: null, ep: 0, respawnT: 0, lastDamageT: -99, protT: 0, lastFire: -99, weapon: 'rifle', wpnReady: 0, hist: [], ws: null };
}
function send(e, obj) { if (e.ws && e.ws.readyState === 1) e.ws.send(JSON.stringify(obj)); }
function bcast(obj) { const s = JSON.stringify(obj); for (const e of ents) if (!e.away && e.ws && e.ws.readyState === 1) e.ws.send(s); }          // game events: only players in the match
function bcastRoom(obj) { const s = JSON.stringify(obj); for (const e of ents) if (e.ws && e.ws.readyState === 1) e.ws.send(s); }                 // lobby events: everybody in the room
const leader = () => humans().find(h => h.id === R.leaderId);
function ensureLeader() { if (!leader()) { const hs = humans().sort((a, b) => a.join - b.join); R.leaderId = hs.length ? hs[0].id : -1; } }     // the oldest member takes over when the leader leaves
const lobbyMsg = (back) => { const hs = humans().sort((a, b) => a.join - b.join); return { type: 'lobby', room: R.id, rname: R.name, st: state, tl: Math.max(0, rnd2(matchLeft)), players: hs.map(h => ({ id: h.id, name: h.name, team: h.team, ig: !h.away && state !== 'lobby' ? 1 : 0, vc: h.voice ? 1 : 0 })), leader: R.leaderId, max: MAX_HUMANS, back: !!back, weapons: loadout, bots: R.bots, marks: R.marks !== false, map: R.map }; };
const rosterMsg = () => ({ type: 'roster', list: ents.filter(e => !e.away).map(e => ({ id: e.id, name: e.name, team: e.team, bot: e.bot })) });
/* live room list for everybody who is on the room-list screen */
function roomsMsg() {
  save();                                                      // the current room's clock/state live in module variables until saved
  return { type: 'rooms', cap: MAX_ROOMS, list: [...rooms.values()].filter(r => r.ents.some(e => !e.bot)).map(r => { const hs = r.ents.filter(e => !e.bot), ld = hs.find(h => h.id === r.leaderId);
    return { id: r.id, name: r.name, map: r.map, n: hs.length, max: MAX_HUMANS, st: r.state, tl: Math.max(0, Math.round(r.matchLeft)), leader: ld ? ld.name : '' }; }) };
}
function broadcastRooms() { const s = JSON.stringify(roomsMsg()); for (const ws of wss.clients) if (ws.conn && ws.conn.name && !ws.conn.room && ws.readyState === 1) ws.send(s); }

function spawnPoint(team) {
  const z = team === 0 ? S.spawnZ : -S.spawnZ; let best = { x: 0, z }, bs = -1;
  for (let i = 0; i < 12; i++) {
    const x = rand(-22, 22), zz = z + rand(-3, 3); let md = 1e9;
    for (const e of ents) { if (!e.alive || e.team === team) continue; md = Math.min(md, Math.hypot(e.x - x, e.z - zz)); }
    if (md > bs) { bs = md; best = { x, z: zz }; }
  }
  return best;
}
function respawn(e, at) {
  const sp = at || spawnPoint(e.team);
  e.x = sp.x; e.z = sp.z; e.y = 0; e.y = groundAt(e); e.vx = e.vz = 0; e.hp = 100; e.alive = true; e.crouch = false; e.prone = false; e.h = 1.8;
  e.yaw = e.team === 0 ? 0 : Math.PI; e.pitch = 0; e.lastDamageT = -99; e.ep++; e.protT = T + SPAWN_PROT; e.hist.length = 0; e.nades = NADE_COUNT; e.lean = 0; e.cook = null;
  if (e.bot) { e.weapon = loadout[(Math.random() * loadout.length) | 0]; Object.assign(e, { target: null, visible: false, path: [], burstLeft: 0, idleT: rand(0.2, 1.5), reactT: 0, stuckT: 0 }); }
  else { if (!loadout.includes(e.weapon)) e.weapon = loadout[0]; send(e, { type: 'spawn', x: rnd2(e.x), y: rnd2(e.y), z: rnd2(e.z), yaw: e.yaw, ep: e.ep, n: e.nades, w: e.weapon, prot: SPAWN_PROT }); }   // you respawn with the weapon you died with
}

/* ================= BOTS ================= */
function addBot(team) {
  const used = new Set(ents.map(e => e.name));
  const name = BOT_NAMES[team].find(n => !used.has(n)) || ('Bot' + nextId);
  const b = mkEnt(name, team, true);
  Object.assign(b, { target: null, visible: false, reactT: 0, scanT: rand(0, 0.2), lastKnown: { x: 0, z: 0 }, lastSeen: -99, path: [], pathT: 0, idleT: 0,
    strafe: 1, strafeT: 0, burstLeft: 0, pauseT: 0, fireCD: 0, nadeCD: rand(8, 20), stuckT: 0, sx: 0, sz: 0, sT: 0, diff: rand(0.85, 1.15) });
  ents.push(b); respawn(b); return b;
}
function balanceBots() {
  if (state === 'lobby') return;
  for (const team of [0, 1]) {
    const hum = ents.filter(e => !e.bot && !e.away && e.team === team).length, want = R.bots === false ? 0 : Math.max(0, TEAM_SIZE - hum);
    let bots = ents.filter(e => e.bot && e.team === team);
    while (bots.length > want) {
      bots.sort((a, b) => (a.alive ? 1 : 0) - (b.alive ? 1 : 0));
      const b = bots.shift(); ents.splice(ents.indexOf(b), 1);
    }
    while (bots.length < want) bots.push(addBot(team));
  }
}
function botMuzzle(b) { const s = -Math.sin(b.yaw), c = -Math.cos(b.yaw); return [b.x + s * 0.95 + Math.cos(b.yaw) * 0.05, b.y + 1.2, b.z + c * 0.95 - Math.sin(b.yaw) * 0.05]; }
/* bots use the same weapons as the match loadout. [near, far, maxFire]: back off under `near`, walk closer beyond `far`, shoot up to `maxFire` metres.
   BOT_HIT: [base, per-metre loss, min, max] hit chance. Bot damage is scaled down so they stay beatable. */
const BOT_RANGE = { rifle: [10, 30, 62], ak47: [10, 30, 60], uzi: [5, 20, 38], shotgun: [2.5, 11, 22], sniper: [30, 60, 80], knife: [0, 1.3, 2.5], pan: [0, 1.3, 2.7] };
const BOT_HIT = { rifle: [0.62, 0.0085, 0.1, 0.6], ak47: [0.58, 0.0085, 0.1, 0.55], uzi: [0.5, 0.01, 0.08, 0.5], shotgun: [0.85, 0.05, 0.04, 0.8], sniper: [0.85, 0.003, 0.45, 0.85] };
function botShoot(b, t, d) {
  const W = WBY[b.weapon] || WBY.rifle, wi = WIDX[W.id] | 0;
  if (W.melee) {                                            // knife / pan: swing at anything within reach
    const hit = d <= W.range + 0.3 && hasLOS(b.x, b.y + 1.4, b.z, t.x, t.y + (t.prone ? 0.3 : t.crouch ? 0.6 : 1.0), t.z) && Math.random() < 0.8;
    bcast({ type: 'swing', id: b.id, w: wi, h: hit ? 1 : 0 });
    if (hit) hurt(t, b, W.dmg * 0.5, false);
    return;
  }
  const [mx, my, mz] = botMuzzle(b);
  const tx = t.x, ty = t.y + midH(t), tz = t.z;
  const moving = Math.hypot(t.vx, t.vz) > 1.5, H = BOT_HIT[W.id] || BOT_HIT.rifle;
  let p = clamp(H[0] - d * H[1], H[2], H[3]) * b.diff; if (moving) p *= 0.72; if (t.crouch) p *= 0.85; if (t.prone) p *= 0.8;
  const los = hasLOS(mx, my, mz, tx, ty, tz), n = W.pellets || 1, dmgMul = W.id === 'sniper' ? 0.5 : 0.33;
  let total = 0, anyHead = false;
  for (let i = 0; i < n; i++) {
    const hit = los && Math.random() < p;
    let ex = tx, ey = ty, ez = tz, kind = 1;
    if (!hit) {
      const m = (0.35 + d * 0.025) * (n > 1 ? 2.2 : 1); ex += rand(-m, m); ey += rand(-m * 0.6, m * 0.6); ez += rand(-m, m);
      let dx = ex - mx, dy = ey - my, dz = ez - mz; const len = Math.hypot(dx, dy, dz) || 1; dx /= len; dy /= len; dz /= len;
      const tw = rayWorld({ x: mx, y: my, z: mz }, { x: dx, y: dy, z: dz }, len + 15);
      ex = mx + dx * tw; ey = my + dy * tw; ez = mz + dz * tw; kind = tw < len + 14 ? 0 : 2;
    }
    bcast({ type: 'shot', id: b.id, w: wi, n: i, a: [rnd2(mx), rnd2(my), rnd2(mz)], b: [rnd2(ex), rnd2(ey), rnd2(ez)], k: kind });
    if (hit) {
      const head = Math.random() < 0.07; let mul = 1; if (W.falloff) mul = clamp(1 - (d - W.falloff[0]) / (W.falloff[1] - W.falloff[0]), W.falloff[2], 1);
      total += W.dmg * dmgMul * (head ? W.head : 1) * mul; anyHead = anyHead || head;
    }
  }
  if (total > 0) hurt(t, b, total, anyHead);
}
function pickWaypoint(b) {
  const r = Math.random(); let wx, wz;
  if (r < 0.55) { const p = POIS[(Math.random() * POIS.length) | 0]; wx = p[0] + rand(-4, 4); wz = p[1] + rand(-4, 4); }
  else if (r < 0.85) { wx = rand(-0.83, 0.83) * S.HALF; wz = (b.team === 0 ? -1 : 1) * rand(0.13, 0.77) * S.HALF; }
  else { wx = rand(-0.92, 0.92) * S.HALF; wz = rand(-0.92, 0.92) * S.HALF; }
  b.path = findPath(b.x, b.z, wx, wz);
}
function followPath(b, speed) {
  while (b.path.length) { const n = b.path[0]; if (Math.hypot(n.x - b.x, n.z - b.z) < 0.7) b.path.shift(); else break; }
  if (!b.path.length) return null;
  const n = b.path[0], dx = n.x - b.x, dz = n.z - b.z, d = Math.hypot(dx, dz) || 1;
  return [dx / d * speed, dz / d * speed];
}
function updateBot(b, dt) {
  b.scanT -= dt;
  if (b.scanT <= 0) {
    b.scanT = 0.16 + Math.random() * 0.08;
    let best = null, bd = 1e9;
    for (const e of ents) {
      if (!e.alive || e.team === b.team) continue;
      const d = Math.hypot(e.x - b.x, e.z - b.z); if (d > 78 || d >= bd) continue;
      if (hasLOS(b.x, b.y + 1.6, b.z, e.x, e.y + (e.prone ? 0.4 : e.crouch ? 0.9 : 1.3), e.z)) { best = e; bd = d; }
    }
    if (best) { if (b.target !== best || !b.visible) { if (b.target !== best || T - b.lastSeen > 1) b.reactT = rand(0.35, 0.75) / b.diff; } b.target = best; b.visible = true; b.lastKnown.x = best.x; b.lastKnown.z = best.z; b.lastSeen = T; }
    else { b.visible = false; if (b.target && (!b.target.alive || T - b.lastSeen > 6)) b.target = null; }
  }
  if (b.target && !b.target.alive) { b.target = null; b.visible = false; }
  b.reactT -= dt; b.fireCD -= dt; b.strafeT -= dt; b.pathT -= dt;
  let mvx = 0, mvz = 0, wantYaw = null;
  if (b.target && b.visible) {
    const t = b.target, dx = t.x - b.x, dz = t.z - b.z, d = Math.hypot(dx, dz);
    wantYaw = Math.atan2(-dx, -dz);
    b.nadeCD -= dt;
    if (b.nadeCD <= 0 && b.reactT <= 0 && d > 12 && d < 28 && state === 'playing' && Math.abs(angDiff(b.yaw, wantYaw)) < 0.4) { botNade(b, t, d); b.nadeCD = rand(18, 35); }
    const fx = -Math.sin(b.yaw), fz = -Math.cos(b.yaw), rx = Math.cos(b.yaw), rz = -Math.sin(b.yaw);
    if (b.strafeT <= 0) { b.strafe = Math.random() < 0.5 ? -1 : 1; b.strafeT = rand(0.7, 2); }
    const W = WBY[b.weapon] || WBY.rifle, [near, far, maxFire] = BOT_RANGE[W.id] || BOT_RANGE.rifle, spd = W.melee ? 5.2 * W.speed : 4.4;
    if (d > far) {                                           // too far for this weapon: close the distance
      if (d > 7) {
        if (b.pathT <= 0 || !b.path.length) { b.path = findPath(b.x, b.z, t.x, t.z); b.pathT = W.melee ? 0.6 : 1.2; }
        const v = followPath(b, spd); if (v) { mvx = v[0]; mvz = v[1]; }
      } else { mvx = dx / d * spd; mvz = dz / d * spd; }
    } else if (d < near) { mvx = -fx * 3 + rx * b.strafe * 1.5; mvz = -fz * 3 + rz * b.strafe * 1.5; }
    else if (W.melee) { mvx = dx / (d || 1) * 1.4; mvz = dz / (d || 1) * 1.4; }      // in reach: stay on the target while swinging
    else { const sm = W.id === 'sniper' ? 0.8 : 2.7; mvx = rx * b.strafe * sm + fx * 0.4; mvz = rz * b.strafe * sm + fz * 0.4; }
    if (b.reactT <= 0 && Math.abs(angDiff(b.yaw, wantYaw)) < (W.melee ? 0.5 : 0.2) && d < maxFire && state === 'playing') {
      if (b.burstLeft <= 0) { b.pauseT -= dt; if (b.pauseT <= 0) b.burstLeft = W.melee ? 2 + ((Math.random() * 2) | 0) : W.auto ? (W.id === 'uzi' ? 5 : 3) + ((Math.random() * 4) | 0) : 1; }
      else if (b.fireCD <= 0) { botShoot(b, t, d); b.fireCD = W.rate * (W.auto ? 1.25 : 1); b.burstLeft--; if (b.burstLeft <= 0) b.pauseT = W.auto ? rand(0.35, 0.9) : rand(0.15, 0.5); }
    }
  } else {
    if (b.target && T - b.lastSeen < 6 && !b.path.length && b.pathT <= 0) { b.path = findPath(b.x, b.z, b.lastKnown.x, b.lastKnown.z); b.pathT = 1.5; }
    if (!b.path.length) {
      b.idleT -= dt;
      if (b.idleT <= 0) { pickWaypoint(b); b.idleT = rand(0.3, 1.8); if (!b.path.length) b.idleT = 0.2; }
    }
    const v = followPath(b, 5.1);
    if (v) { mvx = v[0]; mvz = v[1]; wantYaw = Math.atan2(-mvx, -mvz); }
  }
  if (wantYaw !== null) b.yaw += clamp(angDiff(b.yaw, wantYaw), -7 * dt, 7 * dt);
  b.pitch = b.target && b.visible ? clamp(Math.atan2(b.target.y + midH(b.target) - (b.y + 1.2), Math.hypot(b.target.x - b.x, b.target.z - b.z) || 1), -0.6, 0.6) : 0;   // for the gun pose only
  b.vx += (mvx - b.vx) * Math.min(1, dt * 9); b.vz += (mvz - b.vz) * Math.min(1, dt * 9);
  b.x += b.vx * dt; b.z += b.vz * dt; resolve(b); b.y = groundAt(b);
  b.speed = Math.hypot(b.vx, b.vz);
  b.sT += dt;
  if (b.sT > 0.6) {
    const mv = Math.hypot(b.x - b.sx, b.z - b.sz);
    if ((mvx || mvz) && mv < 0.25) { b.stuckT += b.sT; if (b.stuckT > 1.2) { b.path = []; b.pathT = 0; b.idleT = 0; b.strafe = -b.strafe; b.stuckT = 0; } } else b.stuckT = 0;
    b.sx = b.x; b.sz = b.z; b.sT = 0;
  }
}

/* ================= COMBAT ================= */
function hurt(v, att, dmg, head, gren) {
  if (state !== 'playing' || !v.alive) return;
  if (T < v.protT) {                                               // just spawned: untouchable
    if (!att.bot && att !== v && T - (att.shieldMsgT || -9) > 0.4) { att.shieldMsgT = T; send(att, { type: 'shield' }); }
    return;
  }
  v.hp -= dmg; v.lastDamageT = T;
  const killed = v.hp <= 0;
  if (!v.bot) send(v, { type: 'dmg', ax: rnd2(att.x), az: rnd2(att.z) });
  else if (att.alive && (!v.target || !v.visible)) { v.target = att; v.lastKnown.x = att.x; v.lastKnown.z = att.z; v.lastSeen = T; v.reactT = Math.min(v.reactT, 0.3); }
  if (!att.bot && v !== att) send(att, { type: 'hit', h: head ? 1 : 0, k: killed ? 1 : 0 });
  if (killed) die(v, att, head, gren);
}
function die(v, att, head, gren) {
  if (v.cook !== null) dropCooking(v);
  v.alive = false; v.lean = 0; v.hp = 0; v.deaths++; v.respawnT = v.bot ? 3.5 : 4; v.vx = v.vz = 0;
  if (v !== att) { att.kills++; score[att.team]++; }              // blowing yourself up gives no point
  bcast({ type: 'kill', a: att.id, v: v.id, h: head ? 1 : 0, g: gren ? 1 : 0 });
  if (score[0] >= TARGET || score[1] >= TARGET) endMatch();
}
function histAt(e, rt) {
  const h = e.hist; if (!h.length) return e;
  if (rt >= h[h.length - 1].t) return h[h.length - 1];
  if (rt <= h[0].t) return h[0];
  for (let i = h.length - 1; i > 0; i--) {
    if (h[i - 1].t <= rt) { const a = h[i - 1], b = h[i], f = (rt - a.t) / ((b.t - a.t) || 1); return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, z: a.z + (b.z - a.z) * f }; }
  }
  return h[0];
}
function onFire(e, m) {
  if (state !== 'playing' || !e.alive) return;
  const W = WBY[e.weapon] || WBY.rifle;
  if (T - e.lastFire < W.rate * 0.75 || T < e.wpnReady) return;   // per-weapon fire rate (a little slack for network jitter) and weapon-switch delay
  if (!Array.isArray(m.d) || m.d.length !== 3 || !m.d.every(Number.isFinite)) return;
  e.lastFire = T;
  let [dx, dy, dz] = m.d; const l = Math.hypot(dx, dy, dz); if (l < 0.5) return; dx /= l; dy /= l; dz /= l;
  const eye = eyeH(e), o = { x: e.x, y: e.y + eye, z: e.z };
  if (e.lean) { const lx = e.x + Math.cos(e.yaw) * e.lean * LEAN_EYE, lz = e.z - Math.sin(e.yaw) * e.lean * LEAN_EYE; if (hasLOS(e.x, o.y, e.z, lx, o.y, lz)) { o.x = lx; o.z = lz; } }   // shots come from the leaned eye
  const rt = clamp(Number.isFinite(m.rt) ? m.rt : T, T - REWIND_MAX, T);
  const maxT = W.melee ? W.range : 300, pellets = W.melee ? 1 : (W.pellets || 1), wi = WIDX[W.id] | 0, hits = new Map();
  // lag compensation: rewind other entities to where this shooter saw them
  const saved = [];
  for (const o2 of ents) { if (o2 === e || !o2.alive) continue; const p = histAt(o2, rt); saved.push([o2, o2.x, o2.y, o2.z]); o2.x = p.x; o2.y = p.y; o2.z = p.z; }
  // two unit vectors perpendicular to the aim direction, for shotgun cone spread
  let ax = -dz, az = dx; const al = Math.hypot(ax, az) || 1; ax /= al; az /= al;                  // horizontal perpendicular
  const bx = dy * az, by = dz * ax - dx * az, bz = -dy * ax;                                     // aim x a
  for (let i = 0; i < pellets; i++) {
    let px = dx, py = dy, pz = dz;
    if (pellets > 1) {
      const a = Math.random() * Math.PI * 2, rr = Math.sqrt(Math.random()) * W.cone, c = Math.cos(a) * rr, s2 = Math.sin(a) * rr;
      px += ax * c + bx * s2; py += by * s2; pz += az * c + bz * s2;
      const pl = Math.hypot(px, py, pz); px /= pl; py /= pl; pz /= pl;
    }
    const r = worldShot(ents, e, o, { x: px, y: py, z: pz }, maxT);
    if (!W.melee) {
      const ex = o.x + px * r.t, ey = o.y + py * r.t, ez = o.z + pz * r.t;
      bcast({ type: 'shot', id: e.id, w: wi, n: i, a: [rnd2(o.x + px * 0.9), rnd2(o.y - 0.22 + py * 0.9), rnd2(o.z + pz * 0.9)], b: [rnd2(ex), rnd2(ey), rnd2(ez)], k: r.ent ? 1 : (r.t < maxT - 1 ? 0 : 2) });
    }
    if (r.ent) {
      let mul = 1; if (W.falloff) mul = clamp(1 - (r.t - W.falloff[0]) / (W.falloff[1] - W.falloff[0]), W.falloff[2], 1);
      const head = !W.melee && r.head, h = hits.get(r.ent) || { dmg: 0, head: false };
      h.dmg += W.dmg * (head ? W.head : 1) * mul; h.head = h.head || head; hits.set(r.ent, h);
    }
  }
  for (const [o2, x, y, z] of saved) { o2.x = x; o2.y = y; o2.z = z; }
  if (W.melee) bcast({ type: 'swing', id: e.id, w: wi, h: hits.size ? 1 : 0 });
  for (const [v, h] of hits) hurt(v, e, h.dmg, h.head);
}

/* ================= GRENADES ================= */
function throwNade(e, dir, speed, fuse = NADE_FUSE) {
  const eye = eyeH(e), ox = e.x, oy = e.y + eye, oz = e.z;
  let sx = ox + dir.x * 0.55, sy = oy - 0.1 + dir.y * 0.55, sz = oz + dir.z * 0.55;
  if (!hasLOS(ox, oy, oz, sx, sy, sz)) { sx = ox; sy = oy; sz = oz; }       // thrown from right at a wall: start from the eye
  grenades.push({ id: nextGid++, owner: e, x: sx, y: sy, z: sz, vx: dir.x * speed + e.vx * 0.5, vy: dir.y * speed + 2.5, vz: dir.z * speed + e.vz * 0.5, fuse });
}
/* PUBG-style grenade: G pulls the pin (the 5 s fuse starts), a second G puts it back, a throw uses up whatever fuse is left.
   Not thrown within NADE_TOTAL seconds -> it goes off in your hand. */
function onNadeStart(e) {
  if (state !== 'playing' || !e.alive || e.nades <= 0 || e.cook !== null || T - e.lastNade < 0.8) return;
  e.cook = T;
}
function onNadeCancel(e) { if (e.cook !== null) { e.cook = null; e.lastNade = T - 0.4; } }
function onNade(e, m) {
  if (state !== 'playing' || !e.alive || e.nades <= 0 || e.cook === null) return;
  if (!Array.isArray(m.d) || m.d.length !== 3 || !m.d.every(Number.isFinite)) return;
  let [dx, dy, dz] = m.d; const l = Math.hypot(dx, dy, dz); if (l < 0.5) return;
  const left = Math.max(0.05, NADE_TOTAL - (T - e.cook));          // the server keeps the clock, the client only says "throw"
  e.cook = null; e.nades--; e.lastNade = T;
  throwNade(e, { x: dx / l, y: dy / l, z: dz / l }, NADE_SPEED, left);
  send(e, { type: 'nades', n: e.nades });
}
function dropCooking(e) {                                          // pin was pulled and the grenade was never thrown: it drops at your feet and keeps counting
  const left = Math.max(0.05, NADE_TOTAL - (T - e.cook)); e.cook = null; e.nades = Math.max(0, e.nades - 1);
  grenades.push({ id: nextGid++, owner: e, x: e.x, y: e.y + 0.9, z: e.z, vx: 0, vy: 0, vz: 0, fuse: left });
  send(e, { type: 'nades', n: e.nades });
}
function explode(g) {
  const o = g.owner;
  bcast({ type: 'boom', x: rnd2(g.x), y: rnd2(g.y), z: rnd2(g.z) });
  for (const v of ents.slice()) {
    if (!v.alive || (v.team === o.team && v !== o)) continue;       // no team damage, but you can hurt yourself
    const cy = v.y + (v.prone ? 0.3 : v.crouch ? 0.6 : 0.95), d = Math.hypot(v.x - g.x, cy - g.y, v.z - g.z);
    if (d > NADE_RADIUS) continue;
    if (d > 0.9 && !hasLOS(g.x, g.y + 0.15, g.z, v.x, cy, v.z) && !hasLOS(g.x, g.y + 0.15, g.z, v.x, v.y + 0.25, v.z)) continue;   // walls shield you
    let dmg = NADE_DMG * (1 - d / NADE_RADIUS); if (v === o) dmg *= 0.5;
    if (dmg >= 6) hurt(v, o, dmg, false, true);
  }
}
function updateGrenades(dt) {
  for (let i = grenades.length - 1; i >= 0; i--) {
    const g = grenades[i]; grenadeStep(g, dt); g.fuse -= dt;
    if (g.fuse <= 0) { grenades.splice(i, 1); explode(g); }
  }
}
function botNade(b, t, d) {
  const dx = t.x - b.x, dz = t.z - b.z, l = Math.hypot(dx, dz) || 1, sp = Math.min(25, Math.sqrt(GRAV_BOT * d) * rand(0.92, 1.06)), a = 0.7;   // ~40° lob
  const hx = dx / l + rand(-0.04, 0.04), hz = dz / l + rand(-0.04, 0.04), hl = Math.hypot(hx, hz);
  throwNade(b, { x: hx / hl * Math.cos(a), y: Math.sin(a), z: hz / hl * Math.cos(a) }, sp);
}
const GRAV_BOT = 18;

/* ================= MATCH ================= */
function startMatch() {
  grenades.length = 0; state = 'playing'; matchLeft = MATCH_TIME; score[0] = score[1] = 0; R.matchNo++; R.res.clear();
  balanceBots();
  for (const e of ents) { e.kills = e.deaths = 0; e.alive = false; e.away = false; if (!e.bot) e.weapon = loadout[0]; }
  // squad formation: each team starts side by side at its base
  for (const team of [0, 1]) {
    const mem = ents.filter(e => e.team === team).sort((a, b) => (a.bot ? 1 : 0) - (b.bot ? 1 : 0) || a.join - b.join);
    mem.forEach((e, i) => respawn(e, { x: (i - (mem.length - 1) / 2) * 3.5, z: (team === 0 ? S.spawnZ : -S.spawnZ) + rand(-0.4, 0.4) }));
  }
  bcast({ type: 'start', lo: loadout }); bcast(rosterMsg()); broadcastRooms();
}
function toLobby() {
  for (const e of ents) e.cook = null;
  grenades.length = 0; state = 'lobby'; score[0] = score[1] = 0;
  for (let i = ents.length - 1; i >= 0; i--) if (ents[i].bot) ents.splice(i, 1);
  for (const e of ents) { e.alive = false; e.away = false; e.hist.length = 0; }
  bcastRoom(lobbyMsg(true)); broadcastRooms();
}
function endMatch() {
  if (state !== 'playing') return;
  state = 'ended'; endT = INTERMISSION; grenades.length = 0; for (const e of ents) e.cook = null;
  bcast({ type: 'end', sc: score.slice(), next: INTERMISSION }); broadcastRooms();
}

function tick(dt) {
  if (state === 'lobby') return;
  if (!players().length) { if (!humans().length && R.res.size) return; toLobby(); return; }     // nobody left but someone may be reconnecting: freeze the match for a while
  // (otherwise: everybody left the match, so it ends; the room and anyone in its lobby stay)
  T += dt;
  if (state === 'playing') {
    matchLeft -= dt;
    for (const e of ents) {
      if (e.away) continue;
      if (!e.alive) { e.respawnT -= dt; if (e.respawnT <= 0) respawn(e); continue; }
      if (e.cook !== null && T - e.cook >= NADE_TOTAL) { dropCooking(e); grenades[grenades.length - 1].fuse = 0.02; }   // held too long: it explodes in your hand
      if (e.bot) updateBot(e, dt);
      else if (T - e.lastDamageT > 6 && e.hp < 100) e.hp = Math.min(100, e.hp + 10 * dt);
    }
    updateGrenades(dt);
    if (matchLeft <= 0) endMatch();
  } else {
    endT -= dt; if (endT <= 0) toLobby();
  }
  for (const e of ents) { const lo = e.lean * LEAN_HIT; e.hist.push({ t: T, x: e.x + Math.cos(e.yaw) * lo, y: e.y, z: e.z - Math.sin(e.yaw) * lo }); if (e.hist.length > 40) e.hist.shift(); }
  const live = ents.filter(e => !e.away);                      // players sitting in the lobby are not part of the world
  const snap = JSON.stringify({ type: 's', t: rnd2(T), tl: Math.max(0, rnd2(matchLeft)), sc: score, e: live.map(e =>
    [e.id, rnd2(e.x), rnd2(e.y), rnd2(e.z), rnd2(e.yaw), Math.round(e.hp), e.alive ? 1 : 0, e.prone ? 2 : e.crouch ? 1 : 0, e.kills, e.deaths, rnd2(e.speed), e.ep, rnd2(e.lean), rnd2(e.pitch), WIDX[e.weapon] | 0, T < e.protT ? 1 : 0]), g: grenades.map(g => [g.id, rnd2(g.x), rnd2(g.y), rnd2(g.z)]) });
  for (const e of live) if (e.ws && e.ws.readyState === 1) e.ws.send(snap);
}
let lastT = Date.now();
setInterval(() => { const n = Date.now(); const dt = Math.min((n - lastT) / 1000, 0.1); lastT = n; for (const room of rooms.values()) inRoom(room, () => tick(dt)); }, TICK * 1000);
setInterval(() => {                                            // forget seats nobody came back for; close rooms that stayed empty
  const now = Date.now();
  for (const room of [...rooms.values()]) {
    for (const [tok, rec] of room.res) if (rec.until < now) room.res.delete(tok);
    if (!room.res.size && !room.ents.some(e => !e.bot)) { rooms.delete(room.id); console.log(`  room #${room.id} closed`); }
  }
}, 2000);
setInterval(broadcastRooms, 3000);                             // keeps the 'time left' of running matches fresh on the room list

/* ================= CONNECTIONS ================= */
// heartbeat: drop half-open connections (phone locked, Wi-Fi dropped) so ghost players don't hold slots or the leader role
setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) { ws.terminate(); continue; }
    ws.isAlive = false; try { ws.ping(); } catch (e) {}
  }
}, 10000);

/* join `conn` to `room` (call inside inRoom). Returns false when the room is full.
   `rec` = the seat this browser held before a reload / dropped connection: it gets the same team, kills and deaths back. */
function joinRoom(conn, room, asLeader, rec) {
  if (!rec && humans().length + R.res.size >= MAX_HUMANS) { conn.ws.send(JSON.stringify({ type: 'err', text: 'That lobby is full' })); return false; }
  let name = rec ? rec.name : conn.name; const taken = new Set(ents.map(e => e.name)), base = name; let k = 2; while (taken.has(name)) name = base.slice(0, 11) + k++;
  const t0 = humans().filter(h => h.team === 0).length + [...R.res.values()].filter(r => r.team === 0).length;
  const me = mkEnt(name, rec ? rec.team : t0 < TEAM_SIZE ? 0 : 1, false); me.ws = conn.ws; me.away = state === 'ended'; ents.push(me);   // players fill Blue first, then Red; the leader can move them in the lobby
  if (rec) {
    me.join = rec.join;
    if (rec.matchNo === R.matchNo) { me.kills = rec.kills; me.deaths = rec.deaths; if (loadout.includes(rec.weapon)) me.weapon = rec.weapon; }
  }
  conn.room = room; conn.me = me; if (asLeader || R.leaderId < 0 || (rec && rec.leader)) R.leaderId = me.id; ensureLeader();
  sendWelcome(me);
  if (state === 'playing') { balanceBots(); respawn(me); bcast(rosterMsg()); bcastRoom(lobbyMsg()); }   // join a running match as a teammate
  else bcastRoom(lobbyMsg());
  console.log(`${rec ? '~' : '+'} ${me.name} ${rec ? 'came back to' : 'joined'} "${room.name}" #${room.id} — ${humans().length}/${MAX_HUMANS}${me.id === R.leaderId ? ' (leader)' : ''}`);
  broadcastRooms();
  return true;
}
function sendWelcome(me) { send(me, { type: 'welcome', id: me.id, team: me.team, state, tl: rnd2(matchLeft), sc: score, t: rnd2(T), target: TARGET, next: Math.max(0, rnd2(endT)), leader: R.leaderId, lo: loadout, bots: R.bots, marks: R.marks !== false, map: R.map, room: { id: R.id, name: R.name } }); }
/* take a member out of its room (closed tab, "leave lobby"). The last one out closes the room. */
function removeMember(conn, keepSeat) {
  const room = conn.room; if (!room) return;
  inRoom(room, () => {
    const i = ents.indexOf(conn.me); if (i >= 0) ents.splice(i, 1);
    const me = conn.me;
    if (keepSeat && conn.token && me) room.res.set(conn.token, { name: me.name, team: me.team, kills: me.kills, deaths: me.deaths, weapon: me.weapon, join: me.join, leader: R.leaderId === me.id, matchNo: room.matchNo, until: Date.now() + REJOIN_GRACE * 1000 });   // reload / dropped connection: hold the seat
    console.log(`- ${conn.me.name} left "${room.name}" #${room.id} — ${humans().length}/${MAX_HUMANS}`);
    if (!humans().length) {
      if (room.res.size) { R.leaderId = -1; return; }          // someone may be coming back: keep the room (and freeze the match) for the grace period
      rooms.delete(room.id); console.log(`  room #${room.id} closed`); return;
    }
    ensureLeader();
    if (state !== 'lobby') { balanceBots(); bcast(rosterMsg()); }
    bcastRoom(lobbyMsg());
    if (state !== 'lobby' && !players().length) toLobby();     // the last player left the match: it is over
  });
  conn.room = null; conn.me = null; broadcastRooms();
}

wss.on('connection', ws => {
  const conn = { ws, name: null, room: null, me: null }; ws.conn = conn;
  ws.isAlive = true; ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (!m || typeof m.type !== 'string') return;
    if (m.type === 'hello') {                                 // name entered: show the room list
      if (conn.name) return;
      conn.name = String(m.name || 'Player').replace(/[^\w \-.]/g, '').trim().slice(0, 14) || 'Player';
      conn.token = typeof m.token === 'string' && /^[\w-]{8,64}$/.test(m.token) ? m.token : null;      // random id of this browser tab, kept across reloads
      if (conn.token) {
        for (const w of wss.clients) if (w !== ws && w.conn && w.conn.token === conn.token && w.conn.room) { removeMember(w.conn, true); try { w.close(); } catch (e) {} }   // the old (half-dead) connection of the same tab
        for (const room of rooms.values()) {
          const rec = room.res.get(conn.token); if (!rec) continue;
          room.res.delete(conn.token);
          if (rec.until < Date.now()) continue;
          inRoom(room, () => joinRoom(conn, room, false, rec)); return;       // straight back to the seat you had
        }
      }
      ws.send(JSON.stringify(roomsMsg())); return;
    }
    if (!conn.name) return;
    if (!conn.room) {                                         // room-list screen
      if (m.type === 'list') ws.send(JSON.stringify(roomsMsg()));
      else if (m.type === 'create_room') {
        if (rooms.size >= MAX_ROOMS) { ws.send(JSON.stringify({ type: 'err', text: `The server is full (${MAX_ROOMS} lobbies are running)` })); return; }
        const room = mkRoom(`${conn.name}'s lobby`); rooms.set(room.id, room);
        inRoom(room, () => { if (!joinRoom(conn, room, true)) rooms.delete(room.id); });
      } else if (m.type === 'join_room') {
        const room = rooms.get(m.room); if (!room) { ws.send(JSON.stringify({ type: 'err', text: 'That lobby no longer exists' })); ws.send(JSON.stringify(roomsMsg())); return; }
        inRoom(room, () => joinRoom(conn, room, false));
      }
      return;
    }
    if (m.type === 'leave_room') { removeMember(conn); ws.send(JSON.stringify(roomsMsg())); return; }
    inRoom(conn.room, () => roomMsg(conn, m));
  });
  ws.on('close', () => { if (conn.room) removeMember(conn, true); });
  ws.on('error', () => {});
});

/* messages from a member of the current room (call inside inRoom) */
function roomMsg(conn, m) {
  const me = conn.me;
  if (m.type === 'voice') { const on = !!m.on; if (!!me.voice !== on) { me.voice = on; bcastRoom(lobbyMsg()); } return; }                 // joined / left the voice chat (the audio itself goes peer-to-peer)
  if (m.type === 'rtc') {                                   // WebRTC signalling (offer / answer / ICE) relayed to one person in the same lobby
    const to = ents.find(e => !e.bot && e.id === m.to && e.ws);
    if (to && to !== me && m.data && typeof m.data === 'object') send(to, { type: 'rtc', from: me.id, data: m.data });
    return;
  }
  if (m.type === 'st') {
    if (me.away || !me.alive || m.ep !== me.ep) return;
    const n = [m.x, m.y, m.z, m.yaw, m.pitch, m.vx, m.vz]; if (!n.every(Number.isFinite)) return;
    me.x = clamp(m.x, -S.HALF + 0.4, S.HALF - 0.4); me.z = clamp(m.z, -S.HALF + 0.4, S.HALF - 0.4); me.y = clamp(m.y, 0, 30);
    me.yaw = m.yaw; me.pitch = clamp(m.pitch, -1.5, 1.5); me.vx = m.vx; me.vz = m.vz; me.speed = Math.hypot(m.vx, m.vz);
    const pose = m.c === 2 ? 2 : m.c ? 1 : 0; me.crouch = pose > 0; me.prone = pose === 2; me.h = POSE_H[pose];       // c: 0 standing, 1 crouching, 2 prone
    me.lean = Number.isFinite(m.l) ? clamp(m.l, -1, 1) : 0;
  } else if (m.type === 'fire') { if (!me.away) onFire(me, m); }
  else if (m.type === 'set_team') {                         // leader splits the lobby into two teams
    if (state !== 'lobby' || leader() !== me) return;
    const p = humans().find(h => h.id === m.id), t = m.team === 1 ? 1 : 0;
    if (!p || p.team === t || humans().filter(h => h.team === t).length >= TEAM_SIZE) return;
    p.team = t; bcastRoom(lobbyMsg());
  }
  else if (m.type === 'set_leader') {                       // the leader hands the crown to someone else in the room
    if (leader() !== me) return;
    const p = humans().find(h => h.id === m.id); if (!p || p === me) return;
    R.leaderId = p.id; console.log(`> ${me.name} made ${p.name} leader of "${R.name}"`); bcastRoom(lobbyMsg()); broadcastRooms();
  }
  else if (m.type === 'wpn') {                              // pick a weapon from the leader's loadout (also allowed while dead: you respawn with it)
    if (state === 'playing' && typeof m.w === 'string' && WBY[m.w] && loadout.includes(m.w) && me.weapon !== m.w) { me.weapon = m.w; me.wpnReady = T + 0.4; }
  }
  else if (m.type === 'set_weapons') {                      // leader chooses which weapons the match allows (at least one)
    if (state !== 'lobby' || leader() !== me || !Array.isArray(m.list)) return;
    const l = WEAPONS.map(w => w.id).filter(id => m.list.includes(id));
    if (l.length) { loadout = l; bcastRoom(lobbyMsg()); }
  }
  else if (m.type === 'set_bots') {                         // leader decides whether empty slots / the enemy team are filled with bots
    if (state !== 'lobby' || leader() !== me) return;
    R.bots = !!m.on; bcastRoom(lobbyMsg()); broadcastRooms();
  }
  else if (m.type === 'set_map') {                          // leader picks the map for the next match
    if (state !== 'lobby' || leader() !== me || !MAP_IDS.includes(m.map) || R.map === m.map) return;
    R.map = m.map; S.setMap(R.map); console.log(`> ${me.name} chose the map ${MAP_INFO[R.map].name} in "${R.name}"`); bcastRoom(lobbyMsg()); broadcastRooms();
  }
  else if (m.type === 'set_marks') {                        // leader decides whether enemies get a marker above their head
    if (state !== 'lobby' || leader() !== me) return;
    R.marks = !!m.on; bcastRoom(lobbyMsg());
  }
  else if (m.type === 'reload') {                          // started reloading: everybody sees the reload animation (the ammo itself is counted by the client)
    if (me.away || !me.alive || T - (me.lastRl || -9) < 0.4) return;
    me.lastRl = T; bcast({ type: 'rl', id: me.id, t: clamp(+m.t || 2, 0.5, 6) });
  }
  else if (m.type === 'nade_start') { if (!me.away) onNadeStart(me); }
  else if (m.type === 'nade_cancel') onNadeCancel(me);
  else if (m.type === 'nade') { if (!me.away) onNade(me, m); }
  else if (m.type === 'start_match') { if (state === 'lobby' && leader() === me) { console.log(`> ${me.name} started a match in "${R.name}"`); startMatch(); } }
  else if (m.type === 'leave_game') {                       // back to the room's lobby while the match goes on (stats are kept)
    if (me.away || state === 'lobby') return;
    me.cook = null; me.alive = false; me.away = true; me.hist.length = 0;
    if (state === 'playing') { balanceBots(); bcast(rosterMsg()); }
    send(me, lobbyMsg(true)); bcastRoom(lobbyMsg());
    if (!players().length) toLobby();                        // that was the last player in the match: it ends
    broadcastRooms();
  }
  else if (m.type === 'join_match') {                       // lobby -> straight back into the running match with your old kills/deaths
    if (!me.away || state !== 'playing') return;
    me.away = false; sendWelcome(me); balanceBots(); respawn(me); bcast(rosterMsg()); bcastRoom(lobbyMsg()); broadcastRooms();
  }
}

server.listen(PORT, '0.0.0.0', () => {
  console.log('\n  MINI TDM server running\n');
  console.log(`  This computer :  http://localhost:${PORT}`);
  if (httpsServer) httpsServer.listen(HTTPS_PORT, '0.0.0.0');
  for (const list of Object.values(os.networkInterfaces()))
    for (const i of list || []) if (i.family === 'IPv4' && !i.internal) console.log(`  Other devices :  http://${i.address}:${PORT}   (same Wi-Fi / LAN)`);
  if (httpsServer) { console.log(`\n  Voice chat needs a secure page: http://localhost:${PORT} works on this computer; on other devices open the https address below`); console.log('  (the browser warns about the certificate once: Advanced -> Proceed)');
    console.log(`  Voice (https)  :  https://localhost:${HTTPS_PORT}`); for (const ip of lanIps()) console.log(`  Voice (https)  :  https://${ip}:${HTTPS_PORT}`); }
  console.log(`\n  Up to ${MAX_ROOMS} lobbies at once (change with MAX_ROOMS=n), 8 players each (4 per team). Whoever creates a lobby is its leader: they pick the teams and weapons, can hand over the crown, and start the match.\n  Empty squad slots and the whole enemy team are bots.\n`);
});
