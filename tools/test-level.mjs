// Level features check: map size + layout, valve puzzle (wrong order + solve), keypad cage (real key input),
// wax press save, death, "Return to the wax press" restore.
// Usage: node tools/test-level.mjs http://localhost:8101 [/tmp/level]
import { chromium } from 'playwright';
const base = (process.argv[2] || 'http://localhost:8080').replace(/\/$/, '');
const out = process.argv[3] || '/tmp/level';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const errors = [];
page.on('console', m => { if (m.type() === 'error') errors.push(`[error] ${m.text()}`); });
page.on('pageerror', e => errors.push('[pageerror] ' + e.message));
let fails = 0;
const check = (ok, what, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${extra ? '  ' + extra : ''}`); if (!ok) fails++; };
const ev = (fn, arg) => page.evaluate(fn, arg);
const wait = (ms) => page.waitForTimeout(ms);
try {
  await page.goto(base + '/?debug=1&seed=7');
  await page.waitForFunction(() => window.__game?.debug?.level, null, { timeout: 60000 });
  await ev(() => { const g = window.__game; g.start(); g.debug.enemyOff(); });
  const info = await ev(() => window.__game.debug.level.info());
  console.log(JSON.stringify(info));
  check(info.size.width === 45 && info.size.height === 43, 'map is 45 x 43');
  const same = await ev(() => JSON.stringify(window.__game.debug.level.info().fuses));
  check(same === JSON.stringify(info.fuses), 'layout stable for the run');
  check(await ev(() => { const g = window.__game, gr = g.grid, a = gr.cellToWorld(4, 3), b = gr.cellToWorld(24, 40); return !!gr.findPath(a.x, a.z, b.x, b.z); }), 'path from start to the boiler room');
  check(await ev(() => window.__game.world.fuses.length === 5 && window.__game.world.batteries.length === 5), '5 fuses, 5 batteries');

  // --- the wax press (real E press), standing in front of the tunnel press at (2,35) ---
  await ev(() => { const g = window.__game; g.debug.teleport(3, 35, Math.PI / 2); g.player.position.x = 9.6; g.player.pitch = -0.25; });
  await wait(300);
  const prompt = await ev(() => window.__game.ui.prompt);
  check(/wax/.test(prompt || ''), 'press prompt', prompt);
  await page.keyboard.press('KeyE'); await wait(400);
  check(await ev(() => window.__game.debug.level.info().saveUses) === 2, 'press used (2 left)');

  // --- boiler room view ---
  await ev(() => { const g = window.__game; g.debug.teleport(24, 40, 0.35); g.player.pitch = 0.05; });
  await wait(1500);
  await page.screenshot({ path: out + '-boiler.png' });

  // --- valve puzzle: a wrong valve with the real E key, then solve via the debug hook ---
  const wrong = info.valveOrderIdx[1];
  const vc = info.valves[wrong].cell;
  await ev((c) => { const g = window.__game; g.debug.teleport(c.x, c.z, 0); g.player.position.z = c.z * 3 + 1.2; g.player.pitch = -0.1; }, vc);
  await wait(300);
  await ev(() => { window.__pipes = 0; window.__game.events.on('noise', (e) => { if (e.source === 'pipes') window.__pipes = e.radius; }); });
  check(/valve/.test(await ev(() => window.__game.ui.prompt) || ''), 'valve prompt');
  await page.keyboard.press('KeyE'); await wait(400);
  check(await ev(() => window.__pipes) >= 20, 'wrong valve makes a loud pipe noise');
  await wait(300);
  check(await ev(() => window.__game.debug.level.info().valves.every(v => !v.turned)), 'valves reset after the wrong order');
  check(await ev(() => window.__game.grid.isBlocked(35, 38)), 'shutter still closed');
  check(await ev(() => window.__game.debug.level.solveValves()), 'valves solved in the hinted order');
  check(await ev(() => !window.__game.grid.isBlocked(35, 38)), 'shutter open');
  // take the annex fuse with E (stand on it, look down)
  const sf = info.fuses.find(f => f.shutter);
  await ev((f) => { const g = window.__game; g.debug.teleport(f.x, f.z, 0); g.player.pitch = -1.45; }, sf);
  await wait(300);
  await page.keyboard.press('KeyE'); await wait(300);
  check(await ev(() => window.__game.progress.fuses) === 1, 'annex fuse taken');

  // --- keypad cage with real key input ---
  const cf = info.fuses.find(f => f.cage);
  await ev((f) => { const g = window.__game; const it = g.world.fuses.find(x => Math.floor(x.position.x / 3) === f.x && Math.floor(x.position.z / 3) === f.z); it.interact(); }, cf);
  check(await ev(() => window.__game.progress.fuses) === 1, 'caged fuse cannot be taken through the bars');
  check(await ev(() => window.__game.debug.level.openKeypad()) === 'keypad', 'keypad UI opens (state keypad)');
  await page.keyboard.type(info.code === '0000' ? '1111' : '0000'); await page.keyboard.press('Enter'); await wait(900);
  check(await ev(() => !window.__game.debug.level.info().cageOpen), 'wrong code rejected');
  await page.keyboard.type(info.code);
  await page.screenshot({ path: out + '-keypad.png' });
  await page.keyboard.press('Enter'); await wait(1000);
  check(await ev(() => window.__game.debug.level.info().cageOpen && window.__game.state === 'playing'), 'right code opens the cage, back to playing');
  await ev((f) => { const g = window.__game; g.debug.teleport(f.x, f.z, 0); g.player.pitch = -1.45; }, cf);
  await wait(300);
  await page.keyboard.press('KeyE'); await wait(300);
  check(await ev(() => window.__game.progress.fuses) === 2, 'cage fuse taken');

  // --- die and return to the press ---
  await ev(() => { const g = window.__game; g.debug.enemyOn(); g.lose('tallow'); });
  await wait(2200);
  const btnVisible = await ev(() => { const b = document.getElementById('btn-press'); return !!b && b.offsetParent !== null; });
  check(btnVisible, 'death screen offers "Return to the wax press"');
  await page.screenshot({ path: out + '-death.png' });
  await page.click('#btn-press'); await wait(600);
  const after = await ev((cage) => { const g = window.__game, i = g.debug.info(); return { state: g.state, fuses: g.progress.fuses, lv: g.debug.level.info(), cell: i.player.cell, edist: g.enemy.distanceToPlayer, estate: g.enemy.state, shutter: g.grid.isBlocked(35, 38), cage: g.grid.isBlocked(cage.x, cage.z) }; }, info.cage);
  console.log(JSON.stringify({ ...after, lv: undefined }));
  check(after.state === 'playing', 'playing again after restore');
  check(after.fuses === 0 && !after.lv.valvesSolved && !after.lv.cageOpen && after.shutter && after.cage, 'progress restored to the save (0 fuses, puzzles unsolved)');
  check(after.cell.x === 3 && after.cell.z === 35, 'player back at the press');
  check(after.edist > 25 && after.estate === 'patrol', 'monster reset far away on patrol', after.edist.toFixed(1));
  await wait(1500);
  check(await ev(() => window.__game.state === 'playing'), 'still alive after restore');
} catch (e) {
  console.log('FAIL exception', e.message); fails++;
}
console.log(errors.join('\n') || 'no console errors');
await browser.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
process.exit(fails || errors.length ? 1 : 0);
