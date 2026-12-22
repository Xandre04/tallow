// Meta UI check: run timer + best time, achievements, notes collection, captions.
// node tools/test-meta.mjs http://localhost:8109/?debug=1 /tmp/meta
import { chromium } from 'playwright';
const url = process.argv[2] || 'http://localhost:8080/?debug=1';
const out = process.argv[3] || '/tmp/meta';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const errors = [];
page.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !m.text().includes('GL Driver Message')) errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', e => errors.push('[pageerror] ' + e.message));
let fails = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`); if (!ok) fails++; };
const ready = () => page.waitForFunction(() => window.__game?.debug && window.__game.captions, null, { timeout: 60000 });

try {
  await page.goto(url);
  await ready();
  await page.evaluate(() => { localStorage.removeItem('tallow.achievements.v1'); window.__game.debug.resetMeta(); });
  await page.reload(); await ready();

  // menu screens
  await page.click('#btn-achievements');
  const ach = await page.evaluate(() => ({ n: document.querySelectorAll('.meta-ach-list li').length, h: document.querySelector('#screen-achievements h2').textContent, on: document.querySelector('#screen-achievements').classList.contains('on') }));
  check('achievements screen', ach.on && ach.n === 12, JSON.stringify(ach));
  await page.keyboard.press('Escape');
  await page.click('#btn-notes');
  const col = await page.evaluate(() => ({ h: document.querySelector('#screen-collection h2').textContent, unfound: document.querySelectorAll('.meta-notes-list li.unfound').length }));
  check('collection empty', /0 \/ \d+/.test(col.h) && col.unfound > 0, JSON.stringify(col));
  await page.click('#btn-back');
  check('settings rows', await page.evaluate(() => !!document.querySelector('#set-captions') && !!document.querySelector('#set-showTimer') && !!document.querySelector('[data-section="accessibility"]')));

  // play
  await page.evaluate(() => { const g = window.__game; g.settings.set('captions', true); g.settings.set('showTimer', true); g.debug.enemyOff(); g.start(); });
  await page.waitForTimeout(1200);
  const r = await page.evaluate(async () => {
    const g = window.__game, ev = g.events, p = g.player.position;
    ev.emit('caption', { text: 'Test sound', x: p.x - 5 * Math.cos(g.player.yaw), z: p.z + 5 * Math.sin(g.player.yaw) });
    g.debug.scare('lampBurst');
    for (let i = 0; i < 25; i++) ev.emit('hide', { hidden: true });
    ev.emit('enemyState', { state: 'search', prev: 'chase' });
    ev.emit('ending', { kind: 'burn' });
    g.world.notes[0].interact();
    await new Promise((res) => setTimeout(res, 400));
    g.ui.closeNote();
    return {
      caps: [...document.querySelectorAll('.meta-caption')].map((e) => e.textContent),
      timer: document.querySelector('.meta-timer').textContent,
      found: g.collection.progress(),
      unlocked: Object.keys(g.achievements.data.unlocked),
    };
  });
  console.log(JSON.stringify(r));
  check('captions', r.caps.some((c) => /^\[Test sound (to the left|to the right|ahead|behind you)\]$/.test(c)) && r.caps.some((c) => c.startsWith('[Glass shatters')));
  check('timer shown', /^\d+:\d\d\.\d\d$/.test(r.timer), r.timer);
  check('note collected', r.found.found === 1);
  check('event achievements', ['hide25', 'survivor', 'secondEnding'].every((k) => r.unlocked.includes(k)));
  await page.waitForTimeout(300);
  await page.screenshot({ path: out + '-play.png' });

  // pause excluded from run time
  const t = await page.evaluate(async () => {
    const g = window.__game, rt = () => g.time.elapsed - g.progress.startTime;
    g.pause(); const a = rt(); await new Promise((res) => setTimeout(res, 700)); const b = rt(); g.resume(); return { a, b };
  });
  check('pause excluded', t.a === t.b, JSON.stringify(t));
  check('notes button on pause', await page.evaluate(() => !!document.querySelector('#screen-pause #btn-notes-pause')));

  // win
  await page.evaluate(() => { const g = window.__game; if (g.state !== 'playing') g.setState('playing'); g.win(); });
  await page.waitForTimeout(2600);
  const w = await page.evaluate(() => ({ time: document.getElementById('win-time').textContent, best: document.querySelector('.meta-best b').textContent, record: document.querySelector('.meta-record').classList.contains('on'), unlocked: Object.keys(window.__game.achievements.data.unlocked), toast: document.querySelector('.meta-toast').textContent }));
  console.log(JSON.stringify(w));
  check('win screen best + record', w.record && w.best === w.time && /\.\d\d$/.test(w.time));
  check('win achievements', ['escape', 'noHide', 'speed', 'dark'].filter((k) => k !== 'noHide').every((k) => w.unlocked.includes(k)) && !w.unlocked.includes('noHide'));
  await page.screenshot({ path: out + '-win.png' });

  // persistence across reloads
  await page.evaluate(() => window.__game.quitToMenu());
  await ready();
  await page.click('#btn-notes');
  await page.click('.meta-notes-list li.found button');
  const p2 = await page.evaluate(() => ({ h: document.querySelector('#screen-collection h2').textContent, read: document.querySelector('.meta-note-read h3')?.textContent, ach: Object.keys(window.__game.achievements.data.unlocked).length }));
  check('persisted', /^Notes\s+1 \//.test(p2.h) && !!p2.read && p2.ach >= 5, JSON.stringify(p2));
  await page.screenshot({ path: out + '-notes.png' });
  await page.keyboard.press('Escape');
  await page.click('#btn-achievements');
  await page.waitForTimeout(500);
  await page.screenshot({ path: out + '-ach.png' });
} catch (e) {
  fails++; console.log('ERROR', e.message);
} finally {
  console.log(errors.join('\n') || 'no console errors');
  await browser.close();
}
process.exit(fails || errors.length ? 1 : 0);
