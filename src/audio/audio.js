// TALLOW — procedural Web Audio: ambience, footsteps, breathing, heartbeat, the Tallow Man's voice, SFX.
// See DESIGN.md "Audio". Nothing is loaded from files; buffers (noise, reverb IR) are generated once in init().
//
// Graph:
//   [loops / one-shots] -> amb|player|sfx|enemy buses -> gameBus (state ducking) -> master (volume) -> compressor -> out
//   every voice also feeds reverbSend -> convolver (2.5 s dark concrete IR) -> reverbReturn -> gameBus
//   uiBus and postBus (death ringing) bypass gameBus, so they are never ducked.
//   enemy: enemyMix -> muffle (lowpass when no line of sight) -> HRTF panner -> gameBus (+ wet send)
import { Synth, makeNoiseBuffers, makeImpulse, makeDriveCurve } from './synth.js';
import { SFX } from './sfx.js';
import { Breathing } from './breathing.js';

const VOICE_CAP = 24;
const R = Math.random;
const rr = (a, b) => a + (b - a) * R();
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

// Enemy voice character per state: [mix level, crackle grains/s, groan pitch Hz, groan level, wobble Hz]
const ENEMY_STATE = {
  patrol:      [0.55, 18, 62, 0.45, 0.18],
  investigate: [0.7, 28, 70, 0.55, 0.3],
  search:      [0.7, 28, 68, 0.55, 0.3],
  chase:       [1.0, 70, 96, 1.0, 0.9],
};

export class AudioSystem {
  constructor(game) {
    this.game = game;
    this.ctx = null;
    this.ready = false;
    this.voices = [];          // active one-shots: {end, prio, out, panner}
    this.lastState = null;
    this.deathPlayedAt = -99;
    this.offline = false;
    // Timers (game seconds) and smoothed values used by update().
    this.ambTimer = rr(4, 8);
    this.driftTimer = 0;
    this.creakTimer = 2;
    this.losTimer = 0;
    this.enemyLos = true;
    this.firstLos = false;
    this.enemyStepAcc = 0;
    this.lastEnemyX = NaN; this.lastEnemyZ = NaN;
    this.enemySpeed = 0;
    this.sniffTimer = 2;
    this.exertion = 0;
    this.nextBreath = 0;
    this.nextBeat = 0;
    this.nextGrain = 0;
    this.liftPos = null;

    // Events: subscribed now (cheap), every handler is a no-op until init() has built the graph.
    const on = (n, fn) => game.events?.on?.(n, (p) => { if (this.ready) fn(p || {}); });
    on('footstep', (p) => this.footstep(p.kind, p.surface));
    on('flashlight', (p) => this.playSfx(p.empty ? 'flashlightDead' : p.on ? 'flashlightOn' : 'flashlightOff'));
    on('flashlightEmpty', () => this.playSfx('flashlightDying'));
    on('pickup', (p) => { if (SFX[p.kind]) this.playSfx(p.kind); });
    on('fusesComplete', () => this.playSfx('fusesComplete', this.getLiftPos()));
    on('hide', (p) => { if (!p.locker?.kind) this.playSfx(p.hidden ? 'lockerClose' : 'lockerOpen'); }); // tables/vents: breathing.js
    on('scare', (p) => this.onScare(p));
    on('enemySpotted', () => this.playSfx('chase'));
    on('playerDied', () => this.playDeath());
    on('playerWon', () => { if (!this.game.escape?.motor) this.playSfx('win'); }); // the ride already played it
    on('settingsChanged', (p) => { if (p.key === 'volume') this.applyVolume(); });

    // Belt and braces for the autoplay policy: any gesture on the page initialises / resumes audio
    // (main also calls init() from start()/resume()). This lets the menu drone start on the first click.
    if (typeof window !== 'undefined') {
      this._onGesture = () => {
        this.init();
        if (this.ctx && this.ctx.state === 'running') {
          window.removeEventListener('pointerdown', this._onGesture, true);
          window.removeEventListener('keydown', this._onGesture, true);
        }
      };
      window.addEventListener('pointerdown', this._onGesture, true);
      window.addEventListener('keydown', this._onGesture, true);
    }
  }

