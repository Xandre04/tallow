// Per-run layout: fuses, batteries and the keypad-code note move between candidate cells each run.
// Each fuse keeps to its own region so the pacing of the floor holds. Pure data + one function, no three.js.
// Cells are [x, z]. The first entry of each group is the default spot written in MAP_ROWS.

export const FUSE_GROUPS = [
  { region: 'north-east offices', cells: [[38, 3], [42, 8], [34, 11], [41, 1]] },
  { region: 'vat hall',           cells: [[15, 8], [29, 2], [20, 10], [10, 1]] },
  { region: 'west rooms',         cells: [[4, 17], [6, 9], [2, 23], [6, 19]] },
  // Locked in a wire cage with a keypad (code in a note). The cage is built around whichever cell is picked.
  { region: 'south store',        cells: [[20, 22], [17, 21], [23, 21], [23, 24]], cage: true },
  // Behind the boiler-room shutter (valve puzzle).
  { region: 'boiler annex',       cells: [[37, 37], [40, 37], [40, 39], [36, 39]], shutter: true },
];
// In the cage group the first cell (20, 22) is only the map default: a cage needs a wall at its back.
export const CAGE_SPOTS = [[17, 21], [23, 21], [23, 24]];

export const BATTERY_GROUPS = [
  [[14, 7], [10, 10], [21, 6]],
  [[27, 9], [24, 1], [30, 6]],
  [[42, 19], [43, 16], [40, 24]],
  [[5, 27], [1, 22], [13, 29]],
  [[5, 36], [14, 35], [33, 41]],
];

// Where the maintenance chit with the cage code can be lying (never in the same region as the cage).
export const CODE_NOTE_SPOTS = [[26, 17], [42, 22], [2, 30], [11, 35]];

/** Seeded RNG (mulberry32), or Math.random when seed is null. */
export function runRng(seed) {
  if (seed === null || seed === undefined || Number.isNaN(seed)) return Math.random;
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Seed from ?seed= (tests), else null (Math.random). */
export function seedFromUrl() {
  try {
    const s = new URLSearchParams(location.search).get('seed');
    return s === null || s === '' ? null : (parseInt(s, 10) >>> 0);
  } catch { return null; }
}

/**
 * Picks this run's spots and rewrites `rows` (array of strings) accordingly.
 * Returns { rows, fuses: [{x, z, region, cage, shutter}], batteries: [[x,z]], codeNote: [x,z] }.
 */
export function pickRunLayout(rows, rng = Math.random) {
  const g = rows.map(r => r.split(''));
  const pick = (list) => list[Math.floor(rng() * list.length) % list.length];
  for (const r of g) for (let x = 0; x < r.length; x++) if (r[x] === 'F' || r[x] === 'B') r[x] = '.';
  const fuses = FUSE_GROUPS.map(gr => {
    const [x, z] = gr.cage ? pick(CAGE_SPOTS) : pick(gr.cells);
    g[z][x] = 'F';
    return { x, z, region: gr.region, cage: !!gr.cage, shutter: !!gr.shutter };
  });
  const batteries = BATTERY_GROUPS.map(list => { const [x, z] = pick(list); g[z][x] = 'B'; return [x, z]; });
  const codeNote = pick(CODE_NOTE_SPOTS);
  return { rows: g.map(r => r.join('')), fuses, batteries, codeNote };
}
