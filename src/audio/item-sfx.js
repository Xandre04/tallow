// TALLOW audio — one-shot recipes for the carried items (bottles, candles, wind-up lantern). Same recipe format as
// sfx.js; registered into the shared SFX table by registerItemSfx() so audio.playSfx(name, pos) and the generic
// `pickup` handler (which plays SFX[kind]) pick them up without touching audio.js or sfx.js.
import { SFX } from './sfx.js';

const R = Math.random;
const rr = (a, b) => a + (b - a) * R();

function partials(s, out, t, list, level) {
  for (const [f, a, d] of list) {
    const g = s.envGain(out, t, 0.002, a * level, d);
    s.osc('sine', f, g, t, t + d + 0.05);
  }
}
function burst(s, out, t, type, freq, Q, peak, attack, decay, kind = 'white') {
  const g = s.envGain(out, t, attack, peak, decay);
  const f = s.filter(type, freq, Q, g);
  s.noise(f, t, attack + decay + 0.02, kind);
  return f;
}
function thump(s, out, t, f0, f1, peak, decay) {
  const g = s.envGain(out, t, 0.004, peak, decay);
  const o = s.osc('sine', f0, g, t, t + decay + 0.05);
  o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + decay * 0.8);
}
/** A short glassy ring: a few inharmonic partials around f. */
function glassTink(s, out, t, f, level, decay = 0.25) {
  partials(s, out, t, [[f, 0.5, decay], [f * 2.31, 0.3, decay * 0.7], [f * 3.87, 0.15, decay * 0.45]], level);
}

export const ITEM_SFX = {
  // pickups (played by audio.js for `pickup` events whose kind matches)
  bottle: {
    dur: 0.6, wet: 0.15, prio: 5,
    build(s, out, t) { glassTink(s, out, t, rr(1500, 1800), 0.18, 0.35); glassTink(s, out, t + 0.06, rr(2100, 2500), 0.1, 0.2); },
  },
  candle: {
    dur: 0.4, wet: 0.1, prio: 5,
    build(s, out, t) { burst(s, out, t, 'bandpass', 900, 1.5, 0.22, 0.003, 0.06, 'pink'); burst(s, out, t + 0.07, 'bandpass', 1300, 1.5, 0.14, 0.003, 0.05, 'pink'); },
  },
  lantern: {
    dur: 0.9, wet: 0.2, prio: 5,
    build(s, out, t) {
      partials(s, out, t, [[1180, 0.12, 0.5], [1730, 0.08, 0.4], [2650, 0.05, 0.3]], 1);
      burst(s, out, t + 0.12, 'bandpass', 2200, 3, 0.2, 0.001, 0.03);
      thump(s, out, t + 0.12, 500, 200, 0.12, 0.05);
    },
  },
  // bottle in flight
  throwWhoosh: {
    dur: 0.4, wet: 0.05, prio: 3,
    build(s, out, t) {
      const g = s.envGain(out, t, 0.06, 0.12, 0.2);
      const f = s.filter('bandpass', 700, 1.2, g); s.noise(f, t, 0.3, 'pink');
      f.frequency.setValueAtTime(500, t); f.frequency.exponentialRampToValueAtTime(1800, t + 0.12); f.frequency.exponentialRampToValueAtTime(600, t + 0.28);
    },
  },
  bottleBounce: {
    dur: 0.5, wet: 0.3, prio: 5,
    build(s, out, t) { thump(s, out, t, 380, 160, 0.3, 0.06); glassTink(s, out, t, rr(1300, 1700), 0.35, 0.3); },
  },
  shatter: { // glass bottle bursting: sharp crack, body thud, then a spray of tinkling shards
    dur: 1.8, wet: 0.5, prio: 8, ref: 3, rolloff: 1.0,
    build(s, out, t) {
      burst(s, out, t, 'highpass', 3000, 0.7, 0.9, 0.001, 0.06);
      burst(s, out, t, 'bandpass', 1800, 0.8, 0.5, 0.001, 0.12);
      thump(s, out, t, 260, 90, 0.35, 0.09);
      const z = s.envGain(out, t + 0.01, 0.004, 0.22, 0.35);
      s.noise(s.filter('bandpass', 5200, 1.1, z), t + 0.01, 0.4);
      for (let i = 0; i < 16; i++) {
        const k = t + 0.03 + Math.pow(R(), 1.6) * 0.9;
        partials(s, out, k, [[rr(3200, 7500), rr(0.05, 0.14), rr(0.04, 0.14)], [rr(7500, 10000), 0.04, 0.05]], 1);
      }
    },
  },
  // candles
  candleLight: { // match strike, flare
    dur: 1.0, wet: 0.12, prio: 5,
    build(s, out, t) {
      burst(s, out, t, 'bandpass', 3800, 1.2, 0.18, 0.005, 0.12);
      const g = s.envGain(out, t + 0.12, 0.03, 0.12, 0.5);
      s.noise(s.filter('lowpass', 1200, 0.7, g), t + 0.12, 0.6, 'pink');
      thump(s, out, t + 0.13, 120, 60, 0.08, 0.15);
    },
  },
  snuff: { // a wet, soft hiss: the flame pinched out
    dur: 0.8, wet: 0.35, prio: 6, ref: 2,
    build(s, out, t) {
      const g = s.envGain(out, t, 0.02, 0.16, 0.55);
      const f = s.filter('bandpass', 2400, 0.9, g); s.noise(f, t, 0.6);
      f.frequency.setValueAtTime(3200, t); f.frequency.exponentialRampToValueAtTime(900, t + 0.5);
    },
  },
  // lantern
  ratchet: { // three hard clicks of a crank ratchet over a spring whine
    dur: 0.45, wet: 0.35, prio: 6,
    build(s, out, t, opt = {}) {
      const lv = opt.level ?? 1;
      for (let i = 0; i < 3; i++) {
        const k = t + i * 0.09 + rr(0, 0.012);
        burst(s, out, k, 'bandpass', rr(2600, 3300), 4, 0.42 * lv, 0.0008, 0.018);
        burst(s, out, k, 'bandpass', rr(900, 1100), 6, 0.25 * lv, 0.001, 0.03);
      }
      const g = s.envGain(out, t, 0.05, 0.04 * lv, 0.2, 0.1);
      s.osc('triangle', 380 + (opt.pitch || 0) * 300, s.filter('bandpass', 700, 4, g), t, t + 0.4);
    },
  },
  lanternOn: {
    dur: 0.3, wet: 0.1, prio: 4,
    build(s, out, t) { burst(s, out, t, 'bandpass', 1900, 3, 0.25, 0.001, 0.025); partials(s, out, t, [[1400, 0.05, 0.15]], 1); },
  },
};

export function registerItemSfx() {
  for (const k of Object.keys(ITEM_SFX)) if (!SFX[k]) SFX[k] = ITEM_SFX[k];
}
