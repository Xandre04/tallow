// Pause menu extras: "Restart run" and "Return to the wax press" (only while a save exists), each behind an inline
// confirm inside the pause panel (no extra screen, so ui.js's screen logic is untouched).
import { el, addNavButton } from './meta-common.js';

export class PauseExtras {
  constructor(game) { this.game = game; this.pending = null; }

  init() {
    const g = this.game, ui = g.ui, scr = ui.screens.pause;
    this.nav = scr.querySelector('nav.buttons');
    this.restartBtn = addNavButton(g, 'pause', 'btn-restart-run', 'Restart run', () => this.ask('restart'), 'btn-quit');
    this.pressBtn = addNavButton(g, 'pause', 'btn-press-pause', 'Return to the wax press', () => this.ask('press'), 'btn-quit');

    const box = this.box = el('div', 'flow-confirm'); box.id = 'pause-confirm';
    this.msg = el('p', 'flow-confirm-msg');
    const row = el('nav', 'buttons row');
    this.yes = el('button', 'btn', 'Yes'); this.yes.id = 'btn-confirm-yes';
    this.no = el('button', 'btn', 'Cancel'); this.no.id = 'btn-confirm-no';
    this.yes.addEventListener('click', (e) => { e.stopPropagation(); ui.sfx(); this.confirm(); });
    this.no.addEventListener('click', (e) => { e.stopPropagation(); ui.sfx(); this.cancel(); });
    row.append(this.yes, this.no); box.append(this.msg, row);
    this.nav.after(box);

    g.events.on('stateChanged', ({ state }) => { this.cancel(false); if (state === 'paused') this.refresh(); });
    g.events.on('gameSaved', () => this.refresh());
    g.events.on('keydown', ({ code }) => { if (this.pending && code === 'Escape') { ui.sfx(); this.cancel(); } });
    this.refresh();
  }

  hasSave() { return !!this.game.level?.save; }

  refresh() { if (this.pressBtn) this.pressBtn.style.display = this.hasSave() ? '' : 'none'; }

  ask(kind) {
    if (this.game.state !== 'paused') return;
    if (kind === 'press' && !this.hasSave()) return;
    this.pending = kind;
    this.msg.textContent = kind === 'restart'
      ? 'Restart the run from the beginning? Everything you found is lost.'
      : 'Go back to your last wax press save? Anything since then is lost.';
    this.yes.textContent = kind === 'restart' ? 'Restart' : 'Return';
    this.nav.style.display = 'none';
    this.box.classList.add('on');
    this.no.focus({ preventScroll: true });
  }

  cancel(refocus = true) {
    if (!this.pending) return;
    this.pending = null;
    this.box.classList.remove('on');
    this.nav.style.display = '';
    if (refocus && this.game.state === 'paused') (this.restartBtn || this.nav.querySelector('button'))?.focus({ preventScroll: true });
  }

  confirm() {
    const g = this.game, kind = this.pending;
    this.cancel(false);
    if (g.state !== 'paused') return;
    if (kind === 'restart') g.restart();
    else if (kind === 'press') g.level?.restore?.(true);
  }
}
