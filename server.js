'use strict';
/* Mini TDM — multiplayer server.
   Serves the game over HTTP and runs the matches over WebSocket (same port).
   Many rooms (lobbies) run side by side; each room is an independent game with its own leader, loadout, bots and match clock.
   Humans report their own movement; the server owns health, hits, kills, bots and the match clock. */
const http = require('http'), crypto = require('crypto'), fs = require('fs'), path = require('path'), os = require('os'), zlib = require('zlib');
const { WebSocketServer } = require('ws');
const S = require('./shared.js');
const { clamp, angDiff, hasLOS, resolve, groundAt, findPath, worldShot, rayWorld, grenadeStep, POIS, POSE_H, eyeH, midH, MAP_IDS, MAP_INFO } = S;

try { process.loadEnvFile(path.join(__dirname, '.env')); } catch (e) {}       // optional settings (Node 20.12 or newer); what is already set in the environment wins
const khelowar = require('./khelowar.js')(process.env.KHELOWAR_KEY);          // Login with Khelowar; off without a key
const party = require('./party.js')({ khelowar, places, rooms: () => roomsMsg().list });               // friends and parties of the players who are logged in
const PORT = parseInt(process.env.PORT, 10) || 3000;
const SPAWN_PROT = 5;                                           // seconds nobody can hurt you after (re)spawning
const HOLD = 60, PARTY_WAIT = 15;                                // a party: how long places are kept for the others while their map loads, and how long a new match waits for them
const REJOIN_GRACE = 90;                                         // seconds your seat (team, kills, deaths) is kept after a reload / dropped connection
const TEAM_SIZE = 4, MAX_HUMANS = 8, TARGET = 30, MATCH_TIME = 300, INTERMISSION = 12;
const MAX_ROOMS = parseInt(process.env.MAX_ROOMS, 10) || 6;      // each room runs its own 30 Hz simulation + bots, so cap them for small servers
const NADE_COUNT = 2, NADE_FUSE = 2.4 /* bots */, NADE_RADIUS = 7.5, NADE_DMG = 130;
const { LEAN_EYE, LEAN_HIT, WEAPONS, WIDX, NADE_SPEED, NADE_TOTAL, AMMO, ITEMS, SMOKE_TIME, SMOKE_FUSE, smokeBlocks, MOLO_R, MOLO_TIME, MOLO_FUSE, MOLO_FADE } = S;
const WBY = {}; for (const w of WEAPONS) WBY[w.id] = w;                      // lean offset of the shooter's eye / of the body hit zone (metres)
const PICKABLE = WEAPONS.filter(w => !w.hidden).map(w => w.id);               // weapons the leader can turn on / off (fists are always there in Classic)
/* ---- The modes (R.mode; the table with their names, maps and rules is MODES in shared.js):
   'quick'   Quick Fight: team deathmatch with respawns.
   'rounds'  Round Based: two squads, first to CLASSIC_WIN round wins. You start with the leader's weapons; no respawn inside a round, no health regeneration, medkits on the ground.
   'classic' Classic: battle royale on Saint Martin. BR_PLAYERS people and bots, alone, in twos or in fours (the leader chooses: R.size), jump out of a plane with empty hands, everything (guns, ammo, armour, medicine, grenades) lies on the
             island, the zone closes in, the last squad standing wins.
   In the last two 0 HP = knocked (crawl, bleed out) while a teammate is still standing; a teammate can revive you. */
const BR_PLAYERS = 24, { MODES, MODE } = S;
const COPT = () => (br() ? { gl: 1, zn: 1, br: 1 } : { gl: 0, zn: 0, br: 0 });      // sent to the clients (lobby text, HUD)
const CLASSIC_WIN = 3, ROUND_TIME = 270, ROUND_PAUSE = 7;
const KNOCK_HP = 100, BLEED_T = 40, REVIVE_T = 6, REVIVE_HP = 30, REVIVE_DIST = 2.4, PICK_DIST = 2.6;
const ZONE_PH = [[115, 60, 215, 1], [45, 45, 125, 2], [35, 35, 72, 4], [30, 30, 36, 6], [25, 25, 15, 9], [15, 30, 0, 12]];     // [wait s, shrink s, radius after it, damage per second outside]. The first wait includes the flight
const PLANE_Y = 230, PLANE_V = 46, FALL_V = 40, FALL_H = 21, CHUTE_V = 6.8, CHUTE_H = 11.5, CHUTE_AT = 55;       // the plane, free fall and parachute (metres, metres a second); CHUTE_AT = opens by itself this far above the ground
/* lag compensation: a shot is checked against where the shooter saw the others. How far back that may go = the shooter's measured ping + the
   client's interpolation buffer (up to ~0.35 s on a shaky link) + slack, never more than REWIND_MAX. */
const TICK = 1 / 30, REWIND_MAX = 0.8, REWIND_SLACK = 0.45;
const EXTRAP_FROM = 0.045, EXTRAP_TO = 0.25;     // a player whose position updates are late (one missed = gap over one tick + slack): keep them moving on their last velocity for up to ~200 ms (no freeze-then-jump for everybody else)
const SNAP_BACKLOG = 16384;                      // bytes waiting in a socket: above this the client can't keep up, so skip snapshots (the next one is fresher) instead of queueing seconds of lag
const SNAP_SLOW = 2048;                          // above this the client gets snapshots at half rate for 5 s
const rand = (a, b) => a + Math.random() * (b - a);
const rnd2 = v => Math.round(v * 100) / 100;

/* ================= HTTP (static) ================= */
const FILES = { '/': 'index.html', '/index.html': 'index.html', '/shared.js': 'shared.js', '/map-stmartin.js': 'map-stmartin.js', '/shapes.js': 'shapes.js', '/island.js': 'island.js', '/real.js': 'real.js', '/assets.js': 'assets.js', '/arms.js': 'arms.js', '/client.js': 'client.js', '/visuals.js': 'visuals.js', '/fx.js': 'fx.js', '/post.js': 'post.js', '/audio.js': 'audio.js', '/voice.js': 'voice.js', '/binds.js': 'binds.js' };
for (const f of ['three.bundle.js', 'Soldier.glb', 'Swat.glb', 'anims.json']) FILES['/vendor/' + f] = 'vendor/' + f;
for (const f of ['sfx.mp3', 'sfx.json', 'ping.mp3', 'lobby.mp3']) FILES['/vendor/sound/' + f] = 'vendor/sound/' + f;                // all recorded sounds in one small file (tools/build-sfx.mjs)
try { for (const f of fs.readdirSync(path.join(__dirname, 'vendor', 'island'))) if (/\.(glb|jpg|png|webp|hdr|bin|json)$/.test(f)) FILES['/vendor/island/' + f] = 'vendor/island/' + f; } catch (e) {}   // Saint Martin: textures, sky, models (tools/build-island-assets.mjs)
try { for (const f of fs.readdirSync(path.join(__dirname, 'vendor', 'maps'))) if (/\.(glb|jpg|webp|hdr|json)$/.test(f)) FILES['/vendor/maps/' + f] = 'vendor/maps/' + f; } catch (e) {}   // the same for Depot and Snow Valley (tools/build-map-assets.mjs)
try { for (const f of fs.readdirSync(path.join(__dirname, 'vendor', 'ui'))) if (/\.(webp|woff2)$/.test(f)) FILES['/vendor/ui/' + f] = 'vendor/ui/' + f; } catch (e) {}   // pictures of the maps and the menu font
const MIME = { '.woff2': 'font/woff2', '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.glb': 'model/gltf-binary', '.json': 'application/json; charset=utf-8', '.mp3': 'audio/mpeg', '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.hdr': 'application/octet-stream', '.bin': 'application/octet-stream' };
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
  if (khelowar.handle(req, res)) return;
  const url = req.url.split('?')[0];
  if (url === '/status') {
    const all = [...rooms.values()].flatMap(r => r.ents.filter(e => !e.bot));
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ lan: isLocal(req) ? lanIps()[0] || '' : undefined, humans: all.length, rooms: rooms.size, maxRooms: MAX_ROOMS, names: all.map(h => h.name), https: TLS ? HTTPS_PORT : 0 }));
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
const isLocal = req => /^(::1|(::ffff:)?127\.)/.test(req.socket.remoteAddress || '');              // the page is open on this very computer: tell it the address friends can use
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

/* what the players with an account are doing now (for their friends and their party) */
function places() {
  save(); const m = new Map();
  for (const ws of wss.clients) { const c = ws.conn; if (c && c.acct && c.room) m.set(c.acct.id, !c.room.auto ? 'room' : c.room.state === 'lobby' ? 'waiting' : 'match'); }
  return m;
}

/* ================= STATE ================= */
/* The game logic below works on the "current room". enter(room) loads that room's state into these module variables and save() stores
   it back, so every function (bots, combat, grenades...) stays room-agnostic. All entry points run inside inRoom(room, fn). */
const rooms = new Map(); let nextRoomId = 1, R = null;
let ents = [], T = 0, state = 'lobby', matchLeft = MATCH_TIME, endT = 0, score = [0, 0], grenades = [], loadout = [];
let nextId = 1, joinCounter = 0, nextGid = 1;
function mkRoom(name) {
  return { id: nextRoomId++, name, ents: [], T: 0, state: 'lobby', matchLeft: MATCH_TIME, endT: 0, score: [0, 0], grenades: [], loadout: PICKABLE.slice(), leaderId: -1, bots: true, marks: true, map: MAP_IDS[0], res: new Map(), matchNo: 0, matchId: '', matchT0: 0, gone: [], auto: false, wait: 0, closing: false, hold: new Map(), soon: false,   // auto = made by START on the home screen: no leader, begins by itself after `wait` seconds, closes after the match · hold = places kept for the rest of a party: account id -> { team, until } · soon = begins as soon as the whole party is here
      // gone = people who left the running match for good (for the result sent to Khelowar) · loadout = weapons the leader enabled; map = which map the match is played on
    mode: 'quick', size: 4, round: 0, phase: 'live', phaseT: 0, roundEnd: 0, loot: [], smokes: [], fires: [], zone: null, intel: perTeam(() => new Map()), claim: new Map(), sq: perTeam(() => null), radarT: 0, nadeT: perTeam(() => -99), plane: null, rank: new Map(), brT: 0 };       // intel / claim / sq = what the bots know, their camping spots, their squad plans · mode: 'quick' | 'rounds' | 'classic' (see the top)
}
const perTeam = f => Array.from({ length: BR_PLAYERS }, f);              // room for the most teams there can be (solo)
const br = () => !!R && MODE[R.mode].br, tactical = () => !!R && MODE[R.mode].oneLife;      // tactical = no respawn, knock and revive, an inventory
const teamSize = () => (br() ? R.size : TEAM_SIZE);
const teams = () => Array.from({ length: br() ? BR_PLAYERS / R.size : 2 }, (_, i) => i);
/* ---- who is in which team. Classic: squad 0, 1, 2 ... of R.size people, filled one after the other; the other modes: blue / red ---- */
function freeTeam(cnt) {                                         // the team for somebody new; cnt = people in each team so far
  if (!br()) return cnt[1] < cnt[0] ? 1 : 0;
  const i = cnt.findIndex(n => n > 0 && n < R.size); return i >= 0 ? i : Math.max(0, cnt.indexOf(0));
}
function fixTeams(regroup) {                                     // everybody in a team that exists and has room. regroup = the squads are made anew (another squad size): people who were together stay next to each other
  const cnt = teams().map(() => 0), hs = humans().sort((a, b) => (regroup ? a.team - b.team : 0) || a.join - b.join);
  hs.forEach((h, i) => { if (regroup) h.team = Math.floor(i / R.size); if (!(h.team >= 0 && cnt[h.team] < teamSize())) h.team = freeTeam(cnt); cnt[h.team]++; });
}
function modeChanged(was) {                                      // between Classic and the two-team modes: remember who was blue and who was red
  if (was === br()) return;
  if (br()) { for (const h of humans()) h.side = h.team; fixTeams(true); } else { for (const h of humans()) h.team = h.side ?? -1; fixTeams(); }
}
function enter(room) { R = room; S.setMap(room.map); ents = room.ents; T = room.T; state = room.state; matchLeft = room.matchLeft; endT = room.endT; score = room.score; grenades = room.grenades; loadout = room.loadout; }
function save() { if (!R) return; R.T = T; R.state = state; R.matchLeft = matchLeft; R.endT = endT; R.loadout = loadout; }
function inRoom(room, fn) { if (R && R !== room) save(); const prev = R; enter(room); try { return fn(); } finally { save(); if (prev && prev !== room) enter(prev); } }
const humans = () => ents.filter(e => !e.bot);                    // everybody in the room (in the match or sitting in the lobby)
const players = () => ents.filter(e => !e.bot && !e.away);        // humans that are actually in the match
const BOT_NAMES = [['Alpha', 'Bravo', 'Charlie', 'Delta'], ['Raider', 'Viper', 'Ghost', 'Hunter'], ['Rafi', 'Sumon', 'Tanvir', 'Shakil'], ['Jahid', 'Milon', 'Babu', 'Rony'], ['Tiger', 'Falcon', 'Cobra', 'Shark'], ['Majhi', 'Badal', 'Jhor', 'Dheu']];

function mkEnt(name, team, bot) {
  return { id: nextId++, join: joinCounter++, name, team, bot, x: 0, y: 0, z: 0, vx: 0, vz: 0, yaw: 0, pitch: 0, h: 1.8, r: 0.4, hp: 100, alive: false, kills: 0, deaths: 0, botKills: 0, botDeaths: 0, hs: 0, dmg: 0, acct: null, played: 0, since: 0,      // hs = kills with a headshot, dmg = health taken from enemies; acct = their Khelowar account; played + since = seconds in this match
    crouch: false, prone: false, speed: 0, lean: 0, nades: 0, smokes: 0, molos: 0, lastMark: -99, smokeT: -99, burnUntil: 0, burnBy: null, burnT: 0, lastNade: -99, cook: null, ep: 0, respawnT: 0, lastDamageT: -99, protT: 0, lastFire: -99, weapon: 'rifle', wpnReady: 0, hist: [], ws: null,
    inv: null, air: 0, vy: 0, drop: null, view: 0, am: 255, knocked: false, khp: 0, knockN: 0, knockedBy: null, reviver: null, revive: null, heal: null, rl: null };   // Classic: inventory, knocked state, revive / heal / reload in progress
}
const newInv = () => ({ guns: [], melee: null, mag: {}, ammo: {}, med: 0, band: 0, vest: 0, helm: 0 });
const gunLoot = e => br() && !!e.inv;                     // Classic with guns on the ground: weapons and bullets are counted
function send(e, obj) { if (e.ws && e.ws.readyState === 1) e.ws.send(JSON.stringify(obj)); }
function bcast(obj) { const s = JSON.stringify(obj); for (const e of ents) if (!e.away && e.ws && e.ws.readyState === 1) e.ws.send(s); }          // game events: only players in the match
function bcastRoom(obj) { const s = JSON.stringify(obj); for (const e of ents) if (e.ws && e.ws.readyState === 1) e.ws.send(s); }                 // lobby events: everybody in the room
const leader = () => humans().find(h => h.id === R.leaderId);
function ensureLeader() { if (!leader()) { const hs = humans().sort((a, b) => a.join - b.join); R.leaderId = hs.length ? hs[0].id : -1; } }     // the oldest member takes over when the leader leaves
const lobbyMsg = (back) => { const hs = humans().sort((a, b) => a.join - b.join); return { type: 'lobby', room: R.id, rname: R.name, st: state, tl: Math.max(0, rnd2(matchLeft)), players: hs.map(h => ({ id: h.id, name: h.name, team: h.team, ig: !h.away && state !== 'lobby' ? 1 : 0, vc: h.voice ? 1 : 0, k: h.acct ? 1 : 0 })), leader: R.leaderId, max: MAX_HUMANS, back: !!back, weapons: loadout, bots: R.bots, marks: R.marks !== false, map: R.map, mode: R.mode, size: R.size, copt: COPT(), auto: R.auto ? 1 : 0, wait: Math.max(0, rnd2(R.wait)) }; };
const rosterMsg = () => ({ type: 'roster', list: ents.filter(e => !e.away).map(e => ({ id: e.id, name: e.name, team: e.team, bot: e.bot, k: e.acct ? 1 : 0 })) });
/* live room list for everybody who is on the room-list screen */
function roomsMsg() {
  save();                                                      // the current room's clock/state live in module variables until saved
  return { type: 'rooms', cap: MAX_ROOMS, used: rooms.size, list: [...rooms.values()].filter(r => !r.auto && r.ents.some(e => !e.bot)).map(r => { const hs = r.ents.filter(e => !e.bot), ld = hs.find(h => h.id === r.leaderId);
    return { id: r.id, name: r.name, map: r.map, n: hs.length, max: MAX_HUMANS, st: r.state, tl: Math.max(0, Math.round(r.matchLeft)), leader: ld ? ld.name : '', mode: r.mode, size: r.size }; }) };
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
  e.yaw = e.team === 0 ? 0 : Math.PI; e.pitch = 0; e.lastDamageT = -99; e.ep++; e.protT = T + SPAWN_PROT; e.hist.length = 0; e.nades = NADE_COUNT; e.smokes = 1; e.molos = 2; e.lean = 0; e.cook = null; e.burnUntil = 0;
  e.knocked = false; e.khp = 0; e.knockN = 0; e.knockedBy = null; e.reviver = null; e.revive = null; e.heal = null; e.rl = null; e.air = 0; e.vy = 0;
  if (tactical()) { e.inv = newInv(); if (br()) { e.nades = 0; e.smokes = 0; e.molos = 0; e.weapon = 'fists'; } } else e.inv = null;      // Classic with gun loot: empty hands, everything is on the ground
  if (e.bot) { botReset(e); if (!e.wpns) botRole(e); if (!gunLoot(e)) e.weapon = e.wpns[0]; }
  else {
    if (!gunLoot(e) && !loadout.includes(e.weapon)) e.weapon = loadout[0];
    send(e, { type: 'spawn', x: rnd2(e.x), y: rnd2(e.y), z: rnd2(e.z), yaw: e.yaw, ep: e.ep, n: e.nades, s: e.smokes, mo: e.molos, w: e.weapon, prot: SPAWN_PROT });   // you respawn with the weapon you died with
    if (e.inv) sendInv(e);
  }
}
function sendInv(e) {
  const v = e.inv; if (e.bot || !v) return;
  send(e, { type: 'inv', gl: br() ? 1 : 0, g: v.guns, m: v.melee, mg: v.mag, am: v.ammo, med: v.med, band: v.band, v: v.vest, h: v.helm, n: e.nades, s: e.smokes, mo: e.molos, w: e.weapon });
}

/* ================= BOTS ================= */
/* Bot levels, so a team is not four times the same player.
   aim: hit chance · react: reaction time (higher = slower) · turn: how fast it turns (rad/s) · head: headshot chance · cover: how often it takes a fight from cover
   retreat: runs away below this health · swarm: also runs when outnumbered · lean: how often it peeks a corner by leaning · hide: how long it stays down between peeks
   moves: peeks from one cover before it goes to another · alert: takes cover already when it only hears an enemy close by */
const SKILL = [
  { id: 0, name: 'rookie',  aim: 0.68, react: 1.6,  turn: 4.5, head: 0.03, cover: 0.3,  retreat: 18, swarm: false, lean: 0,    hide: 1.4, moves: 9, alert: false },
  { id: 1, name: 'regular', aim: 1.0,  react: 1.0,  turn: 7,   head: 0.07, cover: 0.85, retreat: 28, swarm: true,  lean: 0.35, hide: 1.0, moves: 4, alert: false },
  { id: 2, name: 'pro',     aim: 1.22, react: 0.65, turn: 10,  head: 0.12, cover: 1,    retreat: 35, swarm: true,  lean: 0.75, hide: 0.7, moves: 3, alert: true },
];
const SKILL_MIX = [1, 2, 1];                                        // rookies : regulars : pros
function botSkill(team) {                                           // two-team modes: both teams get the same mix. Classic (many small squads): by chance
  if (br()) { const r = Math.random() * 4; return SKILL[r < 1 ? 0 : r < 3 ? 1 : 2]; }
  const have = SKILL.map(s => ents.filter(e => e.bot && e.team === team && e.sk === s).length / SKILL_MIX[s.id]);
  return (Math.random() < 0.5 ? [1, 2, 0] : [2, 1, 0]).map(i => SKILL[i]).reduce((a, s) => have[s.id] < have[a.id] ? s : a);
}
function addBot(team) {
  const used = new Set(ents.map(e => e.name));
  const name = [...(teamSize() === 4 && BOT_NAMES[team] || []), ...BOT_NAMES.flat()].find(n => !used.has(n)) || ('Bot' + nextId);
  const b = mkEnt(name, team, true), sk = botSkill(team);
  Object.assign(b, { sk, target: null, visible: false, reactT: 0, scanT: rand(0, 0.2), lastKnown: { x: 0, z: 0 }, lastSeen: -99, path: [], pathT: 0, idleT: 0,
    strafe: 1, strafeT: 0, burstLeft: 0, pauseT: 0, fireCD: 0, nadeCD: rand(8, 20), moloCD: rand(6, 20), stuckT: 0, sx: 0, sz: 0, sT: 0, lootGoal: null, lootT: 0, goKey: '' });
  b.diff = sk.aim * rand(0.93, 1.07);
  botRole(b); ents.push(b);
  if (tactical() && state === 'playing') { b.alive = false; b.inv = newInv(); botReset(b); }       // a bot that fills a seat in the middle of a Classic round waits for the next round
  else respawn(b);
  return b;
}
function balanceBots() {
  if (state === 'lobby' || (br() && T > R.brT + 1)) return;           // Classic: the squads are filled up once, before the plane takes off
  for (const team of teams()) {
    const hum = ents.filter(e => !e.bot && !e.away && e.team === team).length, want = R.bots === false ? 0 : Math.max(0, teamSize() - hum);
    let bots = ents.filter(e => e.bot && e.team === team);
    while (bots.length > want) {
      bots.sort((a, b) => (a.alive ? 1 : 0) - (b.alive ? 1 : 0));
      const b = bots.shift(); ents.splice(ents.indexOf(b), 1);
    }
    while (bots.length < want) bots.push(addBot(team));
  }
}
function botMuzzle(b) { const s = -Math.sin(b.yaw), c = -Math.cos(b.yaw), side = 0.05 + b.lean * LEAN_EYE; return [b.x + s * 0.95 + Math.cos(b.yaw) * side, b.y + eyeH(b) - 0.15, b.z + c * 0.95 - Math.sin(b.yaw) * side]; }
const leanX = (e, k) => e.x + Math.cos(e.yaw) * e.lean * k, leanZ = (e, k) => e.z - Math.sin(e.yaw) * e.lean * k;      // where a leaning body / eye really is
/* bots use the same weapons as the match loadout. [near, far, maxFire]: back off under `near`, walk closer beyond `far`, shoot up to `maxFire` metres.
   BOT_HIT: [base, per-metre loss, min, max] hit chance. Bot damage is scaled down so they stay beatable. */