  /**
   * Create the AudioContext and the whole graph. Idempotent; resumes a suspended context.
   * `ctxOverride` / `opts.loops=false` are test hooks (OfflineAudioContext rendering).
   */
  init(ctxOverride, opts = {}) {
    if (this.ctx) {
      if (this.ctx.state === 'suspended' && !this.offline) this.ctx.resume().catch(() => {});
      return;
    }
    let ctx = ctxOverride || null;
    if (!ctx) {
      const AC = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
      if (!AC) return;
      try { ctx = new AC({ latencyHint: 'interactive' }); } catch { return; }
    }
    this.ctx = ctx;
    this.offline = typeof OfflineAudioContext !== 'undefined' && ctx instanceof OfflineAudioContext;
    if (ctx.state === 'suspended' && !this.offline) ctx.resume().catch(() => {});

    this.bufs = makeNoiseBuffers(ctx);
    this.synth = new Synth(ctx, this.bufs, makeDriveCurve(5));
    this.buildGraph();
    if (opts.loops !== false) this.buildLoops();
    if (opts.loops !== false) this.breathing = new Breathing(this); // procedural breathing, breath-hold muffle, hiding sfx
    this.applyVolume();
    this.lastState = null;
    this.ready = true;
  }

  buildGraph() {
    const ctx = this.ctx;
    const g = (v, dest) => { const n = ctx.createGain(); n.gain.value = v; if (dest) n.connect(dest); return n; };
    const comp = this.compressor = ctx.createDynamicsCompressor();
    comp.threshold.value = -12; comp.knee.value = 6; comp.ratio.value = 6; comp.attack.value = 0.002; comp.release.value = 0.2;
    // Chrome's compressor adds ~6 dB auto makeup gain with these settings: trim it back so quiet sounds pass at
    // unity and loud stacks are held near -5 dBFS.
    this.out = g(0.5, ctx.destination);
    comp.connect(this.out);
    this.master = g(0, comp);
    this.gameBus = g(1, this.master);
    this.uiBus = g(0.8, this.master);
    this.postBus = g(1, this.master);
    this.ambBus = g(1, this.gameBus);
    this.playerBus = g(1, this.gameBus);
    this.sfxBus = g(1, this.gameBus);
    // shared reverb on a send bus
    this.reverbSend = g(1);
    const conv = this.convolver = ctx.createConvolver();
    conv.normalize = false;
    conv.buffer = makeImpulse(ctx, 2.5, 2.8);
    const revLp = ctx.createBiquadFilter(); revLp.type = 'lowpass'; revLp.frequency.value = 3200;
    this.reverbSend.connect(revLp); revLp.connect(conv);
    this.reverbReturn = g(0.55, this.gameBus);
    conv.connect(this.reverbReturn);
  }

  makePanner(ref = 2, rolloff = 1.4, max = 40) {
    const p = this.ctx.createPanner();
    p.panningModel = 'HRTF'; p.distanceModel = 'inverse';
    p.refDistance = ref; p.rolloffFactor = rolloff; p.maxDistance = max;
    return p;
  }

  setPannerPos(p, x, y, z, smooth) {
    if (p.positionX) {
      if (smooth) {
        const t = this.ctx.currentTime;
        p.positionX.setTargetAtTime(x, t, 0.04); p.positionY.setTargetAtTime(y, t, 0.04); p.positionZ.setTargetAtTime(z, t, 0.04);
      } else { p.positionX.value = x; p.positionY.value = y; p.positionZ.value = z; }
    } else p.setPosition(x, y, z);
  }

