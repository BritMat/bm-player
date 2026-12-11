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
 *
 * v3.70.0: a song changed, a video cropped, turned or sped up, files joined,
 * a sheet of stills and the silences taken out, all in mpv; and the camera,
 * in the page, so it also works on the phone.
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

// v3.70.0: a phone's video by the size it plays at, upright
const upright = i => i.rotate === 90 || i.rotate === 270 ? [i.h, i.w] : [i.w, i.h];
const describe = i => [i.duration ? fmtTime(i.duration) : '', i.video && i.w ? upright(i).join('×') : '', i.video && i.fps ? Math.round(i.fps * 100) / 100 + ' fps' : '',
  [i.video ? shortCodec(i.vcodec) : '', i.audio ? shortCodec(i.acodec) : ''].filter(Boolean).join(', ') || (i.video || i.audio ? '' : 'nothing mpv can play')].filter(Boolean).join(' · ');
function shortCodec (c) { c = String(c || ''); const k = /(H\.264|H\.265|HEVC|VP9|VP8|AV1|GIF|ProRes|Theora|MJPEG|MPEG-4|MPEG-2|PNG|FLAC|Opus|Vorbis|AAC|MP3|ALAC|PCM)/i.exec(c); if (k) return k[1]; const m = /^(\S+?)(?: \/|$)/.exec(c); return (m ? m[1] : c).slice(0, 24); }

/**
 * Runs a job and shows how it goes: the bar, Stop, how long it took, and the result with a way to its
 * folder and to play it. ui: { say, bar, result, go, stop }. o.playable: false for a result the app does not play.
 */
function jobRunner (ctx, ui, o = {}) {
  const api = ctx.api; wire(api);
  let running = null;
  ui.stop.addEventListener('click', () => { if (running) api.tools.cancel(running); });
  return {
    get running () { return running; },
    async start (job) {
      const r = await api.tools.run(job);
      if (r?.error) { ui.say.say(r.error, 'bad'); return false; }
      running = r.id; ui.go.disabled = true; ui.stop.hidden = false; ui.result.hidden = true;
      ui.say.say(r.waiting ? 'Waiting for the tool before it to finish…' : '');
      ui.bar.set(0, r.waiting ? 'Waiting' : 'Starting');
      const began = Date.now();
      jobs.set(r.id, {
        progress: d => {
          if (d.fetching) { ui.bar.set(d.total ? d.got / d.total * 100 : 0, d.what ? 'Fetching ' + d.what + (d.total ? ', ' + fmtBytes(d.got) + ' of ' + fmtBytes(d.total) : '') : 'Fetching'); return; }
          const pct = d.pct || 0, secs = (Date.now() - began) / 1000, left = pct > 2 ? secs * (100 - pct) / pct : 0;
          ui.bar.set(pct, (d.step === 'listening' ? 'Listening for the quiet stretches · ' : '') + Math.round(pct) + '%' + (d.d ? ' · ' + fmtTime(d.t) + ' of ' + fmtTime(d.d) : '') + (left > 3 ? ' · about ' + fmtTime(left) + ' left' : '') + (d.lines ? ' · ' + d.lines + ' lines' : ''));
        },
        done: d => {
          running = null; ui.go.disabled = false; ui.stop.hidden = true; ui.bar.done();
          if (d.cancelled) { ui.say.say('Stopped. Nothing was kept.'); return; }
          if (d.none) { ui.say.say(d.error.charAt(0).toUpperCase() + d.error.slice(1) + '.'); return; }
          if (!d.ok) { ui.say.say('It did not work: ' + (d.error || 'mpv stopped'), 'bad'); return; }
          ui.say.say('Done in ' + fmtTime((Date.now() - began) / 1000) + '.' + (d.cut ? ' ' + d.cut + (d.cut === 1 ? ' quiet stretch' : ' quiet stretches') + ' taken out, ' + fmtTime(d.saved) + ' in all.' : ''), 'ok');
          const name = d.out.split(/[\\/]/).pop();
          ui.result.innerHTML = '';
          ui.result.append(h('p', { class: 'tl-result-name' }, h('b', { text: name }), ' · ' + (d.count ? d.count + ' pictures, ' : '') + (d.lines ? d.lines + ' lines, ' : '') + fmtBytes(d.size || 0)),
            buttons(['Show in its folder', () => api.tools.reveal(d.out)], o.playable !== false && !d.count ? ['Play it here', () => ctx.openFile(d.out)] : null));
          ui.result.hidden = false;
        },
      });
      return true;
    },
  };
}

