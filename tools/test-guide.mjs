// Guide check: tabbed How to play fits 1280x720 without scrolling and follows rebinding; settings rows for tips;
// first-time tips (pickup trigger, door proximity, once per profile in localStorage, blocked during a chase, reset);
// item HUD empty-state hint. Usage: node tools/test-guide.mjs http://localhost:8204/?debug=1 /tmp/guide
import { chromium } from 'playwright';
const url = process.argv[2] || 'http://localhost:8080/?debug=1';
const out = process.argv[3] || '/tmp/guide';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const fails = [];
const check = (ok, msg) => { console.log((ok ? 'ok   ' : 'FAIL ') + msg); if (!ok) fails.push(msg); };
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await page.addInitScript(() => { if (!sessionStorage.getItem('guideInit')) { sessionStorage.setItem('guideInit', '1'); localStorage.clear(); localStorage.setItem('tallow.settings.v1', JSON.stringify({ quality: 'low', playIntro: false })); } });
  const errors = [];
  page.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/GPU stall due to ReadPixels/.test(m.text())) errors.push(`[${m.type()}] ${m.text()}`); });
  page.on('pageerror', e => errors.push('[pageerror] ' + e.message));
  await page.goto(url);
  await page.waitForFunction(() => window.__game?.debug?.tips, null, { timeout: 30000 });
  const ev = (fn, arg) => page.evaluate(fn, arg);

  // 1. How to play: five pages, each fits without scrolling at 1280x720
  await page.click('#btn-howto');
  await page.waitForTimeout(600);
  const pages = await ev(() => document.querySelectorAll('#screen-howto .guide-page').length);
  check(pages === 5, `how to play has 5 pages (${pages})`);
  for (let i = 0; i < pages; i++) {
    await page.keyboard.press(`Digit${i + 1}`);
    await page.waitForTimeout(350);
    const r = await ev(() => { const p = document.querySelector('#screen-howto .panel'); return { sh: p.scrollHeight, ch: p.clientHeight, on: document.querySelector('#screen-howto .guide-page.on')?.dataset.page }; });
    check(r.sh <= r.ch + 1 && +r.on === i, `page ${i + 1} shown and fits (${r.sh} <= ${r.ch})`);
    if (i === 0 || i === 4) await page.screenshot({ path: `${out}-howto${i + 1}.png` });
  }
  const keys = await ev(() => document.querySelectorAll('#screen-howto .keys dt').length);
  check(keys >= 10, `controls list still filled (${keys} rows)`);
  const before = await ev(() => document.querySelector('#screen-howto kbd[data-act="throw"]').textContent);
  await ev(() => window.__game.debug.controls.bindKey('throw', 0, 'KeyT'));
  const after = await ev(() => document.querySelector('#screen-howto kbd[data-act="throw"]').textContent);
  check(before === 'G' && after === 'T', `key names follow rebinding (${before} -> ${after})`);
  await page.keyboard.press('Escape');

  // 2. settings rows
  const set = await ev(() => ({ tips: document.getElementById('set-tips')?.checked, reset: !!document.getElementById('btn-reset-tips') }));
  check(set.tips === true && set.reset, 'settings: Gameplay tips on by default + Reset tips button');
  await page.click('#btn-settings'); await page.waitForTimeout(600);
  await page.screenshot({ path: `${out}-settings.png` });
  await page.keyboard.press('Escape');

  // 3. tips in play
  await ev(() => { const g = window.__game; g.start(); g.debug.enemyOff(); });
  const waitGame = async (s, until = '() => false') => {
    const t0 = await ev(() => window.__game.time.elapsed);
    await page.waitForFunction(([t, s, u]) => window.__game.time.elapsed >= t + s || (0, eval)(u)(), [t0, s, until], { timeout: 120000, polling: 100 });
  };
  await waitGame(6);
  const hint = await ev(() => { const h = document.getElementById('hud-items-hint'); return h?.classList.contains('on') && getComputedStyle(h, '::before').content === 'none'; });
  check(hint, 'item HUD empty-state hint shows early in the run');
  // pickup trigger -> tip with the rebound key, saved in localStorage
  await ev(() => window.__game.events.emit('pickup', { kind: 'bottle' }));
  await waitGame(10, "() => window.__game.debug.tips.info().shown.includes('bottle')");
  const sub = await ev(() => document.getElementById('hud-subtitle').textContent);
  const store = await ev(() => JSON.parse(localStorage.getItem('tallow.tips.v1') || '[]'));
  check(sub.includes('[T]') && store.includes('bottle'), `bottle tip shown with current key and saved: "${sub}"`);
  await ev(() => window.__game.debug.controls.resetBindings());
  // a second trigger does nothing (seen)
  const again = await ev(() => window.__game.debug.tips.trigger('bottle'));
  check(again === false, 'seen tip is not queued again');
  // blocked during a chase
  const chase = await ev(() => { const g = window.__game; g.enemy.enabled = true; const b = g.enemy.brain, s = b.state; g.tips.quietT = 99; g.tips.lastShown = -99; b.state = 'chase'; const r = g.tips.blocked(); b.state = s; g.enemy.enabled = false; return r; });
  check(chase === 'chase', `tips blocked during chase (${chase})`);
  // door proximity: stand next to a door, face it
  const faced = await ev(() => {
    const g = window.__game, grid = g.grid;
    for (const d of g.debug.doors().doors) {
      if (d.broken) continue;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const x = d.cx + dx, z = d.cz + dz;
        if (!grid.isWalkable(x, z)) continue;
        for (const yaw of [Math.atan2(dx, dz), Math.atan2(-dx, -dz)]) {
          const w = grid.cellToWorld(d.cx, d.cz);
          g.player.position.set(w.x + dx * 1.3, 0, w.z + dz * 1.3); g.player.yaw = yaw; g.player.pitch = 0;
          g.player.update(0.016);
          const it = g.world.getInteractable(g.player.eye, g.player.forward);
          if (it?.kind === 'door') return true;
        }
      }
    }
    return false;
  });
  check(faced, 'found a spot facing a door');
  await waitGame(15, "() => window.__game.debug.tips.info().shown.includes('door')");
  const info = await ev(() => window.__game.debug.tips.info());
  check(info.shown.includes('door'), `door tip shown on approach (${JSON.stringify(info)})`);
  await page.screenshot({ path: `${out}-tip.png` });
  // reset
  await ev(() => window.__game.debug.tips.reset());
  check((await ev(() => JSON.parse(localStorage.getItem('tallow.tips.v1')).length)) === 0, 'Reset tips clears the store');

  console.log(errors.join('\n') || 'no console errors');
  if (errors.length) fails.push('console errors');
} catch (e) { console.error(e); fails.push(String(e)); }
await browser.close();
console.log(fails.length ? `${fails.length} FAILED` : 'ALL OK');
process.exit(fails.length ? 1 : 0);