  buildLoops() {
    const ctx = this.ctx, t = ctx.currentTime, bufs = this.bufs;
    const g = (v, dest) => { const n = ctx.createGain(); n.gain.value = v; if (dest) n.connect(dest); return n; };
    const f = (type, freq, Q, dest) => { const n = ctx.createBiquadFilter(); n.type = type; n.frequency.value = freq; n.Q.value = Q; if (dest) n.connect(dest); return n; };
    const osc = (type, freq, dest, detune = 0) => { const o = ctx.createOscillator(); o.type = type; o.frequency.value = freq; o.detune.value = detune; if (dest) o.connect(dest); o.start(t); return o; };
    const loop = (buf, dest, rate = 1) => { const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true; s.playbackRate.value = rate; s.connect(dest); s.start(t, R() * 2); return s; };
    const L = this.loops = {};

    // ---- ambience: detuned low drone + room tone + slowly wandering filtered noise
    L.drone = g(0.2, this.ambBus);
    const droneLp = f('lowpass', 150, 1.4, L.drone);
    const droneMix = g(0.25, droneLp);
    osc('sawtooth', 41.2, droneMix); osc('sawtooth', 41.2, droneMix, 9); osc('triangle', 61.7, droneMix, -6); osc('sine', 30.9, g(0.35, droneLp));
    osc('sine', 0.045, g(45, droneLp.frequency)); // slow filter breathing
    droneMix.connect(g(0.07, this.reverbSend));
    L.room = g(0.22, this.ambBus);
    loop(bufs.brown, f('lowpass', 260, 0.7, L.room));
    L.wanderGain = g(0.025, this.ambBus);
    L.wanderBp = f('bandpass', 400, 3.5, L.wanderGain);
    loop(bufs.pink, L.wanderBp, 0.9);
    L.wanderBp.connect(g(0.4, this.reverbSend));
    osc('sine', 0.11, g(0.012, L.wanderGain.gain));

    // ---- breathing: noise through a breath formant, gain envelope scheduled per breath, tremolo when shaky
    L.breathGain = g(0, null);
    L.breathTrem = g(1, this.playerBus);
    L.breathGain.connect(L.breathTrem);
    L.breathGain.connect(g(0.12, this.reverbSend));
    L.breathBp = f('bandpass', 1000, 0.9, L.breathGain);
    loop(bufs.pink, f('highpass', 250, 0.7, L.breathBp));
    L.tremDepth = g(0, L.breathTrem.gain);
    osc('sine', 7.5, L.tremDepth);

    // ---- heartbeat: two persistent sines, gain + pitch scheduled per beat
    L.hbGain = g(0, f('lowpass', 220, 0.7, this.playerBus));
    L.hbOsc = osc('sine', 55, L.hbGain);
    L.hbOsc2 = osc('sine', 110, g(0.35, L.hbGain));

    // ---- the Tallow Man: one positional chain, its continuous voice + its footsteps/sniffs go into enemyMix
    L.enemyMix = g(0, null);
    L.enemyMuffle = f('lowpass', 16000, 0.7, null);
    L.enemyMix.connect(L.enemyMuffle);
    L.enemyPanner = this.makePanner(2, 1.4, 40);
    L.enemyMuffle.connect(L.enemyPanner); L.enemyPanner.connect(this.gameBus);
    L.enemyMuffle.connect(g(0.35, this.reverbSend));
    // wet crackle: noise -> bandpass, gain spiked by scheduled grains
    L.crackleGain = g(0, L.enemyMix);
    L.crackleBp = f('bandpass', 2400, 2.5, L.crackleGain);
    loop(bufs.white, L.crackleBp);
    L.squelchGain = g(0, L.enemyMix);
    L.squelchBp = f('bandpass', 650, 4, L.squelchGain);
    loop(bufs.pink, L.squelchBp, 0.8);
    // creak: stick-slip pulses through resonances, swelled now and then
    L.creakGain = g(0, L.enemyMix);
    const cpre = g(1); cpre.connect(f('bandpass', 880, 14, L.creakGain)); cpre.connect(f('bandpass', 1370, 18, L.creakGain));
    L.creakOsc = osc('square', 22, cpre);
    // guttural groan: detuned saws through vocal-ish formants, slow pitch wobble
    L.groanGain = g(0, L.enemyMix);
    const gpre = g(0.35);
    gpre.connect(f('bandpass', 380, 5, L.groanGain)); gpre.connect(f('bandpass', 820, 7, g(0.6, L.groanGain))); gpre.connect(f('bandpass', 2300, 9, g(0.25, L.groanGain)));
    L.groanOsc = [osc('sawtooth', 62, gpre), osc('sawtooth', 62, gpre, 14)];
    L.wobble = osc('sine', 0.2, null);
    L.wobbleDepth = g(3);
    L.wobble.connect(L.wobbleDepth);
    for (const o of L.groanOsc) L.wobbleDepth.connect(o.frequency);
  }