/**
 * A media tool: the file, its options, where it goes, Start, the bar and the result.
 * cfg: { kind, accept, drop, options(state, info) -> [elements], job(state, info) -> {...}, outKind (or a function of the job),
 * video: needs a picture, audio: needs sound, trim, startLabel, check(state, info) -> why it cannot start yet }
 */
function mediaTool (p, ctx, cfg) {
  const api = ctx.api;
  const st = { file: '', info: null, token: null };
  const say = status(), bar = progress();
  const opts = h('div', { class: 'tl-opts', hidden: true });
  const info = h('p', { class: 'tl-info' });
  const result = h('div', { class: 'tl-result', hidden: true });
  const where = select([['next', 'Next to the file'], ['choose', 'Choose where…']], 'next');
  const t0 = input('', { placeholder: '0:00' }), t1 = input('', { placeholder: 'the end' });
  const trim = cfg.trim ? row(field('From', t0, 'mm:ss, or empty for the start'), field('To', t1, 'mm:ss, or empty for the end')) : null;
  const go = h('button', { type: 'button', class: 'dash-action-btn tl-primary', text: cfg.startLabel || 'Start' });
  const stop = h('button', { type: 'button', class: 'dash-action-btn st-quiet', text: 'Stop', hidden: true });
  const runner = jobRunner(ctx, { say, bar, result, go, stop }, { playable: cfg.playable });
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
    if (!st.file || runner.running) return;
    const a = parseTime(t0.value), b = parseTime(t1.value);
    if (trim && ((t0.value && !(a >= 0)) || (t1.value && !(b > 0)))) { say.say('A time is written as 1:30, or 90 for ninety seconds.', 'bad'); return; }
    if (trim && a >= 0 && b > 0 && b <= a) { say.say('"To" comes after "From".', 'bad'); return; }
    const why = cfg.check?.(st, st.info);
    if (why) { say.say(why, 'bad'); return; }
    const job = { ...cfg.job(st, st.info), kind: cfg.kind, file: st.file, start: a > 0 ? a : 0, end: b > 0 ? b : 0, duration: st.info?.duration || 0 };
    if (cfg.maxLength && (job.end || st.info.duration) - job.start > cfg.maxLength) { say.say(cfg.tooLong, 'bad'); return; }
    if (where.value === 'choose') {
      const kind = typeof cfg.outKind === 'function' ? cfg.outKind(job) : cfg.outKind || cfg.kind;
      const pick = cfg.kind === 'frames' ? await api.tools.pickDir() : await api.tools.pickOut(baseName(st.name) + '.' + (cfg.ext?.(job) || 'mp4'), kind);
      if (!pick || pick.error) return;
      job.token = pick.token;
    }
    await runner.start(job);
  });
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
      i.video ? ['Picture', upright(i).join(' × ')] : ['Picture', 'none'], i.video && i.fps ? ['Frames a second', Math.round(i.fps * 1000) / 1000] : null,
      i.video ? ['Video codec', i.vcodec] : null, ['Sound', i.audio ? i.acodec : 'none'],
      i.duration && f.size ? ['Bitrate, all in', Math.round(f.size * 8 / i.duration / 1000) + ' kbps'] : null]));
  } });
  p.append(zone, out);
}

// ── v3.70.0: a song changed, a video's shape, joins, a sheet of stills, the silences out ──

const SPEEDS_SONG = [['0.5', 'Half speed'], ['0.75', '0.75×'], ['0.8', '0.8×'], ['0.9', '0.9×'], ['1', 'As it is'], ['1.1', '1.1×'], ['1.25', '1.25×'], ['1.5', '1.5×'], ['2', 'Twice as fast']];
const semitone = n => n === 0 ? 'As it is' : (n > 0 ? '+' : '−') + Math.abs(n) + (Math.abs(n) === 1 ? ' semitone' : ' semitones') + (Math.abs(n) === 12 ? ' (an octave)' : '');

