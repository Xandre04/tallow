// Doors: hinged double doors placed automatically in one-cell doorways of the map.
//
// Doorway = a walkable cell with walls ('#') on both sides along one axis and walkable cells on both sides along
// the other (the axis you walk through it along is its `passage`). Computed from game.grid, so it follows the map.
// Placement rule (see DECISIONS.md "Doors"):
//  - never in a doorway that opens onto the freight-lift landing (the room holding 'E'), so the exit and the
//    power-surge run to the lift stay clear; never in a doorway cell that holds anything but '.' or 'w'
//    (a lamp, item, note, locker...); only the first cell of a run of doorway cells;
//  - of the rest, a stable per-cell hash leaves ~1 in 4 as an open archway;
//  - wood or metal (always metal next to a metal-plate floor), ~2 in 3 start closed, the rest stand open.
// A closed door is a thin panel across the middle of its cell: it blocks movement and line of sight and muffles
// noises (grid.setDoorClosed / doorCuts / doorMuffle). The monster paths through closed doors at a cost, opens them
// when it reaches one (or bashes it to pieces when chasing). Player: E opens/closes; tap = quick, loud shove or slam,
// hold E = slow and quiet (the door only moves while E is held).
import * as THREE from 'three';
import { SFX } from '../audio/sfx.js';
import { hash3, mergeInto, mat } from './util.js';
import { G } from './props.js';
import { getSaves } from '../core/saves.js';

const OPEN = 1.5;            // fully open leaf angle (rad), leaf lies along the doorway wall
const CLOSED = 0.2;          // below this angle (and not broken) the door counts as closed for the grid
const HINGE = 1.38;          // hinge offset from the doorway centre (jambs take the rest of the 3 m)
const LEAF_W = 1.36, LEAF_H = 2.56;
const HOLD = 0.22;           // E held longer than this = slow, quiet use
const RATE = { quickOpen: 7, slam: 6.5, slow: 0.75, enemy: 1.7 };
const NOISE = { shove: 11, slam: 15, quiet: 2.5, bash: 24, break: 28 };
const SPLINTERS = 96;

const R = Math.random, rr = (a, b) => a + (b - a) * R();
const _m = new THREE.Matrix4(), _r = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _c = new THREE.Color();

/** One-cell doorways of the grid: [{x, z, passage: 'x'|'z'}]. */
export function findDoorways(grid) {
  const wall = (x, z) => grid.get(x, z) === '#';
  const walk = (x, z) => !'#LC'.includes(grid.get(x, z));
  const out = [];
  for (let z = 0; z < grid.height; z++) for (let x = 0; x < grid.width; x++) {
    if (!walk(x, z)) continue;
    if (wall(x - 1, z) && wall(x + 1, z) && walk(x, z - 1) && walk(x, z + 1)) out.push({ x, z, passage: 'z' });
    else if (wall(x, z - 1) && wall(x, z + 1) && walk(x - 1, z) && walk(x + 1, z)) out.push({ x, z, passage: 'x' });
  }
  return out;
}

/** Doorways that get a door (see the rule at the top). Returns [{x, z, passage, metal, closed, side}]. */
export function planDoors(grid, zoneAt = () => 'tile') {
  const ways = findDoorways(grid);
  const isWay = new Set(ways.map(w => grid.index(w.x, w.z)));
  // region of the lift landing: flood from 'E' without crossing doorways
  const lift = new Set();
  const walk = (x, z) => grid.inBounds(x, z) && !'#LC'.includes(grid.get(x, z));
  const q = grid.findAll('E').slice();
  for (const c of q) lift.add(grid.index(c.x, c.z));
  while (q.length) {
    const c = q.pop();
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = c.x + dx, nz = c.z + dz, k = grid.index(nx, nz);
      if (!walk(nx, nz) || lift.has(k) || isWay.has(k)) continue;
      lift.add(k); q.push({ x: nx, z: nz });
    }
  }
  const plan = [];
  for (const w of ways) {
    const [dx, dz] = w.passage === 'z' ? [0, 1] : [1, 0];
    const a = { x: w.x - dx, z: w.z - dz }, b = { x: w.x + dx, z: w.z + dz };
    if (lift.has(grid.index(a.x, a.z)) || lift.has(grid.index(b.x, b.z))) continue;      // lift landing: archway
    if (!'.w'.includes(grid.get(w.x, w.z))) continue;                                     // something lives here
    if (isWay.has(grid.index(a.x, a.z))) continue;                                        // only first cell of a run
    if (hash3(w.x, w.z, 41) >= 0.75) continue;                                            // archway
    const metal = zoneAt(a.x, a.z) === 'metal' || zoneAt(b.x, b.z) === 'metal' || hash3(w.x, w.z, 42) < 0.3;
    plan.push({ ...w, metal, closed: hash3(w.x, w.z, 43) < 0.66, side: hash3(w.x, w.z, 44) < 0.5 ? -1 : 1 });
  }
  return plan;
}

