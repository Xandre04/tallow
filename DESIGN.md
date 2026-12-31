# TALLOW — design doc and module contracts

Shared doc for everyone working on the game. If you need something that is not here, pick the simplest option,
write it in DECISIONS.md (one line, under your module's heading), and keep going.

## Pitch
You are a salvage diver-turned-urban-explorer who slipped into the sealed sub-level of the **Ashgrove Chandlery**,
a candle works closed in 1931 after its night shift vanished. The street gate slams behind you. The only way out is the
old **freight lift**, and its fuse panel is empty. Find **5 fuses**, carry them to the lift, and leave.

Something still works the night shift. **The Tallow Man**: a far too tall, stooped figure of grey-yellow rendered wax
(arms hanging past its knees, a long vulture neck), the face of a man sinking into the wax with the jaw hanging far too
low, a crown of burning wicks on its skull, and blackened wicks sprouting from its shoulders and back like quills. It is **blind**. It hunts by **sound** and is
**drawn to light** (the factory rendered it into candles; light is how it finds what is its own).
Core tension: the flashlight is how you see, and how it sees you.

Story notes (5, `N` cells in the map, in this order of id 0..4; world shows them via `ui.showNote(title, body)`):
0. "Shift log, 3 Nov 1931" — foreman notes the new tallow from the marsh pit renders clear and never smells. Order from the church doubled.
1. "Torn payslip, reverse side" — a dipper writes that candles from batch 9 lean toward people when lit. Nobody will work near them.
2. "Memo — Management" — all batch 9 stock to be recalled and melted in vat 3. "Keep the lamps low. It doesn't like to be looked at. It likes to look."
3. "Child's drawing" — a tall figure made of candles, many little flames on its back. Caption: "the quiet man who lives in the vats".
4. "Last entry" — the foreman: the lift fuses are hidden around the floor so nobody leaves until it is "put back". Walk soft. Keep your light down. If it hears you, get in a locker and hold your breath.

## Tech
- Plain ES modules, no build. `index.html` has an import map: `three` -> `./vendor/three/build/three.module.js`,
  `three/addons/` -> `./vendor/three/examples/jsm/`. Only these vendored addons exist: postprocessing
  `EffectComposer, RenderPass, ShaderPass, OutputPass, MaskPass, Pass` and shaders `CopyShader, OutputShader`.
  Do **not** import any other addon (it is not vendored). Write anything else yourself.
- No external assets. All geometry, textures (CanvasTexture / DataTexture) and sound (Web Audio) are procedural.
- Coordinates: y up, metres. Level grid in `src/core/map.js` (read it!), one cell = `TILE` = 3 m, wall height 3.2 m.
  Cell (cx, cz) spans x in [cx*3, cx*3+3), z in [cz*3, cz*3+3). `Grid` (`src/core/grid.js`) does collision,
  line of sight (`hasLineOfSight`), A* (`findPath`), helpers. Read its JSDoc.
- Target 60 fps on a mid-range laptop. Keep draw calls low (merge static geometry per material, InstancedMesh for repeats),
  constant light count (no shader recompiles mid-game), no per-frame allocations in hot paths.
- Quality presets live in `QUALITY` (`src/core/settings.js`): low / medium / high. Read `QUALITY[game.settings.quality]`.
  React to `settingsChanged` where it matters for you.

## The `game` context (built in `src/main.js`, owned by the lead)
Every module constructor receives `game`. Fields:
```
game.THREE, game.renderer (WebGLRenderer), game.scene, game.camera (PerspectiveCamera, fov 70, child of scene)
game.grid       Grid
game.events     EventBus  on(name, fn) -> unsubscribe, off, emit(name, payload)
game.settings   Settings  {sensitivity, volume (0..1), quality: 'low'|'medium'|'high', invertY, showFps}; set(key, value)
game.state      'menu' | 'playing' | 'paused' | 'note' | 'dead' | 'won'
game.progress   { fuses: 0, totalFuses: 5, notesRead: 0, startTime, endTime }
game.time       { elapsed, dt }   (elapsed counts only while playing)
game.player, game.world, game.enemy, game.audio, game.ui, game.post   (module instances)
game.start()    from menu: lock pointer, state -> 'playing'
game.pause()    state -> 'paused', exits pointer lock, ui shows pause menu
game.resume()   re-lock pointer, state -> 'playing'
game.restart()  reloads the page and auto-starts (sessionStorage flag)
game.quitToMenu() reloads the page to the main menu
game.win()      state -> 'won', emits 'playerWon'
game.lose(cause) state -> 'dead', emits 'playerDied' {cause}
```
Module lifecycle: `constructor(game)` (no heavy work), `async init()` (build meshes etc., called once at load, in
order world, player, enemy, post, ui; audio.init() is called on the first user gesture), `update(dt)` (called every
frame only while `game.state === 'playing'`, except `ui.update(dt)` and `audio.update(dt)` which run every frame).

## Events (name -> payload)
| event | payload | emitted by |
|---|---|---|
| `noise` | `{x, z, radius, source}` radius in metres the sound carries; source 'step'/'sprint'/'land'/'locker'/'item'/'world' | player, world |
| `footstep` | `{x, z, kind: 'walk'|'sprint'|'crouch'}` | player |
| `playerMove` | `{kind: 'jump'|'land'|'vault'|'slide'|'kick'|'swing'|'hit', x, z}` | player |
| `enemyLeap` | `{phase: 'load'|'air'|'land'}` | enemy |
| `flashlight` | `{on}` | player |
| `flashlightEmpty` | `{}` | player |
| `pickup` | `{kind: 'fuse'|'battery'|'note', id, x, z}` | world (after updating progress) |
| `fusesComplete` | `{}` | world, when progress.fuses === totalFuses |
| `hide` | `{hidden: bool, locker}` | player |
| `enemyState` | `{state, prev}` | enemy |
| `enemySpotted` | `{}` first time each chase starts | enemy |
| `scare` | `{kind: 'glimpse'|'slam'|'blackout'|'death'}` | world / enemy |
| `message` | `{text, duration}` subtitle-style hint at the bottom | anyone -> ui |
| `playerDied` | `{cause}` | game.lose |
| `playerWon` | `{}` | game.win |
| `settingsChanged` | `{key, value, settings}` | settings |
| `stateChanged` | `{state, prev}` | game |

## Module contracts

### Player — `src/player/player.js` (lead)
`new Player(game)`. Fields read by others:
- `position` THREE.Vector3 (feet, y=0), `eye` Vector3 (camera world pos), `forward` Vector3 (unit look dir, world)
- `velocity` Vector3, `speed` number, `isCrouching`, `isSprinting`, `isHidden`, `hiddenIn` (locker or null)
- `stamina` 0..1, `flashlightOn` bool, `battery` 0..1, `flashlight` (THREE.SpotLight, child of camera)
- `noise` 0..1 smoothed loudness of the player right now (0 silent, 1 sprinting)
- `enterLocker(locker)`, `exitLocker()`, `addBattery(amount)`, `kill(cause)`
- Interaction: each frame the player asks `game.world.getInteractable(eye, forward)` and shows its `prompt`
  via `game.ui.setPrompt(text|null)`; on E calls `interactable.interact()`.
Controls: WASD, mouse look (pointer lock), Shift sprint (stamina), C or Ctrl crouch (toggle), F flashlight, E interact,
Esc pause. Walk 2.6 m/s, sprint 5.0, crouch 1.3. Radius 0.35. Eye height 1.65 (crouch 1.0).
Noise radii per step: crouch 2 m, walk 7 m, sprint 18 m.

### World — `src/world/world.js` (+ any files in `src/world/`)
`new World(game)`; `async init()` builds the level from `game.grid`.
- Geometry: floor, ceiling, walls (merged per material), crates/vats (`C`), lockers (`L`), lamp fixtures (`*`),
  freight lift (`E`) with a fuse panel showing 0..5 fuses, pickups (`F` fuse, `B` battery, `N` note), set dressing.
- Procedural textures (canvas): stained concrete walls, tiled/wet floor, ceiling, rust, wax drips. Dark palette.
- Lighting: very low ambient/hemisphere light; `scene.fog = new THREE.FogExp2` or `Fog` (use `QUALITY.fogFar`).
  Lamp fixtures at `*` cells. A **pool** of `QUALITY.lampLights` PointLights (no shadows) is assigned each
  frame (or every few frames) to the nearest lamps to the player; pool size is fixed for the session (lights not in use
  get intensity 0, never removed). Every lamp flickers (some steadily dim, some stuttering, a few dead).
  Lamps near the enemy flicker hard (enemy within 8 m): `game.enemy.position`.
- `getInteractable(eye, forward)` -> nearest object within 2.2 m whose direction from the eye has dot(forward) > 0.8, or null.
  An interactable is `{ kind: 'fuse'|'battery'|'note'|'locker'|'exit', prompt: string, position: Vector3, interact() }`.
  - fuse: remove mesh, `game.progress.fuses++`, emit `pickup`, emit `message` ("Fuse 2 / 5"), when all: emit `fusesComplete`
    + message "All fuses found. Get to the freight lift."
  - battery: `game.player.addBattery(0.5)`, emit `pickup`.
  - note: `game.progress.notesRead++`, `game.ui.showNote(title, body)` (sets state 'note'), emit `pickup`.
  - locker: if `player.isHidden` prompt "Leave locker" -> `player.exitLocker()` else "Hide" -> `player.enterLocker(locker)`.
  - exit: if fuses < total prompt "The lift needs power (n / 5 fuses)" and interact emits a message; else prompt
    "Take the lift" and interact calls `game.win()`.
- `lockers`: array of `{ cell:{x,z}, position: Vector3 (standing point inside, y=0), facing: Vector3 (unit, out of the locker), mesh, open(t) }`.
  The locker cell is blocked in the grid; the player is placed at `position` while hidden and camera looks along `facing`.
- Scripted scares (sparingly, each once): after the 1st fuse a brief **glimpse**: lights in the player's area go out for
  ~1.5 s (`setBlackout(1.5)`) and emit `scare {kind:'glimpse'}`. After the 3rd fuse a distant **slam**: emit `noise`
  far from the player + `scare {kind:'slam'}`. Keep it to these.
- `setBlackout(seconds)` all lamps off for the duration.
- `update(dt)` flicker, light pool, pickup bob/rotation.

### Enemy — `src/enemy/enemy.js` (+ files in `src/enemy/`)
`new Enemy(game)`; `async init()` builds the procedural Tallow Man mesh (about 2.9 m upright, ~2.7 m stooped, thin, arms to the knees,
wick spines with tiny flickering flame sprites, slightly translucent waxy material, `MeshStandardMaterial` with
emissive tint is fine) at the `M` cell. Animate procedurally (walk cycle via limb rotation, head twitch).
- Fields: `position` Vector3, `state`, `awareness` 0..1, `distanceToPlayer`, `enabled` (debug can turn off), `mesh`.
- States: `patrol` (walk between `w` waypoints, choose randomly, pause sometimes, 1.6 m/s),
  `investigate` (heard something: path to the noise point at 2.4 m/s, look around 3-5 s),
  `chase` (knows where the player is: 4.4 m/s, slightly slower than sprint, faster than walk),
  `search` (lost the player: wander random points within 10 m of last known position for ~12 s, 2.0 m/s), back to patrol.
- Senses (it is blind):
  - **Hearing**: listens to `noise` events; if distance <= radius (halved when there is no line of sight), it becomes a
    target. Also continuous: `player.noise` vs distance each frame.
  - **Light**: if `player.flashlightOn` and line of sight between them and (distance < 9 m, or the enemy is inside the
    beam: angle between `player.forward` and dir-to-enemy < 30 deg and distance < 24 m) -> raises awareness fast, chase.
  - **Proximity**: within 2.2 m with LOS it senses the player regardless (unless hidden).
  - Awareness rises with stimuli and decays without; investigate at > 0.35, chase at > 0.8 or light in its face.
- Hiding: if `player.isHidden` the enemy cannot sense the player, **unless** it was in chase with LOS within the last
  1.0 s when the player entered the locker; in that case it walks to the locker and kills the player.
  Otherwise it goes to `search` around the last known position, may sniff near the locker (heartbeat moment), then leaves.
- Kill: in chase within 1.3 m (and not separated by a wall) -> `game.lose('tallow')` (death screen handles the scare).
- Must use `game.grid.findPath` (re-plan at most ~3 times/s), `grid.resolveCircle` for its own collision (radius 0.4),
  turn smoothly toward its heading.
- First 40 s of play the enemy stays in patrol and far away (spawn grace) so the player can learn controls.
- Emit `enemyState` on change and `enemySpotted` when a chase starts.
- Expose `getDebugInfo()` -> `{state, awareness, x, z, target}`.

### Audio — `src/audio/audio.js` (+ files in `src/audio/`)
`new AudioSystem(game)`; `init()` creates the AudioContext (called on first user gesture; must be idempotent and
safe to call more than once). All sound procedural with the Web Audio API (oscillators, filtered noise buffers,
convolver reverb made from a generated impulse response). Use `PannerNode` (`panningModel 'HRTF'`, `distanceModel
'inverse'`) for positional sounds; update the `AudioListener` from `game.camera` every frame.
- Master gain follows `settings.volume` (`settingsChanged`).
- Ambience: low drone + room tone + occasional distant drips/creaks/metal groans (positional, random places around the player).
- Footsteps on `footstep` events (vary per step; crouch quiet, sprint loud).
- Breathing when stamina is low (`player.stamina < 0.3`), heavier when sprinting.
- Enemy: positional loop following `game.enemy.position`: wet creaking/crackling (like melting wax + low groan), louder
  and more agitated in chase; its own slow heavy footsteps. Chase stinger on `enemySpotted`.
- Heartbeat: when the enemy is within ~14 m, rate and volume rise as it gets closer (also when hidden and it is near).
- SFX: `pickup` (fuse: metallic clink + hum, battery: click, note: paper), `flashlight` click, `hide` locker creak,
  `scare` glimpse (sharp stinger), slam (big boom), `playerDied` (screech + noise burst), `playerWon` (lift motor + bell).
- `update(dt)` runs every frame; when `state` is 'paused' or 'menu' duck everything (suspend or gain to 0).
- Expose `playSfx(name, pos?)` for others.

### Post-processing — `src/render/post.js`
`new PostFX(game)`; `init()`; `render(dt)` called every frame by main (instead of `renderer.render`); `setSize(w, h)`.
- EffectComposer: ScenePass (`scenePass.js`: scene, contact shading, lamp haze, bloom) -> one custom ShaderPass (film grain animated, vignette, chromatic aberration radial,
  slight desaturation / cold-green grade, subtle scanline-free) -> OutputPass.
- Uniform `fear` 0..1 (set by main from the enemy distance) boosts aberration, vignette and adds a pulse.
  `hurt`/`flash` 0..1 for scares (white/red flash decaying).
- Low quality (`QUALITY.post === false`): skip the composer and call `renderer.render(scene, camera)` directly.
  Switch live on `settingsChanged`.

### UI — `src/ui/ui.js` (+ `src/ui/ui.css`)
`new UI(game)`; `init()` builds all DOM inside `#ui` (index.html has `<div id="ui"></div>` over the canvas).
- Screens: **main menu** (title TALLOW, subtitle "Ashgrove Chandlery, sub-level 2", buttons Play / Settings / How to play),
  **pause** (Resume / Settings / Quit to menu), **settings** (mouse sensitivity 0.2-3, volume 0-1, graphics quality
  low/medium/high, invert Y, show FPS; Back), **how to play** (controls + goal), **death** ("YOU WERE RENDERED" or similar,
  time survived, fuses found, Retry / Main menu), **win** (escaped, time, notes found x/5, Play again / Main menu),
  **click to continue** overlay when pointer lock is lost while playing (also shown after auto-start reload).
- HUD: fuse counter (with small icons), stamina bar (shown only when not full), battery bar with flashlight icon,
  centre dot crosshair, interaction prompt `setPrompt(text|null)` ("[E] Take fuse"), subtitle line for `message` events,
  hidden-in-locker vignette slits overlay, FPS counter when enabled.
- `showNote(title, body)` -> state 'note' (pointer stays locked; E or Esc closes; game time paused) -> back to 'playing'.
- Death screen fades in after a short delay (main triggers the jump scare first: ~1.2 s).
- Style: dark, desaturated, serif title with a slight flicker, no external fonts (use Georgia / Times / system).
- Buttons call `game.start()`, `game.resume()`, `game.restart()`, `game.quitToMenu()`; settings call `game.settings.set()`.
- Menu buttons must have ids: `#btn-play`, `#btn-settings`, `#btn-howto`, `#btn-resume`, `#btn-quit`, `#btn-retry`,
  `#btn-menu`, `#btn-back`; screens ids: `#screen-menu`, `#screen-pause`, `#screen-settings`, `#screen-howto`,
  `#screen-death`, `#screen-win`, `#screen-click`. (Used by automated tests.)
- Listens to `stateChanged` to show/hide screens. `update(dt)` refreshes HUD from `game.player` / `game.progress`.

## Debug hooks (lead)
`?debug=1` exposes `window.__game` plus `game.debug = { teleport(cx, cz), giveFuses(n), enemyOff(), enemyTo(cx, cz), god }`.
