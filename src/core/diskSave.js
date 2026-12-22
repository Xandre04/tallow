// The last wax-press save, kept in localStorage so a run survives closing or refreshing the tab.
// The level is rebuilt from the run's seed (src/world/level.js), so only the seed and the snapshot are stored.
// Flow: menu "Continue" -> game.continueRun() reloads with a session flag -> main.js boots with the saved seed, shows
// "Click to continue", and the first click restores the snapshot. A win deletes it; the next press overwrites it.
const KEY = 'tallow.run.v1', FLAG = 'tallow.continue';
const VERSION = 1; // raise it whenever a change to the level or its random layout would make old saves wrong

export function readRun() {
  try {
    const d = JSON.parse(localStorage.getItem(KEY) || 'null');
    return d && d.v === VERSION && Number.isFinite(d.seed) && d.save ? d : null;
  } catch { return null; }
}
export function clearRun() { try { localStorage.removeItem(KEY); } catch { /* private mode */ } }

/** True once per boot that was started by "Continue" (the flag is dropped by takeContinue). */
export function isContinuing() { try { return !!sessionStorage.getItem(FLAG) && !!readRun(); } catch { return false; } }
export function askContinue() { try { sessionStorage.setItem(FLAG, '1'); } catch { /* ignore */ } }
export function dropContinue() { try { sessionStorage.removeItem(FLAG); } catch { /* ignore */ } }

/** Writes the save on every press, loads it on a "Continue" boot, deletes it on a win. */
export function installDiskSave(game) {
  const { level, events } = game;
  events.on('gameSaved', () => {
    const data = {
      v: VERSION, seed: level.seed, difficulty: game.difficulty?.id || 'normal', save: level.save, saveUses: level.saveUses,
      time: game.time.elapsed - (game.progress.startTime || 0), run: { ...game.achievements?.run },
    };
    try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { /* storage full or blocked: the save still works in this tab */ }
  });
  events.on('playerWon', clearRun);
  game.continueRun = () => { askContinue(); location.reload(); };
  game.continuing = false;

  const d = isContinuing() ? readRun() : null;
  dropContinue();
  if (!d) return;
  const w = game.world, s = d.save;
  if (s.fuseActive?.length !== w.fuses.length || s.batteryActive?.length !== w.batteries.length || s.noteActive?.length !== w.notes.length) { clearRun(); return; }
  level.save = s; level.saveUses = d.saveUses; level.updatePressPrompts();
  game.settings.set('difficulty', d.difficulty);
  game.time.elapsed = d.time; game.progress.startTime = 0;
  if (game.achievements) Object.assign(game.achievements.run, d.run);
  game.continuing = true; // game.resume() restores the snapshot on the first click
}
