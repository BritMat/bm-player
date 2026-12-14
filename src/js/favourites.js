/**
 * favourites (v3.43.0): files kept on the welcome screen in a row of their
 * own, under the recent ones, and which of the rows show. v3.71.0: a row of
 * Continue watching over them (modules/watching.js). A star adds
 * one: on a recent card, on a song in the music library, and in the
 * right-click menu for what is playing. They open as a recent file does.
 *
 * Both rows are drawn here, as one line each that scrolls sideways, with a
 * drawn icon for each kind of file. The recent row used to put a file's
 * name into the page as it was, so a name with markup in it became markup.
 * Here every name and path is escaped. Preferences, Home screen, shows or
 * hides each row, and so does the Hide button on the row itself.
 */
import { ICONS } from './icons.js';
import { escapeHtml, fileURL, fmtSec } from './util.js';
import { continueList, onWatching } from './modules/watching.js';
import { parseName, episodeLabel } from './modules/film-names.js';
import history from './modules/history.js';

const KEY = 'bm_favs', ROWS = 'bm_home_rows', MAX = 60;
const AUDIO = /\.(mp3|flac|wav|m4a|aac|ogg|oga|opus|wma|ape|mka|m4b|aiff?|alac|dsf)$/i;
const read = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v ?? d; } catch (_) { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} };

let list = read(KEY, []);
if (!Array.isArray(list)) list = [];
list = list.filter(x => x && typeof x.path === 'string' && x.path);
const fns = new Set();
function changed (save = true) {
  if (save) write(KEY, list);
  for (const fn of fns) { try { fn(); } catch (e) { console.error('[BM Player] favourites:', e); } }
}

/** The favourite files, the newest first: [{ path, at }]. */
export const favs = () => list.slice();
export const isFav = p => !!p && list.some(x => x.path === p);
/** fn() when the favourites, or which rows show, change. */
export const onFavs = fn => { fns.add(fn); };
/** Stars a file, or takes the star away: true when it is a favourite now. */
export function toggleFav (p) {
  if (typeof p !== 'string' || !p || /^https?:/i.test(p)) return false;
  if (isFav(p)) { list = list.filter(x => x.path !== p); changed(); return false; }
  list = [{ path: p, at: Date.now() }, ...list].slice(0, MAX);
  changed();
  return true;
}
export function clearFavs () { const n = list.length; list = []; changed(); return n; }

/** Which rows the welcome screen shows: { cont, recent, favs }, each unless turned off. */
export function homeRows () {
  const r = read(ROWS, {}) || {};
  return { cont: r.cont !== false, recent: r.recent !== false, favs: r.favs !== false };
}
export function setHomeRow (k, on) {
  const r = homeRows();
  r[k] = !!on;
  write(ROWS, r);
  changed(false);
}

const nameOf = p => String(p).split(/[\\/]/).pop() || String(p);
const kindOf = p => AUDIO.test(p) ? 'music' : /\.pdf$/i.test(p) ? 'pdf' : 'video';

function card (p) {
  const name = nameOf(p), ext = (name.includes('.') ? name.split('.').pop() : '').toUpperCase().slice(0, 6), on = isFav(p);
  const star = on ? 'Remove from favourites' : 'Add to favourites';
  return `<div class="recent-card" role="button" tabindex="0" data-f="${escapeHtml(p)}" title="${escapeHtml(p)}">`
    + `<div class="recent-thumb">${ICONS[kindOf(p)] || ICONS.video}</div>`
    + `<div class="recent-info"><div class="recent-name">${escapeHtml(name)}</div><div class="recent-ext">${escapeHtml(ext)}</div></div>`
    + `<button class="rc-star${on ? ' on' : ''}" type="button" aria-pressed="${on}" aria-label="${star}" title="${star}">${ICONS[on ? 'starFill' : 'star']}</button></div>`;
}