const SHOT_HEARD = { rifle: 72, ak47: 75, uzi: 52, shotgun: 60, sniper: 100 };                  // how far a shot is heard (metres)
const BOT_RANGE = { rifle: [10, 30, 62], ak47: [10, 30, 60], uzi: [5, 20, 38], shotgun: [2.5, 11, 22], sniper: [30, 60, 80], knife: [0, 1.3, 2.5], pan: [0, 1.3, 2.7], fists: [0, 1.1, 2.2] };
const BOT_HIT = { rifle: [0.62, 0.0085, 0.1, 0.6], ak47: [0.58, 0.0085, 0.1, 0.55], uzi: [0.5, 0.01, 0.08, 0.5], shotgun: [0.85, 0.05, 0.04, 0.8], sniper: [0.85, 0.003, 0.45, 0.85] };
function botShoot(b, t, d) {
  const W = WBY[b.weapon] || WBY.rifle, wi = WIDX[W.id] | 0;
  if (W.melee) {                                            // knife / pan: swing at anything within reach
    const hit = d <= W.range + 0.3 && hasLOS(b.x, b.y + 1.4, b.z, t.x, t.y + (t.prone ? 0.3 : t.crouch ? 0.6 : 1.0), t.z) && Math.random() < 0.8;
    bcast({ type: 'swing', id: b.id, w: wi, h: hit ? 1 : 0 });
    if (hit) hurt(t, b, W.dmg * 0.5, false);
    return;
  }
  if (gunLoot(b)) { if ((b.inv.mag[W.id] | 0) <= 0) return; b.inv.mag[W.id]--; }     // Classic with gun loot: bots count their bullets too
  const ex0 = leanX(b, LEAN_EYE), ey0 = b.y + eyeH(b), ez0 = leanZ(b, LEAN_EYE);       // the line of sight is the one from the eyes (round a corner the muzzle would still be in the wall)
  let [mx, my, mz] = botMuzzle(b); if (!hasLOS(ex0, ey0, ez0, mx, my, mz)) { mx = ex0; my = ey0 - 0.15; mz = ez0; }
  hearSound(mx, my, mz, b.team, SHOT_HEARD[W.id] || 70, 'shot', b.id, 2);
  const tx = leanX(t, LEAN_HIT), tz = leanZ(t, LEAN_HIT); let ty = t.y + midH(t);
  const clear = y => hasLOS(ex0, ey0, ez0, tx, y, tz) && !smokeBlocks(R.smokes, T, ex0, ey0, ez0, tx, y, tz);
  let open = clear(ty); if (!open && !t.prone && !t.knocked && clear(t.y + t.h - 0.2)) { ty = t.y + t.h - 0.2; open = true; }      // only the head shows over the cover: aim for that
  const moving = Math.hypot(t.vx, t.vz) > 1.5, H = BOT_HIT[W.id] || BOT_HIT.rifle;
  let p = clamp(H[0] - d * H[1], H[2], H[3]) * b.diff; if (moving) p *= 0.72; if (t.crouch) p *= 0.85; if (t.prone) p *= 0.8; p *= b.speed < 0.6 ? 1.12 : b.speed > 3 ? 0.82 : 1; p = Math.min(p, 0.9);     // standing still shoots better than running
  const los = open, n = W.pellets || 1, dmgMul = W.id === 'sniper' ? 0.5 : 0.33;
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
      const head = Math.random() < b.sk.head; let mul = 1; if (W.falloff) mul = clamp(1 - (d - W.falloff[0]) / (W.falloff[1] - W.falloff[0]), W.falloff[2], 1);
      total += W.dmg * dmgMul * (head ? W.head : 1) * mul; anyHead = anyHead || head;
    }
  }
  if (total > 0) hurt(t, b, total * (br() && t.bot ? 0.55 : 1), anyHead);          // Classic: bots are gentler with each other, so the match lasts
}
function followPath(b, speed) {
  while (b.path.length) { const n = b.path[0]; if (Math.hypot(n.x - b.x, n.z - b.z) < 0.7) b.path.shift(); else break; }
  if (!b.path.length) return null;
  const n = b.path[0], dx = n.x - b.x, dz = n.z - b.z, d = Math.hypot(dx, dz) || 1;
  return [dx / d * speed, dz / d * speed];
}

/* ================= BOT BRAIN =================
   Bots try to play like people:
   · roles by weapon: ONE sniper per team (camps far away, switches to a sidearm up close), everybody else an assault / SMG / shotgun player. No pans, no knives.
   · they stay together: a squad anchor (the team's centre, humans count more) and a leash; they camp in buildings / on roofs (up the stairs) / behind cover near it.
   · Classic: while their team has fewer players than the enemy they HOLD (wait in cover, let the enemy come); once they are ahead (or the round is old) they PUSH.
   · they only know what a person would know: what they see (field of view, walls, smoke) and what they hear (footsteps, shots, blasts through walls). Heard / seen enemies
     become "intel" the whole squad shares (a spot + how unsure it is); with ENEMY MARKERS on they also get the markers' information (enemies within 55 m).
   · levels: rookie / regular / pro (SKILL): aim, reaction, turning, how well they use cover, when they run.
   · fights: first get behind something, then peek (stand up, lean or step out), shoot, get down, change place. Low on health or outnumbered: run out of sight, through a door or a window.
   · a teammate goes down: the closest bot throws a smoke on them, waits behind cover for it, then revives. A knocked bot crawls out of sight. */
const BOT_RUN = 5.2, BOT_SPRINT = 7.4, BOT_WALK = 3.0, BOT_SNEAK = 2.4;           // metres a second (people: 5.3 run, 8.2 sprint, 2.6 crouch-walk)
const BOT_FOV = 1.25, INTEL_LIFE = 14, HOLD_FIRST = 70, PUSH_AFTER = 130, ASSAULT_W = { rifle: 4, ak47: 3, uzi: 2.2, shotgun: 1.4 }, SIDEARM = ['uzi', 'rifle', 'ak47', 'shotgun'];
function botRole(b) {                                                   // what this bot plays: sets b.role and b.wpns (primary first, sidearm second)
  if (br()) { b.role = Math.random() < 0.35 ? 'rusher' : 'assault'; b.wpns = ['fists']; return; }       // Classic: it plays with what it finds
  const guns = loadout.filter(id => WBY[id] && !WBY[id].melee), autos = guns.filter(g => g !== 'sniper');
  if (!guns.length) { b.role = 'assault'; b.wpns = [loadout[0] || 'fists']; return; }
  const sniperOnTeam = ents.some(e => e !== b && e.bot && e.team === b.team && e.role === 'sniper');
  if (guns.includes('sniper') && (!autos.length || (!sniperOnTeam && Math.random() < 0.85))) { const side = SIDEARM.find(g => autos.includes(g)); b.role = 'sniper'; b.wpns = side ? ['sniper', side] : ['sniper']; return; }
  const w = {}; for (const g of autos) w[g] = ASSAULT_W[g] || 2;
  const g = pickW(w); b.role = g === 'uzi' || g === 'shotgun' ? 'rusher' : 'assault'; b.wpns = [g];
}
function botStance(b, p) { if (b.crouch === (p > 0) && b.prone === (p === 2)) return; b.crouch = p > 0; b.prone = p === 2; b.h = POSE_H[p]; }
function botRelease(b) { if (b.spotI >= 0 && R.claim.get(b.spotI) === b.id) R.claim.delete(b.spotI); b.spotI = -1; b.spot = null; }
function botReset(b) {                                                  // (re)spawn: forget everything
  botRelease(b);
  Object.assign(b, { target: null, visible: false, path: [], burstLeft: 0, idleT: rand(0.2, 1.5), reactT: 0, stuckT: 0, lootGoal: null, lootT: 0, goKey: '',
    spot: null, spotI: -1, spotT: 0, spotKey: '', legs: null, legI: 0, legKey: '', legT: 0, regroup: false, cs: 'hide', csT: rand(0.3, 1), cover: null, coverT: -9, 
    wphase: rand(0, 6), settleT: 0, wsT: -9, navFail: 0, skipSpots: new Set(), hurtAcc: 0, lastHurtT: -9, fightClose: false, lastSeen: -99,
    peeks: 0, blind: 0, peekT: -9, lean: 0, flee: null, fleeT: 0, fleeCD: 0, fleeN: 0, vault: null, shelter: null, useCover: false, fightT: -9, alertUntil: 0, alertCD: 0, crawlT: 0, hideAt: null });
  botStance(b, 0);
}

/* ---- what the team knows ---- */
function addIntel(team, x, z, u, k, key) {                              // the team learned that an enemy is around (x, z), give or take u metres
  const m = R.intel[team], o = m.get(key);
  if (o && o.k === 'seen' && k !== 'seen' && T - o.t < 1.2) return;     // an exact sighting a moment ago beats a noise
  if (u > 0.01) { x += rand(-u, u) * 0.7; z += rand(-u, u) * 0.7; }
  m.set(key, { x, z, t: T, u, k, clr: false });
}
function hearSound(x, y, z, team, r, k, key, u0 = 2) {                  // something loud happened at (x,y,z) (made by `team`): the enemy bots in earshot learn about it (walls halve the range)
  for (const other of teams()) if (other !== team) hearTeam(other, x, y, z, r, k, key, u0);
}
function hearTeam(other, x, y, z, r, k, key, u0) {
  let best = 1e9;
  for (const b of ents) {
    if (!b.bot || b.team !== other || !b.alive || b.knocked || b.away || b.air) continue;
    const d = Math.hypot(b.x - x, b.z - z); if (d > r || d >= best) continue;
    if (d > 5 && d > r * 0.5 && !hasLOS(x, y + 1.2, z, b.x, b.y + 1.2, b.z)) continue;
    best = d;
  }
  if (best < 1e8) addIntel(other, x, z, u0 + best * 0.12, k, key);
}
function stepSound(e, dt) {                                             // footsteps: running is heard far, creeping hardly at all
  const sp = e.speed, r = e.prone ? (sp > 0.6 ? 2 : 0) : e.crouch ? (sp > 1.2 ? 6 : 0) : sp > 6 ? 34 : sp > 3.4 ? 22 : sp > 1.2 ? 10 : 0;
  if (!r) { e.stepAcc = 0; return; }
  e.stepAcc = (e.stepAcc || 0) - dt; if (e.stepAcc > 0) return; e.stepAcc = 0.42;
  hearSound(e.x, e.y, e.z, e.team, r, 'step', e.id, 2.5);
}
function radar(dt) {                                                    // ENEMY MARKERS on: bots get what the markers show (enemies within 55 m, not through smoke)
  if (T < (R.radarT || 0)) return; R.radarT = T + 1.2;
  for (const e of ents) {
    if (e.away || !e.alive) continue; const team = 1 - e.team;
    for (const b of ents) {
      if (!b.bot || b.team !== team || !b.alive || b.knocked || b.away || Math.hypot(b.x - e.x, b.z - e.z) > 55) continue;
      if (!smokeBlocks(R.smokes, T, b.x, b.y + 1.6, b.z, e.x, e.y + 1.3, e.z)) addIntel(team, e.x, e.z, 2.5, 'radar', e.id);
      break;
    }
  }
}
function bestIntel(b) {                                                 // the most interesting fresh lead for this bot (or null)
  let best = null, bs = -1e9;
  for (const o of R.intel[b.team].values()) {
    const age = T - o.t; if (age > INTEL_LIFE || o.clr) continue;
    const d = Math.hypot(o.x - b.x, o.z - b.z), s = -age * 1.5 - d * 0.12 + (o.k === 'seen' ? 8 : 0);
    if (s > bs) { bs = s; best = o; }
  }
  return best;
}
function threatNear(team, x, z, rad) { for (const o of R.intel[team].values()) if (T - o.t < 10 && !o.clr && Math.hypot(o.x - x, o.z - z) < rad) return true; return false; }
function smokeAt(x, z) { for (const s of R.smokes) { const r = S.smokeRadius(s, T) * 0.85; if (r > 2 && Math.hypot(s.x - x, s.z - z) < r) return true; } return false; }

/* ---- the squad: anchor, plan (hold / push), where to push ---- */
function squadInfo(team) {
  let q = R.sq[team]; if (q && T - q.t < 0.4) return q;
  if (!q) q = R.sq[team] = { t: -9, goal: null, ax: 0, az: team === 0 ? S.spawnZ : -S.spawnZ, up: 0, en: 0, push: false };
  let up = 0, en = 0, ax = 0, az = 0, aw = 0, hum = null;
  for (const e of ents) {
    if (e.away || !e.alive) continue;
    if (e.team !== team) { en += e.knocked ? 0.4 : 1; continue; }
    if (e.knocked) continue;
    if (!e.bot && !hum) hum = e;
    const w = e.bot ? 1 : 2; up++; ax += e.x * w; az += e.z * w; aw += w;                  // the anchor leans towards the humans: bots stay around them
  }
  q.t = T; q.up = up; q.en = en; if (aw) { q.ax = ax / aw; q.az = az / aw; }
  if (br()) {                                                          // Classic: a squad with a person in it stays around that person, a squad of bots goes from place to place inside the next circle
    q.hum = hum; if (hum) { q.ax = hum.x; q.az = hum.z; }
    q.push = !hum; if (hum) q.goal = null; else if (!q.goal || T > q.goal.until || Math.hypot(q.ax - q.goal.x, q.az - q.goal.z) < 12) q.goal = brGoal(q);
    return q;
  }
  const el = tactical() ? ROUND_TIME - (R.roundEnd - T) : 999;
  q.push = !tactical() || en < 1.5 || up > en + 0.1 || el > PUSH_AFTER || (up >= en && el > HOLD_FIRST);   // behind: wait for them · level: wait a while · ahead (or time is running out): go
  if (!q.push) q.goal = null;
  else if (!q.goal || T > q.goal.until || Math.hypot(q.ax - q.goal.x, q.az - q.goal.z) < 9) q.goal = pickGoal(team, q);
  return q;
}
function pickGoal(team, q) {                                            // the next place the squad pushes to: a point of interest further towards the enemy
  const ep = p => (team === 0 ? -p[1] : p[1]) / S.HALF, cur = q.goal ? q.goal.p : -0.25;
  let c = POIS.filter(p => { const d = Math.hypot(p[0] - q.ax, p[1] - q.az); return d > 9 && d < 75 && ep(p) > cur - 0.15 && ep(p) < cur + 0.7; });
  if (!c.length) c = POIS.slice();
  const p = c[(Math.random() * c.length) | 0];
  return { x: p[0], z: p[1], p: ep(p), until: T + 28 };
}

function brGoal(q) {
  const c = R.zone ? R.zone.b : { x: 0, z: 0, r: 999 }, near = p => Math.hypot(p[0] - q.ax, p[1] - q.az); let l = POIS.filter(p => Math.hypot(p[0] - c.x, p[1] - c.z) < c.r * 0.85 && near(p) > 20 && near(p) < 190);
  let p = l.length ? l[(Math.random() * l.length) | 0] : null;
  if (!p) p = landNear(c.x, c.z, Math.min(c.r * 0.6, 60)) || [c.x, c.z];
  return { x: p[0], z: p[1], p: 0, until: T + 70 };
}
/* a random walkable spot under the open sky within r metres of (x, z), or null */
function landNear(x, z, r) {
  for (let i = 0; i < 40; i++) { const a = rand(0, 6.283), d = Math.sqrt(Math.random()) * r, px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d; if (!S.blockedAt(px, pz) && S.heightAt(px, pz) > S.sea + 0.2 && groundAt({ x: px, y: 60, z: pz }) - S.heightAt(px, pz) < 0.3) return [px, pz]; }
  return null;
}

/* ---- camping places (worked out once per map): roofs you can climb to, rooms inside buildings that look outside, ground next to cover ---- */
const campCache = {};
function campSpots() {
  const id = S.map; if (campCache[id]) return campCache[id];
  const out = [], look = (x, y, z, h) => {                              // how far you can see from here (16 directions, eye h above y)
    let sum = 0, far = 0, open = 0;
    for (let k = 0; k < 16; k++) { const a = k * Math.PI / 8, t = S.rayWorld({ x, y: y + h, z }, { x: Math.cos(a), y: 0, z: Math.sin(a) }, 90); sum += t; if (t > far) far = t; if (t > 28) open++; }
    return { sight: sum / 16, far, open };
  };
  const add = (k, x, y, z, bi, h) => { const v = look(x, y, z, h); out.push({ k, x, y, z, bi, sight: v.sight, far: v.far, open: v.open }); return v; };
  S.buildings.forEach((bd, bi) => {
    const x0 = bd.cx - bd.w / 2, x1 = bd.cx + bd.w / 2, z0 = bd.cz - bd.d / 2, z1 = bd.cz + bd.d / 2;
    for (let x = x0 + 1.4; x <= x1 - 1.4; x += 2.4) for (let z = z0 + 1.4; z <= z1 - 1.4; z += 2.4) {              // inside (ground floor): only where you can see out
      const y = S.sea ? groundAt({ x, y: S.heightAt(x, z) + 0.3, z }) : S.heightAt(x, z); if (!spotFree(x, z, y) || S.blockedAt(x, z)) continue;
      const v = look(x, y, z, 1.2); if (v.open >= 2) out.push({ k: 'in', x, y, z, bi, sight: v.sight, far: v.far, open: v.open });
    }
    if (bd.kind !== 'tall') return;
    const ry = bd.F * bd.fh, hole = bd.roofHole, hub = bd.route[bd.route.length - 1], ex = bd.w / 2 - 0.6, ez = bd.d / 2 - 0.6;
    const inHole = (x, z, m) => x > hole.minX - m && x < hole.maxX + m && z > hole.minZ - m && z < hole.maxZ + m;
    const pts = []; for (let t = -ex; t <= ex + 0.01; t += 3) pts.push([bd.cx + t, bd.cz - ez], [bd.cx + t, bd.cz + ez]); for (let t = -ez + 3; t < ez - 0.5; t += 3) pts.push([bd.cx - ex, bd.cz + t], [bd.cx + ex, bd.cz + t]);
    for (const [x, z] of pts) {                                         // on the roof (along the low wall): reachable only if the way from the middle of the roof does not cross the stair well
      if (!spotFree(x, z, ry) || inHole(x, z, 0.6)) continue;
      let ok = true; for (let s = 0; s <= 1.001 && ok; s += 0.05) if (inHole(hub.x + (x - hub.x) * s, hub.z + (z - hub.z) * s, 0.45)) ok = false;
      if (ok) add('roof', x, ry, z, bi, 1.3);
    }
  });
  const cover = (x, z, y) => { let d = 99; for (const b of S.sea ? S.near(x, z) : S.boxes) { if (b.rail || b.thin || b.top < y + 0.9 || b.minY > y + 1) continue; d = Math.min(d, Math.hypot(Math.max(b.minX - x, 0, x - b.maxX), Math.max(b.minZ - z, 0, z - b.maxZ))); } return d; };
  const H = S.HALF - 3;
  for (let x = -H; x <= H; x += 4.5) for (let z = -H; z <= H; z += 4.5) {            // outdoors, right next to something you can duck behind
    const y = S.heightAt(x, z); if (S.blockedAt(x, z) || !spotFree(x, z, y)) continue;
    if (S.near(x, z).some(b => b.minY > y + 1.7 && b.minY < y + 6 && x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ)) continue;
    const c = cover(x, z, y); if (c > 1.9 || c < 0.5) continue;
    const v = look(x, y, z, 1.1); if (v.far >= 32) out.push({ k: 'cover', x, y, z, bi: -1, sight: v.sight, far: v.far, open: v.open });
  }
  return (campCache[id] = out);
}
function botSpot(b, cx, cz, maxD) {                                     // a camping place near (cx, cz) that suits the role and that nobody else has taken (keeps the current one if it is still good)
  const SP = campSpots(), snip = b.role === 'sniper'; let best = -1, bs = -1e9;
  for (let i = 0; i < SP.length; i++) {
    const p = SP[i]; if (b.skipSpots.has(i)) continue;
    const d = Math.hypot(p.x - cx, p.z - cz); if (d > maxD) continue;
    const owner = R.claim.get(i); if (owner && owner !== b.id && ents.some(e => e.id === owner && e.alive && !e.knocked && !e.away)) continue;
    let s;
    if (snip) s = p.far * 0.8 + (p.k === 'roof' ? 38 : p.k === 'in' ? 8 : 0) - d * 0.3;
    else if (b.role === 'rusher') s = (p.k === 'in' ? 26 + p.open * 1.5 : p.k === 'cover' ? 16 : 5) - d * 0.7;
    else s = (p.k === 'in' ? 20 + p.open * 2 : p.k === 'cover' ? 15 + p.sight * 0.08 : 6) - d * 0.6;
    s += rand(0, 9) + (i === b.spotI ? 10 : 0);
    if (s > bs) { bs = s; best = i; }
  }
  return best;
}

