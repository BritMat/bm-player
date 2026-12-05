/**
 * m-native: the music played by mpv in Android itself (v3.61.0,
 * MusicPlayer.java), behind the same face as the web engine (AudioEngine),
 * so the rest of the page need not know which plays.
 *
 * The web engine played the songs in the page, and Android slows a page
 * that is out of sight: songs broke up, jumped or skipped with the screen
 * off, most of all on Bluetooth. mpv plays them in Android, with or without
 * the page: the page gives it the whole queue in the order it plays, and
 * mpv goes from one song into the next by itself, with no gap.
 *
 *   set(items, at, { play, start, repeat, shuffle })   a queue, playing or waiting
 *   list(items, at, repeat, shuffle)                   the queue changed around the song playing
 *   go(at, play)                                       another song of the same queue
 *
 * Android's news comes back as 'music' events: track { at }, pause { v, t },
 * time { t }, duration { d }, end, failed { id, title, many }, order
 * { perm } (repeat all came round, shuffled anew), error { text, web },
 * closed (the notification's Close).
 *
 * The equaliser, the sound modes and the rest are sound-chain.js's, as mpv
 * filters (lavfi), the same the videos and the desktop use. The visualisers
 * hear the music through NativeAnalyser: Android's own Visualizer listens to
 * mpv's sound (VizTap.java), and this works it out as Web Audio's analyser
 * would, from the same samples.
 */
import { call, on } from './m-android.js';
import { settings as soundSettings, lavfi, rateOf } from './sound-chain.js';

/** Whether mpv plays the music here: { available, reason, web (Settings chose the web engine), crashed }. */
export function nativeInfo () {
  try { return JSON.parse(call('musicInfo') || '{}') || {}; } catch (_) { return {}; }
}

/** What Android needs of a song: where it is, and what to show for it. */
const item = s => ({ id: s.id || 0, src: s.url || '', title: s.title || '', artist: s.artist || '', album: s.album || '', albumId: s.albumId || 0, duration: s.duration || 0 });
/** The queue as Android has it, in one line, to send it again only when it changed. */
const sigOf = (songs, repeat, shuffle) => repeat + '|' + (shuffle ? 1 : 0) + '|' + songs.map(s => s.id || s.url).join(',');

export class NativeEngine {
  constructor () {
    this.native = true;
    this.available = true;          // the equaliser and the effects, as mpv filters
    this.plain = false;
    this.pure = false;
    this.flow = { mode: 'gapless', seconds: 6 };
    this._sound = soundSettings();
    this._rate = 1;
    this._guard = true;
    this._paused = true;
    this._t = 0; this._tAt = performance.now(); this._d = 0;
    this._sig = '';
    this._af = null;
    this._ls = new Map();
    this._an = null;
    on('music', d => this._news(d || {}));
    on('permission', d => { if (this._an && d.mic === 'granted') this._an.allowed = true; });
  }

  on (type, fn) { if (!this._ls.has(type)) this._ls.set(type, new Set()); this._ls.get(type).add(fn); }
  _emit (type, d) { for (const fn of this._ls.get(type) || []) { try { fn(d); } catch (e) { console.error('[BM Player] music ' + type + ':', e); } } }

  get paused () { return this._paused; }
  get currentTime () {
    const t = this._paused ? this._t : this._t + (performance.now() - this._tAt) / 1000 * this.rate;
    return this._d > 0 ? Math.min(t, this._d) : t;
  }
  get duration () { return this._d; }
  /** The speed chosen. */
  get speed () { return this._rate; }
  /** The speed it plays at: the one chosen, and Slowed or Nightcore on top. */
  get rate () { return Math.max(0.25, Math.min(4, this._rate * rateOf(this._sound))); }
  get guarded () { return this._guard && !this.pure; }
  get sound () { return this._sound; }
  get upNext () { return null; }

