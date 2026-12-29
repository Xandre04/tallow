// The player's own body: what you see when you look down, run, climb or hit something. The camera leads; the body is
// built under it every frame, in this order:
//   1. a base pose for the current move (run, air, vault, slide), always at full strength, never cross-faded
//   2. additive layers on top: lean from acceleration and turning, breathing, a blow travelling up from the hips
//   3. inertialization: when the move changes, the leftover difference dies away on its own
//   4. legs: two-bone IK to the feet, which are planted in the level (gait.js), or to a wall or ledge
//   5. arms: swung by springs so they arrive late, or two-bone IK to something real, palm flat on its surface
// Model: assets/models/player.glb (blender/player_body.py). Without the file the game plays the same, just unseen.
import * as THREE from 'three';
import { Inertia, twoBone, clamp, lerp, ease, pulse, kf, wrapAngle, worldQuat } from '../core/anim.js';
import { Spring } from '../enemy/gait.js';
import { wallNear } from './motion.js';

const HIP_Y = 0.95, HIP_X = 0.095, THIGH = 0.43, SHIN = 0.41, UPPER = 0.29, FORE = 0.26, ANKLE = 0.08;
const LEG_MAX = (THIGH + SHIN) * 0.992, UP = new THREE.Vector3(0, 1, 0);
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _p = new THREE.Vector3(), _t = new THREE.Vector3(), _f = new THREE.Vector3(), _n = new THREE.Vector3();
const _q = new THREE.Quaternion(), _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _qh = new THREE.Quaternion(), _e = new THREE.Euler(), _m = new THREE.Matrix4();
const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3();

/** Orientation of a hand: `fingers` = the way the straight fingers point, `palm` = the way the palm faces. */
export function handQuat(side, fingers, palm, out) {
  _y.copy(fingers).normalize().negate();
  _x.copy(palm).multiplyScalar(-side); _x.addScaledVector(_y, -_x.dot(_y)).normalize();
  _z.crossVectors(_x, _y);
  return out.setFromRotationMatrix(_m.makeBasis(_x, _y, _z));
}

export class PlayerBody {
  constructor(player) {
    this.p = player; this.ready = false; this.time = 0;
    this.yaw = 0; this.turning = false; this.seen = -1; this.crouchK = 0;
    this.leanF = new Spring(1.5, 0.55); this.leanS = new Spring(1.6, 0.6); this.armS = [new Spring(2.7, 0.5), new Spring(2.6, 0.5)]; this.foreS = [new Spring(3.2, 0.42), new Spring(3.0, 0.42)];
    this.lagX = new Spring(2.4, 0.55); this.lagY = new Spring(2.4, 0.55); this.lastYaw = 0; this.lastPitch = 0; this.lastV = new THREE.Vector3();
    this.hands = [1, -1].map((side) => ({ side, src: '', pos: new THREE.Vector3(), quat: new THREE.Quaternion(), pole: new THREE.Vector3(), curl: 0.4, thumb: 0.2, touch: null }));
    this.hipX = 0; this.hipZ = 0; this.wall = {}; this.bob = 0; this.sway = 0; this.short = 0;
  }

  async init() {
    const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
    let gltf; try { gltf = await new GLTFLoader().loadAsync('./assets/models/player.glb'); } catch (e) { console.info('[tallow] player body not loaded:', e?.message || e); return; }
    const root = this.root = gltf.scene, B = this.b = {}; root.name = 'PlayerBody';
    this.material = clothMaterial();
    root.traverse((o) => {
      if (o.isBone) B[o.name] = o;
      if (o.isSkinnedMesh) { o.frustumCulled = false; o.castShadow = false; o.receiveShadow = false; o.material = this.material; if (o.name === 'PlayerHead') this.head = o; else this.mesh = o; }
    });
    this.head.visible = false;                                   // your own head: only for cameras outside the body
    const arm = (n) => ({ up: B['upper_' + n], fo: B['fore_' + n], ha: B['hand_' + n], fa: B['fingA_' + n], fb: B['fingB_' + n], th: B['thumb_' + n] });
    this.arms = [arm('L'), arm('R')];
    this.legs = ['L', 'R'].map((n) => ({ th: B['thigh_' + n], sh: B['shin_' + n], ft: B['foot_' + n], toe: B['toe_' + n] }));
    this.pelvis = B.hips.position; this.rest = { hips: B.hips.position.clone() };
    this.torsoI = new Inertia([B.hips.quaternion, B.spine.quaternion, B.chest.quaternion], [this.pelvis], 0.075);
    this.armI = this.arms.map((a) => new Inertia([a.up.quaternion, a.fo.quaternion, a.ha.quaternion], [], 0.06));
    this.footPos = [new THREE.Vector3(), new THREE.Vector3()]; this.footOff = [new THREE.Vector3(), new THREE.Vector3()]; this.footLast = [new THREE.Vector3(), new THREE.Vector3()];
    this.torch = makeTorch(); this.arms[1].ha.add(this.torch);
    this.p.game.scene.add(root);
    this.ready = true; root.visible = false;
  }

