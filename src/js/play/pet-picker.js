/**
 * PetPicker (v3.67.0): choosing the friend on the welcome screen, and the
 * blind box.
 *
 *   the arrows      the friend before or after: fox, puppy, kitten, bunny, panda
 *   the name        a list of the friends, and the colourways found for each
 *   Blind box       a box shakes, opens, and a friend comes out at random,
 *                   now and then in a rare colourway (pets/index.js has the
 *                   odds). What it gives is kept, and the list shows it.
 *
 * Shared by the desktop's welcome screen (app/effects.js) and the phone's
 * home tab (m-home.js). The phone passes its own list (a sheet): menu(items).
 */
import { PETS, WAYS, choice, show, drawBox } from '../pets/index.js';
import { sfx, VOICE } from './sfx.js';

const nameOf = id => PETS.find(p => p.id === id)?.name || 'Fox';
const wayOf = id => WAYS.find(w => w.id === id) || WAYS[0];
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// a colourway's swatch in the list
const SWATCH = { classic: 'linear-gradient(135deg,#f3a35a,#fff1df)', candy: 'linear-gradient(135deg,#dc85b8,#b38feb)', mint: 'linear-gradient(135deg,#5cb89e,#6ba9d6)', midnight: 'linear-gradient(135deg,#141a3d,#cbd6fa)', golden: 'linear-gradient(135deg,#6b450f,#ffe080)', aurora: 'linear-gradient(135deg,#2ec78f,#9e61f2)' };

export class PetPicker {
  /**
   * fox: a Fox3D or GeoFox. stage: where the fox is drawn (the box opens over it).
   * els: { prev, next, name, box, say } (any may be missing). onChange(pet, way): told after a change.
   * menu(items, title, sub): the phone's sheet; without it a small list opens under the name.
   */
  constructor ({ fox, stage, els = {}, onChange = null, menu = null }) {
    this.fox = fox; this.stage = stage; this.els = els; this.onChange = onChange; this.menu = menu;
    this.busy = false;
    const c = choice.get(); this.pet = c.pet; this.way = c.way;
    els.prev?.addEventListener('click', () => this.step(-1));
    els.next?.addEventListener('click', () => this.step(1));
    els.name?.addEventListener('click', () => this.list());
    els.box?.addEventListener('click', () => this.openBox());
    this._label();
  }

  /** The kept friend shown, once the fox is made. */
  async start () {
    if (this.pet !== 'fox' || this.way !== 'classic') await this._show(this.pet, this.way, false);
    this._label();
  }

  async _show (pet, way, voice = true) {
    try { await show(this.fox, pet, way); } catch (e) { console.warn('[BM Player] the friend could not be shown:', e.message); return false; }
    this.pet = pet; this.way = way;
    choice.set({ pet, way });
    this._label();
    if (voice) { sfx.play(VOICE[pet]); this.fox.react?.('happy'); }
    try { this.onChange?.(pet, way); } catch (_) {}
    return true;
  }

  _label () {
    const n = this.els.name; if (!n) return;
    const w = wayOf(this.way);
    n.textContent = nameOf(this.pet) + (w.id === 'classic' ? '' : ' · ' + w.name);
    n.setAttribute('aria-label', 'Your friend: ' + n.textContent + '. Choose another');
  }

  _say (text) { const s = this.els.say; if (!s) return; s.textContent = text; s.classList.remove('hidden'); clearTimeout(this._sayT); this._sayT = setTimeout(() => s.classList.add('hidden'), 3200); }

  /** The friend before (-1) or after (1), in its classic colours. */
  step (dir) {
    if (this.busy) return;
    const i = PETS.findIndex(p => p.id === this.pet);
    const next = PETS[(i + dir + PETS.length) % PETS.length].id;
    this._show(next, 'classic');
  }

