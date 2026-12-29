// Carried items: throwable bottles (noise decoys), candles (weak "safe" floor lights) and the wind-up lantern
// (battery-free backup light whose winding is loud). Owns the inventory, the item keys, bottle flight physics,
// placed candles and their small light pool, the held lantern and its light, and the light stimuli the enemy brain
// reads (game.lightStimuli). Pickups live in src/world/pickups.js, HUD in src/ui/items-hud.js, sounds in
// src/audio/item-sfx.js.
import * as THREE from 'three';
import { QUALITY } from '../core/settings.js';
import { ItemPickups, itemResources, makeLanternMesh, CANDLES_PER_PICKUP } from '../world/pickups.js';
import { registerItemSfx } from '../audio/item-sfx.js';
import { ItemsHud } from '../ui/items-hud.js';
import { glowTexture } from '../world/textures.js';
import { registerAction, getKeys, actionLabel } from '../core/actions.js';
import { getSaves } from '../core/saves.js';

// Item actions go through the rebindable action map (src/core/actions.js): keyboard, gamepad and touch.
registerAction('throw', 'Throw bottle', ['KeyG'], { pad: [4], touch: true, touchLabel: 'Throw' });
registerAction('candle', 'Light candle', ['KeyV'], { pad: [13], touch: true, touchLabel: 'Candle' });
registerAction('lantern', 'Raise lantern', ['KeyQ'], { pad: [14], touch: true, touchLabel: 'Lantern' });
registerAction('wind', 'Wind lantern (hold)', ['KeyR'], { pad: [15], touch: true, touchLabel: 'Wind' });

/** Every item key, by action. KeyboardEvent.code values, or 'Mouse<button>'. Rebinding can rewrite these arrays. */
export const ITEM_KEYS = {
  throw: ['KeyG', 'Mouse2'],   // throw a bottle
  candle: ['KeyV'],            // place + light a candle on the floor in front of you
  lantern: ['KeyQ'],           // raise / lower the wind-up lantern (raising it puts the flashlight away)
  wind: ['KeyR'],              // hold: wind the lantern (loud ratchet)
};
const BOTTLE_BLOW = { stop: 0.7 }, _hit = new THREE.Vector3();   // a bottle in the ribs rocks the Tallow Man (enemy/moves.js)
export const ITEM_LIMITS = { bottles: 3, candles: 4 };

// Bottles
const THROW_SPEED = 13, THROW_UP = 2.2, GRAVITY = 9.8;
const BREAK_SPEED = 3.5;          // impact speed (m/s) that shatters the glass
const SHATTER_NOISE = 28;         // metres the crash carries (halved through walls, like any noise); a calm monster comes from ~60% of it
const CRATE_TOP = 1.3;            // crates/vats block a bottle below this height
const MAX_FLYING = 3;
// Candles
const CANDLE_LIFE = 90, CANDLE_HEIGHT = 0.2, MAX_PLACED = 6;
const CANDLE_COLOR = 0xff9a45, CANDLE_INTENSITY = 2.4, CANDLE_DIST = 7;
const CANDLE_LURE_RANGE = 5, CANDLE_LURE_GAIN = 0.3;    // brain: draws it only from close by (to investigate, never to a chase)
const SNUFF_DIST = 1.5;                                  // the Tallow Man pinches out a candle it reaches
// Lantern
const LANTERN_RUN = 40, WIND_TIME = 4.5;                 // full wind = 40 s of light; 4.5 s of winding to fill
const LANTERN_COLOR = 0xffb066, LANTERN_INTENSITY = 9, LANTERN_DIST = 11;
const LANTERN_FADE = 0.35;                               // the last 35% of the charge (14 s) fades out
const WIND_NOISE = 12, WIND_NOISE_EVERY = 0.5, RATCHET_EVERY = 0.3;
const LANTERN_SENSE_RANGE = 7, LANTERN_SENSE_GAIN = 0.3; // brain: a weak, beamless light around the player

const KEY_NAMES = { Mouse0: 'Left mouse', Mouse1: 'Middle mouse', Mouse2: 'Right mouse', Space: 'Space', ShiftLeft: 'Shift', ControlLeft: 'Ctrl' };
const _v = new THREE.Vector3(), _r = new THREE.Vector3();

