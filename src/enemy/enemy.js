// The Tallow Man. Glue between the brain (senses + state machine + navigation, brain.js) and the
// procedural model/animation (model.js). See DESIGN.md "Enemy".
import * as THREE from 'three';
import { Brain } from './brain.js';
import { TallowModel, loadTallowAssets } from './model.js';
import { patchTallowMaterial, MeltFX } from './melt.js';
import { EnemyPhase } from './phase.js';
import { WaxTrails } from './trails.js';
import { Director } from './director.js';
import { EnemyMoves } from './moves.js';

const DEATH_DIST = 1.75; // root distance; the hunched pose puts its face ~0.7 m from the camera

export class Enemy {
  constructor(game) {
    this.game = game;
    this.position = new THREE.Vector3();
    this.distanceToPlayer = 99;
    this.enabled = true;
    this.mesh = null;
    this.brain = null;
    this.dying = false; this.deathT = 0; this.deathScared = false; this.deathLift = 0;
    this._anim = { speed: 0, sniff: false, armsUp: 0, alert: 0, reach: false, death: 0 };
  }

  get state() { return this.brain ? this.brain.state : 'patrol'; }
  get awareness() { return this.brain ? this.brain.awareness : 0; }
  get yaw() { return this.brain ? this.brain.yaw : 0; }
  /** Debug hook `enemyTo` clears the path after teleporting. */
  get path() { return this.brain?.path ?? null; }
  set path(v) { if (this.brain) { this.brain.path = v; this.brain.replanCd = 0; this.brain.goal = this.brain.state === 'patrol' ? null : this.brain.goal; } }
  /** Seconds of spawn grace left (tests can set 0). */
  get grace() { return this.brain ? this.brain.grace : 0; }
  set grace(v) { if (this.brain) this.brain.grace = v; }

  async init() {
    const g = this.game;
    const m = g.grid.findAll('M')[0] || g.grid.findAll('w')[0];
    const w = g.grid.cellToWorld(m.x, m.z);
    this.position.set(w.x, 0, w.z);
    await loadTallowAssets();
    this.model = new TallowModel();
    this.mesh = this.model.root;
    g.scene.add(this.mesh);
    this.brain = new Brain(g, this.position);
    this.brain.yaw = Math.random() * Math.PI * 2;
    this.brain.attach(g.events, () => this.enabled && g.state === 'playing');
    this.director = new Director(g, this.brain); // pacing: hunt after a quiet spell, relief after a chase
    g.events.on('playerDied', () => this.onPlayerDied());
    // melt shader (lamp heat), second form after the 3rd fuse, wax trails
    this.meltU = patchTallowMaterial(this.model.material, this.model.body, this.model.head);
    this.melt = new MeltFX(g, this.meltU);
    this.phase = new EnemyPhase(g, this, this.meltU);
    this.trails = new WaxTrails(g);
    this.moves = new EnemyMoves(g, this); this.body = this.moves.body;
    this.syncMesh();
    this.model.update(0, this._anim);
  }

  syncMesh() {
    this.mesh.position.copy(this.position); this.mesh.position.y += this.moves && !this.dying ? this.moves.lift : 0;
    this.mesh.rotation.y = this.brain.yaw;
    this.model.setPixelScale(this.game.renderer.domElement.height || 540, this.game.camera.fov);
  }

  updateDistance() {
    const p = this.game.player?.position;
    if (p) this.distanceToPlayer = Math.hypot(p.x - this.position.x, p.z - this.position.z);
  }

  update(dt) {
    if (!this.brain) return;
    if (!this.enabled || this.dying) { this.updateDistance(); this.syncMesh(); this.trails.update(dt, this.position, this.yaw, 0, false); return; }
    const ph = this.phase;
    ph.update(dt);
    ph.applyMods(this.brain.mods);
    const b = this.brain, a = this._anim, mv = this.moves;
    mv.update(dt);
    if (ph.busy) { b.speed = 0; ph.fillAnim(a); } // transforming: it stands and roars
    else {
      this.director?.update(dt);
      this.brain.update(dt);
      a.speed = b.speed; a.sniff = b.anim.sniff; a.armsUp = b.anim.armsUp; a.alert = b.anim.alert; a.reach = b.anim.lockerReach; a.death = 0;
    }
    this.updateDistance();
    this.readMotion(dt, a);
    // close enough to grab: it rears off the floor and claws
    a.lunge = b.state === 'chase' && !ph.busy ? 1 - THREE.MathUtils.smoothstep(this.distanceToPlayer, 2.4, 4.2) : 0;
    mv.fill(a);
    this.body.restore();
    this.model.update(dt, a);
    mv.pose(dt);
    ph.animate();
    this.melt.update(dt, this.position);
    this.trails.update(dt, this.position, b.yaw, b.speed, true);
    this.syncMesh();
  }

