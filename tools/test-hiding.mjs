// Hiding features check: (1) brain rules in node (breath / gasp / table entry / vents), (2) in-browser run of
// breath holding, tables, vent crawl, camera-shake setting. Usage:
//   node tools/test-hiding.mjs http://localhost:8080/?debug=1 /tmp/hiding
import { chromium } from 'playwright';
import { Grid } from '../src/core/grid.js';
import { Brain } from '../src/enemy/brain.js';
import { pickVents, pickTables } from '../src/world/hidePlacement.js';

const url = process.argv[2] || 'http://localhost:8080/?debug=1';
const shots = process.argv[3] || '/tmp/hiding';
let fails = 0;
const check = (ok, msg) => { console.log((ok ? 'ok   ' : 'FAIL ') + msg); if (!ok) fails++; };

// ---------------------------------------------------------------- 1. pure logic
{
  const grid = new Grid();
  const vents = pickVents(grid), tables = pickTables(grid, { avoid: vents.flatMap(v => [v.a, v.b]) });
  check(vents.length === 2 && tables.length >= 3, `placement: ${vents.length} vent pairs, ${tables.length} tables`);
  const mk = (seed) => {
    let a = seed * 9973 >>> 0; // mulberry32
    const rng = () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), a | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const spot = { position: { x: 49.5, z: 25.5 }, facing: { x: 1, z: 0 } };
    const player = { position: { x: 49.5, z: 25.5 }, eye: { x: 49.5, y: 1.6, z: 25.5 }, forward: { x: 1, y: 0, z: 0 }, isHidden: true, hiddenIn: spot, breathHeld: false, noise: 0, flashlightOn: false };
    const events = { emit() {} };
    const game = { grid, player, events, state: 'playing', lose() {} };
    const b = new Brain(game, { x: 51.1, z: 25.5 }, { rng }); b.grace = 0;
    return { b, player, spot };
  };
  // standing at your spot while you breathe: it hears you sooner or later; holding: never
  const hear = (held) => {
    let n = 0;
    for (let k = 0; k < 40; k++) {
      const { b, player } = mk(k + 1); player.breathHeld = held;
      b.setState('search'); b.searchT = 99; b.lookTime = 5; b.searchPoint = { x: 51.1, z: 25.5, locker: player.hiddenIn };
      for (let i = 0; i < 180; i++) { b.update(1 / 60); if (b.lockerKill) { n++; break; } }
    }
    return n;
  };
  const nb = hear(false), nh = hear(true);
  check(nb > 5 && nh === 0, `breathing heard at the spot in 3 s: ${nb}/40 breathing, ${nh}/40 holding`);
  { // gasp close by gives the spot away
    const { b, player } = mk(3);
    b.onNoise({ x: player.position.x, z: player.position.z, radius: 12, source: 'gasp' });
    check(b.state === 'chase' && b.lockerKill === player.hiddenIn, 'close gasp -> chase + pulls you out');
  }
  { // vents: no reach, no locker kill, crawl noise only draws it
    const { b, player, spot } = mk(4); spot.noReach = true; b.setState('chase'); b.lastChaseLosT = b.t;
    b.onHide({ hidden: true, locker: spot });
    check(!b.lockerKill, 'vent entered mid-chase: it cannot follow');
    b.setState('patrol');
    b.onNoise({ x: player.position.x, z: player.position.z, radius: 9, source: 'vent' });
    check(b.state === 'patrol' && b.awareness > 0 && !b.stimPlayer, 'vent crawl noise is heard (draws it, no chase)');
  }
  { // table: crawling in while it faces you
    const { b, spot } = mk(5); spot.kind = 'table'; b.setState('search');
    b.pos.x = 43.5; b.pos.z = 25.5; b.yaw = Math.PI / 2; // facing +x, toward the spot
    b.onHide({ hidden: true, locker: spot });
    check(b.state === 'chase' && b.lockerKill === spot, 'table entered in its face -> caught');
    const o = mk(6); o.spot.kind = 'table'; o.b.setState('search'); o.b.pos.x = 25; o.b.pos.z = 30; o.b.yaw = -Math.PI / 2;
    o.b.onHide({ hidden: true, locker: o.spot });
    check(o.b.state === 'search' && !o.b.lockerKill, 'table entered behind its back -> hidden');
  }
}

