// How long is a run? Plays whole runs with the bot in stepped game time (no drawing, far faster than real time) and
// prints length, first encounter, chases and result per run. Usage: node tools/balance.mjs [runs=4] [difficulty=normal] [url] [calm]
// 'calm' = no monster: shows how long the bare route takes (the bot knows where everything is and skips the puzzles).
import { chromium } from 'playwright';
import fs from 'node:fs';
const RUNS = +(process.argv[2] || 4), DIFF = process.argv[3] || 'normal', url = process.argv[4] || 'http://localhost:8080/?debug=1';
const bot = fs.readFileSync(new URL('./bot.js', import.meta.url), 'utf8');
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const one = async (seed) => {
  const page = await browser.newPage({ viewport: { width: 320, height: 180 } });
  await page.addInitScript((d) => localStorage.setItem('tallow.settings.v1', JSON.stringify({ quality: 'low', playIntro: false, difficulty: d })), DIFF);
  await page.goto(`${url}&seed=${seed}`);
  await page.waitForFunction(() => window.__game?.debug && !document.querySelector('#boot'), null, { timeout: 90000 });
  await page.evaluate((calm) => { const g = window.__game; g.debug.manual = true; g.audio.playSfx = () => {}; g.start(); if (calm) { g.debug.enemyOff(); g.enemy.position.set(-500, 0, -500); } }, process.argv[5] === 'calm');
  await page.evaluate(bot);
  let r; const stop = Date.now() + 240000;
  do {
    r = await page.evaluate(() => {
      const g = window.__game, b = window.__bot, m = (window.__m ||= { first: null, chases: 0, scares: [], was: '' });
      if (!m.on) { m.on = true; g.events.on('scare', ({ kind }) => m.scares.push(kind)); }
      const end = performance.now() + 2000;
      while (performance.now() < end && !b.done) {
        for (let i = 0; i < 20 && !b.done; i++) { b.think(1 / 20); g.step(1 / 20, false); }
        const e = g.enemy; if (m.first === null && (e.state === 'chase' || e.distanceToPlayer < 10)) m.first = Math.round(g.time.elapsed);
        if (e.state === 'chase' && m.was !== 'chase') m.chases++; m.was = e.state;
      }
      return { done: b.done, state: g.state, minutes: +((g.time.elapsed - g.progress.startTime) / 60).toFixed(1), fuses: g.progress.fuses, notes: g.progress.notesRead, firstEncounter: m.first, chases: m.chases, scares: m.scares.join(' ') };
    });
  } while (!r.done && Date.now() < stop && r.minutes < 40);
  await page.close(); return { seed, ...r };
};
const out = [], seeds = Array.from({ length: RUNS }, (_, i) => i + 1);
await Promise.all([0, 1].map(async () => { while (seeds.length) { const r = await one(seeds.shift()); out.push(r); console.log(JSON.stringify(r)); } }));
await browser.close();
