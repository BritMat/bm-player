/**
 * The Tools tab's video and sound tools (v3.67.0).
 *
 * Most are one job for the app's own mpv (main/tools-service.js): a file is
 * dropped or chosen, mpv says what is in it, the options are set, and the
 * result is written next to the file under a new name, or where you choose.
 * A bar shows how far it has got; it can be stopped. Subtitles to a file use
 * whisper.cpp, through the same service. The waveform and the tone are made
 * in the page, and the screen recorder records in the page what the app
 * lets it capture.
 */
import { h, field, row, input, select, check, buttons, drop, status, progress, fmtBytes, fmtTime, parseTime, facts, save, baseName, canvasBlob } from './ui.js';

// one listener each for the whole tab: the jobs' progress and ends, by id
const jobs = new Map();
let wired = false;
function wire (api) {
  if (wired || !api?.tools) return;
  wired = true;
  api.tools.onProgress(d => jobs.get(d.id)?.progress(d));
  api.tools.onDone(d => { const j = jobs.get(d.id); jobs.delete(d.id); j?.done(d); });
}
let capsP = null;
const caps = api => capsP || (capsP = api.tools.caps().then(c => c?.error ? { ovc: [], oac: [] } : c));

const describe = i => [i.duration ? fmtTime(i.duration) : '', i.video && i.w ? i.w + '×' + i.h : '', i.video && i.fps ? Math.round(i.fps * 100) / 100 + ' fps' : '',
  [i.video ? shortCodec(i.vcodec) : '', i.audio ? shortCodec(i.acodec) : ''].filter(Boolean).join(', ') || (i.video || i.audio ? '' : 'nothing mpv can play')].filter(Boolean).join(' · ');
function shortCodec (c) { c = String(c || ''); const k = /(H\.264|H\.265|HEVC|VP9|VP8|AV1|GIF|ProRes|Theora|MJPEG|MPEG-4|MPEG-2|PNG|FLAC|Opus|Vorbis|AAC|MP3|ALAC|PCM)/i.exec(c); if (k) return k[1]; const m = /^(\S+?)(?: \/|$)/.exec(c); return (m ? m[1] : c).slice(0, 24); }

/**
 * A media tool: the file, its options, where it goes, Start, the bar and the result.
 * cfg: { kind, accept, drop, options(state, info) -> [elements], job(state, info) -> {...}, outKind, video: needs a picture, audio: needs sound, trim, startLabel }
 */
