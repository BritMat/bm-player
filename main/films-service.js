'use strict';
/**
 * The Films tab (v3.71.0): the video files in the folders you add, a picture
 * of each, the pictures of a film's chapters, and the files around one being
 * played (to find its next episode when it was opened on its own).
 *
 *   films:scan(folders)         [{ path, size, mtime, added }] and what each folder held
 *   films:poster(file, at)      a JPEG of the film at a share of its length, made once and kept
 *   films:chapterPics(file, ts) a JPEG at each time, from one mpv run (an EDL of short stretches)
 *   films:around(file)          the videos in its folder, and in the season folders beside it
 *   films:folder(dir)           every video and song in a folder, in order, for the playlist
 *
 * Pictures are made by a second mpv, one at a time, the newest asked for first (the cards in
 * view), below normal priority, and kept in userData/posters, trimmed as the other caches are.
 * What is a show and what is a film is worked out in the page (src/js/modules/film-names.js).
 */
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
const { spawn } = require('child_process');

const VIDEO = new Set(['mkv', 'mp4', 'm4v', 'avi', 'mov', 'wmv', 'webm', 'ts', 'm2ts', 'mts', 'flv', 'mpg', 'mpeg', 'vob', 'ogv', '3gp', 'divx', 'rmvb', 'asf']);
const isVideo = f => VIDEO.has(path.extname(String(f || '')).slice(1).toLowerCase());
const key = (...a) => crypto.createHash('sha1').update(a.join('|')).digest('hex');

/** The videos under folders, at most maxFiles and maxDepth deep, skipping hidden and system folders. */
async function scan (folders, { maxFiles = 30000, maxDepth = 8 } = {}) {
  const files = [], seen = new Set(), report = [];
  const walk = async (dir, depth) => {
    if (depth > maxDepth || files.length >= maxFiles) return 0;
    let entries, n = 0;
    try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch (_) { return 0; }
    for (const e of entries) {
      if (files.length >= maxFiles) break;
      if (e.name.startsWith('.') || e.name.startsWith('$') || /^(System Volume Information|node_modules)$/i.test(e.name)) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) n += await walk(full, depth + 1);
      else if (e.isFile() && isVideo(e.name)) {
        const k = full.toLowerCase();
        if (seen.has(k)) continue;
        seen.add(k);
        let size = 0, mtime = 0, added = 0;
        try { const st = await fs.promises.stat(full); size = st.size; mtime = st.mtimeMs; added = st.birthtimeMs || st.mtimeMs; } catch (_) {}
        files.push({ path: full, size, mtime, added });
        n++;
      }
    }
    return n;
  };
  for (const f of folders) {
    let ok = false;
    try { ok = fs.statSync(f).isDirectory(); } catch (_) {}
    report.push({ path: f, ok, count: ok ? await walk(f, 0) : 0 });
  }
  return { files, folders: report, capped: files.length >= maxFiles };
}

/** The videos beside a file: its folder, and the season folders next to it ("Season 1", "Season 2"). */
function around (file) {
  const dir = path.dirname(file), out = [];
  const add = d => { try { for (const n of fs.readdirSync(d)) { const p = path.join(d, n); if (isVideo(n)) { try { if (fs.statSync(p).isFile()) out.push({ path: p }); } catch (_) {} } } } catch (_) {} };
  add(dir);
  if (/^(season|series|staffel|saison|temporada|stagione)[\s._-]*\d{1,3}$|^s\d{1,3}$/i.test(path.basename(dir))) {
    try { for (const n of fs.readdirSync(path.dirname(dir))) { const d = path.join(path.dirname(dir), n); if (d !== dir && /^(season|series|staffel|saison|temporada|stagione)[\s._-]*\d{1,3}$|^s\d{1,3}$/i.test(n)) add(d); } } catch (_) {}
  }
  return out.slice(0, 3000);
}

