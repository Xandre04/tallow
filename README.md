<p align="center"><img src="docs/banner.png" alt="TALLOW: a first-person horror game" width="100%"></p>

<p align="center">
  <b>A short first-person horror game for the browser.</b><br>
  three.js · plain ES modules · no build step · no downloaded assets
</p>

<p align="center">
  <a href="https://xandre04.github.io/tallow/"><b>▶&nbsp;&nbsp;PLAY IN YOUR BROWSER</b></a><br>
  <sub>Chrome, Edge or Firefox on a desktop or laptop · keyboard and mouse · headphones recommended</sub>
</p>

<p align="center">
  <img src="docs/corridor.jpg" width="32%" alt="Something at the end of the corridor">
  <img src="docs/locker.jpg" width="32%" alt="Hiding in a locker">
  <img src="docs/death.jpg" width="32%" alt="The Tallow Man">
</p>

# TALLOW

A short first-person horror game for the browser, built with three.js. Everything you see and hear is generated in code
or modelled for this project (the monster and the lockers were built in Blender by script): no downloaded models, textures or sound files.

> Ashgrove Chandlery, sub-level 2. The candle works closed in 1931 after its night shift vanished. The gate has slammed
> behind you, and the freight lift needs five fuses. Something made of wax still walks the floor. It cannot see you.
> It hears you. And it is drawn to light.

## Play

**Online:** https://xandre04.github.io/tallow/ (nothing to install).

**Locally:**

Needs Node.js 18 or newer (no `npm install` required to play: three.js is already in `vendor/`).

```bash
npm start
```

Then open **http://localhost:8080** in Chrome, Edge or Firefox. Headphones are strongly recommended.

No Node? Any static server works, for example `python3 -m http.server 8080`. Opening `index.html` straight from disk
does **not** work, because browsers block ES modules on `file://` pages (the page tells you so).

## Controls

| Key | Action |
|---|---|
| W A S D | Move |
| Mouse | Look (click the game to capture the mouse) |
| Shift | Sprint (uses stamina) |
| C or Ctrl | Crouch (toggle). While sprinting: slide |
| Space | Jump. At a low bench: vault over it. In the air beside a wall: kick off it |
| Left mouse or X | Hit: left, right, then a shove. It does nothing to the Tallow Man |
| F | Flashlight on/off (the battery drains) |
| E | Interact: take fuses, batteries, bottles, candles, read notes, hide in / leave a locker, use the lift |
| G or right mouse | Throw a bottle (carry up to 3): it shatters where it lands and the noise draws the Tallow Man there |
| V | Light a candle on the floor in front of you (carry up to 4): a weak light for ~90 s |
| Q | Raise / lower the wind-up lantern (raising it puts the flashlight away; F does the reverse) |
| R (hold) | Wind the lantern: ~4.5 s to a full wind, ~40 s of light, no batteries. The ratchet is loud |
| Space (hold, while hidden) | Hold your breath |
| Esc | Pause |

All keys can be rebound in Settings > Controls (click a key, press the new one; Reset to defaults restores them).
**Gamepad** (standard mapping): left stick move, right stick look, LT/L3 sprint, B/R3 crouch, Y/RB flashlight,
A/X interact, A jump (when there is nothing to use), RT hit, Start pause; D-pad / left stick + A / B drive the menus. No mouse capture needed.
**Touch** (phones/tablets, or force with `?touch=1`): left thumb joystick, drag on the right half to look,
on-screen Run / Crouch / Light / Use / Jump / Hit buttons and a pause button.

## How to play

- Find the **5 fuses** hidden around the floor, then take the **freight lift** (bottom-right of the map) to escape.
- The Tallow Man is **blind**. It hears footsteps (sprinting carries far, walking less, crouching barely) and it is
  **drawn to light**: shining the flashlight at it, or having it on nearby, gets its attention fast.
- Break line of sight, kill your light, and **hide in a locker** to lose it. If it sees you climb in, it will open the door.
- Batteries refill the flashlight. Thirteen notes tell the story of the place.
- **Bottles** lie around the floor: throw one and the crash draws the Tallow Man to where it breaks.
- **Candles** give a small warm light for about 90 s. They don't give you away, but if it passes close it comes to the
  flame and pinches it out.
- Somewhere near the start is a **wind-up lantern**: no batteries, a dim wide light for about 40 s per full wind, but
  winding it is loud.
- Floors matter: metal plate and puddles are loud, the concrete corridors are quiet.
- A run takes about 10–20 minutes.

