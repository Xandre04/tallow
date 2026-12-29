// Shared animation tools for the player's body (src/player/body.js) and the Tallow Man (src/enemy/ragdoll.js):
//   Inertia         inertialization: switch to a new pose at once and let the leftover offset die away, so nothing pops
//                   and nothing has to be cross-faded
//   twoBone         two-bone IK with a pole direction, writes bone orientations
//   alignBone       turn a bone so that its child points at a world position
//   curves          pulse / ease helpers for keyed moves
import * as THREE from 'three';

const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _x = new THREE.Vector3(), _m = new THREE.Matrix4();
export const clamp = THREE.MathUtils.clamp, lerp = THREE.MathUtils.lerp;
export const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
/** Frame-rate independent smoothing factor. */
export const kf = (rate, dt) => 1 - Math.exp(-rate * dt);
/** Smooth 0 -> 1 as x goes a -> b. */
export const ease = (x, a = 0, b = 1) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
/** 0 at a, 1 at the peak p, 0 again at b. */
export const pulse = (x, a, p, b) => (x < p ? ease(x, a, p) : 1 - ease(x, p, b));

/** Rotation vector (axis * angle, shortest way) of a quaternion. */
function toVec(q, out) {
  const s = q.w < 0 ? -1 : 1, v = Math.hypot(q.x, q.y, q.z);
  if (v < 1e-7) return out.set(0, 0, 0);
  const k = 2 * Math.atan2(v, q.w * s) / v * s;
  return out.set(q.x * k, q.y * k, q.z * k);
}
function fromVec(v, q) {
  const a = v.length();
  if (a < 1e-7) return q.identity();
  return q.setFromAxisAngle(_c.copy(v).multiplyScalar(1 / a), a);
}

/**
 * Inertialization of a set of channels. Each frame: write the new pose, then call apply(dt): it adds what is left of the
 * offsets. When the pose is about to jump (a new move starts), call transition() first: at the next apply() the offset
 * between what was on screen (with its speed) and the new pose is captured, and from there it decays like a critically
 * damped spring. The new move owns the pose from its very first frame.
 */
export class Inertia {
  /** quats: THREE.Quaternion[]; vecs: THREE.Vector3[]; both are read and written in place. */
  constructor(quats, vecs = [], halfLife = 0.07) {
    this.halfLife = halfLife; this.pending = false; this.fresh = 2; this.live = false;
    this.q = quats.map((ref) => ({ ref, off: new THREE.Vector3(), vel: new THREE.Vector3(), last: ref.clone(), prev: ref.clone() }));
    this.v = vecs.map((ref) => ({ ref, off: new THREE.Vector3(), vel: new THREE.Vector3(), last: ref.clone(), prev: ref.clone() }));
    this.dt = 1 / 60;
  }
  transition(halfLife) { this.pending = true; if (halfLife) this.halfLife = halfLife; }
  /** Forget everything (teleport, first frame). */
  reset() { this.pending = false; this.fresh = 2; this.live = false; for (const c of [...this.q, ...this.v]) { c.off.set(0, 0, 0); c.vel.set(0, 0, 0); } }

  apply(dt) {
    if (dt <= 0) return;
    const capture = this.pending && this.fresh <= 0;
    this.pending = false;
    if (capture) this.live = true;
    const d = 0.6931 * 2 / this.halfLife, e = Math.exp(-d * dt / 1); let rest = 0;
    for (const c of this.q) {
      if (capture) {
        toVec(_q.copy(c.last).multiply(_q2.copy(c.ref).invert()), c.off);
        toVec(_q.copy(c.last).multiply(_q2.copy(c.prev).invert()), c.vel).multiplyScalar(1 / this.dt).clampLength(0, 12);
      }
      if (this.live) {
        this.decay(c, d, e, dt); rest = Math.max(rest, c.off.lengthSq());
        c.ref.premultiply(fromVec(c.off, _q)).normalize();
      }
      c.prev.copy(c.last); c.last.copy(c.ref);
    }
    for (const c of this.v) {
      if (capture) { c.off.copy(c.last).sub(c.ref); c.vel.copy(c.last).sub(c.prev).multiplyScalar(1 / this.dt).clampLength(0, 8); }
      if (this.live) { this.decay(c, d, e, dt); rest = Math.max(rest, c.off.lengthSq()); c.ref.add(c.off); }
      c.prev.copy(c.last); c.last.copy(c.ref);
    }
    if (rest < 1e-9) this.live = false;
    this.fresh--; this.dt = dt;
  }
  decay(c, d, e, dt) {
    _a.copy(c.vel).addScaledVector(c.off, d);           // critically damped spring towards zero, exact for any dt
    c.off.addScaledVector(_a, dt).multiplyScalar(e);
    c.vel.addScaledVector(_a, -d * dt).multiplyScalar(e);
  }
}

