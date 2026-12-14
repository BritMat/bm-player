/**
 * The Tools tab's sound tools made in the page (v3.70.0): a picture of a
 * song's frequencies, a voice recorder, a metronome, binaural beats and the
 * phone's tones. Nothing here needs mpv, so they work on the phone too, and
 * nothing is sent anywhere.
 *
 * Every sound they save is a WAV made here (pcm16), from the same numbers
 * they play, so what is saved is what was heard.
 */
import { h, field, row, input, select, check, buttons, drop, status, fmtBytes, fmtTime, save, baseName, canvasBlob } from './ui.js';
import { wav, stamp, deviceError, recType, recExt } from './media.js';

const RATE = 44100;

/** A 16-bit WAV from one channel or more (Float32Arrays of the same length). */
export function pcm16 (chans, rate = RATE) {
  const n = chans[0].length, c = chans.length, b = new ArrayBuffer(44 + n * 2 * c), v = new DataView(b);
  const s = (o, str) => { for (let i = 0; i < str.length; i++) v.setUint8(o + i, str.charCodeAt(i)); };
  s(0, 'RIFF'); v.setUint32(4, 36 + n * 2 * c, true); s(8, 'WAVE'); s(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, c, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2 * c, true); v.setUint16(32, 2 * c, true); v.setUint16(34, 16, true); s(36, 'data'); v.setUint32(40, n * 2 * c, true);
  let o = 44;
  for (let i = 0; i < n; i++) for (let k = 0; k < c; k++) { v.setInt16(o, Math.max(-1, Math.min(1, chans[k][i])) * 32767, true); o += 2; }
  return new Uint8Array(b);
}

let acShared = null;
/** One AudioContext for the tools that play, made on the first press (an engine may refuse one before). */
const audio = () => { if (!acShared || acShared.state === 'closed') acShared = new (window.AudioContext || window.webkitAudioContext)(); if (acShared.state === 'suspended') acShared.resume(); return acShared; };
/** Plays samples (one channel or two), stopping what this player played before. */
function player () {
  let src = null;
  const stop = () => { try { src?.stop(); } catch (_) {} src = null; };
  return {
    play (chans, rate = RATE, loop = false) {
      stop();
      const ac = audio(), b = ac.createBuffer(chans.length, chans[0].length, rate);
      chans.forEach((c, i) => b.copyToChannel(c, i));
      src = ac.createBufferSource(); src.buffer = b; src.loop = loop; src.connect(ac.destination); src.start();
      const me = src; src.onended = () => { if (src === me) src = null; };
    },
    stop,
    get playing () { return !!src; },
  };
}
const db = d => Math.pow(10, d / 20);

// ── a picture of the frequencies ───────────────────────────────────

/** An FFT of size n (a power of two): fft(re, im) in place. */
export function makeFFT (n) {
  const bits = Math.log2(n), rev = new Uint32Array(n), cos = new Float64Array(n / 2), sin = new Float64Array(n / 2);
  for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); rev[i] = r; }
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / n); sin[i] = -Math.sin(2 * Math.PI * i / n); }
  return (re, im) => {
    for (let i = 0; i < n; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1, step = n / size;
      for (let i = 0; i < n; i += size) {
        for (let j = 0, k = 0; j < half; j++, k += step) {
          const a = i + j, b = a + half, tr = re[b] * cos[k] - im[b] * sin[k], ti = re[b] * sin[k] + im[b] * cos[k];
          re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        }
      }
    }
  };
}

/**
 * The frequencies of samples over time: cols columns, each the level (dB, 0 the loudest a full-scale sine
 * can be) of n / 2 bands, from a Hann window of n samples at its place. Yields to the page now and then.
 */
export async function spectrum (x, n, cols, onStep) {
  const fft = makeFFT(n), win = new Float32Array(n), re = new Float64Array(n), im = new Float64Array(n), bins = n / 2;
  for (let i = 0; i < n; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1));
  const out = new Float32Array(cols * bins), norm = 2 / (n * 0.5);   // a full-scale sine reads 0 dB
  for (let c = 0; c < cols; c++) {
    const mid = Math.round((c + 0.5) / cols * x.length), at = mid - n / 2;
    for (let i = 0; i < n; i++) { const k = at + i; re[i] = k >= 0 && k < x.length ? x[k] * win[i] : 0; im[i] = 0; }
    fft(re, im);
    for (let b = 0; b < bins; b++) out[c * bins + b] = 20 * Math.log10(Math.hypot(re[b], im[b]) * norm + 1e-12);
    if (c % 64 === 63) { onStep?.(c / cols); await new Promise(r => setTimeout(r)); }
  }
  return out;
}