  /** The hips: they face the way you run, up to a point, and catch up with your eyes when you stand and turn. */
  updateYaw(dt) {
    const p = this.p, cam = p.yaw + Math.PI, v = p.velocity, m = p.motion, d = wrapAngle(cam - this.yaw);
    if (m.mode === 'vault') { this.yaw += wrapAngle(Math.atan2(m.vault.dir.x, m.vault.dir.z) - this.yaw) * kf(16, dt); return; }
    if (p.speed > 0.4 && m.stick <= 0) {
      let a = wrapAngle(Math.atan2(v.x, v.z) - cam); if (Math.abs(a) > 1.85) a = wrapAngle(a + Math.PI);
      this.yaw += wrapAngle(cam + clamp(a, -1.3, 1.3) * 0.55 - this.yaw) * kf(11, dt); this.turning = false;
    } else {
      if (Math.abs(d) > 0.85) this.turning = true; else if (Math.abs(d) < 0.12) this.turning = false;
      if (this.turning) this.yaw += d * kf(7, dt);
    }
    const o = wrapAngle(cam - this.yaw); if (Math.abs(o) > 1.25) this.yaw = cam - Math.sign(o) * 1.25;   // a neck only turns so far
  }

  reset() { this.yaw = this.p.yaw + Math.PI; if (!this.ready) return; this.torsoI.reset(); for (const i of this.armI) i.reset(); for (const o of this.footOff) o.set(0, 0, 0); for (const h of this.hands) { h.src = ''; h.touch = null; } this.p.gait.reset(); }

  /** Rhythm of the body for the camera, before the camera is placed (metres). */
  rhythm(dt) {
    const g = this.p.gait, m = this.p.motion, on = m.mode === 'ground' ? clamp(g.speed / 2, 0, 1) : 0;
    this.onK = lerp(this.onK ?? 0, on, kf(9, dt));
    this.bob = g.bounce() * lerp(0.016, 0.034, g.run) * this.onK; this.sway = g.sway() * lerp(0.019, 0.012, g.run) * this.onK;
  }

  /** After the camera has been placed. */
  update(dt) {
    if (!this.ready) return;
    const p = this.p, m = p.motion, g = p.gait, B = this.b, cam = p.game.camera, v = p.velocity;
    const show = !p.isHidden && p.game.state !== 'dead' && p.game.state !== 'won' && p.game.state !== 'escaping';
    this.root.visible = show; if (!show) { this.hiddenNow = true; return; }
    if (this.hiddenNow) { this.hiddenNow = false; this.reset(); }
    this.time += dt; const t = this.time;
    cam.updateMatrixWorld();
    if (m.changed !== this.seen) {                               // a new move owns the pose from this frame on
      const first = this.seen < 0; this.seen = m.changed;
      if (!first) { this.torsoI.transition(m.mode === 'vault' || m.mode === 'slide' ? 0.065 : 0.085); this.footJump = true; }
    }

    // ---- 1. base pose
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw), twist = wrapAngle(p.yaw + Math.PI - this.yaw), fwdV = v.x * s + v.z * c, run = g.run, dir = fwdV < -0.3 ? -1 : 1;
    const cr = (1.65 - p.eyeHeight) / 0.65, K = this.onK, sw = g.swing() * K * dir, sy = g.sway() * K, down = Math.max(0, -p.pitch), rec = ease(m.recover);
    const sp = clamp(p.speed / 5, 0, 1), breath = Math.sin(p.camFx.phase || 0);
    let P = 0.05 * sp + 0.17 * run + 0.72 * cr + 0.1 * down - 0.05 * Math.max(0, p.pitch), roll = 0, hy = 0, hx = 0, back = 0.115 + 0.05 * down + 0.03 * run;
    // shoulders turn against the hips, and the hips drop on the side that swings
    let hipYaw = -lerp(0.10, 0.20, run) * sw, chYaw = lerp(0.24, 0.50, run) * sw, hipRoll = -lerp(0.045, 0.03, run) * sy, chRoll = -hipRoll * 1.5, split = 0.3;
    hx += 0.022 * sy;
    const k = m.vaultU ?? 0;
    if (m.mode === 'air') { const up = clamp(m.vy / 3.7, -1, 1); P += 0.10 - 0.10 * up; hy -= 0.03; hipYaw -= 0.12; chYaw += 0.16; }
    else if (m.mode === 'vault') { const h = Math.sin(Math.PI * k); P += 1.0 * h; hipRoll = 0.50 * h; chRoll = 0.06 * h; hipYaw = 0.30 * h; chYaw = -0.32 * h; split = 0.45; hy -= 0.02 * h; }
    else if (m.mode === 'slide') { P = -0.42; back = -0.02; hipRoll = 0.16; chRoll = -0.12; hipYaw = 0.35; chYaw = -0.25; split = 0.35; }
    if (m.stick > 0) { hipRoll += 0.1; P += 0.15; }
    P += 0.38 * rec * m.fallV;                                    // folding over the landing
    if (m.loadT >= 0) P += 0.22;

