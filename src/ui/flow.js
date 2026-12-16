// Run flow UI: New run panel (difficulty before Play), detailed death screen, pause menu restart / wax press.
import { NewRun } from './newRun.js';
import { DeathReport } from './deathReport.js';
import { PauseExtras } from './pauseExtras.js';

const css = document.createElement('link');
css.rel = 'stylesheet'; css.href = new URL('./flow.css', import.meta.url).href;
document.head.appendChild(css);

export function installFlow(game) {
  const flow = { newRun: new NewRun(game), death: new DeathReport(game), pause: new PauseExtras(game) };
  flow.newRun.init(); flow.death.init(); flow.pause.init();
  game.flow = flow;
  return flow;
}
