// Persistent player settings (localStorage). Changing a value emits 'settingsChanged' {key, value, settings}.
const KEY = 'tallow.settings.v1';
export const DEFAULT_SETTINGS = { sensitivity: 1.0, volume: 0.8, quality: 'medium', invertY: false, showFps: false };
DEFAULT_SETTINGS.playIntro = true;
DEFAULT_SETTINGS.cameraShake = 1.0;
DEFAULT_SETTINGS.musicVolume = 0.6;
// Controls (feat/controls): gamepad look, touch controls, key bindings (null = defaults, else {actionId: [codes]}).
Object.assign(DEFAULT_SETTINGS, { padSensitivity: 1.0, padInvertY: false, touchControls: 'auto', bindings: null });
export class Settings {
  constructor(events) {
    this.events = events;
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { /* ignore */ }
    Object.assign(this, DEFAULT_SETTINGS, saved);
  }
  set(key, value) {
    this[key] = value;
    try { localStorage.setItem(KEY, JSON.stringify(this.toJSON())); } catch { /* ignore */ }
    this.events?.emit('settingsChanged', { key, value, settings: this });
  }
  toJSON() { const o = {}; for (const k of Object.keys(DEFAULT_SETTINGS)) o[k] = this[k]; return o; }
}
// Per-quality render parameters. lampShadow: shadow map size of the nearest lamp (0 = lamps cast none); reflection: size of
// the mirrored view in standing water relative to the picture (0 = plain dark water). Everyone reads from here instead of branching on the string.
export const QUALITY = {
  low:    { pixelRatio: 0.75, shadows: false, shadowMapSize: 256,  lampShadow: 0,    reflection: 0,   post: false, lampLights: 3, fogFar: 26, antialias: false },
  medium: { pixelRatio: 1.0,  shadows: true,  shadowMapSize: 1024, lampShadow: 1024, reflection: 0.5, post: true,  lampLights: 5, fogFar: 32, antialias: false, msaa: 4 },
  high:   { pixelRatio: 1.5,  shadows: true,  shadowMapSize: 2048, lampShadow: 2048, reflection: 0.5, post: true,  lampLights: 7, fogFar: 38, antialias: true, msaa: 4 },
};
