// Lighting and surfaces: node tools/test-graphics.mjs http://localhost:8080/?debug=1 /tmp/graphics
// No shader errors on any quality, the lamp shadow follows you and stays put while you look around, the mirrored view is
// only drawn when water is in view, flooded floor sounds wet and never covers a fuse, battery or note.
import { chromium } from 'playwright';
import fs from 'node:fs';
const url = process.argv[2] || 'http://localhost:8080/?debug=1', out = process.argv[3] || '/tmp/graphics';
fs.mkdirSync(out, { recursive: true });
let bad = 0; const check = (ok, text) => { console.log((ok ? 'ok   ' : 'FAIL ') + text); if (!ok) bad++; };
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await b.newPage({ viewport: { width: 640, height: 360 } }); const errors = [];
page.on('console', (m) => { if (m.type() === 'error' || (m.type() === 'warning' && /THREE|shader|program|texture/i.test(m.text()))) errors.push(m.text().slice(0, 600)); }); page.on('pageerror', (e) => errors.push(e.message));
await page.addInitScript(() => { localStorage.setItem('tallow.calibrated.v1', '1'); localStorage.setItem('tallow.settings.v1', JSON.stringify({ quality: 'medium', playIntro: false })); });
await page.goto(url + '&seed=7'); await page.waitForFunction(() => window.__game?.debug, null, { timeout: 60000 });
const r = await page.evaluate(() => {
  const g = window.__game, w = g.world, d = g.debug, ls = w.lampSys; d.manual = true; g.start(); d.enemyOff(); d.enemyTo(44, 1); d.god = true;
  const at = (x, z, yaw, pitch = -0.3) => { g.player.position.set(x, 0, z); d.look(yaw, pitch); d.step(1.5); };
  const o = {};
  at(13.5, 17, 0); o.key1 = [ls.key.position.x, ls.key.position.z, ls.key.intensity];
  const m0 = ls.key.shadow.matrix.elements.join(); d.look(2, 0.2); d.step(0.5); o.still = ls.key.shadow.matrix.elements.join() === m0;
  at(34.5, 12, 0); o.key2 = [ls.key.position.x, ls.key.position.z];
  at(125, 58, 0.9); o.see = w.water.live; o.calls = g.renderer.info.render.calls;
  at(125, 58, 0.9 + Math.PI); o.away = w.water.live;
  o.wet = w.getFloorType(118.5, 53); o.dry = w.getFloorType(108, 58.5);
  o.sunk = [...w.fuses, ...w.batteries, ...w.notes].filter((p) => w.groundMap.depthAt(p.position?.x ?? p.mesh.position.x, p.position?.z ?? p.mesh.position.z) > 0.12).length;
  o.solid = w.water.pools.filter((p) => !p.blobs.some(([x, z]) => w.getFloorType(x, z) === 'wet')).map((p) => p.name);
  at(125, 58, 0.9); o.q = {};
  for (const q of ['low', 'high', 'medium']) { g.settings.set('quality', q); d.step(0.5); o.q[q] = { live: w.water.live, key: ls.key.castShadow, map: ls.key.shadow.map?.width ?? 0, gl: g.renderer.getContext().getError() }; }
  return o;
});
console.log(JSON.stringify(r));
check(Math.abs(r.key1[0] - 13.5) < 0.1 && r.key1[2] > 5, `the lamp over the start room casts the shadows (${r.key1.map((v) => v.toFixed(1))})`);
check(Math.abs(r.key2[0] - 34.5) < 0.1, `it hands over to the next lamp when you move on (${r.key2})`);
check(r.still, 'lamp shadows do not move when you look around');
check(r.see && !r.away, 'the mirrored view is drawn only while water is in view');
check(r.wet === 'wet' && r.dry === 'metal', `flooded floor sounds wet, dry floor doesn't (${r.wet}, ${r.dry})`);
check(!r.solid.length, `every flooded patch holds water ${r.solid}`);
check(r.sunk === 0, `nothing you need lies under water (${r.sunk})`);
check(!r.q.low.live && !r.q.low.key && r.q.medium.live && r.q.medium.map === 1024 && r.q.high.map === 2048, 'Low turns lamp shadows and reflections off, Medium and High have them');
await page.screenshot({ path: `${out}/pump-room.png` });
check(!errors.length && Object.values(r.q).every((q) => !q.gl), 'no errors ' + [...new Set(errors)].join('\n'));
await b.close(); process.exit(bad ? 1 : 0);
