// TALLOW — entry point. Builds the shared `game` context, wires modules and runs the loop. See DESIGN.md.
import * as THREE from 'three';
import { Grid } from './core/grid.js';
import { EventBus } from './core/events.js';
import { Settings, QUALITY } from './core/settings.js';
import { Input } from './core/input.js';
import { Player } from './player/player.js';
import { World } from './world/world.js';
import { Enemy } from './enemy/enemy.js';
import { AudioSystem } from './audio/audio.js';
import { PostFX } from './render/post.js';
import { UI } from './ui/ui.js';
import { Items } from './player/items.js';
import { installDebug } from './core/debug.js';
import { Level } from './world/level.js';
import { ControlsUI } from './ui/controls.js';
import { Story } from './world/story.js';
import { Whispers } from './audio/whispers.js';
import { Intro } from './ui/intro.js';
import { installDifficulty } from './core/difficulty.js';
import { Sanity } from './player/sanity.js';
import { Ambience } from './world/ambience.js';
import { LampDecay } from './world/lampDecay.js';
import { Music } from './audio/music.js';
import { RunTimer } from './ui/timer.js';
import { Collection } from './ui/collection.js';
import { Achievements } from './ui/achievements.js';
import { Captions } from './ui/captions.js';
import { EvacPlans } from './world/evacPlans.js';
import { Brightness } from './render/brightness.js';
import { Calibration } from './ui/calibration.js';
import { SettingsTabs } from './ui/settingsTabs.js';
import { HowTo } from './ui/howto.js';
import { Tips } from './ui/tips.js';
import { Mic } from './audio/mic.js';
import { installFlow } from './ui/flow.js';
import { installDiskSave } from './core/diskSave.js';
import { Escape } from './world/escape.js';
import { loadTallowAssets } from './enemy/model.js';
import { dressCharacters } from './render/characters.js';
import { softerShadows } from './render/shadows.js';

const AUTOSTART_KEY = 'tallow.autostart';

/** Loading screen: bar position 0..1 and a line of text; resolves after the browser had a chance to paint it. */
function progress(k, text) {
  const b = document.getElementById('boot'); if (!b) return Promise.resolve();
  const bar = b.querySelector('.bar i'), s = b.querySelector('.s');
  if (bar) bar.style.width = Math.round(k * 100) + '%';
  if (s && text) s.textContent = text;
  return new Promise((r) => { setTimeout(r, 0); });
}

