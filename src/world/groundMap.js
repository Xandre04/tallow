// A map of the whole floor, 5 texels per metre, read by the floor shader and the water:
//   R nearness (1 .. 0 over 0.7 m) to the line between two floor types, G the same for walls, B water depth / 0.6 m.
// The depth is only for the eye (the floor stays flat); World.getFloorType uses it so that wading sounds wet.
import * as THREE from 'three';
import { noiseField } from './textures.js';

const PER_M = 5, REACH = 0.7, MAX_DEPTH = 0.6;
/** Flooded patches: [name, blobs [x, z, radius] in metres]. All in rooms and corridors that were there already. */
export const POOLS = [
  ['Changing Room', [[16.6, 10.0, 1.7], [18.4, 11.2, 1.2]]],
  ['Wash Room', [[10.2, 70.6, 2.5], [13.2, 72.4, 1.8]]],
  ['Pump Room', [[118.5, 53.0, 3.0], [123.4, 54.4, 2.3], [113.8, 51.6, 1.6]]],
  ['Cold Store', [[124.6, 71.6, 2.3], [127.8, 70.2, 1.5]]],
  ['Service Tunnel', [[21.0, 106.6, 1.9], [24.6, 107.4, 1.6], [28.0, 106.8, 1.9]]],
  ['Vat Hall', [[45.2, 28.6, 2.3], [48.4, 30.2, 1.5]]],
  ['Lower Corridor', [[73.0, 80.4, 1.8], [76.2, 81.4, 1.4]]],
  ['Boiler House', [[92.0, 121.4, 2.3], [95.2, 120.2, 1.6]]],
];

export class GroundMap {
  constructor(grid, zoneAt) {
    const T = grid.tile, W = Math.ceil(grid.width * T * PER_M), H = Math.ceil(grid.height * T * PER_M);
    this.w = W; this.h = H; this.size = new THREE.Vector2(W / PER_M, H / PER_M);
    const d = (this.data = new Uint8Array(W * H * 4)), n = noiseField(256, 12, 3, 521);
    const solid = (x, z) => { const c = grid.get(x, z); return c === '#' || c === 'L'; };
    const keep = ['F', 'B', 'N'].flatMap((k) => grid.findAll(k)).map((c) => [(c.x + 0.5) * T, (c.z + 0.5) * T]); // this run's fuses, batteries and notes lie on dry floor
    const depth = (x, z, i, j) => {
      let v = 0;
      for (const [, blobs] of POOLS) for (const [bx, bz, r] of blobs) { const q = 1 - Math.hypot(x - bx, z - bz) / (r * 1.25); if (q > 0) v = v + q - v * q * 0.6; }
      if (v > 0) for (const [kx, kz] of keep) v *= Math.max(0, Math.min(1, (Math.hypot(x - kx, z - kz) - 0.5) / 0.9));
      return v > 0 ? Math.max(0, Math.min(1, (v - 0.2 + (n[(j & 255) * 256 + (i & 255)] - 0.5) * 0.42) * 0.95)) : 0;
    };
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      const x = (i + 0.5) / PER_M, z = (j + 0.5) / PER_M, cx = Math.floor(x / T), cz = Math.floor(z / T), o = (j * W + i) * 4;
      if (solid(cx, cz)) { d[o + 1] = 255; continue; } // so filtering doesn't fade the dirt at the foot of the wall
      const lx = x - cx * T, lz = z - cz * T, zone = zoneAt(cx, cz);
      let seam = REACH, wall = REACH;
      for (const [dx, dz, q] of [[-1, 0, lx], [1, 0, T - lx], [0, -1, lz], [0, 1, T - lz]]) {
        if (q >= REACH) continue;
        if (solid(cx + dx, cz + dz)) wall = Math.min(wall, q); else if (zoneAt(cx + dx, cz + dz) !== zone) seam = Math.min(seam, q);
      }
      d[o] = 255 * (1 - seam / REACH); d[o + 1] = 255 * (1 - wall / REACH); d[o + 2] = 255 * depth(x, z, i, j); d[o + 3] = 255;
    }
    const t = (this.texture = new THREE.DataTexture(d, W, H, THREE.RGBAFormat));
    t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
  }

  /** Depth (m, as it looks) of the water over a point; 0 where it's dry. */
  depthAt(x, z) {
    const i = Math.floor(x * PER_M), j = Math.floor(z * PER_M);
    return i < 0 || j < 0 || i >= this.w || j >= this.h ? 0 : this.data[(j * this.w + i) * 4 + 2] / 255 * MAX_DEPTH;
  }
}
