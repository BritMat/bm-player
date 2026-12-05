'use strict';
/**
 * The TV guide (v3.65.0): what is on now and next on each channel, and a
 * grid of the day, from the playlist's XMLTV guide.
 *
 * A guide can be large (a provider's file for thousands of channels and a
 * week ahead is tens of megabytes, gzipped or not), so it is read on a worker
 * thread as it comes, and only the channels the playlist has are kept (their
 * tvg-id, or their name). The main process fetches it (Electron's fetch,
 * through the system's proxy, as the playlists are) and hands the bytes on.
 * What was read is kept in the app's folder (userData/tv/guide-<playlist>.json)
 * and read from there at the next start, and fetched again when older than
 * twelve hours.
 *
 * The worker's code is one function sent as text (eval), so it runs the same
 * from an asar archive in the installed app as from the source.
 *
 *   tv:guideLoad ({ id, urls, want, force })  -> { ok, info, gids } or { error }
 *        want: [[tvg-id, name], ...] in the playlist's order; gids: the guide's
 *        channel for each ('' where none)
 *   tv:guideNow (gids, t?)       -> [[now, next], ...]   each { s, e, t, sub }
 *   tv:guideRange (gids, from, to) -> [[{ s, e, t, sub, cat }, ...], ...]
 *   tv:guideDetail (gid, s)      -> { s, e, t, sub, desc, cat, ep } or null
 *   tv:guideInfo ()              -> info or null
 *   tv:guideDrop (id)            -> true   (the kept guide of a playlist removed)
 *   'tv:guide' events            -> { state: 'loading'|'done'|'error', ... }
 */
const { app, net: electronNet } = require('electron');
const { Worker } = require('worker_threads');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const MAX = 300 * 1024 * 1024;        // bytes of guide fetched at most
const TIMEOUT = 60000;                // ms for a guide's server to answer
const FRESH = 12 * 3600000;           // a kept guide is fetched again when older than this
const dir = () => path.join(app.getPath('userData'), 'tv');
const isWeb = s => /^https?:\/\//i.test(s);

/* ────────────────────────────────────────────────────────────────────────
 * The worker. Everything it needs is inside this one function.
 */
