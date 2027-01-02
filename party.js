'use strict';
/* Friends, parties and who else is online. Players with a Khelowar account keep a second, quiet connection (/party) open as long as the game
   is open. It shows which friends are online and carries invitations and requests. Khelowar keeps the friends, a party only lives here, in memory.
     const party = require('./party.js')({ khelowar, places, rooms });
     party.connect(ws, req)        a new connection to /party
     party.group(id)               before START: null = no party | { error } | { ids } = the accounts that come along
     party.go(id, ids, match)      tells those players to join the match the leader just got
     party.followers(id)           the accounts that follow this leader ([] for everybody else)
     party.played(accts)           these people were in one match: they can add each other as friends
   places() = Map(account id -> 'waiting' | 'match' | 'room'), everybody who is in a room now. rooms() = the custom rooms, as in the room list. Browsers only ever see gamer names, no account ids. */
const MAX = 4, GRACE = 20000, INVITE = 60000, MET_TIME = 2 * 3600e3, MET_MAX = 8, RETRY = 30000;
const LIST = { people: 20, parties: 10, rooms: 10, asks: 10 };             // never more rows than this in one list
const OPEN = 3, WAITING = 5, AGAIN = 5 * 60000;                            // requests to join: open ones per player, waiting ones per leader, and the time after a "no" before asking again