// ---------------------------------------------------------------- sounds (registered into the shared SFX table)
function burst(s, out, t, type, freq, Q, peak, attack, decay, kind = 'white') {
  const g = s.envGain(out, t, attack, peak, decay); const f = s.filter(type, freq, Q, g); s.noise(f, t, attack + decay + 0.02, kind);
}
function thump(s, out, t, f0, f1, peak, decay) {
  const g = s.envGain(out, t, 0.004, peak, decay); const o = s.osc('sine', f0, g, t, t + decay + 0.05);
  o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + decay * 0.8);
}
function partials(s, out, t, list, level) { for (const [f, a, d] of list) s.osc('sine', f, s.envGain(out, t, 0.002, a * level, d), t, t + d + 0.05); }
/** Hinge creak: stick-slip pulse train through narrow resonances. Slow pulses = long groaning creak. */
function creak(s, out, t, dur, level, f0, p0 = 14, p1 = 40) {
  const env = s.ctx.createGain(); env.gain.value = 0; env.connect(out);
  env.gain.setValueAtTime(0, t); env.gain.linearRampToValueAtTime(level, t + dur * 0.25);
  env.gain.linearRampToValueAtTime(level * rr(0.5, 0.9), t + dur * 0.7); env.gain.linearRampToValueAtTime(0, t + dur);
  const b1 = s.filter('bandpass', f0, 14, env), b2 = s.filter('bandpass', f0 * 1.53, 18, env), b3 = s.filter('bandpass', f0 * 0.5, 9, env);
  const pre = s.gain(1); pre.connect(b1); pre.connect(b2); pre.connect(b3);
  const o = s.osc('square', p0, pre, t, t + dur + 0.05);
  o.frequency.setValueAtTime(p0, t); o.frequency.linearRampToValueAtTime(p1, t + dur * 0.5); o.frequency.linearRampToValueAtTime(p0 * 0.8, t + dur);
  b1.frequency.setValueAtTime(f0, t); b1.frequency.linearRampToValueAtTime(f0 * rr(0.8, 1.2), t + dur);
}
const knock = (s, out, t, metal, level) => {
  if (metal) partials(s, out, t, [[173, 0.5, 0.9], [287, 0.35, 0.7], [471, 0.22, 0.5], [802, 0.12, 0.35], [1330, 0.06, 0.2]], level);
  else { burst(s, out, t, 'bandpass', rr(190, 240), 4, level * 0.9, 0.002, 0.22); burst(s, out, t, 'bandpass', 620, 3, level * 0.35, 0.002, 0.09); }
};
const DOOR_SFX = {
  doorCreak: { // slow, quiet use (player holding E, or the monster opening it): long groaning hinge
    dur: 2.8, wet: 0.35, prio: 5, ref: 3,
    build(s, out, t, o = {}) {
      burst(s, out, t, 'bandpass', 2300, 3, 0.1 * (o.level || 1), 0.001, 0.03);
      creak(s, out, t + 0.05, o.len || 2.2, 0.32 * (o.level || 1), o.metal ? rr(480, 760) : rr(260, 420), rr(7, 10), rr(16, 24));
    },
  },
  doorShove: { // quick open: latch, short creak, leaf bangs into the wall
    dur: 1.6, wet: 0.45, prio: 6, ref: 3,
    build(s, out, t, o = {}) {
      burst(s, out, t, 'bandpass', 2000, 2.5, 0.35, 0.001, 0.04);
      creak(s, out, t + 0.02, 0.32, 0.4, o.metal ? rr(700, 1000) : rr(380, 600), 25, 55);
      thump(s, out, t + 0.26, 110, 50, 0.45, 0.15); knock(s, out, t + 0.26, o.metal, 0.5);
    },
  },
  doorSlam: { // quick close: heavy slam and latch rattle
    dur: 2.4, wet: 0.6, prio: 7, ref: 3.5,
    build(s, out, t, o = {}) {
      thump(s, out, t, 120, 42, 0.85, 0.28);
      burst(s, out, t, 'lowpass', 700, 1, 0.6, 0.002, 0.3, 'brown');
      knock(s, out, t, o.metal, 0.9);
      for (let i = 0; i < 4; i++) burst(s, out, t + 0.06 + i * rr(0.03, 0.06), 'bandpass', rr(2200, 3200), 4, 0.12 * (1 - i / 5), 0.001, 0.02);
    },
  },
  doorClick: { // gentle close: the latch catches
    dur: 0.5, wet: 0.2, prio: 4, ref: 2,
    build(s, out, t) { burst(s, out, t, 'bandpass', 2600, 4, 0.16, 0.001, 0.02); burst(s, out, t + 0.05, 'bandpass', 1700, 3, 0.1, 0.001, 0.03); thump(s, out, t, 160, 90, 0.08, 0.06); },
  },
  doorBash: { // the monster hitting a closed door
    dur: 2.6, wet: 0.7, prio: 8, ref: 4,
    build(s, out, t, o = {}) {
      thump(s, out, t, 78, 30, 1.0, 0.5);
      burst(s, out, t, 'lowpass', 420, 1, 0.85, 0.002, 0.45, 'brown');
      burst(s, out, t, 'highpass', 2600, 0.8, 0.3, 0.001, 0.07);
      knock(s, out, t, o.metal, 1.1);
      for (let i = 0; i < 5; i++) burst(s, out, t + 0.05 + i * rr(0.03, 0.08), 'bandpass', rr(1800, 3400), 5, 0.1, 0.001, 0.025);
    },
  },
  doorBreak: { // last hit: the door gives, splinters, a leaf crashes down
    dur: 3.4, wet: 0.8, prio: 8, ref: 4,
    build(s, out, t, o = {}) {
      DOOR_SFX.doorBash.build(s, out, t, o);
      for (let i = 0; i < 12; i++) burst(s, out, t + 0.02 + i * rr(0.015, 0.05), 'highpass', rr(1500, 4500), 1.5, rr(0.12, 0.3), 0.001, rr(0.02, 0.06));
      const f = t + 0.55; thump(s, out, f, 130, 45, 0.7, 0.25); knock(s, out, f, o.metal, 0.8);
      burst(s, out, f, 'lowpass', 900, 1, 0.4, 0.002, 0.25, 'pink');
      for (let i = 0; i < 6; i++) burst(s, out, f + 0.12 + i * rr(0.05, 0.12), 'bandpass', rr(900, 2500), 3, 0.08, 0.001, 0.04);
    },
  },
};