- Lost? Some rooms have an old **fire-evacuation plan** on the wall. Press E to look closer. Each one shows only the area
  around it, with "You are here" and the way to the lift, and some are out of date.
- Press **Play** to pick a difficulty (Easy, Normal, Hard, Nightmare). The pause menu can restart the run or take you back
  to the last wax press, and the death screen tells you where and how you were caught, with a tip.

Settings (main menu or pause) are in tabs: **Game** (difficulty, intro, run timer, mouse), **Audio** (volume, music),
**Video** (quality, brightness, calibration, FPS), **Controls** (rebinding, gamepad, touch) and **Accessibility**
(captions, camera shake). The first launch asks you to calibrate brightness.
Use **Low** on weaker laptops: it turns off shadows and post-processing and lowers the resolution.

## What's in the level

- **Doors** open and close with E (tap = fast and loud, hold = slow and quiet). The Tallow Man hears them, opens them on
  patrol and smashes them down when it is chasing you.
- **Hiding**: lockers, under tables (light off) and wall vents that crawl through to another room. Hold **Space** while
  hidden to hold your breath; run out and you gasp.
- **Microphone (optional)**: turn it on in Settings → Audio and your real voice becomes a sound in the level. A whisper
  carries a few metres, a scream carries across the floor, and talking in a locker with it close by gives you away.
  The mic is only measured for loudness in your browser; nothing is recorded or sent. Headphones work best.
- **Puzzles**: a valve sequence in the boiler room (the order is chalked on a tunnel wall) and a keypad cage whose code is
  in a note. Fuse and battery spots change every run.
- **Wax presses** save your progress (3 uses per run); after death you can return to the last press, and **Continue** on the main menu picks the run up again after you close the tab. The save covers items, doors, effigies, notes, lamps, sanity, the monster's form and scares (achievements and the run timer are never rolled back).
- **Second ending**: free the three workers sealed in wax (hold your light on them, then break them) before you leave.
- **The Tallow Man hunts**: if it hasn't found you for a while it drifts toward your part of the floor and follows
  noises it "heard" a few rooms away; after a chase it backs off for a minute or two.
- **Tips**: short first-time hints for each item, door, vent, table, press and effigy (can be turned off or reset).
- **Second form**: after the third fuse the Tallow Man changes and gets faster. It leaves wax trails and softens under
  hot lamps.
- **Light and surfaces**: the nearest lamp throws soft shadows, haze hangs under distant lamps, floors have relief, worn shine and grit, and flooded patches mirror the room (Medium and High; Low keeps the relief and drops the rest).
- **Atmosphere**: a sanity meter that distorts the picture and sound in the dark, lamps that die as the night goes on,
  dynamic music that rises as it gets close, whispers, drips, steam and dust in the beam.
- **Extras**: an intro (skippable, can be turned off), difficulty levels (Easy to Nightmare), run timer and best times,
  12 achievements, a notes collection (13 notes), sound captions, camera shake and music volume sliders.

## The models

Both are made in Blender with Python (`blender/*.py`, run with `pip install bpy`), exported as low-poly `.glb` and loaded
with GLTFLoader. No downloaded or AI-generated assets.

The same scripts also run inside a desktop Blender (Scripting tab, or over the MCP for Blender add-on on
`localhost:9876`) to tweak a model by eye before re-exporting it to `assets/models/`. Each model has a procedural
fallback in code, so the game still runs if a `.glb` is missing.

<p align="center">
  <img src="docs/monster-render.jpg" width="28%" alt="The Tallow Man, Blender render">
  <img src="docs/monster-face.jpg" width="68%" alt="In game: its face under the flashlight, and its second form">
</p>

**The Tallow Man** (`blender/tallow_man.py` → `assets/models/tallow.glb`, about 45k triangles, 2K baked textures): a
starved, too-tall worker rendered down into his own candles, and rotting under the wax: green, bruised skin, open
wounds, bare bone. Half the face has slid off a real skull (a BodyParts3D scan, see `CREDITS.md`) that is melting too, and
one milky eye is sinking into its socket with it; the other
is sealed under slumped wax with an ember behind it. The jaw hangs from strings of cheek and really moves: slack when it
wanders, ticking when it listens, torn wide in a chase. Ribs, a hollow belly with a fire in it, a cape of old wax, half-burnt
candles growing out of its skull and shoulders, and the skulls, faces and hands of its victims pressing out from inside. After the
third fuse its skull splits open and it grows a second pair of arms.

