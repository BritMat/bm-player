'use strict';
/**
 * Playlists for the TV tab (v3.52.0).
 *
 * The page used to fetch a playlist's address itself. A page is held to the
 * web's cross-origin rules, so a list on a server that does not allow other
 * sites could not be loaded at all. Here it is fetched with Electron's own
 * fetch, which is not held to them and goes through the system's proxy.
 *
 * The last playlist loaded is kept as it came, in the app's own folder
 * (userData/tv/last.m3u, with last.json saying where it is from and when),
 * so the TV tab has its channels at the next start with no network. It was
 * kept in the page's storage, 5,000 channels at most and for four hours.
 *
 *   tv:load (source)   -> { text, source, at } or { error }
 *   tv:restore ()      -> { text, source, at } or null
 *   tv:forget ()       -> true
 *
 * v3.65.0: more than one playlist is kept (userData/tv/playlists.json, and
 * each one's text as pl-<id>.m3u), and switched from the TV tab. The one
 * loaded last is the one shown. last.m3u from before is taken in as the
 * first. Each may have a guide address of its own (the TV guide,
 * tv-guide.js). Channel logos are fetched by the app and kept on disk
 * (userData/tv/logos), so they show offline and at once the next time, and
 * a logo on plain http shows too.
 *
 *   tv:load (source)      -> { id, name, text, source, at } or { error }   (added, or the one with that source updated)
 *   tv:restore ()         -> the playlist shown, or null
 *   tv:playlists ()       -> { current, list: [{ id, name, source, at, guide }] }
 *   tv:select (id)        -> that playlist, or null
 *   tv:remove (id)        -> tv:playlists()
 *   tv:rename (id, name)  -> tv:playlists()
 *   tv:setGuide (id, address)  -> tv:playlists()   ('' for the playlist's own)
 *   tv:forget ()          -> true   (every playlist, and their guides)
 *   tv:logos (urls)       -> { url: a file on this computer, or null }
 */
const { app, net: electronNet } = require('electron');
const fs = require('fs');
const path = require('path');

const MAX = 64 * 1024 * 1024;        // bytes of playlist read at most
const TIMEOUT = 25000;               // ms for a playlist on the web
const LIST = /\.(m3u8?|txt)$/i;

const dir = () => path.join(app.getPath('userData'), 'tv');
const isWeb = s => /^https?:\/\//i.test(s);

/** The text of a playlist, from the web or from a file on this computer. Throws with a reason to show. */
async function read(source) {
  if (isWeb(source)) {
    const stop = new AbortController(), t = setTimeout(() => stop.abort(), TIMEOUT);
    try {
      const r = await electronNet.fetch(source, { signal: stop.signal, headers: { Accept: '*/*' } });
      if (!r.ok) throw new Error('the server answered ' + r.status);
      const len = +r.headers.get('content-length') || 0;
      if (len > MAX) throw new Error('the playlist is larger than 64 MB');
      // read as it comes, so a list with no stated length cannot fill the memory
      const parts = []; let got = 0;
      if (r.body && r.body.getReader) {
        const rd = r.body.getReader();
        for (;;) {
          const { done, value } = await rd.read();
          if (done) break;
          got += value.length;
          if (got > MAX) { stop.abort(); throw new Error('the playlist is larger than 64 MB'); }
          parts.push(Buffer.from(value));
        }
      } else {
        const b = Buffer.from(await r.arrayBuffer());
        if (b.length > MAX) throw new Error('the playlist is larger than 64 MB');
        parts.push(b);
      }
      return Buffer.concat(parts).toString('utf8');
    } catch (e) {
      if (stop.signal.aborted && !/larger than/.test(String(e.message))) throw new Error('no answer within ' + TIMEOUT / 1000 + ' seconds');
      throw e;
    } finally { clearTimeout(t); }
  }
  if (typeof source !== 'string' || !path.isAbsolute(source)) throw new Error('not a playlist on this computer');
  if (!LIST.test(source)) throw new Error('not an M3U playlist');
  const st = await fs.promises.stat(source);
  if (!st.isFile()) throw new Error('not a file');
  if (st.size > MAX) throw new Error('the playlist is larger than 64 MB');
  return fs.promises.readFile(source, 'utf8');
}

/* ── the playlists kept ───────────────────────────────────────────── */
const LISTS = () => path.join(dir(), 'playlists.json');
const textFile = id => path.join(dir(), `pl-${String(id).replace(/[^\w-]/g, '_')}.m3u`);
const nameOf = source => isWeb(source) ? (() => { try { return new URL(source).host; } catch (_) { return source; } })() : path.basename(source).replace(/\.(m3u8?|txt)$/i, '');