// ---------------------------------------------------------------- doors
export class Doors {
  constructor(game, world) {
    this.game = game; this.world = world;
    this.list = []; this.byCell = new Map();
    this.pending = null;          // player E press being timed (tap vs hold)
    this.enemyJob = null;         // {door, mode: 'open'|'bash', t, ...}
    this.stats = { playerOpen: 0, playerClose: 0, enemyOpen: 0, bashHits: 0, broken: 0 };
    this.lastShake = 0;
    getSaves(game).register('doors', { save: () => this.list.map(d => [+d.target.toFixed(3), d.broken ? 1 : 0]), restore: (s) => this.restoreState(s) });
  }

  /** Wax-press restore: each door back to its saved angle and broken state; grid flags, prompts and leaves follow. */
  restoreState(s) {
    const grid = this.game.grid, b = this.game.enemy?.brain;
    let mended = false;
    this.list.forEach((d, i) => {
      if (!s[i]) return;
      const [angle, broken] = s[i];
      if (d.broken && !broken) mended = true;
      d.broken = !!broken; d.breakT = broken ? 1 : 0;
      d.angle = d.target = angle; d.rate = 0; d.jolt = 0; d.arrive = null;
      const closed = !d.broken && d.angle < CLOSED;
      d.closed = closed; grid.setDoorClosed(d.cx, d.cz, closed, d.passage);
      this.sync(d); this.pose(d);
    });
    this.pending = null;
    if (this.enemyJob) { this.enemyJob = null; if (b) { b.hold = 0; if (b.anim) b.anim.lockerReach = false; } }
    if (mended) { // splinters of a door that is whole again would be lying about: sweep them all up
      _m.makeScale(0, 0, 0);
      for (const sp of this.splinterState) { sp.fly = false; this.splinters.setMatrixAt(sp.idx, _m); }
      this.splintersFlying = 0; this.splinters.instanceMatrix.needsUpdate = true;
    }
  }

