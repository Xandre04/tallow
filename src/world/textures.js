// Procedural canvas textures for the level. All tileable horizontally (and vertically where they repeat).
import * as THREE from 'three';
import { makeRng, hash3 } from './util.js';

/** Tileable fBm value noise, size x size, values ~[0,1]. `freq` = lattice cells across the tile at octave 0. */
export function noiseField(size, freq, octaves, seed, sy = size, freqY = freq) {
  const rng = makeRng(seed);
  const out = new Float32Array(size * sy);
  let amp = 1, total = 0, f = freq, fy = freqY;
  for (let o = 0; o < octaves; o++) {
    const lat = new Float32Array(f * fy); for (let i = 0; i < lat.length; i++) lat[i] = rng();
    for (let y = 0; y < sy; y++) {
      const gy = y / sy * fy, y0 = Math.floor(gy), ty = gy - y0, y1 = (y0 + 1) % fy;
      const sy_ = ty * ty * (3 - 2 * ty);
      for (let x = 0; x < size; x++) {
        const gx = x / size * f, x0 = Math.floor(gx), tx = gx - x0, x1 = (x0 + 1) % f;
        const sx = tx * tx * (3 - 2 * tx);
        const a = lat[y0 * f + x0], b = lat[y0 * f + x1], c = lat[y1 * f + x0], d = lat[y1 * f + x1];
        out[y * size + x] += amp * (a + (b - a) * sx + (c - a + (a - b + d - c) * sx) * sy_);
      }
    }
    total += amp; amp *= 0.5; f *= 2; fy *= 2;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

function canvas(w, h = w) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
const clamp01 = (v) => v < 0 ? 0 : v > 1 ? 1 : v;
const sstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

// Relief and shine. A generator's pixel callback may also write o[3] = height in millimetres and o[4] = roughness
// (0 mirror .. 1 dull); finish(c, { mm }) turns them into a normal map and a roughness map on texture.userData.surf.
// `mm` = millimetres per texel. Whatever is drawn over the pixels afterwards (cracks, wax runs, spills) is picked up by
// comparing brightness: darker strokes are cut in and dull, paler ones stand proud and have a waxy shine.
const _surf = new WeakMap();
const lum = (d, i) => (d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11) / 255;
function surfaceMaps(c, mm) {
  const { h, r, l } = _surf.get(c), W = c.width, H = c.height;
  const now = c.getContext('2d').getImageData(0, 0, W, H).data;
  for (let i = 0; i < W * H; i++) {
    const d = lum(now, i * 4) - l[i];
    if (d < -0.02) { h[i] += Math.max(-4, d * 22); r[i] = Math.min(1, r[i] - d); }
    else if (d > 0.02) { const k = Math.min(1, d * 5); h[i] += k * 3; r[i] = r[i] * (1 - k) + 0.38 * k; }
  }
  const nd = new Uint8Array(W * H * 4), rd = new Uint8Array(W * H * 2);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, o = (H - 1 - y) * W + x; // rows bottom-up, like an uploaded canvas
    const dx = (h[y * W + (x + 1) % W] - h[y * W + (x + W - 1) % W]) / (2 * mm);
    const dy = (h[((y + H - 1) % H) * W + x] - h[((y + 1) % H) * W + x]) / (2 * mm);
    const k = 1 / Math.sqrt(dx * dx + dy * dy + 1);
    nd[o * 4] = (-dx * k * 0.5 + 0.5) * 255; nd[o * 4 + 1] = (-dy * k * 0.5 + 0.5) * 255; nd[o * 4 + 2] = (k * 0.5 + 0.5) * 255; nd[o * 4 + 3] = 255;
    rd[o * 2] = rd[o * 2 + 1] = clamp01(r[i]) * 255;
  }
  const tex = (data, format) => {
    const t = new THREE.DataTexture(data, W, H, format);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true; return t;
  };
  _surf.delete(c);
  return { normalMap: tex(nd, THREE.RGBAFormat), roughnessMap: tex(rd, THREE.RGFormat) };
}

function finish(c, { srgb = true, repeat = true, aniso = 4, mm = 0 } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (mm) t.userData.surf = surfaceMaps(c, mm);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  t.anisotropy = aniso;
  return t;
}

function putPixels(c, fn) {
  const ctx = c.getContext('2d'); const img = ctx.createImageData(c.width, c.height); const d = img.data;
  const rgb = [0, 0, 0, 0, 0.9], n = c.width * c.height;
  const sf = { h: new Float32Array(n), r: new Float32Array(n), l: new Float32Array(n) }; _surf.set(c, sf);
  for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
    rgb[3] = 0; rgb[4] = 0.9; fn(x, y, rgb); const i = (y * c.width + x) * 4;
    d[i] = rgb[0] * 255; d[i + 1] = rgb[1] * 255; d[i + 2] = rgb[2] * 255; d[i + 3] = 255;
    sf.h[i >> 2] = rgb[3]; sf.r[i >> 2] = rgb[4]; sf.l[i >> 2] = lum(d, i);
  }
  ctx.putImageData(img, 0, 0); return ctx;
}

