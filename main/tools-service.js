'use strict';
/**
 * The Tools tab's work on this computer (v3.67.0).
 *
 * The media tools are done by the app's own mpv, with its encoder (mpv
 * --o): converting and compressing videos, taking the sound out of a video,
 * converting and trimming songs, making a GIF, and saving frames. The page
 * describes a job ({ kind: 'video', file, format, quality, ... }) and the
 * mpv command is made here from it, every value checked, so the page never
 * hands mpv an option of its own. Nothing is sent anywhere.
 *
 * Where a result goes: next to the file it was made from, under a new name
 * (" (converted)", " 2" when that is taken), or where the person chose in a
 * save dialog (pickOut gives a token for that place). The page cannot name
 * a place to write to by itself. Files the page makes (an image, a PDF, a
 * zip) are saved the same way: a dialog, then the bytes (save, saveAll).
 *
 * Subtitles to a file: whisper.cpp writes a whole film's words, by the same
 * service as subtitles from the audio (transcribe.js), in a job of its own.
 *
 * Progress: a small script given to mpv says where it is every half second
 * (mpv writes no status line when no one watches its terminal).
 *
 *   tools:caps                 mpv's encoders: { ovc: [...], oac: [...] }
 *   tools:probe file           { duration, video, audio, w, h, fps, vcodec, acodec }
 *   tools:pickOut name, kind   a save dialog: { token, path } or null
 *   tools:pickDir              a folder: { token, path } or null
 *   tools:run job              { id } (one job at a time; the rest wait)
 *   tools:cancel id
 *   tools:save o, tools:saveAll o, tools:reveal path, tools:screenSources, tools:screenPick id
 *   events: tools:progress { id, pct, t, d }   tools:done { id, ok, out, size, error, cancelled }
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');

const PROGRESS_LUA = `local last = -1
mp.observe_property('time-pos', 'number', function(_, t)
  if t and (t - last >= 0.5 or t < last) then last = t; mp.msg.info('BMPOS ' .. string.format('%.2f', t) .. ' ' .. string.format('%.2f', mp.get_property_number('duration', 0))) end
end)
`;
const INFO_LUA = `mp.register_event('file-loaded', function()
  local g = function(k) return mp.get_property_native(k) end
  local hasv, hasa = false, false
  for _, t in ipairs(g('track-list') or {}) do if t.type == 'video' and not t.albumart and not t.image then hasv = true end if t.type == 'audio' then hasa = true end end
  mp.msg.info('BMINFO ' .. require('mp.utils').format_json({ duration = g('duration') or 0, video = hasv, audio = hasa, w = g('width') or 0, h = g('height') or 0, fps = g('container-fps') or 0, vcodec = g('video-codec') or '', acodec = g('audio-codec-name') or '' }))
  mp.command('quit')
end)
`;

// The choices a page may make, and what each is to mpv.
const VIDEO = {
  h264: { enc: ['libx264'], opts: q => `crf=${q},preset=medium`, crf: { smaller: 28, balanced: 23, better: 19 }, in: ['mp4', 'mkv', 'mov'] },
  h265: { enc: ['libx265'], opts: q => `crf=${q},preset=medium`, crf: { smaller: 30, balanced: 26, better: 22 }, in: ['mp4', 'mkv', 'mov'] },
  vp9: { enc: ['libvpx-vp9'], opts: q => `crf=${q},b=0,row-mt=1,deadline=good,cpu-used=4`, crf: { smaller: 38, balanced: 32, better: 26 }, in: ['webm', 'mkv'] },
  av1: { enc: ['libsvtav1', 'libaom-av1'], opts: (q, e) => e === 'libsvtav1' ? `crf=${q},preset=8` : `crf=${q},cpu-used=6,row-mt=1`, crf: { smaller: 40, balanced: 34, better: 28 }, in: ['mp4', 'mkv', 'webm'] },
};
const VAUDIO = { aac: 'aac', opus: 'libopus', mp3: 'libmp3lame', none: null };
const AUDIO = {
  mp3: { enc: 'libmp3lame', ext: 'mp3', rate: true },
  m4a: { enc: 'aac', ext: 'm4a', rate: true },
  opus: { enc: 'libopus', ext: 'opus', rate: true },
  ogg: { enc: 'libvorbis', ext: 'ogg', rate: true },
  flac: { enc: 'flac', ext: 'flac', rate: false },
  wav: { enc: 'pcm_s16le', ext: 'wav', rate: false },
};
const HEIGHTS = [0, 2160, 1440, 1080, 720, 480, 360, 240];
const FPS = [0, 60, 50, 30, 25, 24, 15];
const num = (v, lo, hi, d) => { v = +v; return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d; };
const pick = (v, list, d) => list.includes(v) ? v : d;

/** A name not taken in a folder: "song (converted).mp3", then "song (converted) 2.mp3". */
function freeName (dir, base, ext) {
  for (let i = 1; i < 10000; i++) {
    const p = path.join(dir, base + (i > 1 ? ' ' + i : '') + (ext ? '.' + ext : ''));
    if (!fs.existsSync(p)) return p;
  }
  return path.join(dir, base + ' ' + Date.now() + (ext ? '.' + ext : ''));
}
const clean = s => String(s || '').replace(/[\\/:*?\x22<>|\u0000-\u001f]/g, '_').replace(/^\.+/, '').slice(0, 180) || 'file';

