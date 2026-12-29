// Sounds of the Tallow Man's moves (moves.js): loading, leaping, landing, climbing, a palm on the wall, being struck.
import { SFX } from '../audio/sfx.js';
const R = Math.random, rr = (a, b) => a + (b - a) * R();
function burst(s, out, t, type, freq, Q, peak, attack, decay, kind = 'pink') { const g = s.envGain(out, t, attack, peak, decay), f = s.filter(type, freq, Q, g); s.noise(f, t, attack + decay + 0.03, kind); return f; }
function voice(s, out, t, f0, f1, peak, attack, decay, formant, Q = 4) {
  const g = s.envGain(out, t, attack, peak, decay), f = s.filter('bandpass', formant, Q, g), end = t + attack + decay + 0.05;
  for (const d of [-14, 9]) { const o = s.osc('sawtooth', f0, f, t, end, d); o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, end); } return f;
}
function thump(s, out, t, f0, f1, peak, decay) { const g = s.envGain(out, t, 0.004, peak, decay), o = s.osc('sine', f0, g, t, t + decay + 0.05); o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + decay * 0.8); }
const wet = (s, out, t, n, span, k = 1) => { for (let i = 0; i < n; i++) burst(s, out, t + R() * span, 'bandpass', rr(380, 1100), 7, 0.16 * k, 0.005, 0.05); };
Object.assign(SFX, {
  tkLoad: { dur: 0.9, wet: 0.35, prio: 8, ref: 4, build(s, out, t) { voice(s, out, t, 58, 92, 0.6, 0.3, 0.25, 340).frequency.exponentialRampToValueAtTime(760, t + 0.5); burst(s, out, t, 'bandpass', 900, 1.2, 0.2, 0.35, 0.15); wet(s, out, t, 6, 0.4); } },
  tkLeap: { dur: 1.1, wet: 0.5, prio: 9, ref: 5, build(s, out, t) { const f = voice(s, out, t, 150, 88, 0.75, 0.05, 0.7, 900, 3); f.frequency.exponentialRampToValueAtTime(420, t + 0.7); const w = burst(s, out, t, 'bandpass', 500, 0.9, 0.4, 0.2, 0.3); w.frequency.exponentialRampToValueAtTime(1800, t + 0.4); thump(s, out, t, 100, 40, 0.6, 0.12); } },
  tkLand: { dur: 1.2, wet: 0.5, prio: 9, ref: 5, build(s, out, t) { for (const d of [0, 0.03, 0.09]) { thump(s, out, t + d, rr(70, 90), 26, 0.9, 0.24); burst(s, out, t + d, 'lowpass', 600, 0.8, 0.6, 0.002, 0.1, 'brown'); } wet(s, out, t, 10, 0.4, 1.3); } },
  tkClimb: { dur: 1.2, wet: 0.35, prio: 6, ref: 3, build(s, out, t) { for (let i = 0; i < 4; i++) { const d = i * 0.17 + rr(0, 0.05); thump(s, out, t + d, rr(150, 200), 80, 0.35, 0.08); burst(s, out, t + d, 'bandpass', rr(500, 900), 2, 0.25, 0.002, 0.05); } const c = burst(s, out, t + 0.2, 'bandpass', 420, 14, 0.22, 0.1, 0.4); c.frequency.exponentialRampToValueAtTime(620, t + 0.6); } },
  tkPalm: { dur: 0.4, wet: 0.3, prio: 2, ref: 2, build(s, out, t) { burst(s, out, t, 'lowpass', 500, 0.8, 0.22, 0.003, 0.06, 'brown'); wet(s, out, t + 0.01, 3, 0.12, 0.7); } },
  tkHurt: { dur: 0.9, wet: 0.45, prio: 8, ref: 4, build(s, out, t) { const f = voice(s, out, t + 0.02, rr(120, 145), 70, 0.65, 0.03, 0.45, 820, 3); f.frequency.exponentialRampToValueAtTime(330, t + 0.45); wet(s, out, t, 6, 0.3); } },
  tkBrace: { dur: 0.7, wet: 0.35, prio: 7, ref: 3, build(s, out, t) { voice(s, out, t, 74, 60, 0.5, 0.04, 0.35, 380); } },
});
