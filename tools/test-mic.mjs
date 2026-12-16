// Microphone hearing check: loudness maths in node, then in the browser with a forced mic level (no real mic).
// Usage: node tools/test-mic.mjs http://localhost:8080/?debug=1
import { chromium } from 'playwright';
import { micLoudness, micRadius } from '../src/audio/mic.js';

const url = process.argv[2] || 'http://localhost:8080/?debug=1';
let fails = 0;
const check = (ok, msg) => { console.log((ok ? 'ok   ' : 'FAIL ') + msg); if (!ok) fails++; };

check(micLoudness(-60, -60) === 0 && micLoudness(-50, -60) === 0, 'room noise and quiet breathing are not heard');
check(micLoudness(-35, -60) > 0 && micLoudness(-10, -60) === 1, 'talking is heard, shouting is full loudness');
check(micLoudness(-44, -60, 2) > 0 && micLoudness(-44, -60, 0.5) === 0, 'sensitivity moves the threshold');
check(micRadius(0) === 0 && micRadius(1) > 15, `radius: shout carries ${micRadius(1)} m`);

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push('[pageerror] ' + e.message));
  await page.goto(url);
  await page.waitForFunction(() => window.__game, null, { timeout: 60000 });
  check(await page.evaluate(() => !!document.querySelector('#set-micEnabled') && !!document.querySelector('#set-micSensitivity') && document.querySelector('#set-micEnabled').closest('.row').dataset.tab === 'audio'), 'mic rows in the Audio settings tab');
  check(await page.evaluate(() => window.__game.settings.micEnabled === false), 'off by default');
  await page.evaluate(() => {
    const g = window.__game; g.start(); g.debug.god = true;
    g.__voice = []; g.events.on('noise', (n) => { if (n.source === 'voice') g.__voice.push(n.radius); });
    g.debug.micLevel(-70);
  });
  await page.waitForTimeout(2500);
  check(await page.evaluate(() => window.__game.__voice.length === 0), 'silence: no voice noises');
  // put the monster 8 m away, then talk loudly
  const st = await page.evaluate(async () => {
    const g = window.__game, e = g.enemy, b = e.brain || e;
    b.grace = 0;
    const p = g.player.position, cell = g.grid.worldToCell(p.x, p.z);
    // nearest open cell 3-6 cells away with line of sight
    let best = null;
    for (let dz = -6; dz <= 6; dz++) for (let dx = -6; dx <= 6; dx++) {
      const x = cell.x + dx, z = cell.z + dz, d = Math.hypot(dx, dz);
      if (d < 2.5 || d > 6 || !g.grid.isWalkable?.(x, z)) continue;
      const w = g.grid.cellToWorld(x, z);
      if (g.grid.hasLineOfSight(w.x, w.z, p.x, p.z) && (!best || d < best.d)) best = { x, z, d };
    }
    if (best) g.debug.enemyTo(best.x, best.z);
    b.awareness = 0; b.setState('patrol');
    const before = { aw: b.awareness, state: b.state };
    g.debug.micLevel(-20);
    await new Promise(r => setTimeout(r, 2500));
    g.debug.micLevel(null);
    return { before, aw: b.awareness, state: b.state, n: g.__voice.length, r: Math.max(0, ...g.__voice), hud: document.querySelector('#hud-mic')?.className };
  });
  check(st.aw > 0 || st.state !== 'patrol', 'the monster nearby heard it');
  check(st.n > 0 && st.r > 10, `shouting: ${st.n} voice noises, radius ${st.r.toFixed(1)} m`);
  console.log('     monster', JSON.stringify(st));
  check(errors.length === 0, 'no console errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));
} finally { await browser.close(); }
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