const MAPS = {
  warm: [[0, 0, 4], [40, 11, 84], [120, 28, 109], [190, 55, 82], [241, 105, 39], [252, 186, 91], [252, 255, 164]],
  cold: [[0, 0, 0], [8, 22, 64], [20, 70, 140], [40, 140, 200], [140, 210, 240], [245, 252, 255]],
  grey: [[0, 0, 0], [255, 255, 255]],
};
function lut (stops) {
  const t = new Uint8Array(256 * 3);
  for (let i = 0; i < 256; i++) {
    const p = i / 255 * (stops.length - 1), k = Math.min(stops.length - 2, Math.floor(p)), f = p - k;
    for (let c = 0; c < 3; c++) t[i * 3 + c] = Math.round(stops[k][c] + (stops[k + 1][c] - stops[k][c]) * f);
  }
  return t;
}
const kHz = f => f >= 1000 ? (f / 1000) + ' kHz' : f + ' Hz';

export function spectrogram (p, ctx) {
  const c = h('canvas', { class: 'tl-canvas', width: 1600, height: 800 });
  const scale = select([['log', 'Musical: each octave as tall'], ['lin', 'Even: each kHz as tall']], 'log');
  const colours = select([['warm', 'Warm'], ['cold', 'Cold'], ['grey', 'Grey']], 'warm');
  const detail = select([['2048', 'Normal'], ['4096', 'Fine: low notes clearer'], ['1024', 'Quick: drums and speech clearer']], '2048');
  const top = select([['20000', 'Up to 20 kHz'], ['16000', 'Up to 16 kHz'], ['8000', 'Up to 8 kHz'], ['4000', 'Up to 4 kHz (speech)']], '20000');
  const floor = select([['-120', '−120 dB'], ['-100', '−100 dB'], ['-80', '−80 dB'], ['-60', '−60 dB']], '-100');
  const labels = check('Times and frequencies on it', true);
  const say = status();
  let samples = null, rate = RATE, dur = 0, name = 'spectrogram', data = null, made = '', busy = false;
  const M = () => labels.input.checked ? { l: 108, r: 24, t: 18, b: 54 } : { l: 0, r: 0, t: 0, b: 0 };
  const compute = async () => {
    const m = M(), cols = c.width - m.l - m.r, n = +detail.value, key = n + ':' + cols;
    if (made === key) return;
    busy = true; say.say('Working it out…');
    data = await spectrum(samples, n, cols, f => say.say('Working it out… ' + Math.round(f * 100) + '%'));
    made = key; busy = false;
    say.say(fmtTime(dur) + ', ' + rate / 1000 + ' kHz.', 'ok');
  };
  const draw = async () => {
    const g = c.getContext('2d'), W = c.width, H = c.height;
    g.fillStyle = '#0d0f12'; g.fillRect(0, 0, W, H);
    if (!samples) return;
    await compute();
    const m = M(), cols = W - m.l - m.r, rows = H - m.t - m.b, n = +detail.value, bins = n / 2, nyq = rate / 2;
    const fTop = Math.min(+top.value, nyq), fLow = scale.value === 'log' ? 30 : 0, lo = +floor.value, map = lut(MAPS[colours.value]);
    const freqAt = y => { const t = 1 - y / (rows - 1); return scale.value === 'log' ? fLow * Math.pow(fTop / fLow, t) : fLow + (fTop - fLow) * t; };
    const img = g.createImageData(cols, rows), px = img.data;
    for (let y = 0; y < rows; y++) {
      const b = freqAt(y) / nyq * bins, b0 = Math.min(bins - 2, Math.floor(b)), f = b - b0;
      for (let x = 0; x < cols; x++) {
        const v = data[x * bins + b0] * (1 - f) + data[x * bins + b0 + 1] * f;
        const k = Math.max(0, Math.min(255, Math.round((v - lo) / -lo * 255))), o = (y * cols + x) * 4;
        px[o] = map[k * 3]; px[o + 1] = map[k * 3 + 1]; px[o + 2] = map[k * 3 + 2]; px[o + 3] = 255;
      }
    }
    g.putImageData(img, m.l, m.t);
    if (!labels.input.checked) return;
    g.font = '22px system-ui, sans-serif'; g.fillStyle = '#aab3c0'; g.strokeStyle = 'rgba(255,255,255,.3)'; g.lineWidth = 2;
    const ticks = scale.value === 'log' ? [50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000] : Array.from({ length: 41 }, (_, i) => i * (fTop > 10000 ? 2000 : fTop > 5000 ? 1000 : 500));
    g.textAlign = 'right'; g.textBaseline = 'middle';
    for (const f of ticks) {
      if (f < fLow || f > fTop) continue;
      const t = scale.value === 'log' ? Math.log(f / fLow) / Math.log(fTop / fLow) : (f - fLow) / (fTop - fLow), y = Math.round(m.t + (1 - t) * (rows - 1)) + 0.5;
      g.beginPath(); g.moveTo(m.l - 8, y); g.lineTo(m.l, y); g.stroke(); g.fillText(kHz(f), m.l - 14, y);
    }
    const every = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1200].find(s => dur / s <= 10) || 1800;
    g.textAlign = 'center'; g.textBaseline = 'top';
    for (let s = 0; s <= dur; s += every) { const x = Math.round(m.l + s / dur * (cols - 1)) + 0.5; g.beginPath(); g.moveTo(x, m.t + rows); g.lineTo(x, m.t + rows + 8); g.stroke(); g.fillText(fmtTime(s), x, m.t + rows + 14); }
  };
  const redraw = () => { if (!busy) draw(); };
  const zone = drop({ accept: 'audio/*,video/*,.flac,.opus,.m4a', label: 'Drop a song or recording here', onFiles: async ([f]) => {
    if (f.size > 500 * 1048576) { say.say('This file is too big to draw here (over 500 MB).', 'bad'); return; }
    say.say('Reading it…'); name = baseName(f.name);
    try {
      const ac = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(1, 1, RATE);
      const buf = await ac.decodeAudioData(await f.arrayBuffer());
      rate = buf.sampleRate; dur = buf.duration;
      const mono = new Float32Array(buf.length);
      for (let k = 0; k < buf.numberOfChannels; k++) { const ch = buf.getChannelData(k); for (let i = 0; i < ch.length; i++) mono[i] += ch[i] / buf.numberOfChannels; }
      samples = mono; made = '';
      await draw();
    } catch (e) { say.say('It could not be read here: ' + (e.message || e) + '. "Convert a song" in the desktop app makes a WAV or MP3 that can be.', 'bad'); }
  } });
  for (const s of [scale, colours, top, floor]) s.onchange = redraw;
  detail.onchange = () => { made = ''; redraw(); };
  labels.input.onchange = () => { made = ''; redraw(); };
  p.append(zone, row(field('Heights', scale), field('Detail', detail)), row(field('Colours', colours), field('Frequencies', top), field('Quietest shown', floor)), h('div', { class: 'tl-field' }, labels), c, say,
    buttons(['Save PNG', async () => { if (!samples || busy) return; await save(name + ' spectrogram.png', await canvasBlob(c), ctx); }, { primary: true }]),
    h('p', { class: 'tl-note', text: 'Time runs left to right, and the low notes are at the bottom. The brighter, the louder. A lossy file (an MP3 or AAC) often stops at about 16 kHz: that is where its encoder cut the highs.' }));
  draw();
}