function mediaTool (p, ctx, cfg) {
  const api = ctx.api; wire(api);
  const st = { file: '', info: null, running: null, token: null };
  const say = status(), bar = progress();
  const opts = h('div', { class: 'tl-opts', hidden: true });
  const info = h('p', { class: 'tl-info' });
  const result = h('div', { class: 'tl-result', hidden: true });
  const where = select([['next', 'Next to the file'], ['choose', 'Choose where…']], 'next');
  const t0 = input('', { placeholder: '0:00' }), t1 = input('', { placeholder: 'the end' });
  const trim = cfg.trim ? row(field('From', t0, 'mm:ss, or empty for the start'), field('To', t1, 'mm:ss, or empty for the end')) : null;
  const go = h('button', { type: 'button', class: 'dash-action-btn tl-primary', text: cfg.startLabel || 'Start' });
  const stop = h('button', { type: 'button', class: 'dash-action-btn st-quiet', text: 'Stop', hidden: true });
  const zone = drop({ accept: cfg.accept || 'video/*,audio/*,.mkv,.flac,.opus,.m4a,.ts,.webm,.mov,.avi,.wmv', label: cfg.drop || 'Drop a video or a song here', onFiles: async ([f]) => {
    result.hidden = true; say.say('');
    const pathOnDisk = ctx.pathOf(f);
    if (!pathOnDisk) { say.say('The app cannot reach this file where it is. Save it to a folder first.', 'bad'); return; }
    st.file = pathOnDisk; st.name = f.name; info.textContent = 'Reading it…';
    const i = await api.tools.probe(pathOnDisk);
    if (st.file !== pathOnDisk) return;
    if (i?.error) { info.textContent = ''; say.say('mpv could not read it: ' + i.error, 'bad'); opts.hidden = true; return; }
    st.info = i; info.textContent = describe(i);
    if (cfg.video && !i.video) { say.say('There is no picture in this file.', 'bad'); opts.hidden = true; return; }
    if (cfg.audio && !i.audio) { say.say('There is no sound in this file.', 'bad'); opts.hidden = true; return; }
    if (trim && i.duration) t1.placeholder = fmtTime(i.duration);
    opts.innerHTML = '';
    opts.append(...(await cfg.options?.(st, i) || []).filter(Boolean));
    if (trim) opts.append(trim);
    opts.append(field('Where it goes', where), h('div', { class: 'tl-btns' }, go, stop));
    opts.hidden = false;
  } });
  go.addEventListener('click', async () => {
    if (!st.file || st.running) return;
    const a = parseTime(t0.value), b = parseTime(t1.value);
    if (trim && ((t0.value && !(a >= 0)) || (t1.value && !(b > 0)))) { say.say('A time is written as 1:30, or 90 for ninety seconds.', 'bad'); return; }
    if (trim && a >= 0 && b > 0 && b <= a) { say.say('"To" comes after "From".', 'bad'); return; }
    const job = { ...cfg.job(st, st.info), kind: cfg.kind, file: st.file, start: a > 0 ? a : 0, end: b > 0 ? b : 0, duration: st.info?.duration || 0 };
    if (cfg.maxLength && (job.end || st.info.duration) - job.start > cfg.maxLength) { say.say(cfg.tooLong, 'bad'); return; }
    if (where.value === 'choose') {
      const pick = cfg.kind === 'frames' ? await api.tools.pickDir() : await api.tools.pickOut(baseName(st.name) + '.' + (cfg.ext?.(job) || 'mp4'), cfg.outKind || cfg.kind);
      if (!pick || pick.error) return;
      job.token = pick.token;
    }
    const r = await api.tools.run(job);
    if (r?.error) { say.say(r.error, 'bad'); return; }
    st.running = r.id; go.disabled = true; stop.hidden = false; result.hidden = true;
    say.say(r.waiting ? 'Waiting for the tool before it to finish…' : '');
    bar.set(0, r.waiting ? 'Waiting' : 'Starting');
    const began = Date.now();
    jobs.set(r.id, {
      progress: d => {
        if (d.fetching) { bar.set(d.total ? d.got / d.total * 100 : 0, d.what ? 'Fetching ' + d.what + (d.total ? ', ' + fmtBytes(d.got) + ' of ' + fmtBytes(d.total) : '') : 'Fetching'); return; }
        const pct = d.pct || 0, secs = (Date.now() - began) / 1000, left = pct > 2 ? secs * (100 - pct) / pct : 0;
        bar.set(pct, Math.round(pct) + '%' + (d.d ? ' · ' + fmtTime(d.t) + ' of ' + fmtTime(d.d) : '') + (left > 3 ? ' · about ' + fmtTime(left) + ' left' : '') + (d.lines ? ' · ' + d.lines + ' lines' : ''));
      },
      done: d => {
        st.running = null; go.disabled = false; stop.hidden = true; bar.done();
        if (d.cancelled) { say.say('Stopped. Nothing was kept.'); return; }
        if (!d.ok) { say.say('It did not work: ' + (d.error || 'mpv stopped'), 'bad'); return; }
        say.say('Done in ' + fmtTime((Date.now() - began) / 1000) + '.', 'ok');
        const name = d.out.split(/[\\/]/).pop();
        result.innerHTML = '';
        result.append(h('p', { class: 'tl-result-name' }, h('b', { text: name }), ' · ' + (d.count ? d.count + ' pictures, ' : '') + (d.lines ? d.lines + ' lines, ' : '') + fmtBytes(d.size || 0)),
          buttons(['Show in its folder', () => api.tools.reveal(d.out)], cfg.playable !== false && !d.count ? ['Play it here', () => ctx.openFile(d.out)] : null));
        result.hidden = false;
      },
    });
  });
  stop.addEventListener('click', () => { if (st.running) api.tools.cancel(st.running); });
  p.append(zone, info, opts, say, bar, result);
  if (cfg.note) p.append(h('p', { class: 'tl-note', text: cfg.note }));
  return () => {};   // a job goes on when the tool is left; its result is in its folder
}