/* ---- walking: a goal is a list of legs (A* over the ground, or straight lines for stairs / roofs) ---- */
const tallOf = b => S.buildings.find(bd => bd.kind === 'tall' && Math.abs(b.x - bd.cx) < bd.w / 2 + 0.5 && Math.abs(b.z - bd.cz) < bd.d / 2 + 0.5);
function botGoTo(b, key, x, z, sp) {                                    // plan a walk to (x, z) (sp: a roof spot, climb the stairs first). Nothing changes while the key stays the same.
  if (b.legKey === key) return; b.legKey = key; b.legI = 0; b.legT = T; b.path = []; b.pathT = 0; b.navFail = 0;
  const legs = [], upstairs = b.y - S.heightAt(b.x, b.z) > 1.2, here = upstairs ? tallOf(b) : null;
  if (here && !(sp && sp.k === 'roof' && S.buildings[sp.bi] === here)) for (let i = here.route.length - 1; i >= 0; i--) legs.push({ x: here.route[i].x, z: here.route[i].z, d: 1 });    // come down the way you went up
  if (sp && sp.k === 'roof') {
    const bd = S.buildings[sp.bi];
    if (here !== bd) { legs.push({ x: bd.entry.x, z: bd.entry.z, near: bd }); for (const w of bd.route) legs.push({ x: w.x, z: w.z, d: 1 }); }
    else legs.push({ x: bd.route[bd.route.length - 1].x, z: bd.route[bd.route.length - 1].z, d: 1 });
    legs.push({ x, z, d: 1 });
  } else legs.push({ x, z });
  b.legs = legs;
}
function botStep(b, spd) {                                              // the velocity that follows the current plan, or null when it is done
  for (let n = 0; n < 4; n++) {
    const L = b.legs && b.legs[b.legI]; if (!L) return null;
    const dx = L.x - b.x, dz = L.z - b.z, d = Math.hypot(dx, dz);
    if (L.d) { if (d < 0.55) { b.legI++; b.legT = T; continue; } return [dx / d * spd, dz / d * spd]; }
    if (!L.on) {
      L.on = true; b.path = findPath(b.x, b.z, L.x, L.z); b.pathT = 2;
      if (L.near) { const end = b.path[b.path.length - 1];
        if (!end || Math.hypot(end.x - L.x, end.z - L.z) > 2) { const di = L.near.doorIn.slice().sort((p, q) => Math.hypot(p.x - b.x, p.z - b.z) - Math.hypot(q.x - b.x, q.z - b.z))[0];      // the way to the stairs is blocked on the grid: through a door, then straight
          if (di) { b.legs.splice(b.legI, 1, { x: di.x, z: di.z, on: true }, { x: L.x, z: L.z, d: 1 }); b.path = findPath(b.x, b.z, di.x, di.z); continue; } } }
    }
    while (b.path.length && Math.hypot(b.path[0].x - b.x, b.path[0].z - b.z) < 0.7) b.path.shift();
    if (!b.path.length) {
      if (d < 1.6) { b.legI++; b.legT = T; continue; }
      if (b.pathT <= 0) { b.path = findPath(b.x, b.z, L.x, L.z); b.pathT = 1.5; }
      if (!b.path.length) { const s = Math.min(spd, 3); return [dx / d * s, dz / d * s]; }
    }
    const n2 = b.path[0], ddx = n2.x - b.x, ddz = n2.z - b.z, dd = Math.hypot(ddx, ddz) || 1; return [ddx / dd * spd, ddz / dd * spd];
  }
  return null;
}
const botArrived = b => !b.legs || b.legI >= b.legs.length;

/* ---- fighting from cover ---- */
const standable = (x, z) => { if (Math.abs(x) > S.HALF - 2 || Math.abs(z) > S.HALF - 2) return false; const y = S.heightAt(x, z), e = { x, z, y: groundAt({ x, y: y + 0.2, z }), h: 1.8, r: 0.4 }; resolve(e); return Math.abs(e.x - x) < 0.05 && Math.abs(e.z - z) < 0.05; };
const floorY = (x, z) => groundAt({ x, y: S.heightAt(x, z) + 0.2, z });
function walkable(b, x, z, max) {                                      // can the bot get there without a long way round?
  const d = Math.hypot(x - b.x, z - b.z); if (d < 2.6 ? hasLOS(b.x, b.y + 0.5, b.z, x, b.y + 0.5, z) : S.lineClear(b.x, b.z, x, z)) return true;
  const p = findPath(b.x, b.z, x, z, 1500); if (!p.length) return false;
  let len = 0, px = b.x, pz = b.z; for (const n of p) { len += Math.hypot(n.x - px, n.z - pz); px = n.x; pz = n.z; }
  return len < max && Math.hypot(px - x, pz - z) < 1.6;
}
/* { hx, hz: where you are hidden (crouched), px, pz, lean: where and how you look out again }. (gx, gy, gz) = the enemy's eyes */
function botFindCover(b, gx, gy, gz, near, maxFire, hideOnly) {      // hideOnly: just somewhere to be out of sight, no need to see out of it
  const now = Math.hypot(b.x - gx, b.z - gz), minD = Math.min(near, 5), found = [], a0 = Math.random() * 6.283, leans = Math.random() < b.sk.lean;
  const spots = [[b.x, b.z, 0]];
  for (const r of [1.3, 2.5, 4, 6, 8.5]) for (let i = 0; i < 12; i++) { const a = a0 + i * 0.5236 + r; spots.push([b.x + Math.cos(a) * r, b.z + Math.sin(a) * r, r]); }
  for (const [hx, hz, r] of spots) {                                 // nearest first
    if (found.length && r > found[0].r + 2.5) break;
    const dT = Math.hypot(hx - gx, hz - gz); if (dT < minD || dT > maxFire - 2 || dT < Math.min(now, 20) - 5) continue;           // (you do not run at the enemy to get to cover)
    if (!standable(hx, hz)) continue;
    const hy = floorY(hx, hz), ux = (gx - hx) / dT, uz = (gz - hz) / dT, rx = -uz, rz = ux;                                  // r = to the right when facing the enemy
    if ([0, 0.33, -0.33].some(k => hasLOS(gx, gy, gz, hx + rx * k, hy + 1.15, hz + rz * k))) continue;                       // hidden: head and both shoulders
    const sees = (x, z) => hasLOS(x, hy + 1.65, z, gx, gy, gz);
    let peek = hideOnly ? { px: hx, pz: hz, lean: 0 } : null;
    if (!peek && sees(hx, hz)) peek = { px: hx, pz: hz, lean: 0 };                                                                    // low cover: just stand up
    if (!peek) for (const k of [0, 0.4, 0.8, 1.3, 1.9, 2.6]) {                                                                          // else a corner: lean around it, or step out
      for (const sg of [1, -1]) {
        if (peek) break;
        const px = hx + rx * sg * k, pz = hz + rz * sg * k; if (k && (!standable(px, pz) || !hasLOS(hx, hy + 0.6, hz, px, hy + 0.6, pz))) continue;
        if (leans) { const ex = px + rx * sg * LEAN_EYE, ez = pz + rz * sg * LEAN_EYE; if (hasLOS(px, hy + 1.6, pz, ex, hy + 1.6, ez) && sees(ex, ez)) peek = { px, pz, lean: sg }; }
        else if (k && sees(px, pz)) peek = { px, pz, lean: 0 };
      }
      if (peek) break;
    }
    if (!peek || !walkable(b, hx, hz, r * 1.6 + 4)) continue;
    found.push({ hx, hz, ...peek, r, cost: r + Math.abs(dT - clamp(24, minD, maxFire - 4)) * 0.12 + Math.random() * 1.5 });
    if (found.length >= 4) break;
  }
  return found.sort((p, q) => p.cost - q.cost)[0] || null;
}
function botMoveTo(b, x, z, m, spd, key) {                            // the velocity towards (x, z): straight when close, else along a path. false = there
  const dx = x - b.x, dz = z - b.z, d = Math.hypot(dx, dz); if (d <= 0.3) return false;
  let v = null; if (d > 2.6 && !S.lineClear(b.x, b.z, x, z)) { botGoTo(b, key, x, z); v = botStep(b, spd); }
  if (!v) { const s = Math.min(spd, d * 4 + 1); v = [dx / d * s, dz / d * s]; }
  m.vx = v[0]; m.vz = v[1]; return true;
}
/* get behind something, crouch, look out (stand up / lean / step out), shoot, get down again, after a few times change place. false = no cover around */
function botPeek(b, gx, gy, gz, dt, m, near, maxFire) {
  if (b.y - S.heightAt(b.x, b.z) > 1.2) return false;
  const sk = b.sk, low = b.hp < 38;
  if (T - b.peekT > 2) b.cover = null;                                // a new fight
  b.peekT = T;
  let c = b.cover;
  const moved = c && Math.hypot(gx - c.gx, gz - c.gz) > 6;            // the enemy went somewhere else
  let seen = false; if (c && b.cs === 'hide' && T >= c.checkT) { c.checkT = T + 0.5; seen = hasLOS(gx, gy, gz, b.x, b.y + 1.15, b.z); }        // ...or can see me although I am down
  const bad = !c || moved || seen || (b.cs === 'go' && T - c.t > 5);
  if (bad || b.peeks >= sk.moves) {
    if (T >= b.coverT) {
      b.coverT = T + 1; const n = botFindCover(b, gx, gy, gz, near, maxFire);
      if (n) { c = b.cover = Object.assign(n, { gx, gz, t: T, checkT: 0 }); b.cs = 'go'; b.peeks = 0; }
      else if (bad) { b.cover = null; return false; }
      else b.peeks = 0;
    } else if (!c) return false;
  }
  const at = (x, z) => Math.hypot(x - b.x, z - b.z);
  if (b.cs === 'go') {
    if (at(c.hx, c.hz) < 0.55) { b.cs = 'hide'; b.csT = rand(0.25, 0.8) * sk.hide * (low ? 2.5 : 1); }
    else { botMoveTo(b, c.hx, c.hz, m, BOT_RUN, 'v' + Math.round(c.hx) + ',' + Math.round(c.hz)); return true; }          // to cover first, standing and fast
  }
  if (b.cs === 'hide') {
    m.stance = 1; botMoveTo(b, c.hx, c.hz, m, BOT_WALK, 'h'); b.csT -= dt;
    if (b.csT <= 0) { b.cs = 'peek'; b.csT = rand(1.8, 3.2) * (low ? 0.55 : 1); b.peekHp = b.hp; }
  } else {
    const there = !botMoveTo(b, c.px, c.pz, m, BOT_RUN, 'p') || at(c.px, c.pz) < 0.4;
    m.stance = 0; if (there) m.lean = c.lean;
    b.csT -= there ? dt : dt * 0.3;
    if (b.csT <= 0 || b.peekHp - b.hp > (sk.id === 2 ? 25 : 40)) {                                 // hit: down again (a pro at once)
      b.cs = 'hide'; b.peeks++; b.csT = rand(0.3, 0.9) * sk.hide * (low ? 2.5 : 1);
      b.blind = T - b.lastSeen > 2 ? b.blind + 1 : 0;                  // nobody to be seen twice in a row: waiting here is no use, go and look
      if (b.blind >= 2 && !low) { b.blind = 0; b.cover = null; b.useCover = false; b.fightT = T + 3; return false; }
    }
  }
  return true;
}

/* ---- running away ---- */
function botThreats(b) {                                               // the enemies this bot knows to be around: seen or heard by the squad in the last seconds
  const out = []; for (const [k, o] of R.intel[b.team]) if (typeof k === 'number' && !o.clr && T - o.t < 4 && Math.hypot(o.x - b.x, o.z - b.z) < 32) out.push(o);
  return out;
}
const eyesAt = o => [o.x, floorY(o.x, o.z) + 1.6, o.z];
const hiddenFrom = (th, x, y, z) => !th.some(o => hasLOS(...eyesAt(o), x, y, z));
const threatDist = (th, x, z) => th.reduce((d, o) => Math.min(d, Math.hypot(o.x - x, o.z - z)), 99);
function botScared(b, th) {                                            // low on health with enemies about, or more of them than of us
  if (!th.length) return false;
  const shot = T - b.lastDamageT < 4;
  if (b.hp < b.sk.retreat && (shot || b.visible || threatDist(th, b.x, b.z) < 18)) return true;
  if (!b.sk.swarm || b.hp > 75 || !(shot || b.visible)) return false;
  const close = th.filter(o => Math.hypot(o.x - b.x, o.z - b.z) < 18).length; if (close < 2) return false;
  let us = 1; for (const e of ents) if (e !== b && e.team === b.team && e.alive && !e.knocked && !e.away && Math.hypot(e.x - b.x, e.z - b.z) < 18) us++;
  return close > us;
}
/* the windows of the ground floor you can climb through: a spot on either side of the wall (worked out once per map) */
const windowCache = {};
function windows() {
  const id = S.map; if (windowCache[id]) return windowCache[id];
  const raw = [];
  for (const bd of S.buildings) if (bd.kind === 'tall') for (const o of bd.ops) if (o.y0 > 0.5 && o.y0 < 1.3) raw.push({ x: o.x, z: o.z, ax: o.alongX, sill: o.y0, fl: 0, off: bd.t / 2 + 0.65 });
  if (S.island) for (const f of S.island.frames) if (!f.door && f.w >= 1 && f.y1 - f.y0 >= 0.9) raw.push({ x: f.x, z: f.z, ax: f.ax, sill: f.y0, fl: f.fl, off: 0.8 });
  const out = [];
  for (const w of raw) {
    const sides = [1, -1].map(s => { const x = w.x + (w.ax ? 0 : s * w.off), z = w.z + (w.ax ? s * w.off : 0); return { x, z, y: groundAt({ x, y: w.fl + 0.3, z }) }; });
    if (sides.some(p => { if (Math.abs(p.y - w.fl) > 0.9 || w.sill - p.y > 1.9) return true; const e = { x: p.x, z: p.z, y: p.y, h: 1.8, r: 0.4 }; resolve(e); return Math.hypot(e.x - p.x, e.z - p.z) > 0.05; })) continue;
    if (!hasLOS(sides[0].x, w.sill + 0.35, sides[0].z, sides[1].x, w.sill + 0.35, sides[1].z)) continue;
    out.push({ x: w.x, z: w.z, sill: w.sill, sides });
  }
  return (windowCache[id] = out);
}
/* where to run: away from the enemies and out of their sight, through a door (the path finder's way) or out of / into a window */
function escapeSpot(b, th) {
  const now = threatDist(th, b.x, b.z), c = [], zone = br() && R.zone && R.zone.b;
  const rate = (x, z, run) => threatDist(th, x, z) * 0.6 - run * 0.5 + (hiddenFrom(th, x, floorY(x, z) + 1.15, z) ? 22 : 0);
  const inZone = (x, z) => !zone || Math.hypot(x - zone.x, z - zone.z) < zone.r;
  for (let i = 0; i < 36; i++) {
    const a = rand(0, 6.283), r = rand(6, 26), x = b.x + Math.cos(a) * r, z = b.z + Math.sin(a) * r;
    if (Math.abs(x) > S.HALF - 3 || Math.abs(z) > S.HALF - 3 || S.blockedAt(x, z) || !inZone(x, z) || threatDist(th, x, z) < now + 3) continue;
    c.push({ x, z, score: rate(x, z, r) });
  }
  if (b.y - S.heightAt(b.x, b.z) < 1.2) for (const w of windows()) {
    if (Math.abs(w.x - b.x) > 12 || Math.abs(w.z - b.z) > 12) continue;
    const [p, q] = w.sides, from = Math.hypot(p.x - b.x, p.z - b.z) < Math.hypot(q.x - b.x, q.z - b.z) ? p : q, to = from === p ? q : p;
    if (!inZone(to.x, to.z) || threatDist(th, from.x, from.z) < 4 || threatDist(th, to.x, to.z) < Math.min(now, 30) - 1) continue;
    c.push({ x: to.x, z: to.z, win: { from, to, mx: w.x, mz: w.z, sill: w.sill }, score: rate(to.x, to.z, Math.hypot(from.x - b.x, from.z - b.z) + 2) + 9 });
  }
  c.sort((p, q) => q.score - p.score);
  for (const s of c.slice(0, 6)) {
    const g = s.win ? s.win.from : s, path = findPath(b.x, b.z, g.x, g.z, 4000);
    if (!path.length && Math.hypot(g.x - b.x, g.z - b.z) > 2) continue;
    if (path.slice(0, 3).some(n => threatDist(th, n.x, n.z) < Math.min(now, 9) - 1.5)) continue;                        // the way there must not lead past the enemy
    return s;
  }
  return null;
}
function botRetreat(b, dt, m) {                                        // true = this is what the bot does now
  let f = b.flee;
  if (!f) {
    if (T < b.fleeCD || T < b.fleeT) return false; b.fleeT = T + 0.3;
    const th = botThreats(b); if (!botScared(b, th) || (b.visible && b.target && Math.hypot(b.target.x - b.x, b.target.z - b.z) < 6)) return false;       // face to face: fight
    const s = escapeSpot(b, th); if (!s) { b.fleeCD = T + 2.5; return false; }
    f = b.flee = { x: s.x, z: s.z, win: s.win || null, t0: T, hid: 0, n: ++b.fleeN }; b.cover = null; botRelease(b);
  }
  const done = cd => { b.flee = null; b.fleeCD = T + cd; return false; };
  if (b.visible && b.target && Math.hypot(b.target.x - b.x, b.target.z - b.z) < (f.hid ? 40 : 5)) return done(f.hid ? 3 : 2);        // found again (or cornered): fight
  if (T - f.t0 > 20) return done(5);
  if (b.revive) cancelRevive(b);
  if (b.heal && !f.hid) cancelHeal(b);
  const spd = b.sk.id ? BOT_SPRINT * 0.92 : BOT_RUN;
  const g = f.win ? f.win.from : f;
  if (!f.hid && Math.hypot(g.x - b.x, g.z - b.z) > (f.win ? 0.55 : 0.9)) {
    botGoTo(b, 'f' + f.n + (f.win ? 'w' : ''), g.x, g.z); let v = botStep(b, spd);
    if (!v) { const dx = g.x - b.x, dz = g.z - b.z, d = Math.hypot(dx, dz) || 1; v = [dx / d * 3, dz / d * 3]; }
    m.vx = v[0]; m.vz = v[1]; m.yaw = Math.atan2(-v[0], -v[1]); return true;
  }
  if (f.win) { b.vault = { t: 0, x0: b.x, y0: b.y, z0: b.z, ...f.win }; f.win = null; return true; }
  if (!f.hid) f.hid = T;                                             // out of sight: stay down, watch where they are, patch up
  m.stance = 1; const it = bestIntel(b); if (it) m.yaw = Math.atan2(-(it.x - b.x), -(it.z - b.z));
  if (b.inv && !b.heal && b.hp < 75 && !b.visible && T - b.lastDamageT > 1.2) { const k = b.inv.med ? 'med' : b.inv.band ? 'band' : null; if (k) startHeal(b, k); }
  if (b.heal) return true;
  if ((T - f.hid > 2.5 && b.hp >= b.sk.retreat + 25) || T - f.hid > 7) return done(18);
  return true;
}
function botVault(b, dt) {                                             // climbing through a window (the same move a person makes)
  const v = b.vault; v.t += dt; const u = Math.min(1, v.t / 0.75), up = v.sill + 0.05, A = u < 0.5;
  const x = A ? v.x0 + (v.mx - v.x0) * u * 2 : v.mx + (v.to.x - v.mx) * (u - 0.5) * 2, z = A ? v.z0 + (v.mz - v.z0) * u * 2 : v.mz + (v.to.z - v.mz) * (u - 0.5) * 2;
  b.vx = (x - b.x) / dt; b.vz = (z - b.z) / dt; b.x = x; b.z = z; b.speed = Math.min(4, Math.hypot(b.vx, b.vz));
  b.y = A ? v.y0 + (up - v.y0) * Math.min(1, u * 2.5) : up + (v.to.y - up) * (u - 0.5) * 2;
  botStance(b, 1); b.lean = 0;
  if (u >= 1) { b.vault = null; b.y = v.to.y; b.path = []; b.legKey = ''; }
}

function botCombat(b, t, vis, d, dt, m, sq) {
  if (b.heal) cancelHeal(b); if (b.revive) cancelRevive(b);
  if (T - b.fightT > 4) b.useCover = Math.random() < b.sk.cover;      // decided once per fight
  b.fightT = T;
  const gx = vis ? t.x : b.lastKnown.x, gz = vis ? t.z : b.lastKnown.z, dx = gx - b.x, dz = gz - b.z, wantYaw = Math.atan2(-dx, -dz);
  m.yaw = wantYaw;
  if (b.wpns.length > 1 && T >= b.wpnReady && T - b.wsT > 1.5) {          // sniper: sidearm when it gets close, sniper again when it is far
    const w = d < 17 ? b.wpns[1] : d > 30 ? b.wpns[0] : b.weapon;
    if (w !== b.weapon) { b.weapon = w; b.wpnReady = T + 0.55; b.wsT = T; b.reactT = Math.max(b.reactT, 0.35); }
  }
  const W = WBY[b.weapon] || WBY.rifle, [near, far, maxFire] = BOT_RANGE[W.id] || BOT_RANGE.rifle, spd = W.melee ? 5.2 * W.speed : BOT_RUN, C = !!b.inv;
  if (b.strafeT <= 0) { b.strafe = Math.random() < 0.5 ? -1 : 1; b.strafeT = rand(0.7, 2); }
  const fx = -Math.sin(b.yaw), fz = -Math.cos(b.yaw), rx = Math.cos(b.yaw), rz = -Math.sin(b.yaw);
  if (vis) { b.nadeCD -= dt; b.moloCD -= dt; }                          // (the grenade timers only run while the bot is fighting)
  if (vis && state === 'playing' && b.reactT <= 0 && Math.abs(angDiff(b.yaw, wantYaw)) < 0.4 && T - R.nadeT[b.team] > 3) {       // (a squad does not throw everything at once)
    if (b.moloCD <= 0 && b.molos > 0 && d > 9 && d < 26 && !t.knocked) { botNade(b, t, d, 'molo'); b.moloCD = rand(25, 50); R.nadeT[b.team] = T; }
    else if (b.nadeCD <= 0 && d > 12 && d < 28 && (!C || b.nades > 0)) { botNade(b, t, d); b.nadeCD = rand(18, 35); R.nadeT[b.team] = T; }
  }
  const low = b.hp < 38, push = sq.push || b.role === 'rusher' || W.melee, camper = W.id === 'sniper' && d > 16 && b.hurtAcc < 2 && !!b.spot && botArrived(b);
  const gy = vis ? t.y + eyeH(t) : floorY(gx, gz) + 1.6, useCover = b.useCover || low;
  let covering = false;
  m.stance = 0;
  if (camper) { m.stance = 1; }                                          // sniper on its spot: stay put, crouch, take the shot
  else if (d > far && push && !low && T - b.lastHurtT > 1.5 && !(useCover && d < maxFire - 6)) {            // out of range and the squad is pushing: close in
    if (d > 7) { botGoTo(b, 'c' + Math.round(gx / 6) + ',' + Math.round(gz / 6), gx, gz); const v = botStep(b, spd); if (v) { m.vx = v[0]; m.vz = v[1]; } }
    else { m.vx = dx / d * spd; m.vz = dz / d * spd; }
  } else if (d < near && !W.melee && !useCover) { m.vx = -fx * 3 + rx * b.strafe * 1.5; m.vz = -fz * 3 + rz * b.strafe * 1.5; }       // too close for this gun: back off while shooting
  else if (W.melee) { if (d > 2) { botGoTo(b, 'c' + Math.round(gx / 6) + ',' + Math.round(gz / 6), gx, gz); const v = botStep(b, spd); if (v) { m.vx = v[0]; m.vz = v[1]; } } else { m.vx = dx / (d || 1) * 1.4; m.vz = dz / (d || 1) * 1.4; } }
  else if (useCover && (d > 6 || low) && botPeek(b, gx, gy, gz, dt, m, near, maxFire)) covering = true;
  else if (d < near) { m.vx = -fx * 3 + rx * b.strafe * 1.5; m.vz = -fz * 3 + rz * b.strafe * 1.5; }
  else { const sm = W.id === 'sniper' ? 0.8 : 2.7; m.vx = rx * b.strafe * sm + fx * 0.4; m.vz = rz * b.strafe * sm + fz * 0.4 }   // no cover near: strafe
  if (vis && b.reactT <= 0 && Math.abs(angDiff(b.yaw, wantYaw)) < (W.melee ? 0.5 : 0.2) && d < maxFire && state === 'playing' && !b.rl && T >= b.wpnReady && !(W.id === 'sniper' && T < b.settleT) && !(covering && b.cs === 'go' && d > 12 && b.sk.id)) {      // on the way to cover: run, don't stop to shoot
    if (b.burstLeft <= 0) { b.pauseT -= dt; if (b.pauseT <= 0) b.burstLeft = W.melee ? 2 + ((Math.random() * 2) | 0) : W.auto ? (W.id === 'uzi' ? 5 : 3) + ((Math.random() * 4) | 0) : 1; }
    else if (b.fireCD <= 0) { botShoot(b, t, d); b.fireCD = W.rate * (W.auto ? 1.25 : 1); b.burstLeft--; if (b.burstLeft <= 0) b.pauseT = W.auto ? rand(0.35, 0.9) : rand(0.15, 0.5); }
  }
  if (W.id === 'sniper' && Math.hypot(b.vx, b.vz) > 1.2) b.settleT = T + 0.55;      // a sniper needs a moment to settle after moving
}

