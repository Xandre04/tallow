// STORY: intro cutscene before a new game (~25 s, skippable). Text cards over black with a procedural soundtrack,
// then the screen fades in on sub-level 2 with a scripted first-person camera move that ends exactly on the
// player's start pose, so gameplay takes over without a cut.
// - Plays when the menu's Play button is pressed and settings.playIntro is on (the setting is added to the settings
//   screen from here). game.start() itself is untouched, so tests / restarts never see the intro.
// - Uses game.state 'intro' (no module updates run, UI shows no screen, HUD hidden).
// - Skip: any key or click (Esc too). A skip by key/click starts the game straight away (it is a user gesture, so
//   pointer lock works); when the intro runs to the end, or is skipped with Esc, the "click to continue" screen is
//   shown, because pointer lock needs a fresh gesture.
import * as THREE from 'three';
import { playIntroSound } from '../audio/introSound.js';

const DUR = 25.4;
const SCENE_IN = 16.6;   // fade from black to the level
const SLAM_AT = 21.6;
const CARDS = [
  { a: 0.8, b: 5.6, cls: 'center', text: 'In November 1931 the night shift of the Ashgrove Chandlery went down to sub-level 2.\nThey never came back up.' },
  { a: 6.1, b: 10.4, cls: 'center', text: 'Ninety-odd years later, a salvage tip: brass fittings, copper vats, an old freight lift that still runs on fuses.\nEasy money, if you are quick.' },
  { a: 11.0, b: 15.9, cls: 'center intro-small', text: 'The service lift still works.' },
  { a: 17.6, b: 21.1, cls: 'lower intro-title', text: 'Ashgrove Chandlery — sub-level 2' },
  { a: 22.1, b: 25.2, cls: 'lower', text: 'The gate slams shut behind you. The freight lift will need power to go back up.' },
];
const smooth = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
const _e = new THREE.Euler(0, 0, 0, 'YXZ');

export class Intro {
  constructor(game) {
    this.game = game;
    this.active = false;
    this.t = 0;
    this.sound = null;
  }

  init() {
    const g = this.game;
    if (!document.querySelector('link[data-story-css]')) {
      const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = './src/ui/story.css'; l.dataset.storyCss = '1';
      document.head.appendChild(l);
    }
    const root = document.getElementById('ui') || document.body;
    const el = this.el = document.createElement('div');
    el.id = 'intro'; el.className = 'story-intro';
    el.innerHTML = '<div class="intro-black"></div><div class="intro-cards"></div><div class="intro-skip">Press any key or click to skip</div>';
    root.appendChild(el);
    this.black = el.querySelector('.intro-black');
    this.cards = CARDS.map((c) => {
      const d = document.createElement('div'); d.className = 'intro-card ' + c.cls;
      for (const line of c.text.split('\n')) d.appendChild(Object.assign(document.createElement('p'), { textContent: line }));
      el.querySelector('.intro-cards').appendChild(d); return d;
    });
    this.addSettingRow();
    // Hijack the menu's Play button (capture phase on the UI root, before the button's own handler).
    root.addEventListener('click', (e) => {
      if (!e.target?.closest?.('#btn-play') || g.state !== 'menu' || g.settings.playIntro === false) return;
      e.stopPropagation(); e.preventDefault();
      g.ui?.sfx?.();
      this.play();
    }, true);
    const skipKey = (e) => {
      if (!this.active || this.t < 0.5) return;
      if (e.repeat) return;
      e.preventDefault?.();
      this.finish(e.code !== 'Escape');
    };
    window.addEventListener('keydown', skipKey);
    window.addEventListener('mousedown', (e) => { if (this.active && this.t >= 0.5) { e.preventDefault(); this.finish(true); } });
  }

  addSettingRow() {
    const g = this.game, box = document.querySelector('#screen-settings .settings');
    if (!box || document.getElementById('set-playIntro')) return;
    const row = document.createElement('label'); row.className = 'row check';
    row.innerHTML = '<span>Play intro</span><input id="set-playIntro" type="checkbox"><output></output>';
    box.appendChild(row);
    const inp = row.querySelector('input');
    inp.checked = g.settings.playIntro !== false;
    inp.addEventListener('change', () => { g.ui?.sfx?.(); g.settings.set('playIntro', inp.checked); });
    g.events.on('settingsChanged', () => { inp.checked = g.settings.playIntro !== false; });
  }

