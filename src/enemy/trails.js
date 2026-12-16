// Melting wax trails: the Tallow Man leaves drips and footprint puddles where it walks. One InstancedMesh ring
// buffer (1 draw call, no shadow casting); each decal stores its birth time and the shader does the cooling
// (glowing orange -> pale wax over ~60 s) and the final dissolve, so there is no per-frame CPU work per decal.
// Fresh wax (< FRESH s) counts as the 'wet' footstep surface (wraps world.getFloorType).
import * as THREE from 'three';
import { QUALITY } from '../core/settings.js';
import { getSaves } from '../core/saves.js';

const MAX = 160;                                   // instances allocated (high quality cap)
const CAP = { low: 48, medium: 100, high: 160 };   // live decals per quality
const STEP = { low: 1.5, medium: 0.95, high: 0.95 }; // metres walked between footprints
const COOL = 60, LIFE = 85, FRESH = 18;            // seconds: cooled, gone, counts as 'wet'

function blobTexture() {
  const S = 64, c = document.createElement('canvas'); c.width = c.height = S;
  const x = c.getContext('2d'), img = x.createImageData(S, S);
  // irregular splat: radial falloff warped by a few lobes + speckle, value = "thickness"
  const lobes = [[0.0, 0.18], [1.7, 0.12], [3.1, 0.2], [4.4, 0.1], [5.5, 0.16]];
  for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
    const u = (i + 0.5) / S * 2 - 1, v = (j + 0.5) / S * 2 - 1, a = Math.atan2(v, u), r = Math.hypot(u, v);
    let edge = 0.62;
    for (const [la, lr] of lobes) edge += lr * Math.pow(Math.max(0, Math.cos(a - la)), 6);
    const n = Math.sin(i * 0.9) * Math.sin(j * 1.3) * 0.04 + (Math.random() - 0.5) * 0.06;
    const t = Math.max(0, Math.min(1, (edge - r) / edge + n));
    const k = (j * S + i) * 4;
    img.data[k] = img.data[k + 1] = img.data[k + 2] = Math.round(Math.min(1, t * 1.6) * 255);
    img.data[k + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.NoColorSpace;
  return tex;
}

export class WaxTrails {
  constructor(game) {
    this.game = game;
    this.time = 0; this.head = 0; this.count = 0;
    this.acc = 0; this.foot = 1; this.dripT = 0;
    this.last = { x: 0, z: 0, ok: false };
    this.recs = Array.from({ length: MAX }, () => ({ x: 0, z: 0, r: 0, born: -1e9 }));
    // wax-press restore: the monster is somewhere else now, so its old trails are wiped (nothing to save)
    getSaves(game).register('trails', { save: () => ({}), restore: () => this.clear() });

    const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.aBorn = new THREE.InstancedBufferAttribute(new Float32Array(MAX).fill(-1e9), 1);
    geo.setAttribute('aBorn', this.aBorn);
    const uniforms = { uTrailTime: { value: 0 } };
    this.uniforms = uniforms;
    const mat = new THREE.MeshStandardMaterial({
      color: 0xd8cba3, roughness: 0.28, metalness: 0, alphaMap: blobTexture(), alphaTest: 0.5,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uTrailTime = uniforms.uTrailTime;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aBorn; uniform float uTrailTime; varying float vAge;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAge = uTrailTime - aBorn;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>\nvarying float vAge;\nconst float COOL = ${COOL.toFixed(1)}; const float LIFE = ${LIFE.toFixed(1)};`)
        .replace('#include <alphamap_fragment>', `
          float tThick = texture2D( alphaMap, vAlphaMapUv ).g;
          // fresh wax is a thinner, wider film; it shrinks a little as it sets, then dissolves at the end
          float tSet = clamp(vAge / COOL, 0.0, 1.0);
          float tGone = clamp((vAge - (LIFE - 12.0)) / 12.0, 0.0, 1.0);
          diffuseColor.a = step(0.18 + 0.12 * tSet + 0.8 * tGone, tThick);
          float tHeat = pow(1.0 - tSet, 2.5);
          diffuseColor.rgb = mix(diffuseColor.rgb * mix(0.55, 1.0, tThick), vec3(0.62, 0.2, 0.03), tHeat * 0.85);`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          totalEmissiveRadiance += vec3(1.0, 0.36, 0.07) * (tHeat * tHeat * 1.6 + tHeat * 0.1) * tThick;`);
    };
    mat.customProgramCacheKey = () => 'tallow-wax-trail';
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX);
    this.mesh.name = 'WaxTrails';
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;   // decals spread over the level; a single cheap draw
    this.mesh.receiveShadow = true; this.mesh.castShadow = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    game.scene.add(this.mesh);
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._p = new THREE.Vector3(); this._s = new THREE.Vector3(); this._y = new THREE.Vector3(0, 1, 0);

    // fresh wax is slippery and wet underfoot
    const w = game.world;
    if (w?.getFloorType && !w._waxTrailWrapped) {
      const orig = w.getFloorType.bind(w);
      w.getFloorType = (x, z) => (this.isFreshAt(x, z) ? 'wet' : orig(x, z));
      w._waxTrailWrapped = true;
    }
  }

  get cap() { return CAP[this.game.settings?.quality] || CAP.medium; }

  /** Place one decal. */
  spawn(x, z, size, stretch = 1, yaw = Math.random() * Math.PI * 2) {
    const cap = this.cap;
    if (this.head >= cap) this.head = 0;
    const i = this.head++;
    this.count = Math.min(cap, Math.max(this.count, i + 1));
    this.mesh.count = this.count;
    const rec = this.recs[i]; rec.x = x; rec.z = z; rec.r = size * 0.45; rec.born = this.time;
    this._q.setFromAxisAngle(this._y, yaw);
    this._m.compose(this._p.set(x, 0.012 + (i % 7) * 0.0006, z), this._q, this._s.set(size, 1, size * stretch));
    this.mesh.setMatrixAt(i, this._m);
    this.mesh.instanceMatrix.addUpdateRange(i * 16, 16);
    this.mesh.instanceMatrix.needsUpdate = true;
    this.aBorn.array[i] = this.time;
    this.aBorn.addUpdateRange(i, 1);
    this.aBorn.needsUpdate = true;
  }

  /** Called every playing frame with the monster's position, facing and speed. */
  update(dt, pos, yaw, speed, active) {
    this.time += dt;
    this.uniforms.uTrailTime.value = this.time;
    if (!active) { this.last.ok = false; return; }
    if (!this.last.ok) { this.last.x = pos.x; this.last.z = pos.z; this.last.ok = true; return; }
    const moved = Math.hypot(pos.x - this.last.x, pos.z - this.last.z);
    this.last.x = pos.x; this.last.z = pos.z;
    if (moved > 3) return; // teleported
    const q = this.game.settings?.quality || 'medium';
    this.acc += moved;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    if (this.acc >= (STEP[q] || 0.95)) {
      // footprint smear on alternating feet, stretched along the walking direction
      this.acc = 0; this.foot = -this.foot;
      const off = 0.13 * this.foot;
      this.spawn(pos.x + fz * off, pos.z - fx * off, 0.26 + Math.random() * 0.12, 1.5 + Math.min(1, speed / 4), yaw + (Math.random() - 0.5) * 0.3);
    }
    // drips fall from the body now and then, more when it is standing still (a puddle grows under it)
    this.dripT -= dt;
    if (this.dripT <= 0 && q !== 'low') {
      this.dripT = speed > 0.3 ? 1.6 + Math.random() * 1.8 : 2.8 + Math.random() * 2;
      const a = Math.random() * Math.PI * 2, r = Math.random() * 0.35;
      this.spawn(pos.x + Math.cos(a) * r + fx * 0.15, pos.z + Math.sin(a) * r + fz * 0.15, speed > 0.3 ? 0.14 + Math.random() * 0.08 : 0.3 + Math.random() * 0.2);
    }
  }

  /** Remove every decal. */
  clear() {
    for (const r of this.recs) r.born = -1e9;
    this.aBorn.array.fill(-1e9); this.aBorn.clearUpdateRanges?.(); this.aBorn.needsUpdate = true;
    this.head = 0; this.count = 0; this.mesh.count = 0; this.acc = 0; this.last.ok = false;
  }

  isFreshAt(x, z) {
    const t = this.time - FRESH;
    for (let i = 0; i < this.count; i++) {
      const r = this.recs[i]; if (r.born < t) continue;
      const dx = x - r.x, dz = z - r.z, rr = r.r + 0.15;
      if (dx * dx + dz * dz < rr * rr) return true;
    }
    return false;
  }

  /** Debug: how many decals are live and how many are still glowing. */
  info() {
    let fresh = 0, glowing = 0;
    for (let i = 0; i < this.count; i++) { const a = this.time - this.recs[i].born; if (a < FRESH) fresh++; if (a < COOL * 0.5) glowing++; }
    return { count: this.count, cap: this.cap, fresh, glowing };
  }
}
