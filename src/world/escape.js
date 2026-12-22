// The escape: what happens between "Take the lift" and the win screen (state 'escaping', ~8 s).
// You back into the car, the gate drags shut, the Tallow Man comes out of the dark and hits it, and the shaft wall
// slides down over him as the lift climbs. E / Esc / click / tap skips it. All motion is driven here: the player, the
// monster's brain and the level puzzles are not updated in this state.
import * as THREE from 'three';
import { SFX } from '../audio/sfx.js';

const T_IN = 1.1, T_GATE = 1.0, T_SHUT = 2.1, T_HIT = 2.9, T_LIFT = 4.6, T_END = 8.2; // seconds from the start
const RUN = 6.2;                    // m/s, how fast he comes
const GATE_GAP = 1.15;              // how far in front of the gate he stops
const ease = (u) => { u = Math.max(0, Math.min(1, u)); return u * u * (3 - 2 * u); };
const R = Math.random, rr = (a, b) => a + (b - a) * R();

/** Gate crash and lift motor (same recipe format as src/audio/sfx.js). */
Object.assign(SFX, {
  gateDrag: { dur: 1.6, wet: 0.35, prio: 9,
    build(s, out, t) { // lattice rattling along its rail, then the latch
      for (let i = 0; i < 22; i++) { const k = t + i * 0.048 + rr(0, 0.012); const g = s.envGain(out, k, 0.001, rr(0.1, 0.24), 0.05); s.noise(s.filter('bandpass', rr(1500, 3400), 5, g), k, 0.07); }
      const k = t + 1.08, g = s.envGain(out, k, 0.002, 0.7, 0.3); s.noise(s.filter('bandpass', 620, 2, g), k, 0.32);
      for (const [f, a, d] of [[412, 0.2, 0.5], [935, 0.12, 0.35], [1610, 0.06, 0.25]]) s.osc('sine', f, s.envGain(out, k, 0.002, a, d), k, k + d + 0.05);
    } },
  gateHit: { dur: 2.4, wet: 0.5, prio: 10,
    build(s, out, t) { // a heavy body into iron bars
      const o = s.osc('sine', 95, s.envGain(out, t, 0.003, 0.95, 0.5), t, t + 0.55); o.frequency.setValueAtTime(95, t); o.frequency.exponentialRampToValueAtTime(34, t + 0.4);
      s.noise(s.filter('lowpass', 900, 1, s.envGain(out, t, 0.002, 0.7, 0.35)), t, 0.4);
      for (const [f, a, d] of [[233, 0.24, 1.4], [517, 0.18, 1.1], [871, 0.12, 0.8], [1423, 0.07, 0.6]]) s.osc('sine', f * rr(0.98, 1.02), s.envGain(out, t, 0.002, a, d), t, t + d + 0.05);
      for (let i = 0; i < 12; i++) { const k = t + 0.05 + i * rr(0.03, 0.06), g = s.envGain(out, k, 0.001, rr(0.08, 0.2) * (1 - i / 13), 0.04); s.noise(s.filter('bandpass', rr(1400, 3000), 5, g), k, 0.06); }
    } },
});

export class Escape {
  constructor(game) {
    this.game = game;
    this.t = 0; this.active = false;
    this.build();
    const skip = () => { if (this.active && this.t > 0.6) this.finish(); };
    game.events.on('keydown', ({ code }) => { if (code === 'Escape' || game.input.matches?.(code, 'interact')) skip(); });
    game.events.on('padButton', ({ index, stick }) => { if (!stick && (index === 0 || index === 9)) skip(); });
    window.addEventListener('pointerdown', skip);
  }

