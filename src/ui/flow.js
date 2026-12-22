// Run flow UI: New run panel (difficulty before Play), detailed death screen, pause menu restart / wax press.
import { NewRun } from './newRun.js';
import { DeathReport } from './deathReport.js';
import { PauseExtras } from './pauseExtras.js';
import { addNavButton } from './meta-common.js';
import { readRun } from '../core/diskSave.js';
import { DIFFICULTY } from '../core/difficulty.js';

const css = document.createElement('link');
css.rel = 'stylesheet'; css.href = new URL('./flow.css', import.meta.url).href;
document.head.appendChild(css);

export function installFlow(game) {
  const flow = { newRun: new NewRun(game), death: new DeathReport(game), pause: new PauseExtras(game) };
  flow.newRun.init(); flow.death.init(); flow.pause.init();
  // main menu: pick up the last wax-press save, also after the tab was closed
  const run = readRun();
  if (run) {
    const b = addNavButton(game, 'menu', 'btn-continue', 'Continue', () => game.continueRun(), 'btn-play');
    if (b) b.append(Object.assign(document.createElement('small'), { textContent: `${run.save.fuses} / 5 fuses, ${DIFFICULTY[run.difficulty]?.label || 'Normal'}` }));
  }
  game.flow = flow;
  return flow;
}
