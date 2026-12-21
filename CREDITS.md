# CREDITS

## Code libraries
- **three.js** r187, MIT License, (c) 2010-2026 three.js authors. https://threejs.org — vendored in `vendor/three/`
  (core build plus the EffectComposer, RenderPass, ShaderPass, OutputPass, MaskPass, Pass, CopyShader and OutputShader
  addons). License text: `vendor/three/LICENSE`.
- **Playwright** (Apache-2.0) is a dev dependency used only by the automated test bot in `tools/`. It is not needed to play.

## Assets
None downloaded. Two file-based models were made for this project in Blender, by script, with the free `bpy`
package (Blender is GPL; its output is ours):
- `assets/models/locker.glb` (`blender/locker.py`)
- `assets/models/tallow.glb`, the Tallow Man: sculpt, textures and rig (`blender/tallow_man.py`, `blender/wax_sdf.py`;
  `blender/preview.py` renders it). Build tools: numpy, SciPy, scikit-image (BSD), fast-simplification (MIT).
- `assets/models/soul.glb`, the trapped souls: candle-wax figures with a dripping wax spear (`blender/soul.py`)
- three.js addons used for it: GLTFLoader, BufferGeometryUtils, SkeletonUtils (MIT, vendored with three.js).

Everything else is generated at runtime by the game's own code:
- Geometry: procedural three.js geometry (level, props, lift; the lockers, the Tallow Man and the souls only if their .glb fails to load).
- Textures: drawn on HTML canvases at load time (`src/world/textures.js`).
- Audio: synthesised with the Web Audio API (`src/audio/`).
- Fonts: the system's own serif and monospace fonts.

Story, setting and monster are original to this project.
