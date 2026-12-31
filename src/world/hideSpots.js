// Extra hiding spots besides the lockers: low tables to crawl under and paired wall vents (a crawl-through shortcut).
// Placement is computed from the existing grid (hidePlacement.js). Each spot looks like a locker to the rest of the
// game: {kind, position (where the player is put, y=0), facing (unit, out of the spot), interactable, eyeHeight},
// and goes through player.enterLocker / exitLocker, so 'hide' events, the enemy brain, post FX and audio all work.
// Extra fields: kind 'table' | 'vent', noReach (vents: the Tallow Man cannot reach in), eyeHeight (camera height).
// Also owns the per-frame hiding logic the player calls before its camera update (`player.hiding.update(dt)`):
// breath holding (../player/breathHold.js), crawling through vents, the table flashlight rule and the first-time hints.
import * as THREE from 'three';
import { lightThroughWax } from '../render/surface.js';
import { box } from './props.js';
import { mat, mergeInto } from './util.js';
import { pickVents, pickTables } from './hidePlacement.js';
import { BreathHold } from '../player/breathHold.js';
import { actionLabel } from '../core/actions.js';

const CRAWL_SPEED = 0.85;          // m/s inside a duct
const CRAWL_NOISE_EVERY = 0.7;     // metres crawled per 'noise' event
const CRAWL_NOISE_RADIUS = 9;      // sheet metal carries: it hears you crawling, but cannot follow
const DUCT_Y0 = 0.25, DUCT_Y1 = 0.95, DUCT_HW = 0.4;
const TABLE_EYE = 0.5, TABLE_EYE_CLOTH = 0.42, VENT_EYE = 0.6;

// World.getInteractable overwrites `prompt` ('Leave locker' while hidden): ignore writes, answer from the player state.
let _player = null;
const PROMPT = {
  get() { return _player?.isHidden ? this.leavePrompt : this.enterPrompt; },
  set(_v) { /* ignored */ },
  enumerable: true,
};

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();

export class HideSpots {
  constructor(game, world) {
    this.game = game; this.world = world;
    this.tables = []; this.vents = []; this.pairs = [];
    this.crawl = null;
    this.hints = { breath: false, vent: false, table: false };
    this.breath = new BreathHold(game);
  }

  /** Called by World.init before its static batches are merged (tables/grates/ducts go into the level batches). */
  build() {
    const g = this.game, grid = g.grid;
    const add = (m, geo, matrix, tint, uvs) => this.world.addGeo(m, geo, matrix, tint, uvs);
    const W = this.world;
    const pairs = pickVents(grid, { count: 2, busy: (x, z, dx, dz) => W.isFaceBusy(x, z, dx, dz) });
    for (const p of pairs) { W.markFace(p.a.x, p.a.z, p.dir[0], p.dir[1]); W.markFace(p.b.x, p.b.z, -p.dir[0], -p.dir[1]); }
    const tables = pickTables(grid, { count: 4, avoid: pairs.flatMap(p => [p.a, p.b]) });
    const cloth = [];
    tables.forEach((c, i) => this.buildTable(add, c, i % 2 === 0, cloth));
    pairs.forEach((p) => this.buildVentPair(add, p));
    if (cloth.length) {
      const clothMat = new THREE.MeshStandardMaterial({ color: 0x6a6052, roughness: 0.96, side: THREE.DoubleSide, vertexColors: true }); lightThroughWax(clothMat, [0.9, 0.62, 0.36], 0.4);
      const mesh = new THREE.Mesh(mergeInto(cloth), clothMat);
      mesh.name = 'table-cloths'; mesh.receiveShadow = true; mesh.matrixAutoUpdate = false; mesh.updateMatrix();
      this.world.root.add(mesh);
    }
    g.player.hiding = this; _player = g.player;
    g.events.on('hide', (e) => this.onHide(e));
  }

