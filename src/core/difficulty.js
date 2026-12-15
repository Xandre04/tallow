// Difficulty presets. `game.difficulty` is ONE object of multipliers, mutated in place when the setting changes,
// so modules may keep a reference to it. Normal = 1 everywhere (the game as originally tuned).
//   hearing: monster hearing radii (noise events + continuous footstep hearing)
//   speed:   monster move speed in every state (chase is still capped below the player's sprint, see brain.js)
//   search:  how long it searches after losing the player
//   light:   how fast the flashlight raises its awareness (and how quickly a held beam triggers a chase)
//   battery: flashlight battery drain rate
import { DEFAULT_SETTINGS } from './settings.js';

export const DIFFICULTY = {
  easy:      { label: 'Easy',      hearing: 0.7, speed: 0.88, search: 0.6, light: 0.6, battery: 0.65 },
  normal:    { label: 'Normal',    hearing: 1,   speed: 1,    search: 1,   light: 1,   battery: 1 },
  hard:      { label: 'Hard',      hearing: 1.3, speed: 1.08, search: 1.5, light: 1.4, battery: 1.35 },
  nightmare: { label: 'Nightmare', hearing: 1.6, speed: 1.15, search: 2.0, light: 1.8, battery: 1.7 },
};

// Register the setting so Settings.toJSON() persists it (Settings already restored any saved value).
if (!('difficulty' in DEFAULT_SETTINGS)) DEFAULT_SETTINGS.difficulty = 'normal';

/** Fill `target` (game.difficulty) with the preset `id`. */
export function applyDifficulty(target, id) {
  const key = DIFFICULTY[id] ? id : 'normal';
  Object.assign(target, DIFFICULTY[key], { id: key });
  return target;
}

/** Create game.difficulty, follow the setting, and add a "Difficulty" row to the settings screen. */
export function installDifficulty(game) {
  const s = game.settings;
  let sel = null;
  if (!DIFFICULTY[s.difficulty]) s.difficulty = 'normal';
  game.difficulty = applyDifficulty(game.difficulty || {}, s.difficulty);
  game.events.on('settingsChanged', ({ key }) => {
    if (key !== 'difficulty') return;
    applyDifficulty(game.difficulty, s.difficulty);
    game.events.emit('difficultyChanged', { ...game.difficulty });
    if (sel) sel.value = game.difficulty.id;
  });

  // Settings screen row (same markup as the other rows; injected so ui.js stays untouched).
  const list = document.querySelector('#screen-settings .settings');
  if (list) {
    const row = document.createElement('label');
    row.className = 'row';
    const opts = Object.entries(DIFFICULTY).map(([k, d]) => `<option value="${k}">${d.label}</option>`).join('');
    row.innerHTML = `<span>Difficulty</span><select id="set-difficulty">${opts}</select><output></output>`;
    list.appendChild(row);
    sel = row.querySelector('select');
    sel.value = game.difficulty.id;
    sel.addEventListener('change', () => { game.ui?.sfx?.(); s.set('difficulty', sel.value); });
  }
  return game.difficulty;
}