function workerMain () {
  const { parentPort } = require('worker_threads');
  const zlib = require('zlib');
  const fs = require('fs');

  let guide = null;   // { chans: Map(id -> { id, names, icon }), progs: Map(id -> [[s, e, t, sub, desc, cat, ep], ...]), from, to, at, src }
  let job = null;

  const norm = s => String(s || '').toLowerCase().replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/\b(fhd|uhd|hd|sd|4k|hevc|h265|backup)\b/g, ' ').replace(/[^\p{L}\p{N}]+/gu, '');
  const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  const text = s => {
    if (s == null) return '';
    s = String(s);
    const cd = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(s);
    if (cd) return cd[1].trim();
    return s.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : (ENT[e.toLowerCase()] ?? m)).trim();
  };
  // "20261205183000 +0100" (seconds and the zone may be missing; no zone is UTC)
  const time = s => {
    const m = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?\s*([+-]\d\d:?\d\d)?/.exec(String(s || '').trim());
    if (!m) return NaN;
    let t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)) / 1000;
    if (m[7]) { const z = m[7].replace(':', ''), sign = z[0] === '-' ? -1 : 1; t -= sign * (+z.slice(1, 3) * 3600 + +z.slice(3, 5) * 60); }
    return t;
  };
  const attrs = tag => { const o = {}; const re = /([\w:-]+)\s*=\s*"([^"]*)"|([\w:-]+)\s*=\s*'([^']*)'/g; let m; while ((m = re.exec(tag))) o[(m[1] || m[3]).toLowerCase()] = text(m[2] ?? m[4]); return o; };
  const child = (el, name) => { const m = new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + name + '>', 'i').exec(el); return m ? text(m[1]) : ''; };
  const all = (el, name) => { const out = []; const re = new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + name + '>', 'gi'); let m; while ((m = re.exec(el))) out.push(text(m[1])); return out; };
  const cut = (s, n) => s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s;

  function begin (m) {
    const want = Array.isArray(m.want) ? m.want : [];
    const ids = new Set(), names = new Set();
    for (const w of want) { if (w[0]) ids.add(String(w[0]).toLowerCase()); if (w[1]) names.add(norm(w[1])); if (w[2]) names.add(norm(w[2])); }
    job = { id: m.job, want, ids, names, all: !want.length, keepFrom: m.keepFrom, keepTo: m.keepTo,
      chans: new Map(), progs: new Map(), keptIds: new Set(), buf: '', decoder: null, gz: null, first: true, n: 0, seen: 0, lastSay: 0, src: m.src || [] };
  }
  function wantChannel (id, names) {
    if (job.all) return true;
    if (id && job.ids.has(id.toLowerCase())) return true;
    for (const n of names) if (job.names.has(norm(n))) return true;
    return false;
  }
  function element (el) {
    if (el.startsWith('<channel')) {
      const a = attrs(el.slice(0, el.indexOf('>') + 1)), id = a.id || '';
      if (!id) return;
      const names = all(el, 'display-name').filter(Boolean);
      const icon = (/<icon\s[^>]*src\s*=\s*"([^"]*)"/i.exec(el) || [])[1] || '';
      if (!wantChannel(id, names)) return;
      job.chans.set(id, { id, names, icon: text(icon) });
      job.keptIds.add(id);
      return;
    }
    // a programme
    job.seen++;
    const head = el.slice(0, el.indexOf('>') + 1), a = attrs(head), id = a.channel || '';
    if (!id) return;
    if (!job.keptIds.has(id) && !(job.all || job.ids.has(id.toLowerCase()))) return;
    const s = time(a.start), e = time(a.stop) || s + 1800;
    if (!(s > 0) || e <= job.keepFrom || s >= job.keepTo) return;
    const title = cut(child(el, 'title'), 160);
    if (!title) return;
    const ep = (/<episode-num[^>]*system\s*=\s*"onscreen"[^>]*>([\s\S]*?)<\/episode-num>/i.exec(el) || [])[1] || '';
    const row = [s, e, title, cut(child(el, 'sub-title'), 160), cut(child(el, 'desc'), 400), cut(child(el, 'category'), 60), text(ep)];
    let list = job.progs.get(id); if (!list) { list = []; job.progs.set(id, list); }
    list.push(row);
    job.n++;
  }
  function feedText (s) {
    let b = job.buf + s, pos = 0;
    for (;;) {
      const pi = b.indexOf('<programme', pos), ci = b.indexOf('<channel', pos);
      const at = pi < 0 ? ci : ci < 0 ? pi : Math.min(pi, ci);
      if (at < 0) { pos = Math.max(pos, b.length - 12); break; }
      const prog = at === pi;
      const close = prog ? '</programme>' : '</channel>';
      // a self-closed element, with nothing in it
      const gt = b.indexOf('>', at);
      if (gt < 0) { pos = at; break; }
      if (b[gt - 1] === '/') { pos = gt + 1; continue; }
      const end = b.indexOf(close, gt);
      if (end < 0) { pos = at; break; }
      try { element(b.slice(at, end + close.length)); } catch (_) {}
      pos = end + close.length;
    }
    job.buf = b.slice(pos);
    if (job.buf.length > 4 * 1024 * 1024) job.buf = job.buf.slice(-65536);   // no element is this long: junk
    const t = Date.now();
    if (t - job.lastSay > 700) { job.lastSay = t; parentPort.postMessage({ type: 'progress', job: job.id, n: job.n, seen: job.seen, chans: job.chans.size }); }
  }
  function decoderFor (bytes) {
    const head = Buffer.from(bytes.subarray(0, 200)).toString('latin1');
    const enc = (/encoding\s*=\s*["']([\w-]+)["']/i.exec(head) || [])[1] || 'utf-8';
    try { return new TextDecoder(enc.toLowerCase()); } catch (_) { return new TextDecoder('utf-8'); }
  }
  function feedBytes (bytes) {
    if (job.first) {
      job.first = false;
      if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
        job.gz = zlib.createGunzip();
        job.gz.on('data', d => { if (!job) return; if (!job.decoder) job.decoder = decoderFor(d); feedText(job.decoder.decode(d, { stream: true })); });
        job.gz.on('error', e => { job && (job.gzError = String(e.message || e)); });
      }
    }
    if (job.gz) { job.gz.write(bytes); return; }
    if (!job.decoder) job.decoder = decoderFor(bytes);
    feedText(job.decoder.decode(bytes, { stream: true }));
  }
  // between two sources: a new file, maybe gzipped when the first was not
  function nextSource () {
    return new Promise(res => {
      const done = () => { if (job.decoder) feedText(job.decoder.decode()); job.decoder = null; job.gz = null; job.first = true; job.buf = ''; res(); };
      if (job.gz) { job.gz.end(); job.gz.once('end', done); job.gz.once('error', done); } else done();
    });
  }
  async function finish () {
    await nextSource();
    if (job.gzError && !job.n) throw new Error('the guide could not be unpacked: ' + job.gzError);
    for (const list of job.progs.values()) {
      list.sort((x, y) => x[0] - y[0]);
      // overlaps are cut, so a lookup by time finds one programme
      for (let i = 0; i + 1 < list.length; i++) if (list[i][1] > list[i + 1][0]) list[i][1] = list[i + 1][0];
    }
    let from = Infinity, to = 0;
    for (const list of job.progs.values()) if (list.length) { from = Math.min(from, list[0][0]); to = Math.max(to, list[list.length - 1][1]); }
    guide = { chans: job.chans, progs: job.progs, from: from === Infinity ? 0 : from, to, at: Date.now(), src: job.src };
  }
  function info () {
    if (!guide) return null;
    let n = 0; for (const l of guide.progs.values()) n += l.length;
    return { channels: guide.chans.size || guide.progs.size, programmes: n, from: guide.from, to: guide.to, at: guide.at, src: guide.src };
  }
  function match (want) {
    if (!guide) return [];
    const byId = new Map(), byName = new Map();
    for (const c of guide.chans.values()) { byId.set(c.id.toLowerCase(), c.id); for (const n of c.names) { const k = norm(n); if (k && !byName.has(k)) byName.set(k, c.id); } }
    for (const id of guide.progs.keys()) if (!byId.has(id.toLowerCase())) byId.set(id.toLowerCase(), id);
    return want.map(w => {
      const id = w[0] && byId.get(String(w[0]).toLowerCase());
      if (id && guide.progs.has(id)) return id;
      for (const n of [w[2], w[1]]) { const g = n && byName.get(norm(n)); if (g && guide.progs.has(g)) return g; }
      return '';
    });
  }
  const at = (list, t) => { let lo = 0, hi = list.length - 1, r = -1; while (lo <= hi) { const mid = (lo + hi) >> 1; if (list[mid][0] <= t) { r = mid; lo = mid + 1; } else hi = mid - 1; } return r; };
  const small = p => p ? { s: p[0], e: p[1], t: p[2], sub: p[3] || undefined, cat: p[5] || undefined } : null;
  function now (gids, t) {
    return gids.map(g => {
      const list = guide?.progs.get(g); if (!list) return null;
      const i = at(list, t), cur = i >= 0 && list[i][1] > t ? list[i] : null;
      const nx = list[cur ? i + 1 : i + 1] || null;
      return [small(cur), small(nx && nx[0] >= t - 1 ? nx : null)];
    });
  }
  function range (gids, from, to) {
    return gids.map(g => {
      const list = guide?.progs.get(g); if (!list) return [];
      let i = Math.max(0, at(list, from)); const out = [];
      for (; i < list.length && list[i][0] < to; i++) if (list[i][1] > from) out.push(small(list[i]));
      return out;
    });
  }
  function detail (g, s) {
    const list = guide?.progs.get(g); if (!list) return null;
    const i = at(list, s); const p = i >= 0 ? list[i] : null;
    if (!p || p[0] !== s) return null;
    const c = guide.chans.get(g);
    return { s: p[0], e: p[1], t: p[2], sub: p[3], desc: p[4], cat: p[5], ep: p[6], channel: c?.names?.[0] || g, icon: c?.icon || '' };
  }
  function save (file, key) {
    if (!guide || !file) return;
    const out = { v: 1, key, at: guide.at, src: guide.src, from: guide.from, to: guide.to, chans: [...guide.chans.values()].map(c => [c.id, c.names, c.icon]), progs: {} };
    for (const [id, l] of guide.progs) out.progs[id] = l;
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(out));
    fs.renameSync(tmp, file);
  }
  function restore (file, key) {
    const d = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!d || d.v !== 1 || (key && d.key !== key)) return false;
    const chans = new Map(); for (const [id, names, icon] of d.chans || []) chans.set(id, { id, names: names || [], icon: icon || '' });
    const progs = new Map(Object.entries(d.progs || {}));
    guide = { chans, progs, from: d.from, to: d.to, at: d.at, src: d.src || [] };
    return true;
  }

  parentPort.on('message', async m => {
    const reply = (o) => parentPort.postMessage({ ...o, rid: m.rid });
    try {
      switch (m.type) {
        case 'begin': begin(m); reply({ ok: true }); break;
        case 'chunk': if (job && job.id === m.job) feedBytes(m.buf instanceof Uint8Array ? m.buf : new Uint8Array(m.buf)); break;
        case 'next': if (job && job.id === m.job) await nextSource(); reply({ ok: true }); break;
        case 'file': {
          if (!job || job.id !== m.job) { reply({ error: 'no guide is being read' }); break; }
          await new Promise((res, rej) => { const rs = fs.createReadStream(m.path); rs.on('data', d => feedBytes(d)); rs.on('end', res); rs.on('error', rej); });
          await nextSource();
          reply({ ok: true });
          break;
        }
        case 'end': {
          if (!job || job.id !== m.job) { reply({ error: 'no guide is being read' }); break; }
          await finish();
          const want = job.want; job = null;
          if (!info().programmes) { reply({ error: 'there is nothing in the guide for these channels' }); break; }
          try { save(m.file, m.key); } catch (_) {}
          reply({ ok: true, info: info(), gids: match(want) });
          break;
        }
        case 'drop': job = null; reply({ ok: true }); break;
        case 'restore': {
          const ok = restore(m.file, m.key);
          reply(ok ? { ok: true, info: info(), gids: match(m.want || []) } : { error: 'stale' });
          break;
        }
        case 'clear': guide = null; reply({ ok: true }); break;
        case 'now': reply({ ok: true, r: now(m.gids || [], m.t) }); break;
        case 'range': reply({ ok: true, r: range(m.gids || [], m.from, m.to) }); break;
        case 'detail': reply({ ok: true, r: detail(m.gid, m.s) }); break;
        case 'info': reply({ ok: true, r: info() }); break;
        default: reply({ error: 'unknown ' + m.type });
      }
    } catch (e) { reply({ error: String(e && e.message || e).split('\n')[0].slice(0, 200) }); }
  });
}

