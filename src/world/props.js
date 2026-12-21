// Prop builders. Each function appends geometry to static batches via `add(material, geometry, matrix, tint?, uvScale?)`.
// Positions are world space; `M` is a parent Matrix4 (local -> world) where given.
import * as THREE from 'three';
import { mat } from './util.js';

// Shared unit geometries (init only).
export const G = {
  box: new THREE.BoxGeometry(1, 1, 1),
  cyl6: new THREE.CylinderGeometry(1, 1, 1, 6, 1),
  cyl8: new THREE.CylinderGeometry(1, 1, 1, 8, 1),
  cyl8o: new THREE.CylinderGeometry(1, 1, 1, 8, 1, true),
  cyl16o: new THREE.CylinderGeometry(1, 1, 1, 16, 1, true),
  cyl16: new THREE.CylinderGeometry(1, 1, 1, 16, 1),
  torus: new THREE.TorusGeometry(1, 0.04, 4, 20),
  disc16: new THREE.CircleGeometry(1, 16).rotateX(-Math.PI / 2),
  sphere: new THREE.SphereGeometry(1, 8, 6),
};
G.cyl16in = invert(new THREE.CylinderGeometry(1, 1, 1, 16, 1, true));

function invert(geo) {
  const ix = geo.index.array; for (let i = 0; i < ix.length; i += 3) { const t = ix[i]; ix[i] = ix[i + 2]; ix[i + 2] = t; }
  const n = geo.attributes.normal.array; for (let i = 0; i < n.length; i++) n[i] = -n[i];
  return geo;
}

const _m = new THREE.Matrix4();
/** world = M * local */
const W = (M, local) => (M ? _m.multiplyMatrices(M, local) : local);

/** Box with centre (x,y,z), size (sx,sy,sz), yaw ry. */
export function box(add, matName, M, x, y, z, sx, sy, sz, ry = 0, tint = null, rx = 0, rz = 0) {
  add(matName, G.box, W(M, mat(x, y, z, rx, ry, rz, sx, sy, sz)), tint);
}

/** Cylinder segment between two points (radius r). */
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _d = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0), _q = new THREE.Quaternion();
export function cylBetween(add, matName, x0, y0, z0, x1, y1, z1, r, geo = G.cyl8o, tint = null, uvTile = 1) {
  _a.set(x0, y0, z0); _b.set(x1, y1, z1); _d.subVectors(_b, _a); const len = _d.length(); _d.normalize();
  _q.setFromUnitVectors(_up, _d);
  const m = new THREE.Matrix4().compose(_a.add(_b).multiplyScalar(0.5), _q, new THREE.Vector3(r, len, r));
  add(matName, geo, m, tint, [1, len / uvTile]);
}

/** Wooden crate stack / tallow blocks filling roughly a 3x3 cell centred at (cx, cz). */
export function crates(add, wx, wz, rng) {
  if (rng() < 0.3) { // pallet of tallow blocks
    const ry = (rng() - 0.5) * 0.3;
    const M = mat(wx, 0, wz, 0, ry);
    box(add, 'wood', M, 0, 0.07, 0, 2.4, 0.14, 2.2);
    for (let layer = 0; layer < 3 + (rng() * 2 | 0); layer++) for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) {
      if (layer > 2 && rng() < 0.4) continue;
      const t = 0.85 + rng() * 0.2;
      box(add, 'wax', M, -0.9 + i * 0.6 + (rng() - 0.5) * 0.04, 0.14 + 0.16 + layer * 0.32, -0.7 + j * 0.7, 0.56, 0.3, 0.66, (rng() - 0.5) * 0.06, [t, t, t * 0.95]);
    }
    return;
  }
  const n = 3 + (rng() * 2 | 0);
  const spots = [[-0.7, -0.7], [0.7, -0.7], [-0.7, 0.7], [0.7, 0.7]];
  for (let i = 0; i < n; i++) {
    const [ox, oz] = spots[i]; const s = 1.15 + rng() * 0.3; const ry = (rng() - 0.5) * 0.4;
    const t = 0.6 + rng() * 0.5; const tint = [t, t * 0.95, t * 0.9];
    box(add, 'wood', null, wx + ox + (rng() - 0.5) * 0.15, s / 2, wz + oz + (rng() - 0.5) * 0.15, s, s, s, ry, tint);
    if (rng() < 0.45) { const s2 = 0.8 + rng() * 0.3; box(add, 'wood', null, wx + ox, s + s2 / 2, wz + oz, s2, s2, s2, ry + (rng() - 0.5) * 0.6, tint); }
  }
}