  /** The shaft: a box of wall just outside the bars, parked above the ceiling until the car "climbs" into it. */
  build() {
    const g = this.game, w = g.world, c = g.grid.findAll('E')[0]; if (!c || !w.liftFacing) return;
    const p = g.grid.cellToWorld(c.x, c.z);
    this.centre = new THREE.Vector3(p.x, 0, p.z);
    this.shaftH = 9;
    const geo = new THREE.BoxGeometry(2.97, this.shaftH, 2.97);
    const uv = geo.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setY(i, uv.getY(i) * this.shaftH / 3.2);
    const col = new Float32Array(geo.attributes.position.count * 3).fill(0.75); geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const m = (w.mats.wallBrick || w.mats.wall).clone(); m.side = THREE.BackSide;
    const none = new THREE.MeshBasicMaterial({ visible: false });
    this.shaft = new THREE.Mesh(geo, [m, m, none, none, m, m]);
    this.shaft.position.set(p.x, 60, p.z); this.shaft.name = 'lift-shaft'; this.shaft.frustumCulled = false;
    g.scene.add(this.shaft);
  }

  start() {
    const g = this.game;
    if (g.state !== 'playing') return;
    if (!this.shaft) { g.win(); return; }
    const f = g.world.liftFacing, C = this.centre, P = g.player, e = g.enemy;
    this.t = 0; this.active = true; this.motor = false; this.hits = 0; this.gated = false; this.hitT = -9; this.shake = 0;
    this.from = g.camera.position.clone(); this.fromYaw = P.yaw; this.fromPitch = P.pitch;
    this.to = new THREE.Vector3(C.x - f.x * 0.55, 1.62, C.z - f.z * 0.55);
    // turn the short way round to face out through the gate
    let d = Math.atan2(-f.x, -f.z) - this.fromYaw; d = Math.atan2(Math.sin(d), Math.cos(d)); this.dYaw = d;
    // he starts far enough along the real path to arrive as the gate shuts
    const gate = { x: C.x + f.x * (1.4 + GATE_GAP), z: C.z + f.z * (1.4 + GATE_GAP) };
    this.route = this.approach(gate, RUN * (T_HIT - 0.9));
    e.position.set(this.route[0].x, 0, this.route[0].z); this.leg = 1;
    e.enabled = true; if (e.brain) { e.brain.hold = 0; e.brain.speed = 0; }
    if (e.mesh) e.mesh.visible = true;
    P.velocity.set(0, 0, 0); P.speed = 0; P.noise = 0; P.shake = 0; P.isCrouching = false;
    g.progress.endTime = g.time.elapsed;
    g.world.setBlackout(0.5);
    g.ui.setPrompt(null);
    g.setState('escaping');
    g.audio?.playSfx?.('howl', { x: e.position.x, y: 1.8, z: e.position.z });
  }

  /** Points from about `dist` metres away, along the way he would really walk, to the gate. */
  approach(gate, dist) {
    const g = this.game, grid = g.grid;
    let best = null;
    for (const w of g.enemy.brain?.waypoints || []) {
      const p = grid.findPath(gate.x, gate.z, w.x, w.z); if (!p || p.length < 1) continue;
      let len = 0, a = gate; for (const q of p) { len += Math.hypot(q.x - a.x, q.z - a.z); a = q; }
      if (len >= dist && (!best || len < best.len)) best = { p, len };
    }
    const pts = [gate]; let left = dist, a = gate;
    for (const q of best?.p || []) {
      const l = Math.hypot(q.x - a.x, q.z - a.z); if (l < 1e-3) continue;
      if (l >= left) { pts.push({ x: a.x + (q.x - a.x) * left / l, z: a.z + (q.z - a.z) * left / l }); break; }
      pts.push(q); left -= l; a = q;
    }
    if (pts.length < 2) pts.push({ x: gate.x + g.world.liftFacing.x * 2, z: gate.z + g.world.liftFacing.z * 2 });
    return pts.reverse();
  }

  /** Animate the monster without its brain. */
  pose(dt, a) {
    const e = this.game.enemy;
    e.model.update(dt, a); e.phase?.animate(); e.syncMesh();
  }

  sfx(name, pos) { try { this.game.audio?.playSfx?.(name, pos); } catch { /* audio optional */ } }

