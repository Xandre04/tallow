// Sanity meter. Drains in darkness (flashlight off and no lit lamp nearby), when the Tallow Man is close or in view,
// and in steps after scares; recovers slowly in light. Low sanity drives:
//   - post FX (render/post.js reads `fx`: mad 0..1 wobble/desaturation/aberration, ghost {x, y, a} false shape),
//   - audio distortion (low-pass + warble on the game bus, tinnitus ring, faint false footsteps behind you),
//   - a guttering candle in the HUD (no number).
// Exposes game.sanity (0..1, 1 = calm) and emits 'sanity' {value, level, prev, dir} when crossing LEVELS.
// Effects are capped (MAX_MAD) so the game stays playable at 0.
import * as THREE from 'three';
import { getSaves } from '../core/saves.js';

const LEVELS = [0.75, 0.5, 0.25, 0.1];   // event thresholds; level = number of thresholds below current value
const HYST = 0.03;
const DRAIN_DARK = 1 / 110;              // full -> empty in ~2 min of darkness
const DRAIN_NEAR = 1 / 40;               // monster adjacent (scaled by proximity)
const DRAIN_SEEN = 1 / 30;               // monster in view with line of sight
const RECOVER_LIGHT = 1 / 150;           // slow recovery in light
const MAX_MAD = 0.85;                    // cap on effect strength
const SCARE_HIT = { glimpse: 0.12, slam: 0.08, blackout: 0.1, knock: 0.1, lampBurst: 0.06, apparition: 0.15, surge: 0.12 };
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const _v = new THREE.Vector3();

export class Sanity {
  constructor(game) {
    this.game = game;
    this.value = 1;
    this.level = 0;
    this.lit = true; this.litTimer = 0;
    this.seen = false;
    this.fx = { mad: 0, ghost: { x: 0, y: 0, a: 0 } };
    this.ghostT = 0; this.ghostTimer = 14; this.ghostDur = 0;
    this.stepTimer = 12; this.stepSeq = 0; this.stepGap = 0; this.stepPos = { x: 0, y: 0, z: 0 };
    this.audioFx = null;
    game.sanity = 1;
    // wax-press save: the value; hallucinations in progress are dropped on restore
    getSaves(game).register('sanity', {
      save: () => ({ value: this.value }),
      restore: (d) => { this.ghostDur = 0; this.fx.ghost.a = 0; this.fx.mad = 0; this.stepSeq = 0; this.ghostTimer = 14; this.stepTimer = 12; this.set(d.value); },
    });
  }

  init() {
    const { events } = this.game;
    events.on('scare', ({ kind }) => { if (kind !== 'death') this.hit(SCARE_HIT[kind] ?? 0.08); });
    events.on('enemySpotted', () => this.hit(0.1));
    events.on('lampDecay', () => this.hit(0.03));
    events.on('stateChanged', ({ state }) => { if (state === 'menu') this.set(1); });
    this.buildHud();
  }

  hit(amount) { this.set(this.value - amount); }

  /** Set sanity directly (debug / scripted). */
  set(v) {
    this.value = clamp01(v);
    this.game.sanity = this.value;
    this.checkLevel();
  }

  checkLevel() {
    // level = how many thresholds we are below, with hysteresis on the way back up
    const v = this.value;
    let lvl = this.level;
    while (lvl < LEVELS.length && v < LEVELS[lvl]) lvl++;
    while (lvl > 0 && v > LEVELS[lvl - 1] + HYST) lvl--;
    if (lvl !== this.level) {
      const prev = this.level; this.level = lvl;
      this.game.events.emit('sanity', { value: v, level: lvl, prev, dir: lvl > prev ? 'down' : 'up' });
    }
  }

  /** Is the player standing in light? (flashlight on, or a lit lamp within ~6.5 m in line of sight) */
  computeLit() {
    const g = this.game, P = g.player;
    if (P.flashlightOn && !P.isHidden) return true;
    const ls = g.world?.lampSys; if (!ls || ls.blackout > 0) return false;
    const px = P.position.x, pz = P.position.z;
    for (const l of ls.lamps) {
      if (l.pattern === 'dead' || l.f < 0.3) continue;
      const dx = l.x - px, dz = l.z - pz;
      if (dx * dx + dz * dz > 6.5 * 6.5) continue;
      if (g.grid.hasLineOfSight(px, pz, l.x, l.z)) return true;
    }
    return false;
  }