// ── record your voice ──────────────────────────────────────────────

export function voiceRecord (p, ctx) {
  const mics = select([['', 'The usual one']], ''), clean = check('Clean it up for speech: less echo, noise and changes in level', true);
  const fmt = select([['webm', 'As recorded (Opus), small'], ['wav', 'WAV, for editing']], 'webm');
  const meter = h('div', { class: 'tl-meter', role: 'meter', 'aria-label': 'Level', 'aria-valuemin': '0', 'aria-valuemax': '100' }, h('i'));
  const say = status(), clock = h('span', { class: 'tl-clock' });
  const playback = h('audio', { class: 'tl-audio', controls: true, hidden: true });
  const go = h('button', { type: 'button', class: 'dash-action-btn tl-primary', text: 'Record' });
  const keep = h('button', { type: 'button', class: 'dash-action-btn st-quiet', text: 'Save it', hidden: true });
  let stream = null, rec = null, chunks = [], t0 = 0, tick = 0, raf = 0, ac = null, blob = null, kind = '', gone = false, url = '';
  const off = () => { cancelAnimationFrame(raf); clearInterval(tick); for (const t of stream?.getTracks() || []) t.stop(); stream = null; try { ac?.close(); } catch (_) {} ac = null; meter.firstChild.style.width = '0'; };
  go.onclick = async () => {
    if (rec?.state === 'recording') { rec.stop(); return; }
    const c = clean.input.checked;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { ...(mics.value ? { deviceId: { exact: mics.value } } : {}), echoCancellation: c, noiseSuppression: c, autoGainControl: c } }); }
    catch (e) { say.say(deviceError(e, 'microphone'), 'bad'); return; }
    if (gone) { off(); return; }
    try {
      const list = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput'), was = mics.value;
      mics.innerHTML = ''; mics.append(h('option', { value: '', text: 'The usual one' }), ...list.map((d, i) => h('option', { value: d.deviceId, text: d.label || 'Microphone ' + (i + 1) })));
      mics.value = was;
    } catch (_) {}
    // the level, as it comes in: the loudest sample of each frame, in dB, from -60 to 0
    try {
      ac = new (window.AudioContext || window.webkitAudioContext)();
      const an = ac.createAnalyser(); an.fftSize = 2048; ac.createMediaStreamSource(stream).connect(an);
      const buf = new Float32Array(an.fftSize);
      const loop = () => {
        an.getFloatTimeDomainData(buf); let pk = 0; for (const v of buf) { const a = Math.abs(v); if (a > pk) pk = a; }
        const d = 20 * Math.log10(pk + 1e-9), pct = Math.max(0, Math.min(100, (d + 60) / 60 * 100));
        meter.firstChild.style.width = pct + '%'; meter.classList.toggle('hot', d > -1); meter.setAttribute('aria-valuenow', String(Math.round(pct)));
        raf = requestAnimationFrame(loop);
      };
      loop();
    } catch (_) {}
    const type = recType(['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/webm', 'audio/mp4']);
    try { rec = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 128000 } : {}); }
    catch (e) { off(); say.say('This cannot record sound here: ' + e.message, 'bad'); return; }
    chunks = [];
    rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = () => {
      const secs = (Date.now() - t0) / 1000;
      off(); go.textContent = 'Record'; clock.textContent = '';
      if (gone) return;
      kind = rec.mimeType || type || 'audio/webm'; blob = new Blob(chunks, { type: kind });
      if (url) URL.revokeObjectURL(url);
      url = URL.createObjectURL(blob); playback.src = url; playback.hidden = false; keep.hidden = false;
      say.say('Recorded ' + fmtTime(secs) + ', ' + fmtBytes(blob.size) + '. Play it back, then save it.', 'ok');
    };
    rec.start(1000); t0 = Date.now(); go.textContent = 'Stop'; say.say(''); playback.hidden = true; keep.hidden = true;
    tick = setInterval(() => { clock.textContent = '● ' + fmtTime((Date.now() - t0) / 1000); }, 500);
  };
  keep.onclick = async () => {
    if (!blob) return;
    const nm = 'Recording ' + stamp();
    if (fmt.value !== 'wav') { await save(nm + '.' + recExt(kind, true), blob, ctx); return; }
    try {
      const a = await new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(1, 1, 48000).decodeAudioData(await blob.arrayBuffer());
      const chans = Array.from({ length: Math.min(2, a.numberOfChannels) }, (_, k) => a.getChannelData(k));
      await save(nm + '.wav', pcm16(chans, a.sampleRate), ctx);
    } catch (e) { say.say('It could not be made a WAV here: ' + (e.message || e) + '. It can be saved as recorded.', 'bad'); }
  };
  p.append(h('div', { class: 'tl-btns' }, go, clock), meter, playback, h('div', { class: 'tl-btns' }, keep), say,
    row(field('Microphone', mics), field('Save as', fmt)), h('div', { class: 'tl-field' }, clean),
    h('p', { class: 'tl-note', text: 'The bar shows the level as it comes in: keep it out of the red at the end. For music, turn the clean-up off, as it is made for voices.' }));
  return () => { gone = true; try { if (rec?.state === 'recording') rec.stop(); } catch (_) {} off(); if (url) URL.revokeObjectURL(url); };
}

