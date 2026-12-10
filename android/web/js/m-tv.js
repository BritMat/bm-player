/**
 * m-tv: the TV tab on the phone (v3.69.0). Off until switched on in
 * Settings, Tabs (m-tabs.js).
 *
 * The channels are the desktop's own code (modules/tv.js): an M3U playlist
 * read into channels, searched, in groups, with favourites and recent ones.
 * The playlists are kept on the phone, more than one, and the one shown
 * last is there at the next start with no network (m-tv-store.js). From
 * the playlist's XMLTV guide, or one chosen, each row says what is on now,
 * how far through it is and what comes next, and a channel's ⓘ opens its
 * day, any day the guide has, made for a small screen. A programme says
 * what it is, and plays live, from its start, or after it is over where
 * the playlist offers catch-up (modules/tv-guide.js). Channels play in mpv,
 * with the user agent and referrer the playlist gives them. Logos, when
 * switched on, come through the app and are kept on the phone.
 */
import { $, toast, sheet, closeSheet, pickFile, esc } from './m-ui.js';
import { TVModule, FAVS, RECENT } from './modules/tv.js';
import { catchupUrl, clock, dayStart, dayName, through } from './modules/tv-guide.js';
import { tvApi, guide } from './m-tv-store.js';
import { openVideo } from './m-video.js';
import { VList } from './m-list.js';
import { ICONS } from './icons.js';

const ROW = 76;
const LOGOS = 'bm_tv_logos';
let tv = null, list = null, started = null, nows = new Map(), nowsAt = 0, ticking = 0, guideInfo = null, guideNote = '';
const logosOn = () => { try { return localStorage.getItem(LOGOS) === '1'; } catch (_) { return false; } };
const tint = s => { let h = 5381; for (let i = 0; i < s.length; i++) h = (h * 33) ^ s.charCodeAt(i); return `hsl(${Math.abs(h) % 360} 42% 34%)`; };
const initials = s => (String(s || '').replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/).slice(0, 2).map(w => [...w][0] || '').join('') || 'TV').toUpperCase();
const nowSec = () => Date.now() / 1000;
const chans = n => n === 1 ? '1 channel' : n.toLocaleString() + ' channels';

/** The tab opened: built the first time, the kept playlist shown, then brought up to date. */
export function openTv () {
  if (started) { tick(); return started; }
  started = (async () => {
    tv = new TVModule({ api: tvApi, onPlay: ch => play(ch), onStatus: (type, msg) => status(type, msg) });
    window.__bmTv = { get tv () { return tv; }, guide, get info () { return guideInfo; } };   // for the checks
    wire();
    const had = await tv.restore();
    draw();
    if (had) {
      loadGuide();
      if (tv.needsRefresh) tv.loadPlaylist(tv.source).then(r => { if (r?.channels && !r.error) { draw(); loadGuide(); } });
    }
    tick();
  })();
  return started;
}

/** Back: nothing of the tab's own to close (its sheets close first, m-main.js). */
export const tvBack = () => false;

function wire () {
  list = new VList($('tv-list'), { rowHeight: ROW, rowClass: 'vrow tv-row', render: (i, row) => fill(i, row) });
  $('tv-q').addEventListener('input', () => { tv.setSearch($('tv-q').value); list.setCount(tv.channels.length); fetchNows(); });
  $('tv-groups').addEventListener('click', e => { const b = e.target.closest('button[data-g]'); if (!b) return; tv.setGroupFilter(b.dataset.g); drawGroups(); list.setCount(tv.channels.length); fetchNows(); });
  $('tv-list').addEventListener('click', e => {
    const row = e.target.closest('.tv-row'); if (!row) return;
    const ch = tv.channels[+row.dataset.i]; if (!ch) return;
    if (e.target.closest('[data-star]')) { tv.toggleFavorite(ch.url); list.refresh(); return; }
    if (e.target.closest('[data-info]')) { day(ch, dayStart(nowSec())); return; }
    tv.play(ch);
  });
  $('tv-list').addEventListener('scroll', () => { clearTimeout(wire._t); wire._t = setTimeout(fetchNows, 160); }, { passive: true });
  $('tv-pl').addEventListener('click', playlists);
  $('tv-more').addEventListener('click', more);
  $('tv-url-go').addEventListener('click', () => addUrl($('tv-url').value));
  $('tv-url').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addUrl($('tv-url').value); } });
  $('tv-file').addEventListener('click', addFile);
  guide.on(m => { if (m.state === 'loading') line('Reading the guide… ' + (m.n ? m.n.toLocaleString() + ' programmes' : '')); });
}