/* ---- Classic: a teammate is down. The closest free bot smokes them, gets behind cover while the cloud builds up, then walks in and revives. ---- */
function botShelter(b, m) {
  const th = botThreats(b), o = th.sort((p, q) => Math.hypot(p.x - b.x, p.z - b.z) - Math.hypot(q.x - b.x, q.z - b.z))[0] || bestIntel(b); if (!o) { m.stance = 1; return; }
  if (!b.shelter || T - b.shelter.t > 3) { const c = botFindCover(b, ...eyesAt(o), 4, 80, true); b.shelter = c ? { x: c.hx, z: c.hz, t: T } : { x: b.x, z: b.z, t: T }; }
  if (!botMoveTo(b, b.shelter.x, b.shelter.z, m, BOT_RUN, 's' + Math.round(b.shelter.x))) m.stance = 1;
  m.yaw = Math.atan2(-(o.x - b.x), -(o.z - b.z));
}
function botCare(b, m) {
  let kn = null, kd = 45;
  for (const e of ents) if (e !== b && e.team === b.team && e.alive && e.knocked && !e.away && (!e.reviver || e.reviver === b)) { const d = Math.hypot(e.x - b.x, e.z - b.z); if (d < kd) { kd = d; kn = e; } }
  if (!kn) return false;
  for (const e of ents) if (e !== b && e.bot && e.team === b.team && e.alive && !e.knocked && !e.away && !e.fightClose && !e.revive && !e.flee && Math.hypot(e.x - kn.x, e.z - kn.z) < kd - 2) return false;   // somebody else is closer: they go
  const danger = threatNear(b.team, kn.x, kn.z, 45), open = danger && !hiddenFrom(botThreats(kn), kn.x, kn.y + 0.6, kn.z);     // can they see the one on the ground?
  if (danger && T - kn.smokeT < SMOKE_FUSE + 1.3 && kd > REVIVE_DIST) { botShelter(b, m); return true; }                        // the smoke is building up: wait behind cover
  if (open && !smokeAt(kn.x, kn.z)) {
    if (b.smokes > 0 && T - b.lastNade > 0.8) {
      if (kd > 20) { botGoTo(b, 'k' + kn.id, kn.x, kn.z); const v = botStep(b, BOT_RUN); if (v) { m.vx = v[0]; m.vz = v[1]; } return true; }
      m.yaw = Math.atan2(-(kn.x - b.x), -(kn.z - b.z));
      if (Math.abs(angDiff(b.yaw, m.yaw)) < 0.3) { botNade(b, kn, Math.max(kd, 4), 'smoke'); kn.smokeT = T; b.lastNade = T; }
      return true;
    }
    return false;                                                       // no smoke: deal with whoever is out there first
  }
  if (kd < REVIVE_DIST - 0.7 && startRevive(b, kn)) { m.yaw = Math.atan2(-(kn.x - b.x), -(kn.z - b.z)); return true; }
  botGoTo(b, 'k' + kn.id, kn.x, kn.z); const v = botStep(b, BOT_RUN); if (v) { m.vx = v[0]; m.vz = v[1]; m.yaw = Math.atan2(-v[0], -v[1]); }
  return true;
}

/* ---- not fighting: regroup, investigate, push or camp ---- */
function botPlan(b, dt, m, sq) {
  let it = bestIntel(b); const snip = b.role === 'sniper', low = b.hp < 38, leash = snip ? 60 : 26;
  const dA = Math.hypot(b.x - sq.ax, b.z - sq.az), push = sq.push && !snip && !low;
  let goKey = null, gx = 0, gz = 0, spd = BOT_RUN, spot = null;
  if (br() && it && Math.hypot(it.x - b.x, it.z - b.z) > 42) it = null;                          // Classic: don't run after every shot on the island
  if (b.regroup ? dA < leash * 0.5 || sq.up <= 1 : dA > leash && sq.up > 1) b.regroup = !b.regroup;                                      // (once it turns back it goes all the way: no dithering at the edge)
  if (b.regroup) { goKey = 'a'; gx = sq.ax; gz = sq.az; spd = dA > leash * 1.8 ? BOT_SPRINT : BOT_RUN; }                                 // too far from the others: go back to them
  else if (push && it) {
    const d = Math.hypot(it.x - b.x, it.z - b.z);
    if (d < Math.max(4.5, it.u + 2)) { it.clr = true; }                  // got there, nobody: that lead is dead
    else { goKey = 'i' + Math.round(it.x / 4) + ',' + Math.round(it.z / 4); gx = it.x; gz = it.z; spd = d > 40 ? BOT_RUN : BOT_WALK; if (d < 24) m.stance = 1; }
  } else if (push && sq.goal) {
    const g = sq.goal, dx = g.x - sq.ax, dz = g.z - sq.az, l = Math.hypot(dx, dz) || 1, slot = (b.id % 4) - 1.5, lead = b.role === 'rusher' ? 5 : 0;      // everybody a bit to the side, the rushers a bit ahead
    gx = g.x - dz / l * slot * 3.2 + dx / l * lead; gz = g.z + dx / l * slot * 3.2 + dz / l * lead; goKey = 'g' + Math.round(gx / 5) + ',' + Math.round(gz / 5);
    const dd = Math.hypot(gx - b.x, gz - b.z); spd = dd > 30 ? BOT_RUN : BOT_WALK; if (dd < 30) m.stance = 0;
  } else {                                                               // hold (or a sniper): a camp near the squad
    const cx = snip && sq.push && sq.goal ? sq.goal.x : sq.ax, cz = snip && sq.push && sq.goal ? sq.goal.z : sq.az, maxD = snip ? 52 : 22;
    if (T > b.spotT || b.skipSpots.has(b.spotI) || (b.spot && Math.hypot(b.spot.x - cx, b.spot.z - cz) > maxD + 8)) {
      const old = b.spotI, i = botSpot(b, cx, cz, maxD);
      if (i !== old) { botRelease(b); if (i >= 0) { b.spotI = i; b.spot = campSpots()[i]; R.claim.set(i, b.id); b.spotKey = 's' + i; } }
      b.spotT = T + (i >= 0 ? rand(20, 34) : 1.5);
    }
    spot = b.spot;
  }
  if (spot) {
    goKey = b.spotKey; gx = spot.x; gz = spot.z; spd = Math.hypot(spot.x - b.x, spot.z - b.z) > 14 ? BOT_RUN : BOT_WALK;
    botGoTo(b, goKey, gx, gz, spot);
    const v = botStep(b, spd);
    if (v) { m.vx = v[0]; m.vz = v[1]; m.yaw = Math.atan2(-v[0], -v[1]); if (spd < BOT_RUN) m.stance = 1; b.navFail = 0; }
    else {                                                              // there: crouch and watch (towards the last noise, else towards the middle of the map)
      m.stance = spot.k === 'cover' && Math.sin(T * 0.9 + b.wphase) > 0.35 ? 0 : 1; const base = it && T - it.t < 10 ? Math.atan2(-(it.x - b.x), -(it.z - b.z)) : Math.atan2(b.x, b.z);        // (behind cover: up for a look now and then)
      m.yaw = base + Math.sin(T * 0.55 + b.wphase) * 0.85;
    }
    if (T - b.legT > 40 && !botArrived(b)) { b.skipSpots.add(b.spotI); botRelease(b); b.legKey = ''; b.spotT = 0; }          // cannot get there: forget this one
    if (b.hurtAcc >= 3 && T - b.lastHurtT < 6) { b.skipSpots.add(b.spotI); botRelease(b); b.legKey = ''; b.hurtAcc = 0; b.spotT = 0; }   // somebody keeps shooting at us here: move
    return;
  }
  if (goKey) {
    botGoTo(b, goKey, gx, gz);
    const v = botStep(b, spd);
    if (v) { m.vx = v[0]; m.vz = v[1]; m.yaw = Math.atan2(-v[0], -v[1]); if (spd < BOT_RUN) m.stance = m.stance || 0; }
    return;
  }
  m.stance = 1; const base = it && T - it.t < 10 ? Math.atan2(-(it.x - b.x), -(it.z - b.z)) : Math.atan2(b.x, b.z);      // nothing to do: stand and look around
  m.yaw = base + Math.sin(T * 0.55 + b.wphase) * 0.85;
}

const outsideZone = b => { if (!br() || !R.zone) return false; const c = zoneCircle(T); return Math.hypot(b.x - c.x, b.z - c.z) > c.r; };      // (then running in comes first)
function botAlert(b, dt, m) {                                          // an enemy is close but not in sight (heard, or a squad mate saw them): get to cover and wait for them
  if (!b.sk.alert || b.role === 'rusher' || WBY[b.weapon]?.melee) return false;
  const it = bestIntel(b), d = it ? Math.hypot(it.x - b.x, it.z - b.z) : 99;
  if (!it || T - it.t > 3 || d > 18 || d < 5) return false;
  if (T > b.alertUntil) { if (T < b.alertCD) return false; b.alertUntil = T + 4; b.alertCD = T + 12; }
  const [gx, gy, gz] = eyesAt(it);
  if (!botPeek(b, gx, gy, gz, dt, m, 5, 60)) return false;
  m.yaw = Math.atan2(-(gx - b.x), -(gz - b.z)); return true;
}
function updateBot(b, dt) {
  const C = !!b.inv;                                         // Classic: loot, ammo, zone, knock, revive
  if (b.air) { botAir(b, dt); return; }
  if (b.knocked) { botCrawl(b, dt); return; }
  if (b.vault) { botVault(b, dt); return; }
  const sq = squadInfo(b.team), m = b.m || (b.m = { vx: 0, vz: 0, yaw: null, stance: 0 });
  m.vx = m.vz = 0; m.yaw = null; m.stance = 0; m.lean = 0;
  b.scanT -= dt; if (b.scanT <= 0) { b.scanT = 0.16 + Math.random() * 0.08; botScan(b); }
  if (b.target && !b.target.alive) { b.target = null; b.visible = false; }
  b.reactT -= dt; b.fireCD -= dt; b.strafeT -= dt; b.pathT -= dt; if (C) { b.lootT -= dt; if (br()) botGear(b); }
  const t = b.target, vis = !!(t && b.visible), engaged = !!t && (vis || T - b.lastSeen < (b.cover && T - b.peekT < 0.2 ? 6 : 2.5));      // (behind cover it remembers longer)
  const d = engaged ? Math.hypot((vis ? t.x : b.lastKnown.x) - b.x, (vis ? t.z : b.lastKnown.z) - b.z) : 1e9;
  b.fightClose = vis && d < 14;
  let did = false, mode = 'plan';
  if (b.revive) { if (T - (b.shotT || -9) < 1 && !smokeAt(b.x, b.z)) { cancelRevive(b); b.rvT = T + 1.5; } else did = true; }     // reviving: stand still (unless shot at outside the smoke: deal with that first; the zone does not stop it)
  if (!did && !outsideZone(b) && botRetreat(b, dt, m)) { did = true; mode = 'flee'; }
  if (!did && C && !b.fightClose && T >= (b.rvT || 0) && botCare(b, m)) { did = true; mode = 'care'; }
  if (!did && engaged && (!C || !br() || botCanFight(b, d))) { botCombat(b, t, vis, d, dt, m, sq); did = true; mode = 'fight'; }
  if (!did && C) { const g = botGoal(b); if (g) { m.vx = g[0]; m.vz = g[1]; if (m.vx || m.vz) m.yaw = Math.atan2(-m.vx, -m.vz); did = true; } }       // Classic chores (heal, zone, loot)
  if (!did && botAlert(b, dt, m)) { did = true; mode = 'alert'; }
  if (b.mode !== mode) { b.mode = mode; if (mode !== 'care') b.legKey = ''; }        // a new activity: the old walking plan is stale
  if (!did) botPlan(b, dt, m, sq);
  let mvx = m.vx, mvz = m.vz;
  { const bf = R.fires.length ? fireAt(b) : null;                // standing in a molotov fire: get out of it, whatever else the bot was doing
    if (bf) { const dx = b.x - bf.x, dz = b.z - bf.z, dd = Math.hypot(dx, dz) || 1; mvx = dx / dd * 5.6; mvz = dz / dd * 5.6; m.yaw = Math.atan2(-mvx, -mvz); m.stance = 0; b.path = []; b.pathT = 0.6; b.legKey = ''; } }
  if (m.stance && Math.hypot(mvx, mvz) > BOT_SNEAK) { const k = BOT_SNEAK / Math.hypot(mvx, mvz); mvx *= k; mvz *= k; }       // crouched: you creep
  if (S.sea) { const w = S.sea - S.heightAt(b.x, b.z); if (w > 0.45 && b.y < S.sea) { mvx *= 0.6; mvz *= 0.6; m.stance = 0; } }      // wading
  botStance(b, m.stance);
  if (m.yaw !== null) b.yaw += clamp(angDiff(b.yaw, m.yaw), -b.sk.turn * dt, b.sk.turn * dt);
  b.lean += (m.lean - b.lean) * Math.min(1, dt * 10);
  b.pitch = b.target && b.visible ? clamp(Math.atan2(b.target.y + midH(b.target) - (b.y + eyeH(b)), Math.hypot(b.target.x - b.x, b.target.z - b.z) || 1), -0.6, 0.6) : 0;   // for the gun pose and for whoever watches this bot
  b.vx += (mvx - b.vx) * Math.min(1, dt * 9); b.vz += (mvz - b.vz) * Math.min(1, dt * 9);
  b.x += b.vx * dt; b.z += b.vz * dt; resolve(b); b.y = groundAt(b);
  b.speed = Math.hypot(b.vx, b.vz);
  b.sT += dt;
  if (b.sT > 0.6) {
    const mv = Math.hypot(b.x - b.sx, b.z - b.sz);
    if ((mvx || mvz) && mv < 0.25) { b.stuckT += b.sT; if (b.stuckT > 1.2) { b.path = []; b.pathT = 0; b.idleT = 0; b.strafe = -b.strafe; b.stuckT = 0; b.navFail++; if (b.navFail >= 4 && b.legs && !botArrived(b)) { b.skipSpots.add(b.spotI); b.legKey = ''; b.navFail = 0; b.spotT = 0; if (b.spotI >= 0) botRelease(b); } } } else b.stuckT = 0;
    b.sx = b.x; b.sz = b.z; b.sT = 0;
  }
}
function botScan(b) {                                        // look around: who can I see? (field of view, walls and smoke apply)
  let best = null, bd = 1e9, kn = null, kd = 1e9; const vr = b.role === 'sniper' ? 95 : 78, bx = leanX(b, LEAN_EYE), by = b.y + eyeH(b), bz = leanZ(b, LEAN_EYE);
  for (const e of ents) {
    if (!e.alive || e.team === b.team || e.away || e.air) continue;
    const dx = e.x - b.x, dz = e.z - b.z, d = Math.hypot(dx, dz); if (d > vr || d >= (e.knocked ? kd : bd)) continue;
    if (d > 8 && Math.abs(angDiff(b.yaw, Math.atan2(-dx, -dz))) > BOT_FOV) continue;           // outside the field of view
    const ex = leanX(e, LEAN_HIT), ez = leanZ(e, LEAN_HIT), ey = e.y + (e.prone ? 0.4 : e.crouch ? 0.9 : 1.3);
    if (hasLOS(bx, by, bz, ex, ey, ez) && !smokeBlocks(R.smokes, T, bx, by, bz, ex, ey, ez)) { if (e.knocked) { kn = e; kd = d; } else { best = e; bd = d; } }   // smoke hides you
  }
  if (!best && kn && kd < 30) best = kn;                     // a knocked enemy is finished off only when nobody else is in sight
  if (best) {
    if (b.target !== best || !b.visible) { if (b.target !== best || T - b.lastSeen > 1) b.reactT = (best.knocked ? rand(1.2, 2.4) : rand(0.35, 0.75)) * b.sk.react * (b.target === best && T - b.lastSeen < 5 ? 0.6 : 1); }      // (quicker when you expect them there)
    b.target = best; b.visible = true; b.lastKnown.x = best.x; b.lastKnown.z = best.z; b.lastSeen = T;
    if (!best.knocked) addIntel(b.team, best.x, best.z, 0, 'seen', best.id);
  } else { b.visible = false; if (b.target && (!b.target.alive || T - b.lastSeen > 6)) b.target = null; }
}
/* ---- Classic bots ---- */
function botCanFight(b, d) {                                  // fists: only when the enemy is right there (otherwise go and find a weapon)
  const W = WBY[b.weapon] || WBY.fists;
  if (W.id === 'fists') return d < 9 || !R.loot.length;
  return W.melee ? d < 25 : true;
}
function botGear(b) {                                         // reload when the magazine is empty, else switch to a gun that still has ammo, else melee / fists
  const v = b.inv, W = WBY[b.weapon] || WBY.fists;
  if (b.rl || T < b.wpnReady) return;
  if (!W.melee) { if ((v.mag[W.id] | 0) > 0) return; if ((v.ammo[W.ammo] | 0) > 0) { startReload(b); return; } }
  const g = v.guns.find(id => (v.mag[id] | 0) > 0 || (v.ammo[WBY[id].ammo] | 0) > 0), want = g || v.melee || 'fists';
  if (want !== b.weapon) { b.weapon = want; b.wpnReady = T + 0.5; }
}
function lootValue(b, it) {                                   // how much a bot wants an item (0 = not at all)
  const v = b.inv, k = it.k, W = WBY[k];
  if (W) { if (W.melee) return !v.melee && !v.guns.length ? 30 : 0; if (v.guns.includes(k) || v.guns.length >= 2) return 0; return v.guns.length ? 45 : 100; }
  if (AMMO[k]) { const amt = v.ammo[k] | 0; return v.guns.some(g => WBY[g].ammo === k) ? (amt < 60 ? 55 : amt < 150 ? 12 : 0) : 0; }
  if (k === 'med') return v.med < 1 ? 30 : v.med < 2 && b.hp < 80 ? 20 : 0;
  if (k === 'band') return v.band < 5 ? 14 : 0;
  if (k === 'nade') return b.nades < 2 ? 16 : 0;
  if (k === 'smoke' || k === 'molo') return (k === 'smoke' ? b.smokes : b.molos) < 1 ? (k === 'smoke' && R.size > 1 ? 32 : 12) : 0;      // (with squad mates a smoke is what you revive them with)
  if (k === 'vest' || k === 'helm') return v[k] ? 0 : 35;
  return 0;
}
function botLootGoal(b) {
  let best = null, bs = 0; const armed = b.inv.guns.length > 0, hum = R.sq[b.team] && R.sq[b.team].hum, z = R.zone && R.zone.b;
  for (const it of R.loot) {
    if (it.y - S.heightAt(it.x, it.z) > 0.5 || (b.skip && b.skip.has(it.id))) continue;          // (nothing up on floors / roofs: bots only walk the ground)
    const d = Math.hypot(it.x - b.x, it.z - b.z); if (d > (armed ? 32 : 90)) continue;
    if ((hum && armed && Math.hypot(it.x - hum.x, it.z - hum.z) > 34) || (z && z.r < 100 && Math.hypot(it.x - z.x, it.z - z.z) > z.r + 10)) continue;
    const s = lootValue(b, it) - d * 1.1; if (s > bs) { bs = s; best = it; }
  }
  return best;
}
function botGo(b, x, z, spd, key) {                           // walk to (x,z); the path is only searched again when the goal changes
  if (b.goKey !== key) { b.goKey = key; b.goT0 = T; b.path = findPath(b.x, b.z, x, z); b.pathT = 1.5; }
  else if (!b.path.length && b.pathT <= 0 && Math.hypot(x - b.x, z - b.z) > 2.5) { b.path = findPath(b.x, b.z, x, z); b.pathT = 1.5; }
  const v = followPath(b, spd); if (v) return v;
  const dx = x - b.x, dz = z - b.z, d = Math.hypot(dx, dz), s = Math.min(spd, 3);
  return d > 0.35 ? [dx / d * s, dz / d * s] : [0, 0];
}
function botGoal(b) {                                         // what a Classic bot does when it isn't fighting. null = just roam / hunt
  const v = b.inv;
  if (b.heal || b.revive) return [0, 0];                      // busy: stand still
  if (R.phase !== 'live') return null;
  const safe = T - b.lastSeen > 3 && T - b.lastDamageT > 2.5;
  if (safe && b.hp < 65) { const k = v.med && b.hp < 80 ? 'med' : v.band && b.hp < 75 ? 'band' : null; if (k && startHeal(b, k)) return [0, 0]; }
  const z = R.zone;
  if (z) {                                                    // outside the zone, or outside the next one when it is about to close: run in
    const c = zoneCircle(T), nb = z.b, dc = Math.hypot(b.x - c.x, b.z - c.z), dn = Math.hypot(b.x - nb.x, b.z - nb.z);
    const hum = R.sq[b.team] && R.sq[b.team].hum, wait = hum && Math.hypot(b.x - hum.x, b.z - hum.z) < 30;      // with a person in the squad: only leave them when the zone really is here
    if (dc > c.r - 3 || (dn > nb.r - 2 && T > z.s - 30 && !wait)) {
      if (b.zk !== z.ph) { b.zk = z.ph; let f = dn > 0.01 ? nb.r * 0.6 / dn : 0; for (let i = 0; i < 6 && S.blockedAt(nb.x + (b.x - nb.x) * f, nb.z + (b.z - nb.z) * f); i++) f *= 0.7; b.zx = nb.x + (b.x - nb.x) * f + rand(-2, 2); b.zz = nb.z + (b.z - nb.z) * f + rand(-2, 2); }
      return botGo(b, b.zx, b.zz, dc > c.r - 3 ? BOT_SPRINT : 5.8, 'z' + z.ph);
    }
  }
  if (b.lootT <= 0 || (b.lootGoal && b.lootGoal.gone)) { b.lootGoal = botLootGoal(b); b.lootT = 1.2; }
  const it = b.lootGoal;
  if (it) {
    if (b.goKey === 'l' + it.id && T - b.goT0 > 14) { (b.skip = b.skip || new Set()).add(it.id); b.lootGoal = null; return null; }   // can't reach it: forget it
    if (Math.hypot(it.x - b.x, it.z - b.z) < 1.3) { pickUp(b, it); b.lootGoal = null; b.lootT = 0.25; return [0, 0]; }
    return botGo(b, it.x, it.z, 5.1, 'l' + it.id);
  }
  return null;
}
function botCrawl(b, dt) {                                    // knocked: crawl toward the nearest teammate who is still up (still while being revived)
  b.prone = b.crouch = true; b.h = POSE_H[2]; b.pitch = 0; b.lean = 0;
  let mvx = 0, mvz = 0;
  if (!b.reviver && T >= b.crawlT) {                                 // in somebody's sight: first crawl behind something
    b.crawlT = T + 2.5; b.hideAt = null;
    const th = botThreats(b);
    if (th.length && !hiddenFrom(th, b.x, b.y + 0.6, b.z)) for (let i = 0; i < 24 && !b.hideAt; i++) { const r = 1.5 + i * 0.25, a = i * 2.4, x = b.x + Math.cos(a) * r, z = b.z + Math.sin(a) * r; if (standable(x, z) && S.lineClear(b.x, b.z, x, z) && hiddenFrom(th, x, floorY(x, z) + 0.6, z)) b.hideAt = { x, z }; }
  }
  if (!b.reviver && b.hideAt) { const dx = b.hideAt.x - b.x, dz = b.hideAt.z - b.z, d = Math.hypot(dx, dz); if (d > 0.3) { mvx = dx / d * 0.9; mvz = dz / d * 0.9; } }
  else if (!b.reviver) {
    let best = null, bd = 1e9; for (const e of ents) if (e !== b && e.team === b.team && e.alive && !e.knocked && !e.away) { const d = Math.hypot(e.x - b.x, e.z - b.z); if (d < bd) { bd = d; best = e; } }
    if (best && bd > 1.6) { b.pathT -= dt; if (b.pathT <= 0 || !b.path.length) { b.path = findPath(b.x, b.z, best.x, best.z); b.pathT = 2; } const v = followPath(b, 0.9); if (v) { mvx = v[0]; mvz = v[1]; } }
  }
  if (mvx || mvz) b.yaw += clamp(angDiff(b.yaw, Math.atan2(-mvx, -mvz)), -3 * dt, 3 * dt);
  b.vx = mvx; b.vz = mvz; b.x += mvx * dt; b.z += mvz * dt; resolve(b); b.y = groundAt(b); b.speed = Math.hypot(mvx, mvz);
}