  applyVolume() {
    if (!this.ctx) return;
    const v = clamp01(+(this.game.settings?.volume ?? 0.8));
    const target = v * v * 1.1; // perceptual curve
    if (!this.ready) this.master.gain.value = target; else this.ramp(this.master.gain, target, 0.05);
  }

  /** Smoothly move a param toward v (time constant tc), cancelling scheduled automation. */
  ramp(param, v, tc) {
    const t = this.ctx.currentTime;
    if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(t); else { param.cancelScheduledValues(t); param.setValueAtTime(param.value, t); }
    param.setTargetAtTime(v, t, tc);
  }

  getLiftPos() {
    if (this.liftPos) return this.liftPos;
    const grid = this.game.grid, e = grid?.findAll?.('E')?.[0];
    if (!e) return null;
    const w = grid.cellToWorld(e.x, e.z);
    return (this.liftPos = { x: w.x, y: 2.5, z: w.z });
  }

  // ------------------------------------------------------------------ one-shots
  /** Play a named one-shot (see sfx.js). pos {x, y?, z} makes it positional. Returns true if it played. */
  playSfx(name, pos, opt) {
    this.game.events?.emit('sfx', { name, pos }); // captions etc. (also when audio is unavailable)
    if (!this.ready) return false;
    const rec = SFX[name];
    if (!rec) return false;
    const bus = rec.bus === 'ui' ? this.uiBus : rec.bus === 'post' ? this.postBus : rec.bus === 'enemy' ? this.loops?.enemyMix : this.sfxBus;
    return this.voice(rec, bus || this.sfxBus, pos, opt);
  }

  voice(rec, bus, pos, opt) {
    const ctx = this.ctx, now = ctx.currentTime;
    if (ctx.state !== 'running' && !this.offline) return false;
    this.pruneVoices(now);
    if (this.voices.length >= VOICE_CAP) {
      // steal the oldest voice with lower or equal priority, else drop this one
      let idx = -1;
      for (let i = 0; i < this.voices.length; i++) if (this.voices[i].prio <= rec.prio) { idx = i; break; }
      if (idx < 0) return false;
      const v = this.voices[idx];
      this.ramp(v.out.gain, 0, 0.01);
      this.release(v, 0.08);
      this.voices.splice(idx, 1);
    }
    const out = ctx.createGain();
    let panner = null;
    if (pos) {
      panner = this.makePanner(rec.ref ?? 2, rec.rolloff ?? 1.2, 60);
      this.setPannerPos(panner, pos.x, pos.y ?? 1.2, pos.z, false);
      out.connect(panner); panner.connect(bus);
    } else out.connect(bus);
    let wet = rec.wet || 0;
    if (pos && this.game.camera) {
      const e = this.game.camera.matrixWorld.elements;
      const d = Math.hypot(pos.x - e[12], (pos.y ?? 1.2) - e[13], pos.z - e[14]);
      wet *= 1 / (1 + d * 0.05); // distant sounds: relatively more reverb, but quieter overall
    }
    if (wet > 0 && bus !== this.uiBus && bus !== this.postBus) {
      const w = ctx.createGain(); w.gain.value = wet; out.connect(w); w.connect(this.reverbSend);
      out._wet = w;
    }
    rec.build(this.synth, out, now + 0.005, opt);
    const v = { end: now + rec.dur, prio: rec.prio, out, panner };
    this.voices.push(v);
    this.release(v, rec.dur + 0.3);
    return true;
  }

