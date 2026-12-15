// Dynamic procedural score. Four layers mixed by a smoothed "tension" (distance to the Tallow Man, its awareness,
// its state; a chase pins it near 1):
//   drone   - detuned low sines, always there while playing, swells with tension
//   pad     - strings-like chord: 4 notes x 3 detuned saws through a breathing low-pass, slowly changing chords
//   pulse   - low thump + a muted saw ostinato (minor-second rocking), tempo rises with tension
//   cluster - dissonant semitone cluster with tremolo + a growling minor-second sub swell (close / chase only)
// Layers crossfade with setTargetAtTime (no clicks). Built lazily once the AudioSystem is ready.
// Output: musicBus (settings.musicVolume x state duck) -> audio.master, so the main Volume still scales it.
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

const CHORDS = [ // Hz, low register; each is a little wrong
  [110.0, 130.8, 164.8, 174.6],   // Am(b6)
  [103.8, 123.5, 155.6, 185.0],   // G#m-ish
  [98.0, 116.5, 146.8, 174.6],    // Gm(b6)
  [110.0, 138.6, 155.6, 207.7],   // A + tritone
];
const CLUSTER = [880, 932.3, 987.8, 1046.5];
const LEVELS = { drone: 0.22, pad: 0.11, pulse: 0.5, cluster: 0.05 };

export class Music {
  constructor(game) {
    this.game = game;
    this.ready = false;
    this.tension = 0;
    this.levels = { drone: 0, pad: 0, pulse: 0, cluster: 0 };
    this.chord = 0; this.chordTimer = 12;
    this.nextBeat = 0; this.beatN = 0;
    this.override = null; // debug: force tension
    game.events.on('settingsChanged', ({ key }) => { if (key === 'musicVolume') this.applyVolume(); });
  }

  build() {
    const a = this.game.audio;
    if (!a?.ready || a.offline || !a.master) return false;
    const ctx = this.ctx = a.ctx, t = ctx.currentTime;
    const g = (v, dest) => { const n = ctx.createGain(); n.gain.value = v; if (dest) n.connect(dest); return n; };
    const f = (type, freq, Q, dest) => { const n = ctx.createBiquadFilter(); n.type = type; n.frequency.value = freq; n.Q.value = Q; if (dest) n.connect(dest); return n; };
    const osc = (type, freq, dest, detune = 0) => { const o = ctx.createOscillator(); o.type = type; o.frequency.value = freq; o.detune.value = detune; if (dest) o.connect(dest); o.start(t); return o; };

    this.bus = g(0, a.master);                // volume x state
    const mix = g(1, this.bus);
    mix.connect(g(0.25, a.reverbSend));
    const L = this.L = {};

    // drone
    L.drone = g(0, mix);
    const dlp = f('lowpass', 260, 0.8, L.drone);
    osc('sine', 55, g(0.5, dlp)); osc('sine', 55, g(0.4, dlp), 11); osc('triangle', 82.4, g(0.18, dlp), -8); osc('sine', 27.5, g(0.35, dlp));
    osc('sine', 0.07, g(60, dlp.frequency));

    // pad: 4 voices x 3 detuned saws -> low-pass (breathing) -> gain
    L.pad = g(0, mix);
    L.padLp = f('lowpass', 700, 0.9, L.pad);
    osc('sine', 0.09, g(250, L.padLp.frequency));
    const vib = osc('sine', 4.6, null); const vibD = g(3); vib.connect(vibD);
    L.padOsc = [];
    for (let v = 0; v < 4; v++) {
      const vg = g(0.25, L.padLp);
      const row = [];
      for (const dt of [-9, 0, 8]) { const o = osc('sawtooth', CHORDS[0][v], vg, dt); vibD.connect(o.detune); row.push(o); }
      L.padOsc.push(row);
    }

    // pulse: thump (sine with pitch drop) + ostinato (saw through a band-pass), enveloped per beat
    L.pulse = g(0, mix);
    L.thumpG = g(0, L.pulse); L.thump = osc('sine', 46, L.thumpG);
    L.ostG = g(0, null); L.ostBp = f('bandpass', 420, 3, L.pulse); L.ostG.connect(L.ostBp);
    L.ost = osc('sawtooth', 110, L.ostG); L.ost2 = osc('sawtooth', 110, L.ostG, 7);

    // cluster: semitone cluster with tremolo + minor-second sub growl
    L.cluster = g(0, mix);
    const trem = g(0.6, L.cluster); const tlfo = osc('sine', 6.3, null); tlfo.connect(g(0.4, trem.gain));
    const chp = f('bandpass', 1000, 0.7, trem);
    CLUSTER.forEach((fr, i) => osc(i % 2 ? 'triangle' : 'sine', fr, g(0.25, chp), (i - 1.5) * 6));
    const glp = f('lowpass', 380, 2.5, g(1.6, L.cluster));
    osc('sawtooth', 55, g(0.4, glp)); osc('sawtooth', 58.27, g(0.4, glp));
    osc('sine', 0.31, g(140, glp.frequency));

    this.ready = true;
    this.applyVolume();
    return true;
  }