// ── the choices, shared ────────────────────────────────────────────
const QUALITY = [['smaller', 'Smaller file'], ['balanced', 'Balanced'], ['better', 'Better picture']];
const HEIGHTS = [['0', 'The same'], ['2160', '2160p (4K)'], ['1440', '1440p'], ['1080', '1080p'], ['720', '720p'], ['480', '480p'], ['360', '360p']];
const FPS = [['0', 'The same'], ['60', '60'], ['30', '30'], ['25', '25'], ['24', '24']];
const AFORMATS = [['mp3', 'MP3'], ['m4a', 'M4A (AAC)'], ['opus', 'Opus'], ['ogg', 'Ogg Vorbis'], ['flac', 'FLAC (lossless)'], ['wav', 'WAV (lossless)']];
const RATES = [['96', '96 kbps'], ['128', '128 kbps'], ['160', '160 kbps'], ['192', '192 kbps'], ['256', '256 kbps'], ['320', '320 kbps']];
const lossless = f => f === 'flac' || f === 'wav';
const extOf = n => String(n || '').split('.').pop().toLowerCase();
const sameFormat = name => ({ mp3: 'mp3', m4a: 'm4a', aac: 'm4a', opus: 'opus', ogg: 'ogg', flac: 'flac', wav: 'wav' }[extOf(name)] || 'mp3');

export function convertVideo (p, ctx) {
  const fmt = select([['mp4', 'MP4'], ['mkv', 'MKV'], ['webm', 'WebM'], ['mov', 'MOV']], 'mp4');
  const codec = select([], 'h264'), q = select(QUALITY, 'balanced'), size = select(HEIGHTS, '0'), fps = select(FPS, '0');
  const snd = select([['aac', 'AAC'], ['opus', 'Opus'], ['mp3', 'MP3'], ['none', 'No sound']], 'aac');
  const CODECS = { mp4: ['h264', 'h265', 'av1'], mkv: ['h264', 'h265', 'vp9', 'av1'], webm: ['vp9', 'av1'], mov: ['h264', 'h265'] };
  const NAMES = { h264: 'H.264 (plays everywhere)', h265: 'H.265 (smaller, newer players)', vp9: 'VP9', av1: 'AV1 (smallest, slow to make)' };
  const ENC = { h264: ['libx264'], h265: ['libx265'], vp9: ['libvpx-vp9'], av1: ['libsvtav1', 'libaom-av1'] };
  return mediaTool(p, ctx, {
    kind: 'video', video: true, outKind: 'video',
    options: async () => {
      const c = await caps(ctx.api);
      const fill = () => {
        const have = CODECS[fmt.value].filter(k => ENC[k].some(e => c.ovc.includes(e)));
        const was = codec.value; codec.innerHTML = '';
        for (const k of have) codec.append(h('option', { value: k, text: NAMES[k] }));
        codec.value = have.includes(was) ? was : have[0] || '';
        if (fmt.value === 'webm' && !['opus', 'none'].includes(snd.value)) snd.value = 'opus';
      };
      fmt.onchange = fill; fill();
      return [row(field('Format', fmt), field('Video codec', codec)), row(field('Quality', q), field('Picture size', size, 'Never made bigger than it is')), row(field('Frames a second', fps), field('Sound', snd))];
    },
    ext: () => fmt.value,
    job: () => ({ format: fmt.value, codec: codec.value, quality: q.value, height: +size.value, fps: +fps.value, audio: snd.value, label: 'converted' }),
    note: 'H.264 in MP4 plays on nearly everything. A converted video is made again from the picture, so it takes a while: a minute of 1080p takes about a minute here, less with a smaller size.',
  });
}

