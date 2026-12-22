// Small helpers for the world module: seeded RNG and a static-geometry batcher (merge per chunk + material).
import * as THREE from 'three';

/** Deterministic RNG (mulberry32). Returns a function -> [0, 1). */
export function makeRng(seed = 1) {
  let a = seed >>> 0;
  return function rng() {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Integer hash -> [0, 1). Stable per (a, b, c). */
export function hash3(a, b, c = 0) {
  let h = (a * 374761393 + b * 668265263 + c * 2246822519) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const _v = new THREE.Vector3(), _n = new THREE.Vector3(), _nm = new THREE.Matrix3();

/** Accumulates triangles for one (chunk, material) pair. Built once at init, then turned into a Mesh. */
export class GeoBatch {
  constructor() { this.pos = []; this.nrm = []; this.uv = []; this.col = []; this.idx = []; this.count = 0; }

  /**
   * Append a geometry transformed by `matrix`. `color` is a per-vertex tint [r,g,b].
   * `uvScale` [su, sv] multiplies the geometry's UVs (for tiling along long pieces).
   */
  add(geo, matrix, color = null, uvScale = null) {
    const p = geo.attributes.position, n = geo.attributes.normal, t = geo.attributes.uv;
    _nm.getNormalMatrix(matrix);
    const base = this.count;
    const r = color ? color[0] : 1, g = color ? color[1] : 1, b = color ? color[2] : 1;
    const vc = geo.userData.shade ? geo.attributes.color : null; // opt-in: baked vertex shading, multiplied with the tint
    const su = uvScale ? uvScale[0] : 1, sv = uvScale ? uvScale[1] : 1;
    for (let i = 0; i < p.count; i++) {
      _v.fromBufferAttribute(p, i).applyMatrix4(matrix);
      this.pos.push(_v.x, _v.y, _v.z);
      if (n) { _n.fromBufferAttribute(n, i).applyMatrix3(_nm).normalize(); this.nrm.push(_n.x, _n.y, _n.z); } else this.nrm.push(0, 1, 0);
      if (t) this.uv.push(t.getX(i) * su, t.getY(i) * sv); else this.uv.push(0, 0);
      if (vc) this.col.push(r * vc.getX(i), g * vc.getY(i), b * vc.getZ(i)); else this.col.push(r, g, b);
    }
    if (geo.index) { const ix = geo.index.array; for (let i = 0; i < ix.length; i++) this.idx.push(base + ix[i]); }
    else for (let i = 0; i < p.count; i++) this.idx.push(base + i);
    this.count += p.count;
  }

  /** Append a quad (a,b,c,d counter-clockwise seen from the front) with explicit uvs [u0,v0,...] and normal. */
  quad(a, b, c, d, nx, ny, nz, uvs, color = null) {
    const base = this.count;
    const pts = [a, b, c, d];
    for (let k = 0; k < 4; k++) {
      const p = pts[k]; this.pos.push(p[0], p[1], p[2]); this.nrm.push(nx, ny, nz);
      const cc = color ? (Array.isArray(color[0]) ? color[k] : color) : null;
      this.col.push(cc ? cc[0] : 1, cc ? cc[1] : 1, cc ? cc[2] : 1);
    }
    this.uv.push(...uvs);
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    this.count += 4;
  }

  build() {
    if (!this.count) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    geo.setIndex(this.count > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    geo.computeBoundingSphere(); geo.computeBoundingBox();
    this.pos = this.nrm = this.uv = this.col = this.idx = null;
    return geo;
  }
}

/** Merge several (geometry, matrix) pairs into one standalone BufferGeometry (for dynamic props). */
export function mergeInto(parts) {
  const b = new GeoBatch();
  for (const [geo, m, c, s] of parts) b.add(geo, m, c, s);
  return b.build();
}

// Matrix helpers (init time only; allocation is fine here).
const _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(), _p = new THREE.Vector3();
export function mat(x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  _e.set(rx, ry, rz, 'YXZ'); _q.setFromEuler(_e); _p.set(x, y, z); _s.set(sx, sy, sz);
  return new THREE.Matrix4().compose(_p, _q, _s);
}
