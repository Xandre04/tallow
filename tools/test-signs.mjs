// Evacuation plans: every plan is placed, can be targeted and opened with E (state 'note'), closes with E.
// Usage: node tools/test-signs.mjs http://localhost:8202/?debug=1 /tmp/signs   (writes -world.png, -view.png, -sheets.png)
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';
const url = process.argv[2] || 'http://localhost:8080/?debug=1';
const out = process.argv[3] || '/tmp/signs';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const errors = [];
page.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !m.text().includes('GL Driver Message')) errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', e => errors.push('[pageerror] ' + e.message));
let fail = 0; const check = (ok, msg) => { console.log((ok ? 'ok   ' : 'FAIL ') + msg); if (!ok) fail++; };
try {
  await page.goto(url);
  await page.waitForFunction(() => window.__game, null, { timeout: 60000 });
  await page.evaluate(() => { const g = window.__game; g.start(); g.debug.skipIntro(); g.debug.enemyOff(); });
  const plans = await page.evaluate(() => window.__game.debug.plans());
  console.log(JSON.stringify(plans));
  check(plans.length >= 5 && plans.length <= 7, `${plans.length} plans placed`);
  const seen = await page.evaluate(async () => {
    const g = window.__game, res = [];
    for (let i = 0; i < g.evacPlans.plans.length; i++) {
      g.debug.planGoto(i);
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      const it = g.world.getInteractable(g.player.eye, g.player.forward);
      res.push(it?.kind === 'plan' && it.plan.index === g.evacPlans.plans[i].index);
    }
    return res;
  });
  check(seen.every(Boolean), 'each plan is the interactable when facing it: ' + seen.join(','));
  // contact sheet of all plans at 512 px
  const sheet = await page.evaluate(() => {
    const ep = window.__game.evacPlans, c = document.createElement('canvas'); c.width = 2048; c.height = 1024;
    ep.plans.forEach((p, i) => ep.drawPlan(c.getContext('2d'), (i % 4) * 512, ((i / 4) | 0) * 512, 512, p));
    return c.toDataURL('image/png');
  });
  writeFileSync(out + '-sheets.png', Buffer.from(sheet.split(',')[1], 'base64'));
  await page.evaluate(() => { window.__game.debug.planGoto(1); window.__game.player.flashlightOn = true; });
  await page.waitForTimeout(800);
  await page.screenshot({ path: out + '-world.png' });
  await page.keyboard.press('KeyE');
  await page.waitForTimeout(600);
  const st = await page.evaluate(() => ({ state: window.__game.state, canvas: !!document.querySelector('#note .plan-canvas'), cls: document.getElementById('note').className }));
  check(st.state === 'note' && st.canvas, 'E opens the large view: ' + JSON.stringify(st));
  await page.screenshot({ path: out + '-view.png' });
  await page.keyboard.press('KeyE');
  await page.waitForTimeout(500);
  const st2 = await page.evaluate(() => ({ state: window.__game.state, cls: document.getElementById('note').className }));
  check(st2.state === 'playing' && !st2.cls.includes('plan-view'), 'E closes it: ' + JSON.stringify(st2));
  console.log(JSON.stringify(await page.evaluate(() => window.__game.debug.info())));
} finally {
  console.log(errors.join('\n') || 'no console errors');
  await browser.close();
}
process.exit(fail || errors.length ? 1 : 0);
