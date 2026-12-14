/* audio.js — 3D audio engine (browser only). The game's synthesised sounds are routed through here:
   * every sound can have a position in the world -> a PannerNode ("Headphones" = HRTF: left/right, front/back and above/below;
     "Speakers" = plain stereo panning) and distance falloff, relative to the listener (= the camera, updated every frame)
   * far sounds get duller (air absorption) and a bit of echo; a sound that has a wall between it and you is muffled (occlusion)
   * everything goes through a compressor so loud moments never clip
   Sounds without a position (your own gun, UI beeps) play in the middle as before. */
const Aud = (() => {
  let ctx = null, bus = null, master = null, muff = null, ringOsc = null, ringG = null, revIn = null, mode = 'hrtf', vol = 0.55, losFn = null, live = 0;
  const L = { x: 0, y: 0, z: 0 };
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  function makeIR(sec, decay) {                                  // synthetic room/air tail: decaying noise, getting duller over time
    const n = (ctx.sampleRate * sec) | 0, buf = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const d = buf.getChannelData(c); let lp = 0; for (let i = 0; i < n; i++) { const t = i / n, k = 0.15 + 0.85 * (1 - t); lp += (Math.random() * 2 - 1 - lp) * k; d[i] = lp * Math.pow(1 - t, decay); } }
    return buf;
  }
  function pos(p, x, y, z) { if (p.positionX) { p.positionX.value = x; p.positionY.value = y; p.positionZ.value = z; } else p.setPosition(x, y, z); }
  return {
    get ctx() { return ctx; }, get bus() { return bus; }, get mode() { return mode; }, get volume() { return vol; },
    init(c) {
      if (ctx) return; ctx = c;
      bus = ctx.createGain();
      const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.knee.value = 12; comp.ratio.value = 4; comp.attack.value = 0.003; comp.release.value = 0.2;
      master = ctx.createGain(); master.gain.value = vol; muff = ctx.createBiquadFilter(); muff.type = 'lowpass'; muff.frequency.value = 20000; muff.Q.value = 0.5;   // muff = "hurt" muffling (wide open normally)
      bus.connect(comp); comp.connect(muff); muff.connect(master); master.connect(ctx.destination);
      const conv = ctx.createConvolver(); conv.buffer = makeIR(0.7, 3.4); revIn = ctx.createGain(); revIn.connect(conv); const rg = ctx.createGain(); rg.gain.value = 0.45; conv.connect(rg); rg.connect(bus);
    },
    setMode(m) { mode = m === 'stereo' ? 'stereo' : 'hrtf'; },
    setVolume(v) { vol = clamp(v, 0, 1.5); if (master) master.gain.value = vol; },
    /* 0..1: the high "ringing in your ears" tone (a pure 2 kHz sine, generated here: no sound file needed) that comes with low health. Straight to the speakers; stops completely when it is silent. */
    setRing(a) {
      if (!ctx) return;
      if (a > 0.003) {
        if (!ringOsc) { ringOsc = ctx.createOscillator(); ringOsc.type = 'sine'; ringOsc.frequency.value = 2000; ringG = ctx.createGain(); ringG.gain.value = 0; ringOsc.connect(ringG); ringG.connect(master); ringOsc.start(); }
        ringG.gain.setTargetAtTime(0.14 * a * a, ctx.currentTime, 0.1);
      } else if (ringOsc) { const o = ringOsc; ringG.gain.setTargetAtTime(0, ctx.currentTime, 0.05); o.stop(ctx.currentTime + 0.4); ringOsc = null; }
    },
    /* fn(where) -> true when a wall is between the listener and `where` */
    setOcclusion(fn) { losFn = fn; },
    /* 0 = normal ... 1 = everything blurred (low health): closes a low-pass filter on all world sounds; sounds played with where = 'dry' (the heartbeat) bypass it */
    setMuffle(a) { if (!muff) return; const f = 20000 * Math.pow(0.02, clamp(a, 0, 1)); muff.frequency.setTargetAtTime(f, ctx.currentTime, 0.08); bus.gain.setTargetAtTime(1 - 0.3 * clamp(a, 0, 1), ctx.currentTime, 0.1); },
    /* call every frame with the camera position, the direction it looks in and its up vector */
    listen(x, y, z, fx, fy, fz, ux, uy, uz) {
      if (!ctx) return; L.x = x; L.y = y; L.z = z; const l = ctx.listener;
      if (l.positionX) { l.positionX.value = x; l.positionY.value = y; l.positionZ.value = z; l.forwardX.value = fx; l.forwardY.value = fy; l.forwardZ.value = fz; l.upX.value = ux; l.upY.value = uy; l.upZ.value = uz; }
      else { l.setPosition(x, y, z); l.setOrientation(fx, fy, fz, ux, uy, uz); }
    },
    /* where: null = centre (2D), a number = plain pan -1..1, or {x,y,z} = a place in the world.
       opts.ref = distance (m) up to which it is full volume (louder sounds carry further); opts.roll = falloff speed; opts.rev = echo amount.
       Returns the gain node the sound's oscillators/noise should connect to. */
    out(v, where, opts) {
      const g = ctx.createGain(); g.gain.value = v;
      if (where === 'dry') { g.connect(master); return g; }                                  // straight to the speakers, not blurred by the low-health filter
      if (where == null || typeof where === 'number') {
        if (typeof where === 'number' && where !== 0 && ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = clamp(where, -1, 1); g.connect(p); p.connect(bus); } else g.connect(bus);
        return g;
      }
      const o = opts || {}, dx = where.x - L.x, dy = where.y - L.y, dz = where.z - L.z, d = Math.hypot(dx, dy, dz);
      if (live >= 22 && d > 25) return g;                         // too many sounds at once: drop the far ones (g stays unconnected = silent)
      live++; setTimeout(() => { live--; }, 1600);
      const p = ctx.createPanner(); p.panningModel = mode === 'hrtf' ? 'HRTF' : 'equalpower'; p.distanceModel = 'inverse';
      p.refDistance = o.ref || 4; p.rolloffFactor = o.roll || 1.2; p.maxDistance = 400; pos(p, where.x, where.y, where.z);
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass';
      let fc = 20000 / (1 + d / 28);                              // air absorption: far = duller
      if (d > 1.5 && losFn && losFn(where)) { fc = Math.min(fc, 1000); g.gain.value = v * 0.6; }   // behind a wall: muffled and quieter
      lp.frequency.value = clamp(fc, 450, 20000);
      g.connect(lp); lp.connect(p); p.connect(bus);
      const wet = clamp(0.015 + d / 300, 0, 0.2) * (o.rev == null ? 1 : o.rev);       // a little room/air tail that grows with distance (kept small: too much sounds like a cave)
      if (wet > 0.02) { const s = ctx.createGain(); s.gain.value = wet; lp.connect(s); s.connect(revIn); }
      return g;
    },
  };
})();
