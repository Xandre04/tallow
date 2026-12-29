// The Tallow Man's body as a physical thing: an active ragdoll. Every joint is a mass point that muscles pull towards the
// animated pose. Struck, the muscles go slack for a moment, the blow travels through the joints, limbs keep their length
// and stay out of the floor and the walls; then the strength comes back and he pulls himself upright into whatever he is
// doing by then. Asleep (and free) until he is hit.
import * as THREE from 'three';
import { alignBone, clamp, ease, worldQuat } from '../core/anim.js';

const HIPS = 0, NECK = 1, HEAD = 2, SHL = 3, SHR = 7, KNL = 11, KNR = 13;
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _ax = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _qf = [new THREE.Quaternion(), new THREE.Quaternion()];
const HEAD_TOP = new THREE.Vector3(0, 0.3, 0.02), HAND_TIP = new THREE.Vector3(0, -0.3, 0), H = 1 / 120;

export class Ragdoll {
  constructor(model, grid) {
    this.m = model; this.grid = grid; this.on = false; this.t = 0; this.w = 0; this.slack = 0; this.holdT = 0; this.rec = 1; this.left = 0;
    const [L, R] = model.arms[0].side > 0 ? model.arms : [model.arms[1], model.arms[0]], [l, r] = model.legs[0].side > 0 ? model.legs : [model.legs[1], model.legs[0]];
    this.arms = [L, R]; this.legs = [l, r];
    // bone, spot on it, muscle stiffness, radius
    const P = (bone, at, k, rad) => ({ bone, at, k, r: rad, x: new THREE.Vector3(), v: new THREE.Vector3(), p: new THREE.Vector3(), t: new THREE.Vector3(), tp: new THREE.Vector3(), tv: new THREE.Vector3() });
    this.P = [P(model.hips, null, 420, 0.14), P(model.neck, null, 230, 0.13), P(model.head, HEAD_TOP, 150, 0.12)];
    for (const a of [L, R]) this.P.push(P(a.sh, null, 230, 0.09), P(a.el, null, 120, 0.06), P(a.wr, null, 90, 0.05), P(a.wr, HAND_TIP, 80, 0.03));
    for (const g of [l, r]) this.P.push(P(g.kn, null, 300, 0.07), P(g.ft, null, 1600, 0.05));
    this.links = [[HIPS, NECK], [NECK, HEAD], [NECK, SHL], [NECK, SHR], [SHL, SHR], [HIPS, SHL], [HIPS, SHR]];
    for (const s of [SHL, SHR]) this.links.push([s, s + 1], [s + 1, s + 2], [s + 2, s + 3]);
    for (const s of [KNL, KNR]) this.links.push([HIPS, s], [s, s + 1]);
    this.len = this.links.map(() => 0);
    this.bones = [model.hips, model.chest, model.neck, model.head, model.jaw]; for (const a of [L, R]) this.bones.push(a.sh, a.el, a.wr); for (const g of [l, r]) this.bones.push(g.th, g.kn, g.ft);
    this.saved = this.bones.map((b) => ({ q: b.quaternion.clone(), p: b.position.clone() }));
  }

  /** The animation builds on its own last pose, so it gets that back before each update, and it is stored after. */
  restore() { if (this.dirty) this.bones.forEach((b, i) => { b.quaternion.copy(this.saved[i].q); b.position.copy(this.saved[i].p); }); this.dirty = false; }
  store() { this.bones.forEach((b, i) => { this.saved[i].q.copy(b.quaternion); this.saved[i].p.copy(b.position); }); this.dirty = true; }

  stop() { this.on = false; this.w = 0; }

  /** Where every joint wants to be (world), from the pose the animation just made. */
  read(dt) {
    this.m.root.updateMatrixWorld(true);
    for (const p of this.P) {
      if (p.at) p.t.copy(p.at).applyMatrix4(p.bone.matrixWorld); else p.t.setFromMatrixPosition(p.bone.matrixWorld);
      if (dt > 0) p.tv.copy(p.t).sub(p.tp).multiplyScalar(1 / dt).clampLength(0, 9); p.tp.copy(p.t);
    }
  }