/* ================= COMBAT ================= */
function hurt(v, att, dmg, head, gren) {
  if (state !== 'playing' || !v.alive || v.air) return;              // (nobody is hurt in the plane or under a parachute)
  if (tactical() && R.phase !== 'live') return;                     // between Classic rounds nobody gets hurt
  if (T < v.protT) {                                               // just spawned: untouchable
    if (!att.bot && att !== v && T - (att.shieldMsgT || -9) > 0.4) { att.shieldMsgT = T; send(att, { type: 'shield' }); }
    return;
  }
  if (v.inv && !v.knocked) { if (head && v.inv.helm) dmg *= 0.6; else if (!head && v.inv.vest) dmg *= gren ? 0.8 : 0.7; }   // Classic armour
  v.lastDamageT = v.shotT = T;
  if (!v.bot) send(v, { type: 'dmg', ax: rnd2(att.x), az: rnd2(att.z) });
  else if (att.alive && att !== v && att.team !== v.team && !v.knocked) {          // a bot that is shot: it learns roughly where from (not exactly: it must see the shooter itself)
    if (T - v.lastHurtT > 6) v.hurtAcc = 0; v.hurtAcc++; v.lastHurtT = T;
    if (!gren) {
      addIntel(v.team, att.x, att.z, 3.5, 'hit', att.id);
      if (!v.target || !v.visible) { v.target = att; v.lastKnown.x = att.x + rand(-3.5, 3.5); v.lastKnown.z = att.z + rand(-3.5, 3.5); v.lastSeen = T; v.reactT = Math.min(v.reactT, 0.3); }
    }
  }
  if (v.knocked) {                                                 // shooting someone who is down finishes them
    v.khp -= dmg; const dead = v.khp <= 0;
    if (!att.bot && v !== att) send(att, { type: 'hit', h: head ? 1 : 0, k: dead ? 1 : 0 });
    if (dead) die(v, att, head, gren);
    return;
  }
  if (att !== v && att.team !== v.team) att.dmg += Math.min(dmg, v.hp);
  v.hp -= dmg;
  const down = v.hp <= 0, kn = down && canKnock(v);
  if (!att.bot && v !== att) send(att, { type: 'hit', h: head ? 1 : 0, k: down && !kn ? 1 : 0, kn: kn ? 1 : 0 });
  if (down) { if (kn) knock(v, att, head, gren); else die(v, att, head, gren); }
}
/* damage with nobody behind it (the zone) */
function envDamage(v, dmg) {
  if (!v.alive || v.air) return;
  if (v.knocked) { v.khp -= dmg; if (v.khp <= 0) die(v, v.knockedBy, false, false); return; }
  v.hp -= dmg; v.lastDamageT = T;
  if (v.hp <= 0) { if (canKnock(v)) knock(v, null, false, false); else die(v, null, false, false); }
}
/* Classic: at 0 HP you are knocked down instead of killed, as long as a teammate is still standing */
const canKnock = v => tactical() && ents.some(e => e !== v && e.team === v.team && e.alive && !e.knocked && !e.away);
function knock(v, att, head, gren) {
  if (v.cook !== null) dropCooking(v);
  v.knocked = true; v.knockN++; v.khp = KNOCK_HP; v.hp = 0; v.knockedBy = att; v.knockHead = !!head; v.lean = 0; v.prone = v.crouch = true; v.h = POSE_H[2];
  if (v.heal) cancelHeal(v); v.rl = null; cancelRevive(v);
  if (v.bot) { v.target = null; v.visible = false; v.path = []; v.burstLeft = 0; v.flee = null; v.vault = null; v.cover = null; v.crawlT = 0; }
  for (const b of ents) if (b.bot && b.target === v) { b.reactT = Math.max(b.reactT, rand(1.3, 2.6) / b.diff); b.burstLeft = 0; }   // bots look for someone still standing before they finish a knocked player
  bcast({ type: 'kill', a: att ? att.id : 0, v: v.id, h: head ? 1 : 0, g: gren === 2 ? 2 : gren ? 1 : 0, kn: 1, z: att ? 0 : 1 });
  checkRound();
}
function die(v, att, head, gren) {
  if (!v.alive) return;
  if (v.cook !== null) dropCooking(v);
  const wasKn = v.knocked; for (const m of R.intel) m.delete(v.id);
  v.alive = false; v.lean = 0; v.hp = 0; v.deaths++; v.respawnT = v.bot ? 3.5 : 4; v.vx = v.vz = 0;
  v.knocked = false; v.heal = null; v.rl = null; cancelRevive(v); if (v.reviver) cancelRevive(v.reviver);
  const credit = att && att !== v && att.team !== v.team ? att : null;   // blowing yourself up / the zone gives nobody a point
  if (credit) { credit.kills++; if (v.bot || sameAcct(v, credit)) credit.botKills++; if (credit.bot || sameAcct(v, credit)) v.botDeaths++; if (head || (wasKn && v.knockHead && credit === v.knockedBy)) credit.hs++; if (!tactical()) score[credit.team]++; }
  bcast({ type: 'kill', a: att ? att.id : 0, v: v.id, h: head ? 1 : 0, g: gren === 2 ? 2 : gren ? 1 : 0, z: att ? 0 : 1, f: wasKn ? 1 : 0 });
  if (v.inv) dropAll(v);                                           // Classic: everything you carried falls on the ground
  if (tactical()) checkRound();
  else if (score[0] >= TARGET || score[1] >= TARGET) endMatch();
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
  if (state !== 'playing' || !e.alive || e.knocked || e.air) return;
  const W = WBY[e.weapon] || WBY.rifle;
  if (T - e.lastFire < W.rate * 0.75 || T < e.wpnReady) return;   // per-weapon fire rate (a little slack for network jitter) and weapon-switch delay
  if (!Array.isArray(m.d) || m.d.length !== 3 || !m.d.every(Number.isFinite)) return;
  if (gunLoot(e)) {                                                // Classic with gun loot: you need the gun and a bullet in it
    if (!owns(e, W.id)) return;
    if (e.rl) { if (T >= e.rl.end - 0.25) finishReload(e); else return; }
    if (!W.melee) { if ((e.inv.mag[W.id] | 0) <= 0) return; e.inv.mag[W.id]--; }
  }
  if (e.inv) { if (e.heal) cancelHeal(e); if (e.revive) cancelRevive(e); }       // shooting stops healing / reviving
  e.lastFire = T;
  let [dx, dy, dz] = m.d; const l = Math.hypot(dx, dy, dz); if (l < 0.5) return; dx /= l; dy /= l; dz /= l;
  const eye = eyeH(e), o = { x: e.x, y: e.y + eye, z: e.z };
  if (e.lean) { const lx = e.x + Math.cos(e.yaw) * e.lean * LEAN_EYE, lz = e.z - Math.sin(e.yaw) * e.lean * LEAN_EYE; if (hasLOS(e.x, o.y, e.z, lx, o.y, lz)) { o.x = lx; o.z = lz; } }   // shots come from the leaned eye
  const rwMax = e.ws && e.ws.rtt != null ? Math.min(REWIND_MAX, e.ws.rtt + REWIND_SLACK) : REWIND_MAX;
  const rt = clamp(Number.isFinite(m.rt) ? m.rt : T, T - rwMax, T);
  hearSound(o.x, o.y, o.z, e.team, W.melee ? 8 : SHOT_HEARD[W.id] || 70, 'shot', e.id, 2);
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
function throwNade(e, dir, speed, fuse = NADE_FUSE, kind = 'frag') {
  const eye = eyeH(e), ox = e.x, oy = e.y + eye, oz = e.z;
  let sx = ox + dir.x * 0.55, sy = oy - 0.1 + dir.y * 0.55, sz = oz + dir.z * 0.55;
  if (!hasLOS(ox, oy, oz, sx, sy, sz)) { sx = ox; sy = oy; sz = oz; }       // thrown from right at a wall: start from the eye
  grenades.push({ id: nextGid++, owner: e, kind, x: sx, y: sy, z: sz, vx: dir.x * speed + e.vx * 0.5, vy: dir.y * speed + 2.5, vz: dir.z * speed + e.vz * 0.5, fuse });
  bcast({ type: 'toss', id: e.id });                                        // everybody sees the arm swing
}
/* PUBG-style grenade: G pulls the pin (the 5 s fuse starts), a second G puts it back, a throw uses up whatever fuse is left.
   Not thrown within NADE_TOTAL seconds -> it goes off in your hand. Smoke grenades (T) have no cooking: they pop SMOKE_FUSE s after the throw. */
function onNadeStart(e) {
  if (state !== 'playing' || !e.alive || e.knocked || e.air || e.nades <= 0 || e.cook !== null || T - e.lastNade < 0.8) return;
  e.cook = T; if (e.heal) cancelHeal(e);
}
function onNadeCancel(e) { if (e.cook !== null) { e.cook = null; e.lastNade = T - 0.4; } }
function onNade(e, m) {
  if (state !== 'playing' || !e.alive || e.knocked || e.air) return;
  if (!Array.isArray(m.d) || m.d.length !== 3 || !m.d.every(Number.isFinite)) return;
  let [dx, dy, dz] = m.d; const l = Math.hypot(dx, dy, dz); if (l < 0.5) return;
  if (m.k === 'molo') {
    if (e.molos <= 0 || T - e.lastNade < 0.6) return;
    e.molos--; e.lastNade = T; if (e.heal) cancelHeal(e);
    throwNade(e, { x: dx / l, y: dy / l, z: dz / l }, NADE_SPEED, MOLO_FUSE, 'molo');
  } else if (m.k === 'smoke') {
    if (e.smokes <= 0 || T - e.lastNade < 0.6) return;
    e.smokes--; e.lastNade = T; if (e.heal) cancelHeal(e);
    throwNade(e, { x: dx / l, y: dy / l, z: dz / l }, NADE_SPEED, SMOKE_FUSE, 'smoke');
  } else {
    if (e.nades <= 0 || e.cook === null) return;
    const left = Math.max(0.05, NADE_TOTAL - (T - e.cook));          // the server keeps the clock, the client only says "throw"
    e.cook = null; e.nades--; e.lastNade = T;
    throwNade(e, { x: dx / l, y: dy / l, z: dz / l }, NADE_SPEED, left);
  }
  send(e, { type: 'nades', n: e.nades, s: e.smokes, mo: e.molos });
}
/* ping: "look here" / "enemy there". The marker goes to your whole team (not to the enemy). 'e' is only believed when an enemy really stands at that spot. */
function onMark(e, m) {
  if (state !== 'playing' || !e.alive || T - e.lastMark < 0.45) return;
  const x = +m.x, y = +m.y, z = +m.z; if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
  e.lastMark = T;
  const mx = clamp(x, -S.HALF, S.HALF), mz = clamp(z, -S.HALF, S.HALF), my = clamp(y, -5, 60);
  const foe = m.k === 'e' && ents.some(v => v.alive && !v.away && v.team !== e.team && Math.hypot(v.x - mx, v.z - mz) < 2.6 && Math.abs(v.y + 1 - my) < 3);
  const msg = { type: 'mark', id: e.id, x: rnd2(mx), y: rnd2(my), z: rnd2(mz), k: foe ? 'e' : 'g' };
  for (const v of ents) if (!v.bot && !v.away && v.team === e.team) send(v, msg);
  if (foe) addIntel(e.team, mx, mz, 1, 'ping', 'p' + e.id);                // the bots of your team read the ping too
}
function dropCooking(e) {                                          // pin was pulled and the grenade was never thrown: it drops at your feet and keeps counting
  const left = Math.max(0.05, NADE_TOTAL - (T - e.cook)); e.cook = null; e.nades = Math.max(0, e.nades - 1);
  grenades.push({ id: nextGid++, owner: e, kind: 'frag', x: e.x, y: e.y + 0.9, z: e.z, vx: 0, vy: 0, vz: 0, fuse: left });
  send(e, { type: 'nades', n: e.nades, s: e.smokes, mo: e.molos });
}
function popSmoke(g) {                                             // the cloud: blocks bots' sight (players see the cloud itself)
  const s = { x: g.x, y: Math.max(0, g.y - 0.12), z: g.z, t0: T, end: T + SMOKE_TIME };
  R.smokes.push(s); if (g.owner) hearSound(s.x, s.y, s.z, g.owner.team, 40, 'smoke', 's' + g.id, 6); bcast({ type: 'smoke', x: rnd2(s.x), y: rnd2(s.y), z: rnd2(s.z), d: SMOKE_TIME });
}
/* molotov: the bottle breaks where it lands and the fire burns on that spot. Whoever stands in it (or next to it: it shrinks as it dies down) takes damage every
   FIRE_TICK s and keeps burning for BURN_AFTER s after stepping out. Walls shield you, your own team is spared (you are not), bots run out of it. */
const FIRE_TICK = 0.5, FIRE_DMG = 9, BURN_AFTER = 1.5, BURN_DMG = 4;
function ignite(g) {
  const f = { x: g.x, y: Math.max(S.heightAt(g.x, g.z), g.y - 0.12), z: g.z, t0: T, end: T + MOLO_TIME, owner: g.owner, tick: T + 0.2 };
  R.fires.push(f); bcast({ type: 'molo', x: rnd2(f.x), y: rnd2(f.y), z: rnd2(f.z), d: MOLO_TIME });
}
const fireR = f => MOLO_R * Math.min(1, (f.end - T) / MOLO_FADE);
function fireAt(e) {                                               // the fire e is standing in (or null)
  for (const f of R.fires) {
    const r = fireR(f); if (r < 0.5 || Math.hypot(e.x - f.x, e.z - f.z) > r) continue;
    if (e.y - f.y > 1.2 || f.y - e.y > 0.6) continue;
    if (Math.hypot(e.x - f.x, e.z - f.z) > 0.8 && !hasLOS(f.x, f.y + 0.5, f.z, e.x, e.y + 0.5, e.z)) continue;
    return f;
  }
  return null;
}
function updateFires(dt) {
  if (!R.fires.length) return;
  R.fires = R.fires.filter(f => f.end > T);
  if (!R.fires.length && !ents.some(e => e.burnUntil > T)) return;
  for (const e of ents) {
    if (e.away || !e.alive) { e.burnUntil = 0; continue; }
    if (T < e.burnT) continue;
    const f = fireAt(e), o = f && f.owner;
    if (f && !(o && o.team === e.team && o !== e)) { e.burnUntil = T + BURN_AFTER; e.burnBy = o; e.burnT = T + FIRE_TICK; hurt(e, o || e, FIRE_DMG * (o === e ? 0.5 : 1), false, 2); if (!e.bot) send(e, { type: 'burn', d: BURN_AFTER }); }
    else if (e.burnUntil > T) { e.burnT = T + FIRE_TICK; hurt(e, e.burnBy || e, BURN_DMG, false, 2); if (!e.bot) send(e, { type: 'burn', d: e.burnUntil - T }); }
  }
}
function explode(g) {
  const o = g.owner;
  bcast({ type: 'boom', x: rnd2(g.x), y: rnd2(g.y), z: rnd2(g.z) });
  hearSound(g.x, g.y, g.z, o.team, 65, 'boom', 'b' + g.id, 7);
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
    if (g.kind === 'molo') { if (g.land || g.fuse <= 0) { grenades.splice(i, 1); ignite(g); } continue; }     // a molotov bursts on impact
    if (g.fuse <= 0) { grenades.splice(i, 1); if (g.kind === 'smoke') popSmoke(g); else explode(g); }
  }
}
function botNade(b, t, d, kind = 'frag') {
  if (kind === 'molo') b.molos--; else if (kind === 'smoke') b.smokes--; else if (b.inv) b.nades--;
  const dx = t.x - b.x, dz = t.z - b.z, l = Math.hypot(dx, dz) || 1, a = 0.7, sp = kind === 'smoke' ? Math.min(25, throwSpeed(Math.max(2, d - 3.4)) * rand(0.98, 1.02)) : Math.min(25, Math.sqrt(GRAV_BOT * d) * rand(0.92, 1.06));   // ~40° lob (a smoke has to land right on the spot)
  const hx = dx / l + rand(-0.04, 0.04), hz = dz / l + rand(-0.04, 0.04), hl = Math.hypot(hx, hz);
  throwNade(b, { x: hx / hl * Math.cos(a), y: Math.sin(a), z: hz / hl * Math.cos(a) }, sp, kind === 'molo' ? MOLO_FUSE : kind === 'smoke' ? SMOKE_FUSE : NADE_FUSE, kind);
}
const GRAV_BOT = 18;
function throwSpeed(d) {                                           // launch speed (at the bots' 40° lob, from about shoulder height) that lands the grenade d metres away
  let lo = 4, hi = 25; for (let i = 0; i < 18; i++) { const v = (lo + hi) / 2, vy = v * Math.sin(0.7) + 2.5, tt = (vy + Math.sqrt(vy * vy + 2 * GRAV_BOT * 1.3)) / GRAV_BOT; if (v * Math.cos(0.7) * tt < d) lo = v; else hi = v; }
  return (lo + hi) / 2;
}

/* ================= CLASSIC: INVENTORY ================= */
const owns = (e, id) => !br() ? loadout.includes(id) : id === 'fists' || e.inv.guns.includes(id) || e.inv.melee === id;
function startReload(e, t) {                                       // Classic reload: the server moves rounds from your pockets into the magazine when it is done
  const W = WBY[e.weapon]; if (!W || W.melee || !e.inv || e.rl) return false;
  if ((e.inv.mag[W.id] | 0) >= W.mag || (e.inv.ammo[W.ammo] | 0) <= 0) return false;
  e.rl = { w: W.id, end: T + W.reload * 0.97 }; e.lastRl = T;      // a hair shorter than the client's, so it's done before the client fires again
  bcast({ type: 'rl', id: e.id, t: t || W.reload });
  return true;
}
function finishReload(e) {
  const r = e.rl; e.rl = null; if (!r || !e.inv || e.weapon !== r.w) return;
  const W = WBY[r.w], v = e.inv, take = Math.min(W.mag - (v.mag[W.id] | 0), v.ammo[W.ammo] | 0);
  if (take > 0) { v.mag[W.id] = (v.mag[W.id] | 0) + take; v.ammo[W.ammo] -= take; }
  sendInv(e);
}
function startHeal(e, k) {                                         // medkit: back to 100 (6 s) · bandage: +20 up to 75 (3.5 s). You can walk slowly while healing
  const v = e.inv; if (!v || (k !== 'med' && k !== 'band') || (v[k] | 0) <= 0 || !e.alive || e.knocked || e.heal || e.revive) return false;
  if (e.hp >= (k === 'band' ? 75 : 100)) return false;
  e.heal = { k, end: T + ITEMS[k].t }; e.rl = null;
  send(e, { type: 'heal', k, d: ITEMS[k].t });
  return true;
}
function cancelHeal(e) { if (!e.heal) return; e.heal = null; send(e, { type: 'healed', k: null }); }
function finishHeal(e) {
  const h = e.heal; e.heal = null; if (!h || !e.alive || e.knocked || (e.inv[h.k] | 0) <= 0) return;
  e.inv[h.k]--; e.hp = h.k === 'med' ? 100 : Math.min(75, e.hp + 20);
  sendInv(e); send(e, { type: 'healed', k: h.k });
}
/* revive: stand next to a knocked teammate and hold [F] for REVIVE_T seconds (moving away / getting knocked stops it). Bleeding pauses meanwhile. */
function startRevive(r, t) {
  if (!tactical() || R.phase !== 'live' || !r.alive || r.knocked || !t || !t.alive || !t.knocked || t.team !== r.team || t === r) return false;
  if ((t.reviver && t.reviver !== r) || Math.hypot(t.x - r.x, t.z - r.z) > REVIVE_DIST || Math.abs(t.y - r.y) > 1.5) return false;
  cancelRevive(r); if (r.heal) cancelHeal(r); r.rl = null;
  r.revive = { t, end: T + REVIVE_T }; t.reviver = r;
  const msg = { type: 'rv', a: r.id, v: t.id, d: REVIVE_T }; send(r, msg); send(t, msg);
  return true;
}
function cancelRevive(r) {
  const rv = r.revive; if (!rv) return; r.revive = null;
  if (rv.t.reviver === r) rv.t.reviver = null;
  const msg = { type: 'rv_end', a: r.id, v: rv.t.id }; send(r, msg); send(rv.t, msg);
}
function updateRevive(r) {
  const t = r.revive.t;
  if (!r.alive || r.knocked || !t.alive || !t.knocked || Math.hypot(t.x - r.x, t.z - r.z) > REVIVE_DIST + 0.8) { cancelRevive(r); return; }
  if (T < r.revive.end) return;
  r.revive = null; t.reviver = null; t.knocked = false; t.hp = REVIVE_HP; t.khp = 0; t.knockedBy = null; t.lastDamageT = T; t.prone = t.crouch = false; t.h = 1.8;
  if (t.bot) { t.path = []; t.target = null; }
  bcast({ type: 'revived', a: r.id, v: t.id });
}

