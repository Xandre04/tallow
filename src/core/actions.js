// Action map: named actions -> keyboard codes (rebindable, saved in settings.bindings), gamepad buttons and touch buttons.
// Any module can add actions at import time or later:
//   import { registerAction } from '../core/actions.js';
//   registerAction('throw', 'Throw', ['KeyG'], { pad: [7], touch: true });
// and read them each frame through game.input: actionPressed('throw') (edge), actionDown('throw') (held),
// or listen to game.events.on('action', ({ id, source }) => ...) (fires on every press from any device).
const actions = new Map();        // id -> { id, label, defaultKeys, pad, touch, touchLabel, touchLatch, group, order }
let overrides = {};               // id -> [codes] (only actions the player rebound)
let settingsRef = null;
const listeners = new Set();
let order = 0;

function changed() { for (const fn of listeners) { try { fn(); } catch (e) { console.error(e); } } }

/**
 * Register (or update) an action.
 * @param {string} id          unique id, e.g. 'throw'
 * @param {string} label       shown in the Controls panel
 * @param {string[]} defaultKeys KeyboardEvent.code values, e.g. ['KeyG'] (up to 2 are shown/rebindable)
 * @param {object} [opts]
 *   pad: number[]       standard-mapping gamepad button indices (0 A, 1 B, 2 X, 3 Y, 4 LB, 5 RB, 6 LT, 7 RT, 8 Back, 9 Start,
 *                       10 L3, 11 R3, 12-15 D-pad up/down/left/right). Free by default: 4, 7, 8, 12-15.
 *   touch: boolean      add an on-screen button for it in touch mode
 *   touchLabel: string  short text for that button (defaults to label)
 *   touchLatch: boolean touch button toggles held/released instead of press-and-hold
 *   group: string       conflicts are only checked between actions of the same group (default 'game')
 *   hidden: boolean     do not list in the Controls panel
 */
export function registerAction(id, label, defaultKeys = [], opts = {}) {
  const prev = actions.get(id);
  actions.set(id, {
    id, label: label || id, defaultKeys: [...defaultKeys],
    pad: opts.pad ? [...opts.pad] : [], touch: !!opts.touch, touchLabel: opts.touchLabel || null,
    touchLatch: !!opts.touchLatch, group: opts.group || 'game', hidden: !!opts.hidden,
    order: prev ? prev.order : order++,
  });
  changed();
  return actions.get(id);
}

export function getAction(id) { return actions.get(id); }
export function listActions() { return [...actions.values()].sort((a, b) => a.order - b.order); }
export function onActionsChanged(fn) { listeners.add(fn); return () => listeners.delete(fn); }

/** Keyboard codes currently bound to an action. */
export function getKeys(id) {
  const a = actions.get(id);
  if (!a) return [];
  return overrides[id] ? overrides[id] : a.defaultKeys;
}
/** True if `code` (keyboard code, 'Pad<i>' or 'Touch:<id>') triggers action `id`. */
export function codeMatches(code, id) {
  const a = actions.get(id);
  if (!a || !code) return false;
  if (code === 'Touch:' + id) return true;
  if (code.startsWith('Pad')) return a.pad.includes(+code.slice(3));
  return getKeys(id).includes(code);
}
/** All action ids triggered by a code. */
export function actionsForCode(code) {
  const out = [];
  for (const a of actions.values()) if (codeMatches(code, a.id)) out.push(a.id);
  return out;
}
export function isBound(code) { for (const a of actions.values()) if (getKeys(a.id).includes(code)) return true; return false; }

function save() {
  if (settingsRef) settingsRef.set('bindings', Object.keys(overrides).length ? { ...overrides } : null);
  changed();
}

/** Replace all keys of an action (saved). */
export function setKeys(id, keys) { overrides[id] = [...new Set(keys.filter(Boolean))]; save(); }

/**
 * Bind `code` to slot `slot` (0 primary, 1 secondary) of action `id`. If another action in the same group uses `code`,
 * the two keys are swapped (the other action gets this slot's old key, or loses the key if the slot was empty).
 * Returns the ids of actions that were changed by the swap.
 */
