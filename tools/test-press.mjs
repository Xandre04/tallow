// Wax-press save check: press progress into the wax, change every system, die, return to the press, and verify each
// registered save provider (src/core/saves.js) put its system back. Usage:
//   node tools/test-press.mjs http://localhost:8205/?debug=1 /tmp/press
import { chromium } from 'playwright';
const url = process.argv[2] || 'http://localhost:8080/?debug=1';
const out = process.argv[3] || '/tmp/press';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const errors = [];
page.on('console', m => { if (/GPU stall due to ReadPixels/.test(m.text())) return; if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', e => errors.push('[pageerror] ' + e.message));
let fail = 0;
const check = (ok, msg) => { console.log((ok ? 'ok   ' : 'FAIL ') + msg); if (!ok) fail++; };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
try {
  await page.goto(url);
  await page.waitForFunction(() => window.__game?.debug, null, { timeout: 30000 });
  await page.evaluate(() => {
    const g = window.__game;
    g.start(); g.debug.skipIntro(); g.debug.enemyOff();
    // one snapshot of every system the press now saves
    window.__gather = () => {
      const st = g.story, it = g.items, ls = g.world.lampSys, ph = g.enemy.phase, sc = g.world.scares;
      return {
        inv: { ...it.inv }, charge: +it.lantern.charge.toFixed(2), lanternOn: it.lantern.on, pickups: it.pickups.items.map(i => i.active && i.mesh.visible),
        litCandles: it.candles.filter(c => c.lit || c.mesh.visible).length,
        doors: g.world.doors.list.map(d => [d.closed, d.broken, +d.angle.toFixed(2)]),
        doorGrid: g.world.doors.list.map(d => g.grid.isDoorClosed(d.cx, d.cz)),
        effigies: st.effigies.map(e => [e.freed, e.soft, +e.heat.toFixed(2), e.fig.slumpT < 0, e.it.active]), workersFreed: g.progress.workersFreed,
        storyNotes: st.notes.map(n => n.active && n.mesh.visible), examined: st.props.map(p => !!p.it?.examined),
        lamps: ls.lamps.map(l => (l.pattern === 'dead' || l.doomed) ? 0 : 1), decayed: g.lampDecay.decayed,
        sanity: +g.sanity.toFixed(2),
        phase: ph.phase, blend: +ph.blend.toFixed(2), uPhase: g.enemy.meltU.uPhase.value, extraArms: ph.extraMesh.visible, crown: ph.crown.visible, speedMod: g.enemy.brain.mods.speed,
        scares: { done: { ...sc.done }, bursts: sc.bursts, armed: sc.apparitionArmed, world: { ...g.world.scaresDone } },
        trails: g.enemy.trails.count,
        fuses: g.progress.fuses, notesRead: g.progress.notesRead,
      };
    };
  });
  await page.waitForTimeout(800);
  const reg = await page.evaluate(() => window.__game.debug.saves().registered);
  console.log('providers', reg.join(','));
  check(['items', 'doors', 'story', 'lamps', 'sanity', 'enemyPhase', 'scares', 'trails'].every(k => reg.includes(k)), 'all save providers registered');

  // ---- state before the save (not defaults, so restore must bring back real values)
  await page.evaluate(async () => {
    const g = window.__game, d = g.debug;
    d.items.give(2, 2, false); d.items.takeNearest('lantern'); d.items.setCharge(0.6);
    g.story.effigies[0].heat = 0.5;
    g.world.doors.breakDoor(g.world.doors.list[1]);
    d.lampDecay(2);
    d.setSanity(0.7);
    await new Promise(r => setTimeout(r, 400));
  });
  const uses = await page.evaluate(() => window.__game.debug.level.usePress(0));
  const S = await page.evaluate(() => window.__gather());
  const saved = await page.evaluate(() => window.__game.debug.saves().saved);
  check(uses === 2 && saved.length >= 8, `pressed into the wax (uses left ${uses}, systems saved: ${saved.join(',')})`);
  const before = await page.evaluate(() => ({ deaths: window.__game.achievements.data.stats.deaths }));

  // ---- change everything
  await page.evaluate(async () => {
    const g = window.__game, d = g.debug, it = g.items;
    it.inv.candles = 0; d.items.takeNearest('candle'); d.items.takeNearest('bottle');
    d.items.give(3, 4, false); d.items.setCharge(0.1); d.items.lantern(true); d.items.placeCandle();
    d.door(0, 'toggle'); g.world.doors.breakDoor(g.world.doors.list[2]);
    d.freeWorkers(2); g.story.effigies[2].heat = 1; g.story.effigies[2].soft = true;
    g.story.notes[0].interact(); g.ui.hideNote(); g.setState('playing');
    g.story.props[0].it.interact();
    d.lampDecay(3);
    d.setSanity(0.1);
    d.giveFuses(3);                     // natural phase-2 trigger, scripted glimpse/slam
    d.enemyPhase(true); const ph = g.enemy.phase; ph.t = Math.max(ph.t, 2.9); ph.update(0.1); ph.applyMods(g.enemy.brain.mods); ph.animate(); // (a disabled enemy skips these)
    const sc = g.world.scares; sc.done.knock = true; sc.bursts = 2; sc.apparitionArmed = true;
    for (let i = 0; i < 6; i++) g.enemy.trails.spawn(10 + i, 10, 0.3);
    await new Promise(r => setTimeout(r, 1500)); // let doors swing, lamps pop, phase visuals pose
  });
  const C = await page.evaluate(() => window.__gather());
  const changed = Object.keys(S).filter(k => !eq(S[k], C[k]));
  console.log('changed:', changed.join(','));
  check(['inv', 'charge', 'lanternOn', 'pickups', 'doors', 'effigies', 'storyNotes', 'examined', 'lamps', 'sanity', 'phase', 'scares', 'trails', 'fuses'].every(k => changed.includes(k)), 'every system changed after the save');
  check(C.phase === 2 && C.extraArms && C.uPhase === 1, `enemy is in phase 2 (extra arms ${C.extraArms}, uPhase ${C.uPhase})`);

  // ---- die and return to the press
  await page.evaluate(() => window.__game.lose('test'));
  await page.waitForTimeout(600);
  const dead = await page.evaluate(() => ({ state: window.__game.state, elapsed: window.__game.time.elapsed, btn: document.getElementById('btn-press')?.style.display }));
  check(dead.state === 'dead' && dead.btn === '', 'dead, "Return to the wax press" offered');
  const R = await page.evaluate(() => { const ok = window.__game.debug.level.restore(); return { ok, ...window.__gather() }; });
  check(R.ok, 'restore() ran');
  for (const k of Object.keys(S)) {
    if (k === 'sanity' || k === 'charge') { check(Math.abs(R[k] - S[k]) < 0.02, `${k}: ${S[k]} -> ${C[k]} -> ${R[k]}`); continue; }
    check(eq(R[k], S[k]), `${k} restored` + (eq(R[k], S[k]) ? '' : `  saved ${JSON.stringify(S[k])} got ${JSON.stringify(R[k])}`));
  }
  check(R.doors.every((d, i) => d[0] === R.doorGrid[i]), 'grid door flags match the doors');
  check(R.phase === 1 && !R.extraArms && !R.crown && R.uPhase === 0 && R.speedMod < C.speedMod, 'phase 1 look and mods are back');
  await page.waitForTimeout(1200);
  const after = await page.evaluate(() => { const g = window.__game; return { state: g.state, deaths: g.achievements.data.stats.deaths, elapsed: g.time.elapsed, extra: g.enemy.phase.extraMesh.visible, trails: g.enemy.trails.count, lamps: window.__gather().lamps }; });
  check(after.state === 'playing', 'playing again');
  check(after.deaths === before.deaths + 1, `achievement death counter not rolled back (${before.deaths} -> ${after.deaths})`);
  check(after.elapsed >= dead.elapsed, `run timer keeps counting (${dead.elapsed.toFixed(1)} -> ${after.elapsed.toFixed(1)})`);
  check(!after.extra && after.trails === 0 && eq(after.lamps, S.lamps), 'still consistent a second later (no phase-2 arms, no trails, same lamps)');
  await page.screenshot({ path: out + '-restored.png' });
} catch (e) { console.log('FAIL exception', e); fail++; }
console.log(errors.join('\n') || 'no console errors');
if (errors.length) fail++;
await browser.close();
console.log(fail ? `${fail} FAILED` : 'ALL OK');
process.exit(fail ? 1 : 0);
