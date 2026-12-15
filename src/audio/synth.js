// TALLOW audio — low-level procedural building blocks: noise buffers, reverb impulse, drive curves, a tiny
// node-factory (Synth) used by the one-shot recipes in sfx.js. Works on any BaseAudioContext (incl. Offline).

/** Small deterministic PRNG so buffers are identical every session (mulberry32). */
export function makeRng(seed = 1) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Pre-generate loopable mono noise buffers once: white, pink, brown (each ~3 s). */
export function makeNoiseBuffers(ctx, seconds = 3) {
  const sr = ctx.sampleRate, len = Math.floor(sr * seconds), xf = Math.floor(sr * 0.05), n = len + xf;
  const rnd = makeRng(1931);
  const w = new Float32Array(n), p = new Float32Array(n), b = new Float32Array(n);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0;
  for (let i = 0; i < n; i++) {
    const x = rnd() * 2 - 1;
    w[i] = x * 0.9;
    // Paul Kellet's pink filter
    b0 = 0.99886 * b0 + x * 0.0555179; b1 = 0.99332 * b1 + x * 0.0750759; b2 = 0.969 * b2 + x * 0.153852;
    b3 = 0.8665 * b3 + x * 0.3104856; b4 = 0.55 * b4 + x * 0.5329522; b5 = -0.7616 * b5 - x * 0.016898;
    p[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + x * 0.5362) * 0.11; b6 = x * 0.115926;
    last = (last + 0.02 * x) / 1.02; b[i] = last * 3.5;
  }
  // Crossfade the overhang into the head so each buffer loops seamlessly.
  const out = (raw) => {
    const buf = ctx.createBuffer(1, len, sr), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = i < xf ? raw[i] * (i / xf) + raw[len + i] * (1 - i / xf) : raw[i];
    return buf;
  };
  const white = out(w), pink = out(p), brown = out(b);
  return { white, pink, brown };
}

/**
 * Stereo impulse response for a big dark concrete room: a few early reflections, then decaying noise that gets
 * progressively darker (one-pole lowpass whose cutoff falls over time).
 */
export function makeImpulse(ctx, seconds = 2.5, decay = 2.8) {
  const sr = ctx.sampleRate, len = Math.floor(sr * seconds);
  const ir = ctx.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch), rnd = makeRng(77 + ch * 13);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / len;
      const env = Math.pow(1 - t, decay) * (i < sr * 0.012 ? i / (sr * 0.012) : 1);
      const coef = 0.55 - 0.47 * t; // cutoff falls: darker tail
      lp += coef * ((rnd() * 2 - 1) - lp);
      d[i] = lp * env;
    }
    // early reflections off concrete
    for (let k = 0; k < 7; k++) {
      const at = Math.floor(sr * (0.011 + rnd() * 0.07)); const g = (0.5 - k * 0.05) * (rnd() < 0.5 ? -1 : 1);
      if (at < len) d[at] += g;
    }
    // unit energy: a steady input comes out of the reverb at about the same RMS
    let e = 0; for (let i = 0; i < len; i++) e += d[i] * d[i];
    const n = 1 / Math.sqrt(e || 1); for (let i = 0; i < len; i++) d[i] *= n;
  }
  return ir;
}

/** Soft-clip curve (tanh) for WaveShaper. */
export function makeDriveCurve(amount = 4, n = 1024) {
  const c = new Float32Array(n), k = Math.tanh(amount);
  for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = Math.tanh(x * amount) / k; }
  return c;
}

/** Node factory for one-shots. All created sources are started and stopped so they free themselves. */
export class Synth {
  constructor(ctx, bufs, drive) { this.ctx = ctx; this.bufs = bufs; this.driveCurve = drive; }

  gain(v, dest) { const g = this.ctx.createGain(); g.gain.value = v; if (dest) g.connect(dest); return g; }

  filter(type, freq, Q = 0.7, dest) {
    const f = this.ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = Q;
    if (dest) f.connect(dest); return f;
  }

  osc(type, freq, dest, t0, t1, detune = 0) {
    const o = this.ctx.createOscillator(); o.type = type; o.frequency.value = freq; o.detune.value = detune;
    o.connect(dest); o.start(t0); o.stop(t1); return o;
  }

  /** Noise source from a pre-made buffer at a random offset, playing t0..t0+dur. */
  noise(dest, t0, dur, kind = 'white', rate = 1) {
    const b = this.bufs[kind] || this.bufs.white;
    const s = this.ctx.createBufferSource(); s.buffer = b; s.loop = true; s.playbackRate.value = rate;
    s.connect(dest);
    s.start(t0, Math.random() * (b.duration - 0.1)); s.stop(t0 + dur + 0.02);
    return s;
  }

  shaper(dest) {
    const w = this.ctx.createWaveShaper(); w.curve = this.driveCurve; w.oversample = '2x'; if (dest) w.connect(dest); return w;
  }

  /** Percussive envelope: exp attack to peak, optional hold, exp decay to silence. Returns end time. */
  env(param, t, attack, peak, decay, hold = 0) {
    param.setValueAtTime(0.0001, t);
    param.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t + Math.max(attack, 0.001));
    if (hold > 0) param.setValueAtTime(Math.max(peak, 0.0002), t + attack + hold);
    const end = t + attack + hold + decay;
    param.exponentialRampToValueAtTime(0.0001, end);
    param.setValueAtTime(0, end + 0.01);
    return end;
  }

  /** Gain node with an env() envelope, connected to dest. */
  envGain(dest, t, attack, peak, decay, hold = 0) {
    const g = this.ctx.createGain(); g.gain.value = 0; g.connect(dest); this.env(g.gain, t, attack, peak, decay, hold); return g;
  }
}
