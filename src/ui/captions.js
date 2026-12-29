// Closed captions for important sounds (setting 'captions', off by default, Accessibility section).
//
// API for other modules:
//   import { caption } from '../ui/captions.js';
//   caption('Glass shatters', { x, z });            // direction worked out from a world position
//   caption('[Distant roar]', { dir: 'left' });     // or given: 'left' | 'right' | 'ahead' | 'behind' | any text
//   caption('Heartbeat', { priority: 0, duration: 2, key: 'hb', cooldown: 5 });
// or emit the event: game.events.emit('caption', { text, x, z, dir, priority, duration, key, cooldown }).
// Brackets are added if missing. Higher priority wins when the stack is full. Same key/text within its cooldown is
// dropped (a caption already on screen is refreshed instead).
//
// Built-in captions come from the 'sfx' event ({name, pos}, emitted by AudioSystem.playSfx: scares, doors, lamps, fuses...)
// and from watching the monster (groaning by distance).
import { el, ensureCss, addCheckSetting } from './meta-common.js';

let active = null;
export function caption(text, opts = {}) { active?.add(text, opts); }

const MAX_LINES = 3;
const DIR_WORD = { left: 'to the left', right: 'to the right', ahead: 'ahead', behind: 'behind you' };

// sfx name -> caption. text may be a function of the distance in metres (or null when non-positional).
const SFX_CAPTIONS = {
  enemyStep: { text: (d) => d < 7 ? 'Heavy footsteps nearby' : d < 18 ? 'Heavy footsteps' : 'Distant heavy footsteps', cd: 4, pr: 2, at: 'enemy' },
  tkLoad: { text: 'It growls, low to the floor', cd: 3, pr: 4, at: 'enemy' },
  tkLand: { text: 'It crashes down', cd: 2, pr: 3, at: 'enemy' },
  tkClimb: { text: 'Wood creaks as it climbs', cd: 4, pr: 2, at: 'enemy' },
  sniff: { text: (d) => d < 8 ? 'Wet sniffing, close' : 'Something sniffing', cd: 6, pr: 2, at: 'enemy' },
  howl: { text: (d) => d > 18 ? 'Distant roar' : 'Roar', cd: 3, pr: 3 },
  chase: { text: 'Shrieking roar', cd: 3, pr: 4, at: 'enemy' },
  knock: { text: 'Three heavy knocks on the locker', cd: 3, pr: 3, nodir: true },
  lampBurst: { text: 'Glass shatters', cd: 2, pr: 3 },
  apparition: { text: 'Dry hiss', cd: 3, pr: 3 },
  gutter: { text: 'A gust snuffs out the candles', cd: 3, pr: 3 },
  breath: { text: 'Something breathes out', cd: 3, pr: 3 },
  gateDrag: { text: 'The lift gate rattles shut', cd: 3, pr: 3 },
  gateHit: { text: 'It slams into the gate', cd: 0.3, pr: 4 },
  surge: { text: 'Switchgear whines and bangs', cd: 3, pr: 3 },
  blackout: { text: 'Power cuts out', cd: 3, pr: 2 },
  glimpse: { text: 'Lights buzz and die', cd: 3, pr: 2 },
  slam: { text: (d) => d > 18 ? 'Door slams in the distance' : 'Door slams', cd: 3, pr: 3 },
  fusesComplete: { text: 'Lift machinery powers up', cd: 3, pr: 2 },
  fuse: { text: 'Fuse rattles', cd: 1, pr: 1, nodir: true },
  battery: { text: 'Battery clicks in', cd: 1, pr: 1, nodir: true },
  note: { text: 'Paper rustles', cd: 1, pr: 1, nodir: true },
  lockerOpen: { text: 'Locker door creaks open', cd: 2, pr: 0, nodir: true },
  lockerClose: { text: 'Locker door clanks shut', cd: 2, pr: 0, nodir: true },
  flashlightDying: { text: 'Flashlight fizzles out', cd: 2, pr: 1, nodir: true },
  groan: { text: 'Pipes groan', cd: 12, pr: 0 },
  thud: { text: (d) => d > 15 ? 'Distant thud' : 'Heavy thud', cd: 12, pr: 0 },
  creak: { text: 'Metal creaks', cd: 15, pr: 0 },
  crackle: { text: 'Wax crackles', cd: 15, pr: 0 },
};

export class Captions {
  constructor(game) {
    this.game = game;
    this.lines = [];          // { el, key, t, pr }
    this.recent = new Map();  // key -> time last shown
    this.now = 0;
    this.groanT = 3;
    this.beatT = 0;
    active = this;
  }

  get enabled() { return !!this.game.settings.captions; }