export class Items {
  constructor(game) {
    this.game = game;
    this.keys = ITEM_KEYS;
    this.limits = ITEM_LIMITS;
    this.inv = { bottles: 0, candles: 0, lantern: false, everBottles: false, everCandles: false };
    this.lantern = { on: false, charge: 0, winding: false, b: 0, ratchetT: 0, noiseT: 0, flick: 1, hinted: false };
    this.bottles = [];        // in-flight pool
    this.candles = [];        // placed pool
    this.lightStimuli = [];   // read by the enemy brain
    this.timers = [];
    this.stats = { thrown: 0, shattered: 0, placed: 0, snuffed: 0, wound: 0 };
    this.t = 0; this.assignT = 0;
    getSaves(game).register('items', { save: () => this.saveState(), restore: (d) => this.restoreState(d) });
  }

  // ---------------------------------------------------------------- wax-press save (src/core/saves.js)
  saveState() {
    return { inv: { ...this.inv }, charge: this.lantern.charge, on: this.lantern.on, hinted: this.lantern.hinted, pickups: (this.pickups?.items || []).map(i => i.active) };
  }

  /** Inventory, lantern and pickups back to the save; bottles in flight, placed candles and pending hints are cleared. */
  restoreState(d) {
    Object.assign(this.inv, d.inv);
    const L = this.lantern;
    L.charge = d.charge; L.winding = false; L.hinted = !!d.hinted; L.ratchetT = 0; L.noiseT = 0;
    const on = !!d.on && this.inv.lantern;
    if (L.on !== on) { L.on = on; this.game.events.emit('lantern', { on }); }
    if (on && this.game.player?.flashlightOn) this.game.player.flashlightOn = false;
    (this.pickups?.items || []).forEach((it, i) => { if (i < d.pickups.length) { it.active = d.pickups[i]; it.mesh.visible = it.active; } });
    for (const b of this.bottles) { b.active = false; b.mesh.visible = false; }
    if (this.shards) this.shards.visible = false;
    for (const c of this.candles) { this.putOut(c, false); c.used = false; c.life = 0; c.mesh.visible = false; }
    this.timers.length = 0; this.assignT = 0;
  }

  /** Short label of an action's first key, for prompts and the HUD. */
  keyLabel(action) {
    if (this.game.input.touchMode) return actionLabel(action);
    const c = getKeys(action)?.[0] || (this.keys[action] || [])[0] || '?';
    return KEY_NAMES[c] || c.replace(/^Key|^Digit/, '');
  }
  // the action map first (rebindable keys, pad, touch), then the fixed mouse buttons in ITEM_KEYS
  pressed(action) {
    const input = this.game.input;
    if (input.actionPressed?.(action)) return true;
    const ks = this.keys[action] || []; for (let i = 0; i < ks.length; i++) if (ks[i].startsWith('Mouse') && input.wasPressed(ks[i])) return true; return false;
  }
  held(action) {
    const input = this.game.input;
    if (input.actionDown?.(action)) return true;
    const ks = this.keys[action] || [];
    for (let i = 0; i < ks.length; i++) if (ks[i].startsWith('Mouse') && input.mouseHeld?.has(ks[i])) return true;
    return false;
  }

