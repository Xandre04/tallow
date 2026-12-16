// The Tallow Man's brain: senses, awareness and the patrol / investigate / chase / search state machine,
// plus grid navigation. Pure logic (no three.js) so it can be unit-tested in node.
// It operates on `pos` (any {x, z} object, in the game the enemy's THREE.Vector3) and on the game context
// fields: grid, player, events, lose(), state.
import { canReach, sniffChance, sniffTime, sawEntry, hearsBreathing, gaspGivesAway, exposeHidden } from './hiddenSense.js';

export const SPEEDS = { patrol: 1.6, investigate: 2.4, chase: 4.1, search: 2.0 };
export const RADIUS = 0.4;               // own collision radius
const GRACE = 40;                        // seconds of spawn grace (patrol only, far away, senses off)
const T_INVESTIGATE = 0.35, T_CHASE = 0.8;
const KILL_DIST = 1.3, PROXIMITY = 2.2;
const LIGHT_NEAR = 9, LIGHT_FAR = 24, LIGHT_FACE = 13, BEAM_COS = Math.cos(30 * Math.PI / 180);
const HEAR_SCALE = 18;                   // player.noise 1 (sprint) carries 18 m, walk (0.4) ~7 m, crouch (0.1) ~2 m
const CHASE_TRACK = 10;                  // in chase with LOS it keeps track of the player up to this range (vibration, heat)
const SEARCH_TIME = 12, SEARCH_RADIUS = 10;
const COOLDOWN = 14;                     // after a chase: reduced awareness gain for this long
const REPLAN = 0.33;                     // min seconds between A* calls (~3/s)
const STUCK_TIME = 2;
const CHASE_CAP = 4.6;                   // difficulty/phase never push the chase past this (player sprint is 5.0): always escapable

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export class Brain {
  /**
   * @param {object} game  needs grid, player, events (optional), lose(cause), state
   * @param {{x:number,z:number}} pos  position object mutated in place
   * @param {{rng?:()=>number}} opts
   */
  constructor(game, pos, opts = {}) {
    this.game = game; this.grid = game.grid; this.pos = pos;
    this.rng = opts.rng || Math.random;
    this.state = 'patrol';
    this.awareness = 0;
    this.yaw = 0;                 // facing; forward = (sin yaw, cos yaw)
    this.speed = 0;               // actual ground speed this frame (for animation)
    this.t = 0;                   // own clock (seconds of update)
    this.stateTime = 0;
    this.grace = GRACE;
    this.cooldown = 0;
    this.dist = 99; this.los = false;
    // stimulus / memory
    this.stim = { x: pos.x, z: pos.z }; this.stimT = -99; this.stimPlayer = false;
    this.lastKnown = { x: pos.x, z: pos.z }; this.lastDetectT = -99;
    this.lastChaseLosT = -99;
    this.beamTime = 0;
    this.detected = false;
    // navigation
    this.goal = null; this.path = null; this.pathIdx = 0; this.pathGoal = { x: 0, z: 0 };
    this.replanCd = 0; this.directCd = 0; this.direct = false; this.forceRoute = 0;
    this.progAnchor = { x: pos.x, z: pos.z }; this.progT = 0; this.stuckCount = 0;
    // patrol
    this.waypoints = this.grid.findAll('w').map(c => this.grid.cellToWorld(c.x, c.z));
    this.recent = [];
    this.pause = 0;
    this.lastEncounterT = 0;      // last time it was within ~14 m of the player
    this.lastChaseEndT = -999;
    // investigate / search
    this.lookTime = 0;            // > 0: standing and sniffing
    this.searchPoint = null; this.lockerSniffed = false;
    // hiding
    this.lockerKill = null; this.lockerKillT = 0;
    this.killed = false; this.killCd = 0;
    this.hold = 0;                // > 0: stand still this long (src/world/doors.js: opening or bashing a door)
    // animation hints
    this.anim = { sniff: false, armsUp: 0, alert: 0, lockerReach: false };
    // multipliers set by the enemy each frame (difficulty x monster phase); all 1 = original tuning
    this.mods = { hearing: 1, speed: 1, search: 1, light: 1 };
  }

  get playTime() { return this.t; }

  attach(events, isEnabled = () => true) {
    this.offs = [
      events.on('noise', (e) => { if (isEnabled()) this.onNoise(e); }),
      events.on('hide', (e) => { if (isEnabled()) this.onHide(e); }),
    ];
  }

  emit(name, payload) { this.game.events?.emit(name, payload); }

  setState(s) {
    if (s === this.state) return;
    const prev = this.state;
    this.state = s; this.stateTime = 0;
    this.path = null; this.lookTime = 0; this.pause = 0; this.stuckCount = 0;
    this.anim.lockerReach = false;
    if (s === 'chase') {
      this.awareness = 1;
      this.emit('enemySpotted', {});
    } else if (s === 'search') {
      this.searchT = SEARCH_TIME * this.mods.search; this.searchPoint = null; this.lockerSniffed = false;
      this.awareness = Math.min(this.awareness, 0.5);
      if (prev === 'chase') { this.cooldown = COOLDOWN; this.lastChaseEndT = this.t; }
    } else if (s === 'investigate') {
      this.investT = 0;
    } else if (s === 'patrol') {
      this.goal = null;
      if (prev === 'chase') { this.cooldown = COOLDOWN; this.lastChaseEndT = this.t; }
    }
    if (s !== 'chase') this.lockerKill = null;
    this.emit('enemyState', { state: s, prev });
  }

  // ---------------------------------------------------------------- senses
  onNoise({ x, z, radius = 0, source = 'world' }) {
    if (this.grace > 0 || this.killed) return;
    const dx = x - this.pos.x, dz = z - this.pos.z, d = Math.hypot(dx, dz);
    const los = this.grid.hasLineOfSight(this.pos.x, this.pos.z, x, z);
    const r = radius * (los ? 1 : 0.5) * (los ? 1 : this.grid.doorMuffle?.(x, z, this.pos.x, this.pos.z) ?? 1) * this.mods.hearing; // closed doors muffle
    if (d > r || r <= 0) return;
    const p = this.game.player;
    if ((source === 'gasp' || source === 'voice') && gaspGivesAway(p, d, r)) { exposeHidden(this, p.hiddenIn); return; }
    const playerBased = p && !p.isHidden && Math.hypot(p.position.x - x, p.position.z - z) < 2.5 && source !== 'world';
    const cool = this.cooldown > 0 ? 0.4 : 1;
    const amt = (0.1 + 0.25 * (1 - d / r)) * cool;
    if (this.state === 'chase') {
      if (playerBased) { this.noteDetect(x, z); }
      return; // world noises do not distract a chase
    }
    if (playerBased) {
      this.awareness = Math.min(1, this.awareness + amt);
      this.noteDetect(x, z);
    } else {
      // Non-player sounds (slams, a locker door when the player is already hidden) can draw it, never make it chase.
      this.awareness = Math.max(this.awareness, Math.min(0.75, this.awareness + amt + 0.15));
      this.stim.x = x; this.stim.z = z; this.stimT = this.t; this.stimPlayer = false;
    }
  }

  onHide({ hidden, locker }) {
    if (!hidden || !canReach(locker)) return;
    if (this.state === 'chase' && this.t - this.lastChaseLosT <= 1.0) {
      this.lockerKill = locker; this.lockerKillT = 0;
    } else if (sawEntry(this, locker)) exposeHidden(this, locker);
  }

  noteDetect(x, z) {
    this.stim.x = x; this.stim.z = z; this.stimT = this.t; this.stimPlayer = true;
    this.lastKnown.x = x; this.lastKnown.z = z; this.lastDetectT = this.t;
  }

  /** Returns {gain, detected, instant}. */
  sense(dt) {
    const p = this.game.player, out = this._sense || (this._sense = { gain: 0, detected: false, instant: false });
    out.gain = 0; out.detected = false; out.instant = false;
    if (this.grace > 0 || !p || p.isHidden) { this.beamTime = 0; return out; }
    const d = this.dist, los = this.los;
    // Proximity: it feels you next to it.
    if (d < PROXIMITY && los) { out.detected = true; out.instant = true; }
    // Light
    let inBeam = false;
    if (p.flashlightOn && los && d < LIGHT_FAR) {
      const ex = this.pos.x - p.eye.x, ey = 1.7 - p.eye.y, ez = this.pos.z - p.eye.z;
      const len = Math.hypot(ex, ey, ez) || 1;
      const c = (ex * p.forward.x + ey * p.forward.y + ez * p.forward.z) / len;
      if (c > BEAM_COS) {
        inBeam = true; out.detected = true;
        out.gain += (d < LIGHT_FACE ? 2.4 : 1.2 * (1 - (d - LIGHT_FACE) / (LIGHT_FAR - LIGHT_FACE)) + 0.3) * dt * this.mods.light;
      } else if (d < LIGHT_NEAR) {
        out.detected = true; out.gain += 0.45 * dt * this.mods.light;
      }
    }
    this.beamTime = inBeam ? this.beamTime + dt : 0;
    if (inBeam && d < LIGHT_FACE && this.beamTime > 0.3 / this.mods.light && this.cooldown <= 0) out.instant = true;
    // Continuous hearing
    const n = p.noise || 0;
    if (n > 0.03) {
      const r = n * HEAR_SCALE * (los ? 1 : 0.5) * this.mods.hearing;
      if (d < r) { out.detected = true; out.gain += 0.3 * dt * (0.3 + 0.7 * (1 - d / r)); }
    }
    // While chasing, it keeps track of a player it is facing down in the open.
    if (this.state === 'chase' && los && d < CHASE_TRACK) out.detected = true;
    if (this.cooldown > 0) out.gain *= 0.4;
    return out;
  }

  /** Item lights (items.js fills game.lightStimuli): a carried lantern betrays the player like a weak, beamless
   *  flashlight; a candle on the floor only draws it from close by, to the candle itself, never into a chase. */
  senseLights(dt, s) {
    const list = this.game.lightStimuli, p = this.game.player;
    if (!list || this.grace > 0 || this.killed) return;
    for (let i = 0; i < list.length; i++) {
      const L = list[i]; if (!L.on) continue;
      if (L.carried) {
        if (p && !p.isHidden && this.los && this.dist < L.range) { s.detected = true; s.gain += L.level * dt * (this.cooldown > 0 ? 0.4 : 1); }
      } else if (this.state !== 'chase') {
        if (Math.hypot(L.x - this.pos.x, L.z - this.pos.z) > L.range || !this.grid.hasLineOfSight(this.pos.x, this.pos.z, L.x, L.z)) continue;
        this.awareness = Math.min(Math.max(this.awareness, 0.5), this.awareness + L.level * dt);
        if (!(this.stimPlayer && this.t - this.stimT < 1)) { this.stim.x = L.x; this.stim.z = L.z; this.stimT = this.t; this.stimPlayer = false; }
      }
    }
  }

  // ---------------------------------------------------------------- main update
  update(dt) {
    const g = this.game, p = g.player;
    this.t += dt; this.stateTime += dt;
    this.grace = Math.max(0, this.grace - dt);
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.replanCd -= dt; this.directCd -= dt; this.forceRoute -= dt; this.killCd -= dt;
    if (p) {
      this.dist = Math.hypot(p.position.x - this.pos.x, p.position.z - this.pos.z);
      this.los = this.grid.hasLineOfSight(this.pos.x, this.pos.z, p.position.x, p.position.z);
      if (this.dist < 14) this.lastEncounterT = this.t;
    }
    if (this.killed) { this.speed = 0; return; }

    const s = this.sense(dt);
    this.senseLights(dt, s);
    this.detected = s.detected;
    if (s.detected) this.noteDetect(p.position.x, p.position.z);
    this.awareness = clamp(this.awareness + s.gain, 0, 1);
    if (this.state === 'chase' && this.los && p && !p.isHidden) this.lastChaseLosT = this.t;
    if (hearsBreathing(this, p, dt)) exposeHidden(this, p.hiddenIn);

    // Decay without stimuli
    if (!s.detected && s.gain === 0) {
      const decay = this.state === 'chase' ? 0.12 : this.state === 'investigate' ? 0.06 : 0.08;
      this.awareness = Math.max(0, this.awareness - decay * dt);
    }

    const fresh = this.t - this.stimT < 0.6;
    const wantChase = s.instant || (this.awareness >= T_CHASE && this.stimPlayer && fresh);

    switch (this.state) {
      case 'patrol':
        if (wantChase) this.setState('chase');
        else if (this.awareness > T_INVESTIGATE && fresh) this.setState('investigate');
        break;
      case 'investigate':
        if (wantChase) this.setState('chase');
        break;
      case 'search':
        if (wantChase) this.setState('chase');
        else if (this.awareness > T_INVESTIGATE && fresh && this.stimT > this.t - this.stateTime) this.setState('investigate');
        break;
    }

    let goal = null, speed = Math.min(SPEEDS[this.state] * this.mods.speed, CHASE_CAP), direct = false, arriveDist = 0.6;
    this.anim.sniff = false; this.anim.armsUp = 0;
    this.anim.alert = this.state === 'chase' ? 1 : this.state === 'investigate' || this.state === 'search' ? 0.5 : 0;

    if (this.state === 'patrol') {
      if (this.pause > 0) { this.pause -= dt; speed = 0; this.anim.sniff = this.pause > 1.2 && this.pauseSniff; }
      else {
        if (!this.goal) this.pickPatrolGoal();
        goal = this.goal;
      }
    } else if (this.state === 'investigate') {
      this.investT += dt;
      // a fresh stimulus restarts the approach
      if (this.lookTime > 0 && this.t - this.stimT < 0.1 && this.stimT > this.lookStartT) this.lookTime = 0;
      if (this.lookTime > 0) {
        this.lookTime -= dt; speed = 0; this.anim.sniff = true;
        if (this.lookTime <= 0) this.setState('patrol');
      } else {
        goal = this.stim; arriveDist = 1.2;
      }
      if (this.investT > 30) this.setState('patrol');
    } else if (this.state === 'chase') {
      this.anim.armsUp = 1;
      if (this.lockerKill) {
        if (!p.isHidden || p.hiddenIn !== this.lockerKill) { this.lockerKill = null; }
        else {
          const L = this.lockerKill;
          const fx = L.position.x + L.facing.x * 1.25, fz = L.position.z + L.facing.z * 1.25;
          this.lockerFront = this.lockerFront || { x: 0, z: 0 };
          this.lockerFront.x = fx; this.lockerFront.z = fz;
          goal = this.lockerFront; arriveDist = 0.45;
          if (Math.hypot(fx - this.pos.x, fz - this.pos.z) < 0.6) {
            speed = 0; goal = null; this.anim.lockerReach = true;
            this.faceTo(L.position.x, L.position.z, dt, 8);
            this.lockerKillT += dt;
            if (this.lockerKillT > 0.55) { L.open?.(1); this.kill(); }
          }
        }
      }
      if (!this.lockerKill) {
        const since = this.t - this.lastDetectT;
        if (s.detected) this.awareness = 1;
        // direct steering when it can see a straight run at the player
        if (s.detected && this.los && this.forceRoute <= 0) {
          if (this.directCd <= 0) {
            this.directCd = 0.15;
            this.direct = this.grid.hasClearPath(this.pos.x, this.pos.z, p.position.x, p.position.z, RADIUS * 0.9);
          }
        } else this.direct = false;
        direct = this.direct;
        goal = this.lastKnown; arriveDist = 0.8;
        const atLast = Math.hypot(this.lastKnown.x - this.pos.x, this.lastKnown.z - this.pos.z) < 1.0;
        if (!s.detected && ((atLast && since > 0.8) || since > 8 || this.awareness < 0.35)) this.setState('search');
        // Kill
        // A short grace after a chase starts (it shrieks first), so bumping into it in the dark is survivable if you run at once.
        else if (p && !p.isHidden && this.dist < KILL_DIST && this.los && this.killCd <= 0 && this.stateTime > 0.9) this.kill();
      }
    } else if (this.state === 'search') {
      this.searchT -= dt;
      if (this.searchT <= 0) { this.setState('patrol'); }
      else if (this.lookTime > 0) {
        this.lookTime -= dt; speed = 0; this.anim.sniff = true;
        if (this.lookTime <= 0) this.searchPoint = null;
      } else {
        if (!this.searchPoint) this.pickSearchPoint();
        goal = this.searchPoint; arriveDist = this.searchPoint?.locker ? 0.5 : 0.8;
      }
    }

    // ---- movement
    if (this.hold > 0) { this.hold -= dt; goal = null; }
    if (goal && speed > 0) {
      const arrived = this.moveTo(goal, speed, dt, direct, arriveDist);
      if (arrived) this.onArrive();
    } else {
      this.speed = 0;
      this.progT = 0; this.progAnchor.x = this.pos.x; this.progAnchor.z = this.pos.z;
      if (this.state === 'search' && this.searchPoint?.locker && this.lookTime > 0) {
        const L = this.searchPoint.locker; this.faceTo(L.position.x, L.position.z, dt, 3);
      }
    }
  }

  onArrive() {
    if (this.state === 'patrol') {
      this.goal = null;
      if (this.rng() < 0.4) { this.pause = 1.5 + this.rng() * 3; this.pauseSniff = this.rng() < 0.6; }
    } else if (this.state === 'investigate') {
      if (this.lookTime <= 0) { this.lookTime = 3 + this.rng() * 2; this.lookStartT = this.t; }
    } else if (this.state === 'search') {
      this.lookTime = this.searchPoint?.locker ? sniffTime(this, this.game.player) : 0.8 + this.rng() * 1.4;
    } else if (this.state === 'chase' && !this.lockerKill) {
      // reached last known position: the transition to search happens in update once detection lapses
    }
  }

  kill() {
    if (this.killed) return;
    const g = this.game;
    g.lose?.('tallow');
    if (g.state === 'dead' || g.state === undefined) { this.killed = true; this.speed = 0; }
    else { this.killCd = 2; this.lockerKill = null; } // god mode: keep going
  }

  // ---------------------------------------------------------------- goal selection
  pickPatrolGoal() {
    if (this.director?.pickPatrolGoal()) return; // pacing (director.js): hunt / relief goals
    const p = this.game.player, pp = p ? p.position : this.pos;
    let cands = this.waypoints.filter(w => Math.hypot(w.x - this.pos.x, w.z - this.pos.z) > 4 && !this.recent.includes(w));
    if (!cands.length) cands = this.waypoints.slice();
    let pick;
    if (this.grace > 0) {
      // Spawn grace: stay well away from the player.
      const far = cands.filter(w => Math.hypot(w.x - pp.x, w.z - pp.z) > 35);
      const pool = far.length ? far : cands.slice().sort((a, b) => Math.hypot(b.x - pp.x, b.z - pp.z) - Math.hypot(a.x - pp.x, a.z - pp.z)).slice(0, 3);
      pick = pool[Math.floor(this.rng() * pool.length)];
    } else {
      // Bias toward the player's area: more after a long quiet spell, less right after a chase.
      let bias = 0.5;
      if (this.t - this.lastEncounterT > 150) bias = 0.8;
      if (this.t - this.lastChaseEndT < 45) bias = 0.2;
      if (this.rng() < bias) {
        const near = cands.slice().sort((a, b) => Math.hypot(a.x - pp.x, a.z - pp.z) - Math.hypot(b.x - pp.x, b.z - pp.z)).slice(0, 4);
        pick = near[Math.floor(this.rng() * near.length)];
      } else pick = cands[Math.floor(this.rng() * cands.length)];
    }
    this.goal = pick;
    this.recent.push(pick); if (this.recent.length > 2) this.recent.shift();
  }

  pickSearchPoint() {
    const p = this.game.player;
    // The heartbeat moment: if the player hides near where it lost them, it may come and sniff the locker.
    if (!this.lockerSniffed && p?.isHidden && canReach(p.hiddenIn)) {
      this.lockerSniffed = true;
      const L = p.hiddenIn;
      if (Math.hypot(L.position.x - this.lastKnown.x, L.position.z - this.lastKnown.z) < 12 && this.rng() < sniffChance(p)) {
        const fx = L.position.x + L.facing.x * 1.35, fz = L.position.z + L.facing.z * 1.35;
        this.searchPoint = { x: fx, z: fz, locker: L };
        return;
      }
    }
    const c = this.grid.randomWalkableNear(this.lastKnown.x, this.lastKnown.z, SEARCH_RADIUS, this.rng);
    this.searchPoint = c ? { x: c.x + (this.rng() - 0.5) * 1.6, z: c.z + (this.rng() - 0.5) * 1.6 } : { x: this.lastKnown.x, z: this.lastKnown.z };
  }

  // ---------------------------------------------------------------- navigation
  faceTo(x, z, dt, rate) {
    const want = Math.atan2(x - this.pos.x, z - this.pos.z);
    const d = wrap(want - this.yaw);
    this.yaw = wrap(this.yaw + clamp(d, -rate * dt, rate * dt));
  }

  /** Steer toward goal; returns true when within arriveDist. */
  moveTo(goal, speed, dt, direct, arriveDist) {
    const pos = this.pos;
    const gd = Math.hypot(goal.x - pos.x, goal.z - pos.z);
    if (gd < arriveDist) { this.speed = 0; this.path = null; return true; }
    let tx, tz;
    if (direct) {
      tx = goal.x; tz = goal.z; this.path = null;
    } else {
      const moved = this.path && Math.hypot(goal.x - this.pathGoal.x, goal.z - this.pathGoal.z) > 1.0;
      if ((!this.path || moved) && this.replanCd <= 0) {
        this.replanCd = REPLAN;
        this.path = this.grid.findPath(pos.x, pos.z, goal.x, goal.z, { radius: 0.45 });
        this.pathIdx = 0; this.pathGoal.x = goal.x; this.pathGoal.z = goal.z;
        if (!this.path) { this.onUnreachable(); this.speed = 0; return false; }
      }
      if (!this.path) { this.speed = 0; return false; }
      while (this.pathIdx < this.path.length) {
        const w = this.path[this.pathIdx];
        const last = this.pathIdx === this.path.length - 1;
        if (Math.hypot(w.x - pos.x, w.z - pos.z) < (last ? 0.25 : 0.55)) this.pathIdx++; else break;
      }
      if (this.pathIdx >= this.path.length) { this.path = null; this.speed = 0; return gd < arriveDist + 1.0; }
      const w = this.path[this.pathIdx]; tx = w.x; tz = w.z;
    }
    const dx = tx - pos.x, dz = tz - pos.z, len = Math.hypot(dx, dz) || 1;
    const want = Math.atan2(dx, dz);
    const diff = wrap(want - this.yaw);
    const turnRate = this.state === 'chase' ? 6 : 3;
    this.yaw = wrap(this.yaw + clamp(diff, -turnRate * dt, turnRate * dt));
    // slow down for sharp turns, never orbit
    const align = Math.cos(diff);
    const mult = clamp((align + 0.3) / 1.3, 0.15, 1);
    const v = Math.min(speed * mult, len / Math.max(dt, 1e-4));
    const steps = Math.max(1, Math.ceil(v * dt / (RADIUS * 0.5)));
    const sx = dx / len * v * dt / steps, sz = dz / len * v * dt / steps;
    const ox = pos.x, oz = pos.z;
    for (let i = 0; i < steps; i++) {
      const r = this.grid.resolveCircle(pos.x + sx, pos.z + sz, RADIUS);
      pos.x = r.x; pos.z = r.z;
    }
    this.speed = Math.hypot(pos.x - ox, pos.z - oz) / Math.max(dt, 1e-4);
    // ---- unstick
    this.progT += dt;
    if (this.progT >= STUCK_TIME) {
      const prog = Math.hypot(pos.x - this.progAnchor.x, pos.z - this.progAnchor.z);
      if (prog < 0.5) this.onStuck(); else this.stuckCount = 0;
      this.progT = 0; this.progAnchor.x = pos.x; this.progAnchor.z = pos.z;
    }
    return false;
  }

  onStuck() {
    this.stuckCount++;
    this.path = null; this.replanCd = 0;
    if (this.state === 'chase') this.forceRoute = 1.5;
    if (this.stuckCount >= 2) {
      this.stuckCount = 0;
      if (this.state === 'patrol') this.goal = null;
      else if (this.state === 'search') this.searchPoint = null;
      else if (this.state === 'investigate') { this.lookTime = 3; this.lookStartT = this.t; }
      // nudge toward the centre of its cell to get off a corner
      const c = this.grid.worldToCell(this.pos.x, this.pos.z), w = this.grid.cellToWorld(c.x, c.z);
      if (this.grid.isWalkable(c.x, c.z)) { this.pos.x += (w.x - this.pos.x) * 0.3; this.pos.z += (w.z - this.pos.z) * 0.3; }
    }
  }

  onUnreachable() {
    if (this.state === 'patrol') this.goal = null;
    else if (this.state === 'search') this.searchPoint = null;
    else if (this.state === 'investigate') { this.lookTime = 2; this.lookStartT = this.t; }
  }

  getDebugInfo() {
    const tgt = this.state === 'patrol' ? this.goal : this.state === 'investigate' ? this.stim : this.state === 'chase' ? (this.lockerKill ? this.lockerFront : this.lastKnown) : this.searchPoint;
    return {
      state: this.state, awareness: +this.awareness.toFixed(3), x: +this.pos.x.toFixed(2), z: +this.pos.z.toFixed(2),
      target: tgt ? { x: +tgt.x.toFixed(2), z: +tgt.z.toFixed(2) } : null,
      dist: +this.dist.toFixed(2), los: this.los, detected: this.detected, grace: +this.grace.toFixed(1), cooldown: +this.cooldown.toFixed(1),
      lockerKill: !!this.lockerKill, speed: +this.speed.toFixed(2), killed: this.killed,
    };
  }
}
