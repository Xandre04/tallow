// Notes collection: every note ever found (persisted across runs), readable from the menu and pause screens.
// The note list is read from src/world/notes.js at runtime and keyed by note id (falls back to its index).
import * as NOTES_MOD from '../world/notes.js';
import { load, save, el, ensureCss, addScreen, addNavButton } from './meta-common.js';

const KEY = 'tallow.notesFound.v1';

export function allNotes() {
  const list = NOTES_MOD.ALL_NOTES || NOTES_MOD.NOTES || [];
  return list.map((n, i) => ({ ...n, body: n.body ?? n.text, key: String(n.id ?? i), index: i }));
}

export class Collection {
  constructor(game) {
    this.game = game;
    const saved = load(KEY, []);
    this.found = new Set(Array.isArray(saved) ? saved.map(String) : []);
    this.selected = null;
  }

  init() {
    const g = this.game;
    ensureCss();
    const scr = addScreen(g, 'collection', 'Notes');
    this.titleEl = scr.title;
    scr.body.classList.add('meta-collection');
    this.listEl = el('ol', 'meta-notes-list');
    this.readEl = el('div', 'meta-note-read');
    scr.body.append(this.listEl, this.readEl);
    addNavButton(g, 'menu', 'btn-notes', 'Notes', () => this.open(), 'btn-howto');
    addNavButton(g, 'pause', 'btn-notes-pause', 'Notes', () => this.open(), 'btn-quit');
    g.events.on('pickup', (p) => { if (p.kind === 'note') this.onNote(p); });
  }

  /** Which note in NOTES a world pickup refers to: explicit noteId, then the world item's title, then id/index. */
  resolve(p) {
    const notes = allNotes();
    if (p.noteId !== undefined) { const n = notes.find((x) => x.key === String(p.noteId)); if (n) return n; }
    const it = this.game.world?.notes?.find?.((x) => x.id === p.id);
    const title = p.title ?? it?.title;
    if (title) { const n = notes.find((x) => x.title === title); if (n) return n; }
    return notes.find((x) => x.key === String(p.id)) || notes[p.id] || null;
  }

  onNote(p) {
    const n = this.resolve(p);
    if (n) this.markFound(n.key);
  }

  markFound(key) {
    key = String(key);
    if (this.found.has(key)) return;
    this.found.add(key);
    save(KEY, [...this.found]);
    this.game.events.emit('collectionChanged', this.progress());
  }

  progress() {
    const notes = allNotes();
    const found = notes.filter((n) => this.found.has(n.key)).length;
    return { found, total: notes.length };
  }

  open() { this.render(); this.game.ui.show('collection'); }

  render() {
    const notes = allNotes(), pr = this.progress();
    this.titleEl.textContent = `Notes  ${pr.found} / ${pr.total}`;
    this.listEl.replaceChildren();
    if (this.selected && !this.found.has(this.selected)) this.selected = null;
    for (const n of notes) {
      const got = this.found.has(n.key);
      const li = el('li', got ? 'found' : 'unfound');
      const b = el('button', 'meta-note-btn', got ? n.title : '???');
      b.disabled = !got;
      if (got) b.addEventListener('click', (e) => { e.stopPropagation(); this.game.ui.sfx?.(); this.selected = n.key; this.render(); });
      if (n.key === this.selected) li.classList.add('sel');
      li.appendChild(b);
      this.listEl.appendChild(li);
    }
    const sel = notes.find((n) => n.key === this.selected);
    this.readEl.replaceChildren();
    if (sel) {
      this.readEl.classList.add('paper');
      this.readEl.appendChild(el('h3', '', sel.title));
      for (const para of String(sel.body || '').split(/\n+/).map((s) => s.trim()).filter(Boolean)) this.readEl.appendChild(el('p', '', para));
    } else {
      this.readEl.classList.remove('paper');
      this.readEl.appendChild(el('p', 'meta-empty', pr.found ? 'Choose a note to read it.' : 'No notes found yet. They lie where the night shift left them.'));
    }
  }
}
