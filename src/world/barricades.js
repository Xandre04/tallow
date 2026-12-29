// Low barricades the night shift threw together: packing benches turned across one lane of the wide corridors. The player
// vaults them (src/player/motion.js); the Tallow Man clambers over, which costs him time (src/enemy/enemy.js). They never
// block a route: the other lane is always open. Player collision only, so the grid, its paths and sight lines are unchanged.
import { box } from './props.js';
import { mat, hash3 } from './util.js';
import { choosePickupCells } from './pickups.js';

export const TOP = 0.92, HALF_DEPTH = 0.26, HALF_LEN = 1.42;

export class Barricades {
  constructor(game, world) { this.game = game; this.world = world; this.list = []; }

  /** Called by World.init before the static batches are merged. */
  build(count = 7) {
    const grid = this.game.grid, add = (m, geo, matrix, tint, uvs) => this.world.addGeo(m, geo, matrix, tint, uvs);
    const items = Object.values(choosePickupCells(grid)).flat(), cands = [];
    const free = (x, z) => grid.isWalkable(x, z), plain = (x, z) => grid.get(x, z) === '.' && free(x, z) && !items.some((c) => c.x === x && c.z === z);
    for (let z = 1; z < grid.height - 1; z++) for (let x = 1; x < grid.width - 1; x++) {
      if (!plain(x, z)) continue;
      for (const [px, pz, ax] of [[1, 0, 'x'], [0, 1, 'z']]) for (const s of [1, -1]) {   // passage along p, wall on side s
        const wx = pz * s, wz = px * s, wall = grid.get(x + wx, z + wz) === '#';
        let ok = wall && !this.world.isFaceBusy(x, z, wx, wz);
        for (const k of [-1, 0, 1]) ok &&= free(x + px * k, z + pz * k) && free(x + px * k - wx, z + pz * k - wz);    // run-up, landing, and the open lane beside it
        for (const k of [-1, 1]) ok &&= plain(x + px * k, z + pz * k);
        if (ok) cands.push({ x, z, axis: ax, wx, wz, h: hash3(x, z, 77) - (corridor(grid, x, z, px, pz, wx, wz) ? 1 : 0) });
      }
    }
    cands.sort((a, b) => a.h - b.h);
    const start = grid.findAll('P')[0];
    for (const c of cands) {
      if (this.list.length >= count) break;
      if (this.list.some((o) => Math.abs(o.cell.x - c.x) + Math.abs(o.cell.z - c.z) < 8) || Math.abs(start.x - c.x) + Math.abs(start.z - c.z) < 3) continue;
      const w = grid.cellToWorld(c.x, c.z);
      this.list.push({ cell: { x: c.x, z: c.z }, x: w.x, z: w.z, axis: c.axis, top: TOP });
      this.world.markFace(c.x, c.z, c.wx, c.wz);
      this.mesh(add, w.x, w.z, c.axis, hash3(c.x, c.z, 5));
    }
  }

  mesh(add, x, z, axis, r) {
    const M = mat(x, 0, z, 0, axis === 'x' ? Math.PI / 2 : 0), t = [0.62, 0.56, 0.48], d = [0.46, 0.41, 0.35];   // local x along it, z = the way across
    for (const s of [-1, 1]) box(add, 'wood', M, 0, TOP - 0.03, s * 0.128, HALF_LEN * 2, 0.06, 0.25, 0, t);      // top boards
    for (const px of [-1.3, -0.02, 1.3]) {
      for (const s of [-1, 1]) box(add, 'wood', M, px, 0.43, s * 0.19, 0.09, 0.86, 0.09, 0, d);
      box(add, 'wood', M, px, 0.8, 0, 0.08, 0.09, 0.42, 0, d);
    }
    for (const s of [-1, 1]) {                                                                                      // planks nailed across the legs, none quite level
      box(add, 'wood', M, 0.02, 0.62, s * 0.245, 2.74, 0.2, 0.026, 0, t, 0, (r - 0.5) * 0.05 * s);
      box(add, 'wood', M, -0.03, 0.31, s * 0.245, 2.7, 0.17, 0.026, 0, d, 0, (0.5 - r) * 0.07 * s);
    }
    for (const s of [-1, 1]) box(add, 'iron', M, s * 1.3, TOP + 0.002, 0, 0.05, 0.008, 0.5, 0, [0.8, 0.78, 0.76]);  // straps
    box(add, 'wax', M, -1.02 + r * 0.3, TOP + 0.02, 0.05, 0.26, 0.05, 0.2, r * 3, [0.72, 0.68, 0.56]);
  }

  /** Height of whatever stands at world (x, z), grown by `r`: 0 on the open floor. */
  heightAt(x, z, r = 0) {
    for (const b of this.list) {
      const a = b.axis === 'x' ? x - b.x : z - b.z, l = b.axis === 'x' ? z - b.z : x - b.x;
      if (Math.abs(a) < HALF_DEPTH + r && Math.abs(l) < HALF_LEN + 0.08 + r) return b.top;
    }
    return 0;
  }

  /** Push a circle out of the barricades. Writes into p {x, z}. */
  resolve(p, r) {
    for (const b of this.list) {
      const dx = p.x - b.x, dz = p.z - b.z, hx = b.axis === 'x' ? HALF_DEPTH : HALF_LEN + 0.08, hz = b.axis === 'x' ? HALF_LEN + 0.08 : HALF_DEPTH;
      const cx = Math.max(-hx, Math.min(hx, dx)), cz = Math.max(-hz, Math.min(hz, dz)); let ox = dx - cx, oz = dz - cz; const d = Math.hypot(ox, oz);
      if (d >= r) continue;
      if (d > 1e-5) { p.x += ox / d * (r - d); p.z += oz / d * (r - d); }
      else if (b.axis === 'x') p.x = b.x + (dx < 0 ? -1 : 1) * (hx + r); else p.z = b.z + (dz < 0 ? -1 : 1) * (hz + r);
    }
  }

  /** The barricade the player could vault right now, moving or facing along (dx, dz), or null. */
  ahead(x, z, dx, dz, reach) {
    for (const b of this.list) {
      const X = b.axis === 'x', a = X ? x - b.x : z - b.z, l = X ? z - b.z : x - b.x, da = X ? dx : dz, dl = X ? dz : dx, side = a < 0 ? 1 : -1;
      if (da * side < 0.55 || Math.abs(a) > HALF_DEPTH + reach) continue;
      if (Math.abs(l + dl / Math.abs(da) * Math.abs(a)) > HALF_LEN - 0.1) continue;
      return { b, side, a: Math.abs(a), l };
    }
    return null;
  }
}

/** Two lanes wide with walls on both sides: the places where a chase runs straight. */
function corridor(grid, x, z, px, pz, wx, wz) {
  for (const k of [-1, 0, 1]) if (grid.get(x + px * k - wx * 2, z + pz * k - wz * 2) !== '#') return false;
  return true;
}
