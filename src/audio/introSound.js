// STORY: procedural soundtrack for the intro cutscene: rain, a truck idling and its door, steps on wet gravel,
// the service lift gate, the lift going down, the arrival clunk and the gate slamming behind you.
// Everything is scheduled up front on the AudioContext clock, into one bus on the master (volume applies, never
// ducked by the game state). stop() fades the bus out (used when the intro is skipped).
const R = Math.random;
const rr = (a, b) => a + (b - a) * R();

export function playIntroSound(audio, opts = {}) {
  if (!audio?.ready || !audio.ctx) return { stop() {} };
  const ctx = audio.ctx, s = audio.synth, T = ctx.currentTime + 0.05;
  const bus = ctx.createGain(); bus.gain.value = 1; bus.connect(audio.master);
  const wet = ctx.createGain(); wet.gain.value = 0.35; bus.connect(wet); wet.connect(audio.reverbSend);
  const at = (t) => T + t;

  // ---- rain (0 .. 16 s): wide hiss + low wash + droplets; muffled once inside the lift
  {
    const g = ctx.createGain(); g.gain.value = 0; g.connect(bus);
    g.gain.setValueAtTime(0, at(0)); g.gain.linearRampToValueAtTime(0.5, at(2.2)); g.gain.setValueAtTime(0.5, at(10.4));
    g.gain.linearRampToValueAtTime(0.18, at(11.4)); g.gain.linearRampToValueAtTime(0, at(15.5));
    const lp = s.filter('lowpass', 7000, 0.5, g);
    lp.frequency.setValueAtTime(7000, at(10.4)); lp.frequency.exponentialRampToValueAtTime(500, at(11.2));
    s.noise(s.filter('bandpass', 2600, 0.35, lp), at(0), 16, 'pink');
    s.noise(s.filter('lowpass', 380, 0.6, s.gain(0.8, lp)), at(0), 16, 'brown');
    for (let i = 0; i < 160; i++) {
      const t = rr(0.3, 10.6), dg = s.envGain(lp, at(t), 0.001, rr(0.03, 0.12), rr(0.01, 0.04));
      s.osc('sine', rr(1800, 5200), dg, at(t), at(t) + 0.06);
    }
    // gutter drips on metal
    for (let i = 0; i < 12; i++) { const t = rr(0.5, 10), dg = s.envGain(lp, at(t), 0.001, 0.08, 0.15); s.osc('sine', rr(900, 1400), dg, at(t), at(t) + 0.2); }
  }

  // ---- truck idling (0 .. 3.3 s), engine off with a shudder
  {
    const g = ctx.createGain(); g.gain.value = 0; g.connect(bus);
    g.gain.setValueAtTime(0, at(0)); g.gain.linearRampToValueAtTime(0.25, at(0.8)); g.gain.setValueAtTime(0.25, at(2.9)); g.gain.linearRampToValueAtTime(0, at(3.4));
    const trem = s.gain(1, g); s.osc('sine', 11, s.gain(0.35, trem.gain), at(0), at(3.5));
    const lp = s.filter('lowpass', 220, 1.2, trem);
    for (const f of [31, 62.3, 93]) { const o = s.osc('sawtooth', f, lp, at(0), at(3.5)); o.frequency.setValueAtTime(f, at(2.9)); o.frequency.linearRampToValueAtTime(f * 0.6, at(3.4)); }
  }
  // door: handle click, hinge creak, slam
  click(s, bus, at(3.8), 2600, 0.3);
  creak(s, bus, at(4.0), 0.5, 0.12, 380);
  thump(s, bus, at(4.75), 110, 42, 0.8, 0.35);
  burst(s, bus, at(4.75), 'lowpass', 900, 0.8, 0.5, 0.002, 0.25);
  partials(s, bus, at(4.76), [[187, 0.12, 0.5], [415, 0.07, 0.35], [733, 0.04, 0.25]]);

  // ---- footsteps on wet gravel (5.6 .. 8.8)
  for (let i = 0; i < 7; i++) {
    const t = at(5.6 + i * 0.52 + rr(-0.03, 0.03));
    burst(s, bus, t, 'bandpass', rr(900, 1500), 0.9, 0.22, 0.004, 0.09);
    burst(s, bus, t, 'highpass', 3500, 0.7, 0.07, 0.002, 0.06);
    thump(s, bus, t, 90, 50, 0.15, 0.08);
  }

  // ---- lift gate dragged shut (9.9 .. 10.6) and the lift going down (10.8 .. 16.4)
  for (let i = 0; i < 9; i++) click(s, bus, at(9.9 + i * 0.07 + rr(0, 0.02)), rr(1500, 3200), 0.22);
  partials(s, bus, at(10.55), [[320, 0.22, 1.1], [563, 0.14, 0.8], [910, 0.09, 0.6], [1417, 0.05, 0.4]]);
  thump(s, bus, at(10.55), 120, 60, 0.4, 0.2);
  {
    const g = ctx.createGain(); g.gain.value = 0; g.connect(bus);
    g.gain.setValueAtTime(0, at(10.8)); g.gain.linearRampToValueAtTime(0.32, at(11.6)); g.gain.setValueAtTime(0.32, at(15.9)); g.gain.linearRampToValueAtTime(0, at(16.45));
    const trem = s.gain(1, g); s.osc('sine', 7.3, s.gain(0.25, trem.gain), at(10.8), at(16.6));
    const lp = s.filter('lowpass', 320, 1.4, trem);
    for (const f of [46, 92.4, 139]) { const o = s.osc('sawtooth', f, lp, at(10.8), at(16.6)); o.frequency.setValueAtTime(f * 0.8, at(10.8)); o.frequency.linearRampToValueAtTime(f, at(11.6)); o.frequency.linearRampToValueAtTime(f * 0.92, at(16.0)); }
    // cable rattle: band-passed noise chopped by a fast LFO
    const rg = s.gain(0.12, g); s.osc('square', 13, s.gain(0.1, rg.gain), at(10.8), at(16.6));
    s.noise(s.filter('bandpass', 900, 3, rg), at(10.8), 5.8, 'white');
  }
  for (const t of [12.5, 14.3]) { thump(s, bus, at(t), 80, 40, 0.3, 0.2); partials(s, bus, at(t), [[260, 0.06, 0.4], [611, 0.04, 0.3]]); }
  creak(s, bus, at(13.3), 0.9, 0.08, 220);
  // arrival
  thump(s, bus, at(16.4), 70, 28, 0.9, 0.5);
  burst(s, bus, at(16.4), 'lowpass', 400, 1, 0.5, 0.003, 0.5, 'brown');
  partials(s, bus, at(16.42), [[150, 0.16, 1.4], [347, 0.1, 1.0], [702, 0.05, 0.7]]);

  // ---- gate slams shut behind you (positional)
  {
    let dest = bus, pan = null;
    if (opts.slamPos) {
      pan = audio.makePanner(2, 1, 60); audio.setPannerPos(pan, opts.slamPos.x, opts.slamPos.y ?? 1.5, opts.slamPos.z, false);
      dest = ctx.createGain(); dest.gain.value = 1.3; dest.connect(pan); pan.connect(bus);
    }
    const t = at(opts.slamAt ?? 21.6);
    thump(s, dest, t, 75, 30, 0.95, 0.9);
    burst(s, dest, t, 'lowpass', 600, 1, 0.8, 0.002, 0.8, 'brown');
    burst(s, dest, t, 'bandpass', 1800, 1, 0.25, 0.001, 0.15);
    partials(s, dest, t + 0.01, [[183, 0.3, 2.6], [411, 0.2, 2.0], [689, 0.12, 1.5], [1131, 0.07, 1.1], [1730, 0.04, 0.7]]);
    for (let i = 0; i < 6; i++) click(s, dest, t + 0.25 + i * 0.11 + rr(0, 0.04), rr(1200, 2600), 0.12 / (1 + i * 0.4));
  }

  let stopped = false;
  return {
    stop() {
      if (stopped) return; stopped = true;
      const n = ctx.currentTime;
      bus.gain.cancelScheduledValues(n); bus.gain.setValueAtTime(bus.gain.value, n); bus.gain.linearRampToValueAtTime(0, n + 0.4);
      setTimeout(() => { try { bus.disconnect(); wet.disconnect(); } catch { /* gone */ } }, 600);
    },
    end: T + 26,
  };
}

