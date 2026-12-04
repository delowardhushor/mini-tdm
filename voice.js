/* voice.js — lobby / team voice chat (browser only).
   Audio goes straight between the players' browsers with WebRTC (a full mesh: at most 8 people per lobby, so at most 7 connections each);
   the game server only relays the small set-up messages ("rtc") and keeps the list of who has joined the voice ("vc" in the lobby list).
   Nothing is recorded. No STUN/TURN server is used, so it works on the same Wi-Fi / LAN (what this game is made for).
   Who you can hear is decided by the game (canHear): everybody while in the lobby, only your team (and only people also in the match) during a match.
   The microphone needs a secure page: http://localhost or https://. */
const Voice = (() => {
  const peers = new Map();                       // peer id -> { id, pc, audio, recv, pend[], born, talking }
  let cfg = null, local = null, on = false, muted = false, vol = 1, myId = -1, lastRoster = [], localTalking = false, tickT = 0, laNode = null, laBuf = null, laCtx = null, lastTry = new Map();
  const RTC = { iceServers: [] };
  const st = { onChange: null };
  const notify = () => { if (st.onChange) st.onChange(); };
  function close(id) {
    const p = peers.get(id); if (!p) return; peers.delete(id);
    try { p.pc.onicecandidate = p.pc.ontrack = p.pc.onconnectionstatechange = null; p.pc.close(); } catch (e) {}
    if (p.audio) { try { p.audio.pause(); p.audio.srcObject = null; } catch (e) {} }
    notify();
  }
  function mk(id) {
    const pc = new RTCPeerConnection(RTC), p = { id, pc, audio: null, recv: null, pend: [], born: performance.now(), talking: false };
    for (const t of local.getAudioTracks()) pc.addTrack(t, local);
    pc.onicecandidate = e => { if (e.candidate) cfg.send({ type: 'rtc', to: id, data: { c: e.candidate } }); };
    pc.ontrack = e => {
      const a = new Audio(); a.autoplay = true; a.srcObject = e.streams[0] || new MediaStream([e.track]); p.audio = a; p.recv = e.receiver;
      a.volume = 0; a.play().catch(() => {}); notify();
    };
    pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed' || pc.connectionState === 'closed') close(id); };
    peers.set(id, p); return p;
  }
  async function offer(id) {
    const p = mk(id);
    try { const o = await p.pc.createOffer(); await p.pc.setLocalDescription(o); cfg.send({ type: 'rtc', to: id, data: { sdp: p.pc.localDescription } }); } catch (e) { close(id); }
  }
  const api = {
    st,
    get on() { return on; }, get muted() { return muted; }, get volume() { return vol; }, get localTalking() { return localTalking; },
    /* cfg: { send(obj), canHear(player) -> bool } */
    init(c) { cfg = c; },
    available() { return !!(window.isSecureContext && navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.RTCPeerConnection); },
    setVolume(v) { vol = Math.max(0, Math.min(1, v)); },
    peerCount() { return peers.size; },
    /* debug helper: connection state + audio bytes received from each peer */
    async stats() { const out = []; for (const p of peers.values()) { let bytes = 0; try { (await p.pc.getStats()).forEach(r => { if (r.type === 'inbound-rtp' && r.kind === 'audio') bytes += r.bytesReceived || 0; }); } catch (e) {} out.push({ id: p.id, state: p.pc.connectionState, bytes }); } return out; },
    isTalking(id) { const p = peers.get(id); return !!(p && p.talking); },
    async join() {
      if (on) return true;
      if (!api.available()) throw new Error('unsupported');
      local = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
      on = true; muted = false; for (const t of local.getAudioTracks()) t.enabled = true;
      try { laCtx = (window.Aud && Aud.ctx) || new (window.AudioContext || window.webkitAudioContext)(); const an = laCtx.createAnalyser(); an.fftSize = 512; laCtx.createMediaStreamSource(local).connect(an); laNode = an; laBuf = new Uint8Array(an.fftSize); } catch (e) { laNode = null; }
      cfg.send({ type: 'voice', on: true }); api.sync(lastRoster, myId); notify(); return true;
    },
    leave() {
      if (!on && !local) return; on = false; localTalking = false;
      for (const id of [...peers.keys()]) close(id);
      if (local) { for (const t of local.getTracks()) t.stop(); local = null; }
      laNode = null; try { cfg.send({ type: 'voice', on: false }); } catch (e) {} notify();
    },
    setMuted(m) { muted = !!m; if (local) for (const t of local.getAudioTracks()) t.enabled = !muted; if (muted) localTalking = false; notify(); },
    toggleMute() { api.setMuted(!muted); },
    /* the lobby list changed: connect to everybody who joined the voice (the one with the lower id makes the offer), drop the ones who left */
    sync(players, me) {
      lastRoster = players || []; myId = me; if (!on) return;
      const want = new Set();
      for (const p of lastRoster) {
        if (!p.vc || p.id === me) continue; want.add(p.id);
        if (!peers.has(p.id) && me < p.id && performance.now() - (lastTry.get(p.id) || 0) > 3000) { lastTry.set(p.id, performance.now()); offer(p.id); }
      }
      for (const id of [...peers.keys()]) if (!want.has(id)) close(id);
    },
    async signal(from, data) {
      if (!on || !data) return;
      let p = peers.get(from);
      try {
        if (data.sdp) {
          if (data.sdp.type === 'offer') {
            if (p) close(from);                                  // a fresh offer: start over
            p = mk(from); await p.pc.setRemoteDescription(data.sdp);
            for (const c of p.pend.splice(0)) await p.pc.addIceCandidate(c).catch(() => {});
            const a = await p.pc.createAnswer(); await p.pc.setLocalDescription(a); cfg.send({ type: 'rtc', to: from, data: { sdp: p.pc.localDescription } });
          } else if (p && data.sdp.type === 'answer') {
            await p.pc.setRemoteDescription(data.sdp);
            for (const c of p.pend.splice(0)) await p.pc.addIceCandidate(c).catch(() => {});
          }
        } else if (data.c && p) {
          if (p.pc.remoteDescription) await p.pc.addIceCandidate(data.c).catch(() => {}); else p.pend.push(data.c);
        }
      } catch (e) { close(from); }
    },
    /* call often (a few times a second): applies who-can-hear-whom and the volume, and detects who is talking */
    tick(dt) {
      tickT -= dt; if (tickT > 0) return; tickT = 0.12;
      let changed = false;
      for (const p of [...peers.values()]) {
        if (p.pc.connectionState !== 'connected' && performance.now() - p.born > 12000) { close(p.id); api.sync(lastRoster, myId); continue; }   // never got through (the other side wasn't ready): start over
        const info = lastRoster.find(q => q.id === p.id), hear = !!(info && cfg.canHear(info));
        if (p.audio) { const v = hear ? vol : 0; if (p.audio.volume !== v) p.audio.volume = v; if (p.audio.paused) p.audio.play().catch(() => {}); }
        let lvl = 0; try { const s = p.recv && p.recv.getSynchronizationSources && p.recv.getSynchronizationSources(); if (s && s.length) lvl = s[0].audioLevel || 0; } catch (e) {}
        const t = hear && lvl > 0.02; if (t !== p.talking) { p.talking = t; changed = true; }
      }
      if (laNode && on && !muted) {
        laNode.getByteTimeDomainData(laBuf); let m = 0; for (let i = 0; i < laBuf.length; i++) m = Math.max(m, Math.abs(laBuf[i] - 128));
        const t = m > 14; if (t !== localTalking) { localTalking = t; changed = true; }
      }
      if (changed) notify();
    },
  };
  return api;
})();