// ── drawing ────────────────────────────────────────────────────────────
function draw () {
  const has = tv.totalChannels > 0;
  $('tv-empty').hidden = has; $('tv-list').hidden = !has; $('tv-bar').hidden = !has;
  $('tv-pl-name').textContent = tv.playlistName || (has ? tv.sourceName : 'Playlists');
  drawGroups();
  list.setCount(has ? tv.channels.length : 0);
  if (has && !guideNote) line(chans(tv.totalChannels));
  fetchNows();
}

function drawGroups () {
  const g = tv.groupFilter, chips = [['all', 'All'], [FAVS, '★ Favourites'], [RECENT, 'Recent'], ...tv.groups.map(x => [x, x])];
  $('tv-groups').innerHTML = chips.map(([v, l]) => `<button type="button" role="tab" data-g="${esc(v)}" class="${v === g ? 'on' : ''}" aria-selected="${v === g}">${esc(l)}</button>`).join('');
}

function fill (i, row) {
  const ch = tv.channels[i]; if (!ch) return;
  row.dataset.i = i;
  const logo = logosOn() && ch.logo ? tvApi.logo(ch.logo) : '';
  const nn = ch.gid ? nows.get(ch.gid) : null, cur = nn?.[0], nx = nn?.[1], t = nowSec();
  const fav = tv.isFavorite(ch.url);
  row.innerHTML = `<span class="tv-logo" style="background:${logo ? 'transparent' : tint(ch.title)}">${logo ? `<img src="${esc(logo)}" alt="" loading="lazy" onerror="this.remove()">` : ''}<b>${esc(initials(ch.title))}</b></span>`
    + `<span class="tv-txt"><span class="tv-name">${esc(ch.title)}</span>`
    + (cur ? `<span class="tv-now">${esc(cur.t)}</span><span class="tv-prog"><i style="width:${Math.round(through(cur, t) * 100)}%"></i></span>` : `<span class="tv-now tv-dim">${ch.gid ? '' : esc(ch.group)}</span>`)
    + (nx ? `<span class="tv-next">${clock(nx.s)} ${esc(nx.t)}</span>` : '') + `</span>`
    + `<button class="tv-star${fav ? ' on' : ''}" type="button" data-star aria-label="${fav ? 'Take it out of the favourites' : 'Keep it in the favourites'}" aria-pressed="${fav}">${fav ? '★' : '☆'}</button>`
    + (ch.gid ? `<button class="m-ib tv-info" type="button" data-info aria-label="${esc(ch.title)}: its day in the guide">${ICONS.info || 'i'}</button>` : '');
}

const line = text => { guideNote = text; $('tv-line').textContent = text; };
function status (type, msg) {
  if (type === 'error' || type === 'kept') toast(msg, 4200);
  if (type === 'loading' || type === 'progress') line(msg);
}

