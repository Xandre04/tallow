// Brightness: the "Brightness" slider + "Calibrate" row in the settings screen (Video tab) and the calibration
// screen, shown once before the main menu on the very first launch (localStorage flag) and reopenable from Video.
// The two symbols are drawn with the grey levels the game itself would output for two very dark scene values
// (render/brightness.js previewByte), so "left barely visible, right invisible" means the same in the game.
import { previewByte } from '../render/brightness.js';

const FLAG = 'tallow.calibrated.v1';
const DIM_L = 0.008;   // linear scene value that should be just visible (sRGB ~6/255 at the default)
const HIDE_L = 0.003;  // ...and one that should stay black (~1/255 at the default)
const SYMBOL = '<svg viewBox="0 0 40 60" aria-hidden="true"><path d="M20 2 C27 14 33 20 33 31 C33 40 27 46 20 46 C13 46 7 40 7 31 C7 20 13 14 20 2 Z"/><rect x="11" y="49" width="18" height="9" rx="1.5"/></svg>';

const fmt = (v) => (v > 0 ? '+' : '') + Math.round(v * 100);

const css = document.createElement('style');
css.textContent = `
.tallow-ui #screen-calibrate { background: #000; }
#screen-calibrate .calib { max-width: 640px; width: 92vw; text-align: center; pointer-events: auto; }
#screen-calibrate h2 { margin: 0 0 .6em; font: 400 clamp(20px, 3.6vh, 32px) var(--serif); letter-spacing: .3em; text-transform: uppercase; color: #cfc6ae; }
#screen-calibrate p { color: var(--dim); font-size: clamp(14px, 2.1vh, 18px); margin: 0 0 1.6em; line-height: 1.5; }
#screen-calibrate .calib-symbols { display: flex; justify-content: center; gap: clamp(60px, 16vw, 180px); margin: 0 0 2em; }
#screen-calibrate .calib-symbols figure { margin: 0; }
#screen-calibrate .calib-symbols svg { width: clamp(70px, 14vh, 120px); height: auto; display: block; }
#screen-calibrate .calib-symbols figcaption { margin-top: .7em; font: 12px var(--mono); color: var(--faint); letter-spacing: .1em; }
#screen-calibrate .calib-row { display: grid; grid-template-columns: auto 1fr 3.5em; gap: 14px; align-items: center; max-width: 460px; margin: 0 auto; }
#screen-calibrate .calib-row span { color: var(--dim); }
#screen-calibrate output { font: 13px var(--mono); color: var(--ink); text-align: right; }
#screen-calibrate input { pointer-events: auto; }
#screen-calibrate .buttons { flex-direction: row; justify-content: center; gap: .8em; flex-wrap: wrap; }
.tallow-ui .settings .row .btn.small { min-width: 0; font-size: 13px; padding: .5em 1em; justify-self: start; }
`;
document.head.appendChild(css);

export class Calibration {
  constructor(game) {
    this.game = game;
    this.ui = game.ui;
    this.returnTo = 'menu';
  }

  init() {
    this.addSettingRows();
    this.buildScreen();
    const s = this.game.settings;
    this.game.events.on('settingsChanged', ({ key }) => { if (key === 'brightness' || key === 'quality') this.refresh(); });
    // Automated browsers (every tools/*.mjs) skip it unless ?calibrate=1, so other tests still land on the menu.
    const q = new URLSearchParams(location.search);
    let done = false;
    try { done = !!localStorage.getItem(FLAG); } catch { /* private mode: show it */ }
    const force = q.get('calibrate') === '1';
    if (force || (!done && !navigator.webdriver && !sessionStorage.getItem('tallow.autostart') && this.game.state === 'menu')) this.open('menu');
    this.refresh(s);
  }

