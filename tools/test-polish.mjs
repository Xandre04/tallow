// Save that survives closing the tab, achievements, the lift ride, the dealt scares and the contextual touch buttons.
//   node tools/test-polish.mjs http://localhost:8080/?debug=1 /tmp/polish
import { chromium } from 'playwright';
const url = process.argv[2] || 'http://localhost:8080/?debug=1';
const shots = process.argv[3] || '/tmp/polish';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({ viewport: { width: 640, height: 360 } });
const errors = []; let fails = 0;
const check = (ok, msg) => { console.log((ok ? 'ok   ' : 'FAIL ') + msg); if (!ok) fails++; };
const open = async (c = ctx) => {
  const page = await c.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push('[error] ' + m.text()); });
  page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));
  await page.goto(url); await ready(page); return page;
};
// the page's loop is stopped: every check below runs in exact game time
const ready = async (page) => { await page.waitForFunction(() => window.__game?.debug && !document.querySelector('#boot'), null, { timeout: 90000 }); await page.evaluate(() => { window.__game.debug.manual = true; }); };
try {
  let page = await open();
  await page.evaluate(() => { localStorage.setItem('tallow.settings.v1', JSON.stringify({ quality: 'low', playIntro: false })); localStorage.setItem('tallow.achievements.v1', JSON.stringify({ unlocked: { escape: 1, secondEnding: 1 }, stats: { deaths: 0, hides: 0, wins: 1, chasesSurvived: 0, endings: ['escaped'] } })); });
  await page.reload(); await ready(page);
  check(await page.evaluate(() => !window.__game.achievements.data.unlocked.secondEnding && !!window.__game.achievements.data.unlocked.escape), 'wrongly given second-ending achievement is taken back');
  check(!(await page.locator('#btn-continue').count()), 'no Continue without a save');

  // ---- save, close the tab, continue
  const a = await page.evaluate(() => {
    const g = window.__game; g.start(); g.debug.enemyOff(); g.debug.step(70, 1 / 20, false);
    g.debug.giveFuses(2); g.world.interactables.find((i) => i.kind === 'press').interact(); g.debug.step(0.5);
    return { seed: g.level.seed, fuses: g.progress.fuses, uses: g.level.saveUses, code: g.level.code, stored: !!localStorage.getItem('tallow.run.v1'), t: g.time.elapsed - g.progress.startTime };
  });
  check(a.stored && a.fuses === 2, `press writes the save to disk ${JSON.stringify(a)}`);
  await page.close(); page = await open();
  const label = await page.locator('#btn-continue').textContent();
  check(/Continue/.test(label) && /2 \/ 5/.test(label), `menu offers "${label}"`);
  await page.click('#btn-continue'); await page.waitForTimeout(500); await ready(page);
  const b0 = await page.evaluate(() => ({ st: window.__game.state, screen: window.__game.ui.current }));
  await page.evaluate(() => window.__game.resume());
  const b = await page.evaluate(() => { const g = window.__game; g.debug.enemyOff(); g.debug.step(0.3); return { st: g.state, seed: g.level.seed, fuses: g.progress.fuses, uses: g.level.saveUses, code: g.level.code, t: g.time.elapsed - g.progress.startTime }; });
  check(b0.st === 'paused' && b.st === 'playing', `continue waits for a click, then plays (${b0.st}/${b0.screen} -> ${b.st})`);
  check(b.seed === a.seed && b.code === a.code && b.fuses === 2 && b.uses === a.uses && Math.abs(b.t - a.t) < 2, `same floor, fuses, uses and clock ${JSON.stringify(b)}`);

  // ---- scares: dealt per run, saved, each one fires
  const s = await page.evaluate(() => {
    const g = window.__game, sc = g.world.scares, seen = []; g.events.on('scare', ({ kind }) => seen.push(kind));
    const out = { deck: [...sc.deck], saved: sc.saveState().deck.length };
    const T = g.enemy.position; g.debug.enemyTo(40, 2); g.enemy.updateDistance();
    // blink: torch out, then something in front of you, then gone
    g.debug.teleport(20, 13, Math.PI / 2); g.debug.look(Math.PI / 2, 0); g.player.flashlightOn = true; g.player.battery = 1; g.debug.step(0.2); g.enemy.updateDistance();
    out.blink = sc.debugFire('blink'); g.debug.step(0.5); out.dark = g.player.flashlight.intensity; g.debug.step(1); out.there = sc.app.root.visible; g.debug.step(1); out.gone = !sc.app.root.visible && g.player.flashlight.intensity > 1;
    out.breath = sc.debugFire('breath');
    // gutter: stand by a lit fuse ring
    const f = g.world.fuses.find((x) => x.active).position; g.player.position.set(f.x + 1, 0, f.z); g.debug.step(0.1);
    out.gutter = sc.debugFire('gutter'); g.debug.step(0.2);
    const p = g.world.flamePts.geometry.attributes, i = [...Array(p.position.count).keys()].find((k) => Math.hypot(p.position.getX(k) - f.x, p.position.getZ(k) - f.z) < 1);
    out.flame = p.color.getX(i); g.debug.step(23); out.relit = p.color.getX(i);
    // doorShut: walk away from an open door
    for (const d of g.world.doors.list) {
      if (d.closed || out.door) continue;
      for (const side of [1, -1]) { if (out.door) break; g.player.position.set(d.x + d.nx * 4 * side, 0, d.z + d.nz * 4 * side); g.debug.look(Math.atan2(-d.nx * side, -d.nz * side), 0); g.debug.step(0.1); if (sc.debugFire('doorShut')) { g.debug.step(1); out.door = d.closed; } }
    }
    out.seen = seen; return out;
  });
  check(s.deck.length === 3 && s.saved === 3, `three scares dealt: ${s.deck}`);
  check(s.blink && s.dark === 0 && s.there && s.gone, 'blink: torch dies, it is there, it is gone');
  check(s.breath && s.gutter && s.flame === 0 && s.relit > 0.4, `breath, and candles gutter out then come back (${s.flame} -> ${s.relit?.toFixed(2)})`);
  check(s.door === true, 'an open door behind you slams shut');

  // ---- the lift ride
  const e = await page.evaluate(async () => {
    const g = window.__game, W = g.world, f = W.liftFacing, q = W.exitInteractable.position;
    g.debug.giveFuses(5); g.player.position.set(q.x + f.x, 0, q.z + f.z); g.debug.step(4, 1 / 30, false);
    W.exitInteractable.interact(); const t0 = g.progress.endTime, out = { st: [g.state] };
    g.debug.step(3.5); out.gate = W.liftGate.scale.x; out.hits = g.escape.hits; const C = g.escape.centre; out.near = Math.hypot(g.enemy.position.x - C.x, g.enemy.position.z - C.z);
    g.pause(); out.st.push(g.state); // cannot be interrupted
    g.debug.step(3); out.shaft = g.escape.shaft.position.y; out.st.push(g.state);
    g.debug.step(3); out.st.push(g.state); out.sameTime = g.progress.endTime === t0;
    return out;
  });
  check(e.st.join() === 'escaping,escaping,escaping,won' && e.gate > 0.99 && e.hits >= 1 && e.near < 3 && e.shaft < 6 && e.sameTime, `lift ride ${JSON.stringify(e)}`);
  const w = await page.evaluate(() => ({ save: localStorage.getItem('tallow.run.v1'), second: !!window.__game.achievements.data.unlocked.secondEnding }));
  check(!w.save && !w.second, 'a win deletes the save and does not give the second ending');
  await page.close();

  // ---- touch buttons
  const tc = await browser.newContext({ viewport: { width: 780, height: 360 }, hasTouch: true, isMobile: true });
  page = await open(tc);
  const vis = () => page.evaluate(() => [...document.querySelectorAll('.touch-layer .t-btn:not(.t-pause)')].filter((x) => !x.classList.contains('off')).map((x) => x.dataset.action).sort().join());
  await page.evaluate(() => { const g = window.__game; g.start(); g.debug.skipIntro(); g.debug.enemyOff(); g.debug.step(0.5); });
  const v0 = await vis();
  await page.evaluate(() => { const g = window.__game; g.items.inv.bottles = 2; g.items.inv.candles = 1; g.items.inv.lantern = true; g.debug.step(0.2); });
  const v1 = await vis();
  const clash = await page.evaluate(() => { const r = [...document.querySelectorAll('.touch-layer .t-btn:not(.off)')].map((x) => x.getBoundingClientRect()); let n = 0; for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) if (r[i].left < r[j].right && r[j].left < r[i].right && r[i].top < r[j].bottom && r[j].top < r[i].bottom) n++; return { n, off: r.filter((x) => x.left < 0 || x.top < 0 || x.right > innerWidth || x.bottom > innerHeight).length, count: r.length }; });
  await page.screenshot({ path: shots + '-touch.png' });
  await page.evaluate(() => { window.__game.debug.hide('locker', 0); window.__game.debug.step(0.5); });
  const v2 = await vis();
  check(v0 === 'attack,crouch,flashlight,interact,jump,sprint', `empty hands: ${v0}`);
  check(v1 === 'attack,candle,crouch,flashlight,interact,jump,lantern,sprint,throw,wind', `carrying everything: ${v1}`);
  check(clash.count === 11 && clash.n === 0 && clash.off === 0, `no buttons overlap or leave the screen ${JSON.stringify(clash)}`);
  check(v2 === 'flashlight,holdBreath,interact', `hidden: ${v2}`);
} catch (err) { console.log('FAIL exception ' + err.message); fails++; }
console.log(errors.join('\n') || 'no console errors');
await browser.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails || errors.length ? 1 : 0);
