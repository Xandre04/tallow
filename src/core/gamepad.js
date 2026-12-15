// Gamepad polling (standard mapping via navigator.getGamepads). Feeds Input with virtual codes 'Pad<i>',
// an analog move vector (left stick) and look deltas (right stick). Emits 'padButton' {index} on every press edge.
const DEAD = 0.18, TRIGGER = 0.4;

function dead2(x, y) {
  const m = Math.hypot(x, y);
  if (m < DEAD) return [0, 0];
  const k = Math.min(1, (m - DEAD) / (1 - DEAD)) / m;
  return [x * k, y * k];
}

export class Gamepads {
  constructor(input) {
    this.input = input;
    this.prev = [];               // previous pressed state per button
    this.move = { x: 0, y: 0 };   // x right, y forward
    this.look = { x: 0, y: 0 };
    this.connected = false;
    this.navRepeat = 0; this.navDir = 0;
  }

  poll(dt) {
    const input = this.input, game = input.game;
    let pads = [];
    try { pads = navigator.getGamepads ? [...navigator.getGamepads()] : []; } catch { pads = []; }
    const gp = pads.find((p) => p && p.connected !== false && p.buttons && p.buttons.length);
    this.connected = !!gp;
    this.move.x = this.move.y = this.look.x = this.look.y = 0;
    if (!gp) {
      for (let i = 0; i < this.prev.length; i++) if (this.prev[i]) input.virtualUp('Pad' + i);
      this.prev.length = 0;
      return;
    }
    const ax = gp.axes || [];
    const [mx, my] = dead2(ax[0] || 0, ax[1] || 0);
    const [lx, ly] = dead2(ax[2] || 0, ax[3] || 0);
    this.move.x = mx; this.move.y = -my;
    this.look.x = lx; this.look.y = ly;
    let active = mx || my || lx || ly;
    for (let i = 0; i < gp.buttons.length; i++) {
      const b = gp.buttons[i];
      const down = !!(b && (b.pressed || (b.value || 0) > TRIGGER));
      if (down && !this.prev[i]) { input.virtualDown('Pad' + i, 'pad'); game.events.emit('padButton', { index: i }); }
      else if (!down && this.prev[i]) input.virtualUp('Pad' + i);
      if (down) active = true;
      this.prev[i] = down;
    }
    if (active) input.lastDevice = 'pad';

    // Left stick also navigates menus (as D-pad up/down) with a repeat delay.
    if (game.state !== 'playing') {
      const dir = my > 0.6 ? 13 : my < -0.6 ? 12 : mx > 0.6 ? 15 : mx < -0.6 ? 14 : 0;
      if (dir && (dir !== this.navDir || (this.navRepeat -= dt) <= 0)) {
        this.navRepeat = dir === this.navDir ? 0.18 : 0.45;
        game.events.emit('padButton', { index: dir, stick: true });
      }
      this.navDir = dir;
    }
  }
}