// ── a metronome ────────────────────────────────────────────────────

/** A metronome's click: a short tone, higher and louder for the one, quieter between beats. */
export function clickOf (sound, level) {   // level: 2 the one, 1 a beat, 0 between beats
  const f = { click: [1600, 1200, 900], wood: [1100, 800, 600], beep: [1760, 880, 660] }[sound] || [1600, 1200, 900];
  return { f: f[2 - level], len: sound === 'beep' ? 0.06 : 0.025, gain: [0.35, 0.7, 1][level], wave: sound === 'beep' ? 'sine' : sound === 'wood' ? 'triangle' : 'square' };
}
/** A click track: samples of beats at a tempo, for so many seconds. */
export function clickTrack ({ bpm = 120, beats = 4, sub = 1, sound = 'click', accent = true, secs = 60, vol = 0.8, rate = RATE }) {
  const n = Math.round(secs * rate), out = new Float32Array(n), step = 60 / bpm / sub;
  for (let k = 0, t = 0; t < secs; k++, t = k * step) {
    const onBeat = k % sub === 0, beat = Math.floor(k / sub) % beats, lv = !onBeat ? 0 : accent && beat === 0 && beats > 1 ? 2 : 1;
    const c = clickOf(sound, lv), at = Math.round(t * rate), len = Math.round(c.len * rate);
    for (let i = 0; i < len && at + i < n; i++) {
      const ph = c.f * i / rate % 1, env = Math.exp(-i / (len / 5)) * Math.min(1, i / 20);
      const v = c.wave === 'sine' ? Math.sin(2 * Math.PI * ph) : c.wave === 'triangle' ? 1 - 4 * Math.abs(ph - 0.5) : (ph < 0.5 ? 1 : -1) * 0.6;
      out[at + i] += v * env * c.gain * vol * 0.8;
    }
  }
  return out;
}

