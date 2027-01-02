'use strict';
/* Login with Khelowar, for a Node.js game. No packages needed (Node 18 or newer). To use it in another game, copy this file and:
     const khelowar = require('./khelowar.js')(process.env.KHELOWAR_KEY);
     if (khelowar.handle(req, res)) return;            // first line of the http handler: answers /auth/login, /auth/callback, /auth/me, /auth/profile and /auth/logout
     const who = khelowar.player(req);                 // { id, name } or null. Also works with the request of a WebSocket connection
     khelowar.sendMatch({ match, mode, players });     // after a match: resolves to [{ id, xp }]
   In the browser, GET /auth/profile gives the player's own level, totals and matches in this game (?mode= for one mode, ?before= for older ones).
     khelowar.friends(id, { do, name });               // the player's friends and requests, after changing something if `do` is given. null = no answer
   The key comes from the game's page in the Khelowar admin panel. Without a key everything here is off and the game works as before.
   KHELOWAR_URL is only for testing with a hub on your own computer. */
const crypto = require('crypto');

const SESSION_DAYS = 7, STATE_MINUTES = 30;              // the state has to last while somebody signs in to Google and picks a name
const b64 = s => Buffer.from(s).toString('base64url');
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const wait = ms => new Promise(r => setTimeout(r, ms).unref());