  release(v, after) {
    if (this.offline) return; // wall-clock timers do not match offline render time
    setTimeout(() => { try { v.out.disconnect(); v.out._wet?.disconnect(); v.panner?.disconnect(); } catch { /* already gone */ } }, after * 1000);
  }

  pruneVoices(now) {
    const vs = this.voices; let j = 0;
    for (let i = 0; i < vs.length; i++) if (vs[i].end > now) vs[j++] = vs[i];
    vs.length = j;
  }

  footstep(kind = 'walk', surface = 'tile') {
    if (this.game.state !== 'playing') return;
    this.foot = this.foot ? 0 : 1;
    this.playSfx('footstep', null, { kind, surface, foot: this.foot });
  }

  onScare(p) {
    const k = p.kind;
    const at = (p.x !== undefined && p.z !== undefined) ? { x: p.x, y: p.y ?? 1.5, z: p.z } : null;
    if (k === 'knock') this.playSfx('knock', at);
    else if (k === 'lampBurst') this.playSfx('lampBurst', at);
    else if (k === 'apparition') this.playSfx('apparition', at);
    else if (k === 'surge') {
      this.playSfx('surge');
      if (at) setTimeout(() => this.playSfx('howl', at), 2600);
    }
    else if (k === 'gutter' || k === 'breath') this.playSfx(k, at);
    else if (k === 'glimpse') this.playSfx('glimpse');
    else if (k === 'blackout') this.playSfx('blackout');
    else if (k === 'death') this.playDeath();
    else if (k === 'slam') {
      let pos = null;
      if (p.x !== undefined && p.z !== undefined) pos = { x: p.x, y: 1.5, z: p.z };
      else {
        const pp = this.game.player?.position, a = R() * Math.PI * 2;
        if (pp) pos = { x: pp.x + Math.cos(a) * 22, y: 1.5, z: pp.z + Math.sin(a) * 22 };
      }
      this.playSfx('slam', pos);
    }
  }

  playDeath() {
    const now = this.ctx.currentTime;
    if (now - this.deathPlayedAt < 3) return;
    this.deathPlayedAt = now;
    this.playSfx('death');
    this.playSfx('ringing');
  }

  // ------------------------------------------------------------------ per frame
  update(dt) {
    if (!this.ready) return;
    const ctx = this.ctx, game = this.game;
    if (ctx.state !== 'running' && !this.offline) return;
    const now = ctx.currentTime;
    if (game.state !== this.lastState) { this.onState(game.state, this.lastState); this.lastState = game.state; }
    this.updateListener();
    if (!this.loops) return;
    const playing = game.state === 'playing' || game.state === 'paused' || game.state === 'note';
    this.updateAmbience(dt, now, game.state === 'playing');
    this.updateEnemy(dt, now, playing);
    this.updatePlayer(dt, now, playing);
  }

