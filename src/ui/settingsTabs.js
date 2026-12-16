// Settings tabs: Game / Audio / Video / Controls / Accessibility. Rows are injected into the settings screen by
// several modules at different times, so nothing is moved in the DOM: every row (and the Controls panel next to the
// list) is classified by its setting key and tagged data-tab; CSS hides the rows of the other tabs and `order`
// sorts them inside the grid. A MutationObserver re-classifies when rows are added later.
// Classification: TAB_OF table > the row's own data-settings-tab > keyword guess > Game.
const LS_KEY = 'tallow.settingsTab.v1';
export const TABS = [
  { id: 'game', label: 'Game' },
  { id: 'audio', label: 'Audio' },
  { id: 'video', label: 'Video' },
  { id: 'controls', label: 'Controls' },
  { id: 'accessibility', label: 'Accessibility' },
];
// setting key (input id without 'set-') or element id -> [tab, order inside the tab]
export const TAB_OF = {
  difficulty: ['game', 10], playIntro: ['game', 20], showTimer: ['game', 30], sensitivity: ['game', 40], invertY: ['game', 50],
  volume: ['audio', 10], musicVolume: ['audio', 20], micEnabled: ['audio', 30], micSensitivity: ['audio', 40],
  quality: ['video', 10], brightness: ['video', 20], 'brightness-calibrate': ['video', 25], showFps: ['video', 30],
  padSensitivity: ['controls', 10], padInvertY: ['controls', 20], touchControls: ['controls', 30], 'controls-panel': ['controls', 90],
  captions: ['accessibility', 10], cameraShake: ['accessibility', 20],
};
const GUESS = [
  ['audio', /volume|sound|audio|music|voice|sfx/i],
  ['accessibility', /caption|subtitle|colou?r|contrast|access|font|text|motion|shake|flash/i],
  ['video', /bright|gamma|quality|graphic|fov|fps|shadow|resolution|render|vsync|bloom|grain|blur/i],
  ['controls', /pad|touch|bind|key|mouse|control|aim/i],
];

const css = document.createElement('style');
css.textContent = `
#screen-settings .settings-tabs { position: sticky; top: 0; z-index: 2; display: flex; gap: 4px;
  justify-content: center; flex-wrap: nowrap; overflow-x: auto; margin: 0 auto clamp(10px, 2.2vh, 18px); padding: 6px 2px;
  background: rgba(8, 7, 6, .96); border-bottom: 1px solid rgba(226, 201, 138, .18); scrollbar-width: none; }
#screen-settings .settings-tabs::-webkit-scrollbar { display: none; }
#screen-settings .settings-tab { pointer-events: auto; flex: 0 0 auto; min-height: 40px; padding: .45em .9em; border: 1px solid transparent;
  border-radius: 3px; background: none; color: var(--dim, #9a917f); font: 400 13px var(--serif, serif); letter-spacing: .18em;
  text-transform: uppercase; cursor: pointer; touch-action: manipulation; }
#screen-settings .settings-tab:hover { color: var(--ink, #e8e0cc); }
#screen-settings .settings-tab[aria-selected="true"] { color: var(--wax, #e2c98a); border-color: rgba(226, 201, 138, .35); background: rgba(226, 201, 138, .06); }
#screen-settings .settings-tab:focus-visible, #screen-settings .settings-tab.pad-focus { outline: 1px solid rgba(226, 201, 138, .7); outline-offset: 2px; }
#screen-settings .tab-off, #screen-settings .tab-redundant { display: none !important; }
#screen-settings .settings-empty { color: var(--dim, #9a917f); text-align: center; font-size: 14px; }
@media (max-width: 560px) { #screen-settings .settings-tabs { justify-content: flex-start; } #screen-settings .settings-tab { letter-spacing: .08em; padding: .45em .6em; } }
`;
document.head.appendChild(css);

export class SettingsTabs {
  constructor(game) {
    this.game = game;
    this.ui = game.ui;
    this.screen = this.ui.screens.settings;
    this.list = this.screen?.querySelector('.settings');
    if (!this.list) return;
    this.panel = this.list.parentElement;
    let saved = null;
    try { saved = localStorage.getItem(LS_KEY); } catch { /* private mode */ }
    this.current = TABS.some((t) => t.id === saved) ? saved : 'game';
    this.buildBar();
    this.empty = Object.assign(document.createElement('div'), { className: 'settings-empty', textContent: 'Nothing here yet.' });
    this.empty.dataset.tab = '_empty';
    this.classify();
    // Re-run when rows are added/removed (by any module, at any time). Our own class changes are attributes: not observed.
    let queued = false;
    const again = () => { if (queued) return; queued = true; queueMicrotask(() => { queued = false; this.classify(); }); };
    this.observer = new MutationObserver(again);
    this.observer.observe(this.list, { childList: true });
    this.observer.observe(this.panel, { childList: true });

    window.addEventListener('keydown', (e) => this.onKey(e));
    game.events.on('padButton', ({ index, stick }) => {
      if (stick || this.ui.current !== 'settings' || (index !== 4 && index !== 5)) return; // LB / RB
      this.step(index === 5 ? 1 : -1, true);
    });
  }

