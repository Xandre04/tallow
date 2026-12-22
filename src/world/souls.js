// SOULS: the trapped night-shift workers, as praying figures of candle wax (assets/models/soul.glb, built by blender/soul.py).
// Three people, three poses: head bowed over joined palms with a candle grown out of the crown; face thrown up, the wick
// burning in the open mouth; sunk to the waist with joined hands held up, the fingertips alight. Story (story.js) owns
// the effigy logic (heat, softening, freeing, ending); this module only draws them:
//   SoulFigure   one figure: its mesh, warm emissive "subsurface" wax material with heat glow, softening sag and the
//                slump when freed (vertex shader), its flame slot
//   SoulFlames   every wick flame in one Points draw (flickering sprites, like the Tallow Man's)
//   SoulLight    at most one small non-shadow PointLight, lent to the nearest burning soul (none on 'low')
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { QUALITY } from '../core/settings.js';

export const SOUL_POSES = ['bowed', 'crying', 'sunk'];
const FLAME_SIZE = 0.25;
const SLUMP_START = 0.5, SLUMP_TIME = 2.0;     // seconds after freeing: the flame gutters, then the wax gives way
export const SLUMP_DONE = SLUMP_START + SLUMP_TIME;
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Resolves to one { geometry, map, normalMap, flame (wick tip) } per pose, or null if the file is missing. */
export async function loadSoulAsset(url = './assets/models/soul.glb') {
  try {
    const gltf = await new GLTFLoader().loadAsync(url), out = [];
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse((o) => {
      const m = /^(soul|flame)_(\d)$/.exec(o.name); if (!m) return;
      const f = out[m[2]] || (out[m[2]] = {});
      if (m[1] === 'flame') { f.flame = new THREE.Vector3().setFromMatrixPosition(o.matrixWorld); return; }
      f.geometry = o.geometry.clone().applyMatrix4(o.matrixWorld);
      f.map = o.material.map; f.normalMap = o.material.normalMap; f.map.anisotropy = 4;
    });
    return out.length === SOUL_POSES.length && out.every((f) => f?.geometry && f.flame) ? out : null;
  } catch (e) {
    console.info('[souls] soul.glb not loaded, using a plain stand-in.', e?.message || e);
    return null;
  }
}

/** Crude stand-in if the model is missing: a hunched candle. */
function fallbackFigure() {
  const parts = [new THREE.CylinderGeometry(0.17, 0.2, 0.55, 12).translate(0, 0.8, 0), new THREE.SphereGeometry(0.13, 12, 9).translate(0, 1.2, 0.04), new THREE.CylinderGeometry(0.2, 0.42, 0.55, 12).translate(0, 0.27, 0)];
  const geos = parts.map((g) => g.toNonIndexed()), n = geos.reduce((a, g) => a + g.attributes.position.count, 0), pos = new Float32Array(n * 3);
  let o = 0; for (const g of geos) { pos.set(g.attributes.position.array, o * 3); o += g.attributes.position.count; }
  const geometry = new THREE.BufferGeometry(); geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geometry.computeVertexNormals();
  return { geometry, flame: new THREE.Vector3(0, 1.36, 0.04) };
}

/** Pale wax: baked colour, warm emissive glow that is stronger near the flame, at thin edges and with heat. */
function waxMaterial({ flame, map = null, normalMap = null }, near = 1) {
  const m = new THREE.MeshStandardMaterial({ map, normalMap, color: map ? 0x91897b : 0xb0602a, roughness: 0.42, metalness: 0, emissive: 0xffffff, emissiveIntensity: 1 });
  const u = { uGlow: { value: 0.35 }, uFlame: { value: flame.clone() }, uMelt: { value: 0 }, uSoft: { value: 0 }, uLit: { value: 1 }, uNear: { value: near } };
  m.userData.uniforms = u;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = 'uniform float uMelt; uniform float uSoft; varying vec3 vSoulPos;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      {
        // softening: a slight sag; slump: the figure sinks into its own puddle and spreads at the floor
        float h = max(transformed.y, 0.0);
        float m = uMelt;
        float y = h * (1.0 - 0.035 * uSoft) * (1.0 - 0.8 * m) - 0.06 * m * m * smoothstep(0.0, 1.8, h);
        float low = 1.0 - smoothstep(0.0, 0.7, y);
        transformed.xz *= 1.0 + m * (0.12 + 0.5 * low * low);
        transformed.y = max(y, h * 0.02);
        vSoulPos = vec3(position.x, h, position.z);
      }`);
    sh.fragmentShader = 'uniform float uGlow; uniform vec3 uFlame; uniform float uLit; uniform float uNear; varying vec3 vSoulPos;\n' + sh.fragmentShader
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      {
        // light scattered through the wax: strongest round the burning wick, at grazing edges, and when heated
        float d = distance(vSoulPos, uFlame);
        float nearFlame = uLit * uNear * (exp(-d * d * 7.0) * 0.9 + exp(-d * 2.2) * 0.45);
        float rim = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 2.2);
        totalEmissiveRadiance = diffuseColor.rgb * vec3(1.0, 0.80, 0.56) * 1.35 * (uGlow * (0.18 + nearFlame) + rim * (0.12 + 0.5 * uGlow));
      }`);
  };
  m.customProgramCacheKey = () => 'soul-wax';
  return m;
}

