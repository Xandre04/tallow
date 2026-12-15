// Keyboard / mouse / pointer-lock input. Player reads `keys` and consumes mouse deltas each frame.
export class Input {
  constructor(game, canvas) {
    this.game = game; this.canvas = canvas;
    this.keys = new Set();          // currently held KeyboardEvent.code values
    this.pressed = new Set();       // codes pressed since last consume (edge triggers)
    this.mouseDX = 0; this.mouseDY = 0;
    this.locked = false;
    this.lockRequestedAt = 0;
    window.addEventListener('keydown', (e) => {
      if (this.game.state === 'playing' || this.game.state === 'note') {
        if (['Space', 'Tab', 'ControlLeft', 'KeyF'].includes(e.code) || e.ctrlKey) e.preventDefault();
      }
      if (!e.repeat) this.pressed.add(e.code);
      this.keys.add(e.code);
      this.game.events.emit('keydown', { code: e.code });
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
    document.addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      // Ignore absurd spikes some browsers produce right after locking
      if (Math.abs(e.movementX) > 300 || Math.abs(e.movementY) > 300) return;
      this.mouseDX += e.movementX; this.mouseDY += e.movementY;
    });
    document.addEventListener('mousedown', (e) => { if (this.locked) this.pressed.add('Mouse' + e.button); });
    document.addEventListener('pointerlockchange', () => {
      const was = this.locked;
      this.locked = document.pointerLockElement === this.canvas;
      if (was && !this.locked) this.game.events.emit('pointerlockLost', {});
      if (this.locked) this.game.events.emit('pointerlockGained', {});
    });
    document.addEventListener('pointerlockerror', () => { this.locked = false; if (!navigator.webdriver) this.game.events.emit('pointerlockLost', {}); });
  }
  lock() {
    if (this.locked) return;
    this.lockRequestedAt = performance.now();
    try {
      const p = this.canvas.requestPointerLock?.();
      if (p && p.catch) p.catch(() => { /* handled by the pointerlockerror listener */ });
    } catch { /* ignore */ }
  }
  unlock() { if (document.pointerLockElement) document.exitPointerLock(); }
  wasPressed(code) { return this.pressed.has(code); }
  isDown(code) { return this.keys.has(code); }
  consumeMouse() { const d = { x: this.mouseDX, y: this.mouseDY }; this.mouseDX = 0; this.mouseDY = 0; return d; }
  endFrame() { this.pressed.clear(); }
}
