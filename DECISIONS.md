# DECISIONS

Choices made without asking, one line each. Lead decisions first, then each module's own list.

## Lead / architecture
- Name and setting: **TALLOW**, the sealed sub-level of a 1930s candle works; monster "the Tallow Man" (blind, hunts by sound, drawn to light). Original story, see DESIGN.md.
- Plain ES modules, no build step. three.js r187 is **vendored** in `vendor/three` (only the addons we use) instead of a CDN, so the game works offline and versions can't drift.
- ES modules don't load from `file://`, so "one command" is `npm start` (a zero-dependency Node static server, `server.mjs`). Opening index.html directly shows a message explaining this. `python3 -m http.server` also works.
- The level is a hand-drawn ASCII grid (`src/core/map.js`, 45x33 cells of 3 m). The grid is the single source of truth for collision (circle vs cells), line of sight (DDA) and A* pathfinding, so player, enemy and world agree.
- Goal: 5 fuses then the freight lift. 5 optional story notes, 4 batteries.
- No doors that open/close: doorways are open gaps. Lockers are the hiding mechanic.
- Restart = page reload with a sessionStorage flag, then a "click to continue" screen (pointer lock needs a click). This avoids subtle state-reset bugs.
- Shadow map stays enabled for the whole session; quality only toggles the flashlight's `castShadow`, so no shader recompiles. Only the flashlight casts shadows.
- Lamps: fixed pool of 3/5/7 point lights (low/medium/high) assigned to the nearest lamp fixtures; constant light count.
- Quality presets: low = 0.75 pixel ratio, no shadows, no post-processing, 3 lamp lights; medium = 1.0, 512 shadows, post; high = 1.5, 1024 shadows, post, MSAA.
- Flashlight battery lasts 4 minutes of continuous use; batteries restore 50%.
- Interaction range raised to 2.5 m (from the 2.2 m in DESIGN.md) after play-testing: notes on the floor were too fussy to pick up.
- Pointer-lock failures (Chrome blocks re-locking for ~1 s after Esc) fall back to the pause screen instead of leaving the game running without mouse look.
- Testing: an in-page bot (`tools/bot.js`) drives the real player through the real input object (held keys, E presses), using the grid's A* to walk, with the enemy fully active. Debug hooks only exist with `?debug=1`.


