/**
 * The TV tab (v3.47.0, from app.js; rebuilt in v3.52.0). The channels
 * themselves are modules/tv.js.
 *
 * v3.52.0:
 *   - The list draws only the rows in view, whatever its length. It drew
 *     the first 200 channels and no more, so in a list of 50,000 the other
 *     49,800 could be reached only by searching.
 *   - The playlist kept from before is shown at once, and one from the web
 *     is fetched again in the background when it is older than six hours.
 *   - A channel that drops while playing is tried again, said over the
 *     picture. Next and Previous go to the next and previous channel.
 *   - Favourites and Recent are lists of their own, beside the groups.
 *   - A channel's own user agent and referrer from the playlist are given
 *     to mpv, and mpv waits 20 s for a channel rather than a minute.
 *   - Channel logos can be shown. Off until switched on: each logo is
 *     fetched from the address the playlist gives for it.
 *
 * v3.65.0:
 *   - More than one playlist is kept, and chosen from the toolbar.
 *   - The TV guide, from the playlist's XMLTV address or one chosen: what
 *     is on now and next on each channel's row, with how far through it is,
 *     and a grid of the day (Guide). A programme's card says what it is, and
 *     plays it: live, or from its start or after it, where the playlist
 *     offers catch-up (modules/tv-guide.js).
 *   - Logos are fetched by the app and kept on disk, so they show offline
 *     and at once, and over plain http too.
 *
 * Its methods are BMPlayer's own: app.js copies them onto the player
 * (mixin.js), so `this` is the player.
 */
import { el, escapeHtml, escapeAttr, fileURL } from '../util.js';
import { ICONS } from '../icons.js';
import { catchupUrl, clock, dayStart, dayName, through } from '../modules/tv-guide.js';

const ROW = 56;          // px, each channel's row (studio.css: .tv-ch)
const OVER = 8;          // rows drawn above and below the ones in view
const COL = 220, PXM = 4, RULER = 30;   // the grid: the channel column, px a minute, the ruler (components.css)
const FAVS = '__fav', RECENT = '__recent';
const MPV_OPTS = ['user-agent', 'referrer', 'network-timeout', 'force-media-title'];   // v3.65.0: the title, the channel's or the programme's

const tint = s => { let h = 5381; for (let i = 0; i < s.length; i++) h = (h * 33) ^ s.charCodeAt(i); return `hsl(${Math.abs(h) % 360} 45% 32%)`; };
const initials = s => (String(s || '').replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/).slice(0, 2).map(w => [...w][0] || '').join('') || 'TV').toUpperCase();
function ago(ms) {
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 2) return 'just now';
  if (m < 90) return m + ' minutes ago';
  const h = Math.round(m / 60);
  if (h < 36) return h + ' hours ago';
  return Math.round(h / 24) + ' days ago';
}

export default class TvTabFeature {

  // Set up the first time the TV tab opens (app/parts.js, v3.47.0), not at
  // every start.
  _tvStart(TVModule){
    this.tvModule = new TVModule({
      onPlay: (ch) => this._tvPlayChannel(ch),
      onStatus: (type, msg, ms) => this._tvStatusUpdate(type, msg, ms),
      api: this.api?.tv,
    });
    this._tvLogos = false;
    try { this._tvLogos = localStorage.getItem('bm_tv_logos') === '1'; } catch (_) {}
    this._tvNow = new Map(); this._tvLogo = new Map(); this._tvDay = null; this._tvGuideRun = 0; this._tvGuideInfo = null;
    this._tvView = 'list'; try { if (localStorage.getItem('bm_tv_view') === 'guide') this._tvView = 'guide'; } catch (_) {}
    this.wireTV();
    this._tvRenderChannels();
    // the guide being read: how far it has got
    this.api?.tv?.onGuide?.(e => { if (e?.state === 'loading' && this._tvGuideBusy) this._tvGuideLine(`Reading the guide… ${(e.n || 0).toLocaleString()} programmes`); });
    // now and next move on by themselves
    clearInterval(this._tvTick);
    this._tvTick = setInterval(() => { if (el('tv-view')?.classList.contains('active') && !document.hidden) { this._tvDraw(true); if (this._tvView === 'guide') this._tvGridNow(); } }, 30000);
    // The playlist kept from before, then a newer copy of it when it is old.
    this._tvReady = this.tvModule.restore().then(async had => {
      if (!had) return;
      this._tvAfterLoad();
      if (this.tvModule.needsRefresh) { await this.tvModule.loadPlaylist(this.tvModule.source); this._tvAfterLoad(true); }
    }).catch(e => console.warn('[BM Player] TV, the kept playlist:', e));
  }