export class SoulFigure {
  /** asset from loadSoulAsset (or null), pose index, flames (SoulFlames). */
  constructor(asset, pose, flames) {
    const A = asset ? asset[pose % asset.length] : fallbackFigure();
    this.pose = SOUL_POSES[pose % SOUL_POSES.length]; this.flames = flames;
    this.group = new THREE.Group(); this.group.name = 'soul';
    const mouth = this.pose === 'crying';        // this flame burns right in front of the face: keep it from bleaching it
    this.material = waxMaterial(A, mouth ? 0.35 : 1); this.lightUp = mouth ? 0.24 : 0.05;
    this.u = this.material.userData.uniforms;
    this.body = new THREE.Mesh(A.geometry, this.material);
    this.body.name = 'soul-body'; this.body.receiveShadow = true;
    this.group.add(this.body);
    this.flameLocal = A.flame.clone(); this.flameLocal.y += FLAME_SIZE * 0.4;   // centre of the flame sprite, above the wick
    this.slot = flames.add(FLAME_SIZE);
    this.flame = 1;  // 0..1 how much it burns
    this.heat = 0; this.slumpT = -1; this.time = Math.random() * 10;
    this._w = new THREE.Vector3();
  }

  /** World position of the flame (after the slump has lowered it). */
  flameWorld(out = this._w) {
    out.copy(this.flameLocal);
    const m = this.u.uMelt.value; out.y = out.y * (1 - 0.8 * m) - 0.06 * m * m;
    return this.group.localToWorld(out);
  }

  /** heat 0..1, heating: under the flashlight right now. */
  update(dt, heat, heating) {
    this.time += dt;
    const u = this.u, t = this.time;
    this.heat = heat;
    if (this.slumpT >= 0) {
      this.slumpT += dt;
      const s = this.slumpT;
      // the flame gutters: stutters, shrinks, goes out
      const g = 1 - smooth(0, SLUMP_START + 0.6, s);
      this.flame = g * (0.55 + 0.45 * Math.abs(Math.sin(s * 23) * Math.sin(s * 7.3)));
      u.uMelt.value = smooth(SLUMP_START, SLUMP_START + SLUMP_TIME, s);
      u.uGlow.value = 0.25 + 0.5 * (1 - u.uMelt.value) * g + 0.12 * (1 - smooth(SLUMP_START, SLUMP_DONE + 2, s));
      u.uLit.value = this.flame;
    } else {
      this.flame = 1 + 0.35 * heat + (heating ? 0.15 * Math.sin(t * 19) : 0);
      const glow = 0.32 + 0.38 * heat + (heating ? 0.14 + Math.sin(t * 17) * 0.05 : 0);
      u.uGlow.value += (glow - u.uGlow.value) * Math.min(1, dt * 6);
      u.uSoft.value = heat;
      u.uLit.value = 0.85 + 0.15 * Math.sin(t * 11) * Math.sin(t * 3.7);
    }
    this.flames.set(this.slot, this.flameWorld(), this.flame);
  }

  /** Freed: flame gutters out, the wax slumps into its puddle. */
  startSlump() { if (this.slumpT < 0) this.slumpT = 0; }
  /** Undo the slump (wax-press restore to a time before it was freed). */
  reset() {
    this.slumpT = -1; this.flame = 1; this.u.uMelt.value = 0;
  }
  get slumped() { return this.slumpT >= SLUMP_DONE; }
}