    // ---- 2. additive layers
    if (dt > 0) {
      const ax = (v.x - this.lastV.x) / dt, az = (v.z - this.lastV.z) / dt; this.lastV.copy(v);
      const af = m.grounded ? clamp(ax * s + az * c, -16, 16) : 0, as = m.grounded ? clamp(ax * c - az * s, -16, 16) : 0, yr = clamp(wrapAngle(p.yaw - this.lastYaw) / dt, -7, 7), pr = clamp((p.pitch - this.lastPitch) / dt, -7, 7);
      this.lastYaw = p.yaw; this.lastPitch = p.pitch;
      this.leanF.update(af * 0.016, dt); this.leanS.update(clamp(as * 0.012 + yr * p.speed * 0.010, -0.3, 0.3), dt);
      this.lagX.update(yr * 0.012, dt); this.lagY.update(pr * 0.010, dt);
    }
    P += this.leanF.x; roll += this.leanS.x;                      // into the start, back from the stop, into the corner
    const A = p.melee?.pose;                                      // a blow: hips, then ribs, then shoulder, each a beat after the last
    if (A?.on) { hipYaw += A.hips; chYaw += A.chest; P += A.pitch; hy -= 0.05 * A.sink; }

    B.hips.quaternion.setFromEuler(_e.set(P * split, hipYaw + twist * 0.12, hipRoll - roll * 0.6, 'YXZ'));
    B.spine.quaternion.setFromEuler(_e.set(P * 0.36, (chYaw + twist * 0.88) * 0.42, chRoll * 0.5 - roll * 0.3, 'YXZ'));
    B.chest.quaternion.setFromEuler(_e.set(P * (0.64 - split) + 0.012 * breath, (chYaw + twist * 0.88) * 0.58, chRoll * 0.5 - roll * 0.3, 'YXZ'));
    // the neck hangs under the camera, so the hips go where the lean puts them: behind it, and low in a crouch
    const camDrop = cam.position.y - (p.eyeHeight + m.height);
    _v.set(0, 0.29, 0).applyQuaternion(B.chest.quaternion).add(_w.set(0, 0.18, 0)).applyQuaternion(B.spine.quaternion).add(_w.set(0, 0.11, 0)).applyQuaternion(B.hips.quaternion);
    const ox = cam.position.x - p.position.x, oz = cam.position.z - p.position.z, cs = -Math.sin(p.yaw), cc = -Math.cos(p.yaw);
    const nx = ox - cs * back, nz = oz - cc * back;               // neck, from the player's position, world axes
    this.pelvis.set(nx * c - nz * s - _v.x + hx * 0.4, p.eyeHeight + m.height + camDrop - 0.125 - _v.y + hy, nx * s + nz * c - _v.z);
    if (dt > 0) this.torsoI.apply(dt);
    // the hips trail the eyes when the back leans: the feet are placed under the hips
    const hk = kf(10, dt), hz = clamp(this.pelvis.z, -0.45, 0.1) * 0.85; this.hipX += (hz * s - this.hipX) * hk; this.hipZ += (hz * c - this.hipZ) * hk;

