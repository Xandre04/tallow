// How to play: rebuilds the body of #screen-howto (ui.js template) as five tabbed pages that fit a 1280x720 screen
// without scrolling. Key names are <kbd data-act="actionId"> filled from the action map, so rebinding updates them.
// The controls list (.keys) is kept and still filled by ControlsUI.renderHowto (src/ui/controls.js).
import { keyLabel, onActionsChanged } from '../core/actions.js';

const css = document.createElement('link');
css.rel = 'stylesheet'; css.href = new URL('./guide.css', import.meta.url).href;
document.head.appendChild(css);

const k = (id) => `<kbd data-act="${id}"></kbd>`;

const PAGES = [
  ['Basics', `
    <div class="col"><h3>Controls</h3><dl class="keys"></dl></div>
    <div class="col">
      <h3>Goal</h3>
      <p>The gate has shut behind you. Find the <b>5 fuses</b> hidden around the floor, power the panel and reach the <b>freight lift</b>.</p>
      <p>Some fuses are not lying out in the open. One sits behind a shutter in the boiler room, one in a locked cage.</p>
      <h3>Stay quiet, stay dark</h3>
      <p>It cannot see you. It hears you, and it finds light. Walk, don't run. Crouch ${k('crouch')} near it. Keep the flashlight ${k('flashlight')} off when it is close.</p>
      <p>The rest is down here to be learned. Turn the pages.</p>
    </div>`],
  ['The Tallow Man', `
    <div class="col">
      <h3>It is blind</h3>
      <ul>
        <li>It hears you. Footsteps carry, sprinting ${k('sprint')} most of all. Walls and closed doors muffle you.</li>
        <li>It is drawn to light. A beam pointed its way is a beacon.</li>
        <li>If it hears something it will come and look. Be somewhere else.</li>
        <li>If it finds you, run. It is a little slower than your sprint, but your breath is not endless.</li>
        <li>In a chase it can leap. It sinks down first: that is your moment to step aside.</li>
        <li>Cornered, hit it ${k('attack')}: left, right, shove. It throws it back for a few seconds. Then it braces.</li>
      </ul>
    </div>
    <div class="col">
      <h3>It changes</h3>
      <p>Take the <b>third fuse</b> and it will know. It stops, screams, and becomes something worse: faster, sharper of hearing, slower to give up a search.</p>
      <h3>It leaves wax</h3>
      <p>It drips as it walks. Fresh wax still glows orange and is wet underfoot; cooled wax is pale and old. A glowing trail means it passed moments ago.</p>
    </div>`],
  ['Hiding &amp; doors', `
    <div class="col">
      <h3>Hiding</h3>
      <ul>
        <li><b>Lockers</b> ${k('interact')}. Get in before it sees you: if it watched you hide, it will look.</li>
        <li><b>Under tables</b>, but only in the dark. Switch the light on down there and you give yourself away.</li>
        <li><b>Wall vents</b>: crawl in and through to the other end (${k('moveForward')} / ${k('moveBack')}). It cannot follow, but it hears the metal.</li>
        <li>When it comes close, hold your breath ${k('holdBreath')}. It burns stamina; run out and you gasp.</li>
        <li>With the microphone on (Settings, Audio), it hears you too. Keep your voice down.</li>
      </ul>
    </div>
    <div class="col">
      <h3>Doors</h3>
      <ul>
        <li>Tap ${k('interact')}: a fast shove or a slam. Loud.</li>
        <li>Hold ${k('interact')}: the door moves slowly and quietly, only while you hold.</li>
        <li>A closed door blocks its way and muffles sound. It opens doors on its own, and when it is chasing you it smashes them.</li>
      </ul>
    </div>`],
  ['Items', `
    <div class="col">
      <h3>Batteries</h3>
      <p>Your flashlight drains; the bar beside it shows what is left. Spare batteries lie around the floor. Switch it off when you can spare the light.</p>
      <h3>Bottles</h3>
      <p>Carry three. ${k('throw')} or right mouse throws one. The crash draws it to the sound: throw past it, never at your own hiding place.</p>
      <h3>Candles</h3>
      <p>Carry four. ${k('candle')} sets one down, lit: a small, quiet light for about a minute and a half. It only draws it from close by, and it pinches them out.</p>
    </div>
    <div class="col">
      <h3>Wind-up lantern</h3>
      <p>No batteries. ${k('lantern')} raises it and puts the flashlight away. Hold ${k('wind')} to wind it: a full wind gives about forty seconds of soft light, with no beam to give you away. Winding is loud.</p>
      <p>What you carry, and the keys for it, sit in the lower right corner.</p>
    </div>`],
  ['Down here', `
    <div class="col">
      <h3>Wax presses</h3>
      <p>Use a press ${k('interact')} to press your progress into the wax. Three impressions a run, and never while it is chasing you. Die, and you may wake beside the last one.</p>
      <h3>Boiler room</h3>
      <p>Four valves, marked I to IV. Open them in the right order and a shutter lifts. The wrong order sets the pipes hammering, every valve spins shut, and it hears. Someone chalked the order where the workers would see it.</p>
      <h3>The cage</h3>
      <p>A fuse behind a keypad. The four-digit code was written down on a note somewhere.</p>
    </div>
    <div class="col">
      <h3>The figures</h3>
      <p>Some of the wax figures are not empty. Wax gives way to warmth. What you do for them may change how your night ends.</p>
      <h3>Your nerve</h3>
      <p>Darkness, its nearness and every fright wear at you. The candle in the corner gutters, and you start to see and hear things that are not there. Light steadies you, slowly.</p>
      <h3>Plans</h3>
      <p>Some walls still carry the old evacuation plans. Stop and read one: it shows where you stand. Read the notes, too.</p>
    </div>`],
];

