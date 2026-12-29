// Stepping for the Tallow Man: decides where each foot and (on all fours) each hand is planted, and solves the
// two-bone limbs that reach there. A planted limb stays where it is on the floor while the body moves or turns
// over it, so nothing skates; it lifts when its turn in the cycle comes, or when the body has left it behind.
// Positions are in the monster's own frame: +z ahead, +x its left, metres.
import * as THREE from 'three';

const { lerp, clamp } = THREE.MathUtils;
const TAU = Math.PI * 2;
/** Offsets in the cycle: feet alternate; each hand lands just before the opposite foot. */
const FEET = [0, 0.53], HANDS = [0.43, 0.94];

const limb = (side, offset, hand) => ({ side, offset, hand, x: 0, y: 0, z: 0, x0: 0, z0: 0, u: -1, h: 0, t: 0, t0: 0, ready: false });

/** Hermite curve from p0 to p1 with end slopes m0, m1. */
function hermite(p0, m0, p1, m1, u) {
  const u2 = u * u, u3 = u2 * u;
  return p0 * (2 * u3 - 3 * u2 + 1) + m0 * (u3 - 2 * u2 + u) + p1 * (3 * u2 - 2 * u3) + m1 * (u3 - u2);
}

export class Gait {
  constructor() {
    this.cycle = 0;        // 0..1, one full stride
    this.footfalls = 0;    // feet put down so far (the footstep sound follows it)
    this.duty = 0.62;      // share of the cycle a limb spends on the floor
    this.moving = false;
    this.feet = [limb(1, FEET[0], false), limb(-1, FEET[1], false)];
    this.hands = [limb(1, HANDS[0], true), limb(-1, HANDS[1], true)];
  }

  /**
   * m: { vx, vz (ground velocity, own frame), turn (rad/s) }
   * p: { run 0..1, crouch 0..1, hands 0..1 (how much the hands carry it),
   *      floor(x, z) (height of the ground in the own frame, null = 0), air { u 0..1 } (leaping: nothing is planted) }
   */
  update(dt, m, p) {
    const speed = Math.hypot(m.vx, m.vz), run = p.run;
    const stride = lerp(clamp(0.75 + speed * 0.62, 0.9, 1.95), clamp(1.5 + speed * 0.44, 2.4, 3.6), run);   // warped to the speed, so the feet keep up without scurrying
    this.duty = lerp(0.63, 0.37, run);
    const wasMoving = this.moving;
    this.moving = speed > (wasMoving ? 0.12 : 0.25);
    if (this.moving && !wasMoving) {
      // set off with whichever foot is further behind
      const back = this.feet[0].z <= this.feet[1].z ? 0 : 1;
      this.cycle = (this.duty - 0.01 - FEET[back] + 1) % 1;
    }
    const rate = this.moving ? speed / stride : 0;
    this.cycle = (this.cycle + rate * dt) % 1;
    if (p.air) { this.fly(p.air.u); return; }
    this.step(this.feet, dt, m, p, rate);
    this.step(this.hands, dt, m, p, rate);
  }