export function metronome (p, ctx) {
  const bpm = input('120', { type: 'number', min: 20, max: 300 }), slide = input('120', { type: 'range', min: 20, max: 300 });
  const beats = select(Array.from({ length: 12 }, (_, i) => [String(i + 1), String(i + 1)]), '4');
  const sub = select([['1', 'None'], ['2', 'Two (eighths)'], ['3', 'Three (triplets)'], ['4', 'Four (sixteenths)']], '1');
  const sound = select([['click', 'Click'], ['wood', 'Wood'], ['beep', 'Beep']], 'click');
  const vol = input('80', { type: 'range', min: 0, max: 100 }), accent = check('Accent the one', true);
  const mins = select([['1', '1 minute'], ['2', '2 minutes'], ['5', '5 minutes'], ['10', '10 minutes']], '1');
  const dots = h('div', { class: 'tl-beats', 'aria-hidden': 'true' }), big = h('div', { class: 'tl-bpm', 'aria-live': 'off' });
  const go = h('button', { type: 'button', class: 'dash-action-btn tl-primary', text: 'Start' });
  const tap = h('button', { type: 'button', class: 'dash-action-btn st-quiet', text: 'Tap the tempo' });
  let timer = 0, raf = 0, next = 0, k = 0, queue = [], taps = [];
  const tempo = () => Math.max(20, Math.min(300, Math.round(+bpm.value || 120)));
  const setBpm = v => { v = Math.max(20, Math.min(300, Math.round(v))); bpm.value = slide.value = String(v); big.textContent = v + ' BPM'; };
  const drawDots = () => { dots.innerHTML = ''; for (let i = 0; i < +beats.value; i++) dots.append(h('i', { class: i === 0 && accent.input.checked && +beats.value > 1 ? 'one' : '' })); };
  const play = (t, lv) => {
    const ac = audio(), c = clickOf(sound.value, lv), o = ac.createOscillator(), g = ac.createGain();
    o.type = c.wave; o.frequency.value = c.f;
    const peak = c.gain * (+vol.value / 100) * 0.5;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + 0.002); g.gain.exponentialRampToValueAtTime(0.0005, t + c.len);
    o.connect(g).connect(ac.destination); o.start(t); o.stop(t + c.len + 0.01);
  };
  // sounds are put on the audio clock a little ahead, so the beat is steady whatever the page is doing
  const schedule = () => {
    const ac = audio(), s = +sub.value, b = +beats.value;
    while (next < ac.currentTime + 0.12) {
      const onBeat = k % s === 0, beat = Math.floor(k / s) % b;
      play(next, !onBeat ? 0 : accent.input.checked && beat === 0 && b > 1 ? 2 : 1);
      if (onBeat) queue.push([next, beat]);
      next += 60 / tempo() / s; k++;
    }
  };
  const show = () => {
    const ac = audio();
    while (queue.length && queue[0][0] <= ac.currentTime) { const [, beat] = queue.shift(); [...dots.children].forEach((d, i) => d.classList.toggle('on', i === beat)); }
    raf = requestAnimationFrame(show);
  };
  const stop = () => { clearInterval(timer); cancelAnimationFrame(raf); timer = 0; queue = []; go.textContent = 'Start'; for (const d of dots.children) d.classList.remove('on'); };
  go.onclick = () => {
    if (timer) { stop(); return; }
    const ac = audio(); next = ac.currentTime + 0.06; k = 0; queue = [];
    schedule(); timer = setInterval(schedule, 25); show(); go.textContent = 'Stop';
  };
  tap.onclick = () => {
    const now = performance.now();
    if (taps.length && now - taps[taps.length - 1] > 2500) taps = [];
    taps.push(now); taps = taps.slice(-6);
    if (taps.length >= 2) setBpm(60000 / ((taps[taps.length - 1] - taps[0]) / (taps.length - 1)));
  };
  bpm.oninput = () => { if (+bpm.value >= 20) { slide.value = bpm.value; big.textContent = tempo() + ' BPM'; } };
  bpm.onchange = () => setBpm(+bpm.value || 120);
  slide.oninput = () => setBpm(+slide.value);
  beats.onchange = accent.input.onchange = () => { drawDots(); k = 0; };
  setBpm(120); drawDots();
  p.append(big, dots, h('div', { class: 'tl-btns' }, go, tap),
    row(field('Beats a minute', bpm), field('', slide)), row(field('Beats in a bar', beats), field('Between the beats', sub)), row(field('Sound', sound), field('Volume', vol)), h('div', { class: 'tl-field' }, accent),
    row(field('A click track to save', mins), h('div', { class: 'tl-field' }, buttons(['Save WAV', () => save('Click track ' + tempo() + ' BPM.wav', wav(clickTrack({ bpm: tempo(), beats: +beats.value, sub: +sub.value, sound: sound.value, accent: accent.input.checked, secs: +mins.value * 60, vol: +vol.value / 100 }), RATE), ctx)]))),
    h('p', { class: 'tl-note', text: 'Tap the tempo four or more times in time with a song to find its BPM.' }));
  return stop;
}

