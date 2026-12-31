// Lamp lighting: fixed pool of PointLights assigned to the nearest lamps, per-lamp flicker patterns,
// instanced emissive bulbs, additive halos and fake light cones. No allocations in update().
import * as THREE from 'three';
import { QUALITY } from '../core/settings.js';
import { glowTexture, coneTexture } from './textures.js';

const LAMP_COLOR = new THREE.Color(0xffc977);   // warm, slightly sickly
const BASE_INTENSITY = 38;                       // candela (physically based lights)
const LIGHT_DISTANCE = 13;
const REASSIGN_EVERY = 0.25;
const FADE_RATE = 4;                            // 1/s -> 0.25 s fades
const ENEMY_FLICKER_DIST2 = 8 * 8;
const KEY_TAKES = 0.6, KEY_GIVES = 0.9;         // the shadow-casting spot takes 60% off the nearest lamp's plain light and shines down with 90%
const KEY_ANGLE = 1.3;                          // half angle of that spot: the floor and most of the walls

export class LampSystem {
  /** lamps: [{x, y, z, pattern}] ; pattern: 'steady'|'dim'|'stutter'|'dead' */
  constructor(game, lamps) {
    this.game = game;
    this.lamps = lamps.map((l, i) => ({ ...l, i, f: 0, timer: Math.random() * 5, burst: 0, hv: 1, slot: -1, ph: Math.random() * 100, inTarget: false }));
    this.slots = [];
    this.blackout = 0; this.relight = 0;
    this.t = 0; this.assignTimer = 0;
    this._cand = new Int32Array(this.lamps.length); this._score = new Float32Array(this.lamps.length);
    this.active = 0;
  }

  init(scene) {
    const T = THREE, game = this.game;
    const q = QUALITY[game.settings.quality] || QUALITY.medium;
    const n = q.lampLights;
    for (let i = 0; i < n; i++) {
      const L = new T.PointLight(LAMP_COLOR, 0, LIGHT_DISTANCE, 2);
      L.castShadow = false; scene.add(L);
      this.slots.push({ light: L, lamp: -1, w: 0 });
    }
    // The nearest lamp casts real shadows: a wide spot looking straight down from the bulb takes over most of that lamp's
    // light. The lamp hangs still, so its shadows do too, and the map is only redrawn when something in it can have moved.
    const K = (this.key = new T.SpotLight(LAMP_COLOR, 0, LIGHT_DISTANCE, KEY_ANGLE, 0.2, 2)); K.name = 'key-lamp';
    K.shadow.camera.near = 0.32; K.shadow.camera.far = LIGHT_DISTANCE; K.shadow.bias = -0.002; K.shadow.normalBias = 0.03; K.shadow.radius = 5; K.shadow.autoUpdate = false;
    K.position.set(0, 3, 0); scene.add(K, K.target);
    this.keyLamp = -1; this.keyW = 0; this.keyTimer = 0;
    this.setQuality();
    const N = this.lamps.length;
    // Bulbs
    this.bulbs = new T.InstancedMesh(new T.SphereGeometry(0.075, 10, 8), new T.MeshBasicMaterial({ color: 0xffffff }), N);
    // Halos (one Points draw)
    const gp = new Float32Array(N * 3), gc = new Float32Array(N * 3);
    this.lamps.forEach((l, i) => { gp.set([l.x, l.y, l.z], i * 3); this.bulbs.setMatrixAt(i, new T.Matrix4().makeTranslation(l.x, l.y, l.z)); this.bulbs.setColorAt(i, LAMP_COLOR); });
    const gg = new T.BufferGeometry();
    gg.setAttribute('position', new T.BufferAttribute(gp, 3)); gg.setAttribute('color', new T.BufferAttribute(gc, 3));
    this.glowColors = gg.attributes.color;
    this.halos = new T.Points(gg, new T.PointsMaterial({ size: 1.1, map: glowTexture(), vertexColors: true, transparent: true, depthWrite: false, blending: T.AdditiveBlending, sizeAttenuation: true }));
    this.halos.frustumCulled = false;
    // Fake volumetric cones (open cylinder, additive, front faces only so it disappears when you stand inside)
    const coneGeo = new T.CylinderGeometry(0.25, 1.7, 2.5, 16, 1, true); coneGeo.translate(0, -1.25, 0);
    this.cones = new T.InstancedMesh(coneGeo, new T.MeshBasicMaterial({ map: coneTexture(), color: LAMP_COLOR, transparent: true, opacity: 0.035, blending: T.AdditiveBlending, depthWrite: false }), N);
    this.lamps.forEach((l, i) => { this.cones.setMatrixAt(i, new T.Matrix4().makeTranslation(l.x, l.y - 0.05, l.z)); this.cones.setColorAt(i, LAMP_COLOR); });
    this.bulbs.frustumCulled = false; this.cones.frustumCulled = false;
    this.cones.renderOrder = 2; this.halos.renderOrder = 3;
    scene.add(this.bulbs, this.halos, this.cones);
    // Initial state so the menu backdrop is lit.
    this.update(0);
    for (const s of this.slots) if (s.lamp >= 0) s.w = 1;
    this.updateKey(1); this.updateKey(1);
    this.applyLights();
  }

