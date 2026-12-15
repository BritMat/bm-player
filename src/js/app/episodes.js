/**
 * Series in the player (v3.71.0): chapters, Skip intro and Skip credits, and
 * the next episode.
 *
 * Chapters: mpv's chapter-list, as marks on the seek bar and in a panel of
 * their own with a picture of each (main/films-service.js makes them, from
 * one mpv run). A chapter named as an opening, a recap or the credits gets a
 * button over the picture while it plays, to go past it.
 *
 * The next episode: an episode (film-names.js) has its show worked out from
 * the files beside it, so it does not have to be in the Films tab. At its
 * credits, or 15 seconds before its end where it has none, a card offers the
 * next one, and plays it after 10 seconds unless stopped. Not when mpv has a
 * file after it in its own list, which it plays on to by itself. Pausing
 * pauses the count. Played to 92%, to the credits or to the card, a film or
 * an episode counts as watched (watching.js), and the next episode is kept
 * as up next for Continue watching.
 *
 * Its methods are BMPlayer's own: app.js copies them onto the player (mixin.js).
 */
import { el, fmtSec, fileURL, escapeHtml } from '../util.js';
import settings from '../modules/settings.js';
import { buildLibrary, nextIn, parseName, episodeLabel } from '../modules/film-names.js';
import { setWatched, setUpNext, started } from '../modules/watching.js';

const COUNT = 10;
/** What a chapter is, from its name: 'intro', 'recap', 'credits' or ''. */
export function chapterKind (title) {
  const t = String(title || '').trim();
  if (!t) return '';
  if (/\b(recap|previously)\b/i.test(t)) return 'recap';
  if (/\b(intro|opening|op\d*|title sequence|main titles?|theme song)\b/i.test(t) && !/\b(after|post|pre)[\s-]*(intro|opening|op)\b/i.test(t)) return 'intro';
  if (/\b(credits|ending|ed\d*|outro|end titles|closing)\b/i.test(t)) return 'credits';
  return '';
}
/** Chapters with their ends: [{ title, time, end, kind }], from mpv's chapter-list and the film's length. */
export function chaptersOf (list, duration) {
  const cs = (Array.isArray(list) ? list : []).filter(c => c && Number.isFinite(+c.time)).map(c => ({ title: String(c.title || ''), time: +c.time }))
    .sort((a, b) => a.time - b.time);
  return cs.map((c, i) => ({ ...c, end: i < cs.length - 1 ? cs[i + 1].time : (duration > c.time ? duration : c.time + 1), kind: chapterKind(c.title) }));
}
/** When the next episode's card shows: at the credits (when they start in the last third), else 15 s before the end. */
export function cardAt (chapters, duration) {
  const cr = (chapters || []).find(c => c.kind === 'credits' && duration > 0 && c.time > duration * 0.66);
  if (cr) return cr.time;
  return duration > 120 ? duration - 15 : null;
}

export default class EpisodesFeature {
  wireEpisodes () {
    this._ep = { path: null, chapters: [], next: null, show: null, dismissed: false, counting: false, left: COUNT, marked: false };
    el('btn-chapters')?.addEventListener('click', () => { const p = el('panel-chapters'); p?.classList.contains('open') ? p.classList.remove('open') : this.openPanel('chapters'); });
    el('ep-skip')?.addEventListener('click', () => this._epSkip());
    el('ep-next-play')?.addEventListener('click', () => this._epPlayNext());
    el('ep-next-stop')?.addEventListener('click', () => { this._ep.dismissed = true; this._epHideCard(); });
    el('ch-list')?.addEventListener('click', e => {
      const row = e.target.closest('[data-ch]');
      if (row) { const c = this._ep.chapters[+row.dataset.ch]; if (c) { this.seekTo(c.time); this.showOSD?.(c.title || 'Chapter ' + (+row.dataset.ch + 1), 1500); } }
    });
    this.api?.mpv.onProp?.(p => {
      if (!p) return;
      if (p.name === 'chapter-list') { this._ep.rawChapters = p.data; this._epChapters(); }
      else if (p.name === 'duration') { this._epChapters(); }
      else if (p.name === 'chapter') { this._ep.chapter = +p.data; this._epMarkChapter(); }
      else if (p.name === 'playlist-pos') this._ep.plPos = +p.data;
      else if (p.name === 'playlist-count') this._ep.plCount = +p.data;
      else if (p.name === 'time-pos') this._epTick(+p.data || 0);
      else if (p.name === 'eof-reached' && p.data === true) this._epEnded();
    });
    this.api?.mpv.onEvent?.(async ev => {
      // another file starting: the last one's card and next episode go at once, not when the new one has loaded
      if (ev?.event === 'start-file') { this._ep.path = null; this._ep.next = null; this._epHideCard(); el('ep-skip')?.classList.add('hidden'); return; }
      if (ev?.event !== 'file-loaded') return;
      let path = null;
      try { path = await this.api.mpv.cmd('get_property', 'path'); } catch (_) {}
      this._epOpen(typeof path === 'string' ? path : null);
    });
    // a second's count, kept to the wall clock and held while paused
    setInterval(() => this._epCount(), 1000);
  }

