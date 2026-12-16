// Microphone hearing (opt-in): when settings.micEnabled is on, your real voice and room noise reach the Tallow Man.
// The mic is read locally through a Web Audio AnalyserNode. Nothing is recorded, stored or sent anywhere.
// Each frame while playing: RMS level in dBFS -> compared with an adaptive noise floor (so a fan or hum in your room
// does not count) -> while you are louder than the floor + threshold, a 'noise' event (source 'voice') goes out at
// your position every VOICE_EVERY seconds, radius growing with loudness: a whisper carries a few metres, a scream
// carries across the level. Hidden in a locker or under a table, talking with it close by gives the spot away
// (brain.js treats 'voice' like a gasp); in a vent it only draws it.
// echoCancellation is requested so the game's own sounds from speakers are mostly ignored; headphones work best.
import { DEFAULT_SETTINGS } from '../core/settings.js';

Object.assign(DEFAULT_SETTINGS, { micEnabled: false, micSensitivity: 1.0, ...DEFAULT_SETTINGS });

const VOICE_EVERY = 0.25;          // seconds between 'noise' events while loud
const MIN_DB = -58;                // never trigger below this, whatever the floor
const BASE_MARGIN = 14;            // dB above the noise floor needed at sensitivity 1
const RANGE_DB = 30;               // dB above the threshold that maps to full loudness
const R_MIN = 3, R_MAX = 22;       // noise radius (m): barely over the threshold .. shouting
const FLOOR_RISE = 0.6, FLOOR_FALL = 8; // dB/s the floor follows the level up (slowly) and down (fast)

/** Pure: loudness 0..1 from a level, the noise floor and the sensitivity (0.25..2). 0 = not heard. */
export function micLoudness(db, floor, sensitivity = 1) {
  const thr = Math.max(MIN_DB + (1 - sensitivity) * 10, floor + BASE_MARGIN / Math.max(0.25, sensitivity));
  if (db <= thr) return 0;
  return Math.min(1, (db - thr) / RANGE_DB + 0.05);
}
export const micRadius = (loud) => (loud <= 0 ? 0 : R_MIN + (R_MAX - R_MIN) * loud);

export class Mic {
  constructor(game) {
    this.game = game;
    this.status = 'off';           // off | asking | on | denied | unavailable
    this.db = -100; this.floor = -60; this.loud = 0; this.timer = 0;
    this.fake = null;              // debug: forced dB level (tests)
    this.stream = null; this.ctx = null; this.analyser = null; this.buf = null;
  }

  init() {
    const g = this.game;
    this.buildRows(); this.buildHud();
    g.events.on('settingsChanged', ({ key }) => {
      if (key === 'micEnabled') this.apply();
      if (key === 'micEnabled' || key === 'micSensitivity') this.refreshRows();
    });
    // getUserMedia needs a user gesture on some browsers: if the setting was saved as on, start on the first click/key.
    const kick = () => { if (g.settings.micEnabled && this.status === 'off') this.apply(); };
    window.addEventListener('pointerdown', kick); window.addEventListener('keydown', kick);
    this.refreshRows();
  }

