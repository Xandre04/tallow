// First pass of the Medium/High picture. Draws the scene once (MSAA, with depth), then works out from the depth buffer:
//   half size   contact shading (ambient occlusion) in alpha, and lamp light hanging in the distant air in rgb
//   half .. 1/32 bloom from what is brighter than BLOOM_FROM (bulbs, flames, the furnace mouth, fuses)
// and lays all of it over the scene, in linear HDR, for the film pass to grade.
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { noiseTexture, surfaceTime } from './surface.js';

const LAMPS = 8, LEVELS = 5;
export const BLOOM_FROM = 2.2;
const VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const make = (uniforms, fragmentShader) => new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader, depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false });
const DEPTH = `
  uniform sampler2D tDepth; uniform vec2 uNearFar; uniform vec2 uTan;
  float viewZ(vec2 uv) { float d = texture2D(tDepth, uv).r; return uNearFar.x * uNearFar.y / (uNearFar.y - d * (uNearFar.y - uNearFar.x)); }
  vec3 viewPos(vec2 uv, float z) { return vec3((uv * 2.0 - 1.0) * uTan * z, -z); }`;

const AIR = `
  varying vec2 vUv; ${DEPTH}
  uniform vec2 uPx; uniform vec4 uLampPos[${LAMPS}]; uniform vec3 uLampCol[${LAMPS}]; uniform mat4 uView; uniform vec3 uEye; uniform sampler2D uNoise; uniform float uTime, uAir;
  float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
  void main() {
    float z = viewZ(vUv); vec3 P = viewPos(vUv, z);
    // normal from whichever neighbour lies on the same surface
    vec2 e = uPx;
    vec3 l = viewPos(vUv - vec2(e.x, 0.0), viewZ(vUv - vec2(e.x, 0.0))) - P, r = viewPos(vUv + vec2(e.x, 0.0), viewZ(vUv + vec2(e.x, 0.0))) - P;
    vec3 d = viewPos(vUv - vec2(0.0, e.y), viewZ(vUv - vec2(0.0, e.y))) - P, u = viewPos(vUv + vec2(0.0, e.y), viewZ(vUv + vec2(0.0, e.y))) - P;
    vec3 N = normalize(cross(abs(l.z) < abs(r.z) ? -l : r, abs(d.z) < abs(u.z) ? -d : u));
    float ao = 1.0;
    if (z < 30.0) {
      const float R = 0.5; float sum = 0.0, phi = ign(gl_FragCoord.xy) * 6.2831853;
      vec2 rad = min(R / (z * uTan) * 0.5, vec2(0.16));
      for (int i = 0; i < 10; i++) {
        float t = (float(i) + 0.5) / 10.0, a = float(i) * 2.3999632 + phi;
        vec2 q = vUv + vec2(cos(a), sin(a)) * t * rad;
        vec3 v = viewPos(q, viewZ(q)) - P; float vv = dot(v, v);
        sum += max(0.0, dot(v, N) - 0.012 * z - 0.004) / (vv + 0.02) * max(0.0, 1.0 - vv / (R * R)) * sqrt(vv + 0.0001);
      }
      ao = max(0.0, 1.0 - sum * 0.34);
      ao = mix(ao, 1.0, smoothstep(14.0, 30.0, z));
      ao = mix(1.0, ao, smoothstep(0.35, 0.9, z));        // not on your own hands
    }
    // light scattered toward the eye along the ray, exact for a point light: (atan b - atan a) / closest distance.
    // It only starts some metres away, so the air around you stays clear.
    vec3 air = vec3(0.0); float len = length(P); vec3 dir = P / len; float a0 = 3.5;
    if (len > a0 && uAir > 0.0) {
      for (int i = 0; i < ${LAMPS}; i++) {
        float w = uLampPos[i].w; if (w <= 0.0) continue;
        float b = dot(uLampPos[i].xyz, dir), h = max(0.3, length(uLampPos[i].xyz - dir * b));
        float s = (atan((len - b) / h) - atan((a0 - b) / h)) / h;
        vec3 wp = uEye + (dir * clamp(b, a0, len)) * mat3(uView);                                     // drifting, uneven
        float n = texture2D(uNoise, wp.xz * 0.045 + vec2(0.004, 0.0025) * uTime).r + texture2D(uNoise, vec2(wp.x + wp.z, wp.y * 1.6) * 0.07 - vec2(0.006, 0.003) * uTime).r;
        air += uLampCol[i] * w * s * (0.25 + 0.75 * n) * smoothstep(a0, a0 + 9.0, b + 2.0) * exp(-0.045 * max(b, 0.0));
      }
      air *= uAir;
    }
    gl_FragColor = vec4(air, ao);
  }`;
const BLUR = `
  varying vec2 vUv; uniform sampler2D tAir; uniform vec2 uDir; ${DEPTH}
  void main() {
    float z = viewZ(vUv), w = 1.0; vec4 c = texture2D(tAir, vUv);
    for (int i = -3; i <= 3; i++) { if (i == 0) continue;
      vec2 q = vUv + uDir * float(i); float k = exp(-float(i * i) * 0.12 - abs(viewZ(q) - z) * 12.0 / (0.3 + z * 0.25)); c += texture2D(tAir, q) * k; w += k; }
    gl_FragColor = c / w;
  }`;
