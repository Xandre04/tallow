// Picks where the extra hiding spots go (tables to crawl under, paired wall vents) from the EXISTING grid.
// Pure logic (no three.js), deterministic, so it can run in node and survives map edits: nothing is hard-coded,
// every spot is validated against the layout it is given.

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const PLAIN = '.';

function hash(x, z, salt) {
  let h = (x * 374761393 + z * 668265263 + salt * 2246822519) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** BFS walking distance (cells, 4-dir) from cell s over walkable cells. Returns Int32Array (-1 unreachable). */
export function bfs(grid, s, blockedIdx = -1) {
  const dist = new Int32Array(grid.width * grid.height).fill(-1);
  if (!grid.isWalkable(s.x, s.z)) return dist;
  const q = [s.x, s.z]; dist[grid.index(s.x, s.z)] = 0;
  for (let h = 0; h < q.length; h += 2) {
    const x = q[h], z = q[h + 1], d = dist[grid.index(x, z)];
    for (const [dx, dz] of DIRS) {
      const nx = x + dx, nz = z + dz;
      if (!grid.isWalkable(nx, nz)) continue;
      const k = grid.index(nx, nz);
      if (k === blockedIdx || dist[k] >= 0) continue;
      dist[k] = d + 1; q.push(nx, nz);
    }
  }
  return dist;
}

const isDoorway = (grid, x, z) => grid.isWalkable(x, z) && (
  (grid.isBlocked(x - 1, z) && grid.isBlocked(x + 1, z)) || (grid.isBlocked(x, z - 1) && grid.isBlocked(x, z + 1)));

/** Cell is plain floor with no doorway / special cell (locker, pickup, waypoint, lift...) in its 3x3 block. */
function quietCell(grid, x, z) {
  if (grid.get(x, z) !== PLAIN) return false;
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
    const c = grid.get(x + dx, z + dz);
    if (c !== PLAIN && c !== '#' && c !== '*') return false;
    if (isDoorway(grid, x + dx, z + dz)) return false;
  }
  return true;
}

/**
 * Paired vents: a short duct straight through a 1-2 cell thick wall joining two rooms whose walking route is long.
 * Returns [{a:{x,z}, b:{x,z}, dir:[dx,dz] (a->b), wall:[{x,z}...], walk}] (cell coords; a/b are the floor cells).
 */
export function pickVents(grid, { count = 2, minWalk = 12, minApart = 8, busy = null } = {}) {
  const cands = [];
  for (let z = 0; z < grid.height; z++) for (let x = 0; x < grid.width; x++) {
    if (!quietCell(grid, x, z)) continue;
    for (const [dx, dz] of DIRS) {
      // a run of 1-2 plain wall cells, then quiet floor
      let k = 1; const wall = [];
      while (k <= 3 && grid.get(x + dx * k, z + dz * k) === '#') { wall.push({ x: x + dx * k, z: z + dz * k }); k++; }
      if (!wall.length || wall.length > 2) continue;
      const bx = x + dx * k, bz = z + dz * k;
      if (!quietCell(grid, bx, bz)) continue;
      // the wall faces either side must be plain flat wall (neighbours along the wall are wall too)
      const px = dz, pz = dx; // perpendicular
      let flat = true;
      for (const w of wall) for (const s of [-1, 1]) if (grid.get(w.x + px * s, w.z + pz * s) !== '#') flat = false;
      if (!flat) continue;
      if (dx < 0 || dz < 0) continue; // each pair once (a is always the -x / -z side)
      if (busy && (busy(x, z, dx, dz) || busy(bx, bz, -dx, -dz))) continue; // pipes or signs already on that wall
      cands.push({ a: { x, z }, b: { x: bx, z: bz }, dir: [dx, dz], wall });
    }
  }
  for (const c of cands) {
    const d = bfs(grid, c.a)[grid.index(c.b.x, c.b.z)];
    c.walk = d < 0 ? 999 : d;
    c.score = Math.min(c.walk, 30) - c.wall.length * 2 + hash(c.a.x, c.a.z, 7) * 3;
  }
  const good = cands.filter(c => c.walk >= minWalk && c.walk < 999).sort((p, q) => q.score - p.score);
  const out = [];
  const far = (p, q) => Math.max(Math.abs(p.x - q.x), Math.abs(p.z - q.z)) >= minApart;
  // greedy: best score, then prefer pairs far from the ones already chosen (spread over the level)
  const gap = (c) => out.reduce((m, o) => Math.min(m, Math.max(Math.abs(o.a.x - c.a.x), Math.abs(o.a.z - c.a.z))), 99);
  while (out.length < count) {
    let best = null, bestS = -Infinity;
    for (const c of good) {
      if (out.includes(c) || !out.every(o => far(o.a, c.a) && far(o.a, c.b) && far(o.b, c.a) && far(o.b, c.b))) continue;
      const sc = c.score + Math.min(gap(c), 30) * 0.8;
      if (sc > bestS) { bestS = sc; best = c; }
    }
    if (!best) break;
    out.push(best);
  }
  return out;
}

