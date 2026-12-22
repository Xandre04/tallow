// STORY feature check: notes list, story props/effigies, intro cutscene (Play button + skip), melting an effigy with
// the flashlight, the freed ending + 'ending' event, whispers. Usage: node tools/test-story.mjs http://localhost:8102/?debug=1 /tmp/story
import { chromium } from 'playwright';
const url = process.argv[2] || 'http://localhost:8080/?debug=1';
const out = process.argv[3] || '/tmp/story';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const errors = [];
page.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/GPU stall due to ReadPixels/.test(m.text())) errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', e => errors.push('[pageerror] ' + e.message));
const fail = [];
const check = (ok, msg) => { console.log((ok ? 'ok   ' : 'FAIL ') + msg); if (!ok) fail.push(msg); };
try {
  await page.goto(url);
  await page.waitForFunction(() => window.__game, null, { timeout: 30000 });
  await page.evaluate(() => {
    const g = window.__game; window.__ev = [];
    for (const n of ['ending', 'workerFreed', 'pickup', 'noise', 'whisper', 'introEnded']) g.events.on(n, (p) => window.__ev.push([n, p]));
  });
  const notes = await page.evaluate(async () => (await import('./src/world/notes.js')).ALL_NOTES);
  check(notes.length >= 11 && new Set(notes.map(n => n.id)).size === notes.length && notes.every(n => n.id && n.title && n.text), `ALL_NOTES: ${notes.length} notes with unique ids`);
  const info = await page.evaluate(() => window.__game.debug.story());
  check(info.effigies.length === 3, `3 effigies placed`);
  check(info.notes.length === 8, `8 story notes placed (${info.notes.map(n => n.id).join(', ')})`);
  check(info.props.length >= 12, `${info.props.length} belongings placed`);
  check(await page.evaluate(() => !!document.getElementById('set-playIntro')?.checked), 'Play intro setting row, on by default');

  // intro via the real Play button
  await page.click('#btn-play');
  await page.click('#btn-run-start');
  await page.waitForTimeout(2500);
  check(await page.evaluate(() => window.__game.state) === 'intro', 'Play starts the intro');
  await page.screenshot({ path: out + '-intro-card.png' });
  check(await page.evaluate(() => getComputedStyle(document.querySelectorAll('.intro-card')[3]).opacity) === '0', 'later cards hidden');
  await page.evaluate(() => { window.__game.intro.t = 19.5; });
  await page.waitForTimeout(1200);
  await page.screenshot({ path: out + '-intro-scene.png' });
  await page.keyboard.press('KeyK');
  await page.waitForTimeout(300);
  check(await page.evaluate(() => window.__game.state) === 'playing', 'any key skips the intro into play');

  // melt an effigy with the flashlight
  const melt = await page.evaluate(async () => {
    const g = window.__game, e = g.story.effigies[0], p = g.player;
    g.debug.enemyOff();
    const ry = e.group.rotation.y, ox = Math.sin(ry), oz = Math.cos(ry);
    p.position.set(e.x + ox * 2.6, 0, e.z + oz * 2.6);
    p.yaw = ry; p.pitch = Math.atan2(1.2 - 1.65, 2.6); p.flashlightOn = true; p.battery = 1;
    const n0 = window.__ev.filter(x => x[0] === 'noise' && x[1].radius === 9).length;
    const t0 = performance.now();
    while (!e.soft && performance.now() - t0 < 40000) await new Promise(r => setTimeout(r, 250));
    p.position.set(e.x + ox * 1.6, 0, e.z + oz * 1.6); p.pitch = Math.atan2(1.25 - 1.65, 1.6);
    await new Promise(r => setTimeout(r, 300));
    const it = g.world.getInteractable(p.eye, p.forward);
    return { heat: e.heat, soft: e.soft, prompt: it?.prompt, noises: window.__ev.filter(x => x[0] === 'noise' && x[1].radius === 9).length - n0 };
  });
  await page.screenshot({ path: out + '-effigy.png' });
  check(melt.soft && melt.prompt === 'Break the wax', `flashlight softens the effigy (${JSON.stringify(melt)})`);
  check(melt.noises >= 2, 'softening makes noise');
  await page.keyboard.press('KeyE');
  await page.waitForTimeout(300);
  check(await page.evaluate(() => window.__game.progress.workersFreed) === 1, 'E breaks it: 1 worker freed');

  // read a story note
  const nid = await page.evaluate(() => { const n = window.__game.story.notes[0]; n.interact(); return n.id; });
  await page.waitForTimeout(400);
  const pick = await page.evaluate(() => window.__ev.filter(x => x[0] === 'pickup').pop()?.[1]);
  check(pick && pick.noteId === nid, `note pickup event carries noteId ${pick?.noteId}`);
  await page.keyboard.press('KeyE');
  await page.waitForTimeout(400);

  check(await page.evaluate(() => window.__game.debug.whisper(true)) === true, 'whisper synthesizes');

  // a few belongings, lit by the flashlight (screenshots for review)
  for (const kind of ['coat', 'molds', 'tally', 'shoes']) {
    const okv = await page.evaluate((kind) => {
      const g = window.__game, pr = g.story.props.find(x => x.kind === kind); if (!pr) return false;
      const c = g.grid.worldToCell(pr.x, pr.z), w = g.grid.cellToWorld(c.x, c.z);
      const dx = w.x - pr.x, dz = w.z - pr.z, d = Math.hypot(dx, dz) || 1;
      const p = g.player; p.position.set(pr.x + dx / d * 2.3, 0, pr.z + dz / d * 2.3);
      p.yaw = Math.atan2(dx, dz); p.pitch = -0.25; p.flashlightOn = true; p.battery = 1;
      return true;
    }, kind);
    await page.waitForTimeout(700);
    if (okv) await page.screenshot({ path: `${out}-prop-${kind}.png` });
  }

  // freed ending
  await page.evaluate(() => { const g = window.__game; g.debug.freeWorkers(3); g.debug.giveFuses(5); g.world.exitInteractable.interact(); if (g.state === 'escaping') g.escape.finish(); }); // skip the lift ride
  await page.waitForTimeout(2200);
  const end = await page.evaluate(() => ({ ev: window.__ev.filter(x => x[0] === 'ending').map(x => x[1]), cls: document.getElementById('screen-win').className, title: document.querySelector('#screen-win .end-title').textContent }));
  check(end.ev.length === 1 && end.ev[0].kind === 'freed', `ending event ${JSON.stringify(end.ev)}`);
  check(/freed/.test(end.cls) && /NIGHT SHIFT/.test(end.title), `freed ending screen: ${end.title}`);
  await page.screenshot({ path: out + '-ending.png' });
  console.log(JSON.stringify(await page.evaluate(() => ({ fps: Math.round(window.__game.fps), calls: window.__game.renderer.info.render.calls }))));
} catch (e) { fail.push(String(e)); console.log(e); }
console.log(errors.join('\n') || 'no console errors');
await browser.close();
process.exit(fail.length || errors.length ? 1 : 0);
