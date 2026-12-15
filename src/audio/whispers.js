// STORY: whisper-like voices synthesized from noise shaped by formant filters (no samples, no speech API), plus the
// wax crackle / break sounds of the effigies. Positional (HRTF panners from AudioSystem), routed into the ducked sfx bus.
// A small director decides when to whisper: rarely by default, more often near effigies / belongings, in the dark,
// or when the Tallow Man is close. Never more often than MIN_GAP seconds.
const R = Math.random;
const rr = (a, b) => a + (b - a) * R();

// Rough vowel formants (Hz) F1, F2, F3. Whispered vowels sit a little higher than voiced ones.
const VOWELS = [[750, 1150, 2500], [330, 2250, 3000], [350, 900, 2300], [560, 1850, 2550], [600, 950, 2450], [520, 1450, 2500], [680, 1700, 2600]];
const MIN_GAP = 12;      // seconds between two whispers, whatever happens
const GRACE = 30;        // no whispers in the first seconds of play

export class Whispers {
  constructor(game) {
    this.game = game;
    this.timer = rr(35, 60);
    this.sinceLast = 0;
    this.playTime = 0;
    this.ctxT = 0;
    this.rate = 1;
    this.count = 0;
    game.events.on('workerFreed', (p) => { if (this.ok()) setTimeout(() => this.whisper({ x: p.x, y: 1.6, z: p.z }, 0.6, 3), 1600); });
  }

  ok() { const a = this.game.audio; return !!(a && a.ready && a.ctx && (a.ctx.state === 'running' || a.offline)); }

  /** Output chain: gain -> HRTF panner -> dest (+ reverb send). Disconnects itself after `life` seconds. */
  chain(pos, level, life, dest) {
    const a = this.game.audio, ctx = a.ctx;
    const out = ctx.createGain(); out.gain.value = level;
    let pan = null;
    if (pos) { pan = a.makePanner(1.6, 1.25, 50); a.setPannerPos(pan, pos.x, pos.y ?? 1.5, pos.z, false); out.connect(pan); pan.connect(dest || a.sfxBus); }
    else out.connect(dest || a.sfxBus);
    const wet = ctx.createGain(); wet.gain.value = 0.45; out.connect(wet); wet.connect(a.reverbSend);
    setTimeout(() => { try { out.disconnect(); pan?.disconnect(); wet.disconnect(); } catch { /* gone */ } }, (life + 0.5) * 1000);
    return out;
  }

  /** One whispered phrase of `syl` syllables at pos (world {x,y,z}) or non-positional when pos is null. */
  whisper(pos, intensity = 1, syl = 0, dest = null) {
    if (!this.ok()) return false;
    const a = this.game.audio, ctx = a.ctx, s = a.synth;
    const n = syl || 3 + Math.floor(R() * 5);
    const t0 = ctx.currentTime + 0.03;
    // plan the syllables first so the sources get the right length
    const plan = []; let t = t0;
    for (let k = 0; k < n; k++) {
      const cons = R() < 0.5 ? rr(0.05, 0.13) : 0;
      const dur = k === n - 1 ? rr(0.25, 0.45) : rr(0.1, 0.24);
      plan.push({ t, cons, dur, v: VOWELS[Math.floor(R() * VOWELS.length)], amp: rr(0.6, 1), shift: rr(0.92, 1.12) });
      t += cons * 0.7 + dur + rr(0.02, 0.09) + (R() < 0.2 ? rr(0.12, 0.3) : 0);
    }
    const end = t + 0.1, len = end - t0;
    const out = this.chain(pos, 0.9 * intensity, len + 3, dest);
    // breath source -> three parallel formant band-passes -> syllable envelope
    const env = ctx.createGain(); env.gain.value = 0; env.connect(out);
    const hp = s.filter('highpass', 250, 0.7);
    const F = [[6, 1.6], [9, 1.1], [12, 0.55]].map(([Q, lvl], i) => {
      const f = s.filter('bandpass', plan[0].v[i], Q, s.gain(lvl * 3.2, env)); hp.connect(f); return f;
    });
    s.noise(hp, t0, len, 'white');
    // sibilants: high-passed noise bursts
    const sibEnv = ctx.createGain(); sibEnv.gain.value = 0; sibEnv.connect(out);
    s.noise(s.filter('highpass', rr(3800, 5600), 0.8, sibEnv), t0, len, 'white');
    for (const p of plan) {
      let tv = p.t;
      if (p.cons > 0) {
        const pk = rr(0.06, 0.16);
        sibEnv.gain.setValueAtTime(0, p.t); sibEnv.gain.linearRampToValueAtTime(pk, p.t + p.cons * 0.35); sibEnv.gain.linearRampToValueAtTime(0, p.t + p.cons);
        tv = p.t + p.cons * 0.7;
      }
      for (let i = 0; i < 3; i++) F[i].frequency.setTargetAtTime(p.v[i] * p.shift, tv, 0.025);
      const A = 0.5 * p.amp;
      env.gain.setValueAtTime(0, tv); env.gain.linearRampToValueAtTime(A, tv + 0.035);
      env.gain.setValueAtTime(A * 0.85, tv + Math.max(0.04, p.dur - 0.06)); env.gain.linearRampToValueAtTime(0, tv + p.dur);
    }
    this.count++;
    this.game.events.emit('whisper', { x: pos?.x, z: pos?.z, intensity });
    return true;
  }

