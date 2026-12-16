// TALLOW — post-processing. RenderPass -> custom "film" ShaderPass -> OutputPass (tone mapping + sRGB).
// Low quality skips the composer and renders straight to the canvas. See DESIGN.md "Post-processing".
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { QUALITY } from '../core/settings.js';

// Works on linear HDR colour (before OutputPass applies ACES + sRGB), so all effects are multiplicative
// and the mean brightness is compensated (uGain) to match the plain renderer output.
const FilmShader = {
  name: 'TallowFilmShader',
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uResolution: { value: new THREE.Vector2(1, 1) },
    uGain: { value: 1.0 },
    uFear: { value: 0 },
    uPulse: { value: 0 },
    uHide: { value: 0 },
    uShock: { value: 0 },       // aberration spike (scares)
    uDistort: { value: 0 },     // extra barrel distortion (death)
    uNoise: { value: 0 },       // extra grain (death)
    uDark: { value: 0 },        // dark flash (glimpse / blackout)
    uFlash: { value: 0 },       // additive coloured flash
    uFlashColor: { value: new THREE.Color(1, 1, 1) },
    uMad: { value: 0 },         // low sanity 0..1 (player/sanity.js): wobble, desaturation, aberration
    uGhost: { value: new THREE.Vector3() }, // false shape at the edge of view: xy uv, z alpha
    uGamma: { value: 1.0 },     // Brightness setting (render/brightness.js): shadow lift around mid grey
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
  `,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    uniform float uTime, uGain, uFear, uPulse, uHide, uShock, uDistort, uNoise, uDark, uFlash;
    uniform vec2 uResolution;
    uniform vec3 uFlashColor;
    uniform float uMad;
    uniform vec3 uGhost;
    uniform float uGamma;
    varying vec2 vUv;

    float hash(vec2 p) { p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }

    void main() {
      float aspect = uResolution.x / max(uResolution.y, 1.0);
      vec2 c = vUv - 0.5;
      vec2 ca = vec2(c.x * aspect, c.y);
      float r2 = dot(ca, ca);

      // subtle barrel lens distortion (+ heavy on death)
      float k = 0.025 + uDistort * 0.35 + uShock * 0.04;
      vec2 uv = 0.5 + c * (1.0 - k * 0.5 + k * r2);
      // death wobble
      uv += uDistort * 0.012 * vec2(sin(uv.y * 40.0 + uTime * 23.0), cos(uv.x * 33.0 - uTime * 19.0));
      // low sanity: slow warping wobble, stronger toward the edges
      uv += uMad * (0.003 + r2 * 0.012) * vec2(sin(uv.y * 7.0 + uTime * 1.3), sin(uv.x * 5.0 - uTime * 0.9 + 1.7));

      // radial chromatic aberration
      float ab = (0.0018 + uFear * 0.006 + uPulse * 0.003 + uShock * 0.03 + uDistort * 0.02 + uMad * 0.01) * (0.25 + r2 * 2.0);
      vec2 dir = c;
      vec3 col;
      col.r = texture2D(tDiffuse, uv + dir * ab).r;
      col.g = texture2D(tDiffuse, uv).g;
      col.b = texture2D(tDiffuse, uv - dir * ab).b;

      // grade: slight desaturation + cold green-grey
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(l), col, 0.72 - uFear * 0.15 - uMad * 0.45);
      // false shape: a tall faint figure at the edge of view (darkens, with a pale waxy rim)
      if (uGhost.z > 0.001) {
        vec2 gq = vec2((vUv.x - uGhost.x) * aspect, vUv.y - uGhost.y);
        float body = 1.0 - smoothstep(0.0, 0.03, length(vec2(gq.x / (0.05 + max(-gq.y, 0.0) * 0.12), (gq.y + 0.12) / 0.2)) - 0.9);
        float head = 1.0 - smoothstep(0.0, 0.012, length(gq - vec2(0.004, 0.1)) - 0.028);
        float sh = max(body, head) * (0.75 + 0.25 * sin(uTime * 31.0 + gq.y * 60.0));
        col *= 1.0 - uGhost.z * sh * 0.8;
        col += vec3(0.010, 0.009, 0.006) * uGhost.z * sh * (1.0 - sh);
      }
      col *= vec3(0.93, 1.02, 0.98);
      col += vec3(-0.0004, 0.0003, 0.0004) * (1.0 - smoothstep(0.0, 0.05, l)); // tint the blacks slightly

      // vignette (tighter + darker when hidden, stronger with fear, pulsing)
      float vr = length(ca) / 0.82;
      float vStart = 0.42 - uMad * 0.08 - uFear * 0.12 - uPulse * 0.06 - uHide * 0.22;
      float vEnd = 1.15 - uFear * 0.2 - uHide * 0.45;
      float vig = 1.0 - smoothstep(vStart, vEnd, vr);
      vig = mix(1.0, vig, 0.82 + uHide * 0.18);
      col *= vig;

      // brightness compensation so post on/off look equally bright
      col *= uGain;
      col = 0.18 * pow(max(col, 0.0) / 0.18, vec3(uGamma)); // Brightness setting

      // animated film grain (mostly multiplicative, tiny additive so blacks shimmer)
      vec2 px = floor(vUv * uResolution / 1.5);
      float n = hash(px + fract(uTime * 7.31) * 113.0) - 0.5;
      float g = 0.10 + uFear * 0.05 + uMad * 0.06 + uNoise * 0.6;
      col *= 1.0 + n * g;
      col += n * (0.0012 + uNoise * 0.04);

      // scare flashes
      col *= 1.0 - uDark * 0.92;
      col += uFlashColor * uFlash;

      gl_FragColor = vec4(max(col, 0.0), 1.0);
    }
  `,
};

