// Fire-evacuation plans: old framed 1920s floor plans hung in a few rooms. Each shows only the area around it
// (a 15 x 12 cell window of MAP_ROWS, turned so "up" on the sheet is the direction the reader faces), a red
// YOU ARE HERE dot, room names, a red route toward the freight lift, and damage: tears, water stains, wax, soot.
// The sheets predate the boiler annex (and one predates a bricked-up doorway), so they are a little wrong.
// No fuses, batteries or notes are drawn. E on a plan opens a large view in the note overlay (state 'note').
//
// In-world: 7 sheets drawn at 256 px into two 512 px atlas textures; one wood mesh for all frames, one mesh per
// atlas for the paper (3 draw calls). The large view is a 1024 px 2D canvas drawn on demand (no GPU texture).
import * as THREE from 'three';
import { MAP_ROWS } from '../core/map.js';
import { GeoBatch, makeRng } from './util.js';
import { box } from './props.js';

const W = 15, H = 12;                 // window in cells (across x along)
const CS = 30, MX = 31, MY = 70;      // cell size and map origin on the 512-unit sheet
const SLOT = 256, ATLAS = 512;
const INK = '#2a2117', RED = '#a8251b';
const BOARD = 0.72, OPEN = 0.64, Y = 1.5;
const BUILT_ANNEX = 1930, BRICKED = 1925;

// Plans: preferred floor cell + direction toward the wall. A busy/invalid face falls back to a nearby one.
export const PLANS = [
  { name: 'Stair lobby',   cell: [5, 1],   dir: [0, -1], year: 1923, dmg: { tear: 'br', stains: 1, crease: 1 } },
  { name: 'Vat hall',      cell: [9, 5],   dir: [-1, 0], year: 1924, dmg: { tear: 'tl', stains: 2, wax: 2 } },
  { name: 'Main passage',  cell: [17, 13], dir: [0, -1], year: 1927, dmg: { tear: 'bl', stains: 1, scorch: 1 } },
  { name: 'South store',   cell: [20, 21], dir: [0, -1], year: 1928, dmg: { tear: 'tr', wax: 1, crease: 1 } },
  { name: 'Lower passage', cell: [33, 26], dir: [0, -1], year: 1929, dmg: { tear: 'bl', stains: 2, hole: 1 } },
  { name: 'Service tunnel', cell: [8, 35], dir: [0, -1], year: 1926, dmg: { tear: 'br', stains: 3, crease: 1 } },
  { name: 'Boiler house',  cell: [34, 40], dir: [1, 0],  year: 1929, dmg: { tear: 'tl', scorch: 2, wax: 1 } },
];

// Room names in period lettering: inclusive cell rects [x0, z0, x1, z1]. Drawn where enough of the room is in view.
const ROOMS = [
  ['STAIR LOBBY', 1, 1, 7, 6], ['VAT HALL', 9, 1, 21, 11], ['MOULDING', 23, 1, 31, 11], ['OFFICES', 33, 1, 43, 4],
  ['CLERKS', 33, 6, 43, 8], ['WICK ROOM', 33, 10, 43, 12], ['WASH ROOM', 1, 8, 7, 12], ['MAIN PASSAGE', 1, 13, 43, 14],
  ['PACKING', 1, 16, 7, 19], ['STOCK ROOM', 9, 16, 15, 25], ['DESPATCH', 17, 16, 23, 19], ['SOUTH STORE', 17, 21, 23, 25],
  ['RENDERING', 25, 16, 33, 25], ['PUMP ROOM', 35, 16, 43, 19], ['TALLOW STORE', 35, 21, 43, 25], ['MESS ROOM', 1, 21, 7, 25],
  ['LOWER PASSAGE', 1, 26, 43, 27], ['TOOL ROOM', 1, 29, 7, 31], ['CART SHED', 9, 29, 21, 31], ['LOADING', 23, 29, 35, 31],
  ['FREIGHT LIFT', 37, 29, 43, 31], ['SERVICE TUNNEL', 2, 34, 16, 36], ['BOILER HOUSE', 17, 34, 34, 41],
];
const ANNEX = [35, 37, 40, 39];       // boiler annex behind the shutter, built after every plan was drawn
const OLD_DOOR = [8, 9];              // doorway vat hall <-> wash room, bricked up in 1925 (older sheets still show it)
const FLOORS = new Set(['.', '*', 'w', 'P']);
const BLOCK = new Set(['#', 'L', 'C', 'O', 'S', 'G']);

