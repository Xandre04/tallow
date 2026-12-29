// Hitting back. You cannot hurt wax, but you can knock it off balance: left, right, then a two-handed shove that throws
// the Tallow Man back and buys a few seconds. After a shove he braces, and for a while blows only rock him.
// A blow is a kinetic chain: the back foot pushes, the hips turn, then the ribs, then the shoulder, then the arm snaps out
// and the wrist last. The fist is warped to the spot on his body it will really meet (enemy/ragdoll.js knows where that is).
import * as THREE from 'three';
import { clamp, lerp, ease, pulse } from '../core/anim.js';
import { Spring } from '../enemy/gait.js';
import { handQuat } from './body.js';

export const BLOWS = {
  //        length, the moment it lands, reach from him (m, centre to centre), push, how long he is stopped, cost
  left:  { T: 0.42, at: 0.150, reach: 2.15, push: 3.4, stop: 0.40, cost: 0.09, hand: 0, noise: 7 },
  right: { T: 0.48, at: 0.165, reach: 2.15, push: 4.6, stop: 0.50, cost: 0.10, hand: 1, noise: 8 },
  shove: { T: 0.66, at: 0.200, reach: 2.25, push: 8.0, stop: 1.9,  cost: 0.20, hand: 2, noise: 11 },
};
const CHAIN = ['left', 'right', 'shove'], CHAIN_GAP = 0.75, WINDOW = 0.13;
const _v = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _d = new THREE.Vector3(), _q = new THREE.Quaternion();

export class Melee {
  constructor(player) {
    this.p = player; this.kind = ''; this.t = 0; this.next = 0; this.idle = 9; this.queued = 0; this.hit = null; this.done = false;
    this.pose = { on: false, hips: 0, chest: 0, pitch: 0, sink: 0 }; this.cam = { yaw: 0, pitch: 0, roll: 0 };
    this.sy = new Spring(3.4, 0.55); this.sp = new Spring(3.6, 0.55); this.sr = new Spring(3.0, 0.55);
    this.target = new THREE.Vector3(); this.stats = { thrown: 0, landed: 0, shoves: 0 };
  }
  stop() { this.kind = ''; this.queued = 0; this.next = 0; this.pose.on = false; }
  /** You are slower while you swing. */
  get slow() { return this.kind ? 0.62 : 1; }

  update(dt) {
    const p = this.p, g = p.game, M = p.motion;
    this.idle += dt; this.queued -= dt;
    if (g.input.actionPressed('attack') && !p.isHidden) this.queued = 0.22;
    if (this.queued > 0 && (M.mode === 'ground' || M.mode === 'air') && (!this.kind || this.t > BLOWS[this.kind].T * 0.68)) this.start();
    const P = this.pose;
    if (this.kind) {
      const B = BLOWS[this.kind], u = (this.t += dt) / B.at, s = this.kind === 'left' ? 1 : -1;       // u = 1: contact
      if (!this.done && this.t >= B.at - WINDOW * 0.35) this.connect(B);
      if (!this.done && this.t > B.at + WINDOW) { this.done = true; }
      // proximal to distal: each link starts, peaks and gives way a little after the one below it
      const link = (from, to) => -0.38 * pulse(u, -0.1, from * 0.45, from) + ease(u, from, to) * (1 - ease(u, 1.35, 2.7));
      const hips = link(0.22, 0.72), ribs = link(0.36, 0.92);
      P.on = true; P.sink = ease(u, 0, 0.5) * (1 - ease(u, 1.2, 2.4));
      if (this.kind === 'shove') { P.hips = 0.10 * hips; P.chest = -0.06 * ribs; P.pitch = 0.34 * ribs; }
      else { P.hips = -s * 0.34 * hips; P.chest = -s * 0.50 * ribs; P.pitch = 0.10 * ribs; }
      this.sy.update(-(P.hips + P.chest) * -0.035, dt); this.sp.update(-P.pitch * 0.05, dt); this.sr.update(0, dt);
      if (this.t >= B.T) { this.kind = ''; P.on = false; this.idle = 0; if (p.body.ready) p.body.torsoI.transition(0.08); }
    } else { if (this.idle > CHAIN_GAP) this.next = 0; this.sy.update(0, dt); this.sp.update(0, dt); this.sr.update(0, dt); }
    this.cam.yaw = this.sy.x; this.cam.pitch = this.sp.x; this.cam.roll = this.sr.x;
  }

  start() {
    const p = this.p, kind = CHAIN[this.next], B = BLOWS[kind];
    this.queued = 0;
    if (p.exhausted || p.stamina < B.cost * 0.7) { this.p.motion.say('tired'); return; }
    p.stamina = Math.max(0.01, p.stamina - B.cost);
    this.kind = kind; this.t = 0; this.done = false; this.hit = null; this.next = (this.next + 1) % CHAIN.length; this.stats.thrown++;
    if (p.body.ready) p.body.torsoI.transition(0.05);
    p.motion.say('swing', { blow: kind });
    this.look(B);
    if (this.found) {                                           // motion warping: a step in, so that the arm really gets there
      const e = p.game.enemy, d = Math.hypot(this.target.x - p.position.x, this.target.z - p.position.z), need = clamp(d - 0.60, -0.25, 0.85);
      const root = e.distanceToPlayer - need; const go = root < 1.0 ? Math.max(-0.25, e.distanceToPlayer - 1.0) : need;
      if (Math.abs(go) > 0.04) p.motion.stepBy((this.target.x - p.position.x) / d * go, (this.target.z - p.position.z) / d * go, B.at);
    }
  }

