// Doors check: node tools/test-doors.mjs [url] [shotPrefix]
// Player open/close (tap = loud, hold E = quiet), closed doors block movement + line of sight,
// the monster opens a door on patrol and bashes one down while chasing; then lockers, the surge scare and the exit.
import { chromium } from 'playwright';
const url = process.argv[2] || 'http://localhost:8080/?debug=1';
const shot = process.argv[3] || '/tmp/doors';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const errors = [];
page.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/GPU stall/.test(m.text())) errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', e => errors.push('[pageerror] ' + e.message));
let fails = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`); if (!ok) fails++; };
const ev = (fn, arg) => page.evaluate(fn, arg);
try {
  await page.goto(url);
  await page.waitForFunction(() => window.__game, null, { timeout: 60000 });
  await ev(() => {
    const g = window.__game; g.start(); g.debug.enemyOff(); g.debug.god = true; g.enemy.grace = 999;
    window.__noises = []; g.events.on('noise', (n) => window.__noises.push(n));
  });
  const info0 = await ev(() => window.__game.debug.doors());
  console.log('doors:', info0.doors.length, 'closed:', info0.doors.filter(d => d.closed).length, JSON.stringify(info0.doors.map(d => [d.cx, d.cz, d.metal ? 'M' : 'W', d.closed ? 'C' : 'o'])));
  const idx = (cx, cz) => info0.doors.find(d => d.cx === cx && d.cz === cz)?.i;

  // ---- A: player open / close, LOS, collision (door at 25,7; player north of it facing south = yaw PI)
  const A = idx(25, 7);
  await ev(([i]) => { const g = window.__game; if (!g.debug.doors().doors[i].closed) g.debug.door(i, 'close', true); g.debug.teleport(25, 6, Math.PI); g.debug.look(Math.PI, -0.05); }, [A]);
  await page.waitForTimeout(1500);
  let s = await ev(([i]) => { const g = window.__game, P = g.player.position; return { closed: g.debug.doors().doors[i].closed, los: g.grid.hasLineOfSight(P.x, P.z, 25.5 * 3, 8.5 * 3), state: g.state }; }, [A]);
  check('A closed door blocks LOS', s.closed && !s.los, JSON.stringify(s));
  // walk into it: must stop at the panel (plane z = 22.5)
  await page.keyboard.down('KeyW'); await page.waitForFunction(() => window.__game.player.position.z > 21.8, null, { timeout: 8000 }).catch(() => {}); await page.waitForTimeout(1500); await page.keyboard.up('KeyW');
  s = await ev(() => ({ z: window.__game.player.position.z, prompt: window.__game.ui.prompt }));
  check('A closed door blocks movement', s.z < 22.5 - 0.3 && s.z > 21, 'player z=' + s.z.toFixed(2));
  check('A prompt', /Open door/.test(s.prompt || ''), s.prompt);
  await page.screenshot({ path: shot + '-closed.png' });
  // tap E: loud shove open
  await ev(() => { window.__noises.length = 0; });
  await page.keyboard.press('KeyE'); await page.waitForFunction((i) => window.__game.debug.doors().doors[i].angle > 1.4, A, { timeout: 8000 }).catch(() => {});
  s = await ev(([i]) => { const g = window.__game, P = g.player.position; return { d: g.debug.doors().doors[i], los: g.grid.hasLineOfSight(P.x, P.z, 25.5 * 3, 8.5 * 3), noises: window.__noises.filter(n => n.source === 'door').map(n => n.radius) }; }, [A]);
  check('A tap E opens (loud)', !s.d.closed && s.d.angle > 1.3 && s.noises.some(r => r >= 10) && s.los, JSON.stringify(s));
  await page.screenshot({ path: shot + '-open.png' });
  // hold E: quiet close
  await ev(() => { window.__noises.length = 0; });
  await page.keyboard.down('KeyE'); await page.waitForFunction((i) => window.__game.debug.doors().doors[i].closed, A, { timeout: 15000 }).catch(() => {});
  await page.keyboard.up('KeyE'); await page.waitForTimeout(300);
  s = await ev(([i]) => ({ d: window.__game.debug.doors().doors[i], noises: window.__noises.filter(n => n.source === 'door').map(n => n.radius) }), [A]);
  check('A hold E closes quietly', s.d.closed && s.noises.length > 0 && s.noises.every(r => r <= 3), JSON.stringify(s));
  // tap open then tap close = slam (loud)
  await page.keyboard.press('KeyE'); await page.waitForFunction((i) => window.__game.debug.doors().doors[i].angle > 1.4, A, { timeout: 8000 }).catch(() => {});
  await ev(() => { window.__noises.length = 0; });
  await page.keyboard.press('KeyE'); await page.waitForFunction((i) => window.__game.debug.doors().doors[i].closed, A, { timeout: 8000 }).catch(() => {}); await page.waitForTimeout(200);
  s = await ev(([i]) => ({ d: window.__game.debug.doors().doors[i], noises: window.__noises.filter(n => n.source === 'door').map(n => n.radius) }), [A]);
  check('A tap E slams shut (loud)', s.d.closed && s.noises.some(r => r >= 14), JSON.stringify(s));

  // ---- B: monster opens a closed door on patrol (door 36,9: enemy at 36,7 heading to 36,11)
  const B = idx(36, 9);
  await ev(([i]) => {
    const g = window.__game, b = g.enemy.brain; if (!g.debug.doors().doors[i].closed) g.debug.door(i, 'close', true);
    g.debug.teleport(3, 3); g.player.flashlightOn = false;
    g.debug.enemyTo(36, 7); g.enemy.grace = 999; b.setState('patrol'); b.pause = 0; b.goal = g.grid.cellToWorld(36, 11); g.debug.enemyOn();
  }, [B]);
  await page.waitForFunction((i) => { const g = window.__game; const d = g.debug.doors(); return d.stats.enemyOpen > 0 && !d.doors[i].closed; }, B, { timeout: 15000 }).catch(() => {});
  await page.waitForFunction(() => window.__game.enemy.position.z > 31, null, { timeout: 15000 }).catch(() => {});
  s = await ev(([i]) => { const g = window.__game, d = g.debug.doors(); return { d: d.doors[i], stats: d.stats, enemy: g.enemy.getDebugInfo() }; }, [B]);
  check('B monster opens door on patrol', s.stats.enemyOpen >= 1 && !s.d.closed && !s.d.broken && s.enemy.z > 9 * 3 + 1.5, JSON.stringify({ d: s.d, stats: s.stats, ez: s.enemy.z, st: s.enemy.state }));

  // ---- C: monster bashes a door down while chasing (door 12,15: enemy north at 12,13, player south at 12,17)
  const C = idx(12, 15);
  await ev(([i]) => {
    const g = window.__game, b = g.enemy.brain; g.debug.enemyOff();
    if (!g.debug.doors().doors[i].closed) g.debug.door(i, 'close', true);
    g.debug.teleport(12, 17, 0); g.debug.look(0, 0.05); g.player.flashlightOn = true;
    g.debug.enemyTo(12, 13); g.enemy.grace = 0; b.cooldown = 0; b.setState('chase');
    const P = g.player.position; b.noteDetect(P.x, P.z);
    window.__keep = setInterval(() => { if (b.state === 'chase') b.noteDetect(P.x, P.z); b.awareness = 1; }, 200);
    window.__maxShake = 0; window.__shakeT = setInterval(() => { window.__maxShake = Math.max(window.__maxShake, g.player.shake || 0); }, 30);
    g.debug.enemyOn();
  }, [C]);
  await page.waitForFunction((i) => window.__game.debug.doors().doors[i].broken, C, { timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(250);
  s = await ev(([i]) => {
    const g = window.__game, d = g.debug.doors(); clearInterval(window.__keep); clearInterval(window.__shakeT);
    g.debug.enemyOff(); g.debug.enemyTo(40, 2);
    return { d: d.doors[i], stats: d.stats, shake: window.__maxShake, gridClosed: g.grid.isDoorClosed(12, 15), los: g.grid.hasLineOfSight(12.5 * 3, 17.5 * 3, 12.5 * 3, 13.5 * 3) };
  }, [C]);
  check('C monster bashes door during chase', s.d.broken && s.stats.bashHits >= 1 && s.stats.bashHits <= 3 && !s.gridClosed && s.los && s.shake > 0.1, JSON.stringify(s));
  await page.waitForTimeout(1200);
  await page.screenshot({ path: shot + '-broken.png' });

  // ---- D: lockers, surge scare and the exit still work
  s = await ev(async () => {
    const g = window.__game, L = g.world.lockers[0];
    g.player.enterLocker(L); const hid = g.player.isHidden;
    for (let k = 0; k < 40 && g.player.isHidden; k++) { await new Promise(r => setTimeout(r, 250)); g.player.exitLocker(); }
    g.debug.giveFuses(5);
    await new Promise(r => setTimeout(r, 4000));
    g.world.exitInteractable.interact();
    const ride = g.state === 'escaping'; g.escape.finish(); // the lift ride itself is checked in test-polish
    return { ride, hid, out: !g.player.isHidden, fuses: g.progress.fuses, state: g.state, calls: g.renderer.info.render.calls, fps: Math.round(g.fps) };
  });
  check('D locker + fuses + exit', s.hid && s.out && s.fuses === 5 && s.ride && s.state === 'won', JSON.stringify(s));
} catch (e) { console.log('ERROR', e); fails++; }
console.log(errors.join('\n') || 'no console errors');
await browser.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails || errors.length ? 1 : 0);