/**
 * Tables: plain floor cells along a straight wall, in a room (not a corridor), away from doorways and specials,
 * whose blocking keeps every reachable cell reachable. Returns [{x, z, dir:[dx,dz] (out from the wall)}].
 */
export function pickTables(grid, { count = 4, minApart = 9, avoid = [] } = {}) {
  const start = grid.findAll('P')[0] || grid.findAll('.')[0];
  const base = bfs(grid, start);
  const reach = base.reduce((n, v) => n + (v >= 0 ? 1 : 0), 0);
  const cands = [];
  for (let z = 0; z < grid.height; z++) for (let x = 0; x < grid.width; x++) {
    if (!quietCell(grid, x, z)) continue;
    if (avoid.some(a => Math.abs(a.x - x) <= 1 && Math.abs(a.z - z) <= 1)) continue;
    if (start && Math.abs(start.x - x) + Math.abs(start.z - z) < 3) continue;
    for (const [dx, dz] of DIRS) {
      if (grid.get(x - dx, z - dz) !== '#') continue;
      const px = dz, pz = dx;
      let ok = true;
      for (const s of [-1, 1]) {
        if (!grid.isWalkable(x + px * s, z + pz * s) || grid.get(x + px * s - dx, z + pz * s - dz) !== '#') ok = false;
        if (!grid.isWalkable(x + dx + px * s, z + dz + pz * s)) ok = false;
      }
      if (!ok || !grid.isWalkable(x + dx, z + dz) || !grid.isWalkable(x + dx * 2, z + dz * 2)) continue;
      // roomy: most of the 5x5 block is floor
      let open = 0;
      for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) if (grid.isWalkable(x + i, z + j)) open++;
      if (open < 14) continue;
      cands.push({ x, z, dir: [dx, dz], score: hash(x, z, 3) });
    }
  }
  cands.sort((p, q) => p.score - q.score);
  const out = [];
  for (const c of cands) {
    if (out.length >= count) break;
    if (!out.every(o => Math.max(Math.abs(o.x - c.x), Math.abs(o.z - c.z)) >= minApart)) continue;
    // connectivity: blocking this cell (plus the ones already chosen) must not cut anything off
    const idx = grid.index(c.x, c.z);
    grid.extraBlocked.add(idx);
    const d = bfs(grid, start);
    const n = d.reduce((m, v) => m + (v >= 0 ? 1 : 0), 0);
    grid.extraBlocked.delete(idx);
    if (n !== reach - 1 - out.length) continue;
    out.push(c);
    grid.extraBlocked.add(idx); // provisional, so the next check accounts for it
  }
  for (const c of out) grid.extraBlocked.delete(grid.index(c.x, c.z));
  return out;
}
