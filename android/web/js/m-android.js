/**
 * m-android: the page's line to Android.
 *
 * Asking: window.BMAndroid, the Java side (Bridge.java). Every call goes
 * through call(), so a method missing from an older app, or a bridge that
 * failed, is an answer of undefined and never an error.
 *
 * Told: Android calls window.BMNative.event(type, data) with
 *   permission  { audio, video }    access changed
 *   remote      { action, value }   a button in the notification, on the
 *                                   lock screen or on headphones
 *   lifecycle   { state }           'foreground' or 'background'
 *   battery     { onBattery }
 *   open        { url, kind, name, mime, key }  a file opened from another
 *                                   app, or chosen with the file picker;
 *                                   kind is audio, video, image or pdf, and
 *                                   key is there when Android keeps the
 *                                   file for the app (reopen(key) later)
 *   mpv         { e, ... }          the video engine's news (m-mpv.js)
 *   update      { state, ... }      where an update from GitHub stands (m-update.js)
 *   memory      { level }           Android is short of memory: what is not
 *                                   on screen gives its memory back (m-main.js)
 *   deleted     { kind, ids, asked, cancelled, denied, error }
 *                                   what deleteMedia really deleted (m-delete.js)
 *   route       { out, bluetooth, callChannel, mode, rate, musicRate, why, ... }
 *                                   the way the sound goes out changed: a headset
 *                                   on or off, its call channel, a call (v3.55.1,
 *                                   AudioRoute.java, m-player.js route)
 * and window.BMNative.back() when Back is pressed: 'handled' when the page
 * closed something, 'background' to put the app behind the others.
 *
 * In a desktop browser (testing the page) there is no BMAndroid, and a
 * stand-in answers instead. Its mpv plays nothing, but answers as mpv
 * would, when localStorage has mock_mpv=1 (scripts/android-page.mjs).
 */
const real = typeof window.BMAndroid === 'object' && window.BMAndroid ? window.BMAndroid : null;
export const isAndroid = !!real;

const listeners = new Map();
/** fn(data) for each event of that type. Returns a function that stops it. */
export function on (type, fn) {
  if (!listeners.has(type)) listeners.set(type, new Set());
  listeners.get(type).add(fn);
  return () => listeners.get(type)?.delete(fn);
}
export function emit (type, data) {
  for (const fn of listeners.get(type) || []) { try { fn(data || {}); } catch (e) { console.error('[BM Player] ' + type + ' handler:', e); } }
}

let backHandler = () => 'background';
/** fn() decides what Back does: 'handled', 'background' or 'exit'. */
export function onBack (fn) { backHandler = fn; }

window.BMNative = {
  event (type, data) { emit(type, data); },
  back () { try { return backHandler() || 'background'; } catch (e) { console.error(e); return 'background'; } },
};