/** mpv's arguments for a job, every value checked. Exported for the checks. caps: mpv's encoders. */
function argsFor (job, caps, out) {
  const a = ['--no-config', '--msg-level=all=error,bmprog=info', '--no-sub', '--sub-auto=no', '--audio-display=no'];
  const t0 = num(job.start, 0, 864000, 0), t1 = num(job.end, 0, 864000, 0);
  if (t0 > 0) a.push('--start=' + t0);
  if (t1 > t0) a.push('--end=' + t1);
  const has = (list, e) => (list || []).includes(e);
  if (job.kind === 'video') {
    const v = VIDEO[job.codec] || VIDEO.h264;
    const enc = v.enc.find(e => has(caps.ovc, e));
    if (!enc) throw new Error('this mpv cannot write ' + (job.codec || 'h264').toUpperCase());
    const q = v.crf[job.quality] || v.crf.balanced;
    a.push('--ovc=' + enc, '--ovcopts=' + v.opts(q, enc));
    const vf = [];
    const h = pick(+job.height || 0, HEIGHTS, 0);
    if (h) vf.push(`lavfi=[scale=w=-2:h=min(ih\\,${h})]`);
    const fps = pick(+job.fps || 0, FPS, 0);
    if (fps) vf.push('fps=' + fps);
    vf.push('format=yuv420p');
    a.push('--vf=' + vf.join(','));
    const au = job.audio in VAUDIO ? job.audio : (out.endsWith('.webm') ? 'opus' : 'aac');
    if (au === 'none' || !VAUDIO[au]) a.push('--no-audio');
    else {
      const ae = VAUDIO[au]; if (!has(caps.oac, ae)) throw new Error('this mpv cannot write ' + au + ' sound');
      a.push('--oac=' + ae, '--oacopts=b=' + num(job.abitrate, 64, 320, 160) + 'k');
    }
  } else if (job.kind === 'audio') {
    const f = AUDIO[job.format] || AUDIO.mp3;
    if (!has(caps.oac, f.enc)) throw new Error('this mpv cannot write ' + f.ext.toUpperCase());
    a.push('--no-video', '--oac=' + f.enc);
    if (f.rate) a.push('--oacopts=b=' + num(job.bitrate, 48, 320, 192) + 'k');
    const af = [];
    if (job.normalize) af.push('lavfi=[loudnorm=I=-16:TP=-1.5:LRA=11]');
    const fin = num(job.fadeIn, 0, 30, 0), fout = num(job.fadeOut, 0, 30, 0);
    if (fin) af.push(`lavfi=[afade=t=in:st=${t0}:d=${fin}]`);
    const endAt = t1 > t0 ? t1 : num(job.duration, 0, 864000, 0);
    if (fout && endAt > fout) af.push(`lavfi=[afade=t=out:st=${(endAt - fout).toFixed(2)}:d=${fout}]`);
    if (af.length) a.push('--af=' + af.join(','));
    if (job.mono) a.push('--audio-channels=mono');
    const rate = pick(+job.rate || 0, [0, 22050, 32000, 44100, 48000, 96000], 0);
    if (rate) a.push('--audio-samplerate=' + rate);
    else if (job.normalize) a.push('--audio-samplerate=48000');   // loudnorm gives 192 kHz
  } else if (job.kind === 'gif') {
    if (!has(caps.ovc, 'gif')) throw new Error('this mpv cannot write GIFs');
    const fps = pick(+job.fps || 15, [8, 10, 12, 15, 20, 25], 15), w = num(job.width, 120, 1280, 480);
    a.push('--no-audio', '--ovc=gif', `--vf=lavfi=[fps=${fps},scale=${Math.round(w)}:-2:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4]`);
  } else if (job.kind === 'frames') {
    const every = num(job.every, 0.04, 3600, 10), fmt = job.format === 'png' ? 'png' : 'jpg';
    a.push('--no-audio', '--vo=image', '--vo-image-format=' + fmt, '--vo-image-outdir=' + out);
    if (fmt === 'jpg') a.push('--vo-image-jpeg-quality=92');
    const vf = [`fps=${(1 / every).toFixed(6)}`];
    const w = num(job.width, 0, 7680, 0); if (w) vf.push(`lavfi=[scale=w=${Math.round(w)}:h=-2]`);
    a.push('--vf=' + vf.join(','));
    return a;
  } else throw new Error('there is no tool called ' + job.kind);
  a.push('--o=' + out);
  return a;
}

