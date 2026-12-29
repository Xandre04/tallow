// Touch controls: floating joystick on the left half, drag-to-look on the right half, buttons for every action
// registered with { touch: true } plus a pause button. Plain DOM + pointer events; no pointer lock.
// On when settings.touchControls is 'on', or 'auto' on a coarse-pointer device; ?touch=1 / ?touch=0 force it.
import { listActions, setTouchLabels } from '../core/actions.js';

const R = 56;            // joystick radius in px
const LOOK_GAIN = 1.4;   // touch px -> mouse-equivalent px
const MAIN = ['crouch', 'sprint', 'flashlight', 'interact']; // always at the thumb, in grid order (2 x 2)

export class TouchControls {
  constructor(game) {
    this.game = game;
    this.input = game.input;
    this.stick = null;     // { id, ox, oy }
    this.look = null;      // { id, x, y }
    this.held = new Map(); // code -> pointerId (or 'latch')
    const q = new URLSearchParams(location.search).get('touch');
    this.forced = q === '1' ? true : q === '0' ? false : null;

    const layer = this.layer = document.createElement('div');
    layer.id = 'touch-layer'; layer.className = 'touch-layer';
    layer.innerHTML = `
      <div class="tz tz-left"></div><div class="tz tz-right"></div>
      <div class="t-stick"><div class="t-knob"></div></div>
      <div class="t-buttons"></div>
      <button class="t-btn t-pause" data-action="pause" aria-label="Pause">II</button>`;
    document.body.appendChild(layer);
    this.knob = layer.querySelector('.t-knob'); this.base = layer.querySelector('.t-stick');
    this.btnBox = layer.querySelector('.t-buttons');

    const left = layer.querySelector('.tz-left'), right = layer.querySelector('.tz-right');
    left.addEventListener('pointerdown', (e) => this.stickStart(e));
    right.addEventListener('pointerdown', (e) => this.lookStart(e));
    layer.addEventListener('pointermove', (e) => this.onMove(e));
    for (const t of ['pointerup', 'pointercancel']) layer.addEventListener(t, (e) => this.onUp(e));
    layer.addEventListener('contextmenu', (e) => e.preventDefault());
    this.bindButton(layer.querySelector('.t-pause'));
    this.buildButtons();

    game.events.on('settingsChanged', ({ key }) => { if (key === 'touchControls') this.apply(); });
    game.events.on('stateChanged', ({ state }) => { if (state !== 'playing') this.releaseAll(); this.layer.classList.toggle('on', this.enabled && state === 'playing'); });
    this.apply();
  }

  get wanted() {
    if (this.forced !== null) return this.forced;
    const s = this.game.settings.touchControls || 'auto';
    if (s !== 'auto') return s === 'on';
    return !!(window.matchMedia?.('(pointer: coarse)').matches && navigator.maxTouchPoints > 0);
  }

  apply() {
    this.enabled = this.wanted;
    this.input.touchMode = this.enabled; setTouchLabels(this.enabled);
    document.body.classList.toggle('touch-mode', this.enabled);
    this.layer.classList.toggle('on', this.enabled && this.game.state === 'playing');
    const ct = this.game.ui?.root?.querySelector('.click-title');
    if (ct) ct.textContent = this.enabled ? 'Tap to continue' : 'Click to continue';
    const nh = this.game.ui?.root?.querySelector('.note-hint');
    if (nh) nh.textContent = this.enabled ? 'tap to close' : '[E] / [Esc] / click to close';
    if (!this.enabled) this.releaseAll();
  }

  buildButtons() {
    const main = document.createElement('div'), items = document.createElement('div');
    main.className = 't-main'; items.className = 't-items';
    this.btnBox.replaceChildren(items, main);
    this.btns = {};
    const order = [...MAIN, ...listActions().map((a) => a.id).filter((id) => !MAIN.includes(id))];
    for (const id of order) {
      const a = listActions().find((x) => x.id === id);
      if (!a?.touch || a.id === 'pause') continue;
      const b = document.createElement('button');
      b.className = 't-btn t-' + a.id; b.dataset.action = a.id;
      b.textContent = a.touchLabel || a.label;
      this.bindButton(b);
      (MAIN.includes(id) ? main : items).appendChild(b);
      this.btns[id] = b;
    }
    this.shown = '';
    this.refreshButtons();
  }

