/**
 * BM Player: the Films tab (v3.71.0)
 *
 * Your film folders as a library. Each series is found from its files' names
 * (S01E02, 1x02, a season's folder, or a folder of numbered files) and put in
 * order, season by season. Everything else is a film. A frame of each film,
 * taken by mpv a little way in, is its poster (main/films-service.js keeps
 * them). Continue watching is at the top: what you stopped part of the way
 * through, and the next episode of a show you finished one of.
 *
 * The folders are kept in localStorage, and so is the last look through them,
 * so the tab shows at once and looks again in the background. Nothing leaves
 * the computer.
 */
import { escapeHtml, fileURL, pickFolder, fmtSec } from '../util.js';
import { buildLibrary, parseName, episodeLabel, keyOf } from '../modules/film-names.js';
import { continueList, setWatched, onWatching, progressMap } from '../modules/watching.js';
import history from '../modules/history.js';
import { ICONS } from '../icons.js';

const FOLDERS = 'bm_film_folders', SCAN = 'bm_film_scan', VIEW = 'bm_films_view';
const STALE = 10 * 60 * 1000;
const read = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v ?? d; } catch (_) { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (_) { return false; } };
const nameOf = p => String(p).split(/[\\/]/).pop() || String(p);
const lower = p => String(p).replace(/\\/g, '/').toLowerCase();
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

/** What a file is called on a card: the film's title and year, or the show and its episode. */
export function titleOf (path) {
  const i = parseName(path);
  if (!i) return { title: nameOf(path), sub: '' };
  if (i.kind === 'episode') return { title: i.show, sub: episodeLabel(i) + (i.title ? ' · ' + i.title : '') };
  return { title: i.title || nameOf(path), sub: i.year ? String(i.year) : '' };
}

export class FilmsDash {
  /** api: window.api. o: { osd(text, ms), play(path, at) }. */
  constructor (api, o = {}) {
    this.api = api || null;
    this.o = o;
    this.root = document.getElementById('films-view');
    const q = s => this.root.querySelector(s);
    this.ui = {
      home: q('#films-home'), show: q('#films-show'), scroll: q('#films-scroll'), count: q('#films-count'),
      search: q('#films-search'), chips: q('#films-chips'), sort: q('#films-sort'),
      folders: q('#films-folders'), foldersBtn: q('#films-folders-btn'),
      cont: q('#films-cont'), contSec: q('#films-cont-sec'), shows: q('#films-shows'), showsSec: q('#films-shows-sec'),
      films: q('#films-films'), filmsSec: q('#films-films-sec'), empty: q('#films-empty'), status: q('#films-status'),
      sTitle: q('#fs-title'), sSub: q('#fs-sub'), sPlay: q('#fs-play'), seasons: q('#fs-seasons'), eps: q('#fs-eps'), sScroll: q('#fs-scroll'),
    };
    this.folders = read(FOLDERS, []).filter(f => typeof f === 'string' && f);
    const v = read(VIEW, {});
    this.kind = ['all', 'shows', 'films'].includes(v.kind) ? v.kind : 'all';
    this.sortBy = v.sort === 'name' ? 'name' : 'added';
    this.lib = { shows: [], films: [] };
    this.scanned = null;
    this.openShow = null;
    this.season = null;
    this.posters = new Map();      // path -> file URL, or '' while it is made
    this._wire();
    const cached = read(SCAN, null);
    if (cached && Array.isArray(cached.files) && sameFolders(cached.folders, this.folders)) this._use(cached.files.map(([path, size, mtime, added]) => ({ path, size, mtime, added })), cached.state || [], cached.at);
    this.draw();
  }