const mapAt = (x, z) => (z >= 0 && z < MAP_ROWS.length && x >= 0 && x < MAP_ROWS[0].length) ? MAP_ROWS[z][x] : null;
const inRect = (x, z, r) => x >= r[0] && x <= r[2] && z >= r[1] && z <= r[3];

export class EvacPlans {
  constructor(game) {
    this.game = game;
    this.plans = [];
    this.views = new Map(); // plan index -> 1024 px canvas for the overlay
  }

  init() {
    this.dist = this.liftDistances();
    this.scrawl = this.scrawlCell();
    PLANS.forEach((def, i) => {
      const f = this.resolveFace(def.cell, def.dir); if (!f) return;
      this.game.world.markFace(f.x, f.z, f.dx, f.dz);
      const p = { ...def, index: i, x: f.x, z: f.z, dx: f.dx, dz: f.dz };
      this.frameWindow(p);
      this.plans.push(p);
    });
    this.build();
    this.game.events.on('stateChanged', ({ state }) => { if (state !== 'note') this.wrap?.classList.remove('plan-view'); });
  }

  // ------------------------------------------------------------ placement
  scrawlCell() { // world.buildSigns paints a scrawl east of the start without marking the face: stay off it
    const grid = this.game.grid, P = grid.findAll('P')[0]; if (!P) return null;
    for (let x = P.x + 1; x < grid.width; x++) if (grid.get(x, P.z) === '#') return [x, P.z];
    return null;
  }

  faceOk(x, z, dx, dz) {
    const g = this.game.grid, c = MAP_ROWS[z]?.[x];
    if (!FLOORS.has(c) || g.get(x + dx, z + dz) !== '#') return false;
    if (this.scrawl && this.scrawl[0] === x + dx && this.scrawl[1] === z + dz) return false;
    const s = (a, b) => g.get(a, b) === '#';
    if ((s(x - 1, z) && s(x + 1, z)) || (s(x, z - 1) && s(x, z + 1))) return false; // doorway / corridor neck (doors)
    if (this.plans.some((p) => p.x === x && p.z === z)) return false;
    return !this.game.world.isFaceBusy(x, z, dx, dz);
  }

  resolveFace([cx, cz], [ddx, ddz]) {
    const dirs = [[ddx, ddz], [0, -1], [1, 0], [0, 1], [-1, 0]];
    for (let r = 0; r <= 3; r++) {
      for (let oz = -r; oz <= r; oz++) for (let ox = -r; ox <= r; ox++) {
        if (Math.max(Math.abs(ox), Math.abs(oz)) !== r) continue;
        for (const [dx, dz] of dirs) if (this.faceOk(cx + ox, cz + oz, dx, dz)) return { x: cx + ox, z: cz + oz, dx, dz };
      }
    }
    return null;
  }

  /** Window placement: where the dot sits on the sheet (uc, vh), chosen to keep most of the window on the map. */
  frameWindow(p) {
    let best = -1e9;
    for (let vh = 1; vh <= 8; vh++) for (let uc = 2; uc <= 12; uc++) {
      let inb = 0, open = 0;
      for (let v = 0; v < H; v++) for (let u = 0; u < W; u++) {
        const [x, z] = this.cellOf(p, u, v, uc, vh), c = mapAt(x, z);
        if (c !== null) { inb++; if (!BLOCK.has(c)) open++; }
      }
      const s = inb + open * 0.3 - 4 * (Math.abs(uc - 7) + Math.abs(vh - 4));
      if (s > best) { best = s; p.uc = uc; p.vh = vh; }
    }
  }

  /** Sheet cell (u, v) -> map cell. Up on the sheet is the reader's forward (toward the wall), right is their right. */
  cellOf(p, u, v, uc = p.uc, vh = p.vh) {
    const rx = -p.dz, rz = p.dx, a = u - uc, b = vh - v;
    return [p.x + a * rx + b * p.dx, p.z + a * rz + b * p.dz];
  }

  /** What the sheet believes is at a map cell (outdated: no annex, an old doorway). */
  charFor(p, x, z) {
    let c = mapAt(x, z); if (c === null) return null;
    if (p.year < BUILT_ANNEX && (inRect(x, z, ANNEX) || c === 'G')) return '#';
    if (p.year < BRICKED && x === OLD_DOOR[0] && z === OLD_DOOR[1]) return '.';
    return c;
  }

