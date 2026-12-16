// Pacing director for the Tallow Man. Pure logic (no three.js), unit-tested in node by tools/test-pacing.mjs.
//
// The level is big (45x43 cells of 3 m) and doors slow the monster down, so a purely random patrol can leave the
// player alone for many minutes. The director keeps a "tension" clock and nudges only the monster's PATROL choices:
//   grace   spawn grace / save restore grace: does nothing (brain.js keeps it far away)
//   drift   normal: the brain's own patrol choice (unchanged original behaviour)
//   hunt    no contact for a while: patrol goals are picked in the player's REGION (a random waypoint / cell within a
//           radius of the player that shrinks over time, never closer than a minimum), it prowls a little faster
//           while far away, and now and then it "hears something" a few rooms from the player (an investigate
//           point 9-18 m from them, out of their line of sight).
//   relief  after a chase or a close call: patrol goals are picked far from the player for 60-120 s.
// It never moves the monster, never feeds it the player's position as a detection (senses stay the brain's own),
// never aims a goal at a hidden player, and does nothing while the monster chases, transforms or is disabled.
// Emits 'director' {mode, prev} when the mode changes and 'directorLure' {x, z} when it plants a sound.

/** Per difficulty: seconds without contact before it hunts, relief length, radius shrink (m/s of hunt),
 *  seconds between "heard something" lures, patrol speed multiplier while hunting far from the player. */
export const PACE = {
  easy:      { hunt: 95, relief: 120, shrink: 0.18, lure: [55, 80], prowl: 1.12 },
  normal:    { hunt: 65, relief: 90,  shrink: 0.25, lure: [35, 55], prowl: 1.25 },
  hard:      { hunt: 45, relief: 75,  shrink: 0.32, lure: [28, 45], prowl: 1.3 },
  nightmare: { hunt: 30, relief: 60,  shrink: 0.4,  lure: [22, 36], prowl: 1.35 },
};
const R_MAX = 40, R_MIN = 12;           // hunt region radius around the player (m)
const MIN_GOAL = 7, MIN_GOAL_HIDDEN = 13; // a hunt goal is never closer to the player than this
const RELIEF_FAR = 35;                  // relief goals at least this far from the player (when there are any)
const CONTACT_LOS = 12, CONTACT_NEAR = 6; // "contact": it is this close (with sight / at all) or aware of the player
const CLOSE_CALL = 8;                   // close with line of sight, no chase: a shorter relief
const RETARGET = 10;                    // s: hunt goal re-checked against where the player went
const PROWL_DIST = 22;                  // prowls faster only while farther than this
const LURE_MIN = 9, LURE_MAX = 18, LURE_FAR = 22;

const hyp = (ax, az, bx, bz) => Math.hypot(ax - bx, az - bz);

export class Director {
  /** @param {object} game needs grid, player, events?, difficulty?, progress?  @param {import('./brain.js').Brain} brain */
  constructor(game, brain, opts = {}) {
    this.game = game; this.brain = brain; this.grid = game.grid;
    this.rng = opts.rng || brain.rng || Math.random;
    this.enabled = true;
    this.mode = 'grace';
    this.lastContactT = 0;      // brain clock; the quiet spell counts from spawn
    this.reliefEnd = -1e9; this.reliefLen = 0;
    this.lureT = 0; this.lures = 0;
    this.retargetT = 0;
    this.prevState = brain.state;
    this.phase = 1;
    this.goalMine = null;       // the patrol goal the director chose (so it can be dropped again)
    this.stats = { hunts: 0, reliefs: 0, lures: 0, contacts: 0 };
    brain.director = this;
    const ev = game.events;
    if (ev) {
      this.offs = [
        ev.on('saveRestored', () => this.onRestore()),
        ev.on('enemyPhase', (e) => { this.phase = e?.phase || 2; }),
      ];
    }
  }

  get t() { return this.brain.t; }
  get pace() { return PACE[this.game.difficulty?.id] || PACE.normal; }

  /** Seconds without contact before hunting: shorter with fuses taken and in the second form. */
  get huntAfter() {
    const f = this.game.progress?.fuses || 0;
    return this.pace.hunt * Math.max(0.7, 1 - 0.06 * f) * (this.phase >= 2 ? 0.85 : 1);
  }

  get quiet() { return this.t - Math.max(this.lastContactT, this.reliefEnd); }

