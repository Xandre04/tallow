// The player's breathing (procedural, filtered pink noise through two breath formants, one envelope per breath),
// the breath-hold muffle (a lowpass between gameBus and master), the gasp, and the hiding-spot sounds for tables and
// vents. Built by AudioSystem.init() after its graph; updated from AudioSystem.updatePlayer().
// Breath rate/depth follow sprint exertion, low stamina and fear (game.fear); calm and slow at rest, quieter when
// crouched or hidden, shaky when scared. Nothing is scheduled while `player.breathHeld`; a deep recovery breath
// follows the release.
const R = Math.random;
const rr = (a, b) => a + (b - a) * R();
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

export class Breathing {
  constructor(audio) {
    this.audio = audio;
    const ctx = this.ctx = audio.ctx, t = ctx.currentTime;
    const g = (v, dest) => { const n = ctx.createGain(); n.gain.value = v; if (dest) n.connect(dest); return n; };
    const f = (type, fq, q, dest) => { const n = ctx.createBiquadFilter(); n.type = type; n.frequency.value = fq; n.Q.value = q; if (dest) n.connect(dest); return n; };
    // muffle: everything in the game bus goes through this lowpass (wide open unless you hold your breath)
    this.muffle = f('lowpass', 20000, 0.5, audio.master);
    audio.gameBus.disconnect();
    audio.gameBus.connect(this.muffle);
    // breath voice
    this.trem = g(1, audio.playerBus);
    this.level = g(1, this.trem);
    this.level.connect(g(0.1, audio.reverbSend));
    this.env = g(0, this.level);
    this.bp1 = f('bandpass', 1100, 1.1, this.env);
    this.bp2 = f('bandpass', 2600, 2.2, g(0.35, this.env));
    const hp = f('highpass', 280, 0.7, null);
    hp.connect(this.bp1); hp.connect(this.bp2);
    const src = ctx.createBufferSource(); src.buffer = audio.bufs.pink; src.loop = true; src.connect(hp); src.start(t, R() * 2);
    this.tremDepth = g(0, this.trem.gain);
    const lfo = ctx.createOscillator(); lfo.frequency.value = 6.5; lfo.connect(this.tremDepth); lfo.start(t);
    this.exertion = 0; this.recover = 0; this.nextBreath = 0; this.wasHeld = false;

    const on = (n, fn) => audio.game.events?.on?.(n, (p) => { if (audio.ready && this.running()) fn(p || {}); });
    on('gasp', () => this.gasp());
    on('ventCrawl', () => this.crawlThump());
    on('stateChanged', (p) => { if (p.state !== 'playing') { this.muffle.frequency.cancelScheduledValues(0); this.muffle.frequency.setTargetAtTime(20000, this.ctx.currentTime, 0.03); this.wasHeld = false; } });
    on('hide', (p) => {
      const k = p.locker?.kind;
      if (k === 'table') this.rustle(p.hidden);
      else if (k === 'vent') this.clank();
    });
  }

  running() { return this.ctx.state === 'running' || this.audio.offline; }

  update(dt, now) {
    const game = this.audio.game, pl = game.player;
    const playing = game.state === 'playing';
    const held = !!pl.breathHeld && playing;
    // muffle + held breath
    this.muffle.frequency.setTargetAtTime(held ? 650 : 20000, now, held ? 0.25 : 0.06);
    if (held !== this.wasHeld) {
      this.wasHeld = held;
      if (held) { this.env.gain.cancelScheduledValues(now); this.env.gain.setTargetAtTime(0, now, 0.04); this.nextBreath = now + 99; }
      else { this.recover = Math.max(this.recover, pl.exhausted ? 1 : 0.7); this.nextBreath = now + 0.05; }
    }
    if (playing) {
      if (pl.isSprinting) this.exertion = Math.min(1, this.exertion + dt * 0.22);
      else this.exertion = Math.max(0, this.exertion - dt * 0.07);
      this.recover = Math.max(0, this.recover - dt * 0.18);
    }
    const fear = clamp01(game.fear || 0);
    const stam = pl.stamina ?? 1;
    const I = clamp01(Math.max(stam < 0.3 ? 0.25 + (0.3 - stam) / 0.3 * 0.75 : 0, this.exertion * 0.9, pl.exhausted ? 1 : 0, fear * 0.7, this.recover));
    const en = game.enemy, near = pl.isHidden && en && en.enabled !== false && (en.distanceToPlayer ?? 99) < 10;
    this.tremDepth.gain.setTargetAtTime(held ? 0 : Math.min(0.6, Math.max(0, fear - 0.3) * 0.8 + (near ? 0.3 : 0)), now, 0.3);
    const quiet = pl.isHidden ? 0.7 : pl.isCrouching ? 0.55 : 1;
    this.level.gain.setTargetAtTime(quiet, now, 0.2);
    if (held || !playing) return;
    if (this.nextBreath < now - 1) this.nextBreath = now;
    if (now < this.nextBreath - 0.05) return;
    const t = Math.max(this.nextBreath, now + 0.01);
    const period = Math.max(1.15, 4.2 - 3.0 * I) * rr(0.92, 1.08);
    const amp = 0.035 + 0.27 * I;
    const inD = period * 0.38, gap = 0.04 + (1 - I) * 0.25, exD = period * 0.45;
    const gp = this.env.gain, b1 = this.bp1.frequency, b2 = this.bp2.frequency;
    gp.setValueAtTime(0, t);
    gp.linearRampToValueAtTime(amp * 0.55, t + inD * 0.6);
    gp.linearRampToValueAtTime(0, t + inD);
    gp.setValueAtTime(0, t + inD + gap);
    gp.linearRampToValueAtTime(amp, t + inD + gap + exD * 0.22);
    gp.linearRampToValueAtTime(0, t + inD + gap + exD);
    b1.setValueAtTime(1350 + 700 * I, t); b2.setValueAtTime(2700 + 500 * I, t);
    b1.setValueAtTime(760 + 240 * I, t + inD + gap); b2.setValueAtTime(2300, t + inD + gap);
    this.nextBreath = t + period;
  }

