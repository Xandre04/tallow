// Smoke test: load the game, start it, walk a bit, print console errors + debug info + screenshot.
import { chromium } from 'playwright';
const url = process.argv[2] || 'http://localhost:8080/?debug=1';
const out = process.argv[3] || '/tmp/smoke.png';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const errors = [];
page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', e => errors.push('[pageerror] ' + e.message));
await page.goto(url);
await page.waitForFunction(() => window.__game, null, { timeout: 30000 });
await page.evaluate(() => window.__game.start());
await page.keyboard.down('KeyW'); await page.waitForTimeout(1500); await page.keyboard.up('KeyW');
await page.waitForTimeout(500);
console.log(JSON.stringify(await page.evaluate(() => window.__game.debug.info())));
await page.screenshot({ path: out });
console.log(errors.join('\n') || 'no console errors');
await browser.close();
