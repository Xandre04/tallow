// What the Tallow Man's body does on top of walking and running (brain.js decides where he goes, model.js animates):
//   leap       in a chase, from 4 to 6.5 m: he sinks and loads, the landing spot is fixed, he flies there and has to recover
//   climb      over the low barricades: the feet and hands are planted on top of them, which costs him speed
//   hand       stalking along a wall he lays a palm on it, turned to the surface, and drags himself past
//   struck     a blow from the player (player/melee.js) or a bottle: knock-back, a stagger, muscles going slack (ragdoll.js)
// Changes of move are inertialized: the new pose is there at once and the difference dies away.
import * as THREE from 'three';
import { Inertia, twoBone, clamp, lerp, ease, pulse, worldQuat } from '../core/anim.js';
import { handQuat } from '../player/body.js';
import { wallNear } from '../player/motion.js';
import { Spring } from './gait.js';
import { Ragdoll } from './ragdoll.js';
import './move-sfx.js';

const LOAD = 0.5, LAND = 0.85, MIN = 4, MAX = 6.5;
const BRACE = 7, SHOVE_K = 0.62;
const WALL_REACH = 1.66;
const _v = new THREE.Vector3(), _n = new THREE.Vector3(), _f = new THREE.Vector3(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _qh = new THREE.Quaternion();

export class EnemyMoves {
  constructor(game, enemy) {
    this.game = game; this.e = enemy; const m = this.m = enemy.model;
    this.body = new Ragdoll(m, game.grid);
    this.all = new Inertia([m.hips.quaternion, m.chest.quaternion, m.neck.quaternion, m.head.quaternion, ...this.body.arms.flatMap((a) => [a.sh.quaternion, a.el.quaternion, a.wr.quaternion]), ...this.body.legs.flatMap((l) => [l.th.quaternion, l.kn.quaternion])], [m.hips.position], 0.09);
    this.armI = m.arms.map((a) => new Inertia([a.sh.quaternion, a.el.quaternion, a.wr.quaternion], [], 0.16));
    this.dipS = new Spring(2.3, 0.5); this.kick = new THREE.Vector3(); this.wall = {}; this.touch = [null, null]; this.air = { on: false, u: 0 };
    this.floor = (x, z) => this.floorAt(x, z);                    // in his own frame, for the gait
    this.stats = { leaps: 0, struck: 0, climbed: 0 }; this.reset();
  }

  reset() {
    this.mode = ''; this.t = 0; this.cd = 5; this.lift = 0; this.brace = 0; this.poise = 0; this.poiseT = 0; this.near = 0; this.air.on = false; this.kick.set(0, 0, 0);
    this.touch[0] = this.touch[1] = null; this.dipS.x = this.dipS.v = 0; this.body.stop(); this.all.reset(); for (const i of this.armI) i.reset();
  }
  sfx(n, y = 1) { const p = this.e.position; try { this.game.audio?.playSfx?.(n, { x: p.x, y, z: p.z }); } catch { /* audio optional */ } }

  // ---------------------------------------------------------------- before the brain
  update(dt) {
    const e = this.e, b = e.brain, pos = e.position, g = this.game, bars = g.world?.barricades;
    this.cd -= dt; this.brace -= dt; this.poiseT -= dt; if (this.poiseT <= 0) this.poise = 0;
    // over a barricade: the body rises with it and he is slower while he clambers
    let near = 0, lift = 0;
    for (const o of bars?.list || []) {
      const X = o.axis === 'x', a = Math.abs(X ? pos.x - o.x : pos.z - o.z), l = Math.abs(X ? pos.z - o.z : pos.x - o.x); if (l > 1.75 || a > 1.6) continue;
      near = Math.max(near, 1 - ease(a, 0.65, 1.25)); lift = Math.max(lift, 0.52 * (1 - ease(a, 0.15, 1.15)));
    }
    if (near > 0.5 && this.near <= 0.5) { this.stats.climbed++; this.sfx('tkClimb', 0.9); }
    this.near = near; if (this.mode !== 'air') this.lift = lift; if (near > 0) b.mods.speed *= 1 - 0.55 * near;
    // thrown back by a blow
    if (this.kick.lengthSq() > 0.01) { const r = g.grid.resolveCircle(pos.x + this.kick.x * dt, pos.z + this.kick.z * dt, 0.4); pos.x = r.x; pos.z = r.z; this.kick.multiplyScalar(Math.exp(-5 * dt)); }
    this.t += dt;
    if (this.mode === 'load') this.updateLoad(dt); else if (this.mode === 'air') this.updateAir(dt); else if (this.mode === 'land') { b.hold = Math.max(b.hold, 0.05); if (this.t >= LAND) this.mode = ''; } else this.consider();
    this.dip = this.dipS.update(this.mode === 'load' ? 0.30 * ease(this.t, 0, LOAD * 0.7) : this.mode === 'land' ? 0.26 * (1 - ease(this.t, 0.15, LAND)) : 0, dt);
  }

  consider() {
    const e = this.e, b = e.brain, p = this.game.player, d = e.distanceToPlayer;
    if (this.cd > 0 || b.state !== 'chase' || b.stateTime < 2.2 || !b.direct || b.lockerKill || b.hold > 0 || b.killed || d < MIN || d > MAX || p.isHidden || this.near > 0 || this.body.on || this.m.runBlend < 0.8) return;
    const dx = p.position.x - e.position.x, dz = p.position.z - e.position.z;
    if ((Math.sin(b.yaw) * dx + Math.cos(b.yaw) * dz) / d < 0.94) return;
    this.mode = 'load'; this.t = 0; this.sfx('tkLoad', 1.2); this.game.events.emit('enemyLeap', { phase: 'load' });
  }

  updateLoad(dt) {
    const e = this.e, b = e.brain, p = this.game.player;
    b.hold = Math.max(b.hold, 0.05); if (this.t < LOAD - 0.14) b.faceTo(p.position.x, p.position.z, dt, 5);
    if (b.state !== 'chase' || p.isHidden) { this.mode = ''; this.cd = 4; return; }
    if (this.t < LOAD) { if (this.t < LOAD - 0.14 || !this.aim) this.aim = { x: p.position.x, z: p.position.z }; return; }   // the spot is fixed a moment before he leaves the floor: move and he misses
    const x0 = e.position.x, z0 = e.position.z, dx = this.aim.x - x0, dz = this.aim.z - z0, d = Math.hypot(dx, dz) || 1, len = clamp(d - 0.5, 2.2, MAX), x1 = x0 + dx / d * len, z1 = z0 + dz / d * len;
    this.aim = null; this.cd = 9 + Math.random() * 6;
    if (!this.game.grid.hasClearPath(x0, z0, x1, z1, 0.4) || this.game.world?.barricades?.heightAt(x1, z1, 0.3)) { this.mode = ''; return; }
    this.jump = { x0, z0, x1, z1, T: 0.40 + len * 0.045, h: 0.55 + len * 0.05 }; this.mode = 'air'; this.t = 0; this.air.on = true; this.air.u = 0; this.stats.leaps++;
    this.all.transition(0.07); this.sfx('tkLeap', 1.4); this.game.events.emit('enemyLeap', { phase: 'air' });
  }

  updateAir(dt) {
    const e = this.e, b = e.brain, J = this.jump, u = clamp(this.t / J.T, 0, 1); b.hold = Math.max(b.hold, 0.05);
    const r = this.game.grid.resolveCircle(lerp(J.x0, J.x1, u), lerp(J.z0, J.z1, u), 0.4); e.position.x = r.x; e.position.z = r.z;
    this.lift = J.h * (1 - Math.pow(Math.abs(2 * u - 1), 2.7)); this.air.u = u;              // quick up, hangs, quick down
    if (u >= 1) this.land();
  }

  land() {
    this.mode = 'land'; this.t = 0; this.lift = 0; this.air.on = false; this.dipS.v += 2.2; this.all.transition(0.08); this.sfx('tkLand', 0.2);
    const g = this.game, d = this.e.distanceToPlayer; if (g.player) g.player.shake = Math.max(g.player.shake || 0, 0.35 * clamp(1.4 - d / 7, 0, 1)); g.events.emit('enemyLeap', { phase: 'land' });
  }

  // ---------------------------------------------------------------- what the animation should know
  fill(a) {
    a.dip = this.dip; a.floor = this.near > 0.001 || this.lift > 0.001 ? this.floor : null; a.air = this.air.on ? this.air : null;
    if (this.mode) { a.speed = Math.max(a.speed, 3.4); a.alert = 1; a.lunge = this.mode === 'air' ? ease(this.air.u, 0.1, 0.5) : this.mode === 'land' ? 1 - ease(this.t, 0, 0.12) : 0; }
    if (this.body.on && this.body.strengthLost() > 0.35) { a.lunge = 0; a.armsUp = 0; }
  }
  /** Height of the ground under (x, z) of his own frame, measured from his root. */
  floorAt(x, z) {
    const e = this.e, s = Math.sin(e.yaw), c = Math.cos(e.yaw), wx = e.position.x + x * c + z * s, wz = e.position.z - x * s + z * c;
    return (this.game.world?.barricades?.heightAt(wx, wz, 0.02) || 0) - this.lift;
  }

  // ---------------------------------------------------------------- after the animation
  pose(dt) {
    this.body.store();
    const e = this.e; e.syncMesh();
    this.hand(dt); this.all.apply(dt);
    this.body.update(dt, (x, z) => this.game.world?.barricades?.heightAt(x, z) || 0, this.game.player.isHidden ? null : this.game.player.position);
  }

  /** The arm on the wall side reaches out and lays the hand flat on it; it stays on that spot while he walks past. */
  hand(dt) {
    const m = this.m, e = this.e, pos = e.position, yaw = e.yaw, fx = Math.sin(yaw), fz = Math.cos(yaw), lx = fz, lz = -fx;   // l: his left
    const calm = !this.mode && !this.body.on && m.runBlend < 0.15 && m.moveBlend > 0.4 && m.armBlend < 0.2 && m.reachBlend < 0.1 && m.sniffBlend < 0.3 && this.near <= 0 && Math.sin(m.time * 0.21 + 1) > -0.45;
    const w = calm ? wallNear(this.game.grid, pos.x, pos.z, WALL_REACH, this.wall) : null;
    for (let i = 0; i < 2; i++) {
      const a = m.arms[i], s = a.side; let T = this.touch[i], on = false;
      if (w) {
        const side = -(w.nx * lx + w.nz * lz) * s, run = -w.nz * fx + w.nx * fz, d = Math.sign(run) || 1, tx = -w.nz * d, tz = w.nx * d;                 // t: along the wall, the way he goes
        if (side > 0.72) {
          const lat = w.d - 0.28, far = Math.sqrt(Math.max(0.01, 2.0 - lat * lat - 0.12));                                   // how far ahead the arm still gets
          const at = (ahead) => ({ x: pos.x - w.nx * w.d + tx * ahead, z: pos.z - w.nz * w.d + tz * ahead });
          if (!T || T.nx !== w.nx || T.nz !== w.nz) { const q = at(Math.min(0.5, far)); T = this.touch[i] = { ...q, y: 1.62 + 0.12 * s, nx: w.nx, nz: w.nz, u: 1, x0: q.x, z0: q.z, lift: 0 }; this.armI[i].transition(0.22); }
          const past = (pos.x - T.x) * tx + (pos.z - T.z) * tz;
          if (T.u >= 1 && past > Math.min(0.30, far * 0.8)) { T.u = 0; T.x0 = T.x; T.z0 = T.z; }
          if (T.u < 1) { T.u = Math.min(1, T.u + dt * 2.1); const k = ease(T.u), q = at(Math.min(0.62 + e.brain.speed * 0.12, far)); T.x = lerp(T.x0, q.x, k); T.z = lerp(T.z0, q.z, k); T.lift = 0.13 * Math.sin(Math.PI * T.u); if (T.u >= 1) this.sfx('tkPalm', T.y); }
          on = this.solid(T.x - w.nx * 0.2, T.z - w.nz * 0.2);                                                // not into a doorway
          if (on) {
            _n.set(w.nx, 0, w.nz); handQuat(s, _f.set(tx * 0.55, 0.85, tz * 0.55), _v.copy(_n).negate(), _qh);
            _p.set(T.x, T.y, T.z).addScaledVector(_n, 0.035 + T.lift).add(_v.set(0, 0.10, 0).applyQuaternion(_qh));
            m.chest.updateWorldMatrix(true, true); const up = 0.74 * a.sh.scale.y, fo = 0.74 * a.sh.scale.y * a.el.scale.y;
            twoBone(_v.setFromMatrixPosition(a.sh.matrixWorld), _p, up, fo, _f.set(w.nx * 0.2 - tx * 0.5, -1, w.nz * 0.2 - tz * 0.5), -1, _q1, _q2);
            a.sh.quaternion.copy(worldQuat(m.chest, _q).invert().multiply(_q1)); a.el.quaternion.copy(_q1.invert()).multiply(_q2); a.wr.quaternion.copy(_q2.invert()).multiply(_qh);
            T.at = (T.at || new THREE.Vector3()).copy(_p);
          }
        }
      }
      if (!on && this.touch[i]) { this.touch[i] = null; this.armI[i].transition(0.2); }
      this.armI[i].apply(dt);
    }
  }
  solid(x, z) { const T = this.game.grid.tile; return this.game.grid.blocksSight(Math.floor(x / T), Math.floor(z / T)); }

  // ---------------------------------------------------------------- blows
  /** Struck at world `point` with `push`. B: { stop, ... }. Returns true when it moved him, false when he only rocked. */
  struck(point, push, B, kind) {
    const e = this.e, b = e.brain, g = this.game; if (!b || b.killed || e.dying) return false;
    if (b.grace > 0) b.grace = 0;
    const braced = this.brace > 0 || e.phase?.busy, big = kind === 'shove' || kind === 'bottle', hard = (g.enemy?.phase?.phase >= 2 ? 0.75 : 1); this.stats.struck++;
    this.body.hit(point, _v.copy(push).multiplyScalar(braced ? 0.35 : 1), braced ? 0.35 : kind === 'shove' ? 0.93 : 0.72, braced ? 0.05 : kind === 'shove' ? 0.42 : 0.12, braced ? 0.3 : kind === 'shove' ? 1.15 : 0.6);
    if (this.mode === 'load' && !braced) { this.mode = ''; this.cd = 6; } else if (this.mode === 'air' && big) { this.jump.T = Math.min(this.jump.T, this.t); }
    if (!braced) {
      const stop = B.stop * hard; b.hold = Math.max(b.hold, stop); b.killCd = Math.max(b.killCd, stop + 0.3);
      this.kick.x += push.x * SHOVE_K * (big ? 1 : 0.45) * hard; this.kick.z += push.z * SHOVE_K * (big ? 1 : 0.45) * hard;
      this.poise++; this.poiseT = 5; if (big || this.poise >= 4) { this.brace = BRACE; this.poise = 0; }                  // now he is ready for you
    }
    if (kind !== 'bottle' && !e.phase?.busy) { const p = g.player; b.awareness = 1; b.noteDetect(p.position.x, p.position.z); b.setState('chase'); }
    this.sfx(braced ? 'tkBrace' : 'tkHurt', point.y);
    return !braced;
  }
}