  onState(s, prev) {
    const now = this.ctx.currentTime;
    const L = this.loops;
    const set = (param, v, tc) => this.ramp(param, v, tc);
    switch (s) {
      case 'menu':
        set(this.gameBus.gain, 1, 0.3); set(this.ambBus.gain, 0.55, 0.8); set(this.playerBus.gain, 0, 0.1);
        break;
      case 'playing':
        set(this.gameBus.gain, 1, prev === 'paused' || prev === 'note' ? 0.12 : 0.4);
        set(this.ambBus.gain, 1, 1); set(this.playerBus.gain, 1, 0.2);
        break;
      case 'paused': case 'note':
        set(this.gameBus.gain, 0.2, 0.08);
        break;
      case 'dead': {
        // death sfx plays at full level, then everything fades to silence over 2 s
        const gb = this.gameBus.gain;
        gb.cancelScheduledValues(now); gb.setValueAtTime(1, now); gb.setValueAtTime(1, now + 1.3); gb.linearRampToValueAtTime(0, now + 3.3);
        set(this.playerBus.gain, 0, 0.08);
        if (L) set(L.enemyMix.gain, 0, 0.05);
        break;
      }
      case 'won': {
        set(this.playerBus.gain, 0, 0.6);
        if (L) set(L.enemyMix.gain, 0, 0.4);
        const ab = this.ambBus.gain;
        ab.cancelScheduledValues(now); ab.setValueAtTime(ab.value, now); ab.linearRampToValueAtTime(0, now + 6);
        const gb = this.gameBus.gain;
        gb.cancelScheduledValues(now); gb.setValueAtTime(1, now); gb.setValueAtTime(1, now + 8); gb.linearRampToValueAtTime(0, now + 10);
        break;
      }
    }
  }

  updateListener() {
    const cam = this.game.camera;
    if (!cam) return;
    const e = cam.matrixWorld.elements, L = this.ctx.listener;
    const px = e[12], py = e[13], pz = e[14];
    let fx = -e[8], fy = -e[9], fz = -e[10];
    const fl = Math.hypot(fx, fy, fz) || 1; fx /= fl; fy /= fl; fz /= fl;
    let ux = e[4], uy = e[5], uz = e[6];
    const ul = Math.hypot(ux, uy, uz) || 1; ux /= ul; uy /= ul; uz /= ul;
    if (L.positionX) {
      const t = this.ctx.currentTime, k = 0.015;
      L.positionX.setTargetAtTime(px, t, k); L.positionY.setTargetAtTime(py, t, k); L.positionZ.setTargetAtTime(pz, t, k);
      L.forwardX.setTargetAtTime(fx, t, k); L.forwardY.setTargetAtTime(fy, t, k); L.forwardZ.setTargetAtTime(fz, t, k);
      L.upX.setTargetAtTime(ux, t, k); L.upY.setTargetAtTime(uy, t, k); L.upZ.setTargetAtTime(uz, t, k);
    } else {
      L.setPosition?.(px, py, pz);
      L.setOrientation?.(fx, fy, fz, ux, uy, uz);
    }
  }

  updateAmbience(dt, now, playing) {
    const L = this.loops;
    this.driftTimer -= dt;
    if (this.driftTimer <= 0) { // slowly wandering filtered noise ("air moving through big rooms")
      this.driftTimer = rr(3, 7);
      L.wanderBp.frequency.setTargetAtTime(rr(180, 950), now, this.driftTimer * 0.4);
      L.wanderBp.Q.setTargetAtTime(rr(2, 6), now, this.driftTimer * 0.4);
    }
    if (!playing) return;
    this.ambTimer -= dt;
    if (this.ambTimer <= 0) {
      this.ambTimer = rr(6, 20);
      const pp = this.game.player?.position;
      if (!pp) return;
      const a = R() * Math.PI * 2, d = rr(8, 25);
      const r = R();
      const name = r < 0.34 ? 'drip' : r < 0.56 ? 'creak' : r < 0.72 ? 'groan' : r < 0.85 ? 'thud' : 'crackle';
      this.playSfx(name, { x: pp.x + Math.cos(a) * d, y: name === 'drip' || name === 'groan' ? rr(2, 3) : rr(0.3, 2), z: pp.z + Math.sin(a) * d });
    }
  }

