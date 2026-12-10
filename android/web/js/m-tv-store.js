/**
 * m-tv-store: the phone's playlists and guide (v3.69.0), behind the same
 * calls the desktop's TV tab makes of the app (main/tv-service.js and
 * main/tv-guide.js), so the desktop's channel code (modules/tv.js) works
 * here unchanged.
 *
 * Playlists from the web are fetched through the app (LocalServer
 * /net/tv/list), not the page, so a server that does not allow other sites
 * can be read. One chosen on the phone is read in the page. Each is kept as
 * it came, in the page's database (m-tv-db.js), with its name, where it is
 * from, when, and a guide address chosen for it; the one shown last comes
 * back at the next start, with no network. Channel logos come through the
 * app too (/net/tv/logo), which keeps them on the phone, so they show
 * offline and at once the next time.
 */
import { get, put, del, all, clear } from './m-tv-db.js';

const CUR = 'bm_tv_current';
const isWeb = s => /^https?:\/\//i.test(s);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const nameFor = (source, text) => {
  const title = (/#PLAYLIST:\s*(.+)/i.exec(text || '') || [])[1];
  if (title) return title.trim().slice(0, 60);
  if (isWeb(source)) { try { const u = new URL(source); return (u.host + (u.pathname.length > 1 ? u.pathname.replace(/\/+$/, '').split('/').slice(-1)[0].replace(/\.(m3u8?|txt)$/i, '').replace(/^/, ' · ') : '')).slice(0, 60); } catch (_) {} }
  return String(source || 'Playlist').split(/[\\/]/).pop().replace(/\.(m3u8?|txt)$/i, '').slice(0, 60) || 'Playlist';
};
const pub = p => p && { id: p.id, name: p.name, text: p.text, source: p.source, at: p.at, guide: p.guide || '' };
const current = () => { try { return localStorage.getItem(CUR) || ''; } catch (_) { return ''; } };
const setCurrent = id => { try { if (id) localStorage.setItem(CUR, id); else localStorage.removeItem(CUR); } catch (_) {} };

/** The playlist's text: from the web through the app, or a file chosen on the phone ({ file: File }). */
async function readText (source) {
  if (source && typeof source === 'object' && source.file) return source.file.text();
  if (!isWeb(source)) throw new Error('not a web address');
  const r = await fetch('/net/tv/list?u=' + encodeURIComponent(source));
  const t = await r.text();
  if (!r.ok) throw new Error(t.slice(0, 160) || 'the server answered ' + r.status);
  return t;
}

export const tvApi = {
  /** Added, or the one with that source updated: { id, name, text, source, at, guide } or { error }. */
  async load (source) {
    try {
      const text = await readText(source);
      const src = typeof source === 'object' ? source.file.name : source;
      const list = await all('playlists');
      const had = typeof source === 'object' ? null : list.find(p => p.source === src);
      const p = had ? { ...had, text, at: Date.now() } : { id: uid(), name: nameFor(src, text), source: src, at: Date.now(), guide: '', text };
      await put('playlists', p);
      setCurrent(p.id);
      return pub(p);
    } catch (e) { return { error: String(e?.message || e).slice(0, 200) }; }
  },
  async restore () {
    const id = current(); if (!id) return null;
    try { return pub(await get('playlists', id)); } catch (_) { return null; }
  },
  async playlists () {
    const list = (await all('playlists').catch(() => [])).sort((a, b) => a.name.localeCompare(b.name));
    return { current: current(), list: list.map(p => ({ id: p.id, name: p.name, source: p.source, at: p.at, guide: p.guide || '', channels: (p.text.match(/^#EXTINF/gm) || []).length })) };
  },
  async select (id) { const p = await get('playlists', id).catch(() => null); if (!p) return null; setCurrent(id); return pub(p); },
  async remove (id) {
    await del('playlists', id).catch(() => {}); guide.drop(id);
    if (current() === id) { const rest = await all('playlists').catch(() => []); setCurrent(rest[0]?.id || ''); }
    return this.playlists();
  },
  async rename (id, name) { const p = await get('playlists', id); if (p) { p.name = String(name || '').trim().slice(0, 60) || p.name; await put('playlists', p); } return this.playlists(); },
  async setGuide (id, address) { const p = await get('playlists', id); if (p) { p.guide = String(address || '').trim(); await put('playlists', p); guide.drop(id); } return this.playlists(); },
  async forget () { await clear('playlists').catch(() => {}); await clear('guides').catch(() => {}); setCurrent(''); return true; },
  /** Each logo through the app, which keeps it on the phone. */
  logo: url => /^https?:\/\//i.test(url || '') ? '/net/tv/logo?u=' + encodeURIComponent(url) : '',
};

// ── the guide, read in a worker (m-tv-worker.js) ─────────────────────
let worker = null, rid = 0;
const waits = new Map(), listeners = new Set();
function w () {
  if (worker) return worker;
  worker = new Worker('js/m-tv-worker.js', { type: 'module' });
  worker.onmessage = e => { const m = e.data || {}; if (m.rid && waits.has(m.rid)) { waits.get(m.rid)(m); waits.delete(m.rid); } else if (m.state) for (const f of listeners) f(m); };
  worker.onerror = e => { for (const r of waits.values()) r({ error: 'the guide stopped: ' + (e.message || 'an error') }); waits.clear(); worker = null; };
  return worker;
}
const ask = msg => new Promise(r => { const id = ++rid; waits.set(id, r); w().postMessage({ ...msg, rid: id }); });

export const guide = {
  /** { id, urls, want, force } -> { ok, info, gids, kept } or { error } */
  load: o => ask({ type: 'load', ...o }),
  now: async (gids, t = Date.now() / 1000) => (await ask({ type: 'now', gids, t })).r || [],
  range: async (gids, from, to) => (await ask({ type: 'range', gids, from, to })).r || [],
  detail: async (gid, s) => (await ask({ type: 'detail', gid, s })).r || null,
  drop: id => { if (worker || id) ask({ type: 'drop', id }); },
  on: f => { listeners.add(f); return () => listeners.delete(f); },
};