    this.root.position.set(p.position.x, 0, p.position.z); this.root.rotation.y = this.yaw;
    this.feet(dt, s, c, run);
    this.root.updateMatrixWorld(true);
    this.poseLegs();
    this.poseArms(dt, sw, run, K, cr);
  }

  // ------------------------------------------------------------------ legs
  /** Where each ankle goes this frame, in the world: { pos, yaw, pitch }. */
  feet(dt, s, c, run) {
    const p = this.p, m = p.motion, g = p.gait, h = m.height, T = this.feetT ||= [{ pos: new THREE.Vector3(), yaw: 0, pitch: 0, ground: true }, { pos: new THREE.Vector3(), yaw: 0, pitch: 0, ground: true }];
    const loc = (f, x, y, z, pitch, yaw = 0) => { f.pos.set(p.position.x + x * c + z * s, y, p.position.z - x * s + z * c); f.pitch = pitch; f.yaw = this.yaw + yaw; f.ground = false; };
    for (let i = 0; i < 2; i++) {
      const f = T[i], a = g.feet[i], side = a.side;
      if (m.mode === 'air' && !(m.stick > 0 || (m.lastKick && m.kickAge < 0.16))) {
        // rising: one knee drives up, the other leg trails; hanging: they gather; falling: both reach for the floor
        const up = ease(m.vy, -1.5, 3), fall = ease(-m.vy, 0.6, 3), lead = i === (m.kicks % 2) ? 1 : 0, spd = clamp(p.speed / 5, 0, 1);
        const y = h + lerp(lead ? 0.30 : 0.13, 0.03, fall), z = lerp(lead ? 0.16 + 0.12 * spd : -0.22 - 0.16 * spd * up, 0.10 + 0.08 * spd * (lead ? 1 : 0), fall);
        loc(f, side * 0.10, Math.max(0.0, y) + ANKLE, z, lerp(lead ? 0.25 : 0.75, -0.10, fall), side * 0.06);
      } else if (m.mode === 'air') {
        const n = m.lastKick, r = n.nx * c - n.nz * s, near = (r > 0) === (side < 0);
        if (near) { f.pos.set(n.x + n.nx * 0.10, n.y, n.z + n.nz * 0.10); f.pitch = -0.5; f.yaw = Math.atan2(-n.nx * 0.75 + s * 0.5, -n.nz * 0.75 + c * 0.5); f.ground = false; }   // sole on the wall
        else loc(f, side * 0.12, h + 0.34, 0.10, 0.4);
      } else if (m.mode === 'vault') {
        // tucked and thrown over to the right of the planted hand, then reaching for the floor, one after the other
        const k = clamp((m.vaultU ?? 0) - (side > 0 ? 0.05 : 0), 0, 1), h2 = Math.sin(Math.PI * k), off = 1 - ease(k, 0, 0.22), on = ease(k, 0.68, 1);
        loc(f, side * 0.10 - 0.36 * h2, lerp(ANKLE, 1.10 + (side > 0 ? 0.05 : -0.02), pulse(k, 0.02, 0.45, 1.02)), lerp(lerp(-0.42, 0.20, ease(k, 0.1, 0.55)), side < 0 ? 0.32 : 0.02, on) * (1 - off * 0.4), lerp(0.7, -0.1, on), -0.2 * h2);
      } else if (m.mode === 'slide') {
        if (side < 0) loc(f, -0.13, ANKLE + 0.03, 0.74, -0.42, -0.1); else loc(f, 0.10, ANKLE + 0.03, 0.10, 0.35, 0.75);   // one leg out in front, the other folded under
      } else {
        f.ground = true; f.yaw = a.yaw; f.pitch = a.pitch;
        // the sole rolls over the ball of the foot, or over the heel
        const sp = Math.sin(a.pitch), cp = Math.cos(a.pitch), y = a.pitch >= 0 ? 0.055 * cp + 0.115 * sp + 0.025 : 0.08 * cp - 0.07 * sp, z = a.pitch >= 0 ? 0.115 + 0.055 * sp - 0.115 * cp : -0.07 + 0.08 * sp + 0.07 * cp;
        f.pos.set(a.x + z * Math.sin(a.yaw), a.y + y, a.z + z * Math.cos(a.yaw));
      }
      // inertialize the feet between planted and airborne moves
      const off = this.footOff[i], last = this.footLast[i];
      if (this.footJump && last.lengthSq()) { off.copy(last).add(_v.set(p.velocity.x * dt, 0, p.velocity.z * dt)).sub(f.pos); if (off.lengthSq() > 2) off.set(0, 0, 0); }
      off.multiplyScalar(Math.exp(-dt * (f.ground ? 26 : 17))); if (off.lengthSq() < 1e-6) off.set(0, 0, 0);
      f.pos.add(off); last.copy(f.pos);
    }
    this.footJump = false;
    // never higher over a planted foot than the leg is long
    let y = this.pelvis.y;
    for (let i = 0; i < 2; i++) { const f = T[i], u = g.feet[i].u, slack = u < 0 ? 0 : u > 0.5 ? (1 - u) * 0.30 : 9; if (!f.ground || slack > 1) continue;   // one that is about to land counts already
      const px = p.position.x + this.pelvis.x * c + this.pelvis.z * s, pz = p.position.z - this.pelvis.x * s + this.pelvis.z * c, d = Math.hypot(f.pos.x - px, f.pos.z - pz) - HIP_X * 0.8;
      if (d < LEG_MAX * 0.98) y = Math.min(y, f.pos.y + slack + 0.01 + Math.sqrt(LEG_MAX * LEG_MAX - Math.max(0, d) ** 2));
    }
    this.sink = lerp(this.sink ?? 0, this.pelvis.y - y, kf(38, dt)); this.pelvis.y -= this.sink;
  }

  poseLegs() {
    const B = this.b; this.short = 0;
    worldQuat(B.hips, _qh); const inv = _q.copy(_qh).invert();
    this.legs.forEach((L, i) => {
      const f = this.feetT[i], hip = _p.setFromMatrixPosition(L.th.matrixWorld);
      _f.set(Math.sin(f.yaw), 0, Math.cos(f.yaw)); _v.set(Math.sin(this.yaw), 0.1, Math.cos(this.yaw)).add(_f);   // the knee goes between hips and toes
      const miss = twoBone(hip, f.pos, THIGH, SHIN, _v, 1, _q1, _q2); if (f.ground) this.short = Math.max(this.short, miss);
      L.th.quaternion.copy(inv).multiply(_q1);
      L.sh.quaternion.copy(_q1.invert()).multiply(_q2);
      const flex = f.ground ? Math.max(0, f.pitch) : 0;
      _q1.setFromEuler(_e.set(f.pitch, f.yaw, 0, 'YXZ'));
      L.ft.quaternion.copy(_q2.invert()).multiply(_q1);
      L.toe.quaternion.setFromEuler(_e.set(-flex * 0.92, 0, 0));
    });
  }

  // ------------------------------------------------------------------ arms
  poseArms(dt, sw, run, K, cr) {
    const p = this.p, m = p.motion, t = this.time;
    for (let i = 0; i < 2; i++) {
      const a = this.arms[i], h = this.hands[i], s = h.side;
      // swung by the shoulders, late: the forearm follows the upper arm, the hand follows the forearm
      const amp = lerp(0.36, 0.74, run), swing = this.armS[i].update(s * sw * amp, dt), late = this.foreS[i].update(swing, dt), drag = late - swing;
      let ux = swing - 0.05 - 0.24 * run, uz = 0.10 + 0.05 * run, uy = 0, el = lerp(0.24, 1.55, run) + (-swing) * lerp(0.35, 0.45, run) + drag * 0.7, wr = drag * 0.8 - 0.05, wz = 0, curl = lerp(0.55, 1.15, run), thumb = 0.35;
      ux -= 0.35 * cr; el += 0.5 * cr;
      if (m.mode === 'air') { const up = clamp(m.vy / 3.7, -1, 1), hang = 1 - Math.abs(up); const fall = ease(-m.vy, 0.6, 3), front = (i === 1) === (m.kicks % 2 === 0); ux = lerp(front ? -0.95 - 0.25 * up : 0.55 + 0.2 * up, -0.45, fall); uz = 0.30 + 0.45 * hang + 0.25 * fall; el = lerp(front ? 1.35 : 1.0, 0.75, fall); curl = 0.35; }
      else if (m.mode === 'vault') { const h2 = Math.sin(Math.PI * (m.vaultU ?? 0)); ux = -0.6 - 0.2 * h2; uz = 0.5 + 0.5 * h2; el = 1.0; }
      else if (m.mode === 'slide') { ux = -0.75; uz = 0.35; el = 1.25; }
      ux -= 0.45 * ease(m.recover) * m.fallV * (m.landT < 0.5 ? 1 : 0); uz += 0.25 * ease(m.recover) * m.fallV;
      if (m.loadT >= 0) { ux += 0.55; el = 0.6; }                                // thrown back before the jump
      a.up.quaternion.setFromEuler(_e.set(ux, uy + s * 0.12 * run, s * (uz + 0.02 * Math.sin(t * 1.3 + i))));
      a.fo.quaternion.setFromEuler(_e.set(-Math.max(0.05, el), -s * lerp(0.05, 0.42, run), 0));
      a.ha.quaternion.setFromEuler(_e.set(wr, 0, s * wz));

      const src = this.aim(h, i, dt, run, K);
      if (src !== h.src) { this.armI[i].transition(src.startsWith('hit') || h.src.startsWith('hit') ? 0.035 : src === 'plant' ? 0.04 : 0.085); h.src = src; }
      if (src) {
        worldQuat(this.b.chest, _qh); const sh = _p.setFromMatrixPosition(a.up.matrixWorld);
        twoBone(sh, h.pos, UPPER, FORE, h.pole, -1, _q1, _q2);
        // the forearm carries half of the turn of the hand, as two real bones do
        _v.set(0, 0, 1).applyQuaternion(h.quat); _w.set(0, 0, 1).applyQuaternion(_q2); _n.set(0, 1, 0).applyQuaternion(_q2);
        _v.addScaledVector(_n, -_v.dot(_n)); const tw = _v.lengthSq() < 1e-6 ? 0 : Math.atan2(_x.crossVectors(_w, _v.normalize()).dot(_n), _w.dot(_v));
        _q2.premultiply(_q.setFromAxisAngle(_n, clamp(tw, -1.7, 1.7) * 0.6));
        a.up.quaternion.copy(_qh.invert()).multiply(_q1);
        a.fo.quaternion.copy(_q1.invert()).multiply(_q2);
        a.ha.quaternion.copy(_q2.invert()).multiply(h.quat);
        curl = h.wantCurl; thumb = h.wantThumb;
      }
      if (dt > 0) this.armI[i].apply(dt);
      if (i === 1 && this.torch.visible) { curl = 1.18; thumb = 0.75; }
      const kc = kf(src.startsWith('hit') ? 40 : 18, dt); h.curl += (curl - h.curl) * kc; h.thumb += (thumb - h.thumb) * kc;
      a.fa.quaternion.setFromEuler(_e.set(0, 0, -s * h.curl * 0.92)); a.fb.quaternion.setFromEuler(_e.set(0, 0, -s * h.curl * 1.12));
      a.th.quaternion.setFromEuler(_e.set(0.25 * h.thumb, 0, -s * h.thumb * 0.75));
    }
    const it = p.game.items; this.torch.visible = !(it?.lantern?.on);
    this.torch.userData.lens.color.setRGB(1, 0.94, 0.8).multiplyScalar(p.flashlightOn ? 0.75 : 0.05);
  }

  /** What hand i has to do with the world right now. Fills h.pos / h.quat / h.pole and returns a name for it ('' = just swing). */
  aim(h, i, dt, run, K) {
    const p = this.p, m = p.motion, cam = p.game.camera, s = h.side, it = p.game.items, right = _t.set(1, 0, 0).applyQuaternion(cam.quaternion), g = p.gait;
    const flat = (d) => d.set(-Math.sin(p.yaw), 0, -Math.cos(p.yaw));
    h.pole.set(Math.cos(this.yaw) * s * 0.55, -1, -Math.sin(this.yaw) * s * 0.55); h.wantCurl = 0.4; h.wantThumb = 0.3;
    // ---- a blow
    if (p.melee?.aim(h, i)) return 'hit' + p.melee.kind;
    // ---- vault: the palm goes down on the top and stays on that very spot while the body passes over it
    if (m.mode === 'vault' && s > 0) {
      const V = m.vault, k = m.vaultU; if (k > 0.70) return '';
      _n.copy(UP); _f.set(V.dir.x - V.right.x * 0.55, 0, V.dir.z - V.right.z * 0.55).normalize();
      handQuat(s, _f, _v.copy(_n).negate(), h.quat); this.palmAt(h, _v.set(V.plant.x, V.plant.y, V.plant.z), _n);
      h.pole.set(-V.right.x * 0.7 - V.dir.x * 0.6, 0.15, -V.right.z * 0.7 - V.dir.z * 0.6); h.wantCurl = 0.10; h.wantThumb = -0.3; return 'plant';
    }
    // ---- slide: the free hand drags on the floor
    if (m.mode === 'slide' && s > 0) {
      const d = m.slideDir; _n.copy(UP); _f.set(d.x - 0.3 * d.z, 0, d.z + 0.3 * d.x).normalize(); handQuat(s, _f, _v.set(0, -1, 0), h.quat);
      this.palmAt(h, _v.set(p.position.x - Math.cos(p.yaw) * 0.44 - d.x * 0.12, 0, p.position.z + Math.sin(p.yaw) * 0.44 - d.z * 0.12), _n); h.wantCurl = 0.12; h.wantThumb = -0.2;
      h.pole.set(-Math.cos(p.yaw), 0.3, Math.sin(p.yaw)); return 'floor';
    }
    // ---- the lantern, or the torch held up in the light hand
    if (s < 0 && it?.lantern?.on) {
      it.lanternMesh.updateWorldMatrix(true, false); _v.set(0, 0.335, 0).applyMatrix4(it.lanternMesh.matrixWorld);     // the wire handle
      _f.set(0, -0.35, -0.65).addScaledVector(_w.set(-1, 0, 0), 0.75).applyQuaternion(cam.quaternion); handQuat(s, _f, _w.set(-0.6, -0.55, 0.45).applyQuaternion(cam.quaternion), h.quat);
      h.pos.copy(_v).sub(_w.set(0.022, -0.105, 0).applyQuaternion(h.quat)); h.wantCurl = 1.3; h.wantThumb = 0.8; return 'lantern';
    }
    if (s < 0 && p.flashlightOn && (m.mode === 'ground' || m.mode === 'air')) {
      const pump = m.mode === 'ground' ? -g.swing() * K * run : 0, b = Math.sin(g.cycle * Math.PI * 4) * 0.008 * K + 0.035 * pump - 0.02 * run, x = 0.225 + this.lagX.x * 0.6 + 0.010 * g.sway() * K, y = -0.265 - this.lagY.x * 0.6 + b + 0.004 * Math.sin(this.time * 1.7) - 0.05 * ease(m.recover) - (m.mode === 'air' ? 0.03 : 0);
      h.pos.set(x, y, -0.37 - 0.01 * Math.sin(this.time * 1.1)).applyMatrix4(cam.matrixWorld).addScaledVector(_f.set(-Math.sin(p.yaw), 0, -Math.cos(p.yaw)), 0.07 * pump);
      _f.set(-0.30, 0.10 + this.lagY.x + 0.12 * pump, -0.95).applyQuaternion(cam.quaternion); handQuat(s, _f, _w.set(-0.93, -0.30, 0.2).applyQuaternion(cam.quaternion), h.quat);
      h.wantCurl = 1.3; h.wantThumb = 0.75; return 'light';
    }
    // ---- a wall within arm's reach: the hand finds it, palm along the surface, and lets go when it is left behind
    const free = s > 0 || (!p.flashlightOn && !it?.lantern?.on);
    if (free && (m.mode === 'ground' || m.stick > 0 || (m.lastKick && m.kickAge < 0.12))) return this.touchWall(h, dt, run);
    h.touch = null; return '';
  }

  touchWall(h, dt, run) {
    const p = this.p, s = h.side, rx = Math.cos(p.yaw), rz = -Math.sin(p.yaw), fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw), v = p.velocity;
    const w = wallNear(p.game.grid, p.position.x, p.position.z, h.touch ? 0.74 : 0.62, this.wall), T = h.touch;
    if (w) { const side = -(w.nx * rx + w.nz * rz) * -s, ahead = -(w.nx * fx + w.nz * fz); if (side < (ahead > 0.6 && s > 0 ? -0.35 : 0.25) || ahead < -0.45) { h.touch = null; return ''; } }
    else { h.touch = null; return ''; }
    // the spot: beside the shoulder and a little ahead; it is held for a moment, then the hand walks on along the wall
    const tx = -w.nz, tz = w.nx, d = fx * tx + fz * tz, sx = p.position.x - w.nx * w.d, sz = p.position.z - w.nz * w.d, reach = 0.36 * Math.sign(d || 1) * Math.min(1, Math.abs(d) * 1.4);
    const side = Math.abs(d) < 0.5 ? s * 0.16 : 0, y = p.eyeHeight - 0.27 + p.motion.height;
    const px = sx + tx * reach - rx * side, pz = sz + tz * reach - rz * side;
    if (!T || T.nx !== w.nx || T.nz !== w.nz) h.touch = { x: px, z: pz, y, nx: w.nx, nz: w.nz, u: 1, lift: 0 };
    const H = h.touch, off = Math.hypot(H.x - px, H.z - pz);
    if (H.u >= 1 && off > 0.27) { H.u = 0; H.x0 = H.x; H.z0 = H.z; H.y0 = H.y; }
    if (H.u < 1) { H.u = Math.min(1, H.u + dt * (3.2 + p.speed * 1.7)); const k = ease(H.u), ahead = 0.2 * Math.min(1, p.speed / 2.6); H.x = lerp(H.x0, px + tx * ahead * Math.sign(v.x * tx + v.z * tz), k); H.z = lerp(H.z0, pz + tz * ahead * Math.sign(v.x * tx + v.z * tz), k); H.y = lerp(H.y0, y, k); }
    H.lift = 0.05 * Math.sin(Math.PI * Math.min(1, H.u));
    _n.set(w.nx, 0, w.nz); _f.set(tx * Math.sign(d || 1) * 0.45, 0.9, tz * Math.sign(d || 1) * 0.45);
    handQuat(s, _f, _v.copy(_n).negate(), h.quat); this.palmAt(h, _v.set(H.x + w.nx * H.lift, H.y, H.z + w.nz * H.lift), _n);
    h.pole.set(-rx * s * -0.4 - fx * 0.3, -1, -rz * s * -0.4 - fz * 0.3); h.wantCurl = 0.10 + H.lift * 5; h.wantThumb = -0.35; return 'wall';
  }

  /** Put the middle of the palm on a surface point with normal n: the wrist ends up behind and above it. h.quat must be set. */
  palmAt(h, point, n) {
    h.contact = (h.contact || new THREE.Vector3()).copy(point);
    h.pos.copy(point).addScaledVector(n, 0.021).add(_w.set(0, 0.075, 0).applyQuaternion(h.quat));
  }
}