const AUDIO = new Set(['mp3', 'flac', 'aac', 'ogg', 'oga', 'opus', 'wav', 'm4a', 'wma', 'ape', 'mka', 'dsf', 'dff', 'wv', 'aif', 'aiff', 'alac', 'm4b']);
const natural = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
/**
 * Every video and song in a folder and the folders in it, for the playlist's "Play a folder" (v3.71.0):
 * each folder's files in natural order (2 before 10), then the folders in it, at most max files.
 */
async function folderMedia (dir, { max = 5000, maxDepth = 4 } = {}) {
  const out = [];
  const walk = async (d, depth) => {
    if (depth > maxDepth || out.length >= max) return;
    let entries;
    try { entries = await fs.promises.readdir(d, { withFileTypes: true }); } catch (_) { return; }
    const files = [], dirs = [];
    for (const e of entries) {
      if (e.name.startsWith('.') || e.name.startsWith('$')) continue;
      const ext = path.extname(e.name).slice(1).toLowerCase();
      if (e.isFile() && (VIDEO.has(ext) || AUDIO.has(ext))) files.push(e.name);
      else if (e.isDirectory() && !/^(System Volume Information|node_modules)$/i.test(e.name)) dirs.push(e.name);
    }
    for (const n of files.sort(natural)) { if (out.length >= max) return; out.push(path.join(d, n)); }
    for (const n of dirs.sort(natural)) await walk(path.join(d, n), depth + 1);
  };
  await walk(dir, 0);
  return out;
}

