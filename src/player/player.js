// First-person player: movement, collision, stamina, crouch, flashlight + battery, noise, interaction, lockers.
import * as THREE from 'three';
import { QUALITY } from '../core/settings.js';
import { CameraFx } from './cameraFx.js';

const WALK = 2.6, SPRINT = 5.0, CROUCH = 1.3;
const RADIUS = 0.35, EYE = 1.65, EYE_CROUCH = 1.0;
const STEP_LEN = { walk: 2.0, sprint: 2.7, crouch: 1.4 };
const NOISE_RADIUS = { crouch: 2, walk: 7, sprint: 18 };
// Metal plate and puddles carry further than packed concrete.
const SURFACE_LOUDNESS = { tile: 1, concrete: 0.85, wood: 1.1, metal: 1.4, wet: 1.2 };
const BATTERY_DRAIN = 1 / 240;   // a full battery lasts 4 minutes of continuous use
const STAMINA_DRAIN = 1 / 5.5;   // ~5.5 s of sprint
const STAMINA_REGEN = 1 / 7;
const _v = new THREE.Vector3(), _e = new THREE.Euler(0, 0, 0, 'YXZ');

export class Player {
  constructor(game) {
    this.game = game;
    this.position = new THREE.Vector3();
    this.eye = new THREE.Vector3();
    this.forward = new THREE.Vector3(0, 0, -1);
    this.velocity = new THREE.Vector3();
    this.speed = 0;
    this.yaw = 0; this.pitch = 0;
    this.isCrouching = false; this.isSprinting = false; this.isHidden = false; this.hiddenIn = null;
    this.stamina = 1; this.exhausted = false;
    this.flashlightOn = true; this.battery = 1;
    this.noise = 0;
    this.eyeHeight = EYE;
    this.stepAcc = 0; this.bob = 0;
    this.hideCooldown = 0;
    this.deathTime = 0;
    this.shake = 0;
    this.camFx = new CameraFx(this); // breathing sway + fear tremor, scaled by settings.cameraShake
    this.breathHeld = false; this.crawlSpeed = 0; this.hiding = null; // set by world/hideSpots.js
  }

  async init() {
    const { grid, camera, scene } = this.game;
    const p = grid.findAll('P')[0];
    const w = grid.cellToWorld(p.x, p.z);
    this.position.set(w.x, 0, w.z);
    // Face the open side of the start room (toward +x / into the room): look east-south-east.
    this.yaw = -Math.PI * 0.5 - 0.3;

    // Flashlight: SpotLight attached to the camera, aimed via a target in front of it.
    const fl = new THREE.SpotLight(0xfff1d6, 0, 30, THREE.MathUtils.degToRad(34), 0.75, 1.35);
    this.beam = beamCookie(); // hotspot + spill + reflector rings (needs the light's shadow map, so Medium/High only)
    fl.position.set(0.18, -0.15, 0.1);
    fl.target.position.set(0.05, -0.2, -5);
    camera.add(fl); camera.add(fl.target);
    fl.shadow.camera.near = 0.2; fl.shadow.camera.far = 30;
    fl.shadow.bias = -0.0005; fl.shadow.normalBias = 0.02;
    this.flashlight = fl;
    // Tiny fill so the player sees their immediate surroundings a little even with the light off.
    this.fill = new THREE.PointLight(0x8090a0, 1.1, 7, 1.8);
    camera.add(this.fill);
    this.applyQuality();
    this.game.events.on('settingsChanged', ({ key }) => { if (key === 'quality') this.applyQuality(); });
    this.game.events.on('stateChanged', ({ state }) => { if (state === 'dead') this.deathTime = 0; });
    this.updateCamera(0);
  }

  applyQuality() {
    const q = QUALITY[this.game.settings.quality] || QUALITY.medium;
    this.flashlight.castShadow = q.shadows;
    this.flashlight.map = q.shadows ? this.beam : null;
    if (this.flashlight.shadow.mapSize.x !== q.shadowMapSize) {
      this.flashlight.shadow.mapSize.set(q.shadowMapSize, q.shadowMapSize);
      this.flashlight.shadow.map?.dispose(); this.flashlight.shadow.map = null;
    }
  }