  _wire () {
    const u = this.ui;
    this.root.querySelector('#films-add')?.addEventListener('click', () => this.addFolder());
    this.root.querySelector('#films-rescan')?.addEventListener('click', () => this.scan(true));
    u.foldersBtn?.addEventListener('click', () => this._toggleFolders());
    u.folders?.addEventListener('click', e => {
      const b = e.target.closest('[data-rm]');
      if (b) this.removeFolder(this.folders[+b.dataset.rm]);
    });
    u.search?.addEventListener('input', () => this.draw());
    u.search?.addEventListener('keydown', e => { if (e.key === 'Escape' && u.search.value) { u.search.value = ''; this.draw(); e.stopPropagation(); } });
    u.chips?.addEventListener('click', e => { const b = e.target.closest('[data-k]'); if (!b) return; this.kind = b.dataset.k; this._saveView(); this.draw(); });
    u.sort?.addEventListener('change', () => { this.sortBy = u.sort.value === 'name' ? 'name' : 'added'; this._saveView(); this.draw(); });
    // a card: its own buttons, or play it (a show opens its page)
    const onCard = e => {
      const c = e.target.closest('[data-p], [data-show]');
      if (!c) return;
      const tick = e.target.closest('[data-tick]');
      if (tick) { e.stopPropagation(); this._tick(tick.dataset.tick); return; }
      if (c.dataset.show != null) { this.showPage(c.dataset.show); return; }
      this.o.play?.(c.dataset.p, +c.dataset.at || 0);
    };
    for (const g of [u.cont, u.shows, u.films, u.eps]) {
      g?.addEventListener('click', onCard);
      g?.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.target.closest('[data-p], [data-show]')) { e.preventDefault(); onCard(e); } });
    }
    this.root.querySelector('#fs-back')?.addEventListener('click', () => this.home());
    u.seasons?.addEventListener('click', e => { const b = e.target.closest('[data-s]'); if (!b) return; this.season = +b.dataset.s; this._drawShow(); });
    u.sPlay?.addEventListener('click', () => { const p = u.sPlay.dataset.p; if (p) this.o.play?.(p, +u.sPlay.dataset.at || 0); });
    this.root.addEventListener('keydown', e => { if (e.key === 'Escape' && this.openShow) { e.preventDefault(); this.home(); } });
    onWatching(() => this._refreshLater());
    history.onChange?.(() => this._refreshLater());
    u.empty?.addEventListener('click', e => { if (e.target.closest('[data-act="add"]')) this.addFolder(); });
    // posters as their cards come near
    this.io = 'IntersectionObserver' in window ? new IntersectionObserver(es => {
      for (const e of es) if (e.isIntersecting) { this.io.unobserve(e.target); this._poster(e.target); }
    }, { root: null, rootMargin: '500px 0px' }) : null;
  }

  /** The tab was opened: look through the folders again if it has been a while. */
  shown () {
    this._dirty = false;
    if (this.openShow) this._drawShow(); else this.draw();
    if (this.folders.length && (!this.scanned || Date.now() - this.scanned > STALE)) this.scan(false);
  }

  async addFolder () {
    const dir = await pickFolder(this.api);
    if (!dir) return;
    if (this.folders.some(f => lower(f) === lower(dir))) { this.o.osd?.('That folder is in the library already', 2200); return; }
    this.folders = [...this.folders, dir];
    write(FOLDERS, this.folders);
    this._drawFolders();
    this.scan(true);
  }
  removeFolder (dir) {
    if (!dir) return;
    this.folders = this.folders.filter(f => f !== dir);
    write(FOLDERS, this.folders);
    if (this.files) this._use(this.files.filter(f => !lower(f.path).startsWith(lower(dir).replace(/\/?$/, '/'))), (this.state || []).filter(s => s.path !== dir), this.scanned);
    this._save();
    this._drawFolders();
    this.draw();
    this.o.osd?.('Taken out of the library. The files stay where they are.', 2600);
  }

  /** Looks through the folders. force: even if it looked a moment ago. */
  async scan (force) {
    if (!this.api?.films?.scan || this._scanning) return;
    if (!this.folders.length) { this._use([], [], Date.now()); this.draw(); return; }
    if (!force && this.scanned && Date.now() - this.scanned < 5000) return;
    this._scanning = true;
    this._status('Looking through your folders…');
    try {
      const r = await this.api.films.scan(this.folders.slice());
      if (!r || !Array.isArray(r.files)) throw new Error(r?.error || 'no answer');
      this._use(r.files, r.folders || [], Date.now());
      this._save();
      this._status(r.capped ? `Only the first ${r.files.length} files were read. Add smaller folders to see the rest.` : '');
    } catch (e) {
      this._status('The folders could not be read: ' + (e?.message || e));
    } finally {
      this._scanning = false;
      this._drawFolders();
      this.draw();
    }
  }

  _use (files, state, at) {
    this.files = files;
    this.state = state;
    this.scanned = at || Date.now();
    this.lib = buildLibrary(files);
    if (this.openShow && !this.lib.shows.some(s => s.key === this.openShow)) this.openShow = null;
  }
  _save () {
    const files = (this.files || []).map(f => [f.path, f.size || 0, Math.round(f.mtime || 0), Math.round(f.added || 0)]);
    write(SCAN, { at: this.scanned, folders: this.folders, state: this.state || [], files }) || localStorage.removeItem(SCAN);
  }
  _saveView () { write(VIEW, { kind: this.kind, sort: this.sortBy }); }
  _status (t) { if (this.ui.status) { this.ui.status.textContent = t || ''; this.ui.status.hidden = !t; } }
  _refreshLater () {
    if (this._later) return;
    this._later = setTimeout(() => { this._later = null; if (this.root.classList.contains('active')) { if (this.openShow) this._drawShow(); else this.draw(); } else this._dirty = true; }, 250);
  }

  // ── drawing ─────────────────────────────────────────────
  draw () {
    if (this.openShow) { this._drawShow(); return; }
    const u = this.ui, q = keyOf(u.search?.value || ''), prog = progressMap();
    const match = name => !q || keyOf(name).includes(q);
    const by = this.sortBy === 'name' ? (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) : (a, b) => b.added - a.added;
    const shows = this.kind === 'films' ? [] : this.lib.shows.filter(s => match(s.name)).sort(by);
    const films = this.kind === 'shows' ? [] : this.lib.films.filter(f => match(f.info.title || nameOf(f.path)))
      .map(f => ({ f, name: f.info.title || nameOf(f.path), added: f.added || f.mtime || 0 })).sort(by);
    for (const b of u.chips?.querySelectorAll('[data-k]') || []) { const on = b.dataset.k === this.kind; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); }
    if (u.sort) u.sort.value = this.sortBy;
    const total = this.lib.shows.length + this.lib.films.length;
    if (u.count) u.count.textContent = total ? `${plural(this.lib.shows.length, 'show')}, ${plural(this.lib.films.length, 'film')}` : '';
    // Continue watching: from the history, only what is in the library while it has folders
    const inLib = new Set((this.files || []).map(f => lower(f.path)));
    const cont = q ? [] : continueList(history.list(), 16).filter(c => !this.folders.length || inLib.has(lower(c.path)));
    u.contSec.hidden = !cont.length;
    u.cont.innerHTML = cont.map(c => this._contCard(c)).join('');
    u.showsSec.hidden = !shows.length;
    u.shows.innerHTML = shows.map(s => this._showCard(s, prog)).join('');
    u.filmsSec.hidden = !films.length;
    u.films.innerHTML = films.map(x => this._filmCard(x.f, x.name, prog)).join('');
    // nothing to show: say why, unless the first look through the folders is still going
    let empty = '';
    if (!shows.length && !films.length) {
      if (!this.folders.length) empty = EMPTY_NO_FOLDERS;
      else if (q) empty = `<p class="fl-empty-t">Nothing called “${escapeHtml(u.search.value)}”.</p>`;
      else if (total) empty = `<p class="fl-empty-t">No ${this.kind === 'shows' ? 'shows' : 'films'} in these folders.</p>`;
      else if (!this._scanning) empty = EMPTY_NO_FILES;
    }
    u.empty.hidden = !empty;
    u.empty.innerHTML = empty;
    this._watchPosters(u.home);
  }

  /** A frame of the file, with how far in along its foot. */
  _pic (path, pct, part = 0) {
    const url = this.posters.get(path + '|' + pct);
    return `<span class="fl-pic${url ? ' ok' : ''}" data-poster="${escapeHtml(path)}" data-pct="${pct}">${url ? `<img src="${escapeHtml(url)}" alt="">` : ''}<span class="fl-pic-ico" aria-hidden="true">${ICONS.films}</span>${this._bar(part)}</span>`;
  }
  _bar (v) { return v > 0 && v < 1 ? `<span class="fl-bar" aria-hidden="true"><i style="width:${(v * 100).toFixed(1)}%"></i></span>` : ''; }
  _tickBtn (path, on) {
    const t = on ? 'Mark as not watched' : 'Mark as watched';
    return `<button type="button" class="fl-tick${on ? ' on' : ''}" data-tick="${escapeHtml(path)}" aria-pressed="${on}" title="${t}" aria-label="${t}">${ICONS.check}</button>`;
  }
  _contCard (c) {
    const t = titleOf(c.path);
    const left = c.kind === 'resume' && c.duration ? fmtSec(Math.max(0, c.duration - c.pos)) + ' left' : '';
    const sub = c.kind === 'next' ? ['Next episode', t.sub.split(' · ')[0]].filter(Boolean).join(' · ') : [t.sub.split(' · ')[0], left].filter(Boolean).join(' · ');
    return `<div class="fl-card" role="button" tabindex="0" data-p="${escapeHtml(c.path)}" data-at="${c.kind === 'resume' ? Math.floor(c.pos) : 0}" title="${escapeHtml(c.path)}">`
      + this._pic(c.path, 0.12, c.kind === 'resume' && c.duration ? c.pos / c.duration : 0)
      + `<span class="fl-meta"><span class="fl-name">${escapeHtml(t.title)}</span><span class="fl-sub">${escapeHtml(sub)}</span></span></div>`;
  }
  _showCard (s, prog) {
    const seen = s.episodes.filter(e => prog(e.path) >= 1).length, first = s.episodes[0];
    const sub = `${plural(s.seasons.length, 'season')} · ${plural(s.episodes.length, 'episode')}` + (seen ? ` · ${seen === s.episodes.length ? 'all watched' : seen + ' watched'}` : '');
    return `<div class="fl-card" role="button" tabindex="0" data-show="${escapeHtml(s.key)}" title="${escapeHtml(s.name)}">`
      + this._pic(first.path, 0.2, seen < s.episodes.length ? seen / s.episodes.length : 0)
      + `<span class="fl-meta"><span class="fl-name">${escapeHtml(s.name)}</span><span class="fl-sub">${escapeHtml(sub)}</span></span></div>`;
  }
  _filmCard (f, name, prog) {
    const v = prog(f.path), sub = [f.info.year, v >= 1 ? 'Watched' : ''].filter(Boolean).join(' · ');
    return `<div class="fl-card${v >= 1 ? ' seen' : ''}" role="button" tabindex="0" data-p="${escapeHtml(f.path)}" title="${escapeHtml(f.path)}">`
      + this._pic(f.path, 0.12, v) + this._tickBtn(f.path, v >= 1)
      + `<span class="fl-meta"><span class="fl-name">${escapeHtml(name)}</span><span class="fl-sub">${escapeHtml(sub)}</span></span></div>`;
  }

  // ── a show's page ───────────────────────────────────────
  showPage (key) {
    const s = this.lib.shows.find(x => x.key === key);
    if (!s) return;
    this.openShow = key;
    const prog = progressMap();
    // the season of the next episode to watch
    const next = s.episodes.find(e => prog(e.path) < 1) || s.episodes[0];
    this.season = next.info.season;
    this.ui.home.hidden = true;
    this.ui.show.hidden = false;
    this._drawShow();
    this.ui.sScroll && (this.ui.sScroll.scrollTop = 0);
    this.root.querySelector('#fs-back')?.focus({ preventScroll: true });
  }
  home () {
    this.openShow = null;
    this.ui.show.hidden = true;
    this.ui.home.hidden = false;
    this.draw();
  }
  _drawShow () {
    const s = this.lib.shows.find(x => x.key === this.openShow), u = this.ui;
    if (!s) { this.home(); return; }
    const prog = progressMap();
    const seen = s.episodes.filter(e => prog(e.path) >= 1).length;
    u.sTitle.textContent = s.name;
    u.sSub.textContent = `${plural(s.seasons.length, 'season')} · ${plural(s.episodes.length, 'episode')}` + (seen ? ` · ${seen} watched` : '');
    // the button: resume one stopped part of the way, else the first not watched
    const part = s.episodes.find(e => { const v = prog(e.path); return v > 0.02 && v < 1; });
    const next = part || s.episodes.find(e => prog(e.path) < 1);
    if (next) {
      const pos = part ? history.getResumePosition(part.path) : 0;
      u.sPlay.hidden = false;
      u.sPlay.dataset.p = next.path;
      u.sPlay.dataset.at = String(Math.floor(pos || 0));
      u.sPlay.textContent = (pos ? 'Resume ' : seen ? 'Play next, ' : 'Play ') + episodeLabel(next.info);
      u.sPlay.setAttribute('aria-label', u.sPlay.textContent);
    } else u.sPlay.hidden = true;
    const season = s.seasons.find(x => x.n === this.season) || s.seasons[0];
    this.season = season.n;
    u.seasons.hidden = s.seasons.length < 2;
    u.seasons.innerHTML = s.seasons.map(x => `<button type="button" role="tab" data-s="${x.n}" class="${x.n === season.n ? 'on' : ''}" aria-selected="${x.n === season.n}">Season ${x.n}</button>`).join('');
    u.eps.innerHTML = season.episodes.map(e => {
      const v = prog(e.path), i = e.info;
      const label = `E${i.episode}${i.last ? '-E' + i.last : ''}`;
      return `<li class="fl-ep${v >= 1 ? ' seen' : ''}" role="button" tabindex="0" data-p="${escapeHtml(e.path)}" title="${escapeHtml(e.path)}">`
        + this._pic(e.path, 0.12) + `<span class="fl-ep-t"><span class="fl-ep-n">${escapeHtml(label)}</span><span class="fl-name">${escapeHtml(i.title || `Episode ${i.episode}`)}</span>${this._bar(v)}</span>`
        + this._tickBtn(e.path, v >= 1) + '</li>';
    }).join('');
    this._watchPosters(u.show);
  }

  _tick (path) {
    const was = progressMap()(path) >= 1;
    setWatched(path, !was);
    this.o.osd?.(was ? 'Marked as not watched' : 'Marked as watched', 1600);
  }

  // ── posters ─────────────────────────────────────────────
  _watchPosters (scope) {
    for (const p of scope.querySelectorAll('.fl-pic:not(.ok)[data-poster]')) {
      if (this.io) this.io.observe(p); else this._poster(p);
    }
  }
  async _poster (box) {
    const path = box.dataset.poster, pct = +box.dataset.pct || 0.12, key = path + '|' + pct;
    if (!path || !this.api?.films?.poster) return;
    let url = this.posters.get(key);
    if (url === undefined) {
      this.posters.set(key, '');
      try { const f = await this.api.films.poster(path, pct); url = typeof f === 'string' && f ? fileURL(f) : null; } catch (_) { url = null; }
      this.posters.set(key, url);
      // every card of this file, here and elsewhere in the tab
      for (const b of this.root.querySelectorAll('.fl-pic[data-poster]')) if (b.dataset.poster === path && +b.dataset.pct === pct) this._setPic(b, url);
      return;
    }
    if (url) this._setPic(box, url);
  }
  _setPic (box, url) {
    if (!url || box.classList.contains('ok')) { if (url === null) box.classList.add('none'); return; }
    const img = new Image();
    img.alt = '';
    img.onload = () => box.classList.add('ok');
    img.onerror = () => box.classList.add('none');
    img.src = url;
    box.prepend(img);
  }

  // ── the folders ─────────────────────────────────────────
  _toggleFolders (open) {
    const f = this.ui.folders, b = this.ui.foldersBtn;
    const on = open ?? f.hidden;
    f.hidden = !on;
    b?.setAttribute('aria-expanded', String(on));
    if (on) this._drawFolders();
  }
  _drawFolders () {
    const f = this.ui.folders;
    if (!f) return;
    const st = new Map((this.state || []).map(s => [s.path, s]));
    f.innerHTML = this.folders.length ? '<ul>' + this.folders.map((d, i) => {
      const s = st.get(d);
      const note = !s ? '' : !s.ok ? 'Could not be opened' : plural(s.count || 0, 'video');
      return `<li><span class="fl-dir" title="${escapeHtml(d)}">${escapeHtml(d)}</span><span class="fl-dir-n${s && !s.ok ? ' bad' : ''}">${escapeHtml(note)}</span><button type="button" class="fl-rm" data-rm="${i}">Remove</button></li>`;
    }).join('') + '</ul>' : '<p class="fl-dir-none">No folders yet.</p>';
    if (this.ui.foldersBtn) this.ui.foldersBtn.textContent = this.folders.length ? `Folders (${this.folders.length})` : 'Folders';
  }
}

const sameFolders = (a, b) => Array.isArray(a) && a.length === b.length && a.every((x, i) => x === b[i]);
const EMPTY_NO_FOLDERS = `<p class="fl-empty-t">Add the folders where your films and series are kept.</p>
<p class="fl-empty-s">Each series is put in order from names like S01E02, and a frame of each film becomes its poster. Nothing leaves this computer.</p>
<button type="button" class="dash-action-btn tl-primary" data-act="add">Add a folder</button>`;
const EMPTY_NO_FILES = `<p class="fl-empty-t">No films or episodes in these folders.</p>
<p class="fl-empty-s">Video files in them and in the folders inside them show here. “Look again” reads them afresh.</p>`;