It is sculpted in code as a signed distance field (`blender/wax_sdf.py`) with the skull scan as a distance volume inside it, meshed at about 2.4 million triangles, decimated,
skinned to 17 bones, and its colour, normal and surface maps are baked straight from the sculpt.

<p align="center"><img src="docs/soul.jpg" width="70%" alt="The trapped souls: three praying figures of wax"></p>

**The trapped souls** (`blender/soul.py` → `assets/models/soul.glb`, about 15k triangles each): the night shift, still
praying where the wax took them. One bows over joined palms with a candle grown out of the crown, one cries out around the
wick burning in its mouth, one has sunk to the waist and holds up hands whose fingertips are alight. Hold your light on
one until the wax gives, then free it: the flame gutters out and the figure slumps into its puddle.

**Lockers** (`blender/locker.py` → `assets/models/locker.glb`). The evacuation plans are drawn at runtime from the level
map:

<p align="center"><img src="docs/evac-plans.jpg" width="90%" alt="The evacuation plans"></p>

## Architecture

Plain ES modules, no build step, no backend. `index.html` maps `three` to the vendored copy in `vendor/three`.

```
index.html            canvas + #ui overlay + import map
server.mjs            zero-dependency static server (npm start)
src/main.js           builds the shared `game` context, state machine (menu/playing/paused/note/escaping/dead/won), main loop
src/core/
  map.js              the level as an ASCII grid (45 x 43 cells of 3 m)
  grid.js             collision (circle vs cells), line of sight (grid DDA), A* pathfinding with path smoothing
  events.js           small event bus the modules talk through
  settings.js         persistent settings + quality presets (QUALITY)
  input.js            keyboard, mouse, pointer lock
  debug.js            test hooks, only with ?debug=1
src/player/player.js  movement, stamina, crouch, flashlight + battery, footstep noise, interaction, lockers, death camera
src/player/           motion.js (jump, vault, slide, wall kick), gait.js (planted feet), body.js (the visible body and its IK),
                      melee.js (hits and shoves), move-sfx.js
src/player/items.js   bottles (throw physics, shatter noise), placed candles + their light pool, wind-up lantern; ITEM_KEYS
src/world/            level geometry (merged per region), canvas textures, props, lockers, lift, pickups,
                      notes, lamp light pool + flicker, scripted scares
src/enemy/            brain.js (senses, awareness, patrol/investigate/chase/search state machine; no three.js),
                      model.js (procedural skinned wax figure + animation), enemy.js (glue),
                      moves.js (leap, climbing, hand on the wall, blows), ragdoll.js (physics when he is struck)
src/audio/            Web Audio synthesis: ambience, footsteps, breathing, heartbeat, positional enemy voice (HRTF),
                      reverb, one-shot effects; mic.js: opt-in microphone hearing
src/render/post.js    EffectComposer: film grain, vignette, chromatic aberration, grade, fear and scare flashes
src/world/scares.js   scare director: knock, lamp burst, figure in the corridor, power surge, plus 3 of 4 more dealt per run
src/world/escape.js   the lift ride between taking the lift and the win screen
src/core/diskSave.js  the last wax-press save in localStorage and the menu's Continue
src/ui/               menus, settings, HUD, notes, death and win screens (DOM over the canvas)
assets/models/        player.glb (your body, `python blender/player_body.py`), tallow.glb (the monster), soul.glb (the trapped souls) and locker.glb, made in
                      Blender, loaded with GLTFLoader; each has a procedural fallback
blender/              tallow_man.py, soul.py and locker.py build those files (`pip install bpy scikit-image scipy
                      fast-simplification`, then `python blender/tallow_man.py`); preview.py renders the posed monster with Cycles
tools/                automated play-through bot used for testing (Playwright)
```

Modules never import each other. Each gets the shared `game` object (`game.player`, `game.enemy`, `game.grid`,
`game.events`, ...) and talks through events such as `noise`, `footstep`, `pickup`, `hide`, `enemyState`, `scare`.
`DESIGN.md` has the full contracts; `DECISIONS.md` lists the choices made along the way.

### Testing

`npm test` runs every check in `tools/` (`npm test -- level doors` runs only those). `node tools/balance.mjs` plays whole runs
in fast-forward and prints how long they took.

`tools/play.mjs` launches Chrome with Playwright, clicks Play and injects `tools/bot.js`, which plays the game through
the real input object (held keys and E presses), with the monster fully active. It logs every pickup, enemy state
change, scare, death and win, takes screenshots, and reports console errors. To run it you need `npm install` (for
Playwright) and a running server:

```bash
npm install && npm start &
node tools/play.mjs myrun '{"maxMin":14}'
```
