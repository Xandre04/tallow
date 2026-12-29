// How the player moves through the level: running, jumping, vaulting, sliding, kicking off walls. player.js reads the
// keys and hands over the wanted velocity; this class owns the velocity, the position and the height above the floor.
// player.position stays on the floor (y = 0), as everything else in the game expects; the height is `motion.height`.
import * as THREE from 'three';
import { clamp, lerp, ease, kf } from '../core/anim.js';
import { Spring } from '../enemy/gait.js';
import { TOP } from '../world/barricades.js';

export const RADIUS = 0.35;
const CROUCH_DIP = 0.075;                     // anticipation: this long the knees load before the feet leave the floor
const JUMP_V = 3.75, GRAVITY = 13, HANG = 0.45, HANG_V = 0.95, FALL = 1.3;   // near the top gravity eases off: hang time
const VAULT_RISE = TOP - 0.93;                // eyes stay low over the top, so the arm can really carry the weight
const COYOTE = 0.1, BUFFER = 0.14;
const SLIDE_T = 0.78, SLIDE_V = 6.1;
const KICK_REACH = 0.68, KICK_STICK = 0.085;
const COST = { jump: 0.08, vault: 0.06, slide: 0.12, kick: 0.07 };
const NOISE = { jump: 5, land: 11, vault: 12, slide: 13, kick: 9 };

/** Nearest wall face within `reach` of (x, z): { nx, nz (out of the wall), d }, or null. */
export function wallNear(grid, x, z, reach, out = {}) {
  const T = grid.tile; let best = reach; out.d = -1;
  for (let cz = Math.floor((z - reach) / T); cz <= Math.floor((z + reach) / T); cz++) for (let cx = Math.floor((x - reach) / T); cx <= Math.floor((x + reach) / T); cx++) {
    if (!grid.blocksSight(cx, cz)) continue;
    const px = clamp(x, cx * T, cx * T + T), pz = clamp(z, cz * T, cz * T + T), dx = x - px, dz = z - pz, d = Math.hypot(dx, dz);
    if (d < best && d > 1e-4) { best = d; out.d = d; out.nx = dx / d; out.nz = dz / d; }
  }
  return out.d < 0 ? null : out;
}

export class PlayerMotion {
  constructor(player) {
    this.p = player;
    this.dip = new Spring(2.6, 0.62); this.rollS = new Spring(2.2, 0.75); this.pitchS = new Spring(3.0, 0.7);
    this.reset();
  }

  reset() {
    this.mode = 'ground'; this.t = 0; this.height = 0; this.vy = 0; this.fallV = 0;
    this.loadT = -1; this.coyote = 0; this.buffer = 0; this.recover = 0; this.kicks = 0; this.lastKick = null; this.stick = 0;
    this.vault = null; this.slideDir = null; this.lunge = null; this.changed = 0; this.landT = 9; this.wall = null;
    this.camY = 0; this.roll = 0; this.pitch = 0;
    for (const s of [this.dip, this.rollS, this.pitchS]) { s.x = 0; s.v = 0; }
  }
  get grounded() { return this.mode === 'ground' || this.mode === 'slide'; }
  /** Doing something that needs both feet and a free body (no hiding, no interaction). */
  get busy() { return this.mode === 'vault' || this.mode === 'slide' || this.mode === 'air'; }

  set(mode) { if (mode !== this.mode) { this.mode = mode; this.t = 0; this.changed++; } }
  spend(k) { const p = this.p; if (p.exhausted || p.stamina < COST[k] * 0.6) return false; p.stamina = Math.max(0.01, p.stamina - COST[k]); return true; }
  noise(k, extra = 1) { const p = this.p.position; this.p.game.events.emit('noise', { x: p.x, z: p.z, radius: NOISE[k] * extra, source: k === 'land' ? 'land' : 'step' }); }
  say(k, d = {}) { const p = this.p.position; this.p.game.events.emit('playerMove', { kind: k, x: p.x, z: p.z, ...d }); }