// ── the guide ──────────────────────────────────────────────────────────
async function loadGuide (force = false) {
  const urls = tv.guideUrls.filter(u => /^https?:\/\//i.test(u));
  guideInfo = null; nows.clear();
  if (!urls.length) { line(chans(tv.totalChannels) + '. No guide: the playlist names none, and TV settings can give it one.'); list.refresh(); return; }
  const id = tv.playlistId;
  const r = await guide.load({ id, urls, want: tv.guideWant(), force });
  if (id !== tv.playlistId) return;
  if (r?.ok) {
    const n = tv.applyGuide(r.gids); guideInfo = r.info;
    line(`Guide: ${n.toLocaleString()} of ${chans(tv.totalChannels)}` + (r.error ? ` (kept from before: ${r.error})` : ''));
    list.refresh(); fetchNows(true);
  } else line('The guide could not be read: ' + (r?.error || 'no answer'));
}

/** Now and next for the rows on screen (and a few round them). */
async function fetchNows (force = false) {
  if (!tv || !guideInfo || !list) return;
  const sc = $('tv-list'), first = Math.max(0, Math.floor(sc.scrollTop / ROW) - 6), last = Math.min(tv.channels.length, first + Math.ceil(sc.clientHeight / ROW) + 14);
  const gids = [...new Set(tv.channels.slice(first, last).map(c => c.gid).filter(g => g && (force || !nows.has(g))))];
  if (!gids.length) return;
  const r = await guide.now(gids, nowSec());
  gids.forEach((g, i) => nows.set(g, r[i] || [null, null]));
  nowsAt = Date.now();
  list.refresh();
}

/** Every half minute while the tab is open: the bars move on, a programme that ended gives way. */
function tick () {
  clearInterval(ticking);
  ticking = setInterval(() => {
    if (document.body.dataset.tab !== 'tv') { clearInterval(ticking); ticking = 0; return; }
    const t = nowSec(), ended = [...nows.values()].some(n => n?.[0] && n[0].e <= t);
    if (ended || Date.now() - nowsAt > 120000) { nows.clear(); fetchNows(true); } else list?.refresh();
  }, 30000);
}

// ── a channel's day, and a programme ──────────────────────────────────
async function day (ch, from) {
  const days = [];
  if (guideInfo) for (let d = dayStart(Math.max(guideInfo.from, nowSec() - 3 * 86400)); d < Math.min(guideInfo.to, nowSec() + 4 * 86400); d += 86400) days.push(d);
  const [progs = []] = await guide.range([ch.gid], from, from + 86400);
  const t = nowSec(), body = document.createElement('div'); body.className = 'tv-day';
  body.innerHTML = `<div class="tv-days">${days.map(d => `<button type="button" data-d="${d}" class="${Math.abs(d - from) < 3600 ? 'on' : ''}">${esc(dayName(d))}</button>`).join('')}</div>`
    + `<div class="tv-progs">${progs.length ? progs.map(p => `<button type="button" class="tv-p${p.s <= t && p.e > t ? ' live' : p.e <= t ? ' past' : ''}" data-s="${p.s}"><span class="tv-p-t">${clock(p.s)}</span><span class="tv-p-x"><b>${esc(p.t)}</b>${p.sub ? `<span>${esc(p.sub)}</span>` : ''}</span>${p.s <= t && p.e > t ? '<span class="tv-p-live">Now</span>' : ''}</button>`).join('') : '<p class="tv-dim">Nothing in the guide for this day.</p>'}</div>`;
  body.addEventListener('click', e => {
    const d = e.target.closest('[data-d]'); if (d) { closeSheet(); setTimeout(() => day(ch, +d.dataset.d), 0); return; }
    const p = e.target.closest('[data-s]'); if (p) { closeSheet(); setTimeout(() => programme(ch, +p.dataset.s), 0); }
  });
  sheet({ title: ch.title, sub: ch.group, body, wide: true });
  requestAnimationFrame(() => body.querySelector('.tv-p.live')?.scrollIntoView({ block: 'center' }));
}

async function programme (ch, s) {
  const p = await guide.detail(ch.gid, s); if (!p) { toast('That programme is no longer in the guide'); return; }
  const t = nowSec(), live = p.s <= t && p.e > t, past = p.e <= t;
  const back = live || past ? catchupUrl(ch, p.s, p.e, t) : null;
  const items = [];
  if (live) items.push({ label: 'Watch live', icon: 'play', action: () => tv.play(ch) });
  if (back) items.push({ label: live ? 'Watch from the start' : 'Watch', note: 'Catch-up, from the playlist', icon: 'resume', action: () => play(ch, back, p.t) });
  if (!live && !back) items.push({ label: past ? 'Over, and this channel has no catch-up' : 'Not on yet: ' + dayName(p.s) + ' at ' + clock(p.s), action: () => {} });
  items.push({ label: 'The rest of the day', icon: 'list', action: () => day(ch, dayStart(p.s)) });
  const body = document.createElement('div'); body.className = 'tv-detail';
  body.innerHTML = `<p class="tv-when">${esc(dayName(p.s))}, ${clock(p.s)} to ${clock(p.e)}${p.cat ? ' · ' + esc(p.cat) : ''}${p.ep ? ' · ' + esc(p.ep) : ''}</p>` + (p.sub ? `<p><b>${esc(p.sub)}</b></p>` : '') + (p.desc ? `<p>${esc(p.desc)}</p>` : '');
  sheet({ title: p.t, sub: ch.title, items, body });
}

// ── playing ───────────────────────────────────────────────────────────
function play (ch, url = null, title = null) {
  openVideo({ url: url || ch.url, title: title ? ch.title + ': ' + title : ch.title, stream: true, ua: ch.ua || '', ref: ch.ref || '', folder: 'TV' }, { start: 0 });
}

// ── playlists ─────────────────────────────────────────────────────────
async function addUrl (u) {
  u = String(u || '').trim();
  if (!/^https?:\/\/\S+$/i.test(u)) { toast('A playlist\'s address starts with http:// or https://'); return; }
  const r = await tv.loadPlaylist(u);
  if (r?.channels?.length && !r.error) { $('tv-url').value = ''; draw(); loadGuide(); }
}
async function addFile () {
  const f = await pickFile('.m3u,.m3u8,.txt,audio/x-mpegurl,application/vnd.apple.mpegurl,text/plain');
  if (!f) return;
  const r = await tv.loadPlaylist({ file: f });
  if (r?.channels?.length && !r.error) { draw(); loadGuide(); }
}
function addSheet () {
  const body = document.createElement('div'); body.className = 'tv-add';
  body.innerHTML = '<input type="url" class="tl-in" placeholder="https://…/playlist.m3u" aria-label="The playlist\'s web address"><div class="tv-add-btns"><button type="button" class="chip" data-go>Add</button><button type="button" class="chip" data-file>Choose a file</button></div>';
  body.querySelector('[data-go]').addEventListener('click', () => { const v = body.querySelector('input').value; closeSheet(); addUrl(v); });
  body.querySelector('[data-file]').addEventListener('click', () => { closeSheet(); addFile(); });
  sheet({ title: 'Add a playlist', sub: 'An M3U playlist: a web address from your TV provider, or a file on the phone.', body });
}
async function playlists () {
  const { current, list: pls } = await tvApi.playlists();
  sheet({ title: 'Playlists', items: [
    ...pls.map(p => ({ label: p.name, note: chans(p.channels), on: p.id === current, action: async () => { if (p.id === current) return; if (await tv.selectPlaylist(p.id)) { $('tv-q').value = ''; tv.setSearch(''); draw(); loadGuide(); } } })),
    { label: 'Add a playlist', icon: 'upload', action: addSheet },
  ] });
}
function more () {
  if (!tv.totalChannels) { addSheet(); return; }
  const id = tv.playlistId, web = /^https?:/i.test(tv.source);
  sheet({ title: tv.playlistName || 'TV', sub: tv.sourceName, items: [
    ...(web ? [{ label: 'Update the playlist', note: 'Fetched again from ' + tv.sourceName, icon: 'repeat', action: async () => { const r = await tv.loadPlaylist(tv.source); if (r?.channels && !r.error) { draw(); loadGuide(); } } }] : []),
    { label: 'Update the guide', icon: 'clock', action: () => loadGuide(true) },
    { label: 'The guide\'s address', note: tv.guideOwn ? tv.guideOwn : tv.header.guide ? 'The playlist\'s own' : 'None yet', icon: 'list', action: guideAddress },
    { label: 'Channel logos', note: logosOn() ? 'Shown, kept on the phone' : 'Off: each is fetched from its own server when on', on: logosOn(), action: () => { try { localStorage.setItem(LOGOS, logosOn() ? '0' : '1'); } catch (_) {} list.refresh(); } },
    { label: 'Rename this playlist', icon: 'pin', action: rename },
    { label: 'Remove this playlist', icon: 'trash', danger: true, action: async () => { await tvApi.remove(id); guideInfo = null; nows.clear(); const r = await tvApi.restore(); if (r) await tv.selectPlaylist(r.id); else tv._take(Object.assign([], { header: {} }), '', 0); draw(); if (r) loadGuide(); } },
  ] });
}
function ask (title, sub, value, done) {
  const body = document.createElement('div'); body.className = 'tv-add';
  body.innerHTML = `<input type="text" class="tl-in" value="${esc(value)}"><div class="tv-add-btns"><button type="button" class="chip" data-go>Save</button></div>`;
  body.querySelector('[data-go]').addEventListener('click', () => { const v = body.querySelector('input').value; closeSheet(); done(v); });
  sheet({ title, sub, body });
}
function guideAddress () {
  ask('The guide\'s address', 'An XMLTV guide (.xml or .xml.gz). Empty: the playlist\'s own' + (tv.header.guide ? ' (' + tv.header.guide.slice(0, 60) + ')' : '') + '.', tv.guideOwn || '', async v => {
    await tvApi.setGuide(tv.playlistId, v); tv.guideOwn = String(v || '').trim(); loadGuide(true);
  });
}
function rename () {
  ask('Rename the playlist', '', tv.playlistName || '', async v => { await tvApi.rename(tv.playlistId, v); tv.playlistName = String(v || '').trim() || tv.playlistName; $('tv-pl-name').textContent = tv.playlistName; });
}
