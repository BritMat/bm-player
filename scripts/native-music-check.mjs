#!/usr/bin/env node
/**
 * The phone's music in mpv (v3.61.0), the page's side of it, in Node:
 *
 *   ears      NativeAnalyser (m-native.js) works out the spectrum from the
 *             samples Android's Visualizer gives as Web Audio's analyser
 *             would: a tone's peak in the right place and at the right
 *             level, and silence as nothing
 *   engine    NativeEngine gives Android the queue once, then only the
 *             place; a queue that changed is sent again, one that did not
 *             is not; Slowed and Nightcore take the pitch with the speed
 *   filters   every sound setting's mpv filter is one AfGuard.java takes
 *             (its list of filters read from the Java itself), so none is
 *             turned away on the phone as v3.59.0's were for videos
 *
 * The Java side (MusicPlayer.java) runs only on a phone: the APK build
 * compiles it, and the page's browser checks try it against a stand-in.
 *
 *   node scripts/native-music-check.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fails = [];
const ok = (cond, what) => { console.log((cond ? '  ok   ' : '  FAIL ') + what); if (!cond) fails.push(what); };

// The page's modules, side by side as the APK has them.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-native-'));
for (const [from, name] of [['android/web/js/m-native.js', 'm-native.js'], ['android/web/js/m-android.js', 'm-android.js'], ['src/js/sound-chain.js', 'sound-chain.js']])
  fs.copyFileSync(path.join(ROOT, from), path.join(dir, name));
fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');

// Android, as the page sees it: every call kept, and a wave to hear.
const calls = [];
let wave = '';
const store = new Map();
globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
globalThis.sessionStorage = globalThis.localStorage;
globalThis.window = {
  BMAndroid: {
    musicSet: j => calls.push(['set', JSON.parse(j)]),
    musicList: j => calls.push(['list', JSON.parse(j)]),
    musicDo: (c, v) => calls.push(['do', c, v]),
    vizWave: () => wave,
    vizInfo: () => JSON.stringify({ allowed: true, rate: 48000, size: 1024 }),
    info: () => '{}',
  },
};
const { NativeEngine, NativeAnalyser, magnitudes } = await import(pathToFileURL(path.join(dir, 'm-native.js')).href);
const { lavfi, MODES, VOICES, EQ_FREQUENCIES } = await import(pathToFileURL(path.join(dir, 'sound-chain.js')).href);
const { emit } = await import(pathToFileURL(path.join(dir, 'm-android.js')).href);

// ── ears ─────────────────────────────────────────────────────────────
console.log('ears');
const rate = 48000, n = 1024;
const tone = (f, amp) => { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(Math.max(0, Math.min(255, 128 + Math.round(127 * amp * Math.sin(2 * Math.PI * f * i / rate))))); return s; };
{
  // the FFT against a plain DFT
  const x = new Float32Array(64), out = new Float32Array(32);
  for (let i = 0; i < 64; i++) x[i] = Math.sin(2 * Math.PI * 5 * i / 64) + 0.25 * Math.cos(2 * Math.PI * 12 * i / 64);
  magnitudes(x, out);
  let worst = 0;
  for (let k = 0; k < 32; k++) {
    let re = 0, im = 0;
    for (let i = 0; i < 64; i++) { re += x[i] * Math.cos(2 * Math.PI * k * i / 64); im -= x[i] * Math.sin(2 * Math.PI * k * i / 64); }
    worst = Math.max(worst, Math.abs(Math.hypot(re, im) / 64 - out[k]));
  }
  ok(worst < 1e-5, `the FFT matches a plain DFT (off by ${worst.toExponential(1)} at most)`);
}
{
  const an = new NativeAnalyser();
  ok(an.fftSize === 1024 && an.frequencyBinCount === 512 && an.context.sampleRate === 48000, 'it starts as the web engine\'s did: 1024 samples, 512 bins');
  wave = tone(3000, 0.5);
  an.smoothingTimeConstant = 0;
  const db = new Float32Array(512);
  an.getFloatFrequencyData(db);
  let peak = 0; for (let k = 1; k < 512; k++) if (db[k] > db[peak]) peak = k;
  const want = Math.round(3000 / rate * n);
  ok(peak === want, `a 3 kHz tone peaks in bin ${peak} (${want} expected)`);
  // Web Audio's sums: a sine of 0.5 through a Blackman window is 0.5 x 0.42 / 2 at its peak
  const expect = 20 * Math.log10(0.5 * 0.42 / 2);
  ok(Math.abs(db[peak] - expect) < 1.5, `at ${db[peak].toFixed(1)} dB (${expect.toFixed(1)} as Web Audio's analyser has it)`);
  const bytes = new Uint8Array(512);
  an.minDecibels = -100; an.maxDecibels = -30;
  await new Promise(r => setTimeout(r, 15));
  an.getByteFrequencyData(bytes);
  ok(bytes[peak] === 255 && bytes[400] < bytes[peak], 'as bytes: the peak full, far off it less');
  const td = new Uint8Array(1024), tf = new Float32Array(1024);
  an.getByteTimeDomainData(td); an.getFloatTimeDomainData(tf);
  ok(Math.max(...td) > 180 && Math.min(...td) < 76 && Math.abs(Math.max(...tf) - 0.5) < 0.02, 'the samples themselves, as bytes and as numbers');
  wave = '';
  await new Promise(r => setTimeout(r, 15));
  an.getByteFrequencyData(bytes);
  ok(bytes.every(v => v === 0), 'nothing to hear: silence, not the last sound held');
  const quiet = new NativeAnalyser(); quiet.allowed = false;
  wave = tone(440, 0.8);
  quiet.getByteTimeDomainData(td);
  ok(td.every(v => v === 128), 'without the permission it asks Android for nothing, and hears silence');
}

// ── engine ───────────────────────────────────────────────────────────
console.log('engine');
{
  calls.length = 0;
  const e = new NativeEngine();
  const songs = [1, 2, 3, 4].map(i => ({ id: i, url: '/media/audio/' + i, title: 'Song ' + i, artist: 'A', album: 'B', albumId: 9, duration: 180 }));
  e.set(songs, 1, { play: true, repeat: 'off', shuffle: false });
  const set = calls.find(c => c[0] === 'set')?.[1];
  ok(set && set.items.length === 4 && set.items[1].src === '/media/audio/2' && set.at === 1 && set.play === true && set.pitch === true && set.speed === 1,
    'the queue goes to Android whole, with where each song is and the place to start');
  calls.length = 0;
  ok(e.list(songs, 2, 'off', false) === false && !calls.length, 'the same queue is not sent again');
  ok(e.has(songs, 'off', false), 'and the page knows Android has it');
  e.go(2, true, songs[2]);
  ok(calls.length === 1 && calls[0][1] === 'at' && calls[0][2] === '2', 'another song of it: only the place');
  calls.length = 0;
  const more = [...songs, { id: 5, url: '/media/audio/5', title: 'Song 5' }];
  ok(e.list(more, 2, 'off', false) === true && calls[0]?.[0] === 'list' && calls[0][1].items.length === 5, 'a song added: the queue as it now plays');
  calls.length = 0;
  e.list(more, 2, 'all', false);
  ok(calls[0]?.[0] === 'list' && calls[0][1].repeat === 'all', 'repeat changed: sent again');
  calls.length = 0;
  e.setSound({ mode: 'nightcore' });
  ok(calls.some(c => c[1] === 'pitch' && c[2] === 'no') && calls.some(c => c[1] === 'speed' && +c[2] === 1.25), 'Nightcore: faster, the pitch going up with it');
  calls.length = 0;
  e.setSpeed(1.5);
  ok(calls.some(c => c[1] === 'speed' && Math.abs(+c[2] - 1.875) < 1e-9) && e.speed === 1.5, 'a speed chosen on top of it: 1.5 x 1.25');
  calls.length = 0;
  e.setSound({ mode: 'off' });
  ok(calls.some(c => c[1] === 'pitch' && c[2] === 'yes') && calls.some(c => c[1] === 'speed' && +c[2] === 1.5), 'the mode off: the speed chosen, its pitch kept');
  calls.length = 0;
  e.setEQ(EQ_FREQUENCIES.map((_, i) => (i === 3 ? 4 : 0)));
  const af = calls.find(c => c[1] === 'af')?.[2] || '';
  ok(/^lavfi=\[.*equalizer=f=100:/.test(af), 'the equaliser goes to mpv as its filter');
  calls.length = 0;
  e.setPure(true);
  ok(calls.some(c => c[1] === 'af' && c[2] === ''), 'Pure: nothing in the way');
  calls.length = 0;
  e.setPure(false);
  e.setEQ(EQ_FREQUENCIES.map((_, i) => (i === 3 ? 4 : 0)));
  ok(calls.filter(c => c[1] === 'af').length === 1, 'the same filter is not sent twice');
  // Android's news
  emit('music', { e: 'track', at: 3, id: 4, t: 12, d: 200, paused: false });
  ok(e.duration === 200 && !e.paused && Math.abs(e.currentTime - 12) < 0.2, 'a song Android moved on to: its time and length, playing');
  emit('music', { e: 'pause', v: true, t: 30 });
  ok(e.paused && e.currentTime === 30, 'paused there');
  let ended = false; e.on('end', () => { ended = true; });
  emit('music', { e: 'end' });
  ok(ended && e.paused && e.currentTime === 0, 'the queue\'s end: paused at the start');
}

// ── filters ──────────────────────────────────────────────────────────
console.log('filters');
{
  const java = fs.readFileSync(path.join(ROOT, 'android/java/io/github/britmat/bmplayer/AfGuard.java'), 'utf8');
  const listed = java.slice(java.indexOf('FILTERS'), java.indexOf('));', java.indexOf('FILTERS')));
  const FILTERS = new Set([...listed.matchAll(/"([a-z]+)"/g)].map(m => m[1]));
  const LABELS = '(\\[[a-z0-9]{1,12}\\])+', FILTER = /^[a-z]{2,20}(=[A-Za-z0-9_.:|+*=\-]{1,400})?$/;
  const why = af => {
    if (!af) return '';
    if (af.length > 4000 || !af.startsWith('lavfi=[') || !af.endsWith(']')) return 'not lavfi=[...]';
    for (const chain of af.slice(7, -1).split(';')) {
      const parts = chain.split(',');
      for (let i = 0; i < parts.length; i++) {
        let f = parts[i];
        if (i === 0) f = f.replace(new RegExp('^' + LABELS), '');
        if (i === parts.length - 1) f = f.replace(new RegExp(LABELS + '$'), '');
        if (!FILTER.test(f)) return 'shape: ' + f.slice(0, 60);
        const name = f.split('=')[0];
        if (!FILTERS.has(name)) return 'filter: ' + name;
      }
    }
    return '';
  };
  const bad = new Map();
  let n = 0;
  for (const mode of MODES.map(m => m[0])) for (const voicefx of VOICES.map(v => v[0])) for (const key of [0, 4, -7]) for (const night of [false, true]) for (const crossfeed of [false, true]) for (const headroom of [false, true]) {
    const s = { mode, voicefx, key, night, crossfeed, headroom, voice: night, eq: EQ_FREQUENCIES.map((_, i) => (i % 3 ? 2.5 : -1)), preamp: 1.5,
      channels: night ? 'mono' : 'stereo', boost: night ? 1.5 : 1,
      hp: crossfeed ? { name: 'x', gain: -3, bands: [['peak', 1000, 2, 1.4], ['lowshelf', 105, 4, 0.7], ['highshelf', 8000, -2, 0.7]] } : null,
      // v3.68.0: the parametric equaliser, every kind of band
      peq: night ? { name: 'y', gain: -2.5, bands: [['peak', 3000, 4, 2], ['lowshelf', 100, 5, 0.7], ['highshelf', 9000, -3, 0.7], ['lowpass', 18000, 0, 0.707], ['highpass', 25, 0, 0.7], ['notch', 60, 0, 10]] } : null };
    const w = why(lavfi(s)); n++;
    if (w) bad.set(w, mode + '/' + voicefx);
  }
  ok(!bad.size, `${n} sound settings: AfGuard.java takes every filter they make` + (bad.size ? ' (not: ' + [...bad.keys()].join('; ') + ')' : ''));
}

fs.rmSync(dir, { recursive: true, force: true });
if (fails.length) { console.log(`\nnative-music-check: ${fails.length} failed`); process.exit(1); }
console.log('\nnative-music-check: all passed');
process.exit(0);