export function changeSong (p, ctx) {
  const speed = select(SPEEDS_SONG, '1'), tempo = select(SPEEDS_SONG, '1');
  const key = select(Array.from({ length: 25 }, (_, i) => [String(i - 12), semitone(i - 12)]), '0');
  const vol = select([['-12', '−12 dB (much quieter)'], ['-6', '−6 dB (half as loud)'], ['-3', '−3 dB'], ['0', 'As it is'], ['3', '+3 dB'], ['6', '+6 dB'], ['9', '+9 dB'], ['12', '+12 dB']], '0');
  const back = check('Backwards');
  return mediaTool(p, ctx, {
    kind: 'audio', audio: true, outKind: 'audio', drop: 'Drop a song or recording here', trim: true, startLabel: 'Change it',
    options: st => [row(field('Speed', speed, 'The key goes up and down with it'), field('Key', key, 'The speed stays')), row(field('Tempo', tempo, 'The key stays'), field('Volume', vol, 'Lifted without clipping')),
      h('div', { class: 'tl-field' }, back), ...audioOpts(st, { format: sameFormat(st.name) })],
    ext: j => j.format,
    check: () => speed.value === '1' && tempo.value === '1' && key.value === '0' && vol.value === '0' && !back.input.checked ? 'Choose what to change first: the speed, key, tempo or volume, or backwards.' : '',
    job: st => audioJob(st, { speed: +speed.value, tempo: +tempo.value, pitch: +key.value, gain: +vol.value, reverse: back.input.checked, label: 'changed' }),
    note: 'Speed is a record played faster or slower: the key moves with it. Key and tempo each change one and keep the other, and sound cleanest within a few semitones or a quarter faster or slower. Backwards needs the whole song first, so its bar waits until the end.',
  });
}

export function videoShape (p, ctx) {
  const shape = select([['', 'As it is'], ['1:1', 'Square (1:1)'], ['9:16', 'Tall (9:16), for reels and stories'], ['4:5', 'Portrait (4:5)'], ['16:9', 'Wide (16:9)'], ['4:3', '4:3'], ['21:9', 'Cinema (21:9)']], '');
  const turn = select([['0', 'No'], ['90', 'A quarter turn to the right'], ['270', 'A quarter turn to the left'], ['180', 'Half a turn (upside down)']], '0');
  const flip = select([['', 'No'], ['h', 'Mirrored (left and right)'], ['v', 'Top to bottom']], '');
  const speed = select([['0.25', 'A quarter speed'], ['0.5', 'Half speed'], ['0.75', '0.75×'], ['1', 'As it is'], ['1.25', '1.25×'], ['1.5', '1.5×'], ['2', 'Twice as fast'], ['3', '3×'], ['4', '4×']], '1');
  const q = select(QUALITY, 'better');
  return mediaTool(p, ctx, {
    kind: 'video', video: true, outKind: 'video', drop: 'Drop a video here', trim: true, ext: () => 'mp4', startLabel: 'Make it',
    options: () => [row(field('Shape', shape, 'Cut from the middle of the picture'), field('Speed', speed, 'The sound keeps its key')), row(field('Turn', turn), field('Flip', flip)), field('Quality', q)],
    check: () => !shape.value && turn.value === '0' && !flip.value && speed.value === '1' ? 'Choose a shape, a turn, a flip or a speed first.' : '',
    job: (st, i) => ({ format: 'mp4', codec: 'h264', quality: q.value, height: 0, fps: 0, audio: i.audio ? 'aac' : 'none', abitrate: 192, crop: shape.value, turn: +turn.value, flip: flip.value, speed: +speed.value, rotate: i.rotate || 0, srcFps: i.fps || 30, label: 'edited' }),
    note: 'A phone\'s video is turned upright first, as it plays, and then cut and turned. Made again as H.264 in MP4.',
  });
}

