// Grid: the single source of truth for level layout, collision, line of sight and pathfinding.
// Cell (cx, cz) covers world x in [cx*TILE, (cx+1)*TILE) and z in [cz*TILE, (cz+1)*TILE). y is up.
import { MAP_ROWS, TILE, WALL_HEIGHT } from './map.js';

const DIRS4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const DOOR_HALF = 0.1; // half thickness of a closed door panel (collision)
const DIRS8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

export class Grid {
  constructor(rows = MAP_ROWS) {
    this.rows = rows;
    this.width = rows[0].length;
    this.height = rows.length;
    this.tile = TILE;
    this.wallHeight = WALL_HEIGHT;
    this.cells = rows.join('');
    // Cells dynamically blocked at runtime (none by default). Key = index.
    this.extraBlocked = new Set();
    // Closed doors (src/world/doors.js): a thin panel across the middle of a cell. 0 = none/open,
    // 1 = panel plane z = cell centre (passage along z), 2 = plane x = cell centre (passage along x).
    this.doorState = new Uint8Array(this.width * this.height);
    this.closedDoors = 0;   // count, so every door check is skipped when there are none
    this.doorCost = 4;      // extra A* cost for stepping through a closed door cell
  }

  /** Set/clear a closed door panel in cell (cx, cz). `passage` = 'x' | 'z', the axis you walk through it along. */
  setDoorClosed(cx, cz, closed, passage = 'z') {
    const i = this.index(cx, cz), v = closed ? (passage === 'z' ? 1 : 2) : 0;
    if (!!this.doorState[i] !== !!v) this.closedDoors += v ? 1 : -1;
    this.doorState[i] = v;
  }
  isDoorClosed(cx, cz) { return this.inBounds(cx, cz) && this.doorState[this.index(cx, cz)] !== 0; }
  /** True when segment a->b strictly crosses the closed door panel of cell (cx, cz). */
  doorCuts(cx, cz, ax, az, bx, bz) {
    if (!this.inBounds(cx, cz)) return false;
    const s = this.doorState[this.index(cx, cz)]; if (!s) return false;
    const T = TILE, pa = s === 1 ? az : ax, pb = s === 1 ? bz : bx, c = ((s === 1 ? cz : cx) + 0.5) * T;
    const da = pa - c, db = pb - c; if (da * db >= 0) return false;
    const t = da / (da - db), u = s === 1 ? ax + (bx - ax) * t : az + (bz - az) * t, u0 = (s === 1 ? cx : cz) * T;
    return u >= u0 && u <= u0 + T;
  }
  /** Number of closed door panels the straight segment a->b crosses (walls ignored). */
  closedDoorsBetween(ax, az, bx, bz) {
    if (!this.closedDoors) return 0;
    let cx = Math.floor(ax / TILE), cz = Math.floor(az / TILE), n = this.doorCuts(cx, cz, ax, az, bx, bz) ? 1 : 0;
    const tx = Math.floor(bx / TILE), tz = Math.floor(bz / TILE), dx = bx - ax, dz = bz - az;
    const stepX = Math.sign(dx), stepZ = Math.sign(dz);
    const tDeltaX = stepX ? Math.abs(TILE / dx) : Infinity, tDeltaZ = stepZ ? Math.abs(TILE / dz) : Infinity;
    let tMaxX = stepX > 0 ? ((cx + 1) * TILE - ax) / dx : stepX < 0 ? (cx * TILE - ax) / dx : Infinity;
    let tMaxZ = stepZ > 0 ? ((cz + 1) * TILE - az) / dz : stepZ < 0 ? (cz * TILE - az) / dz : Infinity;
    for (let i = 0; i < 256 && !(cx === tx && cz === tz); i++) {
      if (tMaxX < tMaxZ) { cx += stepX; tMaxX += tDeltaX; } else { cz += stepZ; tMaxZ += tDeltaZ; }
      if (this.doorCuts(cx, cz, ax, az, bx, bz)) n++;
    }
    return n;
  }
  /** Noise attenuation factor between two points: 0.6 per closed door in the way. */
  doorMuffle(ax, az, bx, bz) { const n = this.closedDoorsBetween(ax, az, bx, bz); return n ? Math.pow(0.6, n) : 1; }

  index(cx, cz) { return cz * this.width + cx; }
  inBounds(cx, cz) { return cx >= 0 && cz >= 0 && cx < this.width && cz < this.height; }
  get(cx, cz) { return this.inBounds(cx, cz) ? this.cells[this.index(cx, cz)] : '#'; }

