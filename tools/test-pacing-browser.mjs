// Pacing director in the real game: modes, hunt goals in the player's region, "heard something" lures,
// relief goals far away, wax press restore, phase 2, hidden player. The distance-over-time check is the node
// simulation in tools/test-pacing.mjs.
// node tools/test-pacing-browser.mjs http://localhost:8201/?debug=1
import { chromium } from 'playwright';
const url = process.argv[2] || 'http://localhost:8080/?debug=1';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const errors = [];
page.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/GPU stall due to ReadPixels/.test(m.text())) errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', e => errors.push('[pageerror] ' + e.message));
const fails = [];
const check = (ok, what) => { console.log((ok ? 'ok   ' : 'FAIL ') + what); if (!ok) fails.push(what); };
const ev = (fn, arg) => page.evaluate(fn, arg);
const gameWait = (s) => ev((s) => new Promise((res) => { const g = window.__game, t0 = g.time.elapsed; const f = () => (g.time.elapsed - t0 >= s ? res() : setTimeout(f, 50)); f(); }), s);
// enemy goal + distances, measured in the page
const goalInfo = () => ev(() => {
  const g = window.__game, b = g.enemy.brain, p = g.player.position, tg = b.state === 'patrol' ? b.goal : b.state === 'investigate' ? b.stim : null;
  return { state: b.state, goal: tg && { x: tg.x, z: tg.z }, goalDist: tg ? Math.hypot(tg.x - p.x, tg.z - p.z) : null, dist: Math.hypot(b.pos.x - p.x, b.pos.z - p.z), dir: g.debug.director() };
});
const freshPatrol = () => ev(() => { const b = window.__game.enemy.brain; b.setState('patrol'); b.goal = null; b.path = null; b.pause = 0; b.awareness = 0; });

try {
  await page.addInitScript(() => localStorage.setItem('tallow.settings.v1', JSON.stringify({ playIntro: false })));
  await page.goto(url);
  await page.waitForFunction(() => window.__game?.debug, null, { timeout: 60000 });
  await ev(() => { const g = window.__game; g.start(); g.debug.god = true; });
  await gameWait(0.3);
  let d = await ev(() => window.__game.debug.director());
  check(d && d.mode === 'grace' && d.difficulty === 'normal', `grace mode during the spawn grace ${JSON.stringify(d)}`);
  check(!!(await ev(() => window.__game.debug.info().enemy.director)), 'enemy debug info carries the director');

  // ---- hunt: goals in the player's region, never right at the player
  await ev(() => { window.__game.enemy.grace = 0; window.__game.debug.director({ hunt: true }); window.__game.enemy.brain.director.lureT = 99; });
  const goals = [];
  for (let i = 0; i < 4; i++) { await freshPatrol(); await gameWait(0.25); goals.push(await goalInfo()); }
  const R = goals[0].dir.radius;
  check(goals.every(x => x.dir.mode === 'hunt'), 'debug.director({hunt}) -> hunt mode');
  check(goals.every(x => x.goal && x.goalDist <= R + 0.01 && x.goalDist >= 6.9), `hunt goals within the region radius ${R} m and >= 7 m from the player: ${goals.map(x => x.goalDist?.toFixed(1)).join(', ')}`);
  const sp = await ev(() => window.__game.enemy.brain.mods.speed);
  check(sp > 1.1 && sp < 1.4, `prowls a bit faster while far (speed x${sp.toFixed(2)})`);

  // ---- lure: a vague sound a few rooms from the player
  await freshPatrol();
  const lure = await ev(() => { const g = window.__game, r = g.debug.director({ lure: true }), p = g.player.position, pt = r.lurePoint; return pt && { d: Math.hypot(pt.x - p.x, pt.z - p.z), los: g.grid.hasLineOfSight(pt.x, pt.z, p.x, p.z), state: g.enemy.brain.state, stimPlayer: g.enemy.brain.stimPlayer }; });
  check(lure && lure.state === 'investigate' && !lure.stimPlayer && lure.d >= 9 && lure.d <= 19.5, `lure -> investigate a point ${lure?.d?.toFixed(1)} m from the player (los ${lure?.los}), not a player detection`);
  await gameWait(1);
  check((await ev(() => window.__game.enemy.brain.state)) === 'investigate', 'it walks to investigate the lure');

  // ---- relief: goals far from the player
  await ev(() => window.__game.debug.director({ relief: true }));
  const rg = [];
  for (let i = 0; i < 3; i++) { await freshPatrol(); await gameWait(0.25); rg.push(await goalInfo()); }
  check(rg.every(x => x.dir.mode === 'relief' && x.goal && x.goalDist > 30), `relief goals far from the player: ${rg.map(x => x.goalDist?.toFixed(1)).join(', ')}`);

  // ---- wax press restore -> short relief; phase 2 -> shorter fuse
  await ev(() => { const g = window.__game; g.debug.director({ drift: true }); g.events.emit('saveRestored', {}); });
  await gameWait(0.2);
  d = await ev(() => window.__game.debug.director());
  check(d.mode === 'relief' && d.reliefLeft > 20 && d.reliefLeft < 60, `saveRestored -> short relief (${d.reliefLeft} s)`);
  const before = d.huntAfter;
  await ev(() => window.__game.debug.enemyPhase(true));
  await gameWait(0.2);
  d = await ev(() => window.__game.debug.director());
  check(d.phase === 2 && d.huntAfter < before, `phase 2 hunts sooner (${before} -> ${d.huntAfter} s)`);
  await ev(() => window.__game.debug.setDifficulty('nightmare'));
  d = await ev(() => window.__game.debug.director());
  check(d.difficulty === 'nightmare' && d.huntAfter < before * 0.6, `nightmare hunts much sooner (${d.huntAfter} s)`);
  await ev(() => window.__game.debug.setDifficulty('normal'));

  // ---- hidden player: no lures, goals keep their distance
  const hid = await ev(() => window.__game.debug.hide('locker', 0));
  await gameWait(0.3);
  if (await ev(() => window.__game.player.isHidden)) {
    await ev(() => window.__game.debug.director({ hunt: true }));
    const hl = await ev(() => window.__game.debug.director({ lure: true }).lurePoint);
    check(hl === null, 'no lure while the player is hidden');
    const hg = [];
    for (let i = 0; i < 3; i++) { await freshPatrol(); await gameWait(0.25); hg.push(await goalInfo()); }
    check(hg.every(x => !x.goal || x.goalDist >= 12.9), `hunt goals stay >= 13 m from a hidden player: ${hg.map(x => x.goalDist?.toFixed(1)).join(', ')}`);
  } else check(false, 'could not hide for the hidden check ' + JSON.stringify(hid));

  // ---- off switch
  d = await ev(() => window.__game.debug.director({ off: true }));
  check(d.enabled === false, 'debug.director({off}) disables it');
  await ev(() => window.__game.debug.director({ on: true }));
} catch (e) {
  fails.push('exception ' + e.message); console.log(e);
}
console.log(errors.length ? errors.join('\n') : 'no console errors');
await browser.close();
console.log(fails.length || errors.length ? `${fails.length} FAILED, ${errors.length} console errors` : 'ALL OK');
process.exit(fails.length || errors.length ? 1 : 0);