  init() {
    const game = this.game, grid = game.grid, world = this.world, T = grid.tile, H = grid.wallHeight;
    for (const k in DOOR_SFX) if (!SFX[k]) SFX[k] = DOOR_SFX[k];
    const plan = planDoors(grid, (x, z) => world.zoneAt(x, z));
    // leaf geometry: hinge at origin, leaf along +x, bottom at y 0
    const wood = [], metal = [];
    const B = (parts, x, y, z, sx, sy, sz, tint, ry = 0) => parts.push([G.box, mat(x, y, z, 0, ry, 0, sx, sy, sz), tint]);
    const W2 = LEAF_W / 2;
    B(wood, W2, 0.02 + LEAF_H / 2, 0, LEAF_W - 0.02, LEAF_H, 0.05, [0.78, 0.7, 0.6]);
    for (const y of [0.4, 1.3, 2.2]) for (const z of [-0.035, 0.035]) B(wood, W2, y, z, LEAF_W - 0.1, 0.16, 0.025, [0.55, 0.48, 0.4]);
    for (const z of [-0.035, 0.035]) { const a = Math.atan2(0.9, LEAF_W - 0.25); wood.push([G.box, mat(W2, 0.85, z, 0, 0, a, Math.hypot(0.9, LEAF_W - 0.25), 0.13, 0.024), [0.5, 0.44, 0.37]]); wood.push([G.box, mat(W2, 1.75, z, 0, 0, a, Math.hypot(0.9, LEAF_W - 0.25), 0.13, 0.024), [0.5, 0.44, 0.37]]); }
    for (const y of [0.4, 2.2]) B(wood, 0.25, y, 0, 0.5, 0.06, 0.09, [0.22, 0.2, 0.19]);               // hinge straps
    B(wood, LEAF_W - 0.12, 1.05, 0, 0.05, 0.22, 0.12, [0.2, 0.19, 0.18]);                                // pull handle
    B(metal, W2, 0.02 + LEAF_H / 2, 0, LEAF_W - 0.02, LEAF_H, 0.05, [0.72, 0.72, 0.7]);
    for (const z of [-0.035, 0.035]) {
      B(metal, W2, 0.2, z, LEAF_W - 0.04, 0.36, 0.02, [0.5, 0.48, 0.45]);                                // kick plate
      for (const x of [0.06, LEAF_W - 0.06]) B(metal, x, 0.02 + LEAF_H / 2, z, 0.1, LEAF_H, 0.025, [0.55, 0.53, 0.5]); // stiles
      for (const y of [1.15, 2.47]) B(metal, W2, y, z, LEAF_W - 0.1, 0.1, 0.025, [0.55, 0.53, 0.5]);
      B(metal, W2, 1.85, z, 0.5, 0.38, 0.012, [0.12, 0.12, 0.12]);                                         // grimy wired window
    }
    B(metal, LEAF_W - 0.14, 1.05, 0, 0.04, 0.05, 0.16, [0.3, 0.3, 0.3]);                                  // lever
    const nW = plan.filter(p => !p.metal).length, nM = plan.length - nW;
    this.leafMeshes = {
      wood: new THREE.InstancedMesh(mergeInto(wood), world.mats.wood, Math.max(1, nW * 2)),
      metal: new THREE.InstancedMesh(mergeInto(metal), world.mats.rust, Math.max(1, nM * 2)),
    };
    for (const [k, m] of Object.entries(this.leafMeshes)) { m.name = 'door-leaves-' + k; m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; m.count = k === 'wood' ? nW * 2 : nM * 2; world.root.add(m); }
    // static frames: jambs + header beam (rust) and a wall infill above the door
    const rustParts = [], wallParts = [];
    let iw = 0, im = 0;
    plan.forEach((p, i) => {
      const c = grid.cellToWorld(p.x, p.z), ry = p.passage === 'z' ? 0 : Math.PI / 2;
      const M = mat(c.x, 0, c.z, 0, ry, 0);
      const F = (parts, x, y, z, sx, sy, sz, tint) => parts.push([G.box, M.clone().multiply(mat(x, y, z, 0, 0, 0, sx, sy, sz)), tint]);
      for (const s of [-1, 1]) F(rustParts, s * (T / 2 - 0.06), (LEAF_H + 0.1) / 2, 0, 0.12, LEAF_H + 0.1, 0.3, [0.7, 0.7, 0.7]);
      F(rustParts, 0, LEAF_H + 0.14, 0, T, 0.18, 0.32, [0.7, 0.7, 0.7]);
      F(wallParts, 0, (LEAF_H + 0.23 + H) / 2, 0, T, H - LEAF_H - 0.23, 0.26, [0.8, 0.78, 0.74]);
      const d = {
        i, cx: p.x, cz: p.z, passage: p.passage, metal: p.metal, x: c.x, z: c.z,
        nx: p.passage === 'x' ? 1 : 0, nz: p.passage === 'z' ? 1 : 0, M,
        angle: p.closed ? 0 : OPEN * (0.85 + 0.15 * hash3(p.x, p.z, 45)), target: 0, rate: 0, side: p.side,
        broken: false, breakT: 0, jolt: 0, closed: false, arrive: null, quiet: false,
        mesh: p.metal ? this.leafMeshes.metal : this.leafMeshes.wood, slot: p.metal ? im : iw,
      };
      if (p.metal) im += 2; else iw += 2;
      d.target = d.angle;
      d.it = { kind: 'door', prompt: '', position: new THREE.Vector3(c.x, 1.3, c.z), active: true, door: d, interact: () => this.playerUse(d) };
      Object.defineProperty(d, 'interactable', { value: d.it, enumerable: false });
      this.list.push(d); this.byCell.set(grid.index(p.x, p.z), d);
      world.interactables.push(d.it);
      this.sync(d); this.pose(d);
    });
    if (rustParts.length) {
      for (const [parts, m] of [[rustParts, world.mats.rust], [wallParts, world.mats.wall]]) {
        const mesh = new THREE.Mesh(mergeInto(parts), m); mesh.name = 'door-frames'; mesh.castShadow = m === world.mats.rust; mesh.receiveShadow = true;
        mesh.matrixAutoUpdate = false; world.root.add(mesh);
      }
    }
    // splinters (one pool, ring buffer)
    const sg = mergeInto([[G.box, new THREE.Matrix4(), [0.75, 0.65, 0.52]]]);
    this.splinters = new THREE.InstancedMesh(sg, world.mats.wood, SPLINTERS);
    this.splinters.frustumCulled = false; this.splinters.name = 'door-splinters';
    // instance colours + zero-scale matrices up front, so the shader variant is compiled at load (no hitch later)
    _m.makeScale(0, 0, 0); for (let k = 0; k < SPLINTERS; k++) { this.splinters.setMatrixAt(k, _m); this.splinters.setColorAt(k, _c.setRGB(1, 1, 1)); }
    this.splinterState = []; this.splinterNext = 0; this.splintersFlying = 0;
    world.root.add(this.splinters);
  }