export function contactSheet (p, ctx) {
  const grid = select([['3x3', '3 by 3 (9)'], ['4x4', '4 by 4 (16)'], ['4x6', '4 across, 6 down (24)'], ['5x5', '5 by 5 (25)'], ['6x6', '6 by 6 (36)'], ['5x8', '5 across, 8 down (40)']], '4x4');
  const w = select([['240', '240 pixels'], ['320', '320 pixels'], ['480', '480 pixels'], ['640', '640 pixels']], '320');
  const fmt = select([['jpg', 'JPG'], ['png', 'PNG (larger)']], 'jpg'), bg = select([['dark', 'Dark'], ['light', 'Light']], 'dark');
  return mediaTool(p, ctx, {
    kind: 'sheet', video: true, outKind: 'image', drop: 'Drop a video here', trim: true, playable: false, ext: () => fmt.value, startLabel: 'Make the sheet',
    options: () => [row(field('Stills', grid), field('Each still', w, 'Its width')), row(field('Format', fmt), field('Background', bg))],
    job: (st, i) => { const [c, r] = grid.value.split('x').map(Number); return { cols: c, rows: r, width: +w.value, format: fmt.value, bg: bg.value, rotate: i.rotate || 0 }; },
    note: 'The stills come from evenly spaced moments, and only those moments are read, so a long film takes seconds, not minutes.',
  });
}

export function removeSilence (p, ctx) {
  const lvl = select([['-60', 'Very quiet (−60 dB)'], ['-50', 'Quiet (−50 dB)'], ['-40', 'A quiet room (−40 dB)'], ['-30', 'A noisy room (−30 dB)']], '-50');
  const gap = select([['0.5', 'Half a second'], ['1', '1 second'], ['2', '2 seconds'], ['3', '3 seconds'], ['5', '5 seconds']], '1');
  const leave = select([['0', 'Nothing'], ['0.2', '0.2 seconds'], ['0.4', '0.4 seconds'], ['0.8', '0.8 seconds']], '0.4');
  const as = select([['audio', 'Only the sound'], ['video', 'The video, with its picture']], 'audio');
  return mediaTool(p, ctx, {
    kind: 'quiet', audio: true, drop: 'Drop a recording, a talk or a video here', startLabel: 'Take them out',
    outKind: j => j.as === 'video' ? 'video' : 'audio',
    options: (st, i) => {
      const asF = field('What to make', as), sound = h('div', { class: 'tl-opts' }, ...audioOpts(st, { format: i.video ? 'mp3' : sameFormat(st.name) }));
      asF.hidden = !i.video; if (!i.video) as.value = 'audio';
      as.onchange = () => { sound.hidden = as.value === 'video'; }; as.onchange();
      return [row(field('Quiet means under', lvl), field('Take out gaps longer than', gap)), row(field('Leave in each place', leave, 'So words do not run together'), asF), sound];
    },
    ext: j => j.as === 'video' ? 'mp4' : j.format,
    job: st => ({ ...audioJob(st), threshold: +lvl.value, minGap: +gap.value, leave: +leave.value, as: as.value, codec: 'h264', quality: 'balanced', audio: 'aac', abitrate: 160, label: 'no silences' }),
    note: 'It listens to the whole file first, then writes what is left. For a talk or a podcast, "Quiet" with gaps over a second usually suits; with a hum or a fan behind, try "A quiet room".',
  });
}

