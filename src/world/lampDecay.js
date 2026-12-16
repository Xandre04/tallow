// Lamps that die for good as the night goes on. On a schedule tied to play time and fuses collected, one ceiling
// lamp at a time starts to stutter for a few seconds and then pops (lights.js `blow(l)`: over-volt flash, then dead),
// so the level gets darker over a run. Guarantees:
//   - the 3 lamps nearest the freight lift never die;
//   - every main route (the 'concrete' cross corridors in FLOOR_ZONES) keeps at least half of its lamps;
//   - at most MAX_FRACTION of the killable lamps die in a run, and never during a chase.
// Emits 'lampDecay' {x, y, z, index} when a lamp pops.
import { FLOOR_ZONES } from '../core/map.js';
import { getSaves } from '../core/saves.js';

const EVERY = 70;          // one lamp per 70 s of play...
const PER_FUSE = 1.2;      // ...plus 1.2 per fuse collected
const COOLDOWN = 18;       // min seconds between two deaths
const GRACE = 60;          // nothing dies in the first minute
const MAX_FRACTION = 0.5;
const EXIT_KEEP = 3;

export class LampDecay {
  constructor(game) {
    this.game = game;
    this.decayed = 0;
    this.dying = null;     // {l, t}
    this.cooldown = 0;
    this.checkT = 0;
    getSaves(game).register('lamps', { save: () => this.saveState(), restore: (d) => this.restoreState(d) });
  }

  // ---- wax-press save (src/core/saves.js): every lamp's pattern (dead or alive) and the decay pacing ----
  saveState() {
    const ls = this.game.world?.lampSys; if (!ls) return undefined;
    // a lamp mid over-volt flash is as good as dead
    return { lamps: ls.lamps.map(l => [l.flash > 0 ? 'dead' : l.pattern, l.doomed ? 1 : 0]), decayed: this.decayed, dying: this.dying?.i ?? -1 };
  }

  /** Lamps that died after the save light up again (and lamps dead at save time stay dead). */
  restoreState(d) {
    const ls = this.game.world?.lampSys; if (!ls) return;
    ls.lamps.forEach((l, i) => {
      const s = d.lamps[i]; if (!s) return;
      l.pattern = s[0]; l.doomed = !!s[1]; l.flash = 0; l.burst = 0; l.hv = 1; l.timer = Math.random() * 5;
    });
    ls.blackout = 0; ls.relight = 0; ls.assignTimer = 0;
    this.decayed = d.decayed;
    this.dying = d.dying >= 0 ? { i: d.dying, t: 2.5 } : null;
    this.cooldown = COOLDOWN; this.checkT = 2;
  }

  init() {
    const g = this.game, ls = g.world?.lampSys; if (!ls) return;
    const grid = g.grid, lamps = ls.lamps;
    const E = grid.findAll('E')[0];
    // protected: nearest lamps to the exit
    this.protect = new Set();
    if (E) {
      const byExit = lamps.map((l, i) => i).sort((a, b) => d2c(lamps[a].cell, E) - d2c(lamps[b].cell, E));
      for (const i of byExit.slice(0, EXIT_KEEP)) this.protect.add(i);
    }
    // routes: lamps inside each concrete corridor zone
    this.routes = FLOOR_ZONES.filter(z => z.type === 'concrete').map(z => {
      const [x0, z0, x1, z1] = z.rect;
      const idx = lamps.map((l, i) => i).filter(i => { const c = lamps[i].cell; return c && c.x >= x0 && c.x <= x1 && c.z >= z0 && c.z <= z1; });
      return { idx, keep: Math.ceil(idx.length / 2) };
    });
    this.killable = lamps.filter((l, i) => l.pattern !== 'dead' && !this.protect.has(i)).length;
    this.maxKill = Math.floor(this.killable * MAX_FRACTION);
    g.events.on('stateChanged', ({ state }) => { if (state === 'menu') { this.decayed = 0; this.dying = null; } });
  }