  liftDistances() {
    const R = MAP_ROWS, w = R[0].length, h = R.length, d = new Int32Array(w * h).fill(-1), q = [];
    for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) if (R[z][x] === 'E') { d[z * w + x] = 0; q.push(x, z); }
    for (let i = 0; i < q.length; i += 2) {
      const x = q[i], z = q[i + 1], k = d[z * w + x];
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, nz = z + dz, c = mapAt(nx, nz);
        if (c === null || BLOCK.has(c) || c === 'E' || d[nz * w + nx] >= 0) continue;
        d[nz * w + nx] = k + 1; q.push(nx, nz);
      }
    }
    return { d, w };
  }

  /** Map cells from the plan's cell down the distance field to the lift. */
  route(p) {
    const { d, w } = this.dist, out = [[p.x, p.z]];
    let x = p.x, z = p.z, pdx = 0, pdz = 0;
    for (let n = 0; n < 200 && d[z * w + x] > 0; n++) {
      let bx = 0, bz = 0, bd = d[z * w + x];
      for (const [dx, dz] of [[pdx, pdz], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (!dx && !dz) continue;
        const v = d[(z + dz) * w + x + dx];
        if (v >= 0 && v < bd) { bd = v; bx = dx; bz = dz; }
      }
      if (!bx && !bz) break;
      x += bx; z += bz; pdx = bx; pdz = bz; out.push([x, z]);
    }
    return out;
  }

  // ------------------------------------------------------------ meshes
  build() {
    const game = this.game, T = game.grid.tile, root = this.root = new THREE.Group();
    root.name = 'evac-plans'; game.world.root.add(root);
    const frames = new GeoBatch();
    const addF = (m, geo, M, tint) => frames.add(geo, M, tint);
    const papers = [new GeoBatch(), new GeoBatch()];
    const canvases = [0, 1].map(() => Object.assign(document.createElement('canvas'), { width: ATLAS, height: ATLAS }));
    for (const c of canvases) { const x = c.getContext('2d'); x.fillStyle = '#2a1f14'; x.fillRect(0, 0, ATLAS, ATLAS); }
    const aniso = Math.min(4, game.renderer.capabilities.getMaxAnisotropy?.() || 1);
    for (const p of this.plans) {
      const ai = (p.index / 4) | 0, slot = p.index % 4, ox = (slot % 2) * SLOT, oy = ((slot / 2) | 0) * SLOT;
      this.drawPlan(canvases[ai].getContext('2d'), ox, oy, SLOT, p);
      // wall frame: n = out of the wall into the room, r = reader's right
      const nx = -p.dx, nz = -p.dz, rx = -p.dz, rz = p.dx;
      const wx = (p.x + 0.5) * T + p.dx * T / 2, wz = (p.z + 0.5) * T + p.dz * T / 2;
      const lat = ((p.index * 37) % 7 - 3) * 0.06;
      const at = (dep, side) => [wx + nx * dep + rx * (lat + side), wz + nz * dep + rz * (lat + side)];
      const ry = Math.atan2(nx, nz), tint = [0.55, 0.42, 0.3];
      let [bx, bz] = at(0.012, 0); box(addF, 'wood', null, bx, Y, bz, BOARD, BOARD, 0.02, ry, [0.35, 0.27, 0.2]);
      const bw = (BOARD - OPEN) / 2;
      [bx, bz] = at(0.024, 0);
      box(addF, 'wood', null, bx, Y + (OPEN + bw) / 2, bz, BOARD, bw, 0.04, ry, tint);
      box(addF, 'wood', null, bx, Y - (OPEN + bw) / 2, bz, BOARD, bw, 0.04, ry, tint);
      [bx, bz] = at(0.024, -(OPEN + bw) / 2); box(addF, 'wood', null, bx, Y, bz, bw, OPEN, 0.04, ry, tint);
      [bx, bz] = at(0.024, (OPEN + bw) / 2); box(addF, 'wood', null, bx, Y, bz, bw, OPEN, 0.04, ry, tint);
      // paper quad (bottom-left, bottom-right, top-right, top-left seen from the front)
      const [px, pz] = at(0.024, 0), h = OPEN / 2, e = 1 / ATLAS;
      const u0 = ox / ATLAS + e, u1 = (ox + SLOT) / ATLAS - e, v1 = 1 - oy / ATLAS - e, v0 = 1 - (oy + SLOT) / ATLAS + e;
      papers[ai].quad([px - rx * h, Y - h, pz - rz * h], [px + rx * h, Y - h, pz + rz * h], [px + rx * h, Y + h, pz + rz * h], [px - rx * h, Y + h, pz - rz * h],
        nx, 0, nz, [u0, v0, u1, v0, u1, v1, u0, v1]);
      p.position = new THREE.Vector3(px + nx * 0.05, Y, pz + nz * 0.05);
      const it = { kind: 'plan', prompt: 'Look closer', position: p.position, active: true, plan: p, interact: () => this.open(p) };
      game.world.interactables.push(it);
    }
    const fm = new THREE.Mesh(frames.build(), game.world.mats.wood);
    fm.name = 'evac-frames'; fm.receiveShadow = true; fm.matrixAutoUpdate = false; root.add(fm);
    papers.forEach((b, i) => {
      const geo = b.build(); if (!geo) return;
      const tex = new THREE.CanvasTexture(canvases[i]);
      tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = aniso;
      const m = new THREE.MeshStandardMaterial({ map: tex, color: 0x9a9080, roughness: 0.93, metalness: 0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
      const mesh = new THREE.Mesh(geo, m);
      mesh.name = 'evac-paper-' + i; mesh.receiveShadow = true; mesh.matrixAutoUpdate = false; root.add(mesh);
    });
  }

  // ------------------------------------------------------------ large view
  open(p) {
    const ui = this.game.ui; if (!ui?.showNote) return;
    let c = this.views.get(p.index);
    if (!c) {
      c = Object.assign(document.createElement('canvas'), { width: 1024, height: 1024, className: 'plan-canvas' });
      this.drawPlan(c.getContext('2d'), 0, 0, 1024, p);
      this.views.set(p.index, c);
    }
    ui.showNote('Evacuation plan', '');
    ui.el.noteBody.replaceChildren(c);
    this.wrap = ui.el.note; this.wrap.classList.add('plan-view');
    ensureStyle();
    try { this.game.audio?.playSfx?.('note'); } catch { /* audio not started */ }
    this.game.events.emit('planViewed', { index: p.index, name: p.name });
  }

  // ------------------------------------------------------------ drawing (512-unit sheet, scaled to S px)
  drawPlan(ctx, ox, oy, S, p) {
    const rng = makeRng(7001 + p.index * 131);
    ctx.save();
    ctx.translate(ox, oy); ctx.scale(S / 512, S / 512);
    ctx.beginPath(); ctx.rect(0, 0, 512, 512); ctx.clip();
    // paper
    const g = ctx.createLinearGradient(0, 0, 512, 512);
    g.addColorStop(0, '#dccb9c'); g.addColorStop(0.6, '#cdb682'); g.addColorStop(1, '#b49563');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 512, 512);
    const vg = ctx.createRadialGradient(256, 256, 160, 256, 256, 380);
    vg.addColorStop(0, 'rgba(90,60,20,0)'); vg.addColorStop(1, 'rgba(80,50,15,0.45)');
    ctx.fillStyle = vg; ctx.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 500; i++) { // fibres
      ctx.strokeStyle = `rgba(${rng() < 0.5 ? '255,245,220' : '90,65,30'},${0.04 + rng() * 0.06})`; ctx.lineWidth = 0.6;
      const x = rng() * 512, y = rng() * 512, a = rng() * 6.28, l = 2 + rng() * 6;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); ctx.stroke();
    }
    for (let i = 0; i < 40; i++) { // foxing
      ctx.fillStyle = `rgba(120,70,25,${0.1 + rng() * 0.2})`;
      ctx.beginPath(); ctx.arc(rng() * 512, rng() * 512, 0.8 + rng() * 3.5, 0, 6.28); ctx.fill();
    }
    // border + header
    ctx.strokeStyle = INK; ctx.lineWidth = 2.5; ctx.strokeRect(12, 12, 488, 488);
    ctx.lineWidth = 0.8; ctx.strokeRect(17, 17, 478, 478);
    ctx.fillStyle = INK; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    font(ctx, 'bold 10px Georgia, serif', 2); ctx.fillText('ASHGROVE CHANDLERY CO. LTD.  —  SUB-LEVEL', 256, 34);
    font(ctx, 'bold 21px Georgia, serif', 3); ctx.fillText('IN CASE OF FIRE', 256, 58);
    ctx.textAlign = 'left'; font(ctx, 'italic 9px Georgia, serif', 0); ctx.fillText('Sheet ' + toRoman(p.index + 1), 26, 34);
    ctx.textAlign = 'right'; ctx.fillText('Plan of exits', 486, 34);
    // map
    ctx.save(); ctx.beginPath(); ctx.rect(MX, MY, W * CS, H * CS); ctx.clip();
    this.drawMap(ctx, p, rng);
    ctx.restore();
    ctx.strokeStyle = INK; ctx.lineWidth = 1.2; ctx.strokeRect(MX, MY, W * CS, H * CS);
    this.drawFooter(ctx, p, rng);
    this.drawDamage(ctx, p, rng);
    ctx.restore();
  }

  drawMap(ctx, p, rng) {
    const C = (u, v) => { const [x, z] = this.cellOf(p, u, v); return this.charFor(p, x, z); };
    const solid = (c) => c === null || c === '#';
    const j = () => (rng() - 0.5) * 1.2;
    // floor tone + hatching on walls that touch a room
    for (let v = 0; v < H; v++) for (let u = 0; u < W; u++) {
      const c = C(u, v), X = MX + u * CS, Y0 = MY + v * CS;
      if (!solid(c)) { ctx.fillStyle = 'rgba(250,240,210,0.28)'; ctx.fillRect(X, Y0, CS, CS); continue; }
      let near = false; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (!solid(C(u + a, v + b))) near = true;
      if (!near) continue;
      ctx.strokeStyle = 'rgba(42,33,23,0.35)'; ctx.lineWidth = 0.7;
      ctx.save(); ctx.beginPath(); ctx.rect(X, Y0, CS, CS); ctx.clip(); ctx.beginPath();
      for (let o = -CS + 4; o < CS; o += 8) { ctx.moveTo(X + o, Y0 + CS); ctx.lineTo(X + o + CS, Y0); }
      ctx.stroke(); ctx.restore();
    }
    // walls: ink lines between floor and solid
    ctx.strokeStyle = INK; ctx.lineWidth = 2.6; ctx.lineCap = 'round';
    for (let v = 0; v < H; v++) for (let u = 0; u < W; u++) {
      if (solid(C(u, v))) continue;
      const X = MX + u * CS, Y0 = MY + v * CS;
      const seg = (x0, y0, x1, y1) => { ctx.beginPath(); ctx.moveTo(x0 + j(), y0 + j()); ctx.lineTo(x1 + j(), y1 + j()); ctx.stroke(); };
      if (solid(C(u, v - 1))) seg(X, Y0, X + CS, Y0);
      if (solid(C(u, v + 1))) seg(X, Y0 + CS, X + CS, Y0 + CS);
      if (solid(C(u - 1, v))) seg(X, Y0, X, Y0 + CS);
      if (solid(C(u + 1, v))) seg(X + CS, Y0, X + CS, Y0 + CS);
    }
    // fixed plant: vats, boilers, locker banks, the lift car
    ctx.lineWidth = 1.2;
    for (let v = 0; v < H; v++) for (let u = 0; u < W; u++) {
      const c = C(u, v), X = MX + u * CS, Y0 = MY + v * CS, cx = X + CS / 2, cy = Y0 + CS / 2;
      ctx.strokeStyle = INK;
      if (c === 'C') { ctx.beginPath(); ctx.arc(cx, cy, 11, 0, 6.28); ctx.stroke(); ctx.beginPath(); ctx.arc(cx, cy, 7, 0, 6.28); ctx.stroke(); }
      else if (c === 'O') { ctx.strokeRect(X + 3, Y0 + 3, CS - 6, CS - 6); ctx.beginPath(); ctx.moveTo(X + 3, Y0 + 3); ctx.lineTo(X + CS - 3, Y0 + CS - 3); ctx.moveTo(X + CS - 3, Y0 + 3); ctx.lineTo(X + 3, Y0 + CS - 3); ctx.stroke(); }
      else if (c === 'L') { ctx.fillStyle = 'rgba(42,33,23,0.25)'; ctx.fillRect(X + 6, Y0 + 6, CS - 12, CS - 12); ctx.strokeRect(X + 6, Y0 + 6, CS - 12, CS - 12); }
      else if (c === 'E') { ctx.lineWidth = 2; ctx.strokeRect(X + 3, Y0 + 3, CS - 6, CS - 6); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(X + 3, Y0 + 3); ctx.lineTo(X + CS - 3, Y0 + CS - 3); ctx.moveTo(X + CS - 3, Y0 + 3); ctx.lineTo(X + 3, Y0 + CS - 3); ctx.stroke(); ctx.lineWidth = 1.2; }
    }
    // room names
    ctx.fillStyle = INK; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const [name, ...rect] of ROOMS) {
      let n = 0, su = 0, sv = 0, u0 = 99, u1 = -1, v0 = 99, v1 = -1;
      for (let v = 0; v < H; v++) for (let u = 0; u < W; u++) {
        const [x, z] = this.cellOf(p, u, v), c = this.charFor(p, x, z);
        if (c === null || BLOCK.has(c) || !inRect(x, z, rect)) continue;
        n++; su += u; sv += v; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
      }
      if (n < 4) continue;
      const vert = (v1 - v0) > (u1 - u0) * 1.5, span = ((vert ? v1 - v0 : u1 - u0) + 1) * CS;
      let fs = 12; font(ctx, `bold ${fs}px Georgia, serif`, 2);
      while (fs > 7 && ctx.measureText(name).width > span * 1.1) { fs--; font(ctx, `bold ${fs}px Georgia, serif`, fs > 9 ? 2 : 1); }
      const x = MX + (su / n + 0.5) * CS, y = MY + (sv / n + 0.5) * CS;
      ctx.save(); ctx.translate(x, y); if (vert) ctx.rotate(-Math.PI / 2);
      ctx.fillStyle = 'rgba(238,226,192,0.7)'; const tw = ctx.measureText(name).width; ctx.fillRect(-tw / 2 - 3, -fs * 0.6, tw + 6, fs * 1.2);
      ctx.fillStyle = INK; ctx.fillText(name, 0, 1); ctx.restore();
    }
    // way out: red dashes down the distance field toward the freight lift
    const path = this.route(p), pts = [];
    const toSheet = (x, z) => { // inverse of cellOf
      const a = x - p.x, b = z - p.z, rx = -p.dz, rz = p.dx;
      return [p.uc + (a * rx + b * rz), p.vh - (a * p.dx + b * p.dz)];
    };
    for (const [x, z] of path) { const [u, v] = toSheet(x, z); pts.push([MX + (u + 0.5) * CS, MY + (v + 0.5) * CS, u, v]); }
    let last = pts.length - 1;
    for (let i = 1; i < pts.length; i++) if (pts[i][2] < 0 || pts[i][2] >= W || pts[i][3] < 0 || pts[i][3] >= H) { last = i; break; }
    ctx.strokeStyle = RED; ctx.fillStyle = RED; ctx.lineWidth = 2.4; ctx.setLineDash([7, 5]);
    ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i <= last; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.stroke(); ctx.setLineDash([]);
    for (let i = 3; i <= last; i += 4) arrowHead(ctx, pts[i - 1], pts[i]);
    if (last > 0) arrowHead(ctx, pts[last - 1], pts[last]);
    // YOU ARE HERE
    const hx = MX + (p.uc + 0.5) * CS, hy = MY + (p.vh + 0.5) * CS;
    ctx.fillStyle = RED; ctx.strokeStyle = '#4a0d08'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(hx, hy, 7.5, 0, 6.28); ctx.fill(); ctx.stroke();
    font(ctx, 'bold 10px Georgia, serif', 1.5); ctx.textBaseline = 'middle';
    const right = p.uc < W - 5; ctx.textAlign = right ? 'left' : 'right';
    const tx = hx + (right ? 12 : -12), ty = hy - 13, tw = ctx.measureText('YOU ARE HERE').width;
    ctx.fillStyle = 'rgba(238,226,192,0.8)'; ctx.fillRect(right ? tx - 2 : tx - tw - 2, ty - 7, tw + 4, 14);
    ctx.fillStyle = RED; ctx.fillText('YOU ARE HERE', tx, ty);
  }

  drawFooter(ctx, p) {
    const y = 452;
    ctx.fillStyle = RED; ctx.beginPath(); ctx.arc(36, y, 5, 0, 6.28); ctx.fill();
    ctx.fillStyle = INK; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    font(ctx, 'bold 9px Georgia, serif', 1.5); ctx.fillText('YOU ARE HERE', 46, y);
    ctx.strokeStyle = RED; ctx.lineWidth = 2; ctx.setLineDash([6, 4]); ctx.beginPath(); ctx.moveTo(140, y); ctx.lineTo(170, y); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = RED; arrowHead(ctx, [160, y], [174, y]);
    ctx.fillStyle = INK; ctx.fillText('WAY OUT — FREIGHT LIFT', 182, y);
    font(ctx, 'italic 9px Georgia, serif', 0);
    ctx.fillText('Keep passages clear. Walk, do not run. No naked lights.', 30, y + 20);
    ctx.fillText(`Drawn W. Pell, clerk of works.  Revised ${p.year}.`, 30, y + 34);
    // compass: true north (-z) as seen on this sheet
    const nu = -p.dx, nv = -p.dz; // north (0,-1): across = dot(N, r) with r = (-dz, dx), up = dot(N, f)
    const cx = 452, cy = y + 16, a = Math.atan2(nu, nv);
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(a);
    ctx.strokeStyle = INK; ctx.fillStyle = INK; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(0, 0, 14, 0, 6.28); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, -13); ctx.lineTo(4, 3); ctx.lineTo(0, 0); ctx.lineTo(-4, 3); ctx.closePath(); ctx.fill();
    ctx.restore();
    const lx = cx + Math.sin(a) * 22, ly = cy - Math.cos(a) * 22;
    font(ctx, 'bold 9px Georgia, serif', 0); ctx.textAlign = 'center'; ctx.fillStyle = INK; ctx.fillText('N', lx, ly);
  }

  drawDamage(ctx, p, rng) {
    const d = p.dmg || {}, hx = MX + (p.uc + 0.5) * CS, hy = MY + (p.vh + 0.5) * CS;
    const lx = hx + (p.uc < W - 5 ? 50 : -50); // middle of the YOU ARE HERE label
    const spot = (minR) => { // somewhere on the sheet, clear of the dot
      for (let k = 0; k < 30; k++) { const x = 40 + rng() * 432, y = 80 + rng() * 380; if (Math.hypot(x - hx, y - hy) > minR && Math.hypot(x - lx, y - hy + 13) > minR) return [x, y]; }
      return [60, 420];
    };
    const blob = (x, y, r, n = 18, wob = 0.3) => { // smooth irregular outline (quadratic curves through edge midpoints)
      const pts = []; for (let i = 0; i < n; i++) { const a = i / n * 6.283, rr = r * (1 - wob / 2 + rng() * wob); pts.push([x + Math.cos(a) * rr, y + Math.sin(a) * rr]); }
      const mid = (i) => { const a = pts[i % n], b = pts[(i + 1) % n]; return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; };
      ctx.beginPath(); ctx.moveTo(...mid(n - 1));
      for (let i = 0; i < n; i++) { const m = mid(i); ctx.quadraticCurveTo(pts[i][0], pts[i][1], m[0], m[1]); }
      ctx.closePath();
    };
    for (let i = 0; i < (d.crease || 0); i++) { // fold line
      const vert = rng() < 0.5, o = 150 + rng() * 210;
      for (const [off, col] of [[0, 'rgba(70,45,15,0.22)'], [1.5, 'rgba(255,248,225,0.25)']]) {
        ctx.strokeStyle = col; ctx.lineWidth = 1.2; ctx.beginPath();
        if (vert) { ctx.moveTo(o + off, 0); ctx.lineTo(o + off + 6, 512); } else { ctx.moveTo(0, o + off); ctx.lineTo(512, o + off - 5); }
        ctx.stroke();
      }
    }
    for (let i = 0; i < (d.stains || 0); i++) { // water: faded ink inside a brown tide mark
      const r = 35 + rng() * 50, [x, y] = spot(r + 40);
      blob(x, y, r); ctx.fillStyle = 'rgba(205,188,145,0.55)'; ctx.fill();
      const sg = ctx.createRadialGradient(x, y, r * 0.2, x, y, r);
      sg.addColorStop(0, 'rgba(140,100,45,0.08)'); sg.addColorStop(1, 'rgba(110,70,25,0.3)');
      ctx.fillStyle = sg; ctx.fill();
      ctx.strokeStyle = 'rgba(95,60,20,0.45)'; ctx.lineWidth = 2; ctx.stroke();
    }
    for (let i = 0; i < (d.wax || 0); i++) { // tallow smear with drips
      const r = 22 + rng() * 26, [x, y] = spot(r + 45);
      ctx.fillStyle = 'rgba(236,226,186,0.78)';
      blob(x, y, r, 14, 0.45); ctx.fill();
      for (let k = 0; k < 3; k++) { const dx = x + (rng() - 0.5) * r, len = 15 + rng() * 40; ctx.fillRect(dx - 2.5, y, 5, len); ctx.beginPath(); ctx.arc(dx, y + len, 3.5, 0, 6.28); ctx.fill(); }
      ctx.strokeStyle = 'rgba(255,255,240,0.45)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x - r * 0.2, y - r * 0.2, r * 0.5, 3.6, 4.8); ctx.stroke();
      ctx.strokeStyle = 'rgba(120,95,45,0.35)'; ctx.lineWidth = 1; blob(x, y, r * 1.02, 14, 0.2); ctx.stroke();
    }
    for (let i = 0; i < (d.scorch || 0); i++) { // soot from an edge
      const side = (p.index + i) % 4, x = side === 1 ? 512 : side === 3 ? 0 : 60 + rng() * 390, y = side === 0 ? 0 : side === 2 ? 512 : 100 + rng() * 300;
      const sg = ctx.createRadialGradient(x, y, 0, x, y, 90 + rng() * 40);
      sg.addColorStop(0, 'rgba(20,12,5,0.85)'); sg.addColorStop(0.45, 'rgba(60,35,12,0.5)'); sg.addColorStop(1, 'rgba(60,35,12,0)');
      ctx.fillStyle = sg; ctx.fillRect(0, 0, 512, 512);
    }
    const backing = '#241a11';
    if (d.hole) { // a piece missing from the sheet, the board behind shows through
      const r = 26 + rng() * 14, [x, y] = spot(r + 60);
      blob(x, y, r, 16, 0.55); ctx.fillStyle = backing; ctx.fill();
      ctx.strokeStyle = 'rgba(240,228,195,0.8)'; ctx.lineWidth = 1.5; ctx.stroke();
    }
    if (d.tear) { // torn corner
      const sx = d.tear[1] === 'r' ? 512 : 0, sy = d.tear[0] === 'b' ? 512 : 0, ix = sx ? -1 : 1, iy = sy ? -1 : 1;
      const a = 110 + rng() * 90, b = 90 + rng() * 80, n = 14;
      ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx + ix * a, sy);
      for (let i = 1; i < n; i++) { const t = i / n; ctx.lineTo(sx + ix * a * (1 - t) + (rng() - 0.5) * 14, sy + iy * b * t + (rng() - 0.5) * 14); }
      ctx.lineTo(sx, sy + iy * b); ctx.closePath();
      ctx.fillStyle = backing; ctx.fill();
      ctx.strokeStyle = 'rgba(240,228,195,0.85)'; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = '#6b5a3c'; ctx.beginPath(); ctx.arc(sx + ix * 10, sy + iy * 10, 3, 0, 6.28); ctx.fill(); // the old tack
    }
    // drawing pins on the other corners
    for (const [x, y] of [[8, 8], [504, 8], [8, 504], [504, 504]]) {
      if (d.tear && Math.abs(x - (d.tear[1] === 'r' ? 504 : 8)) < 1 && Math.abs(y - (d.tear[0] === 'b' ? 504 : 8)) < 1) continue;
      ctx.fillStyle = '#5e5446'; ctx.beginPath(); ctx.arc(x, y, 5, 0, 6.28); ctx.fill();
      ctx.fillStyle = 'rgba(230,220,200,0.5)'; ctx.beginPath(); ctx.arc(x - 1.5, y - 1.5, 1.8, 0, 6.28); ctx.fill();
    }
  }

  debugInfo() { return this.plans.map((p) => ({ index: p.index, name: p.name, cell: [p.x, p.z], dir: [p.dx, p.dz], year: p.year, window: [p.uc, p.vh] })); }

  /** Teleport in front of plan i, facing it. Returns the interactable the player now sees (or null). */
  debugGoto(i) {
    const p = this.plans[i]; if (!p) return null;
    const pl = this.game.player, T = this.game.grid.tile;
    pl.position.set((p.x + 0.5) * T + p.dx * 0.3, 0, (p.z + 0.5) * T + p.dz * 0.3);
    pl.yaw = Math.atan2(-p.dx, -p.dz); pl.pitch = -0.1;
    return p;
  }
}

