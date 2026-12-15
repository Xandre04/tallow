// Procedural camera motion layered on the player's view: a slow breathing sway that gets faster and deeper with
// sprint exertion (and calmer at rest), a fine tremor that grows with fear (game.fear), and a crawl rock in vents.
// Everything, plus the player's existing walk bob and scare `shake`, is scaled by settings.cameraShake (0..1) for
// motion-sensitive players. update() returns offsets {x, y, pitch, yaw, roll, scale}; no allocation per frame.
const TAU = Math.PI * 2;

export class CameraFx {
  constructor(player) {
    this.p = player;
    this.t = 0;
    this.exertion = 0;     // 0..1, builds while sprinting, recovers at rest
    this.phase = 0;        // breathing phase
    this.crawl = 0;        // crawl rock phase
    this.out = { x: 0, y: 0, pitch: 0, yaw: 0, roll: 0, scale: 1 };
  }

  update(dt, frozen = false) {
    const p = this.p, g = p.game, o = this.out;
    const s = Math.min(1, Math.max(0, +(g.settings?.cameraShake ?? 1)));
    o.scale = s;
    if (frozen || !dt) { o.x = o.y = o.pitch = o.yaw = o.roll = 0; return o; }
    this.t += dt;
    if (p.isSprinting) this.exertion = Math.min(1, this.exertion + dt * 0.25);
    else this.exertion = Math.max(0, this.exertion - dt * 0.08);
    const stamLow = p.stamina < 0.3 ? (0.3 - p.stamina) / 0.3 : 0;
    const ex = Math.max(this.exertion, stamLow * 0.8, p.exhausted ? 0.75 : 0);
    const fear = Math.min(1, Math.max(0, g.fear || 0));
    const held = !!p.breathHeld;
    // breathing sway: ~0.23 Hz at rest, ~0.8 Hz winded; frozen while you hold your breath
    const rate = 0.23 + 0.55 * ex + 0.2 * fear;
    if (!held) this.phase = (this.phase + dt * rate * TAU) % TAU;
    const br = held ? 0 : Math.sin(this.phase);
    const quiet = p.isCrouching || p.isHidden ? 0.6 : 1;
    let pitch = br * (0.0025 + 0.011 * ex + 0.003 * fear) * quiet;
    let y = br * (0.004 + 0.018 * ex) * quiet;
    // fear tremor: sum of incommensurate sines (smooth, cheap); a strained shiver while holding breath
    const tr = Math.pow(fear, 1.5) * 0.006 + (held ? 0.0025 : 0) + ex * 0.0012;
    const t = this.t;
    pitch += (Math.sin(t * 11.3) + 0.7 * Math.sin(t * 7.1 + 1.3)) * tr * 0.5;
    let yaw = (Math.sin(t * 9.7 + 0.4) + 0.6 * Math.sin(t * 13.9 + 2.1)) * tr * 0.5;
    let roll = Math.sin(t * 5.3 + 0.8) * tr * 0.4;
    // crawling on hands and knees: a slow rock while moving
    if (p.crawlSpeed > 0.05) {
      this.crawl = (this.crawl + dt * p.crawlSpeed * 4.2) % TAU;
      roll += Math.sin(this.crawl) * 0.03; y += Math.abs(Math.sin(this.crawl)) * 0.03; yaw += Math.sin(this.crawl) * 0.01;
    }
    o.x = 0; o.y = y * s; o.pitch = pitch * s; o.yaw = yaw * s; o.roll = roll * s;
    return o;
  }
}
