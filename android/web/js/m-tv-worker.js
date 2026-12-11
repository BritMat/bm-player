/**
 * m-tv-worker: the phone's TV guide, read off the page's thread (v3.69.0).
 *
 * A guide can be tens of megabytes, gzipped or not. It is fetched through
 * the app (LocalServer /net/tv/guide, as the desktop fetches through
 * Electron, so a server that does not allow other sites can be read),
 * unpacked as it comes, read by the desktop's own reader (modules/xmltv.js),
 * and only the channels the playlist has are kept. What was read is kept in
 * the page's database and used again for twelve hours.
 *
 * Messages (each with an rid, answered with the same):
 *   load { id, urls, want, force }  -> { ok, info, gids, kept? } or { error }
 *   now { gids, t }  range { gids, from, to }  detail { gid, s }  info  drop { id }
 * and { state: 'loading', n } as it reads.
 */
import { guideReader, keyFor, decoderFor, gzipped } from './modules/xmltv.js';
import { get, put, del } from './m-tv-db.js';

const MAX = 300 * 1024 * 1024;   // bytes of guide fetched at most
const FRESH = 12 * 3600000;      // a kept guide is fetched again when older than this
const g = guideReader();
let job = 0;
const say = o => self.postMessage(o);

async function fetchInto (url, me) {
  const r = await fetch('/net/tv/guide?u=' + encodeURIComponent(url));
  if (!r.ok) throw new Error((await r.text().catch(() => '')).slice(0, 160) || 'the guide\'s server answered ' + r.status);
  const rd = r.body.getReader();
  let first = null, got = 0, dec = null, gz = null, gzw = null, pump = null, last = 0;
  const feed = s => { if (me !== job) return; g.feedText(s); const t = Date.now(); if (t - last > 700) { last = t; const p = g.progress(); if (p) say({ state: 'loading', n: p.n }); } };
  for (;;) {
    const { done, value } = await rd.read();
    if (done) break;
    if (me !== job) { rd.cancel().catch(() => {}); throw new Error('replaced by another guide'); }
    got += value.length; if (got > MAX) { rd.cancel().catch(() => {}); throw new Error('the guide is larger than 300 MB'); }
    if (!first) {
      first = value;
      if (gzipped(value)) {
        // gzipped: unpacked as it comes, and read from the unpacked side
        const ds = new DecompressionStream('gzip'); gzw = ds.writable.getWriter(); gz = ds.readable.getReader();
        pump = (async () => { for (;;) { const x = await gz.read(); if (x.done) break; if (!dec) dec = decoderFor(x.value); feed(dec.decode(x.value, { stream: true })); } })();
      } else dec = decoderFor(value);
    }
    if (gzw) await gzw.write(value); else feed(dec.decode(value, { stream: true }));
  }
  if (gzw) { await gzw.close(); await pump; }
  if (dec) feed(dec.decode());
  g.nextSource();
}

async function load ({ id, urls, want, force }) {
  urls = (Array.isArray(urls) ? urls : []).map(String).filter(u => /^https?:\/\//i.test(u)).slice(0, 4);
  want = Array.isArray(want) ? want.slice(0, 200000).map(w => [String(w?.[0] || ''), String(w?.[1] || ''), String(w?.[2] || '')]) : [];
  if (!urls.length) return { error: 'no guide address' };
  const key = keyFor(urls, want), me = ++job;
  if (!force) {
    try {
      const kept = await get('guides', id);
      if (kept && Date.now() - kept.at < FRESH && g.load(kept, key)) return { ok: true, info: g.info(), gids: g.match(want), kept: true };
    } catch (_) {}
  }
  const now = Date.now() / 1000;
  say({ state: 'loading', n: 0 });
  g.begin({ want, keepFrom: now - 3 * 86400, keepTo: now + 4 * 86400, src: urls });
  try {
    for (const u of urls) await fetchInto(u, me);
    if (me !== job) return { error: 'replaced by another guide' };
    g.finish();
    const info = g.info();
    if (!info?.programmes) throw new Error('there is nothing in the guide for these channels');
    try { await put('guides', g.dump(key), id); } catch (_) {}
    return { ok: true, info, gids: g.match(want) };
  } catch (e) {
    const msg = String(e?.message || e).split('\n')[0].slice(0, 200);
    if (me === job) g.clear();
    // the kept one, when there is one, rather than nothing
    try { const kept = await get('guides', id); if (kept && g.load(kept, '')) return { ok: true, info: g.info(), gids: g.match(want), kept: true, error: msg }; } catch (_) {}
    return { error: msg };
  }
}

self.onmessage = async e => {
  const m = e.data || {}, reply = o => say({ ...o, rid: m.rid });
  try {
    switch (m.type) {
      case 'load': reply(await load(m)); break;
      case 'now': reply({ ok: true, r: g.now(m.gids || [], m.t) }); break;
      case 'range': reply({ ok: true, r: g.range(m.gids || [], m.from, m.to) }); break;
      case 'detail': reply({ ok: true, r: g.detail(m.gid, m.s) }); break;
      case 'info': reply({ ok: true, r: g.info() }); break;
      case 'drop': { await del('guides', m.id).catch(() => {}); reply({ ok: true }); break; }
      default: reply({ error: 'unknown ' + m.type });
    }
  } catch (err) { reply({ error: String(err?.message || err).slice(0, 200) }); }
};