export function bindKey(id, slot, code) {
  const a = actions.get(id); if (!a) return [];
  const keys = [...getKeys(id)];
  const old = keys[slot] || null;
  const swapped = [];
  for (const o of actions.values()) {
    if (o.id === id || o.group !== a.group) continue;
    const ok = getKeys(o.id);
    if (!ok.includes(code)) continue;
    const nk = ok.map((k) => (k === code ? old : k)).filter(Boolean);
    overrides[o.id] = [...new Set(nk)];
    swapped.push(o.id);
  }
  if (code === null) keys.splice(slot, 1);
  else { const dup = keys.indexOf(code); if (dup >= 0 && dup !== slot) keys.splice(dup, 1, old); keys[slot] = code; }
  overrides[id] = [...new Set(keys.filter(Boolean))];
  save();
  return swapped;
}
export function clearKey(id, slot) { const keys = [...getKeys(id)]; keys.splice(slot, 1); overrides[id] = keys; save(); }
export function resetBindings() { overrides = {}; save(); }

/** Called once by Input: loads saved overrides and saves into settings.bindings from then on. */
export function attachSettings(settings) {
  settingsRef = settings;
  const b = settings.bindings;
  overrides = b && typeof b === 'object' ? JSON.parse(JSON.stringify(b)) : {};
}
export function getOverrides() { return JSON.parse(JSON.stringify(overrides)); }

const NAMED = {
  Space: 'Space', Escape: 'Esc', Enter: 'Enter', Tab: 'Tab', Backspace: 'Bksp', CapsLock: 'Caps',
  ShiftLeft: 'Shift', ShiftRight: 'R Shift', ControlLeft: 'Ctrl', ControlRight: 'R Ctrl', AltLeft: 'Alt', AltRight: 'R Alt',
  MetaLeft: 'Meta', MetaRight: 'R Meta', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
  Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'",
  Comma: ',', Period: '.', Slash: '/', Mouse0: 'LMB', Mouse1: 'MMB', Mouse2: 'RMB',
};
export const PAD_NAMES = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'Back', 'Start', 'L3', 'R3', 'D↑', 'D↓', 'D←', 'D→', 'Home'];
/** Short human label for a code: 'KeyW' -> 'W', 'ShiftLeft' -> 'Shift', 'Pad0' -> 'A'. */
export function codeLabel(code) {
  if (!code) return '';
  if (NAMED[code]) return NAMED[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return 'Num ' + code.slice(6);
  if (code.startsWith('Pad')) return PAD_NAMES[+code.slice(3)] || code;
  return code;
}
/** Label of an action's primary key, e.g. keyLabel('interact') -> 'E'. */
export function keyLabel(id) { return codeLabel(getKeys(id)[0]); }

let touchLabels = false;
/** On-screen hints name the touch button instead of the key while the touch controls are on (set by TouchControls). */
export function setTouchLabels(on) { touchLabels = !!on; }
export function actionLabel(id) { const a = actions.get(id); return (touchLabels && a && (a.touchLabel || a.label)) || keyLabel(id) || '?'; }

// Built-in actions (order = order in the Controls panel).
registerAction('moveForward', 'Move forward', ['KeyW', 'ArrowUp']);
registerAction('moveBack', 'Move back', ['KeyS', 'ArrowDown']);
registerAction('moveLeft', 'Move left', ['KeyA', 'ArrowLeft']);
registerAction('moveRight', 'Move right', ['KeyD', 'ArrowRight']);
registerAction('sprint', 'Sprint', ['ShiftLeft', 'ShiftRight'], { pad: [6, 10], touch: true, touchLabel: 'Run', touchLatch: true });
registerAction('crouch', 'Crouch', ['KeyC', 'ControlLeft'], { pad: [1, 11], touch: true });
registerAction('flashlight', 'Flashlight', ['KeyF'], { pad: [3, 5], touch: true, touchLabel: 'Light' });
registerAction('interact', 'Interact / hide', ['KeyE'], { pad: [0, 2], touch: true, touchLabel: 'Use' });
registerAction('pause', 'Pause', ['Escape', 'KeyP'], { pad: [9] });