  /** Can the player vault something right now? (HUD prompt) */
  vaultable() {
    if (this.mode !== 'ground' && this.mode !== 'air') return null;
    const p = this.p, b = p.game.world.barricades; if (!b) return null;
    const v = p.velocity, sp = p.speed, fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw), k = sp > 1 ? 1 / sp : 0;
    const dx = k ? v.x * k : fx, dz = k ? v.z * k : fz;
    if (dx * fx + dz * fz < 0.3) return null;                 // not backwards into it
    return b.ahead(p.position.x, p.position.z, dx, dz, 0.75 + sp * 0.16);
  }

  /** w: { x, z: wanted velocity, k: how fast it is taken up, jump, slide: pressed this frame } */
  update(dt, w) {
    const p = this.p, v = p.velocity, g = p.game;
    this.t += dt; this.landT += dt;
    this.buffer = w.jump ? BUFFER : this.buffer - dt;
    this.coyote = this.mode === 'ground' ? COYOTE : this.coyote - dt;
    this.recover = Math.max(0, this.recover - dt * 3.2);
    const wantJump = this.buffer > 0;

    if (wantJump && this.loadT < 0 && this.mode !== 'vault') {
      const o = this.vaultable();
      if (o && this.spend('vault')) this.startVault(o);
      else if (this.mode === 'ground' || this.mode === 'slide' || (this.coyote > 0 && this.vy <= 0)) { if (this.spend('jump')) { this.loadT = CROUCH_DIP; p.isCrouching = false; } this.buffer = 0; }
      else if (this.mode === 'air' && this.stick <= 0 && this.kicks < 2) {
        const s = wallNear(g.grid, p.position.x, p.position.z, KICK_REACH);
        if (s && !(this.lastKick && s.nx * this.lastKick.nx + s.nz * this.lastKick.nz > 0.9) && this.spend('kick')) this.startKick(s);
      }
    }
    if (w.slide && this.mode === 'ground' && this.loadT < 0 && this.spend('slide')) {
      const s = p.speed || 1; this.slideDir = { x: v.x / s, z: v.z / s }; this.set('slide'); this.say('slide'); this.noise('slide');
    }

    if (this.mode === 'vault') this.updateVault(dt);
    else {
      if (this.mode === 'slide') this.updateSlide(dt, w);
      else {
        const slow = this.mode === 'ground' ? 1 - 0.5 * this.recover : 1, k = this.mode === 'air' ? kf(1.6, dt) : w.k;
        if (this.stick <= 0) { v.x += (w.x * slow - v.x) * k; v.z += (w.z * slow - v.z) * k; }
      }
      if (this.loadT >= 0) { this.loadT -= dt; if (this.loadT < 0) this.takeOff(); }
      if (this.mode === 'air') this.updateAir(dt);
      this.move(dt);
    }
    p.speed = Math.hypot(v.x, v.z);
    // what the camera feels: the knees loading, the push, the landing; all through springs so they overlap and settle
    const load = this.loadT >= 0 ? -0.085 * ease(1 - this.loadT / CROUCH_DIP, 0, 0.8) : 0;
    this.camY = this.dip.update(load, dt);
    let roll = 0, pitch = 0;
    if (this.mode === 'vault') { const u = this.t / this.vault.T; roll = 0.13 * Math.sin(Math.PI * clamp(u, 0, 1)) * this.vault.hand; pitch = -0.19 * Math.sin(Math.PI * clamp(u * 1.3, 0, 1)); }
    else if (this.mode === 'slide') { roll = 0.075; pitch = 0.05; }
    else if (this.stick > 0 || (this.lastKick && this.mode === 'air' && this.kickAge < 0.35)) { const n = this.lastKick, r = n.nx * Math.cos(p.yaw) - n.nz * Math.sin(p.yaw); roll = -0.17 * r; }
    this.roll = this.rollS.update(roll, dt); this.pitch = this.pitchS.update(pitch, dt);
    if (this.kickAge !== undefined) this.kickAge += dt;
  }

  takeOff() {
    this.set('air'); this.vy = JUMP_V; this.kicks = 0; this.lastKick = null; this.coyote = 0; this.fallV = 0;
    this.dip.v += 0.55; this.say('jump'); this.noise('jump');
  }

  updateAir(dt) {
    if (this.stick > 0) {                                      // a beat pressed against the wall: the leg loads
      this.stick -= dt; this.p.velocity.multiplyScalar(Math.exp(-14 * dt)); this.vy *= Math.exp(-10 * dt);
      if (this.stick <= 0) {
        const n = this.lastKick, v = this.p.velocity, along = n.vx * -n.nz + n.vz * n.nx;
        v.x = -n.nz * along * 0.95 + n.nx * 3.5; v.z = n.nx * along * 0.95 + n.nz * 3.5; this.vy = 3.1;
        this.say('kick'); this.noise('kick');
      }
      return;
    }
    const g = GRAVITY * (Math.abs(this.vy) < HANG_V ? HANG : this.vy < 0 ? FALL : 1);
    this.vy -= g * dt; this.height += this.vy * dt;
    if (this.height <= 0 && this.vy <= 0) this.land();
  }

  startKick(s) {
    const v = this.p.velocity; this.kicks++; this.buffer = 0; this.stick = KICK_STICK; this.kickAge = 0; this.changed++;
    this.lastKick = { nx: s.nx, nz: s.nz, d: s.d, vx: v.x, vz: v.z, x: this.p.position.x - s.nx * s.d, z: this.p.position.z - s.nz * s.d, y: this.height + 0.42 };
  }

  land() {
    const hit = clamp(-this.vy / 5, 0.25, 1.3);
    this.fallV = hit; this.height = 0; this.vy = 0; this.landT = 0; this.set('ground');
    this.recover = 0.35 + 0.5 * hit; this.dip.v -= 0.95 * hit; this.pitchS.v -= 0.55 * hit;
    this.say('land', { hit }); this.noise('land', 0.7 + 0.4 * hit);
  }

  updateSlide(dt, w) {
    const p = this.p, v = p.velocity, u = this.t / SLIDE_T, d = this.slideDir;
    // steer it a little, lose speed slowly at first
    d.x += w.x * 0.25 * dt; d.z += w.z * 0.25 * dt; const l = Math.hypot(d.x, d.z) || 1; d.x /= l; d.z /= l;
    const s = lerp(SLIDE_V, 2.2, u * u); v.x = d.x * s; v.z = d.z * s;
    const real = Math.hypot(p.position.x - (this.sx ?? p.position.x), p.position.z - (this.sz ?? p.position.z)) / Math.max(dt, 1e-4);
    const stuck = this.t > 0.1 && real < 1; this.sx = p.position.x; this.sz = p.position.z;
    if (u >= 1 || stuck) { this.sx = this.sz = undefined; this.set('ground'); p.isCrouching = !p.game.input.actionDown('sprint'); if (stuck) v.multiplyScalar(0.2); }
  }

  // ---------------------------------------------------------------- vault
  /** Motion warping: one authored move (run up, plant, swing over, drop) is stretched to where the player really is, how
   *  fast they come, how high the top is and where the floor is free on the far side. */
  startVault({ b, side, a, l }) {
    const p = this.p, v = p.velocity, X = b.axis === 'x', across = a + 1.0, sp = Math.max(3.5, p.speed);
    const slope = clamp((X ? v.z : v.x) / Math.max(1.5, Math.abs(X ? v.x : v.z)), -0.6, 0.6), end = clamp(l + slope * across, -1.08, 1.08), T = clamp(across / sp, 0.44, 0.78);
    const dir = { x: X ? side : 0, z: X ? 0 : side }, right = { x: -dir.z, z: dir.x };
    const mid = lerp(l, end, a / across), left = X ? -side : side;          // +1/-1: which way along the barricade is the player's left
    this.vault = {
      b, T, a, across, dir, right, h0: this.height, from: { x: p.position.x, z: p.position.z }, l0: l, l1: end, X, side, cross: a / across, speed: sp, hand: 1,
      // the left palm on the near half of the top, clear of the hips
      plant: { x: b.x + (X ? -side * 0.07 : mid + left * 0.21), y: b.top, z: b.z + (X ? mid + left * 0.21 : -side * 0.07) },
    };
    this.buffer = 0; this.loadT = -1; this.vy = 0; p.isCrouching = false; this.set('vault'); this.say('vault'); this.noise('vault');
  }

  updateVault(dt) {
    const p = this.p, V = this.vault, u = clamp(this.t / V.T, 0, 1), px = p.position.x, pz = p.position.z;
    const s = lerp(u, u + 0.045 * Math.sin(u * Math.PI * 2), 0.8);               // presses on into the plant, floats over, comes out quick
    const a = -V.a + V.across * s, l = lerp(V.l0, V.l1, s);
    p.position.x = V.b.x + (V.X ? a * V.side : l); p.position.z = V.b.z + (V.X ? l : a * V.side);
    // the height curve peaks where the top really is
    const w = s < V.cross ? 0.5 * s / V.cross : 0.5 + 0.5 * (s - V.cross) / (1 - V.cross);
    this.height = lerp(V.h0, 0, ease(s, 0, V.cross)) + VAULT_RISE * Math.pow(Math.sin(Math.PI * w), 0.85); this.vaultU = w;
    if (dt > 0) p.velocity.set((p.position.x - px) / dt, 0, (p.position.z - pz) / dt);
    if (u >= 1) {
      const r = p.game.grid.resolveCircle(p.position.x, p.position.z, RADIUS); p.position.x = r.x; p.position.z = r.z;
      p.velocity.set(V.dir.x * V.speed * 0.9 + (V.X ? 0 : (V.l1 - V.l0) / V.T * 0.5), 0, V.dir.z * V.speed * 0.9 + (V.X ? (V.l1 - V.l0) / V.T * 0.5 : 0));
      this.vault = null; this.vy = -2.6; this.height = 0; this.land(); this.recover *= 0.45;
    }
  }

  // ---------------------------------------------------------------- collision
  move(dt) {
    const p = this.p, v = p.velocity, grid = p.game.grid, bar = p.game.world.barricades, pos = p.position;
    let vx = v.x, vz = v.z; this.stepX = this.stepZ = 0;
    if (this.lunge) {                                         // a step into a blow (melee.js)
      const L = this.lunge, h = Math.min(dt, L.t); this.stepX = L.x / L.T * (h / dt); this.stepZ = L.z / L.T * (h / dt); vx += this.stepX; vz += this.stepZ; L.t -= dt; if (L.t <= 0) this.lunge = null;
    }
    const steps = Math.max(1, Math.ceil(Math.hypot(vx, vz) * dt / (RADIUS * 0.5)));
    for (let i = 0; i < steps; i++) {
      const r = grid.resolveCircle(pos.x + vx * dt / steps, pos.z + vz * dt / steps, RADIUS);
      pos.x = r.x; pos.z = r.z; bar?.resolve(pos, RADIUS);
    }
  }

  /** Step (x, z) metres over T seconds on top of the player's own movement. */
  stepBy(x, z, T) { this.lunge = { x, z, T, t: T }; }
}