// ── binaural beats ─────────────────────────────────────────────────

/** Brown or pink noise, a few seconds of it (to loop), the same each time. */
function noise (kind, secs, rate = RATE) {
  const n = Math.round(secs * rate), out = new Float32Array(n);
  let seed = 7, b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 1073741823.5 - 1; };
  for (let i = 0; i < n; i++) {
    const w = rnd();
    if (kind === 'brown') { last = (last + 0.02 * w) / 1.02; out[i] = last * 3.5; }
    else { b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852; b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898; out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11; b6 = w * 0.115926; }
  }
  return out;
}
/** Two channels: base Hz on the left, base + beat on the right, with noise under them if asked. */
export function binauralSamples ({ base = 200, beat = 6, secs = 60, level = -18, bed = 'none', bedLevel = -30, rate = RATE }) {
  const n = Math.round(secs * rate), L = new Float32Array(n), R = new Float32Array(n), a = db(level), fade = Math.min(2 * rate, n / 4);
  const nz = bed === 'none' ? null : noise(bed, 10, rate), na = db(bedLevel);
  for (let i = 0; i < n; i++) {
    const t = i / rate, env = Math.min(1, i / fade, (n - 1 - i) / fade);
    const z = nz ? nz[i % nz.length] * na : 0, z2 = nz ? nz[(i + 22050) % nz.length] * na : 0;
    L[i] = (Math.sin(2 * Math.PI * base * t) * a + z) * env;
    R[i] = (Math.sin(2 * Math.PI * (base + beat) * t) * a + z2) * env;
  }
  return [L, R];
}