  // ---------------------------------------------------------------- tables
  buildTable(add, c, hasCloth, cloth) {
    const grid = this.game.grid;
    const w = grid.cellToWorld(c.x, c.z), [dx, dz] = c.dir;
    grid.extraBlocked.add(grid.index(c.x, c.z));
    const M = mat(w.x, 0, w.z, 0, Math.atan2(dx, dz)); // local +z = out from the wall, x along it
    const tint = [0.62, 0.55, 0.47];
    box(add, 'wood', M, 0, 0.785, 0.35, 2.6, 0.05, 1.9, 0, tint);
    box(add, 'wood', M, 0, 0.7, 1.26, 2.5, 0.12, 0.04, 0, tint);
    box(add, 'wood', M, 0, 0.7, -0.56, 2.5, 0.12, 0.04, 0, tint);
    for (const s of [-1, 1]) {
      box(add, 'wood', M, s * 1.24, 0.7, 0.35, 0.04, 0.12, 1.8, 0, tint);
      box(add, 'wood', M, s * 1.21, 0.38, 1.21, 0.08, 0.76, 0.08, 0, tint);
      box(add, 'wood', M, s * 1.21, 0.38, -0.51, 0.08, 0.76, 0.08, 0, tint);
    }
    // a few tallow blocks and a tray left on top
    const k = (c.x * 7 + c.z * 3) % 5;
    box(add, 'wax', M, -0.7 + k * 0.1, 0.89, 0.1, 0.5, 0.16, 0.38, 0.2, [0.9, 0.88, 0.8]);
    box(add, 'wax', M, -0.15, 0.87, 0.45, 0.3, 0.12, 0.3, -0.4, [0.85, 0.83, 0.74]);
    box(add, 'rust', M, 0.75, 0.83, 0.3, 0.7, 0.04, 0.5, 0.1);
    if (hasCloth) this.clothGeometry(M, cloth);
    const position = new THREE.Vector3(0, 0, 0.75).applyMatrix4(M);
    const spot = {
      kind: 'table', cell: { x: c.x, z: c.z }, position, facing: new THREE.Vector3(dx, 0, dz),
      eyeHeight: hasCloth ? TABLE_EYE_CLOTH : TABLE_EYE, cloth: hasCloth,
    };
    const it = {
      kind: 'table', enterPrompt: 'Crawl under the table', leavePrompt: 'Crawl out', active: true,
      position: new THREE.Vector3(0, 0.6, 1.3).applyMatrix4(M), spot,
      interact: () => this.interactTable(spot),
    };
    Object.defineProperty(it, 'prompt', PROMPT);
    Object.defineProperty(spot, 'interactable', { value: it, enumerable: false });
    this.tables.push(spot); this.world.interactables.push(it);
  }