/** Rusted rendering vat with a skin of wax inside. */
export function vat(add, wx, wz, rng, H) {
  const R = 1.22, h = 1.3;
  add('rust', G.cyl16o, mat(wx, h / 2, wz, 0, rng() * 6, 0, R, h, R), null, [3, 1]);
  add('rust', G.cyl16in, mat(wx, h / 2 + 0.02, wz, 0, 0, 0, R - 0.05, h - 0.04, R - 0.05), [0.6, 0.6, 0.6], [3, 1]);
  add('rust', G.torus, mat(wx, h, wz, Math.PI / 2, 0, 0, R - 0.02, R - 0.02, 1.2));
  for (const y of [0.25, 0.85]) add('rust', G.cyl16o, mat(wx, y, wz, 0, 0, 0, R + 0.03, 0.08, R + 0.03));
  const level = 0.55 + rng() * 0.5; const wt = 0.55 + rng() * 0.25;
  add('wax', G.disc16, mat(wx, level, wz, 0, 0, 0, R - 0.06, 1, R - 0.06), [wt, wt * 0.95, wt * 0.8]);
  for (let i = 0; i < 9; i++) { // drips down the outside
    const a = rng() * Math.PI * 2, len = 0.2 + rng() * 0.9, w = 0.03 + rng() * 0.05;
    box(add, 'wax', null, wx + Math.cos(a) * (R + 0.012), h - len / 2, wz + Math.sin(a) * (R + 0.012), w, len, 0.025, -a + Math.PI / 2);
  }
  // foot ring + a feed pipe up to the ceiling on some
  add('rust', G.cyl16o, mat(wx, 0.04, wz, 0, 0, 0, R + 0.06, 0.08, R + 0.06));
  if (rng() < 0.6) { const a = rng() * Math.PI * 2, px = wx + Math.cos(a) * 0.8, pz = wz + Math.sin(a) * 0.8; cylBetween(add, 'rust', px, h + 0.35, pz, px, H, pz, 0.07); cylBetween(add, 'rust', px, h + 0.35, pz, px, h - 0.1, pz, 0.07); }
}

/** Shelving unit with rows of candles; two units per cell. */
export function candleShelves(add, wx, wz, rng, alongX) {
  const ry = alongX ? 0 : Math.PI / 2;
  for (const off of [-0.65, 0.65]) {
    const M = mat(wx + (alongX ? 0 : off), 0, wz + (alongX ? off : 0), 0, ry);
    for (const px of [-1.25, 1.25]) for (const pz of [-0.3, 0.3]) box(add, 'wood', M, px, 1.0, pz, 0.06, 2.0, 0.06);
    for (const y of [0.15, 0.7, 1.25, 1.8]) {
      box(add, 'wood', M, 0, y, 0, 2.56, 0.035, 0.66);
      if (y > 1.7) continue;
      for (let i = 0; i < 16; i++) for (const r of [-0.15, 0.15]) {
        if (rng() < 0.2) continue;
        const hgt = 0.18 + rng() * 0.15, t = 0.75 + rng() * 0.25;
        add('wax', G.cyl6, W(M, mat(-1.12 + i * 0.15, y + 0.02 + hgt / 2, r + (rng() - 0.5) * 0.04, 0, 0, (rng() < 0.15 ? 0.3 : 0), 0.028, hgt, 0.028)), [t, t * 0.97, t * 0.9]);
      }
    }
  }
}

/** Dipping rack: trestles, rods with pairs of hanging tapers, drip tray. */
export function dippingRack(add, wx, wz, rng, alongX) {
  const M = mat(wx, 0, wz, 0, alongX ? 0 : Math.PI / 2);
  for (const ex of [-1.3, 1.3]) {
    box(add, 'wood', M, ex, 1.05, -0.55, 0.08, 2.1, 0.08, 0, null, 0.12);
    box(add, 'wood', M, ex, 1.05, 0.55, 0.08, 2.1, 0.08, 0, null, -0.12);
    box(add, 'wood', M, ex, 0.5, 0, 0.06, 0.06, 1.3);
  }
  for (const rz of [-0.3, 0, 0.3]) {
    box(add, 'wood', M, 0, 1.95, rz, 2.7, 0.05, 0.05);
    for (let i = 0; i < 16; i++) {
      if (rng() < 0.12) continue;
      const x = -1.1 + i * 0.147, len = 0.3 + rng() * 0.25, t = 0.7 + rng() * 0.3;
      for (const s of [-0.03, 0.03]) {
        box(add, 'wax', M, x, 1.95 - 0.05, rz + s, 0.006, 0.1, 0.006, 0, [0.2, 0.2, 0.2]);
        add('wax', G.cyl6, W(M, mat(x, 1.9 - len / 2, rz + s, 0, 0, 0, 0.018, len, 0.018)), [t, t * 0.96, t * 0.85]);
      }
    }
  }
  box(add, 'rust', M, 0, 0.35, 0, 2.6, 0.06, 1.1);
  box(add, 'wax', M, 0, 0.385, 0, 2.5, 0.01, 1.0, 0, [0.7, 0.65, 0.5]);
  for (const ex of [-1.2, 1.2]) for (const ez of [-0.5, 0.5]) box(add, 'rust', M, ex, 0.17, ez, 0.05, 0.34, 0.05);
}