  get noiseRadius() { return this.isCrouching ? NOISE_RADIUS.crouch : this.isSprinting ? NOISE_RADIUS.sprint : NOISE_RADIUS.walk; }

  update(dt) {
    const g = this.game, input = g.input;
    // --- look ---
    const m = input.consumeMouse();
    const sens = 0.0022 * g.settings.sensitivity;
    this.yaw -= m.x * sens;
    this.pitch -= m.y * sens * (g.settings.invertY ? -1 : 1);
    this.pitch = THREE.MathUtils.clamp(this.pitch, -1.45, 1.45);

    // --- toggles ---
    if (input.actionPressed('flashlight')) this.toggleFlashlight();
    if (!this.isHidden && input.actionPressed('crouch')) this.isCrouching = !this.isCrouching;
    this.hideCooldown = Math.max(0, this.hideCooldown - dt);

    // --- movement ---
    let fwd = 0, side = 0;
    if (!this.isHidden) {
      const mv = input.moveVector(); fwd = mv.y; side = mv.x; // keyboard, gamepad stick and touch joystick
    }
    const moving = fwd !== 0 || side !== 0;
    const wantSprint = input.actionDown('sprint') && moving && fwd >= 0;
    if (wantSprint && this.isCrouching && this.stamina > 0.2) this.isCrouching = false; // sprint stands you up
    this.isSprinting = wantSprint && !this.exhausted && !this.isCrouching && this.stamina > 0;
    if (this.isSprinting) { this.stamina -= STAMINA_DRAIN * dt; if (this.stamina <= 0) { this.stamina = 0; this.exhausted = true; } }
    else { this.stamina = Math.min(1, this.stamina + STAMINA_REGEN * dt * (moving ? 0.6 : 1)); if (this.stamina > 0.35) this.exhausted = false; }

    const maxSpeed = this.isCrouching ? CROUCH : this.isSprinting ? SPRINT : (this.exhausted ? WALK * 0.75 : WALK);
    const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
    // camera looks down -z at yaw 0
    const wishX = (-sin * fwd + cos * side), wishZ = (-cos * fwd - sin * side);
    const len = Math.hypot(wishX, wishZ) || 1;
    const mag = Math.min(1, Math.hypot(fwd, side)); // analog sticks walk slower when pushed part-way
    const tx = moving ? wishX / len * maxSpeed * mag : 0, tz = moving ? wishZ / len * maxSpeed * mag : 0;
    const accel = moving ? 10 : 12;
    const k = 1 - Math.exp(-accel * dt);
    this.velocity.x += (tx - this.velocity.x) * k;
    this.velocity.z += (tz - this.velocity.z) * k;
    this.speed = Math.hypot(this.velocity.x, this.velocity.z);

    if (!this.isHidden) {
      // Sub-step to avoid tunnelling
      const steps = Math.max(1, Math.ceil(this.speed * dt / (RADIUS * 0.5)));
      for (let i = 0; i < steps; i++) {
        let x = this.position.x + this.velocity.x * dt / steps, z = this.position.z + this.velocity.z * dt / steps;
        const r = g.grid.resolveCircle(x, z, RADIUS);
        this.position.x = r.x; this.position.z = r.z;
      }
      // Footsteps + noise
      if (this.speed > 0.4) {
        const kind = this.isCrouching ? 'crouch' : this.isSprinting ? 'sprint' : 'walk';
        this.stepAcc += this.speed * dt;
        this.bob += this.speed * dt * (Math.PI / STEP_LEN[kind]) ;
        if (this.stepAcc >= STEP_LEN[kind] * 0.5) {
          this.stepAcc = 0;
          const surface = g.world.getFloorType?.(this.position.x, this.position.z) || 'tile';
          g.events.emit('footstep', { x: this.position.x, z: this.position.z, kind, surface });
          g.events.emit('noise', { x: this.position.x, z: this.position.z, radius: NOISE_RADIUS[kind] * (SURFACE_LOUDNESS[surface] || 1), source: kind === 'sprint' ? 'sprint' : 'step' });
        }
      } else {
        this.stepAcc = Math.min(this.stepAcc, STEP_LEN.walk * 0.4);
      }
    }
    const targetNoise = this.isHidden ? 0 : this.speed < 0.4 ? 0 : this.isCrouching ? 0.1 : this.isSprinting ? 1 : 0.4;
    this.noise += (targetNoise - this.noise) * (1 - Math.exp(-6 * dt));

    // --- flashlight battery ---
    if (this.flashlightOn) {
      this.battery = Math.max(0, this.battery - BATTERY_DRAIN * (g.difficulty?.battery ?? 1) * dt);
      if (this.battery <= 0) { this.flashlightOn = false; g.events.emit('flashlightEmpty', {}); g.events.emit('flashlight', { on: false }); g.events.emit('message', { text: 'The flashlight is dead. Find batteries.', duration: 4 }); }
    }

    this.hiding?.update(dt); // breath holding, vent crawling (world/hideSpots.js)
    this.updateCamera(dt);

    // --- interaction ---
    const it = g.world.getInteractable(this.eye, this.forward);
    g.ui.setPrompt(it ? it.prompt : null);
    if (it && input.actionPressed('interact')) it.interact();
    else if (this.isHidden && input.actionPressed('interact')) this.exitLocker();

    input.endFrame();
  }

