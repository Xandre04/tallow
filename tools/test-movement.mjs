// Movement and fighting, stepped in exact game time: planted feet, jump, vault and its hand, slide, wall kick, hand on
// the wall, blows and the ragdoll, the Tallow Man's leap, climbing and hand on the wall.
// Usage: node tools/test-movement.mjs http://localhost:8080/?debug=1
import { chromium } from 'playwright';
const url = process.argv[2] || 'http://localhost:8080/?debug=1';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 320, height: 200 } });
const errors = []; let fails = 0;
page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !/ReadPixels/.test(m.text())) errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(e.message));
const check = (n, ok, x) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${n}  ${JSON.stringify(x)}`); if (!ok) fails++; };
await page.addInitScript(() => localStorage.setItem('tallow.settings.v1', JSON.stringify({ quality: 'low', playIntro: false, tips: false, calibrated: true })));
await page.goto(url); await page.waitForFunction(() => window.__game?.debug && window.__game.player.body.ready, null, { timeout: 90000 });

const r = await page.evaluate(() => {
  const g = window.__game, T = g.THREE, P = g.player, E = g.enemy, B = E.brain, M = P.motion, k = g.input.keys, out = {}, F = Math.PI / 2;
  g.debug.manual = true; g.start(); g.debug.enemyOff(); g.debug.god = true; E.position.set(-50, 0, -50);
  const run = (n, f) => { for (let i = 0; i < n; i++) { P.stamina = Math.max(P.stamina, 0.9); g.step(1 / 60, false); if (f?.(i)) return i; } return n; };
  const press = (c) => g.input.pressed.add(c), go = (x, z, yaw) => { k.clear(); M.reset(); P.isCrouching = false; g.debug.teleport(x, z, yaw); P.pitch = 0; P.body.reset(); run(5); };
  const wrist = (a) => a.getWorldPosition(new T.Vector3());
  // ---- feet: the ankle of a planted, flat foot must not move
  for (const [name, keys] of [['walk', ['KeyW']], ['sprint', ['KeyW', 'ShiftLeft']]]) {
    go(12, 27, -F); keys.forEach((c) => k.add(c)); run(60); let slip = 0, short = 0, last = [null, null], both = 0;
    run(90, () => { P.gait.feet.forEach((f, i) => { const w = wrist(P.body.legs[i].ft), flat = f.u < 0 && Math.abs(f.pitch) < 0.002; if (flat && last[i]) slip = Math.max(slip, Math.hypot(w.x - last[i].x, w.z - last[i].z) * 60); last[i] = flat ? w : null; }); if (P.gait.feet.every((f) => f.u >= 0)) both++; });
    out[name] = { slip: +slip.toFixed(3), speed: +P.speed.toFixed(2), airborneFrames: both };
  }
  // ---- jump
  go(12, 27, -F); k.add('KeyW'); run(40); press('Space'); let top = 0, hang = 0, load = 0, air = 0; run(100, () => { if (M.loadT >= 0) load++; if (M.mode === 'air') { air++; if (Math.abs(M.vy) < 1) hang++; } top = Math.max(top, M.height); });
  out.jump = { load, air, hang, top: +top.toFixed(2), end: M.mode, h: M.height };
  // ---- vault, with the palm on the top
  const b = g.world.barricades.list.find((o) => o.cell.x === 9) || g.world.barricades.list[0];
  go(b.cell.x - 3, b.cell.z, -F); k.add('KeyW'); k.add('ShiftLeft'); run(200, () => !!M.vaultable()); press('Space'); let near = 9, drift = 0, p0 = null, max = 0;
  run(60, () => { if (M.mode === 'vault') { max = Math.max(max, M.height); if (P.body.hands[0].src === 'plant') near = Math.min(near, wrist(P.body.arms[0].ha).distanceTo(P.body.hands[0].pos)); if (p0) drift = Math.max(drift, p0.distanceTo(P.body.hands[0].contact)); p0 = P.body.hands[0].contact.clone(); } });
  out.vault = { over: P.position.x > b.x + 0.5, near: +near.toFixed(3), drift: +drift.toFixed(4) };
  go(b.cell.x - 1, b.cell.z, -F); k.add('KeyW'); run(120); out.blocked = +(b.x - P.position.x).toFixed(2);
  // ---- slide, wall kick
  go(12, 27, -F); k.add('KeyW'); k.add('ShiftLeft'); run(60); press('KeyC'); run(20); out.slide = { mode: M.mode, eye: +P.eyeHeight.toFixed(2) }; run(60); out.slide.end = M.mode;
  go(14, 27, -F - 0.45); k.add('KeyW'); k.add('ShiftLeft'); run(8); press('Space'); run(60, () => { press('Space'); return M.kicks > 0; }); const z0 = P.position.z; run(20); out.kick = { kicks: M.kicks, away: +(z0 - P.position.z).toFixed(2) };
  // ---- a hand on the wall
  go(20, 27, F); P.position.z = 83.55; k.add('KeyW'); let touch = 9, held = 0; run(90, () => { const h = P.body.hands[0]; if (h.src === 'wall') { held++; touch = Math.min(touch, wrist(P.body.arms[0].ha).distanceTo(h.pos)); } });
  out.wall = { held, touch: +touch.toFixed(3) };
  // ---- blows: left, right, shove
  go(14, 27, -F); g.debug.enemyOn(); B.grace = 0; const put = (x, z, yaw) => { E.position.set(x, 0, z); B.yaw = yaw; B.path = null; E._last = null; E.moves.reset(); B.killed = false; };
  put(P.position.x + 1.9, 82.5, -F); B.setState('patrol'); run(5, () => { B.hold = 0.2; }); const hits = [], nan = () => E.body.bones.some((o) => !Number.isFinite(o.quaternion.x + o.position.y));
  let len = 0; E.moves.cd = 99;
  for (let n = 0; n < 4; n++) { const d0 = E.distanceToPlayer, s0 = E.moves.stats.struck; press('Mouse0'); let lost = 0; run(n === 2 ? 60 : 30, () => { lost = Math.max(lost, E.body.strengthLost()); if (E.body.on) E.body.links.forEach(([a, c], i) => { len = Math.max(len, Math.abs(E.body.P[a].x.distanceTo(E.body.P[c].x) / E.body.len[i] - 1)); }); }); hits.push({ struck: E.moves.stats.struck - s0, lost: +lost.toFixed(2), moved: +(E.distanceToPlayer - d0).toFixed(2) }); if (n === 2) put2(); }
  function put2() { E.position.set(P.position.x + 1.9, 0, 82.5); B.hold = 1; P.melee.next = 0; run(2); }
  out.fight = { hits, state: B.state, brace: E.moves.brace > 0, stretch: +len.toFixed(3), nan: nan() };
  // ---- useless: straight calls, then a real chase with and without blows
  const at = P.eye.clone(), push = at.clone().set(8, 0.6, 0); E.moves.reset(); B.hold = 0; B.killCd = 0; const n0 = E.moves.stats.struck;
  for (const kind of ['left', 'right', 'shove']) E.struck(at, push, {}, kind);
  out.useless = { struck: E.moves.stats.struck - n0, hold: B.hold, killCd: B.killCd, kick: E.moves.kick.length(), brace: E.moves.brace };
  const race = (blows) => { k.clear(); run(120, () => { B.hold = 1; B.killCd = 9; }); g.debug.teleport(14, 27, -F); P.stamina = 1; P.melee.stop(); put(P.position.x + 4.5, 82.5, -F); E.moves.cd = 99; B.setState('chase'); B.awareness = 1; B.hold = 0; B.killCd = 0; const m0 = P.melee.stats.landed, x = P.position.x, z = P.position.z; let f = 0;
    for (; f < 240 && Math.hypot(E.position.x - x, E.position.z - z) > 1.25; f++) { if (blows) press('Mouse0'); P.position.x = x; P.position.z = z; B.noteDetect(x, z); run(1); } return [f, P.melee.stats.landed - m0]; };
  const calm = race(false), hit = race(true); out.race = { calm: calm[0], hit: hit[0], landed: hit[1] };
  E.moves.reset(); B.hold = 0; E.struck(at, push, { stop: 0.7 }, 'bottle'); out.bottle = { hold: B.hold, brace: E.moves.brace > 0 };
  B.hold = 6; k.clear(); run(240); out.recover = { on: E.body.on, nan: nan() };
  // ---- leap at someone who stands still, and at someone who steps aside
  const chase = () => { B.setState('chase'); B.awareness = 1; B.killCd = 99; E.moves.cd = 0; B.hold = 0; return run(420, () => { B.awareness = 1; B.killCd = 99; B.noteDetect(P.position.x, P.position.z); return E.moves.mode === 'air'; }); };
  go(30, 27, F); put(78, 82.5, F); let lift = 0; const w = chase(); run(60, () => { lift = Math.max(lift, E.moves.lift); return E.moves.mode === 'land'; }); out.leap = { wait: w, lift: +lift.toFixed(2), mode: E.moves.mode, at: +E.distanceToPlayer.toFixed(2) };
  // ---- climbing: slower on the way over, feet on top and never inside
  g.debug.teleport(36, 27, F); const tgt = { x: b.x + 9, z: b.z }; put(b.x - 3, b.z, F); B.setState('patrol'); B.sense = () => ({ gain: 0, detected: false, instant: false }); B.awareness = 0; E.moves.cd = 99; let slow = 9, inside = 0, high = 0;
  run(420, () => { B.goal = tgt; B.pause = 0; B.awareness = 0; if (E.moves.near > 0.9) slow = Math.min(slow, B.speed); for (const l of E.body.legs) { const f = wrist(l.ft), h = g.world.barricades.heightAt(f.x, f.z, -0.05); if (h) { inside = Math.max(inside, h - f.y); high = Math.max(high, f.y); } } return E.position.x > b.x + 1.5; });
  out.climb = { over: E.position.x > b.x + 1.4, slow: +slow.toFixed(2), inside: +inside.toFixed(2), high: +high.toFixed(2) };
  // ---- his palm on the wall
  put(39, 82.7, F); E.model.time = 0; let on = 0, off = 9; run(900, () => { B.goal = { x: 38 * 3, z: 82.9 }; B.pause = 0; const i = E.moves.touch.findIndex((t) => t?.at); if (i >= 0) { on++; off = Math.min(off, wrist(E.model.arms[i].wr).distanceTo(E.moves.touch[i].at)); } return on > 150; }); out.palm = { on, off: +off.toFixed(3), x: +E.position.x.toFixed(1), z: +E.position.z.toFixed(2), run: +E.model.runBlend.toFixed(2), arm: +E.model.armBlend.toFixed(2), sniff: +E.model.sniffBlend.toFixed(2), state: B.state, mode: E.moves.mode, speed: +B.speed.toFixed(2) };
  out.nan = nan() || !Number.isFinite(g.camera.position.x + g.camera.quaternion.x);
  return out;
});
check('planted feet do not slide, walking', r.walk.slip < 0.06 && r.walk.speed > 2.5, r.walk);
check('planted feet do not slide, sprinting; both feet leave the floor', r.sprint.slip < 0.12 && r.sprint.speed > 4.8 && r.sprint.airborneFrames > 10, r.sprint);
check('jump loads, hangs and lands', r.jump.load >= 3 && r.jump.top > 0.4 && r.jump.top < 0.8 && r.jump.hang > 14 && r.jump.end === 'ground' && r.jump.h === 0, r.jump);
check('vault goes over, palm on the bench and still', r.vault.over && r.vault.near < 0.05 && r.vault.drift < 0.002, r.vault);
check('without a jump the bench blocks the way', r.blocked > 0.5, r.blocked);
check('slide goes low and ends', r.slide.mode === 'slide' && r.slide.eye < 1 && r.slide.end !== 'slide', r.slide);
check('wall kick throws you off the wall', r.kick.kicks > 0 && r.kick.away > 0.3, r.kick);
check('hand finds the wall', r.wall.held > 40 && r.wall.touch < 0.03, r.wall);
const [h1, h2, h3, h4] = r.fight.hits;
check('left, right and shove land', h1.struck && h2.struck && h3.struck && h4.struck, r.fight.hits);
check('blows are useless: not stopped, not moved, still able to kill', r.useless.struck === 3 && r.useless.hold <= 0 && r.useless.killCd <= 0 && r.useless.kick === 0 && r.useless.brace <= 0, r.useless);
check('a chase through blows gets to you as fast as without', r.race.hit > 0 && r.race.landed > 0 && r.race.hit <= r.race.calm + 2, r.race);
check('a bottle still rocks him', r.bottle.hold > 0.4 && r.bottle.brace, r.bottle);
check('being hit starts a chase', r.fight.state === 'chase', r.fight.state);
check('ragdoll limbs keep their length', r.fight.stretch < 0.15 && !r.fight.nan, r.fight.stretch);
check('ragdoll goes back to sleep', !r.recover.on && !r.recover.nan, r.recover);
check('he leaps and lands on you if you stand still', r.leap.lift > 0.6 && r.leap.mode === 'land' && r.leap.at < 1.3, r.leap);
check('he climbs the bench, slower, on top of it', r.climb.over && r.climb.slow < 1 && r.climb.inside < 0.1 && r.climb.high > 0.9, r.climb);
check('his palm rests on the wall', r.palm.on > 40 && r.palm.off < 0.02, r.palm);
check('no NaN', !r.nan, r.nan);
check('no console errors', !errors.length, [...new Set(errors)].slice(0, 4));
await browser.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