  // ---------------------------------------------------------------- state
  /** Push closed/open into the grid and the prompt. */
  sync(d) {
    const closed = !d.broken && d.angle < CLOSED;
    if (closed !== d.closed) { d.closed = closed; this.game.grid.setDoorClosed(d.cx, d.cz, closed, d.passage); }
    d.it.active = !d.broken;
    d.it.prompt = d.angle < OPEN * 0.4 ? 'Open door (hold E: quietly)' : 'Close door (hold E: quietly)';
  }

  /** Signed side of world point (x, z) relative to the door plane: +1 / -1 along the passage axis. */
  sideOf(d, x, z) { return ((x - d.x) * d.nx + (z - d.z) * d.nz) >= 0 ? 1 : -1; }

  /** Start moving door d toward angle `target` at `rate` rad/s; `arrive` = sound to play when it gets there. */
  move(d, target, rate, arrive = null) { d.target = target; d.rate = rate; d.arrive = arrive; }

  sfx(name, d, opt) { this.game.audio?.playSfx?.(name, { x: d.x, y: 1.4, z: d.z }, { metal: d.metal, ...opt }); }
  noise(d, radius, source = 'door') { this.game.events.emit('noise', { x: d.x, z: d.z, radius, source }); }

  /** Interact (E pressed) on door d: decide tap vs hold in update(). */
  playerUse(d) {
    if (d.broken || this.pending) return;
    const opening = d.angle < OPEN * 0.4;
    if (!opening && this.blockedByEnemy(d)) return;
    this.pending = { d, t: 0, opening, slow: false };
  }

