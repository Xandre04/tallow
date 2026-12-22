// Achievements: driven by the event bus, saved in localStorage, toast on unlock, screen from the main menu.
// Listens to: playerWon, playerDied, hide, enemyState, stateChanged, collectionChanged, runFinished, ending {kind}.
import { load, save, el, ensureCss, runTime, addScreen, addNavButton } from './meta-common.js';

const KEY = 'tallow.achievements.v1';
const SPEED_MIN = 8;                       // "win under N minutes"
const MAIN_ENDINGS = new Set(['escape', 'escaped', 'normal', 'default', 'standard', 'main', 'first', 'lift']);

export const ACHIEVEMENTS = [
  { id: 'escape', title: 'Clocked Out', desc: 'Escape the chandlery.' },
  { id: 'firstDeath', title: 'Rendered', desc: 'Die for the first time.' },
  { id: 'noHide', title: 'Nowhere to Hide', desc: 'Escape without ever hiding in a locker.' },
  { id: 'dark', title: 'Lights Out', desc: 'Escape without using the flashlight after the first minute.' },
  { id: 'speed', title: 'Night Shift Sprint', desc: `Escape in under ${SPEED_MIN} minutes.` },
  { id: 'lowBattery', title: 'Last Flicker', desc: 'Escape with the flashlight battery under 5%.' },
  { id: 'survivor', title: 'Lost It', desc: 'Survive a chase.' },
  { id: 'archivist', title: 'Archivist', desc: 'Find every note.' },
  { id: 'deaths10', title: 'Tallow Stock', desc: 'Die 10 times.' },
  { id: 'hide25', title: 'Locker Dweller', desc: 'Hide 25 times.' },
  { id: 'secondEnding', title: 'The Other Way Out', desc: 'Find the second ending.', secret: true },
  { id: 'hard', title: 'Hard Labour', desc: 'Escape on Hard.' },
];

export class Achievements {
  constructor(game) {
    this.game = game;
    const d = load(KEY, {});
    this.data = { unlocked: d.unlocked || {}, stats: { deaths: 0, hides: 0, wins: 0, chasesSurvived: 0, endings: [], ...(d.stats || {}) } };
    // Until Dec 2026 a plain escape also unlocked the second-ending achievement: take it back unless it was earned.
    if (this.data.unlocked.secondEnding && !this.data.stats.endings.includes('freed')) { delete this.data.unlocked.secondEnding; this.persist(); }
    this.queue = [];
    this.toastT = 0;
    this.resetRun();
  }

  resetRun() { this.run = { hid: false, lightAfterMinute: false, ending: null }; }

  init() {
    const g = this.game, ev = g.events;
    ensureCss();
    const scr = addScreen(g, 'achievements', 'Achievements');
    this.titleEl = scr.title;
    this.listEl = el('ul', 'meta-ach-list');
    scr.body.appendChild(this.listEl);
    addNavButton(g, 'menu', 'btn-achievements', 'Achievements', () => this.open(), 'btn-howto');
    this.toastEl = el('div', 'meta-toast');
    g.ui.root.appendChild(this.toastEl);

    ev.on('stateChanged', ({ state, prev }) => { if (state === 'playing' && (prev === 'menu' || prev === null)) this.resetRun(); });
    ev.on('hide', ({ hidden }) => {
      if (!hidden) return;
      this.run.hid = true;
      this.data.stats.hides++; this.persist();
      if (this.data.stats.hides >= 25) this.unlock('hide25');
    });
    ev.on('enemyState', ({ state, prev }) => {
      if (prev === 'chase' && state !== 'chase' && g.state === 'playing') {
        this.data.stats.chasesSurvived++; this.persist();
        this.unlock('survivor');
      }
    });
    ev.on('playerDied', () => {
      this.data.stats.deaths++; this.persist();
      this.unlock('firstDeath');
      if (this.data.stats.deaths >= 10) this.unlock('deaths10');
    });
    ev.on('collectionChanged', ({ found, total }) => { if (total > 0 && found >= total) this.unlock('archivist'); });
    ev.on('ending', (p = {}) => this.onEnding(p.kind));
    ev.on('playerWon', () => this.onWon());
    // a collection already complete from before this module existed
    const pr = g.collection?.progress?.();
    if (pr && pr.total > 0 && pr.found >= pr.total) this.unlock('archivist', true);
  }