  async apply() {
    const want = !!this.game.settings.micEnabled;
    if (!want) { this.stop(); return; }
    if (this.status === 'on' || this.status === 'asking') return;
    if (!navigator.mediaDevices?.getUserMedia) { this.fail('unavailable', 'No microphone access in this browser.'); return; }
    this.status = 'asking'; this.refreshRows();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false } });
      if (!this.game.settings.micEnabled) { stream.getTracks().forEach((t) => t.stop()); this.status = 'off'; return; }
      const Ctx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new Ctx();
      const src = this.ctx.createMediaStreamSource(stream);
      this.analyser = this.ctx.createAnalyser(); this.analyser.fftSize = 1024;
      src.connect(this.analyser);                     // not connected to the speakers
      this.buf = new Float32Array(this.analyser.fftSize);
      this.stream = stream; this.status = 'on'; this.floor = -60;
      this.ctx.resume?.().catch(() => {});
      this.say('Microphone on. It can hear you now.');
    } catch (e) {
      const denied = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
      this.fail(denied ? 'denied' : 'unavailable', denied ? 'Microphone blocked. Allow it in the browser to use this.' : 'No microphone found.');
    }
    this.refreshRows();
  }

  fail(status, text) {
    this.status = status; this.say(text);
    this.game.settings.set('micEnabled', false);
    this.status = status; // set() -> stop() reset it to off
    this.refreshRows();
  }

  stop() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.ctx?.close?.().catch(() => {});
    this.stream = null; this.ctx = null; this.analyser = null;
    this.status = 'off'; this.loud = 0; this.db = -100;
    this.hud?.classList.remove('on', 'heard');
  }

  say(text) { this.game.events.emit('message', { text, duration: 3.5 }); }

  /** dBFS of the current mic buffer (or the debug level). */
  read() {
    if (this.fake !== null) return this.fake;
    if (!this.analyser) return -100;
    this.analyser.getFloatTimeDomainData(this.buf);
    let s = 0; for (let i = 0; i < this.buf.length; i++) s += this.buf[i] * this.buf[i];
    return 10 * Math.log10(s / this.buf.length + 1e-12);
  }

  update(dt) {
    const g = this.game;
    const active = this.status === 'on' || this.fake !== null;
    this.hud?.classList.toggle('on', active && g.state === 'playing');
    if (!active) return;
    const db = this.db = this.read();
    // adaptive floor: drops quickly to quiet, creeps up slowly (so a sustained shout still counts for a while)
    this.floor += Math.max(-FLOOR_FALL * dt, Math.min(FLOOR_RISE * dt, db - this.floor));
    this.floor = Math.max(-90, Math.min(-30, this.floor));
    this.loud = micLoudness(db, this.floor, +g.settings.micSensitivity || 1);
    this.drawHud();
    if (g.state !== 'playing') { this.timer = 0; return; }
    this.timer -= dt;
    if (this.loud > 0 && this.timer <= 0) {
      this.timer = VOICE_EVERY;
      const p = g.player.position, radius = micRadius(this.loud);
      g.events.emit('noise', { x: p.x, z: p.z, radius, source: 'voice' });
      g.events.emit('voiceHeard', { loud: this.loud, radius });
      this.heardT = 0.35;
    }
    this.heardT = Math.max(0, (this.heardT || 0) - dt);
  }

  // ---------------------------------------------------------------- UI
  buildRows() {
    const box = this.game.ui?.root?.querySelector('#screen-settings .settings');
    if (!box || box.querySelector('#set-micEnabled')) return;
    const s = this.game.settings;
    const row1 = document.createElement('label'); row1.className = 'row check';
    row1.innerHTML = '<span>Microphone (it hears your voice)</span><input id="set-micEnabled" type="checkbox"><output id="out-micEnabled"></output>';
    const row2 = document.createElement('label'); row2.className = 'row';
    row2.innerHTML = '<span>Mic sensitivity</span><input id="set-micSensitivity" type="range" min="0.25" max="2" step="0.05"><output id="out-micSensitivity"></output>';
    box.append(row1, row2);
    row1.querySelector('input').addEventListener('change', (e) => { this.game.ui.sfx?.(); s.set('micEnabled', e.target.checked); });
    row2.querySelector('input').addEventListener('input', (e) => s.set('micSensitivity', parseFloat(e.target.value)));
  }

  refreshRows() {
    const root = this.game.ui?.root, s = this.game.settings;
    const cb = root?.querySelector('#set-micEnabled'); if (!cb) return;
    cb.checked = !!s.micEnabled;
    const label = { off: '', asking: 'asking…', on: 'listening', denied: 'blocked', unavailable: 'no mic' }[this.status] || '';
    root.querySelector('#out-micEnabled').textContent = label;
    const r = root.querySelector('#set-micSensitivity');
    r.value = s.micSensitivity; root.querySelector('#out-micSensitivity').textContent = Math.round(s.micSensitivity * 100) + '%';
  }

  buildHud() {
    const hud = this.game.ui?.root?.querySelector('#hud'); if (!hud) return;
    const css = document.createElement('style');
    css.textContent = `
#hud-mic { position: absolute; left: calc(clamp(14px, 2.4vw, 32px) + 32px); bottom: calc(clamp(14px, 3vh, 32px) + 44px); width: 14px; height: 44px;
  display: none; flex-direction: column; align-items: center; gap: 4px; opacity: .7; pointer-events: none; }
#hud-mic.on { display: flex; }
#hud-mic svg { width: 12px; height: 16px; fill: none; stroke: #cfc5ae; stroke-width: 1.4; }
#hud-mic .lvl { width: 4px; flex: 1; background: rgba(255,255,255,.08); position: relative; border-radius: 2px; overflow: hidden; }
#hud-mic .lvl i { position: absolute; left: 0; right: 0; bottom: 0; height: 0; background: #cfc5ae; }
#hud-mic.heard { opacity: 1; }
#hud-mic.heard svg { stroke: #d2553a; }
#hud-mic.heard .lvl i { background: #d2553a; }`;
    document.head.appendChild(css);
    const el = this.hud = document.createElement('div'); el.id = 'hud-mic';
    el.innerHTML = '<div class="lvl"><i></i></div><svg viewBox="0 0 12 16"><rect x="3.5" y="1" width="5" height="9" rx="2.5"/><path d="M1.5 7.5a4.5 4.5 0 0 0 9 0M6 12v3"/></svg>';
    this.bar = el.querySelector('i');
    hud.appendChild(el);
  }

  drawHud() {
    if (!this.hud) return;
    const rel = Math.max(0, Math.min(1, (this.db - this.floor) / (BASE_MARGIN / Math.max(0.25, +this.game.settings.micSensitivity || 1) + RANGE_DB)));
    this.bar.style.height = Math.round(rel * 100) + '%';
    this.hud.classList.toggle('heard', (this.heardT || 0) > 0);
  }
}
