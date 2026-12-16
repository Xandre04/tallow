// STORY: extra notes, wax effigies (optional "free the night shift" ending) and environmental storytelling props.
// Everything is placed on walkable cells of the existing map at runtime (no map characters): each placement names a
// preferred cell, and if the map changed under it the nearest suitable free floor cell is used instead.
// Talks to the rest of the game only through `game` and events:
//   emits 'workerFreed' {id, freed, total, x, z}, 'ending' {kind: 'escaped'|'freed', workersFreed, totalWorkers},
//         'pickup' {kind:'note', id, noteId, x, z} (through world.readNote), 'noise', 'message'
//   game.progress.workersFreed / totalWorkers / ending
import * as THREE from 'three';
import { makeRng, mat, mergeInto, GeoBatch } from './util.js';
import { G, box, cylBetween, puddle } from './props.js';
import * as TX from './textures.js';
import { STORY_NOTES, NOTES } from './notes.js';
import { getSaves } from '../core/saves.js';

const DIRS = { N: [0, -1], E: [1, 0], S: [0, 1], W: [-1, 0] };
const DIR_LIST = ['N', 'E', 'S', 'W'];
const FLOOR_OK = new Set(['.', 'w', '*']);
const HEAT_TIME = 5;           // seconds of flashlight on an effigy to soften it
const HEAT_RANGE = 6;          // metres
const HEAT_COS = Math.cos(THREE.MathUtils.degToRad(14));
const MELT_NOISE_RADIUS = 9;   // each crackle while softening
const BREAK_NOISE_RADIUS = 16; // breaking it open (about as loud as sprinting)

// Wax effigies holding the trapped night-shift workers.
const EFFIGIES = [
  { id: 'effigy-croft', name: 'A. Croft', cell: [31, 10], wall: 'E' },
  { id: 'effigy-lyle', name: 'T. Lyle', cell: [9, 24], wall: 'W' },
  { id: 'effigy-wren', name: 'E. Wren', cell: [43, 21], wall: 'E' },
];

// Belongings and set pieces (kind, preferred cell, wall side).
const PROPS = [
  ['lunchTin', [7, 1], 'N'], ['shoes', [5, 1], 'N'], ['tally', [1, 5], 'W'], ['coat', [1, 10], 'W'],
  ['toolRack', [9, 2], 'W'], ['molds', [13, 1], 'N'], ['coat', [31, 2], 'E'], ['chair', [23, 10], 'W'],
  ['toolRack', [35, 17], 'W'], ['shoes', [17, 17], 'W'], ['molds', [26, 16], 'N'], ['lunchTin', [33, 24], 'E'],
  ['tally', [37, 31], 'W'], ['molds', [5, 29], 'N'], ['cap', [19, 29], 'N'], ['cap', [1, 17], 'W'], ['chair', [43, 11], 'E'],
];

const EXAMINE = {
  coat: ['A work coat on a hook. Wax is still dripping from the hem, warm, as if someone hung it up a minute ago.',
    'A dipper\'s overcoat, stiff with wax. The pockets are full of wick ends, plaited by hand.'],
  toolRack: ['Skimming ladles and wick tongs. Every handle is glazed in wax, set in the shape of a gripping hand.',
    'A tool board. One outline is empty: a long hook, the kind used to drag things out of a vat.'],
  lunchTin: ['A lunch tin. The bread inside is sealed in clear wax like a fly in amber. Scratched on the lid: H. MARSH.',
    'A tin and a flask. The tea in the flask has set solid. It is pale yellow and smells of nothing at all.'],
  shoes: ['A pair of work boots, laces still tied, standing in a pool of wax. Whoever wore them did not step out of them.',
    'Clogs, side by side, filled to the ankle with wax. Whoever stood in them was standing very still.'],
  tally: ['Days, scratched into the plaster with a wick pin. Forty-one of them. Then the marks stop mid-stroke.',
    'Tally marks beside the lift. Someone waited here a long time for it to come back down.'],
  molds: ['Candle moulds, still loaded. Every candle has a thumbprint pressed into its base.',
    'A moulding bench. The tallow in the tubes has set around something thin and jointed. Not wicks.'],
  cap: ['A flat cap, filled to the brim with set wax, smooth and round as the top of a head.',
    'A cap in a puddle of wax. The puddle is the shape of a man lying down.'],
  chair: ['A chair pulled up to nothing. A jacket hangs off its back, stiff with wax, the sleeves still bent at the elbows.',
    'A stool by the wall. The seat is worn smooth, and the wax on it is still warm.'],
};

const _v = new THREE.Vector3();

export class Story {
  constructor(game) {
    this.game = game;
    this.effigies = [];
    this.props = [];       // {kind, x, z, it}
    this.notes = [];
    this.anchors = [];     // {x, y, z, kind} places whispers like to come from (effigies first)
    this.drops = [];
    this.used = new Set();
    this.freed = 0;
    this.time = 0;
    this.endingSent = false;
    getSaves(game).register('story', { save: () => this.saveState(), restore: (d) => this.restoreState(d) });
  }

  // ------------------------------------------------------------------ wax-press save (src/core/saves.js)
  saveState() {
    return {
      effigies: this.effigies.map((e) => ({ heat: e.heat, soft: e.soft, freed: e.freed })),
      notes: this.notes.map((n) => n.active),
      examined: this.props.map((p) => !!p.it?.examined),
    };
  }