  update(dt) {
    const g = this.game, P = g.player, E = g.enemy;
    if (!P) return;
    this.litTimer -= dt;
    if (this.litTimer <= 0) {
      this.litTimer = 0.25;
      this.lit = this.computeLit();
      // monster in view: inside the view cone (~70 deg wide), < 22 m, line of sight
      this.seen = false;
      if (E && E.enabled !== false && (E.distanceToPlayer ?? 99) < 22 && !P.isHidden) {
        _v.set(E.position.x - P.eye.x, 1.4 - P.eye.y, E.position.z - P.eye.z).normalize();
        if (_v.dot(P.forward) > 0.8 && g.grid.hasLineOfSight(P.position.x, P.position.z, E.position.x, E.position.z)) this.seen = true;
      }
    }
    const d = E && E.enabled !== false ? (E.distanceToPlayer ?? 99) : 99;
    const near = clamp01((12 - d) / 10);
    let rate = 0;
    if (!this.lit) rate -= DRAIN_DARK;
    rate -= DRAIN_NEAR * near;
    if (this.seen) rate -= DRAIN_SEEN;
    if (rate === 0 && this.lit) rate = RECOVER_LIGHT * (P.isHidden ? 0.5 : 1);
    if (rate !== 0) this.set(this.value + rate * dt);
    this.updateFx(dt);
    this.updateFalseSteps(dt);
  }

  // ---- visual effect drive (post.js reads this.fx) ----
  updateFx(dt) {
    const ins = 1 - this.value;
    // nothing above 70 %, ramps up below, capped
    const target = Math.min(MAX_MAD, Math.pow(clamp01((ins - 0.3) / 0.7), 1.3));
    this.fx.mad += (target - this.fx.mad) * (1 - Math.exp(-dt * 1.5));
    // brief false shapes at the edge of the view below ~40 %
    const gh = this.fx.ghost;
    if (this.ghostDur > 0) {
      this.ghostT += dt;
      const k = this.ghostT / this.ghostDur;
      gh.a = k >= 1 ? 0 : Math.sin(Math.PI * k) * 0.9;
      if (k >= 1) this.ghostDur = 0;
    } else if (this.value < 0.4) {
      this.ghostTimer -= dt * (1 + (0.4 - this.value) * 3);
      if (this.ghostTimer <= 0) this.spawnGhost();
    }
    this.updateHud();
  }

  spawnGhost() {
    this.ghostTimer = 9 + Math.random() * 14;
    this.ghostDur = 0.35 + Math.random() * 0.35;
    this.ghostT = 0;
    const side = Math.random() < 0.5 ? -1 : 1;
    this.fx.ghost.x = 0.5 + side * (0.36 + Math.random() * 0.08);
    this.fx.ghost.y = 0.42 + Math.random() * 0.12;
  }

  // ---- audio: low-pass + warble chain on the game bus, ringing, false footsteps ----
  ensureAudio() {
    const a = this.game.audio;
    if (this.audioFx || !a?.ready || !a.gameBus || !a.master || a.offline) return this.audioFx;
    const ctx = a.ctx;
    try {
      // gameBus -> lowpass -> warble delay -> master  (gameBus only fed master before)
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 20000; lp.Q.value = 0.5;
      const dl = ctx.createDelay(0.05); dl.delayTime.value = 0.012;
      const lfo = ctx.createOscillator(); lfo.type = 'sine'; lfo.frequency.value = 0.35;
      const depth = ctx.createGain(); depth.gain.value = 0;
      lfo.connect(depth); depth.connect(dl.delayTime); lfo.start();
      // the breath-hold muffle (src/audio/breathing.js) may already sit between gameBus and master: chain after it
      const src = a.breathing?.muffle || a.gameBus;
      src.disconnect();
      src.connect(lp); lp.connect(dl); dl.connect(a.master);
      // tinnitus ring (bypasses the low-pass)
      const ring = ctx.createGain(); ring.gain.value = 0; ring.connect(a.master);
      const o1 = ctx.createOscillator(); o1.frequency.value = 3520; o1.connect(ring); o1.start();
      const o2 = ctx.createOscillator(); o2.frequency.value = 3527; o2.connect(ring); o2.start();
      this.audioFx = { lp, dl, lfo, depth, ring };
    } catch (e) { console.warn('sanity audio', e); this.audioFx = null; }
    return this.audioFx;
  }

  /** Called every frame (also outside 'playing') from main so pauses relax the effect. */
  updateAudio() {
    const fx = this.ensureAudio(); if (!fx) return;
    const ctx = this.game.audio.ctx, t = ctx.currentTime;
    const playing = this.game.state === 'playing';
    const m = playing ? this.fx.mad : 0;
    fx.lp.frequency.setTargetAtTime(20000 * Math.pow(0.06, m), t, 0.3);       // 20 kHz -> ~1.6 kHz at the cap
    fx.depth.gain.setTargetAtTime(0.0035 * m, t, 0.4);                        // ~ +-0.3 % pitch wobble at the cap
    fx.lfo.frequency.setTargetAtTime(0.25 + 0.5 * m, t, 0.5);
    fx.ring.gain.setTargetAtTime(m > 0.45 ? 0.006 * (m - 0.45) / 0.55 : 0, t, 0.8);
  }