  /** Wax softening under the flashlight: hiss + a few crackles. */
  playCrackle(pos, heat = 0.5) {
    if (!this.ok()) return;
    const a = this.game.audio, ctx = a.ctx, s = a.synth, t = ctx.currentTime + 0.01;
    const out = this.chain(pos, 0.5 + heat * 0.4, 1.5);
    const g = s.envGain(out, t, 0.08, 0.12, 0.7, 0.3);
    s.noise(s.filter('bandpass', rr(2500, 4000), 1.2, g), t, 1.2, 'white');
    for (let k = 0; k < 4 + Math.floor(heat * 6); k++) {
      const tt = t + R() * 1.0, cg = s.envGain(out, tt, 0.001, rr(0.15, 0.4), rr(0.01, 0.03));
      s.noise(s.filter('bandpass', rr(1200, 5000), 3, cg), tt, 0.05, 'white');
    }
  }

  /** Breaking an effigy open: loud crack, falling shards, then a long breath. */
  playBreak(pos) {
    if (!this.ok()) return;
    const a = this.game.audio, ctx = a.ctx, s = a.synth, t = ctx.currentTime + 0.01;
    const out = this.chain(pos, 1, 5);
    const g = s.envGain(out, t, 0.003, 0.9, 0.35);
    const o = s.osc('sine', 130, g, t, t + 0.4); o.frequency.setValueAtTime(130, t); o.frequency.exponentialRampToValueAtTime(45, t + 0.3);
    s.noise(s.filter('lowpass', 1800, 0.8, s.envGain(out, t, 0.002, 0.8, 0.4)), t, 0.45, 'white');
    for (let k = 0; k < 14; k++) {
      const tt = t + 0.05 + R() * 0.9, cg = s.envGain(out, tt, 0.001, rr(0.1, 0.35), rr(0.02, 0.06));
      s.noise(s.filter('bandpass', rr(600, 3000), 4, cg), tt, 0.08, 'white');
    }
    // the breath: band-passed noise swelling and sinking, formant gliding from "ah" to "oo"
    const bt = t + 1.1, bg = ctx.createGain(); bg.gain.value = 0; bg.connect(out);
    bg.gain.setValueAtTime(0, bt); bg.gain.linearRampToValueAtTime(0.5, bt + 0.6); bg.gain.linearRampToValueAtTime(0, bt + 2.4);
    const f = s.filter('bandpass', 900, 2, bg); f.frequency.setValueAtTime(900, bt); f.frequency.exponentialRampToValueAtTime(380, bt + 2.3);
    s.noise(f, bt, 2.5, 'pink');
  }