// mpv's stand-in: a clock and a few tracks, for testing the player's controls.
const ls = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } };
const fakeMpv = {
  t: 0, d: 0, paused: false, speed: 1, timer: 0, tracks: [], subs: 0,
  send (o) { setTimeout(() => emit('mpv', o), 0); },
  open (src, start, paused) {
    this.close();
    window.__bmMpv = { src, start, paused, commands: [], subs: [] };
    this.send({ e: 'start' });
    if (/fail/.test(src) || ls('mock_mpv_fail') === '1') {
      setTimeout(() => this.send({ e: 'error', text: 'mpv could not open this file.', detail: '[ffmpeg/demuxer] mov: moov atom not found\n[cplayer] Failed to recognize file format.' }), 60);
      return;
    }
    this.t = +start || 0; this.d = 125; this.paused = !!paused; this.speed = 1; this.subs = 2;
    this.tracks = [
      { id: 1, type: 'video', codec: 'hevc', selected: true, 'demux-w': 3840, 'demux-h': 2160 },
      { id: 1, type: 'audio', codec: 'aac', lang: 'kor', selected: true, 'demux-channel-count': 2 },
      { id: 2, type: 'audio', codec: 'eac3', lang: 'eng', title: 'English dub', 'demux-channel-count': 6 },
      { id: 1, type: 'sub', codec: 'mov_text', lang: 'eng', selected: true },
      { id: 2, type: 'sub', codec: 'mov_text', lang: 'ind' },
    ];
    setTimeout(() => {
      this.send({ e: 'loaded', d: this.d, w: 3840, h: 2160, format: 'mov,mp4,m4a,3gp,3g2,mj2', video: 'hevc', audio: 'aac', tracks: this.tracks });
      this.send({ e: 'duration', d: this.d });
      this.send({ e: 'video', w: 3840, h: 2160, rotate: 0 });
      this.send({ e: 'hwdec', v: 'mediacodec' });
      this.send({ e: 'pause', v: this.paused });
      this.send({ e: 'restart' });
      this.send({ e: 'time', t: this.t });
    }, 80);
    this.timer = setInterval(() => {
      if (this.paused) return;
      this.t = Math.min(this.d, this.t + 0.25 * this.speed);
      this.send({ e: 'time', t: this.t });
      if (this.t >= this.d) { this.paused = true; this.send({ e: 'eof', v: true }); this.send({ e: 'pause', v: true }); }
    }, 250);
  },
  command (a) {
    window.__bmMpv?.commands.push(a);
    const [c, p, v] = a;
    if (c === 'set' && p === 'pause') { this.paused = v === 'yes'; this.send({ e: 'pause', v: this.paused }); }
    else if (c === 'cycle' && p === 'pause') { this.paused = !this.paused; this.send({ e: 'pause', v: this.paused }); }
    else if (c === 'seek') {
      this.t = Math.max(0, Math.min(this.d, v === 'relative' ? this.t + +p : +p));
      if (this.t < this.d) this.send({ e: 'eof', v: false });
      this.send({ e: 'time', t: this.t });
      this.send({ e: 'restart' });
    } else if (c === 'set' && (p === 'sid' || p === 'aid')) {
      const type = p === 'sid' ? 'sub' : 'audio';
      for (const t of this.tracks) if (t.type === type) t.selected = String(t.id) === v;
      this.send({ e: 'tracks', list: this.tracks });
    } else if (c === 'set' && p === 'speed') { this.speed = +v || 1; this.send({ e: 'speed', v: this.speed }); }
  },
  subAdd (name, text) {
    window.__bmMpv?.subs.push({ name, text });
    for (const t of this.tracks) if (t.type === 'sub') t.selected = false;
    this.tracks.push({ id: ++this.subs, type: 'sub', codec: /\.ass$/i.test(name) ? 'ass' : 'subrip', title: name, external: true, selected: true });
    this.send({ e: 'tracks', list: this.tracks });
  },
  close () { clearInterval(this.timer); this.timer = 0; if (window.__bmMpv) window.__bmMpv.closed = true; },
};

