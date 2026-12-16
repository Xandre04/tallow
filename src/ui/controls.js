// Controls UI: the "Controls" section of the settings screen (key rebinding, gamepad + touch options), the live
// key list in How to play, the pause action, gamepad menu navigation and re-capturing the mouse on click.
import { listActions, onActionsChanged, getKeys, bindKey, clearKey, resetBindings, codeLabel, PAD_NAMES } from '../core/actions.js';
import { TouchControls } from './touch.js';

const css = document.createElement('link');
css.rel = 'stylesheet'; css.href = new URL('./controls.css', import.meta.url).href;
document.head.appendChild(css);

const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export class ControlsUI {
  constructor(game) {
    this.game = game;
    this.ui = game.ui;
    this.capture = null;        // { id, slot } while waiting for a key
    this.stateChangedAt = 0;
    this.buildSettings();
    this.renderList();
    this.renderHowto();
    this.touch = new TouchControls(game);
    onActionsChanged(() => { this.renderList(); this.renderHowto(); this.touch.buildButtons(); });

    const ev = game.events;
    ev.on('stateChanged', () => { this.stateChangedAt = performance.now(); this.cancelCapture(); });
    ev.on('settingsChanged', ({ key }) => { if (key === 'bindings') this.renderHowto(); this.refresh(); });
    ev.on('action', (a) => this.onAction(a));
    ev.on('padButton', (b) => this.onPad(b));
    // Rebinding grabs the next key before anything else sees it (window capture listener runs first).
    window.addEventListener('keydown', (e) => this.onCaptureKey(e), true);
    window.addEventListener('pointerdown', (e) => { if (this.capture && !e.target.closest?.('.bind-key')) this.cancelCapture(); }, true);
    // Back from a gamepad/touch session to mouse: clicking the view captures the mouse again.
    game.renderer.domElement.addEventListener('click', () => {
      const inp = game.input;
      if (game.state === 'playing' && !inp.touchMode && !inp.locked) { inp.lastDevice = 'kbm'; inp.lock(); }
    });
  }

  update(dt) { this.touch.update(dt); }

  // ---------- settings screen ----------
  buildSettings() {
    const root = this.ui.root, list = root.querySelector('#screen-settings .settings');
    if (!list) return;
    list.insertAdjacentHTML('beforeend', `
      <label class="row"><span>Gamepad look speed</span><input id="set-padSensitivity" type="range" min="0.2" max="3" step="0.05"><output id="out-padSensitivity"></output></label>
      <label class="row check"><span>Gamepad invert Y</span><input id="set-padInvertY" type="checkbox"><output></output></label>
      <label class="row"><span>Touch controls</span><select id="set-touchControls"><option value="auto">Auto</option><option value="on">On</option><option value="off">Off</option></select><output></output></label>`);
    list.insertAdjacentHTML('afterend', `
      <div class="controls-panel" id="controls-panel">
        <h3>Controls</h3>
        <div class="bind-help">Click a key, then press the new one. Esc cancels, Backspace clears. Keys already in use are swapped.</div>
        <div class="bind-list" id="bind-list"></div>
        <div class="bind-msg" id="bind-msg"></div>
        <button id="btn-reset-binds" class="btn small">Reset to defaults</button>
      </div>`);
    const s = this.game.settings, $ = (id) => root.querySelector('#' + id);
    const pad = $('set-padSensitivity');
    pad.addEventListener('input', () => { s.set('padSensitivity', parseFloat(pad.value)); });
    $('set-padInvertY').addEventListener('change', (e) => { this.ui.sfx(); s.set('padInvertY', e.target.checked); });
    $('set-touchControls').addEventListener('change', (e) => { this.ui.sfx(); s.set('touchControls', e.target.value); });
    $('btn-reset-binds').addEventListener('click', (e) => { e.stopPropagation(); this.ui.sfx(); this.cancelCapture(); resetBindings(); this.msg('Controls reset to defaults.'); });
    $('bind-list').addEventListener('click', (e) => {
      const b = e.target.closest('.bind-key'); if (!b) return;
      e.stopPropagation(); this.ui.sfx();
      this.startCapture(b.dataset.action, +b.dataset.slot);
    });
    this.refresh();
  }

  refresh() {
    const s = this.game.settings, $ = (id) => this.ui.root.querySelector('#' + id);
    if (!$('set-padSensitivity')) return;
    $('set-padSensitivity').value = s.padSensitivity; $('out-padSensitivity').textContent = (+s.padSensitivity).toFixed(2);
    $('set-padInvertY').checked = !!s.padInvertY;
    $('set-touchControls').value = s.touchControls || 'auto';
  }

  renderList() {
    const el = this.ui.root?.querySelector('#bind-list'); if (!el) return;
    const acts = listActions().filter((a) => !a.hidden);
    const users = {};   // code -> [labels] (to flag conflicts that were not swapped, e.g. across groups)
    for (const a of acts) for (const k of getKeys(a.id)) (users[k] ||= []).push(a.label);
    el.innerHTML = acts.map((a) => {
      const keys = getKeys(a.id);
      const slot = (i) => {
        const k = keys[i], c = k && users[k].length > 1;
        const listening = this.capture && this.capture.id === a.id && this.capture.slot === i;
        return `<button class="bind-key${c ? ' conflict' : ''}${listening ? ' listening' : ''}${k ? '' : ' empty'}" data-action="${esc(a.id)}" data-slot="${i}"${c ? ` title="Also used by: ${esc(users[k].filter((l) => l !== a.label).join(', '))}"` : ''}>${listening ? 'press a key' : k ? esc(codeLabel(k)) : '-'}</button>`;
      };
      const pad = a.pad.length ? a.pad.map((b) => PAD_NAMES[b] || b).join(' / ') : (a.id.startsWith('move') ? 'L stick' : '');
      return `<div class="bind-row" data-action="${esc(a.id)}"><span class="bind-label">${esc(a.label)}</span>${slot(0)}${slot(1)}<span class="bind-pad" title="Gamepad">${esc(pad)}</span></div>`;
    }).join('');
  }

  renderHowto() {
    const dl = this.ui.root?.querySelector('#screen-howto .keys'); if (!dl) return;
    const k = (id) => getKeys(id).map(codeLabel).join(' / ') || '-';
    const first = (id) => codeLabel(getKeys(id)[0]) || '-';
    const rows = [[`${first('moveForward')} ${first('moveLeft')} ${first('moveBack')} ${first('moveRight')}`, 'Move'], ['Mouse', 'Look']];
    for (const a of listActions()) if (!a.hidden && !a.id.startsWith('move')) rows.push([k(a.id), a.label]);
    rows.push(['Pad', 'Left stick move, right stick look']);
    dl.innerHTML = rows.map(([t, d]) => `<dt>${esc(t)}</dt><dd>${esc(d)}</dd>`).join('');
  }

  msg(text) {
    const m = this.ui.root.querySelector('#bind-msg'); if (!m) return;
    m.textContent = text; m.classList.add('on');
    clearTimeout(this.msgTimer); this.msgTimer = setTimeout(() => m.classList.remove('on'), 3500);
  }

  startCapture(id, slot) { this.capture = { id, slot }; this.renderList(); }
  cancelCapture() { if (!this.capture) return; this.capture = null; this.renderList(); }

  onCaptureKey(e) {
    if (!this.capture) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (e.repeat) return;
    const { id, slot } = this.capture;
    this.capture = null;
    if (e.code === 'Escape') { this.renderList(); return; }
    if (e.code === 'Backspace' || e.code === 'Delete') { clearKey(id, slot); return; }
    const swapped = bindKey(id, slot, e.code);
    if (swapped.length) {
      const names = swapped.map((s) => listActions().find((a) => a.id === s)?.label || s).join(', ');
      this.msg(`${codeLabel(e.code)} was used by ${names}: keys swapped.`);
      for (const s of swapped) this.ui.root.querySelector(`.bind-row[data-action="${s}"]`)?.classList.add('swapped');
    }
  }

  // ---------- pause action (Esc / P / Start / touch pause) ----------
  onAction({ id, code, source }) {
    if (id !== 'pause') return;
    const g = this.game;
    if (g.state === 'playing') { g.pause(); return; }
    // Resume from the pause screen; not with Esc (the browser refuses pointer lock right after Esc released it),
    // and not in the same moment a pause/note-close just happened.
    if (g.state !== 'paused' || code === 'Escape' || performance.now() - this.stateChangedAt < 200) return;
    if (this.ui.current === 'pause') g.resume();
    else if (this.ui.current === 'click') this.ui.screens.click.click();
  }

  // ---------- gamepad menu navigation ----------
  focusables(scr) {
    return [...scr.querySelectorAll('button, input, select')].filter((el) => el.offsetParent !== null && !el.disabled);
  }

  onPad({ index }) {
    const g = this.game, ui = this.ui;
    if (this.capture) { if (index === 1) this.cancelCapture(); return; }
    if (g.state === 'playing' || g.state === 'note') return;
    const id = ui.current, scr = id && ui.screens[id];
    if (!scr) return;
    if (id === 'click') { if (index === 0 || index === 9) scr.click(); return; }
    const list = this.focusables(scr);
    if (!list.length) return;
    const cur = list.indexOf(document.activeElement);
    const focus = (i) => {
      const el = list[(i + list.length) % list.length];
      for (const o of ui.root.querySelectorAll('.pad-focus')) o.classList.remove('pad-focus');
      el.classList.add('pad-focus'); el.focus({ preventScroll: false }); el.scrollIntoView?.({ block: 'nearest' });
    };
    const act = cur >= 0 ? list[cur] : null;
    const nudge = (d) => {
      if (act?.type === 'range') { d > 0 ? act.stepUp() : act.stepDown(); act.dispatchEvent(new Event('input', { bubbles: true })); return true; }
      if (act?.tagName === 'SELECT') { act.selectedIndex = (act.selectedIndex + d + act.options.length) % act.options.length; act.dispatchEvent(new Event('change', { bubbles: true })); return true; }
      return false;
    };
    switch (index) {
      case 12: focus(cur < 0 ? list.length - 1 : cur - 1); break;
      case 13: focus(cur < 0 ? 0 : cur + 1); break;
      case 14: if (!nudge(-1)) focus(cur < 0 ? 0 : cur - 1); break;
      case 15: if (!nudge(1)) focus(cur < 0 ? 0 : cur + 1); break;
      case 0:
        if (act) { if (act.tagName === 'SELECT') nudge(1); else if (act.type !== 'range') act.click(); }
        else (scr.querySelector('.btn.primary') || list[0]).click();
        break;
      case 1:
        if (id === 'settings' || id === 'howto') { ui.sfx(); ui.back(); }
        else if (id === 'pause') g.resume();
        break;
      case 9:
        if (id === 'menu') (g.flow?.newRun ? g.flow.newRun.open() : g.start());
        else if (id === 'death' || id === 'win') (scr.querySelector('.btn.primary') || list[0]).click();
        else if (id === 'settings' || id === 'howto') ui.back();
        break;
    }
  }
}