/**
 * Stained wall, 3 m wide x 3.2 m tall (one texture per wall face), grime near the floor. `style` is the finish:
 * 'green' | 'ochre' | 'blue' painted band over concrete, 'brick', 'tile' (white glazed, shoulder high), 'wood' (panelling and old wallpaper).
 */
const PAINT = { green: [0.27, 0.36, 0.29], ochre: [0.42, 0.31, 0.14], blue: [0.2, 0.29, 0.36] };
let _wallNoise = null; // shared by all the finishes
export function wallTexture(size = 512, style = 'green') {
  const c = canvas(size), PC = PAINT[style];
  if (_wallNoise?.size !== size) {
    _wallNoise = { size, n1: noiseField(size, 6, 5, 11), n2: noiseField(size, 3, 3, 12), n3: noiseField(size, 24, 2, 13), streak: noiseField(size, 40, 2, 14, size, 2), chip: noiseField(size, 10, 4, 15) };
  }
  const { n1, n2, n3, streak, chip } = _wallNoise;
  const H = size;
  const ctx = putPixels(c, (x, y, o) => {
    const i = y * size + x; const h = 1 - y / H; // 0 floor .. 1 ceiling
    let L = 0.5 + (n1[i] - 0.5) * 0.24 + (n3[i] - 0.5) * 0.08;
    let r = L * 0.98, g = L, b = L * 0.9, hm = (n1[i] - 0.5) * 7 + (n3[i] - 0.5) * 2.4, ro = 0.94;
    // lower painted band (old institutional green), flaking: where the paint has come away the plaster under it is
    // darker and dirtier than the wall above, with a shadowed lip where the paint film lifts (soft edges, no cut-outs)
    if (PC && h < 0.36) {
      const c = chip[i], paint = 1 - sstep(0.655, 0.675, c);           // 1 = paint, 0 = bare plaster
      const p = 0.85 + (n1[i] - 0.5) * 0.3 + (n3[i] - 0.5) * 0.1;
      const pr = PC[0] * p, pg = PC[1] * p, pb = PC[2] * p;
      const bare = 0.62 + (n3[i] - 0.5) * 0.3;                          // stained plaster under the paint
      const lr = r * bare * 0.92, lg = g * bare * 0.86, lb = b * bare * 0.74;
      r = pr * paint + lr * (1 - paint); g = pg * paint + lg * (1 - paint); b = pb * paint + lb * (1 - paint);
      hm = hm * 0.6 + paint * 1.6; ro = 0.5 + (n1[i] - 0.5) * 0.3 + (1 - paint) * 0.42;             // old gloss paint still shines, plaster doesn't
      const lip = Math.exp(-(((c - 0.66) / 0.012) ** 2));                  // lifted edge casts a thin shadow
      r *= 1 - 0.45 * lip; g *= 1 - 0.45 * lip; b *= 1 - 0.45 * lip;
      const hi = Math.exp(-(((c - 0.645) / 0.006) ** 2)) * 0.25;           // and catches light on the paint side
      r += hi * 0.12; g += hi * 0.15; b += hi * 0.12;
    }
    if (PC && Math.abs(h - 0.36) < 0.008) { hm -= 1.5; r *= 0.45; g *= 0.45; b *= 0.45; }
    const fine = 0.86 + (n1[i] - 0.5) * 0.5 + (n3[i] - 0.5) * 0.2;
    if (style === 'brick') { // 12 bricks x 40 courses, half bond, sooty; some faces spalled
      const row = Math.floor(y / size * 40), bw = size / 12, bh = size / 40, fx = (x + (row % 2) * bw / 2) % size, col = Math.floor(fx / bw);
      const ex = Math.min(fx - col * bw, bw - (fx - col * bw)), ey = Math.min(y - row * bh, bh - (y - row * bh)), v = hash3(col, row, 31);
      const m = sstep(0.6, 1.9, Math.min(ex, ey) + (n3[i] - 0.5) * 1.2), t = (0.72 + 0.5 * v) * fine * (hash3(row, col, 32) < 0.07 ? 0.55 : 1);
      hm = m * (7 + (v - 0.5) * 4) + (n3[i] - 0.5) * 3; ro = 0.97 - m * (0.12 + 0.22 * v);
      r = 0.2 * fine * (1 - m) + 0.44 * t * m; g = 0.18 * fine * (1 - m) + 0.235 * t * m; b = 0.155 * fine * (1 - m) + 0.165 * t * m;
    } else if (style === 'tile' && y >= size * 0.4) { // 20 x 20 to the tile sheet, yellowed glaze, a dark border course, some fallen off
      const ts = size / 20, col = Math.floor(x / ts), row = Math.floor(y / ts), lx = x - col * ts, ly = y - row * ts, e = Math.min(lx, ly, ts - lx, ts - ly), v = hash3(col, row, 41);
      hm = e < 1.1 ? 0 : v < 0.05 ? -3 + n3[i] * 2 : 1.8 + Math.min(e, 3) * 0.3 + (v - 0.5) * 0.5; ro = e < 1.1 || v < 0.05 ? 0.96 : 0.2 + 0.25 * n1[i];
      if (e < 1.1) { r = 0.17; g = 0.165; b = 0.14; }
      else if (v < 0.05) { const q = 0.3 * fine; r = q; g = q * 0.94; b = q * 0.82; }
      else if (row === 8) { const q = (0.8 + 0.3 * v) * fine; r = 0.1 * q; g = 0.17 * q; b = 0.15 * q; }
      else { const q = (0.86 + 0.16 * v) * fine * (e < 2.3 ? 1.1 : 1); r = 0.6 * q; g = 0.585 * q; b = 0.48 * q; }
    } else if (style === 'wood') {
      if (h < 0.42) { // boards, a dado rail and a skirting board
        const bw = size / 16, col = Math.floor(x / bw), lx = x - col * bw, v = hash3(col, 5, 51);
        const grain = 0.8 + 0.4 * (streak[i] - 0.5) + 0.25 * (n3[i] - 0.5); let q = (0.75 + 0.4 * v) * grain * (lx < 1.3 ? 0.35 : lx < 2.6 ? 1.2 : 1);
        if (h > 0.385) q = grain * (h > 0.412 ? 1.25 : h < 0.39 ? 0.45 : 1); else if (h < 0.06) q = grain * (h > 0.054 ? 0.5 : 0.9);
        hm = (lx < 1.3 ? -3 : lx < 2.6 ? 1.5 : 1) + (streak[i] - 0.5) * 1.6 + (h > 0.385 ? 7 : h < 0.054 ? 6 : 0); ro = lx < 1.3 ? 0.97 : 0.42 + 0.3 * streak[i];
        r = 0.33 * q; g = 0.205 * q; b = 0.115 * q;
      } else { // striped paper, browned, coming away in patches
        const st = Math.floor(x / (size / 24)) % 2, dot = Math.hypot((x % (size / 12)) - size / 24, ((y + (Math.floor(x / (size / 12)) % 2) * 20) % 40) - 20) < 4;
        const q = fine * (st ? 0.92 : 1.05) * (dot ? 0.75 : 1), bare = sstep(0.63, 0.66, chip[i]);
        hm = hm * 0.5 + (1 - bare) * 1.2; ro = 0.86 + 0.1 * bare;
        r = 0.42 * q * (1 - bare) + r * 0.75 * bare; g = 0.36 * q * (1 - bare) + g * 0.7 * bare; b = 0.24 * q * (1 - bare) + b * 0.62 * bare;
      }
    }
    // water streaks from the top
    const s = sstep(0.55, 0.85, streak[i]) * (0.4 + 0.6 * h) * n2[i];
    r *= 1 - 0.45 * s; g *= 1 - 0.4 * s; b *= 1 - 0.5 * s; ro = ro * (1 - 0.7 * s) + 0.2 * s; // still damp
    // big blotches
    const bl = sstep(0.55, 0.75, n2[i]); r *= 1 - 0.3 * bl; g *= 1 - 0.25 * bl; b *= 1 - 0.35 * bl;
    // grime gradient near floor (brownish)
    const gr = Math.pow(1 - sstep(0, 0.22, h), 1.4) * (0.75 + 0.25 * n1[i]);
    r = r * (1 - gr * 0.75) + 0.05 * gr; g = g * (1 - gr * 0.8) + 0.04 * gr; b = b * (1 - gr * 0.85) + 0.02 * gr;
    ro += (0.95 - ro) * gr;
    // soot near the ceiling
    const so = sstep(0.85, 1, h) * 0.5; r *= 1 - so; g *= 1 - so; b *= 1 - so; ro += (0.97 - ro) * so;
    o[0] = r; o[1] = g; o[2] = b; o[3] = hm; o[4] = ro;
  });
  // formwork seams + wax drips (vector pass)
  const rng = makeRng(16);
  ctx.strokeStyle = 'rgba(0,0,0,0.25)'; ctx.lineWidth = 1.5;
  if (PC) for (const yy of [0.33, 0.66]) { ctx.beginPath(); ctx.moveTo(0, H * yy); ctx.lineTo(size, H * yy + 2); ctx.stroke(); }
  for (let k = 0; k < 5; k++) {
    const x = 20 + rng() * (size - 40), y0 = H * (0.05 + rng() * 0.3), len = 40 + rng() * 160;
    // a run of wax: smeared where it started, narrowing as it ran, a bead where it set
    const w = 2 + rng() * 3, y1 = y0 + len;
    const gdr = ctx.createLinearGradient(0, y0, 0, y1);
    gdr.addColorStop(0, 'rgba(214,200,150,0.25)'); gdr.addColorStop(0.3, 'rgba(214,200,150,0.6)'); gdr.addColorStop(1, 'rgba(214,200,150,0.7)');
    ctx.fillStyle = gdr; ctx.beginPath();
    ctx.moveTo(x - w * 0.8, y0); ctx.lineTo(x + w * 0.8, y0); ctx.lineTo(x + w * 0.3, y1); ctx.lineTo(x - w * 0.3, y1); ctx.fill();
    ctx.beginPath(); ctx.fillStyle = 'rgba(214,200,150,0.8)'; ctx.ellipse(x, y1, w * 0.55, w * 0.8, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.fillStyle = 'rgba(40,32,20,0.35)'; ctx.ellipse(x + 0.6, y1 + w * 0.7, w * 0.45, w * 0.25, 0, 0, Math.PI * 2); ctx.fill(); // its shadow
  }
  // cracks: tapering segments, a dark groove with a faint lit edge below it, the odd short branch
  ctx.lineCap = 'round';
  for (let k = 0; k < 4; k++) {
    let x = rng() * size, y = rng() * H * 0.7;
    const n = 10 + (rng() * 8 | 0), w0 = 1.2 + rng() * 1.2;
    for (let s = 0; s < n; s++) {
      const nx = x + (rng() - 0.5) * 16, ny = y + 4 + rng() * 9, w = w0 * (1 - s / n) + 0.3;
      ctx.strokeStyle = 'rgba(232,226,205,0.10)'; ctx.lineWidth = w;
      ctx.beginPath(); ctx.moveTo(x + 0.8, y + 1); ctx.lineTo(nx + 0.8, ny + 1); ctx.stroke();
      ctx.strokeStyle = `rgba(14,12,10,${0.32 + 0.25 * (1 - s / n)})`;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(nx, ny); ctx.stroke();
      if (rng() < 0.15) {
        ctx.lineWidth = w * 0.5; ctx.beginPath(); ctx.moveTo(nx, ny);
        ctx.lineTo(nx + (rng() < 0.5 ? -1 : 1) * (6 + rng() * 10), ny + 3 + rng() * 8); ctx.stroke();
      }
      x = nx; y = ny;
    }
  }
  return finish(c, { mm: 3000 / size });
}

/** Wet dark quarry-tile floor (3 m tile = 6x6 tiles). */
export function floorTexture(size = 512) {
  const c = canvas(size);
  const n1 = noiseField(size, 8, 5, 21), wet = noiseField(size, 3, 4, 22), n3 = noiseField(size, 32, 2, 23);
  const rng = makeRng(24); const T = 6, ts = size / T;
  const tint = []; for (let i = 0; i < T * T; i++) tint.push([0.85 + rng() * 0.3, rng() < 0.12 ? 1 : 0, rng()]);
  const ctx = putPixels(c, (x, y, o) => {
    const i = y * size + x; const tx = Math.floor(x / ts), ty = Math.floor(y / ts);
    const lx = x - tx * ts, ly = y - ty * ts; const t = tint[ty * T + tx];
    const edge = Math.min(lx, ly, ts - lx, ts - ly);
    const grout = edge < 2.2;
    let r, g, b, ro, hm;
    if (grout) { hm = 0; r = 0.12; g = 0.12; b = 0.11; ro = 0.95; }
    else if (t[1]) { const L = 0.36 + (n1[i] - 0.5) * 0.15; r = L; g = L; b = L * 0.95; ro = 0.9; hm = 0.5 + n1[i] * 5 + n3[i] * 2; } // missing tile: concrete
    else {
      const L = (0.36 + (n1[i] - 0.5) * 0.14 + (n3[i] - 0.5) * 0.05) * t[0];
      r = L * 1.12; g = L * 0.82; b = L * 0.66; ro = 0.42 + n3[i] * 0.25 + (n1[i] - 0.5) * 0.4; // trodden smooth in places
      hm = 3 + Math.min(edge - 2.2, 3) * 0.5 + (n1[i] - 0.5) * 1.6 + (t[2] - 0.5) * 1.5 - (hash3(tx, ty, 25) < 0.3 && Math.abs(n3[i] - 0.5 + (lx - ly) * 0.004) < 0.012 ? 2.5 : 0); // a few cracked
      if (edge < 5) { r *= 0.8; g *= 0.8; b *= 0.8; }
    }
    // wet patches: darker, glossy
    const w = sstep(0.52, 0.64, wet[i]);
    r *= 1 - 0.35 * w; g *= 1 - 0.32 * w; b *= 1 - 0.28 * w; ro = ro * (1 - w) + 0.12 * w; hm *= 1 - 0.6 * w;
    // general grime
    const gm = sstep(0.4, 0.8, n1[i]) * 0.3; r *= 1 - gm; g *= 1 - gm; b *= 1 - gm;
    o[0] = r; o[1] = g; o[2] = b; o[3] = hm; o[4] = ro;
  });
  // wax splats
  for (let k = 0; k < 3; k++) {
    const x = rng() * size, y = rng() * size, rad = 3 + rng() * 8;
    ctx.fillStyle = `rgba(${150 + rng() * 30 | 0},${135 + rng() * 25 | 0},${95 + rng() * 30 | 0},0.6)`;
    ctx.beginPath(); for (let a = 0; a < 12; a++) { const ang = a / 12 * Math.PI * 2, rr = rad * (0.6 + rng() * 0.6); ctx.lineTo(x + Math.cos(ang) * rr, y + Math.sin(ang) * rr); } ctx.fill();
  }
  return finish(c, { aniso: 8, mm: 3000 / size });
}

/** Dark board-formed concrete ceiling. */
export function ceilingTexture(size = 256) {
  const c = canvas(size);
  const n1 = noiseField(size, 5, 5, 31), n2 = noiseField(size, 3, 3, 32), boards = noiseField(size, 1, 1, 33, size, 12);
  putPixels(c, (x, y, o) => {
    const i = y * size + x;
    let L = 0.3 + (n1[i] - 0.5) * 0.12 + (boards[i] - 0.5) * 0.05;
    if (y % (size / 6) < 1.5) L *= 0.6;
    const m = sstep(0.6, 0.75, n2[i]); // mould
    o[3] = (n1[i] - 0.5) * 9 + (boards[i] - 0.5) * 5 - (y % (size / 6) < 1.5 ? 4 : 0); o[4] = 0.95 - m * 0.3;
    o[0] = L * (1 - m * 0.4); o[1] = L * (1 - m * 0.15); o[2] = L * (0.95 - m * 0.4);
  });
  return finish(c, { mm: 3000 / size });
}

/** Rusted metal. */
export function rustTexture(size = 256) {
  const c = canvas(size);
  const n1 = noiseField(size, 6, 5, 41), n2 = noiseField(size, 14, 3, 42), n3 = noiseField(size, 3, 3, 43);
  putPixels(c, (x, y, o) => {
    const i = y * size + x;
    const paint = sstep(0.55, 0.6, n3[i] + (n2[i] - 0.5) * 0.3); // remnants of dark paint
    const v = n1[i];
    let r = 0.42 + v * 0.25, g = 0.22 + v * 0.12, b = 0.1 + v * 0.06;
    const pit = sstep(0.62, 0.8, n2[i]); r *= 1 - pit * 0.6; g *= 1 - pit * 0.6; b *= 1 - pit * 0.6;
    r = r * (1 - paint) + 0.1 * paint; g = g * (1 - paint) + 0.11 * paint; b = b * (1 - paint) + 0.1 * paint;
    o[3] = paint * 1.2 + (v - 0.5) * 3 - pit * 2; o[4] = 0.5 + (1 - paint) * 0.35 + pit * 0.15 - paint * (n2[i] - 0.5) * 0.4;
    o[0] = r; o[1] = g; o[2] = b;
  });
  return finish(c, { mm: 5 });
}

/** Old cast iron (vats): dark grey-brown metal, soft orange rust blooms, rust run-off streaks, pitting. */
export function ironTexture(size = 256) {
  const c = canvas(size);
  const n1 = noiseField(size, 5, 5, 61), n2 = noiseField(size, 18, 3, 62), n3 = noiseField(size, 4, 4, 63);
  const streak = noiseField(size, 22, 2, 64, size, 2);
  putPixels(c, (x, y, o) => {
    const i = y * size + x, v = n1[i];
    let r = 0.2 + v * 0.08, g = 0.18 + v * 0.06, b = 0.16 + v * 0.05;                      // iron
    const bloom = sstep(0.5, 0.72, n3[i] + (n2[i] - 0.5) * 0.25);                           // rust patches, soft
    const run = sstep(0.6, 0.85, streak[i]) * sstep(0.35, 0.7, n3[i]) * 0.7;                // streaks below them
    const k = Math.min(1, bloom + run);
    r = r * (1 - k) + (0.38 + v * 0.12) * k; g = g * (1 - k) + (0.19 + v * 0.06) * k; b = b * (1 - k) + (0.09 + v * 0.03) * k;
    const pit = sstep(0.7, 0.82, n2[i]) * 0.5; r *= 1 - pit; g *= 1 - pit; b *= 1 - pit;
    o[3] = (v - 0.5) * 3 + k * 0.8 - pit * 3; o[4] = 0.42 + (n2[i] - 0.5) * 0.25 + k * 0.45;
    o[0] = r; o[1] = g; o[2] = b;
  });
  return finish(c, { mm: 6 });
}

/** Dark wood planks with a faded stencil (crate faces). */
export function woodTexture(size = 256) {
  const c = canvas(size);
  const grain = noiseField(size, 2, 4, 51, size, 24), n2 = noiseField(size, 8, 3, 52);
  const ctx = putPixels(c, (x, y, o) => {
    const i = y * size + x; const plank = Math.floor(y / (size / 5));
    const ly = y % (size / 5);
    let L = 0.45 + (grain[i] - 0.5) * 0.3 + Math.sin((x * 0.05 + grain[i] * 9 + plank * 3)) * 0.03;
    L *= 0.8 + 0.2 * ((plank * 37) % 7) / 7;
    if (ly < 2) L *= 0.35;
    const d = sstep(0.55, 0.8, n2[i]) * 0.4; L *= 1 - d;
    o[3] = (ly < 2 ? -4 : 0) + (grain[i] - 0.5) * 6; o[4] = ly < 2 ? 0.98 : 0.9 - grain[i] * 0.3 + d * 0.3;
    o[0] = L * 1.0; o[1] = L * 0.72; o[2] = L * 0.48;
  });
  // frame boards + stencil
  ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillRect(0, 0, size, 10); ctx.fillRect(0, size - 10, size, 10); ctx.fillRect(0, 0, 10, size); ctx.fillRect(size - 10, 0, 10, size);
  ctx.save(); ctx.translate(size / 2, size / 2); ctx.rotate(-0.04);
  ctx.fillStyle = 'rgba(20,14,8,0.55)'; ctx.font = `bold ${size * 0.085 | 0}px Georgia, serif`; ctx.textAlign = 'center';
  ctx.fillText('ASHGROVE', 0, -size * 0.06); ctx.font = `bold ${size * 0.06 | 0}px Georgia, serif`; ctx.fillText('TALLOW  No.9', 0, size * 0.06);
  ctx.restore();
  return finish(c, { mm: 5 });
}

/** Ivory wax with mottling. */
export function waxTexture(size = 128) {
  const c = canvas(size);
  const n1 = noiseField(size, 4, 4, 61), n2 = noiseField(size, 16, 2, 62);
  putPixels(c, (x, y, o) => {
    const i = y * size + x; const v = 0.8 + (n1[i] - 0.5) * 0.25 + (n2[i] - 0.5) * 0.08;
    o[3] = (n1[i] - 0.5) * 5 + (n2[i] - 0.5) * 0.8; o[4] = 0.4 + (n1[i] - 0.5) * 0.5;
    o[0] = 0.78 * v; o[1] = 0.72 * v; o[2] = 0.52 * v;
  });
  return finish(c, { mm: 5 });
}

/** Chipped olive paint over rust (lockers). */
export function lockerTexture(size = 256) {
  const c = canvas(size);
  const n1 = noiseField(size, 5, 4, 71), chip = noiseField(size, 12, 4, 72), scr = noiseField(size, 64, 1, 73, size, 2);
  putPixels(c, (x, y, o) => {
    const i = y * size + x;
    const v = 0.9 + (n1[i] - 0.5) * 0.3;
    let r = 0.24 * v, g = 0.3 * v, b = 0.23 * v;
    const ch = sstep(0.66, 0.7, chip[i]);
    r = r * (1 - ch) + 0.28 * ch; g = g * (1 - ch) + 0.14 * ch; b = b * (1 - ch) + 0.07 * ch;
    const s = sstep(0.7, 0.9, scr[i]) * 0.3; r += s * 0.1; g += s * 0.1; b += s * 0.1;
    const grime = Math.pow(y / size, 3) * 0.5; r *= 1 - grime; g *= 1 - grime; b *= 1 - grime;
    o[3] = (1 - ch) * 0.8 + (n1[i] - 0.5) * 1.5 - s * 1.5; o[4] = 0.45 + ch * 0.45 + (n1[i] - 0.5) * 0.3 + grime * 0.7 - s * 0.4;
    o[0] = r; o[1] = g; o[2] = b;
  });
  return finish(c, { mm: 4 });
}

/** Aged paper with scrawled lines. */
export function paperTexture(w = 256, h = 340) {
  const c = canvas(w, h); const n1 = noiseField(w, 4, 4, 81, h, 5);
  const ctx = putPixels(c, (x, y, o) => {
    const v = 0.85 + (n1[y * w + x] - 0.5) * 0.25; const e = Math.min(x, y, w - x, h - y) < 6 ? 0.8 : 1;
    o[0] = 0.86 * v * e; o[1] = 0.8 * v * e; o[2] = 0.64 * v * e;
  });
  const rng = makeRng(82); ctx.strokeStyle = 'rgba(30,22,18,0.75)'; ctx.lineWidth = 1.6;
  for (let line = 0; line < 13; line++) {
    const y = 30 + line * 22; let x = 22; ctx.beginPath(); ctx.moveTo(x, y);
    const end = w - 22 - (line === 12 ? 120 : rng() * 30);
    while (x < end) { x += 3 + rng() * 4; ctx.lineTo(x, y + (rng() - 0.5) * 6); if (rng() < 0.08) { x += 6; ctx.moveTo(x, y); } }
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(90,60,30,0.25)'; ctx.beginPath(); ctx.arc(w * 0.7, h * 0.75, 30, 0, Math.PI * 2); ctx.fill();
  return finish(c, { repeat: false });
}

/** Painted signs atlas (4 rows). Transparent background. */
export const SIGN_ROWS = 4;
export function signsTexture() {
  const W = 512, H = 512, c = canvas(W, H), ctx = c.getContext('2d'); const rh = H / SIGN_ROWS;
  const rng = makeRng(91);
  const draw = (row, text, sub, color, bg) => {
    const y0 = row * rh;
    if (bg) { ctx.fillStyle = bg; ctx.fillRect(16, y0 + 10, W - 32, rh - 20); ctx.strokeStyle = 'rgba(20,20,15,0.8)'; ctx.lineWidth = 4; ctx.strokeRect(22, y0 + 16, W - 44, rh - 32); }
    ctx.fillStyle = color; ctx.textAlign = 'center'; ctx.font = `bold ${sub ? 46 : 56}px Georgia, serif`;
    ctx.fillText(text, W / 2, y0 + (sub ? rh * 0.48 : rh * 0.62));
    if (sub) { ctx.font = 'bold 26px Georgia, serif'; ctx.fillText(sub, W / 2, y0 + rh * 0.8); }
    // weathering: punch holes in the paint
    ctx.globalCompositeOperation = 'destination-out';
    for (let k = 0; k < 160; k++) { ctx.fillStyle = `rgba(0,0,0,${0.3 + rng() * 0.7})`; ctx.beginPath(); ctx.arc(16 + rng() * (W - 32), y0 + 10 + rng() * (rh - 20), 1 + rng() * 6, 0, Math.PI * 2); ctx.fill(); }
    ctx.globalCompositeOperation = 'source-over';
  };
  draw(0, 'NO NAKED LIGHTS', 'BY ORDER OF THE MANAGEMENT', 'rgba(200,190,160,0.9)', 'rgba(90,22,18,0.85)');
  draw(1, 'VAT ROOM 3', 'DIPPERS ONLY', 'rgba(30,28,22,0.9)', 'rgba(170,150,100,0.8)');
  draw(2, 'FREIGHT LIFT', 'SAFE LOAD 2 TONS', 'rgba(210,200,170,0.9)', 'rgba(30,40,35,0.9)');
  // scrawl
  ctx.save(); ctx.translate(W / 2, 3.5 * rh); ctx.rotate(-0.05); ctx.fillStyle = 'rgba(150,40,25,0.95)'; ctx.font = 'italic bold 52px Georgia, serif'; ctx.textAlign = 'center';
  ctx.fillText('KEEP YOUR LIGHT DOWN', 0, 18); ctx.restore();
  return finish(c, { repeat: false });
}

/** Soft radial glow sprite (for additive halos). */
export function glowTexture(size = 64) {
  const c = canvas(size), ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.2, 'rgba(255,255,255,0.55)'); g.addColorStop(0.5, 'rgba(255,255,255,0.12)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, size, size);
  return finish(c, { repeat: false, srgb: false });
}

/** Vertical gradient for the fake light cones under lamps (bright top -> black bottom). */
export function coneTexture() {
  const c = canvas(4, 64), ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 64);
  g.addColorStop(0, 'rgb(255,255,255)'); g.addColorStop(0.5, 'rgb(70,70,70)'); g.addColorStop(1, 'rgb(0,0,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 4, 64);
  return finish(c, { repeat: false, srgb: false });
}

/** Floor zone: worn dark plank floor (6 boards per 3 m cell, staggered butt joints), wax-stained. */
export function plankFloorTexture(size = 512) {
  const c = canvas(size);
  const grain = noiseField(size, 2, 4, 81, size, 40), n2 = noiseField(size, 6, 4, 82), n3 = noiseField(size, 24, 2, 83);
  const rng = makeRng(84); const B = 6, bw = size / B;
  const joint = []; const tone = [];
  for (let i = 0; i < B; i++) { joint.push(rng() * size); tone.push(0.75 + rng() * 0.4); }
  const ctx = putPixels(c, (x, y, o) => {
    const i = y * size + x, b = Math.floor(x / bw), lx = x - b * bw;
    const jy = (y - joint[b] + size) % size;
    let L = (0.3 + (grain[i] - 0.5) * 0.22 + Math.sin(y * 0.04 + grain[i] * 12 + b * 5) * 0.025) * tone[b];
    if (lx < 2 || lx > bw - 1.5) L *= 0.25;           // gaps between boards
    if (jy < 2) L *= 0.3;                              // butt joint
    if (Math.abs(lx - bw * 0.5) < 1 && (jy < 14 || jy > size - 14)) L *= 0.4; // nail holes
    const d = sstep(0.55, 0.85, n2[i]) * 0.45; L *= 1 - d; // grime
    L *= 0.9 + n3[i] * 0.2;
    const gap = lx < 2 || lx > bw - 1.5 || jy < 2;
    o[3] = (gap ? -6 : 0) + (grain[i] - 0.5) * 5 + (tone[b] - 0.95) * 4 - Math.pow((lx / bw - 0.5) * 2, 2) * 1.2; // cupped boards
    o[4] = gap ? 0.98 : 0.78 - grain[i] * 0.35 + d * 0.5;                                                       // polished by boots
    o[0] = L * 1.0; o[1] = L * 0.7; o[2] = L * 0.45;
  });
  for (let k = 0; k < 4; k++) { // wax spills
    const x = rng() * size, y = rng() * size, rad = 4 + rng() * 10;
    ctx.fillStyle = `rgba(${160 + rng() * 30 | 0},${140 + rng() * 25 | 0},${95 + rng() * 30 | 0},0.55)`;
    ctx.beginPath(); for (let a = 0; a < 12; a++) { const ang = a / 12 * Math.PI * 2, r = rad * (0.6 + rng() * 0.6); ctx.lineTo(x + Math.cos(ang) * r, y + Math.sin(ang) * r); } ctx.fill();
  }
  return finish(c, { aniso: 8, mm: 3000 / size });
}

/** Floor zone: rusty diamond tread plate (machine rooms, lift shaft). */
export function treadPlateTexture(size = 512) {
  const c = canvas(size);
  const n1 = noiseField(size, 6, 4, 91), rust = noiseField(size, 4, 5, 92), n3 = noiseField(size, 32, 2, 93);
  const P = 24, ps = size / P;
  putPixels(c, (x, y, o) => {
    const i = y * size + x;
    // alternating diagonal raised lozenges
    const cx = Math.floor(x / ps), cy = Math.floor(y / ps), lx = (x - cx * ps) / ps - 0.5, ly = (y - cy * ps) / ps - 0.5;
    const flip = (cx + cy) & 1; const u = flip ? lx + ly : lx - ly, v = flip ? lx - ly : lx + ly;
    const ridge = Math.abs(u) < 0.42 && Math.abs(v) < 0.09;
    const edgeL = ridge && (v > 0.04) ? 1.25 : ridge ? 1.1 : 1;
    let L = (0.3 + (n1[i] - 0.5) * 0.12 + (n3[i] - 0.5) * 0.05) * edgeL;
    let r = L * 0.95, g = L * 0.95, b = L;
    const ru = sstep(0.5, 0.75, rust[i]);
    r = r * (1 - ru) + (0.3 + n3[i] * 0.08) * ru; g = g * (1 - ru) + 0.15 * ru; b = b * (1 - ru) + 0.07 * ru;
    if ((x % (size / 2)) < 2 || (y % (size / 2)) < 2) { r *= 0.3; g *= 0.3; b *= 0.3; } // plate seams
    o[3] = (ridge ? 3 : 0) + (n1[i] - 0.5) * 3 + ru * (n3[i] - 0.3) * 2 - ((x % (size / 2)) < 2 || (y % (size / 2)) < 2 ? 5 : 0);
    o[4] = (ridge ? 0.28 : 0.5) + (n3[i] - 0.5) * 0.2 + ru * 0.42; // boot-polished lozenges, dull rust
    o[0] = r; o[1] = g; o[2] = b;
  });
  return finish(c, { aniso: 8, mm: 3000 / size });
}

/** Floor zone: cracked, stained poured concrete (corridors). */
export function concreteFloorTexture(size = 512) {
  const c = canvas(size);
  const n1 = noiseField(size, 6, 5, 101), n2 = noiseField(size, 24, 3, 102), wet = noiseField(size, 3, 4, 103), cr = noiseField(size, 12, 3, 104);
  putPixels(c, (x, y, o) => {
    const i = y * size + x;
    let L = 0.34 + (n1[i] - 0.5) * 0.16 + (n2[i] - 0.5) * 0.08;
    if (Math.abs(cr[i] - 0.5) < 0.006) L *= 0.35;                  // hairline cracks
    if (x < 3 || y < 3) L *= 0.5;                                  // expansion joints at cell edges
    const w = sstep(0.55, 0.7, wet[i]); L *= 1 - 0.38 * w;
    const crack = Math.abs(cr[i] - 0.5) < 0.006;
    o[3] = (n1[i] - 0.5) * 7 + (n2[i] - 0.5) * 2 - (crack ? 4 : 0) - (x < 3 || y < 3 ? 5 : 0); o[4] = (crack ? 0.98 : 0.86 + (n2[i] - 0.5) * 0.2) * (1 - w) + 0.3 * w;
    o[0] = L * 0.98; o[1] = L; o[2] = L * 0.95;
  });
  return finish(c, { aniso: 8, mm: 3000 / size });
}
