// Debug hooks, enabled with ?debug=1. Used by the automated play-through tests.
import * as actions from './actions.js';
import { monsterView, monsterViewStop, monsterTop } from '../enemy/monsterDebug.js';
export function installDebug(game) {
  if (!game.debugMode) return;
  const { grid } = game;
  game.debug = {
    god: false,
    manual: false, // true = the page's own loop stands still and only step() moves the game (fast, exact tests)
    /** Run `seconds` of game time right now in `dt` steps; draws only the last frame (draw = false: none). */
    step(seconds, dt = 1 / 30, draw = true) { const n = Math.max(1, Math.round(seconds / dt)); for (let i = 0; i < n; i++) game.step(dt, draw && i === n - 1); return game.state; },
    teleport(cx, cz, yaw) {
      const w = grid.cellToWorld(cx, cz);
      game.player.position.set(w.x, 0, w.z);
      if (yaw !== undefined) game.player.yaw = yaw;
    },
    look(yaw, pitch = 0) { game.player.yaw = yaw; game.player.pitch = pitch; },
    giveFuses(n = 1) {
      // Collect real fuse pickups through the world so all side effects run.
      for (let i = 0; i < n; i++) {
        const f = game.world.debugTakeFuse?.();
        if (!f) break;
      }
      return game.progress.fuses;
    },
    scare(kind) { game.world.scares?.debugFire(kind); },
    level: game.level?.debug,
    saves() { return { registered: game.saves?.keys() || [], saved: Object.keys(game.level?.save?.systems || {}) }; }, // wax-press save providers (src/core/saves.js) // fuse layout, puzzles, wax press: see Level.makeDebug() in src/world/level.js
    enemyOff() { game.enemy.enabled = false; },
    enemyOn() { game.enemy.enabled = true; },
    hide(kind = 'locker', i = 0) { return game.world.hideSpots?.debugEnter(kind, i); }, // 'locker' | 'table' | 'vent'
    micLevel(db = null) { game.mic.fake = db; return game.mic && { db: game.mic.db, floor: game.mic.floor, loud: game.mic.loud }; },
    hideInfo() { return game.world.hideSpots?.debugInfo(); },
    holdBreath(on = true) { if (on) game.input.keys.add('Space'); else game.input.keys.delete('Space'); },
    doors() { return game.world.doors?.debugInfo(); },
    door(i, action = 'toggle', quiet = false) { return game.world.doors?.debugUse(i, action, quiet); },
    setDifficulty(id) { game.settings.set('difficulty', id); return { ...game.difficulty }; },
    enemyPhase(instant = true) { game.enemy.phase?.trigger(instant); return game.enemy.phase?.phase; },
    enemyInfo() { const e = game.enemy; return { phase: e.phase?.phase, blend: e.phase?.blend, busy: e.phase?.busy, melt: e.melt?.heat, mods: { ...e.brain.mods }, trails: e.trails?.info(), floor: game.world.getFloorType(e.position.x, e.position.z) }; },
    // monster look-dev: monsterView(dist, {speed, sniff, alert, armsUp, reach, death}, {pitch, yaw}), monsterViewStop()
    monsterView(dist, anim, opts) { return monsterView(game, dist, anim, opts); },
    monsterViewStop() { monsterViewStop(game); },
    monsterTop() { return monsterTop(game); },
    director(opts) { return game.enemy.director?.debug(opts); }, // pacing: {hunt|relief|drift|lure|off|on: true} -> info
    enemyTo(cx, cz) { const w = grid.cellToWorld(cx, cz); game.enemy.position.set(w.x, 0, w.z); game.enemy.path = null; },
    // Controls: game.debug.controls.bindKey('interact', 0, 'KeyG'), .getKeys('interact'), .resetBindings(), .state()
    controls: { ...actions, state: () => ({ touchMode: game.input.touchMode, lastDevice: game.input.lastDevice, locked: game.input.locked, pad: game.input.pads.connected, move: game.input.moveVector(), held: [...game.input.keys] }) },
    freeWorkers(n = 3) { return game.story?.debugFree(n); },
    story() { return game.story?.debugInfo(); },
    souls() { return game.story?.debugSouls(); },   // wax soul figures: flame, slump, pooled light
    playIntro() { game.intro?.play(); },
    // run flow: New run panel, death report, pause extras (src/ui/flow.js)
    newRun(diff) { game.flow.newRun.open(); if (diff) game.flow.newRun.select(diff); return game.ui.current; },
    deathReport() { return game.flow.death.last; },
    pauseAsk(kind) { game.flow.pause.ask(kind); return game.flow.pause.pending; },
    skipIntro() { game.intro?.finish(true); },
    whisper(near = true) { return game.whispers?.debugWhisper(near); },
    // atmosphere (sanity / lamp decay / music / ambience)
    setSanity(v) { game.sanityMeter.set(v); return game.sanity; },
    ghost() { game.sanityMeter.spawnGhost(); },
    lampDecay(n = 1) { const k = game.lampDecay.force(n); return { started: k, ...game.lampDecay.info() }; },
    musicTension(v = null) { game.music.override = v; return game.music.info(); },
    atmos() { return { sanity: +game.sanity.toFixed(3), mad: +game.sanityMeter.fx.mad.toFixed(3), lit: game.sanityMeter.lit, lamps: game.lampDecay.info(), music: game.music.info(), spots: game.ambience.spots.length, vents: game.ambience.vents.length, dust: game.ambience.dust.visible }; },
    // meta UI (timer / achievements / notes collection / captions)
    unlock(id) { return game.achievements?.unlock(id); },
    resetMeta() { game.achievements?.reset(); for (const k of ['tallow.best.v1', 'tallow.notesFound.v1']) localStorage.removeItem(k); },
    caption(text, opts) { game.events.emit('caption', { text, ...opts }); },
    findNote(key) { game.collection?.markFound(key); },
    // evacuation plans: list, stand in front of one, open its large view
    plans() { return game.evacPlans?.debugInfo(); },
    planGoto(i = 0) { return !!game.evacPlans?.debugGoto(i); },
    planOpen(i = 0) { const p = game.evacPlans?.plans[i]; if (p) game.evacPlans.open(p); return game.state; },
    // settings tabs / brightness: settingsTab('video'), tabs() -> {current, tabs:{id:[keys]}}, brightness(v), calibrate()
    settingsTab(id) { game.settingsTabs?.select(id); return game.settingsTabs?.current; },
    tabs() { return game.settingsTabs?.info(); },
    brightness(v) { if (v !== undefined) game.settings.set('brightness', v); return { value: game.settings.brightness, exposure: game.renderer.toneMappingExposure, gamma: game.post.u?.uGamma.value }; },
    calibrate() { game.calibration?.open(game.ui.current === 'settings' ? 'settings' : 'menu'); },
    info() {
      return {
        state: game.state, fps: Math.round(game.fps), progress: { ...game.progress },
        player: { x: +game.player.position.x.toFixed(2), z: +game.player.position.z.toFixed(2), cell: grid.worldToCell(game.player.position.x, game.player.position.z), hidden: game.player.isHidden, battery: +game.player.battery.toFixed(3), stamina: +game.player.stamina.toFixed(2), light: game.player.flashlightOn },
        enemy: game.enemy.getDebugInfo?.(),
        calls: game.renderer.info.render.calls, tris: game.renderer.info.render.triangles,
      };
    },
  };
  if (game.items) game.debug.items = game.items.debugApi();
  if (game.tips) game.debug.tips = game.tips.debugApi(); // first-time tips: info(), trigger(id), show(id), reset()
  window.__game = game;
}
