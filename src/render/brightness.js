// Brightness setting (settings.brightness, -1..1, 0 = as designed). Medium/High: exposure + a shadow-lifting gamma
// around mid grey in the film pass (post.js uGamma) and renderer.toneMappingExposure (read by OutputPass).
// Low (no composer): toneMappingExposure only, a bit stronger to make up for the missing gamma.
// previewByte() runs the same curve on the CPU so the calibration screen's symbols match what the game shows.
import { DEFAULT_SETTINGS, QUALITY } from '../core/settings.js';

DEFAULT_SETTINGS.brightness = 0; // import time: before main.js constructs Settings, so it is saved like the others

export const POST_GAIN = 1.075; // post.js GAIN (vignette/grade compensation)

export function brightnessParams(b, post) {
  b = Math.max(-1, Math.min(1, +b || 0));
  return post ? { exposure: 2 ** (0.6 * b), gamma: 2 ** (-0.35 * b) } : { exposure: 2 ** (1.0 * b), gamma: 1 };
}

const fit = (v) => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.4329510) + 0.238081); // three's ACES
const toSrgb = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

/** Grey level 0..255 that the game outputs for linear scene radiance L at brightness b. */
export function previewByte(L, b, post) {
  const { exposure, gamma } = brightnessParams(b, post);
  let x = L;
  if (post) { x *= POST_GAIN; x = 0.18 * Math.pow(Math.max(x, 0) / 0.18, gamma); }
  const y = Math.max(0, Math.min(1, fit((x * exposure) / 0.6)));
  return Math.round(toSrgb(y) * 255);
}

export class Brightness {
  constructor(game) {
    this.game = game;
    game.events.on('settingsChanged', ({ key }) => { if (key === 'brightness' || key === 'quality') this.apply(); });
    this.apply();
  }
  get post() { return (QUALITY[this.game.settings.quality] || QUALITY.medium).post !== false; }
  apply() {
    const g = this.game, p = brightnessParams(g.settings.brightness, this.post);
    g.renderer.toneMappingExposure = p.exposure;
    const u = g.post?.u?.uGamma;
    if (u) u.value = p.gamma;
    this.params = p;
  }
}