export function compressVideo (p, ctx) {
  const how = select([['send', 'For sending: 720p, small'], ['lighter', 'Lighter: 1080p, a little smaller'], ['smallest', 'Smallest: 480p']], 'send');
  const P = { send: { height: 720, quality: 'smaller' }, lighter: { height: 1080, quality: 'balanced' }, smallest: { height: 480, quality: 'smaller' } };
  return mediaTool(p, ctx, {
    kind: 'video', video: true, outKind: 'video', ext: () => 'mp4',
    options: () => [field('How small', how)],
    job: () => ({ format: 'mp4', codec: 'h264', fps: 0, audio: 'aac', abitrate: 128, label: 'smaller', ...P[how.value] }),
    note: 'MP4 with H.264, which every phone and chat app plays.',
  });
}

export function trimVideo (p, ctx) {
  return mediaTool(p, ctx, {
    kind: 'video', video: true, outKind: 'video', trim: true, ext: () => 'mp4', startLabel: 'Cut',
    job: () => ({ format: 'mp4', codec: 'h264', quality: 'better', height: 0, fps: 0, audio: 'aac', abitrate: 192, label: 'cut' }),
    note: 'The part is made again as H.264 at a high quality, so the cut lands on the exact second.',
  });
}

export function muteVideo (p, ctx) {
  return mediaTool(p, ctx, {
    kind: 'video', video: true, outKind: 'video', ext: () => 'mp4', startLabel: 'Take the sound off',
    job: () => ({ format: 'mp4', codec: 'h264', quality: 'better', height: 0, fps: 0, audio: 'none', label: 'no sound' }),
  });
}

function audioOpts (st, defaults = {}) {
  const fmt = select(AFORMATS, defaults.format || 'mp3'), rate = select(RATES, defaults.bitrate || '192');
  const rateF = field('Bitrate', rate);
  const sync = () => { rateF.hidden = lossless(fmt.value); };
  fmt.onchange = sync; sync();
  st.ui = { fmt, rate };
  return [row(field('Format', fmt), rateF)];
}
const audioJob = (st, extra = {}) => ({ format: st.ui.fmt.value, bitrate: +st.ui.rate.value, ...extra });

export function extractAudio (p, ctx) {
  return mediaTool(p, ctx, {
    kind: 'audio', video: true, audio: true, outKind: 'audio', drop: 'Drop a video here', trim: true,
    options: st => audioOpts(st), ext: j => j.format === 'm4a' ? 'm4a' : j.format, job: st => audioJob(st),
  });
}

export function convertAudio (p, ctx) {
  const sr = select([['0', 'The same'], ['44100', '44.1 kHz'], ['48000', '48 kHz'], ['96000', '96 kHz'], ['32000', '32 kHz'], ['22050', '22 kHz']], '0');
  const mono = check('Mono (one channel)');
  return mediaTool(p, ctx, {
    kind: 'audio', audio: true, outKind: 'audio', drop: 'Drop a song or recording here',
    options: st => [...audioOpts(st), row(field('Sample rate', sr), h('div', { class: 'tl-field' }, mono))], ext: j => j.format,
    job: st => audioJob(st, { rate: +sr.value, mono: mono.input.checked, label: 'converted' }),
  });
}

