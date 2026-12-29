// World: builds the Ashgrove Chandlery sub-level from game.grid, owns lamps/lighting, pickups, lockers, the lift,
// interaction and the two scripted scares. See DESIGN.md "World".
import * as THREE from 'three';
import { QUALITY } from '../core/settings.js';
import { GeoBatch, makeRng, hash3, mat, mergeInto } from './util.js';
import * as TX from './textures.js';
import { G, box, cylBetween, crates, vat, candleShelves, dippingRack, candleCluster, puddle, chain, debris, blockStack, lampFixture, lockerBody, lockerDoorGeometry } from './props.js';
import { LampSystem } from './lights.js';
import { NOTES } from './notes.js';
import { FLOOR_ZONES } from '../core/map.js';
import { ScareDirector } from './scares.js';
import { loadGeometries } from './assets.js';
import { HideSpots } from './hideSpots.js';
import { Barricades } from './barricades.js';
import { Doors } from './doors.js';
import { regionAtCell } from '../core/regions.js';

const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]]; // N E S W (z-1 is "north")
const CHUNK_X = 15, CHUNK_Z = 17;               // chunk size in cells (3 x 2 chunks for the 45 x 33 map)
const CASTERS = new Set(['rust', 'wood', 'wax', 'metal']);
const GLOBAL_MATS = new Set(['signs']);
const FLOOR_MAT = { tile: 'floor', concrete: 'floorConcrete', metal: 'floorMetal', wood: 'floorWood' };         // tiny batches kept in one mesh
// Wall finish by room (names from src/core/regions.js; corridors and anything not listed keep the green paint)
const WALL_STYLES = {
  wallBrick: { style: 'brick' }, wallTile: { style: 'tile', mat: { roughness: 0.5 } }, wallWood: { style: 'wood', mat: { roughness: 0.8 } },
  wallOchre: { style: 'ochre' }, wallBlue: { style: 'blue' },
};
const ROOM_WALLS = {
  'Vat Hall': 'wallBrick', 'Rendering Floor': 'wallBrick', 'Boiler House': 'wallBrick', 'Boiler Annex': 'wallBrick', 'Service Tunnel': 'wallBrick',
  'Changing Room': 'wallTile', 'Wash Room': 'wallTile', 'Canteen': 'wallTile', 'Cold Store': 'wallTile',
  'Offices': 'wallWood', 'Foreman\'s Office': 'wallWood', 'Records Room': 'wallWood',
  'Wick Room': 'wallOchre', 'Packing Room': 'wallOchre', 'Stock Room': 'wallOchre', 'Moulding Room': 'wallOchre',
  'Dye Room': 'wallBlue', 'Pump Room': 'wallBlue', 'Store Cupboard': 'wallBlue',
};
const INTERACT_DIST2 = 2.5 * 2.5;
const FUSE_GLOW = new THREE.Color(0x7dffa0);

const _dir = new THREE.Vector3();

export class World {
  constructor(game) {
    this.game = game;
    this.lockers = [];
    this.interactables = [];
    this.lamps = [];
    this.fuses = []; this.batteries = []; this.notes = [];
    this.puddles = [];
    this.timers = [];
    this.scaresDone = { glimpse: false, slam: false };
    this.time = 0;
  }

  // ---------------------------------------------------------------- build
  async init() {
    const game = this.game, grid = game.grid, scene = game.scene;
    const H = grid.wallHeight, TILE = grid.tile;
    this.H = H;
    const rng = makeRng(1931);
    this.root = new THREE.Group(); this.root.name = 'world'; scene.add(this.root);
    this.models = { locker: await loadGeometries('./assets/models/locker.glb') };

    this.makeMaterials();
    this.batches = new Map();
    this.flames = [];

    const solid = (x, z) => { const c = grid.get(x, z); return c === '#' || c === 'L'; };
    this.solid = solid;
    const open = (x, z) => grid.inBounds(x, z) && !solid(x, z);

    // Lockers: facing = open neighbour with the deepest open line of cells.
    const lockerCells = grid.findAll('L').map(c => {
      let best = -1, bestDepth = -1;
      DIRS.forEach(([dx, dz], i) => {
        if (!open(c.x + dx, c.z + dz) || grid.get(c.x + dx, c.z + dz) === 'C') return;
        let d = 0; while (d < 6 && open(c.x + dx * (d + 1), c.z + dz * (d + 1))) d++;
        if (d > bestDepth) { bestDepth = d; best = i; }
      });
      return { ...c, dir: best };
    });
    const lockerDir = new Map(lockerCells.map(c => [grid.index(c.x, c.z), c.dir]));

    // ---- walls ----
    const wallTint = () => { const t = 0.72 + rng() * 0.33; return [t, t * (0.97 + rng() * 0.05), t * (0.95 + rng() * 0.05)]; };
    this.faces = [];
    for (let z = 0; z < grid.height; z++) for (let x = 0; x < grid.width; x++) {
      if (!solid(x, z)) continue;
      const ld = lockerDir.get(grid.index(x, z));
      DIRS.forEach(([dx, dz], i) => {
        if (!open(x + dx, z + dz)) return;
        const y0 = (ld === i) ? 2.12 : 0; // above a locker bank only a lintel
        this.wallFace(x, z, dx, dz, y0, H, wallTint(), rng);
        this.faces.push({ x, z, dx, dz, locker: ld === i });
      });
    }
    // ---- floor + ceiling ----
    for (let z = 0; z < grid.height; z++) for (let x = 0; x < grid.width; x++) {
      if (!open(x, z)) continue;
      const x0 = x * TILE, x1 = x0 + TILE, z0 = z * TILE, z1 = z0 + TILE;
      const cs = (ox, oz) => { // corner shade: darker where a wall touches the corner
        let n = 0; for (const [a, b] of [[ox - 1, oz - 1], [ox, oz - 1], [ox - 1, oz], [ox, oz]]) if (solid(a, b)) n++;
        return n;
      };
      const t = 0.82 + rng() * 0.2;
      const sh = (n, k) => { const v = t * (n ? k : 1); return [v, v, v]; };
      const cFloor = [sh(cs(x, z + 1), 0.55), sh(cs(x + 1, z + 1), 0.55), sh(cs(x + 1, z), 0.55), sh(cs(x, z), 0.55)];
      const r = (rng() * 4) | 0; const base = [0, 0, 1, 0, 1, 1, 0, 1]; const uv = base.slice(r * 2).concat(base.slice(0, r * 2));
      this.batch(FLOOR_MAT[this.zoneAt(x, z)], x0 + 1.5, z0 + 1.5).quad([x0, 0, z1], [x1, 0, z1], [x1, 0, z0], [x0, 0, z0], 0, 1, 0, uv, cFloor);
      const cCeil = [sh(cs(x, z), 0.45), sh(cs(x + 1, z), 0.45), sh(cs(x + 1, z + 1), 0.45), sh(cs(x, z + 1), 0.45)];
      this.batch('ceil', x0 + 1.5, z0 + 1.5).quad([x0, H, z0], [x1, H, z0], [x1, H, z1], [x0, H, z1], 0, -1, 0, [x0 / 3, z0 / 3, x1 / 3, z0 / 3, x1 / 3, z1 / 3, x0 / 3, z1 / 3].map(v => v * 1), [cCeil[0], cCeil[1], cCeil[2], cCeil[3]]);
    }
    const add = (m, geo, matrix, tint, uvs) => this.addGeo(m, geo, matrix, tint, uvs);

    // ---- doorway frames (rusted I-beam posts + header at corridor mouths) ----
    const isDoorway = (x, z, ax) => open(x, z) && (ax === 'z' ? solid(x - 1, z) && solid(x + 1, z) : solid(x, z - 1) && solid(x, z + 1));
    for (let z = 0; z < grid.height; z++) for (let x = 0; x < grid.width; x++) {
      for (const ax of ['x', 'z']) {
        if (!isDoorway(x, z, ax)) continue;
        for (const s of [-1, 1]) {
          const nx = ax === 'x' ? x + s : x, nz = ax === 'z' ? z + s : z;
          if (!open(nx, nz) || isDoorway(nx, nz, ax)) continue;
          const cxw = (x + 0.5) * TILE, czw = (z + 0.5) * TILE;
          if (ax === 'z') {
            const zz = czw + s * 1.4;
            box(add, 'rust', null, x * TILE + 0.1, H / 2, zz, 0.2, H, 0.2); box(add, 'rust', null, x * TILE + 2.9, H / 2, zz, 0.2, H, 0.2);
            box(add, 'rust', null, cxw, H - 0.14, zz, TILE, 0.28, 0.2);
          } else {
            const xx = cxw + s * 1.4;
            box(add, 'rust', null, xx, H / 2, z * TILE + 0.1, 0.2, H, 0.2); box(add, 'rust', null, xx, H / 2, z * TILE + 2.9, 0.2, H, 0.2);
            box(add, 'rust', null, xx, H - 0.14, czw, 0.2, 0.28, TILE);
          }
        }
      }
    }

    this.buildPipes(rng, open, solid);
    this.buildCrates(rng);
    this.buildLamps(rng);
    this.buildLockers(lockerCells);
    this.buildLift(rng);
    this.buildPickups(rng);
    this.buildDressing(rng, open);
    this.buildSigns();
    this.hideSpots = new HideSpots(game, this); this.hideSpots.build(); // tables + vents (before batches merge)
    this.barricades = new Barricades(game, this); this.barricades.build(); // low benches to vault, before the clutter so nothing leans on them
    this.buildClutter(makeRng(4711), open); // after tables/vents so it keeps off them; own seed so later layout is unchanged
    this.finishBatches();
    this.doors = new Doors(game, this); this.doors.init(); // doors in doorways (src/world/doors.js)

    // ---- lighting ----
    this.hemi = new THREE.HemisphereLight(0x6a7a78, 0x3a2e20, 4.2);
    scene.add(this.hemi);
    scene.fog = new THREE.FogExp2(0x070908, 0.06);
    scene.background = new THREE.Color(0x070908);
    this.applyQuality();
    const p = grid.findAll('P')[0];
    const pw = grid.cellToWorld(p.x, p.z);
    this.lampSys.refPos = new THREE.Vector3(pw.x, 0, pw.z);
    this.lampSys.init(this.root);
    this.scares = new ScareDirector(game, this);
    await this.scares.init();

    game.events.on('settingsChanged', ({ key }) => { if (key === 'quality') { this.applyQuality(); this.lampSys.setQuality(); } });
    game.events.on('hide', ({ locker }) => { if (locker && locker.anim !== undefined) locker.anim = 0.0001; });
  }

