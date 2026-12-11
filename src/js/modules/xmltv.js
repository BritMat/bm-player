/**
 * An XMLTV guide read as it comes, and asked (v3.69.0): what is on now and
 * next on each channel, a stretch of the day, one programme's details.
 *
 * The phone's TV tab reads its guide with this, in a Web Worker
 * (android/web/js/m-tv-worker.js). It is the desktop's guide reader
 * (main/tv-guide.js, workerMain) taken out of Node: the same matching of
 * channels, the same times, the same cuts, and scripts/guide-parity.mjs
 * reads one guide through both and checks they agree.
 *
 *   const g = guideReader()
 *   g.begin({ want, keepFrom, keepTo, src })   want: [[tvg-id, name, tvg-name], ...]
 *   g.feedText(text)                           as it comes, in pieces of any size
 *   g.finish()                                 sorted, overlaps cut
 *   g.info()  g.match(want)  g.now(gids, t)  g.range(gids, from, to)  g.detail(gid, s)
 *   g.dump(key)  g.load(data, key)             kept and read again (IndexedDB on the phone)
 *
 * Times are Unix seconds. A programme is [start, end, title, sub-title,
 * description, category, episode].
 */
export const norm = s => String(s || '').toLowerCase().replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/\b(fhd|uhd|hd|sd|4k|hevc|h265|backup)\b/g, ' ').replace(/[^\p{L}\p{N}]+/gu, '');
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export const text = s => {
  if (s == null) return '';
  s = String(s);
  const cd = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(s);
  if (cd) return cd[1].trim();
  return s.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : (ENT[e.toLowerCase()] ?? m)).trim();
};
/** "20261205183000 +0100" (seconds and the zone may be missing; no zone is UTC). */
export const time = s => {
  const m = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?\s*([+-]\d\d:?\d\d)?/.exec(String(s || '').trim());
  if (!m) return NaN;
  let t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)) / 1000;
  if (m[7]) { const z = m[7].replace(':', ''), sign = z[0] === '-' ? -1 : 1; t -= sign * (+z.slice(1, 3) * 3600 + +z.slice(3, 5) * 60); }
  return t;
};
const attrs = tag => { const o = {}; const re = /([\w:-]+)\s*=\s*"([^"]*)"|([\w:-]+)\s*=\s*'([^']*)'/g; let m; while ((m = re.exec(tag))) o[(m[1] || m[3]).toLowerCase()] = text(m[2] ?? m[4]); return o; };
const child = (node, name) => { const m = new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + name + '>', 'i').exec(node); return m ? text(m[1]) : ''; };
const all = (node, name) => { const out = []; const re = new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + name + '>', 'gi'); let m; while ((m = re.exec(node))) out.push(text(m[1])); return out; };
const cut = (s, n) => s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s;