export function trimAudio (p, ctx) {
  const fin = select([['0', 'None'], ['1', '1 second'], ['2', '2 seconds'], ['3', '3 seconds'], ['5', '5 seconds']], '0');
  const fout = select([['0', 'None'], ['1', '1 second'], ['2', '2 seconds'], ['3', '3 seconds'], ['5', '5 seconds']], '0');
  return mediaTool(p, ctx, {
    kind: 'audio', audio: true, outKind: 'audio', drop: 'Drop a song or recording here', trim: true, startLabel: 'Trim',
    options: st => [...audioOpts(st, { format: sameFormat(st.name) }), row(field('Fade in', fin), field('Fade out', fout))], ext: j => j.format,
    job: st => audioJob(st, { fadeIn: +fin.value, fadeOut: +fout.value, label: 'trimmed' }),
  });
}

export function normalizeAudio (p, ctx) {
  return mediaTool(p, ctx, {
    kind: 'audio', audio: true, outKind: 'audio', drop: 'Drop a song or recording here', startLabel: 'Even it out',
    options: st => audioOpts(st, { format: sameFormat(st.name) }), ext: j => j.format,
    job: st => audioJob(st, { normalize: true, label: 'even' }),
    note: 'FFmpeg\'s loudnorm brings it to -16 LUFS with peaks under -1.5 dB, as podcasts and spoken word are mastered. Songs are usually louder than that already.',
  });
}

export function videoGif (p, ctx) {
  const fps = select([['10', '10'], ['12', '12'], ['15', '15'], ['20', '20'], ['25', '25']], '15');
  const w = select([['320', '320 pixels'], ['480', '480 pixels'], ['640', '640 pixels'], ['800', '800 pixels']], '480');
  return mediaTool(p, ctx, {
    kind: 'gif', video: true, outKind: 'gif', trim: true, playable: false, ext: () => 'gif', startLabel: 'Make the GIF', maxLength: 30, tooLong: 'A GIF is best kept under 30 seconds. Set "From" and "To" closer together.',
    options: () => [row(field('Width', w), field('Frames a second', fps))],
    job: () => ({ fps: +fps.value, width: +w.value }),
    note: 'Its colours are worked out from the clip itself, so it looks right with 256 of them.',
  });
}

export function videoFrames (p, ctx) {
  const every = select([['1', 'Every second'], ['5', 'Every 5 seconds'], ['10', 'Every 10 seconds'], ['30', 'Every 30 seconds'], ['60', 'Every minute']], '10');
  const fmt = select([['jpg', 'JPG'], ['png', 'PNG (larger, exact)']], 'jpg');
  const w = select([['0', 'The video\'s own'], ['1920', '1920 wide'], ['1280', '1280 wide'], ['640', '640 wide']], '0');
  return mediaTool(p, ctx, {
    kind: 'frames', video: true, trim: true, playable: false, startLabel: 'Save frames',
    options: () => [row(field('How often', every), field('Format', fmt)), field('Size', w)],
    job: () => ({ every: +every.value, format: fmt.value, width: +w.value }),
    note: 'The pictures go into a new folder next to the video, or in the folder you choose.',
  });
}

export function subsFile (p, ctx) {
  const model = select([['tiny', 'Tiny: fastest (75 MB)'], ['base', 'Base: better (142 MB)'], ['small', 'Small: best, slower (466 MB)']], 'base');
  const lang = select([['auto', 'Find it from the sound'], ['en', 'English'], ['es', 'Spanish'], ['fr', 'French'], ['de', 'German'], ['it', 'Italian'], ['pt', 'Portuguese'], ['nl', 'Dutch'], ['pl', 'Polish'], ['ga', 'Irish'], ['hi', 'Hindi'], ['ml', 'Malayalam'], ['ta', 'Tamil'], ['ar', 'Arabic'], ['ja', 'Japanese'], ['ko', 'Korean'], ['zh', 'Chinese'], ['ru', 'Russian'], ['tr', 'Turkish']], 'auto');
  const tr = check('Translate the words into English');
  return mediaTool(p, ctx, {
    kind: 'subs', audio: true, outKind: 'subs', playable: false, ext: () => 'srt', startLabel: 'Write the subtitles',
    options: () => [row(field('Model', model), field('Language spoken', lang)), h('div', { class: 'tl-field' }, tr)],
    job: () => ({ model: model.value, lang: lang.value, translate: tr.input.checked }),
    note: 'whisper.cpp writes the words on this computer; nothing is sent. The first time, it and the model are fetched from their own pages. The .srt goes next to the film with the same name, so BM Player and other players load it with the film.',
  });
}