export class PostFX {
  constructor(game) {
    this.game = game;
    this.enabled = false;
    this.composer = null;
    this.filmPass = null;
    this.t = 0;
    // decaying scare values
    this.shock = 0; this.distort = 0; this.noise = 0; this.dark = 0; this.flash = 0;
    this.hide = 0; this.hideTarget = 0;
    this.deathTime = -1;
  }

  async init() {
    const { renderer, scene, camera, events } = this.game;
    renderer.info.autoReset = false;
    this.composer = new EffectComposer(renderer); // HalfFloatType targets by default
    this.composer.renderTarget1.texture.type = THREE.HalfFloatType;
    this.composer.renderTarget2.texture.type = THREE.HalfFloatType;
    this.composer.addPass(new RenderPass(scene, camera));
    this.filmPass = new ShaderPass(FilmShader);
    this.composer.addPass(this.filmPass);
    this.composer.addPass(new OutputPass());
    this.u = this.filmPass.uniforms;
    this.setSize(window.innerWidth, window.innerHeight);
    this.applyQuality();

    events.on('settingsChanged', ({ key }) => { if (key === 'quality') this.applyQuality(); });
    events.on('scare', ({ kind } = {}) => this.scare(kind));
    events.on('playerDied', () => this.scare('death'));
    events.on('hide', ({ hidden } = {}) => { this.hideTarget = hidden ? 1 : 0; });
    events.on('stateChanged', ({ state }) => { if (state === 'menu') this.hideTarget = 0; });
  }

  applyQuality() {
    const q = QUALITY[this.game.settings.quality] || QUALITY.medium;
    this.enabled = q.post !== false;
    // MSAA for the scene pass: the composer's targets otherwise have none, so thin geometry (locker louvres, trims,
    // pipes) shimmers and flickers as you move. Only the first target is rendered into by the scene pass.
    const samples = q.msaa ?? 4;
    const rt = this.composer?.renderTarget1;
    if (rt && rt.samples !== samples) { rt.samples = samples; rt.dispose(); this.composer.renderTarget2.samples = samples; this.composer.renderTarget2.dispose(); }
  }

