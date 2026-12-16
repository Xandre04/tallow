// Debug-only helpers for looking at the Tallow Man (used by tools/test-monster.mjs through game.debug.monsterView).
// Puts the player at one end of a straight, clear corridor and the (brain-less) monster `dist` metres down it,
// facing the player, and drives the model's animation with fixed hints so a pose can be screenshotted.
const TILE = 3;

/** Find a cell + direction with at least `need` metres of open, visible corridor ahead. */
function findRun(grid, need) {
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const cells = Math.ceil(need / TILE) + 1;
  for (let z = 1; z < grid.height - 1; z++) for (let x = 1; x < grid.width - 1; x++) {
    if (grid.get(x, z) !== '.') continue;
    for (const [dx, dz] of dirs) {
      let ok = true;
      for (let i = 1; i <= cells && ok; i++) ok = grid.get(x + dx * i, z + dz * i) === '.' && !grid.isDoorClosed(x + dx * i, z + dz * i);
      if (ok) return { x, z, dx, dz };
    }
  }
  return null;
}

export function monsterView(game, dist = 3, anim = {}, opts = {}) {
  const g = game, e = g.enemy, grid = g.grid;
  const run = findRun(grid, Math.max(dist, 10) + 2);
  if (!run) return null;
  const w = grid.cellToWorld(run.x, run.z);
  const px = w.x - run.dx * 1.2, pz = w.z - run.dz * 1.2;
  g.player.position.set(px, 0, pz);
  g.player.yaw = Math.atan2(-run.dx, -run.dz); g.player.pitch = opts.pitch ?? 0;
  g.player.flashlightOn = true;
  e.enabled = false;
  e.position.set(px + run.dx * dist, 0, pz + run.dz * dist);
  e.brain.yaw = Math.atan2(-run.dx, -run.dz) + (opts.yaw || 0);
  e.syncMesh();
  const a = { speed: 0, sniff: false, armsUp: 0, alert: 0, reach: false, death: 0, ...anim };
  if (g._monsterViewRaf) cancelAnimationFrame(g._monsterViewRaf);
  let last = performance.now();
  const tick = () => {
    const now = performance.now(), dt = Math.min(0.05, (now - last) / 1000); last = now;
    e.model.update(dt, a); e.phase?.animate();
    // the death frame is seen from the floor: emulate enemy.updateDead lifting it with the (standing) camera
    e.mesh.position.y = a.death ? Math.max(0, g.camera.position.y - 0.42) : 0;
    g._monsterViewRaf = requestAnimationFrame(tick);
  };
  tick();
  return { run, enemy: { x: e.position.x, z: e.position.z }, tris: e.model.triangles };
}

/** Highest point of the posed figure (head bone + skull + crown), metres above its feet. */
export function monsterTop(game) {
  const m = game.enemy.model; m.root.updateMatrixWorld(true);
  const v = m.head.localToWorld(m.head.position.clone().set(0, 0.62, 0));
  return v.y - m.root.position.y;
}

export function monsterViewStop(game) {
  if (game._monsterViewRaf) cancelAnimationFrame(game._monsterViewRaf);
  game._monsterViewRaf = 0; game.enemy.enabled = true;
}