export function mediaInfo (p, ctx) {
  const out = h('div');
  const zone = drop({ accept: 'video/*,audio/*,.mkv,.flac,.opus,.m4a,.ts,.webm,.mov,.avi', label: 'Drop a video or a song here', onFiles: async ([f]) => {
    out.innerHTML = '';
    const pth = ctx.pathOf(f);
    if (!pth) { out.append(h('p', { class: 'tl-status bad', text: 'The app cannot reach this file where it is.' })); return; }
    const i = await ctx.api.tools.probe(pth);
    if (i?.error) { out.append(h('p', { class: 'tl-status bad', text: 'mpv could not read it: ' + i.error })); return; }
    out.append(facts([['File', f.name], ['Size', fmtBytes(f.size)], ['Length', i.duration ? fmtTime(i.duration) : 'not known'],
      i.video ? ['Picture', i.w + ' × ' + i.h] : ['Picture', 'none'], i.video && i.fps ? ['Frames a second', Math.round(i.fps * 1000) / 1000] : null,
      i.video ? ['Video codec', i.vcodec] : null, ['Sound', i.audio ? i.acodec : 'none'],
      i.duration && f.size ? ['Bitrate, all in', Math.round(f.size * 8 / i.duration / 1000) + ' kbps'] : null]));
  } });
  p.append(zone, out);
}

// ── made in the page ───────────────────────────────────────────────

export function screenRecord (p, ctx) {
  const api = ctx.api;
  const list = h('div', { class: 'tl-screens' });
  const snd = check('With the computer\'s sound', true);
  const say = status(), clock = h('span', { class: 'tl-clock' });
  let chosen = null, rec = null, stream = null, chunks = [], t0 = 0, tick = 0;
  const go = h('button', { type: 'button', class: 'dash-action-btn tl-primary', text: 'Record', disabled: true });
  const load = async () => {
    list.innerHTML = '';
    const srcs = await api.tools.screenSources();
    if (!Array.isArray(srcs)) { say.say('The screens could not be listed: ' + (srcs?.error || ''), 'bad'); return; }
    for (const s of srcs) {
      const b = h('button', { type: 'button', class: 'tl-screen', title: s.name }, s.thumb ? h('img', { src: s.thumb, alt: '' }) : null, h('span', { text: s.name }));
      b.onclick = () => { chosen = s.id; for (const x of list.children) x.classList.toggle('on', x === b); go.disabled = false; };
      list.append(b);
    }
  };
  const stopAll = () => { try { rec?.state !== 'inactive' && rec?.stop(); } catch (_) {} for (const t of stream?.getTracks() || []) t.stop(); clearInterval(tick); };
  go.onclick = async () => {
    if (rec && rec.state === 'recording') { rec.stop(); return; }
    if (!chosen) return;
    try {
      await api.tools.screenPick(chosen);
      stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: snd.input.checked });
    } catch (e) { say.say('It could not start: ' + e.message, 'bad'); return; }
    const type = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t));
    rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 8e6 });
    chunks = [];
    rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = async () => {
      clearInterval(tick); for (const t of stream.getTracks()) t.stop();
      go.textContent = 'Record'; clock.textContent = '';
      const blob = new Blob(chunks, { type: 'video/webm' });
      say.say('Recorded ' + fmtTime((Date.now() - t0) / 1000) + ', ' + fmtBytes(blob.size) + '.', 'ok');
      const d = new Date(), stamp = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') + ' ' + String(d.getHours()).padStart(2, '0') + '.' + String(d.getMinutes()).padStart(2, '0');
      await save('Screen recording ' + stamp + '.webm', blob, ctx, [{ name: 'WebM video', extensions: ['webm'] }]);
    };
    stream.getVideoTracks()[0]?.addEventListener('ended', () => { if (rec.state === 'recording') rec.stop(); });
    rec.start(1000); t0 = Date.now(); go.textContent = 'Stop recording';
    tick = setInterval(() => { clock.textContent = '● ' + fmtTime((Date.now() - t0) / 1000); }, 500);
    say.say('');
  };
  p.append(field('What to record', list), h('div', { class: 'tl-field' }, snd), h('div', { class: 'tl-btns' }, go, h('button', { type: 'button', class: 'dash-action-btn st-quiet', text: 'Look again', onclick: load }), clock), say,
    h('p', { class: 'tl-note', text: 'Saved as WebM. "Convert a video" makes it an MP4 if you need one. On Windows the sound is what the computer plays; on a Mac only the picture is recorded.' }));
  load();
  return stopAll;
}

