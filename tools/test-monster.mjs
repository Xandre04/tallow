// Tallow Man look + rig check: screenshots under the flashlight (idle 3 m / 10 m, chase, listening, phase 2, death)
// and checks that the rig API other modules use is intact.
// node tools/test-monster.mjs http://localhost:8208/?debug=1 /tmp/monster/shot
import { chromium } from 'playwright';
import { statSync } from 'node:fs';
const url = process.argv[2] || 'http://localhost:8080/?debug=1';
const out = process.argv[3] || '/tmp/monster';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const errors = [];
page.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/GPU stall due to ReadPixels/.test(m.text())) errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', e => errors.push('[pageerror] ' + e.message));
const fails = [];
const check = (ok, what) => { console.log((ok ? 'ok   ' : 'FAIL ') + what); if (!ok) fails.push(what); };
const ev = (fn, arg) => page.evaluate(fn, arg);
const gameWait = (s) => ev((s) => new Promise((res) => { const t0 = performance.now(); const f = () => (performance.now() - t0 >= s * 1000 ? res() : setTimeout(f, 50)); f(); }), s);

try {
  const kb = statSync(new URL('../assets/models/tallow.glb', import.meta.url)).size / 1024;
  check(kb < 4608, `tallow.glb is ${kb.toFixed(0)} KB (< 4608)`);
  await page.goto(url);
  await page.waitForFunction(() => window.__game?.debug, null, { timeout: 60000 });
  await ev(() => { const g = window.__game; g.start(); g.debug.skipIntro?.(); g.debug.god = true; });
  await page.waitForFunction(() => window.__game.enemy?.model, null, { timeout: 30000 });
  const rig = await ev(() => {
    const m = window.__game.enemy.model;
    return { tris: m.triangles, bones: m.body.skeleton.bones.length, arms: m.arms.length, legs: m.legs.length,
      ok: !!(m.hips && m.chest && m.neck && m.head && m.jaw && m.flames && m.flameMat && m.material.userData.uniforms),
      sculpted: !!window.__game.enemy.model.constructor.assets?.geometry, flames: m.flameCount };
  });
  check(rig.ok && rig.bones === 17 && rig.arms === 2 && rig.legs === 2, `rig API intact ${JSON.stringify(rig)}`);
  check(rig.sculpted, 'sculpted body loaded from tallow.glb');
  check(rig.tris < 45000, `triangles ${rig.tris} < 45000`);
  const side = { yaw: Math.PI / 2, pitch: 0.1 };
  const shots = [
    ['face-2m', 2, { alert: 0 }, { pitch: 0.62 }], ['idle-3m', 3, { alert: 0 }, { pitch: 0.22 }], ['idle-10m', 10, { alert: 0 }], ['listen-3m', 3, { sniff: true, alert: 0.5 }, { pitch: 0.15 }],
    ['stalk-6m', 6, { speed: 1.6, alert: 0 }], ['stalk-side-5m', 5, { speed: 1.6, alert: 0 }, side],
    ['chase-4m', 4, { speed: 4.1, alert: 1, armsUp: 1 }], ['chase-side-5m', 5, { speed: 4.1, alert: 1, armsUp: 1 }, side],
  ];
  for (const [name, d, a, o] of shots) {
    const r = await ev(([d, a, o]) => window.__game.debug.monsterView(d, a, o), [d, a, o || {}]);
    if (!r) { check(false, 'found a corridor for ' + name); continue; }
    await gameWait(name.startsWith('chase') ? 1.3 : 1.6);
    await page.screenshot({ path: `${out}-${name}.png` });
    const top = await ev(() => window.__game.debug.monsterTop?.());
    if (top !== undefined) check(top < 3.1, `${name}: crown flames top ${top.toFixed(2)} m under the 3.2 m ceiling`);
  }
  // planted feet stay where they were put down while the body moves over them
  for (const [name, speed, turn, alert] of [['walking', 1.6, 0, 0], ['turning', 0, 1.5, 0], ['running', 4.1, 0, 1]]) {
    const skate = await ev(([speed, turn, alert]) => {
      const g = window.__game; g.debug.monsterView(8, {}); g.debug.monsterViewStop();
      const e = g.enemy, m = e.model, V = m.head.position.clone(), dt = 1 / 60; e.enabled = false;
      let sum = 0, n = 0, prev = null;
      for (let i = 0; i < 360; i++) {
        const y = e.brain.yaw += turn * dt; e.position.x += Math.sin(y) * speed * dt; e.position.z += Math.cos(y) * speed * dt;
        const a = { speed, sniff: false, armsUp: alert, alert, reach: false, death: 0 };
        e.readMotion(dt, a); m.update(dt, a); e.syncMesh(); m.root.updateMatrixWorld(true);
        const f = m.legs.map((l) => l.ft.localToWorld(V.clone().set(0, -0.045, 0.09)));
        if (i > 120) m.gait.feet.forEach((q, k) => { if (q.u < 0) { sum += Math.hypot(f[k].x - prev[k].x, f[k].z - prev[k].z) / dt; n++; } });
        prev = f;
      }
      e.enabled = true; return sum / n;
    }, [speed, turn, alert]);
    check(skate < Math.max(0.1, speed * 0.1), `${name}: planted feet skate ${skate.toFixed(2)} m/s`);
  }
  // hands rest on the floor instead of sinking into it
  for (const [name, anim] of [['listening', { sniff: true, alert: 0.5 }], ['searching', { sniff: true, alert: 0.5, speed: 2 }], ['running', { speed: 4.1, alert: 1, armsUp: 1 }]]) {
    const low = await ev((anim) => {
      const g = window.__game; g.debug.monsterView(8, {}); g.debug.monsterViewStop();
      const e = g.enemy, m = e.model, B = m.body, { skinIndex: I, skinWeight: W } = B.geometry.attributes, V = m.head.position.clone(); e.enabled = false;
      const wrists = m.arms.map((a) => B.skeleton.bones.indexOf(a.wr)), hand = [];
      for (let v = 0; v < I.count; v += 3) for (let j = 0; j < 4; j++) if (wrists.includes(I.getComponent(v, j)) && W.getComponent(v, j) > 0.5) hand.push(v);
      let low = 9;
      for (let i = 0; i < 480; i++) {
        m.update(1 / 60, { speed: 0, sniff: false, armsUp: 0, alert: 0, reach: false, death: 0, ...anim });
        if (i < 120 || i % 8) continue;
        e.syncMesh(); m.root.updateMatrixWorld(true); B.skeleton.update();
        for (const v of hand) low = Math.min(low, B.getVertexPosition(v, V).applyMatrix4(B.matrixWorld).y);
      }
      e.enabled = true; return low;
    }, anim);
    check(low > -0.03, `${name}: lowest fingertip ${low.toFixed(3)} m from the floor`);
  }
  const fps = await ev(() => window.__game.debug.info().fps);
  console.log('fps (SwiftShader, not representative):', fps);
  await ev(() => window.__game.debug.enemyPhase(true));
  await ev(() => window.__game.debug.monsterView(3.2, { alert: 1, armsUp: 1 }));
  await gameWait(1.5);
  await page.screenshot({ path: `${out}-phase2-3m.png` });
  const top2 = await ev(() => window.__game.debug.monsterTop());
  check(top2 < 3.1, `rearing in phase 2: top ${top2.toFixed(2)} m under the ceiling`);
  await ev(() => window.__game.debug.monsterViewStop());
  await gameWait(0.3);
  check(await ev(() => window.__game.enemy.enabled), 'monsterViewStop gives the monster back to its brain');
  // the real death frame: put it in front of the player and let it kill
  await ev(() => { const g = window.__game; g.debug.monsterView(1.75, {}); g.debug.monsterViewStop(); g.debug.god = false; g.lose('tallow'); });
  await gameWait(0.6);
  await page.screenshot({ path: `${out}-death.png` });
  check(await ev(() => window.__game.state === 'dead'), 'death frame plays');
} catch (e) { fails.push('exception ' + e.message); console.log(e); }
console.log(errors.join('\n') || 'no console errors');
if (errors.length) fails.push('console errors');
await browser.close();
console.log(fails.length ? `${fails.length} FAILED` : 'all ok');
process.exit(fails.length ? 1 : 0);