  wireTV(){
    const tv = this.tvModule;
    const load = async source => { await tv.loadPlaylist(source); this._tvAfterLoad(); };
    el('btn-tv-open-m3u')?.addEventListener('click', async () => {
      const file = await this.api?.dialog.openM3u?.();
      if (file) load(file);
    });
    el('btn-tv-open-url')?.addEventListener('click', () => {
      el('dlg-tv-url')?.classList.remove('hidden');
      el('tv-url-input')?.focus();
    });
    el('tv-url-cancel')?.addEventListener('click', () => el('dlg-tv-url')?.classList.add('hidden'));
    el('tv-url-go')?.addEventListener('click', () => {
      const url = el('tv-url-input')?.value?.trim();
      if (!url) return;
      el('dlg-tv-url')?.classList.add('hidden');
      load(url);
    });
    el('tv-url-input')?.addEventListener('keydown', e => { if (e.key === 'Enter') el('tv-url-go')?.click(); });
    el('btn-tv-reload')?.addEventListener('click', async () => { if (tv.source) { await tv.loadPlaylist(tv.source); this._tvAfterLoad(true); } });
    // A letter typed filters after a moment, not at each one.
    let typing = 0;
    el('tv-search')?.addEventListener('input', e => {
      clearTimeout(typing);
      const q = e.target.value;
      typing = setTimeout(() => { tv.setSearch(q); this._tvRenderChannels(); }, 90);
    });
    el('tv-group-filter')?.addEventListener('change', e => { tv.setGroupFilter(e.target.value); this._tvRenderChannels(); });
    el('tv-sort')?.addEventListener('change', e => { tv.setSortBy(e.target.value); this._tvRenderChannels(); });
    const logos = el('btn-tv-logos');
    if (logos) {
      logos.setAttribute('aria-pressed', String(this._tvLogos));
      logos.addEventListener('click', () => {
        this._tvLogos = !this._tvLogos;
        try { localStorage.setItem('bm_tv_logos', this._tvLogos ? '1' : '0'); } catch (_) {}
        logos.setAttribute('aria-pressed', String(this._tvLogos));
        this._tvDraw(true);
      });
    }

    // The list: only the rows in view are there.
    const box = el('tv-channels');
    if (box) {
      let due = 0;
      box.addEventListener('scroll', () => { if (!due) due = requestAnimationFrame(() => { due = 0; this._tvDraw(); }); }, { passive: true });
      try { new ResizeObserver(() => this._tvDraw()).observe(box); } catch (_) {}
      box.addEventListener('click', e => {
        const row = e.target.closest?.('.tv-ch'); if (!row) return;
        const ch = tv.channels[+row.dataset.i]; if (!ch) return;
        const star = e.target.closest('.tv-ch-fav');
        if (star) {
          const on = tv.toggleFavorite(ch.url);
          if (tv.groupFilter === FAVS) this._tvRenderChannels(true);
          else { star.classList.toggle('active', on); star.setAttribute('aria-pressed', String(on)); star.innerHTML = on ? ICONS.starFill : ICONS.star; }
          return;
        }
        tv.play(ch);
      });
      // a logo that will not load gives way to the channel's initials
      box.addEventListener('error', e => { if (e.target?.classList?.contains('tv-ch-img')) e.target.remove(); }, true);
    }
    el('tv-recent-list')?.addEventListener('click', e => {
      const item = e.target.closest?.('.tv-recent'); if (!item) return;
      const r = tv.recent[+item.dataset.i]; if (r) tv.play(r);
    });

    // v3.65.0: the playlists kept
    el('tv-playlist')?.addEventListener('change', async e => {
      const id = e.target.value; if (!id || id === tv.playlistId) return;
      if (await tv.selectPlaylist(id)) this._tvAfterLoad();
      else this._tvPlaylists();
    });
    el('btn-tv-remove')?.addEventListener('click', async () => {
      const id = tv.playlistId; if (!id || !this.api?.tv?.remove) return;
      const name = tv.playlistName || tv.sourceName;
      const o = await this.api.tv.remove(id);
      this.showOSD(`${name} removed from the playlists kept`, 3000);
      if (o?.current && await tv.selectPlaylist(o.current)) this._tvAfterLoad();
      else { tv._take([], '', 0); this._tvAfterLoad(); }
    });
    // v3.65.0: the guide
    el('btn-tv-view-list')?.addEventListener('click', () => this._tvSetView('list'));
    el('btn-tv-view-guide')?.addEventListener('click', () => this._tvSetView('guide'));
    el('btn-tv-guide-src')?.addEventListener('click', () => {
      const own = tv.header?.guide || '';
      el('tv-guide-input').value = tv.guideOwn || '';
      el('tv-guide-own').textContent = own ? `Left empty, the playlist's own guide is used: ${own}` : 'This playlist names no guide of its own. An XMLTV address (.xml or .xml.gz), or a file on this computer with its whole path.';
      el('dlg-tv-guide')?.classList.remove('hidden');
      el('tv-guide-input')?.focus();
    });
    el('tv-guide-cancel')?.addEventListener('click', () => el('dlg-tv-guide')?.classList.add('hidden'));
    el('tv-guide-go')?.addEventListener('click', async () => {
      const v = el('tv-guide-input')?.value?.trim() || '';
      el('dlg-tv-guide')?.classList.add('hidden');
      if (!tv.playlistId) { this.showOSD('Load a playlist first', 3000); return; }
      await this.api?.tv?.setGuide?.(tv.playlistId, v);
      tv.guideOwn = v;
      this._tvGuideLoad(true);
    });
    el('tv-guide-input')?.addEventListener('keydown', e => { if (e.key === 'Enter') el('tv-guide-go')?.click(); });
    const gs = el('tv-grid-scroll');
    if (gs) {
      let due = 0;
      gs.addEventListener('scroll', () => { if (!due) due = requestAnimationFrame(() => { due = 0; this._tvGridDraw(); }); }, { passive: true });
      try { new ResizeObserver(() => this._tvGridDraw()).observe(gs); } catch (_) {}
      gs.addEventListener('click', e => {
        const prog = e.target.closest?.('.tv-grid-prog'), chb = e.target.closest?.('.tv-grid-ch');
        const row = e.target.closest?.('.tv-grid-row'); if (!row) return;
        const ch = tv.channels[+row.dataset.i]; if (!ch) return;
        if (chb) { tv.play(ch); return; }
        if (prog) this._tvPop(ch, this._tvDay?.map.get(ch.gid)?.[+prog.dataset.k], prog);
      });
      gs.addEventListener('error', e => { if (e.target?.classList?.contains('tv-ch-img')) e.target.remove(); }, true);
    }
    el('tv-grid-days')?.addEventListener('click', e => {
      const b = e.target.closest?.('.tv-grid-day'); if (!b) return;
      this._tvGridShow(+b.dataset.day);
    });
    el('tv-pop-close')?.addEventListener('click', () => this._tvPopClose());
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !el('tv-pop')?.classList.contains('hidden')) { this._tvPopClose(); e.stopPropagation(); } }, true);
    document.addEventListener('pointerdown', e => { const p = el('tv-pop'); if (p && !p.classList.contains('hidden') && !p.contains(e.target) && !e.target.closest?.('.tv-grid-prog')) this._tvPopClose(); }, true);

    // The channel playing: started, or dropped.
    this.api?.mpv.onEvent?.(ev => { if (ev?.event === 'file-loaded' && tv.isLive) tv.onStreamOk(); });
  }

  /** After a playlist is loaded or restored: the groups, the list, the line under the head, the playlists, the guide. */
  _tvAfterLoad(keepPlace){
    this._tvPopulateGroups();
    this._tvRenderChannels(keepPlace);
    this._tvSourceLine();
    this._tvPlaylists();
    this._tvGuideLoad();
  }

  /* ── v3.65.0: the playlists kept ── */
  async _tvPlaylists(){
    const sel = el('tv-playlist'), rm = el('btn-tv-remove'), tv = this.tvModule;
    if (!sel || !this.api?.tv?.playlists) return;
    let o = null; try { o = await this.api.tv.playlists(); } catch (_) {}
    const list = o?.list || [];
    sel.textContent = '';
    for (const p of list) { const op = document.createElement('option'); op.value = p.id; op.textContent = p.name || p.source; op.title = p.source; sel.appendChild(op); }
    sel.value = tv.playlistId || o?.current || '';
    sel.hidden = list.length < 2;
    if (rm) rm.hidden = list.length < 2 || !tv.playlistId;   // with one playlist, loading another replaces nothing: it is added
  }

  /* ── v3.65.0: the guide ── */
  /** The guide for the playlist shown: the kept one when it is fresh, else read again (force: read again anyway). */
  async _tvGuideLoad(force){
    const tv = this.tvModule, tvApi = this.api?.tv;
    const run = ++this._tvGuideRun;
    this._tvNow.clear(); this._tvDay = null; this._tvGuideErr = '';
    const urls = tv.guideUrls;
    if (!tvApi?.guideLoad || !urls.length || !tv.totalChannels) {
      this._tvGuideInfo = null; tv.applyGuide([]);
      this._tvGuideLine(); this._tvViews(); this._tvDraw(true);
      return;
    }
    this._tvGuideBusy = true;
    this._tvGuideLine('Reading the guide…');
    el('tv-status-spinner')?.classList.remove('hidden');
    let r = null;
    try { r = await tvApi.guideLoad({ id: tv.playlistId, urls, want: tv.guideWant(), force: !!force }); } catch (e) { r = { error: String(e?.message || e) }; }
    if (run !== this._tvGuideRun) return;
    this._tvGuideBusy = false;
    el('tv-status-spinner')?.classList.add('hidden');
    if (r?.ok) { tv.applyGuide(r.gids || []); this._tvGuideInfo = r.info; this._tvGuideErr = r.error || ''; }
    else { this._tvGuideInfo = null; tv.applyGuide([]); this._tvGuideErr = r?.error || 'no answer'; }
    this._tvGuideLine(); this._tvViews(); this._tvDraw(true);
    if (this._tvView === 'guide') this._tvGridShow();
  }

  _tvGuideLine(busy){
    const t = el('tv-guide-text'); if (!t) return;
    const tv = this.tvModule, g = this._tvGuideInfo;
    if (busy) { t.textContent = busy; return; }
    if (g) {
      const until = new Date(g.to * 1000), m = tv.guideMatched || 0, host = (() => { try { return new URL(g.src?.[0]).host; } catch (_) { return String(g.src?.[0] || '').split(/[\\/]/).pop(); } })();
      t.textContent = `Guide: ${m.toLocaleString()} of ${tv.totalChannels.toLocaleString()} channels, until ${until.toLocaleDateString(undefined, { weekday: 'short' })} ${clock(g.to)}, from ${host}` + (this._tvGuideErr ? ` (kept copy: ${this._tvGuideErr})` : '');
      t.title = (g.src || []).join('\n');
    } else t.textContent = this._tvGuideErr ? `No guide: ${this._tvGuideErr}` : '';
  }

  /** List and Guide: the buttons shown when there is a guide, and the view put right. */
  _tvViews(){
    const has = !!this._tvGuideInfo && (this.tvModule.guideMatched || 0) > 0;
    const v = el('tv-views'); if (v) v.hidden = !has;
    if (!has && this._tvView === 'guide') this._tvShowView('list');
    else this._tvShowView(this._tvView);
  }
  _tvSetView(v){
    this._tvView = v === 'guide' ? 'guide' : 'list';
    try { localStorage.setItem('bm_tv_view', this._tvView); } catch (_) {}
    this._tvShowView(this._tvView);
  }
  _tvShowView(v){
    const guide = v === 'guide' && !!this._tvGuideInfo && (this.tvModule.guideMatched || 0) > 0;
    el('btn-tv-view-list')?.setAttribute('aria-pressed', String(!guide));
    el('btn-tv-view-guide')?.setAttribute('aria-pressed', String(guide));
    const list = el('tv-channels'), grid = el('tv-grid');
    if (list) list.hidden = guide;
    if (grid) grid.hidden = !guide;
    this._tvPopClose();
    if (guide) this._tvGridShow(this._tvDay?.day); else this._tvDraw(true);
  }

  /** Now and next for these channels, asked once and kept until the programme changes. Draws again when they come. */
  _tvNowWant(gids){
    if (!gids.length || !this.api?.tv?.guideNow) return;
    this._tvNowAsk = this._tvNowAsk || new Set();
    for (const g of gids) this._tvNowAsk.add(g);
    if (this._tvNowT) return;
    this._tvNowT = setTimeout(async () => {
      this._tvNowT = 0;
      const ask = [...this._tvNowAsk]; this._tvNowAsk.clear();
      const run = this._tvGuideRun, t = Date.now() / 1000;
      let r = null; try { r = await this.api.tv.guideNow(ask, t); } catch (_) {}
      if (run !== this._tvGuideRun || !Array.isArray(r)) return;
      ask.forEach((g, i) => { const [now, next] = r[i] || []; this._tvNow.set(g, { now, next, until: now ? now.e : next ? next.s : t + 900 }); });
      this._tvDraw(true);
    }, 40);
  }

  /** The logo to show for an address: kept on disk by the app (v3.65.0), asked for when not yet. */
  _tvLogoFor(url){
    if (!url || !/^https?:\/\//i.test(url)) return '';
    if (!this.api?.tv?.logos) return /^https:\/\//i.test(url) ? url : '';
    const v = this._tvLogo.get(url);
    if (v !== undefined) return v;
    this._tvLogo.set(url, '');
    this._tvLogoAsk = this._tvLogoAsk || new Set(); this._tvLogoAsk.add(url);
    if (!this._tvLogoT) this._tvLogoT = setTimeout(async () => {
      this._tvLogoT = 0;
      const ask = [...this._tvLogoAsk]; this._tvLogoAsk.clear();
      let r = {}; try { r = await this.api.tv.logos(ask) || {}; } catch (_) {}
      let got = 0;
      for (const u of ask) { const f = r[u]; this._tvLogo.set(u, f ? fileURL(f) : ''); if (f) got++; }
      if (got) { this._tvDraw(true); if (this._tvView === 'guide') this._tvGridDraw(true); }
    }, 60);
    return '';
  }

  /* ── the grid of the day ── */
  /** The grid for a day (its midnight; today when not given), scrolled to now on today. */
  _tvGridShow(day){
    const g = this._tvGuideInfo, grid = el('tv-grid');
    if (!g || !grid || grid.hidden) return;
    const now = Date.now() / 1000, today = dayStart(now);
    const first = Math.max(dayStart(g.from), today - 3 * 86400), last = Math.min(dayStart(g.to - 1), today + 4 * 86400);
    if (!(day >= first && day <= last)) day = Math.min(Math.max(today, first), last);
    const changed = this._tvDay?.day !== day;
    if (changed) this._tvDay = { day, map: new Map(), asked: new Set() };
    const days = el('tv-grid-days');
    if (days) {
      let html = '';
      for (let d = first; d <= last + 1; d = dayStart(d + 86400 + 3600)) if (d <= last) html += `<button class="tv-grid-day" type="button" data-day="${d}" aria-pressed="${d === day}">${escapeHtml(dayName(d, now))}</button>`;
      days.innerHTML = html;
    }
    const sizer = el('tv-grid-sizer'), ruler = el('tv-grid-ruler'), n = this.tvModule.channels.length;
    const W = COL + 24 * 60 * PXM;
    if (sizer) { sizer.style.width = W + 'px'; sizer.style.height = (RULER + n * ROW) + 'px'; }
    if (ruler && changed) {
      let h = '<span class="tv-grid-corner"></span>';
      for (let k = 0; k < 48; k++) { const t = day + k * 1800; h += `<span class="tv-grid-hour${k % 2 ? ' half' : ''}" style="left:${COL + k * 30 * PXM}px;width:${30 * PXM}px">${clock(t)}</span>`; }
      ruler.innerHTML = h; ruler.style.width = W + 'px';
    }
    const sc = el('tv-grid-scroll');
    if (sc && changed) sc.scrollLeft = day === today ? Math.max(0, (now - day) / 60 * PXM - 60 * PXM) : 18 * 60 * PXM - 0;
    this._tvGridNow();
    this._tvGridDraw(true);
  }

  _tvGridNow(){
    const line = el('tv-grid-now'), d = this._tvDay; if (!line || !d) return;
    const now = Date.now() / 1000;
    const on = now >= d.day && now < d.day + 86400;
    line.hidden = !on;
    if (on) { line.style.left = (COL + (now - d.day) / 60 * PXM) + 'px'; line.style.height = (RULER + this.tvModule.channels.length * ROW) + 'px'; }
  }

  /** The rows of the grid in view, with their programmes; the ones not known yet are asked for. */
  _tvGridDraw(force){
    const sc = el('tv-grid-scroll'), rows = el('tv-grid-rows'), d = this._tvDay, tv = this.tvModule;
    if (!sc || !rows || !d || el('tv-grid')?.hidden) return;
    const list = tv.channels, n = list.length;
    const top = Math.max(0, sc.scrollTop - RULER), h = sc.clientHeight || 600;
    const first = Math.max(0, Math.floor(top / ROW) - 4), last = Math.min(n, Math.ceil((top + h) / ROW) + 4);
    const left = sc.scrollLeft, w = sc.clientWidth || 1000;
    const sig = `${first}:${last}:${n}:${Math.floor(left / 400)}:${d.day}`;
    if (!force && sig === this._tvGridSig) return;
    this._tvGridSig = sig;
    const now = Date.now() / 1000, d0 = d.day, d1 = d.day + 86400;
    // the times in view, a little either side
    const t0 = d0 + Math.max(0, (left - COL) / PXM * 60 - 3600), t1 = d0 + (left + w) / PXM * 60 + 3600;
    const want = [];
    let html = '';
    for (let i = first; i < last; i++) {
      const ch = list[i], name = ch.title || ch.url, gid = ch.gid;
      const logoUrl = this._tvLogos ? this._tvLogoFor(ch.logo) : '';
      const img = logoUrl ? `<img class="tv-ch-img" src="${escapeAttr(logoUrl)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : '';
      html += `<div class="tv-grid-row" role="listitem" data-i="${i}" style="top:${i * ROW}px;width:${COL + 24 * 60 * PXM}px">`
        + `<button class="tv-grid-ch" type="button" title="Play ${escapeAttr(name)}"><span class="tv-ch-logo" style="background:${escapeAttr(tint(name))}" aria-hidden="true">${escapeHtml(initials(name))}${img}</span><span class="tv-ch-title">${escapeHtml(name)}</span></button>`;
      const progs = gid ? d.map.get(gid) : null;
      if (gid && !progs && !d.asked.has(gid)) want.push(gid);
      if (progs) {
        progs.forEach((p, k) => {
          if (p.e <= t0 || p.s >= t1) return;
          const a = Math.max(p.s, d0), b = Math.min(p.e, d1); if (b <= a) return;
          const x = COL + (a - d0) / 60 * PXM, wd = Math.max(8, (b - a) / 60 * PXM - 3);
          const on = p.s <= now && now < p.e, past = p.e <= now, can = past || on ? !!catchupUrl(ch, p.s, p.e, now) : false;
          html += `<button class="tv-grid-prog${on ? ' on' : ''}${past ? ' past' : ''}${can ? ' can' : ''}" type="button" data-k="${k}" style="left:${x}px;width:${wd}px" title="${escapeAttr(clock(p.s) + '–' + clock(p.e) + ' ' + p.t)}"><b>${escapeHtml(p.t)}</b><span>${clock(p.s)}${p.sub ? ' · ' + escapeHtml(p.sub) : ''}</span></button>`;
        });
        if (!progs.length) html += `<span class="tv-grid-empty" style="left:${COL + 16}px">Nothing in the guide for this day</span>`;
      } else if (!gid) html += `<span class="tv-grid-empty" style="left:${left + COL + 16}px">Not in the guide</span>`;
      html += '</div>';
    }
    rows.innerHTML = html;
    if (want.length && this.api?.tv?.guideRange) {
      for (const g of want) d.asked.add(g);
      const run = this._tvGuideRun;
      this.api.tv.guideRange(want, d0, d1).then(r => {
        if (run !== this._tvGuideRun || this._tvDay !== d || !Array.isArray(r)) return;
        want.forEach((g, i) => d.map.set(g, r[i] || []));
        this._tvGridDraw(true);
      }).catch(() => {});
    }
  }

  /** A programme's card, beside where it was clicked: what it is, and what can be done with it. */
  async _tvPop(ch, p, anchor){
    const pop = el('tv-pop'); if (!pop || !p) return;
    const now = Date.now() / 1000, on = p.s <= now && now < p.e, past = p.e <= now;
    const cu = (on || past) ? catchupUrl(ch, p.s, p.e, now) : null;
    el('tv-pop-when').textContent = `${dayName(p.s, now)}, ${clock(p.s)}–${clock(p.e)} · ${ch.title || ''}${on ? ' · on now' : past ? '' : ''}`;
    el('tv-pop-title').textContent = p.t;
    el('tv-pop-sub').textContent = [p.sub, p.cat].filter(Boolean).join(' · ');
    el('tv-pop-desc').textContent = '';
    const play = el('tv-pop-play'), start = el('tv-pop-start');
    play.hidden = !(on || cu); start.hidden = !(on && cu);
    play.textContent = on ? 'Watch live' : 'Watch';
    play.onclick = () => { this._tvPopClose(); if (on) this.tvModule.play(ch); else if (cu) this._tvPlayCatchup(ch, p); };
    start.onclick = () => { this._tvPopClose(); this._tvPlayCatchup(ch, p); };
    if (!on && !past) el('tv-pop-sub').textContent = [p.sub, p.cat, `starts in ${Math.max(1, Math.round((p.s - now) / 60)).toLocaleString()} minutes`].filter(Boolean).join(' · ');
    else if (past && !cu) el('tv-pop-sub').textContent = [p.sub, p.cat, 'this channel offers no catch-up'].filter(Boolean).join(' · ');
    pop.classList.remove('hidden');
    // beside the programme, inside the window
    const r = anchor.getBoundingClientRect(), pw = pop.offsetWidth || 340, ph = pop.offsetHeight || 180;
    let x = Math.min(window.innerWidth - pw - 12, Math.max(12, r.left)), y = r.bottom + 8;
    if (y + ph > window.innerHeight - 12) y = Math.max(12, r.top - ph - 8);
    pop.style.left = x + 'px'; pop.style.top = y + 'px';
    (play.hidden ? el('tv-pop-close') : play).focus();
    this._tvPopFor = anchor;
    try {
      const d = await this.api?.tv?.guideDetail?.(ch.gid, p.s);
      if (d?.desc && this._tvPopFor === anchor) el('tv-pop-desc').textContent = d.desc;
    } catch (_) {}
  }
  _tvPopClose(){
    const pop = el('tv-pop'); if (!pop || pop.classList.contains('hidden')) return;
    pop.classList.add('hidden');
    const a = this._tvPopFor; this._tvPopFor = null;
    if (a?.isConnected) a.focus();
  }

  /** A past programme (or the one on now, from its start), where the playlist offers catch-up. */
  async _tvPlayCatchup(ch, p){
    const url = catchupUrl(ch, p.s, p.e, Date.now() / 1000); if (!url) return;
    this.tvModule.stop();
    const title = `${ch.title || 'TV'}: ${p.t}`;
    await this._tvMpvFor(ch, title);
    this._tvCatchup = url;   // mpv is put back when something else is opened (_tvLeave)
    this.switchDest('video');
    this.playMedia([url]);
    el('title-text') && (el('title-text').textContent = `${ch.title || 'TV'}: ${p.t}`);
    this._tvMarkPlaying();
  }

  _tvSourceLine(){
    const tv = this.tvModule, s = el('tv-status-text');
    el('btn-tv-reload')?.toggleAttribute('hidden', !tv.source);
    if (!s || !tv.totalChannels || tv.loadError) return;
    s.textContent = `${tv.totalChannels.toLocaleString()} channels from ${tv.sourceName}, loaded ${ago(tv.loadedAt)}`;
  }

  _tvPopulateGroups(){
    const sel = el('tv-group-filter');
    if (!sel) return;
    const tv = this.tvModule;
    sel.textContent = '';
    const add = (value, text) => { const o = document.createElement('option'); o.value = value; o.textContent = text; sel.appendChild(o); };
    add('all', 'All channels'); add(FAVS, 'Favourites'); add(RECENT, 'Recent');
    for (const g of tv.groups) add(g, g);
    sel.value = tv.groupFilter;
    if (sel.value !== tv.groupFilter) sel.value = 'all';
  }

  /** The list for the filters as they are now. From the top, unless keepPlace. */
  _tvRenderChannels(keepPlace){
    const box = el('tv-channels'), list = el('tv-list'), empty = el('tv-empty');
    if (!box || !list) return;
    const tv = this.tvModule, n = tv.channels.length;
    const count = el('tv-count');
    if (count) count.textContent = !tv.totalChannels && !n ? '' : n === tv.totalChannels ? `${n.toLocaleString()} channel${n === 1 ? '' : 's'}` : `${n.toLocaleString()} of ${tv.totalChannels.toLocaleString()}`;
    list.hidden = !n;
    if (empty) {
      empty.hidden = !!n;
      const has = tv.totalChannels > 0;
      const t = el('tv-empty-text'), h = el('tv-empty-hint');
      if (t) t.textContent = !has ? 'Load an M3U playlist to browse TV channels' : tv.groupFilter === FAVS ? 'No favourites yet' : tv.groupFilter === RECENT ? 'No channels played yet' : 'No channels match';
      if (h) h.textContent = !has ? 'An M3U or M3U8 file, or the address of one. It is kept for the next start.' : tv.groupFilter === FAVS ? 'Press the star on a channel to keep it here.' : tv.groupFilter === RECENT ? 'Channels you play are listed here.' : 'Try another search or group.';
      if (!n) this._tvRenderRecent(!has);
    }
    list.style.height = n * ROW + 'px';
    if (!keepPlace) box.scrollTop = 0;
    this._tvDraw(true);
    // the grid has the same channels (v3.65.0)
    if (this._tvView === 'guide' && this._tvDay) { const sc = el('tv-grid-scroll'); if (sc && !keepPlace) sc.scrollTop = 0; this._tvGridShow(this._tvDay.day); }
  }

  /** Draws the rows in view. Called as the list scrolls: does nothing while the same rows are in view. */
  _tvDraw(force){
    const box = el('tv-channels'), rows = el('tv-rows');
    if (!box || !rows || !this.tvModule) return;
    const tv = this.tvModule, list = tv.channels, n = list.length;
    if (!n) { rows.textContent = ''; this._tvDrawn = ''; return; }
    const top = box.scrollTop, h = box.clientHeight || 600;
    const first = Math.max(0, Math.floor(top / ROW) - OVER), last = Math.min(n, Math.ceil((top + h) / ROW) + OVER);
    const sig = first + ':' + last + ':' + n;
    if (!force && sig === this._tvDrawn) return;
    this._tvDrawn = sig;
    const cur = tv.currentChannel?.url, logos = this._tvLogos, t = Date.now() / 1000;
    let html = '';
    const want = [];
    for (let i = first; i < last; i++) {
      const ch = list[i], name = ch.title || ch.url, fav = tv.isFavorite(ch.url);
      // v3.65.0: logos kept on disk by the app (any address); without the app, over https only
      const logoUrl = logos ? this._tvLogoFor(ch.logo) : '';
      const img = logoUrl ? `<img class="tv-ch-img" src="${escapeAttr(logoUrl)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : '';
      // v3.65.0: now and next from the guide, in place of the group
      let info = `<span class="tv-ch-group">${escapeHtml(ch.group)}</span>`, next = '', hasG = false;
      if (ch.gid) {
        const k = this._tvNow.get(ch.gid);
        if (!k || t >= k.until) want.push(ch.gid);
        if (k?.now) {
          hasG = true;
          info = `<span class="tv-ch-now"><span class="tv-ch-prog">${escapeHtml(k.now.t)}</span><span class="tv-ch-end">until ${clock(k.now.e)}</span></span><span class="tv-ch-bar"><i style="width:${(through(k.now, t) * 100).toFixed(1)}%"></i></span>`;
        }
        if (k?.next) { hasG = true; next = `<span class="tv-ch-next" title="${escapeAttr(clock(k.next.s) + ' ' + k.next.t)}"><b>${clock(k.next.s)}</b>${escapeHtml(k.next.t)}</span>`; }
      }
      html += `<div class="tv-ch${ch.url === cur ? ' now-playing' : ''}" role="listitem" data-i="${i}">`
        + `<button class="tv-ch-play${hasG ? ' has-guide' : ''}" type="button" aria-label="Play ${escapeAttr(name)}">`
        + `<span class="tv-ch-num">${i + 1}</span>`
        + `<span class="tv-ch-logo" style="background:${escapeAttr(tint(name))}" aria-hidden="true">${escapeHtml(initials(name))}${img}</span>`
        + `<span class="tv-ch-info"><span class="tv-ch-title">${escapeHtml(name)}</span>${info}</span>`
        + (hasG ? next || '<span class="tv-ch-next"></span>' : '')
        + `</button>`
        + `<button class="tv-ch-fav${fav ? ' active' : ''}" type="button" title="Favourite" aria-label="Favourite: ${escapeAttr(name)}" aria-pressed="${fav}">${fav ? ICONS.starFill : ICONS.star}</button>`
        + `</div>`;
    }
    rows.style.transform = `translateY(${first * ROW}px)`;
    rows.innerHTML = html;
    if (want.length) this._tvNowWant(want);
  }

  _tvStatusUpdate(type, msg, ms){
    const statusEl = el('tv-status-text'), spinner = el('tv-status-spinner');
    const busy = type === 'loading' || type === 'progress';
    spinner?.classList.toggle('hidden', !busy);
    if (type === 'reconnect') { this.showOSD(msg, Math.max(3000, (ms || 0) + 1500)); return; }
    if (type === 'failed') { this.showOSD(msg, 5000); this._tvMpvBack(); if (this.currentDash === 'video') this.stop(); return; }
    if (type === 'streaming') return;
    if (statusEl) statusEl.textContent = msg;
    if (type === 'error' || type === 'kept') this.showOSD(msg, 5000);
  }

  /** Recent channels under the empty state, when no playlist is loaded: each plays from what was kept of it. */
  _tvRenderRecent(show){
    const section = el('tv-recent-section'), list = el('tv-recent-list');
    if (!section || !list) return;
    const recent = this.tvModule.recent.slice(0, 8);
    section.hidden = !show || !recent.length;
    if (section.hidden) { list.textContent = ''; return; }
    list.innerHTML = recent.map((r, i) =>
      `<button class="tv-recent" type="button" data-i="${i}"><span class="tv-ch-logo" style="background:${escapeAttr(tint(r.title || r.url))}" aria-hidden="true">${escapeHtml(initials(r.title || r.url))}</span><span class="tv-ch-title">${escapeHtml(r.title || r.url)}</span></button>`
    ).join('');
  }

  /** mpv told what this channel needs before it is opened: its own headers, and less of a wait for one that is not there. */
  async _tvMpvFor(ch, title){
    const mpv = this.api?.mpv; if (!mpv?.cmd) return;
    try {
      if (!this._tvMpvWas) {
        const was = {};
        for (const k of MPV_OPTS) { const v = await mpv.cmd('get_property', k); if (v != null && typeof v !== 'object') was[k] = v; }
        this._tvMpvWas = was;
      }
      const was = this._tvMpvWas;
      await mpv.cmd('set_property', 'user-agent', ch.ua || was['user-agent'] || '');
      await mpv.cmd('set_property', 'referrer', ch.ref || was.referrer || '');
      await mpv.cmd('set_property', 'network-timeout', 20);
      await mpv.cmd('set_property', 'force-media-title', title || ch.title || '');
      this._tvMpvSet = true;
    } catch (_) {}
  }

  /** mpv as it was, for whatever is opened after the channel. */
  _tvMpvBack(){
    if (!this._tvMpvSet) return;
    this._tvMpvSet = false;
    const mpv = this.api?.mpv, was = this._tvMpvWas || {};
    for (const k of MPV_OPTS) if (was[k] != null) mpv?.cmd?.('set_property', k, was[k])?.catch?.(() => {});
  }

  /** Something else is opened, or playback is stopped: the channel is no longer the thing playing. */
  _tvLeave(files){
    const tv = this.tvModule;
    // a programme from the past (catch-up): mpv as it was once something else is opened
    if (this._tvCatchup && !(files && files[0] === this._tvCatchup)) { this._tvCatchup = null; if (!tv?.isLive) { this._tvMpvBack(); return; } }
    if (!tv?.isLive) return;
    if (files && files[0] === tv.currentChannel?.url) return;
    tv.stop();
    this._tvMpvBack();
    this._tvMarkPlaying();
  }

  /**
   * mpv says the file ended. True when that was the channel playing and it
   * is being tried again, so nothing else should be done about it. An end
   * with no error counts only for a stream with no length: a film in a
   * playlist that plays to its end is not a dropped channel.
   */
  _tvStreamEnded(reason){
    const tv = this.tvModule; if (!tv?.isLive || !tv.currentChannel) return false;
    if (this._lastOpened !== tv.currentChannel.url) return false;
    if (reason !== 'error' && this.duration > 0) return false;
    tv.onStreamError();
    return true;
  }

  _tvMarkPlaying(){
    const cur = this.tvModule?.currentChannel?.url, list = this.tvModule?.channels || [];
    document.querySelectorAll('#tv-rows .tv-ch').forEach(r => r.classList.toggle('now-playing', !!cur && list[+r.dataset.i]?.url === cur));
  }

  async _tvPlayChannel(ch){
    await this._tvMpvFor(ch);
    if (this.tvModule.currentChannel !== ch) return;   // another was chosen meanwhile
    this.switchDest('video');
    this.playMedia([ch.url]);
    el('title-text') && (el('title-text').textContent = ch.title || 'TV: ' + (ch.group || ''));
    this._tvMarkPlaying();
  }
}
