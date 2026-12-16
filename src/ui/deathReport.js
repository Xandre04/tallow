// Death screen details: where you died (room name from src/core/regions.js), how you were caught (worked out from the
// events of the last seconds), notes found, and a short rotating tip for that cause. Adds elements to
// #screen-death; ui.js keeps filling #death-time / #death-fuses and the level module keeps #btn-press.
import { regionAt } from '../core/regions.js';
import { el } from './meta-common.js';

const SPOT = { locker: 'a locker', table: 'under a table', vent: 'a vent' };

/** How you were caught: { id, text }. `spot` is the hiding place for the hidden cases. */
const CAUSES = {
  gasp: (s) => `Your held breath gave out in ${s}. It heard the gasp.`,
  seen: (s) => s === SPOT.table ? 'It watched you crawl under the table, and pulled you out.' : `It watched you climb into ${s}, and pulled you out.`,
  breathing: (s) => s === SPOT.table ? 'Dragged out from under a table. It heard you breathing.' : `Pulled out of ${s}. It heard you breathing.`,
  searched: (s) => s === SPOT.table ? 'Dragged out from under a table. It checked, just in case.' : `Pulled out of ${s}. It checked, just in case.`,
  ambush: () => 'You walked straight into it in the dark.',
  light: () => 'Chased down. It followed your light.',
  exhausted: () => 'Chased down. Your legs gave out before it did.',
  chased: () => 'Chased down.',
  unknown: () => 'Rendered.',
};

// {k:action} is replaced with the key bound to that action.
const TIPS = {
  gasp: ['Let your breath go before the bar runs dry: a gasp is far louder than breathing.', 'Hold your breath only while it is close; it takes a while to recover.', 'Release, take a few breaths, then hold again when it comes back.'],
  seen: ['Break line of sight before you hide. It remembers where you went.', 'Round a corner or two first, then hide.', 'Hiding in plain view mid-chase is a trap.'],
  breathing: ['Hold your breath ({k:holdBreath}) when it stops outside your hiding spot.', 'When it sniffs at your hiding spot, hold your breath and keep still.', 'Vents are out of its reach. Crawl in when it starts searching.'],
  searched: ['Even holding your breath, a hiding spot is not a fortress. Move on once it leaves.', 'Vents are out of its reach. Crawl in when it starts searching.', 'Do not stay hidden near where it lost you. That is where it searches.'],
  ambush: ['Listen before you round a corner: its footsteps carry.', 'Crouch ({k:crouch}) when it is near. Footsteps travel.', 'If you bump into it, run at once. It shrieks before it strikes.'],
  light: ['It is drawn to light. Switch the flashlight off ({k:flashlight}) when it is near.', 'A beam held on it turns a search into a chase.', 'Light the way, then go dark. Never look back with the torch on.'],
  exhausted: ['Sprint in bursts. An empty stamina bar leaves you crawling.', 'Throw a bottle ({k:throw}) to send it the wrong way.', 'Lose it around corners, then hide.'],
  chased: ['Break its line of sight, then hide.', 'Throw a bottle ({k:throw}) to draw it away.', 'Walk soft and crouch near it. It hunts by sound.'],
  unknown: ['Walk soft, keep the light low, and find the five fuses.'],
};
const TIP_KEY = 'tallow.deathTip.v1';

export class DeathReport {
  constructor(game) {
    this.game = game;
    this.reset();
    this.last = null; // last report (debug / tests)
  }

  reset() { this.chaseT = -99; this.hideT = -99; this.hidInChase = false; this.gaspT = -99; this.breathT = -99; this.enemyState = 'patrol'; }

