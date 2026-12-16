// Scare director: the extra jump scares on top of the world's two scripted ones (glimpse after fuse 1, slam after fuse 3)
// and the death scare. Rules that keep them working:
//  - each scare fires at most once (the lamp burst at most twice), never the same kind twice in a row;
//  - at least MIN_GAP seconds of play between any two scares (the fuses-complete surge only waits a short GAP_SCRIPTED);
//  - none fire while the monster is chasing you: the real threat is scarier than a fake one.
// Kinds: 'knock' (event: hiding in a locker), 'lampBurst' (random, walking under a lit lamp), 'apparition' (scripted:
// armed after fuse 2, fires when the beam looks down a long corridor), 'surge' (event: all fuses found).
import * as THREE from 'three';
import { TallowModel, loadTallowAssets } from '../enemy/model.js';
import { getSaves } from '../core/saves.js';

const MIN_GAP = 70, GAP_SCRIPTED = 8;
const _v = new THREE.Vector3();

export class ScareDirector {
  constructor(game, world) {
    this.game = game; this.world = world;
    this.lastT = -999; this.lastKind = null;
    this.done = { knock: false, apparition: false, surge: false };
    this.bursts = 0;
    this.hideTimer = -1; this.knockArmed = false;
    this.apparitionArmed = false; this.appT = 0;
    this.checkT = 0;
    this.sparks = null;
    getSaves(game).register('scares', { save: () => this.saveState(), restore: (d) => this.restoreState(d) });
  }

  // ---- wax-press save (src/core/saves.js): which scares are spent / armed, including the world's two scripted ones.
  // The spacing clock (lastT) is not rolled back: the death scare just reset it, so nothing fires right after a restore.
  saveState() {
    return { done: { ...this.done }, bursts: this.bursts, armed: this.apparitionArmed, lastKind: this.lastKind, world: { ...this.world.scaresDone } };
  }

  restoreState(d) {
    Object.assign(this.done, d.done); this.bursts = d.bursts; this.apparitionArmed = d.armed; this.lastKind = d.lastKind;
    Object.assign(this.world.scaresDone, d.world);
    // pending one-shots die with the timeline they belonged to
    this.hideTimer = -1; this.surgeTimer = 0; this.appT = 0;
    if (this.app) this.app.root.visible = false;
    if (this.world.timers) this.world.timers.length = 0; // the world's queued glimpse / slam
  }

  get now() { return this.game.time.elapsed; }

