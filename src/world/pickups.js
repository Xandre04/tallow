// Item pickups (bottles, candles, the wind-up lantern) placed around the existing level in code: no map characters.
// Cells are chosen deterministically from plain floor cells ('.') so the layout survives map edits. Each pickup is
// a normal world interactable ({kind, prompt, position, active, interact}) appended to world.interactables, so the
// player's E key and prompt work unchanged. Taking one calls game.items.take(kind, it).
import * as THREE from 'three';
import { makeRng } from './util.js';

export const PICKUP_COUNTS = { bottle: 8, candle: 5, lantern: 1 };
export const CANDLES_PER_PICKUP = 2;

// ---------------------------------------------------------------- shared geometry / materials
let _res = null;
export function itemResources() {
  if (_res) return _res;
  // Bottle: lathe profile (base 0, neck top ~0.3 m)
  const prof = [[0, 0], [0.036, 0], [0.04, 0.01], [0.04, 0.17], [0.034, 0.2], [0.016, 0.235], [0.013, 0.29], [0.016, 0.3], [0, 0.3]]
    .map(([r, y]) => new THREE.Vector2(r, y));
  const bottleGeo = new THREE.LatheGeometry(prof, 10);
  const bottleMat = new THREE.MeshStandardMaterial({ color: 0x3f6a34, roughness: 0.12, metalness: 0.1, transparent: true, opacity: 0.78, emissive: 0x0c1a08, emissiveIntensity: 1 });
  // Candle: unit-height wax cylinder with its base at y=0 (scale y to melt it)
  const candleGeo = new THREE.CylinderGeometry(0.028, 0.032, 1, 10); candleGeo.translate(0, 0.5, 0);
  const candleMat = new THREE.MeshStandardMaterial({ color: 0xe8dcb4, roughness: 0.6, emissive: 0x3a2a10, emissiveIntensity: 0.6 });
  // Lantern: brass base + cap, glowing glass chimney, wire handle
  const lanternBody = new THREE.CylinderGeometry(0.06, 0.07, 0.04, 12); lanternBody.translate(0, 0.02, 0);
  const lanternCap = new THREE.CylinderGeometry(0.03, 0.065, 0.05, 12); lanternCap.translate(0, 0.2, 0);
  const lanternGlass = new THREE.CylinderGeometry(0.05, 0.05, 0.14, 12, 1, true); lanternGlass.translate(0, 0.11, 0);
  const lanternHandle = new THREE.TorusGeometry(0.055, 0.005, 4, 12, Math.PI); lanternHandle.translate(0, 0.22, 0);
  const lanternKey = new THREE.BoxGeometry(0.012, 0.03, 0.05); lanternKey.translate(0.075, 0.03, 0);
  const brass = new THREE.MeshStandardMaterial({ color: 0x8a6a32, metalness: 0.75, roughness: 0.4, emissive: 0x1a1206, emissiveIntensity: 1 });
  const glass = new THREE.MeshStandardMaterial({ color: 0xffd9a0, roughness: 0.1, transparent: true, opacity: 0.55, emissive: 0xffa040, emissiveIntensity: 0.05, side: THREE.DoubleSide });
  _res = { bottleGeo, bottleMat, candleGeo, candleMat, lanternBody, lanternCap, lanternGlass, lanternHandle, lanternKey, brass, glass };
  return _res;
}

/** A lantern model (Group). The held copy passes its own unlit materials (its light sits inside it). */
export function makeLanternMesh(glassMat, brassMat) {
  const r = itemResources(), b = brassMat || r.brass;
  const g = new THREE.Group();
  g.add(new THREE.Mesh(r.lanternBody, b), new THREE.Mesh(r.lanternCap, b), new THREE.Mesh(r.lanternHandle, b),
    new THREE.Mesh(r.lanternKey, b), new THREE.Mesh(r.lanternGlass, glassMat || r.glass));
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
      for (let k = 0; k < CANDLES_PER_PICKUP; k++) {
        const m = new THREE.Mesh(r.candleGeo, r.candleMat); m.scale.set(1, 0.2, 1);
        m.rotation.z = Math.PI / 2; m.position.set(0.1, 0.03, k * 0.065 - 0.03); g.add(m);
      }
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
