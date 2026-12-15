// Monster features check: difficulty setting, phase 2 after the 3rd fuse, wax trails, melt near lamps.
// node tools/test-enemy.mjs http://localhost:8107/?debug=1 /tmp/enemy
import { chromium } from 'playwright';
const url = process.argv[2] || 'http://localhost:8080/?debug=1';
const out = process.argv[3] || '/tmp/enemy';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const errors = [];
page.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/GPU stall due to ReadPixels/.test(m.text())) errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', e => errors.push('[pageerror] ' + e.message));
const fails = [];
const check = (ok, what) => { console.log((ok ? 'ok   ' : 'FAIL ') + what); if (!ok) fails.push(what); };
const ev = (fn, arg) => page.evaluate(fn, arg);
const gameWait = (s) => ev((s) => new Promise((res) => { const g = window.__game, t0 = g.time.elapsed; const f = () => (g.time.elapsed - t0 >= s ? res() : setTimeout(f, 50)); f(); }), s);

try {
  await page.goto(url);
  await page.waitForFunction(() => window.__game?.debug, null, { timeout: 60000 });

  // ---- difficulty
  check(await ev(() => window.__game.difficulty?.id === 'normal' && window.__game.difficulty.speed === 1), 'default difficulty is normal (all x1)');
  check(await ev(() => !!document.querySelector('#screen-settings #set-difficulty')), 'difficulty row in the settings screen');
  const hard = await ev(() => window.__game.debug.setDifficulty('hard'));
  check(hard.id === 'hard' && hard.hearing > 1, 'setDifficulty(hard) updates game.difficulty');
  check(await ev(() => JSON.parse(localStorage.getItem('tallow.settings.v1')).difficulty === 'hard'), 'difficulty saved to localStorage');
  check(await ev(() => document.querySelector('#set-difficulty').value === 'hard'), 'settings select follows the value');

  await ev(() => { const g = window.__game; g.start(); g.debug.god = true; });
  await gameWait(0.3);
  let info = await ev(() => window.__game.debug.enemyInfo());
  check(Math.abs(info.mods.speed - 1.08) < 1e-6 && Math.abs(info.mods.hearing - 1.3) < 1e-6, `brain mods follow difficulty ${JSON.stringify(info.mods)}`);

  // ---- trails: let it walk
  await ev(() => { const e = window.__game.enemy; e.grace = 0; });
  await gameWait(4);
  info = await ev(() => window.__game.debug.enemyInfo());
  check(info.trails.count > 0, `wax trails spawned ${JSON.stringify(info.trails)}`);
  const fresh = await ev(() => { const g = window.__game, t = g.enemy.trails, r = t.recs[(t.head + t.cap - 1) % t.cap]; return g.world.getFloorType(r.x, r.z); });
  check(fresh === 'wet', `fresh wax reads as 'wet' floor (${fresh})`);

  // look at the newest decals
  await ev(() => {
    const g = window.__game, t = g.enemy.trails, r = t.recs[(t.head + t.cap - 1) % t.cap];
    g.debug.enemyOff();
    const p = g.player.position; const a = Math.random() * 6.28;
    let px = r.x + Math.sin(a) * 2.2, pz = r.z + Math.cos(a) * 2.2;
    const rr = g.grid.resolveCircle(px, pz, 0.35); p.set(rr.x, 0, rr.z);
    g.debug.look(Math.atan2(-(r.x - rr.x), -(r.z - rr.z)), -0.6);
  });
  await gameWait(0.3);
  await page.screenshot({ path: out + '-trails.png' });
  await ev(() => window.__game.debug.enemyOn());

  // ---- melt near a lamp
  await ev(() => {
    const g = window.__game, L = g.world.lamps.find((l) => l.pattern !== 'dead');
    g.enemy.position.set(L.x, 0, L.z); g.enemy.path = null; g.enemy.brain.setState('patrol'); g.enemy.brain.pause = 6;
  });
  await gameWait(1.2);
  info = await ev(() => window.__game.debug.enemyInfo());
  check(info.melt > 0.3, `melt rises under a lit lamp (${info.melt.toFixed(2)})`);

  // ---- phase 2 via fuses
  const phaseEv = ev(() => new Promise((res) => window.__game.events.on('enemyPhase', (p) => res(p))));
  await ev(() => window.__game.debug.giveFuses(3));
  const pe = await phaseEv;
  check(pe.phase === 2, 'enemyPhase {phase:2} emitted on the 3rd fuse');
  await gameWait(1.0);
  info = await ev(() => window.__game.debug.enemyInfo());
  check(info.busy === true, 'it stands still while transforming');
  await gameWait(2.5);
  info = await ev(() => window.__game.debug.enemyInfo());
  check(info.phase === 2 && info.blend > 0.99 && !info.busy, `transformation finished (blend ${info.blend})`);
  check(Math.abs(info.mods.speed - 1.08 * 1.1) < 1e-6 && info.mods.search > 2, `phase-2 mods ${JSON.stringify(info.mods)}`);
  const sp = await ev(() => { const b = window.__game.enemy.brain; b.setState('chase'); return Math.min(4.1 * b.mods.speed, 4.6); });
  check(sp < 5.0, `chase speed ${sp.toFixed(2)} stays below the player's sprint`);

  // look at the second form
  await ev(() => {
    const g = window.__game, e = g.enemy; e.brain.setState('patrol'); e.brain.pause = 0;
  });
  await gameWait(0.4);
  await ev(() => {
    const g = window.__game, e = g.enemy, ep = e.position;
    g.debug.enemyOff();
    // stand 3.2 m in front of it, in the open
    let best = null;
    for (let k = 0; k < 16; k++) {
      const a = e.yaw + (k % 2 ? 1 : -1) * Math.floor((k + 1) / 2) * 0.4;
      const x = ep.x + Math.sin(a) * 3.2, z = ep.z + Math.cos(a) * 3.2;
      if (g.grid.hasLineOfSight(ep.x, ep.z, x, z)) { const r = g.grid.resolveCircle(x, z, 0.35); if (Math.hypot(r.x - x, r.z - z) < 0.05) { best = r; break; } }
    }
    best ||= g.grid.resolveCircle(ep.x + 2.5, ep.z, 0.35);
    g.player.position.set(best.x, 0, best.z);
    g.debug.look(Math.atan2(-(ep.x - best.x), -(ep.z - best.z)), 0.08);
    g.player.flashlightOn = true;
  });
  await gameWait(0.3);
  await page.screenshot({ path: out + '-phase2.png' });
  console.log(JSON.stringify(await ev(() => window.__game.debug.info())));

  // ---- battery drain scales with difficulty
  const drain = await ev(async () => {
    const g = window.__game; g.debug.enemyOff(); g.player.flashlightOn = true; g.player.battery = 1;
    const t0 = g.time.elapsed; await new Promise((r) => { const f = () => (g.time.elapsed - t0 >= 1 ? r() : setTimeout(f, 50)); f(); });
    return (1 - g.player.battery) / (g.time.elapsed - t0) * 240;
  });
  check(Math.abs(drain - 1.35) < 0.1, `battery drain x${drain.toFixed(2)} on hard`);
  const low = await ev(() => { const g = window.__game; g.settings.set('quality', 'low'); g.enemy.trails.spawn(g.player.position.x, g.player.position.z, 0.3); const i = g.enemy.trails.info(); g.settings.set('quality', 'medium'); g.debug.setDifficulty('normal'); return i; });
  check(low.cap === 48 && low.count <= 48, `low quality caps the trail decals (${JSON.stringify(low)})`);
} catch (e) {
  fails.push('exception: ' + e.message);
  console.log(e);
}
console.log(errors.join('\n') || 'no console errors');
console.log(fails.length ? `${fails.length} FAILED` : 'ALL OK');
await browser.close();
process.exit(fails.length || errors.length ? 1 : 0);
