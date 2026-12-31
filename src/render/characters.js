// Rim light on the two characters: your hands, sleeves and torch, and the Tallow Man. Kept out of their own files so the
// models can change without touching it.
import { rimLight } from './surface.js';
export function dressCharacters(game) {
  const done = new Set(), each = (root, fn) => root?.traverse((o) => { const m = o.material; if (m?.isMeshStandardMaterial && !done.has(m)) { done.add(m); fn(m); } });
  each(game.player.body?.root, (m) => rimLight(m, 0.5));
  // his wax has its own direct-light function when the baked maps are there (enemy/model.js)
  each(game.enemy.mesh, (m) => rimLight(m, 1.1, '#ifdef USE_ROUGHNESSMAP\n#define RIM_BASE RE_Direct_Tallow\n#define RIM_N tallowSoftN\n#else\n#define RIM_BASE RE_Direct_Physical\n#define RIM_N N\n#endif'));
}