  /** A blow at world `point` with velocity `push` (m/s for what it hits). slack 0..1: how much strength it knocks out. */
  hit(point, push, slack, hold, rec) {
    if (!this.on) {
      this.read(0); this.on = true; this.left = 0;
      for (const p of this.P) { p.x.copy(p.t); p.v.set(0, 0, 0); p.tv.set(0, 0, 0); }
      this.links.forEach(([a, b], i) => { this.len[i] = this.P[a].x.distanceTo(this.P[b].x); });
    }
    this.slack = Math.max(slack, this.strengthLost()); this.t = 0; this.holdT = hold; this.rec = rec;
    this.P.forEach((p, i) => { const f = Math.exp(-((p.x.distanceTo(point) / 0.5) ** 2)); if (i < KNL) p.v.addScaledVector(push, 0.95 * f + (i === HIPS ? 0.12 : 0.16)); });
  }
  strengthLost() { return this.on ? this.slack * (1 - ease(this.t, this.holdT, this.holdT + this.rec)) : 0; }

  /** After the animation, before anything hangs on the bones. `floor(x, z)`: height of what he stands on. */
  update(dt, floor, avoid = null) {
    if (!this.on || dt <= 0) return;
    this.read(dt); this.t += dt;
    const lost = this.strengthLost(), s = 1 - lost, P = this.P, n = Math.min(8, Math.max(1, Math.round((this.left + dt) / H))), h = Math.min(H * 1.5, dt / n);
    for (let k = 0; k < n; k++) {
      const back = (n - 1 - k) * h;
      for (let i = 0; i < P.length; i++) {
        const p = P[i], leg = i >= KNL, core = i <= SHL || i === SHR, m = leg ? 0.35 + 0.65 * s : core ? 0.5 + 0.5 * s : s,       // the trunk never quite lets go, or he would drop on his face
          K = p.k * m * m, D = 2 * 0.52 * Math.sqrt(K) + 0.7;
        p.p.copy(p.x); _v.copy(p.t).addScaledVector(p.tv, -back).sub(p.x).multiplyScalar(K).addScaledVector(_w.copy(p.tv).sub(p.v), D); if (!leg) _v.y -= (core ? 1.5 : 7.5) * lost;
        p.v.addScaledVector(_v, h); p.x.addScaledVector(p.v, h);
      }
      for (let it = 0; it < 4; it++) for (let i = 0; i < this.links.length; i++) {
        const [a, b] = this.links[i], A = P[a], B = P[b], d = _v.copy(B.x).sub(A.x).length() || 1e-6, wa = a === HIPS ? 0.3 : 0.5, e = (d - this.len[i]) / d;
        A.x.addScaledVector(_v, e * wa); B.x.addScaledVector(_v, -e * (1 - wa));
      }
      for (const p of P) {
        const y = p.r + (floor ? floor(p.x.x, p.x.z) : 0); if (p.x.y < y) { p.x.y = y; }
        if (this.grid) { const r = this.grid.resolveCircle(p.x.x, p.x.z, p.r); p.x.x = r.x; p.x.z = r.z; }
        if (avoid) { const dx = p.x.x - avoid.x, dz = p.x.z - avoid.z, d = Math.hypot(dx, dz), R = 0.24 + p.r; if (d < R && d > 1e-4) { p.x.x += dx / d * (R - d); p.x.z += dz / d * (R - d); } }     // nor through you
        p.v.copy(p.x).sub(p.p).multiplyScalar(1 / h).clampLength(0, 14);
      }
    }
    // awake while slack or still swinging; then the last centimetres are handed back
    let err = 0; for (const p of P) err = Math.max(err, p.x.distanceTo(p.t));
    const over = lost < 0.01 && (err < 0.05 || this.t > this.holdT + this.rec + 1.2);
    this.w = clamp(this.w + (over ? -dt / 0.25 : dt / 0.03), 0, 1); this.err = err;
    if (this.w <= 0) { this.on = false; return; }
    this.write(ease(this.w));
  }

