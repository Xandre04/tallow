// Item pickups (bottles, candles, the wind-up lantern) placed around the existing level in code: no map characters.
// Cells are chosen deterministically from plain floor cells ('.') so the layout survives map edits. Each pickup is
// a normal world interactable ({kind, prompt, position, active, interact}) appended to world.interactables, so the
// player's E key and prompt work unchanged. Taking one calls game.items.take(kind, it).
import * as THREE from 'three';
import { lightThroughWax } from '../render/surface.js';
import { makeRng, mat, mergeInto } from './util.js';
import { G } from './props.js';

export const PICKUP_COUNTS = { bottle: 8, candle: 5, lantern: 1 };
export const CANDLES_PER_PICKUP = 2;

// ---------------------------------------------------------------- shared geometry / materials
let _res = null;
export function itemResources() {
  if (_res) return _res;
  const lathe = (pts, n) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), n);
  const at = (x, y, z, rx, ry, rz, sx, sy, sz) => mat(x, y, z, rx, ry, rz, sx, sy, sz);
  const ONE = new THREE.Matrix4();
  // Bottle (0.3 m): round-shouldered works bottle, cork in the neck, a browned paper label
  const glassGreen = [0.2, 0.36, 0.17];
  const bottleGeo = mergeInto([
    [lathe([[0.001, 0.008], [0.028, 0.004], [0.036, 0], [0.041, 0.006], [0.042, 0.02], [0.042, 0.16], [0.039, 0.18], [0.031, 0.2], [0.02, 0.217], [0.0155, 0.235], [0.0145, 0.268], [0.019, 0.27], [0.0195, 0.284], [0.0145, 0.287], [0.012, 0.287]], 16), ONE, glassGreen],
    [lathe([[0.0432, 0.055], [0.0432, 0.135]], 14), ONE, [0.62, 0.52, 0.34]],
    [lathe([[0.0434, 0.098], [0.0434, 0.12]], 14), ONE, [0.2, 0.07, 0.04]],                    // printed band
    [lathe([[0.0115, 0.27], [0.0125, 0.3], [0.001, 0.302]], 9), ONE, [0.45, 0.31, 0.18]],
  ]);
  const bottleMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.16, metalness: 0.05, transparent: true, opacity: 0.9, side: THREE.DoubleSide, emissive: 0x0a1408, emissiveIntensity: 0.6 });
  // Candle, unit height with its base at y = 0 (scale y melts it): foot of spilled wax, runs down the side, dished top, wick
  const wax = [1, 0.95, 0.78], wick = [0.06, 0.045, 0.03];
  const parts = [[lathe([[0.001, 0], [0.056, 0], [0.05, 0.03], [0.037, 0.06], [0.031, 0.12], [0.0295, 0.6], [0.03, 0.95], [0.0265, 1], [0.02, 0.985], [0.001, 0.96]], 14), ONE, wax], [G.cyl6, at(0, 1.03, 0, 0, 0, 0, 0.0022, 0.16, 0.0022), wick]];
  for (const [a, l, w] of [[0.4, 0.55, 0.007], [1.7, 0.3, 0.006], [2.9, 0.75, 0.008], [4.4, 0.42, 0.006], [5.3, 0.65, 0.005]]) parts.push([G.drip, at(Math.cos(a) * 0.029, 0.99, Math.sin(a) * 0.029, 0, 0, 0, w, l, w), wax]);
  const candleGeo = mergeInto(parts);
  const candleMat = new THREE.MeshStandardMaterial({ vertexColors: true, color: 0xe8dcb4, roughness: 0.55, emissive: 0x3a2a10, emissiveIntensity: 0.6 });
  // What you pick up: dipped tapers lying side by side, tied with string
  const taper = lathe([[0.001, 0], [0.022, 0.004], [0.025, 0.02], [0.023, 0.13], [0.018, 0.2], [0.009, 0.215], [0.001, 0.218]], 10), bundle = [];
  for (let k = 0; k < CANDLES_PER_PICKUP; k++) {
    const z = (k - (CANDLES_PER_PICKUP - 1) / 2) * 0.05;
    bundle.push([taper, at(0.11, 0.025, z, 0, 0, Math.PI / 2), wax], [G.cyl6, at(-0.12, 0.025, z, 0, 0, Math.PI / 2, 0.002, 0.035, 0.002), wick]);
    bundle.push([G.torus, at(0, 0.025, z, 0, Math.PI / 2, 0, 0.0265, 0.0265, 0.05), [0.42, 0.33, 0.2]], [G.torus, at(0.012, 0.025, z, 0, Math.PI / 2, 0, 0.0265, 0.0265, 0.05), [0.42, 0.33, 0.2]]);
  }
  const candleBundle = mergeInto(bundle);
  // Lantern (0.27 m): stepped brass base with a winding key, caged glass, vented crown, wire handle. Shading is baked into the
  // vertex colours because the held copy is drawn unlit.
  const b = [1, 1, 1], dk = [0.5, 0.48, 0.45], L = [
    [lathe([[0.001, 0], [0.072, 0], [0.074, 0.008], [0.066, 0.014], [0.066, 0.036], [0.058, 0.042], [0.054, 0.05], [0.001, 0.05]], 18), ONE, b],
    [lathe([[0.056, 0.178], [0.062, 0.182], [0.06, 0.19], [0.04, 0.206], [0.036, 0.208], [0.036, 0.226], [0.045, 0.23], [0.03, 0.246], [0.001, 0.252]], 18), ONE, b],
    [new THREE.TorusGeometry(0.062, 0.0025, 5, 20, Math.PI), at(0, 0.2, 0), dk],
    [G.cyl8, at(0.082, 0.026, 0, 0, 0, Math.PI / 2, 0.004, 0.034, 0.004), dk],
    [new THREE.TorusGeometry(0.011, 0.0035, 5, 10), at(0.102, 0.038, 0, 0, 0, 0), b], [new THREE.TorusGeometry(0.011, 0.0035, 5, 10), at(0.102, 0.014, 0, 0, 0, 0), b],
    [new THREE.TorusGeometry(0.055, 0.0022, 4, 20), at(0, 0.115, 0, Math.PI / 2), b],
  ];
  for (let k = 0; k < 4; k++) { const a = (k + 0.5) * Math.PI / 2; L.push([G.cyl6, at(Math.cos(a) * 0.056, 0.115, Math.sin(a) * 0.056, 0, 0, 0, 0.0026, 0.135, 0.0026), b]); }
  for (let k = 0; k < 10; k++) { const a = k / 10 * Math.PI * 2; L.push([G.box, at(Math.cos(a) * 0.0365, 0.217, Math.sin(a) * 0.0365, 0, -a, 0, 0.002, 0.011, 0.007), [0.08, 0.07, 0.05]]); } // vents
  const lanternMetal = mergeInto(L);
  { const n = lanternMetal.attributes.normal, c = lanternMetal.attributes.color;
    for (let i = 0; i < n.count; i++) { const k = 0.45 + 0.4 * Math.max(0, n.getY(i)) + 0.55 * Math.max(0, n.getX(i) * 0.5 + n.getZ(i) * 0.85) ** 2; c.setXYZ(i, c.getX(i) * k, c.getY(i) * k, c.getZ(i) * k); } }
  const lanternGlass = lathe([[0.044, 0.05], [0.05, 0.075], [0.052, 0.11], [0.048, 0.155], [0.042, 0.18]], 18);
  lightThroughWax(candleMat);
  const brass = new THREE.MeshStandardMaterial({ vertexColors: true, color: 0xc79a50, metalness: 0.7, roughness: 0.38, emissive: 0x1a1206, emissiveIntensity: 1 });
  const glass = new THREE.MeshStandardMaterial({ color: 0xffd9a0, roughness: 0.1, transparent: true, opacity: 0.45, emissive: 0xffa040, emissiveIntensity: 0.12, side: THREE.DoubleSide });
  _res = { bottleGeo, bottleMat, candleGeo, candleMat, candleBundle, lanternMetal, lanternGlass, brass, glass };
  return _res;
}

