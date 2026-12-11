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
 * v3.70.0: a song changed (speed, key, tempo, volume, backwards), a video
 * cropped, turned or sped up, files joined into one, a sheet of stills, and
 * the silences taken out. The joins give mpv the files as a list, each with
 * its own filters. The sheet and the silences give it an EDL (mpv's list of
 * stretches of files, edl://): the stretches to keep, so a sheet of a long
 * film reads only those and not the whole film. Taking out the silences
 * first listens to the sound (mpv writes it raw, small, to this process),
 * finds the quiet stretches here, then writes what is left.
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
 *   events: tools:progress { id, pct, t, d, step }   tools:done { id, ok, out, size, error, cancelled, cut, saved, none }
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');

// v3.70.0: and which file of a list it is on (a join)
const PROGRESS_LUA = `local last = -1
mp.observe_property('time-pos', 'number', function(_, t)
  if t and (t - last >= 0.5 or t < last) then last = t; mp.msg.info('BMPOS ' .. string.format('%.2f', t) .. ' ' .. string.format('%.2f', mp.get_property_number('duration', 0)) .. ' ' .. mp.get_property_number('playlist-pos', 0)) end
end)
`;
const INFO_LUA = `mp.register_event('file-loaded', function()
  local g = function(k) return mp.get_property_native(k) end
  local hasv, hasa, rot = false, false, 0
  for _, t in ipairs(g('track-list') or {}) do if t.type == 'video' and not t.albumart and not t.image then if not hasv then rot = t['demux-rotation'] or 0 end hasv = true end if t.type == 'audio' then hasa = true end end
  mp.msg.info('BMINFO ' .. require('mp.utils').format_json({ duration = g('duration') or 0, video = hasv, audio = hasa, w = g('width') or 0, h = g('height') or 0, fps = g('container-fps') or 0, vcodec = g('video-codec') or '', acodec = g('audio-codec-name') or '', rotate = rot }))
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
// v3.70.0: speeds and shapes, and the turn a file's own rotation needs (mpv's clockwise degrees)
const SPEEDS = [0.25, 0.5, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 2, 3, 4];
const ASPECTS = { '16:9': 16 / 9, '9:16': 9 / 16, '1:1': 1, '4:5': 4 / 5, '4:3': 4 / 3, '3:4': 3 / 4, '21:9': 21 / 9 };
const TURN = { 90: 'transpose=1', 180: 'hflip,vflip', 270: 'transpose=2' };
const SHEET_W = [160, 240, 320, 480, 640];
const num = (v, lo, hi, d) => { v = +v; return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d; };
const pick = (v, list, d) => list.includes(v) ? v : d;
/** atempo in steps of 0.5 to 2, which every FFmpeg takes. */
function tempoSteps (s) {
  const out = [];
  while (s > 2.0001) { out.push(2); s /= 2; }
  while (s < 0.4999) { out.push(0.5); s /= 0.5; }
  if (Math.abs(s - 1) > 1e-6) out.push(+s.toFixed(6));
  return out;
}
const even = (v, lo, hi, d) => Math.round(num(v, lo, hi, d) / 2) * 2;

/** A name not taken in a folder: "song (converted).mp3", then "song (converted) 2.mp3". */
function freeName (dir, base, ext) {
  for (let i = 1; i < 10000; i++) {
    const p = path.join(dir, base + (i > 1 ? ' ' + i : '') + (ext ? '.' + ext : ''));
    if (!fs.existsSync(p)) return p;
  }
  return path.join(dir, base + ' ' + Date.now() + (ext ? '.' + ext : ''));
}
const clean = s => String(s || '').replace(/[\\/:*?\x22<>|\u0000-\u001f]/g, '_').replace(/^\.+/, '').slice(0, 180) || 'file';

/** mpv's EDL of stretches of a file: [[start, length], ...]. Its name goes with its length in bytes, so commas and semicolons in it are safe. */
function edl (file, parts) {
  const f = '%' + Buffer.byteLength(file, 'utf8') + '%' + file;
  return 'edl://' + parts.map(([t, l]) => f + ',' + num(t, 0, 864000, 0).toFixed(3) + ',' + num(l, 0.001, 864000, 0.001).toFixed(3)).join(';');
}

/** The stretches a sheet of stills is made from: one short stretch for each still, spread evenly. */
function sheetParts (job) {
  const n = Math.round(num(job.cols, 2, 10, 4)) * Math.round(num(job.rows, 2, 12, 4));
  const d = num(job.duration, 0, 864000, 0), t0 = Math.min(num(job.start, 0, 864000, 0), d), t1 = num(job.end, 0, 864000, 0) > t0 ? Math.min(num(job.end, 0, 864000, 0), d) : d;
  const span = t1 - t0;
  if (!(span > 0)) throw new Error('its length is not known');
  if (span / n < 0.05) throw new Error('it is too short for ' + n + ' stills: choose fewer');
  const L = Math.min(0.5, span / n);
  return { n, L, parts: Array.from({ length: n }, (_, k) => [t0 + (k + 0.5) * span / n - L / 2, L]) };
}

/**
 * What mpv plays for a job: the file, a list (a join), or stretches of the file (a sheet, the silences
 * taken out). A video join gives each file its own filters (--{ --vf=... file --}): its own turn, then
 * fitted to the one size. The files are whole paths, so none is read as an option.
 */
function inputsFor (job) {
  if (job.kind === 'join' && job.mode === 'video') {
    const W = even(job.w, 64, 7680, 1920), H = even(job.h, 64, 7680, 1080), fps = pick(+job.fps || 30, FPS.filter(Boolean), 30);
    const fit = `scale=w=${W}:h=${H}:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=w=${W}:h=${H}:x=(ow-iw)/2:y=(oh-ih)/2:color=black,setsar=1,fps=${fps},format=yuv420p`;
    return job.files.flatMap((f, i) => { const own = TURN[+(job.rotations || [])[i]]; return ['--{', `--vf=lavfi=[${own ? own + ',' : ''}${fit}]`, f, '--}']; });
  }
  if (job.kind === 'join') return job.files;
  if (job.kind === 'sheet') return [edl(job.file, sheetParts(job).parts)];
  if (job.keep) return [edl(job.file, job.keep)];
  return [job.file];
}

/** mpv's arguments for a job, every value checked. Exported for the checks. caps: mpv's encoders. */
function argsFor (job, caps, out) {
  const a = ['--no-config', '--msg-level=all=error,bmprog=info', '--no-sub', '--sub-auto=no', '--audio-display=no'];
  const t0 = num(job.start, 0, 864000, 0), t1 = num(job.end, 0, 864000, 0);
  // a sheet and a join are not cut by --start and --end: a sheet's stretches are worked out from them, a join has none
  if (job.kind !== 'sheet' && job.kind !== 'join' && !job.keep) {
    if (t0 > 0) a.push('--start=' + t0);
    if (t1 > t0) a.push('--end=' + t1);
  }
  const has = (list, e) => (list || []).includes(e);
  const vcodec = (codec, quality) => {
    const v = VIDEO[codec] || VIDEO.h264;
    const enc = v.enc.find(e => has(caps.ovc, e));
    if (!enc) throw new Error('this mpv cannot write ' + (codec || 'h264').toUpperCase());
    a.push('--ovc=' + enc, '--ovcopts=' + v.opts(v.crf[quality] || v.crf.balanced, enc));
  };
  const vaudio = (au, br, af) => {
    if (au === 'none' || !VAUDIO[au]) { a.push('--no-audio'); return; }
    const ae = VAUDIO[au]; if (!has(caps.oac, ae)) throw new Error('this mpv cannot write ' + au + ' sound');
    a.push('--oac=' + ae, '--oacopts=b=' + num(br, 64, 320, 160) + 'k');
    if (af) a.push('--af=' + af);
  };
  if (job.kind === 'video') {
    vcodec(job.codec, job.quality);
    const vf = [];
    // v3.70.0: a shape, a turn or a flip. mpv turns a phone's upright video after the filters, so here it is turned first, as it is seen, and mpv leaves it be
    const shape = ASPECTS[job.crop], turn = TURN[+job.turn], flip = job.flip === 'h' ? 'hflip' : job.flip === 'v' ? 'vflip' : '';
    if (shape || turn || flip) {
      a.push('--video-rotate=no');
      if (TURN[+job.rotate]) vf.push(`lavfi=[${TURN[+job.rotate]}]`);
      if (shape) { const r = shape.toFixed(6); vf.push(`lavfi=[crop=w=trunc(min(iw\\,ih*${r})/2)*2:h=trunc(min(ih\\,iw/${r})/2)*2]`); }
      if (turn) vf.push(`lavfi=[${turn}]`);
      if (flip) vf.push(`lavfi=[${flip}]`);
    }
    const h = pick(+job.height || 0, HEIGHTS, 0);
    if (h) vf.push(`lavfi=[scale=w=-2:h=min(ih\\,${h})]`);
    const speed = pick(+job.speed || 1, SPEEDS, 1);
    if (speed !== 1) vf.push(`lavfi=[setpts=PTS/${speed}]`);
    const fps = pick(+job.fps || 0, FPS, 0);
    if (fps) vf.push('fps=' + fps);
    else if (speed > 1) vf.push('fps=' + +num(job.srcFps, 1, 60, 30).toFixed(3));   // faster, at the frame rate it had, not twice as many frames
    vf.push('format=yuv420p');
    a.push('--vf=' + vf.join(','));
    const steps = tempoSteps(speed);
    vaudio(job.audio in VAUDIO ? job.audio : (out.endsWith('.webm') ? 'opus' : 'aac'), job.abitrate, steps.length ? `lavfi=[${steps.map(x => 'atempo=' + x).join(',')}]` : '');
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
    // v3.70.0: a song changed. Its speed with the key following (asetrate, as a record played faster),
    // its key alone (made faster by the ratio, then slowed back with the key kept: atempo), its tempo
    // alone, its volume (a limiter after a lift, so it does not clip), and backwards
    const speed = pick(+job.speed || 1, SPEEDS, 1), tempo = pick(+job.tempo || 1, SPEEDS, 1);
    const key = Math.round(num(job.pitch, -12, 12, 0)), gain = Math.round(num(job.gain, -24, 24, 0));
    const r = speed * Math.pow(2, key / 12), steps = tempoSteps(tempo / Math.pow(2, key / 12));
    if (Math.abs(r - 1) > 1e-6) af.push(`lavfi=[aresample=48000,asetrate=${Math.round(48000 * r)},aresample=48000]`);
    if (steps.length) af.push(`lavfi=[${steps.map(x => 'atempo=' + x).join(',')}]`);
    if (gain) af.push(`lavfi=[volume=${gain}dB${gain > 0 ? ',alimiter=limit=0.98:level=disabled' : ''}]`);
    if (job.reverse) af.push('lavfi=[areverse]');
    if (af.length) a.push('--af=' + af.join(','));
    if (job.mono) a.push('--audio-channels=mono');
    const rate = pick(+job.rate || 0, [0, 22050, 32000, 44100, 48000, 96000], 0);
    if (rate) a.push('--audio-samplerate=' + rate);
    else if (job.normalize || Math.abs(r - 1) > 1e-6) a.push('--audio-samplerate=48000');   // loudnorm gives 192 kHz; a speed change is made at 48 kHz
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
  } else if (job.kind === 'sheet') {
    // v3.70.0: a still from each stretch (fps at one a stretch), side by side in a grid (tile), written once
    const { L } = sheetParts(job), fmt = job.format === 'png' ? 'png' : 'jpg', w = pick(+job.width || 320, SHEET_W, 320);
    const cols = Math.round(num(job.cols, 2, 10, 4)), rows = Math.round(num(job.rows, 2, 12, 4)), gap = Math.max(4, Math.round(w / 40));
    a.push('--no-audio', '--video-rotate=no', '--vo=image', '--vo-image-format=' + fmt, '--vo-image-outdir=' + out, '--frames=1');
    if (fmt === 'jpg') a.push('--vo-image-jpeg-quality=90');
    const own = TURN[+job.rotate];
    a.push(`--vf=lavfi=[${own ? own + ',' : ''}fps=${+(1 / L).toFixed(6)},scale=w=${w}:h=-2,setsar=1,tile=${cols}x${rows}:padding=${gap}:margin=${gap}:color=${job.bg === 'light' ? '0xf3f4f6' : '0x14171c'}]`);
    return a;
  } else if (job.kind === 'join') {
    // v3.70.0: files one after another. A video join brings each to one size (fitted, with black bars),
    // one frame rate and upright, by its own filters, so clips from different cameras go together
    if (job.mode === 'video') {
      vcodec('h264', job.quality);
      a.push('--video-rotate=no');   // each file is turned upright by its own filters (inputsFor)
      vaudio(job.audio === 'none' ? 'none' : 'aac', 192);
      if (job.audio !== 'none') a.push('--audio-samplerate=48000', '--audio-channels=stereo');
      a.push('--o=' + out);
      return a;
    }
    const f = AUDIO[job.format] || AUDIO.mp3;
    if (!has(caps.oac, f.enc)) throw new Error('this mpv cannot write ' + f.ext.toUpperCase());
    a.push('--no-video', '--oac=' + f.enc, '--audio-samplerate=' + pick(+job.rate || 48000, [44100, 48000], 48000), '--audio-channels=stereo', '--gapless-audio=yes');
    if (f.rate) a.push('--oacopts=b=' + num(job.bitrate, 48, 320, 192) + 'k');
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
  if (job.kind === 'sheet') return { base: base + ' (stills)', ext: job.format === 'png' ? 'png' : 'jpg' };
  if (job.kind === 'join') return { base: base + ' (joined)', ext: job.mode === 'video' ? 'mp4' : (AUDIO[job.format] || AUDIO.mp3).ext };
  if (job.kind === 'quiet') return { base: base + ' (no silences)', ext: job.as === 'video' ? 'mp4' : (AUDIO[job.format] || AUDIO.mp3).ext };
  return { base, ext: 'out' };
}

/**
 * mpv's encoder fills a WAV's last block with silence, up to 16384 samples (a third of a second): that
 * silence is taken off again, as far as the last sample that is not silent. Exported for the checks.
 */
function trimWavTail (file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r+');
    const size = fs.fstatSync(fd).size, head = Buffer.alloc(Math.min(size, 4096));
    fs.readSync(fd, head, 0, head.length, 0);
    if (head.toString('ascii', 0, 4) !== 'RIFF' || head.toString('ascii', 8, 12) !== 'WAVE') return 0;
    let o = 12, align = 0, data = -1, len = 0;
    while (o + 8 <= head.length) {
      const id = head.toString('ascii', o, o + 4), n = head.readUInt32LE(o + 4);
      if (id === 'fmt ') align = head.readUInt16LE(o + 20);
      if (id === 'data') { data = o + 8; len = Math.min(n, size - data); break; }
      o += 8 + n + (n & 1);
    }
    if (data < 0 || !align || data + len !== size) return 0;   // only a WAV whose sound is last
    const look = Math.min(len, 16384 * align), tail = Buffer.alloc(look);
    fs.readSync(fd, tail, 0, look, size - look);
    let k = look; while (k > 0 && tail[k - 1] === 0) k--;
    const cut = Math.floor((look - k) / align) * align;
    if (!cut) return 0;
    fs.ftruncateSync(fd, size - cut);
    const w = Buffer.alloc(4);
    w.writeUInt32LE(len - cut); fs.writeSync(fd, w, 0, 4, data - 4);
    w.writeUInt32LE(size - cut - 8); fs.writeSync(fd, w, 0, 4, 4);
    return cut / align;
  } catch (_) { return 0; } finally { if (fd !== undefined) try { fs.closeSync(fd); } catch (_) {} }
}

/**
 * The quiet stretches in a sound, from its loudest sample every 10 ms: those at least minGap long,
 * each left keep long (half at each side). Returns the stretches to keep, [[start, length], ...],
 * and what was taken out. peaks: one a window, 0 to 1. Exported for the checks.
 */
function quietParts (peaks, win, duration, { threshold = -50, minGap = 1, keep = 0.3 } = {}) {
  const lim = Math.pow(10, threshold / 20), cuts = [];
  let run = -1;
  const n = Math.min(peaks.length, Math.ceil(duration / win));
  for (let i = 0; i <= n; i++) {
    const quiet = i < n && peaks[i] < lim;
    if (quiet && run < 0) run = i;
    if (!quiet && run >= 0) {
      const a = run * win, b = Math.min(duration, i * win);
      if (b - a >= minGap) {
        const from = a === 0 ? 0 : a + keep / 2, to = b >= duration - win / 2 ? duration : b - keep / 2;
        if (to - from > 0.02) cuts.push([from, to]);
      }
      run = -1;
    }
  }
  const parts = [];
  let at = 0;
  for (const [from, to] of cuts) { if (from - at > 0.02) parts.push([at, from - at]); at = to; }
  if (duration - at > 0.02) parts.push([at, duration - at]);
  return { parts, cut: cuts.length, saved: cuts.reduce((s, [f, t]) => s + t - f, 0) };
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
    job = { ...job };
    delete job.keep;   // the stretches a job keeps are worked out here, never taken from the page
    if (job.kind === 'join') {
      if (!Array.isArray(job.files) || job.files.length < 2 || job.files.length > 200) throw new Error('a join takes 2 to 200 files');
      const bad = job.files.find(f => !okFile(f));
      if (bad !== undefined) throw new Error('a file is not there: ' + path.basename(String(bad)));
      job.files = job.files.map(String);
      job.file = job.files[0];
      job.durations = job.files.map((_, i) => num((job.durations || [])[i], 0, 864000, 0));
      job.rotations = job.files.map((_, i) => +(job.rotations || [])[i] || 0);
    }
    if (!okFile(job.file)) throw new Error('the file is not there');
    // A part of a song or video made faster or slower: mpv's --start and --end would be read after the
    // speed change (in its output's time), so the part is given as a stretch of the file (an EDL) instead
    const sp = v => pick(+v || 1, SPEEDS, 1);
    const timed = (job.kind === 'video' && sp(job.speed) !== 1) || (job.kind === 'audio' && (sp(job.speed) !== 1 || sp(job.tempo) !== 1 || Math.round(num(job.pitch, -12, 12, 0)) !== 0));
    const t0 = num(job.start, 0, 864000, 0), t1 = num(job.end, 0, 864000, 0);
    if (timed && (t0 > 0 || t1 > t0)) job.keep = [[t0, (t1 > t0 ? t1 : num(job.duration, 0, 864000, 0) || 864000) - t0]];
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
    if (job.kind === 'quiet') return runQuiet(id, job, out);
    encode(id, job, out);
  }

  /**
   * One job in mpv, written to a part file and renamed once done (frames go into their folder, a
   * sheet into a part folder it is taken from). o.base: where the bar starts (a second step),
   * o.extra: more to tell the page when it is done.
   */
  function encode (id, job, out, o = {}) {
    let args, inputs;
    try { args = argsFor(job, capsNow(), out); inputs = inputsFor(job); } catch (e) { say('tools:done', { id, ok: false, error: e.message }); return pump(); }
    const kind = job.kind;
    const tmp = kind === 'frames' ? out : kind === 'sheet' ? out + '.part' : out + '.part' + path.extname(out);
    try {
      if (kind === 'frames' || kind === 'sheet') fs.mkdirSync(tmp, { recursive: true });
      if (kind === 'sheet') args[args.findIndex(x => x.startsWith('--vo-image-outdir='))] = '--vo-image-outdir=' + tmp;
      else if (kind !== 'frames') args[args.findIndex(x => x.startsWith('--o='))] = '--o=' + tmp;
    } catch (e) { say('tools:done', { id, ok: false, error: e.message }); return pump(); }
    args.push('--script=' + script('bmprog.lua', PROGRESS_LUA));
    if (inputs[0] === '--{') args.push(...inputs); else args.push('--', ...inputs);
    let p;
    try { p = spawn(getMpv(), args, { windowsHide: true }); } catch (e) { say('tools:done', { id, ok: false, error: e.message }); return pump(); }
    try { os.setPriority(p.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch (_) {}
    const t0 = num(job.start, 0, 864000, 0), t1 = num(job.end, 0, 864000, 0);
    // where it is: mpv says where its output is, so a faster song or video is further along than it says
    const scale = kind === 'video' ? pick(+job.speed || 1, SPEEDS, 1) : kind === 'audio' ? pick(+job.speed || 1, SPEEDS, 1) * pick(+job.tempo || 1, SPEEDS, 1) : 1;
    const durs = kind === 'join' ? job.durations : null, total = durs ? durs.reduce((x, y) => x + y, 0) : 0;
    const stretches = kind === 'sheet' || !!job.keep, base = num(o.base, 0, 99, 0);
    current = { id, p, out, tmp, cancelled: false, kind };
    let err = '', last = 0;
    p.stdout.on('data', d => {
      for (const m of String(d).matchAll(/BMPOS (\S+) (\S+)(?: (\S+))?/g)) {
        let t = +m[1] * scale, end = +m[2], pct;
        if (total) {
          const k = Math.max(0, Math.min(durs.length - 1, +m[3] || 0)), before = durs.slice(0, k).reduce((x, y) => x + y, 0);
          t += before; end = total; pct = t / total * 100;
        } else if (stretches) pct = end > 0 ? t / end * 100 : 0;
        else { if (t1 > t0) end = t1; pct = end > t0 ? (t - t0) / (end - t0) * 100 : 0; }
        pct = Math.max(0, Math.min(99, base + pct * (100 - base) / 100));
        const now = Date.now(); if (now - last > 250) { last = now; say('tools:progress', { id, pct: Math.round(pct * 10) / 10, t, d: end }); }
      }
    });
    p.stderr.on('data', d => { err = (err + d).slice(-2000); });
    const finish = code => {
      const c = current; current = null;
      if (c.cancelled) {
        try { fs.rmSync(c.tmp, { recursive: true, force: true }); } catch (_) {}
        say('tools:done', { id, ok: false, cancelled: true });
      } else if (code === 0 || (c.kind === 'sheet' && sheetMade(c.tmp))) {   // a sheet is written before mpv stops, which once ended it by a signal
        try {
          if (c.kind === 'sheet') {
            const f = fs.readdirSync(c.tmp).find(x => /\.(jpe?g|png)$/i.test(x));
            if (!f) throw new Error('mpv made no picture');
            fs.renameSync(path.join(c.tmp, f), c.out);
            fs.rmSync(c.tmp, { recursive: true, force: true });
          } else if (c.kind !== 'frames') fs.renameSync(c.tmp, c.out);
          if (/\.wav$/i.test(c.out)) trimWavTail(c.out);
        } catch (e) { try { fs.rmSync(c.tmp, { recursive: true, force: true }); } catch (_) {} say('tools:done', { id, ok: false, error: e.message }); return pump(); }
        let size = 0, count = 0;
        try { if (c.kind === 'frames') { const fsz = fs.readdirSync(c.out); count = fsz.length; for (const f of fsz) size += fs.statSync(path.join(c.out, f)).size; } else size = fs.statSync(c.out).size; } catch (_) {}
        made.add(c.out);
        say('tools:done', { id, ok: true, out: c.out, size, count, ...(o.extra || {}) });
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

  const sheetMade = dir => { try { return fs.readdirSync(dir).some(x => /\.(jpe?g|png)$/i.test(x) && fs.statSync(path.join(dir, x)).size > 0); } catch (_) { return false; } };

  /**
   * The silences taken out (v3.70.0). First mpv writes the sound to this process, one channel at
   * 8 kHz (about a minute of sound a megabyte), and the loudest sample of every 10 ms is kept; then
   * the stretches between the long quiet ones are written as one file, by an EDL of them.
   */
  function runQuiet (id, job, out) {
    const d = num(job.duration, 0, 864000, 0);
    if (!(d > 0)) { say('tools:done', { id, ok: false, error: 'its length is not known' }); return pump(); }
    const RATE = 8000, WIN = 0.01, PER = RATE * WIN;
    let p;
    try { p = spawn(getMpv(), ['--no-config', '--msg-level=all=error', '--no-video', '--no-sub', '--sub-auto=no', '--audio-display=no', '--audio-channels=mono', '--audio-samplerate=' + RATE, '--oac=pcm_s16le', '--of=s16le', '--o=-', '--', job.file], { windowsHide: true }); }
    catch (e) { say('tools:done', { id, ok: false, error: e.message }); return pump(); }
    try { os.setPriority(p.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch (_) {}
    current = { id, p, cancelled: false, kind: 'quiet' };
    const peaks = new Float32Array(Math.ceil(d / WIN) + 1000);
    let n = 0, i = 0, peak = 0, rest = null, last = 0, err = '';
    p.stdout.on('data', b => {
      if (rest) { b = Buffer.concat([rest, b]); rest = null; }
      const len = b.length & ~1;
      if (len < b.length) rest = b.subarray(len);
      for (let k = 0; k < len; k += 2) {
        const v = Math.abs(b.readInt16LE(k));
        if (v > peak) peak = v;
        if (++i === PER) { if (n < peaks.length) peaks[n++] = peak / 32768; i = 0; peak = 0; }
      }
      const now = Date.now();
      if (now - last > 250) { last = now; const t = Math.min(d, n * WIN); say('tools:progress', { id, pct: Math.round(t / d * 200) / 10, t, d, step: 'listening' }); }
    });
    p.stderr.on('data', x => { err = (err + x).slice(-2000); });
    p.on('error', e => { err += e.message; });
    p.on('exit', code => {
      const c = current; current = null;
      if (c?.cancelled) { say('tools:done', { id, ok: false, cancelled: true }); return pump(); }
      if (code !== 0 || !n) { say('tools:done', { id, ok: false, error: err.split(/\r?\n/).map(s => s.trim()).filter(Boolean).pop() || 'mpv could not read its sound' }); return pump(); }
      const q = quietParts(peaks.subarray(0, n), WIN, d, { threshold: pick(+job.threshold, [-60, -50, -40, -30], -50), minGap: num(job.minGap, 0.2, 30, 1), keep: num(job.leave, 0, 5, 0.3) });
      if (!q.cut) { say('tools:done', { id, ok: false, none: true, error: 'there is no quiet stretch that long in it, so nothing was written' }); return pump(); }
      if (q.parts.length > 5000) { say('tools:done', { id, ok: false, error: 'it has more than 5000 quiet stretches: choose a longer gap or a lower level' }); return pump(); }
      encode(id, { ...job, kind: job.as === 'video' ? 'video' : 'audio', keep: q.parts, start: 0, end: 0 }, out, { base: 20, extra: { cut: q.cut, saved: Math.round(q.saved * 100) / 100 } });
    });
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
  const FILTERS = { video: [{ name: 'Video', extensions: ['mp4', 'mkv', 'webm', 'mov'] }], audio: [{ name: 'Sound', extensions: Object.values(AUDIO).map(a => a.ext) }], gif: [{ name: 'GIF', extensions: ['gif'] }], subs: [{ name: 'Subtitles', extensions: ['srt'] }], image: [{ name: 'Picture', extensions: ['jpg', 'png'] }] };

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

module.exports = { register, makeTools, argsFor, inputsFor, outFor, freeName, quietParts, tempoSteps, trimWavTail, VIDEO, AUDIO };