  update(dt) {
    if (!this.active) return;
    const g = this.game, w = g.world, C = this.centre, f = w.liftFacing, cam = g.camera, e = g.enemy;
    this.t += dt; const t = this.t, scale = g.settings.cameraShake ?? 1;
    const gatePos = { x: C.x + f.x * 1.4, y: 1.4, z: C.z + f.z * 1.4 };
    // the gate
    if (t > T_GATE && !this.gated) { this.gated = true; this.sfx('gateDrag', gatePos); }
    if (t > T_GATE) { w.liftOpen = 1; w.liftGate.scale.x = 0.12 + 0.88 * ease((t - T_GATE) / (T_SHUT - T_GATE)); }
    // him
    const climb = Math.max(0, t - T_LIFT);
    if (t > 0.9 && this.leg < this.route.length) {
      let step = RUN * dt; const p = e.position;
      while (step > 0 && this.leg < this.route.length) {
        const q = this.route[this.leg], dx = q.x - p.x, dz = q.z - p.z, l = Math.hypot(dx, dz);
        if (l > 1e-3) e.brain.yaw = Math.atan2(dx, dz);
        if (l <= step) { p.x = q.x; p.z = q.z; step -= l; this.leg++; } else { p.x += dx / l * step; p.z += dz / l * step; step = 0; }
      }
      this.pose(dt, { speed: RUN, sniff: false, armsUp: 1, alert: 1, reach: false, death: 0 });
    } else {
      if (this.leg >= this.route.length) e.brain.yaw = Math.atan2(C.x - e.position.x, C.z - e.position.z);
      const lunge = Math.max(0, 1 - (t - this.hitT) * 2.2);
      this.pose(dt, { speed: 0, sniff: false, armsUp: 1, alert: 1, reach: t - this.hitT < 0.5, death: 0 });
      e.mesh.position.x -= f.x * 0.3 * lunge; e.mesh.position.z -= f.z * 0.3 * lunge; // into the bars
    }
    // blows on the gate
    const when = [T_HIT, T_HIT + 0.62, T_HIT + 1.3];
    if (this.hits < 3 && t >= when[this.hits] && this.leg >= this.route.length) {
      this.hits++; this.hitT = t; this.shake = 1;
      this.sfx('gateHit', gatePos); w.setBlackout(0.12);
      if (this.hits === 1) this.sfx('chase');
    }
    this.shake = Math.max(0, this.shake - dt * 2.4);
    w.liftGate.position.z = 1.42 - 0.05 * this.shake * Math.abs(Math.sin(t * 55));
    // the climb: the car stays put, the shaft comes down around it, faster and faster
    if (climb > 0) {
      if (!this.motor) { this.motor = true; this.sfx('win'); g.ui.subtitle('The lift takes the weight.', 2.5); }
      const drop = 0.25 * climb * climb + 0.45 * climb;
      this.shaft.position.y = Math.max(this.shaftH / 2, w.H + this.shaftH / 2 - drop);
      // he falls away below, arms sliding out from between the bars before the shaft wall reaches them
      const back = 1.3 * ease(climb / 1.2); e.mesh.position.x += f.x * back; e.mesh.position.z += f.z * back;
      e.mesh.position.y = -drop * 0.3; e.mesh.visible = drop < w.H - 0.4;
    }
    // camera
    const u = ease(t / T_IN), q = this.shake * 0.035 * scale, hum = climb > 0 ? 0.004 * scale : 0;
    cam.position.lerpVectors(this.from, this.to, u);
    cam.position.x += rr(-q, q); cam.position.y += rr(-q, q) + Math.sin(t * 61) * hum;
    const pitch = this.fromPitch * (1 - u) + 0.1 * ease((t - T_SHUT) / 0.8) - 0.16 * ease(climb / 2);
    cam.rotation.set(pitch + rr(-q, q), this.fromYaw + this.dYaw * u + rr(-q, q), 0, 'YXZ');
    // your torch comes on for this, whatever was left in it; the bulb of the car warms the bars
    const P = g.player;
    P.flashlight.intensity = 46 * (t < 0.4 ? t / 0.4 : 1) * (this.shake > 0.6 && R() < 0.4 ? 0.15 : 1);
    P.fill.intensity = 1.1; P.fill.color.setRGB(1, 0.78, 0.48);
    e.updateDistance();
    if (t >= T_END) this.finish();
  }

  finish() {
    if (!this.active) return;
    this.active = false;
    this.game.win();
  }
}