  /** In a leap the feet are drawn up behind the body, then thrown ahead of it to land; the hands reach. */
  fly(u) {
    const e = (a, b) => { const t = clamp((u - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
    for (const l of this.feet) { const k = e(0.35 + (l.side > 0 ? 0 : 0.08), 0.95), up = e(0, 0.3); l.x = l.side * 0.2; l.z = lerp(lerp(-0.1, -0.62, up), 0.34 + 0.12 * l.side, k); l.y = 0.42 * up * (1 - k) + 0.16 * Math.sin(Math.PI * k); l.u = 0.6; l.x0 = l.x; l.z0 = l.z; l.t = l.t0 = 0; l.h = l.h0 = 0; }
    for (const l of this.hands) { l.x = l.side * 0.34; l.z = 1.1; l.y = 0.5; l.u = 0.8; l.x0 = l.x; l.z0 = l.z; l.h = l.h0 = 0; l.t = l.t0 = 0; }
    this.flew = true;
  }

  step(pair, dt, m, p, rate) {
    if (this.flew) { if (pair === this.hands) this.flew = false; for (const l of pair) { l.u = -1; l.y = 0; } }        // all fours come down together
    const { run, crouch } = p, duty = this.duty;
    const cos = Math.cos(-m.turn * dt), sin = Math.sin(-m.turn * dt);
    const stance = rate > 0 ? duty / rate : 0;
    for (const l of pair) {
      const other = pair[l.side > 0 ? 1 : 0];
      // where this limb rests under the body, and where it should land to carry it through the stance
      const nx = l.side * (l.hand ? lerp(0.27, 0.40, run) : lerp(0.15 + 0.07 * crouch, 0.2, run));
      const nz = l.hand ? lerp(l.side > 0 ? 1.0 : 0.72, 0.98, run) : lerp(l.side > 0 ? 0.1 : -0.08, 0.06, Math.max(run, this.moving ? 1 : 0));
      const reach = l.hand ? 0.55 : 0.62;
      const tx = nx + clamp(m.vx * stance / 2, -0.25, 0.25), tz = nz + clamp(m.vz * stance / 2, -reach, reach);
      const g = p.floor ? p.floor(l.x, l.z) : 0;
      if (!l.ready || (l.hand && p.hands < 0.02)) { l.x = nx; l.z = nz; l.y = 0; l.u = -1; l.t = 0; l.ready = true; continue; }

      if (l.u < 0) {
        // planted: the floor slides back under the body
        const x = l.x - m.vx * dt, z = l.z - m.vz * dt;
        l.x = x * cos + z * sin; l.z = -x * sin + z * cos;
        l.y = g; l.t = clamp(l.t - m.turn * dt, -0.7, 0.7);          // it keeps pointing where it was put down while the body turns above it
        const c = (this.cycle + l.offset) % 1;
        const off = Math.hypot(l.x - nx, l.z - nz);
        const due = this.moving && c >= duty && c < duty + (1 - duty) * 0.6;
        const correct = !this.moving && other.u < 0 && off > 0.17;
        if (due || correct || off > 0.95) { l.u = 0; l.x0 = l.x; l.z0 = l.z; l.t0 = l.t; l.h0 = l.y; }
      }
      if (l.u >= 0) {
        const swingRate = Math.max(rate / (1 - duty), this.moving ? 0 : 2.6);
        l.u += swingRate * dt;
        const u = Math.min(1, l.u), T = Math.min(0.6, 1 / Math.max(swingRate, 0.01));
        // leaves and meets the floor at the floor's own speed
        l.x = hermite(l.x0, -m.vx * T * 0.6, tx, -m.vx * T * 0.6, u);
        l.z = hermite(l.z0, -m.vz * T * 0.6, tz, -m.vz * T * 0.6, u);
        l.t = lerp(l.t0, clamp(m.turn * stance / 2, -0.4, 0.4), u * u * (3 - 2 * u));
        // the left foot is picked up high and placed; the right one drags
        const high = l.hand ? lerp(0.12, 0.3, run) : this.moving ? lerp(l.side > 0 ? 0.24 : 0.09, 0.42, run) : 0.09;
        l.y = high * Math.sin(Math.PI * Math.pow(u, 0.8));
        if (p.floor) { const to = p.floor(tx, tz), k = u * u * (3 - 2 * u); l.y = Math.max(lerp(l.h0 || 0, to, k) + l.y * 1.35, g + 0.05); }       // over whatever is in the way
        if (l.u >= 1) { l.u = -1; l.y = p.floor ? p.floor(l.x, l.z) : 0; if (!l.hand) this.footfalls++; }
      }
    }
  }

  /** Vertical rhythm, -1..1, twice per stride: +1 as a foot passes under the body, -1 between steps. */
  bounce() { return Math.cos(TAU * 2 * (this.cycle - this.duty / 2)); }
  /** Side rhythm, -1..1, once per stride: +1 while the left foot carries the weight. */
  sway() { return Math.cos(TAU * (this.cycle - this.duty / 2)); }
  /** Reach rhythm, -1..1, once per stride: +1 as the left foot lands ahead. */
  swing() { return Math.cos(TAU * this.cycle); }
}

/**
 * Two-bone limb hanging down -y: point its end at (x, y, z) from its root joint.
 * bend +1 = the joint folds back (knee), -1 = forward (elbow). Writes { a: root x, b: root z, k: joint x }.
 */
export function solveLimb(x, y, z, l1, l2, bend, out) {
  const max = (l1 + l2) * 0.998, min = Math.abs(l1 - l2) + 0.25;
  let d = Math.hypot(x, y, z) || 1e-4;
  const s = d > max ? max / d : d < min ? min / d : 1;
  x *= s; y *= s; z *= s; d *= s;
  const k = bend * Math.acos(clamp((d * d - l1 * l1 - l2 * l2) / (2 * l1 * l2), -1, 1));
  const qy = -l1 - l2 * Math.cos(k), qz = -l2 * Math.sin(k);
  const b = Math.asin(clamp(x / -qy, -1, 1));
  let a = Math.atan2(z, y) - Math.atan2(qz, qy * Math.cos(b));
  a = Math.atan2(Math.sin(a), Math.cos(a));
  out.a = a; out.b = b; out.k = k;
  return out;
}

/** Damped spring: overshoots and settles, for limbs and heads that hang. */
export class Spring {
  constructor(hz, damping) { this.w = hz * TAU; this.d = damping; this.x = 0; this.v = 0; }
  update(target, dt) {
    for (let left = Math.min(dt, 0.1); left > 1e-5;) {
      const h = Math.min(left, 1 / 120); left -= h;
      this.v += (this.w * this.w * (target - this.x) - 2 * this.d * this.w * this.v) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
}