  /** The friends and the colourways found, to choose from. */
  list () {
    if (this.busy) return;
    const found = choice.get().found.length, all = PETS.length * (WAYS.length - 1);
    const items = [];
    for (const p of PETS) for (const w of choice.waysFor(p.id))
      items.push({ pet: p.id, way: w.id, label: p.name + (w.id === 'classic' ? '' : ' · ' + w.name), on: p.id === this.pet && w.id === this.way, swatch: SWATCH[w.id] });
    const sub = `Rare colourways found: ${found} of ${all}. A blind box can give one.`;
    if (this.menu) { this.menu(items.map(it => ({ ...it, run: () => this._show(it.pet, it.way) })), 'Your friend', sub); return; }
    this._popover(items, sub);
  }

  _popover (items, sub) {
    const anchor = this.els.name; if (!anchor) return;
    document.querySelector('.pet-pop')?.remove();
    const pop = document.createElement('div');
    pop.className = 'pet-pop'; pop.setAttribute('role', 'menu');
    pop.innerHTML = `<p class="pet-pop-sub">${esc(sub)}</p>` + items.map((it, i) =>
      `<button type="button" role="menuitemradio" aria-checked="${it.on}" class="${it.on ? 'on' : ''}" data-i="${i}"><i style="background:${it.swatch}"></i>${esc(it.label)}</button>`).join('');
    document.body.appendChild(pop);
    const r = anchor.getBoundingClientRect(), pw = pop.offsetWidth || 220;
    pop.style.left = Math.max(8, Math.min(window.innerWidth - pw - 8, r.left + r.width / 2 - pw / 2)) + 'px';
    pop.style.top = Math.min(window.innerHeight - pop.offsetHeight - 8, r.bottom + 6) + 'px';
    const close = () => { pop.remove(); document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', key, true); };
    const away = e => { if (!pop.contains(e.target) && e.target !== anchor) close(); };
    const key = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); anchor.focus(); } };
    pop.addEventListener('click', e => { const b = e.target.closest('button[data-i]'); if (!b) return; const it = items[+b.dataset.i]; close(); this._show(it.pet, it.way); });
    setTimeout(() => { document.addEventListener('pointerdown', away, true); document.addEventListener('keydown', key, true); }, 0);
    pop.querySelector('button.on, button')?.focus();
  }

  /** A blind box: it shakes, opens, and a friend comes out. rand: for the checks. */
  async openBox (rand = Math.random) {
    if (this.busy) return null;
    this.busy = true;
    const got = drawBox(rand);
    const reduced = !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    let fx = null;
    if (this.stage && !reduced) {
      fx = document.createElement('div');
      fx.className = 'pet-boxfx' + (got.rare ? ' rare' : '');
      fx.innerHTML = '<div class="pb-box"><div class="pb-lid"></div><div class="pb-base"></div><div class="pb-ribbon"></div></div>' +
        Array.from({ length: 12 }, (_, i) => `<span class="pb-spark" style="--a:${i * 30}deg;--d:${60 + (i % 3) * 22}px"></span>`).join('');
      this.stage.appendChild(fx);
      this.stage.classList.add('pet-hiding');
      sfx.play('swoosh');
      await new Promise(r => setTimeout(r, 900));      // the shake
      fx.classList.add('open');
      sfx.play('unbox');
      await new Promise(r => setTimeout(r, 380));
    }
    await this._show(got.pet, got.way, false);
    this.stage?.classList.remove('pet-hiding');
    const kept = choice.opened(got);
    sfx.play(VOICE[got.pet]);
    if (got.rare) sfx.play('rare');
    this.fox.react?.(got.rare ? 'surprise' : 'happy');
    const w = wayOf(got.way);
    this._say(got.secret ? `The secret one: an ${w.name} ${nameOf(got.pet).toLowerCase()}!` : got.rare ? `A rare one: ${w.name} ${nameOf(got.pet).toLowerCase()}!` : `It's a ${nameOf(got.pet).toLowerCase()}!`);
    if (fx) setTimeout(() => fx.remove(), 1300);
    this.busy = false;
    return { ...got, boxes: kept.boxes };
  }
}
