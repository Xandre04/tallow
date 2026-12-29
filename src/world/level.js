// Level features: per-run fuse/battery layout, the boiler room (boilers, steam, furnace glow, pipes),
// the valve puzzle (opens the annex shutter), the keypad cage (code in a note), and wax-press save points.
// Constructed before world.init() (rewrites game.grid for this run), init() after it, update(dt) while playing.
import * as THREE from 'three';
import { GeoBatch, mat, mergeInto } from './util.js';
import { G, box, cylBetween } from './props.js';
import { glowTexture, paperTexture } from './textures.js';
import { NOTES } from './notes.js';
import { pickRunLayout, runRng, seedFromUrl } from './layout.js';
import { Keypad } from '../ui/keypad.js';
import { getSaves } from '../core/saves.js';
import { isContinuing, readRun } from '../core/diskSave.js';

const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]];
const SAVE_USES = 3;
const LABELS = ['I', 'II', 'III', 'IV'];
const STEAM_N = 96;
const FUSE_GLOW = new THREE.Color(0x7dffa0);

export class Level {
  constructor(game) {
    this.game = game;
    // every run has a seed, so "Continue" can rebuild the same floor (src/core/diskSave.js)
    this.seed = seedFromUrl() ?? (isContinuing() ? readRun().seed : Math.floor(Math.random() * 4294967296));
    const rng = runRng(this.seed);
    this.rng = rng;
    const grid = game.grid;
    const lay = pickRunLayout(grid.rows, rng);
    grid.rows = lay.rows; grid.cells = lay.rows.join('');
    this.layout = lay;
    // Per-run puzzle values.
    this.code = String(1000 + Math.floor(rng() * 9000));
    const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    this.valveLabels = shuffle([0, 1, 2, 3]);            // label index painted on valve i (left to right)
    this.valveOrder = shuffle([0, 1, 2, 3]);             // valve indices in the order they must be opened
    // Solid props: boilers, presses, the shutter (until solved) and the fuse cage (until opened).
    for (const ch of ['O', 'S', 'G']) for (const c of grid.findAll(ch)) grid.extraBlocked.add(grid.index(c.x, c.z));
    this.cageFuse = lay.fuses.find(f => f.cage);
    this.shutterFuse = lay.fuses.find(f => f.shutter);
    if (this.cageFuse) grid.extraBlocked.add(grid.index(this.cageFuse.x, this.cageFuse.z));
    this.valvesSolved = false; this.valveStep = 0;
    this.cageOpen = false;
    this.saveUses = SAVE_USES; this.save = null;
    this.time = 0;
  }

  // ------------------------------------------------------------------ build
  async init() {
    const game = this.game, grid = game.grid, world = game.world;
    this.root = new THREE.Group(); this.root.name = 'level-features'; game.scene.add(this.root);
    this.H = grid.wallHeight; this.T = grid.tile;
    this.batches = new Map();
    this.glows = [];   // [x, y, z, r, g, b, kind]
    this.buildBoilerRoom();
    this.buildValves();
    this.buildShutter();
    this.buildCage();
    this.buildPresses();
    this.buildNotes();
    this.buildSteam();
    this.finishStatic();
    this.buildGlows();
    this.lockFuses();
    // Debug fuses go straight through the world (bypassing cage/shutter locks) so tests keep working.
    world.debugTakeFuse = () => { const f = world.fuses.find(x => x.active); if (!f) return null; world.takeFuse(f); return true; };
    this.keypad = new Keypad(game);
    game.events.on('playerDied', () => this.refreshDeathButton());
    this.debug = this.makeDebug();
  }

  add(m, geo, matrix, tint, uvs) {
    let b = this.batches.get(m); if (!b) { b = new GeoBatch(); this.batches.set(m, b); }
    b.add(geo, matrix, tint, uvs);
  }

  finishStatic() {
    for (const [m, b] of this.batches) {
      const geo = b.build(); if (!geo) continue;
      const mesh = new THREE.Mesh(geo, this.game.world.mats[m]);
      mesh.name = 'level-' + m; mesh.receiveShadow = true; mesh.matrixAutoUpdate = false; mesh.updateMatrix();
      this.root.add(mesh);
    }
    this.batches = null;
  }

  sfx(name, pos) { try { this.game.audio?.playSfx?.(name, pos); } catch { /* audio not ready */ } }
  say(text, duration = 3) { this.game.events.emit('message', { text, duration }); }