export function waveform (p, ctx) {
  const c = h('canvas', { class: 'tl-canvas', width: 1600, height: 360 });
  const colour = input('#5b8cff', { type: 'color' }), bg = select([['dark', 'Dark'], ['light', 'Light'], ['clear', 'See-through']], 'dark');
  const say = status();
  let peaks = null, name = 'waveform';
  const draw = () => {
    const g = c.getContext('2d'), W = c.width, H = c.height;
    g.clearRect(0, 0, W, H);
    if (bg.value !== 'clear') { g.fillStyle = bg.value === 'dark' ? '#121419' : '#f4f5f7'; g.fillRect(0, 0, W, H); }
    if (!peaks) return;
    g.fillStyle = colour.value;
    const n = peaks.length / 2;
    for (let i = 0; i < n; i++) { const lo = peaks[i * 2], hi = peaks[i * 2 + 1], x = i / n * W; g.fillRect(x, H / 2 - hi * H * 0.46, Math.max(1, W / n - 0.6), Math.max(1, (hi - lo) * H * 0.46)); }
  };
  const zone = drop({ accept: 'audio/*,video/*,.flac,.opus,.m4a', label: 'Drop a song or recording here', onFiles: async ([f]) => {
    if (f.size > 500 * 1048576) { say.say('This file is too big to draw here (over 500 MB).', 'bad'); return; }
    say.say('Reading it…'); name = baseName(f.name);
    try {
      const ac = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(1, 1, 44100);
      const buf = await ac.decodeAudioData(await f.arrayBuffer());
      const ch = buf.getChannelData(0), n = 1600, step = Math.floor(ch.length / n) || 1;
      peaks = new Float32Array(n * 2);
      for (let i = 0; i < n; i++) { let lo = 0, hi = 0; for (let k = i * step, e = Math.min(ch.length, k + step); k < e; k++) { const v = ch[k]; if (v < lo) lo = v; else if (v > hi) hi = v; } peaks[i * 2] = lo; peaks[i * 2 + 1] = hi; }
      say.say(fmtTime(buf.duration) + ', ' + buf.sampleRate / 1000 + ' kHz.', 'ok'); draw();
    } catch (e) { say.say('It could not be read here: ' + e.message, 'bad'); }
  } });
  colour.oninput = draw; bg.onchange = draw;
  p.append(zone, row(field('Colour', colour), field('Background', bg)), c, say, buttons(['Save PNG', async () => { if (!peaks) return; await save(name + ' waveform.png', await canvasBlob(c), ctx); }, { primary: true }]));
  draw();
}

