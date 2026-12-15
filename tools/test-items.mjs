// Items check: pickups placed on walkable cells, bottle throw -> shatter -> the monster investigates the crash,
// candle placement + light + the monster snuffing it, lantern winding (charge, noise) and light.
// Usage: node tools/test-items.mjs http://localhost:8080/?debug=1 /tmp/items [low|medium|high]
import { chromium } from 'playwright';
const url = process.argv[2] || 'http://localhost:8080/?debug=1';
const out = process.argv[3] || '/tmp/items';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const fails = [];
const check = (ok, msg) => { console.log((ok ? 'ok   ' : 'FAIL ') + msg); if (!ok) fails.push(msg); };
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  const quality = process.argv[4]; // optional: low | medium | high
  if (quality) await page.addInitScript((q) => localStorage.setItem('tallow.settings.v1', JSON.stringify({ quality: q })), quality);
  const errors = [];
  page.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/GPU stall due to ReadPixels/.test(m.text())) errors.push(`[${m.type()}] ${m.text()}`); });
  page.on('pageerror', e => errors.push('[pageerror] ' + e.message));
  await page.goto(url);
  await page.waitForFunction(() => window.__game?.debug?.items, null, { timeout: 30000 });
  await page.evaluate(() => window.__game.start());
  await page.waitForTimeout(300);
  const ev = (fn, arg) => page.evaluate(fn, arg);
  // wait in game seconds (SwiftShader runs slowly and main.js caps dt, so wall-clock waits are unreliable)
  const waitGame = async (s, until = '() => false') => {
    const t0 = await ev(() => window.__game.time.elapsed);
    await page.waitForFunction(([t, s, u]) => window.__game.time.elapsed >= t + s || (0, eval)(u)(), [t0, s, until], { timeout: 120000, polling: 100 });
  };

  if (quality === 'low') check((await ev(() => window.__game.debug.items.info().candleLights)) === 1, 'low quality: a single candle light');
  // 1. pickups
  const pk = await ev(() => { const g = window.__game; return g.debug.items.pickups().map(p => ({ ...p, walk: g.grid.isWalkable(p.cell.x, p.cell.z) })); });
  const count = (k) => pk.filter(p => p.kind === k).length;
  check(count('bottle') === 8 && count('candle') === 5 && count('lantern') === 1, `pickups placed: ${count('bottle')} bottles, ${count('candle')} candles, ${count('lantern')} lantern`);
  check(pk.every(p => p.walk), 'every pickup is on a walkable cell');
  const lan = pk.find(p => p.kind === 'lantern');
  const took = await ev((c) => { const g = window.__game; g.debug.teleport(c.x, c.z); return g.debug.items.takeNearest('lantern'); }, lan.cell);
  check(took === 'lantern', 'lantern taken through its interactable');
  const b0 = pk.find(p => p.kind === 'bottle');
  await ev((c) => { const g = window.__game; g.debug.teleport(c.x, c.z); g.debug.items.takeNearest('bottle'); }, b0.cell);
  check((await ev(() => window.__game.debug.items.info().inv.bottles)) === 1, 'bottle pickup adds to the inventory');

  // 2. bottle: thrown down the upper corridor with the G key, the monster (far east, in the corridor) investigates
  await ev(() => {
    const g = window.__game; g.debug.items.give(3, 4, true);
    g.enemy.grace = 0; g.enemy.brain.awareness = 0; g.enemy.brain.setState('patrol');
    if (g.player.flashlightOn) g.player.toggleFlashlight();
    g.debug.teleport(3, 13, -Math.PI / 2); g.player.pitch = 0.12;
    g.debug.enemyTo(12, 14);
  });
  await page.keyboard.press('KeyG');
  await waitGame(2.5);
  const i1 = await ev(() => ({ it: window.__game.debug.items.info(), en: window.__game.enemy.getDebugInfo() }));
  check(i1.it.stats.thrown === 1 && i1.it.stats.shattered === 1, `G throws a bottle and it shatters at ${JSON.stringify(i1.it.lastShatter)}`);
  check(i1.it.inv.bottles === 2, 'bottle count goes down');
  const st = i1.it.lastShatter, tg = i1.en.target;
  check(i1.en.state === 'investigate' && tg && Math.hypot(tg.x - st.x, tg.z - st.z) < 2, `monster investigates the crash (state ${i1.en.state}, target ${JSON.stringify(tg)})`);
  await page.screenshot({ path: out + '-bottle.png' });

  // 3. candle: placed in the dark start room, gets a light; then the monster comes close, is drawn to it and snuffs it
  await ev(() => {
    const g = window.__game; g.enemy.brain.setState('patrol'); g.enemy.brain.awareness = 0; g.debug.enemyTo(40, 30);
    g.debug.teleport(6, 3, Math.PI / 2); g.player.pitch = -0.5;
  });
  await page.keyboard.press('KeyV');
  await waitGame(0.6);
  const i2 = await ev(() => window.__game.debug.items.info());
  check(i2.candles.length === 1 && i2.candles[0].light >= 0, `V places a lit candle with a light (${JSON.stringify(i2.candles)})`);
  check(i2.inv.candles === 3, 'candle count goes down');
  await page.screenshot({ path: out + '-candle.png' });
  await ev(() => { const g = window.__game, c = g.debug.items.info().candles[0]; g.debug.teleport(1, 1); g.enemy.position.set(c.x + 4, 0, c.z); g.enemy.path = null; });
  await waitGame(20, '() => window.__game.debug.items.info().stats.snuffed > 0');
  const i3 = await ev(() => ({ it: window.__game.debug.items.info(), en: window.__game.enemy.getDebugInfo() }));
  check(i3.it.stats.snuffed === 1 && i3.it.candles.length === 0, `monster drawn to the candle and snuffs it (enemy ${i3.en.state})`);
  check(i3.en.state !== 'chase', 'a candle never starts a chase');

  // 4. lantern: hold R to wind (loud: the monster nearby hears it), light comes on, flashlight goes off
  await ev(() => {
    const g = window.__game; g.enemy.brain.setState('patrol'); g.enemy.brain.awareness = 0; g.debug.enemyTo(6, 4);
    g.debug.teleport(3, 2, 0); g.player.pitch = -0.1; g.debug.items.setCharge(0);
    if (!g.player.flashlightOn) g.player.toggleFlashlight();
  });
  await page.keyboard.down('KeyR'); await waitGame(2); await page.keyboard.up('KeyR');
  const i4 = await ev(() => ({ it: window.__game.debug.items.info(), en: window.__game.enemy.getDebugInfo(), fl: window.__game.player.flashlightOn }));
  check(i4.it.lantern.on && i4.it.lantern.charge > 0.15 && i4.it.lantern.b > 0.2, `holding R winds the lantern (charge ${i4.it.lantern.charge}, brightness ${i4.it.lantern.b})`);
  check(!i4.fl, 'raising the lantern puts the flashlight away');
  check(i4.it.stats.wound > 0.15, 'wind recorded');
  check(i4.en.awareness > 0.2 || i4.en.state !== 'patrol', `the ratchet is heard (enemy ${i4.en.state}, awareness ${i4.en.awareness})`);
  await ev(() => window.__game.debug.enemyOff());
  await waitGame(0.3);
  await page.screenshot({ path: out + '-lantern.png' });
  await page.keyboard.press('KeyF');
  await waitGame(0.1);
  const i5 = await ev(() => ({ on: window.__game.debug.items.info().lantern.on, fl: window.__game.player.flashlightOn }));
  check(!i5.on && i5.fl, 'F brings the flashlight back and lowers the lantern');
  console.log(JSON.stringify(await ev(() => window.__game.debug.info())));
  check(errors.length === 0, 'no console errors' + (errors.length ? ':\n' + errors.join('\n') : ''));
} finally {
  await browser.close();
}
console.log(fails.length ? `${fails.length} FAILED` : 'ALL OK');
process.exit(fails.length ? 1 : 0);