  /** Is he in front of the fist? Fills this.target with the spot on his body the blow goes to. */
  look(B) {
    const p = this.p, g = p.game, e = g.enemy; this.found = false;
    if (!e?.enabled || e.dying || !e.model) return false;
    const dx = e.position.x - p.position.x, dz = e.position.z - p.position.z, d = Math.hypot(dx, dz) || 1;
    if (d > B.reach + 0.5 || (-Math.sin(p.yaw) * dx - Math.cos(p.yaw) * dz) / d < 0.55) return false;
    if (!g.grid.hasLineOfSight(p.position.x, p.position.z, e.position.x, e.position.z)) return false;
    e.body?.nearestTo(p.eye, p.forward, this.target); this.found = true;
    return d <= B.reach;
  }

  connect(B) {
    const p = this.p, g = p.game;
    if (!this.look(B)) return;
    this.done = true; this.hit = this.target.clone(); this.stats.landed++; if (this.kind === 'shove') this.stats.shoves++;
    _d.copy(this.target).sub(p.eye); _d.y = 0; _d.normalize();
    const s = this.kind === 'left' ? 1 : this.kind === 'right' ? -1 : 0;
    _v.copy(_d).multiplyScalar(B.push); _v.x += Math.cos(p.yaw) * s * B.push * 0.35; _v.z -= Math.sin(p.yaw) * s * B.push * 0.35; _v.y = this.kind === 'shove' ? 0.6 : 0.9;
    const moved = g.enemy.struck(this.target, _v, B, this.kind);
    // the blow comes back up your own arm
    this.sp.v += this.kind === 'shove' ? 0.55 : 0.35; this.sy.v += s * -0.35; this.sr.v += s * 0.4 || 0.15;
    p.motion.say('hit', { blow: this.kind, moved, at: this.hit });
    g.events.emit('noise', { x: p.position.x, z: p.position.z, radius: B.noise, source: 'step' });
  }

  /** Hand i for PlayerBody: where the fist is right now. Returns false when this hand has nothing to do. */
  aim(h, i) {
    if (!this.kind) return false;
    const B = BLOWS[this.kind], both = B.hand === 2, cam = this.p.game.camera, s = h.side, u = this.t / B.at;
    const guard = _a.set(-s * (both ? 0.17 : 0.15), both ? -0.24 : -0.23, both ? -0.24 : -0.27);
    const mine = both || B.hand === i;
    if (mine) {
      const load = pulse(u, -0.2, 0.34, 0.85), out = ease(u, both ? 0.36 : 0.42, 1), back = ease(u, 1.25, 2.6), k = out * (1 - back);
      guard.z += (both ? 0.07 : 0.10) * load; guard.y -= 0.03 * load;                       // drawn back first
      // reach: the spot on him, or straight ahead if nobody is there
      if (this.hit || this.found) _b.copy(this.hit || this.target).applyMatrix4(cam.matrixWorldInverse); else _b.set(-s * (both ? 0.13 : 0.02), -0.12, -0.78);
      if (both && (this.hit || this.found)) _b.x -= s * 0.14;
      _v.set(-s * 0.185, -0.25, 0.08); _d.copy(_b).sub(_v); const L = _d.length(); _b.copy(_v).addScaledVector(_d.normalize(), Math.min(L - 0.09, 0.545));   // as far as the arm goes, fist on the surface
      guard.lerp(_b, k);
      const turn = both ? 0 : ease(u, 0.62, 1.05) * (1 - back);                                 // the fist turns over last
      if (both) { handQuat(s, _d.set(-s * -0.18, lerp(0.75, 0.93, k), lerp(-0.6, -0.36, k)).applyQuaternion(cam.quaternion), _v.set(0, lerp(-0.4, 0, k), -1).applyQuaternion(cam.quaternion), h.quat); h.wantCurl = 0.12; h.wantThumb = -0.3; }
      else { handQuat(s, _d.set(s * 0.10, 0.06, -1).applyQuaternion(cam.quaternion), _v.set(lerp(s, 0, turn), -turn - 0.05, 0).applyQuaternion(cam.quaternion), h.quat); h.wantCurl = 1.7; h.wantThumb = 1.1; }
    } else {
      if (i === 1 && this.p.game.items?.lantern?.on) return false;
      handQuat(s, _d.set(s * 0.35, 0.55, -0.75).applyQuaternion(cam.quaternion), _v.set(s, -0.1, 0.1).applyQuaternion(cam.quaternion), h.quat); h.wantCurl = 1.6; h.wantThumb = 1.0;   // the other one guards
    }
    h.pos.copy(guard).applyMatrix4(cam.matrixWorld);
    h.pole.set(-s * 0.55, -1, 0.15).applyQuaternion(_q.setFromAxisAngle(_v.set(0, 1, 0), this.p.yaw));
    return true;
  }
}
