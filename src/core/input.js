// Keyboard / mouse / pointer-lock input. Player reads `keys` and consumes mouse deltas each frame.
// Gameplay code should read named actions (see ./actions.js): actionDown/actionPressed/moveVector.
import { attachSettings, actionsForCode, codeMatches, codeLabel, getKeys, getAction, isBound } from './actions.js';
import { Gamepads } from './gamepad.js';
export * from './actions.js';

export class Input {
  constructor(game, canvas) {
    this.game = game; this.canvas = canvas;
    this.keys = new Set();          // currently held KeyboardEvent.code values
    this.pressed = new Set();       // codes pressed since last consume (edge triggers)
    this.mouseDX = 0; this.mouseDY = 0;
    this.locked = false;
    this.lockRequestedAt = 0;
    this.framePressed = new Set();  // edges visible to every module during the current frame (see beginFrame)
    this.touchMove = { x: 0, y: 0 }; // analog move from the touch joystick (x right, y forward)
    this.touchMode = false;          // set by TouchControls: no pointer lock, on-screen controls
    this.lastDevice = 'kbm';         // 'kbm' | 'pad' | 'touch'
    attachSettings(game.settings);
    this.pads = new Gamepads(this);
    window.addEventListener('keydown', (e) => {
      if (this.game.state === 'playing' || this.game.state === 'note') {
        if (['Space', 'Tab', 'ControlLeft', 'KeyF'].includes(e.code) || e.ctrlKey || isBound(e.code)) e.preventDefault();
      }
      this.lastDevice = 'kbm';
      if (!e.repeat) this.pressed.add(e.code);
      this.keys.add(e.code);
      this.game.events.emit('keydown', { code: e.code });
      if (!e.repeat) for (const id of actionsForCode(e.code)) this.game.events.emit('action', { id, code: e.code, source: 'key' });
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
    document.addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      // Ignore absurd spikes some browsers produce right after locking
      if (Math.abs(e.movementX) > 300 || Math.abs(e.movementY) > 300) return;
      this.mouseDX += e.movementX; this.mouseDY += e.movementY;
    });
    document.addEventListener('mousedown', (e) => { if (this.locked) { this.lastDevice = 'kbm'; this.pressed.add('Mouse' + e.button); } });
    document.addEventListener('pointerlockchange', () => {
      const was = this.locked;
      this.locked = document.pointerLockElement === this.canvas;
      if (was && !this.locked) this.game.events.emit('pointerlockLost', {});
      if (this.locked) this.game.events.emit('pointerlockGained', {});
    });
    document.addEventListener('pointerlockerror', () => { this.locked = false; if (!navigator.webdriver) this.game.events.emit('pointerlockLost', {}); });
  }
  // No pointer lock for touch play or while the player is on a gamepad (look comes from the stick).
  get lockFree() { return this.touchMode || this.lastDevice === 'pad'; }
  lock() {
    if (this.locked || this.lockFree) return;
    this.lockRequestedAt = performance.now();
    try {
      const p = this.canvas.requestPointerLock?.();
      if (p && p.catch) p.catch(() => { /* handled by the pointerlockerror listener */ });
    } catch { /* ignore */ }
  }
  unlock() { if (document.pointerLockElement) document.exitPointerLock(); }
  wasPressed(code) { return this.framePressed.has(code) || this.pressed.has(code); }
  isDown(code) { return this.keys.has(code); }
  consumeMouse() { const d = { x: this.mouseDX, y: this.mouseDY }; this.mouseDX = 0; this.mouseDY = 0; return d; }
  // Drops presses that have not been seen yet (e.g. the key that closed a note). Edges of the current frame stay
  // readable by later modules until the next beginFrame().
  endFrame() { this.pressed.clear(); }

  // ---------- actions ----------
  /** Held: any bound key, gamepad button or touch button of the action is down. */
  actionDown(id) {
    if (this.keys.has('Touch:' + id)) return true;
    for (const k of getKeys(id)) if (this.keys.has(k)) return true;
    const a = getAction(id);
    if (a) for (const b of a.pad) if (this.keys.has('Pad' + b)) return true;
    return false;
  }
  /** Pressed this frame (edge) from any device. Same result for every module during one frame. */
  actionPressed(id) {
    for (const c of this.framePressed) if (codeMatches(c, id)) return true;
    for (const c of this.pressed) if (codeMatches(c, id)) return true;
    return false;
  }
  /** Short label of the button that triggers an action on the device in use (HUD prompts): 'E', 'A', 'Use'. */
  promptLabel(id) {
    const a = getAction(id); if (!a) return '';
    if (this.touchMode && this.lastDevice !== 'pad') return a.touchLabel || a.label;
    if (this.lastDevice === 'pad' && a.pad.length) return codeLabel('Pad' + a.pad[0]);
    return codeLabel(getKeys(id)[0]);
  }
  /** Is `code` (from a 'keydown' event) one of the action's inputs? */
  matches(code, id) { return codeMatches(code, id); }
  /** Movement intent {x: right, y: forward}, analog (length up to ~1.41 for keyboard diagonals). */
  moveVector() {
    let x = 0, y = 0;
    if (this.actionDown('moveForward')) y += 1;
    if (this.actionDown('moveBack')) y -= 1;
    if (this.actionDown('moveRight')) x += 1;
    if (this.actionDown('moveLeft')) x -= 1;
    x += this.pads.move.x + this.touchMove.x; y += this.pads.move.y + this.touchMove.y;
    return { x, y };
  }
  /** Virtual buttons (gamepad 'Pad<i>', touch 'Touch:<actionId>'): press/release like a key. */
  virtualDown(code, source = 'touch') {
    if (this.keys.has(code)) return;
    this.keys.add(code); this.pressed.add(code);
    if (source === 'touch' || source === 'pad') this.lastDevice = source;
    this.game.events.emit('keydown', { code });
    for (const id of actionsForCode(code)) this.game.events.emit('action', { id, code, source });
  }
  virtualUp(code) { this.keys.delete(code); }
  /** Called once at the top of every frame (main loop): polls the gamepad and publishes this frame's presses. */
  beginFrame(dt) {
    const wasPlaying = this.game.state === 'playing';
    this.pads.poll(dt);
    // A pad button that just navigated a menu (A = Play, B = Resume) must not also act in the game this frame.
    if (!wasPlaying) for (const c of this.pressed) if (c.startsWith('Pad')) this.pressed.delete(c);
    const s = this.game.settings;
    if (this.game.state === 'playing' && (this.pads.look.x || this.pads.look.y)) {
      // Right stick -> mouse-equivalent pixels, so Player's mouse sensitivity/invert are cancelled out and the
      // gamepad's own sensitivity / invert settings apply instead.
      const sens = Math.max(0.05, +s.sensitivity || 1), ps = +s.padSensitivity || 1;
      const cx = Math.sign(this.pads.look.x) * this.pads.look.x ** 2, cy = Math.sign(this.pads.look.y) * this.pads.look.y ** 2;
      const inv = (s.padInvertY ? -1 : 1) * (s.invertY ? -1 : 1);
      this.mouseDX += cx * 1150 * ps / sens * dt;
      this.mouseDY += cy * 800 * ps / sens * dt * inv;
    }
    this.framePressed = this.pressed;
    this.pressed = new Set();
  }
}
