/* post.js — optional post-processing for the HIGH graphics setting (desktop).
   Pipeline: scene -> 4x multisampled half-float render target -> bloom (glow on the sun, muzzle flashes, explosions) -> final grade pass
   (linear -> sRGB, slight saturation, vignette, tiny dither noise against banding) -> screen.
   The renderer still does the ACES tone mapping inside the materials (three r128 applies it even when drawing into a render target),
   so with the grade pass the picture matches the plain renderer and only adds the extras. If the GPU can't do it, Post stays off and nothing changes. */
const Post = (() => {
  const GRADE = {
    uniforms: { tDiffuse: { value: null }, vig: { value: 0.32 }, sat: { value: 1.08 }, time: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: [
      'uniform sampler2D tDiffuse; uniform float vig, sat, time; varying vec2 vUv;',
      'vec3 toSRGB(vec3 c){ return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }',
      'float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }',
      'void main(){',
      '  vec3 c = max(texture2D(tDiffuse, vUv).rgb, 0.0);',
      '  float l = dot(c, vec3(0.2126, 0.7152, 0.0722)); c = mix(vec3(l), c, sat);',
      '  c = toSRGB(clamp(c, 0.0, 1.0));',
      '  vec2 d = vUv - 0.5; float v = smoothstep(0.95, 0.2, length(d)); c *= mix(1.0 - vig, 1.0, v);',
      '  c += (hash(gl_FragCoord.xy + fract(time) * 100.0) - 0.5) / 255.0;',
      '  gl_FragColor = vec4(c, 1.0);',
      '}',
    ].join('\n'),
  };
  let renderer = null, scene = null, camera = null, composer = null, bloom = null, grade = null, on = false, w = 1, h = 1, pr = 1, t = 0;
  function build() {
    const rt = new THREE.WebGLMultisampleRenderTarget(Math.max(1, w * pr | 0), Math.max(1, h * pr | 0), { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    rt.samples = 4;
    composer = new THREE.EffectComposer(renderer, rt);
    composer.addPass(new THREE.RenderPass(scene, camera));
    bloom = new THREE.UnrealBloomPass(new THREE.Vector2(w * pr, h * pr), 0.55, 0.6, 0.97);   // strength, radius, threshold (only what is brighter than the tone-mapped scene: flashes, the sun, blasts)
    composer.addPass(bloom);
    grade = new THREE.ShaderPass(GRADE); composer.addPass(grade);
  }
  return {
    get on() { return on; },
    get bloom() { return bloom; }, get grade() { return grade; },
    /* returns true if post-processing can run on this GPU/browser */
    supported(r) { return !!(THREE.EffectComposer && THREE.UnrealBloomPass && THREE.WebGLMultisampleRenderTarget && r.capabilities.isWebGL2 && r.extensions.has('EXT_color_buffer_float')); },
    init(r, s, c, width, height, pixelRatio) { renderer = r; scene = s; camera = c; w = width; h = height; pr = pixelRatio; },
    resize(width, height, pixelRatio) {
      w = width; h = height; pr = pixelRatio;
      if (composer) { composer.setSize(Math.max(1, w * pr | 0), Math.max(1, h * pr | 0)); }
    },
    enable(v) {
      if (v && !composer) { try { if (!this.supported(renderer)) return (on = false); build(); } catch (e) { console.warn('post-processing unavailable', e); composer = null; return (on = false); } }
      return (on = !!v && !!composer);
    },
    render(dt) {
      if (!on) { renderer.render(scene, camera); return; }
      t += dt || 0.016; grade.uniforms.time.value = t;
      try { composer.render(dt || 0.016); } catch (e) { console.warn('post-processing failed, switching it off', e); on = false; renderer.render(scene, camera); }
    },
  };
})();