module.exports = ({ khelowar, places, rooms }) => {
  const people = new Map();                                // account id -> who has the game open (or had it until a moment ago: `left`)
  const met = new Map();                                   // account id -> Map(account id -> { name, at }), the people they played with last
  let now = new Map();                                     // places(), refreshed before it is used
  const tell = (p, m) => { if (p.ws && p.ws.readyState === 1) p.ws.send(JSON.stringify(m)); };
  const note = (p, text, bad) => tell(p, { type: 'note', text, bad: bad ? 1 : 0 });
  const doing = id => { const p = people.get(id); return p && p.ws ? now.get(id) || 'home' : 'off'; };
  const named = (list, name) => list.find(x => x.name === name);

  /* ---- what somebody sees. Sent again only when it is not the same as before ---- */
  function show(p) {
    if (!p.ws) return; const t = Date.now();
    const known = new Set([p.id, ...p.friends, ...p.asks, ...p.sent].map(x => x.id || x)), names = l => l.map(x => x.name);
    const invited = id => { const i = people.get(id)?.invites.get(p.id); return i && i.until > t ? 1 : 0; };
    once(p, 'friends', { type: 'friends', ok: p.ok ? 1 : 0, friends: p.friends.map(f => ({ name: f.name, st: doing(f.id), inv: invited(f.id), pt: p.party && p.party.ids.includes(f.id) ? 1 : 0 })), asks: names(p.asks.slice(0, LIST.asks)), moreAsks: Math.max(0, p.asks.length - LIST.asks), sent: names(p.sent),
      met: [...(met.get(p.id) || new Map())].filter(([id, m]) => !known.has(id) && t - m.at < MET_TIME).map(([, m]) => m.name).reverse() });
    const q = p.party, lead = q && people.get(q.leader);
    once(p, 'party', { type: 'party', choice: lead ? lead.choice : null, members: q ? q.ids.map(id => ({ name: people.get(id).name, st: doing(id), lead: id === q.leader ? 1 : 0, me: id === p.id ? 1 : 0 })) : [] });
    once(p, 'count', { type: 'count', n: others(p).length });
    if (p.look) online(p, t);
  }
  /* ---- the other players online, parties with a free place and custom rooms. Only sent while that list is open ---- */
  const others = p => { const f = new Set(p.friends.map(x => x.id)); return [...people.values()].filter(o => o.ws && o !== p && !f.has(o.id)); };
  function online(p, t) {
    const l = p.look, all = others(p), here = new Set(all.map(o => o.id)), asked = o => { const w = o.wants.get(p.id); return w && w.until > t ? 1 : 0; };
    if (l.next) { for (const id of l.ids) l.past.add(id); l.ids = []; l.next = false; }          // "Show others"
    l.ids = l.ids.filter(id => here.has(id));                                                    // everybody else keeps the same row, so that no button moves away under a finger
    const fill = () => { for (const home of [true, false]) for (let i = all.length; i-- && l.ids.length < LIST.people;) { const id = all[i].id; if ((doing(id) === 'home') === home && !l.past.has(id) && !l.ids.includes(id)) l.ids.push(id); } };
    fill(); if (!l.ids.length && l.past.size) { l.past.clear(); fill(); }                        // all of them were shown: from the start
    const open = [...new Set([...people.values()].map(o => o.party))].filter(q => q && q !== p.party && q.ids.length < MAX && doing(q.leader) === 'home').slice(0, LIST.parties);
    once(p, 'online', { type: 'online', n: all.length,
      list: l.ids.map(id => { const o = people.get(id), q = o.party; return { name: o.name, st: doing(id), pt: q ? q.ids.length : 0, mine: q && q === p.party ? 1 : 0, ask: asked(o) }; }),
      parties: open.map(q => { const o = people.get(q.leader), c = o.choice || {}; return { name: o.name, n: q.ids.length, mode: c.mode, size: c.size, map: c.show, ask: asked(o) }; }),
      rooms: rooms().filter(r => r.n < r.max).slice(0, LIST.rooms).map(r => ({ id: r.id, name: r.name, n: r.n, max: r.max, mode: r.mode, size: r.size, map: r.map, st: r.st })) });
  }
  function once(p, key, m) { const s = JSON.stringify(m); if (p.seen[key] === s) return; p.seen[key] = s; if (p.ws.readyState === 1) p.ws.send(s); }
  const showAll = ids => { now = places(); for (const id of ids) { const p = people.get(id); if (p) show(p); } };

  /* ---- friends: asked from Khelowar, one question after the other, so an old answer never replaces a newer one ---- */
  function load(p, change) {
    return p.queue = p.queue.then(async () => {
      const d = await khelowar.friends(p.id, change); p.asked = Date.now(); p.ok = !!d;
      if (d) { p.friends = d.friends; p.asks = d.asks; p.sent = d.sent; }
      showAll([p.id]); return d;
    }).catch(e => { console.log('  Friends: ' + e.message); return null; });
  }
  const SAY = { asked: n => `Friend request sent to ${n}.`, friends: n => `You and ${n} are friends now.`, already: n => `You and ${n} are friends already.`, unknown: n => `There is no player called ${n}.`, self: () => 'That is your own name.', full: () => 'You have too many friends or open requests. Remove some first.', gone: () => 'That is not there any more.' };
  async function friend(p, what, name) {
    const d = await load(p, { do: what, name }); if (!d) return note(p, 'Khelowar did not answer. Try again in a moment.', true);
    const say = SAY[d.result]; if (say) note(p, say(name), ['unknown', 'self', 'full', 'gone'].includes(d.result));
    const o = people.get(d.other); if (o) load(o);           // the other one sees it at once
  }

  /* ---- party ---- */
  function leave(p) {
    const q = p.party; if (!q) return; p.party = null; q.ids = q.ids.filter(id => id !== p.id);
    if (q.leader === p.id) q.leader = q.ids[0];
    if (q.ids.length < 2) for (const id of q.ids) people.get(id).party = null;          // alone is no party
    showAll([p.id, ...q.ids]);
  }
  function invite(p, name) {
    const f = named(p.friends, name), o = f && people.get(f.id); if (!f) return; now = places();
    if (!o || !o.ws) return note(p, `${name} is not online any more.`, true);
    if (p.party && p.party.ids.includes(o.id)) return;
    if (p.party && p.party.ids.length >= MAX) return note(p, `Your party is full (${MAX} players).`, true);
    if (doing(o.id) !== 'home') return note(p, `${name} is not on the home screen now.`, true);
    const i = o.invites.get(p.id); if (i && i.until > Date.now()) return;            // also after a "no": not again within the minute
    o.invites.set(p.id, { until: Date.now() + INVITE }); tell(o, { type: 'invited', name: p.name, s: INVITE / 1000 }); showAll([p.id]);
  }
  const inviteFrom = (p, name) => { for (const [id, i] of p.invites) { const q = people.get(id); if (q && q.name === name && !i.no && i.until > Date.now()) return [q, i]; } return []; };
  function join(p, name) {
    const [q] = inviteFrom(p, name); if (!q) return note(p, 'That invitation is not valid any more.', true);
    p.invites.delete(q.id); if (q.party && q.party === p.party) return;
    if (q.party && q.party.ids.length >= MAX) return note(p, 'That party is full.', true);
    add(q, p);
  }
  function add(q, p) { leave(p); if (!q.party) q.party = { leader: q.id, ids: [q.id] }; p.party = q.party; q.party.ids.push(p.id); showAll(q.party.ids); }          // p comes into the party of q
  /* the other way round: somebody asks to play with a player, or with the party that player is in. Its leader answers */
  function want(p, name) {
    const o = [...people.values()].find(o => o.ws && o.name === name && o !== p), lead = o && o.party ? people.get(o.party.leader) : o, t = Date.now(); now = places();
    if (!lead || !lead.ws) return note(p, `${name} is not online any more.`, true);
    if (p.party) return note(p, 'Leave your party first.', true);
    if (doing(p.id) !== 'home') return;
    if (doing(lead.id) !== 'home') return note(p, `${lead.name} ${WHERE[doing(lead.id)]}.`, true);
    if (lead.party && lead.party.ids.length >= MAX) return note(p, 'That party is full.', true);
    const waits = w => w && !w.no && w.until > t, before = lead.wants.get(p.id); if (before && before.until > t) return;
    if ([...people.values()].filter(x => waits(x.wants.get(p.id))).length >= OPEN) return note(p, `You have asked ${OPEN} players. Wait for an answer first.`, true);
    if ([...lead.wants.values()].filter(waits).length >= WAITING) return note(p, `${lead.name} has many requests now. Try again in a minute.`, true);
    lead.wants.set(p.id, { until: t + INVITE }); tell(lead, { type: 'wants', name: p.name, s: INVITE / 1000 }); note(p, `${lead.name} was asked. Wait for the answer.`); showAll([p.id]);
  }
  const wantFrom = (p, name) => { for (const [id, w] of p.wants) { const o = people.get(id); if (o && o.name === name && !w.no && w.until > Date.now()) return [o, w]; } return []; };
  function take(p, name) {
    const [o] = wantFrom(p, name); if (!o) return note(p, 'That request is not valid any more.', true);
    p.wants.delete(o.id); now = places();
    if (p.party && p.party.leader !== p.id) return note(p, 'Only the leader of your party can let somebody in.', true);
    if (p.party && p.party.ids.length >= MAX) return note(p, `Your party is full (${MAX} players).`, true);
    if (!o.ws) return note(p, `${o.name} is not online any more.`, true);
    if (o.party || doing(o.id) !== 'home') return note(p, `${o.name} plays with others now.`, true);
    add(p, o);
  }

  /* ---- connections ---- */
  function connect(ws, req) {
    const a = khelowar.player(req); if (!a) return ws.close(4401, 'not logged in');
    let p = people.get(a.id);
    if (p) { if (p.ws) { tell(p, { type: 'elsewhere' }); p.ws.close(4000, 'opened elsewhere'); } }          // one window per account: the newest
    else people.set(a.id, p = { id: a.id, party: null, invites: new Map(), wants: new Map(), friends: [], asks: [], sent: [], ok: true, asked: 0, choice: null, queue: Promise.resolve() });
    Object.assign(p, { ws, name: a.name, left: 0, seen: {}, look: null }); let calm = 20, last = Date.now();          // calm = messages they may send now; 2 more every second
    load(p);
    ws.on('message', (raw, bin) => {
      if (bin || people.get(a.id) !== p || p.ws !== ws) return; const t = Date.now(); calm = Math.min(20, calm + (t - last) / 500); last = t; if (calm < 1) return; calm--;
      let m; try { m = JSON.parse(raw); } catch (e) { return; } if (!m || typeof m !== 'object') return;
      const name = typeof m.name === 'string' ? m.name.trim().slice(0, 20) : '';
      if (m.type === 'friend' && name && ['ask', 'accept', 'decline', 'cancel', 'remove'].includes(m.do)) friend(p, m.do, name);
      else if (m.type === 'invite') invite(p, name);
      else if (m.type === 'join') join(p, name);
      else if (m.type === 'refuse') { const [q, i] = inviteFrom(p, name); if (q) { i.no = true; note(q, `${p.name} cannot join now.`, true); } }
      else if (m.type === 'want') want(p, name);
      else if (m.type === 'take') take(p, name);
      else if (m.type === 'no') { const [o, w] = wantFrom(p, name); if (o) { w.no = true; w.until = t + AGAIN; note(o, `${p.name} cannot play with you now.`, true); } }
      else if (m.type === 'look') { if (!m.on) p.look = null; else { if (!p.look) { p.look = { ids: [], past: new Set(), next: false }; p.seen.online = ''; } else if (m.next) p.look.next = true; showAll([p.id]); } }
      else if (m.type === 'leave') leave(p);
      else if (m.type === 'kick') { const q = p.party, id = q && q.leader === p.id && q.ids.find(i => i !== p.id && people.get(i).name === name); if (id) { const o = people.get(id); leave(o); note(o, `${p.name} took you out of the party.`); } }
      else if (m.type === 'choice') { const w = v => (typeof v === 'string' && /^[a-z0-9-]{1,20}$/.test(v) ? v : ''); p.choice = { mode: w(m.mode), map: w(m.map), show: w(m.show), size: m.size | 0 }; if (p.party && p.party.leader === p.id) showAll(p.party.ids); }
      else if (m.type === 'refresh' && t - p.asked > 5000) load(p);
    });
    ws.on('close', () => { if (p.ws === ws) { p.ws = null; p.left = Date.now(); if (p.party) showAll(p.party.ids); } });
    ws.on('error', () => {});
  }

  setInterval(() => {                                      // who is where changes all the time: look once a second, send what changed
    const t = Date.now(); now = places();
    for (const p of [...people.values()]) {
      for (const l of [p.invites, p.wants]) for (const [id, i] of l) if (i.until <= t) l.delete(id);
      if (!p.ws && t - p.left > GRACE) { leave(p); people.delete(p.id); continue; }          // (a reload keeps the place in the party)
      if (p.ws && !p.ok && t - p.asked > RETRY) { p.asked = t; load(p); }
    }
    for (const p of people.values()) show(p);
    for (const [id, m] of met) { for (const [k, x] of m) if (t - x.at > MET_TIME) m.delete(k); if (!m.size) met.delete(id); }
  }, 1000).unref();

  const WHERE = { match: 'is still in a match', waiting: 'is looking for a match', room: 'is in a custom room' };
  function group(id) {
    const p = people.get(id), q = p && p.party; if (!q) return null; now = places();
    if (q.leader !== id) return { error: `${people.get(q.leader).name} is the leader of your party and starts the match.` };
    const ids = q.ids.filter(i => i !== id && people.get(i).ws), busy = ids.find(i => doing(i) !== 'home');
    return busy ? { error: `${people.get(busy).name} ${WHERE[doing(busy)]}.` } : { ids };
  }
  const followers = id => { const q = people.get(id)?.party; return q && q.leader === id ? q.ids.filter(i => i !== id) : []; };
  function go(id, ids, match) { for (const i of ids) { const p = people.get(i); if (p) tell(p, { type: 'go', ...match }); } }
  function played(accts) {
    const all = new Map(accts.map(a => [a.id, a.name])), at = Date.now(); if (all.size < 2) return;
    for (const id of all.keys()) { const m = met.get(id) || new Map(); met.set(id, m); for (const [o, name] of all) if (o !== id) { m.delete(o); m.set(o, { name, at }); } while (m.size > MET_MAX) m.delete(m.keys().next().value); }
  }
  return { connect, group, go, followers, played };
};