const BRIGHT = `
  varying vec2 vUv; uniform sampler2D tIn; uniform vec2 uPx;
  vec4 tap(vec2 o) { vec3 c = min(texture2D(tIn, vUv + o * uPx).rgb, vec3(24.0)); float l = max(c.r, max(c.g, c.b)); c *= smoothstep(${BLOOM_FROM.toFixed(2)}, ${(BLOOM_FROM * 1.8).toFixed(2)}, l); return vec4(c, 1.0) / (1.0 + l); }
  void main() { vec4 s = tap(vec2(-1.0, -1.0)) + tap(vec2(1.0, -1.0)) + tap(vec2(-1.0, 1.0)) + tap(vec2(1.0, 1.0)); gl_FragColor = vec4(s.rgb / s.a, 1.0); }`;
const DOWN = `
  varying vec2 vUv; uniform sampler2D tIn; uniform vec2 uPx;
  void main() { gl_FragColor = vec4((texture2D(tIn, vUv).rgb * 4.0 + texture2D(tIn, vUv + uPx).rgb + texture2D(tIn, vUv - uPx).rgb + texture2D(tIn, vUv + vec2(uPx.x, -uPx.y)).rgb + texture2D(tIn, vUv + vec2(-uPx.x, uPx.y)).rgb) / 8.0, 1.0); }`;
const UP = `
  varying vec2 vUv; uniform sampler2D tIn, tBase; uniform vec2 uPx; uniform float uK;
  void main() {
    vec3 c = texture2D(tIn, vUv + vec2(-uPx.x, 0.0)).rgb + texture2D(tIn, vUv + vec2(uPx.x, 0.0)).rgb + texture2D(tIn, vUv + vec2(0.0, uPx.y)).rgb + texture2D(tIn, vUv - vec2(0.0, uPx.y)).rgb;
    c = c * 2.0 + texture2D(tIn, vUv + uPx).rgb + texture2D(tIn, vUv - uPx).rgb + texture2D(tIn, vUv + vec2(uPx.x, -uPx.y)).rgb + texture2D(tIn, vUv + vec2(-uPx.x, uPx.y)).rgb;
    gl_FragColor = vec4(texture2D(tBase, vUv).rgb + c / 12.0 * uK, 1.0);
  }`;
const MIX = `
  varying vec2 vUv; uniform sampler2D tScene, tAir, tBloom; uniform float uBloom, uAo;
  void main() {
    vec3 c = texture2D(tScene, vUv).rgb; vec4 a = texture2D(tAir, vUv);
    float l = max(c.r, max(c.g, c.b));
    c *= mix(1.0, a.a, uAo * (1.0 - smoothstep(0.7, 2.0, l)));                    // things that glow aren't shaded
    c += a.rgb + texture2D(tBloom, vUv).rgb * uBloom;
    // highlights bend over instead of clipping, all channels together, so a warm lamp stays warm going into the ACES curve
    l = max(c.r, max(c.g, c.b)); if (l > 0.8) c *= (0.8 + (l - 0.8) / (1.0 + (l - 0.8) * 0.22)) / l;
    gl_FragColor = vec4(c, 1.0);
  }`;

