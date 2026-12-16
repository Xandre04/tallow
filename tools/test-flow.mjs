// Run-flow check: New run panel (difficulty + intro), death screen details, pause restart / wax press.
// node tools/test-flow.mjs http://localhost:8206 /tmp/flow
import { chromium } from 'playwright';
const base = process.argv[2] || 'http://localhost:8080';
const out = process.argv[3] || '/tmp/flow';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const errors = []; let fails = 0;
page.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/GPU stall/.test(m.text())) errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', e => errors.push('[pageerror] ' + e.message));
const check = (ok, msg, extra = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'} ${msg} ${extra}`); };
const ev = (fn, arg) => page.evaluate(fn, arg);
const st = () => ev(() => ({ state: window.__game.state, cur: window.__game.ui.current, diff: window.__game.settings.difficulty, sel: window.__game.flow.newRun.choice }));
try {
  await page.goto(base + '/?debug=1');
  await page.waitForFunction(() => window.__game?.debug && window.__game.flow, null, { timeout: 60000 });

  // ---- New run panel
  await page.click('#btn-play');
  await page.waitForTimeout(600);
  let s = await st();
  check(s.state === 'menu' && s.cur === 'newrun', 'Play opens the New run panel (no intro yet)', JSON.stringify(s));
  check(s.sel === s.diff, 'last difficulty preselected', s.sel);
  check(await ev(() => document.querySelectorAll('.flow-diff span').length === 4 && [...document.querySelectorAll('.flow-diff span')].every(e => e.textContent.length > 10)), '4 difficulties with descriptions');
  await page.keyboard.press('ArrowDown');
  check((await st()).sel === 'hard', 'ArrowDown selects the next difficulty', (await st()).sel);
  await page.screenshot({ path: out + '-newrun.png' });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(100);
  check((await st()).cur === 'menu', 'Escape goes back to the menu');
  await ev(() => window.__game.events.emit('padButton', { index: 9 }));
  check((await st()).cur === 'newrun', 'pad Start on the menu opens the panel');
  await page.click('#btn-diff-hard');
  await page.click('#btn-run-start');
  await page.waitForTimeout(400);
  s = await st();
  check(s.state === 'intro' && s.diff === 'hard', 'Start saves difficulty and plays the intro', JSON.stringify(s));
  await ev(() => window.__game.debug.skipIntro());
  await page.waitForTimeout(200);
  check((await st()).state === 'playing', 'intro skipped into play');

  // ---- death report (in the open, light on, after a chase)
  await ev(() => { const g = window.__game; g.debug.enemyOff(); g.debug.teleport(15, 6); g.player.flashlightOn = true; g.time.elapsed += 10; g.events.emit('enemyState', { state: 'chase' }); g.time.elapsed += 5; g.lose('tallow'); });
  await page.waitForTimeout(2200);
  let d = await ev(() => ({ cur: window.__game.ui.current, where: document.getElementById('death-where').textContent, cause: document.getElementById('death-cause').textContent, tip: document.getElementById('death-tip').textContent, notes: document.getElementById('death-notes').textContent, r: window.__game.debug.deathReport() }));
  check(d.cur === 'death' && d.where === 'Vat Hall' && d.r.cause === 'light' && d.tip.length > 10, 'death screen: room, cause, tip', JSON.stringify(d));
  await page.screenshot({ path: out + '-death.png' });
  check(await ev(() => getComputedStyle(document.getElementById('btn-press')).display === 'none'), 'no wax press button without a save');

  // ---- save at a press, die hidden in a locker, return via the death button
  await ev(() => { const g = window.__game; g.setState('playing'); g.debug.level.usePress(0); });
  await ev(() => { const g = window.__game; g.events.emit('enemyState', { state: 'patrol' }); g.debug.hide('locker', 0); g.time.elapsed += 30; g.lose('tallow'); });
  await page.waitForTimeout(2200);
  d = await ev(() => ({ cur: window.__game.ui.current, r: window.__game.debug.deathReport(), press: getComputedStyle(document.getElementById('btn-press')).display }));
  check(d.cur === 'death' && d.r.cause === 'breathing' && d.r.spot === 'locker' && d.press !== 'none', 'hidden death: pulled out of a locker; wax press button shown', JSON.stringify(d));
  await page.click('#btn-press');
  await page.waitForTimeout(300);
  check((await st()).state === 'playing', 'Return to the wax press from the death screen');

  // ---- pause extras
  await ev(() => window.__game.pause());
  await page.waitForTimeout(500);
  check(await ev(() => document.getElementById('btn-press-pause').offsetParent !== null && document.getElementById('btn-restart-run').offsetParent !== null && !!document.getElementById('btn-notes-pause')), 'pause shows Restart run + Return to the wax press (+ Notes)');
  await page.click('#btn-restart-run');
  check(await ev(() => document.getElementById('pause-confirm').classList.contains('on') && document.getElementById('btn-resume').offsetParent === null), 'Restart run asks to confirm');
  await page.screenshot({ path: out + '-pause-confirm.png' });
  await page.click('#btn-confirm-no');
  check(await ev(() => !document.getElementById('pause-confirm').classList.contains('on') && document.getElementById('btn-resume').offsetParent !== null), 'Cancel returns to the pause menu');
  await page.click('#btn-press-pause');
  await page.click('#btn-confirm-yes');
  await page.waitForTimeout(300);
  check((await st()).state === 'playing', 'pause: Return to the wax press restores the save');
  await ev(() => window.__game.pause());
  await page.waitForTimeout(500);
  await page.click('#btn-restart-run');
  await page.click('#btn-confirm-yes');
  await page.waitForFunction(() => window.__game?.flow && window.__game.state === 'paused', null, { timeout: 60000 });
  check((await st()).diff === 'hard', 'Restart run reloads into a new run (difficulty kept)');
} catch (e) { fails++; console.log('ERROR', e.message); }
console.log(errors.join('\n') || 'no console errors');
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
await browser.close();
process.exit(fails || errors.length ? 1 : 0);