  buildBar() {
    const bar = this.bar = document.createElement('div');
    bar.className = 'settings-tabs'; bar.setAttribute('role', 'tablist'); bar.setAttribute('aria-label', 'Settings sections');
    this.buttons = {};
    for (const t of TABS) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'settings-tab'; b.id = 'settings-tab-' + t.id; b.textContent = t.label;
      b.dataset.tabId = t.id; b.setAttribute('role', 'tab');
      b.addEventListener('click', (e) => { e.stopPropagation(); this.ui.sfx?.(); this.select(t.id); });
      bar.appendChild(b); this.buttons[t.id] = b;
    }
    this.list.before(bar);
  }

  /** Tab + order for one element of the settings screen (null = leave alone). */
  tabFor(el) {
    if (el === this.bar || el === this.empty || el.matches('h2, nav.buttons, .hidden-store')) return null;
    const inp = el.querySelector?.('[id^="set-"]');
    const key = el.dataset.settingKey || (inp ? inp.id.slice(4) : el.id);
    if (key && TAB_OF[key]) return TAB_OF[key];
    const own = el.dataset.settingsTab;
    if (own && this.buttons[own]) return [own, 100];
    const text = `${key || ''} ${el.textContent || ''}`.slice(0, 120);
    for (const [tab, re] of GUESS) if (re.test(text)) return [tab, 100];
    // Section headings are not used for unknown rows: most modules append to the end of the list, i.e. after them.
    return ['game', 100];
  }

  classify() {
    if (this.empty.parentNode) this.empty.remove();
    let section = null;
    const items = [...this.list.children].map((el) => {
      if (el.matches('.settings-section, [data-section]') && !el.matches('.row')) {
        section = (el.dataset.section || el.textContent || '').trim().toLowerCase();
        return { el, head: section };
      }
      return { el, t: this.tabFor(el) };
    });
    // A heading goes with the first row after it; it is redundant (hidden) when it just repeats the tab's name.
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (it.head === undefined) continue;
      const next = items.slice(i + 1).find((x) => x.t);
      const tab = next ? next.t[0] : (this.buttons[it.head] ? it.head : 'game');
      it.t = [tab, next ? next.t[1] - 0.5 : 999];
      it.el.classList.toggle('tab-redundant', tab === it.head);
    }
    for (const { el, t } of items) if (t) { el.dataset.tab = t[0]; el.style.order = String(Math.round(t[1] * 10)); }
    for (const el of this.panel.children) {
      if (el === this.list) continue;
      const t = this.tabFor(el);
      if (t) el.dataset.tab = t[0];
    }
    this.select(this.current, false);
  }

  select(id, save = true) {
    if (!this.buttons[id]) id = 'game';
    const changed = id !== this.current;
    this.current = id;
    for (const [tid, b] of Object.entries(this.buttons)) {
      const on = tid === id;
      b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1;
    }
    let shown = 0;
    for (const el of [...this.list.children, ...this.panel.children]) {
      if (!el.dataset.tab || el === this.list) continue;
      const on = el.dataset.tab === id;
      el.classList.toggle('tab-off', !on);
      if (on && !el.classList.contains('tab-redundant')) shown++;
    }
    if (!shown) { this.list.appendChild(this.empty); this.empty.style.order = '0'; }
    if (save) { try { localStorage.setItem(LS_KEY, id); } catch { /* ignore */ } }
    if (changed && save) this.panel.scrollTop = 0;
  }

  step(d, focus = false) {
    const i = TABS.findIndex((t) => t.id === this.current);
    const t = TABS[(i + d + TABS.length) % TABS.length].id;
    this.ui.sfx?.();
    this.select(t);
    if (focus) {
      for (const o of this.ui.root.querySelectorAll('.pad-focus')) o.classList.remove('pad-focus');
      this.buttons[t].classList.add('pad-focus');
      this.buttons[t].focus({ preventScroll: true });
    }
  }

  onKey(e) {
    if (this.ui.current !== 'settings' || e.defaultPrevented) return;
    const onTab = e.target?.classList?.contains('settings-tab');
    if (e.code === 'PageDown' || e.code === 'PageUp') { e.preventDefault(); this.step(e.code === 'PageDown' ? 1 : -1, onTab); return; }
    if (!onTab) return;
    let d = 0;
    if (e.code === 'ArrowRight') d = 1; else if (e.code === 'ArrowLeft') d = -1;
    if (d) { e.preventDefault(); this.step(d, true); return; }
    if (e.code === 'Home' || e.code === 'End') { e.preventDefault(); const t = TABS[e.code === 'Home' ? 0 : TABS.length - 1].id; this.select(t); this.buttons[t].focus(); }
  }

  info() { return { current: this.current, tabs: Object.fromEntries(TABS.map((t) => [t.id, [...this.screen.querySelectorAll(`[data-tab="${t.id}"]`)].filter((e) => !e.classList.contains('tab-redundant')).map((e) => e.querySelector('[id^="set-"]')?.id.slice(4) || e.id || e.dataset.settingKey || e.tagName)])) }; }
}