  blockedByEnemy(d) {
    const e = this.game.enemy?.position; if (!e) return false;
    const n = Math.abs((e.x - d.x) * d.nx + (e.z - d.z) * d.nz), tt = Math.abs((e.x - d.x) * d.nz + (e.z - d.z) * d.nx);
    return n < 0.75 && tt < 1.6;
  }

  /** Quick (loud) or slow (quiet) open/close as the player. */
  playerAct(d, opening, slow) {
    const p = this.game.player.position;
    if (opening) {
      if (d.angle < CLOSED) d.side = -this.sideOf(d, p.x, p.z);
      this.stats.playerOpen++;
      if (slow) { this.move(d, OPEN, RATE.slow); this.sfx('doorCreak', d, { level: 0.55 }); this.noise(d, NOISE.quiet); }
      else { this.move(d, OPEN, RATE.quickOpen); this.sfx('doorShove', d); this.noise(d, NOISE.shove); }
    } else {
      this.stats.playerClose++;
      if (slow) { this.move(d, 0, RATE.slow, 'click'); this.sfx('doorCreak', d, { level: 0.45, len: 1.6 }); this.noise(d, NOISE.quiet); }
      else this.move(d, 0, RATE.slam, 'slam');
    }
    this.game.events.emit('door', { index: d.i, open: opening, by: 'player', quiet: slow });
  }

  // ---------------------------------------------------------------- monster
  enemyCheck(dt) {
    const g = this.game, e = g.enemy, b = e?.brain;
    if (!b) return;
    const job = this.enemyJob;
    if (job && (!e.enabled || b.killed || e.dying)) { b.hold = 0; b.anim.lockerReach = false; this.enemyJob = null; return; }
    if (!job) {
      if (!e.enabled || b.killed) return;
      const c = g.grid.worldToCell(e.position.x, e.position.z);
      const d = this.byCell.get(g.grid.index(c.x, c.z));
      if (!d || !d.closed) return;
      const side = this.sideOf(d, e.position.x, e.position.z);
      if (-side * (Math.sin(b.yaw) * d.nx + Math.cos(b.yaw) * d.nz) < -0.3) return; // walking away from it
      if (b.state === 'chase') {
        this.enemyJob = { d, mode: 'bash', t: 0, next: 0.35, hits: 1 + Math.floor(R() * 3), n: 0, side };
        b.hold = 99;
      } else {
        this.enemyJob = { d, mode: 'open', t: 0, side, started: false };
        b.hold = 99;
      }
      return;
    }
    const d = job.d; job.t += dt;
    b.faceTo(d.x, d.z, dt, 6);
    if (job.mode === 'open') {
      if (!job.started && job.t > 0.4) {
        job.started = true; d.side = -job.side;
        this.move(d, OPEN, RATE.enemy); this.sfx('doorCreak', d, { level: 0.9, len: 1.4 });
        this.stats.enemyOpen++;
        g.events.emit('door', { index: d.i, open: true, by: 'enemy', quiet: true });
      }
      if (job.t > 1.25) { b.hold = 0; this.enemyJob = null; }
      return;
    }
    // bash
    if (!d.closed && !d.broken) { b.hold = 0; b.anim.lockerReach = false; this.enemyJob = null; return; } // someone opened it
    b.anim.lockerReach = job.t > job.next - 0.3;
    if (job.t >= job.next) {
      job.n++; this.stats.bashHits++;
      d.side = -job.side;
      this.shake(d, 0.9);
      if (job.n >= job.hits) {
        this.stats.lastBashHits = job.hits; this.breakDoor(d);
        b.hold = 0.3; b.anim.lockerReach = false; this.enemyJob = null;
      } else {
        d.jolt = 0.22; this.sfx('doorBash', d); this.noise(d, NOISE.bash, 'world');
        job.next += rr(0.75, 1.0);
      }
    }
  }

