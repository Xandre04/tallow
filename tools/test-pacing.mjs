// Pacing director check, pure node (no browser): simulates the real Brain (+ Director) on the real grid against a
// simple player bot that walks from objective to objective (fuses / notes / batteries / waypoints) with the
// flashlight on, and sprints away to a far waypoint when chased. A kill puts the monster back far away with grace
// (like the wax press restore). Compares the same seeds with the director off and on.
//   node tools/test-pacing.mjs [runs=12] [minutes=6] [difficulty=normal]
// Not simulated: doors (they hold the monster ~1.25 s each), hiding, items, phase 2.
import { Grid } from '../src/core/grid.js';
import { Brain } from '../src/enemy/brain.js';
import { Director } from '../src/enemy/director.js';

const RUNS = +(process.argv[2] || 12), MIN = +(process.argv[3] || 6), DIFF = process.argv[4] || 'normal';
const DT = 0.1, GRACE = 40;
const DMODS = { easy: [0.7, 0.88, 0.6, 0.6], normal: [1, 1, 1, 1], hard: [1.3, 1.08, 1.5, 1.4], nightmare: [1.6, 1.15, 2, 1.8] }[DIFF];

function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function bus() { const m = new Map(); return { on(n, f) { (m.get(n) || m.set(n, []).get(n)).push(f); return () => {}; }, emit(n, p) { for (const f of m.get(n) || []) f(p); } }; }