  updateFalseSteps(dt) {
    const a = this.game.audio; if (!a?.ready) return;
    if (this.stepSeq > 0) {
      this.stepGap -= dt;
      if (this.stepGap <= 0) {
        this.stepGap = 0.55 + Math.random() * 0.12; this.stepSeq--;
        a.playSfx('footstep', this.stepPos, { kind: 'crouch', surface: 'tile', foot: this.stepSeq & 1 });
      }
      return;
    }
    if (this.value > 0.35) return;
    this.stepTimer -= dt;
    if (this.stepTimer > 0) return;
    this.stepTimer = 14 + Math.random() * 18;
    // 2-4 soft steps 4-7 m behind the player
    const P = this.game.player, f = P.forward, fl = Math.hypot(f.x, f.z) || 1, d = 4 + Math.random() * 3, s = (Math.random() - 0.5) * 3;
    this.stepPos.x = P.position.x - f.x / fl * d + (-f.z / fl) * s;
    this.stepPos.z = P.position.z - f.z / fl * d + (f.x / fl) * s;
    this.stepPos.y = 0.1;
    this.stepSeq = 2 + Math.floor(Math.random() * 3); this.stepGap = 0;
  }

  // ---- HUD: a small candle whose flame gutters and shrinks as sanity drops ----
  buildHud() {
    const hud = document.getElementById('hud'); if (!hud) return;
    if (!document.getElementById('sanity-style')) {
      const st = document.createElement('style'); st.id = 'sanity-style';
      st.textContent = `
#hud-sanity { position: absolute; left: clamp(14px, 2.4vw, 32px); bottom: calc(clamp(14px, 3vh, 32px) + 44px); width: 22px; height: 44px; opacity: .8; pointer-events: none; }
#hud-sanity svg { width: 100%; height: 100%; display: block; overflow: visible; }
#hud-sanity .flame { transform-origin: 11px 17px; animation: sanity-flick var(--fs, 2.4s) infinite ease-in-out; }
#hud-sanity .halo { transition: opacity .6s; }
@keyframes sanity-flick { 0%,100% { transform: scale(var(--fz,1)) skewX(0deg); } 30% { transform: scale(calc(var(--fz,1) * .92)) skewX(var(--sk, 2deg)); } 60% { transform: scale(calc(var(--fz,1) * 1.04)) skewX(calc(var(--sk, 2deg) * -1)); } 80% { transform: scale(calc(var(--fz,1) * .7)) skewX(0deg); } }`;
      document.head.appendChild(st);
    }
    const el = document.createElement('div'); el.id = 'hud-sanity';
    el.innerHTML = `<svg viewBox="0 0 22 44" aria-hidden="true">
<circle class="halo" cx="11" cy="12" r="10" fill="rgba(255,196,110,.10)"/>
<path class="flame" d="M11 3 C14 8 15 11 13.6 14.6 C12.8 16.6 9.2 16.6 8.4 14.6 C7 11 8.5 7.5 11 3 Z" fill="#f3c776"/>
<line x1="11" y1="15" x2="11" y2="19" stroke="#2a2018" stroke-width="1"/>
<path class="body" d="M6.5 19 H15.5 V41 H6.5 Z M6.5 19 C7 22 8 23 8 25 V28" fill="#cfc4a4" stroke="#8f8466" stroke-width=".6"/>
<path d="M4 41 H18 V43 H4 Z" fill="#5f5848"/></svg>`;
    hud.appendChild(el);
    this.hudEl = el; this.hudFlame = el.querySelector('.flame'); this.hudHalo = el.querySelector('.halo');
    this.hudBody = el.querySelector('.body'); this.hudLast = -1;
  }

  updateHud() {
    if (!this.hudEl) return;
    const q = Math.round(this.value * 40) / 40; // update DOM only on visible change
    if (q === this.hudLast) return;
    this.hudLast = q;
    const s = this.hudEl.style;
    s.setProperty('--fz', (0.35 + 0.65 * q).toFixed(2));
    s.setProperty('--fs', (0.35 + 2.2 * q).toFixed(2) + 's');
    s.setProperty('--sk', (2 + (1 - q) * 9).toFixed(1) + 'deg');
    this.hudHalo.style.opacity = (q * q).toFixed(2);
    this.hudFlame.setAttribute('fill', q > 0.5 ? '#f3c776' : q > 0.25 ? '#d99a52' : '#8a6aa0');
    // the candle burns down a little as sanity falls
    const top = 19 + (1 - q) * 9;
    this.hudBody.setAttribute('d', `M6.5 ${top} H15.5 V41 H6.5 Z`);
    this.hudFlame.parentNode && (this.hudFlame.style.translate = `0 ${(top - 19).toFixed(1)}px`);
    this.hudEl.querySelector('line').setAttribute('transform', `translate(0 ${(top - 19).toFixed(1)})`);
    this.hudHalo.setAttribute('cy', (12 + top - 19).toFixed(1));
  }
}