  // ---------------------------------------------------------------- one-shots (player bus, unpositioned)
  burst(t, type, fq, q, peak, attack, decay, buf = 'white', dest = this.audio.playerBus, sweepTo = 0) {
    const ctx = this.ctx, s = ctx.createBufferSource(); s.buffer = this.audio.bufs[buf];
    const fl = ctx.createBiquadFilter(); fl.type = type; fl.frequency.setValueAtTime(fq, t); fl.Q.value = q;
    if (sweepTo) fl.frequency.exponentialRampToValueAtTime(sweepTo, t + attack + decay);
    const gn = ctx.createGain(); gn.gain.setValueAtTime(0, t); gn.gain.linearRampToValueAtTime(peak, t + attack); gn.gain.setTargetAtTime(0, t + attack, decay / 3);
    s.connect(fl); fl.connect(gn); gn.connect(dest);
    s.start(t, R() * 2); s.stop(t + attack + decay * 1.5 + 0.05);
  }

  tone(t, f0, f1, peak, decay, type = 'sine', dest = this.audio.playerBus) {
    const ctx = this.ctx, o = ctx.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(f0, t); if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + decay);
    const gn = ctx.createGain(); gn.gain.setValueAtTime(0, t); gn.gain.linearRampToValueAtTime(peak, t + 0.004); gn.gain.setTargetAtTime(0, t + 0.004, decay / 3);
    o.connect(gn); gn.connect(dest); o.start(t); o.stop(t + decay * 1.5 + 0.05);
  }

  /** Lungs give out: a sharp, loud inhale with a voiced catch, then two coughs. */
  gasp() {
    const t = this.ctx.currentTime + 0.01, wet = this.audio.reverbSend;
    this.muffle.frequency.cancelScheduledValues(t); this.muffle.frequency.setTargetAtTime(20000, t - 0.01, 0.02);
    this.burst(t, 'bandpass', 900, 1.4, 0.75, 0.06, 0.45, 'white', this.audio.playerBus, 2300);
    this.burst(t, 'bandpass', 900, 1.4, 0.25, 0.06, 0.45, 'white', wet, 2300);
    this.tone(t + 0.02, 210, 260, 0.05, 0.35, 'sawtooth');
    for (const dt of [0.62, 0.95]) {
      this.burst(t + dt, 'lowpass', 1600, 0.8, 0.55, 0.008, 0.16, 'white');
      this.tone(t + dt, 150, 95, 0.12, 0.14, 'triangle');
    }
    this.recover = 1; this.nextBreath = t + 1.4;
  }

  /** Cloth and knees on the floor (in / out from under a table). */
  rustle(inn) {
    const t = this.ctx.currentTime + 0.01;
    this.burst(t, 'bandpass', 3200, 0.7, 0.18, 0.05, 0.35, 'pink');
    this.burst(t + 0.18, 'bandpass', 2200, 0.9, 0.12, 0.04, 0.3, 'pink');
    this.tone(t + (inn ? 0.25 : 0.05), 110, 70, 0.2, 0.12);
  }

  /** Grate lifted / set back. */
  clank() {
    const t = this.ctx.currentTime + 0.01;
    this.burst(t, 'highpass', 1800, 0.7, 0.2, 0.002, 0.08);
    for (const [fq, a] of [[430, 0.09], [1130, 0.06], [2210, 0.035], [3470, 0.02]]) this.tone(t, fq * rr(0.97, 1.03), fq * 0.99, a, 0.7);
    this.tone(t, 120, 80, 0.15, 0.15);
  }

  /** A knee or palm on sheet metal while crawling (hollow boom + faint ring). */
  crawlThump() {
    const t = this.ctx.currentTime + 0.01;
    this.tone(t, rr(120, 160), 75, 0.22, 0.18);
    this.burst(t, 'bandpass', rr(500, 800), 3, 0.12, 0.003, 0.12);
    this.tone(t, rr(680, 760), 700, 0.025, 0.4);
  }
}