  setQuality() {
    const q = QUALITY[this.game.settings.quality] || QUALITY.medium;
    this.active = Math.min(this.slots.length, q.lampLights);
    this.assignTimer = 0;
    this.hot = q.post ? 9 : 1.5; // bulbs are far brighter than anything they light; the film picture lets that glow (bloom)
    const K = this.key, size = q.lampShadow; if (!K) return;
    K.visible = K.castShadow = !!size;
    if (size && K.shadow.mapSize.x !== size) { K.shadow.mapSize.set(size, size); K.shadow.map?.dispose(); K.shadow.map = null; }
    K.shadow.needsUpdate = true;
  }

  /** Move the shadow-casting spot to the best lamp (fade out, jump, fade in) and decide whether its map needs redrawing. */
  updateKey(dt) {
    const K = this.key; if (!K?.visible) { this.keyW = 0; return; }
    const g = this.game, p = this.refPos || g.player?.position, lamps = this.lamps; let best = -1, bs = 1e9;
    if (p) for (const s of this.slots) {
      if (s.lamp < 0) continue;
      const l = lamps[s.lamp]; if (!l.inTarget) continue;
      const d = Math.hypot(l.x - p.x, l.z - p.z) + (g.grid.hasLineOfSight(p.x, p.z, l.x, l.z) ? 0 : 9) - (s.lamp === this.keyLamp ? 1.5 : 0);
      if (d < bs) { bs = d; best = s.lamp; }
    }
    if (best !== this.keyLamp) {
      this.keyW = Math.max(0, this.keyW - dt * 3);
      if (this.keyW === 0) { this.keyLamp = best; if (best >= 0) { const l = lamps[best]; K.position.set(l.x, l.y - 0.05, l.z); K.target.position.set(l.x, 0, l.z); K.shadow.needsUpdate = true; } }
    } else this.keyW = Math.min(1, this.keyW + dt * 3);
    if (this.keyLamp < 0) return;
    this.keyTimer -= dt;
    const e = g.enemy, near = e?.position && Math.hypot(e.position.x - K.position.x, e.position.z - K.position.z) < LIGHT_DISTANCE;
    if (near || this.keyTimer <= 0) { K.shadow.needsUpdate = true; this.keyTimer = 0.2; } // 0.2 s: doors, things you carry off
  }

  /** Over-volt flash, then the lamp is dead for good (scare). */
  blow(l) { l.flash = 0.12; }

  setBlackout(seconds) { this.blackout = Math.max(this.blackout, seconds); }

  /** Pick the `active` best lamps for the player (distance, penalised without line of sight). */
  assign() {
    const p = this.refPos || this.game.player?.position; if (!p) return;
    const grid = this.game.grid, lamps = this.lamps, cand = this._cand, score = this._score;
    let nc = 0;
    for (let i = 0; i < lamps.length; i++) {
      const l = lamps[i]; l.inTarget = false;
      if (l.pattern === 'dead') continue;
      const dx = l.x - p.x, dz = l.z - p.z, d = Math.sqrt(dx * dx + dz * dz);
      if (d > 34) continue;
      score[i] = d + (grid.hasLineOfSight(p.x, p.z, l.x, l.z) ? 0 : 9);
      cand[nc++] = i;
    }
    for (let k = 0; k < this.active && nc > 0; k++) {
      let best = 0; for (let j = 1; j < nc; j++) if (score[cand[j]] < score[cand[best]]) best = j;
      lamps[cand[best]].inTarget = true; cand[best] = cand[--nc];
    }
  }

