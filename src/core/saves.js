// Save registry for the wax-press save points (src/world/level.js). Every system that owns run state registers a
// provider: getSaves(game).register('doors', { save: () => data, restore: (data) => {} }).
// Level.snapshot() calls saveAll() and Level.restore() calls restoreAll() after a death. `save()` must return plain
// data (it is deep-copied); `restore(data)` must put the system back in that state and keep it in sync with the
// grid / meshes / prompts it drives. Restores run in registration order; a provider without saved data is skipped.
// Deliberately NOT registered (see DECISIONS.md "Complete wax-press saves"): achievements and lifetime stats, the
// notes collection, the run timer (game.time.elapsed keeps counting) and door/item usage statistics.
export class SaveRegistry {
  constructor() { this.providers = new Map(); }

  register(key, provider) {
    if (!provider || typeof provider.save !== 'function' || typeof provider.restore !== 'function') throw new Error(`save provider '${key}' needs save() and restore()`);
    this.providers.set(key, provider);
    return () => this.providers.delete(key);
  }

  keys() { return [...this.providers.keys()]; }

  saveAll() {
    const out = {};
    for (const [k, p] of this.providers) {
      try { const d = p.save(); if (d !== undefined) out[k] = structuredClone(d); } catch (e) { console.error(`[save ${k}]`, e); }
    }
    return out;
  }

  restoreAll(data) {
    if (!data) return;
    for (const [k, p] of this.providers) {
      if (!(k in data)) continue;
      try { p.restore(structuredClone(data[k])); } catch (e) { console.error(`[restore ${k}]`, e); }
    }
  }
}

/** The game's registry, created on first use (so modules can register from their constructors in any order). */
export function getSaves(game) { return game.saves || (game.saves = new SaveRegistry()); }