export function joinMedia (p, ctx) {
  const api = ctx.api;
  let items = [];
  const list = h('ol', { class: 'tl-list' }), info = h('p', { class: 'tl-info' });
  const say = status(), bar = progress(), result = h('div', { class: 'tl-result', hidden: true });
  const opts = h('div', { class: 'tl-opts', hidden: true });
  const mode = select([['video', 'One video'], ['audio', 'One song: the sound only']], 'video'), size = select([], ''), q = select(QUALITY, 'balanced');
  const st = {}, sound = h('div', { class: 'tl-opts' }, ...audioOpts(st));
  const modeF = field('What to make', mode), video = row(field('Picture size', size, 'Each is fitted to it, with black bars where its shape differs'), field('Quality', q));
  const where = select([['next', 'Next to the first file'], ['choose', 'Choose where…']], 'next');
  const go = h('button', { type: 'button', class: 'dash-action-btn tl-primary', text: 'Join them' });
  const stop = h('button', { type: 'button', class: 'dash-action-btn st-quiet', text: 'Stop', hidden: true });
  const runner = jobRunner(ctx, { say, bar, result, go, stop });
  let wasAll = false;
  const sync = () => {
    const vids = items.filter(x => x.info.video), allVideo = vids.length === items.length && items.length > 0;
    modeF.hidden = !allVideo;
    if (!allVideo) mode.value = 'audio';
    else if (!wasAll) mode.value = 'video';   // all videos now: one video, unless the sound alone is chosen after
    wasAll = allVideo;
    video.hidden = mode.value !== 'video'; sound.hidden = mode.value === 'video';
    const was = size.value; size.innerHTML = '';
    if (vids.length) {
      const [w, hh] = upright(vids[0].info), even = x => Math.max(2, Math.round(x / 2) * 2);
      const sizes = [[even(w) + 'x' + even(hh), 'As the first: ' + even(w) + ' × ' + even(hh)], ['1920x1080', '1920 × 1080 (wide)'], ['1280x720', '1280 × 720 (wide)'], ['1080x1920', '1080 × 1920 (tall)'], ['720x1280', '720 × 1280 (tall)'], ['1080x1080', '1080 × 1080 (square)']];
      for (const [v, l] of sizes.filter((x, i, a) => a.findIndex(y => y[0] === x[0]) === i)) size.append(h('option', { value: v, text: l }));
      if ([...size.options].some(o => o.value === was)) size.value = was;
    }
  };
  mode.onchange = sync;
  const draw = () => {
    list.innerHTML = '';
    items.forEach((it, i) => list.append(h('li', {}, h('span', { text: it.name + ' · ' + (it.info.duration ? fmtTime(it.info.duration) : 'length not known') + (it.info.video ? '' : ' · sound') }),
      h('button', { type: 'button', class: 'gm-x', title: 'Earlier', 'aria-label': 'Earlier', disabled: i === 0, onclick: () => { [items[i - 1], items[i]] = [items[i], items[i - 1]]; draw(); }, text: '↑' }),
      h('button', { type: 'button', class: 'gm-x', title: 'Later', 'aria-label': 'Later', disabled: i === items.length - 1, onclick: () => { [items[i + 1], items[i]] = [items[i], items[i + 1]]; draw(); }, text: '↓' }),
      h('button', { type: 'button', class: 'gm-x', title: 'Take it off', 'aria-label': 'Take it off', onclick: () => { items.splice(i, 1); draw(); }, text: '×' }))));
    const all = items.reduce((s, x) => s + (x.info.duration || 0), 0);
    info.textContent = items.length ? items.length + (items.length === 1 ? ' file, ' : ' files, ') + fmtTime(all) + ' in all.' + (items.length && items.some(x => !x.info.video) && items.some(x => x.info.video) ? ' Not all of them have a picture, so they are joined as one song.' : '') : '';
    opts.hidden = items.length < 2;
    sync();
  };
  const zone = drop({ accept: 'video/*,audio/*,.mkv,.flac,.opus,.m4a,.ts,.webm,.mov,.avi,.wmv', multiple: true, label: 'Drop the videos or songs here, in order', onFiles: async fs => {
    result.hidden = true; say.say('Reading them…');
    for (const f of fs) {
      const at = ctx.pathOf(f);
      if (!at) { say.say(f.name + ': the app cannot reach this file where it is.', 'bad'); continue; }
      const i = await api.tools.probe(at);
      if (i?.error || (!i.video && !i.audio)) { say.say(f.name + ': mpv could not read it.', 'bad'); continue; }
      items.push({ name: f.name, path: at, info: i });
    }
    if (/^Reading/.test(say.textContent)) say.say('');
    draw();
  } });
  go.addEventListener('click', async () => {
    if (items.length < 2 || runner.running) { if (items.length < 2) say.say('Two files or more are needed.', 'bad'); return; }
    const v = mode.value === 'video', first = items[0];
    const [w, hh] = (size.value || '1920x1080').split('x').map(Number);
    const fps = [24, 25, 30, 50, 60].reduce((b, x) => Math.abs(x - (first.info.fps || 30)) < Math.abs(b - (first.info.fps || 30)) ? x : b, 30);
    const job = { kind: 'join', files: items.map(x => x.path), durations: items.map(x => x.info.duration || 0), rotations: items.map(x => x.info.rotate || 0), mode: v ? 'video' : 'audio',
      w, h: hh, fps, quality: q.value, audio: items.some(x => x.info.audio) ? 'aac' : 'none', ...audioJob(st) };
    if (where.value === 'choose') {
      const pick = await api.tools.pickOut(baseName(first.name) + ' (joined).' + (v ? 'mp4' : st.ui.fmt.value), v ? 'video' : 'audio');
      if (!pick || pick.error) return;
      job.token = pick.token;
    }
    await runner.start(job);
  });
  opts.append(modeF, video, sound, field('Where it goes', where), h('div', { class: 'tl-btns' }, go, stop));
  p.append(zone, list, info, opts, say, bar, result,
    h('p', { class: 'tl-note', text: 'Drop more to add them at the end, and move them with the arrows. Videos are made again as one H.264 MP4 at the first one\'s frame rate; songs keep the format you choose.' }));
  draw();
  return () => {};
}