function makeFilms ({ getMpv, dir, spawnFn = spawn, width = 480, timeoutMs = 8000 } = {}) {
  try { fs.mkdirSync(dir, { recursive: true }); } catch (_) {}
  const waiting = new Map();   // key -> job, the newest last
  let running = null;

  /** One mpv run: frames written as JPEGs into a folder of its own, read back in order. */
  function run (args, input, frames, limit) {
    const exe = getMpv && getMpv();
    if (!exe) return Promise.resolve([]);
    let tmp;
    try { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-poster-')); } catch (_) { return Promise.resolve([]); }
    return new Promise(resolve => {
      let done = false, p = null;
      const finish = () => {
        if (done) return; done = true; clearTimeout(timer);
        let out = [];
        try { out = fs.readdirSync(tmp).filter(n => /\.jpe?g$/i.test(n)).sort().map(n => fs.readFileSync(path.join(tmp, n))).filter(b => b.length); } catch (_) {}
        try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {}
        resolve(out);
      };
      const timer = setTimeout(() => { try { p?.kill(); } catch (_) {} }, limit);
      try {
        p = spawnFn(exe, ['--no-config', '--really-quiet', '--terminal=no', '--msg-level=all=no', '--ao=null', '--aid=no', '--sid=no', '--osd-level=0', '--hwdec=no',
          '--vo=image', '--vo-image-format=jpg', '--vo-image-jpeg-quality=80', `--vo-image-outdir=${tmp}`, `--frames=${frames}`, ...args, '--', input], { stdio: 'ignore', windowsHide: true });
        try { os.setPriority(p.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch (_) {}
      } catch (_) { finish(); return; }
      p.on('error', finish);
      p.on('exit', finish);
    });
  }

  function pump () {
    if (running || !waiting.size) return;
    const [k, job] = [...waiting.entries()].pop();   // the newest asked for: the cards in view now
    waiting.delete(k);
    running = job;
    job.make().then(v => job.done.forEach(r => r(v)), () => job.done.forEach(r => r(null))).then(() => { running = null; pump(); });
  }
  function queue (k, make) {
    if (running && running.key === k) return new Promise(r => running.done.push(r));
    if (waiting.has(k)) { const j = waiting.get(k); waiting.delete(k); waiting.set(k, j); return new Promise(r => j.done.push(r)); }
    return new Promise(resolve => {
      waiting.set(k, { key: k, make, done: [resolve] });
      while (waiting.size > 300) { const [old, j] = waiting.entries().next().value; waiting.delete(old); j.done.forEach(r => r(null)); }   // scrolled far past
      pump();
    });
  }
  const statOf = f => { try { const st = fs.statSync(f); return st.isFile() ? st : null; } catch (_) { return null; } };

  /** A picture of a film at a share of its length (0.05 to 0.9): the path of a JPEG, or null. */
  function poster (file, at = 0.12) {
    const st = typeof file === 'string' && isVideo(file) ? statOf(file) : null;
    if (!st) return Promise.resolve(null);
    const pct = Math.max(0.02, Math.min(0.9, +at || 0.12));
    const out = path.join(dir, key(file, st.size, st.mtimeMs, pct.toFixed(3), width) + '.jpg');
    if (fs.existsSync(out)) { const now = new Date(); try { fs.utimesSync(out, now, now); } catch (_) {} return Promise.resolve(out); }
    return queue(out, async () => {
      const [b] = await run(['--hr-seek=no', `--start=${(pct * 100).toFixed(1)}%`, `--vf=scale=${width}:-2`], file, 1, timeoutMs);
      if (!b) return null;
      try { fs.writeFileSync(out, b); return out; } catch (_) { return null; }
    });
  }

  /** A picture at each time (seconds) of a film, from one mpv run: paths, or null where one did not come. */
  async function chapterPics (file, times) {
    const st = typeof file === 'string' && isVideo(file) ? statOf(file) : null;
    const ts = (Array.isArray(times) ? times : []).map(Number).filter(t => Number.isFinite(t) && t >= 0).slice(0, 120);
    if (!st || !ts.length) return [];
    const outs = ts.map(t => path.join(dir, key(file, st.size, st.mtimeMs, 'ch', t.toFixed(2), 320) + '.jpg'));
    if (outs.every(o => fs.existsSync(o))) return outs;
    const all = outs.join(',');
    return queue('ch:' + all, async () => {
      // one short stretch at each time, one frame from each (as the Tools tab's sheet of stills)
      const f = '%' + Buffer.byteLength(file, 'utf8') + '%' + file;
      const edl = 'edl://' + ts.map(t => f + ',' + t.toFixed(3) + ',0.5').join(';');
      const pics = await run(['--video-rotate=no', '--vf=lavfi=[fps=2,scale=320:-2]'], edl, ts.length, 5000 + 1500 * ts.length);
      return outs.map((o, i) => { if (fs.existsSync(o)) return o; if (!pics[i]) return null; try { fs.writeFileSync(o, pics[i]); return o; } catch (_) { return null; } });
    }).then(v => v || outs.map(() => null));
  }

  return { poster, chapterPics, get busy () { return !!running; }, get waiting () { return waiting.size; } };
}

let films = null;
function register (ipcMain) {
  const { cacheDir } = require('./caches');
  const get = () => films || (films = makeFilms({ getMpv: () => require('./mpv').getMpv(), dir: cacheDir('posters') }));
  const safe = fn => async (_, ...a) => { try { return await fn(...a); } catch (e) { return { error: String(e?.message || e) }; } };
  const okDir = d => typeof d === 'string' && path.isAbsolute(d);
  ipcMain.handle('films:scan', safe(list => scan((Array.isArray(list) ? list : []).filter(okDir).slice(0, 50))));
  ipcMain.handle('films:poster', safe((f, at) => typeof f === 'string' && path.isAbsolute(f) ? get().poster(f, at) : null));
  ipcMain.handle('films:chapterPics', safe((f, ts) => typeof f === 'string' && path.isAbsolute(f) ? get().chapterPics(f, ts) : []));
  ipcMain.handle('films:around', safe(f => typeof f === 'string' && path.isAbsolute(f) ? around(f) : []));
  ipcMain.handle('films:folder', safe(d => okDir(d) ? folderMedia(d) : []));
}

module.exports = { register, makeFilms, scan, around, folderMedia, isVideo, VIDEO };
