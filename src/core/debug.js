// Debug hooks, enabled with ?debug=1. Used by the automated play-through tests.
export function installDebug(game) {
  if (!game.debugMode) return;
  const { grid } = game;
  game.debug = {
    god: false,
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
    enemyOff() { game.enemy.enabled = false; },
    enemyOn() { game.enemy.enabled = true; },
    enemyTo(cx, cz) { const w = grid.cellToWorld(cx, cz); game.enemy.position.set(w.x, 0, w.z); game.enemy.path = null; },
    // atmosphere (sanity / lamp decay / music / ambience)
    setSanity(v) { game.sanityMeter.set(v); return game.sanity; },
    ghost() { game.sanityMeter.spawnGhost(); },
    lampDecay(n = 1) { const k = game.lampDecay.force(n); return { started: k, ...game.lampDecay.info() }; },
    musicTension(v = null) { game.music.override = v; return game.music.info(); },
    atmos() { return { sanity: +game.sanity.toFixed(3), mad: +game.sanityMeter.fx.mad.toFixed(3), lit: game.sanityMeter.lit, lamps: game.lampDecay.info(), music: game.music.info(), spots: game.ambience.spots.length, vents: game.ambience.vents.length, dust: game.ambience.dust.visible }; },
    info() {
      return {
        state: game.state, fps: Math.round(game.fps), progress: { ...game.progress },
        player: { x: +game.player.position.x.toFixed(2), z: +game.player.position.z.toFixed(2), cell: grid.worldToCell(game.player.position.x, game.player.position.z), hidden: game.player.isHidden, battery: +game.player.battery.toFixed(3), stamina: +game.player.stamina.toFixed(2), light: game.player.flashlightOn },
        enemy: game.enemy.getDebugInfo?.(),
        calls: game.renderer.info.render.calls, tris: game.renderer.info.render.triangles,
      };
    },
  };
  window.__game = game;
}