function font(ctx, f, spacing) { ctx.font = f; if ('letterSpacing' in ctx) ctx.letterSpacing = spacing + 'px'; }
function toRoman(n) { return ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'][n - 1] || String(n); }
function arrowHead(ctx, a, b) {
  const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
  ctx.save(); ctx.translate(b[0], b[1]); ctx.rotate(ang);
  ctx.beginPath(); ctx.moveTo(6, 0); ctx.lineTo(-6, -6); ctx.lineTo(-3, 0); ctx.lineTo(-6, 6); ctx.closePath(); ctx.fill();
  ctx.restore();
}

let styled = false;
function ensureStyle() {
  if (styled) return; styled = true;
  const s = document.createElement('style');
  s.textContent = `.tallow-ui .note-wrap.plan-view .note { width: min(82vh, 92vw); max-height: 94vh; padding: clamp(10px, 2vh, 22px); transform: rotate(-0.6deg); background: #2a1f14; }
.tallow-ui .note-wrap.plan-view .note h2 { color: #d8c79c; margin: 0 0 .5em; font-size: clamp(15px, 2.4vh, 20px); border-color: rgba(216,199,156,.25); }
.tallow-ui .note-wrap.plan-view .note-hint { color: rgba(216,199,156,.55); margin-top: .8em; }
.tallow-ui .note-wrap.plan-view .plan-canvas { display: block; width: 100%; height: auto; box-shadow: 0 4px 18px rgba(0,0,0,.7); }`;
  document.head.appendChild(s);
}
