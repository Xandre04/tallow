// Holding your breath while hidden (locker or under a table). Hold SPACE (or SHIFT, the sprint key, which does
// nothing while hidden): stamina drains fast; while held the Tallow Man cannot hear you breathe and is far less likely
// to check your hiding spot (see ../enemy/hiddenSense.js). Run out of stamina and you gasp: a loud 'noise' right at the
// spot that can give you away. Sets `player.breathHeld`; emits 'breathHold' {held} and 'gasp' {x, z}.
export const HOLD_KEYS = ['Space', 'ShiftLeft', 'ShiftRight'];
import { registerAction } from '../core/actions.js';
registerAction('holdBreath', 'Hold breath (hidden)', ['Space'], { pad: [7], touch: true, touchLabel: 'Breath' });
export const HOLD_SECONDS = 5;          // a full lung lasts this long
const PLAYER_REGEN = 1 / 7;             // player.js regenerates at rest; cancelled while holding
export const GASP_RADIUS = 12;

export class BreathHold {
  constructor(game) {
    this.game = game;
    this.held = false;
    this.heldFor = 0;
  }

  update(dt) {
    const g = this.game, p = g.player, input = g.input;
    const spot = p.isHidden ? p.hiddenIn : null;
    const can = !!spot && spot.kind !== 'vent';
    const want = can && (input.actionDown?.('holdBreath') || HOLD_KEYS.some(k => input.isDown(k)));
    let held = want && !p.exhausted && p.stamina > 0;
    if (held) {
      this.heldFor += dt;
      p.stamina -= (1 / HOLD_SECONDS + PLAYER_REGEN) * dt;
      if (p.stamina <= 0) { p.stamina = 0; p.exhausted = true; held = false; this.gasp(); }
    } else this.heldFor = 0;
    this.set(held);
  }

  set(held) {
    if (held === this.held) return;
    this.held = held;
    this.game.player.breathHeld = held;
    this.game.events.emit('breathHold', { held });
  }

  gasp() {
    const g = this.game, p = g.player;
    this.set(false);
    p.shake = Math.max(p.shake || 0, 0.8);
    g.events.emit('gasp', { x: p.position.x, z: p.position.z });
    g.events.emit('noise', { x: p.position.x, z: p.position.z, radius: GASP_RADIUS, source: 'gasp' });
  }
}