  scare(kind) {
    switch (kind) {
      case 'glimpse': this.dark = 1; this.shock = 1; this.flash = 0; break;
      case 'knock': this.shock = Math.max(this.shock, 0.7); this.noise = Math.max(this.noise, 0.2); break;
      case 'lampBurst': this.flash = 0.45; this.u?.uFlashColor.value.setRGB(1.0, 0.9, 0.7); this.shock = Math.max(this.shock, 0.5); break;
      case 'apparition': this.shock = 1; this.noise = Math.max(this.noise, 0.5); this.distort = Math.max(this.distort || 0, 0.4); break;
      case 'surge': this.flash = 0.3; this.u?.uFlashColor.value.setRGB(0.75, 0.85, 1.0); this.dark = Math.max(this.dark, 0.9); this.shock = Math.max(this.shock, 0.8); break;
      case 'blackout': this.dark = Math.max(this.dark, 0.8); this.shock = Math.max(this.shock, 0.5); break;
      case 'slam': this.shock = Math.max(this.shock, 0.6); this.noise = Math.max(this.noise, 0.15); break;
      case 'death':
        this.deathTime = 0; this.shock = 1; this.distort = 1; this.noise = 1;
        this.flash = 0.35; this.u?.uFlashColor.value.setRGB(1.0, 0.25, 0.18);
        break;
      default: this.shock = Math.max(this.shock, 0.5);
    }
  }

  setSize(w, h) {
    if (!this.composer) return;
    const pr = this.game.renderer.getPixelRatio();
    this.composer.setPixelRatio(pr); // also resizes
    this.composer.setSize(w, h);
    this.u.uResolution.value.set(w * pr, h * pr);
  }

  render(dt = 0) {
    const { renderer, scene, camera } = this.game;
    renderer.info.reset(); // autoReset is off so info.render.calls covers the whole frame (scene + post passes)
    if (!this.enabled || !this.composer) { renderer.render(scene, camera); return; }
    this.t += dt;
    const u = this.u;
    const fear = Math.min(Math.max(this.game.fear || 0, 0), 1);

    // decays
    const e = (rate) => Math.exp(-dt * rate);
    this.shock *= e(3.5); this.dark *= e(2.2);
    if (this.deathTime >= 0) {
      this.deathTime += dt;
      // white/red strobe for the first moments, then heavy settled distortion
      const dtm = this.deathTime;
      const strobe = dtm < 0.6 ? (Math.sin(dtm * 60) > 0 ? 1 : 0.3) : 0;
      if (dtm < 0.6) u.uFlashColor.value.setRGB(1.0, strobe > 0.5 ? 0.9 : 0.12, strobe > 0.5 ? 0.85 : 0.08);
      this.flash = dtm < 0.6 ? 0.3 * strobe : this.flash * e(2.5);
      this.distort = Math.max(0.35, this.distort * e(1.2));
      this.noise = Math.max(0.25, this.noise * e(1.0));
      if (this.game.state !== 'dead') { this.deathTime = -1; }
    } else {
      this.flash *= e(3); this.distort *= e(2); this.noise *= e(2);
    }
    this.hide += (this.hideTarget - this.hide) * (1 - e(4));

    u.uTime.value = this.t % 1000;
    u.uFear.value = fear;
    u.uPulse.value = fear > 0.02 ? fear * (0.5 + 0.5 * Math.sin(this.t * (2.2 + fear * 3.5))) : 0;
    u.uHide.value = this.hide;
    u.uShock.value = this.shock;
    u.uDistort.value = this.distort;
    u.uNoise.value = this.noise;
    u.uDark.value = this.dark;
    u.uFlash.value = this.flash;
    u.uGain.value = GAIN;
    const sfx = this.game.sanityMeter?.fx; // low sanity (player/sanity.js)
    u.uMad.value = sfx && this.game.state === 'playing' ? sfx.mad : 0;
    if (sfx) u.uGhost.value.set(sfx.ghost.x, sfx.ghost.y, this.game.state === 'playing' ? sfx.ghost.a : 0);
    this.composer.render(dt);
  }
}

// Compensates the vignette + grade so the mean image brightness matches quality 'low' (no post).
const GAIN = 1.075;