  addSettingRows() {
    const list = this.ui.root.querySelector('#screen-settings .settings');
    if (!list || list.querySelector('#set-brightness')) return;
    const anchor = list.querySelector('#set-quality')?.closest('.row');
    const row = document.createElement('label'); row.className = 'row';
    row.innerHTML = '<span>Brightness</span><input id="set-brightness" type="range" min="-1" max="1" step="0.05"><output id="out-brightness"></output>';
    const cal = document.createElement('div'); cal.className = 'row'; cal.dataset.settingKey = 'brightness-calibrate';
    cal.innerHTML = '<span>Brightness test</span><button id="btn-calibrate" class="btn small" type="button">Calibrate</button><output></output>';
    if (anchor) anchor.after(row, cal); else list.append(row, cal);
    this.bindSlider(row.querySelector('input'), row.querySelector('output'));
    cal.querySelector('button').addEventListener('click', (e) => { e.stopPropagation(); this.ui.sfx?.(); this.open('settings'); });
  }

  bindSlider(inp, out) {
    const s = this.game.settings;
    inp.addEventListener('input', () => { const v = parseFloat(inp.value); out.textContent = fmt(v); s.set('brightness', v); });
    (this.sliders ||= []).push([inp, out]);
  }

  buildScreen() {
    const ui = this.ui;
    const sec = document.createElement('section');
    sec.id = 'screen-calibrate'; sec.className = 'screen';
    sec.innerHTML = `<div class="calib">
      <h2>Brightness</h2>
      <p>Adjust brightness until the symbol on the left is barely visible.<br>The symbol on the right should stay invisible.</p>
      <div class="calib-symbols">
        <figure><div class="calib-sym" id="calib-dim">${SYMBOL}</div><figcaption>barely visible</figcaption></figure>
        <figure><div class="calib-sym" id="calib-hide">${SYMBOL}</div><figcaption>invisible</figcaption></figure>
      </div>
      <label class="calib-row"><span>Brightness</span><input id="calib-brightness" type="range" min="-1" max="1" step="0.05"><output></output></label>
      <nav class="buttons"><button id="btn-calib-reset" class="btn" type="button">Default</button><button id="btn-calib-continue" class="btn primary" type="button">Continue</button></nav>
    </div>`;
    ui.root.insertBefore(sec, ui.root.querySelector('.hidden-store'));
    ui.screens.calibrate = sec;
    this.screen = sec;
    this.dim = sec.querySelector('#calib-dim'); this.hide = sec.querySelector('#calib-hide');
    this.bindSlider(sec.querySelector('#calib-brightness'), sec.querySelector('.calib-row output'));
    sec.querySelector('#btn-calib-reset').addEventListener('click', (e) => { e.stopPropagation(); ui.sfx?.(); this.game.settings.set('brightness', 0); });
    sec.querySelector('#btn-calib-continue').addEventListener('click', (e) => { e.stopPropagation(); ui.sfx?.(); this.close(); });
    window.addEventListener('keydown', (e) => {
      if (ui.current !== 'calibrate' || e.repeat) return;
      if (e.code === 'Enter' && e.target?.tagName !== 'BUTTON') { e.preventDefault(); this.close(); }
      else if (e.code === 'Escape') this.close();
    });
    this.game.events.on('padButton', ({ index, stick }) => { if (!stick && ui.current === 'calibrate' && (index === 9 || index === 1)) this.close(); });
  }

  open(from = 'menu') {
    this.returnTo = from;
    this.refresh();
    this.ui.show('calibrate');
    const inp = this.screen.querySelector('#calib-brightness');
    requestAnimationFrame(() => inp.focus({ preventScroll: true }));
  }

  close() {
    try { localStorage.setItem(FLAG, '1'); } catch { /* ignore */ }
    if (this.ui.current !== 'calibrate') return;
    const g = this.game;
    if (this.returnTo === 'settings' && (g.state === 'menu' || g.state === 'paused')) this.ui.show('settings');
    else this.ui.show(g.state === 'paused' ? 'pause' : 'menu');
    this.game.events.emit('calibrated', { brightness: g.settings.brightness });
  }

  refresh() {
    const s = this.game.settings, b = +s.brightness || 0;
    for (const [inp, out] of this.sliders || []) { inp.value = b; out.textContent = fmt(b); }
    if (!this.dim) return;
    const post = this.game.brightness ? this.game.brightness.post : true;
    const grey = (L) => { const v = previewByte(L, b, post); return `rgb(${v},${v},${v})`; };
    this.dim.style.fill = grey(DIM_L);
    this.hide.style.fill = grey(HIDE_L);
  }
}
