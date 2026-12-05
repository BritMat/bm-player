'use strict';
/**
 * Loudness measured ahead (v3.66.0). Songs made equally loud (the
 * renderer's loudness.js) went by a song's ReplayGain tags, or by what was
 * measured the last time it played, so a library without tags played each
 * song as it was the first time. Here the library is measured in the
 * background, before the songs play.
 *
 * An mpv of its own, with no picture and no sound device, decodes each song
 * as fast as it can (ao-null-untimed) through FFmpeg's ebur128 filter, and
 * at the end reads its integrated loudness (EBU R128, BS.1770) and true peak
 * from the filter's metadata (af-metadata). A four-minute FLAC takes about a
 * second here. To spare a weak machine:
 *
 *   - its process runs below normal priority
 *   - after each song it waits as long as the song took, so it uses at most
 *     half of one core
 *   - it waits while a film plays in the player
 *   - songs with ReplayGain tags are not measured (the tags are used), and
 *     a song is measured once: kept by path, with its size and time, in
 *     userData/loudness.json
 *
 * The renderer asks with every song of its folders (music:loudnessScan) and
 * gets each answer (music:loudness), and what was kept (music:loudnessAll).
 */
const path = require('path'), fs = require('fs'), net = require('net'), os = require('os');
const { spawn } = require('child_process');

const MAX_KEPT = 50000, VERSION = 1;
const PIPE = process.platform === 'win32' ? `\\\\.\\pipe\\bm-r128-${process.pid}` : path.join(os.tmpdir(), `bm-r128-${process.pid}.sock`);

/** The mpv arguments: no picture, no device, as fast as it can decode, the meter as the only filter. */
const MPV_ARGS = pipe => ['--no-config', '--idle=yes', `--input-ipc-server=${pipe}`, '--vo=null', '--vid=no', '--sid=no', '--ao=null', '--ao-null-untimed=yes',
  '--untimed', '--keep-open=yes', '--audio-display=no', '--load-scripts=no', '--ytdl=no', '--af=@r128:lavfi=[ebur128=peak=true:metadata=1]'];

/** The answer from ebur128's metadata: integrated loudness in LUFS and the true peak as a ratio, or null. */
function readR128 (md) {
  if (!md || typeof md !== 'object') return null;
  const lufs = parseFloat(md['lavfi.r128.I']), peak = parseFloat(md['lavfi.r128.true_peak']);
  if (!Number.isFinite(lufs) || lufs <= -70 || lufs > 10) return null;
  return { lufs: Math.round(lufs * 10) / 10, peak: Number.isFinite(peak) && peak > 0 ? Math.round(peak * 10000) / 10000 : null };
}

