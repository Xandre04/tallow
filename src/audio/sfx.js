// TALLOW audio — one-shot sound recipes. Each recipe: { dur, wet, prio, bus?, build(s, out, t, opt) }.
// `s` is a Synth (synth.js), `out` the voice input GainNode, `t` the start time (ctx seconds).
// dur = seconds until the voice is released; wet = reverb send (0..1); prio = voice-steal priority (higher wins);
// bus = 'sfx' (default, ducked with the game), 'ui' (never ducked), 'post' (outlives the game fade) or
// 'enemy' (into the Tallow Man's positional, wall-muffled chain).

const R = Math.random;
const rr = (a, b) => a + (b - a) * R();

/** Metallic partials: sines with independent exp decays. */
function partials(s, out, t, list, level) {
  for (const [f, a, d] of list) {
    const g = s.envGain(out, t, 0.002, a * level, d);
    s.osc('sine', f, g, t, t + d + 0.05);
  }
}

/** Short filtered noise burst. */
function burst(s, out, t, type, freq, Q, peak, attack, decay, kind = 'white') {
  const g = s.envGain(out, t, attack, peak, decay);
  const f = s.filter(type, freq, Q, g);
  s.noise(f, t, attack + decay + 0.02, kind);
  return f;
}

/** Low pitched thump: sine with fast downward pitch sweep. */
function thump(s, out, t, f0, f1, peak, decay) {
  const g = s.envGain(out, t, 0.004, peak, decay);
  const o = s.osc('sine', f0, g, t, t + decay + 0.05);
  o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + decay * 0.8);
}

/** Stick-slip metal creak: low pulse train through narrow resonances, swelling in and out. */
function creak(s, out, t, dur, level, f0 = rr(600, 1500)) {
  const env = s.ctx.createGain(); env.gain.value = 0; env.connect(out);
  env.gain.setValueAtTime(0, t);
  env.gain.linearRampToValueAtTime(level, t + dur * 0.3);
  env.gain.linearRampToValueAtTime(level * rr(0.4, 0.9), t + dur * 0.65);
  env.gain.linearRampToValueAtTime(0, t + dur);
  const b1 = s.filter('bandpass', f0, 14, env), b2 = s.filter('bandpass', f0 * 1.53, 18, env), b3 = s.filter('bandpass', f0 * 0.5, 9, env);
  const pre = s.gain(1); pre.connect(b1); pre.connect(b2); pre.connect(b3);
  const o = s.osc('square', rr(14, 22), pre, t, t + dur + 0.05);
  o.frequency.setValueAtTime(o.frequency.value, t);
  o.frequency.linearRampToValueAtTime(rr(28, 45), t + dur * 0.5);
  o.frequency.linearRampToValueAtTime(rr(12, 24), t + dur);
  b1.frequency.setValueAtTime(f0, t); b1.frequency.linearRampToValueAtTime(f0 * rr(0.85, 1.15), t + dur);
}