/** What a job writes, next to its file: its name and extension. */
function outFor (job, src) {
  const base = path.basename(src, path.extname(src));
  if (job.kind === 'video') { const v = VIDEO[job.codec] || VIDEO.h264; return { base: base + ' (' + (job.label || 'converted') + ')', ext: pick(job.format, v.in, v.in[0]) }; }
  if (job.kind === 'audio') return { base: base + (job.label ? ' (' + job.label + ')' : ''), ext: (AUDIO[job.format] || AUDIO.mp3).ext };
  if (job.kind === 'gif') return { base, ext: 'gif' };
  if (job.kind === 'frames') return { base: base + ' frames', ext: '' };
  if (job.kind === 'subs') return { base: base + (job.lang && job.lang !== 'auto' ? '.' + job.lang : ''), ext: 'srt' };
  return { base, ext: 'out' };
}

function makeTools ({ getMpv, userData, send, dialog = null, shell = null, getWin = () => null, transcribe = null, log = () => {} }) {
  const say = (ev, d) => { try { send(ev, d); } catch (_) {} };
  const dir = path.join(userData, 'tools');
  const script = (name, text) => { const p = path.join(dir, name); try { if (!fs.existsSync(p) || fs.readFileSync(p, 'utf8') !== text) { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(p, text); } } catch (_) {} return p; };
  let caps = null;
  const tokens = new Map();     // token -> a place the person chose
  const made = new Set();       // what the tools wrote: may be shown in its folder
  const queue = [];
  let current = null, seq = 0;

  function capsNow () {
    if (caps) return caps;
    const exe = getMpv();
    const list = flag => { try { const r = spawnSync(exe, ['--no-config', flag + '=help'], { encoding: 'utf8', timeout: 15000, windowsHide: true }); return [...String(r.stdout || '').matchAll(/--o[va]c=(\S+)/g)].map(m => m[1]); } catch (_) { return []; } };
    caps = { ovc: list('--ovc'), oac: list('--oac'), exe: !!exe };
    return caps;
  }

  function probe (file) {
    return new Promise(res => {
      let out = '';
      let p;
      try { p = spawn(getMpv(), ['--no-config', '--vo=null', '--ao=null', '--pause', '--msg-level=all=error,bminfo=info', '--script=' + script('bminfo.lua', INFO_LUA), '--', file], { windowsHide: true }); }
      catch (e) { res({ error: e.message }); return; }
      const t = setTimeout(() => { try { p.kill(); } catch (_) {} }, 20000);
      p.stdout.on('data', d => { out += d; });
      p.on('error', e => { clearTimeout(t); res({ error: e.message }); });
      p.on('exit', () => { clearTimeout(t); const m = /BMINFO (\{.*\})/.exec(out); try { res(m ? JSON.parse(m[1]) : { error: 'mpv could not read it' }); } catch (_) { res({ error: 'mpv could not read it' }); } });
    });
  }

  const okFile = f => { try { return typeof f === 'string' && path.isAbsolute(f) && fs.statSync(f).isFile(); } catch (_) { return false; } };

  async function run (job) {
    if (!job || typeof job !== 'object') throw new Error('no job');
    if (!okFile(job.file)) throw new Error('the file is not there');
    const id = ++seq;
    queue.push({ id, job });
    pump();
    return { id, waiting: !!current };
  }

  function place (job) {
    const { base, ext } = outFor(job, job.file);
    if (job.token && tokens.has(job.token)) { const p = tokens.get(job.token); tokens.delete(job.token); return job.kind === 'frames' ? freeName(p, clean(base), '') : p; }
    return freeName(path.dirname(job.file), clean(base), ext);
  }

  function pump () {
    if (current || !queue.length) return;
    const { id, job } = queue.shift();
    let out;
    try { out = place(job); } catch (e) { say('tools:done', { id, ok: false, error: e.message }); return pump(); }
    if (job.kind === 'subs') return runSubs(id, job, out);
    let args;
    try { args = argsFor(job, capsNow(), out); } catch (e) { say('tools:done', { id, ok: false, error: e.message }); return pump(); }
    if (job.kind === 'frames') fs.mkdirSync(out, { recursive: true });
    const tmp = job.kind === 'frames' ? out : out + '.part' + path.extname(out);
    if (job.kind !== 'frames') args[args.length - 1] = '--o=' + tmp;
    args.push('--script=' + script('bmprog.lua', PROGRESS_LUA), '--', job.file);
    let p;
    try { p = spawn(getMpv(), args, { windowsHide: true }); } catch (e) { say('tools:done', { id, ok: false, error: e.message }); return pump(); }
    try { os.setPriority(p.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch (_) {}
    const t0 = num(job.start, 0, 864000, 0), t1 = num(job.end, 0, 864000, 0);
    current = { id, p, out, tmp, cancelled: false, kind: job.kind };
    let err = '', last = 0;
    p.stdout.on('data', d => {
      for (const m of String(d).matchAll(/BMPOS (\S+) (\S+)/g)) {
        const t = +m[1], dur = +m[2], end = t1 > t0 ? t1 : dur;
        const pct = end > t0 ? Math.max(0, Math.min(99, (t - t0) / (end - t0) * 100)) : 0;
        const now = Date.now(); if (now - last > 250) { last = now; say('tools:progress', { id, pct: Math.round(pct * 10) / 10, t, d: end }); }
      }
    });
    p.stderr.on('data', d => { err = (err + d).slice(-2000); });
    const finish = code => {
      const c = current; current = null;
      if (c.cancelled) {
        try { fs.rmSync(c.tmp, { recursive: true, force: true }); } catch (_) {}
        say('tools:done', { id, ok: false, cancelled: true });
      } else if (code === 0) {
        try { if (c.kind !== 'frames') fs.renameSync(c.tmp, c.out); } catch (e) { say('tools:done', { id, ok: false, error: e.message }); return pump(); }
        let size = 0, count = 0;
        try { if (c.kind === 'frames') { const fsz = fs.readdirSync(c.out); count = fsz.length; for (const f of fsz) size += fs.statSync(path.join(c.out, f)).size; } else size = fs.statSync(c.out).size; } catch (_) {}
        made.add(c.out);
        say('tools:done', { id, ok: true, out: c.out, size, count });
      } else {
        try { fs.rmSync(c.tmp, { recursive: true, force: true }); } catch (_) {}
        const why = err.split(/\r?\n/).map(s => s.trim()).filter(Boolean).pop() || ('mpv stopped (' + code + ')');
        say('tools:done', { id, ok: false, error: why });
      }
      pump();
    };
    p.on('error', e => { err += e.message; });
    p.on('exit', finish);
  }

  function runSubs (id, job, out) {
    if (!transcribe) { say('tools:done', { id, ok: false, error: 'subtitles from the audio are not here' }); return pump(); }
    current = { id, subs: true, cancelled: false };
    const svc = transcribe((ev, d) => {
      if (ev === 'transcribe:progress') say('tools:progress', { id, fetching: true, ...d });
      else if (ev === 'transcribe:update' && d.of) say('tools:progress', { id, pct: Math.round(Math.min(99, d.upTo / d.of * 100) * 10) / 10, t: d.upTo, d: d.of, lines: d.lines });
      else if (ev === 'transcribe:error') { const c = current; current = null; say('tools:done', { id, ok: false, error: d.error, cancelled: !!c?.cancelled }); pump(); }
      else if (ev === 'transcribe:done') {
        current = null;
        try { fs.copyFileSync(d.srt, out); made.add(out); say('tools:done', { id, ok: true, out, size: fs.statSync(out).size, lines: d.lines }); }
        catch (e) { say('tools:done', { id, ok: false, error: e.message }); }
        pump();
      }
    });
    current.svc = svc;
    probe(job.file).then(info => {
      if (current?.id !== id) return;
      if (!info.audio) { current = null; say('tools:done', { id, ok: false, error: 'it has no sound to write out' }); pump(); return; }
      svc.start({ file: job.file, whole: true, duration: info.duration, lang: job.lang, translate: !!job.translate, model: job.model, aid: job.aid })
        .catch(e => { if (current?.id === id) { current = null; say('tools:done', { id, ok: false, error: e.message }); pump(); } });
    });
  }

  function cancel (id) {
    const q = queue.findIndex(x => x.id === id);
    if (q >= 0) { queue.splice(q, 1); say('tools:done', { id, ok: false, cancelled: true }); return true; }
    if (current?.id !== id) return false;
    current.cancelled = true;
    if (current.subs) { current.svc?.stop(); const c = current; current = null; say('tools:done', { id: c.id, ok: false, cancelled: true }); pump(); }
    else { try { current.p.kill(); } catch (_) {} }
    return true;
  }

  const token = p => { const t = crypto.randomBytes(12).toString('hex'); tokens.set(t, p); return t; };
  const FILTERS = { video: [{ name: 'Video', extensions: ['mp4', 'mkv', 'webm', 'mov'] }], audio: [{ name: 'Sound', extensions: Object.values(AUDIO).map(a => a.ext) }], gif: [{ name: 'GIF', extensions: ['gif'] }], subs: [{ name: 'Subtitles', extensions: ['srt'] }] };

  async function pickOut (name, kind) {
    if (!dialog) return null;
    const r = await dialog.showSaveDialog(getWin(), { defaultPath: path.join(os.homedir(), 'Downloads', clean(name)), filters: FILTERS[kind] || [] });
    return r.canceled || !r.filePath ? null : { token: token(r.filePath), path: r.filePath };
  }
  async function pickDir () {
    if (!dialog) return null;
    const r = await dialog.showOpenDialog(getWin(), { properties: ['openDirectory', 'createDirectory'] });
    return r.canceled || !r.filePaths?.[0] ? null : { token: token(r.filePaths[0]), path: r.filePaths[0] };
  }

  /** A file the page made: a save dialog, then its bytes. */
  async function save ({ name, data, filters } = {}) {
    if (!dialog) return null;
    const buf = Buffer.from(data || []);
    if (buf.length > 2 * 1024 * 1024 * 1024) throw new Error('too big to save');
    const ext = path.extname(String(name || '')).slice(1).toLowerCase();
    const r = await dialog.showSaveDialog(getWin(), { defaultPath: path.join(os.homedir(), 'Downloads', clean(name)), filters: Array.isArray(filters) && filters.length ? filters.slice(0, 4).map(f => ({ name: String(f.name || 'File').slice(0, 40), extensions: (f.extensions || []).map(e => String(e).replace(/[^a-z0-9]/gi, '').slice(0, 8)).slice(0, 8) })) : (ext ? [{ name: ext.toUpperCase(), extensions: [ext] }] : []) });
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, buf); made.add(r.filePath);
    return { path: r.filePath, size: buf.length };
  }
  /** Many files the page made, into a folder chosen once. */
  async function saveAll ({ files } = {}) {
    if (!dialog || !Array.isArray(files) || !files.length) return null;
    const r = await dialog.showOpenDialog(getWin(), { properties: ['openDirectory', 'createDirectory'], title: 'Save ' + files.length + ' files in' });
    if (r.canceled || !r.filePaths?.[0]) return null;
    const out = [];
    for (const f of files.slice(0, 5000)) {
      const n = clean(f.name), ext = path.extname(n), p = freeName(r.filePaths[0], path.basename(n, ext), ext.slice(1));
      fs.writeFileSync(p, Buffer.from(f.data || [])); made.add(p); out.push(p);
    }
    return { dir: r.filePaths[0], paths: out };
  }
  function reveal (p) { if (typeof p === 'string' && made.has(p) && shell) shell.showItemInFolder(p); return made.has(p); }
  /** A media result, played in the app: only one the tools wrote. */
  const madeHere = p => made.has(p);

  /** Everything stopped (the app is closing): what was half written is taken away. */
  function stopAll () { queue.length = 0; if (current) cancel(current.id); }
  return { caps: capsNow, probe, run, cancel, stopAll, pickOut, pickDir, save, saveAll, reveal, madeHere, get busy () { return !!current; }, _test: { argsFor, outFor, freeName, tokens } };
}

let tools = null, chosenScreen = null;
function register (ipcMain) {
  const { app, dialog, shell, BrowserWindow, desktopCapturer, session } = require('electron');
  const send = require('./send');
  const transcribeMod = require('./transcribe');
  const ua = `BM Player ${app.getVersion()} (https://github.com/BritMat/bm-player)`;
  const get = () => tools || (tools = makeTools({
    getMpv: () => require('./mpv').getMpv(), userData: app.getPath('userData'), send, dialog, shell,
    getWin: () => BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0] || null,
    // subtitles to a file: a whisper service of its own, so a film's subtitles from the audio go on
    transcribe: say => transcribeMod.makeService({ userData: app.getPath('userData'), mpvBin: () => require('./mpv').getMpv(), send: say, ua }),
  }));
  const safe = fn => async (_, ...a) => { try { return await fn(...a); } catch (e) { return { error: String(e?.message || e) }; } };
  ipcMain.handle('tools:caps', safe(() => get().caps()));
  ipcMain.handle('tools:probe', safe(f => get().probe(String(f || ''))));
  ipcMain.handle('tools:run', safe(job => get().run(job)));
  ipcMain.handle('tools:cancel', safe(id => get().cancel(+id)));
  ipcMain.handle('tools:pickOut', safe((name, kind) => get().pickOut(name, kind)));
  ipcMain.handle('tools:pickDir', safe(() => get().pickDir()));
  ipcMain.handle('tools:save', safe(o => get().save(o)));
  ipcMain.handle('tools:saveAll', safe(o => get().saveAll(o)));
  ipcMain.handle('tools:reveal', safe(p => get().reveal(p)));
  ipcMain.handle('tools:made', safe(p => get().madeHere(p)));
  // the screen recorder: the screens and windows to choose from, and the one chosen for the next recording
  ipcMain.handle('tools:screenSources', safe(async () => (await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 180 } }))
    .map(s => ({ id: s.id, name: s.name, thumb: s.thumbnail?.toDataURL?.() || '' }))));
  ipcMain.handle('tools:screenPick', safe(id => { chosenScreen = typeof id === 'string' ? id : null; return true; }));
  try {
    session.defaultSession.setDisplayMediaRequestHandler(async (req, done) => {
      try {
        const all = await desktopCapturer.getSources({ types: ['screen', 'window'] });
        const s = all.find(x => x.id === chosenScreen) || all.find(x => x.id.startsWith('screen:')) || all[0];
        chosenScreen = null;
        if (!s) return done({});
        done({ video: s, audio: process.platform === 'win32' && req.audioRequested ? 'loopback' : undefined });
      } catch (_) { done({}); }
    });
  } catch (e) { console.warn('[BM Player] the screen recorder could not be set up:', e.message); }
  app.on?.('before-quit', () => { try { tools?.stopAll(); } catch (_) {} });
}

module.exports = { register, makeTools, argsFor, outFor, freeName, VIDEO, AUDIO };