  /** Start the cutscene (from the menu). `onDone` optional. */
  play() {
    const g = this.game;
    if (this.active) return;
    g.audio?.init?.();
    this.active = true; this.t = 0;
    this.el.classList.add('on');
    this.black.style.opacity = '1';
    // camera path: from high in the north-west of the start room down to the player's eye
    const p = g.player, P = p.position, fy = p.yaw;
    const grid = g.grid;
    this.to = { x: P.x, y: 1.65, z: P.z, yaw: fy, pitch: 0 };
    // start point: 2 cells back from the start pose, kept on open floor
    let fx = P.x + Math.sin(fy) * 6, fz = P.z + Math.cos(fy) * 6;
    const r = grid.resolveCircle(fx, fz, 0.8); fx = r.x; fz = r.z;
    if (!grid.hasLineOfSight(P.x, P.z, fx, fz)) { fx = P.x + Math.sin(fy) * 2; fz = P.z + Math.cos(fy) * 2; }
    this.from = { x: fx, y: 2.25, z: fz, yaw: fy + 0.55, pitch: -0.28 };
    this.slamPos = { x: fx + Math.sin(fy) * 2, y: 1.5, z: fz + Math.cos(fy) * 2 };
    g.setState('intro');
    try {
      if (g.audio?.ambBus) g.audio.ramp(g.audio.ambBus.gain, 0, 0.6);
      this.sound = playIntroSound(g.audio, { slamAt: SLAM_AT, slamPos: this.slamPos });
    } catch (err) { console.warn('intro sound', err); }
    this.ambUp = false;
    this.update(0);
  }

  update(dt) {
    if (!this.active) return;
    const g = this.game;
    this.t += dt;
    const t = this.t;
    // black overlay
    const vis = smooth((t - SCENE_IN) / 2.4);
    this.black.style.opacity = String(1 - vis);
    for (let i = 0; i < CARDS.length; i++) {
      const c = CARDS[i];
      const o = Math.min(smooth((t - c.a) / 0.8), 1 - smooth((t - (c.b - 0.8)) / 0.8));
      const s = o > 0.001 ? o.toFixed(3) : '0';
      if (this.cards[i].style.opacity !== s) this.cards[i].style.opacity = s;
    }
    if (!this.ambUp && t > SCENE_IN && g.audio?.ambBus) { this.ambUp = true; try { g.audio.ramp(g.audio.ambBus.gain, 0.8, 1.5); } catch { /* audio optional */ } }
    // camera
    const u = smooth((t - SCENE_IN + 0.5) / (DUR - SCENE_IN - 0.3));
    const A = this.from, B = this.to;
    let yaw = A.yaw + (B.yaw - A.yaw) * u, pitch = A.pitch + (B.pitch - A.pitch) * u;
    // glance back toward the slam, then settle
    const gl = t > SLAM_AT ? Math.sin(Math.min(1, (t - SLAM_AT - 0.15) / 2.2) * Math.PI) : 0;
    if (gl > 0) yaw += gl * 0.55 * (1 - u * 0.5);
    let sx = 0, sy = 0;
    const k = t > SLAM_AT ? Math.max(0, 1 - (t - SLAM_AT) / 0.7) : 0;
    if (k > 0) { sx = (Math.random() - 0.5) * 0.05 * k; sy = (Math.random() - 0.5) * 0.05 * k; }
    const sway = Math.sin(t * 0.9) * 0.008 * (1 - u);
    const cam = g.camera;
    cam.position.set(A.x + (B.x - A.x) * u, A.y + (B.y - A.y) * u + Math.sin(t * 1.7) * 0.01 * (1 - u), A.z + (B.z - A.z) * u);
    _e.set(pitch + sx + sway, yaw + sy, 0); cam.quaternion.setFromEuler(_e);
    try { g.world?.lampSys?.update?.(dt); } catch { /* cosmetic */ }
    if (t >= DUR) this.finish(false);
  }

  /** End the intro. `gesture` true when called from a key/click handler (pointer lock allowed). */
  finish(gesture) {
    if (!this.active) return;
    const g = this.game;
    this.active = false;
    this.el.classList.remove('on');
    if (this.t < DUR) this.sound?.stop();
    if (g.audio?.ambBus) try { g.audio.ramp(g.audio.ambBus.gain, 1, 0.8); } catch { /* audio optional */ }
    g.player?.updateCamera?.(0, true);
    g.input?.endFrame?.(); g.input?.keys?.clear?.();
    g.progress.startTime = g.time.elapsed;
    g.events.emit('introEnded', { skipped: this.t < DUR });
    if (gesture) g.start();
    else { g.autoStarted = true; g.setState('paused'); }
  }

  get isPlaying() { return this.active; }
}