  updateDead(dt) {
    // Camera slumps toward the floor and looks up at the thing.
    this.deathTime += dt;
    const t = Math.min(1, this.deathTime / 0.8);
    this.eyeHeight = THREE.MathUtils.lerp(this.eyeHeight, 0.35, t * 0.2);
    const e = this.game.enemy;
    if (e?.position) {
      const dx = e.position.x - this.position.x, dz = e.position.z - this.position.z;
      const targetYaw = Math.atan2(-dx, -dz);
      let dy = targetYaw - this.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      this.yaw += dy * Math.min(1, dt * 10);
      this.pitch += (0.5 - this.pitch) * Math.min(1, dt * 6);
    }
    this.updateCamera(dt, true);
    this.game.input.endFrame();
  }

  updateCamera(dt, noBob = false) {
    const target = this.isHidden ? (this.hiddenIn?.eyeHeight ?? EYE - 0.05) : this.isCrouching ? EYE_CROUCH : EYE;
    const fx = this.camFx.update(dt, noBob);
    if (!noBob) this.eyeHeight += (target - this.eyeHeight) * (1 - Math.exp(-10 * dt));
    const bobAmt = noBob || this.isHidden ? 0 : Math.min(this.speed / SPRINT, 1) * (this.isSprinting ? 0.06 : 0.035) * fx.scale;
    const by = Math.abs(Math.sin(this.bob)) * bobAmt, bx = Math.cos(this.bob) * bobAmt * 0.5;
    const cam = this.game.camera;
    cam.position.set(this.position.x + bx * Math.cos(this.yaw), this.eyeHeight + by + fx.y, this.position.z - bx * Math.sin(this.yaw));
    // camera shake (scares)
    let sp = 0, sy = 0;
    if (this.shake > 0) { this.shake = Math.max(0, this.shake - dt); const a = this.shake * 0.03 * fx.scale; sp = (Math.random() - 0.5) * a; sy = (Math.random() - 0.5) * a; }
    _e.set(this.pitch + sp + fx.pitch, this.yaw + sy + fx.yaw, fx.roll, 'YXZ');
    cam.quaternion.setFromEuler(_e);
    this.eye.copy(cam.position);
    this.forward.set(0, 0, -1).applyQuaternion(cam.quaternion);
    // Flashlight: sway a little behind the view, flicker when battery low.
    const fl = this.flashlight;
    let I = 0;
    if (this.flashlightOn) {
      // the eye adapts: a wall or the floor right in front would wash out to white, so the beam eases off up close
      const near = this.beamDistance();
      this.beamDim = THREE.MathUtils.lerp(this.beamDim ?? 1, 0.3 + 0.7 * THREE.MathUtils.smoothstep(near, 0.5, 3.2), 1 - Math.exp(-8 * dt));
      I = 125 * this.beamDim;
      if (this.battery < 0.15) I *= 0.35 + 0.65 * (Math.random() < 0.08 ? Math.random() * 0.5 : 1) * (this.battery / 0.15 * 0.6 + 0.4);
    }
    // Death frame: the light is dropped and stutters, so the thing above you is half-seen, not floodlit.
    if (this.game.state === 'dead') I *= 0.18 * (Math.random() < 0.15 ? 0.2 : 1);
    fl.intensity = I;
    fl.visible = true;
  }