  shake(d, k) {
    const p = this.game.player; if (!p) return;
    const dist = Math.hypot(p.position.x - d.x, p.position.z - d.z);
    if (dist < 14) p.shake = Math.max(p.shake || 0, k * (1 - dist / 14));
    this.lastShake = this.game.time.elapsed;
  }

  breakDoor(d) {
    d.broken = true; d.breakT = 0.0001; d.jolt = 0; d.target = d.angle; d.rate = 0;
    this.sync(d);
    this.stats.broken++;
    this.sfx('doorBreak', d); this.noise(d, NOISE.break, 'world');
    // splinters burst out on the far side
    const tx = d.nz, tz = d.nx, n = d.metal ? 14 : 30;
    for (let k = 0; k < n; k++) {
      const s = this.splinterState[this.splinterNext] || (this.splinterState[this.splinterNext] = { p: new THREE.Vector3(), v: new THREE.Vector3(), r: new THREE.Vector3(), w: new THREE.Vector3(), len: 0.3, fly: false, idx: this.splinterNext });
      const o = rr(-1.3, 1.3), sp = rr(1.5, 5.5);
      s.p.set(d.x + tx * o, rr(0.2, 2.4), d.z + tz * o);
      s.v.set(d.nx * d.side * sp + tx * rr(-1.5, 1.5), rr(0.3, 3), d.nz * d.side * sp + tz * rr(-1.5, 1.5));
      s.r.set(R() * 6, R() * 6, R() * 6); s.w.set(rr(-15, 15), rr(-15, 15), rr(-15, 15));
      s.len = rr(0.12, 0.45); if (!s.fly) this.splintersFlying++; s.fly = true;
      const k2 = d.metal ? 0.35 : rr(0.7, 1.1); this.splinters.setColorAt(this.splinterNext, _c.setRGB(k2, k2 * 0.95, k2 * 0.9));
      this.splinterNext = (this.splinterNext + 1) % SPLINTERS;
    }
    if (this.splinters.instanceColor) this.splinters.instanceColor.needsUpdate = true;
    this.game.events.emit('doorBroken', { index: d.i, x: d.x, z: d.z });
  }

  // ---------------------------------------------------------------- per frame
  update(dt) {
    const g = this.game, input = g.input;
    // player tap vs hold
    const pd = this.pending;
    if (pd) {
      pd.t += dt;
      const held = input.isDown('KeyE');
      if (held && !pd.slow && pd.t >= HOLD) { pd.slow = true; this.playerAct(pd.d, pd.opening, true); }
      if (!held) {
        if (!pd.slow) this.playerAct(pd.d, pd.opening, false);
        else if (pd.d.angle !== pd.d.target) {
          // released mid-way: the door stays where it is (a nearly shut door clicks shut)
          if (!pd.opening && pd.d.angle < 0.35) this.move(pd.d, 0, RATE.slow, 'click');
          else this.move(pd.d, pd.d.angle, 0);
        }
        this.pending = null;
      }
    }
    this.enemyCheck(dt);
    for (let i = 0; i < this.list.length; i++) {
      const d = this.list[i];
      if (d.broken) { if (d.breakT > 0 && d.breakT < 1) { d.breakT = Math.min(1, d.breakT + dt / 0.55); this.pose(d); } continue; }
      let dirty = false;
      if (d.angle !== d.target) {
        const step = d.rate * dt;
        if (Math.abs(d.target - d.angle) <= step || step <= 0) {
          if (step > 0) d.angle = d.target; else d.target = d.angle;
          if (d.arrive === 'slam') { this.sfx('doorSlam', d); this.noise(d, NOISE.slam); this.shake(d, 0.35); }
          else if (d.arrive === 'click') this.sfx('doorClick', d);
          d.arrive = null;
        } else d.angle += Math.sign(d.target - d.angle) * step;
        dirty = true; this.sync(d);
      }
      if (d.jolt > 0.002) { d.jolt *= Math.exp(-dt * 9); dirty = true; } else if (d.jolt) { d.jolt = 0; dirty = true; }
      if (dirty) this.pose(d);
    }
    if (this.splintersFlying) this.updateSplinters(dt);
  }