// ── made in the page ───────────────────────────────────────────────

/** Now, for a file's name: 2026-12-11 14.05. */
export const stamp = (d = new Date()) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') + ' ' + String(d.getHours()).padStart(2, '0') + '.' + String(d.getMinutes()).padStart(2, '0');
/** What a refused camera or microphone means, in words. */
export function deviceError (e, what) {
  const n = e?.name || '';
  if (n === 'NotAllowedError' || n === 'SecurityError') return 'The ' + what + ' was not allowed. Allow it for BM Player in the system\'s privacy settings, then try again.';
  if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'No ' + what + ' was found.';
  if (n === 'NotReadableError' || n === 'AbortError') return 'The ' + what + ' is in use by another app, or could not start.';
  return 'The ' + what + ' could not start: ' + (e?.message || e);
}
/** A recorder's type that this engine has, the first of those asked for, or its own. */
export const recType = list => list.find(t => { try { return MediaRecorder.isTypeSupported(t); } catch (_) { return false; } }) || '';
/** The extension for what a recorder made. */
export const recExt = (type, audio) => /mp4/.test(type) ? (audio ? 'm4a' : 'mp4') : /ogg/.test(type) ? 'ogg' : 'webm';

/**
 * The camera (v3.70.0): a photo, with a countdown if you like, or a video with the microphone's sound.
 * In the page, so it works on the phone too. The picture is mirrored here as a mirror would show it;
 * a photo follows what is shown, and a video is kept as the camera sees.
 */