  clothGeometry(M, out) {
    const top = new THREE.PlaneGeometry(2.72, 2.02, 1, 1).rotateX(-Math.PI / 2);
    out.push([top, M.clone().multiply(mat(0, 0.815, 0.35))]);
    const hang = (len) => {
      const geo = new THREE.PlaneGeometry(len, 0.32, 14, 2), p = geo.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), down = 0.5 - y / 0.32; // 0 at the top edge, 1 at the hem
        p.setZ(i, Math.sin(x * 9.1) * 0.018 * down + down * 0.025);
        p.setY(i, y - Math.abs(Math.sin(x * 4.3)) * 0.04 * down);
      }
      geo.computeVertexNormals();
      return geo;
    };
    out.push([hang(2.72), M.clone().multiply(mat(0, 0.66, 1.36))]);
    out.push([hang(2.02), M.clone().multiply(mat(1.36, 0.66, 0.35, 0, Math.PI / 2))]);
    out.push([hang(2.02), M.clone().multiply(mat(-1.36, 0.66, 0.35, 0, -Math.PI / 2))]);
  }

  interactTable(spot) {
    const p = this.game.player;
    if (p.isHidden) { if (p.hiddenIn === spot) p.exitLocker(); return; }
    if (p.flashlightOn) {
      this.game.events.emit('message', { text: `Not with the light on. Switch it off first (${actionLabel('flashlight')}).`, duration: 3 });
      return;
    }
    p.enterLocker(spot);
  }

  // ---------------------------------------------------------------- vents
  buildVentPair(add, pr) {
    const grid = this.game.grid, T = grid.tile;
    const d = new THREE.Vector3(pr.dir[0], 0, pr.dir[1]);
    const u = new THREE.Vector3(pr.dir[1], 0, pr.dir[0]); // perpendicular, along the wall
    const ca = grid.cellToWorld(pr.a.x, pr.a.z), cb = grid.cellToWorld(pr.b.x, pr.b.z);
    const faceA = new THREE.Vector3(ca.x, 0, ca.z).addScaledVector(d, T / 2);
    const faceB = new THREE.Vector3(cb.x, 0, cb.z).addScaledVector(d, -T / 2);
    const len = faceA.distanceTo(faceB);
    // duct: four inward-facing quads through the wall (camera rides inside while crawling)
    const mid = faceA.clone().add(faceB).multiplyScalar(0.5);
    const batch = this.world.batch('rust', mid.x, mid.z);
    const P = (f, s, y) => [f.x + u.x * s * DUCT_HW, y, f.z + u.z * s * DUCT_HW];
    const L = len / 1.2;
    const sides = [
      [[P(faceA, -1, DUCT_Y0), P(faceA, 1, DUCT_Y0), P(faceB, 1, DUCT_Y0), P(faceB, -1, DUCT_Y0)], [0, 1, 0], 0.3],
      [[P(faceA, -1, DUCT_Y1), P(faceA, 1, DUCT_Y1), P(faceB, 1, DUCT_Y1), P(faceB, -1, DUCT_Y1)], [0, -1, 0], 0.22],
      [[P(faceA, -1, DUCT_Y0), P(faceA, -1, DUCT_Y1), P(faceB, -1, DUCT_Y1), P(faceB, -1, DUCT_Y0)], [u.x, 0, u.z], 0.26],
      [[P(faceA, 1, DUCT_Y0), P(faceA, 1, DUCT_Y1), P(faceB, 1, DUCT_Y1), P(faceB, 1, DUCT_Y0)], [-u.x, 0, -u.z], 0.26],
    ];
    for (const [pts, n, t] of sides) quadFacing(batch, pts, n, [0, 0, 0, 1, L, 1, L, 0], [t, t * 0.97, t * 0.95]);
    const pair = { len: 0, a: null, b: null, d };
    const hs = this;
    const mk = (face, out, end) => {
      this.grate(add, face, out);
      const spot = {
        kind: 'vent', noReach: true, pair, end,
        position: face.clone().addScaledVector(out, -0.35), facing: out.clone(), eyeHeight: VENT_EYE,
      };
      const it = {
        kind: 'vent', enterPrompt: 'Crawl into the vent', get leavePrompt() { return hs.ventPrompt(); }, active: true,
        position: new THREE.Vector3(face.x + out.x * 0.1, 0.6, face.z + out.z * 0.1), spot,
        interact: () => this.interactVent(spot),
      };
      Object.defineProperty(it, 'prompt', PROMPT);
      Object.defineProperty(spot, 'interactable', { value: it, enumerable: false });
      this.vents.push(spot); this.world.interactables.push(it);
      return spot;
    };
    pair.a = mk(faceA, d.clone().negate(), 0);
    pair.b = mk(faceB, d.clone(), 1);
    pair.len = pair.a.position.distanceTo(pair.b.position);
    this.pairs.push(pair);
  }

  /** Louvred grate on the wall face `face` (y=0), `out` = unit normal into the room; dark backing behind the slats. */
  grate(add, face, out) {
    const M = mat(face.x, 0, face.z, 0, Math.atan2(out.x, out.z));
    const yc = (DUCT_Y0 + DUCT_Y1) / 2, h = DUCT_Y1 - DUCT_Y0;
    const tf = [0.5, 0.48, 0.46], ts = [0.42, 0.4, 0.38];
    box(add, 'rust', M, 0, DUCT_Y0 - 0.02, 0.03, 0.9, 0.05, 0.06, 0, tf);
    box(add, 'rust', M, 0, DUCT_Y1 + 0.02, 0.03, 0.9, 0.05, 0.06, 0, tf);
    box(add, 'rust', M, -DUCT_HW - 0.02, yc, 0.03, 0.05, h + 0.09, 0.06, 0, tf);
    box(add, 'rust', M, DUCT_HW + 0.02, yc, 0.03, 0.05, h + 0.09, 0.06, 0, tf);
    for (let i = 0; i < 6; i++) box(add, 'rust', M, 0, DUCT_Y0 + 0.07 + i * 0.112, 0.035, 0.8, 0.02, 0.07, 0, ts, -0.6);
    // the black hole behind (one-sided toward the room, so from inside the duct you see out through the slats)
    const batch = this.world.batch('rust', face.x, face.z);
    const pts = [[-DUCT_HW, DUCT_Y0], [DUCT_HW, DUCT_Y0], [DUCT_HW, DUCT_Y1], [-DUCT_HW, DUCT_Y1]].map(([x, y]) => {
      const v = new THREE.Vector3(x, y, 0.008).applyMatrix4(M); return [v.x, v.y, v.z];
    });
    quadFacing(batch, pts, [out.x, 0, out.z], [0, 0, 1, 0, 1, 1, 0, 1], [0.02, 0.02, 0.02]);
  }

  interactVent(spot) {
    const p = this.game.player;
    if (!p.isHidden) { p.enterLocker(spot); return; }
    const c = this.crawl; if (!c) return;
    if (c.s < 0.45) this.leaveVent(c.pair.a); else if (c.s > c.pair.len - 0.45) this.leaveVent(c.pair.b);
  }

  leaveVent(end) {
    const p = this.game.player;
    if (p.hideCooldown > 0) return false;
    p.hiddenIn = end;
    p.exitLocker();
    this.crawl = null; p.crawlSpeed = 0;
    return true;
  }

  updateCrawl(dt) {
    const g = this.game, p = g.player, input = g.input, c = this.crawl, pair = c.pair;
    const y = input.moveVector().y, mv = y > 0.3 ? 1 : y < -0.3 ? -1 : 0; // rebound keys, gamepad stick, touch joystick
    const look = p.forward.x * pair.d.x + p.forward.z * pair.d.z;
    const v = mv * (look >= 0 ? 1 : -1) * CRAWL_SPEED;
    c.s += v * dt;
    if (c.s >= pair.len && v > 0 && this.leaveVent(pair.b)) return;
    if (c.s <= 0 && v < 0 && this.leaveVent(pair.a)) return;
    c.s = Math.min(pair.len, Math.max(0, c.s));
    p.position.copy(pair.a.position).addScaledVector(pair.d, c.s);
    p.crawlSpeed = Math.abs(v);
    c.acc += Math.abs(v) * dt;
    if (c.acc >= CRAWL_NOISE_EVERY) {
      c.acc = 0;
      g.events.emit('ventCrawl', { x: p.position.x, z: p.position.z });
      g.events.emit('noise', { x: p.position.x, z: p.position.z, radius: CRAWL_NOISE_RADIUS, source: 'vent' });
    }
  }

  /** Prompt while inside a duct: climb out near either end, otherwise how to crawl. */
  ventPrompt() {
    const c = this.crawl;
    if (c && (c.s < 0.45 || c.s > c.pair.len - 0.45)) return 'Climb out';
    return `${actionLabel('moveForward')} / ${actionLabel('moveBack')} to crawl`;
  }

  // ---------------------------------------------------------------- per frame (called by the player)
  update(dt) {
    const g = this.game, p = g.player;
    this.breath.update(dt);
    const spot = p.isHidden ? p.hiddenIn : null;
    if (spot?.kind === 'vent' && this.crawl) this.updateCrawl(dt);
    else p.crawlSpeed = 0;
    // under a table only while dark: switching the light on gives the spot away and you scramble out
    if (spot?.kind === 'table' && p.flashlightOn) {
      p.hideCooldown = 0; p.exitLocker();
      g.events.emit('noise', { x: p.position.x, z: p.position.z, radius: 6, source: 'step' });
      g.events.emit('message', { text: 'The light gives you away.', duration: 2.5 });
    }
    // slightly tighter vignette while holding your breath (post reads hideTarget; the 'hide' event resets it)
    if (p.isHidden && g.post) g.post.hideTarget = this.breath.held ? 1.2 : 1;
  }

  onHide({ hidden, locker }) {
    const g = this.game, p = g.player, msg = (text, duration = 6) => g.events.emit('message', { text, duration });
    if (!hidden) { if (!p.isHidden) this.crawl = null; return; }
    if (locker?.kind === 'vent') {
      const pair = locker.pair;
      this.crawl = { pair, s: locker.end ? pair.len : 0, acc: 0 };
      const dir = locker.end ? -1 : 1; // look down the duct
      p.yaw = Math.atan2(-pair.d.x * dir, -pair.d.z * dir); p.pitch = 0;
      if (!this.hints.vent) { this.hints.vent = true; msg(`${actionLabel('moveForward')} / ${actionLabel('moveBack')} to crawl. It cannot follow you in here, but it can hear the metal.`); }
      return;
    }
    if (!this.hints.breath) {
      this.hints.breath = true;
      msg(`Hold ${actionLabel('holdBreath')} to hold your breath. It burns stamina; run out and you gasp.`, 7);
    } else if (locker?.kind === 'table' && !this.hints.table) {
      this.hints.table = true; msg('Keep the light off down here.', 3);
    }
  }

  // ---------------------------------------------------------------- debug
  debugEnter(kind = 'locker', i = 0) {
    const p = this.game.player;
    const list = kind === 'table' ? this.tables : kind === 'vent' ? this.vents : this.world.lockers;
    const spot = list[i]; if (!spot) return false;
    if (p.isHidden) { p.hideCooldown = 0; p.exitLocker(); }
    if (kind === 'table' && p.flashlightOn) p.toggleFlashlight();
    p.hideCooldown = 0;
    p.enterLocker(spot);
    return p.isHidden;
  }

  debugInfo() {
    const p = this.game.player, s = p.hiddenIn;
    return {
      tables: this.tables.map(t => t.cell), vents: this.pairs.map(pr => ({ a: pr.a.position.toArray().map(v => +v.toFixed(2)), b: pr.b.position.toArray().map(v => +v.toFixed(2)), len: +pr.len.toFixed(2) })),
      hidden: p.isHidden, kind: s ? (s.kind || 'locker') : null, breathHeld: !!p.breathHeld, stamina: +p.stamina.toFixed(3), exhausted: p.exhausted,
      crawl: this.crawl ? +this.crawl.s.toFixed(2) : null, x: +p.position.x.toFixed(2), z: +p.position.z.toFixed(2),
    };
  }
}

/** Quad into a GeoBatch with the winding flipped as needed so its front faces along normal n. */
function quadFacing(batch, pts, n, uvs, color) {
  _a.fromArray(pts[1]).sub(_c.fromArray(pts[0]));
  _b.fromArray(pts[2]).sub(_c);
  _a.cross(_b);
  if (_a.x * n[0] + _a.y * n[1] + _a.z * n[2] < 0) {
    pts = [pts[0], pts[3], pts[2], pts[1]];
    uvs = [uvs[0], uvs[1], uvs[6], uvs[7], uvs[4], uvs[5], uvs[2], uvs[3]];
  }
  batch.quad(pts[0], pts[1], pts[2], pts[3], n[0], n[1], n[2], uvs, color);
}
