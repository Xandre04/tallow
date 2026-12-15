// Shared helpers for the meta UI modules (timer, achievements, collection, captions): storage, settings rows,
// extra screens and menu buttons injected into the existing UI without restructuring ui.js.
import { DEFAULT_SETTINGS } from '../core/settings.js';

// New settings (saved with the others by Settings.toJSON, which walks DEFAULT_SETTINGS). Runs at import time,
// i.e. before main.js constructs Settings.
Object.assign(DEFAULT_SETTINGS, { showTimer: false, captions: false, ...DEFAULT_SETTINGS });

export function load(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key) || 'null'); return v ?? fallback; } catch { return fallback; }
}
export function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full / private mode */ }
}

export function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

let cssDone = false;
export function ensureCss() {
  if (cssDone || typeof document === 'undefined') return;
  cssDone = true;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = new URL('./meta.css', import.meta.url).href;
  document.head.appendChild(link);
}

/** Run time in seconds (game.time.elapsed only advances while playing, so pauses and open notes are excluded). */
export function runTime(game) {
  const p = game.progress;
  const end = (game.state === 'won' || game.state === 'dead') && p.endTime ? p.endTime : game.time.elapsed;
  return Math.max(0, end - (p.startTime || 0));
}

export function fmtRun(s) {
  s = Math.max(0, s || 0);
  const m = Math.floor(s / 60), r = s - m * 60;
  const whole = Math.floor(r), cs = Math.floor((r - whole) * 100);
  return `${m}:${String(whole).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

/** Add a checkbox setting row to the settings screen. section: null (general) or 'accessibility'. */
export function addCheckSetting(game, key, label, section = null) {
  const ui = game.ui, root = ui.root, s = game.settings;
  const box = root.querySelector('#screen-settings .settings');
  if (!box || root.querySelector('#set-' + key)) return;
  let anchor = null;
  if (section) {
    let head = box.querySelector(`[data-section="${section}"]`);
    if (!head) {
      head = el('h3', 'settings-section', section[0].toUpperCase() + section.slice(1));
      head.dataset.section = section;
      box.appendChild(head);
    }
    // insert after the last row of this section
    anchor = head;
    for (let n = head.nextElementSibling; n && !n.matches('.settings-section'); n = n.nextElementSibling) anchor = n;
  } else {
    const first = box.querySelector('.settings-section');
    anchor = first ? first.previousElementSibling : box.lastElementChild;
  }
  const row = el('label', 'row check');
  const inp = el('input'); inp.type = 'checkbox'; inp.id = 'set-' + key;
  row.append(el('span', '', label), inp, el('output'));
  anchor ? anchor.after(row) : box.appendChild(row);
  inp.checked = !!s[key];
  inp.addEventListener('change', () => { ui.sfx?.(); s.set(key, inp.checked); });
  game.events.on('settingsChanged', () => { inp.checked = !!s[key]; });
}

/** Register an extra panel screen with the UI (shown with ui.show(id); uses the shared Back button slot). */
export function addScreen(game, id, title) {
  const ui = game.ui;
  const sec = el('section', 'screen panel-screen meta-screen');
  sec.id = 'screen-' + id;
  const panel = el('div', 'panel wide');
  const h = el('h2', '', title);
  const body = el('div', 'meta-body');
  const nav = el('nav', 'buttons');
  const slot = el('span', 'slot'); slot.dataset.slot = 'btn-back';
  nav.appendChild(slot);
  panel.append(h, body, nav);
  sec.appendChild(panel);
  const hidden = ui.root.querySelector('.hidden-store');
  ui.root.insertBefore(sec, hidden);
  ui.screens[id] = sec;
  return { section: sec, title: h, body };
}

/** Add a button to the menu or pause screen nav, before the button with id `beforeId` (or at the end). */
export function addNavButton(game, screen, id, label, onClick, beforeId) {
  const ui = game.ui;
  const nav = ui.screens[screen]?.querySelector('nav.buttons');
  if (!nav) return null;
  const b = el('button', 'btn', label); b.id = id;
  b.addEventListener('click', (e) => { e.stopPropagation(); ui.sfx?.(); onClick(); });
  const before = beforeId && nav.querySelector('#' + beforeId);
  before ? nav.insertBefore(b, before) : nav.appendChild(b);
  return b;
}