async function boot() {
  // the monster is over half of the download: fetch it first, so the bar follows real bytes (10% -> 65%)
  const TALLOW_BYTES = 4426912;
  await progress(0.1, 'Waking something up');
  await loadTallowAssets(undefined, (e) => progress(0.1 + 0.55 * Math.min(1, e.loaded / (e.lengthComputable && e.total ? e.total : TALLOW_BYTES))));
  await progress(0.67, 'Pouring the floor');
  const canvas = document.getElementById('game-canvas');
  const events = new EventBus();
  const settings = new Settings(events);
  const q = QUALITY[settings.quality] || QUALITY.medium;

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: q.antialias, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2) * q.pixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.shadowMap.enabled = true; // kept on for the whole session so shaders never recompile; lights toggle castShadow
  renderer.shadowMap.type = THREE.PCFShadowMap; softerShadows();
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);
  const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.05, 120);
  scene.add(camera);

  const game = {
    THREE, renderer, scene, camera, events, settings,
    grid: new Grid(),
    state: 'menu',
    progress: { fuses: 0, totalFuses: 5, notesRead: 0, totalNotes: 5, startTime: 0, endTime: 0 },
    time: { elapsed: 0, dt: 0 },
    debugMode: new URLSearchParams(location.search).has('debug'),
  };
  game.input = new Input(game, canvas);
  game.level = new Level(game); // picks this run's fuse/battery spots (rewrites game.grid) before the world is built

  game.setState = (s) => {
    if (s === game.state) return;
    const prev = game.state; game.state = s;
    events.emit('stateChanged', { state: s, prev });
  };
  game.start = () => {
    game.audio.init();
    if (game.state === 'menu') { game.progress.startTime = game.time.elapsed; }
    game.input.lock();
    game.setState('playing');
  };
  game.pause = () => {
    if (game.state !== 'playing') return;
    game.setState('paused');
    game.input.unlock();
  };
  game.resume = () => {
    if (game.state !== 'paused' && game.state !== 'note') return;
    game.audio.init();
    if (game.continuing) { game.continuing = false; if (game.level.restore(true)) return; }
    game.input.lock();
    game.setState('playing');
  };
  game.restart = () => { sessionStorage.setItem(AUTOSTART_KEY, '1'); location.reload(); };
  game.quitToMenu = () => { sessionStorage.removeItem(AUTOSTART_KEY); location.reload(); };
  game.win = () => {
    if (game.state !== 'playing' && game.state !== 'escaping') return;
    game.progress.endTime = game.time.elapsed;
    game.input.unlock();
    game.setState('won');
    events.emit('playerWon', {});
  };
  game.lose = (cause = 'unknown') => {
    if (game.state !== 'playing' && game.state !== 'note') return;
    if (game.debug?.god) return;
    game.progress.endTime = game.time.elapsed;
    game.setState('dead');
    events.emit('playerDied', { cause });
    game.input.unlock();
  };

  game.world = new World(game);
  game.player = new Player(game);
  game.enemy = new Enemy(game);
  game.audio = new AudioSystem(game);
  game.post = new PostFX(game);
  game.ui = new UI(game);
  game.items = new Items(game);

  await game.world.init();
  await progress(0.85, 'Hiding the fuses');
  await game.level.init();
  await game.player.init();
  await game.enemy.init();
  await game.post.init();
  await game.ui.init();
  await progress(0.92, 'Locking the gate');
  game.controls = new ControlsUI(game); // rebinding panel, gamepad menus, touch controls
  game.story = new Story(game); await game.story.init();
  game.evacPlans = new EvacPlans(game); game.evacPlans.init(); // framed fire-evacuation plans on a few walls
  game.whispers = new Whispers(game);
  game.intro = new Intro(game); game.intro.init();
  await game.items.init();
  installDifficulty(game);
  // atmosphere: sanity, drips/steam/dust, lamps dying over the run, dynamic music
  game.sanityMeter = new Sanity(game); game.ambience = new Ambience(game); game.lampDecay = new LampDecay(game); game.music = new Music(game);
  game.sanityMeter.init(); game.ambience.init(); game.lampDecay.init();
  for (const [k, C] of [['timer', RunTimer], ['collection', Collection], ['achievements', Achievements], ['captions', Captions]]) { game[k] = new C(game); game[k].init(); }
  game.howto = new HowTo(game); game.howto.init(); game.tips = new Tips(game); game.tips.init(); // guide: How to play pages, first-time tips
  // settings: brightness (+ first-launch calibration screen), then tabs (after every module has added its rows)
  game.brightness = new Brightness(game); game.calibration = new Calibration(game); game.calibration.init(); game.settingsTabs = new SettingsTabs(game);
  game.mic = new Mic(game); game.mic.init(); // opt-in microphone: your voice is a noise it hears
  installFlow(game); // New run panel (difficulty), death screen details, pause restart / wax press
  game.escape = new Escape(game); // the lift ride before the win screen
  installDiskSave(game); // wax-press save in localStorage + "Continue"
  dressCharacters(game); // warm rim light on you and on him
  installDebug(game);

  // Pointer lock lost while playing (Esc, alt-tab): pause.
  events.on('pointerlockLost', () => { if (game.state === 'playing') game.pause(); });

  const onResize = () => {
    const w = window.innerWidth, h = window.innerHeight;
    camera.aspect = w / h; camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
    game.post.setSize(w, h);
  };
  window.addEventListener('resize', onResize);
  events.on('settingsChanged', ({ key }) => {
    if (key !== 'quality') return;
    const qq = QUALITY[settings.quality] || QUALITY.medium;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2) * qq.pixelRatio);
    onResize();
  });

  // Warm-up: compile every shader once before the menu appears (avoids hitches on first sight of things).
  await progress(0.97, 'It is listening');
  renderer.compile(scene, camera);
  game.post.render(0);

  document.getElementById('boot')?.remove();
  game.events.emit('stateChanged', { state: 'menu', prev: null });
  if (sessionStorage.getItem(AUTOSTART_KEY) || game.continuing) {
    sessionStorage.removeItem(AUTOSTART_KEY);
    game.autoStarted = true;
    game.setState('paused'); // UI shows "click to continue"; first click resumes
  }

  // Main loop
  const timer = new THREE.Timer(); timer.connect?.(document);
  let fpsAcc = 0, fpsFrames = 0;
  game.fps = 60;
  /** One frame of game time. Tests call it directly (debug.step) to run faster than real time, without drawing. */
  let postDt = 0; // game time since the last drawn frame
  function step(dt, draw = true) {
    game.time.dt = dt;
    try {
      game.input.beginFrame(dt); game.controls.update(dt);
      if (game.state === 'playing') {
        game.time.elapsed += dt;
        game.items.update(dt); // before the player: it reads this frame's key presses, the player clears them
        game.player.update(dt);
        game.enemy.update(dt);
        game.world.update(dt);
        game.level.update(dt);
        game.story.update(dt);
        game.sanityMeter.update(dt); game.ambience.update(dt); game.lampDecay.update(dt);
      } else if (game.state === 'escaping') {
        game.world.update(dt);
        game.escape.update(dt);
      } else if (game.state === 'dead') {
        game.player.updateDead?.(dt);
        game.enemy.updateDead?.(dt);
        game.world.update(dt);
      }
      // fear for post FX: 0 far, 1 adjacent
      const d = game.enemy.distanceToPlayer ?? 99;
      const target = game.state === 'playing' ? THREE.MathUtils.clamp(1 - (d - 2) / 14, 0, 1) * (game.enemy.state === 'chase' ? 1 : 0.6) : (game.state === 'dead' ? 1 : 0);
      game.fear = THREE.MathUtils.lerp(game.fear || 0, target, 1 - Math.exp(-dt * 2));
      game.mic.update(dt);
      game.intro.update(dt);
      game.whispers.update(dt);
      game.audio.update(dt);
      game.music.update(dt); game.sanityMeter.updateAudio();
      game.ui.update(dt);
      game.timer.update(dt); game.achievements.update(dt); game.captions.update(dt);
      game.tips.update(dt);
      postDt += dt;
      if (draw) { game.post.render(postDt); postDt = 0; }
    } catch (e) {
      console.error(e);
    }
  }
  game.step = step;
  function frame(ts) {
    timer.update(ts);
    const raw = timer.getDelta();
    fpsAcc += raw; fpsFrames++;
    if (fpsAcc >= 0.5) { game.fps = fpsFrames / fpsAcc; fpsAcc = 0; fpsFrames = 0; }
    if (!game.debug?.manual) step(Math.min(raw, 0.05));
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  return game;
}

boot().catch((e) => {
  console.error(e);
  const b = document.getElementById('boot');
  if (b) { b.className = 'err'; b.textContent = 'Failed to start:\n' + (e && e.stack || e); }
});