const EASED = `#include <lights_fragment_end>
        { vec3 bodyL = reflectedLight.directDiffuse / max(diffuseColor.rgb, vec3(1e-3)); float bl = max(bodyL.r, max(bodyL.g, bodyL.b)); reflectedLight.directDiffuse /= 1.0 + bl * 0.55; reflectedLight.directSpecular /= 1.0 + bl * 1.6; }`;

/** Cloth and leather: vertex colours, a fine weave in the bind pose, and light that eases off at arm's length (the
 *  flashlight sits right behind these hands and would burn them out to white). */
function clothMaterial() {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0 });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vBind;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvBind = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vBind;
        float bodyHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
        float bodyNoise(vec3 x) { vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(bodyHash(i), bodyHash(i + vec3(1,0,0)), f.x), mix(bodyHash(i + vec3(0,1,0)), bodyHash(i + vec3(1,1,0)), f.x), f.y),
                     mix(mix(bodyHash(i + vec3(0,0,1)), bodyHash(i + vec3(1,0,1)), f.x), mix(bodyHash(i + vec3(0,1,1)), bodyHash(i + vec3(1,1,1)), f.x), f.y), f.z); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float bodyLeather = smoothstep(1.25, 1.7, diffuseColor.r / max(diffuseColor.b, 1e-3) * step(diffuseColor.g, diffuseColor.r));
        float bodyFine = mix(0.5 + 0.25 * sin(vBind.y * 2600.0) * sin((vBind.x + vBind.z) * 2600.0), bodyNoise(vBind * 900.0), bodyLeather);
        float bodyFar = 1.0 - smoothstep(0.4, 1.2, vViewPosition.z);
        diffuseColor.rgb *= 1.0 + bodyFar * (bodyFine - 0.5) * 0.45 + (bodyNoise(vBind * 210.0) - 0.5) * 0.35;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        { float bh = bodyNoise(vBind * 420.0) * 0.0011 + bodyFine * 0.00025 * bodyFar; vec3 dpx = dFdx(-vViewPosition), dpy = dFdy(-vViewPosition); vec3 r1 = cross(dpy, normal), r2 = cross(normal, dpx); float det = dot(dpx, r1);
          normal = normalize(abs(det) * normal - sign(det) * (dFdx(bh) * r1 + dFdy(bh) * r2)); }`)
      .replace('#include <lights_fragment_end>', EASED);
  };
  m.customProgramCacheKey = () => 'player-cloth';
  return m;
}

/** The flashlight as a thing in the hand: a ribbed steel tube lying across the palm, lens towards the thumb. */
function makeTorch() {
  const g = new THREE.Group(), steel = new THREE.MeshStandardMaterial({ color: 0x2b2d2f, roughness: 0.55, metalness: 0.35 }), lens = new THREE.MeshBasicMaterial({ color: 0xffffff });
  steel.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('#include <lights_fragment_end>', EASED); }; steel.customProgramCacheKey = () => 'player-steel';
  const body = [[0.0001, -0.085], [0.015, -0.085], [0.0165, -0.080], [0.0165, -0.072]];
  for (let i = 0; i < 9; i++) { const y = -0.066 + i * 0.013; body.push([0.0158, y], [0.0150, y + 0.004], [0.0150, y + 0.008], [0.0158, y + 0.0115]); }
  body.push([0.0160, 0.056], [0.0230, 0.078], [0.0250, 0.084], [0.0250, 0.112], [0.0232, 0.116], [0.0215, 0.112]);
  const tube = new THREE.Mesh(new THREE.LatheGeometry(body.map(([x, y]) => new THREE.Vector2(x, y)), 18), steel), glass = new THREE.Mesh(new THREE.CircleGeometry(0.0218, 18).rotateX(-Math.PI / 2), lens); glass.position.y = 0.110;
  const knob = new THREE.Mesh(new THREE.CapsuleGeometry(0.004, 0.012, 2, 6), new THREE.MeshStandardMaterial({ color: 0x5a1712, roughness: 0.6 })); knob.position.set(0, 0.040, 0.0165);
  g.add(tube, glass, knob); g.userData.lens = lens;
  g.position.set(0.033, -0.084, 0.012); g.rotation.set(Math.PI / 2 + 0.62, 0, 0);
  for (const o of g.children) o.frustumCulled = false;
  return g;
}