  write(w) {
    const P = this.P, m = this.m, want = (i, out) => out.copy(P[i].t).lerp(P[i].x, w), pos = (b, out) => out.setFromMatrixPosition(b.matrixWorld);
    this.legs.forEach((g, i) => worldQuat(g.ft, _qf[i]));
    // hips: moved, then the spine points at the neck and turns with the shoulders
    want(HIPS, _v); m.hips.position.copy(m.hips.parent.worldToLocal(_v)); m.hips.updateWorldMatrix(false, true);
    alignBone(m.chest, pos(m.neck, _v), want(NECK, _w));
    const [L, R] = this.arms; pos(L.sh, _a).sub(pos(R.sh, _b)); want(SHL, _b).sub(want(SHR, _v));
    pos(m.neck, _ax).sub(pos(m.chest, _v)).normalize(); _a.addScaledVector(_ax, -_a.dot(_ax)).normalize(); _b.addScaledVector(_ax, -_b.dot(_ax)).normalize();
    const tw = Math.atan2(_v.crossVectors(_a, _b).dot(_ax), _a.dot(_b));
    if (Math.abs(tw) > 1e-4) { worldQuat(m.chest, _q).premultiply(_q2.setFromAxisAngle(_ax, clamp(tw, -1.2, 1.2))); m.chest.quaternion.copy(worldQuat(m.chest.parent, _q2).invert().multiply(_q)).normalize(); m.chest.updateWorldMatrix(false, true); }
    const top = (out) => out.copy(HEAD_TOP).applyMatrix4(m.head.matrixWorld);
    alignBone(m.neck, top(_v), want(HEAD, _w), 0.6); alignBone(m.head, top(_v), want(HEAD, _w));
    this.arms.forEach((a, i) => { const s = i ? SHR : SHL; alignBone(a.sh, pos(a.el, _v), want(s + 1, _w)); alignBone(a.el, pos(a.wr, _v), want(s + 2, _w)); alignBone(a.wr, _v.copy(HAND_TIP).applyMatrix4(a.wr.matrixWorld), want(s + 3, _w)); });
    this.legs.forEach((g, i) => {
      const s = i ? KNR : KNL; alignBone(g.th, pos(g.kn, _v), want(s, _w)); alignBone(g.kn, pos(g.ft, _v), want(s + 1, _w));
      g.ft.quaternion.copy(worldQuat(g.kn, _q).invert().multiply(_qf[i])); g.ft.updateWorldMatrix(false, true);          // the soles stay as they were
    });
  }

  /** The spot on him that someone looking from `eye` along `dir` would hit. */
  nearestTo(eye, dir, out) {
    this.m.root.updateMatrixWorld(true);
    const m = this.m, pos = (b, o) => o.setFromMatrixPosition(b.matrixWorld); let best = 1e9;
    const test = (p, r, bias) => { const along = Math.max(0.3, _a.copy(p).sub(eye).dot(dir)), off = _b.copy(dir).multiplyScalar(along).add(eye).distanceTo(p) - r, far = p.distanceTo(eye), s = Math.max(0, off) / along * 1.3 + far * 0.55 + bias; if (s < best) { best = s; out.copy(p).addScaledVector(_b.copy(eye).sub(p).normalize(), r); } };
    pos(m.neck, _v); pos(m.chest, _w);
    for (const k of [0.45, 0.75, 1]) test(_ax.copy(_w).lerp(_v, k), 0.15, 0);
    test(_ax.copy(HEAD_TOP).multiplyScalar(0.6).applyMatrix4(m.head.matrixWorld), 0.12, 0.05);
    for (const a of this.arms) test(pos(a.sh, _ax), 0.09, 0.08);
    return out;
  }
}