/** Orientation from the direction a limb bone points (-y) and the way its front (+z) faces. */
export function limbQuat(dir, front, out) {
  _b.copy(dir).multiplyScalar(-1);                        // y axis
  _c.copy(front).addScaledVector(_b, -front.dot(_b));     // z axis, square to it
  if (_c.lengthSq() < 1e-8) _c.set(_b.y, -_b.x, 0).addScaledVector(_b, -(_b.y * _b.x - _b.x * _b.y));
  _c.normalize(); _x.crossVectors(_b, _c);
  return out.setFromRotationMatrix(_m.makeBasis(_x, _b, _c));
}

const _d = new THREE.Vector3(), _p = new THREE.Vector3(), _j = new THREE.Vector3(), _u = new THREE.Vector3(), _l = new THREE.Vector3(), _f = new THREE.Vector3();
/**
 * Two bones hanging along -y from `root`, reaching for `target`; the joint is pushed towards `pole`.
 * knee = +1: the joint folds the lower bone back (leg); -1: forward (arm). Writes the orientations of both bones in the
 * space the inputs are in, and returns how far short of the target the limb ends (0 = reached).
 */
export function twoBone(root, target, l1, l2, pole, knee, qUpper, qLower) {
  _d.copy(target).sub(root); const want = _d.length() || 1e-5; _d.multiplyScalar(1 / want);
  const max = (l1 + l2) * 0.9985, d = clamp(want, Math.abs(l1 - l2) + 0.02, max);
  _p.copy(pole).addScaledVector(_d, -pole.dot(_d));
  if (_p.lengthSq() < 1e-6) _p.set(0, 0, 1).addScaledVector(_d, -_d.z);
  _p.normalize();
  const c = clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1), s = Math.sqrt(1 - c * c);
  _j.copy(_d).multiplyScalar(c * l1).addScaledVector(_p, s * l1);
  _u.copy(_j).normalize(); _l.copy(_d).multiplyScalar(d).sub(_j).normalize();
  _f.copy(_p).multiplyScalar(knee);
  limbQuat(_u, _f, qUpper); limbQuat(_l, _f, qLower);
  return Math.max(0, want - max);
}

const _pw = new THREE.Vector3(), _from = new THREE.Vector3(), _to = new THREE.Vector3(), _qw = new THREE.Quaternion(), _qp = new THREE.Quaternion();
/** Turn `bone` (its matrixWorld and its parent's must be current) so that the world point `now` moves towards `want`. */
export function alignBone(bone, now, want, k = 1) {
  _pw.setFromMatrixPosition(bone.matrixWorld);
  _from.copy(now).sub(_pw); _to.copy(want).sub(_pw);
  if (_from.lengthSq() < 1e-8 || _to.lengthSq() < 1e-8) return;
  _q.setFromUnitVectors(_from.normalize(), _to.normalize());
  if (k < 1) _q.slerp(_q2.identity(), 1 - k);
  worldQuat(bone, _qw).premultiply(_q);
  bone.quaternion.copy(worldQuat(bone.parent, _qp).invert().multiply(_qw)).normalize();
  bone.updateWorldMatrix(false, true);
}
const _s = new THREE.Vector3(), _t = new THREE.Vector3();
export function worldQuat(o, out) { o.matrixWorld.decompose(_t, out, _s); return out; }