module.exports = function khelowar(key, hub = process.env.KHELOWAR_URL || 'https://khelowar.com') {
  key = String(key || '').trim(); hub = hub.replace(/\/+$/, '');
  const gameId = (/^kh_([a-f0-9]{24})_[\w-]{43}$/.exec(key) || [])[1], on = !!gameId;
  if (key && !on) console.log('  Khelowar login: OFF, KHELOWAR_KEY is not a complete key. Copy it again from the admin panel.');

  const secure = hub.startsWith('https:');                // a live hub means a live game on https. __Host- cookies cannot be set by other subdomains
  const COOKIE = (secure ? '__Host-' : '') + 'khelowar_player', STATE = (secure ? '__Host-' : '') + 'khelowar_state';
  const cookie = (name, value, maxAge) => `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
  const readCookie = (req, name) => { for (const c of String(req.headers.cookie || '').split(';')) { const i = c.indexOf('='); if (i > 0 && c.slice(0, i).trim() === name) return c.slice(i + 1).trim(); } return ''; };

  /* the login cookie: who it is + until when, signed with a secret made from the key. A new key therefore signs everybody out */
  const signKey = on ? crypto.createHmac('sha256', key).update('login cookie').digest() : null;
  const sign = body => crypto.createHmac('sha256', signKey).update(body).digest('base64url');
  const pack = p => { const body = b64(JSON.stringify({ id: p.id, name: p.name, exp: Date.now() + SESSION_DAYS * 864e5 })); return body + '.' + sign(body); };
  function player(req) {
    if (!on) return null;
    const [body, sig] = readCookie(req, COOKIE).split('.'); if (!body || !sig || !same(sig, sign(body))) return null;
    try { const p = JSON.parse(Buffer.from(body, 'base64url')); return p.exp > Date.now() ? { id: p.id, name: p.name } : null; } catch (e) { return null; }
  }

  const call = (path, data) => fetch(hub + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key }, body: JSON.stringify(data), signal: AbortSignal.timeout(8000) });
  const go = (res, to, cookies = []) => { res.writeHead(302, { Location: to, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', ...(cookies.length && { 'Set-Cookie': cookies }) }); res.end(); };
  const json = (res, data, cookies = [], status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...(cookies.length && { 'Set-Cookie': cookies }) }); res.end(JSON.stringify(data)); };

  async function callback(req, res) {
    const q = new URL(req.url, 'http://x').searchParams, state = readCookie(req, STATE), done = cookie(STATE, '', 0);
    // the state shows that this browser started the login, so nobody can send a player a link that signs them in as someone else
    if (!state || !same(state, q.get('state') || '')) return go(res, '/?login=failed', [done]);
    try {
      const r = await call('/api/games/login', { code: q.get('code') || '' }); if (!r.ok) throw new Error('the hub answered ' + r.status);
      const { player: p } = await r.json();
      go(res, '/', [done, cookie(COOKIE, pack(p), SESSION_DAYS * 86400)]);
    } catch (e) { console.log('  Khelowar login failed: ' + e.message); go(res, '/?login=failed', [done]); }
  }

  /* the player's own level, totals and matches in this game. Kept for a few seconds, so somebody who keeps clicking does not keep the hub busy */
  const KEEP_MS = 10000, kept = new Map();                // player id -> Map(question -> { at, answer })
  function askProfile(id, mode, before) {
    for (const [k, m] of kept) { for (const [q, e] of m) if (Date.now() - e.at > KEEP_MS) m.delete(q); if (!m.size) kept.delete(k); }
    const mine = kept.get(id) || new Map(), q = mode + '|' + before; kept.set(id, mine); if (mine.has(q)) return mine.get(q).answer;
    const answer = call('/api/games/profile', { id, mode: mode || undefined, before: before || undefined }).then(async r => r.ok ? { status: 200, data: await r.json() } : { status: r.status === 410 ? 410 : 502, data: {} }).catch(() => ({ status: 502, data: {} }));
    mine.set(q, { at: Date.now(), answer }); answer.then(a => { if (a.status === 502) mine.delete(q); }); return answer;
  }
  async function profile(req, res) {
    const p = player(req); if (!p) return json(res, {}, [], 401);
    const q = new URL(req.url, 'http://x').searchParams, mode = q.get('mode') || '', before = q.get('before') || '';
    if (!/^[a-z0-9-]{0,20}$/.test(mode) || !/^[\dT:.Z-]{0,30}$/.test(before)) return json(res, {}, [], 400);
    const a = await askProfile(p.id, mode, before); json(res, a.data, [], a.status);          // 410 = the account was deleted, 502 = the hub did not answer
  }

  function handle(req, res) {
    const path = req.url.split('?')[0]; if (!path.startsWith('/auth/')) return false;
    if (path === '/auth/me' && req.method === 'GET') { const p = player(req); json(res, { on, hub, name: p ? p.name : null }); }
    else if (path === '/auth/login' && req.method === 'GET') {
      if (!on) { go(res, '/'); return true; }
      const state = crypto.randomBytes(24).toString('base64url');
      go(res, `${hub}/api/connect?game=${gameId}&state=${state}`, [cookie(STATE, state, STATE_MINUTES * 60)]);
    }
    else if (path === '/auth/callback' && req.method === 'GET' && on) callback(req, res);
    else if (path === '/auth/profile' && req.method === 'GET') profile(req, res);
    else if (path === '/auth/logout' && req.method === 'POST') json(res, { ok: true }, [cookie(COOKIE, '', 0)]);
    else { res.writeHead(404); res.end('Not found'); }
    return true;
  }

  /* report a match. The hub keeps every match once, so trying again after a lost answer is safe */
  async function sendMatch(data) {
    if (!on || !data.players.length) return [];
    for (const pause of [0, 3, 15, 60, 300]) {
      if (pause) await wait(pause * 1000);
      try {
        const r = await call('/api/games/results', data); if (r.ok) { for (const p of data.players) kept.delete(p.id); return (await r.json()).players; }
        if (r.status < 500) { console.log(`  Khelowar refused a match result (${r.status})`); return []; }
      } catch (e) { /* not reachable: try again */ }
    }
    console.log('  Khelowar could not be reached, a match result was lost'); return [];
  }

  async function friends(id, change) {
    try { const r = await call('/api/games/friends', { id, ...change }); return r.ok ? await r.json() : null; } catch (e) { return null; }
  }

  /* say hello at the start: this tells the hub that the login works here, and tells you whether the key is right */
  async function check() {
    for (let told = false; ; await wait(60000)) {
      try {
        const r = await call('/api/games/check', {});
        if (r.ok) { console.log(`  Khelowar login: on (${(await r.json()).game})`); return; }
        if (r.status === 401) { console.log('  Khelowar login: the key was refused. Make a new one in the admin panel and restart.'); return; }
        throw new Error('the hub answered ' + r.status);
      } catch (e) { if (!told) console.log(`  Khelowar login: ${hub} cannot be reached yet (${e.message}), trying again every minute`); told = true; }
    }
  }
  if (on) check();

  return { on, handle, player, sendMatch, friends };
};
