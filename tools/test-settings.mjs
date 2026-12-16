// Settings tabs + brightness + first-launch calibration. Usage: node tools/test-settings.mjs http://localhost:PORT/?debug=1 /tmp/settings
import { chromium } from 'playwright';
const base = process.argv[2] || 'http://localhost:8080/?debug=1';
const out = process.argv[3] || '/tmp/settings';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const errors = [];
page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !m.text().includes('GPU stall due to ReadPixels')) errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));
let fails = 0;
const check = (ok, msg) => { console.log((ok ? 'ok   ' : 'FAIL ') + msg); if (!ok) fails++; };
const ui = () => page.evaluate(() => window.__game.ui.current);
try {
  // 1. first launch (forced: automated browsers skip it otherwise)
  await page.goto(base + '&calibrate=1');
  await page.waitForFunction(() => window.__game, null, { timeout: 60000 });
  await page.waitForTimeout(600);
  check(await ui() === 'calibrate', 'calibration screen shown before the menu');
  const fills = () => page.evaluate(() => [getComputedStyle(document.querySelector('#calib-dim')).fill, getComputedStyle(document.querySelector('#calib-hide')).fill]);
  const f0 = await fills();
  console.log('     symbols at 0:', f0.join(' | '));
  await page.screenshot({ path: out + '-calibrate.png' });
  await page.focus('#calib-brightness');
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight');
  const b1 = await page.evaluate(() => window.__game.debug.brightness());
  const f1 = await fills();
  console.log('     after 6x right:', JSON.stringify(b1), f1.join(' | '));
  check(b1.value > 0.25 && b1.exposure > 1 && b1.gamma < 1, 'slider raises exposure and lifts gamma');
  check(f1[0] !== f0[0], 'symbols follow the slider');
  await page.click('#btn-calib-continue');
  await page.waitForTimeout(300);
  check(await ui() === 'menu' && await page.evaluate(() => localStorage.getItem('tallow.calibrated.v1') === '1'), 'Continue -> menu, flag saved');

  // 2. tabs
  await page.click('#btn-settings');
  await page.waitForTimeout(300);
  const info = await page.evaluate(() => window.__game.debug.tabs());
  console.log('     tabs:', JSON.stringify(info));
  const T = info.tabs;
  check(['difficulty', 'playIntro', 'showTimer', 'sensitivity', 'invertY'].every((k) => T.game.includes(k)), 'Game tab');
  check(['volume', 'musicVolume'].every((k) => T.audio.includes(k)), 'Audio tab');
  check(['quality', 'brightness', 'showFps'].every((k) => T.video.includes(k)), 'Video tab');
  check(['padSensitivity', 'touchControls', 'controls-panel'].every((k) => T.controls.includes(k)), 'Controls tab');
  check(['captions', 'cameraShake'].every((k) => T.accessibility.includes(k)), 'Accessibility tab');
  const all = Object.values(T).flat();
  check(all.length === new Set(all).size, 'every setting in exactly one tab');
  await page.click('#settings-tab-video');
  const vis = () => page.evaluate(() => [...document.querySelectorAll('#screen-settings [id^="set-"], #controls-panel')].filter((e) => e.offsetParent !== null).map((e) => e.id));
  const v = await vis();
  console.log('     visible on Video:', v.join(','));
  check(v.includes('set-brightness') && !v.includes('set-volume') && !v.includes('controls-panel'), 'only Video rows visible');
  await page.screenshot({ path: out + '-video.png' });
  await page.focus('#settings-tab-video');
  await page.keyboard.press('ArrowRight');
  check((await page.evaluate(() => window.__game.settingsTabs.current)) === 'controls' && (await vis()).includes('controls-panel'), 'ArrowRight on tab bar -> Controls');
  await page.screenshot({ path: out + '-controls.png' });
  await page.evaluate(() => window.__game.events.emit('padButton', { index: 5 }));
  check((await page.evaluate(() => window.__game.settingsTabs.current)) === 'accessibility', 'gamepad RB -> next tab');
  await page.screenshot({ path: out + '-access.png' });
  // a row injected later is classified too
  await page.evaluate(() => { const r = document.createElement('label'); r.className = 'row'; r.innerHTML = '<span>Field of view</span><input id="set-fov" type="range"><output></output>'; document.querySelector('#screen-settings .settings').appendChild(r); });
  await page.waitForTimeout(50);
  check((await page.evaluate(() => window.__game.debug.tabs().tabs.video)).includes('fov'), 'late row (fov) -> Video via MutationObserver');

  // 3. reopen calibration from Video, returns to settings
  await page.click('#settings-tab-video');
  await page.click('#btn-calibrate');
  await page.waitForTimeout(200);
  check(await ui() === 'calibrate', 'Calibrate button opens the screen');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  check(await ui() === 'settings', 'closes back to settings');

  // 4. low quality: exposure only
  await page.selectOption('#set-quality', 'low');
  const lo = await page.evaluate(() => window.__game.debug.brightness());
  console.log('     low:', JSON.stringify(lo));
  check(lo.exposure > b1.exposure, 'low quality uses a stronger exposure instead of gamma');
  await page.selectOption('#set-quality', 'medium');

  // 5. persistence: reload, tab + brightness remembered, no calibration second time
  await page.goto(base);
  await page.waitForFunction(() => window.__game, null, { timeout: 60000 });
  await page.waitForTimeout(300);
  check(await ui() === 'menu', 'no calibration on second launch');
  const p = await page.evaluate(() => ({ tab: window.__game.settingsTabs.current, b: window.__game.settings.brightness, exp: window.__game.renderer.toneMappingExposure }));
  check(p.tab === 'video' && Math.abs(p.b - b1.value) < 1e-6 && Math.abs(p.exp - b1.exposure) < 1e-6, 'tab + brightness persisted ' + JSON.stringify(p));

  // 6. in game at max and min brightness
  await page.evaluate(() => { window.__game.debug.enemyOff(); window.__game.start(); window.__game.debug.brightness(1); });
  await page.waitForTimeout(700);
  await page.screenshot({ path: out + '-bright.png' });
  await page.evaluate(() => window.__game.debug.brightness(-1));
  await page.waitForTimeout(400);
  await page.screenshot({ path: out + '-dark.png' });
  await page.evaluate(() => window.__game.debug.brightness(0));
} catch (e) { fails++; console.log('FAIL exception', e.message); }
console.log(errors.join('\n') || 'no console errors');
await browser.close();
console.log(fails || errors.length ? `${fails} failure(s)` : 'all passed');
process.exit(fails || errors.length ? 1 : 0);