  /** Current hunt radius around the player. */
  get radius() {
    const over = Math.max(0, this.quiet - this.huntAfter);
    return Math.max(R_MIN, R_MAX - over * this.pace.shrink);
  }

  startRelief(scale = 1) {
    const len = this.pace.relief * scale * (this.phase >= 2 ? 0.85 : 1);
    const end = this.t + len;
    if (end <= this.reliefEnd) return;
    this.reliefEnd = end; this.reliefLen = len; this.stats.reliefs++;
    // walk away from a goal it had chosen near the player
    const b = this.brain, p = this.game.player;
    if (b.state === 'patrol' && b.goal && p && hyp(b.goal.x, b.goal.z, p.position.x, p.position.z) < 20) { b.goal = null; b.path = null; }
  }

  onRestore() {
    // Back at the wax press after a death: brain.grace (level.js) keeps it away first, then a short relief.
    this.lastContactT = this.t; this.reliefEnd = -1e9; this.goalMine = null;
    this.startRelief(0.4);
    this.lureT = this.pace.lure[0];
  }

  setMode(m) {
    if (m === this.mode) return;
    const prev = this.mode; this.mode = m;
    if (m === 'hunt') { this.stats.hunts++; this.lureT = Math.max(this.lureT, 15 + this.rng() * 10); this.retargetT = 0; }
    this.game.events?.emit('director', { mode: m, prev });
  }

  /** Called by enemy.js every frame the brain is about to update (not while transforming / disabled / dying). */
  update(dt) {
    const b = this.brain, p = this.game.player;
    if (!this.enabled || !p || b.killed) return;
    if (b.grace > 0) { this.setMode('grace'); this.prevState = b.state; return; }
    const t = this.t, hidden = !!p.isHidden;
    // ---- contact bookkeeping (uses last frame's distance / sight, computed by the brain)
    const aware = b.state === 'chase' || (b.stimPlayer && t - b.lastDetectT < 1);
    const near = (b.dist < CONTACT_LOS && b.los && !hidden) || b.dist < CONTACT_NEAR;
    if (aware || near) { if (t - this.lastContactT > 5) this.stats.contacts++; this.lastContactT = t; }
    if (this.prevState === 'chase' && b.state !== 'chase') this.startRelief(1);
    else if (b.state !== 'chase' && !hidden && b.los && b.dist < CLOSE_CALL && t >= this.reliefEnd) this.startRelief(0.6);
    this.prevState = b.state;
    // ---- mode
    this.setMode(t < this.reliefEnd ? 'relief' : this.quiet > this.huntAfter ? 'hunt' : 'drift');
    if (this.mode !== 'hunt') return;
    const px = p.position.x, pz = p.position.z;
    // never keep a goal of ours next to a hidden player
    if (hidden && b.state === 'patrol' && b.goal && b.goal === this.goalMine && hyp(b.goal.x, b.goal.z, px, pz) < MIN_GOAL_HIDDEN) { b.goal = null; b.path = null; }
    if (b.state !== 'patrol') return;
    // prowl: a bit faster while far away (brain.mods are rewritten from difficulty x phase every frame)
    if (b.dist > PROWL_DIST) b.mods.speed *= this.pace.prowl;
    // the player moved on: re-aim at their current region
    this.retargetT -= dt;
    if (this.retargetT <= 0) {
      this.retargetT = RETARGET;
      if (b.goal && hyp(b.goal.x, b.goal.z, px, pz) > this.radius + 10) { b.goal = null; b.path = null; }
    }
    // "heard something" a few rooms away from the player
    this.lureT -= dt;
    if (this.lureT <= 0) {
      if (!hidden && b.dist > LURE_FAR && b.pause <= 0) this.lure();
      else this.lureT = 3;
    }
  }