/** Cluster of candle stubs on the floor at (x, z). Pushes lit flame positions into `flames`. */
export function candleCluster(add, x, z, n, rng, flames, litChance = 0) {
  for (let i = 0; i < n; i++) {
    const a = rng() * Math.PI * 2, d = rng() * 0.22, r = 0.02 + rng() * 0.025, h = 0.04 + rng() * 0.16;
    const px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d, t = 0.7 + rng() * 0.3;
    add('wax', G.cyl6, mat(px, h / 2, pz, 0, 0, 0, r, h, r), [t, t * 0.95, t * 0.8]);
    add('wax', G.disc16, mat(px, 0.004 + rng() * 0.002, pz, 0, 0, 0, r * 2.4, 1, r * 2.4), [t * 0.9, t * 0.85, t * 0.7]);
    if (rng() < litChance) flames.push(px, h + 0.025, pz);
  }
}

/** Irregular flat wax puddle. */
export function puddle(add, x, z, rad, rng) {
  const segs = 12, pos = [0, 0, 0], uv = [0.5, 0.5], idx = [];
  for (let i = 0; i < segs; i++) {
    const a = i / segs * Math.PI * 2, r = rad * (0.6 + rng() * 0.5);
    pos.push(Math.cos(a) * r, 0, Math.sin(a) * r); uv.push(0.5 + Math.cos(a) * 0.5, 0.5 + Math.sin(a) * 0.5);
    idx.push(0, 1 + ((i + 1) % segs), 1 + i);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(pos.length).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setIndex(idx);
  const t = 0.38 + rng() * 0.25;
  add('wax', geo, mat(x, 0.005 + rng() * 0.004, z, 0, rng() * 6), [t, t * 0.93, t * 0.75]);
}

/** Hanging chain from the ceiling (y top) down to y bottom, with a hook. */
/** Low floor litter around (x, z), all under ~0.2 m so walking over it reads fine: broken tallow blocks, a split
 *  plank, a tipped pail, concrete rubble. */
export function debris(add, x, z, rng) {
  const kind = rng();
  const r = () => (rng() - 0.5);
  if (kind < 0.4) { // a dropped tray's worth of tallow blocks, some snapped
    const n = 2 + (rng() * 4 | 0);
    for (let i = 0; i < n; i++) {
      const t = 0.72 + rng() * 0.2, s = 0.5 + rng() * 0.5;
      box(add, 'wax', null, x + r() * 0.9, 0.05 * s, z + r() * 0.9, 0.3 * s, 0.1 * s, 0.18 * s, rng() * 6, [t, t * 0.95, t * 0.8], r() * 0.3, r() * 0.3);
    }
  } else if (kind < 0.65) { // split plank and splinters
    const a = rng() * 6, t = [0.55, 0.5, 0.44];
    box(add, 'wood', null, x, 0.025, z, 1.3 + rng() * 0.6, 0.04, 0.16, a, t, 0, r() * 0.1);
    for (let i = 0; i < 3; i++) box(add, 'wood', null, x + r() * 0.8, 0.015, z + r() * 0.8, 0.25 + rng() * 0.2, 0.025, 0.05, rng() * 6, t);
  } else if (kind < 0.82) { // tipped pail with a tongue of wax spilled out of it
    const a = rng() * 6, ca = Math.cos(a), sa = Math.sin(a);
    add('rust', G.cyl16, mat(x, 0.14, z, Math.PI / 2, a, 0, 0.14, 0.3, 0.14), [0.55, 0.52, 0.48]);
    box(add, 'wax', null, x + sa * 0.35, 0.01, z + ca * 0.35, 0.22, 0.015, 0.4, a, [0.82, 0.78, 0.62]);
  } else { // rubble fallen from the ceiling
    for (let i = 0; i < 6; i++) {
      const s = 0.05 + rng() * 0.12;
      box(add, 'rust', null, x + r() * 0.7, s / 2, z + r() * 0.7, s * 1.3, s, s, rng() * 6, [0.42, 0.41, 0.39], r(), r());
    }
  }
}

/** Waist-high stack of tallow blocks against a wall; `dx, dz` point from the cell into that wall. Kept 0.28 m deep
 *  so the player (radius 0.35) never walks into it. */
export function blockStack(add, x, z, dx, dz, rng) {
  const ry = Math.atan2(dx, dz), along = [dz, -dx];
  const rows = 2 + (rng() * 3 | 0), cols = 2 + (rng() * 2 | 0);
  for (let row = 0; row < rows; row++) for (let c = 0; c < cols - (row > 1 && rng() < 0.5 ? 1 : 0); c++) {
    const o = (c - (cols - 1) / 2) * 0.34 + (row % 2) * 0.08, t = 0.78 + rng() * 0.14;
    box(add, 'wax', null, x + along[0] * o, 0.06 + row * 0.12, z + along[1] * o, 0.32, 0.11, 0.26, ry + (rng() - 0.5) * 0.12, [t, t * 0.95, t * 0.79]);
  }
}

export function chain(add, x, z, top, bottom, rng) {
  const link = 0.07; let y = top; let k = 0; const ry = rng() * Math.PI;
  while (y > bottom) { box(add, 'rust', null, x, y - link / 2, z, k % 2 ? 0.012 : 0.04, link, k % 2 ? 0.04 : 0.012, ry, [0.7, 0.7, 0.7]); y -= link * 0.85; k++; }
  box(add, 'rust', null, x, y - 0.05, z, 0.015, 0.1, 0.015, ry);
  box(add, 'rust', null, x + 0.03 * Math.cos(ry), y - 0.1, z - 0.03 * Math.sin(ry), 0.07, 0.015, 0.015, ry);
}

/** Caged ceiling bulb fixture (bulb itself is instanced separately). Returns bulb centre y. */
export function lampFixture(add, x, z, H) {
  const by = H - 0.62;
  add('rust', G.cyl8, mat(x, H - 0.015, z, 0, 0, 0, 0.16, 0.03, 0.16), [0.5, 0.5, 0.5]);
  add('rust', G.cyl8, mat(x, H - 0.25, z, 0, 0, 0, 0.018, 0.47, 0.018), [0.5, 0.5, 0.5]);
  add('rust', G.cyl8, mat(x, by + 0.12, z, 0, 0, 0, 0.045, 0.09, 0.045), [0.4, 0.4, 0.4]);
  add('rust', G.cyl16o, mat(x, by + 0.08, z, 0, 0, 0, 0.11, 0.02, 0.11), [0.4, 0.4, 0.4]);
  for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2; box(add, 'rust', null, x + Math.cos(a) * 0.1, by - 0.02, z + Math.sin(a) * 0.1, 0.01, 0.2, 0.01, 0, [0.4, 0.4, 0.4]); }
  add('rust', G.torus, mat(x, by - 0.1, z, Math.PI / 2, 0, 0, 0.1, 0.1, 0.25), [0.4, 0.4, 0.4]);
  return by;
}