  buildBoilerRoom() {
    const grid = this.game.grid, T = this.T, H = this.H;
    const add = (m, g, M, t, u) => this.add(m, g, M, t, u);
    // Boilers: connected 2x2 blocks of 'O'. Upright riveted drum, firebox mouth on the open (south) side.
    const seen = new Set(); this.furnaces = [];
    const mouthMat = new THREE.MeshBasicMaterial({ color: 0xff7a2a });
    this.mouthMat = mouthMat;
    const floorGlowMat = new THREE.MeshBasicMaterial({ map: glowTexture(), color: 0xff6a20, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false });
    this.floorGlowMat = floorGlowMat;
    for (const c of grid.findAll('O')) {
      const k = grid.index(c.x, c.z); if (seen.has(k)) continue;
      const comp = [c], q = [c]; seen.add(k);
      while (q.length) { const p = q.pop(); for (const [dx, dz] of DIRS) { const n = { x: p.x + dx, z: p.z + dz }, nk = grid.index(n.x, n.z); if (grid.get(n.x, n.z) === 'O' && !seen.has(nk)) { seen.add(nk); comp.push(n); q.push(n); } } }
      let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
      for (const p of comp) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); }
      const cx = (x0 + x1 + 1) / 2 * T, cz = (z0 + z1 + 1) / 2 * T, R = Math.min(x1 - x0 + 1, z1 - z0 + 1) * T / 2 - 0.45;
      const hTop = 2.45;
      add('rust', G.cyl16, mat(cx, 0.25, cz, 0, 0, 0, R + 0.15, 0.5, R + 0.15), [0.45, 0.42, 0.4]);  // plinth
      add('rust', G.cyl16, mat(cx, 0.5 + (hTop - 0.5) / 2, cz, 0, 0, 0, R, hTop - 0.5, R), [0.62, 0.55, 0.5]);
      add('rust', G.sphere, mat(cx, hTop, cz, 0, 0, 0, R, 0.45, R), [0.55, 0.5, 0.46]);
      const band = new THREE.TorusGeometry(1, 0.035, 4, 32);
      for (const y of [0.75, 1.45, 2.15]) add('rust', band, mat(cx, y, cz, Math.PI / 2, 0, 0, R + 0.02, R + 0.02, 1), [0.35, 0.32, 0.3]);
      // flue to the ceiling + a pipe north to the header over the valves
      cylBetween(add, 'rust', cx, hTop + 0.3, cz, cx, H, cz, 0.32, G.cyl8o, [0.4, 0.38, 0.35]);
      cylBetween(add, 'rust', cx + 0.9, hTop + 0.1, cz - 0.5, cx + 0.9, 2.95, cz - 0.5, 0.11);
      const northZ = 34 * T + 0.35;
      cylBetween(add, 'rust', cx + 0.9, 2.95, cz - 0.5, cx + 0.9, 2.95, northZ, 0.11, G.cyl8o, null, 3);
      // gauge
      add('metal', G.cyl16, mat(cx - 1.1, 1.7, cz + R - 0.15, Math.PI / 2, 0, 0, 0.16, 0.06, 0.16), [0.8, 0.75, 0.6]);
      // firebox on the south face
      const fz = cz + R;
      box(add, 'rust', null, cx, 0.85, fz + 0.05, 1.3, 0.95, 0.25, 0, [0.3, 0.28, 0.26]);
      box(add, 'rust', null, cx - 0.62, 0.85, fz + 0.2, 0.08, 1.0, 0.08, 0, [0.2, 0.2, 0.2]);
      box(add, 'rust', null, cx + 0.62, 0.85, fz + 0.2, 0.08, 1.0, 0.08, 0, [0.2, 0.2, 0.2]);
      // open door, hinged and swung aside
      box(add, 'rust', null, cx + 0.95, 0.85, fz + 0.45, 0.06, 0.75, 0.6, 0.0, [0.35, 0.3, 0.28]);
      const mouth = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 0.6), mouthMat);
      mouth.position.set(cx, 0.85, fz + 0.19); this.root.add(mouth);
      for (let i = 0; i < 5; i++) box(add, 'rust', null, cx - 0.4 + i * 0.2, 0.85, fz + 0.2, 0.03, 0.6, 0.03, 0, [0.12, 0.1, 0.1]); // grate bars
      const fg = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 3.2).rotateX(-Math.PI / 2), floorGlowMat);
      fg.position.set(cx, 0.02, fz + 1.5); fg.renderOrder = 2; this.root.add(fg);
      this.glows.push([cx, 0.9, fz + 0.35, 1, 0.45, 0.12, 'furnace']);
      this.furnaces.push({ x: cx, z: cz, top: hTop + 0.4, R, mouth: new THREE.Vector3(cx, 0.9, fz + 0.7) });
    }
    // One furnace light (no shadows, fixed count) that sits at the furnace nearest the player.
    this.furnaceLight = new THREE.PointLight(0xff6a20, 0, 11, 2);
    this.furnaceLight.castShadow = false;
    this.root.add(this.furnaceLight);
    // Pipe header along the north wall over the valves, plus a lower run along the south wall.
    const vs = grid.findAll('V');
    if (vs.length) {
      const zN = 34 * T + 0.3, xa = 17 * T + 0.2, xb = 35 * T - 0.2;
      cylBetween(add, 'rust', xa, 2.75, zN, xb, 2.75, zN, 0.14, G.cyl8o, [0.55, 0.45, 0.4], 6);
      cylBetween(add, 'rust', xa, 2.4, zN + 0.12, xb, 2.4, zN + 0.12, 0.07, G.cyl8o, [0.5, 0.45, 0.42], 6);
      for (let x = xa + 1.5; x < xb; x += 3) add('rust', G.cyl8, mat(x, 2.75, zN, 0, 0, Math.PI / 2, 0.19, 0.07, 0.19));
      const zS = 42 * T - 0.3;
      cylBetween(add, 'rust', 17 * T + 0.2, 0.45, zS, 34 * T - 0.5, 0.45, zS, 0.12, G.cyl8o, [0.5, 0.45, 0.4], 6);
      cylBetween(add, 'rust', 17 * T + 0.2, 2.6, zS, 35 * T - 0.2, 2.6, zS, 0.1, G.cyl8o, [0.5, 0.45, 0.4], 6);
    }
  }

  buildValves() {
    const grid = this.game.grid, T = this.T, game = this.game;
    const add = (m, g, M, t, u) => this.add(m, g, M, t, u);
    const cells = grid.findAll('V').sort((a, b) => a.x - b.x);
    this.valves = [];
    const wheelGeo = mergeInto([
      [new THREE.TorusGeometry(0.27, 0.03, 6, 22), new THREE.Matrix4()],
      [G.cyl8, mat(0, 0, 0, Math.PI / 2, 0, 0, 0.05, 0.08, 0.05)],
      ...[0, 1, 2, 3].map(i => [G.box, mat(0, 0, 0, 0, 0, i * Math.PI / 4, 0.54, 0.025, 0.025)]),
    ]);
    const wheelMat = new THREE.MeshStandardMaterial({ color: 0x52170f, roughness: 0.7, metalness: 0.3, vertexColors: true });
    // Numbered tags: one atlas texture, 4 cells.
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 64;
    const ctx = cv.getContext('2d');
    LABELS.forEach((l, i) => {
      ctx.fillStyle = '#b08d4a'; ctx.fillRect(i * 64 + 4, 6, 56, 52);
      ctx.strokeStyle = '#3a2a10'; ctx.lineWidth = 3; ctx.strokeRect(i * 64 + 8, 10, 48, 44);
      ctx.fillStyle = '#20160a'; ctx.font = 'bold 30px Georgia, serif'; ctx.textAlign = 'center'; ctx.fillText(l, i * 64 + 32, 43);
    });
    const tagTex = new THREE.CanvasTexture(cv); tagTex.colorSpace = THREE.SRGBColorSpace;
    const tagParts = [];
    cells.forEach((c, i) => {
      const x = (c.x + 0.5) * T, zw = c.z * T; // wall face is the north boundary of the cell
      const label = this.valveLabels[i];
      // stem + body + riser into the header
      cylBetween(add, 'rust', x, 1.35, zw, x, 1.35, zw + 0.36, 0.045, G.cyl8);
      box(add, 'rust', null, x, 1.35, zw + 0.12, 0.26, 0.3, 0.22, 0, [0.5, 0.45, 0.4]);
      cylBetween(add, 'rust', x, 0, zw + 0.12, x, 1.2, zw + 0.12, 0.08, G.cyl8o, [0.5, 0.45, 0.4]);
      cylBetween(add, 'rust', x, 1.5, zw + 0.12, x, 2.75, zw + 0.12, 0.08, G.cyl8o, [0.5, 0.45, 0.4]);
      const wheel = new THREE.Mesh(wheelGeo, wheelMat);
      wheel.position.set(x, 1.35, zw + 0.38); this.root.add(wheel);
      const g = new THREE.PlaneGeometry(0.3, 0.3);
      const uv = g.attributes.uv; for (let k = 0; k < uv.count; k++) uv.setX(k, (label + uv.getX(k)) / 4);
      tagParts.push([g, mat(x, 1.92, zw + 0.02)]);
      const v = { i, label, cell: c, wheel, turned: false, angle: 0, target: 0, pos: new THREE.Vector3(x, 1.35, zw + 0.38) };
      const it = { kind: 'valve', prompt: `Turn valve ${LABELS[label]}`, position: v.pos, active: true, valve: v };
      it.interact = () => this.turnValve(i);
      v.it = it;
      this.valves.push(v); game.world.interactables.push(it);
    });
    if (tagParts.length) {
      const tags = new THREE.Mesh(mergeInto(tagParts), new THREE.MeshStandardMaterial({ map: tagTex, roughness: 0.6, metalness: 0.3, vertexColors: true }));
      this.root.add(tags);
    }
  }

  turnValve(i) {
    const v = this.valves[i]; if (!v || this.valvesSolved) return;
    if (v.turned) { this.say('That valve is already open.', 2); return; }
    v.turned = true; v.target -= Math.PI * 3; v.it.prompt = 'Open';
    this.sfx('creak', v.pos);
    this.game.events.emit('noise', { x: v.pos.x, z: v.pos.z, radius: 4, source: 'valve' });
    this.burstSteam(i, 6);
    if (this.valveOrder[this.valveStep] === i) {
      this.valveStep++;
      if (this.valveStep >= this.valves.length) this.setValvesSolved(true);
      else this.say('The valve groans open. Pressure hisses in the pipes.', 2.5);
    } else {
      // Wrong order: the pipes hammer (loud; the monster hears it) and every valve spins shut.
      this.valveStep = 0;
      this.sfx('slam', { x: v.pos.x, y: 2.6, z: v.pos.z });
      this.sfx('groan', { x: v.pos.x + 4, y: 2.6, z: v.pos.z });
      this.game.events.emit('noise', { x: v.pos.x, z: v.pos.z, radius: 30, source: 'pipes' });
      if (this.game.player) this.game.player.shake = Math.max(this.game.player.shake || 0, 0.8);
      for (let k = 0; k < this.valves.length; k++) this.burstSteam(k, 10);
      this.say('The pipes hammer like a gong. Every valve spins shut.', 3.5);
      this.resetValves();
    }
  }

  resetValves() {
    for (const v of this.valves) { if (v.turned) { v.turned = false; v.target = 0; } v.it.prompt = `Turn valve ${LABELS[v.label]}`; }
  }

  setValvesSolved(solved, instant = false) {
    const grid = this.game.grid;
    this.valvesSolved = solved;
    for (const v of this.valves) {
      v.turned = solved; v.target = solved ? -Math.PI * 3 : 0; if (instant) { v.angle = v.target; v.wheel.rotation.z = v.angle; }
      v.it.active = !solved; v.it.prompt = `Turn valve ${LABELS[v.label]}`;
    }
    if (!solved) this.valveStep = 0;
    for (const s of this.shutters) {
      const k = grid.index(s.cell.x, s.cell.z);
      if (solved) grid.extraBlocked.delete(k); else grid.extraBlocked.add(k);
      s.target = solved ? 1 : 0; if (instant) s.open = s.target;
    }
    this.updateFuseLocks();
    if (solved && !instant) {
      const s = this.shutters[0];
      if (s) { this.sfx('groan', s.pos); this.sfx('thud', s.pos); }
      this.say('A shutter grinds open somewhere in the boiler room.', 3.5);
    }
  }

  buildShutter() {
    const grid = this.game.grid, T = this.T, H = this.H;
    const add = (m, g, M, t, u) => this.add(m, g, M, t, u);
    this.shutters = [];
    // Corrugated slats, one dynamic mesh per shutter; it rolls up into the housing.
    const parts = [];
    for (let y = 0.1; y < H - 0.2; y += 0.12) parts.push([G.box, mat(0, y, 0, 0, 0, 0, 0.06, 0.1, T - 0.2), [0.55, 0.5, 0.45]]);
    const geo = mergeInto(parts);
    for (const c of grid.findAll('G')) {
      // passage direction: along x if the cells east/west are open
      const alongX = !grid.blocksSight(c.x - 1, c.z) && !grid.blocksSight(c.x + 1, c.z);
      const w = grid.cellToWorld(c.x, c.z);
      const px = alongX ? c.x * T + 0.3 : w.x, pz = alongX ? w.z : c.z * T + 0.3;
      const m = new THREE.Mesh(geo, this.game.world.mats.metal);
      m.position.set(px, 0, pz); if (!alongX) m.rotation.y = Math.PI / 2; m.castShadow = false; m.receiveShadow = true;
      this.root.add(m);
      box(add, 'rust', null, px, H - 0.25, pz, alongX ? 0.5 : T, 0.5, alongX ? T : 0.5, 0, [0.4, 0.38, 0.35]);
      // hazard paint on the floor in front
      box(add, 'rust', null, px - (alongX ? 0.6 : 0), 0.005, pz - (alongX ? 0 : 0.6), alongX ? 0.2 : T - 0.4, 0.01, alongX ? T - 0.4 : 0.2, 0, [0.9, 0.7, 0.1]);
      this.shutters.push({ cell: c, mesh: m, open: 0, target: 0, pos: new THREE.Vector3(px, 1.5, pz) });
    }
  }

  buildCage() {
    const game = this.game, grid = game.grid, T = this.T;
    const add = (m, g, M, t, u) => this.add(m, g, M, t, u);
    const f = this.cageFuse; if (!f) return;
    const cx = (f.x + 0.5) * T, cz = (f.z + 0.5) * T, top = 2.5;
    const open = (x, z) => !grid.blocksSight(x, z) && grid.get(x, z) !== 'C';
    let door = -1, best = -1;
    DIRS.forEach(([dx, dz], i) => {
      if (!open(f.x + dx, f.z + dz)) return;
      let d = 0; while (d < 5 && open(f.x + dx * (d + 1), f.z + dz * (d + 1))) d++;
      if (d > best) { best = d; door = i; }
    });
    const tint = [0.45, 0.42, 0.38];
    const bars = (M, parts) => {
      for (let o = -1.42; o <= 1.43; o += 0.16) parts ? parts.push([G.box, mat(o, top / 2, 0, 0, 0, 0, 0.022, top, 0.022), tint]) : box(add, 'rust', M, o, top / 2, 0, 0.022, top, 0.022, 0, tint);
      for (const y of [0.08, 1.25, top]) parts ? parts.push([G.box, mat(0, y, 0, 0, 0, 0, 2.9, 0.05, 0.05), tint]) : box(add, 'rust', M, 0, y, 0, 2.9, 0.05, 0.05, 0, tint);
    };
    DIRS.forEach(([dx, dz], i) => {
      if (i === door || !open(f.x + dx, f.z + dz)) return;
      bars(mat(cx + dx * 1.42, 0, cz + dz * 1.42, 0, Math.atan2(dx, dz)));
    });
    for (const sx of [-1.42, 1.42]) for (const sz of [-1.42, 1.42]) box(add, 'rust', null, cx + sx, top / 2, cz + sz, 0.07, top, 0.07, 0, tint);
    for (let o = -1.4; o <= 1.41; o += 0.35) box(add, 'rust', null, cx + o, top, cz, 0.03, 0.03, 2.9, 0, tint);
    // gate: portcullis that lifts into the ceiling
    const [dx, dz] = DIRS[door < 0 ? 2 : door];
    const parts = []; bars(null, parts);
    const gate = new THREE.Mesh(mergeInto(parts), game.world.mats.rust);
    gate.position.set(cx + dx * 1.42, 0, cz + dz * 1.42); gate.rotation.y = Math.atan2(dx, dz);
    this.root.add(gate);
    // keypad on a post beside the gate
    const rx = dz, rz = -dx;
    const kx = cx + dx * 1.55 + rx * 1.25, kz = cz + dz * 1.55 + rz * 1.25;
    box(add, 'rust', null, kx, 0.6, kz, 0.07, 1.2, 0.07, 0, tint);
    box(add, 'metal', null, kx, 1.3, kz, 0.2, 0.28, 0.2, Math.atan2(dx, dz), [0.35, 0.35, 0.33]);
    const kp = new THREE.Vector3(kx + dx * 0.11, 1.3, kz + dz * 0.11);
    this.glows.push([kp.x, kp.y + 0.09, kp.z, 0.35, 0.05, 0.03, 'led']);
    this.cage = { gate, open: 0, target: 0, cell: { x: f.x, z: f.z }, keypadPos: kp, ledIndex: this.glows.length - 1 };
    const it = { kind: 'keypad', prompt: 'Use keypad', position: kp, active: true };
    it.interact = () => this.keypad.open({ title: 'Store cage lock', onSubmit: (c) => this.tryCode(c) });
    this.cage.it = it;
    game.world.interactables.push(it);
  }

  tryCode(code) {
    if (this.cageOpen) return true;
    if (code === this.code) { this.setCageOpen(true); return true; }
    this.sfx('flashlightDead');
    return false;
  }

  setCageOpen(open, instant = false) {
    const grid = this.game.grid, c = this.cage; if (!c) return;
    this.cageOpen = open;
    const k = grid.index(c.cell.x, c.cell.z);
    if (open) grid.extraBlocked.delete(k); else grid.extraBlocked.add(k);
    c.target = open ? 1 : 0; if (instant) c.open = c.target;
    c.it.active = !open;
    if (this.glowPts) { const gc = this.glowPts.geometry.attributes.color; if (open) gc.setXYZ(c.ledIndex, 0.04, 0.35, 0.1); else gc.setXYZ(c.ledIndex, 0.35, 0.05, 0.03); gc.needsUpdate = true; }
    this.updateFuseLocks();
    if (open && !instant) { this.sfx('lockerOpen', c.keypadPos); this.say('The lock clacks. The cage gate rattles up.', 3); }
  }

  buildPresses() {
    const game = this.game, grid = game.grid, T = this.T;
    const add = (m, g, M, t, u) => this.add(m, g, M, t, u);
    this.presses = [];
    const screwParts = [[G.cyl8, mat(0, 0, 0, 0, 0, 0, 0.06, 1.0, 0.06), [0.5, 0.48, 0.45]]];
    for (let i = 0; i < 4; i++) screwParts.push([G.box, mat(0, 0.55, 0, 0, i * Math.PI / 4, 0, 1.3, 0.05, 0.05), [0.45, 0.4, 0.35]]);
    screwParts.push([G.sphere, mat(0.65, 0.55, 0, 0, 0, 0, 0.06, 0.06, 0.06)], [G.sphere, mat(-0.65, 0.55, 0, 0, 0, 0, 0.06, 0.06, 0.06)]);
    const screwGeo = mergeInto(screwParts);
    const platenGeo = mergeInto([[G.box, mat(0, 0, 0, 0, 0, 0, 0.9, 0.12, 0.7), [0.4, 0.38, 0.36]]]);
    grid.findAll('S').forEach((c, i) => {
      let fd = 2, depth = -1;
      DIRS.forEach(([dx, dz], k) => {
        if (!grid.isWalkable(c.x + dx, c.z + dz)) return;
        let d = 0; while (d < 5 && grid.isWalkable(c.x + dx * (d + 1), c.z + dz * (d + 1))) d++;
        if (d > depth) { depth = d; fd = k; }
      });
      const [dx, dz] = DIRS[fd];
      const w = grid.cellToWorld(c.x, c.z);
      const M = mat(w.x - dx * 0.4, 0, w.z - dz * 0.4, 0, Math.atan2(dx, dz));
      box(add, 'rust', M, 0, 0.3, 0, 1.6, 0.6, 1.1, 0, [0.4, 0.37, 0.34]);         // bed
      box(add, 'wood', M, 0, 0.66, 0, 1.4, 0.12, 0.95, 0, [0.6, 0.5, 0.4]);        // tray
      box(add, 'wax', M, 0, 0.77, 0, 0.8, 0.1, 0.6, 0, [0.95, 0.85, 0.55]);        // wax block
      for (const sx of [-0.7, 0.7]) box(add, 'rust', M, sx, 1.3, 0, 0.16, 2.0, 0.22, 0, [0.35, 0.33, 0.3]); // columns
      box(add, 'rust', M, 0, 2.35, 0, 1.75, 0.3, 0.3, 0, [0.35, 0.33, 0.3]);       // crown
      box(add, 'wood', M, 0, 0.05, 0.6, 1.8, 0.1, 0.4, 0, [0.5, 0.42, 0.33]);      // step
      const origin = new THREE.Vector3(0, 0, 0).applyMatrix4(M);
      const screw = new THREE.Mesh(screwGeo, game.world.mats.rust); screw.position.set(origin.x, 2.0, origin.z); this.root.add(screw);
      const platen = new THREE.Mesh(platenGeo, game.world.mats.rust); platen.position.set(origin.x, 1.35, origin.z); platen.rotation.y = Math.atan2(dx, dz); this.root.add(platen);
      const pos = new THREE.Vector3(w.x + dx * 0.55, 1.0, w.z + dz * 0.55);
      this.glows.push([origin.x + dx * 0.4, 0.95, origin.z + dz * 0.4, 0.3, 0.21, 0.09, 'press']);
      const stand = new THREE.Vector3(w.x + dx * 2.3, 0, w.z + dz * 2.3);
      const p = { i, cell: c, screw, platen, anim: 0, pos, stand, glow: this.glows.length - 1 };
      const it = { kind: 'press', prompt: '', position: pos, active: true, press: p };
      it.interact = () => this.usePress(p);
      p.it = it; this.presses.push(p); game.world.interactables.push(it);
    });
    this.updatePressPrompts();
  }

  updatePressPrompts() {
    for (const p of this.presses) p.it.prompt = this.saveUses > 0 ? `Press your progress into the wax (${this.saveUses} left)` : 'The wax press is spent';
  }

  usePress(p) {
    const game = this.game;
    if (this.saveUses <= 0) { this.say('No wax left to press. The plate is cracked through.', 3); return; }
    if (game.enemy?.state === 'chase') { this.say('Not now. It is too close.', 2); return; }
    this.saveUses--;
    this.save = this.snapshot(p);
    p.anim = 0.0001;
    this.sfx('creak', p.pos); this.sfx('thud', p.pos);
    game.events.emit('noise', { x: p.pos.x, z: p.pos.z, radius: 6, source: 'press' });
    game.events.emit('gameSaved', { uses: this.saveUses });
    this.updatePressPrompts();
    this.say(`Your progress is pressed into the wax. (${this.saveUses} ${this.saveUses === 1 ? 'impression' : 'impressions'} left)`, 3.5);
  }

  buildNotes() {
    const game = this.game, grid = game.grid, T = this.T;
    const fill = (key, vals) => {
      const n = NOTES.find(x => x.key === key) || { title: '', body: '' };
      let body = n.body; for (const [k, v] of Object.entries(vals)) body = body.split(`{${k}}`).join(v);
      return { title: n.title, body };
    };
    const order = this.valveOrder.map(i => LABELS[this.valveLabels[i]]);
    this.notesText = {
      code: fill('cageCode', { CODE: this.code.split('').join(' ') }),
      valves: fill('valveOrder', { ORDER: order.join(' - ') }),
    };
    this.puzzleNotes = [];
    // the code chit on the floor
    const [nx, nz] = this.layout.codeNote;
    const w = grid.cellToWorld(nx, nz);
    const paper = paperTexture();
    const noteMat = new THREE.MeshStandardMaterial({ map: paper, roughness: 0.95, emissive: 0xffffff, emissiveMap: paper, emissiveIntensity: 0.05, side: THREE.DoubleSide });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(0.22, 0.3).rotateX(-Math.PI / 2), noteMat);
    m.position.set(w.x - 0.5, 0.012, w.z + 0.4); m.rotation.y = 0.7; this.root.add(m);
    this.addNoteIt('code', new THREE.Vector3(m.position.x, 0.05, m.position.z), 'Read note');
    // the valve order chalked on the tunnel wall (south face of the tunnel, cell (6, 36))
    const sx = 6.5 * T, sz = 37 * T - 0.015;
    const cv = document.createElement('canvas'); cv.width = 512; cv.height = 256;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = 'rgba(225,215,180,0.85)'; ctx.textAlign = 'center';
    ctx.font = 'bold 34px Georgia, serif'; ctx.save(); ctx.translate(256, 70); ctx.rotate(-0.04); ctx.fillText('BOILER VALVES — IN ORDER', 0, 0); ctx.restore();
    ctx.font = 'bold 92px Georgia, serif'; ctx.fillStyle = 'rgba(235,205,120,0.9)';
    ctx.save(); ctx.translate(256, 180); ctx.rotate(0.03); ctx.fillText(order.join('  '), 0, 0); ctx.restore();
    ctx.strokeStyle = 'rgba(235,205,120,0.7)'; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(60, 210); ctx.lineTo(452, 204); ctx.stroke();
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
    const decal = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 1.2), new THREE.MeshStandardMaterial({ map: tex, transparent: true, depthWrite: false, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2 }));
    decal.position.set(sx, 1.6, sz); decal.rotation.y = Math.PI; decal.renderOrder = 1; this.root.add(decal);
    this.addNoteIt('valves', new THREE.Vector3(sx, 1.5, sz - 0.05), 'Read the scrawl');
  }

  addNoteIt(which, position, prompt) {
    const it = { kind: 'note', prompt, position, active: true, puzzleNote: which };
    it.interact = () => {
      const n = this.notesText[which];
      it.read = true;
      this.sfx('note');
      this.game.ui?.showNote?.(n.title, n.body);
    };
    this.puzzleNotes.push(it); this.game.world.interactables.push(it);
  }

  buildSteam() {
    // Emitters: valve stems, boiler tops, a few leaking joints on the header.
    const T = this.T;
    this.emitters = [];
    for (const v of this.valves) this.emitters.push({ x: v.pos.x + 0.15, y: 1.5, z: v.pos.z - 0.25, rate: 0.6 });
    for (const f of this.furnaces) this.emitters.push({ x: f.x + 0.4, y: f.top, z: f.z, rate: 2.2 });
    for (const [x, z] of [[24.2, 34.15], [31.5, 34.15], [19.5, 41.85], [29.5, 41.85]]) this.emitters.push({ x: x * T, y: z < 40 ? 2.75 : 2.6, z: z * T, rate: 1.4 });
    const pos = new Float32Array(STEAM_N * 3), col = new Float32Array(STEAM_N * 4);
    this.steam = { age: new Float32Array(STEAM_N).fill(9), life: new Float32Array(STEAM_N).fill(1), vel: new Float32Array(STEAM_N * 3), next: 0, acc: new Float32Array(this.emitters.length) };
    for (let i = 0; i < STEAM_N; i++) pos[i * 3 + 1] = -50;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 4));
    this.steamPts = new THREE.Points(g, new THREE.PointsMaterial({ size: 1.3, map: glowTexture(), vertexColors: true, transparent: true, depthWrite: false, sizeAttenuation: true }));
    this.steamPts.frustumCulled = false; this.steamPts.renderOrder = 3;
    this.root.add(this.steamPts);
  }

  spawnSteam(e, speed = 1) {
    const s = this.steam, i = s.next; s.next = (s.next + 1) % STEAM_N;
    const p = this.steamPts.geometry.attributes.position.array;
    p[i * 3] = e.x; p[i * 3 + 1] = e.y; p[i * 3 + 2] = e.z;
    s.vel[i * 3] = (Math.random() - 0.5) * 0.5 * speed; s.vel[i * 3 + 1] = (0.35 + Math.random() * 0.4) * speed; s.vel[i * 3 + 2] = (Math.random() - 0.5) * 0.5 * speed + (e.z % 3 < 1.5 ? 0.25 : -0.25) * speed;
    s.age[i] = 0; s.life[i] = 2 + Math.random() * 1.8;
  }

  burstSteam(valveIndex, n) {
    const e = this.emitters?.[valveIndex]; if (!e) return;
    for (let k = 0; k < n; k++) this.spawnSteam(e, 2.2);
  }

  buildGlows() {
    const n = this.glows.length; if (!n) return;
    const pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
    this.glows.forEach((g, i) => { pos.set([g[0], g[1], g[2]], i * 3); col.set([g[3], g[4], g[5]], i * 3); });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.glowPts = new THREE.Points(geo, new THREE.PointsMaterial({ size: 1.2, map: glowTexture(), vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.glowPts.frustumCulled = false; this.glowPts.renderOrder = 3;
    this.root.add(this.glowPts);
  }

  lockFuses() {
    const world = this.game.world, grid = this.game.grid;
    this.fuseLocks = [];
    for (const f of world.fuses) {
      const c = grid.worldToCell(f.position.x, f.position.z);
      let locked = null, msg = '';
      if (this.cageFuse && c.x === this.cageFuse.x && c.z === this.cageFuse.z) { locked = () => !this.cageOpen; msg = 'The fuse is locked inside the cage.'; }
      else if (this.shutterFuse && c.x === this.shutterFuse.x && c.z === this.shutterFuse.z) { locked = () => !this.valvesSolved; msg = 'The shutter is down.'; }
      if (!locked) continue;
      const take = f.interact;
      f.interact = () => { if (locked()) { this.say(msg, 2.5); return; } take(); };
      this.fuseLocks.push({ f, locked });
    }
    this.updateFuseLocks();
  }

  updateFuseLocks() {
    for (const l of this.fuseLocks || []) l.f.prompt = l.locked() ? 'Locked away' : 'Take fuse';
  }

  // ------------------------------------------------------------------ save / restore
  snapshot(press) {
    const g = this.game, w = g.world, p = g.player;
    const at = press ? press.stand : p.position;
    const r = g.grid.resolveCircle(at.x, at.z, 0.4);
    return {
      fuses: g.progress.fuses, notesRead: g.progress.notesRead,
      fuseActive: w.fuses.map(f => f.active), batteryActive: w.batteries.map(b => b.active), noteActive: w.notes.map(n => n.active),
      valvesSolved: this.valvesSolved, cageOpen: this.cageOpen,
      x: r.x, z: r.z, yaw: press ? Math.atan2(press.pos.x - r.x, press.pos.z - r.z) + Math.PI : p.yaw,
      battery: p.battery, flashlightOn: p.flashlightOn,
      systems: getSaves(g).saveAll(), // items, doors, story, lamps, sanity, enemy phase, scares, trails (src/core/saves.js)
    };
  }

  restore(fromPause = false) {
    const s = this.save, g = this.game;
    if (!s || (g.state !== 'dead' && !(fromPause && g.state === 'paused') && !g.debugMode)) return false;
    const w = g.world, p = g.player;
    // world items
    const gc = w.pickupGlow.geometry.attributes.color;
    w.fuses.forEach((f, i) => {
      f.active = s.fuseActive[i]; f.mesh.visible = f.active;
      if (f.active) gc.setXYZ(f.id, FUSE_GLOW.r * 0.5, FUSE_GLOW.g * 0.5, FUSE_GLOW.b * 0.5); else gc.setXYZ(f.id, 0, 0, 0);
    });
    w.batteries.forEach((b, i) => {
      b.active = s.batteryActive[i]; b.mesh.visible = b.active;
      if (b.active) gc.setXYZ(w.fuses.length + b.id, 0.08, 0.1, 0.12); else gc.setXYZ(w.fuses.length + b.id, 0, 0, 0);
    });
    gc.needsUpdate = true;
    w.notes.forEach((n, i) => { n.active = s.noteActive[i]; n.mesh.visible = n.active; });
    g.progress.fuses = s.fuses; g.progress.notesRead = s.notesRead; g.progress.endTime = 0;
    if (s.fuses < g.progress.totalFuses && w.liftPowered) {
      w.liftPowered = false; w.liftOpen = 0; if (w.liftGate) w.liftGate.scale.x = 1;
      w.liftIndicator?.material.color.set(0x400806); w.carBulb?.material.color.set(0x0c0a08);
      gc.setXYZ(gc.count - 1, 0.25, 0.02, 0.01); gc.needsUpdate = true;
    }
    w.updateFusePanel();
    this.setValvesSolved(s.valvesSolved, true);
    this.setCageOpen(s.cageOpen, true);
    // player
    const wasHidden = p.isHidden;
    p.position.set(s.x, 0, s.z); p.yaw = s.yaw; p.pitch = 0; p.velocity.set(0, 0, 0); p.speed = 0;
    p.isHidden = false; p.hiddenIn = null; p.isCrouching = false; p.isSprinting = false; p.hideCooldown = 0;
    p.stamina = 1; p.exhausted = false; p.noise = 0; p.shake = 0; p.deathTime = 0; p.eyeHeight = 1.65; p.motion.reset(); p.melee.stop(); p.body.reset();
    p.battery = s.battery; p.flashlightOn = s.flashlightOn && s.battery > 0;
    if (wasHidden) g.events.emit('hide', { hidden: false, locker: null });
    getSaves(g).restoreAll(s.systems);
    this.resetEnemy();
    g.input.endFrame();
    g.setState('playing');
    g.input.lock();
    g.events.emit('saveRestored', {});
    this.say('You come to beside the wax press. Your heart will not slow down.', 4);
    return true;
  }

  /** Put the monster back on patrol at a far waypoint, senses off for a few seconds. */
  resetEnemy() {
    const g = this.game, e = g.enemy, b = e?.brain; if (!b) return;
    const p = g.player.position;
    const wps = b.waypoints.slice().sort((a, c) => Math.hypot(c.x - p.x, c.z - p.z) - Math.hypot(a.x - p.x, a.z - p.z));
    const far = wps.slice(0, 3); const wp = far[Math.floor(Math.random() * far.length)] || wps[0];
    if (wp) e.position.set(wp.x, 0, wp.z);
    e.dying = false; e.deathT = 0; e.deathScared = false; e.deathLift = 0;
    b.killed = false; b.killCd = 0; b.awareness = 0; b.cooldown = 0; b.lockerKill = null; b.speed = 0;
    b.stimT = b.t - 99; b.stimPlayer = false; b.lastDetectT = b.t - 99; b.lastChaseLosT = b.t - 99; b.beamTime = 0;
    b.lastKnown = { x: e.position.x, z: e.position.z }; b.progAnchor = { x: e.position.x, z: e.position.z }; b.progT = 0;
    b.setState('patrol');
    b.path = null; b.goal = null; b.lookTime = 0; b.pause = 0; b.replanCd = 0;
    b.grace = 12;
    e.moves?.reset(); if (e.mesh) e.mesh.position.y = 0;
    e.syncMesh?.();
    e.updateDistance?.();
  }

  buildDeathButton() {
    const nav = document.querySelector('#screen-death .buttons');
    if (!nav) return;
    const btn = document.createElement('button');
    btn.id = 'btn-press'; btn.className = 'btn'; btn.textContent = 'Return to the wax press'; btn.style.display = 'none';
    btn.addEventListener('click', () => { this.game.ui?.sfx?.(); this.restore(); });
    nav.insertBefore(btn, nav.firstChild);
    this.deathBtn = btn;
  }

  refreshDeathButton() { if (!this.deathBtn) this.buildDeathButton(); if (this.deathBtn) this.deathBtn.style.display = this.save ? '' : 'none'; }

  // ------------------------------------------------------------------ per frame
  update(dt) {
    this.time += dt; const t = this.time;
    // valve wheels
    for (const v of this.valves) {
      if (v.angle === v.target) continue;
      const d = v.target - v.angle, step = (v.target === 0 ? 9 : 4) * dt;
      v.angle = Math.abs(d) <= step ? v.target : v.angle + Math.sign(d) * step;
      v.wheel.rotation.z = v.angle;
    }
    for (const s of this.shutters) {
      if (s.open !== s.target) s.open = s.target > s.open ? Math.min(s.target, s.open + dt / 2.5) : Math.max(s.target, s.open - dt / 1.2);
      s.mesh.position.y = s.open * (this.H - 0.35);
    }
    if (this.cage) {
      const c = this.cage;
      if (c.open !== c.target) c.open = c.target > c.open ? Math.min(1, c.open + dt / 1.6) : Math.max(0, c.open - dt / 0.8);
      c.gate.position.y = c.open * 2.35;
    }
    for (const p of this.presses) {
      if (!(p.anim > 0)) continue;
      p.anim += dt; const u = Math.min(1, p.anim / 2.2), k = Math.sin(Math.PI * u);
      p.screw.rotation.y = u * Math.PI * 4; p.platen.position.y = 1.35 - k * 0.5; p.screw.position.y = 2.0 - k * 0.5;
      if (u >= 1) p.anim = 0;
    }
    // furnace flicker
    const f = 0.75 + 0.15 * Math.sin(t * 7.3) + 0.1 * Math.sin(t * 17.1 + 1.3) + 0.05 * Math.sin(t * 41.0);
    this.mouthMat.color.setRGB(1.0 * f + 0.1, 0.42 * f, 0.12 * f);
    this.floorGlowMat.opacity = 0.32 + 0.18 * f;
    if (this.glowPts) {
      const gc = this.glowPts.geometry.attributes.color;
      for (let i = 0; i < this.glows.length; i++) if (this.glows[i][6] === 'furnace') gc.setXYZ(i, f, 0.45 * f, 0.12 * f);
      gc.needsUpdate = true;
    }
    const pp = this.game.player.position;
    let best = null, bd = 1e9;
    for (const fu of this.furnaces) { const d = Math.hypot(fu.mouth.x - pp.x, fu.mouth.z - pp.z); if (d < bd) { bd = d; best = fu; } }
    if (best) { this.furnaceLight.position.copy(best.mouth); this.furnaceLight.intensity = bd < 30 ? 22 * f : 0; }
    // steam (only simulated when the player is near the boiler room)
    if (pp.z > 90) {
      const s = this.steam;
      for (let e = 0; e < this.emitters.length; e++) {
        s.acc[e] += dt * this.emitters[e].rate * (0.6 + 0.8 * Math.max(0, Math.sin(t * 0.7 + e * 1.7)));
        while (s.acc[e] >= 1) { s.acc[e] -= 1; this.spawnSteam(this.emitters[e]); }
      }
    }
    const pa = this.steamPts.geometry.attributes.position, ca = this.steamPts.geometry.attributes.color;
    const P = pa.array, C = ca.array, S = this.steam;
    for (let i = 0; i < STEAM_N; i++) {
      if (S.age[i] >= S.life[i]) { C[i * 4 + 3] = 0; continue; }
      S.age[i] += dt; const u = S.age[i] / S.life[i];
      P[i * 3] += S.vel[i * 3] * dt; P[i * 3 + 1] = Math.min(this.H - 0.2, P[i * 3 + 1] + S.vel[i * 3 + 1] * dt); P[i * 3 + 2] += S.vel[i * 3 + 2] * dt;
      S.vel[i * 3] *= 0.985; S.vel[i * 3 + 2] *= 0.985;
      const a = Math.sin(Math.PI * Math.min(1, u)) * 0.22;
      C[i * 4] = 0.75; C[i * 4 + 1] = 0.74; C[i * 4 + 2] = 0.7; C[i * 4 + 3] = a;
    }
    pa.needsUpdate = true; ca.needsUpdate = true;
  }

  // ------------------------------------------------------------------ debug (window.__game.debug.level)
  makeDebug() {
    const self = this, grid = this.game.grid;
    return {
      info() {
        return {
          seed: self.seed, size: { width: grid.width, height: grid.height },
          fuses: self.layout.fuses, batteries: self.layout.batteries, codeNote: self.layout.codeNote,
          code: self.code, valveOrder: self.valveOrder.map(i => LABELS[self.valveLabels[i]]), valveOrderIdx: self.valveOrder.slice(),
          valves: self.valves.map(v => ({ cell: v.cell, label: LABELS[v.label], turned: v.turned })),
          valvesSolved: self.valvesSolved, cageOpen: self.cageOpen, cage: self.cage?.cell,
          presses: self.presses.map(p => p.cell), saveUses: self.saveUses, hasSave: !!self.save,
          saveSystems: getSaves(self.game).keys(), savedSystems: Object.keys(self.save?.systems || {}),
        };
      },
      turnValve: (i) => self.turnValve(i),
      solveValves() { self.resetValves(); self.valveStep = 0; for (const i of self.valveOrder.slice()) self.turnValve(i); return self.valvesSolved; },
      enterCode: (c) => self.tryCode(String(c)),
      openKeypad() { self.cage?.it.interact(); return self.game.state; },
      usePress: (i = 0) => { const p = self.presses[i]; if (p) self.usePress(p); return self.saveUses; },
      restore: () => self.restore(),
    };
  }
}