  async init() {
    const game = this.game, scene = game.scene, camera = game.camera, r = itemResources();
    registerItemSfx();
    this.pickups = new ItemPickups(game); this.pickups.init();

    // --- bottles in flight (fixed pool) ---
    for (let i = 0; i < MAX_FLYING; i++) {
      const m = new THREE.Mesh(r.bottleGeo, r.bottleMat); m.visible = false; scene.add(m);
      this.bottles.push({ mesh: m, active: false, p: new THREE.Vector3(), v: new THREE.Vector3(), spin: new THREE.Vector3(), age: 0 });
    }
    // glass shards (one burst at a time)
    const NS = 28;
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(NS * 3), 3));
    this.shards = new THREE.Points(sg, new THREE.PointsMaterial({ color: 0x9fc79a, size: 0.035, transparent: true, opacity: 0.9, depthWrite: false }));
    this.shards.frustumCulled = false; this.shards.visible = false; scene.add(this.shards);
    this.shardVel = new Float32Array(NS * 3); this.shardT = 0;

    // --- candles (fixed pool of meshes + flame sprites) ---
    const flameMat = new THREE.SpriteMaterial({ map: glowTexture(), color: 0xffb060, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    for (let i = 0; i < MAX_PLACED; i++) {
      const m = new THREE.Mesh(r.candleGeo, r.candleMat); m.visible = false; scene.add(m);
      const f = new THREE.Sprite(flameMat); f.visible = false; f.renderOrder = 3; scene.add(f);
      const stim = { on: false, carried: false, x: 0, z: 0, range: CANDLE_LURE_RANGE, level: CANDLE_LURE_GAIN };
      this.lightStimuli.push(stim);
      this.candles.push({ mesh: m, flame: f, used: false, lit: false, life: 0, x: 0, z: 0, placedAt: 0, ph: Math.random() * 100, stim, light: -1 });
    }
    // Candle light pool: fixed for the session (like the lamp pool), sized by the starting quality.
    const q = QUALITY[game.settings.quality] || QUALITY.medium;
    const nl = q.lampLights <= 3 ? 1 : q.lampLights <= 5 ? 2 : 3;
    this.candleLights = [];
    for (let i = 0; i < nl; i++) {
      const L = new THREE.PointLight(CANDLE_COLOR, 0, CANDLE_DIST, 2); L.castShadow = false; scene.add(L);
      this.candleLights.push({ light: L, candle: null });
    }
    this.setQuality();

    // --- lantern (held in the lower right of the view) ---
    // Unlit materials: the lantern's own light sits right next to it and would blow a lit material out.
    this.lanternGlass = new THREE.MeshBasicMaterial({ color: 0xffc070, transparent: true, opacity: 0.85, side: THREE.DoubleSide, fog: false });
    this.lanternBrass = new THREE.MeshBasicMaterial({ vertexColors: true, color: 0x4a3818, fog: false });
    this.lanternMesh = makeLanternMesh(this.lanternGlass, this.lanternBrass);
    this.lanternMesh.position.set(0.24, -0.42, -0.46); this.lanternMesh.scale.setScalar(0.62); this.lanternMesh.visible = false;
    camera.add(this.lanternMesh);
    this.lanternLight = new THREE.PointLight(LANTERN_COLOR, 0, LANTERN_DIST, 1.6); this.lanternLight.castShadow = false;
    this.lanternLight.position.set(0.24, -0.22, -0.50);
    camera.add(this.lanternLight);
    this.lanternStim = { on: false, carried: true, x: 0, z: 0, range: LANTERN_SENSE_RANGE, level: LANTERN_SENSE_GAIN };
    this.lightStimuli.push(this.lanternStim);
    game.lightStimuli = this.lightStimuli;

    this.hud = new ItemsHud(this); this.hud.init();

    const ev = game.events;
    ev.on('flashlight', ({ on }) => { if (on && this.lantern.on) this.setLantern(false, true); });
    ev.on('flashlightEmpty', () => {
      if (!this.inv.lantern) return;
      this.timers.push({ t: 4.3, fn: () => this.say(`Raise the lantern [${this.keyLabel('lantern')}]. Hold [${this.keyLabel('wind')}] to wind it. It is loud.`, 4.5) });
    });
    ev.on('settingsChanged', ({ key }) => { if (key === 'quality') this.setQuality(); });
    // Right mouse throws: keep the browser menu away and track the held state for completeness.
    game.renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());
    game.input.mouseHeld = game.input.mouseHeld || new Set();
    document.addEventListener('mousedown', (e) => game.input.mouseHeld.add('Mouse' + e.button));
    document.addEventListener('mouseup', (e) => game.input.mouseHeld.delete('Mouse' + e.button));
  }

  setQuality() {
    const q = QUALITY[this.game.settings.quality] || QUALITY.medium;
    this.activeLights = Math.min(this.candleLights.length, q.lampLights <= 3 ? 1 : q.lampLights <= 5 ? 2 : 3);
    this.assignT = 0;
  }

  say(text, duration = 2.5) { this.game.events.emit('message', { text, duration }); }
  sfx(name, pos, opt) { try { this.game.audio?.playSfx?.(name, pos, opt); } catch { /* audio optional */ } }

  /** Called by a pickup's interact(). Returns false (and leaves the pickup) when there is no room. */
  take(kind) {
    const inv = this.inv;
    if (kind === 'bottle') {
      if (inv.bottles >= ITEM_LIMITS.bottles) { this.say(`You can't carry more bottles (${ITEM_LIMITS.bottles}).`, 2); return false; }
      inv.bottles++; const first = !inv.everBottles; inv.everBottles = true;
      this.say(first ? `Empty bottle. [${this.keyLabel('throw')}] or right mouse to throw it: the crash draws it away.` : `Bottle ${inv.bottles} / ${ITEM_LIMITS.bottles}`, first ? 4.5 : 2);
    } else if (kind === 'candle') {
      if (inv.candles >= ITEM_LIMITS.candles) { this.say(`You can't carry more candles (${ITEM_LIMITS.candles}).`, 2); return false; }
      inv.candles = Math.min(ITEM_LIMITS.candles, inv.candles + CANDLES_PER_PICKUP); const first = !inv.everCandles; inv.everCandles = true;
      this.say(first ? `Candles. [${this.keyLabel('candle')}] to light one on the floor: a small, quiet light.` : `Candles ${inv.candles} / ${ITEM_LIMITS.candles}`, first ? 4.5 : 2);
    } else if (kind === 'lantern') {
      inv.lantern = true; this.lantern.charge = Math.max(this.lantern.charge, 0.25);
      this.say(`Wind-up lantern. [${this.keyLabel('lantern')}] to raise it, hold [${this.keyLabel('wind')}] to wind it. Winding is loud.`, 5);
    }
    return true;
  }

  // ---------------------------------------------------------------- per frame (state 'playing', before player.update)
  update(dt) {
    const g = this.game, p = g.player;
    this.t += dt;
    for (let i = this.timers.length - 1; i >= 0; i--) { const tm = this.timers[i]; tm.t -= dt; if (tm.t <= 0) { this.timers.splice(i, 1); tm.fn(); } }
    const free = p && !p.isHidden;
    if (free) {
      if (this.pressed('throw')) this.throwBottle();
      if (this.pressed('candle')) this.placeCandle();
      if (this.pressed('lantern')) this.toggleLantern();
    }
    this.updateLantern(dt, free && this.held('wind'));
    this.updateBottles(dt);
    this.updateShards(dt);
    this.updateCandles(dt);
    this.hud?.update();
  }

  // ---------------------------------------------------------------- bottles
  throwBottle() {
    const g = this.game, p = g.player;
    if (this.inv.bottles <= 0) { if (this.inv.everBottles) this.say('No bottles left.', 1.5); return false; }
    const b = this.bottles.find(x => !x.active) || this.bottles[0];
    if (b.active) this.shatter(b);
    const cam = g.camera;
    _r.set(1, 0, 0).applyQuaternion(cam.quaternion);
    b.p.copy(p.eye).addScaledVector(p.forward, 0.35).addScaledVector(_r, 0.12); b.p.y -= 0.1;
    // do not start inside a wall when pressed against one
    const c = g.grid.worldToCell(b.p.x, b.p.z);
    if (g.grid.blocksSight(c.x, c.z)) b.p.set(p.eye.x, p.eye.y - 0.1, p.eye.z);
    b.v.copy(p.forward).multiplyScalar(THROW_SPEED); b.v.y += THROW_UP;
    b.v.x += p.velocity.x * 0.5; b.v.z += p.velocity.z * 0.5;
    b.spin.set(Math.random() * 6 - 3, Math.random() * 4 - 2, 8 + Math.random() * 6);
    b.age = 0; b.active = true; b.mesh.visible = true; b.mesh.position.copy(b.p);
    this.inv.bottles--; this.stats.thrown++;
    this.sfx('throwWhoosh');
    g.events.emit('noise', { x: p.position.x, z: p.position.z, radius: 1.5, source: 'item' });
    g.events.emit('itemUsed', { kind: 'bottle' });
    return true;
  }

  /** Is the point (x, y, z) inside something a bottle hits? Walls and lockers full height, crates below their top. */
  solidAt(x, y, z) {
    const grid = this.game.grid, cx = Math.floor(x / grid.tile), cz = Math.floor(z / grid.tile);
    if (grid.blocksSight(cx, cz)) return true;
    return y < CRATE_TOP && grid.isBlocked(cx, cz);
  }

  updateBottles(dt) {
    const g = this.game, H = g.grid.wallHeight || 3.2, en = g.enemy;
    const steps = 4, h = dt / steps;
    for (const b of this.bottles) {
      if (!b.active) continue;
      b.age += dt;
      let hit = 0;
      for (let s = 0; s < steps && b.active; s++) {
        b.v.y -= GRAVITY * h;
        let nx = b.p.x + b.v.x * h, ny = b.p.y + b.v.y * h, nz = b.p.z + b.v.z * h;
        let impact = 0;
        if (this.solidAt(nx, ny, b.p.z)) { impact = Math.max(impact, Math.abs(b.v.x)); b.v.x *= -0.35; b.v.y *= 0.7; b.v.z *= 0.7; nx = b.p.x; }
        if (this.solidAt(nx, ny, nz)) { impact = Math.max(impact, Math.abs(b.v.z)); b.v.z *= -0.35; b.v.y *= 0.7; b.v.x *= 0.7; nz = b.p.z; }
        if (this.solidAt(nx, ny, nz)) { impact = Math.max(impact, Math.abs(b.v.y)); b.v.y *= -0.3; ny = b.p.y; } // landed on a crate top
        if (ny > H - 0.05) { impact = Math.max(impact, Math.abs(b.v.y)); b.v.y = -Math.abs(b.v.y) * 0.4; ny = H - 0.05; }
        if (ny < 0.04) { impact = Math.max(impact, Math.abs(b.v.y)); b.v.y = Math.abs(b.v.y) * 0.3; b.v.x *= 0.6; b.v.z *= 0.6; ny = 0.04; }
        b.p.set(nx, ny, nz);
        // it can hit the Tallow Man too
        if (en?.enabled && en.position && ny < 2.4 && Math.hypot(nx - en.position.x, nz - en.position.z) < 0.5) { impact = BREAK_SPEED + 1; en.struck?.(b.p, _hit.copy(b.v).multiplyScalar(0.4).clampLength(0, 5), BOTTLE_BLOW, 'bottle'); }
        if (impact >= BREAK_SPEED || b.age > 4) { this.shatter(b); break; }
        if (impact > 0.6) hit = Math.max(hit, impact);
      }
      if (!b.active) continue;
      if (hit > 0) {
        this.sfx('bottleBounce', { x: b.p.x, y: b.p.y, z: b.p.z });
        g.events.emit('noise', { x: b.p.x, z: b.p.z, radius: 6, source: 'bottle' });
      }
      b.mesh.position.copy(b.p);
      b.mesh.rotation.x += b.spin.x * dt; b.mesh.rotation.y += b.spin.y * dt; b.mesh.rotation.z += b.spin.z * dt;
    }
  }

  shatter(b) {
    const g = this.game, x = b.p.x, y = b.p.y, z = b.p.z;
    b.active = false; b.mesh.visible = false;
    this.stats.shattered++; this.lastShatter = { x: +x.toFixed(2), z: +z.toFixed(2) };
    this.sfx('shatter', { x, y, z });
    g.events.emit('noise', { x, z, radius: SHATTER_NOISE, source: 'bottle' });
    g.events.emit('bottleShatter', { x, z });
    // shard burst (moved back out of a wall a little so it stays visible)
    const pos = this.shards.geometry.attributes.position, a = pos.array, v = this.shardVel;
    const back = Math.hypot(b.v.x, b.v.z) || 1, ox = x - b.v.x / back * 0.15, oz = z - b.v.z / back * 0.15;
    for (let i = 0; i < a.length / 3; i++) {
      a[i * 3] = ox; a[i * 3 + 1] = Math.max(0.05, y); a[i * 3 + 2] = oz;
      const ang = Math.random() * Math.PI * 2, sp = 0.6 + Math.random() * 2.2;
      v[i * 3] = Math.cos(ang) * sp; v[i * 3 + 1] = 0.5 + Math.random() * 2.2; v[i * 3 + 2] = Math.sin(ang) * sp;
    }
    pos.needsUpdate = true; this.shards.visible = true; this.shardT = 0;
  }

  updateShards(dt) {
    if (!this.shards.visible) return;
    this.shardT += dt;
    const pos = this.shards.geometry.attributes.position, a = pos.array, v = this.shardVel;
    for (let i = 0; i < a.length; i += 3) {
      if (a[i + 1] <= 0.01 && v[i + 1] === 0) continue;
      v[i + 1] -= GRAVITY * dt;
      a[i] += v[i] * dt; a[i + 1] += v[i + 1] * dt; a[i + 2] += v[i + 2] * dt;
      if (a[i + 1] < 0.01) { a[i + 1] = 0.01; v[i] = 0; v[i + 1] = 0; v[i + 2] = 0; }
    }
    pos.needsUpdate = true;
    this.shards.material.opacity = Math.max(0, 0.9 - Math.max(0, this.shardT - 2) * 0.5);
    if (this.shardT > 4) this.shards.visible = false;
  }

  // ---------------------------------------------------------------- candles
  placeCandle() {
    const g = this.game, p = g.player, grid = g.grid;
    if (this.inv.candles <= 0) { if (this.inv.everCandles) this.say('No candles left.', 1.5); return false; }
    const fx = p.forward.x, fz = p.forward.z, fl = Math.hypot(fx, fz) || 1;
    let spot = null;
    for (const d of [0.9, 0.6, 0.35]) {
      const x = p.position.x + fx / fl * d, z = p.position.z + fz / fl * d, c = grid.worldToCell(x, z);
      if (grid.isWalkable(c.x, c.z) && grid.hasLineOfSight(p.position.x, p.position.z, x, z)) {
        const r = grid.resolveCircle(x, z, 0.08); spot = { x: r.x, z: r.z }; break;
      }
    }
    if (!spot) { this.say('No room for a candle here.', 1.5); return false; }
    let c = this.candles.find(k => !k.used);
    if (!c) { c = this.candles.find(k => !k.lit) || this.candles.reduce((a, k) => (k.placedAt < a.placedAt ? k : a)); }
    this.releaseLight(c);
    c.used = true; c.lit = true; c.life = CANDLE_LIFE; c.x = spot.x; c.z = spot.z; c.placedAt = this.t;
    c.mesh.position.set(spot.x, 0, spot.z); c.mesh.scale.set(1, CANDLE_HEIGHT, 1); c.mesh.visible = true;
    c.flame.visible = true;
    c.stim.x = spot.x; c.stim.z = spot.z; c.stim.on = true;
    this.inv.candles--; this.stats.placed++;
    this.assignT = 0;
    this.sfx('candleLight', { x: spot.x, y: 0.3, z: spot.z });
    g.events.emit('noise', { x: spot.x, z: spot.z, radius: 1.5, source: 'item' });
    g.events.emit('itemUsed', { kind: 'candle' });
    return true;
  }

  putOut(c, snuffed) {
    if (!c.lit) return;
    c.lit = false; c.stim.on = false; c.flame.visible = false;
    this.releaseLight(c);
    if (snuffed) { this.stats.snuffed++; this.sfx('snuff', { x: c.x, y: 0.3, z: c.z }); this.game.events.emit('candleSnuffed', { x: c.x, z: c.z }); }
  }

  releaseLight(c) {
    if (c.light >= 0) { const s = this.candleLights[c.light]; s.candle = null; s.light.intensity = 0; c.light = -1; }
  }

  assignCandleLights() {
    const pp = this.game.player.position;
    // nearest lit candles to the player get the lights
    for (let s = 0; s < this.candleLights.length; s++) {
      const slot = this.candleLights[s];
      if (slot.candle && (!slot.candle.lit || s >= this.activeLights)) this.releaseLight(slot.candle);
    }
    for (let k = 0; k < this.activeLights; k++) {
      let best = null, bd = 22 * 22;
      for (const c of this.candles) {
        if (!c.lit || c.light >= 0) continue;
        const d = (c.x - pp.x) ** 2 + (c.z - pp.z) ** 2; if (d < bd) { bd = d; best = c; }
      }
      if (!best) break;
      let s = this.candleLights.findIndex((sl, i) => !sl.candle && i < this.activeLights);
      if (s < 0) {
        // all busy: steal from the farthest assigned candle if this one is nearer
        let far = -1, fd = bd;
        for (let i = 0; i < this.activeLights; i++) { const cc = this.candleLights[i].candle; const d = (cc.x - pp.x) ** 2 + (cc.z - pp.z) ** 2; if (d > fd) { fd = d; far = i; } }
        if (far < 0) break;
        this.releaseLight(this.candleLights[far].candle); s = far;
      }
      this.candleLights[s].candle = best; best.light = s;
      this.candleLights[s].light.position.set(best.x, 0.35, best.z);
    }
  }

  updateCandles(dt) {
    const g = this.game, en = g.enemy, t = this.t;
    for (const c of this.candles) {
      if (!c.lit) continue;
      c.life -= dt;
      if (c.life <= 0) { c.life = 0; this.putOut(c, false); c.mesh.scale.y = 0.012; continue; }
      if (en?.enabled !== false && en?.position && Math.hypot(en.position.x - c.x, en.position.z - c.z) < SNUFF_DIST) { this.putOut(c, true); continue; }
      const u = c.life / CANDLE_LIFE;
      const hgt = CANDLE_HEIGHT * (0.08 + 0.92 * u);   // melts down
      c.mesh.scale.y = hgt;
      const fl = 0.8 + 0.12 * Math.sin(t * 11 + c.ph) + 0.08 * Math.sin(t * 27 + c.ph * 2) + (Math.random() < 0.04 ? -0.25 : 0);
      const fade = Math.min(1, c.life / 8);
      c.flicker = fl * fade;
      c.flame.position.set(c.x, hgt + 0.035, c.z);
      c.flame.scale.set(0.09 * (0.8 + 0.2 * fl), 0.15 * fl, 1).multiplyScalar(0.5 + 0.5 * fade);
    }
    this.assignT -= dt;
    if (this.assignT <= 0) { this.assignT = 0.25; this.assignCandleLights(); }
    for (const s of this.candleLights) {
      const c = s.candle;
      s.light.intensity = c && c.lit ? CANDLE_INTENSITY * c.flicker : 0;
      if (c && c.lit) s.light.position.y = c.mesh.scale.y + 0.12;
    }
  }

  // ---------------------------------------------------------------- lantern
  toggleLantern() {
    if (!this.inv.lantern) return false;
    this.setLantern(!this.lantern.on);
    return true;
  }

  setLantern(on, quiet = false) {
    const L = this.lantern, p = this.game.player;
    if (L.on === on) return;
    L.on = on;
    if (on && p.flashlightOn) p.toggleFlashlight(); // one light in hand at a time
    if (!quiet) this.sfx('lanternOn');
    if (on && L.charge <= 0.01 && !L.winding) this.say(`The lantern has run down. Hold [${this.keyLabel('wind')}] to wind it.`, 3);
    this.game.events.emit('lantern', { on });
  }

  updateLantern(dt, winding) {
    const g = this.game, L = this.lantern, p = g.player;
    L.winding = winding && this.inv.lantern;
    if (L.winding) {
      if (!L.on) this.setLantern(true);
      const before = L.charge;
      L.charge = Math.min(1, L.charge + dt / WIND_TIME);
      this.stats.wound += L.charge - before;
      L.ratchetT -= dt; L.noiseT -= dt;
      if (L.ratchetT <= 0 && L.charge < 1) { L.ratchetT = RATCHET_EVERY; this.sfx('ratchet', null, { level: 1, pitch: L.charge }); }
      if (L.noiseT <= 0) { L.noiseT = WIND_NOISE_EVERY; g.events.emit('noise', { x: p.position.x, z: p.position.z, radius: WIND_NOISE, source: 'wind' }); }
    } else { L.ratchetT = 0; L.noiseT = 0; }
    if (L.on && !L.winding) L.charge = Math.max(0, L.charge - dt / LANTERN_RUN);
    // brightness: full while charged, fading over the last part, with a mechanical flutter as the spring runs out
    let b = 0;
    if (L.on && L.charge > 0) {
      b = Math.min(1, L.charge / LANTERN_FADE);
      b = b * b * (3 - 2 * b);
      L.flick += ((0.93 + Math.random() * 0.07) - L.flick) * Math.min(1, dt * 20);
      b *= L.flick * (L.charge < 0.08 && Math.random() < 0.08 ? 0.4 : 1);
    }
    L.b = b;
    this.lanternLight.intensity = LANTERN_INTENSITY * b;
    this.lanternMesh.visible = L.on;
    this.lanternGlass.color.setRGB(1, 0.58, 0.22).multiplyScalar(0.1 + 0.75 * b);
    this.lanternBrass.color.setRGB(0.34, 0.24, 0.095).multiplyScalar(0.3 + 0.7 * b);
    if (L.on) {
      // a gentle sway with movement
      const sp = Math.min(1, (p.speed || 0) / 5), tt = this.t;
      this.lanternMesh.position.set(0.24 + Math.sin(tt * 3.1) * 0.01 * sp, -0.42 + Math.abs(Math.sin(tt * 6.2)) * 0.015 * sp - (L.winding ? 0.03 : 0), -0.46);
      this.lanternMesh.rotation.z = Math.sin(tt * 3.1) * 0.08 * sp;
      this.lanternMesh.rotation.y = L.winding ? Math.sin(tt * 18) * 0.15 : 0;
    }
    const s = this.lanternStim;
    s.on = b > 0.05; s.x = p.position.x; s.z = p.position.z; s.range = LANTERN_SENSE_RANGE * (0.5 + 0.5 * b); s.level = LANTERN_SENSE_GAIN * b;
  }

  // ---------------------------------------------------------------- debug / tests
  debugApi() {
    const self = this;
    return {
      give(bottles = 3, candles = 4, lantern = true) {
        self.inv.bottles = Math.min(ITEM_LIMITS.bottles, self.inv.bottles + bottles); self.inv.everBottles ||= bottles > 0;
        self.inv.candles = Math.min(ITEM_LIMITS.candles, self.inv.candles + candles); self.inv.everCandles ||= candles > 0;
        if (lantern) self.inv.lantern = true;
        return self.debugApi().info();
      },
      throwBottle: () => self.throwBottle(),
      placeCandle: () => self.placeCandle(),
      lantern: (on = true) => { if (self.inv.lantern) self.setLantern(on); return self.lantern.on; },
      setCharge: (c) => { self.lantern.charge = c; },
      takeNearest(kind) { const p = self.game.player.position; const it = self.pickups.items.filter(i => i.active && (!kind || i.kind === kind)).sort((a, b) => a.position.distanceToSquared(p) - b.position.distanceToSquared(p))[0]; if (!it) return null; it.interact(); return it.kind; },
      pickups: () => self.pickups.items.map(i => ({ kind: i.kind, active: i.active, x: +i.position.x.toFixed(2), z: +i.position.z.toFixed(2), cell: self.game.grid.worldToCell(i.position.x, i.position.z) })),
      info: () => ({
        inv: { ...self.inv }, lantern: { on: self.lantern.on, charge: +self.lantern.charge.toFixed(3), b: +self.lantern.b.toFixed(3), winding: self.lantern.winding },
        flying: self.bottles.filter(b => b.active).length, lastShatter: self.lastShatter || null,
        candles: self.candles.filter(c => c.lit).map(c => ({ x: +c.x.toFixed(2), z: +c.z.toFixed(2), life: +c.life.toFixed(1), light: c.light })),
        candleLights: self.candleLights.length, activeLights: self.activeLights, stats: { ...self.stats },
      }),
    };
  }
}