/** A lantern model (Group). The held copy passes its own unlit materials (its light sits inside it). */
export function makeLanternMesh(glassMat, brassMat) {
  const r = itemResources(), b = brassMat || r.brass;
  const g = new THREE.Group();
  g.add(new THREE.Mesh(r.lanternMetal, b), new THREE.Mesh(r.lanternGlass, glassMat || r.glass));
  return g;
}

// ---------------------------------------------------------------- placement
/**
 * Choose pickup cells: plain '.' floor cells, spread out, away from the start, the lift and the monster spawn.
 * Lantern: a cell 6-12 steps (BFS) from the start, so it is found early but still has to be found.
 */
export function choosePickupCells(grid, counts = PICKUP_COUNTS, seed = 4242) {
  const rng = makeRng(seed);
  const start = grid.findAll('P')[0] || { x: 1, z: 1 };
  const avoid = [...grid.findAll('E'), ...grid.findAll('M')];
  // BFS step distance from the start over walkable cells
  const dist = new Int32Array(grid.width * grid.height).fill(-1);
  const q = [start]; dist[grid.index(start.x, start.z)] = 0;
  for (let i = 0; i < q.length; i++) {
    const c = q[i], d = dist[grid.index(c.x, c.z)];
    for (const n of grid.openNeighbours(c.x, c.z)) { const k = grid.index(n.x, n.z); if (dist[k] < 0) { dist[k] = d + 1; q.push(n); } }
  }
  const cands = [];
  for (let z = 0; z < grid.height; z++) for (let x = 0; x < grid.width; x++) {
    if (grid.get(x, z) !== '.' || !grid.isWalkable(x, z)) continue;
    const d = dist[grid.index(x, z)];
    if (d < 0) continue; // unreachable
    if (avoid.some(a => Math.abs(a.x - x) + Math.abs(a.z - z) < 3)) continue;
    cands.push({ x, z, d });
  }
  // shuffle deterministically
  for (let i = cands.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [cands[i], cands[j]] = [cands[j], cands[i]]; }
  const taken = [];
  const far = (c, minD) => taken.every(t => Math.abs(t.x - c.x) + Math.abs(t.z - c.z) >= minD);
  const out = { bottle: [], candle: [], lantern: [] };
  const lan = cands.find(c => c.d >= 6 && c.d <= 12) || cands.find(c => c.d >= 3) || cands[0];
  if (lan && counts.lantern > 0) { out.lantern.push(lan); taken.push(lan); }
  const fill = (kind, n, minStart) => {
    for (const minD of [7, 5, 3, 1]) {
      for (const c of cands) {
        if (out[kind].length >= n) return;
        if (c.d < minStart || !far(c, minD)) continue;
        out[kind].push(c); taken.push(c);
      }
    }
  };
  // one bottle and one candle bundle near the start so the player meets both early
  const near = (kind) => { const c = cands.find(c => c.d >= 3 && c.d <= 8 && far(c, 2)); if (c) { out[kind].push(c); taken.push(c); } };
  near('bottle'); near('candle');
  fill('bottle', counts.bottle, 4);
  fill('candle', counts.candle, 4);
  return out;
}