// The music in mpv's stand-in (v3.61.0, MusicPlayer.java), when localStorage
// has mock_music=1: it keeps the queue as Android does, moves on by itself
// (mock_music_fast=1: five seconds a tick), and says so as Android would.
// What the page asked of it is in window.__bmMusic; what it told Android's
// notification is window.__bmNativePlayback.
const fakeMusic = {
  items: [], at: -1, paused: true, t: 0, d: 0, repeat: 'off', shuffle: false, timer: 0,
  rec () { return (window.__bmMusic = window.__bmMusic || { sets: [], lists: [], cmds: [] }); },
  send (o) { setTimeout(() => emit('music', o), 0); },
  tell () {
    const it = this.items[this.at];
    window.__bmNativePlayback = it ? { has: true, playing: !this.paused, title: it.title, artist: it.artist, position: this.t, duration: this.d } : { has: false };
    this.keep();
  },
  // Android's side outlives the page: kept for this tab, and playing on when the page loads again
  keep () { try { sessionStorage.setItem('mock_music_state', JSON.stringify({ items: this.items, at: this.at, paused: this.paused, t: this.t, d: this.d, repeat: this.repeat, shuffle: this.shuffle })); } catch (_) {} },
  revive () {
    let k = null; try { k = JSON.parse(sessionStorage.getItem('mock_music_state') || 'null'); } catch (_) {}
    if (!k || !k.items?.length || ls('mock_music') !== '1') return;
    Object.assign(this, k);
    window.__bmNativePlayback = { has: true, playing: !this.paused, title: this.items[this.at]?.title, position: this.t, duration: this.d };
    this.run();
  },
  track () { const it = this.items[this.at]; this.send({ e: 'track', at: this.at, id: it?.id || 0, src: it?.src || '', t: this.t, d: this.d, paused: this.paused }); this.tell(); },
  setPaused (p) { if (p === this.paused) return; this.paused = p; this.send({ e: 'pause', v: p, t: this.t }); this.tell(); },
  load (i, start, paused) {
    this.at = i; this.t = +start || 0; this.d = this.items[i]?.duration || 30;
    const it = this.items[i];
    if (/fail/.test(it?.src || '') || /fail/i.test(it?.title || '')) { this.send({ e: 'failed', id: it.id, src: it.src, title: it.title, partway: false, many: false }); if (i + 1 < this.items.length) { this.load(i + 1, 0, paused); return; } }
    if (this.paused !== paused) { this.paused = paused; }
    this.track();
    this.run();
  },
  run () {
    clearInterval(this.timer);
    this.timer = setInterval(() => {
      if (this.paused || this.at < 0) return;
      this.t += ls('mock_music_fast') === '1' ? 5 : 0.25;
      if (this.t >= this.d) this.advance(); else this.send({ e: 'time', t: this.t });
    }, 250);
  },
  advance () {
    if (this.repeat === 'one') { this.t = 0; return; }
    if (this.at < this.items.length - 1) this.load(this.at + 1, 0, false);
    else if (this.repeat === 'all') {
      if (this.shuffle && this.items.length > 1) {
        const perm = [...this.items.keys()].reverse();
        this.items = perm.map(k => this.items[k]);
        this.send({ e: 'order', perm });
      }
      this.load(0, 0, false);
    } else { this.t = 0; this.setPaused(true); this.send({ e: 'end' }); this.tell(); }
  },
  set (json) {
    const o = JSON.parse(json); this.rec().sets.push(o);
    this.items = o.items; this.repeat = o.repeat; this.shuffle = !!o.shuffle;
    if (ls('mock_music_nostart') === '1') { this.send({ e: 'error', text: 'mpv could not start, so the music plays with the phone\'s web engine.', web: true }); return; }
    this.load(o.at, o.start || 0, !o.play);
  },
  list (json) {
    const o = JSON.parse(json); this.rec().lists.push(o);
    const cur = this.items[this.at];
    this.items = o.items; this.repeat = o.repeat; this.shuffle = !!o.shuffle; this.at = o.at;
    if (cur && this.items[this.at]?.src !== cur.src) this.load(this.at, 0, this.paused);
  },
  do (c, v) {
    this.rec().cmds.push([c, v]);
    if (c === 'play') this.setPaused(false);
    else if (c === 'pause') this.setPaused(true);
    else if (c === 'toggle') this.setPaused(!this.paused);
    else if (c === 'at') this.load(+v, 0, false);
    else if (c === 'ready') this.load(+v, 0, true);
    else if (c === 'seek') { this.t = +v; this.send({ e: 'time', t: this.t }); this.tell(); }
    else if (c === 'next') { if (this.at < this.items.length - 1) this.load(this.at + 1, 0, false); }
    else if (c === 'prev') { if (this.t > 3 || this.at === 0) { this.t = 0; this.send({ e: 'time', t: 0 }); } else this.load(this.at - 1, 0, false); }
    else if (c === 'repeat') this.repeat = v;
    else if (c === 'close') { clearInterval(this.timer); this.items = []; this.at = -1; this.paused = true; this.tell(); }
  },
  /** A button in the notification, as PlaybackService gives it to MusicPlayer. */
  remote (a, v) {
    if (a === 'close') { this.do('close'); this.send({ e: 'closed' }); return; }
    this.do(a === 'seekBy' ? 'seek' : a, a === 'seekBy' ? String(this.t + (+v || 0)) : String(v ?? ''));
  },
  state () {
    if (!this.items.length) return JSON.stringify({ has: false });
    return JSON.stringify({ has: true, items: this.items, at: this.at, paused: this.paused, t: this.t, d: this.d, repeat: this.repeat, shuffle: this.shuffle, inMpv: true });
  },
};
window.__bmFakeMusic = fakeMusic;
if (!real) fakeMusic.revive();