  /** A file loaded: whether it is an episode, and its next one from the files beside it. */
  async _epOpen (path) {
    const local = path && !/^[a-z][a-z0-9+.-]*:\/\//i.test(path) && !(window.bmMusic?._mpvSong === path);
    this._ep = { ...this._ep, path: local ? path : null, next: null, show: null, dismissed: false, counting: false, left: COUNT, marked: false, carded: false, ended: false };
    this._epHideCard();
    if (!local) return;
    started(path);
    // opened from Continue watching: back to where it stopped, without asking
    const at = this._openAt;
    this._openAt = null;
    if (at && at.path === path && at.at > 0) this.seekTo(at.at);
    const info = parseName(path);
    // a film with no number in its name is not part of a series
    if (!info || (info.kind === 'film' && info.num == null) || !this.api?.films?.around) return;
    try {
      const files = await this.api.films.around(path);
      if (this._ep.path !== path || !Array.isArray(files)) return;
      const lib = buildLibrary(files), me = String(path).replace(/\\/g, '/').toLowerCase();
      const show = lib.shows.find(s => s.episodes.some(e => String(e.path).replace(/\\/g, '/').toLowerCase() === me));
      if (!show) return;
      this._ep.show = show.name;
      this._ep.next = nextIn(show, path);
    } catch (_) {}
  }

  /** The chapters: marks on the seek bar, the panel's button, the panel if open. */
  _epChapters () {
    const list = this._ep.rawChapters;
    this._ep.chapters = chaptersOf(list, this.duration || 0);
    const cs = this._ep.chapters, d = this.duration || 0;
    const marks = el('seek-chapters');
    if (marks) marks.innerHTML = d > 0 ? cs.filter(c => c.time > 0.5 && c.time < d - 0.5).map(c => `<i class="seek-chapter" style="left:${(c.time / d * 100).toFixed(3)}%" title="${escapeHtml(c.title)}"></i>`).join('') : '';
    el('btn-chapters')?.classList.toggle('hidden', cs.length < 2);
    if (el('panel-chapters')?.classList.contains('open')) this.renderChapters();
  }

  renderChapters () {
    const list = el('ch-list');
    if (!list) return;
    const cs = this._ep.chapters || [], path = this._ep.path;
    if (cs.length < 2) { list.innerHTML = '<p class="ch-empty">This file has no chapters.</p>'; return; }
    list.innerHTML = cs.map((c, i) => `<button type="button" class="ch-row${i === this._ep.chapter ? ' on' : ''}" data-ch="${i}"><span class="ch-pic" id="ch-pic-${i}"></span><span class="ch-text"><span class="ch-title">${escapeHtml(c.title || 'Chapter ' + (i + 1))}</span><span class="ch-time">${fmtSec(c.time)}${c.kind ? ' · ' + ({ intro: 'opening', recap: 'recap', credits: 'credits' })[c.kind] : ''}</span></span></button>`).join('');
    if (!path || !this.api?.films?.chapterPics) return;
    // a picture a little into each chapter, past a fade from black
    const times = cs.map(c => c.time + Math.min(3, Math.max(0, (c.end - c.time) / 4)));
    this.api.films.chapterPics(path, times).then(pics => {
      if (this._ep.path !== path || !Array.isArray(pics)) return;
      pics.forEach((p, i) => { const box = el('ch-pic-' + i); if (box && p) box.style.backgroundImage = `url("${fileURL(p)}")`; });
    }).catch(() => {});
  }

  _epMarkChapter () {
    document.querySelectorAll('#ch-list .ch-row').forEach((r, i) => r.classList.toggle('on', i === this._ep.chapter));
  }