  // ── the queue ─────────────────────────────────────────────────────
  set (songs, at, { play = false, start = 0, repeat = 'off', shuffle = false } = {}) {
    this._sig = sigOf(songs, repeat, shuffle);
    this._paused = !play;
    this._t = Math.max(0, +start || 0); this._tAt = performance.now();
    this._d = songs[at]?.duration || 0;
    this._af = this._afNow();
    call('musicSet', JSON.stringify({ items: songs.map(item), at, start: this._t, play: !!play, repeat, shuffle: !!shuffle,
      gapless: this.flow.mode !== 'off', speed: this.rate, pitch: rateOf(this._sound) === 1, af: this._af }));
  }
  /** The queue changed around the song playing: sent only when it did. */
  list (songs, at, repeat = 'off', shuffle = false) {
    const sig = sigOf(songs, repeat, shuffle);
    if (sig === this._sig) return false;
    this._sig = sig;
    call('musicList', JSON.stringify({ items: songs.map(item), at, repeat, shuffle: !!shuffle }));
    return true;
  }
  /** Song at of the queue Android has, playing (or waiting at its start). */
  go (at, play, song) {
    this._paused = !play;
    this._t = 0; this._tAt = performance.now();
    this._d = song?.duration || 0;
    call('musicDo', play ? 'at' : 'ready', String(at));
  }
  /** Whether Android has this queue already (else set()). */
  has (songs, repeat, shuffle) { return !!this._sig && this._sig === sigOf(songs, repeat, shuffle); }
  /** Android has this queue already (it made it, or the page opened again around it): st, how it stands. */
  adopt (songs, repeat, shuffle, st = null) {
    this._sig = sigOf(songs, repeat, shuffle);
    if (!st) return;
    const num = x => typeof x === 'number' && isFinite(x);
    if (num(st.t)) { this._t = st.t; this._tAt = performance.now(); }
    if (num(st.d)) this._d = st.d;
    this._paused = st.paused !== false;
  }

  // ── controls ──────────────────────────────────────────────────────
  play () { call('musicDo', 'play', ''); }
  pause () { call('musicDo', 'pause', ''); }
  stop () { this._sig = ''; this._paused = true; this._t = 0; this._d = 0; call('musicDo', 'close', ''); }
  seek (t) {
    t = Math.max(0, +t || 0);
    this._t = this._d > 0 ? Math.min(t, this._d) : t; this._tAt = performance.now();
    call('musicDo', 'seek', t.toFixed(3));
  }
  next () { call('musicDo', 'next', ''); }
  prev () { call('musicDo', 'prev', ''); }
  setRepeat (r) { call('musicDo', 'repeat', r); }

  setFlow ({ mode = this.flow.mode, seconds = this.flow.seconds } = {}) {
    // mpv goes from song to song with no gap, or with one ('off'): it has no crossfade, which plays gapless here
    this.flow = { mode: ['off', 'gapless', 'crossfade'].includes(mode) ? mode : 'gapless', seconds: Math.max(1, Math.min(12, +seconds || 6)) };
    call('musicDo', 'gapless', this.flow.mode === 'off' ? 'no' : 'yes');
  }
  queueNext () {}                 // mpv has the queue: it opens the next song itself
  setVolume () {}                 // Android's own volume
  renew () { return false; }      // mpv follows the way out by itself (Android's AudioTrack)
  setSink () {}

  setSpeed (r) {
    const was = this.rate;
    this._t = this.currentTime; this._tAt = performance.now();
    this._rate = Math.max(0.25, Math.min(4, +r || 1));
    if (this.rate !== was) call('musicDo', 'speed', String(this.rate));
  }
  setEQ (gains) { this.setSound({ eq: gains }); }
  setSound (next = {}) {
    const mode = rateOf(this._sound), was = this.rate;
    this._sound = soundSettings({ ...this._sound, ...next });
    if (rateOf(this._sound) !== mode) {
      this._t = this.currentTime; this._tAt = performance.now();
      call('musicDo', 'pitch', rateOf(this._sound) === 1 ? 'yes' : 'no');
    }
    if (this.rate !== was) call('musicDo', 'speed', String(this.rate));
    this._sendAf();
  }
  setGuard (on) { this._guard = !!on; this._sendAf(); }
  setPure (on) { this.pure = !!on; this._sendAf(); call('musicDo', 'pure', this.pure ? 'yes' : 'no'); }   // v3.66.0: Java knows, for a USB DAC's bit-perfect mode
  /** mpv's filter for the sound as set: nothing at all with Pure. */
  _afNow () { return this.pure ? '' : lavfi({ ...this._sound, headroom: this._guard }); }
  _sendAf () {
    const af = this._afNow();
    if (af === this._af) return;
    this._af = af;
    call('musicDo', 'af', af);
  }