  /** Blocks movement (walls, lockers, crates). */
  isBlocked(cx, cz) {
    const c = this.get(cx, cz);
    return c === '#' || c === 'L' || c === 'C' || this.extraBlocked.has(this.index(cx, cz));
  }
  isWalkable(cx, cz) { return !this.isBlocked(cx, cz); }
  /** Blocks line of sight (walls, lockers). Crates are low and do not. */
  blocksSight(cx, cz) { const c = this.get(cx, cz); return c === '#' || c === 'L'; }

  worldToCell(x, z) { return { x: Math.floor(x / TILE), z: Math.floor(z / TILE) }; }
  cellToWorld(cx, cz) { return { x: (cx + 0.5) * TILE, z: (cz + 0.5) * TILE }; }

  /** All cells holding character ch, as [{x, z}] cell coords. */
  findAll(ch) {
    const out = [];
    for (let z = 0; z < this.height; z++) for (let x = 0; x < this.width; x++) if (this.get(x, z) === ch) out.push({ x, z });
    return out;
  }
  /** Walkable neighbours (4-dir) of a cell, as [{x, z}]. */
  openNeighbours(cx, cz) {
    return DIRS4.map(([dx, dz]) => ({ x: cx + dx, z: cz + dz })).filter(c => this.isWalkable(c.x, c.z));
  }