async function writeAtomic(file, data) {
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  await fs.promises.writeFile(tmp, data, 'utf8');
  await fs.promises.rename(tmp, file);
}

/** What is kept: { current, list }. The single playlist kept before 3.65.0 is taken in as the first. */
async function lists() {
  try {
    const o = JSON.parse(await fs.promises.readFile(LISTS(), 'utf8'));
    if (o && Array.isArray(o.list)) return { current: o.current || o.list[0]?.id || '', list: o.list.filter(p => p && p.id && typeof p.source === 'string') };
  } catch (_) {}
  // from before: last.m3u and last.json
  try {
    const d = dir();
    const info = JSON.parse(await fs.promises.readFile(path.join(d, 'last.json'), 'utf8'));
    if (typeof info.source === 'string') {
      const id = 'p1';
      await fs.promises.copyFile(path.join(d, 'last.m3u'), textFile(id));
      const o = { current: id, list: [{ id, name: nameOf(info.source), source: info.source, at: +info.at || 0, guide: '' }] };
      await writeAtomic(LISTS(), JSON.stringify(o));
      for (const f of ['last.m3u', 'last.json']) { try { await fs.promises.unlink(path.join(d, f)); } catch (_) {} }
      return o;
    }
  } catch (_) {}
  return { current: '', list: [] };
}
const saveLists = o => writeAtomic(LISTS(), JSON.stringify(o));

/** A playlist added, or the one from the same place updated, and made the one shown. */
async function keep(text, source) {
  const o = await lists();
  let p = o.list.find(x => x.source === source);
  if (!p) {
    let n = 1; while (o.list.some(x => x.id === 'p' + n)) n++;
    p = { id: 'p' + n, name: nameOf(source), source, at: 0, guide: '' };
    o.list.push(p);
  }
  p.at = Date.now();
  await writeAtomic(textFile(p.id), text);
  o.current = p.id;
  await saveLists(o);
  return p;
}

async function read1(p) {
  if (!p) return null;
  try {
    const st = await fs.promises.stat(textFile(p.id));
    if (!st.isFile() || st.size > MAX) return null;
    return { id: p.id, name: p.name, text: await fs.promises.readFile(textFile(p.id), 'utf8'), source: p.source, at: +p.at || 0, guide: p.guide || '' };
  } catch (_) { return null; }
}

async function restore() {
  const o = await lists();
  return read1(o.list.find(x => x.id === o.current) || o.list[0]);
}

/* ── channel logos, kept on disk ─────────────────────────────────── */
const LOGO_MAX = 512 * 1024, LOGO_KEEP = 3000, LOGO_TIMEOUT = 10000;
const logoDir = () => path.join(dir(), 'logos');
const logoTry = new Map();   // address -> when it last failed (not asked again for an hour)
let logoJobs = 0; const logoQueue = [];
const EXT = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/jpg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif', 'image/svg+xml': '.svg', 'image/x-icon': '.ico', 'image/vnd.microsoft.icon': '.ico', 'image/avif': '.avif' };
const logoName = url => require('crypto').createHash('sha1').update(url).digest('hex').slice(0, 24);