const fakeGames = {
  have: new Set(), roms: [],
  state () {
    const g = (id, name, blurb, size, more = {}) => ({ id, name, blurb, size, extra: 0, installed: this.have.has(id), version: 1, ...more });
    return {
      builtin: [g('trail', 'Trail', 'Eat, grow, and do not run into yourself.', 5232, { keys: 'Arrow keys or W A S D, Space to pause' }), g('pairs', 'Pairs', 'Turn two cards; find the ones that match.', 5602)],
      open: [g('lj-chess', 'Chess', 'The classic game of kings and pawns.', 59600, { by: 'Frank Force', licence: 'MIT', entry: 'games/chess.html', query: 'engine=min', extra: 760668 })],
      core: { name: 'mGBA', version: '1.1.1', licence: 'MPL-2.0', size: 1200000, installed: this.have.has('core') },
      roms: this.roms, folder: null, mine: [],
    };
  },
  get (id) { setTimeout(() => { if (ls('mock_games_fail') === '1') { emit('games', { e: 'got', id, error: 'the server answered 404' }); return; } this.have.add(id); emit('games', { e: 'got', id }); }, 150); },
};

// The updater's stand-in (v3.44.0): GitHub has 9.9.0 when localStorage has
// mock_update=1, the check fails with mock_update_fail=1, and Android has not
// yet allowed installing with mock_update_perm=0. Install records the version.
const fakeUpd = {
  s: { state: 'idle', current: ls('mock_version') || 'dev', checked: 0, canInstall: true, metered: false },
  timer: 0,
  set (o) { this.s = { ...this.s, ...o }; const copy = { ...this.s }; setTimeout(() => emit('update', copy), 0); },
  check () {
    window.__bmUpdChecks = (window.__bmUpdChecks || 0) + 1;
    this.set({ state: 'checking', error: undefined, errorKind: undefined });
    setTimeout(() => {
      if (ls('mock_update_fail') === '1') { this.set({ state: 'error', error: 'GitHub could not be reached. Is the phone online?', errorKind: 'network' }); return; }
      if (ls('mock_update') === '1') this.set({ state: 'available', version: '9.9.0', latest: '9.9.0', size: 30402381, page: 'https://github.com/BritMat/bm-player/releases/tag/v9.9.0', checked: Date.now(), canInstall: ls('mock_update_perm') !== '0' });
      else this.set({ state: 'none', version: undefined, latest: this.s.current, checked: Date.now() });
    }, 120);
  },
  download () {
    if (this.s.state !== 'available') return;
    const total = this.s.size;
    let got = 0;
    this.set({ state: 'downloading', got, total, error: undefined });
    this.timer = setInterval(() => {
      got = Math.min(total, got + total / 6);
      if (got >= total) { clearInterval(this.timer); this.set({ state: 'ready', got: undefined, total: undefined }); }
      else this.set({ got });
    }, ls('mock_update_slow') === '1' ? 700 : 90);
  },
  cancel () { clearInterval(this.timer); window.__bmUpdCancelled = true; this.set({ state: 'available', got: undefined, total: undefined }); },
  install () {
    if (this.s.state !== 'ready' && this.s.state !== 'installing') return;
    if (this.s.canInstall === false) { this.set({ error: 'Android needs your OK first: allow BM Player to install apps, then come back.', errorKind: 'permission' }); return; }
    window.__bmInstalled = this.s.version;
    this.set({ state: 'installing', error: undefined });
  },
  allow () { window.__bmAllowAsked = true; ls('mock_update_perm', '1'); this.set({ canInstall: true, error: undefined }); },
};