  get volume() { const v = +(this.game.settings.musicVolume ?? 0.6); return Number.isFinite(v) ? clamp01(v) : 0.6; }

  applyVolume() {
    if (!this.ready) return;
    this.stateGain = this.stateGain ?? 0;
    this.applyBus(0.15);
  }

  applyBus(tc) {
    const v = this.volume, target = v * v * this.stateGain;
    this.bus.gain.setTargetAtTime(target, this.ctx.currentTime, tc);
  }

  computeTension() {
    if (this.override !== null) return this.override;
    const e = this.game.enemy;
    if (!e || e.enabled === false) return 0;
    const d = e.distanceToPlayer ?? 99;
    const prox = clamp01((32 - d) / 26);
    let t = prox * 0.65 + clamp01(e.awareness ?? 0) * 0.35 * Math.max(prox, 0.3);
    if (e.state === 'investigate' || e.state === 'search') t = Math.max(t, 0.3 + prox * 0.4);
    if (e.state === 'chase') t = Math.max(t, 0.85 + 0.15 * prox);
    return clamp01(t);
  }

  /** Every frame (also outside 'playing', so pauses/death fade the music). */
  update(dt) {
    if (!this.ready && !this.build()) return;
    const ctx = this.ctx; if (ctx.state !== 'running') return;
    const now = ctx.currentTime, st = this.game.state;
    // state duck
    const sg = st === 'playing' ? 1 : st === 'paused' || st === 'note' ? 0.35 : 0;
    if (sg !== this.stateGain) { this.stateGain = sg; this.applyBus(st === 'dead' ? 0.4 : st === 'won' ? 1.5 : 0.5); }
    if (st !== 'playing') return;

    const target = this.computeTension();
    const up = target > this.tension, chase = this.game.enemy?.state === 'chase';
    const rate = up ? (chase ? 2.5 : 0.8) : 0.22; // fast attack, slow release
    this.tension += (target - this.tension) * (1 - Math.exp(-dt * rate));
    const T = this.tension, L = this.L, lv = this.levels;
    lv.drone = 0.45 + 0.55 * T;
    lv.pad = smooth(0.08, 0.5, T);
    lv.pulse = smooth(0.35, 0.75, T);
    lv.cluster = smooth(0.72, 1.0, T);
    L.drone.gain.setTargetAtTime(lv.drone * LEVELS.drone, now, 0.8);
    L.pad.gain.setTargetAtTime(lv.pad * LEVELS.pad, now, 1.0);
    L.pulse.gain.setTargetAtTime(lv.pulse * LEVELS.pulse, now, 0.6);
    L.cluster.gain.setTargetAtTime(lv.cluster * LEVELS.cluster, now, 0.7);
    L.padLp.frequency.setTargetAtTime(500 + 1400 * T, now, 1.5);

    // slow chord changes (faster when tense)
    this.chordTimer -= dt;
    if (this.chordTimer <= 0) {
      this.chordTimer = (14 - 7 * T) + Math.random() * 4;
      this.chord = (this.chord + 1 + Math.floor(Math.random() * (CHORDS.length - 1))) % CHORDS.length;
      const ch = CHORDS[this.chord];
      L.padOsc.forEach((row, v) => row.forEach(o => o.frequency.setTargetAtTime(ch[v], now, 1.4)));
    }

    // pulses: schedule ahead of the audio clock (automation only)
    if (lv.pulse < 0.01) { this.nextBeat = now; return; }
    if (this.nextBeat < now) this.nextBeat = now + 0.02;
    const bpm = 56 + 84 * T, beat = 60 / bpm;
    let guard = 0;
    while (this.nextBeat < now + 0.15 && guard++ < 8) {
      const tb = this.nextBeat, n = this.beatN++;
      if (n % 2 === 0) { // thump on the beat
        const gp = L.thumpG.gain, fq = L.thump.frequency;
        gp.setValueAtTime(0, tb); gp.linearRampToValueAtTime(0.9, tb + 0.015); gp.setTargetAtTime(0, tb + 0.04, 0.12);
        fq.setValueAtTime(70, tb); fq.exponentialRampToValueAtTime(40, tb + 0.15);
      }
      // ostinato on every half-beat: rocking minor second, accent on the beat
      const og = L.ostG.gain, of = (n % 4 === 3) ? 116.5 : 110;
      L.ost.frequency.setValueAtTime(of, tb); L.ost2.frequency.setValueAtTime(of, tb);
      og.setValueAtTime(0, tb); og.linearRampToValueAtTime(n % 2 ? 0.25 : 0.45, tb + 0.008); og.setTargetAtTime(0, tb + 0.02, 0.07);
      this.nextBeat += beat / 2;
    }
  }

  info() { return { ready: this.ready, tension: +this.tension.toFixed(3), levels: Object.fromEntries(Object.entries(this.levels).map(([k, v]) => [k, +v.toFixed(3)])), bus: this.ready ? +this.bus.gain.value.toFixed(3) : 0 }; }
}
