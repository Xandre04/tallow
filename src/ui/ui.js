// TALLOW — DOM UI: menus, HUD, notes, death/win screens. See DESIGN.md "UI".
const FUSE_SVG = '<svg viewBox="0 0 10 20" aria-hidden="true"><rect x="2" y="0.5" width="6" height="3" rx="0.6"/><rect x="1" y="3.5" width="8" height="13" rx="1.2"/><rect x="2" y="16.5" width="6" height="3" rx="0.6"/></svg>';
const TORCH_SVG = '<svg viewBox="0 0 24 12" aria-hidden="true"><rect x="0.5" y="3.5" width="12" height="5" rx="1"/><path d="M12.5 2.5 L17 1 L17 11 L12.5 9.5 Z"/><path class="beam" d="M18 2 L24 0 M18 6 L24 6 M18 10 L24 12"/></svg>';

function fmtTime(s) {
  s = Math.max(0, Math.floor(s || 0));
  const m = Math.floor(s / 60), r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

export class UI {
  constructor(game) {
    this.game = game;
    this.root = null;
    this.screens = {};
    this.current = null;      // id of visible screen (or null)
    this.settingsReturn = 'menu';
    this.prompt = null;
    this.subTimer = 0;
    this.noteOpen = false;
    this.deathTimer = null;
    this.winTimer = null;
    this.fpsAcc = 0;
    this.last = {};           // cached HUD values to avoid DOM churn
  }

  async init() {
    const g = this.game;
    const root = this.root = document.getElementById('ui') || Object.assign(document.body.appendChild(document.createElement('div')), { id: 'ui' });
    root.classList.add('tallow-ui');
    root.innerHTML = this.template();
    const $ = (id) => root.querySelector('#' + id);
    this.$ = $;
    for (const id of ['menu', 'pause', 'settings', 'howto', 'death', 'win', 'click']) this.screens[id] = $('screen-' + id);
    this.hud = $('hud');
    this.el = {
      fuses: $('hud-fuses'), fuseIcons: [...root.querySelectorAll('#hud-fuses .fuse')],
      stamina: $('hud-stamina'), staminaFill: $('hud-stamina-fill'),
      battery: $('hud-battery'), batteryFill: $('hud-battery-fill'), torch: $('hud-torch'),
      prompt: $('hud-prompt'), sub: $('hud-subtitle'), fps: $('hud-fps'),
      note: $('note'), noteTitle: $('note-title'), noteBody: $('note-body'), fade: $('fade'),
    };
    // Shared buttons (ids must be unique) are moved into the slot of whichever screen shows them.
    this.shared = {};
    for (const id of ['btn-settings', 'btn-back', 'btn-retry', 'btn-menu']) this.shared[id] = $(id);

    const click = (id, fn) => $(id).addEventListener('click', (e) => { e.stopPropagation(); this.sfx(); fn(); });
    click('btn-play', () => g.start());
    click('btn-settings', () => { this.settingsReturn = this.current === 'pause' ? 'pause' : 'menu'; this.show('settings'); });
    click('btn-howto', () => this.show('howto'));
    click('btn-back', () => this.back());
    click('btn-resume', () => g.resume());
    click('btn-quit', () => g.quitToMenu());
    click('btn-retry', () => g.restart());
    click('btn-menu', () => g.quitToMenu());
    this.screens.click.addEventListener('click', () => { this.sfx(); g.autoStarted = false; g.resume(); });
    this.el.note.addEventListener('click', (e) => { e.stopPropagation(); this.closeNote(); });

    this.bindSettings();

    const ev = g.events;
    ev.on('stateChanged', () => { this.sync(); queueMicrotask(() => this.sync()); });
    ev.on('message', ({ text, duration } = {}) => this.subtitle(text, duration));
    ev.on('playerDied', () => this.onDied());
    ev.on('playerWon', () => this.onWon());
    ev.on('settingsChanged', ({ key }) => { this.refreshSettings(); if (key === 'showFps') this.el.fps.classList.toggle('on', !!g.settings.showFps); });
    ev.on('keydown', ({ code }) => this.onKey(code));
    // Esc while reading a note releases the pointer lock: end up in the pause menu, never stuck in 'note'.
    ev.on('pointerlockLost', () => { if (g.state === 'note') { this.closeNote(true); } });
    document.addEventListener('mousedown', () => { if (g.state === 'note' && this.noteOpen && g.input?.locked) this.closeNote(); });

    this.el.fps.classList.toggle('on', !!g.settings.showFps);
    this.sync();
  }

  sfx() { try { this.game.audio?.playSfx?.('uiClick'); } catch { /* audio optional */ } }

  template() {
    const fuses = Array.from({ length: 5 }, () => `<span class="fuse">${FUSE_SVG}</span>`).join('');
    return `
<div id="hud" class="hud">
  <div id="hud-crosshair"></div>
  <div id="hud-fuses" class="hud-fuses"><span class="lbl">FUSES</span>${fuses}</div>
  <div class="hud-bars">
    <div id="hud-stamina" class="bar stamina"><div id="hud-stamina-fill" class="fill"></div></div>
    <div id="hud-battery" class="battery"><span id="hud-torch" class="torch">${TORCH_SVG}</span><div class="bar"><div id="hud-battery-fill" class="fill"></div></div></div>
  </div>
  <div id="hud-prompt" class="prompt"></div>
  <div id="hud-subtitle" class="subtitle"></div>
  <div id="hud-fps" class="fps"></div>
</div>

<div id="note" class="note-wrap"><div class="note"><h2 id="note-title"></h2><div id="note-body"></div><div class="note-hint">[E] / [Esc] / click to close</div></div></div>
<div id="fade" class="fade"></div>

<section id="screen-menu" class="screen menu">
  <div class="menu-inner">
    <h1 class="title" data-text="TALLOW">TALLOW</h1>
    <div class="subtitle-line">Ashgrove Chandlery, sub-level 2</div>
    <p class="hook">The night shift never clocked out. Something down here is still making candles.</p>
    <nav class="buttons">
      <button id="btn-play" class="btn primary">Play</button>
      <span class="slot" data-slot="btn-settings"></span>
      <button id="btn-howto" class="btn">How to play</button>
    </nav>
    <div class="hint">best with headphones</div>
  </div>
</section>

<section id="screen-pause" class="screen panel-screen">
  <div class="panel">
    <h2>Paused</h2>
    <nav class="buttons">
      <button id="btn-resume" class="btn primary">Resume</button>
      <span class="slot" data-slot="btn-settings"></span>
      <button id="btn-quit" class="btn">Quit to menu</button>
    </nav>
  </div>
</section>

<section id="screen-settings" class="screen panel-screen">
  <div class="panel wide">
    <h2>Settings</h2>
    <div class="settings">
      <label class="row"><span>Mouse sensitivity</span><input id="set-sensitivity" type="range" min="0.2" max="3" step="0.05"><output id="out-sensitivity"></output></label>
      <label class="row"><span>Volume</span><input id="set-volume" type="range" min="0" max="1" step="0.01"><output id="out-volume"></output></label>
      <label class="row"><span>Camera shake</span><input id="set-cameraShake" type="range" min="0" max="1" step="0.05"><output id="out-cameraShake"></output></label>
      <label class="row"><span>Music volume</span><input id="set-musicVolume" type="range" min="0" max="1" step="0.01"><output id="out-musicVolume"></output></label>
      <label class="row"><span>Graphics quality</span><select id="set-quality"><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select><output></output></label>
      <label class="row check"><span>Invert Y</span><input id="set-invertY" type="checkbox"><output></output></label>
      <label class="row check"><span>Show FPS</span><input id="set-showFps" type="checkbox"><output></output></label>
    </div>
    <nav class="buttons"><span class="slot" data-slot="btn-back"></span></nav>
  </div>
</section>

<section id="screen-howto" class="screen panel-screen">
  <div class="panel wide">
    <h2>How to play</h2>
    <div class="howto">
      <div class="col">
        <h3>Controls</h3>
        <dl class="keys">
          <dt>W A S D</dt><dd>Move</dd>
          <dt>Mouse</dt><dd>Look</dd>
          <dt>Shift</dt><dd>Sprint</dd>
          <dt>C / Ctrl</dt><dd>Crouch</dd>
          <dt>F</dt><dd>Flashlight</dd>
          <dt>E</dt><dd>Interact / hide</dd>
          <dt>G / Right mouse</dt><dd>Throw a bottle</dd>
          <dt>V</dt><dd>Light a candle</dd>
          <dt>Q / hold R</dt><dd>Lantern / wind it</dd>
          <dt>Space</dt><dd>Hold breath (hidden)</dd>
          <dt>Esc</dt><dd>Pause</dd>
        </dl>
      </div>
      <div class="col">
        <h3>Goal</h3>
        <p>The gate has shut behind you. Find the <b>5 fuses</b> hidden around the floor and reach the <b>freight lift</b>.</p>
        <h3>Survive</h3>
        <ul>
          <li>It is blind.</li>
          <li>It hears you: walk soft, crouch near it.</li>
          <li>It is drawn to light. Keep your flashlight down.</li>
          <li>Lockers hide you. Get in before it sees you.</li>
          <li>Tables (light off) and wall vents hide you too.</li>
        </ul>
      </div>
    </div>
    <nav class="buttons"><span class="slot" data-slot="btn-back"></span></nav>
  </div>
</section>

<section id="screen-death" class="screen end death">
  <div class="end-inner">
    <h1 class="end-title">YOU WERE RENDERED</h1>
    <div class="stats"><div><span>Time survived</span><b id="death-time">0:00</b></div><div><span>Fuses found</span><b id="death-fuses">0 / 5</b></div></div>
    <nav class="buttons row"><span class="slot" data-slot="btn-retry"></span><span class="slot" data-slot="btn-menu"></span></nav>
  </div>
</section>

<section id="screen-win" class="screen end win">
  <div class="end-inner">
    <h1 class="end-title">YOU ESCAPED</h1>
    <p class="end-sub">The lift groans upward. Behind you, a thousand little flames lean toward the shaft.</p>
    <div class="stats"><div><span>Time</span><b id="win-time">0:00</b></div><div><span>Fuses</span><b id="win-fuses">5 / 5</b></div><div><span>Notes found</span><b id="win-notes">0 / 5</b></div></div>
    <nav class="buttons row"><span class="slot" data-slot="btn-retry-win"></span><span class="slot" data-slot="btn-menu"></span></nav>
  </div>
</section>

<section id="screen-click" class="screen click">
  <div class="click-inner"><div class="click-title">Click to continue</div><div class="click-sub">Ashgrove Chandlery, sub-level 2</div></div>
</section>

<div class="hidden-store">
  <button id="btn-settings" class="btn">Settings</button>
  <button id="btn-back" class="btn">Back</button>
  <button id="btn-retry" class="btn primary">Retry</button>
  <button id="btn-menu" class="btn">Main menu</button>
</div>`;
  }

  // ---------- screens ----------
  wantedScreen() {
    const g = this.game;
    switch (g.state) {
      case 'menu': return ['settings', 'howto', 'achievements', 'collection', 'calibrate', 'newrun'].includes(this.current) ? this.current : 'menu';
      case 'paused':
        if (g.autoStarted) return 'click';
        return this.current === 'settings' || this.current === 'collection' || this.current === 'calibrate' ? this.current : 'pause';
      case 'dead': return this.current === 'death' ? 'death' : null;   // shown after a delay
      case 'won': return this.current === 'win' ? 'win' : null;
      default: return null;
    }
  }

  sync() {
    const g = this.game;
    const want = this.wantedScreen();
    if (want !== this.current) this.show(want);
    const st = g.state;
    this.hud.classList.toggle('on', st === 'playing' || st === 'note');
    if (st !== 'note' && this.noteOpen) this.hideNote();
    if (st === 'menu' || st === 'playing' || st === 'paused') this.el.fade.classList.remove('on', 'black');
  }

  show(id) {
    for (const [k, el] of Object.entries(this.screens)) el.classList.toggle('on', k === id);
    this.current = id;
    if (!id) return;
    const scr = this.screens[id];
    for (const slot of scr.querySelectorAll('.slot')) {
      const name = slot.dataset.slot === 'btn-retry-win' ? 'btn-retry' : slot.dataset.slot;
      const btn = this.shared[name];
      if (btn && btn.parentNode !== slot) slot.appendChild(btn);
    }
    if (id === 'death' || id === 'win') this.shared['btn-retry'].textContent = id === 'win' ? 'Play again' : 'Retry';
    if (id === 'settings') this.refreshSettings();
  }

  back() {
    if (this.current === 'settings' && this.settingsReturn === 'pause' && this.game.state === 'paused') this.show('pause');
    else this.show(this.game.state === 'paused' ? 'pause' : 'menu');
  }

  onKey(code) {
    const g = this.game;
    if (g.state === 'note') {
      if (g.input?.matches(code, 'interact') || code === 'Enter' || code === 'Space') this.closeNote();
      else if (code === 'Escape' || g.input?.matches(code, 'pause')) this.closeNote(true);
      return;
    }
    if (code === 'Escape' && ['settings', 'howto', 'achievements', 'collection'].includes(this.current)) this.back();
  }

  // ---------- settings ----------
  bindSettings() {
    const s = this.game.settings, $ = this.$;
    const range = (key, fmt) => {
      const inp = $('set-' + key), out = $('out-' + key);
      inp.addEventListener('input', () => { const v = parseFloat(inp.value); out.textContent = fmt(v); s.set(key, v); });
    };
    range('sensitivity', (v) => v.toFixed(2));
    range('volume', (v) => Math.round(v * 100) + '%');
    range('cameraShake', (v) => Math.round(v * 100) + '%');
    range('musicVolume', (v) => Math.round(v * 100) + '%');
    $('set-quality').addEventListener('change', (e) => { this.sfx(); s.set('quality', e.target.value); });
    for (const key of ['invertY', 'showFps']) $('set-' + key).addEventListener('change', (e) => { this.sfx(); s.set(key, e.target.checked); });
    this.refreshSettings();
  }

  refreshSettings() {
    const s = this.game.settings, $ = this.$;
    if (!$) return;
    $('set-sensitivity').value = s.sensitivity; $('out-sensitivity').textContent = (+s.sensitivity).toFixed(2);
    $('set-volume').value = s.volume; $('out-volume').textContent = Math.round(s.volume * 100) + '%';
    $('set-cameraShake').value = s.cameraShake; $('out-cameraShake').textContent = Math.round(s.cameraShake * 100) + '%';
    $('set-musicVolume').value = s.musicVolume; $('out-musicVolume').textContent = Math.round(s.musicVolume * 100) + '%';
    $('set-quality').value = s.quality;
    $('set-invertY').checked = !!s.invertY;
    $('set-showFps').checked = !!s.showFps;
  }

  // ---------- notes ----------
  showNote(title, body) {
    const g = this.game;
    this.el.noteTitle.textContent = title || '';
    const paras = String(body || '').split(/\n+/).map((p) => p.trim()).filter(Boolean);
    this.el.noteBody.replaceChildren(...paras.map((p) => Object.assign(document.createElement('p'), { textContent: p })));
    this.el.note.classList.add('on');
    this.noteOpen = true;
    this.noteOpenedAt = performance.now();
    this.setPrompt(null);
    g.setState('note');
  }

  hideNote() { this.noteOpen = false; this.el.note.classList.remove('on'); }

  closeNote(toPause = false) {
    const g = this.game;
    if (!this.noteOpen && g.state !== 'note') return;
    if (!toPause && performance.now() - (this.noteOpenedAt || 0) < 250) return; // ignore the opening key press bounce
    this.sfx();
    this.hideNote();
    g.input?.endFrame?.(); // drop key presses made while reading (the closing E must not re-interact)
    if (g.state === 'note') g.setState('playing');
    if (toPause || (g.input && !g.input.locked && !g.input.lockFree && !g.debugMode)) g.pause();
  }

  // ---------- HUD ----------
  setPrompt(text, action = 'interact') {
    if (text === this.prompt) return;
    this.prompt = text;
    const el = this.el?.prompt; if (!el) return;
    if (text) {
      const m = /^\s*\[(.+?)\]\s*(.*)$/.exec(text);
      el.replaceChildren();
      const key = document.createElement('span'); key.className = 'key'; key.textContent = m ? m[1] : (this.game.input?.promptLabel?.(action) || 'E');
      el.append(key, document.createTextNode(' ' + (m ? m[2] : text)));
      el.classList.add('on');
    } else el.classList.remove('on');
  }

  subtitle(text, duration = 3) {
    if (!text) return;
    this.el.sub.textContent = text;
    this.el.sub.classList.add('on');
    this.subTimer = Math.max(0.5, duration || 3);
  }

  onDied() {
    clearTimeout(this.deathTimer);
    const g = this.game, p = g.progress;
    this.setPrompt(null);
    this.deathTimer = setTimeout(() => {
      if (g.state !== 'dead') return;
      this.$('death-time').textContent = fmtTime((p.endTime || g.time.elapsed) - (p.startTime || 0));
      this.$('death-fuses').textContent = `${p.fuses} / ${p.totalFuses ?? 5}`;
      this.show('death');
    }, 1600);
  }

  onWon() {
    clearTimeout(this.winTimer);
    const g = this.game, p = g.progress;
    this.setPrompt(null);
    this.el.fade.classList.add('on', 'black');
    this.winTimer = setTimeout(() => {
      if (g.state !== 'won') return;
      this.$('win-time').textContent = fmtTime((p.endTime || g.time.elapsed) - (p.startTime || 0));
      this.$('win-fuses').textContent = `${p.fuses} / ${p.totalFuses ?? 5}`;
      this.$('win-notes').textContent = `${p.notesRead} / ${p.totalNotes ?? 5}`;
      g.events.emit('winScreen', {});
      this.show('win');
    }, 1500);
  }

  update(dt) {
    const g = this.game, el = this.el, last = this.last;
    if (!el) return;
    if (g.state === 'paused' && g.autoStarted && this.current !== 'click') this.sync();

    if (this.subTimer > 0) { this.subTimer -= dt; if (this.subTimer <= 0) el.sub.classList.remove('on'); }

    if (g.settings.showFps) {
      this.fpsAcc += dt;
      if (this.fpsAcc > 0.25) { this.fpsAcc = 0; el.fps.textContent = Math.round(g.fps || 0) + ' FPS'; }
    }

    if (g.state !== 'playing' && g.state !== 'note') return;
    const p = g.player || {}, prog = g.progress;
    if (last.fuses !== prog.fuses) {
      last.fuses = prog.fuses;
      el.fuseIcons.forEach((f, i) => f.classList.toggle('got', i < prog.fuses));
    }
    const st = Math.round((p.stamina ?? 1) * 100);
    if (last.stamina !== st) {
      last.stamina = st;
      el.stamina.classList.toggle('on', st < 100);
      el.staminaFill.style.transform = `scaleX(${st / 100})`;
      el.stamina.classList.toggle('low', st < 25);
    }
    const bat = Math.round((p.battery ?? 1) * 100);
    if (last.battery !== bat) {
      last.battery = bat;
      el.batteryFill.style.transform = `scaleX(${bat / 100})`;
      el.battery.classList.toggle('low', bat < 20);
    }
    const on = !!p.flashlightOn;
    if (last.torch !== on) { last.torch = on; el.torch.classList.toggle('off', !on); }
    
  }
}
