// Sounds of the player's body: cloth, boots leaving and meeting the floor, a palm on wood, a slide, blows on wax. Recipes
// for the shared SFX table (see audio/sfx.js), played on 'playerMove' events by installMoveSounds().
import { SFX } from '../audio/sfx.js';
const R = Math.random, rr = (a, b) => a + (b - a) * R();
function burst(s, out, t, type, freq, Q, peak, attack, decay, kind = 'pink') { const g = s.envGain(out, t, attack, peak, decay), f = s.filter(type, freq, Q, g); s.noise(f, t, attack + decay + 0.03, kind); return f; }
function thump(s, out, t, f0, f1, peak, decay) { const g = s.envGain(out, t, 0.004, peak, decay), o = s.osc('sine', f0, g, t, t + decay + 0.05); o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + decay * 0.8); }
const cloth = (s, out, t, k = 1) => { const f = burst(s, out, t, 'bandpass', rr(900, 1300), 0.7, 0.10 * k, 0.03, 0.14); f.frequency.exponentialRampToValueAtTime(2200, t + 0.12); };
const breath = (s, out, t, k = 1) => { burst(s, out, t, 'bandpass', rr(620, 760), 1.6, 0.10 * k, 0.02, 0.13); burst(s, out, t, 'bandpass', rr(1500, 1800), 2.2, 0.05 * k, 0.02, 0.11, 'white'); };

Object.assign(SFX, {
  mvJump: { dur: 0.5, wet: 0.12, prio: 4, build(s, out, t) { cloth(s, out, t); breath(s, out, t + 0.01); thump(s, out, t, 120, 60, 0.22, 0.07); burst(s, out, t, 'bandpass', 420, 1, 0.16, 0.003, 0.05); } },
  mvLand: { dur: 0.7, wet: 0.25, prio: 5, build(s, out, t) { for (const d of [0, rr(0.018, 0.035)]) { thump(s, out, t + d, rr(95, 115), 38, 0.55, 0.13); burst(s, out, t + d, 'lowpass', 700, 0.7, 0.4, 0.002, 0.06, 'brown'); burst(s, out, t + d, 'bandpass', rr(1400, 2000), 1.1, 0.10, 0.002, 0.05); } cloth(s, out, t + 0.03, 1.2); breath(s, out, t + 0.05, 0.8); } },
  mvVault: { dur: 0.8, wet: 0.25, prio: 5, build(s, out, t) { thump(s, out, t + 0.09, 190, 95, 0.42, 0.09); burst(s, out, t + 0.09, 'bandpass', 760, 1.4, 0.34, 0.002, 0.05); burst(s, out, t + 0.13, 'bandpass', 1500, 3, 0.07, 0.01, 0.16); cloth(s, out, t, 1.4); breath(s, out, t + 0.02, 1.2); } },
  mvSlide: { dur: 1.1, wet: 0.2, prio: 5, build(s, out, t) { const f = burst(s, out, t, 'bandpass', 1300, 0.6, 0.30, 0.05, 0.75); f.frequency.setValueAtTime(1500, t); f.frequency.exponentialRampToValueAtTime(420, t + 0.75); burst(s, out, t, 'lowpass', 300, 0.7, 0.35, 0.02, 0.5, 'brown'); cloth(s, out, t, 1.3); } },
  mvKick: { dur: 0.6, wet: 0.35, prio: 5, build(s, out, t) { thump(s, out, t, 150, 62, 0.55, 0.10); burst(s, out, t, 'bandpass', 950, 1, 0.3, 0.002, 0.06); burst(s, out, t + 0.03, 'highpass', 2600, 0.7, 0.05, 0.01, 0.1, 'white'); breath(s, out, t, 1.2); } },
  mvSwing: { dur: 0.4, wet: 0.08, prio: 4, build(s, out, t) { const f = burst(s, out, t + 0.04, 'bandpass', 600, 1.1, 0.16, 0.06, 0.12); f.frequency.setValueAtTime(420, t + 0.04); f.frequency.exponentialRampToValueAtTime(1500, t + 0.14); breath(s, out, t + 0.05, 0.9); } },
  // a fist into thick cold wax: a dull slap, the mass behind it, and something wet giving way
  mvHit: { dur: 0.7, wet: 0.3, prio: 7, build(s, out, t) { thump(s, out, t, 140, 48, 0.85, 0.13); burst(s, out, t, 'lowpass', 1100, 0.8, 0.8, 0.001, 0.05, 'brown'); burst(s, out, t, 'bandpass', rr(1700, 2200), 1.2, 0.30, 0.001, 0.035, 'white'); for (let i = 0; i < 4; i++) burst(s, out, t + 0.03 + R() * 0.12, 'bandpass', rr(500, 1100), 6, 0.16, 0.004, 0.04); } },
  mvShove: { dur: 1.1, wet: 0.45, prio: 8, build(s, out, t) { thump(s, out, t, 110, 34, 1.0, 0.24); burst(s, out, t, 'lowpass', 800, 0.8, 0.9, 0.002, 0.09, 'brown'); burst(s, out, t + 0.01, 'bandpass', 1500, 1, 0.3, 0.002, 0.06, 'white'); for (let i = 0; i < 8; i++) burst(s, out, t + 0.04 + R() * 0.35, 'bandpass', rr(380, 1000), 7, 0.18, 0.006, 0.06); } },
});

const NAMES = { jump: 'mvJump', land: 'mvLand', vault: 'mvVault', slide: 'mvSlide', kick: 'mvKick', swing: 'mvSwing' };
export function installMoveSounds(game) {
  const play = (n, at) => { try { game.audio?.playSfx?.(n, at); } catch { /* audio optional */ } };
  game.events.on('playerMove', ({ kind, blow, at }) => { if (kind === 'hit') play(blow === 'shove' ? 'mvShove' : 'mvHit', at && { x: at.x, y: at.y, z: at.z }); else if (NAMES[kind]) play(NAMES[kind]); });
}