/** Locker body (open front box) in bank-local space; door plane at z = 0, interior towards -z. */
export function lockerBody(add, M, cx) {
  const D = 0.8, Hh = 2.12, T = 0.03;
  box(add, 'metal', M, cx, Hh / 2, -D, 1.0, Hh, T);                // back
  for (const sx of [-0.5, 0.5]) box(add, 'metal', M, cx + sx, Hh / 2, -D / 2, T, Hh, D); // sides
  box(add, 'metal', M, cx, Hh - T / 2, -D / 2, 1.0, T, D);        // top
  box(add, 'metal', M, cx, 0.05, -D / 2, 1.0, 0.1, D);             // plinth
  box(add, 'metal', M, cx, 1.85, -D + 0.1, 0.9, 0.02, 0.2, 0, [0.6, 0.6, 0.6]); // hat shelf
  box(add, 'metal', M, cx, 2.08, -0.01, 1.0, 0.06, 0.02);          // front header
}

/** Locker door geometry: hinge at x = 0, spans x 0..0.94, y 0.1..2.04. Vent slits at eye height + bottom. */
export function lockerDoorGeometry() {
  const parts = []; const T = 0.022, Wd = 0.94;
  const p = (x, y, sx, sy, sz = T) => parts.push([G.box, mat(x, y, 0, 0, 0, 0, sx, sy, sz)]);
  p(0.06, 1.07, 0.12, 1.94); p(Wd - 0.06, 1.07, 0.12, 1.94);   // stiles
  p(Wd / 2, 0.19, Wd - 0.24, 0.18);                              // bottom rail
  for (let i = 0; i < 4; i++) p(Wd / 2, 0.31 + i * 0.05, Wd - 0.24, 0.025); // lower vents
  p(Wd / 2, 0.98, Wd - 0.24, 0.98);                              // middle panel 0.49..1.47
  for (let i = 0; i < 6; i++) p(Wd / 2, 1.49 + i * 0.055, Wd - 0.24, 0.022); // eye-level slats (gaps ~3 cm)
  p(Wd / 2, 1.94, Wd - 0.24, 0.2);                               // top rail
  p(Wd - 0.16, 1.1, 0.03, 0.14, 0.05);                           // handle
  return parts;
}