/** Every soul flame in one Points draw call. */
export class SoulFlames {
  constructor(max = 4) {
    this.max = max; this.n = 0;
    const g = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(max * 3), 3); this.pos.setUsage(THREE.DynamicDrawUsage);
    this.amt = new THREE.BufferAttribute(new Float32Array(max), 1); this.amt.setUsage(THREE.DynamicDrawUsage);
    const phase = new Float32Array(max), size = new Float32Array(max);
    for (let i = 0; i < max; i++) phase[i] = Math.random() * 10;
    g.setAttribute('position', this.pos); g.setAttribute('aAmount', this.amt);
    g.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1)); g.setAttribute('aSize', this.size = new THREE.BufferAttribute(size, 1));
    g.setDrawRange(0, 0);
    this.material = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uScale: { value: 400 } },
      vertexShader: `
        attribute float aPhase; attribute float aSize; attribute float aAmount;
        uniform float uTime; uniform float uScale;
        varying float vFlick; varying float vFade; varying float vAmt; varying float vSway;
        void main() {
          float f = 0.82 + 0.12 * sin(uTime * 11.0 + aPhase * 7.0) + 0.08 * sin(uTime * 27.0 + aPhase * 3.0) + 0.06 * sin(uTime * 4.3 + aPhase);
          vFlick = f; vAmt = aAmount;
          vSway = 0.12 * sin(uTime * 3.1 + aPhase) + 0.06 * sin(uTime * 8.7 + aPhase * 2.0);
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          float dist = -mv.z;
          vFade = exp(-dist * 0.04);
          gl_PointSize = aAmount < 0.01 ? 0.0 : clamp(aSize * (0.75 + 0.25 * min(aAmount, 1.4)) * uScale / max(dist, 0.05), 0.0, 220.0);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        varying float vFlick; varying float vFade; varying float vAmt; varying float vSway;
        void main() {
          vec2 uv = gl_PointCoord * 2.0 - 1.0;
          uv.y = -uv.y;                                   // +y up
          float v = uv.y;
          uv.x -= vSway * (v + 0.8) * 0.5;                // the tip sways
          float hgt = clamp(vAmt, 0.0, 1.3);
          float vv = (v + 0.85) / max(hgt, 0.15) - 0.85;  // a guttering flame shrinks toward the wick
          float w = mix(0.3, 0.02, clamp((vv + 0.75) / 1.6, 0.0, 1.0)) * mix(1.0, 0.8, hgt - 1.0);
          float core = exp(-pow(uv.x / (w * 0.5), 2.0) - pow((vv + 0.5) / 0.32, 2.0));
          float body = exp(-pow(uv.x / w, 2.0) - pow((vv + 0.15) / 0.7, 2.0));
          float blue = exp(-pow(uv.x / 0.12, 2.0) - pow((vv + 0.78) / 0.08, 2.0)) * 0.5;
          float halo = exp(-dot(uv, uv) * 3.0) * 0.16 * min(vAmt, 1.0);
          vec3 col = vec3(1.0, 0.96, 0.8) * core * 1.7 + vec3(1.0, 0.55, 0.14) * body + vec3(0.25, 0.35, 1.0) * blue + vec3(1.0, 0.42, 0.1) * halo;
          float k = vFlick * vFade * min(vAmt, 1.0);
          if (k * (core + body + halo) < 0.003) discard;
          gl_FragColor = vec4(col * k, 1.0);
        }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(g, this.material);
    this.points.name = 'soul-flames'; this.points.frustumCulled = false; this.points.renderOrder = 3;
  }
  add(size) { const i = this.n++; this.size.setX(i, size); this.size.needsUpdate = true; this.points.geometry.setDrawRange(0, this.n); return i; }
  set(i, p, amount) { this.pos.setXYZ(i, p.x, p.y, p.z); this.amt.setX(i, amount); this.pos.needsUpdate = true; this.amt.needsUpdate = true; }
  update(time, renderer, camera) {
    this.material.uniforms.uTime.value = time;
    this.material.uniforms.uScale.value = (renderer.domElement.height || 540) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
  }
}

/** One small flickering PointLight (no shadows) lent to the nearest burning soul; not created on 'low'. */
export class SoulLight {
  constructor(game, scene) {
    this.game = game; this.scene = scene; this.light = null; this.w = 0; this.target = null;
    this.setQuality();
    game.events.on('settingsChanged', ({ key }) => { if (key === 'quality') this.setQuality(); });
  }
  setQuality() {
    const q = QUALITY[this.game.settings.quality] || QUALITY.medium;
    const want = q !== QUALITY.low;
    if (want && !this.light) {
      this.light = new THREE.PointLight(0xff9440, 0, 5.5, 2); this.light.castShadow = false; this.light.name = 'soul-light';
      this.scene.add(this.light);
    } else if (!want && this.light) { this.scene.remove(this.light); this.light.dispose?.(); this.light = null; }
  }
  /** figures: SoulFigure[]; p: player position. */
  update(dt, figures, p) {
    if (!this.light) return;
    let best = null, bd = 14 * 14;
    for (const f of figures) {
      if (f.flame < 0.02) continue;
      const w = f.flameWorld(), d = (w.x - p.x) ** 2 + (w.z - p.z) ** 2;
      if (d < bd) { bd = d; best = f; }
    }
    if (best !== this.target) { this.w = Math.max(0, this.w - dt * 4); if (this.w <= 0) this.target = best; }
    else this.w = Math.min(1, this.w + dt * 2);
    const f = this.target;
    if (!f) { this.light.intensity = 0; return; }
    const w = f.flameWorld(); this.light.position.set(w.x, w.y + f.lightUp, w.z);
    const t = f.time;
    this.light.intensity = 2.6 * this.w * Math.min(1.3, f.flame) * (0.85 + 0.1 * Math.sin(t * 13) + 0.06 * Math.sin(t * 29.0));
  }
}