/* ──────────────────────────────────────────────────────────────────────── */

let worker = null, rid = 0, jobN = 0, current = { id: '', key: '' }, loading = null;
const waits = new Map();
let sendEvent = () => {};

function ensure () {
  if (worker) return worker;
  worker = new Worker(`(${workerMain.toString()})()`, { eval: true });
  worker.unref?.();
  worker.on('message', m => {
    if (m.type === 'progress') { sendEvent({ state: 'loading', n: m.n, seen: m.seen, chans: m.chans }); return; }
    const w = waits.get(m.rid); if (w) { waits.delete(m.rid); w(m); }
  });
  worker.on('error', e => { console.warn('[BM Player] the TV guide worker failed:', e); for (const w of waits.values()) w({ error: 'the guide reader stopped' }); waits.clear(); worker = null; });
  worker.on('exit', () => { worker = null; });
  return worker;
}
function ask (msg, transfer) {
  const w = ensure(), id = ++rid;
  return new Promise(res => { waits.set(id, res); w.postMessage({ ...msg, rid: id }, transfer || []); });
}

const fileFor = id => path.join(dir(), `guide-${String(id || 'p').replace(/[^\w-]/g, '_')}.json`);
const keyFor = (urls, want) => crypto.createHash('sha1').update(JSON.stringify([urls, want.map(w => [String(w[0] || '').toLowerCase(), String(w[1] || ''), String(w[2] || '')])])).digest('hex');