/* ================= CLASSIC: LOOT ================= */
/* places loot can lie on the current map: every standable surface (terrain, floors of the buildings, roofs) with head room above it.
   Indoors (a ceiling overhead) is likely, open ground less so the further it is from cover. Worked out once per map. */
function spotFree(x, z, y) {
  if (Math.abs(x) > S.HALF - 2 || Math.abs(z) > S.HALF - 2) return false;
  for (const b of S.near(x, z)) { if (b.top <= y + 0.4 || b.minY > y + 1.7) continue; if (x > b.minX - 0.5 && x < b.maxX + 0.5 && z > b.minZ - 0.5 && z < b.maxZ + 0.5) return false; }
  return Math.abs(groundAt({ x, y: y + 0.1, z }) - y) < 0.05;
}
const lootSpotCache = {};
/* can you walk up onto this building's roof (at height y)? Tall houses have stairs inside; otherwise a step (box) right outside the wall, up to ~1 m below the roof */
function roofReach(bd, y) {
  if (bd.kind === 'tall') return true;
  return S.boxes.some(b => { const cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2, ox = Math.abs(cx - bd.cx) - bd.w / 2, oz = Math.abs(cz - bd.cz) - bd.d / 2;
    return b.top > y - 1.25 && b.top < y - 0.3 && Math.max(ox, oz) > 0.3 && Math.max(ox, oz) < 2.2 && Math.min(ox, oz) < 0; });
}
function lootSpots() {
  const id = S.map; if (lootSpotCache[id]) return lootSpotCache[id];
  if (S.island) return (lootSpotCache[id] = S.island.loot.map(p => ({ x: p.x, z: p.z, y: groundAt({ x: p.x, y: p.y + 0.2, z: p.z }), w: p.w })).filter(p => p.y > S.sea - 0.2 && spotFree(p.x, p.z, p.y)));      // the island comes with its own list
  const out = [], H = S.HALF - 2.5, st = 2.2;
  const cover = (x, z, y) => { let d = 99; for (const b of S.boxes) { if (b.thin || b.top < y + 0.9 || b.minY > y + 1) continue; d = Math.min(d, Math.hypot(Math.max(b.minX - x, 0, x - b.maxX), Math.max(b.minZ - z, 0, z - b.maxZ))); } return d; };
  for (let x = -H; x <= H; x += st) for (let z = -H; z <= H; z += st) {
    const ys = [S.heightAt(x, z)];                                   // the ground, plus the top of every floor / roof right here
    for (const b of S.boxes) if (x > b.minX + 0.3 && x < b.maxX - 0.3 && z > b.minZ + 0.3 && z < b.maxZ - 0.3 && b.top > ys[0] + 0.2) ys.push(b.top);
    for (const y of ys) {
      if (!spotFree(x, z, y)) continue;
      const roofed = S.boxes.some(b => b.minY > y + 1.7 && b.minY < y + 6 && x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ);
      const up = y - S.heightAt(x, z) > 0.5;                       // up on a floor / roof
      if (up && !roofed && !S.buildings.some(bd => Math.abs(x - bd.cx) < bd.w / 2 && Math.abs(z - bd.cz) < bd.d / 2 && roofReach(bd, y))) continue;   // a roof without a way up / a container: nobody gets there
      let w; if (roofed) w = 3; else if (up) w = 1; else { const d = cover(x, z, y); w = d < 2.5 ? 1.2 : d < 6 ? 0.55 : 0.18; }
      out.push({ x, z, y, w });
    }
  }
  return (lootSpotCache[id] = out);
}
const lootRow = it => it.c ? [it.id, it.k, rnd2(it.x), rnd2(it.y), rnd2(it.z), it.n, it.c] : [it.id, it.k, rnd2(it.x), rnd2(it.y), rnd2(it.z), it.n];      // c = the crate it lies in
let nextLid = 1;
function pickW(obj) { let s = 0; for (const k in obj) s += obj[k]; let r = Math.random() * s; for (const k in obj) { r -= obj[k]; if (r <= 0) return k; } return Object.keys(obj)[0]; }
function spawnLoot() {
  R.loot = []; R.crates = [];
  const guns = loadout.filter(id => !WBY[id].melee), melee = loadout.filter(id => WBY[id].melee), GW = { rifle: 5, ak47: 4, uzi: 4, shotgun: 3, sniper: 1.6 };
  const gw = {}; for (const g of guns) gw[g] = GW[g] || 2;
  const k = clamp(ents.filter(e => !e.away).length / 8, 0.6, 1.25), N = n => Math.max(1, Math.round(n * k));
  const items = [];                                                 // [kind, amount, kind next to it]
  if (br()) { brLoot(guns, melee, gw); return; }
  for (let i = N(12 * S.HALF / 60); i--;) items.push(['med', 1]);   // only medkits lie around (more on a bigger map)
  const SP = lootSpots(), tot = SP.reduce((s, p) => s + p.w, 0), used = [];
  const spot = () => {
    for (let t = 0; t < 40; t++) {
      let r = Math.random() * tot, p = SP[0]; for (const q of SP) { r -= q.w; if (r <= 0) { p = q; break; } }
      if (used.some(u => Math.hypot(u.x - p.x, u.z - p.z) < 1.8)) continue;
      used.push(p); return p;
    }
    return SP[(Math.random() * SP.length) | 0];
  };
  for (const [kk, n] of items) { const p = spot(); R.loot.push({ id: nextLid++, k: kk, x: p.x + rand(-0.5, 0.5), y: p.y, z: p.z + rand(-0.5, 0.5), n }); }
}
/* Classic: the whole island is full of things. Guns lie empty with one or two boxes of their ammo next to them; better places (upstairs, look-outs, the jetty head) hold more. */
function brLoot(guns, melee, gw) {
  const SP = lootSpots().map(p => ({ p, w: p.w * (0.5 + Math.random()) })), items = [], aw = {}; for (const g of guns) aw[WBY[g].ammo] = (aw[WBY[g].ammo] || 0) + gw[g];
  if (guns.length) { for (let i = 105; i--;) { const g = pickW(gw), am = WBY[g].ammo; items.push([g, 0, Math.random() < 0.55 ? [am, am] : [am]]); } for (let i = 45; i--;) items.push([pickW(aw), -1]); }
  for (const m of melee) for (let i = 7; i--;) items.push([m, 0]);
  for (const [k, n, c] of [['med', 1, 38], ['band', 3, 58], ['nade', 1, 32], ['smoke', 1, 22], ['molo', 1, 16], ['vest', 1, 34], ['helm', 1, 34]]) for (let i = c; i--;) items.push([k, n]);
  let tot = SP.reduce((s, q) => s + q.w, 0);
  const put = (k, n, x, y, z) => R.loot.push({ id: nextLid++, k, x, y: groundAt({ x, y: y + 0.2, z }), z, n: n < 0 ? AMMO[k].n : n });
  for (const [k, n, extra] of items) {
    let r = Math.random() * tot, q = SP[0]; for (const o of SP) { r -= o.w; if (r <= 0) { q = o; break; } } tot -= q.w * 0.75; q.w *= 0.25;      // the same spot rarely gets a second item
    const { x, y, z } = q.p, free = (a, b) => spotFree(a, b, groundAt({ x: a, y: y + 0.2, z: b })); let px = x, pz = z; if (q.used) { const a = rand(0, 6.283); if (free(x + Math.cos(a), z + Math.sin(a))) { px += Math.cos(a); pz += Math.sin(a); } } q.used = true;
    put(k, n, px, y, pz);
    (extra || []).forEach((am, i) => { const a = rand(0, 1.5) + i * 1.8, ex = px + Math.cos(a) * 0.7, ez = pz + Math.sin(a) * 0.7, ok = free(ex, ez); put(am, -1, ok ? ex : px + 0.12 * (i + 1), y, ok ? ez : pz + 0.2); });
  }
}
function dropItem(e, k, n, i = 0, cnt = 1) {                       // put an item on the ground around e (not inside a wall)
  let x = e.x, z = e.z;
  for (let t = 0; t < 6; t++) { const a = (i / cnt) * Math.PI * 2 + t * 0.9 + rand(-0.2, 0.2), r = (cnt > 1 ? 0.95 : 0.7) + t * 0.15, px = e.x + Math.cos(a) * r, pz = e.z + Math.sin(a) * r; if (spotFree(px, pz, groundAt({ x: px, y: e.y + 0.3, z: pz }))) { x = px; z = pz; break; } }
  const it = { id: nextLid++, k, x, y: groundAt({ x, y: e.y + 0.3, z }), z, n };
  R.loot.push(it); return it;
}
/* whoever dies (or leaves) turns into a crate with everything they carried: the items are ordinary loot, all in one place, marked with the crate's number */
function dropAll(e) {
  const v = e.inv, list = [];
  for (const g of v.guns) list.push([g, v.mag[g] | 0]);
  if (v.melee) list.push([v.melee, 0]);
  for (const k in v.ammo) if (v.ammo[k] > 0) list.push([k, v.ammo[k]]);
  for (const [k, n] of br() ? [['med', v.med], ['band', v.band], ['nade', e.nades], ['smoke', e.smokes], ['molo', e.molos], ['vest', v.vest], ['helm', v.helm]] : [['med', v.med]]) if (n > 0) list.push([k, n]);
  e.inv = newInv(); e.nades = e.smokes = e.molos = 0;
  const c = nextLid++, x = e.x, z = e.z, y = groundAt({ x, y: e.y + 0.3, z }), box = [c, rnd2(x), rnd2(y), rnd2(z), e.name], its = list.map(([k, n]) => ({ id: nextLid++, k, x, y, z, n, c }));
  R.crates.push(box); R.loot.push(...its); bcast({ type: 'loot', add: its.map(lootRow), rm: [], box });
}
/* pick up `it` (validated by the caller). Two guns at most: a third one takes the place of the gun in your hands, which drops. */
function pickUp(e, it) {
  const v = e.inv, k = it.k, W = WBY[k]; if (!v || it.gone) return false;
  let take = it.n, err = '', got = k; const drops = [], held = e.weapon;
  if (W) {
    if (W.melee) {
      if (v.melee === k) err = 'YOU ALREADY HAVE A ' + W.name;
      else { if (v.melee) drops.push([v.melee, 0]); if (e.weapon === v.melee || e.weapon === 'fists') { e.weapon = k; e.wpnReady = T + 0.4; } v.melee = k; }
    } else if (v.guns.includes(k)) { got = W.ammo; take = Math.max(it.n | 0, W.mag); v.ammo[W.ammo] = (v.ammo[W.ammo] | 0) + take; it.n = take; }      // the gun you already have: you take its ammo
    else {
      if (v.guns.length < 2) v.guns.push(k);
      else { let i = v.guns.indexOf(e.weapon); if (i < 0) i = 0; const old = v.guns[i]; drops.push([old, v.mag[old] | 0]); delete v.mag[old]; v.guns[i] = k; if (e.weapon === old) e.weapon = k; }
      v.mag[k] = it.n | 0;
      if ((WBY[e.weapon] || WBY.fists).melee) { e.weapon = k; e.wpnReady = T + 0.5; }     // hands were empty (or a melee weapon): the gun goes in them
      if (e.weapon !== held) e.rl = null;
    }
  } else if (AMMO[k]) v.ammo[k] = (v.ammo[k] | 0) + it.n;
  else if (k === 'nade' || k === 'smoke' || k === 'molo') { const f = k === 'nade' ? 'nades' : k === 'smoke' ? 'smokes' : 'molos', room = ITEMS[k].max - e[f]; if (room <= 0) err = (k === 'nade' ? 'GRENADES' : k === 'smoke' ? 'SMOKE GRENADES' : 'MOLOTOVS') + ' FULL'; else { take = Math.min(room, it.n); e[f] += take; } }
  else if (k === 'med' || k === 'band') { const room = ITEMS[k].max - v[k]; if (room <= 0) err = ITEMS[k].name + 'S FULL'; else { take = Math.min(room, it.n); v[k] += take; } }
  else if (k === 'vest' || k === 'helm') { if (v[k]) err = 'YOU ALREADY WEAR A ' + ITEMS[k].name; else v[k] = 1; }
  else return false;
  if (err) { send(e, { type: 'err', text: err }); return false; }
  const msg = { type: 'loot', add: [], rm: [] };
  if (take < it.n) { it.n -= take; msg.add.push(lootRow(it)); }
  else { it.gone = true; R.loot.splice(R.loot.indexOf(it), 1); msg.rm.push(it.id); }
  for (const [dk, dn] of drops) msg.add.push(lootRow(dropItem(e, dk, dn)));
  bcast(msg);
  if (!e.bot) { sendInv(e); send(e, { type: 'picked', k: got, n: take, g: got !== k ? 1 : 0 }); }
  if (T - (e.pkT || -9) > 1) { e.pkT = T; bcast({ type: 'grab', id: e.id }); }                 // everybody sees them reach for it
  return true;
}

/* people pick things up just by walking over them. Everything that is of use goes in the bag; only what would REPLACE something (a third gun, another melee weapon) waits for the key */
const AUTO_DIST = 1.5;
function wanted(e, it) {
  const v = e.inv, k = it.k, W = WBY[k];
  if (W) return W.melee ? !v.melee : v.guns.includes(k) || v.guns.length < 2;
  if (AMMO[k]) return true;
  if (k === 'nade' || k === 'smoke' || k === 'molo') return e[k === 'nade' ? 'nades' : k === 'smoke' ? 'smokes' : 'molos'] < ITEMS[k].max;
  if (k === 'med' || k === 'band') return v[k] < ITEMS[k].max;
  return (k === 'vest' || k === 'helm') && !v[k];
}
function autoPick(e) {
  if (!e.inv || !e.alive || e.knocked || e.air || e.revive || T < (e.apT || 0)) return; e.apT = T + 0.12;
  let n = 0;
  for (const it of R.loot.filter(it => Math.abs(it.x - e.x) < AUTO_DIST && Math.abs(it.z - e.z) < AUTO_DIST && Math.abs(it.y - e.y) < 1.3 && Math.hypot(it.x - e.x, it.z - e.z) < AUTO_DIST)) {
    if (!wanted(e, it) || !hasLOS(e.x, e.y + 1.1, e.z, it.x, it.y + 0.3, it.z)) continue;      // (not through a wall)
    if (pickUp(e, it) && ++n >= 2) return;
  }
}

/* ================= CLASSIC: ZONE ================= */
/* the safe circle shrinks in steps (ZONE_PH). zone.a = circle now, zone.b = next circle; it shrinks from a to b between times s and e (server clock). */
function zoneCircle(now) {
  const z = R.zone; if (now <= z.s) return z.a; if (now >= z.e) return z.b;
  const f = (now - z.s) / (z.e - z.s); return { x: z.a.x + (z.b.x - z.a.x) * f, z: z.a.z + (z.b.z - z.a.z) * f, r: z.a.r + (z.b.r - z.a.r) * f };
}
const zoneMsg = () => { const z = R.zone; return { type: 'zone', a: [rnd2(z.a.x), rnd2(z.a.z), rnd2(z.a.r)], b: [rnd2(z.b.x), rnd2(z.b.z), rnd2(z.b.r)], s: rnd2(z.s), e: rnd2(z.e), dps: z.dps, ph: z.ph }; };
function zoneNext() {
  const z = R.zone; z.ph++; if (z.b) z.a = z.b;
  const [wait, shrink, r0, dps] = ZONE_PH[z.ph], rr = r0, room = Math.max(0, z.a.r - rr), lim = S.HALF - Math.max(5, rr * 0.55);
  let x = z.a.x, zz = z.a.z;
  for (let i = 0; i < 200; i++) {                                   // new circle inside the old one, its middle on dry land where you can walk
    const a = rand(0, Math.PI * 2), d = Math.sqrt(Math.random()) * room, px = clamp(z.a.x + Math.cos(a) * d, -lim, lim), pz = clamp(z.a.z + Math.sin(a) * d, -lim, lim);
    if (Math.hypot(px - z.a.x, pz - z.a.z) + rr <= z.a.r + 0.01 && !S.blockedAt(px, pz) && S.heightAt(px, pz) > S.sea + 0.4) { x = px; zz = pz; break; }
  }
  z.b = { x, z: zz, r: rr }; z.s = T + wait; z.e = z.s + shrink; z.dps = dps;
  bcast(zoneMsg());
}
function updateZone(dt) {
  const z = R.zone; if (!z) return;
  if (T >= z.e && z.ph < ZONE_PH.length - 1) zoneNext();
  const c = zoneCircle(T);
  for (const e of ents) if (!e.away && e.alive && Math.hypot(e.x - c.x, e.z - c.z) > c.r) envDamage(e, z.dps * dt);
}

