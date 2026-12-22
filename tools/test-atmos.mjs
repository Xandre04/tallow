// Atmosphere check: sanity meter + post/audio FX, lamp decay guarantees, music layers, ambience. Usage:
//   node tools/test-atmos.mjs http://localhost:8108/?debug=1 /tmp/atmos
import { chromium } from 'playwright';
const url = process.argv[2] || 'http://localhost:8080/?debug=1';
const out = process.argv[3] || '/tmp/atmos';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const errors = [];
page.on('console', m => { if (/GPU stall due to ReadPixels/.test(m.text())) return; if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', e => errors.push('[pageerror] ' + e.message));
let fail = 0;
// waits in game time, so slow machines (software rendering) see the same moment
const play = (s) => page.evaluate((s) => new Promise((res) => { const g = window.__game, t0 = g.time.elapsed, w0 = performance.now(); const f = () => (g.time.elapsed - t0 >= s || performance.now() - w0 > 25000 ? res() : setTimeout(f, 30)); f(); }), s);
const check = (ok, msg) => { console.log((ok ? 'ok   ' : 'FAIL ') + msg); if (!ok) fail++; };
try {
  await page.goto(url);
  await page.waitForFunction(() => window.__game, null, { timeout: 30000 });
  await page.evaluate(() => { const g = window.__game; g.sanityEvents = []; g.events.on('sanity', (p) => g.sanityEvents.push(p)); g.debug.god = true; g.start(); });
  await page.waitForTimeout(1500);
  check(await page.evaluate(() => !!document.getElementById('set-musicVolume') && window.__game.settings.musicVolume >= 0), 'music volume slider + setting');
  const a0 = await page.evaluate(() => window.__game.debug.atmos());
  console.log('atmos', JSON.stringify(a0));
  check(a0.spots >= 3 && a0.vents >= 2, 'drip spots and steam vents placed');
  check(a0.music.ready, 'music graph built');
  // --- sanity drains in darkness
  const s1 = await page.evaluate(async () => {
    const g = window.__game; g.player.flashlightOn = false;
    // find a dark walkable cell (no lit lamp in reach)
    outer: for (let z = 1; z < g.grid.height - 1; z++) for (let x = 1; x < g.grid.width - 1; x++) { if (!g.grid.isWalkable(x, z)) continue; g.debug.teleport(x, z); if (!g.sanityMeter.computeLit()) break outer; } const a = g.sanity; await new Promise(r => setTimeout(r, 2500)); return { a, b: g.sanity, lit: g.sanityMeter.lit }; });
  console.log('drain', JSON.stringify(s1));
  check(s1.b < s1.a && !s1.lit, 'sanity drains in darkness');
  // --- low sanity: effects + events
  await page.evaluate(() => { const g = window.__game; g.player.flashlightOn = true; g.debug.teleport(4, 3); g.debug.setSanity(0.05); g.debug.ghost(); });
  await play(1.8);
  const s2 = await page.evaluate(() => { const g = window.__game; return { mad: g.sanityMeter.fx.mad, uMad: g.post.u.uMad.value, ev: g.sanityEvents.map(e => e.level), lp: g.sanityMeter.audioFx?.lp.frequency.value }; });
  console.log('low sanity', JSON.stringify(s2));
  check(s2.mad > 0.35 && s2.uMad > 0.35, 'distortion uniform driven by low sanity');
  check(s2.ev.includes(4), "'sanity' threshold events emitted");
  check(!s2.lp || s2.lp < 8000, 'audio low-pass closes at low sanity');
  await page.screenshot({ path: out + '-sanity.png' });
  // --- lamp decay: force many, guarantees hold
  const ld = await page.evaluate(() => { const g = window.__game; const before = g.lampDecay.info().alive; const r = g.debug.lampDecay(40); return { before, ...r }; });
  console.log('lamps', JSON.stringify(ld));
  check(ld.alive < ld.before && ld.exitAlive === 3 && ld.routes.every(r => r.alive >= r.keep), 'lamps die, exit + route lamps survive');
  // --- music: far vs near
  await page.evaluate(() => { const g = window.__game; g.debug.setSanity(1); g.debug.teleport(4, 3); g.debug.enemyTo(40, 30); });
  await page.waitForTimeout(2500);
  const mFar = await page.evaluate(() => window.__game.music.info());
  await page.evaluate(() => { const g = window.__game; g.debug.enemyTo(6, 4); });
  await play(3.5);
  const mNear = await page.evaluate(() => ({ ...window.__game.music.info(), st: window.__game.enemy.state }));
  console.log('music far', JSON.stringify(mFar), 'near', JSON.stringify(mNear));
  check(mNear.tension > mFar.tension + 0.3 && mNear.levels.pad > mFar.levels.pad, 'music rises as the monster gets close');
  // --- dust + steam screenshot (flashlight on, look at a vent)
  await page.evaluate(() => { const g = window.__game; g.debug.enemyOff(); g.debug.setSanity(1); const v = g.ambience.vents[0]; const c = g.grid.worldToCell(v.x + v.nx * 2.5, v.z + v.nz * 2.5); g.debug.teleport(c.x, c.z); g.debug.look(Math.atan2(-(v.x - (c.x + 0.5) * 3), -(v.z - (c.z + 0.5) * 3)), 0.25); v.timer = 0; });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: out + '-steam.png' });
  const mChase = await page.evaluate(async () => { const g = window.__game; g.debug.musicTension(1); let i; for (let k = 0; k < 40; k++) { await new Promise(r => setTimeout(r, 500)); i = g.music.info(); if (i.levels.pulse > 0.5 && i.levels.cluster > 0.1) break; } g.debug.musicTension(null); return i; });
  console.log('music forced', JSON.stringify(mChase));
  check(mChase.levels.pulse > 0.5 && mChase.levels.cluster > 0.1, 'pulse + cluster layers fade in at high tension');
  const low = await page.evaluate(async () => { const g = window.__game; g.settings.set('quality', 'low'); g.debug.setSanity(0.1); await new Promise(r => setTimeout(r, 1000)); const r = { dust: g.ambience.dust.visible }; g.settings.set('quality', 'medium'); return r; });
  check(low.dust === false, 'dust off on low quality, low quality runs');
  console.log(JSON.stringify(await page.evaluate(() => window.__game.debug.info())));
} catch (e) { console.log('FAIL exception ' + e.message); fail++; }
console.log(errors.join('\n') || 'no console errors');
await browser.close();
process.exit(fail || errors.length ? 1 : 0);