  /** Write both leaf matrices of door d. */
  pose(d) {
    const m = d.mesh;
    for (let k = 0; k < 2; k++) {
      const hx = k === 0 ? -HINGE : HINGE;
      _m.copy(d.M);
      if (d.broken) {
        const e = d.breakT * d.breakT; // falls with gravity
        if (k === 0) {
          _m.multiply(_r.makeTranslation(hx + 0.15, 0.035 * e, 0.1 * d.side * e)).multiply(_r.makeRotationY(-d.side * 0.25 * e)).multiply(_r.makeRotationX(d.side * (Math.PI / 2 - 0.03) * e));
        } else {
          _m.multiply(_r.makeTranslation(hx, 0.095 * e, 0)).multiply(_r.makeRotationY(Math.PI + d.side * (0.2 + 1.0 * Math.min(1, d.breakT * 2))))
            .multiply(_r.makeRotationZ(-0.07 * e));
        }
      } else {
        const a = d.angle + d.jolt;
        _m.multiply(_r.makeTranslation(hx, 0, 0)).multiply(_r.makeRotationY(k === 0 ? -d.side * a : Math.PI + d.side * a));
      }
      m.setMatrixAt(d.slot + k, _m);
    }
    m.instanceMatrix.needsUpdate = true;
  }

  updateSplinters(dt) {
    const sm = this.splinters;
    for (const s of this.splinterState) {
      if (!s.fly) continue;
      s.v.y -= 9.8 * dt; s.p.addScaledVector(s.v, dt); s.r.addScaledVector(s.w, dt);
      // walls: stop at blocked cells
      const c = this.game.grid.worldToCell(s.p.x, s.p.z);
      if (this.game.grid.isBlocked(c.x, c.z)) { s.p.addScaledVector(s.v, -dt); s.v.x *= -0.3; s.v.z *= -0.3; }
      if (s.p.y <= 0.015) {
        s.p.y = 0.015; s.v.y *= -0.25; s.v.x *= 0.5; s.v.z *= 0.5; s.w.multiplyScalar(0.5);
        if (Math.abs(s.v.y) < 0.4) { s.fly = false; this.splintersFlying--; s.r.x = Math.PI / 2; s.r.z = 0; }
      }
      _e.set(s.r.x, s.r.y, s.r.z); _q.setFromEuler(_e); _p.copy(s.p); _s.set(0.035, 0.025, s.len);
      sm.setMatrixAt(s.idx, _m.compose(_p, _q, _s));
    }
    sm.instanceMatrix.needsUpdate = true;
  }

  // ---------------------------------------------------------------- debug / tests
  debugInfo() {
    return {
      stats: { ...this.stats }, pending: !!this.pending, enemyJob: this.enemyJob ? { door: this.enemyJob.d.i, mode: this.enemyJob.mode, hits: this.enemyJob.hits, n: this.enemyJob.n } : null,
      doors: this.list.map(d => ({ i: d.i, cx: d.cx, cz: d.cz, passage: d.passage, metal: d.metal, closed: d.closed, broken: d.broken, angle: +d.angle.toFixed(2), side: d.side })),
    };
  }

  /** Use door i as the player would: action 'open' | 'close' | 'toggle', quiet = slow (hold E) version. */
  debugUse(i, action = 'toggle', quiet = false) {
    const d = this.list[i]; if (!d || d.broken) return false;
    const opening = action === 'toggle' ? d.angle < OPEN * 0.4 : action === 'open';
    this.playerAct(d, opening, quiet);
    return true;
  }
}