// ---------------------------------------------------------------- pickups in the world
export class ItemPickups {
  constructor(game) {
    this.game = game;
    this.items = [];
  }

  init() {
    const game = this.game, grid = game.grid, world = game.world, r = itemResources();
    const root = world?.root || game.scene;
    const cells = choosePickupCells(grid);
    const rng = makeRng(77);
    const place = (c) => {
      const w = grid.cellToWorld(c.x, c.z);
      // off-centre a little, toward a random corner, so they do not sit dead centre in every room
      return { x: w.x + (rng() - 0.5) * 1.4, z: w.z + (rng() - 0.5) * 1.4 };
    };
    cells.bottle.forEach((c, i) => {
      const p = place(c);
      const g = new THREE.Group();
      const n = 1 + (rng() < 0.35 ? 1 : 0); // sometimes a second, knocked-over empty for dressing
      const m = new THREE.Mesh(r.bottleGeo, r.bottleMat); g.add(m);
      if (n > 1) { const m2 = new THREE.Mesh(r.bottleGeo, r.bottleMat); m2.rotation.z = Math.PI / 2; m2.position.set(0.12, 0.04, 0.1); m2.rotation.y = rng() * 6; g.add(m2); }
      g.position.set(p.x, 0, p.z); g.rotation.y = rng() * 6; root.add(g);
      this.add({ kind: 'bottle', id: i, prompt: 'Take bottle', position: new THREE.Vector3(p.x, 0.15, p.z), mesh: g });
    });
    cells.candle.forEach((c, i) => {
      const p = place(c);
      const g = new THREE.Group();
      g.add(new THREE.Mesh(r.candleBundle, r.candleMat));
      g.position.set(p.x, 0, p.z); g.rotation.y = rng() * 6; root.add(g);
      this.add({ kind: 'candle', id: i, prompt: 'Take candles', position: new THREE.Vector3(p.x, 0.08, p.z), mesh: g });
    });
    cells.lantern.forEach((c, i) => {
      const w = grid.cellToWorld(c.x, c.z);
      const g = makeLanternMesh(); g.position.set(w.x, 0, w.z); g.rotation.y = rng() * 6; root.add(g);
      this.add({ kind: 'lantern', id: i, prompt: 'Take wind-up lantern', position: new THREE.Vector3(w.x, 0.15, w.z), mesh: g });
    });
    this.cells = cells;
  }

  add(it) {
    it.active = true;
    it.interact = () => {
      if (!it.active) return;
      if (this.game.items?.take(it.kind, it) === false) return; // full: leave it where it is
      it.active = false; it.mesh.visible = false;
      this.game.events.emit('pickup', { kind: it.kind, id: it.id, x: it.position.x, z: it.position.z });
    };
    this.items.push(it);
    this.game.world?.interactables?.push(it);
  }
}
