// "New run" panel: Play opens it, you pick a difficulty (last choice preselected) and press Start, which runs the
// intro (when the "Play intro" setting is on) or starts the game. The intro module (src/ui/intro.js) hijacks clicks on
// #btn-play in a capture listener on the UI root; ours sits on window (capture), so it runs first and stops the event.
import { DIFFICULTY } from '../core/difficulty.js';
import { el, addScreen } from './meta-common.js';

export const DIFFICULTY_INFO = {
  easy: 'It hears less, moves slower and gives up sooner. Your battery lasts longer.',
  normal: 'The chandlery as it was meant to be played.',
  hard: 'Sharper ears, longer searches, and a hungrier eye for your light.',
  nightmare: 'It hears everything, hunts without rest, and your torch dies fast.',
};

export class NewRun {
  constructor(game) {
    this.game = game;
    this.choice = 'normal';
    this.openedAt = 0;
    this.items = [];
  }

  init() {
    const g = this.game, ui = g.ui;
    const scr = addScreen(g, 'newrun', 'New run');
    scr.section.classList.add('flow-newrun');
    scr.section.querySelector('.panel')?.classList.remove('wide');
    const list = this.list = el('div', 'flow-diff-list');
    list.setAttribute('role', 'radiogroup'); list.setAttribute('aria-label', 'Difficulty');
    for (const [id, d] of Object.entries(DIFFICULTY)) {
      const b = el('button', 'btn flow-diff');
      b.type = 'button'; b.id = 'btn-diff-' + id; b.dataset.diff = id; b.setAttribute('role', 'radio');
      b.append(el('b', '', d.label), el('span', '', DIFFICULTY_INFO[id] || ''));
      b.addEventListener('click', (e) => { e.stopPropagation(); ui.sfx(); this.select(id); this.startBtn.focus(); });
      b.addEventListener('focus', () => this.select(id)); // arrows / d-pad pick as they move
      list.appendChild(b); this.items.push(b);
    }
    scr.body.classList.add('flow-newrun-body');
    scr.body.appendChild(list);
    const nav = scr.section.querySelector('nav.buttons');
    const start = this.startBtn = el('button', 'btn primary', 'Start');
    start.id = 'btn-run-start';
    start.addEventListener('click', (e) => { e.stopPropagation(); this.begin(); });
    nav.insertBefore(start, nav.firstChild);

    // Play opens this panel (window capture: before intro.js's root capture listener and ui.js's click handler).
    window.addEventListener('click', (e) => {
      if (!e.target?.closest?.('#btn-play') || g.state !== 'menu') return;
      e.stopPropagation(); e.preventDefault();
      ui.sfx(); this.open();
    }, true);

    g.events.on('keydown', ({ code }) => this.onKey(code));
    g.events.on('padButton', ({ index }) => this.onPad(index));
  }

  get isOpen() { return this.game.ui.current === 'newrun'; }

  open() {
    const g = this.game;
    if (g.state !== 'menu') return;
    this.select(DIFFICULTY[g.settings.difficulty] ? g.settings.difficulty : 'normal');
    this.openedAt = performance.now();
    g.ui.show('newrun');
    const cur = this.items.find((b) => b.dataset.diff === this.choice);
    setTimeout(() => { if (this.isOpen) (cur || this.startBtn).focus({ preventScroll: true }); }, 0);
  }

  select(id) {
    if (!DIFFICULTY[id]) return;
    this.choice = id;
    for (const b of this.items) {
      const on = b.dataset.diff === id;
      b.classList.toggle('sel', on); b.setAttribute('aria-checked', on ? 'true' : 'false');
    }
  }

  /** Start: save the difficulty, then the intro (if enabled) or straight into play. */
  begin() {
    const g = this.game;
    if (g.state !== 'menu') return;
    g.ui.sfx();
    if (g.settings.difficulty !== this.choice) g.settings.set('difficulty', this.choice);
    g.events.emit('runStarting', { difficulty: this.choice });
    if (g.settings.playIntro !== false && g.intro) g.intro.play();
    else g.start();
  }

  onKey(code) {
    if (!this.isOpen) return;
    const i = this.items.indexOf(document.activeElement);
    const move = (d) => { const n = this.items.length; this.items[((i < 0 ? this.items.findIndex((b) => b.dataset.diff === this.choice) : i) + d + n) % n].focus(); };
    if (code === 'ArrowUp' || code === 'KeyW') move(-1);
    else if (code === 'ArrowDown' || code === 'KeyS') move(1);
    else if (code === 'Escape') { this.game.ui.sfx(); this.game.ui.back(); }
    // Enter / Space on a focused button is the button's own click (a difficulty selects it and moves focus to Start)
  }

  onPad(index) {
    if (!this.isOpen || performance.now() - this.openedAt < 250) return;
    if (index === 9) this.begin();
    else if (index === 1) { this.game.ui.sfx(); this.game.ui.back(); }
  }
}
