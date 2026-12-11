/**
 * BM Player: the Tools tab (v3.67.0)
 *
 * Small tools for everyday files, done on this computer: video and sound
 * (through the app's own mpv), images, PDFs, files, text and code, colour,
 * QR codes and passwords, and calculators. The list (tools/catalogue.js) is
 * searched as you type and grouped; a tool opens in the same place, with a
 * way back. Each group's code is loaded the first time one of its tools
 * opens, so the tab itself is light.
 *
 * Nothing leaves the computer: no tool sends a file or a word anywhere.
 */
import { GROUPS, TOOLS, find } from '../tools/catalogue.js';
import { h } from '../tools/ui.js';

export class ToolsDash {
  /** api: window.api (on the phone only its save). o: { osd(text, ms), openFile(path), app (true in the desktop app), touch (the phone: no focus moved, which brings up its keyboard) }. */
  constructor (api, o = {}) {
    this.api = api || null;
    this.o = o;
    this.inApp = o.app !== false && !!api?.tools;
    this.root = document.getElementById('tools-view');
    this.list = this.root.querySelector('#tools-list');
    this.search = this.root.querySelector('#tools-search');
    this.cats = this.root.querySelector('#tools-cats');
    this.home = this.root.querySelector('#tools-home');
    this.open = this.root.querySelector('#tools-open');
    this.panel = this.root.querySelector('#tools-panel');
    this.cat = 'all';
    this.current = null;
    this.ctx = {
      api: this.api,
      osd: (t, ms) => this.o.osd?.(t, ms),
      pathOf: f => { try { return this.api?.files?.pathOf?.(f) || ''; } catch (_) { return ''; } },
      openFile: p => this.o.openFile?.(p),
      inApp: this.inApp,
    };
    this.search.addEventListener('input', () => this.draw());
    this.search.addEventListener('keydown', e => { if (e.key === 'Enter') { const first = this.list.querySelector('.tl-tile'); if (first) first.click(); } });
    this.cats.addEventListener('click', e => { const b = e.target.closest('button[data-cat]'); if (!b) return; this.cat = b.dataset.cat; this.draw(); });
    this.list.addEventListener('click', e => { const b = e.target.closest('.tl-tile'); if (b) this.show(b.dataset.id); });
    this.root.querySelector('#tools-back').addEventListener('click', () => this.back());
    // a file dropped anywhere on an open tool goes to its drop zone, not to the player
    this.root.addEventListener('dragover', e => { if (this.current && this.panel.querySelector('.tl-drop')) e.preventDefault(); });
    this.root.addEventListener('drop', e => {
      const zone = this.current && this.panel.querySelector('.tl-drop');
      if (!zone || e.target.closest('.tl-drop')) return;
      e.preventDefault(); e.__bmHandled = true; zone.take?.(e.dataTransfer?.files);
    });
    this.root.addEventListener('keydown', e => { if (e.key === 'Escape' && this.current && !e.target.closest('input, textarea, select')) { e.preventDefault(); this.back(); } });
    this._drawCats();
    this.draw();
  }

  /** The tools there are here: all of them in the app, the page-only ones elsewhere. */
  available () { return TOOLS.filter(t => this.inApp || !t.app); }

  _drawCats () {
    const groups = [{ id: 'all', name: 'All' }, ...GROUPS.filter(g => this.available().some(t => t.group === g.id))];
    this.cats.innerHTML = '';
    for (const g of groups) this.cats.append(h('button', { type: 'button', 'data-cat': g.id, role: 'tab', text: g.name }));
  }

  draw () {
    const q = this.search.value;
    for (const b of this.cats.querySelectorAll('button')) { const on = b.dataset.cat === this.cat; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); }
    let tools = find(q, this.available());
    if (this.cat !== 'all') tools = tools.filter(t => t.group === this.cat);
    this.list.innerHTML = '';
    if (!tools.length) { this.list.append(h('p', { class: 'gm-none', text: 'No tool is called that. Try another word, like "compress", "pdf" or "colour".' })); return; }
    const tile = t => h('button', { type: 'button', class: 'tl-tile', 'data-id': t.id }, h('span', { class: 'tl-tile-name', text: t.name }), h('span', { class: 'tl-tile-sub', text: t.blurb }));
    if (q.trim()) { this.list.append(h('div', { class: 'tl-grid' }, tools.map(tile))); return; }
    for (const g of GROUPS) {
      const mine = tools.filter(t => t.group === g.id);
      if (!mine.length) continue;
      this.list.append(h('section', { class: 'tl-sec' }, h('h3', { class: 'tl-sec-h', text: g.name }), h('div', { class: 'tl-grid' }, mine.map(tile))));
    }
  }

  /** Opens a tool by its id. */
  async show (id) {
    const t = TOOLS.find(x => x.id === id);
    if (!t || (t.app && !this.inApp)) return false;
    this._stop();
    const g = GROUPS.find(x => x.id === t.group);
    this.root.querySelector('#tools-open-title').textContent = t.name;
    this.root.querySelector('#tools-open-sub').textContent = t.blurb;
    this.panel.innerHTML = '';
    this.home.hidden = true; this.open.hidden = false;
    this.current = { id, stop: null };
    try {
      const mod = await g.mod();
      if (this.current?.id !== id) return false;
      const stop = await mod[id](this.panel, this.ctx);
      this.current.stop = typeof stop === 'function' ? stop : null;
    } catch (e) {
      console.error('[BM Player] the tool could not open:', e);
      this.panel.append(h('p', { class: 'tl-status bad', text: 'This tool could not open: ' + (e.message || e) }));
    }
    if (!this.o.touch) this.panel.querySelector('input, textarea, select, .tl-drop, button')?.focus({ preventScroll: true });   // v3.69.0: not on the phone, where a focused field brings up the keyboard
    return true;
  }

  _stop () { try { this.current?.stop?.(); } catch (_) {} this.current = null; }

  back () {
    this._stop();
    this.panel.innerHTML = '';
    this.open.hidden = true; this.home.hidden = false;
    if (!this.o.touch) this.search.focus({ preventScroll: true });
  }

  /** The tab was left: a tool keeps going (a conversion runs on), nothing to do. */
  away () {}
}
