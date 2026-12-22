// Controls check: key rebinding (+ swap + persistence across reload + reset), gamepad (stubbed navigator.getGamepads)
// in menus and in play, touch controls (?touch=1, synthetic pointer events).
// Usage: node tools/test-controls.mjs http://localhost:8105 [/tmp/controls-touch.png]
import { chromium } from 'playwright';
const base = (process.argv[2] || 'http://localhost:8080').replace(/\/$/, '');
const shot = process.argv[3] || '/tmp/controls-touch.png';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const errors = [];
let fails = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`); if (!ok) fails++; };
const watch = (page) => {
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()}`); });
  page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));
};
const pos = (page) => page.evaluate(() => { const p = window.__game.player; return { x: p.position.x, z: p.position.z, yaw: p.yaw, light: p.flashlightOn, state: window.__game.state }; });
// waits in game time, so a slow machine (software rendering) moves the player just as far
const play = (page, s) => page.evaluate((s) => new Promise((res) => { const g = window.__game, t0 = g.time.elapsed, w0 = performance.now(); const f = () => (g.time.elapsed - t0 >= s || performance.now() - w0 > 20000 ? res() : setTimeout(f, 30)); f(); }), s);
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

try {
  // ---------------- desktop: rebinding + gamepad ----------------
  const ctx = await browser.newContext({ viewport: { width: 960, height: 540 } });
  await ctx.addInitScript(() => {
    const btn = () => ({ pressed: false, value: 0 });
    window.__pad = { id: 'stub', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, btn), timestamp: 0 };
    navigator.getGamepads = () => [window.__pad, null, null, null];
    window.__press = (i, on) => { window.__pad.buttons[i] = { pressed: on, value: on ? 1 : 0 }; };
  });
  const page = await ctx.newPage(); watch(page);
  await page.goto(base + '/?debug=1');
  await page.waitForFunction(() => window.__game?.debug, null, { timeout: 30000 });
  await page.evaluate(() => { localStorage.removeItem('tallow.settings.v1'); window.__game.debug.controls.resetBindings(); });

  await page.click('#btn-settings'); await page.evaluate(() => window.__game.debug.settingsTab('controls'));
  check('controls panel lists actions', (await page.locator('#bind-list .bind-row').count()) >= 9);
  await page.click('.bind-key[data-action="interact"][data-slot="0"]');
  await page.keyboard.press('KeyG');
  await page.click('.bind-key[data-action="flashlight"][data-slot="0"]');
  await page.keyboard.press('KeyG'); // G is now interact's: swap
  const k1 = await page.evaluate(() => ({ i: window.__game.debug.controls.getKeys('interact'), f: window.__game.debug.controls.getKeys('flashlight'), msg: document.getElementById('bind-msg').textContent }));
  check('rebind + conflict swap', k1.f[0] === 'KeyG' && k1.i[0] === 'KeyF', JSON.stringify(k1));
  await page.click('.bind-key[data-action="moveForward"][data-slot="0"]');
  await page.keyboard.press('KeyI');
  await page.reload();
  await page.waitForFunction(() => window.__game?.debug, null, { timeout: 30000 });
  const k2 = await page.evaluate(() => ({ i: window.__game.debug.controls.getKeys('interact'), f: window.__game.debug.controls.getKeys('flashlight'), w: window.__game.debug.controls.getKeys('moveForward'), howto: document.querySelector('#screen-howto .keys dt').textContent }));
  check('bindings persist across reload', k2.f[0] === 'KeyG' && k2.i[0] === 'KeyF' && k2.w[0] === 'KeyI', JSON.stringify(k2));
  check('how-to shows rebound keys', k2.howto.startsWith('I '), k2.howto);

  // rebound forward key moves the player, the old W no longer does
  await page.evaluate(() => { window.__game.start(); window.__game.debug.enemyOff(); });
  let a = await pos(page);
  await page.keyboard.down('KeyW'); await page.waitForTimeout(500); await page.keyboard.up('KeyW'); await page.waitForTimeout(200);
  let b = await pos(page);
  check('unbound W does nothing', dist(a, b) < 0.05, dist(a, b).toFixed(2));
  await page.keyboard.down('KeyI'); await play(page, 0.8); await page.keyboard.up('KeyI'); await page.waitForTimeout(200);
  const c = await pos(page);
  check('rebound I moves forward', dist(b, c) > 0.5, dist(b, c).toFixed(2));
  await page.keyboard.press('KeyG'); await page.waitForTimeout(150);
  check('rebound G toggles flashlight', (await pos(page)).light === !c.light);
  await page.keyboard.press('KeyP'); await page.waitForTimeout(150);
  check('pause action (P) pauses', (await pos(page)).state === 'paused');

  // reset from the settings panel
  await page.click('#btn-settings'); await page.evaluate(() => window.__game.debug.settingsTab('controls'));
  await page.click('#btn-reset-binds');
  const k3 = await page.evaluate(() => window.__game.debug.controls.getKeys('moveForward'));
  check('reset to defaults', k3[0] === 'KeyW', JSON.stringify(k3));
  await page.click('#btn-back');
  await page.waitForTimeout(100);

  // gamepad: B from pause resumes, Start pauses, sticks move/look, Y flashlight
  const tapPad = async (i) => { await page.evaluate((i) => window.__press(i, true), i); await page.waitForTimeout(120); await page.evaluate((i) => window.__press(i, false), i); await page.waitForTimeout(250); };
  await tapPad(1);
  check('pad B resumes from pause', (await pos(page)).state === 'playing');
  a = await pos(page);
  await page.evaluate(() => { window.__pad.axes = [0, -1, 0.9, 0]; });
  await play(page, 0.8);
  await page.evaluate(() => { window.__pad.axes = [0, 0, 0, 0]; });
  await page.waitForTimeout(200);
  b = await pos(page);
  check('pad left stick moves', dist(a, b) > 0.4, dist(a, b).toFixed(2));
  check('pad right stick turns', Math.abs(b.yaw - a.yaw) > 0.3, (b.yaw - a.yaw).toFixed(2));
  await tapPad(3);
  check('pad Y toggles flashlight', (await pos(page)).light === !b.light);
  await tapPad(9);
  const st = await page.evaluate(() => ({ s: window.__game.state, locked: window.__game.input.locked, dev: window.__game.input.lastDevice }));
  check('pad Start pauses (no pointer lock needed)', st.s === 'paused' && st.dev === 'pad', JSON.stringify(st));
  await tapPad(13);
  const foc = await page.evaluate(() => document.activeElement?.id || document.activeElement?.className);
  check('pad D-pad focuses a menu button', /btn/.test(foc), foc);
  await tapPad(9);
  check('pad Start resumes', (await pos(page)).state === 'playing');
  await ctx.close();

  // ---------------- touch ----------------
  const tctx = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
  const tp = await tctx.newPage(); watch(tp);
  await tp.goto(base + '/?debug=1&touch=1');
  await tp.waitForFunction(() => window.__game?.debug, null, { timeout: 30000 });
  await tp.tap('#btn-play');
  await tp.waitForTimeout(100);
  await tp.tap('#btn-run-start');
  await tp.waitForTimeout(300);
  await tp.evaluate(() => window.__game.debug.skipIntro());
  const t0 = await tp.evaluate(() => ({ s: window.__game.state, on: document.getElementById('touch-layer').classList.contains('on'), btns: [...document.querySelectorAll('#touch-layer .t-btn')].map((b) => b.dataset.action) }));
  check('tap Play starts, touch layer on', t0.s === 'playing' && t0.on, JSON.stringify(t0));
  await tp.evaluate(() => window.__game.debug.enemyOff());
  const ptr = (sel, type, x, y, id) => tp.evaluate(([sel, type, x, y, id]) => {
    document.querySelector(sel).dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: id === 1, clientX: x, clientY: y, bubbles: true, cancelable: true }));
  }, [sel, type, x, y, id]);
  a = await pos(tp);
  await ptr('.tz-left', 'pointerdown', 120, 280, 1);
  await ptr('.tz-left', 'pointermove', 120, 210, 1);
  await ptr('.tz-right', 'pointerdown', 600, 200, 2);
  for (let i = 1; i <= 5; i++) await ptr('.tz-right', 'pointermove', 600 + i * 25, 200, 2);
  await play(tp, 0.8);
  await tp.screenshot({ path: /\.\w+$/.test(shot) ? shot : shot + '.png' });
  await ptr('.tz-left', 'pointerup', 120, 210, 1);
  await ptr('.tz-right', 'pointerup', 725, 200, 2);
  await tp.waitForTimeout(200);
  b = await pos(tp);
  check('touch joystick moves', dist(a, b) > 0.4, dist(a, b).toFixed(2));
  check('touch drag turns', Math.abs(b.yaw - a.yaw) > 0.2, (b.yaw - a.yaw).toFixed(2));
  await tp.tap('.t-flashlight'); await tp.waitForTimeout(150);
  check('touch flashlight button', (await pos(tp)).light === !b.light);
  await tp.tap('.t-pause'); await tp.waitForTimeout(200);
  check('touch pause button', (await pos(tp)).state === 'paused');
  await tp.tap('#btn-resume'); await tp.waitForTimeout(200);
  check('tap Resume', (await pos(tp)).state === 'playing');
  await tctx.close();
} catch (e) {
  console.log('FAIL exception ' + e.message); fails++;
} finally {
  await browser.close();
}
console.log(errors.join('\n') || 'no console errors');
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
