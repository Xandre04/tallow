// The Tallow Man's second form. When the third fuse is taken it stops, roars (heard through the whole level),
// the lamps stutter, and it changes: the head splits open with fire inside, a second, longer pair of arms
// sprouts from its ribs, the arms stretch, the wax runs constantly and the flames burn brighter.
// After that it is faster (chase still capped below the player's sprint in brain.js), hears better and searches longer.
// Emits 'enemyPhase' {phase: 2} when the transformation starts.
import * as THREE from 'three';
import { SFX } from '../audio/sfx.js';
import { getSaves } from '../core/saves.js';

export const PHASE2 = { hearing: 1.3, speed: 1.1, search: 1.6, light: 1.0 };
const DELAY = 0.6;       // after the fuse pickup, before the roar
const TRANSFORM = 2.4;   // seconds it stands still and changes (frozen: no senses, no movement)

// Roar: low drive + rising formant howl + breath noise. Positional with a huge reference distance, so it is
// heard anywhere on the level but still from a direction.
SFX.tallowRoar ??= {
  dur: 3.6, wet: 0.9, prio: 9, ref: 26, rolloff: 0.5,
  build(s, out, t) {
    const g = s.envGain(out, t, 0.12, 0.75, 1.9, 1.0);
    const f1 = s.filter('bandpass', 420, 4, g), f2 = s.filter('bandpass', 980, 6, g), lp = s.filter('lowpass', 260, 1.5, g);
    const dr = s.shaper(null); dr.connect(f1); dr.connect(f2); dr.connect(lp);
    const pre = s.gain(0.55, dr);
    for (const [f, d] of [[62, 0], [64, 12], [93, -8], [124, 5]]) {
      const o = s.osc('sawtooth', f, pre, t, t + 3.2, d);
      o.frequency.setValueAtTime(f * 0.8, t); o.frequency.exponentialRampToValueAtTime(f * 1.35, t + 0.7); o.frequency.exponentialRampToValueAtTime(f * 0.62, t + 3.1);
    }
    f1.frequency.setValueAtTime(380, t); f1.frequency.exponentialRampToValueAtTime(760, t + 0.8); f1.frequency.exponentialRampToValueAtTime(300, t + 3);
    const nb = s.filter('bandpass', 1600, 0.9, s.envGain(out, t, 0.2, 0.22, 2.2, 0.6)); s.noise(nb, t, 3.1, 'white');
    const rumble = s.filter('lowpass', 90, 1, s.envGain(out, t, 0.05, 0.6, 2.5)); s.noise(rumble, t, 2.8, 'brown');
  },
};

export class EnemyPhase {
  constructor(game, enemy, meltUniforms) {
    this.game = game; this.enemy = enemy; this.model = enemy.model; this.u = meltUniforms;
    this.phase = 1; this.t = -1; this.blend = 0; this.roared = false;
    this.buildExtras();
    game.events.on('pickup', (p) => { if (p.kind === 'fuse' && game.progress.fuses >= 3) this.trigger(); });
    getSaves(game).register('enemyPhase', { save: () => ({ phase: this.phase }), restore: (d) => this.restorePhase(d.phase) });
  }

  /** Wax-press restore. Phase 1: the second form is undone completely (look, mods, roar); phase 2: fully transformed. */
  restorePhase(phase) {
    this.flickerT = 0;
    if (phase >= 2) {
      this.phase = 2; this.t = DELAY + TRANSFORM; this.blend = 1; this.roared = true; this.u.uPhase.value = 1;
      return;
    }
    this.phase = 1; this.t = -1; this.blend = 0; this.roared = false; this.u.uPhase.value = 0;
    this.extraMesh.visible = false; this.crown.visible = false;
    for (const e of this.extraArms) { e.sh.scale.setScalar(0.001); e.main.sh.scale.y = 1; e.main.el.scale.y = 1; }
    this.applyMods(this.enemy.brain?.mods || {});
  }

  /** Frozen while transforming (it stands and roars). */
  get busy() { return this.phase === 2 && this.t >= 0 && this.t < DELAY + TRANSFORM; }