  makeMaterials() {
    const aniso = Math.min(8, this.game.renderer.capabilities.getMaxAnisotropy?.() || 1);
    const W = (style) => { const t = TX.wallTexture(512, style); t.anisotropy = aniso; return t; };
    const wall = W('green');
    const fl = TX.floorTextures(512); fl.map.anisotropy = aniso; fl.rough.anisotropy = aniso;
    const fcon = TX.concreteFloorTexture(512), fmet = TX.treadPlateTexture(512), fwood = TX.plankFloorTexture(512);
    for (const t of [fcon, fmet, fwood]) t.anisotropy = aniso;
    const ceil = TX.ceilingTexture(256), rust = TX.rustTexture(256), wood = TX.woodTexture(256), wax = TX.waxTexture(128), locker = TX.lockerTexture(256), iron = TX.ironTexture(256);
    const S = (o) => new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0, ...o });
    this.mats = {
      wall: S({ map: wall, bumpMap: wall, bumpScale: 2.5, roughness: 0.93 }),
      ...Object.fromEntries(Object.entries(WALL_STYLES).map(([name, o]) => { const t = W(o.style); return [name, S({ map: t, bumpMap: t, bumpScale: 2.5, roughness: 0.93, ...o.mat })]; })),
      floor: S({ map: fl.map, roughnessMap: fl.rough, roughness: 1, bumpMap: fl.map, bumpScale: 1.5 }),
      floorConcrete: S({ map: fcon, bumpMap: fcon, bumpScale: 1.5, roughness: 0.9 }),
      floorMetal: S({ map: fmet, bumpMap: fmet, bumpScale: 3, roughness: 0.55, metalness: 0.45 }),
      floorWood: S({ map: fwood, bumpMap: fwood, bumpScale: 2, roughness: 0.82 }),
      ceil: S({ map: ceil, bumpMap: ceil, bumpScale: 1.5, roughness: 0.97 }),
      rust: S({ color: 0xa9b3ae, map: rust, bumpMap: rust, bumpScale: 2, roughness: 0.78, metalness: 0.35 }),
      wood: S({ map: wood, bumpMap: wood, bumpScale: 1.5, roughness: 0.88 }),
      wax: S({ map: wax, roughness: 0.42, emissive: 0x1a160c, emissiveIntensity: 0.25 }),
      metal: S({ map: locker, bumpMap: locker, bumpScale: 1.5, roughness: 0.62, metalness: 0.4 }),
      iron: S({ map: iron, bumpMap: iron, bumpScale: 2.5, roughness: 0.72, metalness: 0.45 }),
      signs: S({ map: TX.signsTexture(), transparent: true, depthWrite: false, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    };
  }

  applyQuality() {
    const q = QUALITY[this.game.settings.quality] || QUALITY.medium;
    if (this.game.scene.fog) this.game.scene.fog.density = 1.9 / q.fogFar;
  }

  /** Static batch for (material, world x/z). */
  batch(matName, x, z) {
    let chunk = 0;
    if (!GLOBAL_MATS.has(matName)) {
      const T = this.game.grid.tile;
      const czMax = Math.ceil(this.game.grid.height / CHUNK_Z) - 1; // 3 chunk rows once the boiler room rows are added
      const cx = Math.max(0, Math.min(2, Math.floor(x / (CHUNK_X * T)))), cz = Math.max(0, Math.min(czMax, Math.floor(z / (CHUNK_Z * T))));
      chunk = cz * 3 + cx;
    }
    const key = matName + ':' + chunk;
    let b = this.batches.get(key); if (!b) { b = new GeoBatch(); b.mat = matName; b.chunk = chunk; this.batches.set(key, b); }
    return b;
  }
  addGeo(matName, geo, m, tint, uvs) { this.batch(matName, m.elements[12], m.elements[14]).add(geo, m, tint, uvs); }

  finishBatches() {
    this.staticMeshes = [];
    for (const b of this.batches.values()) {
      const geo = b.build(); if (!geo) continue;
      const mesh = new THREE.Mesh(geo, this.mats[b.mat]);
      mesh.name = `level-${b.mat}-${b.chunk}`;
      mesh.receiveShadow = b.mat !== 'signs';
      mesh.castShadow = CASTERS.has(b.mat);
      mesh.matrixAutoUpdate = false; mesh.updateMatrix();
      if (b.mat === 'signs') mesh.renderOrder = 1;
      this.root.add(mesh); this.staticMeshes.push(mesh);
    }
    this.batches = null;
  }

  /** Wall quad on the side (dx,dz) of solid cell (x,z), from y0 to y1. */
  wallFace(x, z, dx, dz, y0, y1, tint, rng) {
    const T = this.game.grid.tile, cx = (x + 0.5) * T, cz = (z + 0.5) * T;
    const bx = cx + dx * T / 2, bz = cz + dz * T / 2;      // boundary centre
    const rx = dz, rz = -dx;                                // right vector seen from the front (normal = (dx,dz))
    const h = T / 2;
    const a = [bx - rx * h, y0, bz - rz * h], b = [bx + rx * h, y0, bz + rz * h], c = [bx + rx * h, y1, bz + rz * h], d = [bx - rx * h, y1, bz - rz * h];
    // inner-corner AO on the vertical edges
    const ox = x + dx, oz = z + dz;
    const leftC = this.solid(ox - rx, oz - rz) ? 0.5 : 1, rightC = this.solid(ox + rx, oz + rz) ? 0.5 : 1;
    const v0 = y0 / this.H, v1 = y1 / this.H;
    const flip = rng() < 0.5; const u0 = flip ? 1 : 0, u1 = flip ? 0 : 1;
    const col = (k) => [tint[0] * k, tint[1] * k, tint[2] * k];
    this.batch(ROOM_WALLS[regionAtCell(ox, oz)] || 'wall', bx, bz).quad(a, b, c, d, dx, 0, dz, [u0, v0, u1, v0, u1, v1, u0, v1], [col(leftC), col(rightC), col(rightC), col(leftC)]);
  }

  // ---------------------------------------------------------------- set dressing
  /** Wall faces already carrying something (pipes, signs, props, vents), so later wall decorations don't overlap.
   *  Internally a face is wall cell (x, z) with outward normal (dx, dz), as in this.faces. The public helpers take the
   *  open floor cell (x, z) and the direction (dx, dz) from it toward the wall. */
  faceKey(x, z, dx, dz) { return `${x},${z},${dx},${dz}`; }
  isWallFaceBusy(x, z, dx, dz) { return !!this.busyFaces?.has(this.faceKey(x, z, dx, dz)); }
  markWallFace(x, z, dx, dz) { (this.busyFaces ||= new Set()).add(this.faceKey(x, z, dx, dz)); }
  isFaceBusy(x, z, dx, dz) { return this.isWallFaceBusy(x + dx, z + dz, -dx, -dz); }
  markFace(x, z, dx, dz) { this.markWallFace(x + dx, z + dz, -dx, -dz); }

  buildPipes(rng, open, solid) {
    const T = this.game.grid.tile, H = this.H;
    // the level's wall valves sit on the faces behind 'V' cells: keep pipes off them
    for (const f of this.faces) if (this.game.grid.get(f.x + f.dx, f.z + f.dz) === 'V') this.markWallFace(f.x, f.z, f.dx, f.dz);
    const add = (m, geo, matrix, tint, uvs) => this.addGeo(m, geo, matrix, tint, uvs);
    // group faces into straight runs per (orientation, boundary line, side)
    const lines = new Map();
    for (const f of this.faces) {
      const key = f.dx ? `x:${f.x + (f.dx > 0 ? 1 : 0)}:${f.dx}` : `z:${f.z + (f.dz > 0 ? 1 : 0)}:${f.dz}`;
      if (!lines.has(key)) lines.set(key, []);
      lines.get(key).push(f);
    }
    let li = 0;
    for (const [key, list] of lines) {
      li++;
      const alongX = list[0].dz !== 0; // face normal along z -> run along x
      list.sort((a, b) => alongX ? a.x - b.x : a.z - b.z);
      let start = 0;
      for (let i = 1; i <= list.length; i++) {
        const prev = list[i - 1], cur = list[i];
        if (cur && (alongX ? cur.x === prev.x + 1 : cur.z === prev.z + 1)) continue;
        this.pipeRun(add, list.slice(start, i), alongX, li * 31 + start, solid, rng, T, H);
        start = i;
      }
    }
    // vertical drop pipes with valve wheels + junction boxes
    for (const f of this.faces) {
      if (f.locker || this.isWallFaceBusy(f.x, f.z, f.dx, f.dz)) continue;
      const hv = hash3(f.x, f.z, f.dx * 3 + f.dz + 7);
      if (hv < 0.13) for (const k of [-1, 0, 1]) this.markWallFace(f.x + f.dz * k, f.z - f.dx * k, f.dx, f.dz); // its offset can reach the next face
      const cx = (f.x + 0.5) * T + f.dx * T / 2, cz = (f.z + 0.5) * T + f.dz * T / 2;
      const rx = f.dz, rz = -f.dx;
      if (hv < 0.07) {
        const o = (rng() - 0.5) * 2, px = cx + f.dx * 0.3 + rx * o, pz = cz + f.dz * 0.3 + rz * o;
        cylBetween(add, 'rust', px, 0, pz, px, H, pz, 0.06);
        add('rust', G.torus, mat(px + f.dx * 0.1, 1.3, pz + f.dz * 0.1, 0, Math.atan2(f.dx, f.dz), 0, 0.16, 0.16, 0.6));
        cylBetween(add, 'rust', px, 1.3, pz, px + f.dx * 0.1, 1.3, pz + f.dz * 0.1, 0.015, G.cyl6);
      } else if (hv < 0.13) {
        const o = (rng() - 0.5) * 1.6;
        box(add, 'rust', null, cx + f.dx * 0.08 + rx * o, 1.5, cz + f.dz * 0.08 + rz * o, 0.4, 0.5, 0.4, Math.atan2(f.dx, f.dz), [0.6, 0.6, 0.6]);
        cylBetween(add, 'rust', cx + f.dx * 0.06 + rx * o, 1.75, cz + f.dz * 0.06 + rz * o, cx + f.dx * 0.06 + rx * o, H, cz + f.dz * 0.06 + rz * o, 0.025);
      }
    }
    // a few long ceiling pipes along x through big open rows
    const grid = this.game.grid;
    for (let z = 1; z < grid.height - 1; z++) {
      let x = 0;
      while (x < grid.width) {
        // runs of open cells hugging a wall on their north side: services along the ceiling edge
        if (!open(x, z) || !solid(x, z - 1)) { x++; continue; }
        let e = x; while (open(e + 1, z) && solid(e + 1, z - 1)) e++;
        if (e - x >= 3 && hash3(z, x, 99) < 0.4) {
          const pz = z * T + 0.45, y = H - 0.2;
          for (let s = x; s <= e; s++) {
            const x0 = s === x ? s * T : s * T, x1 = (s + 1) * T;
            cylBetween(add, 'rust', x0, y, pz, x1, y, pz, 0.11, G.cyl8o, null, 1.5);
            add('rust', G.cyl8, mat(x1, y, pz, 0, 0, Math.PI / 2, 0.15, 0.08, 0.15));
            box(add, 'rust', null, s * T + 1.5, H - 0.05, pz, 0.04, 0.1, 0.3);
          }
        }
        x = e + 1;
      }
    }
  }

  pipeRun(add, run, alongX, seed, solid, rng, T, H) {
    const h = hash3(seed, run.length, 5);
    if (h > 0.38) return;
    const f0 = run[0], f1 = run[run.length - 1];
    const dx = f0.dx, dz = f0.dz;
    // run extent along the line (world)
    const a0 = (alongX ? f0.x : f0.z) * T, a1 = ((alongX ? f1.x : f1.z) + 1) * T;
    const wallC = alongX ? (f0.z + 0.5) * T + dz * T / 2 : (f0.x + 0.5) * T + dx * T / 2; // boundary coordinate
    // outer corner at an end? (no solid cell continuing along the line)
    const endOuter = (f, s) => !solid(alongX ? f.x + s : f.x, alongX ? f.z : f.z + s);
    const pipes = [[0.075, alongX ? 2.45 : 2.72, 0.17]];
    if (h < 0.13) pipes.push([0.04, alongX ? 2.2 : 2.47, 0.12]);
    for (const [r, y, off] of pipes) {
      const so = endOuter(f0, -1), eo = endOuter(f1, 1);
      const s0 = a0 + (so ? 0.35 : 0), s1 = a1 - (eo ? 0.35 : 0);
      const w = wallC + (alongX ? dz : dx) * off;
      const P = (a, yy, o = w) => alongX ? [a, yy, o] : [o, yy, a];
      // per-cell segments (so chunks/culling stay tight) with flanges and brackets
      let a = s0;
      while (a < s1 - 0.01) {
        const b = Math.min(s1, Math.floor(a / T + 1e-4) * T + T);
        cylBetween(add, 'rust', ...P(a, y), ...P(b, y), r, G.cyl8o, null, 1.5);
        if (b < s1 - 0.01) { const [fx, fy, fz] = P(b, y); add('rust', G.cyl8, alongX ? mat(fx, fy, fz, 0, 0, Math.PI / 2, r * 1.5, 0.06, r * 1.5) : mat(fx, fy, fz, Math.PI / 2, 0, 0, r * 1.5, 0.06, r * 1.5)); }
        const mid = (a + b) / 2; const [bx, by, bz] = P(mid, y, wallC + (alongX ? dz : dx) * off / 2);
        box(add, 'rust', null, bx, by, bz, alongX ? 0.04 : off, 0.04, alongX ? off : 0.04, 0, [0.5, 0.5, 0.5]);
        a = b;
      }
      // elbows into the wall at outer corners
      for (const [e, isOuter] of [[s0, so], [s1, eo]]) {
        if (!isOuter) continue;
        cylBetween(add, 'rust', ...P(e, y), ...P(e, y, wallC), r, G.cyl8o);
        add('rust', G.sphere, mat(...P(e, y), 0, 0, 0, r, r * 2, r));
      }
    }
  }

  buildCrates(rng) {
    const grid = this.game.grid, H = this.H;
    const add = (m, geo, matrix, tint, uvs) => this.addGeo(m, geo, matrix, tint, uvs);
    const cells = grid.findAll('C'); const seen = new Set(); const comps = [];
    for (const c of cells) {
      const k = grid.index(c.x, c.z); if (seen.has(k)) continue;
      const comp = []; const q = [c]; seen.add(k);
      while (q.length) { const p = q.pop(); comp.push(p); for (const [dx, dz] of DIRS) { const n = { x: p.x + dx, z: p.z + dz }; const nk = grid.index(n.x, n.z); if (grid.get(n.x, n.z) === 'C' && !seen.has(nk)) { seen.add(nk); q.push(n); } } }
      comps.push(comp);
    }
    const kinds = ['vat', 'crates', 'racks', 'vat', 'dip', 'crates', 'shelf', 'vat'];
    this.vatCells = [];
    comps.forEach((comp, ci) => {
      const kind = kinds[ci % kinds.length];
      comp.forEach((c, j) => {
        const w = grid.cellToWorld(c.x, c.z);
        // racks run along the longer free direction
        const alongX = !(grid.isWalkable(c.x - 1, c.z) && grid.isWalkable(c.x + 1, c.z)) ? false : true;
        const k = kind === 'racks' ? (j % 2 ? 'dip' : 'shelf') : kind;
        if (k === 'vat') { vat(add, w.x, w.z, rng, H); this.vatCells.push(c); if (rng() < 0.6) chain(add, w.x + 0.3, w.z - 0.2, H, 2.05 + rng() * 0.4, rng); }
        else if (k === 'crates') crates(add, w.x, w.z, rng);
        else if (k === 'shelf') candleShelves(add, w.x, w.z, rng, alongX);
        else dippingRack(add, w.x, w.z, rng, alongX);
      });
    });
  }

  buildLamps(rng) {
    const grid = this.game.grid, H = this.H;
    const add = (m, geo, matrix, tint, uvs) => this.addGeo(m, geo, matrix, tint, uvs);
    const cells = grid.findAll('*');
    const P = grid.findAll('P')[0], E = grid.findAll('E')[0];
    const d2 = (a, b) => (a.x - b.x) ** 2 + (a.z - b.z) ** 2;
    let startLamp = 0, liftLamp = 0;
    cells.forEach((c, i) => { if (d2(c, P) < d2(cells[startLamp], P)) startLamp = i; if (d2(c, E) < d2(cells[liftLamp], E)) liftLamp = i; });
    // pattern deck: ~13% dead, ~23% stutter, ~20% dim, rest steady
    const deck = cells.map((_, i) => i).sort(() => rng() - 0.5);
    const pattern = new Array(cells.length).fill('steady');
    const nDead = Math.round(cells.length * 0.13), nStut = Math.round(cells.length * 0.23), nDim = Math.round(cells.length * 0.2);
    let k = 0;
    for (const i of deck) {
      if (i === startLamp || i === liftLamp) continue;
      pattern[i] = k < nDead ? 'dead' : k < nDead + nStut ? 'stutter' : k < nDead + nStut + nDim ? 'dim' : 'steady';
      k++;
    }
    pattern[liftLamp] = 'stutter';
    this.lamps = cells.map((c, i) => {
      const w = grid.cellToWorld(c.x, c.z);
      const by = lampFixture(add, w.x, w.z, H);
      return { x: w.x, y: by, z: w.z, cell: c, pattern: pattern[i] };
    });
    this.lampSys = new LampSystem(this.game, this.lamps);
    this.lamps = this.lampSys.lamps; // live records: {x, y, z, cell, pattern, f (current brightness 0..~1.3)}
  }

  buildLockers(cells) {
    const grid = this.game.grid, T = grid.tile;
    const add = (m, geo, matrix, tint, uvs) => this.addGeo(m, geo, matrix, tint, uvs);
    const lm = this.models?.locker || {};
    const doorGeo = lm.LockerDoor ? mergeInto([[lm.LockerDoor, new THREE.Matrix4()]]) : mergeInto(lockerDoorGeometry());
    this.lockerDoors = new THREE.InstancedMesh(doorGeo, this.mats.metal, cells.length * 3);
    this.lockerDoors.castShadow = false; this.lockerDoors.receiveShadow = true; // thin trims self-shadowing = flickering acne this.lockerDoors.frustumCulled = false;
    this.lockerDoors.name = 'locker-doors';
    const doorRng = makeRng(77);
    cells.forEach((c, i) => {
      const [dx, dz] = DIRS[c.dir < 0 ? 1 : c.dir];
      const w = grid.cellToWorld(c.x, c.z);
      const bx = w.x + dx * T / 2, bz = w.z + dz * T / 2;
      // 0.5 % narrower than the 3 m cell: where a bank sits in a corner its outer side panel would otherwise lie exactly
      // in the plane of the neighbouring wall face and z-fight (flicker) with it
      const Mb = mat(bx, 0, bz, 0, Math.atan2(dx, dz)).multiply(new THREE.Matrix4().makeScale(0.995, 1, 1));
      for (const lx of [-1, 0, 1]) {
        if (lm.LockerBody) add('metal', lm.LockerBody, Mb.clone().multiply(new THREE.Matrix4().makeTranslation(lx, 0, 0)));
        else lockerBody(add, Mb, lx);
      }
      const facing = new THREE.Vector3(dx, 0, dz);
      const position = new THREE.Vector3(0, 0, -0.36).applyMatrix4(Mb);
      const front = new THREE.Vector3(0, 1.25, 0.02).applyMatrix4(Mb);
      const anchor = new THREE.Group(); anchor.position.copy(front); anchor.name = 'locker-' + i; this.root.add(anchor);
      const locker = {
        cell: { x: c.x, z: c.z }, position, facing, mesh: anchor, Mb, doorIndex: i * 3 + 1, angle: 0, anim: 0,
        open: (t) => { locker.anim = 0; locker.angle = THREE.MathUtils.clamp(t, 0, 1) * 1.7; this.setDoor(locker.doorIndex, Mb, 0, locker.angle); },
      };
      // decorative neighbours, a couple left ajar
      this.setDoor(i * 3, Mb, -1, doorRng() < 0.3 ? 0.15 + doorRng() * 0.2 : 0);
      this.setDoor(i * 3 + 2, Mb, 1, doorRng() < 0.3 ? 0.15 + doorRng() * 0.2 : 0);
      this.setDoor(locker.doorIndex, Mb, 0, 0);
      const it = {
        kind: 'locker', prompt: 'Hide', position: front, locker, active: true,
        interact: () => { const p = this.game.player; if (p.isHidden) p.exitLocker(); else p.enterLocker(locker); },
      };
      Object.defineProperty(locker, 'interactable', { value: it, enumerable: false }); // avoid a JSON cycle
      this.lockers.push(locker); this.interactables.push(it);
    });
    this.root.add(this.lockerDoors);
  }

  setDoor(index, Mb, _lx, angle) {
    const local = index % 3 - 1;
    const m = this._doorM || (this._doorM = new THREE.Matrix4());
    const r = this._doorR || (this._doorR = new THREE.Matrix4());
    m.makeTranslation(local - 0.47, 0, -0.03);
    r.makeRotationY(-angle);
    m.premultiply(Mb).multiply(r);
    this.lockerDoors.setMatrixAt(index, m);
    this.lockerDoors.instanceMatrix.needsUpdate = true;
  }

  buildLift(rng) {
    const game = this.game, grid = game.grid, H = this.H, T = grid.tile;
    const add = (m, geo, matrix, tint, uvs) => this.addGeo(m, geo, matrix, tint, uvs);
    const E = grid.findAll('E')[0]; if (!E) return;
    // facing: the neighbour closest (walking) to the player start
    const P = grid.findAll('P')[0];
    const dist = new Int32Array(grid.width * grid.height).fill(-1); const q = [P]; dist[grid.index(P.x, P.z)] = 0;
    while (q.length) { const c = q.shift(); for (const [dx, dz] of DIRS) { const nx = c.x + dx, nz = c.z + dz; if (!grid.isWalkable(nx, nz)) continue; const k = grid.index(nx, nz); if (dist[k] >= 0) continue; dist[k] = dist[grid.index(c.x, c.z)] + 1; q.push({ x: nx, z: nz }); } }
    let best = 0, bd = 1e9;
    DIRS.forEach(([dx, dz], i) => { const nx = E.x + dx, nz = E.z + dz; if (!grid.isWalkable(nx, nz)) return; const d = dist[grid.index(nx, nz)]; if (d >= 0 && d < bd) { bd = d; best = i; } });
    const [fx, fz] = DIRS[best];
    // the cage is solid: block the cell for collision / pathing
    grid.extraBlocked.add(grid.index(E.x, E.z));
    const w = grid.cellToWorld(E.x, E.z);
    const ML = mat(w.x, 0, w.z, 0, Math.atan2(fx, fz));
    this.liftFacing = new THREE.Vector3(fx, 0, fz);
    const tint = [0.75, 0.75, 0.75];
    box(add, 'rust', ML, 0, 0.06, 0, 2.8, 0.12, 2.8);
    for (const sx of [-1.38, 1.38]) for (const sz of [-1.38, 1.38]) box(add, 'rust', ML, sx, H / 2, sz, 0.12, H, 0.12);
    for (const y of [0.16, 1.1, 2.45, H - 0.12]) {
      box(add, 'rust', ML, 0, y, -1.38, 2.76, 0.08, 0.06, 0, tint);
      for (const sx of [-1.38, 1.38]) box(add, 'rust', ML, sx, y, 0, 0.06, 0.08, 2.76, 0, tint);
      box(add, 'rust', ML, 0, y, 1.38, 2.76, 0.08, 0.06, 0, tint);
    }
    for (let i = 0; i < 17; i++) {
      const o = -1.28 + i * 0.16;
      box(add, 'rust', ML, o, H / 2, -1.38, 0.025, H - 0.1, 0.025, 0, tint);
      for (const sx of [-1.38, 1.38]) box(add, 'rust', ML, sx, H / 2, o, 0.025, H - 0.1, 0.025, 0, tint);
      box(add, 'rust', ML, o, (2.45 + H) / 2, 1.38, 0.025, H - 2.45, 0.025, 0, tint); // above the gate
    }
    // right-hand panel with the fuse box
    box(add, 'metal', ML, 0.93, 1.2, 1.4, 0.88, 2.4, 0.05);
    box(add, 'metal', ML, 0.93, 1.4, 1.46, 0.5, 0.7, 0.08, 0, [0.6, 0.6, 0.6]);
    for (let i = 0; i < 5; i++) box(add, 'rust', ML, 0.93 + (i - 2) * 0.085, 1.4, 1.5, 0.05, 0.19, 0.01, 0, [0.15, 0.15, 0.15]);
    box(add, 'rust', ML, 0, H - 0.3, 0, 2.7, 0.14, 0.14); // car crosshead
    for (const sx of [-0.15, 0.15]) cylBetween(add, 'rust', ...new THREE.Vector3(sx, H - 0.25, 0).applyMatrix4(ML).toArray(), ...new THREE.Vector3(sx, H, 0).applyMatrix4(ML).toArray(), 0.02, G.cyl6);
    // gate (collapsible lattice) — dynamic, scales toward the left post when opened
    const parts = [];
    const gw = 1.78, gh = 2.38;
    for (let i = 0; i <= 10; i++) parts.push([G.box, mat(i * gw / 10, gh / 2 + 0.1, 0, 0, 0, 0, 0.025, gh, 0.025)]);
    for (let i = 0; i < 10; i++) for (const s of [-1, 1]) for (let k = 0; k < 3; k++) {
      const x = (i + 0.5) * gw / 10, y = 0.1 + gh * (k + 0.5) / 3, len = Math.hypot(gw / 10, gh / 3);
      parts.push([G.box, mat(x, y, 0.02, 0, 0, s * Math.atan2(gw / 10, gh / 3), 0.018, len, 0.012)]);
    }
    for (const y of [0.12, gh + 0.08]) parts.push([G.box, mat(gw / 2, y, 0, 0, 0, 0, gw, 0.04, 0.04)]);
    this.liftGate = new THREE.Mesh(mergeInto(parts), this.mats.rust);
    this.liftGate.castShadow = true; this.liftGate.receiveShadow = true;
    const gateHolder = new THREE.Group(); gateHolder.matrixAutoUpdate = false; gateHolder.matrix.copy(ML); gateHolder.matrixWorldNeedsUpdate = true;
    this.liftGate.position.set(-1.32, 0, 1.42);
    gateHolder.add(this.liftGate);
    // fuse slot lights + indicator + car bulb (MeshBasic, colour driven by progress)
    const slotGeo = new THREE.CylinderGeometry(0.022, 0.022, 0.15, 8);
    this.fuseSlots = new THREE.InstancedMesh(slotGeo, new THREE.MeshBasicMaterial({ color: 0xffffff }), 5);
    for (let i = 0; i < 5; i++) { this.fuseSlots.setMatrixAt(i, new THREE.Matrix4().makeTranslation(0.93 + (i - 2) * 0.085, 1.4, 1.515)); this.fuseSlots.setColorAt(i, new THREE.Color(0.03, 0.03, 0.03)); }
    gateHolder.add(this.fuseSlots);
    this.liftIndicator = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), new THREE.MeshBasicMaterial({ color: 0x400806 }));
    this.liftIndicator.position.set(-0.42, 2.62, 1.46);
    this.carBulb = new THREE.Mesh(new THREE.SphereGeometry(0.07, 10, 8), new THREE.MeshBasicMaterial({ color: 0x0c0a08 }));
    this.carBulb.position.set(0, H - 0.55, 0);
    gateHolder.add(this.liftIndicator, this.carBulb);
    this.root.add(gateHolder);
    gateHolder.updateMatrixWorld(true);
    this.liftGlowPos = new THREE.Vector3(-0.42, 2.62, 1.5).applyMatrix4(ML);
    this.liftOpen = 0; this.liftPowered = false;
    this.signQuads = [[2, new THREE.Vector3(-0.42, 2.85, 1.44).applyMatrix4(ML), this.liftFacing, 1.5, 0.38]];
    this.liftPrompts = [];
    for (let n = 0; n <= game.progress.totalFuses; n++) this.liftPrompts.push(`The lift needs power (${n} / ${game.progress.totalFuses} fuses)`);
    const it = {
      kind: 'exit', prompt: this.liftPrompts[0], position: new THREE.Vector3(-0.2, 1.3, 1.5).applyMatrix4(ML), active: true,
      interact: () => {
        const pr = game.progress;
        if (pr.fuses < pr.totalFuses) {
          game.events.emit('message', { text: pr.fuses === 0 ? 'The fuse panel is empty. The lift needs power (0 / 5 fuses).' : `The lift needs power (${pr.fuses} / ${pr.totalFuses} fuses)`, duration: 3 });
        } else if (game.escape) game.escape.start(); // the ride up, then game.win()
        else game.win();
      },
    };
    this.exitInteractable = it; this.interactables.push(it);
  }

  buildPickups(rng) {
    const game = this.game, grid = this.game.grid;
    const add = (m, geo, matrix, tint, uvs) => this.addGeo(m, geo, matrix, tint, uvs);
    // --- fuses: glowing glass cartridge with brass caps, in a little ring of candle stubs ---
    const glassGeo = new THREE.CylinderGeometry(0.034, 0.034, 0.15, 14);
    const capGeo = mergeInto([[new THREE.CylinderGeometry(0.04, 0.04, 0.045, 14), mat(0, 0.09, 0)], [new THREE.CylinderGeometry(0.04, 0.04, 0.045, 14), mat(0, -0.09, 0)],
      [G.box, mat(0, 0.13, 0, 0, 0, 0, 0.012, 0.04, 0.05)], [G.box, mat(0, -0.13, 0, 0, 0, 0, 0.012, 0.04, 0.05)]]);
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x9fe8b0, emissive: FUSE_GLOW, emissiveIntensity: 1.6, roughness: 0.15, transparent: true, opacity: 0.9 });
    const capMat = new THREE.MeshStandardMaterial({ color: 0xb08d4a, metalness: 0.8, roughness: 0.35, emissive: 0x2a2010, emissiveIntensity: 0.4 });
    const glowPos = [], glowCol = [];
    grid.findAll('F').forEach((c, id) => {
      const w = grid.cellToWorld(c.x, c.z);
      const g = new THREE.Group(); g.add(new THREE.Mesh(glassGeo, glassMat), new THREE.Mesh(capGeo, capMat));
      g.position.set(w.x, 0.5, w.z); g.rotation.z = 0.35; g.scale.setScalar(1.4); this.root.add(g);
      for (let k = 0; k < 7; k++) { const a = k / 7 * Math.PI * 2; candleCluster(add, w.x + Math.cos(a) * 0.5, w.z + Math.sin(a) * 0.5, 1, rng, this.flames, 0.55); }
      puddle(add, w.x, w.z, 0.4, rng); this.puddles.push({ x: w.x, z: w.z, r: 0.4 });
      const it = { kind: 'fuse', id, prompt: 'Take fuse', position: new THREE.Vector3(w.x, 0.5, w.z), active: true, mesh: g, baseY: 0.5, phase: id * 1.3 };
      it.interact = () => this.takeFuse(it);
      this.fuses.push(it); this.interactables.push(it);
      glowPos.push(w.x, 0.5, w.z); glowCol.push(FUSE_GLOW.r * 0.5, FUSE_GLOW.g * 0.5, FUSE_GLOW.b * 0.5);
    });
    // --- batteries: square 6V lantern battery ---
    const batGeo = mergeInto([
      [G.box, mat(0, 0.07, 0, 0, 0, 0, 0.1, 0.14, 0.1), [0.12, 0.2, 0.26]],
      [G.box, mat(0, 0.1, 0, 0, 0, 0, 0.102, 0.035, 0.102), [0.6, 0.45, 0.12]],
      [G.cyl6, mat(-0.025, 0.155, 0, 0, 0, 0, 0.008, 0.03, 0.008), [0.8, 0.7, 0.4]],
      [G.cyl6, mat(0.025, 0.155, 0, 0, 0, 0, 0.008, 0.03, 0.008), [0.8, 0.7, 0.4]],
    ]);
    const batMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.2, emissive: 0x0a1418, emissiveIntensity: 1 });
    grid.findAll('B').forEach((c, id) => {
      const w = grid.cellToWorld(c.x, c.z);
      const m = new THREE.Mesh(batGeo, batMat); m.position.set(w.x + 0.2, 0, w.z - 0.1); m.rotation.y = rng() * 6; this.root.add(m);
      const it = { kind: 'battery', id, prompt: 'Take battery', position: new THREE.Vector3(m.position.x, 0.1, m.position.z), active: true, mesh: m };
      it.interact = () => this.takeBattery(it);
      this.batteries.push(it); this.interactables.push(it);
      glowPos.push(m.position.x, 0.2, m.position.z); glowCol.push(0.08, 0.1, 0.12);
    });
    // --- notes: paper on the floor with a couple of candles ---
    const paper = TX.paperTexture();
    const noteMat = new THREE.MeshStandardMaterial({ map: paper, roughness: 0.95, emissive: 0xffffff, emissiveMap: paper, emissiveIntensity: 0.05, side: THREE.DoubleSide });
    const noteGeo = new THREE.PlaneGeometry(0.3, 0.4).rotateX(-Math.PI / 2);
    grid.findAll('N').forEach((c, id) => {
      const w = grid.cellToWorld(c.x, c.z);
      const m = new THREE.Mesh(noteGeo, noteMat); m.position.set(w.x, 0.012, w.z); m.rotation.y = rng() * 6; m.receiveShadow = true; this.root.add(m);
      candleCluster(add, w.x + 0.45, w.z + 0.3, 3, rng, this.flames, 0.7);
      const n = NOTES[id] || NOTES[NOTES.length - 1];
      const it = { kind: 'note', id, prompt: 'Read note', position: new THREE.Vector3(w.x, 0.05, w.z), active: true, mesh: m, title: n.title, body: n.body, noteId: n.id };
      it.interact = () => this.readNote(it);
      this.notes.push(it); this.interactables.push(it);
    });
    // pickup glows (fuses + batteries) and the lift indicator
    if (this.liftGlowPos) { glowPos.push(this.liftGlowPos.x, this.liftGlowPos.y, this.liftGlowPos.z); glowCol.push(0.25, 0.02, 0.01); }
    const gg = new THREE.BufferGeometry();
    gg.setAttribute('position', new THREE.Float32BufferAttribute(glowPos, 3)); gg.setAttribute('color', new THREE.Float32BufferAttribute(glowCol, 3));
    this.pickupGlow = new THREE.Points(gg, new THREE.PointsMaterial({ size: 0.7, map: TX.glowTexture(), vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.pickupGlow.frustumCulled = false; this.pickupGlow.renderOrder = 3;
    this.root.add(this.pickupGlow);
  }

  /** Floor litter and tallow-block stacks along bare walls, so rooms stop reading as empty boxes. */
  buildClutter(rng, open) {
    const grid = this.game.grid, T = grid.tile;
    const add = (m, geo, matrix, tint, uvs) => this.addGeo(m, geo, matrix, tint, uvs);
    const busy = new Set(['F', 'B', 'N', 'E', 'P', 'M', 'S', 'V']);
    for (let z = 0; z < grid.height; z++) for (let x = 0; x < grid.width; x++) {
      const ch = grid.get(x, z);
      if (!open(x, z) || ch === 'C' || busy.has(ch) || grid.extraBlocked?.has(grid.index(x, z))) continue;
      if ((this.solid(x - 1, z) && this.solid(x + 1, z)) || (this.solid(x, z - 1) && this.solid(x, z + 1))) continue; // doorways, corridors
      const w = grid.cellToWorld(x, z);
      if (rng() < 0.16) debris(add, w.x + (rng() - 0.5) * 1.2, w.z + (rng() - 0.5) * 1.2, rng);
      for (const [dx, dz] of DIRS) {
        if (grid.get(x + dx, z + dz) !== '#' || this.isFaceBusy(x, z, dx, dz) || rng() > 0.07) continue;
        const o = (rng() - 0.5) * 1.4, d = T / 2 - 0.15;
        blockStack(add, w.x + dx * d + dz * o, w.z + dz * d - dx * o, dx, dz, rng);
        this.markFace(x, z, dx, dz);
      }
    }
  }

  buildDressing(rng, open) {
    const grid = this.game.grid, T = grid.tile, H = this.H;
    const add = (m, geo, matrix, tint, uvs) => this.addGeo(m, geo, matrix, tint, uvs);
    const busy = new Set(['F', 'B', 'N', 'E', 'P', 'M', '*']);
    for (let z = 0; z < grid.height; z++) for (let x = 0; x < grid.width; x++) {
      if (!open(x, z) || grid.get(x, z) === 'C') continue;
      const ch = grid.get(x, z), w = grid.cellToWorld(x, z);
      if (ch === 'E') continue;
      // wax puddles
      if (rng() < 0.22) { const px = w.x + (rng() - 0.5) * 2.2, pz = w.z + (rng() - 0.5) * 2.2, pr = 0.15 + rng() * 0.4; puddle(add, px, pz, pr, rng); this.puddles.push({ x: px, z: pz, r: pr }); }
      // candle stubs against walls
      for (const [dx, dz] of DIRS) {
        if (!this.solid(x + dx, z + dz) || rng() > 0.1) continue;
        const o = (rng() - 0.5) * 2.2;
        candleCluster(add, w.x + dx * 1.22 + dz * o, w.z + dz * 1.22 - dx * o, 2 + (rng() * 5 | 0), rng, this.flames, rng() < 0.15 ? 0.6 : 0);
      }
      // hanging chains (above head height, away from cell centre)
      const doorway = (this.solid(x - 1, z) && this.solid(x + 1, z)) || (this.solid(x, z - 1) && this.solid(x, z + 1));
      if (!busy.has(ch) && !doorway && rng() < 0.07) chain(add, w.x + (rng() < 0.5 ? -0.8 : 0.8), w.z + 0.75, H, 2.05 + rng() * 0.6, rng);
    }
    // flames points
    const n = this.flames.length / 3;
    const fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.Float32BufferAttribute(this.flames, 3));
    fg.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(n * 3), 3));
    this.flamePts = new THREE.Points(fg, new THREE.PointsMaterial({ size: 0.13, map: TX.glowTexture(), vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.flamePts.frustumCulled = false; this.flamePts.renderOrder = 3;
    this.flamePhase = new Float32Array(n).map(() => rng() * 100);
    this.root.add(this.flamePts);
  }

  buildSigns() {
    const grid = this.game.grid, T = grid.tile;
    const quads = this.signQuads || [];
    // scrawl facing the player start: first wall face east of P, else any face in the start room
    const P = grid.findAll('P')[0];
    for (let x = P.x + 1; x < grid.width; x++) if (this.solid(x, P.z)) { quads.push([3, new THREE.Vector3(x * T, 1.6, (P.z + 0.5) * T), new THREE.Vector3(-1, 0, 0), 2.9, 0.72]); break; }
    // "NO NAKED LIGHTS" / "VAT ROOM 3" on a few deterministic faces
    let placed = 0;
    for (const f of this.faces) {
      if (f.locker || placed > 5 || this.isWallFaceBusy(f.x, f.z, f.dx, f.dz)) continue;
      const h = hash3(f.x, f.z, 4242 + f.dx * 7 + f.dz);
      if (h > 0.035) continue;
      this.markWallFace(f.x, f.z, f.dx, f.dz);
      const row = placed % 2;
      const p = new THREE.Vector3((f.x + 0.5) * T + f.dx * T / 2, 1.95, (f.z + 0.5) * T + f.dz * T / 2);
      quads.push([row, p, new THREE.Vector3(f.dx, 0, f.dz), 1.6, 0.4]); placed++;
    }
    for (const [row, p, n, w, h] of quads) {
      const rx = n.z, rz = -n.x, o = 0.012;
      const cx = p.x + n.x * o, cz = p.z + n.z * o;
      const v0 = 1 - (row + 1) / TX.SIGN_ROWS, v1 = 1 - row / TX.SIGN_ROWS;
      this.batch('signs', cx, cz).quad([cx - rx * w / 2, p.y - h / 2, cz - rz * w / 2], [cx + rx * w / 2, p.y - h / 2, cz + rz * w / 2], [cx + rx * w / 2, p.y + h / 2, cz + rz * w / 2], [cx - rx * w / 2, p.y + h / 2, cz - rz * w / 2], n.x, 0, n.z, [0, v0, 1, v0, 1, v1, 0, v1]);
    }
  }

  // ---------------------------------------------------------------- gameplay
  takeFuse(it) {
    if (!it.active) return;
    const game = this.game, pr = game.progress;
    it.active = false; it.mesh.visible = false;
    const gc = this.pickupGlow.geometry.attributes.color; gc.setXYZ(it.id, 0, 0, 0); gc.needsUpdate = true;
    pr.fuses++;
    game.events.emit('pickup', { kind: 'fuse', id: it.id, x: it.position.x, z: it.position.z });
    game.events.emit('message', { text: `Fuse ${pr.fuses} / ${pr.totalFuses}`, duration: 2.5 });
    game.events.emit('noise', { x: it.position.x, z: it.position.z, radius: 3, source: 'item' });
    this.updateFusePanel();
    if (pr.fuses === 1 && !this.scaresDone.glimpse) { this.scaresDone.glimpse = true; this.timers.push({ t: 1.2, fn: () => this.glimpse() }); }
    if (pr.fuses === 3 && !this.scaresDone.slam) { this.scaresDone.slam = true; this.timers.push({ t: 2.5, fn: () => this.slam() }); }
    if (pr.fuses >= pr.totalFuses) {
      this.liftPowered = true;
      game.events.emit('fusesComplete', {});
      game.events.emit('message', { text: 'All fuses found. Get to the freight lift.', duration: 4 });
    }
  }

  takeBattery(it) {
    if (!it.active) return;
    const game = this.game;
    it.active = false; it.mesh.visible = false;
    const gc = this.pickupGlow.geometry.attributes.color; gc.setXYZ(this.fuses.length + it.id, 0, 0, 0); gc.needsUpdate = true;
    game.player?.addBattery?.(0.5);
    game.events.emit('pickup', { kind: 'battery', id: it.id, x: it.position.x, z: it.position.z });
    game.events.emit('message', { text: 'Flashlight battery', duration: 2 });
  }

  readNote(it) {
    if (!it.active) return;
    const game = this.game;
    it.active = false; it.mesh.visible = false;
    game.progress.notesRead++;
    game.ui?.showNote?.(it.title, it.body);
    game.events.emit('pickup', { kind: 'note', id: it.id, noteId: it.noteId, x: it.position.x, z: it.position.z });
  }

  updateFusePanel() {
    const n = this.game.progress.fuses;
    if (!this.fuseSlots) return;
    const c = this._c || (this._c = new THREE.Color());
    for (let i = 0; i < 5; i++) { if (i < n) c.setRGB(0.45, 1.6, 0.6); else c.setRGB(0.03, 0.03, 0.03); this.fuseSlots.setColorAt(i, c); }
    this.fuseSlots.instanceColor.needsUpdate = true;
    this.exitInteractable.prompt = n >= this.game.progress.totalFuses ? 'Take the lift' : this.liftPrompts[Math.min(n, this.liftPrompts.length - 1)];
    if (n >= this.game.progress.totalFuses) {
      this.liftIndicator.material.color.setRGB(0.3, 1.5, 0.4);
      this.carBulb.material.color.setRGB(1.6, 1.25, 0.75);
      const gc = this.pickupGlow.geometry.attributes.color, li = gc.count - 1; gc.setXYZ(li, 0.1, 0.6, 0.15); gc.needsUpdate = true;
    }
  }

  glimpse() {
    this.setBlackout(1.5);
    this.game.events.emit('scare', { kind: 'glimpse' });
  }

  slam() {
    const game = this.game, grid = game.grid, p = game.player.position;
    // a walkable cell 18-34 m from the player, preferring out of sight
    let best = null, bestScore = -1;
    for (let z = 0; z < grid.height; z++) for (let x = 0; x < grid.width; x++) {
      if (!grid.isWalkable(x, z)) continue;
      const w = grid.cellToWorld(x, z), d = Math.hypot(w.x - p.x, w.z - p.z);
      if (d < 18 || d > 34) continue;
      const s = Math.random() + (grid.hasLineOfSight(p.x, p.z, w.x, w.z) ? 0 : 1);
      if (s > bestScore) { bestScore = s; best = w; }
    }
    if (!best) best = { x: p.x + 20, z: p.z };
    game.events.emit('noise', { x: best.x, z: best.z, radius: 30, source: 'world' });
    game.events.emit('scare', { kind: 'slam', x: best.x, z: best.z });
  }

  /** All lamps off for `seconds`, then they stutter back. */
  setBlackout(seconds) { this.lampSys?.setBlackout(seconds); }

  /** Debug: collect the next remaining fuse exactly as a player pickup would. */
  debugTakeFuse() {
    const f = this.fuses.find(x => x.active);
    if (!f) return null;
    f.interact();
    return true;
  }

  /** Floor zone type of cell (cx, cz): 'tile' | 'concrete' | 'metal' | 'wood' (see FLOOR_ZONES in map.js). */
  zoneAt(cx, cz) {
    for (const zn of FLOOR_ZONES) { const [x0, z0, x1, z1] = zn.rect; if (cx >= x0 && cx <= x1 && cz >= z0 && cz <= z1) return zn.type; }
    return 'tile';
  }

  /** Surface under world point (x, z) for footstep sounds: a zone type, or 'wet' when standing in a wax/water puddle. */
  getFloorType(x, z) {
    for (let i = 0; i < this.puddles.length; i++) { const p = this.puddles[i]; const dx = x - p.x, dz = z - p.z, r = p.r + 0.3; if (dx * dx + dz * dz < r * r) return 'wet'; }
    const T = this.game.grid.tile;
    return this.zoneAt(Math.floor(x / T), Math.floor(z / T));
  }

  /** Nearest active interactable within 2.2 m of the eye whose direction has dot(forward) > 0.8, or null. */
  getInteractable(eye, forward) {
    const player = this.game.player;
    if (player?.isHidden) {
      const it = player.hiddenIn?.interactable;
      if (it) { it.prompt = 'Leave locker'; return it; }
      return null;
    }
    let best = null, bestD = INTERACT_DIST2;
    for (let i = 0; i < this.interactables.length; i++) {
      const it = this.interactables[i];
      if (!it.active) continue;
      _dir.subVectors(it.position, eye);
      const d2 = _dir.lengthSq();
      // The lift is a big object filling its cell: usable from any side of it.
      if (d2 > (it.kind === 'exit' ? Math.max(bestD, 3.6 * 3.6) : bestD)) continue;
      const d = Math.sqrt(d2);
      if (d > 1e-4 && _dir.dot(forward) / d <= 0.8) continue;
      best = it; bestD = d2;
    }
    if (best && best.kind === 'locker') best.prompt = 'Hide';
    return best;
  }

  // ---------------------------------------------------------------- per frame
  update(dt) {
    this.time += dt; const t = this.time;
    // timers (scripted scares)
    for (let i = this.timers.length - 1; i >= 0; i--) { const tm = this.timers[i]; tm.t -= dt; if (tm.t <= 0) { this.timers.splice(i, 1); tm.fn(); } }
    if (this.lampSys) { this.lampSys.refPos = null; this.lampSys.update(dt); }
    this.scares?.update(dt);
    this.doors?.update(dt);
    // fuse bob + spin, glow follows
    const gp = this.pickupGlow.geometry.attributes.position;
    for (let i = 0; i < this.fuses.length; i++) {
      const f = this.fuses[i]; if (!f.active) continue;
      const y = f.baseY + Math.sin(t * 1.6 + f.phase) * 0.05;
      f.mesh.position.y = y; f.mesh.rotation.y = t * 0.8 + f.phase;
      gp.setY(i, y);
    }
    gp.needsUpdate = true;
    // candle flames flicker
    const fc = this.flamePts.geometry.attributes.color, fa = fc.array, ph = this.flamePhase;
    const gu = this.gutter, fp = this.flamePts.geometry.attributes.position.array; // blown out by a scare: gone at once, back slowly
    if (gu) gu.t -= dt;
    const go = gu ? Math.max(0, Math.min(1, gu.t / 4)) : 0;
    for (let i = 0; i < ph.length; i++) {
      let k = 0.75 + 0.15 * Math.sin(t * 9 + ph[i]) + 0.1 * Math.sin(t * 23 + ph[i] * 2);
      if (go > 0) { const dx = fp[i * 3] - gu.x, dz = fp[i * 3 + 2] - gu.z; if (dx * dx + dz * dz < gu.r * gu.r) k *= 1 - go; }
      fa[i * 3] = 1.0 * k; fa[i * 3 + 1] = 0.62 * k; fa[i * 3 + 2] = 0.25 * k;
    }
    fc.needsUpdate = true;
    // locker door swing on enter/exit
    for (let i = 0; i < this.lockers.length; i++) {
      const l = this.lockers[i]; if (!(l.anim > 0)) continue;
      l.anim += dt; const u = l.anim / 0.7;
      if (u >= 1) { l.anim = 0; l.angle = 0; } else l.angle = Math.sin(Math.PI * u) * 1.15;
      this.setDoor(l.doorIndex, l.Mb, 0, l.angle);
    }
    // lift gate opens once powered
    if (this.liftPowered && this.liftOpen < 1) {
      this.liftOpen = Math.min(1, this.liftOpen + dt / 2.5);
      const e = this.liftOpen * this.liftOpen * (3 - 2 * this.liftOpen);
      this.liftGate.scale.x = 1 - 0.88 * e;
    }
  }
}
