// Prop builders. Each function appends geometry to static batches via `add(material, geometry, matrix, tint?, uvScale?)`.
// Positions are world space; `M` is a parent Matrix4 (local -> world) where given.
import * as THREE from 'three';
import { mat, hash3 } from './util.js';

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
    crate(add, wx + ox + (rng() - 0.5) * 0.15, 0, wz + oz + (rng() - 0.5) * 0.15, s, ry, tint, rng);
    if (rng() < 0.45) { const s2 = 0.8 + rng() * 0.3; crate(add, wx + ox, s, wz + oz, s2, ry + (rng() - 0.5) * 0.6, tint, rng); }
  }
}

/** One shipping crate of size s standing at (x, y, z): the stencilled box, framed with proud edge battens, a
 *  diagonal brace on two faces, lid slats with a gap, the odd slat sprung loose. */
function crate(add, x, y, z, s, ry, tint, rng) {
  const M = mat(x, y, z, 0, ry), e = 0.06 * s, h = s / 2, d = tint.map(v => v * 0.8);
  box(add, 'wood', M, 0, h, 0, s - 0.02, s - 0.02, s - 0.02, 0, tint);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(add, 'wood', M, sx * (h - e * 0.15), h, sz * (h - e * 0.15), e, s, e, 0, d); // corner posts
  for (const yy of [e / 2, s - e / 2]) for (const sx of [-1, 1]) {
    box(add, 'wood', M, sx * (h - e * 0.15), yy, 0, e, e, s - 2 * e, 0, d);                                    // rails
    box(add, 'wood', M, 0, yy, sx * (h - e * 0.15), s - 2 * e, e, e, 0, d);
  }
  const diag = Math.hypot(s - 2 * e, s - 2 * e), ang = Math.PI / 4;
  box(add, 'wood', M, 0, h, h + 0.02, diag, e * 0.8, 0.025, 0, d, 0, ang);                                         // braces
  box(add, 'wood', M, -h - 0.02, h, 0, 0.025, e * 0.8, diag, 0, d, -ang, 0);
  for (let k = 0; k < 4; k++) {                                                                                       // lid slats
    if (k === 2 && rng() < 0.3) continue;
    const loose = rng() < 0.12 ? 0.12 : 0;
    box(add, 'wood', M, -h + (k + 0.5) * s / 4, s + 0.012 + loose * 0.3, 0, s / 4 - 0.025, 0.022, s, 0, tint, loose, 0);
  }
}

// Rendering vat body, unit scale (radius ~1, height 1): flanged foot, slight belly, narrowing to the rim.
G.vatOuter = new THREE.LatheGeometry([[0.93, 0], [1.0, 0.02], [1.0, 0.06], [0.985, 0.08], [1.015, 0.3], [1.025, 0.55], [1.01, 0.85], [0.985, 1.0]].map(([x, y]) => new THREE.Vector2(x, y)), 28);
G.vatInner = invert(new THREE.LatheGeometry([[0.94, 1.0], [0.96, 0.6], [0.92, 0.12], [0.6, 0.04], [0.001, 0.03]].map(([x, y]) => new THREE.Vector2(x, y)), 28));
G.taper = new THREE.CylinderGeometry(0.55, 1, 1, 7, 1);         // narrow top, wide bottom (drips, tapers flipped)
G.lump = new THREE.SphereGeometry(1, 7, 5);
G.dab = new THREE.SphereGeometry(1, 9, 2, 0, Math.PI * 2, 0, Math.PI / 2); // flat drop on the floor

