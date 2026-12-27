/* post.js — optional post-processing for the HIGH graphics setting (desktop).
   Pipeline: scene -> 4x multisampled half-float render target (linear, HDR) -> steady (island only, see below) -> bloom (sun, sea glitter, muzzle flashes, explosions) -> final pass
   (tone mapping, linear -> sRGB, saturation / contrast, vignette, tiny dither noise against banding) -> screen.
   If the GPU can't do it, Post stays off and the plain renderer does the tone mapping itself. */
const Post = (() => {
  const GRADE = {
    uniforms: { tDiffuse: { value: null }, vig: { value: 0.32 }, sat: { value: 1.08 }, con: { value: 0 }, time: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: [
      'uniform sampler2D tDiffuse; uniform float vig, sat, con, time; varying vec2 vUv;',
      'float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }',
      'void main(){',
      '  gl_FragColor = vec4(max(texture2D(tDiffuse, vUv).rgb, 0.0), 1.0);',
      '  #include <tonemapping_fragment>',                     // (drawn to the screen, so three fills these two in with the renderer\'s settings)
      '  float l = dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722)); gl_FragColor.rgb = clamp(mix(vec3(l), gl_FragColor.rgb, sat), 0.0, 1.0);',
      '  #include <colorspace_fragment>',
      '  vec3 c = gl_FragColor.rgb; c = mix(c, c * c * (3.0 - 2.0 * c), con);',
      '  vec2 d = vUv - 0.5; float v = smoothstep(0.95, 0.2, length(d)); c *= mix(1.0 - vig, 1.0, v);',
      '  c += (hash(gl_FragCoord.xy + fract(time) * 100.0) - 0.5) / 255.0;',
      '  gl_FragColor = vec4(c, 1.0);',
      '}',
    ].join('\n'),
  };
  /* "steady": thousands of thin leaves and stalks are smaller than a pixel, so each frame catches other ones and the green shimmers when you move. Every pixel is
     therefore mixed with what the same spot of the world looked like in the frames before (found again with the depth picture and the camera's movement), kept
     within the colours around it now, so nothing old stays behind. Players, guns and grenades (see fast()) and glowing things (tracers, flashes) are NOT mixed:
     they leave more than 1 in the alpha channel, and their pixels always show the newest frame only. */
  const STEADY = {
    uniforms: { tNow: { value: null }, tOld: { value: null }, tDepth: { value: null }, uRe: { value: new THREE.Matrix4() }, uPx: { value: new THREE.Vector2() }, uK: { value: 0.1 }, uG: { value: 1.25 } },
    vertexShader: GRADE.vertexShader, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
    fragmentShader: [
      'uniform sampler2D tNow, tOld; uniform highp sampler2D tDepth; uniform mat4 uRe; uniform vec2 uPx; uniform float uK, uG; varying vec2 vUv;',
      'vec3 enc(vec3 c){ c = clamp(c, 0.0, 200.0); return c / (1.0 + max(c.r, max(c.g, c.b))); }',              // (one very bright pixel must not outweigh the rest)
      'vec3 dec(vec3 c){ return c / max(1.0 - max(c.r, max(c.g, c.b)), 0.004); }',
      'vec3 old(vec2 uv){',                                                                                     // sharp (Catmull-Rom) reading of the old picture
      '  vec2 p = uv / uPx, c = floor(p - 0.5) + 0.5, f = p - c, w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f), w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f);',
      '  vec2 w = w1 + w2, a = (c - 1.0) * uPx, b = (c + w2 / w) * uPx, d = (c + 2.0) * uPx;',
      '  vec4 s = vec4(texture2D(tOld, b).rgb, 1.0) * w.x * w.y + vec4(texture2D(tOld, vec2(b.x, a.y)).rgb, 1.0) * w.x * w0.y + vec4(texture2D(tOld, vec2(a.x, b.y)).rgb, 1.0) * w0.x * w.y + vec4(texture2D(tOld, vec2(d.x, b.y)).rgb, 1.0) * w3.x * w.y + vec4(texture2D(tOld, vec2(b.x, d.y)).rgb, 1.0) * w.x * w3.y;',
      '  return max(s.rgb / s.a, 0.0); }',
      'void main(){',
      '  vec4 n = texture2D(tNow, vUv); vec3 c = enc(n.rgb), m = c, q = c * c; float z = texture2D(tDepth, vUv).r;',
      '  for (int i = 0; i < 8; i++) { int j = i < 4 ? i : i + 1; vec2 o = vec2(float(j % 3) - 1.0, float(j / 3) - 1.0) * uPx; vec3 e = enc(texture2D(tNow, vUv + o).rgb); m += e; q += e * e; if (i == 0 || i == 2 || i == 5 || i == 7) z = min(z, texture2D(tDepth, vUv + o).r); }',
      '  m /= 9.0; vec3 s = sqrt(max(q / 9.0 - m * m, 0.0)) * uG; float fast = clamp((n.a - 1.0) * 4.0, 0.0, 1.0);',
      '  vec4 w = uRe * vec4(vUv * 2.0 - 1.0, z * 2.0 - 1.0, 1.0); vec2 u = w.xy / w.w * 0.5 + 0.5;',
      '  float k = uK; if (w.w <= 0.0 || u.x < 0.0 || u.y < 0.0 || u.x > 1.0 || u.y > 1.0) k = 1.0; else {',
      '    k = max(k, max(fast, clamp(texture2D(tOld, u).a - 1.0, 0.0, 1.0))); vec3 h = old(u), d = h - m, a = abs(d) / max(s, 1e-4); float t = max(a.r, max(a.g, a.b)); if (t > 1.0) h = m + d / t; c = mix(h, c, k); }',
      '  gl_FragColor = vec4(c, 1.0 + fast);',
      '}',
    ].join('\n'),
  };
  const SHOW = { uniforms: { tOld: { value: null } }, vertexShader: GRADE.vertexShader, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
    fragmentShader: 'uniform sampler2D tOld; varying vec2 vUv; void main(){ vec3 c = texture2D(tOld, vUv).rgb; gl_FragColor = vec4(c / max(1.0 - max(c.r, max(c.g, c.b)), 0.004), 1.0); }' };
  /* the first step: draws the scene (4x multisampled, in a buffer of its own: the later steps then work in plain ones, which is a lot cheaper) and steadies it if the map wants that */
  function makeSteady() {
    const mix = new THREE.ShaderMaterial(STEADY), show = new THREE.ShaderMaterial(SHOW), quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mix), rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4, depthTexture: new THREE.DepthTexture(1, 1) }), copy = new THREE.ShaderMaterial({ ...SHOW, uniforms: { tOld: { value: rt.texture } }, fragmentShader: 'uniform sampler2D tOld; varying vec2 vUv; void main(){ gl_FragColor = vec4(texture2D(tOld, vUv).rgb, 1.0); }' }), sc = new THREE.Scene(), cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), U = mix.uniforms;
    quad.frustumCulled = false; sc.add(quad); let A = null, B = null, old = false; const now = new THREE.Matrix4(), was = new THREE.Matrix4(), at = new THREE.Vector3(1e9, 0, 0);
    const draw = (r, m, to) => { quad.material = m; r.setRenderTarget(to); r.render(sc, cam); };
    return {
      enabled: true, on: false, needsSwap: true, clear: false, renderToScreen: false, mix,
      setSize(x, y) { rt.setSize(x, y); if (A && A.width === x && A.height === y) return; for (const t of [A, B]) if (t) t.dispose(); [A, B] = [0, 1].map(() => new THREE.WebGLRenderTarget(x, y, { type: THREE.HalfFloatType, depthBuffer: false })); U.uPx.value.set(1 / x, 1 / y); old = false; },
      reset() { old = false; },
      dispose() { for (const t of [rt, A, B]) if (t) t.dispose(); },
      render(r, out, src, dt) {
        rt.resolveDepthBuffer = this.on; r.setRenderTarget(rt); r.render(scene, camera); if (!this.on) { const auto = r.autoClear; r.autoClear = false; draw(r, copy, out); r.autoClear = auto; return; }
        now.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); const p = camera.matrixWorld.elements, far = Math.hypot(p[12] - at.x, p[13] - at.y, p[14] - at.z) > 4; at.set(p[12], p[13], p[14]);
        U.uRe.value.copy(now).invert().premultiply(was); was.copy(now); U.uK.value = !old || far ? 1 : Math.min(0.3, 1 - Math.pow(1 - this.keep, dt * 60)); old = true;     // same strength at every frame rate; a jump to another place starts afresh
        const auto = r.autoClear; r.autoClear = false; U.tNow.value = rt.texture; U.tDepth.value = rt.depthTexture; U.tOld.value = B.texture; draw(r, mix, A);
        show.uniforms.tOld.value = A.texture; draw(r, show, out); r.autoClear = auto; const t = A; A = B; B = t;
      },
      keep: 0.1,
    };
  }
  let steady = null;
  let renderer = null, scene = null, camera = null, composer = null, bloom = null, grade = null, on = false, w = 1, h = 1, pr = 1, t = 0;
  let look = { bloom: [0.3, 0.6, 2.2], vig: 0.32, sat: 1.08, con: 0 };
  function applyLook() {
    if (!composer) return;
    [bloom.strength, bloom.radius, bloom.threshold] = look.bloom;
    if (steady.on !== !!look.steady) { steady.on = !!look.steady; steady.reset(); }
    grade.uniforms.vig.value = look.vig; grade.uniforms.sat.value = look.sat; grade.uniforms.con.value = look.con;
  }
  function build() {
    const rt = new THREE.WebGLRenderTarget(Math.max(1, w * pr | 0), Math.max(1, h * pr | 0), { type: THREE.HalfFloatType, depthBuffer: false });
    composer = new THREE.EffectComposer(renderer, rt); composer.setPixelRatio(1);
    composer.setSize(Math.max(1, w * pr | 0), Math.max(1, h * pr | 0));
    steady = makeSteady(); composer.addPass(steady);
    bloom = new THREE.UnrealBloomPass(new THREE.Vector2(w * pr, h * pr), ...look.bloom);   // strength, radius, threshold (linear light: 1 = a white wall in the sun)
    composer.addPass(bloom);
    grade = new THREE.ShaderPass(GRADE); composer.addPass(grade); applyLook();
  }
  return {
    get on() { return on; },
    /* everything that moves by itself (players, guns, grenades): keep it out of the frame mixing. The colour is drawn as always, only alpha becomes more than 1 */
    fast(root) {
      root.traverse(o => { for (const m of o.material ? [].concat(o.material) : []) if (m.blending === THREE.NormalBlending) {
        m.blendSrc = m.transparent ? THREE.SrcAlphaFactor : THREE.OneFactor; m.blendDst = m.transparent ? THREE.OneMinusSrcAlphaFactor : THREE.ZeroFactor; m.blendSrcAlpha = m.blendDstAlpha = THREE.OneFactor; m.blending = THREE.CustomBlending; m.needsUpdate = true; } });
      return root;
    },
    get steady() { return steady; },
    get bloom() { return bloom; }, get grade() { return grade; },
    /* the look of the current map: { bloom: [strength, radius, threshold], vig, sat, con, steady } */
    setLook(o) { look = Object.assign({ bloom: [0.3, 0.6, 2.2], vig: 0.32, sat: 1.08, con: 0 }, o); applyLook(); },
    /* returns true if post-processing can run on this GPU/browser */
    supported(r) { return r.extensions.has('EXT_color_buffer_float') || r.extensions.has('EXT_color_buffer_half_float'); },
    init(r, s, c, width, height, pixelRatio) { renderer = r; scene = s; camera = c; w = width; h = height; pr = pixelRatio; },
    resize(width, height, pixelRatio) {
      w = width; h = height; pr = pixelRatio;
      if (composer) composer.setSize(Math.max(1, w * pr | 0), Math.max(1, h * pr | 0));
    },
    enable(v) {
      if (v && !composer) { try { if (!this.supported(renderer)) return (on = false); build(); } catch (e) { console.warn('post-processing unavailable', e); composer = null; return (on = false); } }
      if (steady) steady.reset(); return (on = !!v && !!composer);
    },
    render(dt) {
      if (!on) { renderer.render(scene, camera); return; }
      t += dt || 0.016; grade.uniforms.time.value = t;
      try { composer.render(dt || 0.016); } catch (e) { console.warn('post-processing failed, switching it off', e); on = false; renderer.setRenderTarget(null); renderer.render(scene, camera); }
    },
  };
})();