function simulate(seed, withDirector) {
  const rng = mulberry(seed), grid = new Grid(), events = bus();
  const objectives = ['F', 'N', 'B'].flatMap(ch => grid.findAll(ch)).map(c => grid.cellToWorld(c.x, c.z));
  const start = grid.cellToWorld(...Object.values(grid.findAll('P')[0]));
  const player = { position: { x: start.x, z: start.z }, eye: { x: start.x, y: 1.65, z: start.z }, forward: { x: 0, y: 0, z: 1 }, flashlightOn: true, noise: 0.4, isHidden: false, hiddenIn: null };
  let deaths = 0;
  const game = { grid, player, events, state: 'playing', difficulty: { id: DIFF }, progress: { fuses: 0 }, lose() { deaths++; respawn(); } };
  const m = grid.findAll('M')[0], mw = grid.cellToWorld(m.x, m.z), pos = { x: mw.x, z: mw.z };
  const brain = new Brain(game, pos, { rng: mulberry(seed * 7 + 1) });
  brain.attach(events);
  const dir = withDirector ? new Director(game, brain, { rng: mulberry(seed * 13 + 5) }) : null;
  const goalViolations = [];
  if (dir) events.on('directorLure', (e) => { const d = Math.hypot(e.x - player.position.x, e.z - player.position.z); if (d < 8.9 || player.isHidden) goalViolations.push('lure ' + d.toFixed(1)); });
  if (dir) { // every goal the director picks while hunting keeps its distance from the player
    const pick = dir.pickPatrolGoal.bind(dir);
    dir.pickPatrolGoal = () => { const r = pick(); if (r && dir.mode === 'hunt') { const d = Math.hypot(brain.goal.x - player.position.x, brain.goal.z - player.position.z); if (d < (player.isHidden ? 12.9 : 6.9)) goalViolations.push('goal ' + d.toFixed(1)); } return r; };
  }
  function respawn() { // like Level.resetEnemy(): farthest waypoints, patrol, grace 12
    const wps = brain.waypoints.slice().sort((a, c) => Math.hypot(c.x - player.position.x, c.z - player.position.z) - Math.hypot(a.x - player.position.x, a.z - player.position.z));
    const wp = wps[Math.floor(rng() * 3)]; pos.x = wp.x; pos.z = wp.z;
    brain.awareness = 0; brain.lockerKill = null; brain.stimPlayer = false; brain.lastDetectT = brain.t - 99; brain.stimT = brain.t - 99;
    brain.setState('patrol'); brain.goal = null; brain.path = null; brain.grace = 12;
    events.emit('saveRestored', {});
  }
  // Player bot, modelled on tools/bot.js: goes to the nearest unvisited objective walking with the light on, sneaks
  // (crouch, light off) while the monster is within 30 m (40 m in sight), and when chased or seen up close it kills the
  // light and runs to a far waypoint, then hides there (a vent-like spot) for 15-30 s if the monster is not looking.
  let path = null, wi = 0, mode = 'collect', target = null, hideT = 0, visited = new Set();
  const pathLen = (p) => { let d = 0, a = player.position; for (const q of p) { d += Math.hypot(q.x - a.x, q.z - a.z); a = q; } return d; };
  const nextTarget = () => {
    let left = objectives.filter(o => !visited.has(o)); if (!left.length) { visited.clear(); left = objectives.slice(); }
    let best = null, bd = 1e9;
    for (const o of left) { const p = grid.findPath(player.position.x, player.position.z, o.x, o.z); if (p && pathLen(p) < bd) { bd = pathLen(p); best = o; } }
    target = best; path = best ? grid.findPath(player.position.x, player.position.z, best.x, best.z) : []; wi = 0;
  };
  const flee = () => {
    const far = brain.waypoints.filter(w => Math.hypot(w.x - pos.x, w.z - pos.z) > Math.hypot(w.x - player.position.x, w.z - player.position.z) + 6);
    const w = far.length ? far[Math.floor(rng() * far.length)] : brain.waypoints[Math.floor(rng() * brain.waypoints.length)];
    path = grid.findPath(player.position.x, player.position.z, w.x, w.z) || []; wi = 0; mode = 'flee';
  };
  const setHidden = (h) => { player.isHidden = h; player.hiddenIn = h ? { position: { x: player.position.x, z: player.position.z }, facing: { x: 1, z: 0 }, noReach: true } : null; events.emit('hide', { hidden: h, locker: player.hiddenIn }); };
  nextTarget();
  const steps = Math.round(MIN * 60 / DT);
  let sum = 0, n = 0, firstClose = null, chases = 0, prevState = 'patrol', minD = 99, chaseT = 0, hiddenT = 0;
  const modeTime = {}, modeDist = {};
  for (let i = 0; i < steps; i++) {
    const t = i * DT;
    const ed = Math.hypot(pos.x - player.position.x, pos.z - player.position.z);
    const eLos = grid.hasLineOfSight(pos.x, pos.z, player.position.x, player.position.z);
    if (mode === 'hiding') {
      hideT += DT; hiddenT += DT; player.noise = 0;
      if (hideT > 15 && (ed > 12 || hideT > 30) && brain.state !== 'chase') { setHidden(false); mode = 'collect'; nextTarget(); }
    } else {
      if (mode === 'collect' && (brain.state === 'chase' || (ed < 9 && eLos)) && ed < 14) flee();
      if (wi >= (path?.length || 0)) {
        if (mode === 'flee') { if (!(eLos && ed < 16)) { mode = 'hiding'; hideT = 0; setHidden(true); } else flee(); }
        else { if (target) visited.add(target); nextTarget(); }
      }
      const sneak = mode === 'collect' && (ed < 30 || (ed < 40 && eLos));
      player.flashlightOn = mode === 'collect' && !sneak;
      if (!player.isHidden && path && wi < path.length) {
        const q = path[wi], dx = q.x - player.position.x, dz = q.z - player.position.z, d = Math.hypot(dx, dz);
        const v = (mode === 'flee' ? 4.6 : sneak ? 1.3 : 2.6) * DT;
        if (d <= v) { player.position.x = q.x; player.position.z = q.z; wi++; }
        else { player.position.x += dx / d * v; player.position.z += dz / d * v; player.forward.x = dx / d; player.forward.z = dz / d; }
        player.noise = mode === 'flee' ? 1 : sneak ? 0.1 : 0.4;
      } else player.noise = 0;
    }
    player.eye.x = player.position.x; player.eye.z = player.position.z;
    // monster (enemy.js order: difficulty mods, director, brain)
    brain.mods.hearing = DMODS[0]; brain.mods.speed = DMODS[1]; brain.mods.search = DMODS[2]; brain.mods.light = DMODS[3];
    dir?.update(DT);
    brain.update(DT);
    if (brain.state === 'chase' && prevState !== 'chase') chases++;
    if (brain.state === 'chase') chaseT += DT;
    prevState = brain.state;
    // metrics after the spawn grace
    if (t >= GRACE) {
      const d = Math.hypot(pos.x - player.position.x, pos.z - player.position.z);
      sum += d; n++; minD = Math.min(minD, d);
      if (firstClose === null && (brain.state === 'chase' || (d < 12 && brain.los))) firstClose = t - GRACE;
      if (dir) { const k = dir.mode === 'relief' && dir.reliefEnd - brain.t < dir.reliefLen - 30 ? 'reliefLate' : dir.mode; modeTime[k] = (modeTime[k] || 0) + DT; modeDist[k] = (modeDist[k] || 0) + d * DT; }
    }
  }
  const md = {}; for (const k in modeTime) md[k] = +(modeDist[k] / modeTime[k]).toFixed(1);
  return { mean: sum / n, min: minD, firstClose, chases, chaseT, hiddenT, deaths, lures: dir?.stats.lures || 0, modeDist: md, violations: goalViolations };
}