async function logoFound(url) {
  const base = logoName(url);
  for (const e of new Set(Object.values(EXT))) { const f = path.join(logoDir(), base + e); try { await fs.promises.access(f); return f; } catch (_) {} }
  return null;
}
async function logoFetch(url) {
  const stop = new AbortController(), t = setTimeout(() => stop.abort(), LOGO_TIMEOUT);
  try {
    const r = await electronNet.fetch(url, { signal: stop.signal, headers: { Accept: 'image/*' } });
    if (!r.ok) throw new Error(String(r.status));
    const type = String(r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const ext = EXT[type] || (/\.(png|jpe?g|webp|gif|svg|ico|avif)(\?|$)/i.exec(url)?.[1] ? '.' + /\.(png|jpe?g|webp|gif|svg|ico|avif)(\?|$)/i.exec(url)[1].toLowerCase().replace('jpeg', 'jpg') : '');
    if (!ext) throw new Error('not a picture');
    const len = +r.headers.get('content-length') || 0;
    if (len > LOGO_MAX) throw new Error('too large');
    const b = Buffer.from(await r.arrayBuffer());
    if (!b.length || b.length > LOGO_MAX) throw new Error('too large');
    // an svg is a picture only: no scripts in it (the page shows it as an image, which runs none, but it is not kept either)
    if (ext === '.svg' && /<script|on\w+\s*=/i.test(b.toString('utf8'))) throw new Error('an svg with script');
    await fs.promises.mkdir(logoDir(), { recursive: true });
    const f = path.join(logoDir(), logoName(url) + ext);
    await fs.promises.writeFile(f, b);
    return f;
  } finally { clearTimeout(t); }
}
/** At most six fetched at a time. */
function logoNext() {
  while (logoJobs < 6 && logoQueue.length) {
    const { url, res } = logoQueue.shift();
    logoJobs++;
    logoFetch(url).then(f => res(f), () => { logoTry.set(url, Date.now()); res(null); }).finally(() => { logoJobs--; logoNext(); });
  }
}
async function logo(url) {
  const kept = await logoFound(url);
  if (kept) return kept;
  if (Date.now() - (logoTry.get(url) || 0) < 3600000) return null;
  return new Promise(res => { logoQueue.push({ url, res }); logoNext(); });
}
/** The oldest logos let go of when there are many (once a start). */
let logoTrimmed = false;
async function logoTrim() {
  if (logoTrimmed) return; logoTrimmed = true;
  try {
    const d = logoDir(), names = await fs.promises.readdir(d);
    if (names.length <= LOGO_KEEP) return;
    const st = await Promise.all(names.map(async n => ({ n, t: (await fs.promises.stat(path.join(d, n))).mtimeMs })));
    st.sort((a, b) => a.t - b.t);
    for (const x of st.slice(0, st.length - LOGO_KEEP)) { try { await fs.promises.unlink(path.join(d, x.n)); } catch (_) {} }
  } catch (_) {}
}

const guide = require('./tv-guide');

function register(ipcMain) {
  ipcMain.handle('tv:load', async (_, source) => {
    try {
      const src = String(source || '').trim();
      if (!src) return { error: 'no playlist was given' };
      const text = (await read(src)).replace(/^\uFEFF/, '');
      // a page of HTML, or anything else that is not a list of addresses
      if (/^\s*<(!doctype|html)/i.test(text.slice(0, 300))) return { error: 'that address gave a web page, not a playlist' };
      let p = { id: '', name: nameOf(src), at: Date.now(), guide: '' };
      try { p = await keep(text, src); } catch (_) {}
      return { id: p.id, name: p.name, text, source: src, at: p.at, guide: p.guide || '' };
    } catch (e) { return { error: String(e && e.message || e).split('\n')[0].slice(0, 200) }; }
  });
  ipcMain.handle('tv:restore', () => restore());
  ipcMain.handle('tv:playlists', () => lists());
  ipcMain.handle('tv:select', async (_, id) => {
    const o = await lists(), p = o.list.find(x => x.id === id);
    if (!p) return null;
    o.current = p.id; await saveLists(o);
    return read1(p);
  });
  ipcMain.handle('tv:remove', async (_, id) => {
    const o = await lists(), i = o.list.findIndex(x => x.id === id);
    if (i >= 0) {
      o.list.splice(i, 1);
      try { await fs.promises.unlink(textFile(id)); } catch (_) {}
      if (o.current === id) o.current = o.list[Math.max(0, i - 1)]?.id || '';
      await saveLists(o);
      try { await fs.promises.unlink(path.join(dir(), `guide-${String(id).replace(/[^\w-]/g, '_')}.json`)); } catch (_) {}
    }
    return lists();
  });
  ipcMain.handle('tv:rename', async (_, id, name) => {
    const o = await lists(), p = o.list.find(x => x.id === id);
    if (p) { p.name = String(name || '').trim().slice(0, 80) || nameOf(p.source); await saveLists(o); }
    return lists();
  });
  ipcMain.handle('tv:setGuide', async (_, id, address) => {
    const o = await lists(), p = o.list.find(x => x.id === id);
    if (p) { p.guide = String(address || '').trim().slice(0, 2000); await saveLists(o); }
    return lists();
  });
  ipcMain.handle('tv:forget', async () => {
    const o = await lists();
    for (const p of o.list) { try { await fs.promises.unlink(textFile(p.id)); } catch (_) {} try { await fs.promises.unlink(path.join(dir(), `guide-${String(p.id).replace(/[^\w-]/g, '_')}.json`)); } catch (_) {} }
    for (const f of ['last.m3u', 'last.json', 'playlists.json']) { try { await fs.promises.unlink(path.join(dir(), f)); } catch (_) {} }
    return true;
  });
  ipcMain.handle('tv:logos', async (_, urls) => {
    logoTrim();
    const list = (Array.isArray(urls) ? urls : []).map(String).filter(u => /^https?:\/\//i.test(u) && u.length < 2000).slice(0, 120);
    const out = {};
    await Promise.all(list.map(async u => { try { out[u] = await logo(u); } catch (_) { out[u] = null; } }));
    return out;
  });
  guide.register(ipcMain);
}

module.exports = { register };