export class HowTo {
  constructor(game) { this.game = game; this.page = 0; }

  init() {
    const ui = this.game.ui, box = ui.root?.querySelector('#screen-howto .howto');
    if (!box) return;
    box.classList.add('guide');
    box.innerHTML = `
      <nav class="guide-tabs" role="tablist">${PAGES.map(([t], i) => `<button class="guide-tab" role="tab" data-page="${i}">${t}</button>`).join('')}</nav>
      <div class="guide-pages">${PAGES.map(([, html], i) => `<div class="guide-page" role="tabpanel" data-page="${i}">${html}</div>`).join('')}</div>
      <div class="guide-foot">&larr; &rarr; or 1-${PAGES.length} to turn the page</div>`;
    this.box = box;
    this.tabs = [...box.querySelectorAll('.guide-tab')];
    this.pages = [...box.querySelectorAll('.guide-page')];
    for (const t of this.tabs) t.addEventListener('click', (e) => { e.stopPropagation(); ui.sfx(); this.show(+t.dataset.page); });
    this.show(0);
    this.fillKeys();
    onActionsChanged(() => this.fillKeys());
    this.game.events.on('settingsChanged', ({ key }) => { if (key === 'bindings') this.fillKeys(); });
    this.game.events.on('keydown', ({ code }) => {
      if (ui.current !== 'howto') return;
      if (code === 'ArrowRight' || code === 'ArrowLeft') this.show((this.page + (code === 'ArrowRight' ? 1 : -1) + PAGES.length) % PAGES.length, true);
      else if (/^Digit[1-9]$/.test(code) && +code.slice(5) <= PAGES.length) this.show(+code.slice(5) - 1, true);
    });
    // Opening How to play always starts on the first page.
    const btn = ui.root.querySelector('#btn-howto');
    btn?.addEventListener('click', () => this.show(0));
    // The controls list was re-created: fill it.
    this.game.controls?.renderHowto?.();
  }

  show(i, sound = false) {
    if (i === this.page && this.pages[i]?.classList.contains('on')) return;
    this.page = i;
    this.tabs.forEach((t, j) => { t.classList.toggle('on', j === i); t.setAttribute('aria-selected', j === i ? 'true' : 'false'); });
    this.pages.forEach((p, j) => p.classList.toggle('on', j === i));
    if (sound) this.game.ui.sfx();
  }

  fillKeys() {
    if (!this.box) return;
    for (const el of this.box.querySelectorAll('kbd[data-act]')) el.textContent = keyLabel(el.dataset.act) || 'unbound';
  }
}