  init() {
    const g = this.game, ev = g.events;
    ensureCss();
    this.box = el('div', 'meta-captions');
    this.box.setAttribute('aria-live', 'polite');
    g.ui.root.appendChild(this.box);
    addCheckSetting(g, 'captions', 'Sound captions', 'accessibility');
    ev.on('caption', (p = {}) => this.add(p.text, p));
    ev.on('sfx', ({ name, pos } = {}) => this.onSfx(name, pos));
    ev.on('stateChanged', ({ state }) => { if (state === 'menu' || state === 'won' || state === 'dead') this.clear(); });
    ev.on('settingsChanged', ({ key }) => { if (key === 'captions' && !this.enabled) this.clear(); });
  }

  onSfx(name, pos) {
    const c = SFX_CAPTIONS[name];
    if (!c || !this.enabled) return;
    let at = pos;
    if (c.at === 'enemy' && this.game.enemy?.position) at = this.game.enemy.position;
    const d = at ? this.dist(at) : null;
    const text = typeof c.text === 'function' ? c.text(d ?? 0) : c.text;
    this.add(text, { x: c.nodir ? undefined : at?.x, z: c.nodir ? undefined : at?.z, priority: c.pr, cooldown: c.cd, key: name });
  }

  dist(p) {
    const pl = this.game.player?.position;
    return pl ? Math.hypot(p.x - pl.x, p.z - pl.z) : 0;
  }

  /** Direction word for a world position relative to where the camera faces. */
  dirOf(x, z) {
    const g = this.game, pl = g.player?.position, cam = g.camera;
    if (!pl || !cam) return '';
    const dx = x - pl.x, dz = z - pl.z, d = Math.hypot(dx, dz);
    if (d < 1.5) return '';
    const e = cam.matrixWorld.elements;
    let fx = -e[8], fz = -e[10];
    const fl = Math.hypot(fx, fz) || 1; fx /= fl; fz /= fl;
    const fwd = (dx * fx + dz * fz) / d, right = (dx * -fz + dz * fx) / d;
    const ang = Math.atan2(right, fwd) * 180 / Math.PI;
    if (Math.abs(ang) < 35) return 'ahead';
    if (Math.abs(ang) > 145) return 'behind';
    return ang > 0 ? 'right' : 'left';
  }

  add(text, opts = {}) {
    if (!text || !this.enabled || !this.box) return;
    const st = this.game.state;
    if (st !== 'playing' && st !== 'note' && st !== 'escaping' && !opts.always) return;
    let t = String(text).trim();
    if (t.startsWith('[') && t.endsWith(']')) t = t.slice(1, -1);
    let dir = opts.dir;
    if (dir === undefined && opts.x !== undefined && opts.z !== undefined) dir = this.dirOf(opts.x, opts.z);
    if (dir) t += ' ' + (DIR_WORD[dir] || dir);
    t = `[${t}]`;
    const key = opts.key || t, pr = opts.priority ?? 1, cd = opts.cooldown ?? 0;
    const dur = opts.duration ?? 3;
    const same = this.lines.find((l) => l.key === key);
    if (same) { same.el.textContent = t; same.t = dur; this.recent.set(key, this.now); return; }
    if (cd > 0 && this.now - (this.recent.get(key) ?? -1e9) < cd) return;
    if (this.lines.length >= MAX_LINES) {
      let low = null;
      for (const l of this.lines) if (!low || l.pr < low.pr || (l.pr === low.pr && l.t < low.t)) low = l;
      if (low.pr > pr) return;
      this.remove(low);
    }
    this.recent.set(key, this.now);
    const line = { el: el('div', 'meta-caption', t), key, t: dur, pr };
    if (pr >= 3) line.el.classList.add('loud');
    this.lines.push(line);
    this.box.appendChild(line.el);
    requestAnimationFrame(() => line.el.classList.add('on'));
  }

  remove(line) {
    this.lines = this.lines.filter((l) => l !== line);
    line.el.classList.remove('on');
    setTimeout(() => line.el.remove(), 400);
  }

  clear() { for (const l of [...this.lines]) this.remove(l); }

  update(dt) {
    this.now += dt;
    for (const l of [...this.lines]) { l.t -= dt; if (l.t <= 0) this.remove(l); }
    const g = this.game;
    if (!this.enabled || g.state !== 'playing') return;
    // the monster's continuous groaning (a loop, not a one-shot): caption by distance every few seconds
    const en = g.enemy;
    if (en?.position && en.enabled !== false) {
      const d = this.dist(en.position);
      this.groanT -= dt;
      if (this.groanT <= 0 && d < 34) {
        this.groanT = en.state === 'chase' ? 5 : 8;
        const text = en.state === 'chase' ? 'Furious wet growling' : d < 8 ? 'Low groaning close by' : d < 18 ? 'Wet groaning' : 'Distant groaning';
        this.add(text, { x: en.position.x, z: en.position.z, priority: d < 8 ? 2 : 1, key: 'enemyVoice' });
      }
      // heartbeat (audio.js plays it within 14 m)
      this.beatT -= dt;
      if (this.beatT <= 0 && d < 9) { this.beatT = 7; this.add('Heartbeat pounding', { priority: 0, key: 'heartbeat', duration: 2.5 }); }
    }
  }
}