export function webcam (p, ctx) {
  const view = h('video', { class: 'tl-cam mirror', autoplay: true, muted: true, playsinline: true });
  const count = h('div', { class: 'tl-cam-count', hidden: true });
  const wrap = h('div', { class: 'tl-cam-wrap', hidden: true }, view, count);
  const cams = select([['', 'The usual one']], ''), mirror = check('Mirror it, as a mirror does', true), sound = check('Record the sound too', true);
  const wait = select([['0', 'At once'], ['3', 'In 3 seconds'], ['10', 'In 10 seconds']], '0'), fmt = select([['jpg', 'JPG'], ['png', 'PNG']], 'jpg');
  const say = status(), clock = h('span', { class: 'tl-clock' });
  const on = h('button', { type: 'button', class: 'dash-action-btn tl-primary', text: 'Turn the camera on' });
  const snap = h('button', { type: 'button', class: 'dash-action-btn tl-primary', text: 'Take a photo', hidden: true });
  const rec = h('button', { type: 'button', class: 'dash-action-btn st-quiet', text: 'Record a video', hidden: true });
  let stream = null, mic = null, recorder = null, chunks = [], t0 = 0, tick = 0, timer = 0, gone = false;
  const tracksOff = s => { for (const t of s?.getTracks() || []) t.stop(); };
  const open = async () => {
    tracksOff(stream); stream = null;
    say.say('Asking for the camera…');
    try {
      const size = { width: { ideal: 1920 }, height: { ideal: 1080 } };
      stream = await navigator.mediaDevices.getUserMedia({ video: cams.value ? { ...size, deviceId: { exact: cams.value } } : size, audio: false });
    } catch (e) { say.say(deviceError(e, 'camera'), 'bad'); return; }
    if (gone) { tracksOff(stream); return; }
    view.srcObject = stream; wrap.hidden = false; snap.hidden = false; rec.hidden = false; on.hidden = true;
    const s = stream.getVideoTracks()[0]?.getSettings?.() || {};
    say.say(s.width ? s.width + ' × ' + s.height + (s.frameRate ? ', ' + Math.round(s.frameRate) + ' frames a second' : '') + '.' : '');
    try {   // the cameras' names are given once one is allowed
      const list = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput');
      const was = cams.value; cams.innerHTML = '';
      cams.append(h('option', { value: '', text: 'The usual one' }), ...list.map((d, i) => h('option', { value: d.deviceId, text: d.label || 'Camera ' + (i + 1) })));
      cams.value = was;
    } catch (_) {}
  };
  const photo = async () => {
    const w = view.videoWidth, hh = view.videoHeight;
    if (!w) return;
    const c = h('canvas', { width: w, height: hh }), g = c.getContext('2d');
    if (mirror.input.checked) { g.translate(w, 0); g.scale(-1, 1); }
    g.drawImage(view, 0, 0, w, hh);
    wrap.classList.add('flash'); setTimeout(() => wrap.classList.remove('flash'), 180);
    const blob = await canvasBlob(c, fmt.value === 'png' ? 'image/png' : 'image/jpeg', 0.92);
    say.say('A photo, ' + w + ' × ' + hh + ', ' + fmtBytes(blob.size) + '.', 'ok');
    await save('Photo ' + stamp() + '.' + fmt.value, blob, ctx);
  };
  snap.onclick = () => {
    clearInterval(timer);
    let n = +wait.value;
    if (!n) { photo(); return; }
    count.hidden = false; count.textContent = n;
    timer = setInterval(() => { n--; if (n > 0) { count.textContent = n; return; } clearInterval(timer); count.hidden = true; photo(); }, 1000);
  };
  const stopRec = () => { try { if (recorder?.state === 'recording') recorder.stop(); } catch (_) {} };
  rec.onclick = async () => {
    if (recorder?.state === 'recording') { stopRec(); return; }
    if (!stream) return;
    let all = stream;
    if (sound.input.checked) {
      try { mic = await navigator.mediaDevices.getUserMedia({ audio: true }); all = new MediaStream([...stream.getVideoTracks(), ...mic.getAudioTracks()]); }
      catch (e) { say.say(deviceError(e, 'microphone') + ' Recording the picture alone.', 'bad'); }
    }
    const type = recType(['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4']);
    try { recorder = new MediaRecorder(all, type ? { mimeType: type, videoBitsPerSecond: 6e6 } : { videoBitsPerSecond: 6e6 }); }
    catch (e) { say.say('This cannot record video here: ' + e.message, 'bad'); tracksOff(mic); mic = null; return; }
    chunks = [];
    recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    recorder.onstop = async () => {
      clearInterval(tick); tracksOff(mic); mic = null;
      rec.textContent = 'Record a video'; clock.textContent = ''; snap.disabled = false;
      if (gone) return;
      const kind = recorder.mimeType || type || 'video/webm', blob = new Blob(chunks, { type: kind });
      say.say('Recorded ' + fmtTime((Date.now() - t0) / 1000) + ', ' + fmtBytes(blob.size) + '.', 'ok');
      await save('Video ' + stamp() + '.' + recExt(kind, false), blob, ctx);
    };
    recorder.start(1000); t0 = Date.now();
    rec.textContent = 'Stop recording'; snap.disabled = true; say.say('');
    tick = setInterval(() => { clock.textContent = '● ' + fmtTime((Date.now() - t0) / 1000); }, 500);
  };
  on.onclick = open;
  cams.onchange = () => { if (stream && recorder?.state !== 'recording') open(); };
  mirror.input.onchange = () => view.classList.toggle('mirror', mirror.input.checked);
  p.append(on, wrap, h('div', { class: 'tl-btns' }, snap, rec, clock), say,
    row(field('Camera', cams), field('A photo is taken', wait), field('Photos as', fmt)), h('div', { class: 'tl-flags' }, mirror, sound),
    h('p', { class: 'tl-note', text: 'Nothing is sent anywhere: the photo or video is saved where you choose. A video is saved as WebM; "Convert a video" makes it an MP4 if you need one.' }));
  return () => { gone = true; clearInterval(timer); clearInterval(tick); stopRec(); tracksOff(stream); tracksOff(mic); stream = mic = null; };
}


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
      await save('Screen recording ' + stamp() + '.webm', blob, ctx, [{ name: 'WebM video', extensions: ['webm'] }]);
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
