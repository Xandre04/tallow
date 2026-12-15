// How the Tallow Man deals with a player hidden in a spot (locker, under a table, in a vent). Pure logic used by
// brain.js. A spot is {position, facing, kind?, noReach?}; `player.breathHeld` comes from player/breathHold.js.

const SNIFF_CHANCE = 0.7, SNIFF_CHANCE_HELD = 0.15;   // will it come and check the spot it lost you near
const SKIP_CHECK_HELD = 0.8;                          // arrived, but you hold your breath: it often moves on at once
const HEAR_RATE = 0.22;                               // /s chance it hears you breathe while it stands at your spot
const HEAR_DIST = 2.6;
const SEE_ENTRY_DIST = 12, SEE_ENTRY_COS = Math.cos(35 * Math.PI / 180);

/** Can it reach in and drag you out? (vents: no) */
export const canReach = (spot) => !!spot && !spot.noReach;

/** Chance it walks over to sniff at the spot when a search starts. */
export const sniffChance = (p) => (p?.breathHeld ? SNIFF_CHANCE_HELD : SNIFF_CHANCE);

/** Seconds it spends sniffing at the spot once there. */
export const sniffTime = (brain, p) => (p?.breathHeld && brain.rng() < SKIP_CHECK_HELD ? 0.6 : 3.2);

/** Crawling under a table while it is facing you (it is blind, but it knows where its face points): it saw. */
export function sawEntry(brain, spot) {
  if (!spot || spot.kind !== 'table' || brain.grace > 0) return false;
  const dx = spot.position.x - brain.pos.x, dz = spot.position.z - brain.pos.z, d = Math.hypot(dx, dz);
  if (d > SEE_ENTRY_DIST || d < 1e-3) return false;
  if ((dx * Math.sin(brain.yaw) + dz * Math.cos(brain.yaw)) / d < SEE_ENTRY_COS) return false;
  if (brain.state === 'patrol' && d > 6) return false;
  return brain.grid.hasLineOfSight(brain.pos.x, brain.pos.z, spot.position.x, spot.position.z);
}

/** Standing still at your spot while you breathe: it may hear you (per-frame hazard). */
export function hearsBreathing(brain, p, dt) {
  if (!p?.isHidden || p.breathHeld || !canReach(p.hiddenIn) || brain.grace > 0) return false;
  if (brain.state !== 'search' && brain.state !== 'investigate') return false;
  if (brain.speed > 0.3) return false;
  const L = p.hiddenIn.position;
  if (Math.hypot(L.x - brain.pos.x, L.z - brain.pos.z) > HEAR_DIST) return false;
  return brain.rng() < 1 - Math.exp(-HEAR_RATE * dt);
}

/** A gasp heard from close by gives the spot away. */
export const gaspGivesAway = (p, d, r) => !!p?.isHidden && canReach(p.hiddenIn) && d < r * 0.6;

/** It knows exactly where you are hiding: chase and pull you out (brain's lockerKill path). */
export function exposeHidden(brain, spot) {
  brain.noteDetect(spot.position.x, spot.position.z);
  if (brain.state !== 'chase') brain.setState('chase');
  brain.lockerKill = spot; brain.lockerKillT = 0;
}