  /** Plant a vague sound 9-18 m from the player, out of their sight, and send the monster to investigate it. */
  lure() {
    const b = this.brain, p = this.game.player, g = this.grid;
    const [a, c] = this.pace.lure; this.lureT = a + this.rng() * (c - a);
    if (!p || p.isHidden || b.state !== 'patrol' || b.grace > 0) return null;
    const px = p.position.x, pz = p.position.z;
    let pt = null;
    for (let i = 0; i < 40 && !pt; i++) {
      const ang = this.rng() * Math.PI * 2, d = LURE_MIN + this.rng() * (LURE_MAX - LURE_MIN);
      const cell = g.worldToCell(px + Math.cos(ang) * d, pz + Math.sin(ang) * d);
      if (!g.isWalkable(cell.x, cell.z)) continue;
      const w = g.cellToWorld(cell.x, cell.z);
      if (hyp(w.x, w.z, px, pz) < LURE_MIN || (i < 30 && g.hasLineOfSight(w.x, w.z, px, pz))) continue;
      pt = w;
    }
    if (!pt) return null;
    b.stim.x = pt.x; b.stim.z = pt.z; b.stimT = b.t; b.stimPlayer = false;
    b.awareness = Math.max(b.awareness, 0.4);
    b.setState('investigate');
    this.lures++; this.stats.lures++;
    this.game.events?.emit('directorLure', { x: pt.x, z: pt.z });
    return pt;
  }

  /** brain.pickPatrolGoal() asks first. Returns true when it set brain.goal. */
  pickPatrolGoal() {
    const b = this.brain, p = this.game.player;
    if (!this.enabled || !p || b.grace > 0 || (this.mode !== 'hunt' && this.mode !== 'relief')) return false;
    const px = p.position.x, pz = p.position.z, ex = b.pos.x, ez = b.pos.z;
    const free = b.waypoints.filter(w => hyp(w.x, w.z, ex, ez) > 4 && !b.recent.includes(w));
    let pick = null;
    if (this.mode === 'relief') {
      const far = free.filter(w => hyp(w.x, w.z, px, pz) > RELIEF_FAR);
      const pool = far.length ? far : free.slice().sort((u, v) => hyp(v.x, v.z, px, pz) - hyp(u.x, u.z, px, pz)).slice(0, 3);
      pick = pool[Math.floor(this.rng() * pool.length)];
    } else {
      const R = this.radius, minD = p.isHidden ? MIN_GOAL_HIDDEN : MIN_GOAL;
      const pool = free.filter(w => { const d = hyp(w.x, w.z, px, pz); return d <= R && d >= minD; });
      // waypoints are sparse: mix in a random floor cell of the region now and then
      if (pool.length && this.rng() < 0.65) pick = pool[Math.floor(this.rng() * pool.length)];
      else pick = this.regionCell(px, pz, minD, R) || pool[0] || null;
    }
    if (!pick) return false;
    b.goal = pick; this.goalMine = pick;
    if (b.waypoints.includes(pick)) { b.recent.push(pick); if (b.recent.length > 2) b.recent.shift(); }
    return true;
  }

  regionCell(px, pz, minD, R) {
    const g = this.grid, b = this.brain;
    for (let i = 0; i < 30; i++) {
      const a = this.rng() * Math.PI * 2, d = minD + this.rng() * (R - minD);
      const c = g.worldToCell(px + Math.cos(a) * d, pz + Math.sin(a) * d);
      if (!g.isWalkable(c.x, c.z)) continue;
      const w = g.cellToWorld(c.x, c.z);
      if (hyp(w.x, w.z, px, pz) >= minD && hyp(w.x, w.z, b.pos.x, b.pos.z) > 4) return { x: w.x, z: w.z };
    }
    return null;
  }

  info() {
    const r = (v) => +v.toFixed(1);
    return {
      enabled: this.enabled, mode: this.mode, quiet: r(this.quiet), huntAfter: r(this.huntAfter), radius: r(this.radius),
      reliefLeft: r(Math.max(0, this.reliefEnd - this.t)), lureIn: r(Math.max(0, this.lureT)), lures: this.lures,
      difficulty: this.game.difficulty?.id || 'normal', phase: this.phase, stats: { ...this.stats },
    };
  }

  /** Debug: {off|on|hunt|relief|lure|drift}: true. Returns info(). */
  debug(o = {}) {
    if (o.off) this.enabled = false;
    if (o.on) this.enabled = true;
    if (o.hunt) { this.reliefEnd = -1e9; this.lastContactT = this.t - this.huntAfter - 1; this.setMode('hunt'); }
    if (o.drift) { this.reliefEnd = -1e9; this.lastContactT = this.t; this.setMode('drift'); }
    if (o.relief) { this.reliefEnd = -1e9; this.startRelief(1); this.setMode('relief'); }
    if (o.lure) { this.lureT = 0; const pt = this.lure(); return { ...this.info(), lurePoint: pt }; }
    return this.info();
  }
}
