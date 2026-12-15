// Keypad overlay for the cage lock: 4-digit entry with keys 0-9 (or clicking), Backspace, Enter, Esc.
// Sets game state 'keypad' (world paused, HUD hidden) and releases pointer lock; closing re-locks it.
const CSS = `
#keypad{position:absolute;inset:0;display:none;align-items:center;justify-content:center;background:rgba(0,0,0,.55);z-index:40;pointer-events:auto}
#keypad.on{display:flex}
#keypad .kp{background:linear-gradient(#2b2a26,#191814);border:2px solid #4a463c;border-radius:6px;padding:18px 18px 14px;box-shadow:0 10px 40px #000;width:236px;font-family:Georgia,serif;color:#cfc6ae}
#keypad .kp-title{font-size:13px;letter-spacing:.18em;text-transform:uppercase;text-align:center;margin-bottom:10px;color:#a89c7c}
#keypad .kp-display{background:#0b130c;color:#7dffa0;font:bold 30px/1 'Courier New',monospace;letter-spacing:.35em;text-align:center;padding:10px 0 8px 8px;border:1px solid #2c3a2c;border-radius:3px;margin-bottom:12px;text-shadow:0 0 8px #3f9a5a;min-height:32px}
#keypad .kp-display.err{color:#ff6a50;text-shadow:0 0 8px #a02010}
#keypad .kp-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
#keypad button{font:bold 20px Georgia,serif;color:#e6dcc0;background:linear-gradient(#5a554a,#3a372f);border:1px solid #1a1814;border-radius:4px;padding:10px 0;cursor:pointer}
#keypad button:hover{background:linear-gradient(#6a6457,#454137)}
#keypad button.ok{color:#bff5c8}
#keypad .kp-hint{font-size:11px;text-align:center;margin-top:10px;color:#8a8270}
`;

export class Keypad {
  constructor(game) {
    this.game = game;
    this.isOpen = false;
    this.entry = '';
    this.busy = false;
    this.onSubmit = null;
    this.title = 'Cage lock';
    this._onKey = (e) => this.onKey(e);
  }

  build() {
    if (this.el) return;
    const style = document.createElement('style'); style.textContent = CSS; document.head.appendChild(style);
    const el = document.createElement('div'); el.id = 'keypad';
    el.innerHTML = `<div class="kp"><div class="kp-title"></div><div class="kp-display"></div><div class="kp-grid">${
      ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', 'OK'].map(k => `<button data-k="${k}" class="${k === 'OK' ? 'ok' : ''}">${k === 'OK' ? '&#9166;' : k}</button>`).join('')
    }</div><div class="kp-hint">Type the code, Enter to try it, Esc to step away</div></div>`;
    (document.getElementById('ui') || document.body).appendChild(el);
    el.addEventListener('mousedown', (e) => e.stopPropagation());
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const k = e.target?.dataset?.k;
      if (!k) { if (e.target === el) this.close(); return; }
      if (k === 'C') this.clear(); else if (k === 'OK') this.submit(); else this.press(k);
    });
    this.el = el; this.display = el.querySelector('.kp-display'); this.titleEl = el.querySelector('.kp-title');
  }

  /** opts: { title, onSubmit(code) -> bool } */
  open(opts = {}) {
    const g = this.game;
    if (this.isOpen || g.state !== 'playing') return;
    this.build();
    this.onSubmit = opts.onSubmit || null;
    this.titleEl.textContent = opts.title || this.title;
    this.entry = ''; this.busy = false; this.render();
    this.isOpen = true;
    g.ui?.setPrompt?.(null);
    g.setState('keypad');           // before unlocking, so losing pointer lock does not open the pause menu
    g.input.unlock();
    this.el.classList.add('on');
    window.addEventListener('keydown', this._onKey, true);
  }

  close() {
    if (!this.isOpen) return;
    const g = this.game;
    this.isOpen = false;
    clearTimeout(this.timer);
    this.el.classList.remove('on');
    window.removeEventListener('keydown', this._onKey, true);
    g.input.endFrame(); g.input.keys.clear(); // the keys typed here must not leak into the game
    if (g.state === 'keypad') { g.setState('playing'); g.input.lock(); }
  }

  onKey(e) {
    if (!this.isOpen) return;
    const c = e.code;
    let handled = true;
    if (/^(Digit|Numpad)[0-9]$/.test(c)) this.press(c.slice(-1));
    else if (c === 'Backspace') { this.entry = this.entry.slice(0, -1); this.render(); }
    else if (c === 'Enter' || c === 'NumpadEnter') this.submit();
    else if (c === 'Escape' || c === 'KeyE') this.close();
    else handled = false;
    if (handled) { e.preventDefault(); e.stopPropagation(); }
  }

  press(d) {
    if (this.busy || this.entry.length >= 4) return;
    this.entry += d; this.render();
    this.game.audio?.playSfx?.('uiClick');
  }

  clear() { if (!this.busy) { this.entry = ''; this.render(); } }

  submit() {
    if (this.busy) return;
    const ok = !!this.onSubmit?.(this.entry);
    this.busy = true;
    this.display.textContent = ok ? 'OPEN' : 'ERR';
    this.display.classList.toggle('err', !ok);
    this.timer = setTimeout(() => {
      this.busy = false; this.entry = ''; this.render();
      if (ok) this.close();
    }, ok ? 650 : 700);
  }

  render() {
    if (!this.display) return;
    this.display.classList.remove('err');
    this.display.textContent = this.entry.padEnd(4, '_');
  }
}
