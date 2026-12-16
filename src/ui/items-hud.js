// HUD block for the carried items (bottles, candles, wind-up lantern charge). Builds its own DOM inside #hud (so it
// shows and hides with the rest of the HUD) and injects its own small stylesheet, so ui.js / ui.css stay untouched.
const CSS = `
.tallow-ui .hud-items { position: absolute; right: clamp(14px, 2.4vw, 32px); bottom: clamp(14px, 3vh, 32px);
  display: flex; flex-direction: column; align-items: flex-end; gap: 8px; font: 12px var(--mono, monospace); color: var(--dim, #8d877a); }
.tallow-ui .hud-items .it { display: flex; align-items: center; gap: 7px; opacity: 0; transition: opacity .4s; }
.tallow-ui .hud-items .it.on { opacity: .9; }
.tallow-ui .hud-items .it.empty { opacity: .35; }
.tallow-ui .hud-items svg { width: 14px; height: 22px; display: block; fill: none; stroke: #b9b29d; stroke-width: 1.1; }
.tallow-ui .hud-items .n { min-width: 2.2em; text-align: right; letter-spacing: .1em; color: var(--ink, #d8d2c0); }
.tallow-ui .hud-items .k { font-size: 10px; color: var(--faint, #5d594f); letter-spacing: .1em; }
.tallow-ui .hud-items .lbar { position: relative; width: clamp(60px, 8vw, 100px); height: 4px; background: rgba(255,255,255,.08); overflow: hidden; }
.tallow-ui .hud-items .lbar .fill { position: absolute; inset: 0; transform-origin: 0 50%; background: #e0a85a; transition: transform .15s linear; }
.tallow-ui .hud-items .it.lit svg { stroke: #f0c070; filter: drop-shadow(0 0 4px rgba(255, 170, 70, .7)); }
.tallow-ui .hud-items .it.winding .lbar .fill { background: #ffd28a; }
.tallow-ui .hud-items .it.on:not(.empty) .k { color: var(--dim, #8d877a); padding: 0 4px; border: 1px solid rgba(216, 210, 192, .22); }
.tallow-ui .hud-items .items-hint { font: italic 12px var(--serif, serif); color: var(--faint, #5d594f); letter-spacing: .04em; opacity: 0; transition: opacity 1.2s; }
.tallow-ui .hud-items .items-hint.on { opacity: .75; }
`;
const BOTTLE_SVG = '<svg viewBox="0 0 14 22"><path d="M5.5 1h3v5l2.5 3v11.5h-8V9l2.5-3z"/></svg>';
const CANDLE_SVG = '<svg viewBox="0 0 14 22"><path d="M7 1c1.6 2 1.6 3.6 0 4.6C5.4 4.6 5.4 3 7 1z"/><path d="M7 6v2"/><rect x="4" y="8" width="6" height="13"/></svg>';
const LANTERN_SVG = '<svg viewBox="0 0 14 22"><path d="M4 4a3 3 0 0 1 6 0"/><path d="M3.5 6h7l-1 2v9l1 2h-7l1-2V8z"/><path d="M7 10v5"/></svg>';

export class ItemsHud {
  constructor(items) { this.items = items; this.last = {}; }

  init() {
    const hud = document.getElementById('hud');
    if (!hud) return;
    if (!document.getElementById('tallow-items-css')) {
      const st = document.createElement('style'); st.id = 'tallow-items-css'; st.textContent = CSS; document.head.appendChild(st);
    }
    const el = document.createElement('div');
    el.id = 'hud-items'; el.className = 'hud-items';
    el.innerHTML = `
      <div id="hud-lantern" class="it">${LANTERN_SVG}<span class="k" id="hud-lantern-k"></span><div class="lbar"><div id="hud-lantern-fill" class="fill"></div></div></div>
      <div id="hud-candles" class="it">${CANDLE_SVG}<span class="k" id="hud-candles-k"></span><span class="n" id="hud-candles-n">0</span></div>
      <div id="hud-bottles" class="it">${BOTTLE_SVG}<span class="k" id="hud-bottles-k"></span><span class="n" id="hud-bottles-n">0</span></div>
      <div id="hud-items-hint" class="items-hint">Empty hands. Bottles, candles, a lantern lie about.</div>`;
    hud.appendChild(el);
    const $ = (id) => document.getElementById(id);
    this.el = {
      bottles: $('hud-bottles'), bottlesN: $('hud-bottles-n'), bottlesK: $('hud-bottles-k'),
      candles: $('hud-candles'), candlesN: $('hud-candles-n'), candlesK: $('hud-candles-k'),
      lantern: $('hud-lantern'), lanternFill: $('hud-lantern-fill'), lanternK: $('hud-lantern-k'),
      hint: $('hud-items-hint'),
    };
  }

  update() {
    const el = this.el, it = this.items, last = this.last;
    if (!el) return;
    const inv = it.inv;
    const keys = `${it.keyLabel('throw')}|${it.keyLabel('candle')}|${it.keyLabel('lantern')}/${it.keyLabel('wind')}`;
    if (last.keys !== keys) {
      last.keys = keys;
      el.bottlesK.textContent = it.keyLabel('throw'); el.candlesK.textContent = it.keyLabel('candle');
      el.lanternK.textContent = `${it.keyLabel('lantern')} · hold ${it.keyLabel('wind')}`;
    }
    const b = `${inv.bottles}/${inv.everBottles}`;
    if (last.b !== b) {
      last.b = b; el.bottlesN.textContent = `${inv.bottles}/${it.limits.bottles}`;
      el.bottles.classList.toggle('on', inv.everBottles); el.bottles.classList.toggle('empty', inv.everBottles && inv.bottles === 0);
    }
    const c = `${inv.candles}/${inv.everCandles}`;
    if (last.c !== c) {
      last.c = c; el.candlesN.textContent = `${inv.candles}/${it.limits.candles}`;
      el.candles.classList.toggle('on', inv.everCandles); el.candles.classList.toggle('empty', inv.everCandles && inv.candles === 0);
    }
    // Empty-state hint: only during the first minute of a run, while nothing was ever picked up, and with tips on.
    const g = it.game, runT = (g.time?.elapsed ?? 0) - (g.progress?.startTime ?? 0);
    const hint = !inv.everBottles && !inv.everCandles && !inv.lantern && runT > 4 && runT < 60 && g.settings?.tips !== false && !g.intro?.isPlaying;
    if (last.hint !== hint) { last.hint = hint; el.hint.classList.toggle('on', hint); }
    const L = it.lantern, ch = Math.round(L.charge * 100), l = `${inv.lantern}|${ch}|${L.on}|${L.winding}`;
    if (last.l !== l) {
      last.l = l;
      el.lantern.classList.toggle('on', inv.lantern);
      el.lantern.classList.toggle('lit', L.on && L.charge > 0);
      el.lantern.classList.toggle('winding', L.winding);
      el.lanternFill.style.transform = `scaleX(${ch / 100})`;
    }
  }
}
