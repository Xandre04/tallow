// Speedrun timer: optional HUD run clock (setting 'showTimer', off by default) and best time on the win screen.
// Run time = game.time.elapsed - progress.startTime; elapsed only advances in 'playing', so pause and notes don't count.
import { load, save, el, ensureCss, runTime, fmtRun, addCheckSetting } from './meta-common.js';

const BEST_KEY = 'tallow.best.v1';

export class RunTimer {
  constructor(game) {
    this.game = game;
    this.best = load(BEST_KEY, {});   // { [difficulty]: seconds }
    this.lastText = '';
    this.result = null;               // { time, best, record } of the last finished run
  }

  init() {
    const g = this.game, ui = g.ui;
    ensureCss();
    this.hudEl = el('div', 'meta-timer');
    ui.hud.appendChild(this.hudEl);
    addCheckSetting(g, 'showTimer', 'Show run timer');
    // win screen: a "Best" stat and a record flourish
    const win = ui.screens.win, stats = win?.querySelector('.stats');
    if (stats) {
      const d = el('div', 'meta-best'); d.append(el('span', '', 'Best'), this.bestEl = el('b', '', '-'));
      stats.appendChild(d);
      this.recordEl = el('div', 'meta-record', 'New record');
      stats.after(this.recordEl);
    }
    g.events.on('playerWon', () => this.onWon());
    g.events.on('winScreen', () => this.fillWin());
    this.apply();
    g.events.on('settingsChanged', ({ key }) => { if (key === 'showTimer') this.apply(); });
  }

  difficultyKey() {
    const g = this.game, d = g.difficulty ?? g.settings?.difficulty;
    return String((d && (d.id || d.name)) || d || 'normal').toLowerCase();
  }

  apply() { this.hudEl?.classList.toggle('on', !!this.game.settings.showTimer); }

  onWon() {
    const t = runTime(this.game), k = this.difficultyKey();
    const prev = this.best[k];
    const record = !(prev > 0) || t < prev;
    if (record) { this.best[k] = t; save(BEST_KEY, this.best); }
    this.result = { time: t, best: this.best[k], prev, record };
    this.game.events.emit('runFinished', { ...this.result, difficulty: k });
  }

  fillWin() {
    const r = this.result, ui = this.game.ui;
    if (!r) return;
    const wt = ui.$?.('win-time'); if (wt) wt.textContent = fmtRun(r.time);
    if (this.bestEl) this.bestEl.textContent = fmtRun(r.best);
    if (this.recordEl) {
      this.recordEl.textContent = r.prev > 0 ? `New record  (-${fmtRun(r.prev - r.time)})` : 'New record';
      this.recordEl.classList.toggle('on', r.record);
    }
  }

  update() {
    const g = this.game;
    if (!g.settings.showTimer || !this.hudEl) return;
    if (g.state !== 'playing' && g.state !== 'note' && g.state !== 'paused') return;
    const txt = fmtRun(runTime(g));
    if (txt !== this.lastText) { this.lastText = txt; this.hudEl.textContent = txt; }
  }
}
