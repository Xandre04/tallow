// Where the player's feet are. A planted foot is a point on the floor of the level and does not move until it is lifted,
// so nothing can skate; the body travels over it. Strides are warped to the speed: faster means longer steps first and
// quicker ones second, a shorter time on the ground, and from a run on both feet leave the floor.
// The footstep sound and the noise the Tallow Man hears come from here, at the moment a boot lands.
import { clamp, lerp, ease, wrapAngle } from '../core/anim.js';

/** Length of one step (m) at a speed: crouch 1.3 -> 0.65, walk 2.6 -> 0.90, sprint 5 -> 1.62. */
export const stepLength = (v) => (v < 2.6 ? 0.40 + v * 0.192 : 0.9 + (v - 2.6) * 0.3);
/** Share of the ground covered in one stance that lies ahead of the hip: a foot lands close and leaves late. */
const AHEAD = 0.41;
const WIDTH = 0.095;

export class PlayerGait {
  constructor() {
    this.cycle = 0; this.speed = 0; this.duty = 0.6; this.run = 0; this.moving = false; this.ready = false; this.air = false;
    this.feet = [1, -1].map((side) => ({ side, x: 0, z: 0, y: 0, yaw: 0, u: -1, x0: 0, z0: 0, yaw0: 0, pitch: 0, offset: side > 0 ? 0 : 0.5 }));
    this.landed = 0;       // feet put down this frame while travelling
    this.steps = 0;
  }

  reset() { this.ready = false; this.cycle = 0; }

  /** x, z, yaw: the hips (yaw: +z of the body). vx, vz: ground velocity. crouch 0..1 */
  update(dt, x, z, yaw, vx, vz, crouch = 0) {
    const speed = Math.hypot(vx, vz), was = this.moving;
    this.landed = 0; this.x = x; this.z = z; this.yaw = yaw; this.speed = speed;
    this.run = ease(speed, 2.9, 4.6);
    this.duty = lerp(clamp(0.72 - speed * 0.082, 0.5, 0.64), 0.235, this.run);
    this.moving = speed > (was ? 0.25 : 0.4);
    const s = Math.sin(yaw), c = Math.cos(yaw), fwd = vx * s + vz * c, lead = fwd < -0.3 ? 0.5 : AHEAD;
    if (!this.ready || this.air) this.place(x, z, yaw);
    if (this.moving && !was) {                              // set off with the foot that is further behind
      const [a, b] = this.feet, back = (a.x - x) * vx + (a.z - z) * vz <= (b.x - x) * vx + (b.z - z) * vz ? a : b;
      this.cycle = (this.duty - 0.01 - back.offset + 1) % 1;
    }
    const rate = this.moving ? speed / (2 * stepLength(speed)) : 0, stance = rate ? this.duty / rate : 0;
    this.cycle = (this.cycle + rate * dt) % 1;
    for (const f of this.feet) {
      const other = this.feet[f.side > 0 ? 1 : 0], w = f.side * lerp(WIDTH + 0.02 * crouch, 0.055, this.run), fz = this.moving ? 0 : f.side * (0.035 + 0.13 * crouch);
      // under the hip, and ahead by a part of what the body will travel while this foot carries it
      const nx = x + w * c + fz * s, nz = z - w * s + fz * c, tx = nx + vx * stance * lead, tz = nz + vz * stance * lead;
      const toe = yaw + f.side * lerp(0.14, 0.03, this.run);
      if (f.u < 0) {
        const p = (this.cycle + f.offset) % 1, off = Math.hypot(f.x - nx, f.z - nz), twist = Math.abs(wrapAngle(toe - f.yaw));
        const due = this.moving && p >= this.duty && p < this.duty + (1 - this.duty) * 0.6;
        if (due || (this.moving ? off > 0.8 || (twist > 1.1 && other.u < 0) : other.u < 0 && (off > 0.13 || twist > 0.5))) { f.u = 0; f.x0 = f.x; f.z0 = f.z; f.yaw0 = f.yaw; f.pitch0 = f.pitch; }
      }
      if (f.u >= 0) {
        const swing = this.moving ? rate / (1 - this.duty) : 3.4;
        f.u += Math.max(swing, 1.5) * dt;
        const u = Math.min(1, f.u), left = this.moving ? (1 - u) / Math.max(swing, 1.5) : 0, k = u * u * (3 - 2 * u);
        f.x = lerp(f.x0, tx + vx * left, k); f.z = lerp(f.z0, tz + vz * left, k);
        f.yaw = f.yaw0 + wrapAngle(toe - f.yaw0) * k;
        const back = fwd < -0.3 ? 0.35 : 1;                 // walking backwards the heel is not kicked up
        f.y = (this.moving ? lerp(0.055 + 0.03 * crouch, 0.27, this.run) : 0.045) * Math.sin(Math.PI * Math.pow(u, 0.85));
        f.pitch = lerp(f.pitch0, 0, ease(u, 0, 0.35)) + lerp(0.30, 1.05, this.run) * back * Math.sin(Math.PI * Math.min(1, u * 1.35)) * (u < 0.74 ? 1 : 0) - (this.moving ? lerp(0.22, 0.06, this.run) * back * ease(u, 0.7, 1) : 0);
        if (f.u >= 1) { f.u = -1; f.y = 0; f.x = tx; f.z = tz; this.steps++; if (this.moving) this.landed++; }
      }
      if (f.u < 0) {                                        // on the floor: flat, then rolling up over the ball as the body leaves it behind
        const back = -((f.x - x) * s + (f.z - z) * c), roll = 0.95 * ease(back, 0.16, 0.62);
        f.pitch = f.pitch < 0 ? Math.min(0, f.pitch + dt * (3 + speed)) : roll;
        if (roll > 0.02 && f.pitch < roll) f.pitch = roll;
      }
    }
    this.ready = true; this.air = false;
  }

  /** Both feet straight under the hips (start, landing, teleport). */
  place(x, z, yaw) {
    const s = Math.sin(yaw), c = Math.cos(yaw);
    for (const f of this.feet) { const w = f.side * WIDTH, fz = f.side * 0.05; f.x = x + w * c + fz * s; f.z = z - w * s + fz * c; f.y = 0; f.yaw = yaw + f.side * 0.12; f.u = -1; f.pitch = 0; }
  }

  /** +1 when the left foot lands ahead, -1 when the right one does. */
  swing() { return Math.cos(this.cycle * Math.PI * 2); }
  /** +1 while the left foot carries the weight. */
  sway() { return Math.cos((this.cycle - this.duty / 2) * Math.PI * 2); }
  /** Twice a stride. Walking the body is highest over the standing leg, running it is lowest there. */
  bounce() { return Math.cos((this.cycle - this.duty / 2) * Math.PI * 4) * lerp(1, -1, ease(this.run, 0.2, 0.7)); }
}