/** 16-bit WAV from samples (mono). */
export function wav (samples, rate) {
  const b = new ArrayBuffer(44 + samples.length * 2), v = new DataView(b);
  const s = (o, str) => { for (let i = 0; i < str.length; i++) v.setUint8(o + i, str.charCodeAt(i)); };
  s(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); s(8, 'WAVE'); s(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); s(36, 'data'); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 32767, true);
  return new Uint8Array(b);
}
/** A tone as samples: sine, square, sawtooth, triangle, white or pink noise, or a sweep. */
export function toneSamples ({ kind = 'sine', f0 = 440, f1 = 880, secs = 3, db = -12, rate = 44100 }) {
  const n = Math.max(1, Math.round(secs * rate)), out = new Float32Array(n), a = Math.pow(10, db / 20);
  let ph = 0, b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, seed = 1;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 1073741823.5 - 1; };
  const fade = Math.min(0.01 * rate, n / 4);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const f = kind === 'sweep' ? f0 * Math.pow(f1 / f0, t / secs) : f0;
    ph += f / rate; ph -= Math.floor(ph);
    let v;
    if (kind === 'square') v = ph < 0.5 ? 1 : -1;
    else if (kind === 'sawtooth') v = 2 * ph - 1;
    else if (kind === 'triangle') v = 1 - 4 * Math.abs(ph - 0.5);
    else if (kind === 'white') v = rnd();
    else if (kind === 'pink') { const w = rnd(); b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852; b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898; v = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11; b6 = w * 0.115926; }
    else v = Math.sin(2 * Math.PI * ph);
    const env = Math.min(1, i / fade, (n - 1 - i) / fade);
    out[i] = v * a * env;
  }
  return out;
}

export function tone (p, ctx) {
  const kind = select([['sine', 'Sine'], ['square', 'Square'], ['sawtooth', 'Saw'], ['triangle', 'Triangle'], ['sweep', 'Sweep (rising)'], ['white', 'White noise'], ['pink', 'Pink noise']], 'sine');
  const f0 = input('440', { type: 'number', min: 10, max: 22000 }), f1 = input('20000', { type: 'number', min: 10, max: 22000 });
  const secs = input('3', { type: 'number', min: 0.1, max: 600, step: 0.1 }), db = select([['-6', '-6 dB'], ['-12', '-12 dB'], ['-18', '-18 dB'], ['-24', '-24 dB']], '-12');
  const f1F = field('To (Hz)', f1);
  const sync = () => { f1F.hidden = kind.value !== 'sweep'; f0.disabled = /noise|white|pink/.test(kind.value); };
  kind.onchange = sync; sync();
  let src = null, ac = null;
  const make = () => toneSamples({ kind: kind.value, f0: Math.max(10, +f0.value || 440), f1: Math.max(10, +f1.value || 880), secs: Math.max(0.1, Math.min(600, +secs.value || 3)), db: +db.value });
  const play = () => {
    stopIt();
    ac = ac || new AudioContext();
    const s = make(), b = ac.createBuffer(1, s.length, 44100); b.copyToChannel(s, 0);
    src = ac.createBufferSource(); src.buffer = b; src.connect(ac.destination); src.start();
  };
  const stopIt = () => { try { src?.stop(); } catch (_) {} src = null; };
  const fname = () => { const k = kind.value; if (k === 'white' || k === 'pink') return k + ' noise.wav'; if (k === 'sweep') return 'sweep ' + f0.value + '-' + f1.value + ' Hz.wav'; return k + ' ' + f0.value + ' Hz.wav'; };
  p.append(row(field('Kind', kind), field('Level', db)), row(field('Frequency (Hz)', f0), f1F), field('Seconds', secs),
    buttons(['Play', play, { primary: true }], ['Stop', stopIt], ['Save WAV', () => save(fname(), wav(make(), 44100), ctx)]),
    h('p', { class: 'tl-note', text: 'Start quietly: a tone at -6 dB is loud in headphones.' }));
  return () => { stopIt(); ac?.close?.(); };
}