/** The guide's bytes from the web, handed to the worker as they come. */
async function fetchInto (url, job) {
  const stop = new AbortController(), t = setTimeout(() => stop.abort(), TIMEOUT);
  let got = 0;
  try {
    const r = await electronNet.fetch(url, { signal: stop.signal, headers: { Accept: '*/*' } });
    clearTimeout(t);
    if (!r.ok) throw new Error('the server answered ' + r.status);
    const len = +r.headers.get('content-length') || 0;
    if (len > MAX) throw new Error('the guide is larger than 300 MB');
    if (!r.body?.getReader) { const b = new Uint8Array(await r.arrayBuffer()); worker.postMessage({ type: 'chunk', job, buf: b }); return; }
    const rd = r.body.getReader();
    for (;;) {
      const { done, value } = await rd.read();
      if (done) break;
      got += value.length;
      if (got > MAX) { stop.abort(); throw new Error('the guide is larger than 300 MB'); }
      const copy = new Uint8Array(value);   // its own buffer, given to the worker
      worker.postMessage({ type: 'chunk', job, buf: copy }, [copy.buffer]);
    }
  } catch (e) {
    if (stop.signal.aborted && !/larger than/.test(String(e.message))) throw new Error('no answer within ' + TIMEOUT / 1000 + ' seconds');
    throw e;
  } finally { clearTimeout(t); }
}