  get target() {
    const g = this.game, t = g.time.elapsed - (g.progress.startTime || 0);
    if (t < GRACE) return 0;
    return Math.min(this.maxKill, Math.floor((t - GRACE) / EVERY + 1 + g.progress.fuses * PER_FUSE));
  }

  /** May lamp i die now without breaking the guarantees? */
  canKill(i) {
    const ls = this.game.world.lampSys, l = ls.lamps[i];
    if (gone(l) || l.flash > 0 || this.protect.has(i)) return false;
    for (const r of this.routes) {
      if (!r.idx.includes(i)) continue;
      let alive = 0; for (const j of r.idx) if (!gone(ls.lamps[j]) && j !== i) alive++;
      if (alive < r.keep) return false;
    }
    return true;
  }

  /** Pick a lamp the player is likely to notice (in sight, 6-28 m), else any allowed lamp. */
  pick() {
    const g = this.game, ls = g.world.lampSys, P = g.player.position, grid = g.grid;
    let best = -1, bestScore = -1e9;
    for (let i = 0; i < ls.lamps.length; i++) {
      if (!this.canKill(i)) continue;
      const l = ls.lamps[i], d = Math.hypot(l.x - P.x, l.z - P.z);
      let s = Math.random() * 4;
      if (d > 6 && d < 28) s += grid.hasLineOfSight(P.x, P.z, l.x, l.z) ? 10 : 3;
      if (d < 4) s -= 6; // the scare director already owns "the lamp above you bursts"
      if (s > bestScore) { bestScore = s; best = i; }
    }
    return best;
  }

  start(i, dur) {
    const l = this.game.world.lampSys.lamps[i];
    l.pattern = 'stutter'; l.timer = 0; l.burst = 0; l.doomed = true;
    this.dying = { i, t: dur };
  }

  pop(i) {
    const g = this.game, ls = g.world.lampSys, l = ls.lamps[i];
    ls.blow(l); l.doomed = true;
    this.decayed++;
    this.cooldown = COOLDOWN;
    const P = g.player.position, d = Math.hypot(l.x - P.x, l.z - P.z);
    if (d < 32) g.audio?.playSfx?.('lampBurst', { x: l.x, y: l.y, z: l.z });
    if (d < 20) g.world.scares?.emitSparks?.(l.x, l.y, l.z);
    g.events.emit('lampDecay', { x: l.x, y: l.y, z: l.z, index: i });
  }

  update(dt) {
    const g = this.game, ls = g.world?.lampSys; if (!ls || !this.routes) return;
    if (this.dying) {
      this.dying.t -= dt;
      if (this.dying.t <= 0) { const i = this.dying.i; this.dying = null; this.pop(i); }
      return;
    }
    this.cooldown -= dt;
    this.checkT -= dt;
    if (this.checkT > 0 || this.cooldown > 0) return;
    this.checkT = 2;
    if (g.enemy?.state === 'chase' || this.decayed >= this.target) return;
    const i = this.pick();
    if (i >= 0) this.start(i, 2.5 + Math.random() * 3);
  }

  /** Debug: kill n lamps right now (short stutter each, still respecting the guarantees). Returns count started. */
  force(n = 1) {
    let k = 0;
    for (; k < n; k++) {
      if (this.dying) this.pop(this.dying.i), this.dying = null;
      const i = this.pick(); if (i < 0) break;
      this.pop(i);
    }
    return k;
  }

  info() {
    const ls = this.game.world?.lampSys; if (!ls) return null;
    const alive = ls.lamps.filter(l => !gone(l)).length;
    return {
      alive, total: ls.lamps.length, decayed: this.decayed, target: this.target, maxKill: this.maxKill, dying: this.dying?.i ?? -1,
      exitAlive: [...this.protect].filter(i => !gone(ls.lamps[i])).length,
      routes: this.routes.map(r => ({ alive: r.idx.filter(i => !gone(ls.lamps[i])).length, keep: r.keep, total: r.idx.length })),
    };
  }
}

const gone = (l) => l.pattern === 'dead' || l.doomed;
const d2c = (a, b) => (a.x - b.x) ** 2 + (a.z - b.z) ** 2;
