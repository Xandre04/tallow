// Full play-through: node play.mjs <label> [opts json]. opts: {evade, onlyFuses, enemyOff, grace, maxMin, quality, url}
import { chromium } from 'playwright';
import fs from 'node:fs';
const label = process.argv[2] || 'run'; const opts = JSON.parse(process.argv[3] || '{}');
const dir = '/tmp/play/' + label; fs.mkdirSync(dir, { recursive: true });
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const errors = [];
page.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/GPU stall/.test(m.text())) errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', e => errors.push('[pageerror] ' + e.message));
await page.addInitScript(q => localStorage.setItem('tallow.settings.v1', JSON.stringify({ quality: q || 'medium', playIntro: false })), opts.quality); // the bot skips the intro
await page.goto(opts.url || 'http://localhost:8080/?debug=1');
await page.waitForFunction(() => window.__game && document.querySelector('#btn-play'), null, { timeout: 30000 });
await page.screenshot({ path: dir + '/00-menu.jpg', type: 'jpeg' });
await page.click('#btn-play'); // opens the New run panel
await page.click('#btn-run-start');
await page.waitForTimeout(500);
await page.evaluate(fs.readFileSync(new URL('./bot.js', import.meta.url), 'utf8'));
await page.evaluate((o) => { const b = window.__bot; if (o.evade === false) b.evade = false; if (o.onlyFuses) b.onlyFuses = true; if (o.enemyOff) window.__game.debug.enemyOff(); if (o.grace !== undefined) window.__game.enemy.grace = o.grace; }, opts);
// pacing: closest approach and first close encounter (< 12 m in sight, or a chase), in game seconds
await page.evaluate(() => { const g = window.__game, P = window.__pace = { min: 99, first: null, sum: 0, n: 0 }; setInterval(() => { if (g.state !== 'playing') return; const e = g.enemy, d = e.distanceToPlayer, t = g.time.elapsed; P.min = Math.min(P.min, d); P.sum += d; P.n++; if (P.first === null && (e.state === 'chase' || (d < 12 && e.brain?.los))) P.first = +t.toFixed(1); }, 250); });
const maxMs = (opts.maxMin || 14) * 60000; const start = Date.now(); let shot = 1, lastLog = 0;
while (Date.now() - start < maxMs) {
  await page.waitForTimeout(5000);
  const s = await page.evaluate(() => ({ info: window.__game.debug.info(), done: window.__bot.done, log: window.__bot.log }));
  for (const l of s.log.slice(lastLog)) console.log('  ' + l); lastLog = s.log.length;
  if ((Date.now() - start) % 30000 < 5000 || s.done) { console.log('INFO', JSON.stringify({ st: s.info.state, fps: s.info.fps, fuses: s.info.progress.fuses, p: s.info.player.cell, bat: s.info.player.battery, e: s.info.enemy?.state, ed: s.info.enemy?.distanceToPlayer?.toFixed?.(1), calls: s.info.calls, dir: s.info.enemy?.director?.mode, gt: await page.evaluate(() => +window.__game.time.elapsed.toFixed(0)), pace: await page.evaluate(() => ({ min: +window.__pace.min.toFixed(1), first: window.__pace.first, mean: +(window.__pace.sum / Math.max(1, window.__pace.n)).toFixed(1) })) })); await page.screenshot({ path: `${dir}/${String(shot++).padStart(2, '0')}.jpg`, type: 'jpeg' }); }
  if (s.done) { await page.waitForTimeout(3000); await page.screenshot({ path: `${dir}/end.jpg`, type: 'jpeg' }); break; }
}
console.log('elapsed', ((Date.now() - start) / 1000).toFixed(0), 's');
console.log(errors.length ? errors.join('\n') : 'NO CONSOLE ERRORS/WARNINGS');
await browser.close();