  async init() {
    const { events, scene } = this.game;
    await loadTallowAssets();
    // Any scare (including the world's own and death) counts for spacing.
    events.on('scare', ({ kind }) => { this.lastT = this.now; this.lastKind = kind; });
    events.on('hide', ({ hidden, locker }) => {
      if (hidden && !this.done.knock && Math.random() < 0.6) { this.hideTimer = 3.5 + Math.random() * 2; this.hideLocker = locker; }
      else this.hideTimer = -1;
    });
    events.on('pickup', ({ kind }) => { if (kind === 'fuse' && this.game.progress.fuses >= 2) this.apparitionArmed = true; });
    events.on('fusesComplete', () => { this.surgeTimer = 2.0; });

    // Apparition: a second, static Tallow Man, invisible until its moment.
    const m = new TallowModel();
    m.update(0.016, { speed: 0, alert: 1, armsUp: 0.6 });
    m.root.visible = false;
    m.root.traverse(o => { o.frustumCulled = false; });
    this.app = m; scene.add(m.root);
    m.setPixelScale?.(this.game.renderer.domElement.height || 540, this.game.camera.fov);

    // Sparks for the lamp burst: one small Points cloud reused.
    const N = 40, geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(N * 3), 3));
    this.sparkVel = new Float32Array(N * 3);
    this.sparks = new THREE.Points(geo, new THREE.PointsMaterial({ color: 0xffd27a, size: 0.05, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.sparks.frustumCulled = false; this.sparkT = 0;
    scene.add(this.sparks);
  }

  canFire(kind, gap = MIN_GAP) {
    const g = this.game;
    if (g.state !== 'playing') return false;
    if (this.lastKind === kind) return false;
    if (this.now - this.lastT < gap) return false;
    if (g.enemy?.state === 'chase') return false;
    return true;
  }

  update(dt) {
    const g = this.game, P = g.player;
    // --- knock: hidden for a few seconds, the monster nowhere near ---
    if (this.hideTimer > 0) {
      this.hideTimer -= dt;
      if (!P.isHidden) this.hideTimer = -1;
      else if (this.hideTimer <= 0) {
        if (!this.done.knock && (g.enemy?.distanceToPlayer ?? 99) > 18 && this.canFire('knock')) {
          this.done.knock = true;
          const l = P.hiddenIn;
          _v.copy(l.position).addScaledVector(l.facing, 0.5);
          g.events.emit('scare', { kind: 'knock', x: _v.x, y: 1.4, z: _v.z });
          P.shake = 0.5;
          // the door shudders in its frame
          if (l.open) { let k = 0; const iv = setInterval(() => { l.open(k % 2 ? 0 : 0.04); if (++k > 8) { clearInterval(iv); l.open(0); } }, 60); }
        }
        this.hideTimer = -1;
      }
    }
    // --- surge: all fuses in. Lights die, switchgear bangs, and it answers from somewhere near the lift ---
    if (this.surgeTimer > 0) {
      this.surgeTimer -= dt;
      if (this.surgeTimer <= 0) {
        if (this.canFire('surge', GAP_SCRIPTED) || this.lastKind === 'surge') {
          this.done.surge = true;
          const ex = this.world.exitInteractable?.position;
          this.world.setBlackout(3.2);
          g.events.emit('scare', { kind: 'surge', x: ex?.x, z: ex?.z });
          g.events.emit('message', { text: 'Something heard the power come on.', duration: 4 });
          // It heads for the lift: the last stretch is a race.
          if (ex) setTimeout(() => g.events.emit('noise', { x: ex.x, z: ex.z - 3, radius: 200, source: 'world' }), 2600);
        } else this.surgeTimer = 1; // wait a moment and retry
      }
    }
    // --- periodic checks for the random / armed ones ---
    this.checkT -= dt;
    if (this.checkT <= 0) {
      this.checkT = 0.5;
      this.tryLampBurst();
      if (this.apparitionArmed && !this.done.apparition) this.tryApparition();
    }
    this.updateApparition(dt);
    this.updateSparks(dt);
  }

  tryLampBurst() {
    const g = this.game, P = g.player, ls = this.world.lampSys;
    if (!ls || this.bursts >= 2 || g.time.elapsed < 150 || P.isHidden) return;
    if (!this.canFire('lampBurst', this.bursts ? 180 : MIN_GAP)) return;
    if (Math.random() > 0.06) return; // ~ once per 8 s spent under a lit lamp
    for (const l of ls.lamps) {
      if (l.pattern === 'dead' || l.f < 0.5) continue;
      const dx = l.x - P.position.x, dz = l.z - P.position.z;
      if (dx * dx + dz * dz > 3.5 * 3.5) continue;
      ls.blow(l); this.bursts++;
      g.events.emit('scare', { kind: 'lampBurst', x: l.x, y: l.y, z: l.z });
      g.events.emit('noise', { x: l.x, z: l.z, radius: 14, source: 'world' });
      this.emitSparks(l.x, l.y, l.z);
      return;
    }
  }

  tryApparition() {
    const g = this.game, P = g.player, grid = g.grid;
    if (!P.flashlightOn || P.isHidden || !this.canFire('apparition')) return;
    if (Math.abs(P.pitch) > 0.35) return;
    // Look for a spot 9-14 m straight down the beam, on open floor, in plain sight, far from the real monster.
    const fx = P.forward.x, fz = P.forward.z, fl = Math.hypot(fx, fz); if (fl < 0.5) return;
    for (let d = 14; d >= 9; d -= 1) {
      const x = P.position.x + fx / fl * d, z = P.position.z + fz / fl * d;
      const c = grid.worldToCell(x, z);
      if (!grid.isWalkable(c.x, c.z)) continue;
      if (!grid.hasLineOfSight(P.position.x, P.position.z, x, z)) continue;
      const e = g.enemy?.position; if (e && Math.hypot(e.x - x, e.z - z) < 15) return;
      const w = grid.cellToWorld(c.x, c.z);
      if (!grid.hasClearPath(P.position.x, P.position.z, w.x, w.z, 0.3)) continue;
      this.done.apparition = true;
      const root = this.app.root;
      root.position.set(w.x, 0, w.z);
      root.rotation.y = Math.atan2(P.position.x - w.x, P.position.z - w.z);
      root.visible = true; this.appT = 0.55;
      g.events.emit('scare', { kind: 'apparition', x: w.x, y: 1.8, z: w.z });
      return;
    }
  }

  updateApparition(dt) {
    if (this.appT <= 0) return;
    this.appT -= dt;
    this.app.update(dt, { speed: 0, alert: 1, armsUp: 1, reach: true });
    if (this.appT <= 0) {
      this.app.root.visible = false;
      this.world.setBlackout(0.25); // the lights stutter as it goes
    }
  }

  emitSparks(x, y, z) {
    const p = this.sparks.geometry.attributes.position.array, v = this.sparkVel;
    for (let i = 0; i < p.length; i += 3) {
      p[i] = x; p[i + 1] = y - 0.1; p[i + 2] = z;
      v[i] = (Math.random() - 0.5) * 3; v[i + 1] = Math.random() * 1.5; v[i + 2] = (Math.random() - 0.5) * 3;
    }
    this.sparks.geometry.attributes.position.needsUpdate = true;
    this.sparkT = 1.2; this.sparks.material.opacity = 1;
  }

  updateSparks(dt) {
    if (this.sparkT <= 0) return;
    this.sparkT -= dt;
    const p = this.sparks.geometry.attributes.position.array, v = this.sparkVel;
    for (let i = 0; i < p.length; i += 3) {
      v[i + 1] -= 9.8 * dt;
      p[i] += v[i] * dt; p[i + 1] += v[i + 1] * dt; p[i + 2] += v[i + 2] * dt;
      if (p[i + 1] < 0.02) { p[i + 1] = 0.02; v[i + 1] *= -0.3; v[i] *= 0.6; v[i + 2] *= 0.6; }
    }
    this.sparks.geometry.attributes.position.needsUpdate = true;
    this.sparks.material.opacity = Math.max(0, this.sparkT / 1.2);
  }

  /** Debug: fire one now, ignoring rules (used by tests). */
  debugFire(kind) {
    this.lastT = -999; this.lastKind = null;
    if (kind === 'lampBurst') { this.bursts = 0; const t = this.game.time.elapsed; this.game.time.elapsed = Math.max(t, 151); const r = Math.random; Math.random = () => 0; try { this.tryLampBurst(); } finally { Math.random = r; this.game.time.elapsed = t; } }
    else if (kind === 'apparition') { this.done.apparition = false; this.tryApparition(); }
    else if (kind === 'surge') { this.surgeTimer = 0.01; }
    else if (kind === 'knock') { this.done.knock = false; this.hideTimer = 0.01; }
  }
}