  updateEnemy(dt, now, active) {
    const L = this.loops, game = this.game, en = game.enemy, pl = game.player;
    if (!en?.position || !pl?.position || this.game.state === 'dead' || this.game.state === 'won') return;
    const ex = en.position.x, ez = en.position.z;
    const dx = ex - pl.position.x, dz = ez - pl.position.z;
    const dist = Math.hypot(dx, dz);
    this.enemyDist = dist;
    const st = ENEMY_STATE[en.state] || ENEMY_STATE.patrol;
    const on = active && en.enabled !== false;
    // speed from position delta (smoothed); ignore teleports
    let moved = 0;
    if (!Number.isNaN(this.lastEnemyX)) moved = Math.hypot(ex - this.lastEnemyX, ez - this.lastEnemyZ);
    this.lastEnemyX = ex; this.lastEnemyZ = ez;
    if (moved > 3) moved = 0;
    if (dt > 0 && game.state === 'playing') this.enemySpeed += ((moved / dt) - this.enemySpeed) * Math.min(1, dt * 6);

    this.setPannerPos(L.enemyPanner, ex, 1.9, ez, true);
    const far = clamp01((48 - dist) / 14);
    L.enemyMix.gain.setTargetAtTime(on ? st[0] * far * (this.enemyLos ? 1 : 0.75) : 0, now, 0.25);
    if (!on || far <= 0) return;

    // muffle through walls (LOS checked a few times per second)
    this.losTimer -= dt;
    if (this.losTimer <= 0) {
      this.losTimer = 0.15;
      const los = game.grid?.hasLineOfSight ? game.grid.hasLineOfSight(pl.position.x, pl.position.z, ex, ez) : true;
      if (los !== this.enemyLos || this.firstLos !== true) {
        this.enemyLos = los; this.firstLos = true;
        L.enemyMuffle.frequency.setTargetAtTime(los ? 16000 : 520, now, 0.12);
      }
    }

    // groan: pitch / level / wobble per state
    const chase = en.state === 'chase';
    for (const o of L.groanOsc) o.frequency.setTargetAtTime(st[2], now, 0.6);
    L.wobble.frequency.setTargetAtTime(st[4], now, 0.5);
    L.wobbleDepth.gain.setTargetAtTime(chase ? 9 : 3.5, now, 0.5);
    // creak swells + groan phrases, re-rolled every ~1-3 s
    this.creakTimer -= dt;
    if (this.creakTimer <= 0) {
      this.creakTimer = chase ? rr(0.5, 1.4) : rr(1.2, 3.2);
      L.creakGain.gain.setTargetAtTime(R() < (chase ? 0.7 : 0.45) ? rr(0.04, 0.12) : 0, now, 0.3);
      L.creakOsc.frequency.setTargetAtTime(rr(14, chase ? 50 : 32), now, 0.4);
      L.groanGain.gain.setTargetAtTime(R() < 0.75 ? st[3] * rr(0.35, 0.6) : st[3] * 0.08, now, chase ? 0.25 : 0.7);
      L.squelchBp.frequency.setTargetAtTime(rr(450, 900), now, 0.3);
    }
    // granular wet crackle: schedule grains just ahead of the audio clock (automation only, no nodes)
    if (this.nextGrain < now) this.nextGrain = now;
    const horizon = now + 0.12, rate = st[1];
    let guard = 0;
    while (this.nextGrain < horizon && guard++ < 32) {
      const t = this.nextGrain, a = rr(0.05, 0.3) * (chase ? 1.3 : 1);
      L.crackleGain.gain.setValueAtTime(a, t); L.crackleGain.gain.setTargetAtTime(0, t + 0.002, 0.004);
      if (R() < 0.35) { L.squelchGain.gain.setValueAtTime(a * 0.8, t); L.squelchGain.gain.setTargetAtTime(0, t + 0.004, 0.02); }
      if (R() < 0.3) L.crackleBp.frequency.setValueAtTime(rr(1500, 4200), t);
      this.nextGrain += -Math.log(1 - R() * 0.98) / rate;
    }

    if (game.state !== 'playing') return;
    // its own heavy footsteps, synced to distance travelled
    const stride = chase ? 2.0 : 1.5;
    if (this.enemySpeed > 0.25) {
      this.enemyStepAcc += moved;
      if (this.enemyStepAcc >= stride) {
        this.enemyStepAcc = 0;
        this.playSfx('enemyStep', null, { level: chase ? 1 : 0.7 }); // enemy bus: follows it, muffled by walls
      }
    }
    // sniffing while hunting
    if (en.state === 'investigate' || en.state === 'search') {
      this.sniffTimer -= dt;
      if (this.sniffTimer <= 0) { this.sniffTimer = rr(1.5, 4); this.playSfx('sniff'); }
    }
  }