  /**
   * Push a circle (centre x,z, radius r) out of all blocked cells. Returns {x, z, hit}.
   * Run after each movement step. Steps should be < r to avoid tunnelling (callers sub-step).
   */
  resolveCircle(x, z, r) {
    let hit = false;
    const minCx = Math.floor((x - r) / TILE), maxCx = Math.floor((x + r) / TILE);
    const minCz = Math.floor((z - r) / TILE), maxCz = Math.floor((z + r) / TILE);
    for (let cz = minCz; cz <= maxCz; cz++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        let x0 = cx * TILE, x1 = x0 + TILE, z0 = cz * TILE, z1 = z0 + TILE;
        if (!this.isBlocked(cx, cz)) {
          const ds = this.closedDoors ? this.doorState[this.index(cx, cz)] : 0; if (!ds) continue;
          if (ds === 1) { z0 += TILE / 2 - DOOR_HALF; z1 = z0 + 2 * DOOR_HALF; } else { x0 += TILE / 2 - DOOR_HALF; x1 = x0 + 2 * DOOR_HALF; }
        }
        const px = Math.max(x0, Math.min(x, x1)), pz = Math.max(z0, Math.min(z, z1));
        let dx = x - px, dz = z - pz; const d2 = dx * dx + dz * dz;
        if (d2 >= r * r) continue;
        hit = true;
        if (d2 > 1e-8) {
          const d = Math.sqrt(d2), push = r - d; x += (dx / d) * push; z += (dz / d) * push;
        } else {
          // centre inside the box: push out along the shortest axis
          const l = x - x0, rr = x1 - x, t = z - z0, b = z1 - z, m = Math.min(l, rr, t, b);
          if (m === l) x = x0 - r; else if (m === rr) x = x1 + r; else if (m === t) z = z0 - r; else z = z1 + r;
        }
      }
    }
    return { x, z, hit };
  }

  /** True when the straight segment (ax,az)->(bx,bz) crosses no sight-blocking cell. Grid DDA. */
  hasLineOfSight(ax, az, bx, bz) {
    let cx = Math.floor(ax / TILE), cz = Math.floor(az / TILE);
    const tx = Math.floor(bx / TILE), tz = Math.floor(bz / TILE);
    const dx = bx - ax, dz = bz - az;
    const stepX = Math.sign(dx), stepZ = Math.sign(dz);
    const tDeltaX = stepX ? Math.abs(TILE / dx) : Infinity, tDeltaZ = stepZ ? Math.abs(TILE / dz) : Infinity;
    let tMaxX = stepX > 0 ? ((cx + 1) * TILE - ax) / dx : stepX < 0 ? (cx * TILE - ax) / dx : Infinity;
    let tMaxZ = stepZ > 0 ? ((cz + 1) * TILE - az) / dz : stepZ < 0 ? (cz * TILE - az) / dz : Infinity;
    const doors = this.closedDoors > 0;
    if (doors && this.doorCuts(cx, cz, ax, az, bx, bz)) return false;
    for (let i = 0; i < 256; i++) {
      if (cx === tx && cz === tz) return true;
      if (tMaxX < tMaxZ) { cx += stepX; tMaxX += tDeltaX; } else { cz += stepZ; tMaxZ += tDeltaZ; }
      if (doors && this.doorCuts(cx, cz, ax, az, bx, bz)) return false; // closed door panel (also in the target cell)
      if (cx === tx && cz === tz) return true; // target cell itself never blocks (e.g. a hidden player in a locker)
      if (this.blocksSight(cx, cz)) return false;
    }
    return true;
  }

  /** Like hasLineOfSight but for movement: a circle of radius r can travel straight between the points. */
  hasClearPath(ax, az, bx, bz, r = 0.4) {
    const len = Math.hypot(bx - ax, bz - az); const steps = Math.ceil(len / (r * 0.5)) + 1;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps, x = ax + (bx - ax) * t, z = az + (bz - az) * t;
      const res = this.resolveCircle(x, z, r);
      if (res.hit) return false;
    }
    return true;
  }

  /**
   * A* from world point a to world point b (8-dir, no corner cutting).
   * Returns an array of world waypoints [{x, z}] (cell centres, smoothed, last = exact target when walkable),
   * or null when unreachable. The start point is not included.
   */
  findPath(ax, az, bx, bz, { smooth = true, radius = 0.45 } = {}) {
    let s = this.worldToCell(ax, az), g = this.worldToCell(bx, bz);
    if (this.isBlocked(g.x, g.z)) { const n = this.nearestWalkable(g.x, g.z); if (!n) return null; g = n; }
    if (this.isBlocked(s.x, s.z)) { const n = this.nearestWalkable(s.x, s.z); if (!n) return null; s = n; }
    const W = this.width, N = W * this.height;
    const gScore = new Float32Array(N).fill(Infinity), came = new Int32Array(N).fill(-1), closed = new Uint8Array(N);
    const si = this.index(s.x, s.z), gi = this.index(g.x, g.z);
    gScore[si] = 0;
    const open = [si]; const f = new Float32Array(N).fill(Infinity);
    const h = (i) => { const x = i % W, z = (i / W) | 0, dx = Math.abs(x - g.x), dz = Math.abs(z - g.z); return Math.max(dx, dz) + 0.414 * Math.min(dx, dz); };
    f[si] = h(si);
    while (open.length) {
      let bi = 0; for (let k = 1; k < open.length; k++) if (f[open[k]] < f[open[bi]]) bi = k;
      const cur = open[bi]; open[bi] = open[open.length - 1]; open.pop();
      if (cur === gi) break;
      if (closed[cur]) continue; closed[cur] = 1;
      const cx = cur % W, cz = (cur / W) | 0;
      for (const [dx, dz] of DIRS8) {
        const nx = cx + dx, nz = cz + dz;
        if (this.isBlocked(nx, nz)) continue;
        if (dx && dz && (this.isBlocked(cx + dx, cz) || this.isBlocked(cx, cz + dz))) continue;
        const ni = this.index(nx, nz); if (closed[ni]) continue;
        const ng = gScore[cur] + (dx && dz ? 1.414 : 1) + (this.doorState[ni] ? this.doorCost : 0);
        if (ng < gScore[ni]) { gScore[ni] = ng; came[ni] = cur; f[ni] = ng + h(ni); open.push(ni); }
      }
    }
    if (si !== gi && came[gi] === -1) return null;
    const cells = []; for (let i = gi; i !== si && i !== -1; i = came[i]) cells.push(i);
    cells.reverse();
    let pts = cells.map(i => this.cellToWorld(i % W, (i / W) | 0));
    if (!this.isBlocked(...Object.values(this.worldToCell(bx, bz))) && pts.length) pts[pts.length - 1] = { x: bx, z: bz };
    if (pts.length === 0) pts = [{ x: bx, z: bz }];
    if (smooth && pts.length > 1) {
      const out = []; let from = { x: ax, z: az }, k = 0;
      while (k < pts.length) {
        let far = k;
        for (let j = pts.length - 1; j > k; j--) if (this.hasClearPath(from.x, from.z, pts[j].x, pts[j].z, radius)) { far = j; break; }
        out.push(pts[far]); from = pts[far]; k = far + 1;
      }
      pts = out;
    }
    return pts;
  }

  /** Nearest walkable cell to (cx, cz) by BFS, or null. */
  nearestWalkable(cx, cz) {
    const seen = new Set([cx + ',' + cz]); const q = [{ x: cx, z: cz }];
    while (q.length) {
      const c = q.shift(); if (this.isWalkable(c.x, c.z)) return c;
      for (const [dx, dz] of DIRS4) { const n = { x: c.x + dx, z: c.z + dz }; const k = n.x + ',' + n.z; if (this.inBounds(n.x, n.z) && !seen.has(k)) { seen.add(k); q.push(n); } }
    }
    return null;
  }

  /** Random walkable cell centre (world coords) within `radius` metres of (x, z), or null. */
  randomWalkableNear(x, z, radius, rng = Math.random) {
    for (let i = 0; i < 40; i++) {
      const a = rng() * Math.PI * 2, d = rng() * radius;
      const c = this.worldToCell(x + Math.cos(a) * d, z + Math.sin(a) * d);
      if (this.isWalkable(c.x, c.z)) return this.cellToWorld(c.x, c.z);
    }
    return null;
  }
}