  /** How the body really moved since the last frame, in its own frame, so the planted feet stay put on the floor. */
  readMotion(dt, a) {
    const p = this.position, yaw = this.brain.yaw, L = this._last ??= { x: p.x, z: p.z, yaw };
    const dx = p.x - L.x, dz = p.z - L.z, dyaw = Math.atan2(Math.sin(yaw - L.yaw), Math.cos(yaw - L.yaw));
    L.x = p.x; L.z = p.z; L.yaw = yaw;
    if (dt <= 0 || Math.hypot(dx, dz) > 1) { a.vx = a.vz = a.turn = 0; return; } // teleported
    const s = Math.sin(yaw), c = Math.cos(yaw);
    a.vx = (dx * c - dz * s) / dt; a.vz = (dx * s + dz * c) / dt; a.turn = dyaw / dt;
  }

  /** A blow lands on him (player/melee.js, items.js). Returns whether it moved him. */
  struck(point, push, blow, kind) { return this.enabled && this.moves ? this.moves.struck(point, push, blow, kind) : false; }

  onPlayerDied() {
    if (this.moves) { this.moves.reset(); this.body.restore(); this._anim.air = this._anim.floor = null; this._anim.dip = 0; }
    this.dying = true; this.deathT = 0; this.deathLift = Math.max(0, this.game.camera.position.y - 0.42);
    if (this.brain) { this.brain.killed = true; this.brain.speed = 0; }
    if (!this.deathScared) { this.deathScared = true; this.game.events.emit('scare', { kind: 'death' }); }
  }

  /** After the kill: loom over the fallen player, right in front of the camera. */
  updateDead(dt) {
    if (!this.brain) return;
    const g = this.game, p = g.player;
    if (!this.dying) this.onPlayerDied();
    this.deathT += dt;
    if (p) {
      let dx = this.position.x - p.position.x, dz = this.position.z - p.position.z;
      let d = Math.hypot(dx, dz);
      if (d < 0.05) { dx = p.forward.x; dz = p.forward.z; d = Math.hypot(dx, dz) || 1; }
      dx /= d; dz /= d;
      // stay on the open side: if that spot is inside a wall, pull in along the same line
      let tx = p.position.x + dx * DEATH_DIST, tz = p.position.z + dz * DEATH_DIST;
      const r = g.grid.resolveCircle(tx, tz, 0.25); tx = r.x; tz = r.z;
      const k = 1 - Math.exp(-dt * 18);
      this.position.x += (tx - this.position.x) * k; this.position.z += (tz - this.position.z) * k;
      const want = Math.atan2(p.position.x - this.position.x, p.position.z - this.position.z);
      let diff = want - this.brain.yaw; diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      this.brain.yaw += diff * Math.min(1, dt * 18);
    }
    const a = this._anim;
    a.speed = 0; a.sniff = false; a.armsUp = 1; a.alert = 1; a.reach = false; a.death = 1; a.lunge = 0; a.vx = a.vz = a.turn = 0;
    this.model.update(dt, a);
    this.phase?.animate();
    this.updateDistance();
    this.syncMesh();
    // While the camera is still falling to the floor, it comes down with you: keep the face in view.
    const lift = Math.max(0, g.camera.position.y - 0.42);
    this.deathLift += (lift - this.deathLift) * Math.min(1, dt * 12);
    this.mesh.position.y = this.deathLift;
  }

  getDebugInfo() {
    if (!this.brain) return { state: 'patrol', awareness: 0, x: this.position.x, z: this.position.z, target: null };
    const i = this.brain.getDebugInfo();
    i.enabled = this.enabled; i.distanceToPlayer = +this.distanceToPlayer.toFixed(2);
    i.phase = this.phase?.phase ?? 1; i.phaseBlend = +(this.phase?.blend ?? 0).toFixed(2); i.transforming = !!this.phase?.busy;
    i.melt = +(this.melt?.heat ?? 0).toFixed(2); i.mods = { ...this.brain.mods }; i.trails = this.trails?.info();
    i.director = this.director?.info();
    return i;
  }
}