## World module decisions
- Files: src/world/world.js (World class), lights.js (lamp pool + flicker), props.js (prop builders), textures.js (canvas textures), util.js (RNG, GeoBatch merger), notes.js (story notes 0..4).
- All static geometry is merged per (material, region chunk): 3 x 2 chunks (15 x 17 cells) x 7 materials (wall, floor, ceil, rust, wood, wax, metal) + 1 signs mesh = 41 static meshes; frustum culling works per chunk. Whole level visible worst case ~75 draw calls incl. shadow + post passes.
- No BufferGeometryUtils (not vendored): own GeoBatch merges with per-vertex tint colours (used for fake AO at wall corners / floor edges and per-face variation).
- Lockers: an 'L' cell is a solid block; its face toward the deepest open neighbour holds a bank of 3 lockers (middle one hideable) under a wall lintel. All 30 doors are one InstancedMesh; the hideable door swings open/shut (0.7 s) on every `hide` event; open(t) sets it directly.
- locker.position is 0.36 m behind the door, so the camera (eye 1.6) looks out through real 3 cm gaps between the eye-level door slats. locker.mesh is an empty Group at the door front (for positions); locker.interactable is non-enumerable to avoid a JSON cycle.
- Freight lift: free-standing rusted cage filling the 'E' cell, front facing the neighbour closest (walking) to the player start. The E cell is added to grid.extraBlocked so collision matches the cage. Exit interactable is at the gate front (reach it from the neighbouring cell).
- Lift feedback: 5 fuse slots (instanced, MeshBasic colour) light green as fuses are collected; indicator lamp red->green, car bulb on and the lattice gate collapses open when powered.
- Lamps: caged bare bulbs on conduit (31 '*' cells). Patterns by seeded RNG: ~13% dead (rare sparks), ~23% stutter, ~20% dim, rest steady; the lamp nearest the start is always steady, the lift-room lamp stutters.
- Light pool: QUALITY.lampLights PointLights created at init (decay 2, 13 m range, 38 cd) and never added/removed; nearest lamps re-picked every 0.25 s (distance + 9 m penalty without line of sight, dead lamps skipped); 0.25 s fade out/in when a slot moves. Lower quality later -> extra slots fade to intensity 0.
- Enemy within 8 m of a lamp -> random hard strobe (dead lamps sputter too). Blackout: all lamps 0, then a 0.5 s stutter back.
- Every lamp also has an instanced MeshBasic bulb, an additive halo (one Points draw) and a faint additive light cone (instanced, front faces only) so far lamps read as navigation beacons without real lights.
- Ambient: HemisphereLight 0.05; FogExp2 colour 0x070908 with density = 1.9 / QUALITY.fogFar (updated on quality change); scene.background set to the fog colour.
- Textures: canvas, tileable fBm value noise; albedos kept moderate (darkness comes from lighting, not black textures) so the flashlight makes surfaces readable. Bump maps reuse the colour canvas; floor has a separate roughness canvas (wet glossy patches).
- Shadows: only the flashlight casts. Static rust/wood/wax/metal batches, locker doors and lift gate cast; walls/floor/ceiling only receive.
- Pickups: fuses float and spin 0.5 m above a ring of candle stubs (glowing green glass, halo point); batteries are 6V lantern batteries with a faint glint; notes are paper on the floor beside lit candles. Collected items are hidden (visible=false), never removed.
- Interaction prompts are plain text ("Take fuse", "Hide", "Leave locker", "Read note", "Take battery", "Take the lift", "The lift needs power (n / 5 fuses)"); the UI adds the [E] key badge. While hidden only the occupied locker is returned.
- Extra feedback beyond the spec: battery pickup emits message "Flashlight battery"; fuse pickup emits noise radius 3 (source 'item'); the slam scare payload also carries x, z.
- Scares: glimpse 1.2 s after the 1st fuse (setBlackout(1.5) + scare glimpse); slam 2.5 s after the 3rd fuse at a random walkable cell 18-34 m away, preferring out of sight (noise radius 30, source 'world'). Timers run in world.update (game time).
- Set dressing: wall pipe runs with flanges/brackets and elbows into walls at outer corners, ceiling service pipes along north walls, drop pipes with valve wheels, junction boxes, doorway I-beam frames, wax puddles, candle stub clusters (some lit), hanging chains, painted signs ("NO NAKED LIGHTS", "VAT ROOM 3", "FREIGHT LIFT", scrawled "KEEP YOUR LIGHT DOWN" facing the start).
- 'C' cells: connected groups get a theme in turn: rendering vats (wax-filled, drips, feed pipes, chains), crate stacks / pallets of tallow blocks, candle shelves + dipping racks with hanging tapers.
- World exposes `lamps` (live records with current brightness f), `interactables`, `fuses`, `batteries`, `notes`, `lockers`, `lampSys`, `debugTakeFuse()`.

## Enemy (The Tallow Man) — decisions