// The stand-in, for a desktop browser.
const MOCK = {
  mpvState: () => JSON.stringify(ls('mock_mpv') === '1' ? { available: true, off: false, release: 'test' } : { available: false, reason: 'This is a desktop browser.' }),
  mpvEnable () {},
  mpvOpen (src, start, paused) { fakeMpv.open(src, start, paused); },
  mpvOpenStream (json) { const o = JSON.parse(json); window.__bmStream = o; fakeMpv.open(o.url, 0, !!o.paused); },   // v3.69.0: a TV channel
  mpvCommand (json) { fakeMpv.command(JSON.parse(json)); },
  mpvClose () { fakeMpv.close(); },
  mpvSubAdd (name, text) { fakeMpv.subAdd(name, text); },
  musicInfo: () => JSON.stringify(ls('mock_music') === '1' ? { available: true, web: ls('mock_music_web') === '1' } : { available: false, reason: 'This is a desktop browser.' }),
  musicChoose (mpv) { ls('mock_music_web', mpv ? '0' : '1'); },
  musicSet (json) { fakeMusic.set(json); },
  musicList (json) { fakeMusic.list(json); },
  musicDo (c, v) { fakeMusic.do(c, v); },
  musicState: () => fakeMusic.state(),
  // a beat at 2 Hz, louder in the low notes, as Android's Visualizer would hear the music playing
  vizWave: () => {
    if (fakeMusic.paused) return '';
    const t = performance.now() / 1000; let s = '';
    for (let i = 0; i < 1024; i++) s += String.fromCharCode(128 + Math.round(90 * Math.exp(-6 * ((t + i / 48000) % 0.5)) * Math.sin(2 * Math.PI * 110 * i / 48000)));
    return s;
  },
  vizInfo: () => JSON.stringify({ ok: true, allowed: MOCK.permission('mic') === 'granted', rate: 48000, size: 1024 }),
  videoShown (on) { window.__bmVideoShown = !!on; },
  // v3.61.0: the Games tab's stand-in (Games.java): two of ours, one by someone else, the GBA player not here yet
  gamesState: () => JSON.stringify(fakeGames.state()),
  gamesGet (id) { fakeGames.get(id); },
  gamesRemove (id) { fakeGames.have.delete(id); return true; },
  gamesAddRoms () { fakeGames.roms.push({ id: 'abcdef012345', name: 'My Game' }); setTimeout(() => emit('games', { e: 'changed', added: 1 }), 50); },
  gamesRemoveRom (id) { fakeGames.roms = fakeGames.roms.filter(r => r.id !== id); },
  gamesPickFolder () {},
  gamesClearFolder () {},
  gameOpen (url, name, pad, bg) { window.__bmGameOpen = { url, name, pad, bg }; },
  openWith (src) { window.__bmOpenWith = src; },
  info: () => JSON.stringify({ version: ls('mock_version') || 'dev', versionCode: 0, sdk: +(ls('mock_sdk') || 34), release: '14', device: 'Desktop browser (test)', abis: [], webview: navigator.userAgent }),
  updateState: () => JSON.stringify(fakeUpd.s),
  updateCheck (manual) { fakeUpd.check(manual); },
  updateDownload () { fakeUpd.download(); },
  updateCancel () { fakeUpd.cancel(); },
  updateInstall () { fakeUpd.install(); },
  updateAllowInstalls () { fakeUpd.allow(); },
  ready () {},
  permission: k => { try { return localStorage.getItem('mock_perm_' + k) || 'granted'; } catch (e) { return 'granted'; } },
  requestPermission (k) { try { localStorage.setItem('mock_perm_' + k, 'granted'); } catch (e) {} setTimeout(() => emit('permission', { audio: MOCK.permission('audio'), video: MOCK.permission('video'), image: MOCK.permission('image') }), 200); },
  // v3.42.0: the video player's swipes, the battery in its corner, files kept for Home, sharing
  screenBrightness: () => (window.__bmBright ?? 0.5),
  volume: () => JSON.stringify({ v: window.__bmVol ?? 8, max: 15 }),
  setVolume (v) { window.__bmVol = v; },
  batteryLevel: () => 76,
  reopen: key => (window.__bmDocs || {})[key] || null,
  shareFile (src, type) { window.__bmSharedFile = [src, type]; },
  // v3.45.0: several shared at once, and deleting. mock_delete says what the
  // person answers Android: 'yes' (the default), 'no', or 'denied' (no access).
  shareFiles (json) { window.__bmSharedFiles = JSON.parse(json); },
  deleteMedia (json) {
    const o = JSON.parse(json), how = ls('mock_delete') || 'yes';
    (window.__bmDeleted = window.__bmDeleted || []).push(o);
    const base = { kind: o.kind, asked: o.ids.length };
    setTimeout(() => emit('deleted', how === 'no' ? { ...base, ids: [], cancelled: true }
      : how === 'denied' ? { ...base, ids: [], denied: true, error: 'BM Player may not change files on this phone. Allow it Files and media (storage) in the app\'s settings to delete from here.' }
        : { ...base, ids: o.ids }), 120);
  },
  openAppSettings () {},
  playback (json) { window.__bmPlayback = JSON.parse(json); },
  orientation (m) { window.__bmOrientation = m; },
  pip (json) { window.__bmPip = JSON.parse(json); },
  pipSupported () { return true; },
  immersive (on) { window.__bmImmersive = !!on; },
  keepScreenOn (on) { window.__bmAwake = !!on; },
  bars (c, light) { window.__bmBars = [c, light]; },
  brightness (v) { window.__bmBright = v; },
  onBattery: () => false,
  openUrl (u) { window.__bmOpened = u; },
  toast (t) { console.log('[toast]', t); },
  share (t) { window.__bmShared = t; },
  log (t) { console.log('[log]', t); },
  logText: () => window.__bmLogText || '(The Android app keeps its log. This is a desktop browser.)',
  // v3.50.0: lyrics kept on the phone (LyricsStore.java), here in the browser's storage
  lyricsRead: n => ls('mock_lyr_' + n),
  lyricsWrite (n, json) { if (!/^[a-z0-9-]{1,96}$/.test(n)) return false; ls('mock_lyr_' + n, json); return true; },
  lyricsCount () { let c = 0; for (let i = 0; i < localStorage.length; i++) if (/^mock_lyr_sf-/.test(localStorage.key(i) || '')) c++; return c; },
  lyricsClear () {
    const keys = []; let c = 0;
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i) || ''; if (k.startsWith('mock_lyr_') && k !== 'mock_lyr_pins') keys.push(k); }
    for (const k of keys) { if (k.startsWith('mock_lyr_sf-')) c++; localStorage.removeItem(k); }
    return c;
  },
  background () {},
  exit () {},
  // v3.69.0: the Tools tab's saving into Downloads (Downloads.java), here kept in the page for the checks
  saveBegin (name, mime) { const id = 'm' + Date.now() + Math.random().toString(36).slice(2, 6); (window.__bmSaving = window.__bmSaving || {})[id] = { name, mime, parts: [] }; return id; },
  saveChunk (id, b64) { const f = window.__bmSaving?.[id]; if (!f) return false; f.parts.push(b64); return true; },
  saveEnd (id) {
    const f = window.__bmSaving?.[id]; if (!f) return JSON.stringify({ error: 'the file was not started' });
    delete window.__bmSaving[id];
    const size = f.parts.reduce((n, p) => n + atob(p).length, 0);
    (window.__bmSaved = window.__bmSaved || []).push({ name: f.name, mime: f.mime, size, first: f.parts.length ? atob(f.parts[0]).slice(0, 8) : '' });
    return JSON.stringify({ ok: true, name: f.name, where: 'Download/BM Player', size });
  },
};
const bridge = real || MOCK;

/** Whether Android (or the stand-in) has that method: an older app may not. */
export const has = name => typeof bridge[name] === 'function';

/** BMAndroid[name](...args), or undefined if it is missing or fails. */
export function call (name, ...args) {
  try { const f = bridge[name]; return typeof f === 'function' ? f.apply(bridge, args) : undefined; }
  catch (e) { console.warn('[BM Player] Android ' + name + ':', e); return undefined; }
}

export const info = (() => { try { return JSON.parse(call('info') || '{}'); } catch (e) { return {}; } })();

/** 'granted', 'ask' or 'denied' for 'audio', 'video', 'image' or 'mic'. */
export const permission = kind => call('permission', kind) || 'granted';