  /** What the visualisers listen to: Android's Visualizer on mpv's sound. */
  getAnalyser () { return this._an || (this._an = new NativeAnalyser()); }
  get analyser () { return this.getAnalyser(); }
  /** Whether the visualisers may listen (Android's microphone permission). */
  get hears () { return !!this.getAnalyser().allowed; }

  // ── Android's news ────────────────────────────────────────────────
  _news (d) {
    const now = performance.now(), num = x => typeof x === 'number' && isFinite(x);
    switch (d.e) {
      case 'track':
        if (num(d.t)) { this._t = d.t; this._tAt = now; }
        if (num(d.d)) this._d = d.d;
        if (typeof d.paused === 'boolean') this._paused = d.paused;
        this._emit('track', d);
        this._emit(this._paused ? 'pause' : 'play');
        break;
      case 'pause':
        if (num(d.t)) { this._t = d.t; this._tAt = now; } else { this._t = this.currentTime; this._tAt = now; }
        this._paused = !!d.v;
        this._emit(this._paused ? 'pause' : 'play');
        break;
      case 'time': if (num(d.t)) { this._t = d.t; this._tAt = now; this._emit('time'); } break;
      case 'duration': if (num(d.d) && d.d > 0) { this._d = d.d; this._emit('loaded'); } break;
      case 'loaded': this._emit('loaded'); break;
      case 'end': this._paused = true; this._t = 0; this._tAt = now; this._emit('end'); break;
      case 'failed': this._emit('failed', d); break;
      case 'order': this._emit('order', d); break;
      case 'error': this._emit('error', d); break;
      case 'closed': this._sig = ''; this._paused = true; this._emit('closed'); break;
      case 'hires': this.hires = d.d || null; this._emit('hires', d.d); break;   // v3.66.0: how the song goes out (HiResOut.java)
    }
  }
}

// ── the visualisers' ears ───────────────────────────────────────────
const ffts = new Map();
/** An FFT of size n (a power of two): bit reversal and the turns, made once. */
function fftOf (n) {
  let f = ffts.get(n);
  if (f) return f;
  const rev = new Uint32Array(n), bits = Math.log2(n), cos = new Float32Array(n / 2), sin = new Float32Array(n / 2);
  for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) r = (r << 1) | ((i >> b) & 1); rev[i] = r; }
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos(-2 * Math.PI * i / n); sin[i] = Math.sin(-2 * Math.PI * i / n); }
  f = { rev, cos, sin, re: new Float32Array(n), im: new Float32Array(n) };
  ffts.set(n, f);
  return f;
}
/** |X[k]| / n for k below n/2, of the real samples x (already windowed). */
export function magnitudes (x, out) {
  const n = x.length, f = fftOf(n), re = f.re, im = f.im;
  for (let i = 0; i < n; i++) { re[f.rev[i]] = x[i]; im[f.rev[i]] = 0; }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1, step = n / size;
    for (let i = 0; i < n; i += size) {
      for (let j = 0, k = 0; j < half; j++, k += step) {
        const a = i + j, b = a + half, tr = re[b] * f.cos[k] - im[b] * f.sin[k], ti = re[b] * f.sin[k] + im[b] * f.cos[k];
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
      }
    }
  }
  for (let k = 0; k < n / 2; k++) out[k] = Math.hypot(re[k], im[k]) / n;
  return out;
}