  restoreState(d) {
    this.effigies.forEach((e, i) => {
      const s = d.effigies[i]; if (!s) return;
      if (e.freed && !s.freed) { // back into the wax
        e.freed = false; e.freedT = 0;
        e.shell.visible = true; e.shards.visible = false; e.soul.visible = false; e.soul.material.opacity = 0; e.soul.position.y = 1.4;
        e.figure.visible = true; e.figure.rotation.x = 0; e.figure.position.y = 0; e.figMat.opacity = 1;
        e.collider.on = true; e.it.active = true;
        if (!this.anchors.some((a) => a.effigy === e)) this.anchors.unshift({ x: e.x, y: 1.5, z: e.z, kind: 'effigy', effigy: e });
      } else if (!e.freed && s.freed) { // (cannot happen in play: freeing is permanent) jump to the end of the release
        e.freed = true; e.freedT = 5; e.it.active = false;
        e.shell.visible = false; e.shards.visible = true; e.soul.visible = false; e.figure.visible = false; e.collider.on = false;
        const ai = this.anchors.findIndex((a) => a.effigy === e); if (ai >= 0) this.anchors.splice(ai, 1);
      }
      if (!e.freed) { e.heat = s.heat; e.soft = s.soft; e.heating = false; e.noiseT = 0; e.pct = -1; }
    });
    this.freed = this.effigies.filter((e) => e.freed).length;
    this.game.progress.workersFreed = this.freed;
    this.notes.forEach((n, i) => { if (i < d.notes.length) { n.active = d.notes[i]; n.mesh.visible = n.active; } });
    this.props.forEach((p, i) => { if (p.it) p.it.examined = !!d.examined[i]; });
  }

  async init() {
    const game = this.game, grid = game.grid, world = game.world;
    this.rng = makeRng(4511);
    this.root = new THREE.Group(); this.root.name = 'story'; game.scene.add(this.root);
    this.batches = {};
    // Every cell already holding something the world placed is off limits.
    for (const ch of ['P', 'E', 'M', 'F', 'B', 'N']) for (const c of grid.findAll(ch)) this.used.add(grid.index(c.x, c.z));
    this.patchGrid();

    game.progress.workersFreed = 0;
    game.progress.totalWorkers = EFFIGIES.length;
    game.progress.ending = null;
    game.progress.totalNotes = NOTES.filter((n) => !n.key).length + STORY_NOTES.length;

    this.buildEffigies();
    for (const [kind, cell, wall] of PROPS) this.placeProp(kind, cell, wall);
    this.buildNotes();
    this.finishBatches();

    game.events.on('playerWon', () => this.onWon());
  }

  // ------------------------------------------------------------------ placement
  /** Collision circles for props: extend grid.resolveCircle (used by player, enemy and path smoothing). */
  patchGrid() {
    const grid = this.game.grid;
    if (grid.propColliders) return;
    grid.propColliders = [];
    const orig = grid.resolveCircle.bind(grid);
    grid.resolveCircle = (x, z, r) => {
      const res = orig(x, z, r);
      const cs = grid.propColliders;
      for (let i = 0; i < cs.length; i++) {
        const c = cs[i]; if (!c.on) continue;
        const dx = res.x - c.x, dz = res.z - c.z, rr = r + c.r, d2 = dx * dx + dz * dz;
        if (d2 >= rr * rr) continue;
        const d = Math.sqrt(d2) || 1e-4;
        res.x = c.x + (dx / d) * rr; res.z = c.z + (dz / d) * rr; res.hit = true;
      }
      return res;
    };
  }
  addCollider(x, z, r) { const c = { x, z, r, on: true }; this.game.grid.propColliders.push(c); return c; }

  cellOk(x, z, needWall) {
    const grid = this.game.grid;
    if (!grid.inBounds(x, z) || !FLOOR_OK.has(grid.get(x, z)) || grid.isBlocked(x, z)) return false;
    if (this.used.has(grid.index(x, z))) return false;
    const solid = (a, b) => grid.get(a, b) === '#';
    if ((solid(x - 1, z) && solid(x + 1, z)) || (solid(x, z - 1) && solid(x, z + 1))) return false; // doorway / corridor neck
    if (needWall && !DIR_LIST.some((d) => solid(x + DIRS[d][0], z + DIRS[d][1]))) return false;
    return true;
  }