  trigger(instant = false) {
    if (this.phase >= 2) return;
    this.phase = 2; this.t = instant ? DELAY + TRANSFORM : 0;
    if (instant) { this.blend = 1; this.roared = true; }
    this.game.events.emit('enemyPhase', { phase: 2 });
  }

  /** Multipliers for the brain: difficulty x phase. */
  applyMods(m) {
    const d = this.game.difficulty || {}, p = this.phase >= 2 ? PHASE2 : null;
    m.hearing = (d.hearing ?? 1) * (p ? p.hearing : 1);
    m.speed = (d.speed ?? 1) * (p ? p.speed : 1);
    m.search = (d.search ?? 1) * (p ? p.search : 1);
    m.light = (d.light ?? 1) * (p ? p.light : 1);
  }

  update(dt) {
    if (this.phase < 2) return;
    if (this.t < DELAY + TRANSFORM) this.t += dt;
    const g = this.game;
    if (!this.roared && this.t >= DELAY) {
      this.roared = true;
      const pos = this.enemy.position;
      g.audio?.playSfx?.('tallowRoar', { x: pos.x, y: 2.2, z: pos.z });
      const ls = g.world?.lampSys;
      if (ls) { ls.setBlackout(0.25); ls.relight = Math.max(ls.relight || 0, 0); this.flickerT = 2.6; }
      if (g.player) g.player.shake = Math.max(g.player.shake || 0, 0.9);
      g.events.emit('message', { text: 'Something screams through the halls.', duration: 3 });
      g.events.emit('scare', { kind: 'roar', x: pos.x, z: pos.z });
    }
    // lamps keep stuttering through the roar (the light system's own 'relight' stutter, extended)
    if (this.flickerT > 0) {
      this.flickerT -= dt;
      const ls = g.world?.lampSys;
      if (ls && !(ls.blackout > 0)) ls.relight = Math.max(ls.relight || 0, Math.min(0.5, this.flickerT));
    }
    const k = THREE.MathUtils.clamp((this.t - DELAY) / TRANSFORM, 0, 1);
    this.blend = Math.max(this.blend, k * k * (3 - 2 * k));
    this.u.uPhase.value = this.blend;
  }

  /** Animation hints while transforming: rear up, arms raised, agitated. */
  fillAnim(a) {
    a.speed = 0; a.sniff = false; a.armsUp = 1; a.alert = 1; a.reach = false; a.death = 0;
  }

