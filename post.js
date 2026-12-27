/* post.js — optional post-processing for the HIGH graphics setting (desktop).
   Pipeline: scene -> 4x multisampled half-float render target (linear, HDR) -> bloom (sun, sea glitter, muzzle flashes, explosions) -> final pass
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
  let renderer = null, scene = null, camera = null, composer = null, bloom = null, grade = null, on = false, w = 1, h = 1, pr = 1, t = 0;
  let look = { bloom: [0.3, 0.6, 2.2], vig: 0.32, sat: 1.08, con: 0 };
  function applyLook() {
    if (!composer) return;
    [bloom.strength, bloom.radius, bloom.threshold] = look.bloom;
    grade.uniforms.vig.value = look.vig; grade.uniforms.sat.value = look.sat; grade.uniforms.con.value = look.con;
  }
  function build() {
    const rt = new THREE.WebGLRenderTarget(Math.max(1, w * pr | 0), Math.max(1, h * pr | 0), { type: THREE.HalfFloatType, samples: 4 });
    composer = new THREE.EffectComposer(renderer, rt); composer.setPixelRatio(1);
    composer.setSize(Math.max(1, w * pr | 0), Math.max(1, h * pr | 0));
    composer.addPass(new THREE.RenderPass(scene, camera));
    bloom = new THREE.UnrealBloomPass(new THREE.Vector2(w * pr, h * pr), ...look.bloom);   // strength, radius, threshold (linear light: 1 = a white wall in the sun)
    composer.addPass(bloom);
    grade = new THREE.ShaderPass(GRADE); composer.addPass(grade); applyLook();
  }
  return {
    get on() { return on; },
    get bloom() { return bloom; }, get grade() { return grade; },
    /* the look of the current map: { bloom: [strength, radius, threshold], vig, sat, con } */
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
      return (on = !!v && !!composer);
    },
    render(dt) {
      if (!on) { renderer.render(scene, camera); return; }
      t += dt || 0.016; grade.uniforms.time.value = t;
      try { composer.render(dt || 0.016); } catch (e) { console.warn('post-processing failed, switching it off', e); on = false; renderer.setRenderTarget(null); renderer.render(scene, camera); }
    },
  };
})();