/* ================= CLASSIC: ROUNDS ================= */
function formation() {                                              // each team starts side by side at its base
  for (const team of [0, 1]) {
    const mem = ents.filter(e => e.team === team && !e.away).sort((a, b) => (a.bot ? 1 : 0) - (b.bot ? 1 : 0) || a.join - b.join);
    mem.forEach((e, i) => respawn(e, { x: (i - (mem.length - 1) / 2) * 3.5, z: (team === 0 ? S.spawnZ : -S.spawnZ) + rand(-0.4, 0.4) }));
  }
}
function resetBrain() { R.intel = perTeam(() => new Map()); R.claim = new Map(); R.sq = perTeam(() => null); R.radarT = 0; R.nadeT = perTeam(() => -99); }      // bots start a round / match knowing nothing
function startRound() {
  resetBrain(); R.round++; R.phase = 'live'; R.roundEnd = T + ROUND_TIME; grenades.length = 0; R.smokes = []; R.fires = []; matchLeft = ROUND_TIME;
  for (const e of ents) { e.alive = false; e.knocked = false; e.reviver = null; e.revive = null; e.heal = null; e.rl = null; e.cook = null; }
  spawnLoot();
  R.zone = null;
  bcast({ type: 'round', r: R.round, sc: score.slice(), loot: R.loot.map(lootRow), box: R.crates || [], copt: COPT() });
  formation();
  console.log(`  "${R.name}" round ${R.round} (blue ${score[0]} - ${score[1]} red)`);
}
function endRound(w) {                                              // w = team that won the round, -1 = nobody
  if (R.phase !== 'live') return;
  R.phase = 'post'; R.phaseT = ROUND_PAUSE; if (w >= 0) score[w]++;
  for (const e of ents) { e.cook = null; e.heal = null; e.rl = null; if (e.revive) cancelRevive(e); }
  grenades.length = 0;
  console.log(`  "${R.name}" round ${R.round} -> ${w === 0 ? 'blue' : w === 1 ? 'red' : 'nobody'} after ${Math.round(ROUND_TIME - (R.roundEnd - T))}s`);
  bcast({ type: 'round_end', w, sc: score.slice(), r: R.round, over: score[0] >= CLASSIC_WIN || score[1] >= CLASSIC_WIN ? 1 : 0, next: ROUND_PAUSE });
}
/* a team with nobody standing loses the round (its knocked players bleed out at once). A team with no players at all can't lose (practice alone). */
function checkRound() {
  if (br()) { checkSquads(); return; }
  if (!tactical() || state !== 'playing' || R.phase !== 'live' || R.inCheck) return;
  R.inCheck = true;
  try {
    const up = [0, 0], here = [0, 0];
    for (const e of ents) { if (e.away) continue; here[e.team]++; if (e.alive && !e.knocked) up[e.team]++; }
    for (const t of [0, 1]) if (!up[t]) for (const e of ents) if (e.team === t && e.alive && e.knocked) die(e, e.knockedBy, false, false);
    if (!here[0] || !here[1] || (up[0] && up[1])) return;
    endRound(up[0] ? 0 : up[1] ? 1 : -1);
  } finally { R.inCheck = false; }
}
function timeUpRound() {                                            // the round clock ran out: more players standing wins, then more health
  const up = [0, 0], hp = [0, 0];
  for (const e of ents) if (!e.away && e.alive && !e.knocked) { up[e.team]++; hp[e.team] += e.hp; }
  endRound(up[0] !== up[1] ? (up[0] > up[1] ? 0 : 1) : hp[0] !== hp[1] ? (hp[0] > hp[1] ? 0 : 1) : -1);
}
/* ================= CLASSIC: THE BATTLE ROYALE ================= */
function startBR() {
  resetBrain(); R.round = 1; R.phase = 'live'; R.rank = new Map(); grenades.length = 0; R.smokes = []; R.fires = []; R.brDone = 0;
  spawnLoot();
  // the plane crosses the island more or less lengthwise, a little different every time
  const dir = Math.random() < 0.5 ? 1 : -1, a = rand(-0.5, 0.5), dx = Math.sin(a), dz = Math.cos(a) * dir, mx = rand(-45, 45), mz = rand(-50, 40), L = 480;
  R.plane = { x: mx - dx * L, z: mz - dz * L, dx, dz, y: PLANE_Y, v: PLANE_V, t0: T, open: T + (L - 375) / PLANE_V + 1.5, end: T + (L + 330) / PLANE_V };
  R.zone = { a: { x: 0, z: -10, r: 390 }, b: null, ph: -1, s: 0, e: 0, dps: 0 };
  R.brEnd = T + ZONE_PH.reduce((s, p) => s + p[0] + p[1], 0) + 10; matchLeft = R.brEnd - T; R.brIn = new Set(ents.filter(e => !e.away).map(e => e.team)); R.brTeams = R.brIn.size;
  bcast({ type: 'round', r: 1, sc: score.slice(), loot: R.loot.map(lootRow), box: R.crates || [], copt: COPT() }); bcast(planeMsg()); zoneNext();
  const cx = R.plane.x, cz = R.plane.z;
  for (const e of ents) { if (e.away) continue; respawn(e, { x: clamp(cx, -S.HALF + 1, S.HALF - 1), z: clamp(cz, -S.HALF + 1, S.HALF - 1) }); e.air = 1; e.protT = 0; e.y = PLANE_Y; e.yaw = Math.atan2(-dx, -dz); }
  bcast({ type: 'aboard' });
  for (const t of teams()) brDrop(t);
  console.log(`  "${R.name}" classic: ${ents.filter(e => !e.away).length} players in ${R.brTeams} teams of ${R.size}`);
}
const planeMsg = () => { const p = R.plane; return { type: 'plane', x: rnd2(p.x), z: rnd2(p.z), dx: p.dx, dz: p.dz, y: p.y, v: p.v, t0: rnd2(p.t0), open: rnd2(p.open), end: rnd2(p.end), fall: [FALL_V, FALL_H, CHUTE_V, CHUTE_H, CHUTE_AT] }; };
const planeAt = t => { const p = R.plane, d = (t - p.t0) * p.v; return { x: p.x + p.dx * d, z: p.z + p.dz * d }; };
function brDrop(team) {                                                // where a squad of bots wants to land, and when it has to jump for that
  const p = R.plane, taken = teams().map(t => R.sq[t] && R.sq[t].dropP).filter(Boolean), c = POIS.map(q => { const t = (q[0] - p.x) * p.dx + (q[1] - p.z) * p.dz; return { q, t, off: Math.hypot(q[0] - p.x - p.dx * t, q[1] - p.z - p.dz * t) }; }).filter(o => o.off < 135);
  const n = o => taken.filter(q => q === o.q).length, low = Math.min(...c.map(n)), l = c.filter(o => n(o) === low), o =          // the emptiest places first
    l[(Math.random() * l.length) | 0]; if (!o) return;
  const sq = squadInfo(team); sq.dropP = o.q;
  let i = 0; for (const b of ents) if (b.bot && b.team === team && !b.away) { const s = landNear(o.q[0], o.q[1], 26) || o.q; b.drop = { x: s[0], z: s[1] }; b.jumpT = clamp(p.t0 + (o.t - Math.max(20, 95 - o.off * 0.5)) / p.v + i++ * 0.35, p.open + rand(0, 0.6), p.end - 0.5); }
}
function jump(e) {                                                     // out of the plane
  const p = planeAt(T); e.air = 2; e.x = clamp(p.x, -S.HALF + 1, S.HALF - 1); e.z = clamp(p.z, -S.HALF + 1, S.HALF - 1); e.y = PLANE_Y - 3; e.vx = R.plane.dx * 20; e.vz = R.plane.dz * 20; e.vy = -5; e.ep++; e.hist.length = 0; e.stT = T; e.airT = T;
  if (!e.bot) send(e, { type: 'jumped', x: rnd2(e.x), y: rnd2(e.y), z: rnd2(e.z), vx: rnd2(e.vx), vz: rnd2(e.vz), ep: e.ep });
}
function landed(e) { e.air = 0; e.vy = 0; e.protT = T + 1.5; e.y = groundAt(e); if (e.bot) { e.path = []; e.legKey = ''; e.lootT = 0; } }
function updateAir(dt) {
  const p = R.plane; if (!p) return;
  for (const e of ents) {
    if (!e.air || e.away || !e.alive) continue;
    if (e.air === 1) { const q = planeAt(T); e.x = q.x; e.z = q.z; e.y = PLANE_Y; e.speed = 0; e.hist.length = 0; if (T >= p.end) jump(e); }
    else if (!e.bot && T - e.stT > 1.5) { e.y -= (e.air === 3 ? CHUTE_V : FALL_V) * dt; if (e.y < S.heightAt(e.x, e.z) + CHUTE_AT) e.air = 3; if (e.y <= groundAt(e) + 0.1) landed(e); }       // its position updates stopped: come down anyway
  }
  if (T > p.end + 60) R.plane = null;
}
function botAir(b, dt) {
  const p = R.plane, q = R.sq[b.team], lead = ents.find(e => !e.bot && !e.away && e.alive && e.team === b.team);         // with a person in the squad: jump when they jump, land where they land
  if (b.air === 1) { if (T < p.open) return; if (lead ? lead.air !== 1 && T > lead.airT + 0.3 + (b.id % 4) * 0.35 : T >= b.jumpT) jump(b); return; }
  if (lead && T > (b.dropT || 0)) { b.dropT = T + 1; const s = landNear(lead.x, lead.z, 12) || landNear(lead.x, lead.z, 60); if (s && (!b.drop || Math.hypot(b.drop.x - lead.x, b.drop.z - lead.z) > 16)) b.drop = { x: s[0], z: s[1] }; }
  const g = groundAt(b), d = b.drop || { x: 0, z: -200 }, dx = d.x - b.x, dz = d.z - b.z, l = Math.hypot(dx, dz), H = b.air === 3 ? CHUTE_H : FALL_H, need = l / Math.max(1, (b.y - g - CHUTE_AT) / FALL_V * FALL_H + CHUTE_AT / CHUTE_V * CHUTE_H);
  if (b.air === 2 && (b.y - g < CHUTE_AT || need > 1.05)) b.air = 3;       // far to go: open early
  const s = Math.min(H, l * 0.9), k = Math.min(1, dt * 1.6); b.vx += ((l > 0.3 ? dx / l * s : 0) - b.vx) * k; b.vz += ((l > 0.3 ? dz / l * s : 0) - b.vz) * k; b.vy += ((b.air === 3 ? -CHUTE_V : -FALL_V) - b.vy) * Math.min(1, dt * (b.air === 3 ? 2.2 : 0.9));
  b.x = clamp(b.x + b.vx * dt, -S.HALF + 1, S.HALF - 1); b.z = clamp(b.z + b.vz * dt, -S.HALF + 1, S.HALF - 1); b.y += b.vy * dt; b.speed = Math.hypot(b.vx, b.vz); if (b.speed > 1) b.yaw += clamp(angDiff(b.yaw, Math.atan2(-b.vx, -b.vz)), -2 * dt, 2 * dt);
  if (b.y < 40) resolve(b); const g2 = groundAt(b); if (b.y <= g2 + 0.05) { b.y = g2; b.vx = b.vz = 0; landed(b); }
}
/* a squad with nobody standing is out (its knocked players die at once); the last one left wins */
function checkSquads() {
  if (state !== 'playing' || R.phase !== 'live' || R.inCheck) return;
  R.inCheck = true;
  try {
    const up = new Map(); for (const e of ents) { if (e.away) continue; up.set(e.team, (up.get(e.team) || 0) + (e.alive && !e.knocked ? 1 : 0)); }
    for (const t of teams()) if (!up.has(t) && !R.rank.has(t) && ents.some(e => e.team === t)) up.set(t, 0);
    const stand = [...up].filter(([, n]) => n > 0).length;
    for (const [t, n] of up) {
      if (n > 0 || R.rank.has(t) || !R.brIn.has(t)) continue;                // (somebody who came later and only watches is not a team)
      for (const e of ents) if (e.team === t && e.alive && e.knocked) die(e, e.knockedBy, false, false);
      const rank = stand + 1; R.rank.set(t, rank);
      const msg = { type: 'squad_out', team: t, rank, of: R.brTeams }; bcast(msg);
    }
    if (R.brTeams < 2) { if (!stand && !R.brDone) R.brDone = T + 3; return; }                    // practice alone
    if (stand <= 1) { if (!R.brDone) { for (const [t, n] of up) if (n > 0) R.rank.set(t, 1); R.phase = 'post'; for (const e of ents) { e.cook = null; e.heal = null; if (e.revive) cancelRevive(e); } R.brDone = T + 3.5; bcast({ type: 'winner', team: [...R.rank].find(q => q[1] === 1)?.[0] ?? -1 }); } }
    else if (!R.brDone && ![...up].some(([t, n]) => n > 0 && ents.some(e => !e.bot && !e.away && e.team === t))) R.brDone = T + 6;       // only bots are left: no need to watch them to the end
  } finally { R.inCheck = false; }
}
/* what someone who arrives in the middle of a match needs to see the world as it is (smoke clouds; Classic: zone, loot, round) */
function sendWorld(me) {
  if (state === 'lobby') return;
  if (tactical()) { if (R.zone) send(me, zoneMsg()); send(me, { type: 'round', r: R.round, sc: score.slice(), loot: R.loot.map(lootRow), box: R.crates || [], join: 1, post: R.phase !== 'live' ? 1 : 0, copt: COPT() }); if (R.plane) send(me, planeMsg()); }
  if (R.fires.length) send(me, { type: 'molos', list: R.fires.map(f => [rnd2(f.x), rnd2(f.y), rnd2(f.z), rnd2(T - f.t0), rnd2(f.end - f.t0)]) });
  if (R.smokes.length) send(me, { type: 'smokes', list: R.smokes.map(s => [rnd2(s.x), rnd2(s.y), rnd2(s.z), rnd2(T - s.t0), rnd2(s.end - s.t0)]) });
}

/* ================= MATCH ================= */
/* ---- the result of a match for Khelowar: everybody with an account who played in it, also those who left early ---- */
const sameAcct = (a, b) => !!a.acct && !!b.acct && a.acct.id === b.acct.id;      // one person in two windows is no real opponent
const playedFor = e => e.played + (e.away ? 0 : Math.max(0, T - e.since));
const statsOf = e => ({ acct: e.acct, team: e.team, kills: e.kills, botKills: e.botKills, hs: e.hs, dmg: e.dmg, deaths: e.deaths, botDeaths: e.botDeaths, seconds: Math.round(playedFor(e)), stayed: !e.away });
function reportMatch(ended) {                                    // ended = false: everybody left, so the match was given up
  const all = [...humans().filter(e => playedFor(e) > 0).map(statsOf), ...[...R.res.values()].filter(r => r.matchNo === R.matchNo && r.stats).map(r => ({ ...r.stats, stayed: false })), ...R.gone];
  const id = R.matchId, length = Math.round(T - R.matchT0); R.matchId = ''; R.gone = []; if (!id || !khelowar.on) return;
  party.played(all.filter(p => p.acct).map(p => p.acct));
  const won = t => (br() ? R.rank.get(t) === 1 : ended && score[t] > score[1 - t]);
  const mine = new Map();                                        // one line per account, also for somebody who left and came back
  for (const p of all) if (p.acct) { const o = mine.get(p.acct.id); if (!o) mine.set(p.acct.id, { ...p }); else { for (const k of ['kills', 'botKills', 'hs', 'dmg', 'deaths', 'botDeaths', 'seconds']) o[k] += p[k]; o.stayed = o.stayed || p.stayed; } }
  const list = [...mine.values()].map(p => ({
    id: p.acct.id, kills: p.kills - p.botKills, botKills: p.botKills, deaths: p.deaths, botDeaths: p.botDeaths, headshots: p.hs, damage: Math.round(p.dmg), place: br() ? R.rank.get(p.team) : undefined, score: br() ? undefined : [score[p.team], score[1 - p.team]], seconds: Math.min(p.seconds, length), won: won(p.team),
    finished: (ended && p.stayed) || (br() && R.rank.has(p.team)),                       // Classic: you are done when your squad is out, you do not have to watch the rest
    real: all.some(q => q.team !== p.team && !sameAcct(p, q)) }));
  const room = R;
  khelowar.sendMatch({ match: id, mode: R.mode, map: R.map, size: teamSize(), places: br() ? R.brTeams : undefined, players: list }).then(got => inRoom(room, () => { for (const g of got) if (g.xp > 0) for (const e of humans()) if (e.acct && e.acct.id === g.id) send(e, { type: 'xp', xp: g.xp }); })).catch(e => console.log('  Khelowar: ' + e.message));
}
function startMatch() {
  resetBrain(); grenades.length = 0; state = 'playing'; matchLeft = MATCH_TIME; score[0] = score[1] = 0; R.matchNo++; R.matchId = crypto.randomUUID(); R.matchT0 = T; R.gone = []; R.res.clear(); R.smokes = []; R.fires = []; R.loot = []; R.crates = []; R.zone = null; R.round = 0; R.phase = 'live';
  for (const e of ents) e.away = false;
  R.plane = null; R.brDone = 0; R.brT = T; R.rank = new Map(); balanceBots();
  for (const e of ents) { e.kills = e.deaths = e.botKills = e.botDeaths = e.hs = e.dmg = e.played = 0; e.since = T; e.alive = false; if (!e.bot) e.weapon = loadout[0]; }
  if (br()) { bcast({ type: 'start', lo: loadout, mode: R.mode, size: R.size, copt: COPT() }); bcast(rosterMsg()); startBR(); broadcastRooms(); return; }
  if (tactical()) { bcast({ type: 'start', lo: loadout, mode: R.mode, copt: COPT() }); bcast(rosterMsg()); startRound(); broadcastRooms(); return; }
  formation();                                                       // squad formation: each team starts side by side at its base
  bcast({ type: 'start', lo: loadout, mode: R.mode }); bcast(rosterMsg()); broadcastRooms();
}
function toLobby() {
  if (state === 'playing') reportMatch(false);
  for (const e of ents) { e.cook = null; e.knocked = false; e.heal = null; e.revive = null; e.reviver = null; e.rl = null; e.inv = null; e.air = 0; }
  R.plane = null; grenades.length = 0; state = 'lobby'; score[0] = score[1] = 0; R.loot = []; R.crates = []; R.smokes = []; R.fires = []; R.zone = null;
  for (let i = ents.length - 1; i >= 0; i--) if (ents[i].bot) ents.splice(i, 1);
  for (const e of ents) { e.alive = false; e.away = false; e.hist.length = 0; } fixTeams();                       // (people who joined in the middle of a match may have been put into a full squad)
  if (R.auto) { R.closing = true; return; }                     // a room made by START has no lobby to go back to: closeRoom() sends everybody home
  bcastRoom(lobbyMsg(true)); broadcastRooms();
}
function endMatch() {
  if (state !== 'playing') return;
  reportMatch(true);
  state = 'ended'; endT = INTERMISSION; grenades.length = 0; for (const e of ents) e.cook = null;
  bcast({ type: 'end', sc: score.slice(), next: INTERMISSION, br: br() ? { of: R.brTeams, rank: [...R.rank] } : undefined }); broadcastRooms();
}

/* what somebody who watches this bot sees: it aims down the sights at an enemy it can see and that is not right in front of it (1 = third person, 2 = aiming, 4.. = grenade in the hand; people send theirs) */
const botView = b => b.visible && b.target && b.reactT <= 0 && !WBY[b.weapon]?.melee && !b.knocked && !b.air && b.speed < 5.5 && Math.hypot(b.target.x - b.x, b.target.z - b.z) > (b.weapon === 'sniper' ? 12 : 16) ? 2 : 0;
function tick(dt) {
  if (state === 'lobby') { if (R.auto && !R.closing && humans().length) { const all = !dropHolds(); if (((R.wait -= dt) <= 0 && (all || R.wait < -5)) || (R.soon && all)) startMatch(); } return; }          // (a party that is still on its way gets 5 seconds more)
  if (!players().length) { if (!humans().length && R.res.size) return; toLobby(); return; }     // nobody left but someone may be reconnecting: freeze the match for a while
  // (otherwise: everybody left the match, so it ends; the room and anyone in its lobby stay)
  T += dt;
  const C = tactical(), BR = br();
  if (state === 'playing' && C && !BR && R.phase === 'post') {             // Classic: pause between rounds, then the next round (or the end)
    R.phaseT -= dt;
    if (R.phaseT <= 0) { if (score[0] >= CLASSIC_WIN || score[1] >= CLASSIC_WIN) endMatch(); else startRound(); }
  }
  if (state === 'playing') {
    if (BR) { matchLeft = Math.max(0, R.brEnd - T); updateAir(dt); if (R.brDone && T >= R.brDone) endMatch(); }
    else if (C) matchLeft = R.phase === 'live' ? Math.max(0, R.roundEnd - T) : Math.max(0, R.phaseT); else matchLeft -= dt;
    for (const e of ents) {
      if (e.away) continue;
      if (!e.alive) { if (!C) { e.respawnT -= dt; if (e.respawnT <= 0) respawn(e); } continue; }   // Classic: no respawn inside a round
      if (e.cook !== null && T - e.cook >= NADE_TOTAL) { dropCooking(e); grenades[grenades.length - 1].fuse = 0.02; }   // held too long: it explodes in your hand
      if (e.rl && T >= e.rl.end) finishReload(e);
      if (e.heal && T >= e.heal.end) finishHeal(e);
      if (e.revive) updateRevive(e);
      if (e.knocked && !e.reviver) { e.khp -= KNOCK_HP / BLEED_T * (1 + 0.5 * (e.knockN - 1)) * dt; if (e.khp <= 0) { die(e, e.knockedBy, false, false); continue; } }   // bleeding out (faster every time you go down)
      if (!e.knocked && !e.air && (!C || R.phase === 'live')) stepSound(e, dt);
      if (!C && T - e.lastDamageT > 6 && e.hp < 100) e.hp = Math.min(100, e.hp + 10 * dt);       // Quick Fight: health comes back by itself (bots too)
      if (e.bot) updateBot(e, dt); else if (tactical()) autoPick(e);
    }
    if (C && R.phase === 'live') updateZone(dt);
    if (R.marks !== false && !BR && (!C || R.phase === 'live')) radar(dt);
    if (T >= (R.pruneT || 0)) { R.pruneT = T + 1; for (const team of teams()) for (const [k, o] of R.intel[team]) if (T - o.t > INTEL_LIFE) R.intel[team].delete(k); }
    updateGrenades(dt); updateFires(dt);
    if (R.smokes.length && R.smokes[0].end <= T) R.smokes = R.smokes.filter(s => s.end > T);
    if (!C && matchLeft <= 0) endMatch();
    if (C && !BR && R.phase === 'live' && T >= R.roundEnd) timeUpRound();
  } else {
    endT -= dt; if (endT <= 0) toLobby();
  }
  if (state === 'playing') for (const e of ents) {               // humans whose updates stalled (bad upload): carry on along their last velocity for a moment
    if (e.bot || e.away || !e.alive || e.air || e.stEp !== e.ep || e.speed < 0.3) continue;
    const gap = T - e.stT; if (gap <= EXTRAP_FROM || gap > EXTRAP_TO) continue;
    const k = dt * Math.min(1, 9 / e.speed);                    // never faster than a sprint
    e.x = clamp(e.x + e.vx * k, -S.HALF + 0.4, S.HALF - 0.4); e.z = clamp(e.z + e.vz * k, -S.HALF + 0.4, S.HALF - 0.4); resolve(e);
  }
  for (const e of ents) { const lo = e.lean * LEAN_HIT; e.hist.push({ t: T, x: e.x + Math.cos(e.yaw) * lo, y: e.y, z: e.z - Math.sin(e.yaw) * lo }); if (e.hist.length > 40) e.hist.shift(); }
  const live = ents.filter(e => !e.away);                      // players sitting in the lobby are not part of the world
  if (BR) { score[0] = live.filter(e => e.alive).length; score[1] = new Set(live.filter(e => e.alive).map(e => e.team)).size; }          // Classic: the two score fields carry "players alive" and "squads left"
  const snap = S.packSnap(T, Math.max(0, matchLeft), score, live.map(e =>                                 // binary, 27 bytes a player (see shared.js)
    [e.id, e.x, e.y, e.z, e.yaw, e.knocked ? e.khp : e.hp, e.alive ? 1 : 0, e.prone ? 2 : e.crouch ? 1 : 0, e.kills, e.deaths, e.speed, e.ep, e.lean, e.pitch, WIDX[e.weapon] | 0, T < e.protT ? 1 : 0,
      (e.knocked ? 1 : 0) | (e.reviver ? 2 : 0) | (e.heal ? 4 : 0) | (e.revive ? 8 : 0), e.air, e.bot ? botView(e) : e.view, e.bot ? (gunLoot(e) ? e.inv.mag[e.weapon] ?? 255 : 255) : e.am]),          // flags: 1 knocked, 2 being revived, 4 healing, 8 reviving someone
    grenades.map(g => [g.id, g.x, g.y, g.z, g.kind === 'smoke' ? 1 : g.kind === 'molo' ? 2 : 0]));
  const now = Date.now();
  for (const e of live) {
    const w = e.ws; if (!w || w.readyState !== 1) continue;
    const q = w.bufferedAmount; if (q >= SNAP_BACKLOG) continue;
    if (q > SNAP_SLOW) w.slowUntil = now + 5000;                // falling behind: half rate (15 a second) for a while
    if (w.slowUntil > now && tickNo % 2) continue;
    w.send(snap);
  }
}
let lastT = Date.now(), tickNo = 0;
setInterval(() => { const n = Date.now(); const dt = Math.min((n - lastT) / 1000, 0.1); lastT = n; tickNo++; for (const room of rooms.values()) { inRoom(room, () => tick(dt)); if (room.closing) closeRoom(room); } }, TICK * 1000);
setInterval(() => {                                            // forget seats nobody came back for; close rooms that stayed empty
  const now = Date.now();
  for (const room of [...rooms.values()]) {
    for (const [tok, rec] of room.res) if (rec.until < now) { room.res.delete(tok); if (rec.stats && rec.matchNo === room.matchNo) room.gone.push({ ...rec.stats, stayed: false }); }
    if (!room.res.size && !room.ents.some(e => !e.bot)) { inRoom(room, () => { if (state === 'playing') reportMatch(false); }); rooms.delete(room.id); console.log(`  room #${room.id} closed`); }
  }
}, 2000);
setInterval(broadcastRooms, 3000);                             // keeps the 'time left' of running matches fresh on the room list

/* ================= CONNECTIONS ================= */
// heartbeat: drop half-open connections (phone locked, Wi-Fi dropped) so ghost players don't hold slots or the leader role.
// The pings carry the send time, so every pong also measures the round trip (ws.rtt, seconds): it limits how far back lag compensation may rewind.
setInterval(() => {
  const now = Date.now();
  for (const ws of wss.clients) {
    if (now - ws.lastPong > 25000) { ws.terminate(); continue; }
    try { ws.ping(String(now)); } catch (e) {}
  }
}, 2000);