  /** Each tick of the film's time: watched, the skip button, the next episode's card. */
  _epTick (t) {
    const ep = this._ep, d = this.duration || 0;
    if (!ep.path || !(d > 0)) return;
    if (!ep.marked && d > 60 && t >= d * 0.92) this._epWatched();
    // a button to go past an opening, a recap, or credits with something after them
    const c = ep.chapters.find(x => t >= x.time && t < x.end);
    let skip = '';
    if (c && t < c.end - 1.5) {
      if (c.kind === 'intro') skip = 'Skip intro';
      else if (c.kind === 'recap') skip = 'Skip recap';
      else if (c.kind === 'credits' && !ep.next && c.end < d - 1) skip = 'Skip credits';
    }
    const sb = el('ep-skip');
    if (sb) {
      sb.classList.toggle('hidden', !skip);
      if (skip) { if (sb.textContent !== skip) { sb.textContent = skip; sb.setAttribute('aria-label', skip); } sb.dataset.to = String(c.end); }
    }
    // the next episode
    if (!ep.next || ep.dismissed || this._mpvGoesOn()) { if (ep.carded) this._epHideCard(); return; }
    const at = cardAt(ep.chapters, d);
    if (at == null) return;
    if (t >= at && !ep.carded) this._epShowCard();
    else if (t < at - 1 && ep.carded) { ep.ended = false; this._epHideCard(); }
  }
  /** mpv has a file after this one in its own list, and goes on to it by itself. */
  _mpvGoesOn () { const e = this._ep; return Number.isFinite(e.plPos) && Number.isFinite(e.plCount) && e.plPos >= 0 && e.plPos < e.plCount - 1; }

  _epWatched () {
    const ep = this._ep;
    if (!ep.path || ep.marked) return;
    ep.marked = true;
    setWatched(ep.path, true);
    if (ep.next) setUpNext(ep.show, ep.next.path, ep.path);
  }

  _epSkip () {
    const to = +el('ep-skip')?.dataset.to;
    if (Number.isFinite(to)) { this.seekTo(to + 0.05); el('ep-skip')?.classList.add('hidden'); }
  }

  _epShowCard () {
    const ep = this._ep, n = ep.next, card = el('ep-next');
    if (!n || !card) return;
    ep.carded = true; ep.counting = true; ep.left = COUNT;
    this._epWatched();
    const i = n.info || parseName(n.path) || {};
    // the episode's name, or its number where the file's name has none (v3.72.0)
    el('ep-next-title').textContent = i.title || (i.kind === 'episode' ? `Episode ${i.episode}${i.last ? '-' + i.last : ''}` : String(n.path).split(/[\\/]/).pop());
    el('ep-next-meta').textContent = [ep.show, episodeLabel(i)].filter(Boolean).join(' · ');
    const img = el('ep-next-img');
    if (img) { img.removeAttribute('src'); img.classList.remove('ok'); this.api?.films?.poster?.(n.path, 0.12).then(p => { if (typeof p === 'string' && p && ep.next === n) { img.src = fileURL(p); img.classList.add('ok'); } }).catch(() => {}); }
    this._epShowCount();
    card.classList.remove('hidden');
  }
  _epHideCard () {
    const ep = this._ep;
    if (ep) { ep.carded = false; ep.counting = false; ep.left = COUNT; }
    el('ep-next')?.classList.add('hidden');
  }
  _epShowCount () {
    const ep = this._ep, b = el('ep-next-count'), ring = el('ep-next-ring');
    if (b) b.textContent = ep.counting ? `Next episode in ${ep.left}` : 'Play the next episode';
    if (ring) ring.style.setProperty('--left', String(ep.left / COUNT));
  }
  _epCount () {
    const ep = this._ep;
    if (!ep?.carded || !ep.counting || ((this.isPaused || !this.isPlaying) && !ep.ended)) return;   // at the end mpv holds the last frame, paused, and the count goes on
    ep.left -= 1;
    if (ep.left <= 0) { this._epPlayNext(); return; }
    this._epShowCount();
  }
  /** The end of the file: the next episode's card if it never came, as for a short one. */
  _epEnded () {
    const ep = this._ep;
    if (!ep?.path) return;
    ep.ended = true;
    this._epWatched();
    if (ep.next && !ep.dismissed && !ep.carded && !this._mpvGoesOn()) this._epShowCard();
  }
  /** Plays a file, from a point in it when at is given (Continue watching), less the rewind set in Preferences. */
  playFile (path, at = 0) {
    if (!path) return;
    const back = settings.get('playback.resumeRewindSec') || 0, from = at > 0 ? Math.max(0, at - back) : 0;
    this._openAt = from > 0 ? { path, at: from } : null;
    this.playMedia([path], { noPrompt: from > 0 });
    if (from > 0) this.showOSD?.('Resumed from ' + fmtSec(from), 2200);
  }
  _epPlayNext () {
    const n = this._ep?.next;
    if (!n) return;
    this._epWatched();
    this._epHideCard();
    this.playMedia([n.path]);
  }
}