/**
 * An analyser that answers as Web Audio's AnalyserNode does (the same
 * methods, and the same sums: a Blackman window, smoothing over time,
 * decibels between minDecibels and maxDecibels), from the samples Android's
 * Visualizer hears. It asks for them at most once a frame, and only while
 * something reads it. Silent (128s) until the microphone permission is
 * given, which Android asks for listening to any sound, even the app's own.
 */
export class NativeAnalyser {
  constructor () {
    let vi = {};
    try { vi = JSON.parse(call('vizInfo') || '{}') || {}; } catch (_) {}
    this.native = true;
    this.allowed = vi.allowed !== false;
    this.context = { sampleRate: vi.rate || 48000 };
    this.minDecibels = -100;
    this.maxDecibels = -30;
    this.smoothingTimeConstant = 0.8;
    this.live = false;
    this._wave = new Uint8Array(vi.size || 1024).fill(128);
    this._pulled = -1e9;
    this._specAt = -1;
    this.fftSize = 1024;
  }
  get fftSize () { return this._n; }
  set fftSize (n) {
    n = 1 << Math.round(Math.log2(Math.max(32, Math.min(32768, +n || 2048))));
    if (n === this._n) return;
    this._n = n;
    this._x = new Float32Array(n);
    this._mag = new Float32Array(n / 2);
    this._smooth = new Float32Array(n / 2);
    this._db = new Float32Array(n / 2);
    const w = this._win = new Float32Array(n);
    for (let i = 0; i < n; i++) w[i] = 0.42 - 0.5 * Math.cos(2 * Math.PI * i / n) + 0.08 * Math.cos(4 * Math.PI * i / n);
  }
  get frequencyBinCount () { return this._n / 2; }

  /** The latest samples from Android, once a frame at most. */
  _pull () {
    const now = performance.now();
    if (now - this._pulled < 12) return;
    this._pulled = now;
    const s = this.allowed ? call('vizWave') : '';
    if (!s) { if (this.live) { this._wave.fill(128); this.live = false; } return; }
    if (s.length !== this._wave.length) this._wave = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) this._wave[i] = s.charCodeAt(i) & 255;
    this.live = true;
    this._specAt = -1;
  }
  /** Sample i of the last n, as a byte (the samples Android gives, the oldest made up of silence when n is longer). */
  _byte (i, n) {
    const w = this._wave, k = w.length - n + i;
    return k >= 0 ? w[k] : 128;
  }
  getByteTimeDomainData (a) { this._pull(); const n = Math.min(a.length, this._n); for (let i = 0; i < n; i++) a[i] = this._byte(i, n); }
  getFloatTimeDomainData (a) { this._pull(); const n = Math.min(a.length, this._n); for (let i = 0; i < n; i++) a[i] = (this._byte(i, n) - 128) / 128; }
  _spectrum () {
    this._pull();
    if (this._specAt === this._pulled) return;
    this._specAt = this._pulled;
    const n = this._n, x = this._x, tau = Math.max(0, Math.min(1, this.smoothingTimeConstant));
    for (let i = 0; i < n; i++) x[i] = (this._byte(i, n) - 128) / 128 * this._win[i];
    magnitudes(x, this._mag);
    for (let k = 0; k < n / 2; k++) {
      const m = tau * this._smooth[k] + (1 - tau) * this._mag[k];
      this._smooth[k] = Number.isFinite(m) ? m : 0;
      this._db[k] = this._smooth[k] > 0 ? 20 * Math.log10(this._smooth[k]) : -Infinity;
    }
  }
  getFloatFrequencyData (a) { this._spectrum(); const n = Math.min(a.length, this._n / 2); for (let k = 0; k < n; k++) a[k] = this._db[k]; }
  getByteFrequencyData (a) {
    this._spectrum();
    const n = Math.min(a.length, this._n / 2), lo = this.minDecibels, span = this.maxDecibels - lo || 1;
    for (let k = 0; k < n; k++) { const v = 255 / span * (this._db[k] - lo); a[k] = v <= 0 || !Number.isFinite(v) ? 0 : v >= 255 ? 255 : v; }
  }
  // An AudioNode's own, for code that wires one up: there is nothing to wire here.
  connect () {}
  disconnect () {}
}
