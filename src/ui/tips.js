// First-time gameplay tips: a short contextual line (through the normal 'message' subtitle) the first time the player
// picks up each item or stands at a door, locker, table, vent, wax press, effigy, valve, keypad or evacuation plan,
// plus a few situational ones (first minute, first loss of nerve, the second form). Each tip shows once per browser
// profile (localStorage 'tallow.tips.v1'); Settings has a "Gameplay tips" switch and a "Reset tips" button.
// Not spammy: tips queue and show one at a time, only while no other subtitle is up, at least GAP seconds apart,
// never during or right after a chase, never with the Tallow Man close, never during the intro.
// Key names come from the action map at the moment the tip is shown, so rebinding updates them.
import { actionLabel } from '../core/actions.js';
import { DEFAULT_SETTINGS } from '../core/settings.js';
import { load, save } from './meta-common.js';

Object.assign(DEFAULT_SETTINGS, { tips: true, ...DEFAULT_SETTINGS });   // before main.js constructs Settings

const STORE = 'tallow.tips.v1';
const GAP = 9;              // seconds of play between two tips
const QUIET = 1.2;          // seconds the subtitle line must have been empty
const CHASE_COOLDOWN = 6;   // seconds after a chase ends
const NEAR_ENEMY = 8;       // metres: no tips with it this close
const SCAN_EVERY = 0.2;     // seconds between looks at what the player faces
const NEAR_TTL = 8;         // a queued "you are at X" tip is dropped if not shown within this (it re-arms next visit)

const K = (id) => `[${actionLabel(id)}]`;

/** id -> { text(), dur, kinds?: interactable kinds that trigger it when faced } */
export const TIPS = {
  start: { dur: 6, text: () => `It hunts by sound and by light. Crouch ${K('crouch')} to move quietly, and keep the flashlight ${K('flashlight')} off when it is near.` },
  bottle: { dur: 5.5, text: () => `Throw a bottle ${K('throw')} past it, never at your hiding place: it goes to the crash.` },
  candle: { dur: 6, text: () => `A candle ${K('candle')} burns about a minute and a half. It draws the Tallow Man only from close by, and it pinches them out.` },
  lantern: { dur: 6, text: () => `The lantern ${K('lantern')} has no beam: it is harder to spot than the flashlight. Wind it ${K('wind')} somewhere safe, the ratchet is loud.` },
  door: { kinds: ['door'], dur: 6, text: () => `Tap ${K('interact')} to shove a door: fast and loud. Hold ${K('interact')} to move it slowly and quietly.` },
  locker: { kinds: ['locker'], dur: 6, text: () => `${K('interact')} to hide in a locker. Get in before it sees you, and hold your breath ${K('holdBreath')} when it comes close.` },
  table: { kinds: ['table'], dur: 5.5, text: () => `You can crawl under a table ${K('interact')}, but only with the light off ${K('flashlight')}. Light gives you away down there.` },
  vent: { kinds: ['vent'], dur: 6, text: () => `Crawl into the vent ${K('interact')} and through it with ${K('moveForward')} / ${K('moveBack')}. It cannot follow you in, but it hears the metal.` },
  press: { kinds: ['press'], dur: 6, text: () => `A wax press. ${K('interact')} presses your progress into the wax: three impressions a run, never while it is chasing you.` },
  effigy: { kinds: ['effigy'], dur: 5.5, text: () => 'Someone is sealed inside this wax. Wax gives way to warmth.' },
  valve: { kinds: ['valve'], dur: 6, text: () => 'The valves open in one order only. Get it wrong and the pipes hammer loud enough to call it. Someone wrote the order down.' },
  keypad: { kinds: ['keypad'], dur: 5, text: () => 'The cage wants a four-digit code. Someone will have written it down.' },
  evac: { kinds: [/evac|plan/i], dur: 5, text: () => `An evacuation plan. ${K('interact')} to study it: it shows where you stand.` },
  vault: { dur: 5.5, text: () => `${K('jump')} takes you over the low benches at a run. It has to climb them, and that costs it time.` },
  fight: { dur: 6, text: () => `Cornered, hit it ${K('attack')}: left, right, then a shove that throws it back. You cannot hurt it, only buy a few seconds.` },
  sanity: { dur: 5.5, text: () => 'The dark is wearing on you. Stay near a light for a while to steady your nerves.' },
  phase2: { dur: 5.5, text: () => 'It has changed. It is faster now and hears more. Hide early.' },
};

export class Tips {
  constructor(game) {
    this.game = game;
    this.seen = new Set(load(STORE, []));
    this.queue = [];          // [{ id, at (play time), ttl }]
    this.t = 0;               // play time (only advances while playing)
    this.lastShown = -GAP;    // so the first tip can come soon
    this.quietT = 0;
    this.chaseEndT = -99;
    this.scanT = 0;
    this.shown = [];          // ids shown this session (debug)
    this.startArmed = true;   // every run is a page load (retry / quit reload the page)
    this.runT = 0;
  }

  init() {
    const g = this.game, ev = g.events;
    ev.on('pickup', ({ kind }) => { if (kind === 'bottle' || kind === 'candle' || kind === 'lantern') this.trigger(kind); });
    ev.on('sanity', ({ level, dir }) => { if (dir === 'down' && level >= 2) this.trigger('sanity'); });
    ev.on('enemyPhase', () => this.trigger('phase2', { delay: 10 }));
    ev.on('enemyState', ({ state, prev }) => { if (prev === 'chase' && state !== 'chase') { this.chaseEndT = this.t; this.trigger('fight', { delay: 8 }); } });
    this.buildSettings();
  }

