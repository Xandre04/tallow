// In-page autoplay bot: drives the real player through the real input object (keys + E presses).
window.__bot = (function () {
  const g = window.__game, P = g.player, grid = g.grid, log = [];
  const t0 = performance.now();
  const L = (m) => { const s = (g.debug.manual ? g.time.elapsed : (performance.now() - t0) / 1000).toFixed(1) + 's ' + m; log.push(s); };
  for (const ev of ['pickup', 'fusesComplete', 'enemyState', 'enemySpotted', 'scare', 'playerDied', 'playerWon', 'hide', 'stateChanged', 'message'])
    g.events.on(ev, (p) => L(ev + ' ' + JSON.stringify(p, (k, v) => (k === 'locker' || k === 'settings') ? undefined : (typeof v === 'number' ? +v.toFixed(2) : v))));
  if (g.debug?.level) { g.debug.level.solveValves(); g.debug.level.enterCode(g.debug.level.info().code); } // the bot does not play the puzzles
  const bot = { log, mode: 'collect', evade: true, target: null, path: null, wp: 0, lastProg: 0, lastPos: { x: 0, z: 0 }, stuckT: 0, done: false, hideT: 0 };
  function pickTarget() {
    const w = g.world;
    let list = [...w.fuses, ...w.notes, ...w.batteries].filter(i => i.active);
    if (bot.onlyFuses) list = w.fuses.filter(i => i.active);
    if (!list.length) list = [w.exitInteractable];
    let best = null, bd = 1e9;
    for (const it of list) { const p = grid.findPath(P.position.x, P.position.z, it.position.x, it.position.z); if (!p) continue; let d = 0, a = P.position; for (const q of p) { d += Math.hypot(q.x - a.x, q.z - a.z); a = q; } if (d < bd) { bd = d; best = it; } }
    return best;
  }
  function setPath(x, z) { bot.path = grid.findPath(P.position.x, P.position.z, x, z) || []; bot.wp = 0; }
  function steer(dt) {
    const k = g.input.keys; k.delete('KeyW'); k.delete('ShiftLeft');
    if (!bot.path || bot.wp >= bot.path.length) return true;
    const q = bot.path[bot.wp]; const dx = q.x - P.position.x, dz = q.z - P.position.z;
    if (Math.hypot(dx, dz) < 0.5) { bot.wp++; return bot.wp >= bot.path.length; }
    const yaw = Math.atan2(-dx, -dz); let d = yaw - P.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
    P.yaw += d * Math.min(1, dt * 8); P.pitch *= 0.9;
    if (Math.abs(d) < 0.8) k.add('KeyW');
    if (P.motion?.vaultable() && P.motion.mode === 'ground' && Math.abs(d) < 0.5 && !P.exhausted) g.input.pressed.add('Space'); // over a barricade
    if (bot.sprint && P.stamina > 0.1) k.add('ShiftLeft');
    return false;
  }
  let last = performance.now(), noteT = 0, interactT = 0;
  function tick() {
    if (bot.done) return;
    requestAnimationFrame(tick);
    const now = performance.now(), dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (!g.debug.manual) think(dt); // in manual mode the caller runs bot.think(dt) before each game step
  }
  function think(dt) {
    if (bot.done) return;
    if (g.state === 'note') { noteT += dt; if (noteT > 1.0) { noteT = 0; g.debug.manual ? g.ui.hideNote() : g.events.emit('keydown', { code: 'KeyE' }); if (g.debug.manual && g.state === 'note') g.setState('playing'); } return; }
    if (g.state === 'dead' || g.state === 'won') { L('END ' + g.state); bot.done = true; g.input.keys.clear(); return; }
    if (g.state !== 'playing') return;
    const e = g.enemy;
    // doors: shove open a closed door the bot is walking into
    const fd = g.world.getInteractable(P.eye, P.forward); if (fd && fd.kind === 'door' && fd.door.closed && !P.isHidden) g.input.pressed.add('KeyE');
    // Evasion: when chased and close, kill the light, run away from it and hide in a locker if one is near.
    const closeSeen = e.distanceToPlayer < 9 && g.grid.hasLineOfSight(e.position.x, e.position.z, P.position.x, P.position.z);
    if (bot.evade && (e.state === 'chase' || closeSeen) && e.distanceToPlayer < 14 && bot.mode !== 'hide' && bot.mode !== 'hiding' && bot.mode !== 'flee') {
      if (P.flashlightOn) P.toggleFlashlight();
      let bestL = null, bd = 1e9;
      for (const lk of g.world.lockers) { const d = Math.hypot(lk.position.x - P.position.x, lk.position.z - P.position.z); const de = Math.hypot(lk.position.x - e.position.x, lk.position.z - e.position.z); if (d < bd && de > d + 3) { bd = d; bestL = lk; } }
      if (bestL && bd < 22) { bot.mode = 'hide'; bot.locker = bestL; const f = bestL.position.clone().addScaledVector(bestL.facing, 1.5); setPath(f.x, f.z); bot.sprint = true; L('bot: running to locker'); }
      else { const r = grid.randomWalkableNear(P.position.x * 2 - e.position.x, P.position.z * 2 - e.position.z, 6); if (r) { setPath(r.x, r.z); bot.sprint = true; bot.mode = 'flee'; L('bot: fleeing'); } }
    }
    if (bot.mode === 'hiding') {
      bot.hideT += dt; g.input.keys.clear();
      if (bot.hideT > 12 && (e.distanceToPlayer > 12 || bot.hideT > 40) && e.state !== 'chase') { P.exitLocker(); bot.mode = 'collect'; bot.target = null; L('bot: leaving locker'); }
      return;
    }
    const arrived = steer(dt);
    if (bot.mode === 'hide') {
      const seen = g.grid.hasLineOfSight(e.position.x, e.position.z, P.position.x, P.position.z) && e.distanceToPlayer < 16;
      if (seen && arrived) { const r = grid.randomWalkableNear(P.position.x * 2 - e.position.x, P.position.z * 2 - e.position.z, 8); if (r) { setPath(r.x, r.z); bot.mode = 'flee'; L('bot: seen near locker, fleeing'); } return; }
      if (!seen && (arrived || Math.hypot(bot.locker.position.x - P.position.x, bot.locker.position.z - P.position.z) < 1.9)) { P.enterLocker(bot.locker); bot.mode = 'hiding'; bot.hideT = 0; bot.sprint = false; L('bot: hid'); }
      return;
    }
    if (bot.mode === 'flee') { if (arrived) { bot.mode = 'collect'; bot.sprint = false; bot.target = null; if (!P.flashlightOn && P.battery > 0) P.toggleFlashlight(); } return; }
    // collect mode: sneak (crouch, light off) when it is within 24 m, otherwise walk with the light on
    const near = e.distanceToPlayer < 30 || (e.distanceToPlayer < 40 && g.grid.hasLineOfSight(e.position.x, e.position.z, P.position.x, P.position.z));
    if (near !== P.isCrouching) g.input.pressed.add('KeyC');
    if (near && P.flashlightOn) P.toggleFlashlight();
    if (!near && !P.flashlightOn && P.battery > 0.05 && e.state !== 'chase') P.toggleFlashlight();
    if (!bot.target || !bot.target.active) { bot.target = pickTarget(); if (!bot.target) return; setPath(bot.target.position.x, bot.target.position.z); L('bot: target ' + bot.target.kind + ' ' + (bot.target.id ?? '')); }
    const t = bot.target; const dist = Math.hypot(t.position.x - P.position.x, t.position.z - P.position.z);
    if (dist < 1.2 || arrived || (t.kind === 'exit' && dist < 3.0) || g.world.getInteractable(P.eye, P.forward) === t) {
      // aim at it and press E
      g.input.keys.delete('KeyW');
      const dx = t.position.x - P.eye.x, dy = t.position.y - P.eye.y, dz = t.position.z - P.eye.z;
      P.yaw = Math.atan2(-dx, -dz); P.pitch = Math.atan2(dy, Math.hypot(dx, dz));
      interactT += dt;
      if (interactT > 0.3) { interactT = 0; g.input.pressed.add('KeyE'); }
      if (arrived && dist > 2.4) { setPath(t.position.x, t.position.z); }
    }
    // stuck detection
    bot.stuckT += dt;
    if (bot.stuckT > 3) { const m = Math.hypot(P.position.x - bot.lastPos.x, P.position.z - bot.lastPos.z); if (m < 0.5 && dist >= 1.2) { L('bot: stuck at ' + JSON.stringify(grid.worldToCell(P.position.x, P.position.z)) + ', replanning'); setPath(t.position.x, t.position.z); } bot.stuckT = 0; bot.lastPos = { x: P.position.x, z: P.position.z }; }
  }
  bot.think = think;
  requestAnimationFrame(tick);
  return bot;
})();