export function binaural (p, ctx) {
  const base = input('200', { type: 'number', min: 40, max: 1000 });
  const beat = select([['1', '1 Hz'], ['2', '2 Hz'], ['4', '4 Hz'], ['6', '6 Hz'], ['8', '8 Hz'], ['10', '10 Hz'], ['14', '14 Hz'], ['20', '20 Hz'], ['30', '30 Hz'], ['40', '40 Hz']], '6');
  const level = select([['-24', '−24 dB (quiet)'], ['-18', '−18 dB'], ['-12', '−12 dB']], '-18');
  const bed = select([['none', 'None'], ['pink', 'Pink noise'], ['brown', 'Brown noise (deeper)']], 'none');
  const mins = select([['1', '1 minute'], ['5', '5 minutes'], ['10', '10 minutes']], '5');
  const say = status();
  let nodes = null;
  const hz = () => Math.max(40, Math.min(1000, +base.value || 200));
  const stop = () => { if (!nodes) return; const ac = audio(), t = ac.currentTime; nodes.g.gain.setTargetAtTime(0, t, 0.15); const n = nodes; setTimeout(() => { try { n.l.stop(); n.r.stop(); n.z?.stop(); } catch (_) {} }, 700); nodes = null; go.textContent = 'Play'; };
  const start = () => {
    const ac = audio(), m = ac.createChannelMerger(2), g = ac.createGain(), l = ac.createOscillator(), r = ac.createOscillator();
    l.frequency.value = hz(); r.frequency.value = hz() + +beat.value;
    const gl = ac.createGain(), gr = ac.createGain(); gl.gain.value = gr.gain.value = db(+level.value);
    l.connect(gl).connect(m, 0, 0); r.connect(gr).connect(m, 0, 1);
    let z = null;
    if (bed.value !== 'none') {
      const nz = noise(bed.value, 10), b = ac.createBuffer(2, nz.length, RATE);
      b.copyToChannel(nz, 0); b.copyToChannel(Float32Array.from(nz, (_, i) => nz[(i + 22050) % nz.length]), 1);
      z = ac.createBufferSource(); z.buffer = b; z.loop = true; const zg = ac.createGain(); zg.gain.value = db(-30); z.connect(zg).connect(g);
    }
    m.connect(g); g.connect(ac.destination);
    g.gain.setValueAtTime(0, ac.currentTime); g.gain.linearRampToValueAtTime(1, ac.currentTime + 1.5);
    l.start(); r.start(); z?.start();
    nodes = { l, r, z, g, gl, gr };
    go.textContent = 'Stop';
  };
  const go = h('button', { type: 'button', class: 'dash-action-btn tl-primary', text: 'Play', onclick: () => nodes ? stop() : start() });
  const live = () => { if (!nodes) return; const t = audio().currentTime; nodes.l.frequency.setTargetAtTime(hz(), t, 0.05); nodes.r.frequency.setTargetAtTime(hz() + +beat.value, t, 0.05); nodes.gl.gain.setTargetAtTime(db(+level.value), t, 0.05); nodes.gr.gain.setTargetAtTime(db(+level.value), t, 0.05); };
  base.oninput = beat.onchange = level.onchange = live;
  bed.onchange = () => { if (nodes) { stop(); setTimeout(start, 720); } };
  p.append(row(field('Tone (Hz)', base, 'The left ear\'s; the right\'s is this plus the beat'), field('Beat', beat)), row(field('Level', level), field('Under it', bed)),
    h('div', { class: 'tl-btns' }, go), say,
    row(field('Length to save', mins), h('div', { class: 'tl-field' }, buttons(['Save WAV', async () => {
      say.say('Making it…');
      await new Promise(r => setTimeout(r, 30));
      const ch = binauralSamples({ base: hz(), beat: +beat.value, secs: +mins.value * 60, level: +level.value, bed: bed.value });
      const bytes = pcm16(ch);
      say.say(fmtBytes(bytes.length) + ', stereo.', 'ok');
      await save('Binaural ' + hz() + ' Hz, beat ' + beat.value + ' Hz.wav', bytes, ctx);
    }]))),
    h('p', { class: 'tl-note', text: 'Wear headphones: each ear hears one tone, and the difference between them is heard as a slow beat. Through speakers the two mix in the air and it is an ordinary beat. Keep it quiet; it fades in and out.' }));
  return () => { if (nodes) { try { nodes.l.stop(); nodes.r.stop(); nodes.z?.stop(); } catch (_) {} nodes = null; } };
}

// ── phone tones ────────────────────────────────────────────────────

/** The keypad's tones (DTMF): a low and a high frequency for each key. */
export const DTMF = { 1: [697, 1209], 2: [697, 1336], 3: [697, 1477], A: [697, 1633], 4: [770, 1209], 5: [770, 1336], 6: [770, 1477], B: [770, 1633], 7: [852, 1209], 8: [852, 1336], 9: [852, 1477], C: [852, 1633], '*': [941, 1209], 0: [941, 1336], '#': [941, 1477], D: [941, 1633] };
/**
 * The tones of a call, by where: [frequencies, on and off times in seconds (repeated), or none for a steady tone].
 * North America and the UK from their networks' published plans; most of Europe from ETSI's.
 */