  /** Better ending: a warm chord and a few soft voices (never ducked: postBus). */
  playFreedEnding() {
    if (!this.ok()) return;
    const a = this.game.audio, ctx = a.ctx, s = a.synth, t = ctx.currentTime + 2.5;
    const bus = a.postBus;
    const g = ctx.createGain(); g.gain.value = 0; g.connect(bus);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.06, t + 2.5); g.gain.setValueAtTime(0.06, t + 6); g.gain.linearRampToValueAtTime(0, t + 10);
    const lp = s.filter('lowpass', 1400, 0.5, g);
    for (const f of [220, 277.2, 329.6, 440, 554.4]) { s.osc('triangle', f, lp, t, t + 10.2, rr(-6, 6)); }
    setTimeout(() => { if (this.ok()) this.whisper(null, 0.35, 4, bus); }, 4500);
    setTimeout(() => { if (this.ok()) this.whisper(null, 0.3, 3, bus); }, 6200);
  }

  // ------------------------------------------------------------------ director
  update(dt) {
    const game = this.game;
    if (game.state !== 'playing' || !this.ok()) return;
    this.playTime += dt; this.sinceLast += dt;
    this.ctxT -= dt;
    if (this.ctxT <= 0) { this.ctxT = 0.5; this.rate = this.mood(); }
    if (this.playTime < GRACE) return;
    this.timer -= dt * this.rate;
    if (this.timer > 0 || this.sinceLast < MIN_GAP) return;
    this.timer = rr(40, 70);
    this.sinceLast = 0;
    const pos = this.pickSpot();
    if (!pos) return;
    const near = this.lastMood;
    this.whisper(pos, near.enemy ? 1 : 0.75);
    if (R() < 0.3) setTimeout(() => this.whisper({ x: pos.x + rr(-2, 2), y: pos.y, z: pos.z + rr(-2, 2) }, 0.45), rr(250, 700));
  }

  /** Rate multiplier: 1 normally, up to ~4 with everything at once. */
  mood() {
    const g = this.game, p = g.player?.position;
    const m = this.lastMood = { anchor: null, enemy: false, dark: false };
    if (!p) return 1;
    let best = 64;
    for (const a of g.story?.anchors || []) { const d = (a.x - p.x) ** 2 + (a.z - p.z) ** 2; if (d < best) { best = d; m.anchor = a; } }
    m.enemy = g.enemy?.enabled !== false && (g.enemy?.distanceToPlayer ?? 99) < 16;
    if (!g.player.flashlightOn) {
      m.dark = true;
      for (const l of g.world?.lamps || []) if ((l.f ?? 1) > 0.25 && (l.x - p.x) ** 2 + (l.z - p.z) ** 2 < 49) { m.dark = false; break; }
    }
    return 1 + (m.anchor ? 0.8 : 0) + (m.dark ? 0.6 : 0) + (m.enemy ? 1.6 : 0);
  }

  pickSpot() {
    const g = this.game, pl = g.player, m = this.lastMood || {};
    if (!pl) return null;
    // from inside the Tallow Man: what it is made of
    if (m.enemy && R() < 0.4 && g.enemy?.position) return { x: g.enemy.position.x, y: 1.9, z: g.enemy.position.z };
    if (m.anchor && R() < 0.75) return { x: m.anchor.x + rr(-0.3, 0.3), y: m.anchor.y, z: m.anchor.z + rr(-0.3, 0.3) };
    // somewhere just behind the player's shoulder, kept on open floor
    const f = pl.forward, base = Math.atan2(-f.x, -f.z) + rr(-1.3, 1.3), d = rr(2, 4.5);
    let x = pl.position.x + Math.sin(base) * d, z = pl.position.z + Math.cos(base) * d;
    const r = g.grid.resolveCircle(x, z, 0.3); x = r.x; z = r.z;
    return { x, y: rr(1.2, 2.2), z };
  }

  debugWhisper(near = true) {
    const p = this.game.player?.position;
    return this.whisper(p && near ? { x: p.x + 1.5, y: 1.6, z: p.z } : null, 1);
  }
}