/* people in each team, with the places kept for somebody who is coming (call inside inRoom) */
function teamCount() { const cnt = teams().map(() => 0); for (const h of [...humans(), ...R.res.values(), ...R.hold.values()]) if (h.team in cnt) cnt[h.team]++; return cnt; }
function dropHolds() { const now = Date.now(); for (const [id, h] of R.hold) if (h.until < now) R.hold.delete(id); return R.hold.size; }
/* a team where n people who belong together all fit, or -1: the emptier one of two, in Classic a squad that has people already if it still has room */
function teamFor(n) {
  const cnt = teamCount(), fits = teams().filter(t => cnt[t] + n <= teamSize()); if (!fits.length) return -1;
  return br() ? fits.find(t => cnt[t] > 0) ?? fits[0] : fits.sort((a, b) => cnt[a] - cnt[b])[0];
}
/* join `conn` to `room` (call inside inRoom). Returns false when the room is full.
   `rec` = the seat this browser held before a reload / dropped connection: it gets the same team, kills and deaths back. */
function joinRoom(conn, room, asLeader, rec) {
  dropHolds(); const held = conn.acct && R.hold.get(conn.acct.id); if (held) R.hold.delete(conn.acct.id);
  if (!rec && !held && humans().length + R.res.size + R.hold.size >= MAX_HUMANS) { conn.ws.send(JSON.stringify({ type: 'err', text: 'That room is full' })); return false; }
  let name = rec && !conn.acct ? rec.name : conn.name; const taken = new Set(ents.map(e => e.name)), base = name; let k = 2; while (taken.has(name)) name = base.slice(0, 11) + k++;
  const cnt = teamCount(), old = rec || held;
  const me = mkEnt(name, old && old.team < cnt.length ? old.team : freeTeam(cnt), false); me.ws = conn.ws; me.acct = conn.acct; me.since = T; me.away = state === 'ended'; ents.push(me);   // the team with fewer people (Blue when equal), in Classic the first squad with room; it can be changed in the lobby
  if (rec) {
    me.join = rec.join;
    if (rec.matchNo === R.matchNo) { me.kills = rec.kills; me.deaths = rec.deaths; if (rec.stats) { me.botKills = rec.stats.botKills; me.botDeaths = rec.stats.botDeaths; me.hs = rec.stats.hs; me.dmg = rec.stats.dmg; me.played = rec.stats.seconds; } if (loadout.includes(rec.weapon)) me.weapon = rec.weapon; }
  }
  conn.room = room; conn.me = me; if (asLeader || R.leaderId < 0 || (rec && rec.leader)) R.leaderId = me.id; ensureLeader();
  sendWelcome(me);
  if (state === 'playing') {                                       // join a running match as a teammate (Classic: you watch until the next round)
    balanceBots(); sendWorld(me); if (!tactical()) respawn(me); bcast(rosterMsg()); bcastRoom(lobbyMsg()); checkRound();
  }
  else bcastRoom(lobbyMsg());
  console.log(`${rec ? '~' : '+'} ${me.name} ${rec ? 'came back to' : 'joined'} "${room.name}" #${room.id} — ${humans().length}/${MAX_HUMANS}${me.id === R.leaderId ? ' (leader)' : ''}`);
  broadcastRooms();
  return true;
}
function sendWelcome(me) { send(me, { type: 'welcome', id: me.id, team: me.team, state, tl: rnd2(matchLeft), sc: score, t: rnd2(T), target: TARGET, next: Math.max(0, rnd2(endT)), leader: R.leaderId, lo: loadout, bots: R.bots, marks: R.marks !== false, map: R.map, mode: R.mode, size: R.size, copt: COPT(), auto: R.auto ? 1 : 0, wait: Math.max(0, rnd2(R.wait)), room: { id: R.id, name: R.name } }); }
/* take a member out of its room (closed tab, "leave lobby"). The last one out closes the room. */
function removeMember(conn, keepSeat) {
  const room = conn.room; if (!room) return;
  inRoom(room, () => {
    if (room.auto && state === 'lobby') keepSeat = false;       // still looking for people: nothing to come back to
    const i = ents.indexOf(conn.me); if (i >= 0) ents.splice(i, 1);
    const me = conn.me, stats = me && state === 'playing' && playedFor(me) > 0 ? statsOf(me) : null;
    if (stats && !(keepSeat && conn.token)) room.gone.push({ ...stats, stayed: false });
    if (keepSeat && conn.token && me) room.res.set(conn.token, { name: me.name, team: me.team, kills: me.kills, deaths: me.deaths, weapon: me.weapon, join: me.join, leader: R.leaderId === me.id, stats, matchNo: room.matchNo, until: Date.now() + REJOIN_GRACE * 1000 });   // reload / dropped connection: hold the seat
    console.log(`- ${conn.me.name} left "${room.name}" #${room.id} — ${humans().length}/${MAX_HUMANS}`);
    if (!humans().length) {
      if (room.res.size) { R.leaderId = -1; return; }          // someone may be coming back: keep the room (and freeze the match) for the grace period
      if (state === 'playing') reportMatch(false);
      rooms.delete(room.id); console.log(`  room #${room.id} closed`); return;
    }
    ensureLeader();
    if (me && me.inv && me.alive && state === 'playing') dropAll(me);       // Classic: what they carried stays in the world
    if (me && me.revive) cancelRevive(me);
    for (const e of ents) if (e.revive && e.revive.t === me) cancelRevive(e);
    if (state !== 'lobby') { balanceBots(); bcast(rosterMsg()); }
    bcastRoom(lobbyMsg());
    if (state !== 'lobby' && !players().length) toLobby();     // the last player left the match: it is over
    else checkRound();
  });
  conn.room = null; conn.me = null; broadcastRooms();
}

/* ---- START on the home screen: into a room of this mode that has a place left, or into a new one. Only rooms made by START: a custom room belongs to its leader ---- */
function quickPlay(conn, m) {
  const M = (typeof m.mode === 'string' && MODE[m.mode]) || MODES[0], map = M.maps.includes(m.map) ? m.map : null, size = M.sizes.includes(m.size) ? m.size : M.sizes[M.sizes.length - 1];
  const no = text => conn.ws.send(JSON.stringify({ type: 'err', text }));
  save(); const mine = conn.acct && [...rooms.values()].find(r => r.hold.has(conn.acct.id) && !r.closing && r.state !== 'ended');          // the leader of your party kept a place for you
  if (mine) { inRoom(mine, () => { if (joinRoom(conn, mine, false) && state === 'lobby' && humans().length >= MAX_HUMANS) startMatch(); }); return; }
  if (m.party) return no('Your party is not looking for a match any more.');
  const g = conn.acct && party.group(conn.acct.id), ids = g && g.ids ? g.ids : [], n = 1 + ids.length; if (g && g.error) return no(g.error);
  if (n > (M.br ? size : TEAM_SIZE)) return no(`Your party of ${n} is too big for this team size.`);
  const take = room => {                                         // you and everybody in your party, in one team (call inside inRoom)
    const team = teamFor(n), until = Date.now() + HOLD * 1000; if (team < 0) return false;
    if (ids.length) for (const id of [conn.acct.id, ...ids]) R.hold.set(id, { team, until });
    if (!joinRoom(conn, room, !humans().length)) return false;
    if (ids.length && state === 'lobby') R.wait = Math.max(R.wait, 6);
    party.go(conn.acct && conn.acct.id, ids, { mode: R.mode, size: R.size, map: R.map }); return true;
  };
  const count = r => r.ents.filter(e => !e.bot).length + r.res.size + r.hold.size;
  const open = [...rooms.values()].filter(r => r.auto && !r.closing && r.mode === M.id && r.size === size && (!map || r.map === map) && count(r) + n <= MAX_HUMANS && inRoom(r, () => teamFor(n)) >= 0 &&
    (r.state === 'lobby' || (r.state === 'playing' && M.late && (M.oneLife || r.matchLeft > 45)))).sort((a, b) => count(b) - count(a))[0];          // the fullest one first, so people meet each other
  if (open) { inRoom(open, () => { if (take(open) && state === 'lobby' && humans().length >= MAX_HUMANS) startMatch(); }); if (conn.room) return; }
  if (rooms.size >= MAX_ROOMS) return no(`All ${MAX_ROOMS} rooms are in use right now. Try again in a few minutes.`);
  const room = mkRoom(M.name); Object.assign(room, { auto: true, mode: M.id, size, map: map || (M.maps.includes(m.show) ? m.show : M.maps[0]), wait: M.wait || (ids.length ? PARTY_WAIT : 0), soon: !M.wait }); rooms.set(room.id, room);      // show = the map the player has on the home screen: its files are there already
  inRoom(room, () => { if (!take(room)) rooms.delete(room.id); else if (!room.wait) startMatch(); });
}
/* the leader of a party pressed CANCEL: the others stop looking too */
function callBack(room, ids) {
  for (const id of ids) room.hold.delete(id);
  for (const ws of wss.clients) if (ws.conn && ws.conn.room === room && ws.conn.acct && ids.includes(ws.conn.acct.id)) { removeMember(ws.conn); if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'home' })); }
}
/* the match of a START room is over: everybody goes back to the home screen */
function closeRoom(room) {
  for (const ws of wss.clients) if (ws.conn && ws.conn.room === room) { removeMember(ws.conn); if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'home' })); }
  rooms.delete(room.id);
}

wss.on('connection', (ws, req) => {
  ws.lastPong = Date.now(); ws.rtt = null;
  ws.on('pong', data => {
    const now = Date.now(), sent = +String(data); ws.lastPong = now;
    if (Number.isFinite(sent) && sent > 0 && now >= sent) { const s = Math.min((now - sent) / 1000, 2); ws.rtt = ws.rtt == null ? s : ws.rtt + (s - ws.rtt) * 0.3; }
  });
  if (req.url.split('?')[0] === '/party') return party.connect(ws, req);          // the quiet connection for friends and parties
  const conn = { ws, acct: khelowar.player(req), name: null, room: null, me: null }; ws.conn = conn;
  ws.on('message', (raw, isBinary) => {
    if (isBinary) {                                           // the only binary message: your position, 30 a second (see packSt in shared.js)
      if (!conn.room || !conn.me) return;
      const m = S.unpackSt(new DataView(raw.buffer, raw.byteOffset, raw.byteLength)); if (m) inRoom(conn.room, () => roomMsg(conn, m));
      return;
    }
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (!m || typeof m.type !== 'string') return;
    if (m.type === 'ping') { if (Number.isFinite(m.c) && ws.readyState === 1) ws.send(JSON.stringify({ type: 'pong', c: m.c })); return; }      // the client measures its ping (shown in the HUD)
    if (m.type === 'hello') {                                 // name entered: show the room list
      if (conn.name) return;
      conn.name = conn.acct ? conn.acct.name : String(m.name || 'Player').replace(/[^\w \-.]/g, '').trim().slice(0, 14) || 'Player';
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
      else if (m.type === 'play') quickPlay(conn, m);
      else if (m.type === 'create_room') {
        if (rooms.size >= MAX_ROOMS) { ws.send(JSON.stringify({ type: 'err', text: `All ${MAX_ROOMS} rooms are in use right now. Try again in a few minutes.` })); return; }
        const room = mkRoom(`${conn.name}'s room`); rooms.set(room.id, room);
        inRoom(room, () => { if (!joinRoom(conn, room, true)) rooms.delete(room.id); });
      } else if (m.type === 'join_room') {
        const room = rooms.get(m.room); if (!room) { ws.send(JSON.stringify({ type: 'err', text: 'That room no longer exists' })); ws.send(JSON.stringify(roomsMsg())); return; }
        inRoom(room, () => joinRoom(conn, room, false));
      }
      return;
    }
    if (m.type === 'leave_room' || (m.type === 'leave_game' && conn.room.auto)) { const room = conn.room; removeMember(conn); if (room.auto && room.state === 'lobby' && conn.acct) callBack(room, party.followers(conn.acct.id)); ws.send(JSON.stringify(roomsMsg())); return; }
    inRoom(conn.room, () => roomMsg(conn, m));
  });
  ws.on('close', () => { if (conn.room) removeMember(conn, true); });
  ws.on('error', () => {});
});

/* messages from a member of the current room (call inside inRoom) */
function roomMsg(conn, m) {
  const me = conn.me;
  if (R.auto && /^(set_|start_match)/.test(m.type)) return;                 // nobody is the leader of a room made by START
  if (m.type === 'voice') { const on = !!m.on; if (!!me.voice !== on) { me.voice = on; bcastRoom(lobbyMsg()); } return; }                 // joined / left the voice chat (the audio itself goes peer-to-peer)
  if (m.type === 'rtc') {                                   // WebRTC signalling (offer / answer / ICE) relayed to one person in the same lobby
    const to = ents.find(e => !e.bot && e.id === m.to && e.ws);
    if (to && to !== me && m.data && typeof m.data === 'object') send(to, { type: 'rtc', from: me.id, data: m.data });
    return;
  }
  if (m.type === 'st') {
    if (me.away || !me.alive || (m.ep & 0xffff) !== (me.ep & 0xffff)) return;      // binary updates carry ep in 16 bits
    if (me.air === 1) { me.yaw = Number.isFinite(m.yaw) ? m.yaw : 0; me.stT = T; return; }                           // in the plane: the plane decides where you are
    const air = m.c >> 2 & 3; me.view = m.c >> 4 & 15; me.am = m.am ?? 255; m.c &= 3;
    const n = [m.x, m.y, m.z, m.yaw, m.pitch, m.vx, m.vz]; if (!n.every(Number.isFinite)) return;
    me.x = clamp(m.x, -S.HALF + 0.4, S.HALF - 0.4); me.z = clamp(m.z, -S.HALF + 0.4, S.HALF - 0.4); me.y = clamp(m.y, 0, 300);
    me.yaw = m.yaw; me.pitch = clamp(m.pitch, -1.5, 1.5); me.vx = m.vx; me.vz = m.vz; me.speed = Math.hypot(m.vx, m.vz);
    const pose = me.knocked ? 2 : m.c === 2 ? 2 : m.c ? 1 : 0; me.crouch = pose > 0; me.prone = pose === 2; me.h = POSE_H[pose];       // c: 0 standing, 1 crouching, 2 prone (knocked = always on the ground)
    me.lean = Number.isFinite(m.l) && !me.knocked ? clamp(m.l, -1, 1) : 0;
    if (me.air) { if (!air) landed(me); else if (air === 3) me.air = 3; }                                            // parachute open / feet on the ground
    me.stT = T; me.stEp = me.ep;                              // when the last position update came (stalls get extrapolated in tick)
  } else if (m.type === 'fire') { if (!me.away) onFire(me, m); }
  else if (m.type === 'set_mode') {                         // leader picks Quick Fight (TDM), Round Based or Classic (battle royale)
    if (state !== 'lobby' || leader() !== me) return;
    if (typeof m.mode !== 'string' || !MODE[m.mode]) return;
    const was = br(); R.mode = m.mode; modeChanged(was);
    const on = MODE[R.mode].maps; if (!on.includes(R.map)) { const prev = R.lastMap; R.lastMap = R.map; R.map = on.includes(prev) ? prev : on[0]; S.setMap(R.map); }          // not a map of this mode: back to the last one that is
    bcastRoom(lobbyMsg()); broadcastRooms();
  }
  else if (m.type === 'pick') {                             // Classic: pick up the item with this id (must be within reach)
    if (!me.inv || me.away || !me.alive || me.knocked || me.air || state !== 'playing') return;
    const it = R.loot.find(i => i.id === m.id);
    if (it && Math.hypot(it.x - me.x, it.z - me.z) <= PICK_DIST && Math.abs(it.y - me.y) < 2.2) pickUp(me, it);
  }
  else if (m.type === 'jump') { if (state === 'playing' && !me.away && me.alive && me.air === 1 && R.plane && T >= R.plane.open) jump(me); }
  else if (m.type === 'heal') { if (!me.away && !me.air && state === 'playing' && !startHeal(me, m.k)) send(me, { type: 'healed', k: null }); }
  else if (m.type === 'heal_cancel') cancelHeal(me);
  else if (m.type === 'revive_start') { if (!me.away && state === 'playing' && !startRevive(me, ents.find(e => e.id === m.id))) send(me, { type: 'rv_end', a: me.id, v: m.id | 0 }); }
  else if (m.type === 'revive_stop') cancelRevive(me);
  else if (m.type === 'set_team') {                         // the leader puts people into teams; in Classic everybody may also choose their own squad
    if (state !== 'lobby') return;
    const p = humans().find(h => h.id === m.id), t = m.team | 0; if (leader() !== me && !(br() && p === me)) return;
    if (!p || t < 0 || t >= teams().length || p.team === t || humans().filter(h => h.team === t).length >= teamSize()) return;
    p.team = t; bcastRoom(lobbyMsg());
  }
  else if (m.type === 'set_size') {                         // Classic: alone, in twos or in fours
    if (state !== 'lobby' || leader() !== me || !MODE[R.mode].sizes.includes(m.n) || R.size === m.n) return;
    R.size = m.n; if (br()) fixTeams(true); bcastRoom(lobbyMsg()); broadcastRooms();
  }
  else if (m.type === 'set_leader') {                       // the leader hands the crown to someone else in the room
    if (leader() !== me) return;
    const p = humans().find(h => h.id === m.id); if (!p || p === me) return;
    R.leaderId = p.id; console.log(`> ${me.name} made ${p.name} leader of "${R.name}"`); bcastRoom(lobbyMsg()); broadcastRooms();
  }
  else if (m.type === 'wpn') {                              // pick a weapon from the leader's loadout (also allowed while dead: you respawn with it). Classic: one you carry
    if (state !== 'playing' || typeof m.w !== 'string' || !WBY[m.w] || me.weapon === m.w) return;
    if (me.inv ? owns(me, m.w) && !me.knocked : loadout.includes(m.w)) { me.weapon = m.w; me.wpnReady = T + 0.4; me.rl = null; if (me.heal) cancelHeal(me); }
  }
  else if (m.type === 'set_weapons') {                      // leader chooses which weapons the match allows (at least one). Classic: which weapons lie on the ground
    if (state !== 'lobby' || leader() !== me || !Array.isArray(m.list)) return;
    const l = PICKABLE.filter(id => m.list.includes(id));
    if (l.length) { loadout = l; bcastRoom(lobbyMsg()); }
  }
  else if (m.type === 'set_bots') {                         // leader decides whether empty slots / the enemy team are filled with bots
    if (state !== 'lobby' || leader() !== me) return;
    R.bots = !!m.on; bcastRoom(lobbyMsg()); broadcastRooms();
  }
  else if (m.type === 'set_map') {                          // leader picks the map for the next match
    if (state !== 'lobby' || leader() !== me || !MAP_IDS.includes(m.map) || R.map === m.map) return;
    const was = br(), fits = id => MODE[id].maps.includes(m.map);
    if (!fits(R.mode)) { const prev = R.lastMode, next = prev && fits(prev) ? prev : (MODES.find(q => fits(q.id)) || {}).id; if (!next) return; R.lastMode = R.mode; R.mode = next; modeChanged(was); }          // the mode is not played there: back to the last one that is
    R.lastMap = R.map; R.map = m.map; S.setMap(R.map); console.log(`> ${me.name} chose the map ${MAP_INFO[R.map].name} in "${R.name}"`); bcastRoom(lobbyMsg()); broadcastRooms();
  }
  else if (m.type === 'set_marks') {                        // leader decides whether enemies get a marker above their head
    if (state !== 'lobby' || leader() !== me) return;
    R.marks = !!m.on; bcastRoom(lobbyMsg());
  }
  else if (m.type === 'reload') {                          // started reloading: everybody sees the reload animation (Quick Fight: the ammo itself is counted by the client)
    if (me.away || !me.alive || me.knocked || T - (me.lastRl || -9) < 0.4) return;
    if (gunLoot(me)) { startReload(me, clamp(+m.t || 2, 0.5, 6)); return; }
    me.lastRl = T; bcast({ type: 'rl', id: me.id, t: clamp(+m.t || 2, 0.5, 6) });
  }
  else if (m.type === 'nade_start') { if (!me.away) onNadeStart(me); }
  else if (m.type === 'nade_cancel') onNadeCancel(me);
  else if (m.type === 'nade') { if (!me.away) onNade(me, m); }
  else if (m.type === 'mark') { if (!me.away) onMark(me, m); }
  else if (m.type === 'start_match') { if (state === 'lobby' && leader() === me) { console.log(`> ${me.name} started a match in "${R.name}"`); startMatch(); } }
  else if (m.type === 'leave_game') {                       // back to the room's lobby while the match goes on (stats are kept)
    if (me.away || state === 'lobby') return;
    if (me.inv && me.alive && state === 'playing') dropAll(me);
    if (me.revive) cancelRevive(me); for (const e of ents) if (e.revive && e.revive.t === me) cancelRevive(e);
    me.cook = null; me.alive = false; me.knocked = false; me.heal = null; me.played = playedFor(me); me.away = true; me.hist.length = 0;
    if (state === 'playing') { balanceBots(); bcast(rosterMsg()); }
    send(me, lobbyMsg(true)); bcastRoom(lobbyMsg());
    if (!players().length) toLobby();                        // that was the last player in the match: it ends
    else checkRound();
    broadcastRooms();
  }
  else if (m.type === 'join_match') {                       // lobby -> straight back into the running match with your old kills/deaths (Classic: from the next round)
    if (!me.away || state !== 'playing') return;
    me.away = false; me.since = T; sendWelcome(me); balanceBots(); sendWorld(me); if (!tactical()) respawn(me); bcast(rosterMsg()); bcastRoom(lobbyMsg()); broadcastRooms(); checkRound();
  }
}

server.listen(PORT, '0.0.0.0', () => {
  for (const id of MAP_IDS) { S.setMap(id); lootSpots(); campSpots(); windows(); } S.setMap(MAP_IDS[0]);      // work out where Classic loot can lie on every map now (~1 s), not when the first round starts
  console.log('\n  MINI TDM server running\n');
  console.log(`  This computer :  http://localhost:${PORT}`);
  if (httpsServer) httpsServer.listen(HTTPS_PORT, '0.0.0.0');
  for (const list of Object.values(os.networkInterfaces()))
    for (const i of list || []) if (i.family === 'IPv4' && !i.internal) console.log(`  Other devices :  http://${i.address}:${PORT}   (same Wi-Fi / LAN)`);
  if (httpsServer) { console.log(`\n  Voice chat needs a secure page: http://localhost:${PORT} works on this computer; on other devices open the https address below`); console.log('  (the browser warns about the certificate once: Advanced -> Proceed)');
    console.log(`  Voice (https)  :  https://localhost:${HTTPS_PORT}`); for (const ip of lanIps()) console.log(`  Voice (https)  :  https://${ip}:${HTTPS_PORT}`); }
  console.log(`\n  Up to ${MAX_ROOMS} lobbies at once (change with MAX_ROOMS=n), 8 players each (4 per team). Whoever creates a lobby is its leader: they pick the teams and weapons, can hand over the crown, and start the match.\n  Empty squad slots and the whole enemy team are bots.\n`);
});