// Run of wax set against a vat, unit scale: hangs from y 0 to -1, thick where it left the rim, thin in the run, a fat drop at the end.
G.drip = new THREE.LatheGeometry([[0.001, -1], [0.55, -0.985], [0.95, -0.94], [1, -0.89], [0.8, -0.82], [0.58, -0.7], [0.54, -0.45], [0.7, -0.25], [1.1, -0.12], [1.9, -0.04], [2.8, 0]].map(([x, y]) => new THREE.Vector2(x, y)), 8);
// Chain link (0.08 m tall, 6 mm bar) and hook (eye at y 0, 0.2 m tall)
G.link = new THREE.TorusGeometry(0.018, 0.0065, 3, 8);
{ const p = G.link.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) + Math.sign(Math.round(p.getY(i) * 1e4)) * 0.014); }
G.hook = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([[0, 0.02], [0, -0.07], [0.012, -0.1], [0.045, -0.135], [0.035, -0.18], [-0.005, -0.195], [-0.045, -0.17], [-0.052, -0.13]].map(([x, y]) => new THREE.Vector3(x, y, 0))), 14, 0.0095, 5);

/** Cast-iron rendering vat raised on legs over a cold firebox: riveted bands, rolled lip, a set skin of wax inside,
 *  runs of wax over the rim that set into beads, a drain valve with a hand wheel, a paddle left standing in it. */