  updateFlicker(dt) {
    const t = this.t, lamps = this.lamps, en = this.game.enemy;
    const ep = en && en.enabled !== false ? en.position : null;
    const black = this.blackout > 0;
    for (let i = 0; i < lamps.length; i++) {
      const l = lamps[i]; let f;
      const near = ep && ((ep.x - l.x) * (ep.x - l.x) + (ep.z - l.z) * (ep.z - l.z)) < ENEMY_FLICKER_DIST2;
      if (near) {
        l.timer -= dt;
        if (l.timer <= 0) { l.timer = 0.03 + Math.random() * 0.1; l.hv = Math.random() < 0.45 ? 0.0 : 0.3 + Math.random() * 1.0; }
        f = l.pattern === 'dead' ? l.hv * 0.5 : l.hv;
      } else if (l.pattern === 'dead') {
        l.timer -= dt; // rare spark
        if (l.timer <= 0) { l.timer = 9 + Math.random() * 20; l.burst = 0.12; }
        if (l.burst > 0) { l.burst -= dt; f = Math.random() < 0.5 ? 0.5 : 0; } else f = 0;
      } else if (l.pattern === 'stutter') {
        l.timer -= dt;
        if (l.timer <= 0 && l.burst <= 0) { l.burst = 0.2 + Math.random() * 0.9; l.timer = 2 + Math.random() * 6; }
        if (l.burst > 0) { l.burst -= dt; if (Math.random() < 0.35) l.hv = Math.random() < 0.5 ? 0.04 : 0.6 + Math.random() * 0.5; f = l.hv; }
        else f = 0.82 + 0.06 * Math.sin(t * 13 + l.ph);
      } else if (l.pattern === 'dim') {
        f = 0.42 + 0.06 * Math.sin(t * 1.7 + l.ph) + 0.04 * Math.sin(t * 23 + l.ph * 2);
      } else {
        f = 0.92 + 0.05 * Math.sin(t * 2.1 + l.ph) + 0.025 * Math.sin(t * 31 + l.ph * 3);
      }
      if (l.flash > 0) { l.flash -= dt; f = 3.2; if (l.flash <= 0) { l.pattern = 'dead'; l.timer = 1.5; } }
      else if (black) f = 0;
      else if (this.relight > 0 && Math.random() < 0.5) f *= Math.random() * 0.5;
      l.f = f;
    }
    // Bulbs, halos, cones
    const bc = this.bulbs.instanceColor.array, cc = this.cones.instanceColor.array, gc = this.glowColors.array;
    for (let i = 0; i < lamps.length; i++) {
      const f = lamps[i].f, j = i * 3;
      const b = 0.06 + this.hot * f;
      bc[j] = LAMP_COLOR.r * b; bc[j + 1] = LAMP_COLOR.g * b; bc[j + 2] = LAMP_COLOR.b * b;
      gc[j] = LAMP_COLOR.r * f * 0.85; gc[j + 1] = LAMP_COLOR.g * f * 0.85; gc[j + 2] = LAMP_COLOR.b * f * 0.85;
      cc[j] = f; cc[j + 1] = f; cc[j + 2] = f;
    }
    this.bulbs.instanceColor.needsUpdate = true; this.cones.instanceColor.needsUpdate = true; this.glowColors.needsUpdate = true;
  }

  applyLights() {
    const lamps = this.lamps; let lit = false;
    for (let s = 0; s < this.slots.length; s++) {
      const slot = this.slots[s];
      slot.light.intensity = slot.lamp >= 0 ? BASE_INTENSITY * slot.w * lamps[slot.lamp].f : 0;
      if (slot.lamp < 0 || slot.w <= 0) slot.light.intensity = 0;
      if (slot.lamp >= 0 && slot.lamp === this.keyLamp) { const I = slot.light.intensity * this.keyW; this.key.intensity = I * KEY_GIVES; slot.light.intensity -= I * KEY_TAKES; lit = true; }
    }
    if (this.key && !lit) this.key.intensity = 0;
  }

  update(dt) {
    this.t += dt;
    if (this.blackout > 0) { this.blackout -= dt; if (this.blackout <= 0) { this.blackout = 0; this.relight = 0.5; } }
    else if (this.relight > 0) this.relight -= dt;
    this.assignTimer -= dt;
    if (this.assignTimer <= 0) { this.assignTimer = REASSIGN_EVERY; this.assign(); }
    this.updateFlicker(dt);
    const lamps = this.lamps;
    for (let s = 0; s < this.slots.length; s++) {
      const slot = this.slots[s];
      const keep = slot.lamp >= 0 && lamps[slot.lamp].inTarget && s < this.active;
      if (keep) slot.w = Math.min(1, slot.w + dt * FADE_RATE);
      else {
        slot.w = Math.max(0, slot.w - dt * FADE_RATE);
        if (slot.w === 0) {
          if (slot.lamp >= 0) { lamps[slot.lamp].slot = -1; slot.lamp = -1; }
          if (s < this.active) {
            for (let i = 0; i < lamps.length; i++) {
              const l = lamps[i];
              if (l.inTarget && l.slot < 0) { l.slot = s; slot.lamp = i; slot.light.position.set(l.x, l.y - 0.05, l.z); break; }
            }
          }
        }
      }
    }
    this.updateKey(dt);
    this.applyLights();
  }
}