  /** Nearest suitable cell to `pref` (ring search). Returns {x, z, wall} or null. */
  resolveCell(pref, wall, needWall = true) {
    const grid = this.game.grid;
    const px = Math.max(0, Math.min(grid.width - 1, pref[0])), pz = Math.max(0, Math.min(grid.height - 1, pref[1]));
    for (let r = 0; r <= 8; r++) {
      for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        const x = px + dx, z = pz + dz;
        if (!this.cellOk(x, z, needWall)) continue;
        this.used.add(grid.index(x, z));
        let w = null;
        if (needWall) {
          const order = wall ? [wall, ...DIR_LIST.filter((d) => d !== wall)] : DIR_LIST;
          const world = this.game.world;
          w = order.find((d) => grid.get(x + DIRS[d][0], z + DIRS[d][1]) === '#' && !world.isFaceBusy?.(x, z, DIRS[d][0], DIRS[d][1]));
          if (!w) { this.used.delete(grid.index(x, z)); continue; } // every wall here already carries pipes/signs
          world.markFace?.(x, z, DIRS[w][0], DIRS[w][1]);
        }
        return { x, z, wall: w };
      }
    }
    return null;
  }

  /** Wall frame for a resolved cell: origin on the wall line, local +z out into the room, local +x along it. */
  frame(c, lateral = 0) {
    const grid = this.game.grid, T = grid.tile, w = grid.cellToWorld(c.x, c.z);
    const [dx, dz] = DIRS[c.wall];
    const ry = Math.atan2(-dx, -dz);
    const bx = w.x + dx * T / 2 + Math.cos(ry) * lateral, bz = w.z + dz * T / 2 - Math.sin(ry) * lateral;
    return { M: mat(bx, 0, bz, 0, ry), ry, bx, bz, out: [-dx, -dz] };
  }

  /** Local point of a frame -> world {x, y, z}. */
  local(f, x, y, z) { _v.set(x, y, z).applyMatrix4(f.M); return { x: _v.x, y: _v.y, z: _v.z }; }

  add = (matName, geo, matrix, tint, uvs) => {
    let b = this.batches[matName]; if (!b) b = this.batches[matName] = new GeoBatch();
    b.add(geo, matrix, tint, uvs);
  };

  finishBatches() {
    const mats = this.game.world.mats;
    for (const [name, b] of Object.entries(this.batches)) {
      const geo = b.build(); if (!geo) continue;
      const m = name === 'tally' ? this.tallyMat() : mats[name];
      const mesh = new THREE.Mesh(geo, m);
      mesh.name = 'story-' + name; mesh.receiveShadow = true; mesh.castShadow = name !== 'tally';
      mesh.matrixAutoUpdate = false; mesh.updateMatrix();
      if (name === 'tally') mesh.renderOrder = 1;
      this.root.add(mesh);
    }
    this.batches = null;
  }

  examinable(kind, pos, variant) {
    const texts = EXAMINE[kind]; if (!texts) return null;
    const text = texts[variant % texts.length];
    const it = {
      kind: 'examine', prompt: 'Examine', position: new THREE.Vector3(pos.x, pos.y, pos.z), active: true,
      interact: () => { it.examined = true; this.game.events.emit('message', { text, duration: 5 }); },
    };
    this.game.world.interactables.push(it);
    return it;
  }

  placeProp(kind, cell, wall) {
    const c = this.resolveCell(cell, wall, true); if (!c) return;
    const rng = this.rng, add = this.add;
    const n = this.props.filter((p) => p.kind === kind).length;
    const f = this.frame(c, (rng() - 0.5) * 1.2);
    const M = f.M;
    let focus = [0, 0.4, 0.4];
    switch (kind) {
      case 'coat': {
        box(add, 'rust', M, 0, 1.86, 0.04, 0.05, 0.05, 0.08);
        box(add, 'rust', M, 0, 1.83, 0.08, 0.02, 0.06, 0.02);
        const cloth = [0.42, 0.37, 0.3];
        add('wax', G.cyl8, new THREE.Matrix4().multiplyMatrices(M, mat(0, 1.4, 0.12, 0.05, 0, 0, 0.24, 0.8, 0.09)), cloth);
        add('wax', G.cyl8, new THREE.Matrix4().multiplyMatrices(M, mat(0, 1.76, 0.12, 0, 0, Math.PI / 2, 0.06, 0.5, 0.06)), cloth); // shoulders
        for (const s of [-1, 1]) add('wax', G.cyl8, new THREE.Matrix4().multiplyMatrices(M, mat(s * 0.27, 1.45, 0.13, 0, 0, s * 0.08, 0.05, 0.62, 0.05)), cloth);
        box(add, 'wax', M, 0, 1.82, 0.1, 0.18, 0.08, 0.08, 0, [0.5, 0.45, 0.36]); // collar
        for (let i = 0; i < 9; i++) { // drips off the hem
          const x = (rng() - 0.5) * 0.44, len = 0.08 + rng() * (i === 0 ? 0.9 : 0.35);
          box(add, 'wax', M, x, 1.0 - len / 2, 0.14 + (rng() - 0.5) * 0.08, 0.025, len, 0.025, 0, [0.85, 0.8, 0.62]);
        }
        const p = this.local(f, 0, 0, 0.32); puddle(add, p.x, p.z, 0.32, rng);
        this.game.world.puddles?.push({ x: p.x, z: p.z, r: 0.3 });
        const top = this.local(f, (rng() - 0.5) * 0.3, 0.98, 0.16);
        this.addDrop(top);
        focus = [0, 1.4, 0.15];
        break;
      }
      case 'toolRack': {
        box(add, 'wood', M, 0, 1.45, 0.025, 1.5, 0.8, 0.04, 0, [0.7, 0.62, 0.55]);
        for (let i = 0; i < 6; i++) {
          const x = -0.6 + i * 0.24;
          box(add, 'rust', M, x, 1.72, 0.07, 0.02, 0.02, 0.08);
          const len = 0.45 + rng() * 0.25, waxed = rng() < 0.5;
          if (i % 3 === 0) { // ladle
            cylBetween(add, 'rust', ...this.arr(f, x, 1.72, 0.09), ...this.arr(f, x, 1.72 - len, 0.09), 0.012);
            add('rust', G.sphere, new THREE.Matrix4().multiplyMatrices(M, mat(x, 1.68 - len, 0.1, 0, 0, 0, 0.08, 0.04, 0.08)));
          } else if (i % 3 === 1) { // tongs
            for (const s of [-1, 1]) cylBetween(add, 'rust', ...this.arr(f, x, 1.72, 0.09), ...this.arr(f, x + s * 0.04, 1.72 - len, 0.09), 0.008);
          } else { // hammer / scraper
            cylBetween(add, 'wood', ...this.arr(f, x, 1.72, 0.09), ...this.arr(f, x, 1.72 - len * 0.8, 0.09), 0.016);
            box(add, 'rust', M, x, 1.72 - len * 0.8, 0.09, 0.14, 0.05, 0.05);
          }
          if (waxed) for (let k = 0; k < 3; k++) box(add, 'wax', M, x + (rng() - 0.5) * 0.04, 1.6 - rng() * len * 0.6, 0.1, 0.03, 0.06 + rng() * 0.15, 0.03, 0, [0.9, 0.84, 0.64]);
        }
        for (let k = 0; k < 4; k++) box(add, 'wax', M, -0.7 + rng() * 1.4, 1.05 - rng() * 0.2, 0.045, 0.03, 0.1 + rng() * 0.3, 0.01, 0, [0.85, 0.8, 0.6]);
        focus = [0, 1.4, 0.15];
        break;
      }
      case 'lunchTin': {
        const z = 0.32, tint = [0.55, 0.5, 0.45];
        box(add, 'metal', M, 0, 0.06, z, 0.3, 0.11, 0.19, 0.2, tint);
        box(add, 'metal', M, -0.02, 0.17, z - 0.12, 0.3, 0.02, 0.19, 0.2, tint, -1.1); // lid hinged open
        box(add, 'wax', M, 0.02, 0.1, z, 0.22, 0.05, 0.13, 0.2, [0.95, 0.9, 0.7]); // bread in clear wax
        add('metal', G.cyl8, new THREE.Matrix4().multiplyMatrices(M, mat(0.28, 0.13, z - 0.02, 0, 0, 0, 0.045, 0.26, 0.045)), [0.35, 0.4, 0.36]);
        add('wax', G.sphere, new THREE.Matrix4().multiplyMatrices(M, mat(-0.24, 0.04, z + 0.08, 0, 0, 0, 0.04, 0.04, 0.04)), [0.9, 0.8, 0.55]);
        const p = this.local(f, 0, 0, z); puddle(add, p.x, p.z, 0.25, rng);
        focus = [0, 0.15, z];
        break;
      }
      case 'shoes': {
        const z = 0.55;
        const p = this.local(f, 0, 0, z); puddle(add, p.x, p.z, 0.5, rng);
        this.game.world.puddles?.push({ x: p.x, z: p.z, r: 0.45 });
        for (const s of [-1, 1]) {
          const x = s * 0.12, ry = s * 0.12, dark = [0.2, 0.17, 0.14];
          box(add, 'wood', M, x, 0.025, z + 0.03, 0.1, 0.05, 0.28, ry, dark);
          box(add, 'wood', M, x, 0.08, z - 0.03, 0.09, 0.08, 0.16, ry, dark);
          add('wax', G.cyl8, new THREE.Matrix4().multiplyMatrices(M, mat(x, 0.11, z - 0.03, 0, ry, 0, 0.065, 0.2, 0.08)), [0.85, 0.8, 0.6]);
          add('wax', G.disc16, new THREE.Matrix4().multiplyMatrices(M, mat(x, 0.215, z - 0.03, 0, 0, 0, 0.06, 1, 0.075)), [0.95, 0.9, 0.7]);
        }
        focus = [0, 0.15, z];
        break;
      }
      case 'tally': {
        const w = 1.3, h = 0.66, y = 1.35, o = 0.012;
        const b = this.batches.tally || (this.batches.tally = new GeoBatch());
        const P = (x, yy) => this.arr(f, x, yy, o);
        const v0 = n % 2 ? 0 : 0.5, v1 = v0 + 0.5; // first tally: top half of the canvas (41 days)
        const nx = f.out[0], nz = f.out[1];
        b.quad(P(-w / 2, y - h / 2), P(w / 2, y - h / 2), P(w / 2, y + h / 2), P(-w / 2, y + h / 2), nx, 0, nz, [0, v0, 1, v0, 1, v1, 0, v1]);
        focus = [0, 1.35, 0.05];
        break;
      }
      case 'molds': {
        const z = 0.38;
        box(add, 'wood', M, 0, 0.82, z, 1.4, 0.06, 0.6);
        for (const sx of [-0.62, 0.62]) for (const sz of [-0.24, 0.24]) box(add, 'wood', M, sx, 0.4, z + sz, 0.06, 0.8, 0.06);
        box(add, 'wood', M, 0, 0.2, z, 1.3, 0.03, 0.5, 0, [0.6, 0.55, 0.5]);
        box(add, 'rust', M, -0.15, 0.88, z, 0.86, 0.06, 0.42);
        for (let i = 0; i < 8; i++) for (let j = 0; j < 4; j++) {
          const x = -0.52 + i * 0.105, zz = z - 0.15 + j * 0.1;
          add('rust', G.cyl8o, new THREE.Matrix4().multiplyMatrices(M, mat(x, 1.03, zz, 0, 0, 0, 0.035, 0.26, 0.035)));
          if (rng() < 0.35) { const hh = 0.1 + rng() * 0.15; add('wax', G.cyl6, new THREE.Matrix4().multiplyMatrices(M, mat(x, 1.16 + hh / 2, zz, 0, 0, 0, 0.028, hh, 0.028)), [0.92, 0.88, 0.7]); }
          else box(add, 'wax', M, x, 1.19, zz, 0.004, 0.05, 0.004, 0, [0.15, 0.13, 0.1]);
        }
        for (let k = 0; k < 5; k++) { const x = 0.38 + (rng() - 0.5) * 0.4; add('wax', G.cyl6, new THREE.Matrix4().multiplyMatrices(M, mat(x, 0.88, z + (rng() - 0.5) * 0.4, Math.PI / 2, rng() * 3, 0, 0.026, 0.25, 0.026)), [0.9, 0.85, 0.66]); }
        for (let k = 0; k < 3; k++) box(add, 'wax', M, -0.5 + rng(), 0.7 - k * 0.04, z + 0.3, 0.03, 0.2 + rng() * 0.2, 0.02, 0, [0.85, 0.8, 0.6]);
        for (const sx of [-0.38, 0.38]) { const q = this.local(f, sx, 0, z); this.addCollider(q.x, q.z, 0.36); }
        focus = [0, 1.0, z];
        break;
      }
      case 'cap': {
        const z = 0.5, t = [0.32, 0.29, 0.25];
        const p = this.local(f, 0, 0, z); puddle(add, p.x, p.z, 0.4, rng);
        add('wax', G.sphere, new THREE.Matrix4().multiplyMatrices(M, mat(0, 0.03, z, 0, rng() * 3, 0, 0.14, 0.06, 0.15)), t);
        add('wax', G.cyl16, new THREE.Matrix4().multiplyMatrices(M, mat(0, 0.012, z + 0.1, 0, 0, 0, 0.12, 0.012, 0.08)), t);
        add('wax', G.disc16, new THREE.Matrix4().multiplyMatrices(M, mat(0, 0.065, z, 0, 0, 0, 0.1, 1, 0.11)), [0.95, 0.9, 0.7]);
        focus = [0, 0.1, z];
        break;
      }
      case 'chair': {
        const z = 0.5, CM = new THREE.Matrix4().multiplyMatrices(M, mat(0, 0, z, 0, (rng() - 0.5) * 0.5 + Math.PI));
        box(add, 'wood', CM, 0, 0.46, 0, 0.44, 0.04, 0.42);
        for (const sx of [-0.19, 0.19]) for (const sz of [-0.18, 0.18]) box(add, 'wood', CM, sx, 0.23, sz, 0.035, 0.46, 0.035);
        for (const sx of [-0.19, 0.19]) box(add, 'wood', CM, sx, 0.72, 0.19, 0.035, 0.52, 0.035);
        box(add, 'wood', CM, 0, 0.9, 0.19, 0.42, 0.1, 0.025);
        const cloth = [0.36, 0.33, 0.3];
        box(add, 'wax', CM, 0, 0.78, 0.21, 0.46, 0.32, 0.05, 0, cloth);       // jacket over the back
        for (const s of [-1, 1]) {                                            // sleeves bent at the elbow
          box(add, 'wax', CM, s * 0.25, 0.66, 0.12, 0.08, 0.08, 0.22, 0, cloth);
          box(add, 'wax', CM, s * 0.25, 0.56, 0.02, 0.07, 0.2, 0.07, 0, cloth);
        }
        for (let k = 0; k < 6; k++) box(add, 'wax', CM, (rng() - 0.5) * 0.4, 0.55 - rng() * 0.3, 0.23, 0.025, 0.12 + rng() * 0.25, 0.025, 0, [0.88, 0.82, 0.62]);
        const p = this.local(f, 0, 0, z); this.addCollider(p.x, p.z, 0.32);
        focus = [0, 0.6, z];
        break;
      }
    }
    const fp = this.local(f, ...focus);
    const it = this.examinable(kind, fp, n);
    this.props.push({ kind, x: fp.x, z: fp.z, it });
    this.anchors.push({ x: fp.x, y: 1.2, z: fp.z, kind });
  }

  arr(f, x, y, z) { const p = this.local(f, x, y, z); return [p.x, p.y, p.z]; }

  tallyMat() {
    const c = document.createElement('canvas'); c.width = 512; c.height = 512;
    const ctx = c.getContext('2d'), rng = makeRng(41);
    const scratch = (x0, y0, x1, y1, w) => {
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(10,8,6,0.75)'; ctx.lineWidth = w + 1.5; ctx.beginPath(); ctx.moveTo(x0 + 1.5, y0 + 1.5); ctx.lineTo(x1 + 1.5, y1 + 1.5); ctx.stroke();
      ctx.strokeStyle = 'rgba(205,195,170,0.85)'; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(x0, y0);
      const n = 6; for (let i = 1; i <= n; i++) ctx.lineTo(x0 + (x1 - x0) * i / n + (rng() - 0.5) * 2, y0 + (y1 - y0) * i / n + (rng() - 0.5) * 2);
      ctx.stroke();
    };
    for (let half = 0; half < 2; half++) {
      const top = half * 256, count = half === 0 ? 41 : 63;
      let k = 0;
      for (let row = 0; row < 3 && k < count; row++) for (let g = 0; g < 6 && k < count; g++) {
        const gx = 30 + g * 78 + (rng() - 0.5) * 8, gy = top + 40 + row * 72 + (rng() - 0.5) * 8;
        for (let s = 0; s < 4 && k < count; s++, k++) { const x = gx + s * 13; scratch(x, gy, x + (rng() - 0.5) * 6, gy + 48 + (rng() - 0.5) * 6, 3); }
        if (k < count) { scratch(gx - 6, gy + 40, gx + 50, gy + 8, 3); k++; }
      }
      if (half === 0) { scratch(150, top + 238, 240, top + 238, 2); }
    }
    ctx.font = 'italic 26px Georgia, serif'; ctx.fillStyle = 'rgba(205,195,170,0.7)';
    ctx.fillText('NO LIFT', 360, 245);
    ctx.fillText('STILL NO LIFT', 290, 500);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    return new THREE.MeshStandardMaterial({ map: tex, transparent: true, depthWrite: false, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  }

  addDrop(top) {
    if (!this.dropGeo) {
      this.dropGeo = new THREE.SphereGeometry(0.018, 6, 4); this.dropGeo.scale(1, 1.6, 1);
      this.dropMat = new THREE.MeshStandardMaterial({ color: 0xe6d6a8, roughness: 0.3, emissive: 0x3a2c10, emissiveIntensity: 0.4 });
    }
    const m = new THREE.Mesh(this.dropGeo, this.dropMat); m.position.set(top.x, top.y, top.z); this.root.add(m);
    this.drops.push({ mesh: m, x: top.x, y: top.y, z: top.z, t: this.rng() * 2, wait: 0.5 + this.rng() * 2.5 });
  }

  // ------------------------------------------------------------------ notes
  buildNotes() {
    const grid = this.game.grid, rng = this.rng, add = this.add;
    const paper = TX.paperTexture();
    const noteMat = new THREE.MeshStandardMaterial({ map: paper, roughness: 0.95, emissive: 0xffffff, emissiveMap: paper, emissiveIntensity: 0.05, side: THREE.DoubleSide });
    const noteGeo = new THREE.PlaneGeometry(0.3, 0.4).rotateX(-Math.PI / 2);
    for (const n of STORY_NOTES) {
      const c = this.resolveCell(n.cell, null, false); if (!c) continue;
      const w = grid.cellToWorld(c.x, c.z);
      const x = w.x + (rng() - 0.5) * 0.8, z = w.z + (rng() - 0.5) * 0.8;
      const m = new THREE.Mesh(noteGeo, noteMat); m.position.set(x, 0.012, z); m.rotation.y = rng() * 6; m.receiveShadow = true; this.root.add(m);
      for (let i = 0; i < 3; i++) { // a few cold candle stubs beside it
        const a = rng() * 6.28, r = 0.3 + rng() * 0.15, h = 0.05 + rng() * 0.12, t = 0.75 + rng() * 0.2;
        add('wax', G.cyl6, mat(x + Math.cos(a) * r, h / 2, z + Math.sin(a) * r, 0, 0, 0, 0.03, h, 0.03), [t, t * 0.95, t * 0.8]);
      }
      const it = { kind: 'note', id: n.id, noteId: n.id, prompt: 'Read note', position: new THREE.Vector3(x, 0.05, z), active: true, mesh: m, title: n.title, body: n.body };
      it.interact = () => this.game.world.readNote(it);
      this.notes.push(it); this.game.world.interactables.push(it);
    }
  }

  // ------------------------------------------------------------------ effigies
  buildEffigies() {
    const rng = this.rng;
    const figGeo = this.figureGeometry();
    const shell = this.shellGeometries(rng);
    const shardGeo = this.shardGeometry(rng);
    const glowTex = TX.glowTexture();
    EFFIGIES.forEach((def, i) => {
      const c = this.resolveCell(def.cell, def.wall, true); if (!c) return;
      const f = this.frame(c, (rng() - 0.5) * 0.6);
      const g = new THREE.Group(); g.name = def.id;
      g.position.set(f.bx, 0, f.bz); g.rotation.y = f.ry;
      const figMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, transparent: true, opacity: 1 });
      const figure = new THREE.Mesh(figGeo, figMat); figure.position.z = 0.5; figure.castShadow = true;
      const shellMat = new THREE.MeshStandardMaterial({ color: 0xd9c696, roughness: 0.35, transparent: true, opacity: 0.8, depthWrite: false,
        emissive: 0x6a4a1c, emissiveIntensity: 0.15, map: this.game.world.mats.wax.map });
      const sh = new THREE.Mesh(shell[i % shell.length], shellMat); sh.position.z = 0.5; sh.castShadow = true; sh.renderOrder = 2;
      const shards = new THREE.Mesh(shardGeo, this.game.world.mats.wax); shards.position.z = 0.5; shards.visible = false;
      const soul = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xffd9a0, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
      soul.position.set(0, 1.4, 0.55); soul.scale.setScalar(0.9); soul.visible = false;
      g.add(figure, sh, shards, soul);
      this.root.add(g);
      const center = this.local(f, 0, 1.2, 0.55);
      const e = {
        id: def.id, name: def.name, index: i, group: g, figure, figMat, shell: sh, shellMat, shards, soul,
        x: center.x, z: center.z, pos: new THREE.Vector3(center.x, 1.2, center.z),
        heat: 0, soft: false, freed: false, freedT: 0, noiseT: 0, heating: false, pct: -1,
        collider: this.addCollider(center.x, center.z, 0.42),
      };
      const it = {
        kind: 'effigy', id: def.id, prompt: 'A wax figure. Someone is inside', position: new THREE.Vector3(center.x, 1.25, center.z), active: true, effigy: e,
        interact: () => this.interactEffigy(e),
      };
      e.it = it;
      this.game.world.interactables.push(it);
      this.effigies.push(e);
      this.anchors.unshift({ x: center.x, y: 1.5, z: center.z, kind: 'effigy', effigy: e });
      const p = this.local(f, 0, 0, 0.5); puddle(this.add, p.x, p.z, 0.75, rng);
    });
  }

  figureGeometry() {
    const cloth = [0.2, 0.18, 0.16], skin = [0.75, 0.66, 0.55], parts = [];
    const P = (geo, m, c) => parts.push([geo, m, c]);
    for (const s of [-1, 1]) P(G.cyl8, mat(s * 0.1, 0.43, 0, 0, 0, s * 0.03, 0.075, 0.86, 0.075), cloth);
    P(G.box, mat(0, 1.12, 0.02, 0.18, 0, 0, 0.38, 0.56, 0.22), cloth);
    P(G.sphere, mat(0, 1.53, 0.12, 0, 0, 0, 0.1, 0.12, 0.11), skin);
    P(G.cyl8, mat(0, 1.42, 0.07, 0.2, 0, 0, 0.05, 0.1, 0.05), skin);
    P(G.cyl8, mat(-0.24, 1.08, 0.04, 0.1, 0, 0.1, 0.05, 0.55, 0.05), cloth);          // left arm hanging
    P(G.cyl8, mat(0.24, 1.48, 0.2, -0.95, 0, -0.25, 0.05, 0.5, 0.05), cloth);         // right arm reaching forward-up
    P(G.box, mat(0.28, 1.66, 0.44, -0.9, 0, -0.2, 0.08, 0.12, 0.03), skin);            // hand, out of the wax
    for (let k = 0; k < 4; k++) P(G.box, mat(0.25 + k * 0.022, 1.72, 0.5, -0.6, 0, 0, 0.014, 0.08, 0.014), skin); // fingers
    return mergeInto(parts);
  }

  shellGeometries(rng) {
    const out = [];
    for (let v = 0; v < 3; v++) {
      const parts = [];
      const L = (x, y, z, sx, sy, sz, rx = 0) => parts.push([G.sphere, mat(x, y, z, rx, rng() * 3, 0, sx, sy, sz)]);
      L(0, 0.25, 0, 0.46, 0.38, 0.4);
      L(0, 0.68, 0.01, 0.31, 0.5, 0.27);
      L(0, 1.13, 0.04, 0.33 + v * 0.02, 0.45, 0.25);
      L(0, 1.52, 0.08, 0.17, 0.2, 0.17);
      L(0.25, 1.45, 0.24, 0.1, 0.1, 0.24, -0.95);
      L(-0.24, 1.05, 0.03, 0.1, 0.32, 0.1);
      for (let k = 0; k < 5; k++) L((rng() - 0.5) * 0.5, 0.3 + rng() * 1.1, 0.12 + rng() * 0.12, 0.05 + rng() * 0.04, 0.12 + rng() * 0.2, 0.05); // runs of wax
      const geo = mergeInto(parts);
      // lumpy: displace along a coarse hash of the position (seams stay closed: same point, same push)
      const p = geo.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        const h = Math.sin(x * 23.1 + y * 17.3 + v) * Math.sin(z * 19.7 - y * 11.1) * 0.025;
        p.setXYZ(i, x * (1 + h * 2), y + h * 0.5, z * (1 + h * 2));
      }
      geo.computeVertexNormals();
      out.push(geo);
    }
    return out;
  }

  shardGeometry(rng) {
    const parts = [];
    for (let k = 0; k < 16; k++) {
      const a = rng() * Math.PI * 2, d = 0.25 + rng() * 0.45, s = 0.06 + rng() * 0.14, t = 0.75 + rng() * 0.2;
      parts.push([G.box, mat(Math.cos(a) * d, s * 0.3, Math.max(-0.35, Math.sin(a) * d), rng() * 3, rng() * 3, rng() * 3, s, s * 0.5, s * 0.8), [t, t * 0.94, t * 0.75]]);
    }
    return mergeInto(parts);
  }

  interactEffigy(e) {
    if (e.freed) return;
    if (e.soft) { this.breakEffigy(e); return; }
    this.game.events.emit('message', { text: e.heat > 0 ? 'Keep your light on it. The wax is giving.' : 'The wax is hard as stone, and there is a face pressed against the inside of it. Heat might soften it.', duration: 4 });
  }

  breakEffigy(e) {
    const game = this.game;
    e.freed = true; e.soft = false; e.it.active = false;
    e.shell.visible = false; e.shards.visible = true; e.soul.visible = true;
    this.freed++;
    game.progress.workersFreed = this.freed;
    game.events.emit('noise', { x: e.x, z: e.z, radius: BREAK_NOISE_RADIUS, source: 'item' });
    game.whispers?.playBreak?.(e.pos);
    game.events.emit('workerFreed', { id: e.id, freed: this.freed, total: this.effigies.length, x: e.x, z: e.z });
    const all = this.freed >= this.effigies.length;
    game.events.emit('message', {
      text: all ? 'The wax splits. The last of the night shift breathes out. Take them up in the lift.'
        : `The wax splits open. Something inside lets out a long breath. (${this.freed} / ${this.effigies.length} freed)`,
      duration: 5,
    });
    const ai = this.anchors.findIndex((a) => a.effigy === e); if (ai >= 0) this.anchors.splice(ai, 1);
  }

  // ------------------------------------------------------------------ ending
  onWon() {
    if (this.endingSent) return;
    this.endingSent = true;
    const game = this.game, total = this.effigies.length;
    const kind = total > 0 && this.freed >= total ? 'freed' : 'escaped';
    game.progress.ending = kind;
    game.events.emit('ending', { kind, workersFreed: this.freed, totalWorkers: total });
    if (kind !== 'freed') return;
    game.whispers?.playFreedEnding?.();
    const scr = document.getElementById('screen-win'); if (!scr) return;
    scr.classList.add('freed');
    const t = scr.querySelector('.end-title'), sub = scr.querySelector('.end-sub');
    if (t) t.textContent = 'THE NIGHT SHIFT CLOCKS OUT';
    if (sub) sub.textContent = 'The lift groans upward, heavier than it should be. Three shapes ride up with you, quiet as smoke. '
      + 'At the top the rain is warm, and for the first time since 1931 the candles of Ashgrove lean away from the living.';
    const stats = scr.querySelector('.stats');
    if (stats && !stats.querySelector('.story-freed')) {
      const d = document.createElement('div'); d.className = 'story-freed';
      d.innerHTML = '<span>Workers freed</span><b></b>'; d.querySelector('b').textContent = `${this.freed} / ${total}`;
      stats.appendChild(d);
    }
  }

  // ------------------------------------------------------------------ per frame (playing only)
  update(dt) {
    this.time += dt;
    const game = this.game, pl = game.player;
    if (!pl) return;
    const eye = pl.eye, fwd = pl.forward;
    for (let i = 0; i < this.effigies.length; i++) {
      const e = this.effigies[i];
      if (e.freed) { this.updateFreed(e, dt); continue; }
      let heating = false;
      if (pl.flashlightOn && !pl.isHidden && pl.battery > 0) {
        _v.subVectors(e.pos, eye); const d = _v.length();
        if (d < HEAT_RANGE && d > 0.01 && _v.dot(fwd) / d > HEAT_COS && game.grid.hasLineOfSight(eye.x, eye.z, e.x, e.z)) heating = true;
      }
      e.heating = heating;
      if (heating && !e.soft) {
        e.heat = Math.min(1, e.heat + dt / HEAT_TIME);
        e.noiseT -= dt;
        if (e.noiseT <= 0) {
          e.noiseT = 1.2 + Math.random() * 0.4;
          game.events.emit('noise', { x: e.x, z: e.z, radius: MELT_NOISE_RADIUS, source: 'item' });
          game.whispers?.playCrackle?.(e.pos, e.heat);
        }
        if (e.heat >= 1) {
          e.soft = true;
          game.events.emit('message', { text: 'The wax has gone soft and slick. Break it open. It will be loud.', duration: 4 });
        }
      }
      const pct = e.soft ? 101 : Math.floor(e.heat * 100);
      if (pct !== e.pct) {
        e.pct = pct;
        e.it.prompt = e.soft ? 'Break the wax' : pct > 0 ? `Softening the wax... ${pct}%` : 'A wax figure. Someone is inside';
      }
      const k = e.heat;
      e.shellMat.opacity = 0.8 - 0.3 * k;
      const glow = 0.15 + k * 0.5 + (heating ? 0.35 + Math.sin(this.time * 17) * 0.08 : 0);
      e.shellMat.emissiveIntensity += (glow - e.shellMat.emissiveIntensity) * Math.min(1, dt * 6);
      e.shell.scale.set(1 + k * 0.03, 1 - k * 0.07, 1 + k * 0.03);
    }
    // coat drips
    for (let i = 0; i < this.drops.length; i++) {
      const d = this.drops[i];
      if (d.wait > 0) { d.wait -= dt; d.mesh.visible = d.wait < 0.6; d.mesh.position.y = d.y - (0.6 - Math.max(0, d.wait)) * 0.02; d.t = 0; continue; }
      d.t += dt; const y = d.y - 0.012 - 4.9 * d.t * d.t;
      if (y <= 0.01) {
        d.mesh.visible = false; d.wait = 1.5 + Math.random() * 3;
        const p = pl.position; const dd = (p.x - d.x) ** 2 + (p.z - d.z) ** 2;
        if (dd < 49 && Math.random() < 0.5) game.audio?.playSfx?.('drip', { x: d.x, y: 0.1, z: d.z });
      } else d.mesh.position.y = y;
    }
  }

  updateFreed(e, dt) {
    if (e.freedT >= 5) return;
    e.freedT += dt;
    const t = e.freedT;
    const s = Math.min(1, t / 1.2), ease = s * s * (3 - 2 * s);
    e.figure.rotation.x = ease * 0.45; e.figure.position.y = -ease * 0.25;
    e.figMat.opacity = Math.max(0, 1 - Math.max(0, t - 1.2) / 3);
    e.soul.position.y = 1.4 + t * 0.45;
    e.soul.material.opacity = Math.min(1, t * 2) * Math.max(0, 1 - t / 4.5) * 0.9;
    if (t >= 5) { e.figure.visible = false; e.soul.visible = false; e.collider.on = false; }
  }

  // ------------------------------------------------------------------ debug
  debugFree(n = 3) {
    for (const e of this.effigies) { if (n <= 0) break; if (!e.freed) { e.heat = 1; e.soft = true; this.breakEffigy(e); n--; } }
    return this.freed;
  }
  debugInfo() {
    return {
      freed: this.freed, total: this.effigies.length, ending: this.game.progress.ending,
      effigies: this.effigies.map((e) => ({ id: e.id, x: +e.x.toFixed(2), z: +e.z.toFixed(2), heat: +e.heat.toFixed(2), soft: e.soft, freed: e.freed })),
      notes: this.notes.map((n) => ({ id: n.id, x: +n.position.x.toFixed(2), z: +n.position.z.toFixed(2), read: !n.active })),
      props: this.props.map((p) => ({ kind: p.kind, x: +p.x.toFixed(2), z: +p.z.toFixed(2) })),
    };
  }
}