export function vat(add, wx, wz, rng, H) {
  const R = 1.18, h = 1.25, y0 = 0.38, top = y0 + h, rot = rng() * 6;
  const iron = [1, 0.97, 0.95], dark = [0.62, 0.6, 0.58];
  add('iron', G.vatOuter, mat(wx, y0, wz, 0, rot, 0, R, h, R), iron, [5, 2]);
  add('iron', G.vatInner, mat(wx, y0, wz, 0, rot, 0, R, h, R), dark, [5, 2]);
  add('iron', G.torus, mat(wx, top, wz, Math.PI / 2, 0, 0, R * 0.99, R * 0.99, 1.6), iron);   // rolled lip
  // riveted hoops
  for (const yb of [0.3, 0.78]) {
    const y = y0 + yb * h, rb = R * 1.03;
    add('iron', G.cyl16o, mat(wx, y, wz, 0, 0, 0, rb, 0.07, rb), dark);
    for (let i = 0; i < 22; i++) { const a = i / 22 * Math.PI * 2 + rot; add('iron', G.lump, mat(wx + Math.cos(a) * (rb + 0.005), y, wz + Math.sin(a) * (rb + 0.005), 0, 0, 0, 0.016, 0.016, 0.016), dark); }
  }
  // four splayed cast legs on pads, and the firebox under it: ash, charred ends of wood
  for (let i = 0; i < 4; i++) {
    const a = rot + Math.PI / 4 + i * Math.PI / 2, ca = Math.cos(a), sa = Math.sin(a);
    cylBetween(add, 'iron', wx + ca * R * 0.86, y0 + 0.08, wz + sa * R * 0.86, wx + ca * R * 1.02, 0.04, wz + sa * R * 1.02, 0.055, G.cyl8, dark);
    add('iron', G.cyl8, mat(wx + ca * R * 1.03, 0.02, wz + sa * R * 1.03, 0, 0, 0, 0.11, 0.04, 0.11), dark);
  }
  add('rust', G.disc16, mat(wx, 0.006, wz, 0, 0, 0, R * 0.8, 1, R * 0.8), [0.14, 0.13, 0.12]);
  for (let i = 0; i < 4; i++) {
    const a = rng() * 6, l = 0.5 + rng() * 0.4;
    box(add, 'wood', null, wx + (rng() - 0.5) * 0.6, 0.05, wz + (rng() - 0.5) * 0.6, l, 0.08, 0.09, a, [0.16, 0.13, 0.11], 0, (rng() - 0.5) * 0.2);
  }
  // wax: a set, slightly domed skin with a few lumps and a ring where it shrank from the wall
  const level = y0 + h * (0.55 + rng() * 0.33), wt = 0.6 + rng() * 0.2, wax = [wt, wt * 0.94, wt * 0.76];
  add('wax', G.disc16, mat(wx, level, wz, 0, rot, 0, R * 0.93, 1, R * 0.93), wax);
  add('wax', G.lump, mat(wx, level - 0.02, wz, 0, 0, 0, R * 0.7, 0.05, R * 0.7), wax);
  add('rust', G.torus, mat(wx, level + 0.005, wz, Math.PI / 2, 0, 0, R * 0.93, R * 0.93, 0.5), [0.08, 0.07, 0.06]);
  for (let i = 0; i < 5; i++) { const a = rng() * 6, d = rng() * R * 0.6, s = 0.05 + rng() * 0.08; add('wax', G.lump, mat(wx + Math.cos(a) * d, level + s * 0.2, wz + Math.sin(a) * d, 0, 0, 0, s, s * 0.45, s), wax); }
  // runs of wax over the rim and down the side, each ending in a bead; dirtier than the wax inside
  const drip = wax.map(v => v * 0.8);
  for (let i = 0; i < 8; i++) {
    const a = rng() * Math.PI * 2, len = 0.1 + rng() * rng() * 0.62, w = 0.022 + rng() * 0.026, r = R * 1.005;
    const x = wx + Math.cos(a) * r, z = wz + Math.sin(a) * r;
    add('wax', G.drip, mat(x, top + 0.02, z, 0, -a, 0, w * 0.85, len, w), drip);                                    // flattened against the iron
    const b = a + (i % 2 ? 1 : -1) * w * 2.2;                                                                         // a shorter run beside it
    add('wax', G.drip, mat(wx + Math.cos(b) * r, top + 0.02, wz + Math.sin(b) * r, 0, -b, 0, w * 0.75, len * (0.3 + 0.05 * i), w * 0.8), drip);
    add('wax', G.lump, mat(x - Math.cos(a) * 0.03, top + 0.012, z - Math.sin(a) * 0.03, 0, -(a + b) / 2, 0, 0.075, 0.022, w * 5), drip); // the sheet that came over the lip
  }
  // drain: stub pipe, gate valve with a hand wheel, spout turned down over a crusted pail
  {
    const a = rot + 1.1, ca = Math.cos(a), sa = Math.sin(a), y = y0 + 0.16;
    const p0 = [wx + ca * R * 0.98, wz + sa * R * 0.98], p1 = [wx + ca * (R + 0.4), wz + sa * (R + 0.4)];
    cylBetween(add, 'iron', p0[0], y, p0[1], p1[0], y, p1[1], 0.05, G.cyl8, dark);
    add('iron', G.cyl8, mat(wx + ca * (R + 0.2), y, wz + sa * (R + 0.2), 0, 0, 0, 0.09, 0.14, 0.09), iron);           // valve body
    cylBetween(add, 'iron', wx + ca * (R + 0.2), y + 0.07, wz + sa * (R + 0.2), wx + ca * (R + 0.2), y + 0.2, wz + sa * (R + 0.2), 0.015, G.cyl8, dark);
    add('iron', G.torus, mat(wx + ca * (R + 0.2), y + 0.2, wz + sa * (R + 0.2), Math.PI / 2, 0, 0, 0.11, 0.11, 0.8), iron); // hand wheel
    for (let k = 0; k < 2; k++) { const b = a + k * Math.PI / 2; box(add, 'iron', null, wx + ca * (R + 0.2), y + 0.2, wz + sa * (R + 0.2), 0.2, 0.012, 0.012, -b, dark); }
    cylBetween(add, 'iron', p1[0], y + 0.03, p1[1], p1[0], y - 0.1, p1[1], 0.045, G.cyl8, dark);                    // spout
    add('rust', G.cyl16, mat(p1[0], 0.12, p1[1], 0, 0, 0, 0.14, 0.24, 0.14), [0.4, 0.38, 0.36]);                      // pail under it
    add('wax', G.disc16, mat(p1[0], 0.241, p1[1], 0, 0, 0, 0.13, 1, 0.13), wax);
  }
  // paddle left standing in the wax
  if (rng() < 0.7) {
    const a = rng() * 6, bx = wx + Math.cos(a) * R * 0.45, bz = wz + Math.sin(a) * R * 0.45;
    const tx = wx + Math.cos(a) * R * 1.05, tz = wz + Math.sin(a) * R * 1.05;
    cylBetween(add, 'wood', bx, level - 0.1, bz, tx, top + 0.85, tz, 0.025, G.cyl8, [0.5, 0.45, 0.38]);
  }
  // feed pipe from the ceiling on some
  if (rng() < 0.6) { const a = rng() * Math.PI * 2, px = wx + Math.cos(a) * 0.75, pz = wz + Math.sin(a) * 0.75; cylBetween(add, 'iron', px, top - 0.1, pz, px, H, pz, 0.07, G.cyl8o, dark); add('iron', G.cyl8, mat(px, top + 0.3, pz, 0, 0, 0, 0.1, 0.06, 0.1), iron); }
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
        const hgt = 0.18 + rng() * 0.15, t = 0.75 + rng() * 0.25, cx = -1.12 + i * 0.15, cz = r + (rng() - 0.5) * 0.04;
        if (rng() < 0.06) { // knocked over, rolled against its neighbour
          add('wax', G.cyl6, W(M, mat(cx, y + 0.045, cz, Math.PI / 2, rng() * 0.6, 0, 0.028, hgt, 0.028)), [t, t * 0.97, t * 0.9]);
          continue;
        }
        const lean = rng() < 0.15 ? 0.25 : 0;
        add('wax', G.cyl6, W(M, mat(cx, y + 0.02 + hgt / 2, cz, 0, 0, lean, 0.028, hgt, 0.028)), [t, t * 0.97, t * 0.9]);
        if (!lean) box(add, 'wax', M, cx, y + 0.02 + hgt + 0.012, cz, 0.005, 0.025, 0.005, 0, [0.12, 0.1, 0.08]); // wick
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
        add('wax', G.taper, W(M, mat(x, 1.9 - len / 2, rz + s, 0, 0, 0, 0.02, len, 0.02)), [t, t * 0.96, t * 0.85]); // dipped: thick at the foot
        add('wax', G.lump, W(M, mat(x, 1.9 - len - 0.008, rz + s, 0, 0, 0, 0.012, 0.018, 0.012)), [t, t * 0.96, t * 0.85]); // the drip it's forming
      }
    }
  }
  box(add, 'rust', M, 0, 0.35, 0, 2.6, 0.06, 1.1);
  box(add, 'wax', M, 0, 0.385, 0, 2.5, 0.01, 1.0, 0, [0.7, 0.65, 0.5]);
  for (let i = 0; i < 14; i++) { // what dripped onto the tray and set in little cones
    const s = 0.02 + rng() * 0.035;
    add('wax', G.lump, W(M, mat(-1.1 + rng() * 2.2, 0.39, (rng() - 0.5) * 0.8, 0, 0, 0, s, s * 0.6, s)), [0.78, 0.74, 0.6]);
  }
  for (const ex of [-1.2, 1.2]) for (const ez of [-0.5, 0.5]) box(add, 'rust', M, ex, 0.17, ez, 0.05, 0.34, 0.05);
}

