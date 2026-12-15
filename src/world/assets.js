// Loads the Blender-made models (assets/models/*.glb, built by blender/*.py). Every model is optional: if a file
// fails to load, the world falls back to its procedural geometry and the game still runs.
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const loader = new GLTFLoader();

/** Resolves to { name -> BufferGeometry } for every mesh in the file, or {} on failure. */
export async function loadGeometries(url) {
  try {
    const gltf = await loader.loadAsync(url);
    const out = {};
    gltf.scene.traverse((o) => { if (o.isMesh) { o.updateWorldMatrix(true, false); const g = o.geometry.clone(); g.applyMatrix4(o.matrixWorld); out[o.name] = g; } });
    return out;
  } catch (e) {
    console.info(`[assets] ${url} not loaded, using procedural geometry instead.`, e?.message || e);
    return {};
  }
}