  // ------------------------------------------------------------------ visuals
  buildExtras() {
    const m = this.model, body = m.body, geo = body.geometry, sk = body.skeleton;
    // Second pair of arms: copy the arm triangles, skin them to new bones sprouting lower on the ribs.
    const armBones = []; for (const a of m.arms) armBones.push(a.sh, a.el, a.wr);
    const map = new Map(armBones.map((b, i) => [sk.bones.indexOf(b), i]));
    const si = geo.attributes.skinIndex, idx = geo.index.array;
    const remap = new Map(), tri = [];
    for (let i = 0; i < idx.length; i += 3) {
      if (!map.has(si.getX(idx[i])) || !map.has(si.getX(idx[i + 1])) || !map.has(si.getX(idx[i + 2]))) continue;
      for (let k = 0; k < 3; k++) { const v = idx[i + k]; if (!remap.has(v)) remap.set(v, remap.size); tri.push(remap.get(v)); }
    }
    const n = remap.size, P = geo.attributes.position, N = geo.attributes.normal, C = geo.attributes.color;
    const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3);
    const sIdx = new Uint16Array(n * 4), sW = new Float32Array(n * 4);
    for (const [v, j] of remap) {
      pos[j * 3] = P.getX(v); pos[j * 3 + 1] = P.getY(v); pos[j * 3 + 2] = P.getZ(v);
      nor[j * 3] = N.getX(v); nor[j * 3 + 1] = N.getY(v); nor[j * 3 + 2] = N.getZ(v);
      // a little darker and yellower: newer, rawer wax
      col[j * 3] = C.getX(v) * 0.95; col[j * 3 + 1] = C.getY(v) * 0.88; col[j * 3 + 2] = C.getZ(v) * 0.7;
      sIdx[j * 4] = map.get(si.getX(v)); sW[j * 4] = 1;
    }
    const g2 = new THREE.BufferGeometry();
    g2.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g2.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g2.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g2.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(sIdx, 4));
    g2.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sW, 4));
    const G = geo.attributes.glow;                       // ember mask (model.js); keep it so the copy matches
    if (G) { const gl = new Float32Array(n); for (const [v, j] of remap) gl[j] = G.getX(v); g2.setAttribute('glow', new THREE.BufferAttribute(gl, 1)); }
    g2.setIndex(tri);
    this.extraArms = m.arms.map((a) => {
      const sh = new THREE.Bone(), el = new THREE.Bone(), wr = new THREE.Bone();
      sh.position.set(a.sh.position.x * 0.8, a.sh.position.y - 0.24, a.sh.position.z + 0.06);
      el.position.copy(a.el.position).multiplyScalar(1.2); wr.position.copy(a.wr.position).multiplyScalar(1.15);
      m.chest.add(sh); sh.add(el); el.add(wr);
      sh.scale.setScalar(0.001);
      return { side: a.side, main: a, sh, el, wr };
    });
    const bones = [], inv = [];
    this.extraArms.forEach((e) => { bones.push(e.sh, e.el, e.wr); });
    for (const b of armBones) inv.push(sk.boneInverses[sk.bones.indexOf(b)].clone());
    const mesh = new THREE.SkinnedMesh(g2, m.material);
    mesh.name = 'TallowExtraArms'; mesh.castShadow = true; mesh.visible = false;
    m.root.add(mesh);
    m.root.updateMatrixWorld(true);
    mesh.bind(new THREE.Skeleton(bones, inv), body.bindMatrix);
    mesh.boundingSphere = body.boundingSphere.clone();
    this.extraMesh = mesh;

    // Fire in the split skull: a row of flames along the crown, on the head bone.
    // inside the crack (head-local: the skull spans ~0.1..0.36 m above the head bone, face toward +z)
    const pts = [], ph = [], sz = [];
    const F = 5;
    for (let i = 0; i < F; i++) {
      const u = i / (F - 1);
      pts.push((Math.random() - 0.5) * 0.015, 0.2 + 0.12 * Math.sin(u * Math.PI), THREE.MathUtils.lerp(-0.07, 0.09, u));
      ph.push(Math.random() * 10); sz.push(0.045 + Math.random() * 0.025);
    }
    const fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    fg.setAttribute('aPhase', new THREE.Float32BufferAttribute(ph, 1));
    fg.setAttribute('aSize', new THREE.Float32BufferAttribute(sz, 1));
    this.crown = new THREE.Points(fg, m.flameMat);
    this.crown.frustumCulled = false; this.crown.renderOrder = 2; this.crown.visible = false; this.crown.name = 'flames-crown';
    m.head.add(this.crown);
  }

  /** Pose the extras after the model's own animation (call after model.update). */
  animate() {
    const b = this.blend, m = this.model;
    if (b <= 0) return;
    const t = m.time;
    this.extraMesh.visible = true;
    this.crown.visible = b > 0.35;
    for (const e of this.extraArms) {
      const s = e.side, a = e.main;
      // sprout, then splay out from the ribs, grasping a beat behind the main arms
      e.sh.scale.set(0.85 * b, 1.1 * b, 0.85 * b);
      e.sh.rotation.x = a.sh.rotation.x * 0.75 + 0.3 + 0.18 * Math.sin(t * 1.3 + s);
      e.sh.rotation.y = -s * 0.35;
      e.sh.rotation.z = s * (0.6 + 0.12 * Math.sin(t * 0.9 + s * 2));
      e.el.rotation.x = -0.75 + 0.3 * Math.sin(t * 1.7 + s * 2);
      e.wr.rotation.x = -0.45 + 0.15 * Math.sin(t * 2.6 + s);
      e.wr.rotation.z = -s * 0.25;
      // the main arms stretch longer too
      a.sh.scale.y = 1 + 0.16 * b; a.el.scale.y = 1 + 0.08 * b;
    }
    // brighter, hotter flames
    this.model.flameMat.uniforms.uIntensity.value *= 1 + 0.5 * b;
  }
}