/** Cluster of candle stubs on the floor at (x, z). Pushes lit flame positions into `flames`. */
export function candleCluster(add, x, z, n, rng, flames, litChance = 0) {
  for (let i = 0; i < n; i++) {
    const a = rng() * Math.PI * 2, d = rng() * 0.22, r = 0.02 + rng() * 0.025, h = 0.04 + rng() * 0.16;
    const px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d, t = 0.7 + rng() * 0.3;
    add('wax', G.cyl6, mat(px, h / 2, pz, 0, 0, 0, r, h, r), [t, t * 0.95, t * 0.8]);
    add('wax', G.dab, mat(px, 0.001 + rng() * 0.002, pz, 0, 0, 0, r * 2.1, 0.013, r * 2.1), [t * 0.8, t * 0.75, t * 0.6]);
    if (rng() < litChance) flames.push(px, h + 0.025, pz);
  }
}

/** Set wax puddle: a low dome with a rounded, darker rim, an uneven but smooth outline and a few stray drops. */
const RINGS = [[0.72, 0.86, 0.96], [0.93, 0.48, 0.74], [1, 0, 0.4]]; // [radius, height, shade] from the middle out
export function puddle(add, x, z, rad, rng) {
  const N = 12, segs = 24, lobes = [];
  for (let i = 0; i < N; i++) lobes.push(0.5 + rng() * 0.75);
  const raw = [...lobes]; for (let i = 0; i < N; i++) lobes[i] = (raw[(i + N - 1) % N] + 2 * raw[i] + raw[(i + 1) % N]) / 4; // round the bays off
  const outline = (u) => { // smooth closed curve through the lobes
    const f = u * N, i = Math.floor(f), t = f - i, p = (k) => lobes[(i + k + N) % N];
    return 0.5 * (2 * p(0) + (p(1) - p(-1)) * t + (2 * p(-1) - 5 * p(0) + 4 * p(1) - p(2)) * t * t + (3 * p(0) - p(-1) - 3 * p(1) + p(2)) * t * t * t);
  };
  const top = 0.012 + rad * 0.016, pos = [0, top, 0], uv = [0.5, 0.5], col = [1, 1, 1], idx = [];
  for (const [k, hgt, shade] of RINGS) for (let i = 0; i < segs; i++) {
    const a = i / segs * Math.PI * 2, r = rad * k * (1 + (outline(i / segs) - 1) * (0.4 + 0.6 * k));
    pos.push(Math.cos(a) * r, top * hgt, Math.sin(a) * r); uv.push(0.5 + Math.cos(a) * r, 0.5 + Math.sin(a) * r); col.push(shade, shade * (0.94 + 0.06 * shade), shade * (0.8 + 0.2 * shade));
  }
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % segs; idx.push(0, 1 + j, 1 + i);
    for (let q = 0; q < RINGS.length - 1; q++) { const a = 1 + q * segs, b = a + segs; idx.push(a + i, a + j, b + i, a + j, b + j, b + i); }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); geo.setIndex(idx); geo.computeVertexNormals(); geo.userData.shade = true;
  const t = 0.38 + rng() * 0.25, tint = [t, t * 0.93, t * 0.75];
  add('wax', geo, mat(x, 0.001 + rng() * 0.002, z, 0, rng() * 6), tint);
  for (let k = 0; k < 3; k++) { // drops that splashed clear (hashed from the place, so the level's random sequence is untouched)
    const a = hash3(x * 50 | 0, z * 50 | 0, k) * 6.28, d = rad * (1.15 + 0.35 * hash3(z * 50 | 0, x * 50 | 0, k + 9)), s = 0.012 + 0.022 * hash3(k, x * 50 | 0, z * 50 | 0);
    add('wax', G.dab, mat(x + Math.cos(a) * d, 0.001, z + Math.sin(a) * d, 0, 0, 0, s, s * 0.35, s), tint);
  }
}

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

/** Hanging chain from the ceiling (y top) down to y bottom: interlocked oval links and a forged hook. */
export function chain(add, x, z, top, bottom, rng) {
  const pitch = 0.062, ry = rng() * Math.PI, t = [0.7, 0.68, 0.66]; let y = top, k = 0;
  while (y > bottom) { add('iron', G.link, mat(x, y - 0.04, z, 0, ry + (k % 2) * Math.PI / 2, 0), t); y -= pitch; k++; }
  add('iron', G.hook, mat(x, y - 0.01, z, 0, ry + (k % 2) * Math.PI / 2, 0), t);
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