// ---------------------------------------------------------------- 2. in the browser
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(`[${m.type()}] ${m.text()}`); });
  page.on('pageerror', e => errors.push('[pageerror] ' + e.message));
  await page.goto(url);
  await page.waitForFunction(() => window.__game, null, { timeout: 60000 });
  await page.evaluate(() => {
    const g = window.__game; g.start(); g.debug.enemyOff(); g.debug.god = true;
    g.__ev = { gasp: 0, vent: 0, msgs: [] };
    g.events.on('gasp', () => g.__ev.gasp++);
    g.events.on('noise', (n) => { if (n.source === 'vent') g.__ev.vent++; });
    g.events.on('message', (m) => g.__ev.msgs.push(m.text));
  });
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const info = () => ev(() => window.__game.debug.hideInfo());
  const wait = (ms) => page.waitForTimeout(ms);

  // breath hold in a locker
  check(await ev(() => window.__game.debug.hide('locker', 1)), 'hide in a locker');
  await wait(300);
  const hint = await ev(() => window.__game.__ev.msgs.join(' | '));
  check(/hold your breath/i.test(hint), 'first-hide breath hint shown');
  await page.keyboard.down('Space');
  await page.waitForFunction(() => window.__game.debug.hideInfo().stamina < 0.95, null, { timeout: 15000 }).catch(() => {}); // game time: slow machines need longer
  let i = await info();
  check(i.breathHeld && i.stamina < 0.95, `holding breath drains stamina (${i.stamina})`);
  const fx = await ev(() => ({ post: window.__game.post.hideTarget, muffle: window.__game.audio.breathing?.muffle.frequency.value }));
  check(fx.post > 1, `held-breath vignette (post.hideTarget ${fx.post}), muffle ${fx.muffle && Math.round(fx.muffle)} Hz`);
  await ev(() => { window.__game.player.stamina = 0.05; });
  await page.waitForFunction(() => window.__game.__ev.gasp > 0, null, { timeout: 15000 }).catch(() => {});
  i = await info();
  check(!i.breathHeld && i.exhausted && (await ev(() => window.__game.__ev.gasp)) === 1, 'ran out -> gasp, exhausted');
  await page.keyboard.up('Space');
  await page.screenshot({ path: shots + '-locker.png' });

  // table: refused with light on, OK with it off, light on throws you out
  await ev(() => { const g = window.__game; g.debug.hide('locker', 1); g.player.hideCooldown = 0; g.player.exitLocker(); g.player.stamina = 1; g.player.exhausted = false; if (!g.player.flashlightOn) g.player.toggleFlashlight(); });
  const tb = await ev(() => { const g = window.__game, t = g.world.hideSpots.tables[0]; t.interactable.interact(); return g.player.isHidden; });
  check(!tb, 'table refused with the flashlight on');
  check(await ev(() => window.__game.debug.hide('table', 0)), 'crawl under a table (light off)');
  await wait(900); await page.waitForFunction(() => window.__game.camera.position.y < 0.7, null, { timeout: 4000 }).catch(() => {}); // game time runs behind the clock on a slow renderer
  const eyeY = await ev(() => window.__game.camera.position.y);
  check(eyeY < 0.7, `camera at floor height under the table (${eyeY.toFixed(2)})`);
  await page.screenshot({ path: shots + '-table.png' });
  await ev(() => { window.__game.player.hideCooldown = 0; window.__game.player.toggleFlashlight(); });
  await wait(200);
  check(!(await info()).hidden, 'switching the light on under a table gives you away (out)');
  await ev(() => { const p = window.__game.player; p.yaw += Math.PI; p.pitch = -0.45; });
  await wait(300);
  await page.screenshot({ path: shots + '-table-out.png' });

  // vent crawl A -> B
  check(await ev(() => window.__game.debug.hide('vent', 0)), 'enter a vent');
  await wait(700);
  await page.screenshot({ path: shots + '-vent.png' });
  const v = await info();
  const len = v.vents[0].len;
  await page.keyboard.down('KeyW');
  await page.waitForFunction(() => !window.__game.player.isHidden, null, { timeout: Math.ceil(len / 0.85 * 1000) * 8 + 5000 }).catch(() => {});
  await page.keyboard.up('KeyW');
  const after = await info();
  const b = v.vents[0].b, a = v.vents[0].a;
  const dB = Math.hypot(after.x - b[0], after.z - b[2]), dA = Math.hypot(after.x - a[0], after.z - a[2]);
  check(!after.hidden && dB < dA && (await ev(() => window.__game.__ev.vent)) > 0, `crawled through to the paired vent (to B ${dB.toFixed(1)} m, crawl noises ${await ev(() => window.__game.__ev.vent)})`);
  // look back at the grate we came out of
  await ev(() => { const p = window.__game.player; p.yaw += Math.PI; p.pitch = -0.35; });
  await wait(300);
  await page.screenshot({ path: shots + '-grate.png' });

  // camera shake setting
  await ev(() => { const g = window.__game; g.fear = 1; g.settings.set('cameraShake', 0); });
  await wait(200);
  const z = await ev(() => { const o = window.__game.player.camFx.out; return Math.abs(o.pitch) + Math.abs(o.yaw) + Math.abs(o.roll) + Math.abs(o.y); });
  const saved = await ev(() => JSON.parse(localStorage.getItem('tallow.settings.v1')).cameraShake);
  check(z === 0 && saved === 0, 'camera shake 0% -> no procedural motion, saved');
  await ev(() => window.__game.settings.set('cameraShake', 1));
  await wait(200);
  const nz = await ev(() => { const o = window.__game.player.camFx.out; return Math.abs(o.pitch) + Math.abs(o.yaw) + Math.abs(o.roll); });
  check(nz > 0, 'camera shake 100% with fear -> tremor');
  const fps = await ev(() => window.__game.fps);
  console.log('fps (swiftshader):', Math.round(fps));
  check(errors.length === 0, 'no console errors' + (errors.length ? ':\n' + errors.join('\n') : ''));
} finally {
  await browser.close();
}
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