export const SFX = {
  // ---------------------------------------------------------------- player
  footstep: {
    // Heavy boot step: heel strike, then the toe/sole rolling down, on a surface-specific body.
    // opt: { kind: 'walk'|'sprint'|'crouch', surface: 'tile'|'concrete'|'wood'|'metal'|'wet', foot: 0|1 }
    dur: 0.7, wet: 0.14, prio: 2,
    build(s, out, t, opt = {}) {
      const kind = opt.kind || 'walk', surf = opt.surface || 'tile';
      // per-step variation: pitch and level, plus a consistent small difference between left and right foot
      const pv = rr(0.9, 1.1) * (opt.foot ? 1.03 : 0.97);
      const lv = (kind === 'crouch' ? 0.09 : kind === 'sprint' ? 0.62 : 0.32) * rr(0.82, 1.15) * (opt.foot ? 0.94 : 1);
      const gap = kind === 'sprint' ? rr(0.025, 0.04) : kind === 'crouch' ? rr(0.11, 0.16) : rr(0.06, 0.09); // heel -> toe
      const heel = kind === 'crouch' ? 0.35 : kind === 'sprint' ? 1.15 : 1;  // crouching rolls the foot down quietly
      const scuffLen = kind === 'sprint' ? rr(0.09, 0.14) : kind === 'crouch' ? rr(0.12, 0.2) : rr(0.05, 0.09);
      // body weight: a deep thump under every surface (heavier when sprinting)
      thump(s, out, t, 110 * pv, 38 * pv, lv * (kind === 'sprint' ? 1.25 : 0.95), kind === 'sprint' ? 0.16 : 0.12);
      if (surf === 'tile') {
        burst(s, out, t, 'bandpass', 2600 * pv, 1.4, lv * 0.55 * heel, 0.001, rr(0.018, 0.03));        // hard heel click
        burst(s, out, t, 'bandpass', 520 * pv, 2.5, lv * 0.5 * heel, 0.002, 0.06);                         // knock
        burst(s, out, t + gap, 'bandpass', 3200 * pv, 1.2, lv * 0.3, 0.001, 0.025);                        // toe click
        burst(s, out, t + gap, 'lowpass', 1800 * pv, 0.8, lv * 0.22, 0.004, scuffLen, 'pink');             // grit scuff
      } else if (surf === 'concrete') {
        burst(s, out, t, 'lowpass', 900 * pv, 1.2, lv * 0.7 * heel, 0.003, 0.07, 'pink');                 // dull heel
        burst(s, out, t + gap * 0.6, 'bandpass', 1500 * pv, 0.7, lv * 0.4, 0.01, scuffLen * 1.6, 'pink'); // gritty drag
        burst(s, out, t + gap, 'highpass', 4200, 0.7, lv * 0.12, 0.002, 0.05);                            // grit
      } else if (surf === 'wood') {
        burst(s, out, t, 'bandpass', 210 * pv, 7, lv * 1.2 * heel, 0.002, 0.14);                          // hollow board
        burst(s, out, t, 'bandpass', 640 * pv, 4, lv * 0.45 * heel, 0.002, 0.08);
        burst(s, out, t + gap, 'bandpass', 300 * pv, 5, lv * 0.5, 0.003, 0.09);
        if (R() < (kind === 'sprint' ? 0.15 : 0.3)) creak(s, out, t + gap + 0.02, rr(0.18, 0.32), lv * 0.35, rr(500, 900));
      } else if (surf === 'metal') {
        burst(s, out, t, 'bandpass', 1400 * pv, 1.5, lv * 0.45 * heel, 0.001, 0.03);
        partials(s, out, t, [[312 * pv, 0.5, 0.35], [497 * pv, 0.35, 0.28], [833 * pv, 0.22, 0.2], [1291 * pv, 0.12, 0.14], [1976 * pv, 0.06, 0.1]], lv * heel);
        partials(s, out, t + gap, [[351 * pv, 0.3, 0.22], [902 * pv, 0.14, 0.15]], lv * 0.6);           // plate rattle on toe
      } else { // wet: wax slurry and water
        burst(s, out, t, 'lowpass', 700 * pv, 1, lv * 0.6 * heel, 0.004, 0.08, 'pink');
        const f = burst(s, out, t + 0.01, 'bandpass', 1400 * pv, 2.5, lv * 0.6, 0.008, 0.2);
        f.frequency.setValueAtTime(1400 * pv, t + 0.01);
        f.frequency.linearRampToValueAtTime(2500 * pv, t + 0.08);
        f.frequency.linearRampToValueAtTime(900 * pv, t + 0.21);
        const f2 = burst(s, out, t + gap + 0.03, 'bandpass', 2100 * pv, 4, lv * 0.3, 0.01, 0.15);          // suck as the sole lifts
        f2.frequency.setValueAtTime(900 * pv, t + gap + 0.03); f2.frequency.linearRampToValueAtTime(2600 * pv, t + gap + 0.16);
      }
      // sprinting: cloth and gear jostle
      if (kind === 'sprint') burst(s, out, t + rr(0.02, 0.06), 'bandpass', rr(3500, 5000), 1.2, lv * 0.08, 0.02, 0.09, 'pink');
    },
  },

  // ---------------------------------------------------------------- pickups / items
  fuse: {
    dur: 2.4, wet: 0.3, prio: 6,
    build(s, out, t) {
      partials(s, out, t, [[2793, 0.22, 0.7], [4224, 0.14, 0.45], [6070, 0.08, 0.3], [1870, 0.06, 0.9]], 1);
      partials(s, out, t + 0.07, [[3136, 0.12, 0.5], [4702, 0.07, 0.35]], 1);
      burst(s, out, t, 'highpass', 3000, 0.7, 0.15, 0.001, 0.02);
      // electric hum swell
      const hum = s.ctx.createGain(); hum.gain.value = 0; hum.connect(out);
      hum.gain.setValueAtTime(0, t + 0.1); hum.gain.linearRampToValueAtTime(0.13, t + 0.8); hum.gain.exponentialRampToValueAtTime(0.0001, t + 2.3);
      const lp = s.filter('lowpass', 500, 2, hum);
      s.osc('sawtooth', 50, lp, t + 0.1, t + 2.35); s.osc('sawtooth', 100.4, lp, t + 0.1, t + 2.35);
      lp.frequency.setValueAtTime(200, t + 0.1); lp.frequency.linearRampToValueAtTime(900, t + 0.8); lp.frequency.linearRampToValueAtTime(300, t + 2.2);
    },
  },
  battery: {
    dur: 0.4, wet: 0.15, prio: 5,
    build(s, out, t) {
      burst(s, out, t, 'highpass', 2500, 0.7, 0.3, 0.001, 0.012);
      burst(s, out, t + 0.1, 'bandpass', 1700, 2, 0.45, 0.001, 0.03);
      thump(s, out, t + 0.1, 900, 400, 0.12, 0.04);
    },
  },
  note: {
    dur: 1.0, wet: 0.1, prio: 5,
    build(s, out, t) {
      const g = s.ctx.createGain(); g.gain.value = 0; g.connect(out);
      const bp = s.filter('bandpass', 3200, 0.6, g); const hp = s.filter('highpass', 900, 0.7, bp);
      s.noise(hp, t, 0.9, 'white');
      let tt = t;
      g.gain.setValueAtTime(0, t);
      for (let i = 0; i < 10; i++) { // crinkles
        tt += rr(0.03, 0.09);
        g.gain.setValueAtTime(0.0001, tt); g.gain.linearRampToValueAtTime(rr(0.08, 0.3), tt + 0.008); g.gain.linearRampToValueAtTime(rr(0.01, 0.05), tt + 0.03);
      }
      g.gain.linearRampToValueAtTime(0, tt + 0.08);
    },
  },
  flashlightOn: {
    dur: 0.2, wet: 0.08, prio: 4,
    build(s, out, t) {
      burst(s, out, t, 'highpass', 3500, 0.7, 0.25, 0.001, 0.008);
      burst(s, out, t + 0.018, 'bandpass', 2200, 3, 0.2, 0.001, 0.02);
    },
  },
  flashlightOff: {
    dur: 0.2, wet: 0.08, prio: 4,
    build(s, out, t) {
      burst(s, out, t, 'bandpass', 1800, 3, 0.22, 0.001, 0.02);
      burst(s, out, t + 0.015, 'highpass', 2500, 0.7, 0.15, 0.001, 0.008);
    },
  },
  flashlightDead: { // dull click, nothing happens
    dur: 0.25, wet: 0.05, prio: 4,
    build(s, out, t) {
      burst(s, out, t, 'bandpass', 1200, 4, 0.35, 0.001, 0.025);
      burst(s, out, t + 0.03, 'lowpass', 700, 1, 0.16, 0.001, 0.04);
    },
  },
  flashlightDying: { // bulb fizzles out
    dur: 0.8, wet: 0.1, prio: 4,
    build(s, out, t) {
      const g = s.ctx.createGain(); g.gain.value = 0; g.connect(out);
      for (let i = 0; i < 8; i++) { const tt = t + i * 0.07 + R() * 0.03; g.gain.setValueAtTime(rr(0.02, 0.09) * (1 - i / 9), tt); g.gain.setValueAtTime(0, tt + 0.03); }
      const bp = s.filter('bandpass', 3000, 2, g); s.osc('sawtooth', 120, bp, t, t + 0.7);
      s.noise(bp, t, 0.7);
    },
  },
  lockerOpen: { // latch + creak open
    dur: 1.4, wet: 0.3, prio: 6,
    build(s, out, t) {
      burst(s, out, t, 'bandpass', 2400, 3, 0.25, 0.001, 0.03);
      partials(s, out, t + 0.01, [[523, 0.06, 0.4], [1213, 0.04, 0.25], [2090, 0.03, 0.15]], 1);
      creak(s, out, t + 0.08, 1.1, 0.5, rr(700, 1000));
    },
  },
  lockerClose: { // creak, then sheet-metal clank
    dur: 1.6, wet: 0.35, prio: 6,
    build(s, out, t) {
      creak(s, out, t, 0.6, 0.4, rr(800, 1200));
      const c = t + 0.6;
      burst(s, out, c, 'lowpass', 1800, 1, 0.45, 0.001, 0.12);
      thump(s, out, c, 140, 70, 0.3, 0.12);
      partials(s, out, c, [[311, 0.1, 0.7], [742, 0.07, 0.5], [1287, 0.05, 0.35], [2140, 0.03, 0.2]], 1);
    },
  },

  // ---------------------------------------------------------------- scares / stingers
  glimpse: {
    dur: 2.8, wet: 0.5, prio: 9,
    build(s, out, t) {
      const g = s.envGain(out, t, 0.012, 0.42, 2.2, 0.15);
      const bp = s.filter('bandpass', 500, 7, g);
      bp.frequency.setValueAtTime(400, t); bp.frequency.exponentialRampToValueAtTime(3200, t + 0.25); bp.frequency.exponentialRampToValueAtTime(900, t + 2.2);
      const pre = s.gain(0.5, bp);
      for (const [f, d] of [[466.2, -8], [493.9, 6], [698.5, -12], [739.9, 9], [233.1, 0]]) {
        const o = s.osc('sawtooth', f, pre, t, t + 2.5, d);
        o.frequency.setValueAtTime(f, t); o.frequency.linearRampToValueAtTime(f * 1.03, t + 2.4);
      }
      burst(s, out, t, 'lowpass', 4000, 0.7, 0.4, 0.002, 0.3);
      thump(s, out, t, 70, 35, 0.5, 0.5);
    },
  },
  knock: { // three heavy knuckle blows on the locker door from outside, then the door rattles in its frame
    dur: 2.4, wet: 0.35, prio: 9,
    build(s, out, t) {
      const times = [0, 0.42, 0.78];
      for (let i = 0; i < times.length; i++) {
        const k = t + times[i] + rr(-0.02, 0.02), lv = 0.85 + i * 0.1;
        thump(s, out, k, rr(150, 175), 60, 0.55 * lv, 0.14);
        burst(s, out, k, 'bandpass', rr(380, 460), 3, 0.5 * lv, 0.001, 0.09);
        partials(s, out, k, [[rr(610, 650), 0.16, 0.35], [rr(1180, 1240), 0.08, 0.25], [rr(1890, 1960), 0.05, 0.18]], lv);
      }
      for (let i = 0; i < 9; i++) { // rattle
        const k = t + 1.05 + i * rr(0.045, 0.07);
        burst(s, out, k, 'bandpass', rr(1400, 2600), 4, rr(0.12, 0.22) * (1 - i / 10), 0.001, 0.035);
      }
    },
  },
  lampBurst: { // bulb pops: glass crack, electric sizzle, falling shards
    dur: 2.2, wet: 0.45, prio: 8,
    build(s, out, t) {
      burst(s, out, t, 'highpass', 2500, 0.7, 0.75, 0.001, 0.05);
      thump(s, out, t, 220, 70, 0.35, 0.12);
      const z = s.envGain(out, t + 0.02, 0.005, 0.16, 0.6, 0.05);
      const zf = s.filter('bandpass', 3500, 1.5, z); s.noise(zf, t + 0.02, 0.7);
      s.osc('sawtooth', 120, s.filter('bandpass', 900, 3, s.envGain(out, t + 0.02, 0.005, 0.07, 0.4)), t + 0.02, t + 0.5);
      for (let i = 0; i < 12; i++) { // shards
        const k = t + 0.35 + rr(0, 0.9);
        partials(s, out, k, [[rr(3800, 6500), rr(0.03, 0.08), rr(0.05, 0.15)], [rr(7000, 9000), 0.03, 0.06]], 1);
      }
    },
  },
  apparition: { // close, dry hiss and wet crackle with a high string scrape
    dur: 2.2, wet: 0.3, prio: 9,
    build(s, out, t) {
      const g = s.envGain(out, t, 0.01, 0.5, 1.0, 0.1);
      const bp = s.filter('bandpass', 3000, 2, g);
      bp.frequency.setValueAtTime(5200, t); bp.frequency.exponentialRampToValueAtTime(1400, t + 1.0);
      s.noise(bp, t, 1.2);
      const pre = s.gain(0.35, s.filter('bandpass', 1800, 6, s.envGain(out, t, 0.004, 0.5, 1.6)));
      for (const f of [1244.5, 1318.5, 1864.7]) { const o = s.osc('sawtooth', f, pre, t, t + 1.8); o.frequency.setValueAtTime(f, t); o.frequency.linearRampToValueAtTime(f * 0.94, t + 1.7); }
      for (let i = 0; i < 16; i++) burst(s, out, t + rr(0, 0.8), 'bandpass', rr(700, 2500), 6, rr(0.05, 0.14), 0.001, 0.02);
      thump(s, out, t, 80, 30, 0.6, 0.6);
    },
  },
  gutter: { // a gust through the room and a row of wicks snuffed out
    dur: 2.2, wet: 0.35, prio: 8,
    build(s, out, t) {
      const bp = s.filter('bandpass', 420, 1.1, s.envGain(out, t, 0.12, 0.6, 1.3)); bp.frequency.setValueAtTime(260, t); bp.frequency.linearRampToValueAtTime(950, t + 0.25); bp.frequency.exponentialRampToValueAtTime(180, t + 1.5);
      s.noise(bp, t, 1.7, 'pink');
      for (let i = 0; i < 9; i++) burst(s, out, t + 0.1 + i * rr(0.015, 0.05), 'bandpass', rr(1800, 3600), 1.5, rr(0.08, 0.18), 0.004, 0.06);
      thump(s, out, t + 0.08, 70, 32, 0.45, 0.5);
    },
  },
  breath: { // one long wet breath out, right at your neck
    dur: 2.4, wet: 0.08, prio: 9, ref: 2,
    build(s, out, t) {
      for (const [f, q, a] of [[520, 3, 0.75], [1150, 4, 0.4], [2500, 3, 0.16]]) { const bp = s.filter('bandpass', f, q, s.envGain(out, t, 0.35, a, 1.4)); bp.frequency.setValueAtTime(f * 1.15, t); bp.frequency.linearRampToValueAtTime(f * 0.7, t + 1.8); s.noise(bp, t, 2.0, 'pink'); }
      for (let i = 0; i < 14; i++) burst(s, out, t + 0.3 + rr(0, 1.3), 'bandpass', rr(500, 1300), 8, rr(0.05, 0.16), 0.002, 0.02);
    },
  },
  surge: { // the old switchgear takes the load: rising electrical whine, arc crackle, then a bang
    dur: 4.2, wet: 0.6, prio: 9,
    build(s, out, t) {
      const g = s.envGain(out, t, 1.4, 0.22, 0.4, 0.05);
      const lp = s.filter('lowpass', 1500, 4, g);
      for (const f of [50, 100.5, 150.2]) { const o = s.osc('sawtooth', f, lp, t, t + 2.0); o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * 3.2, t + 1.75); }
      for (let i = 0; i < 26; i++) burst(s, out, t + 0.6 + rr(0, 1.2), 'highpass', rr(2000, 5000), 1, rr(0.08, 0.25), 0.001, rr(0.01, 0.04));
      thump(s, out, t + 1.8, 90, 25, 1.0, 1.2);
      burst(s, out, t + 1.8, 'lowpass', 1200, 0.8, 0.9, 0.002, 0.9, 'brown');
      partials(s, out, t + 1.82, [[171, 0.2, 2.0], [347, 0.12, 1.5], [729, 0.06, 1.0]], 1);
    },
  },
  howl: { // the Tallow Man, far off, answering the lights coming on
    dur: 4.5, wet: 0.95, prio: 8,
    build(s, out, t) {
      const g = s.envGain(out, t, 0.5, 0.5, 3.2, 0.3);
      const f1 = s.filter('bandpass', 700, 5, g), f2 = s.filter('bandpass', 1150, 7, g);
      const pre = s.gain(0.5); pre.connect(f1); pre.connect(f2);
      for (const [f, dt] of [[155, -10], [157, 9], [310, 4]]) {
        const o = s.osc('sawtooth', f, pre, t, t + 3.8, dt);
        o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * 1.9, t + 1.2); o.frequency.exponentialRampToValueAtTime(f * 0.7, t + 3.7);
      }
      const n = s.filter('bandpass', 2400, 1, s.envGain(out, t, 0.3, 0.12, 3.0)); s.noise(n, t, 3.5);
    },
  },
  slam: { // big distant boom, positional
    dur: 4, wet: 0.9, prio: 8,
    build(s, out, t) {
      thump(s, out, t, 60, 28, 0.9, 1.4);
      burst(s, out, t, 'lowpass', 320, 1, 0.8, 0.003, 1.1, 'brown');
      burst(s, out, t, 'bandpass', 900, 1, 0.2, 0.002, 0.25);
      partials(s, out, t + 0.01, [[183, 0.2, 2.2], [393, 0.12, 1.6], [611, 0.08, 1.2], [1047, 0.04, 0.8]], 1);
    },
  },
  blackout: { // power dies: electric hum drops + thunk
    dur: 1.8, wet: 0.5, prio: 7,
    build(s, out, t) {
      const g = s.envGain(out, t, 0.01, 0.12, 1.2);
      const lp = s.filter('lowpass', 900, 3, g);
      const o = s.osc('sawtooth', 120, lp, t, t + 1.3); o.frequency.setValueAtTime(120, t); o.frequency.exponentialRampToValueAtTime(25, t + 1.1);
      lp.frequency.setValueAtTime(900, t); lp.frequency.exponentialRampToValueAtTime(120, t + 1.1);
      thump(s, out, t, 90, 40, 0.4, 0.3);
      burst(s, out, t, 'bandpass', 2000, 2, 0.15, 0.001, 0.05);
    },
  },
  chase: { // enemySpotted: brass blare + rising screech
    dur: 2.4, wet: 0.45, prio: 9,
    build(s, out, t) {
      const g = s.envGain(out, t, 0.06, 0.45, 0.7, 0.45);
      const lp = s.filter('lowpass', 300, 2, g);
      lp.frequency.setValueAtTime(300, t); lp.frequency.exponentialRampToValueAtTime(2600, t + 0.12); lp.frequency.exponentialRampToValueAtTime(700, t + 1.2);
      const dr = s.shaper(lp); const pre = s.gain(0.7, dr);
      for (const [f, d] of [[110, 0], [116.5, 5], [164.8, -6], [55, 0]]) s.osc('sawtooth', f, pre, t, t + 1.3, d);
      // rising screech
      const sg = s.ctx.createGain(); sg.gain.value = 0; sg.connect(out);
      sg.gain.setValueAtTime(0, t + 0.1); sg.gain.linearRampToValueAtTime(0.12, t + 0.9); sg.gain.exponentialRampToValueAtTime(0.0001, t + 2.2);
      const bp = s.filter('bandpass', 900, 6, sg); bp.frequency.setValueAtTime(900, t + 0.1); bp.frequency.exponentialRampToValueAtTime(2900, t + 1.4);
      for (const f of [820, 868]) { const o = s.osc('sawtooth', f, bp, t + 0.1, t + 2.25); o.frequency.setValueAtTime(f, t + 0.1); o.frequency.exponentialRampToValueAtTime(f * 3.2, t + 1.5); }
      burst(s, out, t, 'lowpass', 3000, 0.7, 0.3, 0.002, 0.2);
    },
  },
  death: { // loud distorted screech + noise burst + low hit
    dur: 2.6, wet: 0.5, prio: 10,
    build(s, out, t) {
      const g = s.envGain(out, t, 0.01, 0.6, 1.4, 0.5);
      const bp = s.filter('bandpass', 1400, 2, g);
      bp.frequency.setValueAtTime(1100, t); bp.frequency.exponentialRampToValueAtTime(2600, t + 0.8);
      const dr = s.shaper(bp); const pre = s.gain(1.2, dr);
      for (const [f, d] of [[900, 0], [951, 0], [1322, 0], [452, 0]]) {
        const o = s.osc('sawtooth', f, pre, t, t + 2.0, d);
        o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * 1.9, t + 0.7); o.frequency.exponentialRampToValueAtTime(f * 1.4, t + 1.9);
      }
      s.osc('sine', 13, s.gain(500, bp.frequency), t, t + 2); // vibrato on the filter
      burst(s, out, t, 'lowpass', 6000, 0.7, 0.55, 0.002, 0.8);
      thump(s, out, t, 70, 24, 1.2, 1.5);
    },
  },
  ringing: { // tinnitus after death, outlives the game fade
    dur: 6.5, wet: 0.0, prio: 10, bus: 'post',
    build(s, out, t) {
      const g = s.ctx.createGain(); g.gain.value = 0; g.connect(out);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.025, t + 0.6); g.gain.exponentialRampToValueAtTime(0.0001, t + 6.2);
      s.osc('sine', 3520, g, t, t + 6.3); s.osc('sine', 3527, s.gain(0.5, g), t, t + 6.3);
    },
  },
  win: { // lift motor hum rising, then a bell
    dur: 9, wet: 0.45, prio: 10,
    build(s, out, t) {
      const g = s.ctx.createGain(); g.gain.value = 0; g.connect(out);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.22, t + 1.5); g.gain.setValueAtTime(0.22, t + 3.4); g.gain.linearRampToValueAtTime(0, t + 4.2);
      const trem = s.gain(1, g); // rattle
      s.osc('sine', 9, s.gain(0.25, trem.gain), t, t + 4.3);
      const lp = s.filter('lowpass', 500, 1.5, trem); lp.frequency.setValueAtTime(250, t); lp.frequency.linearRampToValueAtTime(900, t + 3.5);
      for (const [f0, f1] of [[38, 72], [76, 144], [114.5, 216]]) { const o = s.osc('sawtooth', f0, lp, t, t + 4.3); o.frequency.setValueAtTime(f0, t); o.frequency.linearRampToValueAtTime(f1, t + 3.5); }
      thump(s, out, t, 80, 40, 0.3, 0.3); // the car lurches
      const b = t + 3.9; // bell
      const base = 880;
      const ratios = [[0.56, 0.18, 4], [0.92, 0.12, 3], [1.19, 0.1, 2.2], [1.71, 0.08, 1.8], [2, 0.08, 1.6], [2.74, 0.05, 1.2], [3, 0.05, 1], [3.76, 0.03, 0.8]];
      partials(s, out, b, ratios.map(([r, a, d]) => [base * r, a, d]), 1);
      burst(s, out, b, 'highpass', 4000, 0.7, 0.06, 0.001, 0.02);
    },
  },
  fusesComplete: { // distant machinery powering up
    dur: 5.5, wet: 0.8, prio: 8,
    build(s, out, t) {
      burst(s, out, t, 'lowpass', 400, 1, 0.5, 0.003, 0.6, 'brown'); // breaker clunk
      thump(s, out, t, 90, 45, 0.5, 0.35);
      const g = s.ctx.createGain(); g.gain.value = 0; g.connect(out);
      g.gain.setValueAtTime(0, t + 0.2); g.gain.linearRampToValueAtTime(0.3, t + 2.5); g.gain.setValueAtTime(0.3, t + 3.6); g.gain.linearRampToValueAtTime(0, t + 5.2);
      const lp = s.filter('lowpass', 200, 1.5, g); lp.frequency.setValueAtTime(150, t); lp.frequency.linearRampToValueAtTime(700, t + 3);
      for (const [f0, f1] of [[25, 50], [50.3, 100], [75, 150]]) { const o = s.osc('sawtooth', f0, lp, t + 0.2, t + 5.3); o.frequency.setValueAtTime(f0, t + 0.2); o.frequency.exponentialRampToValueAtTime(f1, t + 3); }
      creak(s, out, t + 1.2, 1.8, 0.2, 500);
    },
  },

  // ---------------------------------------------------------------- UI (never ducked)
  uiClick: {
    dur: 0.1, wet: 0, prio: 3, bus: 'ui',
    build(s, out, t) { const g = s.envGain(out, t, 0.001, 0.06, 0.04); s.osc('sine', 1650, g, t, t + 0.06); burst(s, out, t, 'highpass', 4000, 0.7, 0.03, 0.001, 0.006); },
  },
  uiHover: {
    dur: 0.08, wet: 0, prio: 1, bus: 'ui',
    build(s, out, t) { const g = s.envGain(out, t, 0.002, 0.022, 0.03); s.osc('sine', 1150, g, t, t + 0.05); },
  },

  // ---------------------------------------------------------------- ambience one-shots (positional)
  drip: {
    dur: 1.2, wet: 0.7, prio: 1, ref: 5, rolloff: 1,
    build(s, out, t) {
      const n = R() < 0.4 ? 2 : 1;
      for (let i = 0; i < n; i++) {
        const tt = t + i * rr(0.25, 0.6), f = rr(1100, 2200);
        const g = s.envGain(out, tt, 0.001, 0.35, 0.07);
        const o = s.osc('sine', f, g, tt, tt + 0.1); o.frequency.setValueAtTime(f * 0.6, tt); o.frequency.exponentialRampToValueAtTime(f * 1.4, tt + 0.03);
        burst(s, out, tt, 'bandpass', 3000, 2, 0.04, 0.001, 0.02);
      }
    },
  },
  creak: {
    dur: 2.6, wet: 0.7, prio: 1, ref: 5, rolloff: 1,
    build(s, out, t) { creak(s, out, t, rr(1.2, 2.3), 0.6); },
  },
  groan: { // metal groan: low saw through resonances with slow bend
    dur: 4.2, wet: 0.8, prio: 1, ref: 5, rolloff: 1,
    build(s, out, t) {
      const d = rr(2.5, 3.8);
      const g = s.ctx.createGain(); g.gain.value = 0; g.connect(out);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.6, t + d * 0.4); g.gain.linearRampToValueAtTime(0, t + d);
      const pre = s.gain(1);
      for (const [f, q] of [[rr(280, 360), 12], [rr(640, 760), 16], [rr(1300, 1500), 20]]) pre.connect(s.filter('bandpass', f, q, g));
      const f0 = rr(45, 80);
      const o = s.osc('sawtooth', f0, pre, t, t + d + 0.05); o.frequency.setValueAtTime(f0, t); o.frequency.linearRampToValueAtTime(f0 * rr(0.75, 1.3), t + d);
      s.osc('sawtooth', f0 * 1.007, pre, t, t + d + 0.05);
    },
  },
  thud: { // something heavy falls far away
    dur: 2.5, wet: 0.85, prio: 1, ref: 5, rolloff: 1,
    build(s, out, t) {
      thump(s, out, t, 70, 35, 0.6, 0.6);
      burst(s, out, t, 'lowpass', 280, 1, 0.5, 0.004, 0.5, 'brown');
      if (R() < 0.5) thump(s, out, t + rr(0.25, 0.5), 60, 32, 0.3, 0.4);
    },
  },
  crackle: { // wax crackle: cluster of tiny clicks
    dur: 2.0, wet: 0.6, prio: 1, ref: 5, rolloff: 1,
    build(s, out, t) {
      const g = s.ctx.createGain(); g.gain.value = 0; g.connect(out);
      const bp = s.filter('bandpass', 2600, 1.5, g); s.noise(bp, t, 1.8);
      let tt = t;
      for (let i = 0; i < 26; i++) {
        tt += -Math.log(1 - R() * 0.99) * 0.055;
        if (tt > t + 1.75) break;
        g.gain.setValueAtTime(rr(0.2, 0.8), tt); g.gain.setTargetAtTime(0, tt + 0.002, 0.004);
      }
    },
  },

  // ---------------------------------------------------------------- enemy (played into the enemy bus)
  enemyStep: { // heavy, slow, wet (reverb comes from the enemy chain's own send)
    dur: 0.8, wet: 0, prio: 4, bus: 'enemy',
    build(s, out, t, opt = {}) {
      const lv = opt.level ?? 1;
      thump(s, out, t, 62, 30, 0.75 * lv, 0.3);
      burst(s, out, t, 'lowpass', 500, 1, 0.45 * lv, 0.006, 0.22, 'pink');
      const f = burst(s, out, t + 0.025, 'bandpass', 1000, 3, 0.25 * lv, 0.008, 0.18);
      f.frequency.setValueAtTime(1100, t + 0.025); f.frequency.exponentialRampToValueAtTime(380, t + 0.2);
    },
  },
  sniff: {
    dur: 1.6, wet: 0, prio: 4, bus: 'enemy',
    build(s, out, t) {
      const n = 2 + Math.floor(R() * 3);
      for (let i = 0; i < n; i++) {
        const tt = t + i * rr(0.14, 0.2);
        const g = s.ctx.createGain(); g.gain.value = 0; g.connect(out);
        g.gain.setValueAtTime(0, tt); g.gain.linearRampToValueAtTime(0.4, tt + 0.03); g.gain.linearRampToValueAtTime(0.25, tt + 0.08); g.gain.linearRampToValueAtTime(0, tt + 0.12);
        const bp = s.filter('bandpass', rr(1800, 2600), 1.5, g); const hp = s.filter('highpass', 800, 0.7, bp);
        s.noise(hp, tt, 0.13);
      }
    },
  },
};