/** The text decoder a guide's own first bytes ask for (its XML declaration), UTF-8 otherwise. */
export function decoderFor (bytes) {
  let head = ''; for (let i = 0; i < Math.min(200, bytes.length); i++) head += String.fromCharCode(bytes[i]);
  const enc = (/encoding\s*=\s*["']([\w-]+)["']/i.exec(head) || [])[1] || 'utf-8';
  try { return new TextDecoder(enc.toLowerCase()); } catch (_) { return new TextDecoder('utf-8'); }
}
export const gzipped = bytes => bytes[0] === 0x1f && bytes[1] === 0x8b;

export function guideReader () {
  let guide = null;   // { chans: Map(id -> { id, names, icon }), progs: Map(id -> [[s, e, t, sub, desc, cat, ep], ...]), from, to, at, src }
  let job = null;

  function begin ({ want = [], keepFrom = 0, keepTo = Infinity, src = [] } = {}) {
    const ids = new Set(), names = new Set();
    for (const w of want) { if (w[0]) ids.add(String(w[0]).toLowerCase()); if (w[1]) names.add(norm(w[1])); if (w[2]) names.add(norm(w[2])); }
    job = { want, ids, names, all: !want.length, keepFrom, keepTo, chans: new Map(), progs: new Map(), keptIds: new Set(), buf: '', n: 0, seen: 0, src };
  }
  function wantChannel (id, names) {
    if (job.all) return true;
    if (id && job.ids.has(id.toLowerCase())) return true;
    for (const n of names) if (job.names.has(norm(n))) return true;
    return false;
  }
  function element (node) {
    if (node.startsWith('<channel')) {
      const a = attrs(node.slice(0, node.indexOf('>') + 1)), id = a.id || '';
      if (!id) return;
      const names = all(node, 'display-name').filter(Boolean);
      const icon = (/<icon\s[^>]*src\s*=\s*"([^"]*)"/i.exec(node) || [])[1] || '';
      if (!wantChannel(id, names)) return;
      job.chans.set(id, { id, names, icon: text(icon) });
      job.keptIds.add(id);
      return;
    }
    job.seen++;
    const head = node.slice(0, node.indexOf('>') + 1), a = attrs(head), id = a.channel || '';
    if (!id) return;
    if (!job.keptIds.has(id) && !(job.all || job.ids.has(id.toLowerCase()))) return;
    const s = time(a.start), e = time(a.stop) || s + 1800;
    if (!(s > 0) || e <= job.keepFrom || s >= job.keepTo) return;
    const title = cut(child(node, 'title'), 160);
    if (!title) return;
    const ep = (/<episode-num[^>]*system\s*=\s*"onscreen"[^>]*>([\s\S]*?)<\/episode-num>/i.exec(node) || [])[1] || '';
    const row = [s, e, title, cut(child(node, 'sub-title'), 160), cut(child(node, 'desc'), 400), cut(child(node, 'category'), 60), text(ep)];
    let list = job.progs.get(id); if (!list) { list = []; job.progs.set(id, list); }
    list.push(row);
    job.n++;
  }
  function feedText (s) {
    if (!job) return;
    const b = job.buf + s; let pos = 0;
    for (;;) {
      const pi = b.indexOf('<programme', pos), ci = b.indexOf('<channel', pos);
      const at = pi < 0 ? ci : ci < 0 ? pi : Math.min(pi, ci);
      if (at < 0) { pos = Math.max(pos, b.length - 12); break; }
      const close = at === pi ? '</programme>' : '</channel>';
      const gt = b.indexOf('>', at);
      if (gt < 0) { pos = at; break; }
      if (b[gt - 1] === '/') { pos = gt + 1; continue; }   // a self-closed element, with nothing in it
      const end = b.indexOf(close, gt);
      if (end < 0) { pos = at; break; }
      try { element(b.slice(at, end + close.length)); } catch (_) {}
      pos = end + close.length;
    }
    job.buf = b.slice(pos);
    if (job.buf.length > 4 * 1024 * 1024) job.buf = job.buf.slice(-65536);   // no element is this long: junk
  }
  /** Between two sources: what was left of the last is dropped. */
  function nextSource () { if (job) job.buf = ''; }
  function finish () {
    if (!job) return null;
    for (const list of job.progs.values()) {
      list.sort((x, y) => x[0] - y[0]);
      for (let i = 0; i + 1 < list.length; i++) if (list[i][1] > list[i + 1][0]) list[i][1] = list[i + 1][0];   // overlaps cut, so a time finds one
    }
    let from = Infinity, to = 0;
    for (const list of job.progs.values()) if (list.length) { from = Math.min(from, list[0][0]); to = Math.max(to, list[list.length - 1][1]); }
    guide = { chans: job.chans, progs: job.progs, from: from === Infinity ? 0 : from, to, at: Date.now(), src: job.src };
    const want = job.want; job = null;
    return want;
  }
  const progress = () => job ? { n: job.n, seen: job.seen, chans: job.chans.size } : null;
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
      const nx = list[i + 1] || null;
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
  /** The guide as plain data, to keep: the desktop's file's own shape. */
  function dump (key) {
    if (!guide) return null;
    const out = { v: 1, key, at: guide.at, src: guide.src, from: guide.from, to: guide.to, chans: [...guide.chans.values()].map(c => [c.id, c.names, c.icon]), progs: {} };
    for (const [id, l] of guide.progs) out.progs[id] = l;
    return out;
  }
  function load (d, key) {
    if (!d || d.v !== 1 || (key && d.key !== key)) return false;
    const chans = new Map(); for (const [id, names, icon] of d.chans || []) chans.set(id, { id, names: names || [], icon: icon || '' });
    guide = { chans, progs: new Map(Object.entries(d.progs || {})), from: d.from, to: d.to, at: d.at, src: d.src || [] };
    return true;
  }
  const clear = () => { guide = null; job = null; };
  const reading = () => !!job;
  return { begin, feedText, nextSource, finish, progress, info, match, now, range, detail, dump, load, clear, reading };
}

/** The key a kept guide is for: its addresses and the channels asked for. */
export function keyFor (urls, want) {
  let h = 5381; const s = urls.join('\n') + '\n' + want.map(w => w.join('\t')).join('\n');
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return urls.length + ':' + want.length + ':' + h.toString(36);
}