  /** Only offer what can be done right now: items once you carry them, breath only while hidden. */
  refreshButtons() {
    const g = this.game, inv = g.items?.inv || {}, hidden = !!g.player?.isHidden;
    const key = `${hidden}|${inv.bottles}|${inv.candles}|${inv.lantern}`;
    if (key === this.shown) return;
    this.shown = key;
    const show = {
      sprint: !hidden, crouch: !hidden, jump: !hidden, attack: !hidden, holdBreath: hidden, throw: !hidden && inv.bottles > 0, candle: !hidden && inv.candles > 0,
      lantern: !!inv.lantern && !hidden, wind: !!inv.lantern && !hidden,
    };
    for (const [id, b] of Object.entries(this.btns)) {
      const off = show[id] === false || (id in show && !show[id]);
      if (off && this.held.has('Touch:' + id)) this.release('Touch:' + id);
      b.classList.toggle('off', off);
      const n = id === 'throw' ? inv.bottles : id === 'candle' ? inv.candles : 0;
      if (id === 'throw' || id === 'candle') { const a = listActions().find((x) => x.id === id); b.replaceChildren(a.touchLabel || a.label, Object.assign(document.createElement('b'), { textContent: n || '' })); }
    }
  }

  bindButton(b) {
    const id = b.dataset.action, code = 'Touch:' + id;
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault(); e.stopPropagation();
      const a = listActions().find((x) => x.id === id);
      if (a?.touchLatch) {
        if (this.held.get(code) === 'latch') this.release(code);
        else { this.held.set(code, 'latch'); this.input.virtualDown(code, 'touch'); b.classList.add('held'); }
        return;
      }
      try { b.setPointerCapture(e.pointerId); } catch { /* synthetic events */ }
      this.held.set(code, e.pointerId); this.input.virtualDown(code, 'touch'); b.classList.add('held');
    });
    const up = (e) => { if (this.held.get(code) === e.pointerId) this.release(code); };
    b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up);
  }

  release(code) {
    this.held.delete(code); this.input.virtualUp(code);
    this.layer.querySelector(`.t-btn[data-action="${code.slice(6)}"]`)?.classList.remove('held');
  }

  releaseAll() {
    for (const c of [...this.held.keys()]) this.release(c);
    this.stick = null; this.look = null;
    this.input.touchMove.x = this.input.touchMove.y = 0;
    this.base.classList.remove('on');
  }

  stickStart(e) {
    if (this.stick) return;
    e.preventDefault();
    this.stick = { id: e.pointerId, ox: e.clientX, oy: e.clientY };
    try { e.target.setPointerCapture(e.pointerId); } catch { /* synthetic events */ }
    this.base.style.transform = `translate(${e.clientX - R}px, ${e.clientY - R}px)`;
    this.knob.style.transform = 'translate(0px, 0px)';
    this.base.classList.add('on');
    this.input.lastDevice = 'touch';
  }

  lookStart(e) {
    if (this.look) return;
    e.preventDefault();
    this.look = { id: e.pointerId, x: e.clientX, y: e.clientY };
    try { e.target.setPointerCapture(e.pointerId); } catch { /* synthetic events */ }
  }

  onMove(e) {
    const inp = this.input;
    if (this.stick && e.pointerId === this.stick.id) {
      let dx = e.clientX - this.stick.ox, dy = e.clientY - this.stick.oy;
      const m = Math.hypot(dx, dy);
      if (m > R) { dx *= R / m; dy *= R / m; }
      this.knob.style.transform = `translate(${dx}px, ${dy}px)`;
      const k = m < R * 0.15 ? 0 : 1 / R;
      inp.touchMove.x = dx * k; inp.touchMove.y = -dy * k;
    } else if (this.look && e.pointerId === this.look.id) {
      inp.mouseDX += (e.clientX - this.look.x) * LOOK_GAIN;
      inp.mouseDY += (e.clientY - this.look.y) * LOOK_GAIN;
      this.look.x = e.clientX; this.look.y = e.clientY;
    }
  }

  onUp(e) {
    if (this.stick && e.pointerId === this.stick.id) {
      this.stick = null; this.input.touchMove.x = this.input.touchMove.y = 0;
      this.base.classList.remove('on');
      if (this.held.get('Touch:sprint') === 'latch') this.release('Touch:sprint'); // stop running when the thumb lifts
    } else if (this.look && e.pointerId === this.look.id) this.look = null;
  }

  update() {
    if (!this.enabled || this.game.state !== 'playing') return;
    this.refreshButtons();
    const ready = !!this.game.ui?.prompt;
    if (ready !== this.ready) { this.ready = ready; this.layer.querySelector('.t-interact')?.classList.toggle('ready', ready); }
  }
}