const fmt = (v) => (v === null ? ' none' : v.toFixed(0).padStart(5));
const rows = { off: [], on: [] };
for (let s = 1; s <= RUNS; s++) {
  const a = simulate(s, false), b = simulate(s, true);
  rows.off.push(a); rows.on.push(b);
  console.log(`seed ${String(s).padStart(2)}  off: mean ${a.mean.toFixed(1).padStart(5)} m  first ${fmt(a.firstClose)} s  chases ${a.chases}  deaths ${a.deaths}` +
    `  |  on: mean ${b.mean.toFixed(1).padStart(5)} m  first ${fmt(b.firstClose)} s  chases ${b.chases}  deaths ${b.deaths}  lures ${b.lures}  byMode ${JSON.stringify(b.modeDist)}`);
}
const avg = (a, f) => a.reduce((s, r) => s + f(r), 0) / a.length;
const med = (a) => { const v = a.slice().sort((x, y) => x - y); return v[Math.floor(v.length / 2)]; };
const firstOn = rows.on.map(r => r.firstClose ?? MIN * 60), firstOff = rows.off.map(r => r.firstClose ?? MIN * 60);
const summary = {
  difficulty: DIFF, runs: RUNS, minutes: MIN,
  meanDist: { off: +avg(rows.off, r => r.mean).toFixed(1), on: +avg(rows.on, r => r.mean).toFixed(1) },
  medianFirstCloseAfterGrace: { off: med(firstOff), on: med(firstOn) },
  noCloseEncounter: { off: rows.off.filter(r => r.firstClose === null).length, on: rows.on.filter(r => r.firstClose === null).length },
  chasesPerRun: { off: +avg(rows.off, r => r.chases).toFixed(2), on: +avg(rows.on, r => r.chases).toFixed(2) },
  chaseSecondsPerRun: { off: +avg(rows.off, r => r.chaseT).toFixed(1), on: +avg(rows.on, r => r.chaseT).toFixed(1) },
  hiddenSecondsPerRun: { off: +avg(rows.off, r => r.hiddenT).toFixed(1), on: +avg(rows.on, r => r.hiddenT).toFixed(1) },
  deathsPerRun: { off: +avg(rows.off, r => r.deaths).toFixed(2), on: +avg(rows.on, r => r.deaths).toFixed(2) },
};
console.log(JSON.stringify(summary, null, 1));
const fails = [];
const check = (ok, what) => { console.log((ok ? 'ok   ' : 'FAIL ') + what); if (!ok) fails.push(what); };
check(summary.meanDist.on < summary.meanDist.off * 0.85, 'director lowers the average distance by > 15 %');
check(summary.medianFirstCloseAfterGrace.on <= 200, 'median first close encounter within ~3 min after the grace');
check(summary.noCloseEncounter.on <= Math.floor(RUNS / 6), 'almost every run has a close encounter');
check(summary.deathsPerRun.on <= Math.max(1, summary.deathsPerRun.off * 2 + 0.5), 'not unfair: deaths stay low');
check(rows.on.every(r => !r.violations.length), 'hunt goals / lures never closer than 7 / 9 m to the player');
const late = rows.on.filter(r => r.modeDist.reliefLate);
const reliefD = avg(late.length >= 3 ? late : [], r => r.modeDist.reliefLate), huntD = avg(rows.on.filter(r => r.modeDist.hunt), r => r.modeDist.hunt);
check(late.length < 3 || reliefD > huntD, `late relief (> 30 s in) keeps it farther than hunt (${reliefD.toFixed(1)} vs ${huntD.toFixed(1)} m)`);
console.log(fails.length ? `${fails.length} FAILED` : 'ALL OK');
process.exit(fails.length ? 1 : 0);