  /** Rough distance (m) to what the beam hits: the floor below the view, or the first wall cell along it. */
  beamDistance() {
    const f = this.forward, e = this.eye, grid = this.game.grid;
    let d = f.y < -0.05 ? e.y / -f.y : 6;
    const h = Math.hypot(f.x, f.z) || 1;
    for (let s = 0.25; s < d; s += 0.25) { // ponytail: walls and big props (vats, shelves, crates) only
      const c = grid.worldToCell(e.x + f.x / h * s, e.z + f.z / h * s);
      if (grid.blocksSight(c.x, c.z) || grid.get(c.x, c.z) === 'C') { d = s / h; break; }
    }
    return d;
  }

  toggleFlashlight() {
    if (!this.flashlightOn && this.battery <= 0) { this.game.events.emit('message', { text: 'No battery.', duration: 2 }); this.game.events.emit('flashlight', { on: false, empty: true }); return; }
    this.flashlightOn = !this.flashlightOn;
    this.game.events.emit('flashlight', { on: this.flashlightOn });
  }

  addBattery(amount = 0.5) {
    this.battery = Math.min(1, this.battery + amount);
  }

  enterLocker(locker) {
    if (this.isHidden || this.hideCooldown > 0) return;
    this.isHidden = true; this.hiddenIn = locker; this.hideCooldown = 0.6;
    this.returnPos = this.position.clone();
    this.position.set(locker.position.x, 0, locker.position.z);
    this.velocity.set(0, 0, 0); this.isCrouching = false; this.isSprinting = false;
    this.yaw = Math.atan2(-locker.facing.x, -locker.facing.z);
    this.pitch = 0;
    locker.open?.(0);
    this.game.events.emit('hide', { hidden: true, locker });
    this.game.events.emit('noise', { x: this.position.x, z: this.position.z, radius: 4, source: 'locker' });
  }

  exitLocker() {
    if (!this.isHidden || this.hideCooldown > 0) return;
    const locker = this.hiddenIn;
    this.isHidden = false; this.hiddenIn = null; this.hideCooldown = 0.6;
    const out = locker.position.clone().addScaledVector(locker.facing, 1.6);
    const r = this.game.grid.resolveCircle(out.x, out.z, RADIUS);
    this.position.set(r.x, 0, r.z);
    this.game.events.emit('hide', { hidden: false, locker });
    this.game.events.emit('noise', { x: this.position.x, z: this.position.z, radius: 4, source: 'locker' });
  }

  kill(cause) { this.game.lose(cause); }
}

/** Flashlight cookie: a tight hotspot, a dimmer spill, two faint reflector rings and a little lens grime. */
function beamCookie(size = 256) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const ctx = c.getContext('2d'), img = ctx.createImageData(size, size), d = img.data;
  const ring = (r, at, w) => Math.exp(-(((r - at) / w) ** 2));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const dx = (x + 0.5) / size - 0.5, dy = (y + 0.5) / size - 0.5, r = Math.hypot(dx, dy) * 2; // 0 centre .. 1 edge
    const grime = 1 - 0.035 * (Math.sin(x * 0.37 + y * 0.11) * Math.sin(y * 0.29 - x * 0.07) + 1);
    let v = 0.55 * Math.max(0, 1 - r ** 2.5)                  // spill
      + 0.58 * Math.exp(-((r / 0.28) ** 2))                // hotspot
      + 0.07 * ring(r, 0.36, 0.025) + 0.05 * ring(r, 0.62, 0.04);
    v = Math.min(1, v * grime) * (r < 1 ? 1 : 0);
    const i = (y * size + x) * 4;
    d[i] = d[i + 1] = d[i + 2] = v * 255; d[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
