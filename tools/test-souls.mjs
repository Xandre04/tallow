// SOULS check: the wax soul figures (assets/models/soul.glb) load, burn, glow under the flashlight, and when freed the
// flame gutters out and the wax slumps before workerFreed fires; the pooled light follows quality presets.
// Usage: node tools/test-souls.mjs http://localhost:8207/?debug=1 /tmp/souls
import { chromium } from 'playwright';
const url = process.argv[2] || 'http://localhost:8080/?debug=1';
const out = process.argv[3] || '/tmp/souls';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const errors = [];
page.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/GPU stall due to ReadPixels/.test(m.text())) errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', e => errors.push('[pageerror] ' + e.message));
const fail = [];
const check = (ok, msg) => { console.log((ok ? 'ok   ' : 'FAIL ') + msg); if (!ok) fail.push(msg); };
const look = (i, dist, lightOn) => page.evaluate(({ i, dist, lightOn }) => {
  const g = window.__game, e = g.story.effigies[i], p = g.player;
  const ry = e.group.rotation.y, ox = Math.sin(ry), oz = Math.cos(ry);
  p.position.set(e.x + ox * dist, 0, e.z + oz * dist);
  p.yaw = ry; p.pitch = Math.atan2(1.05 - 1.65, dist); p.flashlightOn = lightOn; p.battery = 1;
}, { i, dist, lightOn });
try {
  await page.goto(url);
  await page.waitForFunction(() => window.__game, null, { timeout: 30000 });
  await page.evaluate(() => {
    const g = window.__game; window.__ev = [];
    g.events.on('workerFreed', (p) => window.__ev.push(['workerFreed', p, performance.now()]));
    g.start(); g.debug.skipIntro?.(); g.debug.enemyOff();
  });
  await page.waitForTimeout(800);
  const s0 = await page.evaluate(() => {
    const g = window.__game, f = g.story.effigies[0].fig;
    return { ...g.debug.souls(), tris: f.body.geometry.index ? f.body.geometry.index.count / 3 : f.body.geometry.attributes.position.count / 3, model: !!g.story.soulAsset };
  });
  check(s0.model, 'soul.glb loaded');
  check(s0.souls.length === 3 && s0.souls.every((s) => s.flame > 0.5), `3 souls burning (${s0.souls.map((s) => s.flame).join(', ')})`);
  check(new Set(s0.souls.map((s) => s.pose)).size === 3 && s0.tris < 20000, `three different poses (${s0.souls.map((s) => s.pose).join(', ')}), ${s0.tris} triangles in the first`);
  check(s0.light.on, `pooled soul light exists on ${await page.evaluate(() => window.__game.settings.quality)}`);

  for (const i of [0, 1, 2]) { await look(i, 2.4, false); await page.waitForTimeout(700); await page.screenshot({ path: `${out}-soul${i}.png` }); }
  const lit = await page.evaluate(() => window.__game.debug.souls().light);
  check(lit.target === 2 && lit.intensity > 0, `light lent to the nearest soul ${JSON.stringify(lit)}`);

  // heat it under the flashlight (most of the way by hand to keep the run short), then free it
  await look(0, 2.4, true);
  const soft = await page.evaluate(async () => {
    const e = window.__game.story.effigies[0]; e.heat = 0.9;
    const t0 = performance.now(); while (!e.soft && performance.now() - t0 < 15000) await new Promise((r) => setTimeout(r, 200));
    return { soft: e.soft, glow: e.fig.u.uGlow.value };
  });
  check(soft.soft && soft.glow > 0.6, `flashlight softens it and the wax glows (${JSON.stringify(soft)})`);
  await page.screenshot({ path: `${out}-soft.png` });
  await look(0, 1.6, true);
  await page.waitForTimeout(250);
  await page.keyboard.press('KeyE');
  await page.waitForTimeout(500);
  const mid = await page.evaluate(() => ({ freed: window.__game.progress.workersFreed, ev: window.__ev.length, s: window.__game.debug.souls().souls[0] }));
  check(mid.freed === 1 && mid.ev === 0, `E frees it, workerFreed waits for the slump (${JSON.stringify(mid)})`);
  await look(0, 2.4, false);
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${out}-slumping.png` });
  await page.waitForFunction(() => window.__ev.length > 0, null, { timeout: 15000 });
  const end = await page.evaluate(() => window.__game.debug.souls().souls[0]);
  check(end.flame < 0.02 && end.melt > 0.98 && end.announced, `flame out, wax slumped, then workerFreed (${JSON.stringify(end)})`);
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${out}-slumped.png` });

  // low quality: no soul light at all
  const low = await page.evaluate(() => { const g = window.__game; g.settings.set('quality', 'low'); const a = g.debug.souls().light.on; g.settings.set('quality', 'medium'); return { low: a, back: g.debug.souls().light.on }; });
  check(!low.low && low.back, `light removed on low, back on medium ${JSON.stringify(low)}`);
  console.log(JSON.stringify(await page.evaluate(() => ({ fps: Math.round(window.__game.fps), calls: window.__game.renderer.info.render.calls }))));
} catch (e) { fail.push(String(e)); console.log(e); }
console.log(errors.join('\n') || 'no console errors');
await browser.close();
process.exit(fail.length || errors.length ? 1 : 0);
