// Small environmental life: water dripping into puddles (positional drip + tiny splash), steam pipe vents that hiss
// in bursts with soft puffs, and dust motes that are only visible inside the flashlight cone.
// Everything is three Points draws (drops/splashes, steam, dust) + one InstancedMesh for the vent stubs.
// Quality: low = no dust, fewer puffs; medium = 260 motes; high = 520 motes. No per-frame allocations.
import * as THREE from 'three';
import { QUALITY } from '../core/settings.js';
import { glowTexture } from './textures.js';

const DUST = { low: 0, medium: 260, high: 520 };
const DUST_BOX = 6;               // metres, cube wrapped around the camera
const N_DRIP_SPOTS = 6, N_VENTS = 4;
const DROP_P = 96, STEAM_P = 72;  // particle pool sizes
const GRAV = 9.8;

// Shared point shader: per-particle size (world metres) and colour (premultiplied, additive).
const pointVS = /* glsl */`
  attribute float aSize;
  attribute vec3 color;
  uniform float uScale;
  varying vec3 vC;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = aSize * uScale / max(-mv.z, 0.05);
    vC = color;
  }`;
const pointFS = /* glsl */`
  uniform sampler2D map;
  varying vec3 vC;
  void main() {
    float a = texture2D(map, gl_PointCoord).a;
    gl_FragColor = vec4(vC * a, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

const dustVS = /* glsl */`
  uniform vec3 uCam, uLightPos, uLightDir;
  uniform float uTime, uSize, uScale, uOn, uCosOuter, uCosInner;
  attribute float aSeed;
  varying float vA;
  void main() {
    vec3 p = position + vec3(sin(uTime * 0.13 + aSeed * 6.0) * 0.35, -uTime * (0.015 + aSeed * 0.02), cos(uTime * 0.11 + aSeed * 9.0) * 0.35);
    vec3 w = uCam + mod(p - uCam, uSize) - uSize * 0.5;
    vec3 d = w - uLightPos;
    float dist = length(d);
    float cone = smoothstep(uCosOuter, uCosInner, dot(d / max(dist, 1e-3), uLightDir));
    float fade = smoothstep(0.25, 0.7, dist) * (1.0 - smoothstep(uSize * 0.3, uSize * 0.5, dist));
    float tw = 0.55 + 0.45 * sin(uTime * (0.7 + aSeed) + aSeed * 40.0);
    vA = cone * fade * uOn * tw / (1.0 + dist * dist * 0.15);
    vec4 mv = viewMatrix * vec4(w, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = clamp(0.012 * uScale / max(-mv.z, 0.05), 1.0, 5.0);
    if (vA < 0.004) gl_Position = vec4(2.0, 2.0, 2.0, 1.0); // cull outside the beam
  }`;
const dustFS = /* glsl */`
  varying float vA;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float a = (1.0 - smoothstep(0.15, 0.5, length(c))) * vA;
    gl_FragColor = vec4(vec3(1.0, 0.93, 0.8) * a * 0.55, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

function makePool(n, map, scaleU) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array(n), 1).setUsage(THREE.DynamicDrawUsage));
  const m = new THREE.ShaderMaterial({
    uniforms: { map: { value: map }, uScale: scaleU }, vertexShader: pointVS, fragmentShader: pointFS,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const pts = new THREE.Points(g, m); pts.frustumCulled = false;
  // particle state: life (<=0 dead), age, velocity
  pts.userData = { n, life: new Float32Array(n), age: new Float32Array(n), vel: new Float32Array(n * 3), kind: new Uint8Array(n), base: new Float32Array(n), next: 0 };
  return pts;
}

export class Ambience {
  constructor(game) {
    this.game = game;
    this.spots = []; this.vents = [];
    this.scaleU = { value: 500 };
    this.t = 0;
    this._v = new THREE.Vector3(); this._w = new THREE.Vector3();
    this.audioBuilt = false;
  }

  init() {
    const g = this.game, grid = g.grid, T = grid.tile || 3, scene = g.scene;
    const rnd = mulberry(4417);
    // --- drip spots: over existing puddles, spread out (>= 10 m apart); fallback: random floor cells
    const pud = (g.world?.puddles || []).slice().sort((a, b) => (a.x * 7 + a.z * 13) % 17 - (b.x * 7 + b.z * 13) % 17);
    const far = (list, x, z, d) => list.every(s => (s.x - x) ** 2 + (s.z - z) ** 2 >= d * d);
    for (const p of pud) { if (this.spots.length >= N_DRIP_SPOTS) break; if (far(this.spots, p.x, p.z, 10)) this.spots.push({ x: p.x, z: p.z, timer: rnd() * 4 }); }
    // --- steam vents: on a wall face next to open floor, 2.2-2.5 m up, puffing out of the wall
    const cand = [];
    for (let z = 1; z < grid.height - 1; z++) for (let x = 1; x < grid.width - 1; x++) {
      if (!grid.isWalkable(x, z) || grid.get(x, z) === 'E') continue;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (grid.get(x + dx, z + dz) === '#') cand.push({ x, z, dx, dz });
    }
    for (let k = 0; k < 400 && this.vents.length < N_VENTS && cand.length; k++) {
      const c = cand[Math.floor(rnd() * cand.length)];
      const w = grid.cellToWorld(c.x, c.z);
      const vx = w.x + c.dx * (T / 2 - 0.12), vz = w.z + c.dz * (T / 2 - 0.12);
      if (!far(this.vents, vx, vz, 14)) continue;
      if (g.world?.isFaceBusy?.(c.x, c.z, c.dx, c.dz)) continue; // pipes, signs or a story prop already there
      g.world?.markFace?.(c.x, c.z, c.dx, c.dz);
      this.vents.push({ x: vx, y: 2.25 + rnd() * 0.3, z: vz, nx: -c.dx, nz: -c.dz, timer: 2 + rnd() * 6, burst: 0, emit: 0, light: 0, gain: null });
    }
    // vent stubs: short rusty pipe ends sticking out of the wall
    const stubGeo = new THREE.CylinderGeometry(0.06, 0.06, 0.24, 8, 1, true); stubGeo.rotateX(Math.PI / 2);
    this.stubs = new THREE.InstancedMesh(stubGeo, new THREE.MeshStandardMaterial({ color: 0x4a3a2c, roughness: 0.8, metalness: 0.4, side: THREE.DoubleSide }), Math.max(1, this.vents.length));
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion();
    this.vents.forEach((v, i) => { q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(v.nx, v.nz)); m4.compose(new THREE.Vector3(v.x, v.y, v.z), q, new THREE.Vector3(1, 1, 1)); this.stubs.setMatrixAt(i, m4); });
    this.stubs.count = this.vents.length;
    scene.add(this.stubs);

    const glow = glowTexture();
    this.drops = makePool(DROP_P, glow, this.scaleU);
    this.steam = makePool(STEAM_P, glow, this.scaleU);
    this.steam.renderOrder = 4; this.drops.renderOrder = 4;
    scene.add(this.drops, this.steam);

    // --- dust motes (Points cloud around the camera, lit only by the flashlight cone)
    const N = DUST.high, pos = new Float32Array(N * 3), seed = new Float32Array(N);
    for (let i = 0; i < N; i++) { pos[i * 3] = rnd() * DUST_BOX; pos[i * 3 + 1] = rnd() * DUST_BOX; pos[i * 3 + 2] = rnd() * DUST_BOX; seed[i] = rnd(); }
    const dg = new THREE.BufferGeometry();
    dg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); dg.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    this.dustU = {
      uCam: { value: new THREE.Vector3() }, uLightPos: { value: new THREE.Vector3() }, uLightDir: { value: new THREE.Vector3(0, 0, -1) },
      uTime: { value: 0 }, uSize: { value: DUST_BOX }, uScale: this.scaleU, uOn: { value: 0 },
      uCosOuter: { value: Math.cos(THREE.MathUtils.degToRad(26)) }, uCosInner: { value: Math.cos(THREE.MathUtils.degToRad(13)) },
    };
    this.dust = new THREE.Points(dg, new THREE.ShaderMaterial({ uniforms: this.dustU, vertexShader: dustVS, fragmentShader: dustFS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.dust.frustumCulled = false; this.dust.renderOrder = 5;
    scene.add(this.dust);
    this.applyQuality();
    g.events.on('settingsChanged', ({ key }) => { if (key === 'quality') this.applyQuality(); });
  }

  applyQuality() {
    const qn = this.game.settings.quality, n = DUST[qn] ?? DUST.medium;
    this.dust.geometry.setDrawRange(0, n);
    this.dust.visible = n > 0;
    this.low = qn === 'low';
  }

  // ------------------------------------------------------------------ audio (built lazily once audio is ready)
  buildAudio() {
    const a = this.game.audio; if (!a?.ready || !a.bufs || a.offline) return;
    this.audioBuilt = true;
    const ctx = a.ctx;
    for (const v of this.vents) {
      const src = ctx.createBufferSource(); src.buffer = a.bufs.white; src.loop = true;
      const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 2600; hp.Q.value = 0.5;
      const bp = ctx.createBiquadFilter(); bp.type = 'peaking'; bp.frequency.value = 5200; bp.gain.value = 6; bp.Q.value = 1.2;
      const gn = ctx.createGain(); gn.gain.value = 0;
      const pan = a.makePanner(1.5, 1.3, 30); a.setPannerPos(pan, v.x, v.y, v.z, false);
      src.connect(hp); hp.connect(bp); bp.connect(gn); gn.connect(pan); pan.connect(a.ambBus);
      const wet = ctx.createGain(); wet.gain.value = 0.25; gn.connect(wet); wet.connect(a.reverbSend);
      src.start(ctx.currentTime, Math.random() * 2);
      v.gain = gn.gain;
    }
  }

  // ------------------------------------------------------------------ per frame (playing only)
  update(dt) {
    const g = this.game, P = g.player; if (!P) return;
    this.t += dt;
    if (!this.audioBuilt) this.buildAudio();
    const a = g.audio, audioOn = a?.ready && a.ctx?.state === 'running';
    this.scaleU.value = (g.renderer.domElement.height || 540) * g.camera.projectionMatrix.elements[5] * 0.5;
    const px = P.position.x, pz = P.position.z;
    const fl = P.flashlight, flOn = fl && fl.intensity > 0.5 ? Math.min(1, fl.intensity / 38) : 0;
    const fwd = P.forward, eye = P.eye;

    // --- drips
    for (const s of this.spots) {
      s.timer -= dt;
      if (s.timer > 0) continue;
      s.timer = 1.8 + Math.random() * 4;
      const d2 = (s.x - px) ** 2 + (s.z - pz) ** 2;
      if (d2 > 26 * 26) continue;
      this.spawnDrop(s.x + (Math.random() - 0.5) * 0.2, s.z + (Math.random() - 0.5) * 0.2);
    }
    // --- vents: bursts of hiss with puffs
    for (const v of this.vents) {
      v.timer -= dt;
      const d2 = (v.x - px) ** 2 + (v.z - pz) ** 2;
      if (v.burst > 0) {
        v.burst -= dt;
        if (d2 < 30 * 30) {
          v.emit -= dt;
          if (v.emit <= 0) { v.emit = this.low ? 0.2 : 0.11; this.spawnPuff(v); }
        }
        if (v.burst <= 0 && v.gain && audioOn) v.gain.setTargetAtTime(0, a.ctx.currentTime, 0.25);
      } else if (v.timer <= 0) {
        v.timer = 5 + Math.random() * 9;
        v.burst = 1.2 + Math.random() * 2.6;
        if (v.gain && audioOn) {
          const t = a.ctx.currentTime;
          v.gain.cancelScheduledValues(t); v.gain.setValueAtTime(0, t); v.gain.linearRampToValueAtTime(0.11, t + 0.06); v.gain.setTargetAtTime(0.07, t + 0.1, 0.4);
        }
      }
      // how lit is the vent: flashlight pointing at it, or a lamp nearby (cheap estimate)
      const lx = v.x - eye.x, ly = v.y - eye.y, lz = v.z - eye.z, ld = Math.hypot(lx, ly, lz) || 1;
      const beam = flOn * Math.max(0, ((lx * fwd.x + ly * fwd.y + lz * fwd.z) / ld - 0.82) / 0.18) / (1 + ld * ld * 0.02);
      v.light = 0.25 + Math.min(1.5, beam * 2.5);
    }
    this.stepPool(this.drops, dt, true);
    this.stepPool(this.steam, dt, false);

    // --- dust
    if (this.dust.visible) {
      const u = this.dustU;
      u.uTime.value = this.t % 1000;
      g.camera.getWorldPosition(u.uCam.value);
      fl.getWorldPosition(u.uLightPos.value);
      fl.target.getWorldPosition(this._w);
      u.uLightDir.value.copy(this._w).sub(u.uLightPos.value).normalize();
      u.uOn.value += ((P.isHidden ? 0 : flOn) - u.uOn.value) * Math.min(1, dt * 12);
    }
  }

  spawnDrop(x, z) {
    const u = this.drops.userData, i = u.next; u.next = (i + 1) % u.n;
    const p = this.drops.geometry.attributes.position.array;
    p[i * 3] = x; p[i * 3 + 1] = (this.game.world?.H || 3.2) - 0.05; p[i * 3 + 2] = z;
    u.vel[i * 3] = 0; u.vel[i * 3 + 1] = 0; u.vel[i * 3 + 2] = 0;
    u.life[i] = 2; u.age[i] = 0; u.kind[i] = 0; u.base[i] = 0.025;
  }

  splash(x, z) {
    const u = this.drops.userData, p = this.drops.geometry.attributes.position.array, n = this.low ? 3 : 6;
    for (let k = 0; k < n; k++) {
      const i = u.next; u.next = (i + 1) % u.n;
      const a = Math.random() * Math.PI * 2, s = 0.3 + Math.random() * 0.5;
      p[i * 3] = x; p[i * 3 + 1] = 0.03; p[i * 3 + 2] = z;
      u.vel[i * 3] = Math.cos(a) * s; u.vel[i * 3 + 1] = 0.9 + Math.random() * 0.7; u.vel[i * 3 + 2] = Math.sin(a) * s;
      u.life[i] = 0.35 + Math.random() * 0.15; u.age[i] = 0; u.kind[i] = 1; u.base[i] = 0.015;
    }
    const a = this.game.audio;
    if (a?.ready) a.playSfx('drip', { x, y: 0.1, z });
  }

  spawnPuff(v) {
    const u = this.steam.userData, i = u.next; u.next = (i + 1) % u.n;
    const p = this.steam.geometry.attributes.position.array;
    p[i * 3] = v.x + v.nx * 0.12; p[i * 3 + 1] = v.y; p[i * 3 + 2] = v.z + v.nz * 0.12;
    const s = 1.1 + Math.random() * 0.6, sx = (Math.random() - 0.5) * 0.3;
    u.vel[i * 3] = v.nx * s + v.nz * sx; u.vel[i * 3 + 1] = 0.15 + Math.random() * 0.25; u.vel[i * 3 + 2] = v.nz * s - v.nx * sx;
    u.life[i] = 1.4 + Math.random() * 0.8; u.age[i] = 0; u.kind[i] = 2; u.base[i] = v.light;
  }

  stepPool(pts, dt, drops) {
    const u = pts.userData, n = u.n, A = pts.geometry.attributes;
    const p = A.position.array, c = A.color.array, sz = A.aSize.array;
    let any = false;
    for (let i = 0; i < n; i++) {
      if (u.life[i] <= 0) { if (sz[i] !== 0) { sz[i] = 0; any = true; } continue; }
      any = true;
      u.age[i] += dt; u.life[i] -= dt;
      const j = i * 3;
      if (drops) {
        if (u.kind[i] === 0) { // falling drop: accelerate, splash at the floor
          u.vel[j + 1] -= GRAV * dt; p[j + 1] += u.vel[j + 1] * dt;
          if (p[j + 1] <= 0.02) { u.life[i] = 0; sz[i] = 0; this.splash(p[j], p[j + 2]); continue; }
          sz[i] = 0.025; c[j] = 0.10; c[j + 1] = 0.12; c[j + 2] = 0.13;
        } else {               // splash droplet
          u.vel[j + 1] -= GRAV * dt;
          p[j] += u.vel[j] * dt; p[j + 1] = Math.max(0.01, p[j + 1] + u.vel[j + 1] * dt); p[j + 2] += u.vel[j + 2] * dt;
          const k = Math.max(0, u.life[i] / 0.5) * 0.14;
          sz[i] = 0.016; c[j] = k; c[j + 1] = k * 1.1; c[j + 2] = k * 1.2;
        }
      } else {                 // steam puff: slows, rises, grows, fades
        const drag = Math.exp(-dt * 1.6);
        u.vel[j] *= drag; u.vel[j + 2] *= drag; u.vel[j + 1] += dt * 0.25;
        p[j] += u.vel[j] * dt; p[j + 1] += u.vel[j + 1] * dt; p[j + 2] += u.vel[j + 2] * dt;
        const age = u.age[i], tot = age + u.life[i], k = Math.sin(Math.PI * Math.min(1, age / tot));
        sz[i] = 0.2 + age * 0.45;
        const b = 0.03 * k * u.base[i];
        c[j] = b; c[j + 1] = b; c[j + 2] = b * 1.05;
      }
    }
    if (any) { A.position.needsUpdate = true; A.color.needsUpdate = true; A.aSize.needsUpdate = true; }
  }
}

function mulberry(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