function partials(s, out, t, list) {
  for (const [f, a, d] of list) { const g = s.envGain(out, t, 0.002, a, d); s.osc('sine', f, g, t, t + d + 0.05); }
}
function burst(s, out, t, type, freq, Q, peak, attack, decay, kind = 'white') {
  const g = s.envGain(out, t, attack, peak, decay); s.noise(s.filter(type, freq, Q, g), t, attack + decay + 0.02, kind);
}
function thump(s, out, t, f0, f1, peak, decay) {
  const g = s.envGain(out, t, 0.004, peak, decay);
  const o = s.osc('sine', f0, g, t, t + decay + 0.05); o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + decay * 0.8);
}
function click(s, out, t, freq, peak) { burst(s, out, t, 'bandpass', freq, 4, peak, 0.001, 0.03); }
function creak(s, out, t, dur, peak, f0) {
  const g = s.envGain(out, t, dur * 0.3, peak, dur * 0.7);
  const bp = s.filter('bandpass', f0 * 2.5, 6, g);
  const o = s.osc('sawtooth', f0, bp, t, t + dur + 0.05);
  o.frequency.setValueAtTime(f0, t); o.frequency.linearRampToValueAtTime(f0 * 1.35, t + dur * 0.4); o.frequency.linearRampToValueAtTime(f0 * 0.9, t + dur);
}