/**
 * The guide for a playlist: the kept one when it is fresh and for the same
 * guide and channels, else fetched and read again. One at a time; a new one
 * asked for replaces one being read.
 */
async function load ({ id, urls, want, force }) {
  urls = (Array.isArray(urls) ? urls : String(urls || '').split(',')).map(s => String(s).trim()).filter(Boolean).slice(0, 4);
  want = Array.isArray(want) ? want.slice(0, 200000).map(w => [String(w?.[0] || ''), String(w?.[1] || ''), String(w?.[2] || '')]) : [];
  if (!urls.length) return { error: 'no guide address' };
  for (const u of urls) if (!isWeb(u) && !(path.isAbsolute(u) && /\.(xml|xmltv|gz)$/i.test(u))) return { error: 'not a guide address: ' + u.slice(0, 80) };
  const file = fileFor(id), key = keyFor(urls, want);
  await fs.promises.mkdir(dir(), { recursive: true });
  ensure();
  if (!force) {
    try {
      const st = await fs.promises.stat(file);
      if (Date.now() - st.mtimeMs < FRESH) {
        const r = await ask({ type: 'restore', file, key, want });
        if (r.ok) { current = { id, key }; sendEvent({ state: 'done', info: r.info, kept: true }); return { ok: true, info: r.info, gids: r.gids, kept: true }; }
      }
    } catch (_) {}
  }
  const job = ++jobN;
  loading = job;
  const now = Date.now() / 1000;
  sendEvent({ state: 'loading', n: 0 });
  await ask({ type: 'begin', job, want, keepFrom: now - 3 * 86400, keepTo: now + 4 * 86400, src: urls });
  try {
    for (const u of urls) {
      if (loading !== job) return { error: 'replaced by another guide' };
      if (isWeb(u)) { await fetchInto(u, job); const r = await ask({ type: 'next', job }); if (r.error) throw new Error(r.error); }
      else { const r = await ask({ type: 'file', job, path: u }); if (r.error) throw new Error(r.error); }
    }
    if (loading !== job) return { error: 'replaced by another guide' };
    const r = await ask({ type: 'end', job, file, key });
    if (r.error) throw new Error(r.error);
    current = { id, key };
    sendEvent({ state: 'done', info: r.info });
    return { ok: true, info: r.info, gids: r.gids };
  } catch (e) {
    const msg = String(e && e.message || e).split('\n')[0].slice(0, 200);
    if (loading === job) { await ask({ type: 'drop' }); sendEvent({ state: 'error', error: msg }); }
    // the kept one, when there is one, rather than nothing
    try { const r = await ask({ type: 'restore', file, key: '', want }); if (r.ok) { sendEvent({ state: 'done', info: r.info, kept: true, error: msg }); return { ok: true, info: r.info, gids: r.gids, kept: true, error: msg }; } } catch (_) {}
    return { error: msg };
  } finally { if (loading === job) loading = null; }
}

function register (ipcMain) {
  const send = require('./send');
  sendEvent = (o) => { try { send('tv:guide', o); } catch (_) {} };
  ipcMain.handle('tv:guideLoad', async (_, o) => { try { return await load(o || {}); } catch (e) { return { error: String(e?.message || e).slice(0, 200) }; } });
  const q = async (msg) => { if (!worker) return null; const r = await ask(msg); return r.ok ? r.r : null; };
  ipcMain.handle('tv:guideNow', (_, gids, t) => q({ type: 'now', gids: Array.isArray(gids) ? gids.slice(0, 2000).map(String) : [], t: +t || Date.now() / 1000 }));
  ipcMain.handle('tv:guideRange', (_, gids, from, to) => q({ type: 'range', gids: Array.isArray(gids) ? gids.slice(0, 400).map(String) : [], from: +from || 0, to: Math.min(+to || 0, (+from || 0) + 3 * 86400) }));
  ipcMain.handle('tv:guideDetail', (_, gid, s) => q({ type: 'detail', gid: String(gid || ''), s: +s || 0 }));
  ipcMain.handle('tv:guideInfo', () => q({ type: 'info' }));
  ipcMain.handle('tv:guideDrop', async (_, id) => {
    try { await fs.promises.unlink(fileFor(id)); } catch (_) {}
    if (current.id === id && worker) { await ask({ type: 'clear' }); current = { id: '', key: '' }; }
    return true;
  });
}

module.exports = { register, load, workerMain, _test: { fileFor, keyFor } };