  difficulty() {
    const g = this.game, d = g.difficulty ?? g.settings?.difficulty;
    return String((d && (d.id || d.name)) || d || '').toLowerCase();
  }

  onEnding(kind) {
    kind = String(kind || 'escape');
    this.run.ending = kind;
    const seen = this.data.stats.endings;
    if (!seen.includes(kind)) { seen.push(kind); this.persist(); }
    if (!MAIN_ENDINGS.has(kind.toLowerCase())) this.unlock('secondEnding');
  }

  onWon() {
    const g = this.game, r = this.run;
    this.data.stats.wins++; this.persist();
    if (!r.ending) { // no 'ending' event before the win: the plain lift escape
      const seen = this.data.stats.endings;
      if (!seen.includes('escape')) { seen.push('escape'); this.persist(); }
    }
    const t = runTime(g), bat = g.player?.battery ?? 1;
    this.unlock('escape');
    if (!r.hid) this.unlock('noHide');
    if (!r.lightAfterMinute) this.unlock('dark');
    if (t < SPEED_MIN * 60) this.unlock('speed');
    if (bat < 0.05) this.unlock('lowBattery');
    if (this.difficulty() === 'hard') this.unlock('hard');
  }

  update(dt) {
    const g = this.game;
    if (g.state === 'playing' && !this.run.lightAfterMinute && g.player?.flashlightOn && runTime(g) > 60) this.run.lightAfterMinute = true;
    // toast queue
    if (this.toastT > 0) {
      this.toastT -= dt;
      if (this.toastT <= 0) this.toastEl.classList.remove('on');
    } else if (this.queue.length && this.toastT > -0.6) {
      this.toastT -= dt; // short gap between toasts
    } else if (this.queue.length) {
      const a = this.queue.shift();
      this.toastEl.replaceChildren(el('span', 'meta-toast-lbl', 'Achievement unlocked'), el('b', '', a.title), el('span', 'meta-toast-desc', a.desc));
      this.toastEl.classList.add('on');
      this.toastT = 4;
      try { g.audio?.playSfx?.('uiClick'); } catch { /* optional */ }
    }
  }

  isUnlocked(id) { return !!this.data.unlocked[id]; }

  unlock(id, silent = false) {
    const a = ACHIEVEMENTS.find((x) => x.id === id);
    if (!a || this.data.unlocked[id]) return false;
    this.data.unlocked[id] = Date.now();
    this.persist();
    if (!silent) this.queue.push(a);
    this.game.events.emit('achievementUnlocked', { id, title: a.title });
    return true;
  }

  persist() { save(KEY, this.data); }

  reset() { this.data = { unlocked: {}, stats: { deaths: 0, hides: 0, wins: 0, chasesSurvived: 0, endings: [] } }; this.persist(); }

  open() { this.render(); this.game.ui.show('achievements'); }

  render() {
    const n = ACHIEVEMENTS.filter((a) => this.isUnlocked(a.id)).length, st = this.data.stats;
    this.titleEl.textContent = `Achievements  ${n} / ${ACHIEVEMENTS.length}`;
    this.listEl.replaceChildren(...ACHIEVEMENTS.map((a) => {
      const got = this.isUnlocked(a.id);
      const li = el('li', got ? 'got' : 'locked');
      let desc = !got && a.secret ? '???' : a.desc;
      if (!got && a.id === 'deaths10') desc += `  (${Math.min(st.deaths, 10)} / 10)`;
      if (!got && a.id === 'hide25') desc += `  (${Math.min(st.hides, 25)} / 25)`;
      li.append(el('b', '', a.title), el('span', '', desc));
      return li;
    }));
  }
}