  // ---------------------------------------------------------------- settings: switch + reset button
  buildSettings() {
    const g = this.game, root = g.ui?.root, box = root?.querySelector('#screen-settings .settings');
    if (!box || root.querySelector('#set-tips')) return;
    // place after the last general row (before any section heading such as Accessibility)
    const firstSection = box.querySelector('.settings-section');
    const row = document.createElement('label'); row.className = 'row check';
    row.innerHTML = '<span>Gameplay tips</span><input id="set-tips" type="checkbox"><output></output>';
    const reset = document.createElement('div'); reset.className = 'row tips-reset';
    reset.innerHTML = '<span>Tips already seen</span><button id="btn-reset-tips" class="btn small" type="button">Reset tips</button><output id="out-tips"></output>';
    if (firstSection) { box.insertBefore(row, firstSection); box.insertBefore(reset, firstSection); } else box.append(row, reset);
    const inp = row.querySelector('input'), out = reset.querySelector('output');
    const refresh = () => { inp.checked = g.settings.tips !== false; out.textContent = String(this.seen.size); };
    inp.addEventListener('change', () => { g.ui.sfx?.(); g.settings.set('tips', inp.checked); });
    reset.querySelector('button').addEventListener('click', (e) => { e.stopPropagation(); g.ui.sfx?.(); this.reset(); refresh(); });
    g.events.on('settingsChanged', refresh);
    this.refreshSettings = refresh;
    refresh();
  }

  reset() {
    this.seen.clear(); this.queue.length = 0; save(STORE, []);
    this.refreshSettings?.();
  }

  // ---------------------------------------------------------------- queue
  /** Queue tip `id` unless it was already seen. opts: { delay: s, ttl: s (drop if not shown in time) } */
  trigger(id, opts = {}) {
    if (!TIPS[id] || this.seen.has(id) || this.game.settings.tips === false) return false;
    if (this.queue.some((q) => q.id === id)) return false;
    this.queue.push({ id, at: this.t + (opts.delay || 0), ttl: opts.ttl ?? 120 });
    return true;
  }

  /** Can a tip go on screen right now? (reason string when not, for the debug API) */
  blocked() {
    const g = this.game, e = g.enemy;
    if (g.state !== 'playing') return 'state';
    if (g.settings.tips === false) return 'off';
    if (g.intro?.isPlaying) return 'intro';
    if (this.quietT < QUIET) return 'subtitle';
    if (this.t - this.lastShown < GAP) return 'gap';
    if (e?.enabled !== false) {
      if (e?.state === 'chase' || this.t - this.chaseEndT < CHASE_COOLDOWN) return 'chase';
      if ((e?.distanceToPlayer ?? 99) < NEAR_ENEMY) return 'enemy';
    }
    return null;
  }

  show(id) {
    const tip = TIPS[id]; if (!tip) return;
    this.seen.add(id); save(STORE, [...this.seen]);
    this.lastShown = this.t; this.quietT = 0; this.shown.push(id);
    this.game.events.emit('message', { text: tip.text(), duration: tip.dur || 5 });
    this.refreshSettings?.();
  }

  update(dt) {
    const g = this.game;
    if (g.state !== 'playing') return;
    this.t += dt; this.runT += dt;
    this.quietT = (g.ui?.subTimer ?? 0) > 0 ? 0 : this.quietT + dt;
    if (this.startArmed && this.runT > 18) { this.startArmed = false; this.trigger('start', { ttl: 60 }); }

    // what the player is facing (the same test as the interaction prompt)
    this.scanT -= dt;
    if (this.scanT <= 0 && g.settings.tips !== false) {
      this.scanT = SCAN_EVERY;
      const p = g.player;
      if (p && !p.isHidden && g.world?.getInteractable) {
        const it = g.world.getInteractable(p.eye, p.forward);
        const id = it && this.tipForKind(it.kind);
        if (id) this.trigger(id, { ttl: NEAR_TTL });
        else if (!this.seen.has('vault') && p.motion?.mode === 'ground' && p.motion.vaultable()) this.trigger('vault', { ttl: NEAR_TTL });
      }
    }

    // drop stale tips (they re-arm on the next visit), show the oldest ready one
    for (let i = this.queue.length - 1; i >= 0; i--) if (this.t - this.queue[i].at > this.queue[i].ttl) this.queue.splice(i, 1);
    if (!this.queue.length || this.blocked()) return;
    const i = this.queue.findIndex((q) => q.at <= this.t);
    if (i < 0) return;
    const [q] = this.queue.splice(i, 1);
    if (!this.seen.has(q.id)) this.show(q.id);
  }

  tipForKind(kind) {
    if (!kind) return null;
    for (const [id, tip] of Object.entries(TIPS)) {
      if (!tip.kinds || this.seen.has(id)) continue;
      if (tip.kinds.some((k) => (k instanceof RegExp ? k.test(kind) : k === kind))) return id;
    }
    return null;
  }

  /** Add or replace a tip from another module, e.g. game.tips.add('evac', ['evacPlan'], () => 'text'). */
  add(id, kinds, text, dur = 5.5) { TIPS[id] = { kinds: kinds || null, text, dur }; }

  debugApi() {
    return {
      info: () => ({ seen: [...this.seen], queue: this.queue.map((q) => q.id), shown: [...this.shown], blocked: this.blocked(), t: +this.t.toFixed(1), enabled: this.game.settings.tips !== false }),
      trigger: (id) => this.trigger(id),
      show: (id) => { this.show(id); return TIPS[id]?.text(); },
      text: (id) => TIPS[id]?.text(),
      reset: () => this.reset(),
      ids: () => Object.keys(TIPS),
    };
  }
}