- Split into `src/enemy/brain.js` (pure logic, no three.js, unit-testable in node), `model.js` (mesh + procedural animation), `enemy.js` (glue, public API).
- Mesh is ONE rigidly skinned `SkinnedMesh` (14 bones, every vertex 100% bound to one bone) + one `Points` for the flames: 2 draw calls + 1 shadow call, ~15k triangles.
- No addon merge utility is vendored, so model.js has its own small indexed-geometry merge.
- Wax look: lathe/sphere parts, fbm displacement along the normal, downward sag, noise-tinted vertex colours (grey to yellow), darker crevices, soot around wick roots, teardrop drips merged in.
- Waxy subsurface look done with a fresnel rim injected into MeshStandardMaterial (`onBeforeCompile`, fixed cache key): no transparency, so there are no sorting or shadow issues.
- Flames: additive point sprites with a teardrop shader, flicker per point phase, distance fade instead of scene fog, size clamped to 96 px. They flare when it is agitated and during the death frame.
- Featureless head: an elongated egg with a shallow shadowed hollow where a face would be, a soot seam down its middle, wax "tears", and one side slumped.
- Gait: long legs (1.9 m stride). The right leg drags (smaller swing, phase warp), and a forward dip of the torso on that step gives the lurch. Arms dangle when walking and reach forward in a chase.
- Head twitches are random snap-and-hold offsets, more frequent when it is agitated. Sniff pose: deeper stoop, head lowered and sweeping, rapid little jerks.
- Death frame: it crouches over the fallen player with its torso thrown forward, neck hanging, empty face turned to the camera (about 0.7 m away, at the view centre for the player's 0.5 rad death pitch), and claws raised either side. It trembles, the head jerks, the flames flare, and the wax is darkened so the flashlight doesn't blow it out.
- Death placement: root at 1.75 m from the player along the current line, pushed out of walls. It is raised with the still-falling death camera so the face stays in view.
- Awareness: investigate > 0.35, chase >= 0.8 only from a fresh player-sourced stimulus. Instant chase from proximity (< 2.2 m, LOS) or the flashlight held on it for 0.3 s within 13 m.
- Light gain: beam within 13 m 2.4/s, beam 13–24 m tapering 1.5–0.3/s, light on within 9 m 0.45/s.
- Hearing, per `noise` event: +0.10…0.35 (closer = more). The radius is halved without LOS.
- Hearing, continuous: `player.noise * 18 m` radius (sprint 18, walk ~7, crouch ~2) at 0.3/s.
- Non-player noises (world slams, the locker sound when the player is already hidden) cap awareness at 0.75, so they can only cause an investigate, never a chase. They are ignored during a chase.
- Awareness decay: 0.08/s in patrol and search, 0.06/s in investigate, 0.12/s in chase.
- In a chase it keeps tracking a player within 10 m with LOS (vibration/heat) even if they are silent and dark. Breaking LOS is the escape.
- A chase ends at the last known position once it hasn't sensed the player for 0.8 s (or 8 s total, or awareness < 0.35). It then goes to `search`.
- Post-chase cooldown: 14 s during which all gains are x0.4 and the flashlight instant-chase is disabled. Patrol bias toward the player also drops to 20% for 45 s after a chase.
- Patrol: random waypoint, avoiding the last 2 and any within 4 m. 50% of the time it picks among the 4 waypoints nearest the player. That rises to 80% after 150 s without an encounter (< 14 m) and falls to 20% for 45 s after a chase. 40% chance of a 1.5–4.5 s pause on arrival (60% of those with a sniff).
- Spawn grace (40 s of play): senses and noise off, patrol only to waypoints more than 35 m from the player.
- Hiding: if the player enters a locker while it is chasing and had LOS within the last 1.0 s, it walks to 1.25 m in front of the locker, reaches for 0.55 s, calls `locker.open(1)` and kills. Otherwise it searches the last known position. With 70% probability (locker within 12 m) one search point is in front of that locker, where it sniffs for 3.2 s and then leaves.
- Kill rule: chase, not hidden, < 1.3 m, grid LOS → `game.lose('tallow')`. If lose is refused (god mode) it retries after 2 s.
- `scare {kind:'death'}` is emitted once from the `playerDied` handler, so it also fires when `game.lose` is called directly.
- Navigation: A* via `grid.findPath` (radius 0.45). It re-plans only when the goal moved > 1 m or the path ended, at most every 0.33 s.
- In a chase it steers straight at the player when `hasClearPath` (checked every 0.15 s) and LOS hold.
- Turning: 3 rad/s (6 in chase); speed scales down with heading error. Movement is sub-stepped `resolveCircle(r = 0.4)`.
- Unstick: under 0.5 m of progress in 2 s → re-plan (and in a chase, use the path instead of steering straight for 1.5 s). The second time it drops the goal and nudges to the cell centre.
- `enabled = false`: no brain, no animation, no kills; noise and hide events are ignored; `distanceToPlayer` is still updated.
- Extra debug fields in `getDebugInfo()`: dist, los, detected, grace, cooldown, lockerKill, speed, killed, enabled, distanceToPlayer.
- Test hooks: `enemy.grace` (get/set seconds of grace left), `enemy.brain`, `enemy.path` (setter re-plans; used by `debug.enemyTo`).

## Audio decisions
- Files: src/audio/audio.js (AudioSystem: graph, loops, per-frame logic), synth.js (noise/IR/drive generation + Synth node factory), sfx.js (one-shot recipes table).
- AudioContext is created only in init(); the constructor also adds a capture pointerdown/keydown listener that calls init() so the menu drone starts on the first click (removed once the context runs).
- Graph: buses -> gameBus (state ducking) -> master (settings.volume^2 * 1.1) -> DynamicsCompressor (-12 dB, 6:1, 2 ms) -> 0.5 trim -> destination. The trim cancels Chrome's ~6 dB auto makeup gain, so quiet sounds pass at unity and stacks are held near -5 dBFS.
- Reverb: one shared ConvolverNode on a send bus, 2.5 s stereo IR of noise with a falling one-pole cutoff (darker tail) + early reflections, normalised to unit energy (normalize=false). A 3.2 kHz lowpass sits before it.
- uiBus and postBus (the death ringing) skip gameBus, so pause ducking and the death fade never touch UI clicks.
- State handling in update() by comparing game.state: menu = drone at 55%, no player/enemy; paused/note = gameBus 20%; dead = hold 1.3 s then linear fade to 0 over 2 s, enemy + player buses cut at once; won = enemy/player out, ambience fades over 6 s, bus fades after the bell (8-10 s).
- Enemy: one persistent chain (enemyMix -> lowpass muffle -> HRTF panner ref 2 / rolloff 1.4 / max 40 -> gameBus, plus wet send). Crackle is granular gain spikes scheduled on a looping noise source 120 ms ahead of the clock (automation only, no node creation); groan = 2 detuned saws through 3 formant bandpasses with an LFO pitch wobble; creak = stick-slip square through resonances. Per-state parameters in the ENEMY_STATE table.
- Enemy muffle: grid.hasLineOfSight checked every 0.15 s; no LOS -> lowpass 520 Hz and 75% level. Enemy mix also fades out beyond ~34-48 m (inverse model never reaches zero by itself).
- Enemy footsteps and sniffs are one-shots on the 'enemy' bus (into enemyMix) so they follow its panner and get muffled; steps every 1.5 m (2.0 m in chase) of measured travel; position jumps > 3 m (teleports) ignored.
- Heartbeat and breathing use persistent oscillators/noise whose gain and pitch are scheduled once per beat/breath, never per frame node creation.
- Breathing intensity = max(low stamina, exertion that builds while sprinting and decays ~14 s, exhausted=1). Hidden with the enemy < 10 m: quiet long held breaths with a 7.5 Hz tremolo (shaky).
- Heartbeat h = (14 - d) / 12, 60 -> 150 bpm, level 0.2 -> 0.65; hidden and enemy < 10 m forces h >= 0.45.
- One-shots: voice cap 24, oldest voice with priority <= new one is stolen, else the new sound is dropped. Voices are disconnected by a timer after their duration (not in OfflineAudioContext).
- Ambient one-shots (drip/creak/groan/thud/crackle) every 6-20 s at 8-25 m around the player, y 0.3-3 m, refDistance 5; their reverb send is scaled by 1/(1+0.05 d).
- Flashlight: {on} -> click on/off; {on:false, empty:true} -> dead click; flashlightEmpty -> bulb fizzle. hide {hidden:true} -> lockerClose (creak + clank), {hidden:false} -> lockerOpen.
- scare 'slam' without x/z plays 22 m from the player in a random direction; scare 'blackout' -> power-down sound; scare 'death' and playerDied share one guarded death sound (once per 3 s) + tinnitus ring.
- fusesComplete plays positionally at the freight lift cell ('E'), so it sounds distant.
- Test hook: init(ctx, {loops:false}) accepts an OfflineAudioContext; used to render and level-check every recipe.

## UI + post decisions
- Shared buttons (#btn-settings, #btn-back, #btn-retry, #btn-menu) exist once (ids unique) and are moved into a slot of whichever screen is shown (menu/pause, settings/howto, death/win).
- Win screen "Play again" is #btn-retry (calls game.restart()); death and win both use #btn-menu (game.quitToMenu()).
- Screen choice is derived from game.state (+ game.autoStarted) on stateChanged and again in a microtask, because main sets autoStarted after setState('paused').
- Clicking #screen-click clears game.autoStarted and calls game.resume(); later Esc pauses show the normal pause menu.
- Notes: E/Enter/Space/click closes -> 'playing'; Esc or pointerlockLost while in 'note' closes the note and calls game.pause() (ends in pause menu). Closing calls game.input.endFrame() so the closing key/click does not re-interact. 250 ms guard against key bounce.
- Settings Esc in settings/how-to acts as Back. Quality/checkbox changes apply immediately via settings.set.
- Death screen appears 1.6 s after playerDied; win fades the #fade layer to black for 1.5 s, then shows the win screen.
- HUD visible in 'playing' and 'note' only; values cached so the DOM only updates on change.
- Locker overlay: dark door with vertical vent slots (CSS gradients), toggled by 'hide' events and player.isHidden.
- Post: shader runs on linear HDR before OutputPass, all effects multiplicative; GAIN 1.075 compensates vignette/grade so mean brightness matches low quality (measured within ~2%).
- Post: renderer.info.autoReset = false and PostFX.render() resets it each frame, so info.render.calls counts the whole frame (scene + 2 post quads) instead of only the last pass.
- Post scares: glimpse = dark flash + aberration spike; blackout = dark flash; slam = small shock; death = red/white strobe 0.6 s then persistent distortion/noise while dead; hide = tighter darker vignette (smoothed).
- Enemy can only kill after it has been in chase for 0.9 s, so walking into it in the dark gives a moment to run (play-test: instant kills on contact felt unfair).
- Chase speed lowered from 4.4 to 4.1 m/s after automated play-tests: escapes were too rare even when breaking line of sight.

## Round 2 (lead)
- **Locker overlay removed.** Hiding now shows only the real view through the locker door's louvers (plus the post-processing vignette). The CSS grate is gone.
- **Floor types.** Five surfaces, each with its own look and footstep sound: glazed tile (rooms, default), poured concrete (the two cross corridors), diamond tread plate (pump room, lift landing), worn planks (packing and stock rooms), and wet (standing in any wax/water puddle). Zones are cell rectangles in `FLOOR_ZONES` (`src/core/map.js`); `world.getFloorType(x, z)` answers per step.
- Surfaces also change how far a step carries for the monster: metal x1.4, wet x1.2, wood x1.1, concrete x0.85. Metal floors are a risk, concrete corridors are the quiet route.
- **Footsteps** rebuilt: heavy boot model with a heel strike, then the sole rolling down (gap depends on gait: sprint 25-40 ms, walk 60-90 ms, crouch 110-160 ms), a body-weight thump under every surface, random pitch +-10% and level +-15% per step plus a small fixed left/right foot difference. Crouching rolls the foot down softly with almost no heel, sprinting adds gear jostle.
- **Jump scares** (`src/world/scares.js`, a small director). Total 7 kinds: the original glimpse (fuse 1), slam (fuse 3) and death, plus:
  - *Knock* (event): 60% chance when you hide, if the monster is more than 18 m away: after 3.5-5.5 s three heavy knocks on your locker door and a rattle. Nothing is there. Once.
  - *Lamp burst* (random): after 2.5 minutes, walking under a lit lamp can blow it (flash, sparks, glass). It stays dead and the pop is a noise the monster can hear. At most twice, 3 minutes apart.
  - *Figure down the corridor* (scripted): armed after fuse 2; fires the first time your beam points down a clear straight run of 9-14 m. A second, static Tallow Man stands there for half a second, then the lights stutter and it is gone. Once.
  - *Power surge* (event): all 5 fuses found. Lights die for 3 s, the switchgear bangs, and the monster howls from near the lift and heads there. Once.
  - Spacing: at least 70 s of play between any two scares (the surge only waits 8 s), never the same kind twice in a row, and none fire during a real chase.
- **Blender.** Only the lockers were rebuilt in Blender: they are the model you see closest and longest (you hide inside one), and louvers, bevels, hinges and a lever handle read clearly better than boxes. 824 + 786 triangles, 83 KB, no textures in the file (the existing procedural locker texture is applied in-game). Built by `blender/locker.py` with the `bpy` Python package, exported to `assets/models/locker.glb`, loaded with GLTFLoader. If the file fails to load the procedural locker is used.
- **The monster was re-sculpted in Blender** (on Vale's request). `blender/tallow_man.py` builds every body part as a cluster of metaballs (bones, ribs, hunched masses, wax runs) that fuse like soft wax, with negative metaballs carving a vertical gash of a mouth from chin to brow, burn holes instead of eyes and a sunken belly. Small real meshes add uneven human teeth inside the gash, black claws on fingers and toes, and a crown of burning wicks on the skull on top of the quills on its back. Parts are roughened with noise, decimated (about 25k triangles in total, one draw call) and vertex-coloured in Python (mottled wax, crevice darkening, soot running down from each wick, near-black voids).
- The sculpt keeps the existing code rig and animation: each part is modelled in its bone's local frame, so `model.js` just swaps the geometry in (`assets/models/tallow.glb`, 0.5 MB, no textures). Wick flames come from empties in the file; the crown flames ride the head bone. Without the file the procedural body is used.
- The wax albedo is muted to half in the material (it read bone-white under the flashlight) and darkened further in the death frame, where the maw now fills the screen.
- `blender/preview.py` renders the assembled figure with Cycles for checking the sculpt without the game.
- No Blender MCP was available in this thread, so no asset-library imports were used: nothing third-party was added.

## Hiding: breath holding, tables + vents, breathing and camera motion (feat/hiding)
- **Hold breath key: Space** (Shift also works, since sprinting means nothing while hidden). Space was unused and is already `preventDefault`ed in play. Works in lockers and under tables, not in vents (you are crawling).
- Holding drains stamina at 1/5 per s on top of cancelling the resting regen, so a full lung is ~5 s. At 0 you gasp: `player.exhausted` (no new hold until stamina > 0.35, same rule as sprint), a camera shake, and a `noise` {source 'gasp', radius 12} at the spot. Heard from within 60% of that radius (~7 m with line of sight) it gives the spot away; further away it only draws it over to investigate.
- What holding buys (`src/enemy/hiddenSense.js`): while it stands at your spot (search/investigate, within 2.6 m, not walking) it hears normal breathing with a hazard of 0.22/s (about half the time over a 3 s sniff); holding makes that 0. The chance it walks over to check the spot when a search starts drops from 70% to 15%, and if it arrives while you hold, 80% of the time it moves on after 0.6 s. Before this change a locker sniff never killed; now not holding your breath during one is the main way a hidden player dies, which is what note 4 tells you.
- Holding: game audio goes through a 650 Hz lowpass (inserted between `gameBus` and `master` by `src/audio/breathing.js`), the hidden vignette tightens (`post.hideTarget` 1.2), breathing sway stops and a faint strained tremor starts. The hint ("Hold SPACE...") shows the first time you hide in each run.
- **Placement is computed, not hard-coded** (`src/world/hidePlacement.js`, pure, node-testable), so it survives the level builder's map edits. Vents: straight ducts through a 1-2 cell flat wall between two quiet floor cells whose walking route is long (>= 12 cells), greedy best-shortcut then spread over the map; 2 pairs (4 grates). Tables: plain floor cells along a straight wall in a roomy area, away from doorways, pickups, lockers, waypoints and the start, and only if blocking the cell keeps everything reachable; 4 tables, 9+ cells apart, every other one has a cloth.
- **Tables block their whole cell** via `grid.extraBlocked` (the existing runtime hook), so A*, collision and the monster all just work; the table is 2.6 x 1.9 m so the invisible margin is only ~0.2 m at the front/sides. Tables do not block sight (low).
- Under a table: only with the flashlight off (otherwise the prompt refuses with a message); turning the light on under it throws you out with a small noise. Crawling in while it faces you (within 35 deg, 12 m, LOS; in patrol only within 6 m) counts as seen: it comes and pulls you out (the locker-kill path). Camera at 0.5 m (0.42 m under a cloth, looking out under the hem); the apron edge is at the top of the view.
- **Vents** are `noReach` spots: the brain never sets a locker-kill or sniff on them. Inside, W/S crawls (relative to where you look) at 0.85 m/s; reaching either end climbs out there (or E near an end). Every 0.7 m crawled emits `noise` {source 'vent', radius 9} at your position: it hears the metal and investigates, but cannot follow. The camera rides inside a real duct mesh in the wall (4 inward quads in the level's 'rust' batch); grates have a one-sided black backing so from the room they read as dark holes while from inside you see out through the slats.
- All new spots reuse `player.enterLocker/exitLocker` and the 'hide' event; spot objects carry `kind` ('table'/'vent'; lockers have none), `eyeHeight` and `noReach`. The locker door sfx is skipped for spots with a `kind`; tables rustle, vents clank (breathing.js).
- **Breathing** (`src/audio/breathing.js`) replaces the old breathing scheduler in audio.js (left in place, skipped when `audio.breathing` exists): one breath envelope per cycle over pink noise through two formants. Intensity = max(sprint exertion, low stamina, exhaustion, fear x0.7, post-hold/gasp recovery): 4.2 s calm breaths at rest down to ~1.2 s panting; level x0.55 crouched, x0.7 hidden; a 6.5 Hz shake when afraid or hidden with it near.
- **Camera motion** (`src/player/cameraFx.js`): breathing sway (rate and depth from exertion/fear), a fear tremor (sum of incommensurate sines, no random jitter), and a rock while crawling. It extends the existing view code: the walk bob and the scare `shake` are both multiplied by the new **Camera shake** setting (0-100%, default 100%, `settings.cameraShake`), so 0% removes all of it.
- New events: `breathHold` {held}, `gasp` {x, z}, `ventCrawl` {x, z}; new noise sources 'gasp' and 'vent'. New player fields: `breathHeld`, `crawlSpeed`, `hiding`, `camFx`.