  init() {
    const g = this.game, ev = g.events;
    const now = () => g.time.elapsed;
    ev.on('enemyState', ({ state }) => { this.enemyState = state; if (state === 'chase') this.chaseT = now(); });
    // (a chase that starts on the hide event itself means it saw you get in: brain.onHide runs before this listener)
    ev.on('hide', ({ hidden }) => { if (hidden) { this.hideT = now(); this.hidInChase = this.enemyState === 'chase'; this.breathHeld = false; } });
    ev.on('gasp', () => { this.gaspT = now(); });
    ev.on('breathHold', ({ held }) => { this.breathT = now(); if (held) this.breathHeld = true; });
    ev.on('saveRestored', () => this.reset());
    ev.on('playerDied', ({ cause }) => this.onDied(cause));
    this.build();
  }

  build() {
    const scr = this.game.ui.screens.death, inner = scr?.querySelector('.end-inner');
    if (!inner) return;
    const title = inner.querySelector('.end-title');
    this.causeEl = el('p', 'end-sub flow-cause'); this.causeEl.id = 'death-cause';
    title.after(this.causeEl);
    const stats = inner.querySelector('.stats');
    const stat = (id, label) => { const d = el('div'); const b = el('b', '', '-'); b.id = id; d.append(el('span', '', label), b); return d; };
    const where = stat('death-where', 'Where'); where.classList.add('flow-where');
    stats.insertBefore(where, stats.firstChild);
    stats.appendChild(stat('death-notes', 'Notes found'));
    this.tipEl = el('p', 'flow-tip'); this.tipEl.id = 'death-tip';
    stats.after(this.tipEl);
  }

  /** Work out how the player was caught from what happened in the last seconds. */
  classify(cause) {
    const g = this.game, p = g.player || {}, t = g.time.elapsed;
    const spotKind = p.isHidden ? (p.hiddenIn?.kind || 'locker') : null;
    if (cause && cause !== 'tallow') return { id: 'unknown', spot: null };
    if (spotKind) {
      if (t - this.gaspT < 10) return { id: 'gasp', spot: spotKind };
      if (this.hidInChase && t - this.hideT < 15) return { id: 'seen', spot: spotKind };
      if (p.breathHeld || (this.breathHeld && t - this.breathT < 3)) return { id: 'searched', spot: spotKind };
      return { id: 'breathing', spot: spotKind };
    }
    if (t - this.chaseT < 2.5) return { id: 'ambush', spot: null };
    if (p.flashlightOn) return { id: 'light', spot: null };
    if (p.exhausted || (p.stamina ?? 1) < 0.1) return { id: 'exhausted', spot: null };
    return { id: 'chased', spot: null };
  }

  pickTip(id) {
    const list = TIPS[id] || TIPS.unknown;
    let st = {};
    try { st = JSON.parse(localStorage.getItem(TIP_KEY) || '{}') || {}; } catch { /* ignore */ }
    const i = ((st[id] ?? -1) + 1) % list.length;
    st[id] = i;
    try { localStorage.setItem(TIP_KEY, JSON.stringify(st)); } catch { /* storage full */ }
    const inp = this.game.input;
    return list[i].replace(/\{k:(\w+)\}/g, (_, a) => inp?.promptLabel?.(a) || a);
  }

  onDied(cause) {
    const g = this.game, p = g.progress, pos = g.player?.position;
    const how = this.classify(cause);
    const where = pos ? regionAt(pos.x, pos.z) : 'Corridor';
    const text = (CAUSES[how.id] || CAUSES.unknown)(SPOT[how.spot] || SPOT.locker);
    const tip = this.pickTip(how.id);
    const notes = `${p.notesRead ?? 0} / ${p.totalNotes ?? 5}`;
    this.last = { cause: how.id, spot: how.spot, where, text, tip, notes };
    this.breathHeld = false;
    if (!this.causeEl) return;
    this.causeEl.textContent = text;
    this.$('death-where').textContent = where;
    this.$('death-notes').textContent = notes;
    this.tipEl.replaceChildren(el('span', 'flow-tip-lbl', 'Tip'), document.createTextNode(' ' + tip));
  }

  $(id) { return this.game.ui.root.querySelector('#' + id); }
}