  updatePlayer(dt, now, active) {
    const L = this.loops, game = this.game, pl = game.player;
    if (!pl || !active) return;
    this.breathing?.update(dt, now);
    const en = game.enemy;
    const dist = this.enemyDist ?? 99;
    const enemyOn = en && en.enabled !== false;
    const playing = game.state === 'playing';
    // ---- breathing
    if (playing) {
      if (pl.isSprinting) this.exertion = Math.min(1, this.exertion + dt * 0.22);
      else this.exertion = Math.max(0, this.exertion - dt * 0.07);
    }
    const stam = pl.stamina ?? 1;
    let I = Math.max(stam < 0.3 ? 0.25 + (0.3 - stam) / 0.3 * 0.75 : 0, this.exertion * 0.9, pl.exhausted ? 1 : 0);
    const held = !!pl.isHidden && enemyOn && dist < 10;
    if (held) I = 0;
    L.tremDepth.gain.setTargetAtTime(held ? 0.55 : 0, now, 0.3);
    if (this.nextBreath < now - 1) this.nextBreath = now;
    if (!this.breathing && (I > 0.05 || held) && now >= this.nextBreath - 0.05) {
      const t = Math.max(this.nextBreath, now + 0.01);
      const period = held ? rr(3.4, 4.6) : 3.0 - 1.95 * I;
      const amp = held ? 0.07 : 0.07 + 0.25 * I;
      const inD = period * (held ? 0.5 : 0.38), gap = held ? 0.5 : 0.04, exD = period * (held ? 0.3 : 0.45);
      const gp = L.breathGain.gain, bf = L.breathBp.frequency;
      gp.setValueAtTime(0, t);
      gp.linearRampToValueAtTime(amp * 0.5, t + inD * 0.6);
      gp.linearRampToValueAtTime(0, t + inD);
      gp.setValueAtTime(0, t + inD + gap);
      gp.linearRampToValueAtTime(amp, t + inD + gap + exD * 0.22);
      gp.linearRampToValueAtTime(0, t + inD + gap + exD);
      bf.setValueAtTime(1500 + 700 * I, t);
      bf.setValueAtTime(held ? 600 : 750 + 200 * I, t + inD + gap);
      this.nextBreath = t + period;
    }
    // ---- heartbeat
    let h = enemyOn && playing ? clamp01((14 - dist) / 12) : 0;
    if (enemyOn && pl.isHidden && dist < 10) h = Math.max(h, 0.45 + (10 - dist) * 0.03);
    if (this.nextBeat < now - 0.5) this.nextBeat = now;
    if (h > 0.01 && now >= this.nextBeat - 0.06) {
      const t = Math.max(this.nextBeat, now + 0.01);
      const bpm = 60 + 90 * h, per = 60 / bpm, v = 0.2 + 0.45 * h;
      const gp = L.hbGain.gain, fq = L.hbOsc.frequency, fq2 = L.hbOsc2.frequency;
      const beat = (tt, a, f0, f1) => {
        gp.setValueAtTime(0, tt); gp.linearRampToValueAtTime(a, tt + 0.012); gp.setTargetAtTime(0, tt + 0.025, 0.05);
        fq.setValueAtTime(f0, tt); fq.exponentialRampToValueAtTime(f1, tt + 0.11);
        fq2.setValueAtTime(f0 * 2.1, tt); fq2.exponentialRampToValueAtTime(f1 * 2.1, tt + 0.11);
      };
      beat(t, v, 78, 44);
      beat(t + Math.min(0.3, per * 0.32), v * 0.7, 88, 50);
      this.nextBeat = t + per;
    }
  }
}