// v3.71.0: Continue watching, over the recent files. A frame of each, as in the Films tab.
const posters = new Map();
function contCard (c) {
  const i = parseName(c.path), name = i?.kind === 'episode' ? i.show : (i?.title || nameOf(c.path));
  const ep = i?.kind === 'episode' ? episodeLabel(i) : (i?.year ? String(i.year) : '');
  const sub = c.kind === 'next' ? ['Next episode', ep].filter(Boolean).join(' · ') : [ep, c.duration ? fmtSec(Math.max(0, c.duration - c.pos)) + ' left' : ''].filter(Boolean).join(' · ');
  const url = posters.get(c.path), part = c.kind === 'resume' && c.duration ? c.pos / c.duration : 0;
  return `<div class="recent-card cont-card" role="button" tabindex="0" data-f="${escapeHtml(c.path)}" data-at="${c.kind === 'resume' ? Math.floor(c.pos) : 0}" title="${escapeHtml(c.path)}">`
    + `<div class="recent-thumb cont-thumb" data-poster="${escapeHtml(c.path)}">${url ? `<img src="${escapeHtml(url)}" alt="">` : ICONS.films}`
    + (part > 0 ? `<span class="cont-bar"><i style="width:${(part * 100).toFixed(1)}%"></i></span>` : '') + '</div>'
    + `<div class="recent-info"><div class="recent-name">${escapeHtml(name)}</div><div class="recent-ext">${escapeHtml(sub)}</div></div></div>`;
}
function fillPosters (grid) {
  const api = app?.api;
  if (!api?.films?.poster) return;
  for (const t of grid.querySelectorAll('.cont-thumb[data-poster]:not(:has(img))')) {
    const p = t.dataset.poster;
    if (posters.has(p)) continue;
    posters.set(p, '');
    api.films.poster(p, 0.12).then(f => {
      if (typeof f !== 'string' || !f) return;
      const url = fileURL(f);
      posters.set(p, url);
      for (const b of grid.querySelectorAll('.cont-thumb[data-poster]')) if (b.dataset.poster === p && !b.querySelector('img')) b.innerHTML = `<img src="${escapeHtml(url)}" alt="">` + (b.querySelector('.cont-bar')?.outerHTML || '');
    }).catch(() => {});
  }
}

let app = null;
/** Draws the rows from the watch history and app.recent (paths, the newest first). */
export function renderRows () {
  const rec = app?.recent || [], on = homeRows();
  const cs = document.getElementById('welcome-cont-section'), cg = document.getElementById('cont-grid');
  const rs = document.getElementById('welcome-recent-section'), fs = document.getElementById('welcome-fav-section');
  const rg = document.getElementById('recent-grid'), fg = document.getElementById('fav-grid');
  const cont = on.cont ? continueList(history.list(), 8) : [];
  if (cs) cs.classList.toggle('hidden', !cont.length);
  if (cg) { cg.innerHTML = cont.map(contCard).join(''); fillPosters(cg); }
  if (rs) rs.classList.toggle('hidden', !on.recent);
  if (fs) fs.classList.toggle('hidden', !on.favs || !list.length);
  if (rg) rg.innerHTML = rec.length ? rec.slice(0, 16).map(card).join('')
    : `<div class="recent-empty"><span class="re-ico">${ICONS.video}</span><p>No recent files</p></div>`;
  if (fg) fg.innerHTML = list.map(x => card(x.path)).join('');
  const a = document.getElementById('set-home-recent'), b = document.getElementById('set-home-favs'), c = document.getElementById('set-home-cont');
  if (a) a.checked = on.recent;
  if (b) b.checked = on.favs;
  if (c) c.checked = on.cont;
}

/**
 * Once, at start: a = the app ({ recent, playMedia(paths), showOSD(text) }).
 * Clicks on either row open a file or move its star; the rows' own buttons
 * and Preferences' two boxes show and hide them.
 */
export function wireRows (a) {
  app = a;
  const say = t => app?.showOSD?.(t, 2600);
  // a Continue watching card starts where it stopped
  const open = c => { const at = +c.dataset.at || 0; if (at > 0 && app?.playFile) app.playFile(c.dataset.f, at); else app?.playMedia?.([c.dataset.f]); };
  const onRow = e => {
    const c = e.target.closest('.recent-card'); if (!c) return;
    const p = c.dataset.f;
    if (e.target.closest('.rc-star')) { e.stopPropagation(); say(toggleFav(p) ? 'Added to favourites' : 'Taken out of favourites'); return; }
    open(c);
  };
  for (const id of ['cont-grid', 'recent-grid', 'fav-grid']) {
    const g = document.getElementById(id); if (!g) continue;
    g.addEventListener('click', onRow);
    g.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.classList?.contains('recent-card')) { e.preventDefault(); open(e.target); } });
  }
  document.getElementById('btn-hide-cont')?.addEventListener('click', () => { setHomeRow('cont', false); say('Continue watching hidden. Preferences, Home screen, shows it again.'); });
  document.getElementById('set-home-cont')?.addEventListener('change', e => setHomeRow('cont', e.target.checked));
  let later = 0;
  const soon = () => { clearTimeout(later); later = setTimeout(renderRows, 400); };
  onWatching(soon);
  history.onChange(soon);
  document.getElementById('btn-hide-recent')?.addEventListener('click', () => { setHomeRow('recent', false); say('Recent files hidden. Preferences, Home screen, shows them again.'); });
  document.getElementById('btn-hide-favs')?.addEventListener('click', () => { setHomeRow('favs', false); say('Favourites hidden. Preferences, Home screen, shows them again.'); });
  document.getElementById('btn-clear-favs')?.addEventListener('click', () => { const n = clearFavs(); say(n ? 'No favourites now' : 'There were none'); });
  document.getElementById('set-home-recent')?.addEventListener('change', e => setHomeRow('recent', e.target.checked));
  document.getElementById('set-home-favs')?.addEventListener('change', e => setHomeRow('favs', e.target.checked));
  onFavs(renderRows);
  renderRows();
}