function makeScanner ({ getMpv, userData, send = () => {}, playingVideo = () => false, tagsOf = null, log = () => {} } = {}) {
  const file = () => path.join(userData(), 'loudness.json');
  let kept = null, saveT = null;
  const load = () => {
    if (kept) return kept;
    try { const j = JSON.parse(fs.readFileSync(file(), 'utf8')); kept = j && j.v === VERSION && j.songs && typeof j.songs === 'object' ? j.songs : {}; } catch (_) { kept = {}; }
    return kept;
  };
  const save = () => {
    clearTimeout(saveT);
    saveT = setTimeout(() => {
      const songs = load(), keys = Object.keys(songs);
      if (keys.length > MAX_KEPT) { keys.sort((a, b) => (songs[a].at || 0) - (songs[b].at || 0)); for (const k of keys.slice(0, keys.length - MAX_KEPT)) delete songs[k]; }
      try { fs.writeFileSync(file(), JSON.stringify({ v: VERSION, songs })); } catch (_) {}
    }, 1500);
  };
  const stamp = fp => { try { const st = fs.statSync(fp); return { mt: Math.round(st.mtimeMs), sz: st.size }; } catch (_) { return null; } };
  /** What is kept for a song, while the file is the one measured. */
  const known = fp => { const k = load()[fp]; if (!k) return null; const s = stamp(fp); return s && s.mt === k.mt && s.sz === k.sz ? k : null; };

  let queue = [], running = false, proc = null, sock = null, buf = '', reqId = 0;
  const cbs = new Map();
  let total = 0, done = 0, stopped = false;

  function cmd (...c) {
    return new Promise((res, rej) => {
      if (!sock) return rej(new Error('no mpv'));
      const id = ++reqId; cbs.set(id, { res, rej });
      try { sock.write(JSON.stringify({ command: c, request_id: id }) + '\n'); } catch (e) { cbs.delete(id); return rej(e); }
      setTimeout(() => { if (cbs.has(id)) { cbs.delete(id); rej(new Error('timeout')); } }, 10000);
    });
  }
  function onData (d) {
    buf += d; let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      let m; try { m = JSON.parse(line); } catch (_) { continue; }
      if (m.request_id !== undefined) { const cb = cbs.get(m.request_id); if (cb) { cbs.delete(m.request_id); m.error && m.error !== 'success' ? cb.rej(new Error(m.error)) : cb.res(m.data); } }
    }
  }
  async function start () {
    const exe = getMpv(); if (!exe) throw new Error('mpv is not here');
    if (process.platform !== 'win32') { try { fs.unlinkSync(PIPE); } catch (_) {} }
    proc = spawn(exe, MPV_ARGS(PIPE), { stdio: 'ignore', windowsHide: true });
    proc.on('exit', () => { proc = null; sock = null; for (const [id, cb] of cbs) { cbs.delete(id); cb.rej(new Error('mpv ended')); } });
    try { os.setPriority(proc.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch (_) {}
    for (let i = 0; i < 40 && !sock && proc; i++) {
      await new Promise(r => setTimeout(r, 150));
      await new Promise(res => {
        const s = net.createConnection(PIPE);
        s.once('connect', () => { sock = s; s.setEncoding('utf8'); s.on('data', onData); s.on('error', () => {}); s.on('close', () => { if (sock === s) sock = null; }); res(); });
        s.once('error', () => res());
      });
    }
    if (!sock) { stop(); throw new Error('could not reach the measuring mpv'); }
  }
  function stop () {
    try { sock?.destroy(); } catch (_) {} sock = null;
    try { proc?.kill(); } catch (_) {} proc = null;
    if (process.platform !== 'win32') { try { fs.unlinkSync(PIPE); } catch (_) {} }
  }
  /** One song through the meter: { lufs, peak } or null. */
  async function measure (fp, dur) {
    if (!sock) await start();
    await cmd('loadfile', fp, 'replace');
    await cmd('set_property', 'pause', false);   // keep-open pauses at the end of the last one
    const t0 = Date.now(), limit = t0 + Math.max(60000, (dur || 0) * 500);
    await new Promise(r => setTimeout(r, 40));
    while (Date.now() < limit) {
      const [eof, p] = await Promise.all([cmd('get_property', 'eof-reached').catch(() => false), cmd('get_property', 'path').catch(() => null)]);
      if (eof === true && p === fp) return readR128(await cmd('get_property', 'af-metadata/r128').catch(() => null));
      if (p == null && Date.now() - t0 > 500 && (await cmd('get_property', 'idle-active').catch(() => false)) === true) return null;   // mpv could not open it
      await new Promise(r => setTimeout(r, 100));
    }
    return null;
  }
  async function run () {
    if (running) return; running = true; stopped = false;
    try {
      while (queue.length && !stopped) {
        while (playingVideo() && !stopped) await new Promise(r => setTimeout(r, 3000));
        const fp = queue.shift();
        if (known(fp)) { done++; continue; }
        const st = stamp(fp); if (!st) { done++; continue; }
        // a song with ReplayGain tags keeps its tags: nothing to measure
        let dur = 0;
        if (tagsOf) {
          const t = await tagsOf(fp).catch(() => null);
          if (t && Number.isFinite(t.rgTrack)) { load()[fp] = { ...st, tagged: true, at: Date.now() }; save(); done++; continue; }
          dur = t?.duration || 0;
        }
        const t0 = Date.now();
        let r = null;
        try { r = await measure(fp, dur); } catch (e) { log('loudness: ' + e.message); stop(); }
        const took = Date.now() - t0;
        load()[fp] = r ? { ...st, lufs: r.lufs, peak: r.peak, at: Date.now() } : { ...st, failed: true, at: Date.now() };
        save(); done++;
        send('music:loudness', { path: fp, lufs: r?.lufs ?? null, peak: r?.peak ?? null, done, total: Math.max(total, done) });
        await new Promise(res => setTimeout(res, Math.max(100, took)));   // at most half of one core
      }
    } finally {
      running = false;
      stop();
      send('music:loudness', { done, total: Math.max(total, done), finished: !queue.length });
    }
  }
  return {
    /** Every song of the folders: those not known are measured, in the order given. */
    scan (paths) {
      const list = (Array.isArray(paths) ? paths : []).filter(p => typeof p === 'string' && p && !known(p));
      const inQ = new Set(queue);
      for (const p of list) if (!inQ.has(p)) queue.push(p);
      total = done + queue.length;
      run();
      return { queued: queue.length, total };
    },
    /** What is kept: path to { lufs, peak } (measured songs only, the files unchanged). */
    all () {
      const out = {};
      for (const [p, k] of Object.entries(load())) if (Number.isFinite(k.lufs)) out[p] = { lufs: k.lufs, peak: k.peak ?? null };
      return out;
    },
    status: () => ({ running, queued: queue.length, done, total }),
    cancel () { stopped = true; queue = []; },
    _test: { readR128, known, measure, stop, MPV_ARGS }
  };
}

let scanner = null;
function register (ipcMain) {
  const { app } = require('electron');
  const mpv = require('./mpv');
  const send = require('./send');
  let mm = null;
  scanner = makeScanner({
    getMpv: mpv.getMpv,
    userData: () => app.getPath('userData'),
    send,
    playingVideo: () => !!mpv.playingVideo?.(),
    tagsOf: async fp => {
      try { mm = mm || require('music-metadata'); } catch (_) { return null; }
      const md = await mm.parseFile(fp, { duration: false, skipCovers: true });
      const g = md.common?.replaygain_track_gain;
      return { rgTrack: g == null ? null : typeof g === 'number' ? g : g.dB, duration: md.format?.duration || 0 };
    },
  });
  ipcMain.handle('music:loudnessScan', (_, paths) => scanner.scan(paths));
  ipcMain.handle('music:loudnessAll', () => scanner.all());
  ipcMain.handle('music:loudnessStatus', () => scanner.status());
  app.on('before-quit', () => { try { scanner.cancel(); scanner._test.stop(); } catch (_) {} });
}

module.exports = { register, makeScanner, readR128, MPV_ARGS };