export const CALL = {
  europe: { dial: [[425]], ring: [[425], [1, 4]], busy: [[425], [0.5, 0.5]] },
  uk: { dial: [[350, 440]], ring: [[400, 450], [0.4, 0.2, 0.4, 2]], busy: [[400], [0.375, 0.375]] },
  us: { dial: [[350, 440]], ring: [[440, 480], [2, 4]], busy: [[480, 620], [0.5, 0.5]] },
};
/** Tones as samples: parts of [frequencies, seconds] (no frequencies: quiet), each tone at level dB. */
export function toneParts (parts, { level = -10, rate = RATE } = {}) {
  const n = Math.round(parts.reduce((s, [, d]) => s + d, 0) * rate), out = new Float32Array(n), a = db(level), ramp = Math.round(0.004 * rate);
  let at = 0;
  for (const [fs, d] of parts) {
    const len = Math.round(d * rate);
    if (fs?.length) for (let i = 0; i < len && at + i < n; i++) { const env = Math.min(1, i / ramp, (len - 1 - i) / ramp); let v = 0; for (const f of fs) v += Math.sin(2 * Math.PI * f * i / rate); out[at + i] = v * a * env; }
    at += len;
  }
  return out;
}
/** A number dialled: each key's tone for on seconds, with off between; a comma waits a second. */
export const dialParts = (digits, on = 0.1, off = 0.1) => [...String(digits).toUpperCase()].flatMap(c => c === ',' ? [[null, 1]] : DTMF[c] ? [[DTMF[c], on], [null, off]] : []);
/** A call's tone for secs seconds. */
export function callParts (where, kind, secs) {
  const [fs, cadence] = (CALL[where] || CALL.europe)[kind] || CALL.europe.dial;
  if (!cadence) return [[fs, secs]];
  const out = []; let t = 0;
  for (let i = 0; t < secs; i++) { const d = Math.min(cadence[i % cadence.length], secs - t); out.push([i % 2 ? null : fs, d]); t += d; }
  return out;
}

export function phoneTones (p, ctx) {
  const say = status(), keys = h('div', { class: 'tl-keypad' }), pl = player();
  let held = null;
  const press = k => {
    const ac = audio(), g = ac.createGain(); g.gain.value = 0; g.connect(ac.destination);
    const os = DTMF[k].map(f => { const o = ac.createOscillator(); o.frequency.value = f; o.connect(g); o.start(); return o; });
    g.gain.setTargetAtTime(db(-10), ac.currentTime, 0.003);
    return () => { const t = ac.currentTime; g.gain.setTargetAtTime(0, t, 0.004); for (const o of os) o.stop(t + 0.05); };
  };
  for (const k of ['1', '2', '3', 'A', '4', '5', '6', 'B', '7', '8', '9', 'C', '*', '0', '#', 'D']) {
    const b = h('button', { type: 'button', class: 'tl-key' + (/[A-D]/.test(k) ? ' x' : ''), text: k, title: DTMF[k].join(' + ') + ' Hz' });
    b.addEventListener('pointerdown', e => { e.preventDefault(); held?.(); held = press(k); typed.value += k; });
    const up = () => { held?.(); held = null; };
    b.addEventListener('pointerup', up); b.addEventListener('pointerleave', up); b.addEventListener('pointercancel', up);
    b.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) { e.preventDefault(); held?.(); held = press(k); typed.value += k; } });
    b.addEventListener('keyup', e => { if (e.key === 'Enter' || e.key === ' ') up(); });
    keys.append(b);
  }
  const typed = input('', { placeholder: '0871234567', attrs: { inputmode: 'tel' } });
  const len = select([['0.07', '70 ms (fast)'], ['0.1', '100 ms'], ['0.2', '200 ms (slow)']], '0.1');
  const where = select([['europe', 'Most of Europe'], ['uk', 'The UK'], ['us', 'North America']], 'europe');
  const which = select([['dial', 'Dial tone'], ['ring', 'Ringing'], ['busy', 'Busy']], 'ring');
  const clean = () => typed.value.toUpperCase().replace(/[^0-9A-D*#,]/g, '');
  const number = () => toneParts(dialParts(clean(), +len.value, +len.value));
  const call = secs => toneParts(callParts(where.value, which.value, secs), { level: -13 });
  p.append(keys, row(field('A number to dial', typed, '0 to 9, * and #, A to D; a comma waits a second'), field('Each tone', len)),
    buttons(['Play the number', () => { if (!clean()) { say.say('Type a number first.', 'bad'); return; } pl.play([number()]); say.say(''); }, { primary: true }], ['Stop', () => pl.stop()],
      ['Save WAV', () => clean() ? save('Tones ' + clean().replace(/[*#,]/g, c => ({ '*': 'star', '#': 'hash', ',': ' ' })[c]) + '.wav', wav(number(), RATE), ctx) : say.say('Type a number first.', 'bad')]),
    h('h4', { text: 'The tones of a call', class: 'tl-sub' }), row(field('Where', where), field('Which', which)),
    buttons(['Play', () => pl.play([call(20)]), { primary: true }], ['Stop', () => pl.stop()], ['Save 30 seconds as WAV', () => save(where.selectedOptions[0].text + ', ' + which.selectedOptions[0].text.toLowerCase() + '.wav', wav(call(30), RATE), ctx)]), say,
    h('p', { class: 'tl-note', text: 'Hold a key for as long as its tone should last. Each key is two tones at once, one for its row and one for its column, which is how a phone line hears which key was pressed.' }));
  return () => { held?.(); pl.stop(); };
}