export class ScenePass extends Pass {
  constructor(game) {
    super(); this.game = game; this.needsSwap = false; this.w = this.h = 4;
    const half = () => new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false });
    this.scene = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 });
    this.scene.depthTexture = new THREE.DepthTexture(4, 4, THREE.UnsignedIntType);
    this.air = [half(), half()];
    this.down = Array.from({ length: LEVELS }, half); this.up = Array.from({ length: LEVELS - 1 }, half);
    const v2 = () => ({ value: new THREE.Vector2() }), depth = { tDepth: { value: this.scene.depthTexture }, uNearFar: v2(), uTan: v2() };
    this.lampPos = Array.from({ length: LAMPS }, () => new THREE.Vector4()); this.lampCol = Array.from({ length: LAMPS }, () => new THREE.Color());
    this.mAir = make({ ...depth, uPx: v2(), uLampPos: { value: this.lampPos }, uLampCol: { value: this.lampCol }, uView: { value: new THREE.Matrix4() }, uEye: { value: new THREE.Vector3() }, uNoise: { value: noiseTexture() }, uTime: surfaceTime, uAir: { value: 0.0011 } }, AIR);
    this.mBlur = make({ ...depth, tAir: { value: null }, uDir: v2() }, BLUR);
    this.mBright = make({ tIn: { value: null }, uPx: v2() }, BRIGHT); this.mDown = make({ tIn: { value: null }, uPx: v2() }, DOWN);
    this.mUp = make({ tIn: { value: null }, tBase: { value: null }, uPx: v2(), uK: { value: 0.85 } }, UP);
    this.mMix = make({ tScene: { value: this.scene.texture }, tAir: { value: null }, tBloom: { value: null }, uBloom: { value: 0.16 }, uAo: { value: 0.85 } }, MIX);
    this.quad = new FullScreenQuad(this.mMix);
    this.vis = new Map(); this._v = new THREE.Vector3();
  }

  setSamples(n) { if (this.scene.samples !== n) { this.scene.samples = n; this.scene.dispose(); } }

  setSize(w, h) {
    this.w = w = Math.max(2, Math.floor(w)); this.h = h = Math.max(2, Math.floor(h));
    this.scene.setSize(w, h);
    const s = (rt, k) => rt.setSize(Math.max(1, Math.round(w / k)), Math.max(1, Math.round(h / k)));
    for (const a of this.air) s(a, 2);
    this.down.forEach((rt, i) => s(rt, 2 << i)); this.up.forEach((rt, i) => s(rt, 2 << i));
  }

  draw(renderer, material, target) { this.quad.material = material; renderer.setRenderTarget(target); this.quad.render(renderer); }

  /** The lamps that are lit around you, in view space. One you have no line to fades out: its haze would come through the wall. */
  gatherLamps(dt) {
    const g = this.game, cam = g.camera, ls = g.world.lampSys, eye = this._v.setFromMatrixPosition(cam.matrixWorld), ex = eye.x, ez = eye.z; let n = 0;
    const put = (key, x, y, z, color, k) => {
      if (n >= LAMPS) return;
      const see = g.grid.hasLineOfSight(ex, ez, x, z) ? 1 : 0, old = this.vis.get(key) ?? see, v = old + (see - old) * (1 - Math.exp(-dt * 5)); this.vis.set(key, v);
      if (k * v < 0.01) return;
      this._v.set(x, y, z).applyMatrix4(cam.matrixWorldInverse); this.lampPos[n].set(this._v.x, this._v.y, this._v.z, k * v); this.lampCol[n].copy(color); n++;
    };
    for (const s of ls.slots) if (s.lamp >= 0) { const l = ls.lamps[s.lamp]; put(s.lamp, l.x, l.y, l.z, s.light.color, 38 * s.w * l.f); }
    const f = g.level?.furnaceLight; if (f && f.intensity > 0.01) { f.getWorldPosition(this._v); put('furnace', this._v.x, this._v.y, this._v.z, f.color, Math.min(38, f.intensity)); }
    for (; n < LAMPS; n++) this.lampPos[n].w = 0;
  }

  render(renderer, _write, readBuffer, dt = 0) {
    const g = this.game, cam = g.camera, auto = renderer.autoClear, sm = renderer.shadowMap; renderer.autoClear = true;
    const mirrored = g.world.water?.reflect(renderer, g.scene, this.w, this.h);
    sm.autoUpdate = !mirrored;                                           // the mirrored view has just drawn this frame's shadows
    renderer.setRenderTarget(this.scene); renderer.render(g.scene, cam);
    sm.autoUpdate = true;
    this.gatherLamps(dt);
    const e = cam.projectionMatrix.elements, u = this.mAir.uniforms, hw = this.air[0].width, hh = this.air[0].height;
    u.uNearFar.value.set(cam.near, cam.far); u.uTan.value.set(1 / e[0], 1 / e[5]); u.uPx.value.set(1 / hw, 1 / hh); u.uView.value.copy(cam.matrixWorldInverse); u.uEye.value.setFromMatrixPosition(cam.matrixWorld);
    this.draw(renderer, this.mAir, this.air[0]);
    const b = this.mBlur.uniforms;
    b.tAir.value = this.air[0].texture; b.uDir.value.set(1 / hw, 0); this.draw(renderer, this.mBlur, this.air[1]);
    b.tAir.value = this.air[1].texture; b.uDir.value.set(0, 1 / hh); this.draw(renderer, this.mBlur, this.air[0]);
    this.mMix.uniforms.tAir.value = this.air[0].texture;
    // bloom
    const px = (m, rt) => m.uniforms.uPx.value.set(1 / rt.width, 1 / rt.height);
    this.mBright.uniforms.tIn.value = this.scene.texture; px(this.mBright, this.scene); this.draw(renderer, this.mBright, this.down[0]);
    for (let i = 1; i < LEVELS; i++) { this.mDown.uniforms.tIn.value = this.down[i - 1].texture; px(this.mDown, this.down[i - 1]); this.draw(renderer, this.mDown, this.down[i]); }
    let from = this.down[LEVELS - 1];
    for (let i = LEVELS - 2; i >= 0; i--) { const m = this.mUp.uniforms; m.tIn.value = from.texture; m.tBase.value = this.down[i].texture; px(this.mUp, from); this.draw(renderer, this.mUp, this.up[i]); from = this.up[i]; }
    this.mMix.uniforms.tBloom.value = from.texture;
    this.draw(renderer, this.mMix, this.renderToScreen ? null : readBuffer);
    renderer.autoClear = auto;
  }
}
