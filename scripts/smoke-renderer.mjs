#!/usr/bin/env node
/**
 * BM Player — headless renderer smoke test
 *
 * Parsing proves a file is valid JavaScript. Contracts prove the seams line
 * up. Neither proves the app actually starts. This does: it loads the real
 * index.html into jsdom, stubs the preload bridge and the browser APIs
 * Electron would provide (WebGL, canvas, IntersectionObserver, pdfjsLib),
 * imports app.js for real, and asserts the renderer reaches a live state.
 *
 * Any exception thrown during boot — a null dereference, a missing method,
 * a bad destructure — fails the run with a real stack trace.
 *
 * Run with: npm run test:smoke
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const results = [];
const pass = n => { results.push({ n, ok: true }); console.log('  \x1b[32m✓\x1b[0m ' + n); };
const fail = (n, e) => {
  results.push({ n, ok: false, e });
  console.log('  \x1b[31m✗\x1b[0m ' + n);
  if (e) console.log('      ' + String(e.stack || e.message || e).split('\n').slice(0, 4).join('\n      '));
};

/* Fixture folder: a mix of images and audio, with names chosen to exercise
   the escaping and URL-encoding paths that have broken before. */
const FIXTURE_FILES = [
  { path: '/fixtures/photos/beach.jpg',            name: 'beach.jpg',            dir: '/fixtures/photos', size: 240000, mtime: 1700000000000 },
  { path: '/fixtures/photos/Rock & Roll <live>.png', name: 'Rock & Roll <live>.png', dir: '/fixtures/photos', size: 100,   mtime: 1700000100000 },
  { path: '/fixtures/photos/holiday #3.webp',      name: 'holiday #3.webp',      dir: '/fixtures/photos', size: 999999, mtime: 1700000200000 },
  { path: '/fixtures/music/01 - track.mp3',        name: '01 - track.mp3',       dir: '/fixtures/music',  size: 5000000, mtime: 1700000300000 },
  { path: '/fixtures/music/02 - another.flac',     name: '02 - another.flac',    dir: '/fixtures/music',  size: 9000000, mtime: 1700000400000 },
  { path: '/fixtures/music/song & co.ogg',         name: 'song & co.ogg',        dir: '/fixtures/music',  size: 300,     mtime: 1700000500000 },
];

/* Callbacks the renderer registers with the preload bridge. The old stub
   discarded them, so PiP state and mpv property handling never ran at all. */
const bridge = { pip: [], prop: [], ev: [], status: [], opened: [], pipCalls: [], state: [] };
const firePip  = on => bridge.pip.forEach(cb => cb(on));
const fireProp = (name, data) => bridge.prop.forEach(cb => cb({ name, data }));
const fireEvent = ev => bridge.ev.forEach(cb => cb(ev));   // mpv's events: end-file and the like (v3.46.0)
const fireStatus = state => bridge.status.forEach(cb => cb({ state }));   // mpv started, stopped, started again

/* ── stub the Electron preload bridge ───────────────────────────── */
const ipcCalls = [];
const noop = () => {};
const asyncNull = (...a) => { ipcCalls.push(a); return Promise.resolve(null); };
function makeApi() {
  const group = (...names) => Object.fromEntries(names.map(n => [n, asyncNull]));
  return {
    // Only methods the real preload exposes. This used to offer getProp,
    // setProp and tracks, which don't exist, so a test could pass against them.
    mpv: { ...group('cmd', 'open'), thumbAt: async () => null,
           onProp: cb => { bridge.prop.push(cb); }, onEvent: cb => { bridge.ev.push(cb); }, onStatus: cb => { bridge.status.push(cb); }, onOpened: cb => { bridge.opened.push(cb); },
           onMediaProps: noop },
    win: { ...group('minimize', 'maximize', 'close', 'fullscreen', 'theatre', 'alwaysOnTop'),
           isFs: async () => false,
           pip: async v => { bridge.pipCalls.push(v); },
           pipSize: async () => { bridge.pipSizeCalls = (bridge.pipSizeCalls || 0) + 1; return { width: 480, height: 270 }; },
           onPipState: cb => { bridge.pip.push(cb); },
           onState: cb => { bridge.state.push(cb); } },
    dialog: group('openFiles', 'openSub', 'openPDF', 'savePDF', 'openM3u', 'saveM3u'),
    gallery: {
      browse: async () => '/fixtures/photos',
      scan:   async () => FIXTURE_FILES,
      thumb:  async () => null,          // no OS thumbnailer under test
    },
    music: { tags: async paths => paths.map(p => ({
      path: p, title: 'Title ' + p.slice(-5), artist: 'Artist A',
      album: 'Album One', year: 2024, trackNo: 1, duration: 183, cover: null,
    })),
      lyrics: async (file, meta, opts) => { bridge.lyricsAsked = (bridge.lyricsAsked || []).concat([{ file, meta, opts }]); return bridge.lyrics || { source: 'none' }; },
      // v3.39.0: searched, chosen, loaded, taken back, YouTube, yt-dlp's state
      lyricsSearch: async (query, meta) => { (bridge.lyr ||= {}).searched = { query, meta }; return bridge.lyr.results || { results: [] }; },
      lyricsPick: async (file, meta, id) => { (bridge.lyr ||= {}).picked = { file, id }; return bridge.lyr.pick || { source: 'none' }; },
      lyricsLoad: async (file, meta, path) => { (bridge.lyr ||= {}).loaded = { file, path }; return bridge.lyr.load || { source: 'none', canceled: true }; },
      lyricsUnpin: async file => { (bridge.lyr ||= {}).unpinned = file; return true; },
      lyricsYoutube: async (file, meta) => { (bridge.lyr ||= {}).youtube = (bridge.lyr.youtube || 0) + 1; return bridge.lyr.yt || { source: 'none' }; },
      // v3.50.0: saved lyrics counted and cleared, and written beside the song
      lyricsSaved: async () => ({ count: bridge.lyrSaved || 0 }),
      lyricsClearSaved: async () => { const n = bridge.lyrSaved || 0; bridge.lyrSaved = 0; return { removed: n }; },
      lyricsSaveLrc: async (file, text) => { (bridge.lyr ||= {}).savedLrc = { file, text }; return bridge.lyr.saveLrc || { ok: true, path: file.replace(/\.[^.]+$/, '.lrc') }; },
      ytdlp: async () => ({ available: true, installed: !!bridge.lyr?.ytInstalled }) },
    files: { pathOf: f => (bridge.pathOf ? bridge.pathOf(f) : (f && f.fakePath) || '') },
    power: { battery: async () => !!bridge.battery, onBattery: cb => { bridge.batteryCb = cb; } },
    adj: group('subDelay', 'audioDelay', 'resetSub', 'resetAudio'),
    app: { ...group('perfInfo', 'version', 'getPlugins', 'setPluginEnabled', 'openPluginsDir', 'addRecent'),
           diagnostics: async () => ({
             app: { version: '3.2.0', packaged: false, liteBuild: false, appPath: '/app', userData: '/ud' },
             versions: { electron: '44.3.0', chrome: '140', node: '22', v8: '14' },
             system: { platform: 'linux', arch: 'x64', release: '6.0', cpu: 'Test CPU', cpuCount: 4, totalMemGB: 8, freeMemGB: 4 },
             mpv: { found: false, path: null, version: null, connected: false },
             gpu: {}, caches: { thumbsMB: 1.2, coversMB: 0.3 }, window: null, errorLog: null,
           }),
           onFirstRun: noop, onUpdaterStatus: noop },
    pdfFile: group('write'),
    plugins: group('list', 'enable', 'disable'),
    subs: group('openFile'),
    // v3.53.0: the Games tab
    games: (() => { const g = bridge.games = { calls: [], state: { builtin: [
        { id: 'trail', name: 'Trail', blurb: 'Steer a line.', keys: 'Arrow keys', version: 1, size: 5232, installed: false },
        { id: 'mines', name: 'Mines', blurb: 'Open every square.', keys: 'Click', version: 1, size: 7401, installed: true }],
        open: [{ id: 'lj-chess', name: 'Chess', blurb: 'The classic game of kings and pawns.', keys: '', by: 'Frank Force', licence: 'MIT', source: 'https://github.com/KilledByAPixel/LittleJSArcade', entry: 'games/chess.html', query: 'engine=min', version: 1, size: 59000, extra: 760000, installed: false }],
        core: { name: 'mGBA', version: '1.1.1', licence: 'MPL-2.0', size: 2230277, installed: false },
        roms: [{ id: 'aaaaaaaaaaaa', name: 'My Game', file: '/games/My Game.gba', missing: false }, { id: 'bbbbbbbbbbbb', name: 'Lost <b>One</b>', file: '/games/Lost.gba', missing: true }],
        folder: null, mine: [] } };
      const did = (n, f) => async (...a) => { g.calls.push([n, ...a]); return f ? f(...a) : { ok: true }; };
      return { list: did('list', () => JSON.parse(JSON.stringify(g.state))),
        get: did('get', id => { if (g.fail) return { error: g.fail }; g.state.builtin.concat(g.state.open).find(x => x.id === id).installed = true; return { ok: true }; }),
        remove: did('remove', id => { g.state.builtin.concat(g.state.open).find(x => x.id === id).installed = false; return { ok: true }; }),
        core: did('core', () => { if (g.fail) return { error: g.fail }; g.state.core.installed = true; return { ok: true }; }), removeCore: did('removeCore'),
        addRoms: did('addRoms', () => { g.state.roms.push({ id: 'cccccccccccc', name: 'Added', file: '/games/Added.gba', missing: false }); return { added: 1 }; }),
        removeRom: did('removeRom', id => { g.state.roms = g.state.roms.filter(r => r.id !== id); return { ok: true }; }),
        pickFolder: did('pickFolder', () => { g.state.folder = '/my games'; g.state.mine = [{ id: 'dddddddddddd', name: 'Space Rocks', entry: 'index.html' }, { id: 'eeeeeeeeeeee', name: 'Loose One', entry: 'Loose One.html' }]; return { folder: g.state.folder }; }),
        clearFolder: did('clearFolder', () => { g.state.folder = null; g.state.mine = []; return { ok: true }; }) }; })(),
    // v3.52.0: the playlist is fetched and kept by the app
    tv: { load: async src => { (bridge.tvAsked ||= []).push(src); return bridge.tvLoad ? bridge.tvLoad(src) : { error: 'no playlist in this test' }; },
          restore: async () => bridge.tvKept || null, forget: async () => true },
    onOpenFile: noop, onMenu: noop,
  };
}

/* ── stub the browser APIs Electron would provide ───────────────── */
function installBrowserStubs(win) {
  const ctx2d = () => new Proxy({}, {
    get: (_, p) => {
      if (p === 'canvas') return { width: 800, height: 600 };
      if (p === 'createRadialGradient' || p === 'createLinearGradient')
        return () => ({ addColorStop: noop });
      if (p === 'getImageData') return () => ({ data: new Uint8ClampedArray(4) });
      if (p === 'createImageData') return (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(Math.max(1, w * h * 4)) });
      if (p === 'measureText') return () => ({ width: 10 });
      return () => undefined;
    }
  });
  win.HTMLCanvasElement.prototype.getContext = function (type) {
    // No WebGL in jsdom. FluidFX and Fox are both written to throw here and
    // fall back, so returning null is the realistic test.
    if (String(type).startsWith('webgl')) return null;
    return ctx2d();
  };
  win.HTMLCanvasElement.prototype.toDataURL = () => 'data:image/png;base64,';
  // a path drawn in one go (the Crow Field's stubble and wheat, v3.71.0)
  win.Path2D = globalThis.Path2D = class { moveTo () {} lineTo () {} quadraticCurveTo () {} bezierCurveTo () {} arc () {} ellipse () {} rect () {} closePath () {} };
  win.HTMLMediaElement.prototype.play = () => Promise.resolve();
  win.requestAnimationFrame = cb => setTimeout(() => cb(performance.now()), 0);
  win.cancelAnimationFrame = clearTimeout;
  win.matchMedia = () => ({ matches: false, addListener: noop, removeListener: noop, addEventListener: noop, removeEventListener: noop });
  win.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  win.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  win.scrollTo = noop;
  win.Element.prototype.scrollIntoView = noop;
  // pdf.js / three.js / pdf-lib are vendored <script> tags jsdom won't run.
  win.pdfjsLib = { GlobalWorkerOptions: {}, getDocument: () => ({ promise: Promise.resolve(null) }), Util: { transform: () => [1, 0, 0, 1, 0, 0] } };
  win.THREE = undefined;
  win.PDFLib = undefined;
}

const tick = ms => new Promise(r => setTimeout(r, ms));
async function step(name, fn) {
  try { await fn(); pass(name); } catch (e) { fail(name, e); }
}


/* ── stub Web Audio so audio-engine.js builds a real graph ──────── */
function installAudioStubs(win) {
  const connections = [];
  class Param {
    constructor(v) { this.value = v; this.glides = 0; this.cancels = 0; }
    setTargetAtTime(v) { this.value = v; this.glides++; }
    cancelScheduledValues() { this.cancels++; }
  }
  // outs: what a node is connected to now, so a test can follow the sound
  // through the graph (v3.47.0: effects come and go with the settings).
  class Node {
    constructor(kind) { this.kind = kind; this.outs = new Set(); }
    connect(dest) { connections.push([this.kind, dest && dest.kind]); this.outs.add(dest); return dest; }
    disconnect(dest) { if (dest === undefined) this.outs.clear(); else this.outs.delete(dest); }
  }
  class Analyser extends Node {
    constructor() { super('analyser'); this.fftSize = 2048; this.smoothingTimeConstant = 0.8; }
    get frequencyBinCount() { return this.fftSize / 2; }
    getByteFrequencyData(a) { a.fill(0); }
    getByteTimeDomainData(a) { a.fill(128); }
  }
  const made = { n: 0 };
  win.AudioContext = class {
    constructor() { made.n++; this.state = 'running'; this.currentTime = 0; this.destination = new Node('destination'); }
    createMediaElementSource() { return new Node('source'); }
    createBiquadFilter() { const n = new Node('biquad'); n.type = ''; n.frequency = new Param(0); n.Q = new Param(1); n.gain = new Param(0); return n; }
    createGain() { const n = new Node('gain'); n.gain = new Param(1); return n; }
    createAnalyser() { return new Analyser(); }
    // the sound effects' nodes (v3.46.0)
    createChannelSplitter() { return new Node('splitter'); }
    createChannelMerger() { return new Node('merger'); }
    createDynamicsCompressor() { const n = new Node('compressor'); for (const k of ['threshold', 'knee', 'ratio', 'attack', 'release']) n[k] = new Param(0); return n; }
    // the sound modes' nodes (v3.49.0): echoes, 8D's and lo-fi's slow swings
    createDelay() { const n = new Node('delay'); n.delayTime = new Param(0); return n; }
    createOscillator() { const n = new Node('oscillator'); n.type = 'sine'; n.frequency = new Param(440); n.started = 0; n.stopped = 0; n.start = () => { n.started++; }; n.stop = () => { n.stopped++; }; return n; }
    resume() { this.state = 'running'; return Promise.resolve(); }
    suspend() { this.state = 'suspended'; return Promise.resolve(); }
    close() { this.state = 'closed'; return Promise.resolve(); }
  };
  // jsdom's HTMLAudioElement can't decode anything; make it announce support
  // for the formats Chromium handles so canPlay() exercises the real branch.
  win.HTMLMediaElement.prototype.canPlayType = function (mime) {
    return /mpeg|mp4|aac|ogg|flac|wav|webm/.test(mime) ? 'probably' : '';
  };
  win.HTMLMediaElement.prototype.load = function () {};
  // jsdom defines `paused` as a getter only, so the stub needs its own
  // backing field rather than assigning through it.
  Object.defineProperty(win.HTMLMediaElement.prototype, 'paused', {
    configurable: true,
    get() { return this.__paused !== false; },
    set(v) { this.__paused = !!v; },
  });
  win.HTMLMediaElement.prototype.play = function () { this.__paused = false; this.dispatchEvent(new win.Event('play')); return Promise.resolve(); };
  win.HTMLMediaElement.prototype.pause = function () { this.__paused = true; this.dispatchEvent(new win.Event('pause')); };
  win.__audioConnections = connections;
  win.__audioContexts = made;
}

async function main() {
  console.log('\nBM Player — renderer smoke test\n');

  const html = fs.readFileSync(path.join(ROOT, 'src/index.html'), 'utf8');
  const dom = new JSDOM(html, {
    url: pathToFileURL(path.join(ROOT, 'src/index.html')).href,
    pretendToBeVisual: true,
    runScripts: 'outside-only',
    resources: undefined,
  });
  const { window } = dom;

  // Make the DOM globally visible; app.js and its modules are written for a
  // browser and reference these as free variables.
  for (const k of ['window', 'document', 'navigator', 'location', 'localStorage',
                   'sessionStorage', 'HTMLElement', 'Element', 'Node', 'Event',
                   'CustomEvent', 'MouseEvent', 'KeyboardEvent', 'getComputedStyle',
                   'requestAnimationFrame', 'cancelAnimationFrame', 'IntersectionObserver',
                   'ResizeObserver', 'matchMedia', 'Image', 'DOMParser', 'FileReader', 'Blob']) {
    if (!(k in window)) continue;
    // Node 20+ defines some of these (navigator, location) as getter-only on
    // globalThis, so plain assignment throws. defineProperty works for both.
    try { globalThis[k] = window[k]; }
    catch { Object.defineProperty(globalThis, k, { value: window[k], configurable: true, writable: true }); }
  }
  // jsdom gives a file:// document an opaque origin, which leaves
  // window.localStorage undefined — and perf.js reads it at import time.
  if (!window.localStorage) {
    const store = new Map();
    const ls = {
      getItem: k => (store.has(String(k)) ? store.get(String(k)) : null),
      setItem: (k, v) => store.set(String(k), String(v)),
      removeItem: k => store.delete(String(k)),
      clear: () => store.clear(),
      key: i => [...store.keys()][i] ?? null,
      get length() { return store.size; },
    };
    Object.defineProperty(window, 'localStorage', { value: ls, configurable: true });
    Object.defineProperty(window, 'sessionStorage', { value: ls, configurable: true });
  }
  globalThis.localStorage = window.localStorage;
  globalThis.sessionStorage = window.sessionStorage;

  installBrowserStubs(window);
  installAudioStubs(window);
  // Must come AFTER installAudioStubs: audio-engine.js calls `new Audio()` as
  // a free variable, and AudioContext is only defined by the stub above.
  for (const k of ['Audio', 'AudioContext', 'HTMLMediaElement', 'HTMLAudioElement']) {
    if (k in window) {
      try { globalThis[k] = window[k]; }
      catch { Object.defineProperty(globalThis, k, { value: window[k], configurable: true, writable: true }); }
    }
  }
  for (const k of ['requestAnimationFrame', 'cancelAnimationFrame', 'IntersectionObserver',
                   'ResizeObserver', 'matchMedia']) {
    try { globalThis[k] = window[k]; }
    catch { Object.defineProperty(globalThis, k, { value: window[k], configurable: true, writable: true }); }
  }

  // Any switchDest() call with a name the app doesn't know is logged and
  // ignored. The static check only sees literal names, so a test passing one
  // through an array slipped past it. Catch every route at runtime instead.
  // app.js runs as a module under Node, so its `console` is Node's global
  // one, not jsdom's window.console. The first version of this hook watched
  // window.console and could never fire; a deliberate bad navigation proved it.
  const warnings = [];
  for (const c of new Set([globalThis.console, window.console])) {
    const realWarn = c.warn.bind(c);
    c.warn = (...a) => { warnings.push(a.map(String).join(' ')); realWarn(...a); };
  }
  globalThis.__bmWarnings = warnings;

  window.api = makeApi();
  globalThis.api = window.api;
  globalThis.fetch = () => Promise.resolve({ ok: false, status: 404, text: async () => '', arrayBuffer: async () => new ArrayBuffer(0), blob: async () => ({}) });

  const errs = [];
  window.addEventListener('error', e => errs.push(e.error || e.message));
  process.on('unhandledRejection', r => errs.push(r));

  /* ── 1. boot ─────────────────────────────────────────────────── */
  try {
    await import(pathToFileURL(path.join(ROOT, 'src/js/app.js')).href);
    pass('app.js imports without throwing');
  } catch (e) {
    fail('app.js imports without throwing', e);
    return report();
  }

  /* ── 2. DOMContentLoaded wiring ──────────────────────────────── */
  try {
    window.document.dispatchEvent(new window.Event('DOMContentLoaded', { bubbles: true }));
    await new Promise(r => setTimeout(r, 120));
    pass('DOMContentLoaded handlers run without throwing');
  } catch (e) {
    fail('DOMContentLoaded handlers run without throwing', e);
  }

  /* ── 3. the app object actually exists ───────────────────────── */
  const app = window.bmApp || globalThis.bmApp;
  app ? pass('window.bmApp is constructed') : fail('window.bmApp is constructed');

  /* ── 4. dashboards constructed ───────────────────────────────── */
  (window.bmMusic || globalThis.bmMusic)
    ? pass('window.bmMusic is constructed')
    : fail('window.bmMusic is constructed');

  /* ── 4b. the tabs most starts never open are not loaded at start (v3.47.0) ── */
  if (app) {
    const doc = window.document;
    const early = { gallery: !!window.bmGallery, pdf: !!window.bmPDF, tv: !!app.tvModule, games: !!window.bmGames || bridge.games.calls.length > 0,
      pdfTags: [...doc.querySelectorAll('script[src]')].map(x => x.getAttribute('src')).filter(x => /pdf/.test(x)) };
    if (early.gallery || early.pdf || early.tv || early.games || early.pdfTags.length) fail('the Gallery, PDF tools, TV and the PDF libraries wait until they are opened', new Error(JSON.stringify(early)));
    else pass('the Gallery, PDF tools, TV and the PDF libraries wait until they are opened');
    await step('a tab is set up the first time it opens, once, and its contents wait for it', async () => {
      const view = doc.getElementById('gallery-view');
      app.switchDest('images');
      if (!('loading' in view.dataset)) throw new Error('the Gallery showed its contents before its part was there');
      const g1 = await app.part('gallery');
      if (!g1 || g1 !== window.bmGallery) throw new Error('part("gallery") did not give window.bmGallery');
      if ('loading' in view.dataset) throw new Error('the Gallery kept its contents hidden after loading');
      app.switchDest('music'); app.switchDest('images');
      if ((await app.part('images')) !== g1) throw new Error('opening the Gallery again made a second one');
      let refused = false; try { await app.part('nothing'); } catch (_) { refused = true; }
      if (!refused) throw new Error('a part that does not exist was not refused');
    });
  }

  /* ── 5. exercise the paths that have been broken before ──────── */
  if (app) {
    for (const [name, fn] of [
      ['switchDest("gallery")', () => app.switchDest('images')],
      ['switchDest("music")',   () => app.switchDest('music')],
      ['switchDest("pdf")',     () => app.switchDest('pdf')],
      ['switchDest("video")',   () => app.switchDest('video')],
      ['goHome()',              () => app.goHome()],
      ['showOSD()',             () => {
        app.showOSD('smoke test');
        const o = window.document.getElementById('osd');
        if (!o) throw new Error('#osd is missing from index.html');
        if (o.textContent !== 'smoke test') throw new Error('#osd was not written to');
        if (!o.classList.contains('show')) throw new Error('#osd never got the .show class');
      }],
      ['stop()',                () => app.stop()],
      ['trackStep(1)',          () => app.trackStep(1)],
      ['_openCtxPanel(10,10)',  () => app._openCtxPanel(10, 10)],
      ['_closeCtxPanel()',      () => app._closeCtxPanel()],
    ]) {
      try { fn(); pass(name); } catch (e) { fail(name, e); }
    }

  }


  /* ── 6. Gallery: browse -> render -> lightbox -> filmstrip ───── */
  const gallery = app ? await app.part('gallery').catch(() => null) : null;
  if (!gallery) fail('window.bmGallery is constructed');
  else {
    pass('window.bmGallery is constructed');
    await step('gallery._browse() loads and renders', async () => {
      await gallery._browse();
      await tick(60);
      const cards = window.document.querySelectorAll('#gallery-grid .g-card');
      if (cards.length !== 3) throw new Error(`expected 3 image cards, got ${cards.length}`);
    });
    await step('filenames are escaped, not interpolated', () => {
      const grid = window.document.getElementById('gallery-grid');
      // 'Rock & Roll <live>.png' must not have produced a <live> element
      if (grid.querySelector('live')) throw new Error('filename was parsed as markup');
      const names = [...grid.querySelectorAll('.g-card-name')].map(n => n.textContent);
      if (!names.includes('Rock & Roll <live>.png')) throw new Error('escaped name lost: ' + names.join(' | '));
    });
    await step('gallery filter narrows the grid', async () => {
      gallery._filter = 'holiday';
      gallery._render();
      await tick(20);
      const n = window.document.querySelectorAll('#gallery-grid .g-card').length;
      if (n !== 1) throw new Error(`filter should leave 1 card, left ${n}`);
      gallery._filter = '';
      gallery._render();
      await tick(20);
    });
    for (const mode of ['name', 'name-desc', 'type', 'size', 'date']) {
      await step(`gallery sort "${mode}"`, () => {
        gallery.sortMode = mode;
        const out = gallery._sorted();
        if (out.length !== 3) throw new Error('sort dropped rows');
      });
    }
    await step('lightbox open / nav / filmstrip / info', async () => {
      gallery._openLB(0);
      await tick(20);
      gallery._nav(1);
      gallery._nav(-1);
      const strip = window.document.getElementById('lb-filmstrip');
      if (!strip || !strip.children.length) throw new Error('filmstrip rendered nothing');
      const drawer = window.document.getElementById('lb-info-drawer');
      if (!drawer || !drawer.children.length) throw new Error('info drawer rendered nothing');
      gallery._closeLB();
    });
    await step('slideshow toggles on and off cleanly', () => {
      gallery._toggleSlideshow(true);
      if (!gallery._slideshow) throw new Error('slideshow did not start');
      gallery._toggleSlideshow(false);
      if (gallery._slideshow) throw new Error('slideshow did not stop');
    });
  }

  /* ── 7. Music: load -> tags -> sort -> shuffle/repeat -> advance ─ */
  const music = window.bmMusic;
  if (music) {
    await step('music._load() finds audio and builds a queue', async () => {
      await music._load('/fixtures/music');
      await tick(120);
      if (music.tracks.length !== 3) throw new Error(`expected 3 tracks, got ${music.tracks.length}`);
      if (!music.queue || !music.queue.length) throw new Error('queue was not built');
    });
    await step('tags arrive and reach the rendered rows', async () => {
      await tick(150);
      const names = [...window.document.querySelectorAll('#music-tracks .tr-name')].map(n => n.textContent);
      if (!names.some(n => n.startsWith('Title '))) throw new Error('tag titles never rendered: ' + names.join(' | '));
    });
    for (const mode of ['name', 'artist', 'album', 'year', 'type']) {
      await step(`music sort "${mode}"`, () => {
        const out = music._sorted(music.tracks, mode);
        if (out.length !== 3) throw new Error('sort dropped rows');
      });
    }
    await step('music filter narrows the list', () => {
      music._filter = 'another';
      const out = music._sorted(music.tracks, 'name');
      if (out.length !== 1) throw new Error(`filter should leave 1 track, left ${out.length}`);
      music._filter = '';
    });
    await step('shuffle keeps every track exactly once', () => {
      const before = music.tracks.map(t => t.path).sort().join('|');
      music._toggleShuffle();
      const after = music.queue.map(t => t.path).sort().join('|');
      if (before !== after) throw new Error('shuffle lost or duplicated tracks');
      music._toggleShuffle();
    });
    await step('repeat cycles off -> all -> one -> off', () => {
      music.repeat = 'off';
      const seq = [music._cycleRepeat(), music._cycleRepeat(), music._cycleRepeat()];
      if (seq.join(',') !== 'all,one,off') throw new Error('got ' + seq.join(','));
    });
    await step('advance() walks the queue and stops at the end', () => {
      music.repeat = 'off';
      music.play(music.queue[0].path, 0);
      music.advance();
      if (music.queueIdx !== 1) throw new Error('advance did not move to index 1, got ' + music.queueIdx);
      music.queueIdx = music.queue.length - 1;
      music.advance();                       // past the end: must not throw
    });
    await step('repeat=all wraps to the first track', () => {
      music.repeat = 'all';
      music.queueIdx = music.queue.length - 1;
      music.advance();
      if (music.queueIdx !== 0) throw new Error('did not wrap, idx=' + music.queueIdx);
      music.repeat = 'off';
    });
    await step('album grouping renders headers', async () => {
      music.groupByAlbum = true;
      music._resort();
      await tick(30);
      const heads = window.document.querySelectorAll('#music-tracks .track-album-header');
      if (!heads.length) throw new Error('no album headers rendered');
      music.groupByAlbum = false;
      music._resort();
    });
  }

  /* ── 8. PDF: search debounce and cancellation ─────────────────── */
  const pdf = app ? await app.part('pdf').catch(e => { fail('the PDF tools are set up when their tab opens', e); return null; }) : null;
  if (pdf) {
    pass('window.bmPDF is constructed');
    await step('search with no document degrades quietly', async () => {
      pdf._searchDebounced('anything');
      await tick(320);
    });
    await step('empty query clears results without a scan', () => {
      pdf._sr = [1, 2]; pdf._si = 0;
      pdf._searchDebounced('   ');
      if (pdf._sr.length) throw new Error('results were not cleared');
    });
    await step('outline build handles a missing document', async () => {
      await pdf._buildOutline();
    });
  }


  /* ── 9. Audio engine ─────────────────────────────────────────── */
  const { AudioEngine } = await import(pathToFileURL(path.join(ROOT, 'src/js/audio-engine.js')).href);
  // v3.45.0: no AudioContext until a song loads. One made at start-up ran
  // all day, a sound process and its thread, in an app opened for a film.
  await step('AudioEngine builds its graph with the first song, not before, and keeps what was set', async () => {
    const made = window.__audioContexts.n;
    const eng = new AudioEngine();
    if (!eng.available) throw new Error('engine reported unavailable');
    if (eng.ctx || window.__audioContexts.n !== made) throw new Error('an AudioContext was made before any song');
    if (eng.getAnalyser() !== null) throw new Error('asking for the analyser before a song made the graph (the fox asks five times a second)');
    eng.setVolume(50); eng.setEQBand(2, 6); eng.setSpeed(1.25);
    const n0 = window.__audioConnections.length;
    await eng.load('file:///a/x.mp3', '/a/x.mp3', false);
    if (!eng.ctx || window.__audioContexts.n !== made + 1) throw new Error('loading a song did not build the graph');
    if (!eng.analyser || eng.getAnalyser() !== eng.analyser) throw new Error('no analyser once a song loaded');
    if (eng.filters[2].gain.value !== 6) throw new Error('an EQ band set before the graph was lost: ' + eng.filters[2].gain.value);
    if (Math.abs(eng.gain.gain.value - 0.5) > 1e-6) throw new Error('a volume set before the graph was lost: ' + eng.gain.gain.value);
    if (eng.el.playbackRate !== 1.25) throw new Error('the speed set before the graph was lost');
    await eng.load('file:///a/y.mp3', '/a/y.mp3', false);
    if (window.__audioContexts.n !== made + 1) throw new Error('a second song made a second AudioContext');
    if (eng.filters.length !== 15) throw new Error('expected 15 EQ bands (v3.59.0), got ' + eng.filters.length);
    // source -> the equalizer -> heard -> gain -> destination, and the
    // analyser listening at heard, BEFORE the gain (v3.36.0): the visualiser
    // must not depend on the volume. Followed by the nodes themselves: since
    // v3.47.0 the point it listens at is a gain node of its own.
    const chain = window.__audioConnections.slice(n0).map(c => c.join('>'));
    if (!eng.gain.outs.has(eng.ctx.destination)) throw new Error('the gain is not reaching the output: ' + chain.join(', '));
    if (!eng._heard.outs.has(eng.analyser) || eng._heard === eng.gain) throw new Error('the analyser is not fed from before the volume: ' + chain.join(', '));
    if (eng.gain.outs.has(eng.analyser)) throw new Error('the analyser listens after the volume again');
    if (![...eng.filters[eng.filters.length - 1].outs].includes(eng._heard)) throw new Error('the analyser does not hear the equalizer: it is not before the point it listens at');
    if (!eng.analyser.outs.has(eng.tap)) throw new Error('the analyser has no silent tap to keep it fed');
    // volume and mute are the gain's, and the audio element stays at full
    eng.setVolume(50);
    if (Math.abs(eng.gain.gain.value - 0.5) > 1e-6) throw new Error('volume 50 gave a gain of ' + eng.gain.gain.value);
    if (eng.el.volume !== 1 || eng.el.muted) throw new Error('the audio element itself was turned down, which the analyser would hear');
    eng.setMuted(true);
    if (eng.gain.gain.value !== 0) throw new Error('mute left the gain at ' + eng.gain.gain.value);
    eng.setMuted(false); eng.setVolume(130);
    if (Math.abs(eng.gain.gain.value - 1.3) > 1e-6) throw new Error('volume 130 gave a gain of ' + eng.gain.gain.value);
    if (eng.tap.gain.value !== 0) throw new Error('the tap is not silent');
    // a glide only while sound is running: one set before that would play out, from full volume, when the first song starts
    const g0 = eng.gain.gain.glides; eng.ctx.state = 'suspended'; eng.setVolume(20);
    if (eng.gain.gain.glides !== g0 || Math.abs(eng.gain.gain.value - 0.2) > 1e-6) throw new Error('with the sound not running the volume was not set at once');
    eng.ctx.state = 'running'; eng.setVolume(60);
    if (eng.gain.gain.glides !== g0 + 1) throw new Error('with the sound running the volume did not glide');
    if (!(eng.gain.gain.cancels > 0)) throw new Error('earlier glides are not cancelled, so a later volume could be ignored');
    eng.destroy();
  });

  // v3.45.0: paused or stopped for a while, the context is suspended (its
  // thread stops, the sound device is let go); playing wakes it first.
  await step('the audio rests when nothing plays and wakes to play, however playing starts', async () => {
    const was = AudioEngine.REST_MS; AudioEngine.REST_MS = 20;
    try {
      const eng = new AudioEngine();
      await eng.load('file:///a/x.mp3', '/a/x.mp3', true);
      await tick(60);
      if (eng.ctx.state !== 'running') throw new Error('it rested while the song played');
      eng.pause(); await tick(60);
      if (eng.ctx.state !== 'suspended') throw new Error('paused, the context went on running');
      await eng.play();
      if (eng.ctx.state !== 'running') throw new Error('play() did not wake it');
      await tick(60);
      if (eng.ctx.state !== 'running') throw new Error('it rested after play() although the song plays');
      eng.stop(); await tick(60);
      if (eng.ctx.state !== 'suspended') throw new Error('stopped, the context went on running');
      eng.el.play();               // the element started directly (media keys, a test)
      if (eng.ctx.state !== 'running') throw new Error('the element playing did not wake a resting context, so the song would stand still');
      eng.setEQBand(0, 5);
      eng.el.pause(); await tick(60);
      eng.setEQBand(1, -4);
      if (eng.filters[1].gain.value !== -4) throw new Error('an EQ band changed at rest did not land');
      eng.destroy();
    } finally { AudioEngine.REST_MS = was; }
  });

  await step('codec gating routes undecodable formats to mpv', () => {
    const eng = new AudioEngine();
    for (const ok of ['/a/x.mp3', '/a/x.flac', '/a/x.m4a', '/a/x.wav', '/a/x.opus']) {
      if (!eng.canPlay(ok)) throw new Error('should handle ' + ok);
    }
    // Chromium has no decoder for these; they must fall through to mpv.
    for (const no of ['/a/x.ape', '/a/x.wma', '/a/x.mka', '/a/x.mkv']) {
      if (eng.canPlay(no)) throw new Error('should NOT claim ' + no);
    }
    eng.destroy();
  });

  await step('EQ gains clamp and land on the filters', async () => {
    const eng = new AudioEngine();
    await eng.load('file:///a/x.mp3', '/a/x.mp3', false);
    eng.setEQBand(0, 40);       // over the limit
    eng.setEQBand(1, -40);
    if (eng.filters[0].gain.value !== 12)  throw new Error('high gain not clamped: ' + eng.filters[0].gain.value);
    if (eng.filters[1].gain.value !== -12) throw new Error('low gain not clamped: ' + eng.filters[1].gain.value);
    eng.setEQ([1,2,3,4,5,6,7,8,9,10,11,12,-1,-2,-3]);
    if (eng.getEQ().join(',') !== '1,2,3,4,5,6,7,8,9,10,11,12,-1,-2,-3') throw new Error('setEQ did not apply: ' + eng.getEQ());
    // ten gains from before v3.59.0 are spread over the fifteen bands (sound-chain.js eqFrom)
    eng.setSound({ eq: [6, 0, 0, 0, 0, 0, 0, 0, 0, -6] });
    const g = eng.getEQ();
    if (g.length !== 15 || g[0] !== 6 || g[14] !== -6 || g[7] !== 0) throw new Error('ten gains were not spread over fifteen: ' + g);
    eng.resetEQ();
    if (eng.getEQ().some(g => g !== 0)) throw new Error('resetEQ left gain behind');
    eng.destroy();
  });

  // The sound chain (v3.47.0, sound-chain.js): an effect is in the graph
  // only while it is on. With everything off the song goes from the file to
  // the volume through nothing else; each effect goes in at its place and
  // comes out again, and a flat equalizer settles before it leaves.
  await step('the engine puts in only the effects that are on, in order, and takes them out again', async () => {
    const { EFFECTS, settings } = await import(pathToFileURL(path.join(ROOT, 'src/js/sound-chain.js')).href);
    const eng = new AudioEngine();
    await eng.load('file:///a/x.mp3', '/a/x.mp3', false);
    const c = eng.chain, live = () => c.live.join(',');
    // what the chain counts is what is connected, from the song to the volume, and nothing besides
    const wired = when => {
      const L = c.links;
      if (L[0][0] !== eng._in || L[L.length - 1][1] !== eng.gain) throw new Error(when + ': the chain does not run from the songs to the volume');
      for (const [a, b] of L) if (!a.outs.has(b)) throw new Error(when + ': a link the chain counts is not connected');
      if (eng._in.outs.size !== 1) throw new Error(when + ': the songs feed ' + eng._in.outs.size + ' nodes');
      // v3.59.0: the song reaches the chain through its deck, its level then its fade, and the meter's tap
      const deck = eng._decks.get(eng.el);
      if (!deck || deck.src !== eng.source || !eng.source.outs.has(deck.level) || !deck.level.outs.has(deck.fade) || !deck.fade.outs.has(eng._in) || !eng.source.outs.has(eng.tapIn)) throw new Error(when + ': the song does not reach the chain through its deck');
      if (eng._heard.outs.size !== 2 || !eng._heard.outs.has(eng.analyser)) throw new Error(when + ': the point the visualiser hears feeds ' + [...eng._heard.outs].map(n => n.kind));
      for (const [id, n] of c.made) if (!c.live.includes(id) && n.output.outs.size) throw new Error(when + ': ' + id + ' is out of the chain and still connected');
    };
    eng.ctx.state = 'suspended';
    if (live() !== '' || eng.filters !== null) throw new Error('with everything off there is something in the chain: ' + live());
    if (!eng._in.outs.has(eng._heard) || !eng._heard.outs.has(eng.gain)) throw new Error('with everything off the song does not go straight to the volume');
    wired('everything off');
    eng.setEQBand(3, 4);
    if (live() !== 'eq' || eng.filters[3].gain.value !== 4) throw new Error('one band: ' + live()); wired('one band');
    eng.setFx({ night: true });
    if (live() !== 'eq,night,limit') throw new Error('night mode: ' + live()); wired('night mode');
    eng.setFx({ channels: 'mono', boost: 1.5 });
    if (live() !== 'eq,channels,night,boost,limit') throw new Error('everything: ' + live()); wired('everything');
    if (c.made.get('boost').output.gain.value !== 1.5) throw new Error('the boost is ' + c.made.get('boost').output.gain.value);
    eng.setFx({ night: false, channels: 'stereo', boost: 1 });
    if (live() !== 'eq') throw new Error('the effects off again: ' + live()); wired('effects off again');
    eng.setEQBand(3, 0);
    if (live() !== '' ) throw new Error('a flat equalizer at rest stayed in: ' + live()); wired('flat at rest');
    // playing: a flat equalizer glides to nothing, then leaves; turned up again in time, it stays
    eng.ctx.state = 'running';
    eng.setEQBand(1, 3); eng.setEQ(new Array(10).fill(0));
    if (live() !== 'eq' || eng.filters[1].gain.value !== 0) throw new Error('playing, a flat equalizer left at once or did not settle: ' + live());
    await tick(320);
    if (live() !== '') throw new Error('the settled equalizer stayed in: ' + live()); wired('settled');
    eng.setEQBand(2, 3); eng.setEQBand(2, 0); eng.setEQBand(2, 5); await tick(320);
    if (live() !== 'eq' || eng.filters[2].gain.value !== 5) throw new Error('turned up while settling, the equalizer left anyway: ' + live()); wired('turned up again');
    // the engine and mpv agree on what is on, for any settings
    eng.ctx.state = 'suspended';
    for (const s of [{ eq: [1] }, { night: true }, { channels: 'swap' }, { boost: 2 }, { eq: [0, 0, 2], channels: 'left', boost: 1.5 }, {}]) {
      eng.setSound({ eq: new Array(10).fill(0), night: false, channels: 'stereo', boost: 1, ...s });
      const want = EFFECTS.filter(e => e.on(settings(eng._sound))).map(e => e.id).join(',');
      if (live() !== want) throw new Error(`${JSON.stringify(s)}: the engine has ${live()}, mpv would have ${want}`);
      wired(JSON.stringify(s));
    }
    eng.ctx.state = 'running'; eng.setEQBand(4, 2); eng.setEQBand(4, 0);
    eng.destroy();
    if (c._fading.size) throw new Error('taken down, the engine left a timer running');
  });

  // Sound lab (v3.49.0): the modes go in and out of the chain as the other
  // effects do, at their place (after night mode, before the boost and the
  // limiter), and Slowed and Nightcore play the song slower and faster with
  // the pitch following, while the speed chosen stays what the menus show.
  await step('the sound modes go in at their place, and Slowed and Nightcore change the speed and the pitch', async () => {
    const eng = new AudioEngine();
    await eng.load('file:///a/x.mp3', '/a/x.mp3', false);
    const c = eng.chain, live = () => c.live.join(',');
    eng.ctx.state = 'suspended';
    eng.setSpeed(1.5);
    eng.setSound({ mode: 'hall' });
    if (live() !== 'hall,limit') throw new Error('concert hall: ' + live());
    if (eng.el.playbackRate !== 1.5 || eng.el.preservesPitch !== true) throw new Error('a mode with no speed of its own changed the speed or the pitch');
    eng.setSound({ mode: 'slowed', night: true, preamp: 3 });
    if (live() !== 'preamp,night,slowed,limit') throw new Error('slowed with night mode and the preamp: ' + live());
    if (Math.abs(eng.el.playbackRate - 1.5 * 0.85) > 1e-9 || eng.el.preservesPitch !== false) throw new Error(`slowed plays at ${eng.el.playbackRate} with the pitch ${eng.el.preservesPitch ? 'kept' : 'following'}`);
    if (eng.speed !== 1.5 || Math.abs(eng.rate - 1.275) > 1e-9) throw new Error(`the speed reads ${eng.speed} and the rate ${eng.rate}`);
    eng.setSpeed(2);
    if (Math.abs(eng.el.playbackRate - 1.7) > 1e-9 || eng.el.defaultPlaybackRate !== eng.el.playbackRate) throw new Error('a new speed with Slowed on: ' + eng.el.playbackRate);
    eng.setSound({ mode: 'nightcore', night: false, preamp: 0 });
    if (live() !== '' || eng.el.playbackRate !== 2.5 || eng.el.preservesPitch !== false) throw new Error(`nightcore: ${live()} at ${eng.el.playbackRate}`);
    eng.setSpeed(4);
    if (eng.el.playbackRate !== 4) throw new Error('past four times: ' + eng.el.playbackRate);
    eng.setSound({ mode: 'off' }); eng.setSpeed(1);
    if (eng.el.playbackRate !== 1 || eng.el.preservesPitch !== true) throw new Error('off again, the speed or the pitch stayed changed');
    // each mode, and clear voice, has a part in the graph that runs from the song to the volume
    for (const m of ['8d', 'bass', 'karaoke', 'lofi', 'wide']) {
      eng.setSound({ mode: m, voice: true });
      if (live() !== 'voice,' + m + ',limit') throw new Error(m + ' with clear voice: ' + live());
      const L = c.links;
      if (L[0][0] !== eng._in || L[L.length - 1][1] !== eng.gain) throw new Error(m + ': the chain does not run from the songs to the volume');
      for (const [a, b] of L) if (!a.outs.has(b)) throw new Error(m + ': a link the chain counts is not connected');
    }
    eng.setSound({ mode: 'off', voice: false });
    if (live() !== '') throw new Error('all off: ' + live());
    eng.destroy();
    // 8D's turn and lo-fi's wow are oscillators: started when made, stopped when the engine goes
    if (!c.made.get('8d')?.stop || !c.made.get('lofi')?.stop) throw new Error('8D or lo-fi cannot be stopped');
  });

  // v3.48.0: a song whose stream is lost partway (the phone's log: "decode
  // failed (code 2)", then the song skipped) is loaded again and carries on
  // from the same second, three times at most, and only then handed back.
  const fakeMedia = (el, { duration = 300 } = {}) => {
    const m = { t: 0, err: null, ready: 4, loads: 0 };
    for (const [k, get, set] of [['currentTime', () => m.t, v => { m.t = v; }], ['duration', () => duration], ['readyState', () => m.ready], ['error', () => m.err], ['seeking', () => false]])
      Object.defineProperty(el, k, { configurable: true, get, ...(set ? { set } : {}) });
    el.load = () => { m.loads++; };
    m.fire = type => el.dispatchEvent(new window.Event(type));
    m.lose = (code = 2) => { m.err = { code }; m.fire('error'); };
    m.at = t => { m.t = t; m.fire('timeupdate'); };
    return m;
  };
  await step('a song whose stream is lost partway carries on from the same second, three times at most', async () => {
    const eng = new AudioEngine(), seen = [];
    for (const k of ['fallback', 'recovered', 'ended', 'loaded']) eng.on(k, d => seen.push([k, d]));
    await eng.load('file:///a/long.mp3', '/a/long.mp3', true);
    const m = fakeMedia(eng.el);
    m.at(95);
    const warn = console.warn, said = []; console.warn = (...a) => said.push(a.join(' '));
    try {
      m.lose(2);
      if (seen.some(e => e[0] === 'fallback')) throw new Error('handed back at once, as before: the song would skip');
      if (eng.currentTime !== 95) throw new Error('while it is loaded again its time reads ' + eng.currentTime);
      await tick(360);
      if (m.loads !== 1) throw new Error('not loaded again: ' + m.loads + ' loads');
      m.t = 0; m.fire('loadedmetadata');
      if (m.t !== 95 || eng.paused) throw new Error(`back at ${m.t} s, ${eng.paused ? 'paused' : 'playing'}: it should play on from 95 s`);
      if (!seen.some(e => e[0] === 'recovered' && e[1].at === 95) || seen.some(e => e[0] === 'loaded')) throw new Error('events: ' + JSON.stringify(seen));
      for (const k of [2, 3]) { m.lose(2); await tick(300 * k + 60); m.fire('loadedmetadata'); }
      if (seen.filter(e => e[0] === 'recovered').length !== 3) throw new Error('three tries were not made');
      m.lose(2);
      const fb = seen.find(e => e[0] === 'fallback');
      if (!fb || fb[1].at !== 95 || fb[1].code !== 2 || fb[1].path !== '/a/long.mp3') throw new Error('the fourth loss was not handed back with where it got to: ' + JSON.stringify(fb));
      if (!said.some(l => /lost its stream \(a network error\) at 1:35: carrying on from there, try 1 of 3/.test(l))) throw new Error('the log does not say what happened: ' + said[0]);
    } finally { console.warn = warn; eng.destroy(); }
  });

  await step('a file that cannot be decoded has one more try partway and none at its start, a loss at the end is the end, a pause or a seek while it comes back holds', async () => {
    const warn = console.warn; console.warn = () => {};
    try {
      let eng = new AudioEngine(), seen = [];
      for (const k of ['fallback', 'ended', 'recovered']) eng.on(k, d => seen.push([k, d]));
      await eng.load('file:///a/x.mp3', '/a/x.mp3', true);
      let m = fakeMedia(eng.el);
      // before it played at all: a format this browser lacks, handed back at once
      m.lose(3);
      if (!seen.some(e => e[0] === 'fallback' && e[1].code === 3 && e[1].at === 0)) throw new Error('a song that could not be decoded from the start was not handed back at once: ' + JSON.stringify(seen));
      eng.destroy();
      // partway: once more from the same second (a stream that came mangled), then handed back
      eng = new AudioEngine(); seen = [];
      for (const k of ['fallback', 'ended', 'recovered']) eng.on(k, d => seen.push([k, d]));
      await eng.load('file:///a/x.mp3', '/a/x.mp3', true);
      m = fakeMedia(eng.el);
      m.at(40); m.lose(3);
      if (seen.some(e => e[0] === 'fallback')) throw new Error('a decode error partway was handed back with no second try');
      await tick(360); m.fire('loadedmetadata');
      if (m.t !== 40 || !seen.some(e => e[0] === 'recovered')) throw new Error('the second try did not go back to 40 s: ' + m.t);
      m.lose(3);
      if (!seen.some(e => e[0] === 'fallback' && e[1].code === 3 && e[1].at === 40)) throw new Error('the same decode error again was not handed back: ' + JSON.stringify(seen));
      eng.destroy();
      eng = new AudioEngine(); seen = [];
      for (const k of ['fallback', 'ended', 'recovered']) eng.on(k, d => seen.push([k, d]));
      await eng.load('file:///a/y.mp3', '/a/y.mp3', true);
      m = fakeMedia(eng.el, { duration: 200 });
      m.at(199.2); m.lose(2);
      if (!seen.some(e => e[0] === 'ended') || seen.some(e => e[0] === 'fallback') || eng._recovering) throw new Error('a loss in the last two seconds was not taken as the end: ' + JSON.stringify(seen));
      // a pause while it comes back: back at its place, and still paused
      m.at(60); m.lose(2); eng.pause(); await tick(360); m.fire('loadedmetadata');
      if (m.t !== 60 || !eng.paused) throw new Error(`paused while it came back: at ${m.t}, ${eng.paused ? 'paused' : 'playing'}`);
      // a seek while it comes back: goes to the new place
      await eng.play(); m.at(70); m.lose(2); eng.seek(120); await tick(700); m.fire('loadedmetadata');
      if (m.t !== 120 || eng.paused) throw new Error(`seeked to 120 while it came back: at ${m.t}, ${eng.paused ? 'paused' : 'playing'}`);
      // a song that stands still with no error at all
      const was = AudioEngine.STALL_MS; AudioEngine.STALL_MS = 300;
      try {
        await eng.load('file:///a/z.mp3', '/a/z.mp3', true);
        m = fakeMedia(eng.el); m.at(33); m.ready = 2; seen = [];
        eng._unwatch(); eng._watch();
        // looked at until it happens, three seconds at most: a fixed 700 ms failed once on the laptop's check (v3.59.0)
        const t0 = Date.now();
        while (!eng._recovering && !seen.some(e => e[0] === 'recovered') && Date.now() - t0 < 3000) await tick(20);
        if (!eng._recovering && !seen.some(e => e[0] === 'recovered')) throw new Error('a song that stood still was not loaded again: ' + JSON.stringify({ wantPlay: eng._wantPlay, paused: eng.el.paused, active: eng.active, tries: eng._tries, at: eng._at, watching: !!eng._watchT, seen }));
      } finally { AudioEngine.STALL_MS = was; }
      eng.destroy();
    } finally { console.warn = warn; }
  });

  // v3.48.0: an audio context made while the sound went to a call runs at 8
  // or 16 kHz (a phone's log: "BiquadFilter 8000 outside [0, 4000]"). The
  // desktop makes it again at 48000. On the phone (v3.55.1) the web engine
  // still sent that out at the call's rate, so the song plays from the audio
  // element instead, until the way out changes (renew).
  await step('at a call\'s rate: the desktop makes the context again at 48000, the phone plays plain until the way out changes', async () => {
    const Real = window.AudioContext, made = [];
    window.AudioContext = class extends Real {
      constructor (o) { super(o); this.opts = o; this.sampleRate = o && o.sampleRate ? o.sampleRate : 8000; made.push(this); }
    };
    const warn = console.warn; console.warn = () => {};
    const ua = Object.getOwnPropertyDescriptor(window.navigator, 'userAgent');
    try {
      let eng = new AudioEngine();
      await eng.load('file:///a/x.mp3', '/a/x.mp3', false);
      if (eng.ctx.sampleRate !== 48000 || made.length !== 2 || made[0].state !== 'closed') throw new Error(`rates ${made.map(c => c.sampleRate + ' ' + c.state).join(', ')}`);
      if (made[0].opts !== undefined) throw new Error('the desktop asked for a latency: ' + JSON.stringify(made[0].opts));
      eng.destroy();
      made.length = 0;
      Object.defineProperty(window.navigator, 'userAgent', { configurable: true, get: () => 'Mozilla/5.0 (Linux; Android 14) BMPlayerAndroid/3.48.0' });
      eng = new AudioEngine();
      const told = []; eng.on('plain', d => told.push(d.rate)); eng.on('renewed', d => told.push('renewed ' + d.plain));
      await eng.load('file:///a/x.mp3', '/a/x.mp3', false);
      if (made.length !== 1 || made[0].opts?.latencyHint !== 'playback' || made[0].state !== 'closed') throw new Error('the phone: ' + JSON.stringify(made.map(c => [c.opts, c.state])));
      if (!eng.plain || eng.ctx || eng.getAnalyser() !== null || told[0] !== 8000) throw new Error(`the phone at 8000 Hz: plain ${eng.plain}, context ${!!eng.ctx}, told ${told}`);
      eng.setVolume(60);
      if (Math.abs(eng.el.volume - 0.6) > 1e-9) throw new Error('plain, the volume is the element\'s: ' + eng.el.volume);
      eng.setVolume(120);
      if (eng.el.volume !== 1) throw new Error('plain, the element stops at full: ' + eng.el.volume);
      eng.setVolume(100);
      // the way out changes, and the web engine is at a music rate again
      const el0 = eng.el; eng._Ctx = Real; made.length = 0;
      eng.renew('test');
      if (eng.plain || !eng.ctx || eng.el === el0 || !eng.getAnalyser() || eng.el.volume !== 1 || el0.getAttribute('src')) throw new Error(`renewed: plain ${eng.plain}, context ${!!eng.ctx}, new element ${eng.el !== el0}`);
      if (eng.ctx.sampleRate < 32000 || told[told.length - 1] !== 'renewed false') throw new Error('renewed at ' + eng.ctx.sampleRate + ', told ' + told);
      eng.destroy();
    } finally {
      window.AudioContext = Real; console.warn = warn;
      if (ua) Object.defineProperty(window.navigator, 'userAgent', ua); else delete window.navigator.userAgent;
    }
  });

  // Since v3.36.0 all of the volume is the gain node's, and the audio element
  // stays at full: the element's own volume is applied before the analyser.
  await step('the whole volume range is the gain node\'s, and the element stays at full', async () => {
    const eng = new AudioEngine();
    await eng.load('file:///a/x.mp3', '/a/x.mp3', false);
    eng.setVolume(80);
    if (eng.el.volume !== 1 || Math.abs(eng.gain.gain.value - 0.8) > 1e-9) throw new Error('80% wrong: element ' + eng.el.volume + ', gain ' + eng.gain.gain.value);
    eng.setVolume(130);
    if (eng.el.volume !== 1) throw new Error('element volume should stay at 1');
    if (eng.gain.gain.value !== 1.3) throw new Error('gain node should carry the boost, got ' + eng.gain.gain.value);
    eng.setVolume(-5);
    if (eng.gain.gain.value !== 0) throw new Error('negative volume not clamped');
    eng.setVolume(500);
    if (eng.gain.gain.value !== 1.3) throw new Error('volume not capped at 130');
    eng.destroy();
  });

  await step('transport events fire in order', async () => {
    const eng = new AudioEngine();
    const seen = [];
    eng.on('play', () => seen.push('play')).on('pause', () => seen.push('pause')).on('ended', () => seen.push('ended'));
    await eng.load('file:///a/x.mp3', '/a/x.mp3', true);
    eng.pause();
    eng.el.dispatchEvent(new window.Event('ended'));
    if (seen.join(',') !== 'play,pause,ended') throw new Error('got ' + seen.join(','));
    eng.destroy();
  });

  await step('a decode error hands the track back instead of dying', () => {
    const eng = new AudioEngine();
    let handed = null;
    eng.on('fallback', d => { handed = d.path; });
    eng.load('file:///a/broken.mp3', '/a/broken.mp3', false);
    eng.el.dispatchEvent(new window.Event('error'));
    if (handed !== '/a/broken.mp3') throw new Error('fallback never fired');
    if (eng.active) throw new Error('engine still claims ownership after a decode failure');
    eng.destroy();
  });

  await step('music routes a playable file to the engine, not mpv', async () => {
    const m = window.bmMusic;
    if (!m.engine?.available) throw new Error('engine not constructed on MusicDash');
    m.play('/fixtures/music/01 - track.mp3', 0);
    await tick(30);
    if (!m.engineOwns()) throw new Error('engine did not take ownership of an mp3');
  });

  await step('music routes an undecodable file to mpv', async () => {
    const m = window.bmMusic;
    m.play('/fixtures/music/weird.ape', 0);
    await tick(30);
    if (m.engineOwns()) throw new Error('engine wrongly claimed an .ape file');
  });

  // The first version of this test said `if (v && !v.analyser)`: with no
  // visualiser in existence it checked nothing and passed. That hid a real
  // bug. The Video tab's visualiser is created when the tab first opens,
  // usually after a track has started, and only got the analyser at play().
  // A Windows screenshot showed it. So: music first, then the tab.
  await step('the Video-tab visualiser gets the engine analyser even when created after the music started', async () => {
    const app = window.bmApp, m = window.bmMusic;
    app.viz?.stop?.(); app.viz = null;                    // the state before the tab is first opened
    app.switchDest('music'); m.engineEnabled = true; app._hasVideo = false;
    m.play('/fixtures/music/01 - track.mp3', 0); await tick(30);
    app.isPlaying = true;
    app.switchDest('video'); await tick(30);
    if (!app.viz) throw new Error('the Video tab did not create its visualiser');
    if (app.viz.analyser !== m.engine.analyser) throw new Error("the visualiser does not have the engine's analyser, so it would draw synthetic bars");
    app.switchDest('music');
  });

  // v3.46.0: mpv tells its empty title and length when it connects; a song
  // started just before that showed "Nothing playing" and 0:00 of 0:00.
  await step('mpv\'s empty title and length do not overwrite a song the engine plays', async () => {
    const m = window.bmMusic, doc = window.document;
    m.play('/fixtures/music/01 - track.mp3', 0); await tick(20);
    m.engine._emit('play');
    m.engine._emit('loaded', { duration: 200 });
    const title = doc.getElementById('np-title').textContent, tot = doc.getElementById('np-time-tot');
    if (!title || /Nothing playing/.test(title)) throw new Error('the song has no title to begin with: ' + title);
    const totBefore = tot?.textContent;
    if (tot && totBefore !== '3:20') throw new Error('the song\'s length reads ' + totBefore);
    // and paused in the engine, while idle mpv says it is not paused (v3.46.0)
    m.engine._emit('pause');
    const btn = doc.getElementById('np-btn-play'), before = btn?.innerHTML;
    fireProp('media-title', null); fireProp('duration', 0); fireProp('time-pos', 0); fireProp('pause', false); await tick(5);
    if (doc.getElementById('np-title').textContent !== title) throw new Error('mpv\'s empty title replaced the song\'s: ' + doc.getElementById('np-title').textContent);
    if (tot && tot.textContent !== totBefore) throw new Error('mpv\'s length replaced the song\'s: ' + tot.textContent);
    if (btn && btn.innerHTML !== before) throw new Error('mpv\'s pause turned the play button for a song the engine has paused');
  });

  await step('music playback leaves the sidebar and menus in place', async () => {
    const m = window.bmMusic;
    m.play('/fixtures/music/01 - track.mp3', 0); await tick(20);
    m.engine._emit('play');
    if (window.document.body.classList.contains('playing'))
      throw new Error('music set body.playing, the video state that hides the sidebar and menus');
  });

  await step('the main controls bar follows the in-app engine', async () => {
    const m = window.bmMusic, doc = window.document;
    m.play('/fixtures/music/01 - track.mp3', 0); await tick(20);
    m.engine._emit('play');
    const pairs = doc.querySelectorAll('#btn-play .ico-pair');
    if (pairs.length === 2 && !pairs[0].classList.contains('ico-hidden')) throw new Error('main play button still shows play while music plays');
    m.engine._emit('time', { time: 42, duration: 200 });
    const cur = doc.getElementById('time-current').textContent, tot = doc.getElementById('time-total').textContent;
    if (cur !== '0:42' || tot !== '3:20') throw new Error(`main bar reads ${cur} / ${tot}, expected 0:42 / 3:20`);
  });


  /* ── 10. Diagnostics ─────────────────────────────────────────── */
  await step('diagnostics collect and format without a GPU', async () => {
    const { collectDiagnostics, formatDiagnostics } =
      await import(pathToFileURL(path.join(ROOT, 'src/js/diagnostics.js')).href);
    const d = await collectDiagnostics(window.api);
    const text = formatDiagnostics(d);
    for (const section of ['Application', 'Versions', 'System', 'mpv', 'Graphics', 'Audio', 'Caches']) {
      if (!text.includes(section)) throw new Error('report is missing the ' + section + ' section');
    }
    // jsdom has no WebGL, so this must read as a hard no rather than crash.
    if (!/webgl2\s+false/.test(text)) throw new Error('webgl2 should report false under jsdom');
    // A missing mpv is the single most common cause of "nothing plays".
    if (!text.includes('playback will not start')) throw new Error('missing mpv is not called out');
  });

  await step('diagnostics survive a main process that refuses', async () => {
    const { collectDiagnostics, formatDiagnostics } =
      await import(pathToFileURL(path.join(ROOT, 'src/js/diagnostics.js')).href);
    const broken = { app: { diagnostics: async () => { throw new Error('IPC down'); } } };
    const text = formatDiagnostics(await collectDiagnostics(broken));
    if (!text.includes('IPC down')) throw new Error('the failure should be reported, not swallowed');
  });

  await step('openDiagnostics() fills the panel', async () => {
    await window.bmApp.openDiagnostics();
    const out = window.document.getElementById('diag-output');
    if (!out || !out.textContent.includes('BM Player diagnostics')) {
      throw new Error('panel was not populated');
    }
  });


  /* ── 11. Boot script and compatibility flags ─────────────────── */
  // The inline boot script in index.html has never been executed by any
  // test, because the main harness runs with runScripts:'outside-only'.
  // Run it for real in a separate document so its query parsing is proven.
  const bootSrc = (() => {
    const html = fs.readFileSync(path.join(ROOT, 'src/index.html'), 'utf8');
    const m = html.match(/<script>\s*([\s\S]*?__BM_FLAGS__[\s\S]*?)<\/script>/);
    return m ? m[1] : null;
  })();

  const runBoot = (search, breakStorage) => {
    const d = new JSDOM('<!doctype html><html><body></body></html>', {
      url: 'https://bm.local/index.html' + search, runScripts: 'outside-only',
    });
    if (breakStorage) {
      Object.defineProperty(d.window, 'localStorage', {
        configurable: true, get() { throw new Error('storage unavailable'); },
      });
    }
    d.window.eval(bootSrc);
    return d.window;
  };

  await step('boot script can be found in index.html', () => {
    if (!bootSrc) throw new Error('no inline script mentions __BM_FLAGS__');
  });

  await step('boot script: no query means normal mode', () => {
    const f = runBoot('', false).__BM_FLAGS__;
    if (!f || f.fileScheme !== 'bmfile' || !f.audioEngine || !f.gpuFluid || f.compat) {
      throw new Error('defaults wrong: ' + JSON.stringify(f));
    }
  });

  await step('boot script: compat query sets every fallback', () => {
    const f = runBoot('?fs=file&ae=0&gf=0&compat=1', false).__BM_FLAGS__;
    if (f.fileScheme !== 'file' || f.audioEngine || f.gpuFluid || !f.compat) {
      throw new Error('compat flags wrong: ' + JSON.stringify(f));
    }
  });

  await step('boot script: compat survives localStorage throwing', () => {
    // The bug fixed in this version: flags lived inside the lite-mode try,
    // so a storage failure skipped them and compat mode quietly vanished.
    const w = runBoot('?fs=file&ae=0&gf=0&compat=1', true);
    if (!w.__BM_FLAGS__ || !w.__BM_FLAGS__.compat) {
      throw new Error('flags were lost when localStorage threw');
    }
    if (w.__BM_LITE__ !== false) throw new Error('lite should fall back to false');
  });

  const { fileURL } = await import(pathToFileURL(path.join(ROOT, 'src/js/util.js')).href);
  const SAMPLE = 'C:\\Users\\b\\Music\\Rock & Roll #1.flac';

  await step('fileURL uses bmfile:// in normal mode', () => {
    window.__BM_FLAGS__ = { fileScheme: 'bmfile', audioEngine: true, gpuFluid: true, compat: false };
    const u = fileURL(SAMPLE);
    if (!u.startsWith('bmfile://local/')) throw new Error('got ' + u);
    // the whole path is one segment, so it must decode back exactly
    if (decodeURIComponent(u.slice('bmfile://local/'.length)) !== SAMPLE.replace(/\\/g, '/')) {
      throw new Error('path did not round-trip: ' + u);
    }
  });

  await step('fileURL falls back to file:/// in compat mode', () => {
    window.__BM_FLAGS__ = { fileScheme: 'file', audioEngine: false, gpuFluid: false, compat: true };
    const u = fileURL(SAMPLE);
    if (!u.startsWith('file:///C:/')) throw new Error('got ' + u);
    if (!u.includes('%23')) throw new Error('# was not encoded: ' + u);
  });

  await step('audio engine stays off when its flag is off', async () => {
    window.__BM_FLAGS__ = { fileScheme: 'file', audioEngine: false, gpuFluid: false, compat: true };
    const { MusicDash } = await import(pathToFileURL(path.join(ROOT, 'src/js/dash/music.js')).href);
    const m = new MusicDash(window.api);
    if (m.engineEnabled) throw new Error('engine enabled despite audioEngine:false');
    m.play('/fixtures/music/01 - track.mp3', 0);
    await tick(20);
    if (m.engineOwns()) throw new Error('engine took ownership despite the flag');
  });

  await step('audio engine is on by default', async () => {
    window.__BM_FLAGS__ = { fileScheme: 'bmfile', audioEngine: true, gpuFluid: true, compat: false };
    const { MusicDash } = await import(pathToFileURL(path.join(ROOT, 'src/js/dash/music.js')).href);
    const m = new MusicDash(window.api);
    if (!m.engineEnabled) throw new Error('engine disabled in normal mode');
  });

  delete window.__BM_FLAGS__;


  /* ── 12. Visible where it's needed, not just present ─────────── */
  // v2.7.0 put the A-B indicator inside the music mini player purely to
  // satisfy the element-exists contract. That container is hidden during
  // video, the one place A-B looping gets used, so the indicator existed
  // and could never be seen.
  await step('A-B indicator lives outside the music mini player', () => {
    const ind = window.document.getElementById('ab-indicator');
    if (!ind) throw new Error('#ab-indicator missing');
    if (ind.closest('#music-mini-player')) throw new Error('still inside #music-mini-player, hidden during video');
  });

  await step('A-B indicator shows both points once a loop is set', () => {
    const app = window.bmApp;
    const real = app.abRepeat?.snapshot;
    app.abRepeat = app.abRepeat || {};
    app.abRepeat.snapshot = () => ({ a: 12, b: 47, active: true, paused: false });
    app._renderABIndicator();
    const ind = window.document.getElementById('ab-indicator');
    if (ind.classList.contains('hidden')) throw new Error('indicator stayed hidden with a loop set');
    const a = window.document.getElementById('ab-a').textContent;
    const b = window.document.getElementById('ab-b').textContent;
    if (a !== '0:12' || b !== '0:47') throw new Error(`points read ${a} / ${b}`);
    app.abRepeat.snapshot = () => ({ a: null, b: null });
    app._renderABIndicator();
    if (!ind.classList.contains('hidden')) throw new Error('indicator did not hide when cleared');
    if (real) app.abRepeat.snapshot = real;
  });

  await step('bottom-centre prompts share one stack', () => {
    for (const id of ['resume-prompt', 'update-banner', 'default-player-prompt']) {
      const e = window.document.getElementById(id);
      if (!e) throw new Error('#' + id + ' missing');
      if (e.parentElement?.id !== 'toast-stack') throw new Error('#' + id + ' is outside #toast-stack and will overlap the others');
    }
  });


  /* ── 13. Keyboard: overlays before playback ──────────────────── */
  // Escape used to reach the global handler, which calls stop() and then
  // goHome(). Dismissing the right-click menu stopped the video, closing an
  // image threw you out of the gallery, and arrows in the lightbox also
  // seeked whatever was playing in the background.
  {
    const app = window.bmApp, gal = window.bmGallery;
    const press = (key, code) => window.document.body.dispatchEvent(
      new window.KeyboardEvent('keydown', { key, code: code || key, bubbles: true, cancelable: true }));
    let stops = 0, toggles = 0;
    const realStop = app.stop.bind(app), realToggle = app.togglePlay.bind(app);
    app.stop = () => { stops++; };
    app.togglePlay = () => { toggles++; };
    const sent = [];
    const realCmd = window.api.mpv.cmd;
    window.api.mpv.cmd = (...a) => { sent.push(a[0]); return Promise.resolve(null); };
    const reset = () => { stops = 0; toggles = 0; sent.length = 0; };

    // Escape's stop() runs inside isFs().then(...), a tick later. Checking
    // synchronously passed even with the fix removed, so every Escape test
    // waits before asserting.
    await step('Escape closes the right-click menu without stopping playback', async () => {
      reset(); app.isPlaying = true;
      app._openCtxPanel(40, 40);
      press('Escape');
      await tick(10);
      if (!window.document.getElementById('ctx-panel').classList.contains('hidden')) throw new Error('menu still open');
      if (stops) throw new Error('Escape also stopped playback');
    });

    await step('Escape closes the lightbox without leaving the gallery', async () => {
      reset();
      app.switchDest('images');
      if (!gal.images?.length) { await gal._browse(); await tick(40); }
      gal._openLB(0);
      press('Escape');
      await tick(10);
      if (window.document.getElementById('lightbox').classList.contains('open')) throw new Error('lightbox still open');
      if (stops) throw new Error('Escape also called stop(), which sends you home');
      if (app.currentDash !== 'images') throw new Error('left the gallery: now on ' + app.currentDash);
    });

    await step('arrow keys in the lightbox move images, not the playhead', () => {
      reset();
      gal._openLB(0);
      press('ArrowRight');
      if (sent.includes('seek')) throw new Error('ArrowRight also seeked background playback');
      if (gal.lbIdx !== 1) throw new Error('lightbox did not advance, index ' + gal.lbIdx);
      gal._closeLB();
    });

    await step('S in the lightbox is slideshow, not stop', () => {
      reset();
      gal._openLB(0);
      press('s', 'KeyS');
      if (stops) throw new Error('S stopped playback while the lightbox was open');
      gal._toggleSlideshow(false);
      gal._closeLB();
    });

    await step('Escape closes a side panel without stopping playback', async () => {
      reset();
      app.openPanel('history');
      press('Escape');
      await tick(10);
      if (window.document.querySelector('.side-panel.open')) throw new Error('panel still open');
      if (stops) throw new Error('Escape also stopped playback');
    });

    await step('playback keys still work while a side panel is open', () => {
      reset();
      app.openPanel('history');
      press(' ', 'Space');
      if (toggles !== 1) throw new Error('Space did not reach playback, a side panel is not modal');
      app._topOverlay()?.close();
    });

    await step('Escape with nothing open keeps its original meaning', async () => {
      reset();
      press('Escape');
      await tick(10);
      if (stops !== 1) throw new Error('expected the original stop-on-Escape, got ' + stops + ' stop call(s)');
    });

    app.stop = realStop; app.togglePlay = realToggle; window.api.mpv.cmd = realCmd;
  }


  /* ── 14. Picture-in-picture, renderer side ───────────────────── */
  {
    const app = window.bmApp, doc = window.document;
    const press = (key, code) => doc.body.dispatchEvent(new window.KeyboardEvent('keydown', { key, code: code || key, bubbles: true }));
    const settle = () => tick(20);

    await step('PiP state reaches the renderer at all', () => {
      if (!bridge.pip.length) throw new Error('nothing registered for win:pipState');
    });

    await step('entering PiP shows only the player and remembers the tab', async () => {
      app.switchDest('images'); app.isPlaying = true; app._hasVideo = true;
      firePip(true); await settle();
      if (!doc.body.classList.contains('pip-mode')) throw new Error('body.pip-mode not set');
      if (!doc.getElementById('player-view').classList.contains('active')) throw new Error('player view not shown');
      if (doc.querySelector('.dashboard-view.active')) throw new Error('a dashboard is still drawn over the video');
      if (app._pipReturnDash !== 'images') throw new Error('did not remember the gallery tab');
    });

    await step('Escape in PiP leaves PiP instead of stopping playback', async () => {
      let stops = 0; const real = app.stop.bind(app); app.stop = () => { stops++; };
      bridge.pipCalls.length = 0; app._pipPending = false;
      press('Escape'); await tick(15);
      app.stop = real;
      if (stops) throw new Error('Escape stopped playback in PiP');
      if (bridge.pipCalls.at(-1) !== false) throw new Error('Escape did not ask main to leave PiP');
    });

    await step('leaving PiP returns to the tab it started from', async () => {
      firePip(false); await settle();
      if (doc.body.classList.contains('pip-mode')) throw new Error('pip-mode still set');
      if (app.currentDash !== 'images') throw new Error('landed on ' + app.currentDash + ', expected the gallery');
    });

    await step('two quick PiP clicks send one request', async () => {
      bridge.pipCalls.length = 0; app._pipPending = false; app._pipActive = false;
      app.togglePiP(); app.togglePiP();
      await settle();
      if (bridge.pipCalls.length !== 1) throw new Error(`sent ${bridge.pipCalls.length} requests`);
      firePip(true); await settle(); firePip(false); await settle();
    });

    await step('stop in PiP ends on the home screen, not the old tab', async () => {
      app.switchDest('music'); app.isPlaying = true; app._hasVideo = true;
      app._pipPending = false; firePip(true); await settle();
      app.stop();
      firePip(false); await settle();              // main's reply arrives after stop
      if (app.currentDash !== 'video') throw new Error('stop in PiP landed on ' + app.currentDash);
      if (!doc.getElementById('welcome-screen').classList.contains('active')) throw new Error('home screen not shown');
    });

    await step('audio PiP turns the visualiser off again on the way out', async () => {
      app.switchDest('images'); app.isPlaying = true; app._hasVideo = false; app._audioVizMode = false;
      doc.body.classList.remove('audio-viz');
      app._pipPending = false; app._pipActive = false;
      app.togglePiP(true); await settle();
      if (!doc.body.classList.contains('audio-viz')) throw new Error('audio PiP did not show the visualiser');
      firePip(true); await settle(); firePip(false); await settle();
      if (doc.body.classList.contains('audio-viz')) throw new Error('visualiser overlay left switched on after PiP');
    });

    await step('nothing else can draw over the video in PiP', () => {
      const css = fs.readFileSync(path.join(ROOT, 'src/css/components.css'), 'utf8');
      for (const sel of ['.lightbox', '.theme-customizer', '.toast-stack', '#ab-indicator']) {
        if (!new RegExp('body\\.pip-mode ' + sel.replace('.', '\\.').replace('#', '#')).test(css)) {
          throw new Error(sel + ' is not hidden in PiP');
        }
      }
    });
  }

  /* ── 15. End of file, as real mpv reports it ─────────────────── */
  // With --keep-open=yes mpv sends eof-reached, not end-file. Verified
  // against real mpv by scripts/integration-mpv.cjs.
  {
    const app = window.bmApp, m = window.bmMusic;
    let advances = 0; const realAdv = m.advance.bind(m);
    m.advance = () => { advances++; };
    const reset = () => { advances = 0; app._eofHandled = false; };

    await step('mpv audio advances when eof-reached turns true', () => {
      reset(); app._hasVideo = false; m.currentPath = '/fixtures/music/weird.ape';
      m.engine.active = false;
      fireProp('eof-reached', false); fireProp('eof-reached', true);
      if (advances !== 1) throw new Error('advanced ' + advances + ' times');
    });

    await step('a repeated eof-reached does not skip a second track', () => {
      reset();
      fireProp('eof-reached', true); fireProp('eof-reached', true);
      if (advances !== 1) throw new Error('advanced ' + advances + ' times on one end of file');
      fireProp('eof-reached', false); fireProp('eof-reached', true);
      if (advances !== 2) throw new Error('the next real end of file was ignored');
    });

    await step('video reaching its end does not touch the music queue', () => {
      reset(); app._hasVideo = true;
      fireProp('eof-reached', false); fireProp('eof-reached', true);
      if (advances) throw new Error('a finished video advanced the music queue');
      app._hasVideo = false;
    });

    await step('the in-app engine is left to its own ended event', () => {
      reset(); m.engine.active = true; m.engineEnabled = true;
      fireProp('eof-reached', false); fireProp('eof-reached', true);
      m.engine.active = false;
      if (advances) throw new Error('mpv eof advanced while the engine owned playback');
    });

    m.advance = realAdv;
  }

  /* ── 15b. Songs that will not play (v3.46.0) ─────────────────── */
  // A broken song stopped the music, and the message named whatever was
  // opened last, often an old film. Now the next song plays.
  {
    const app = window.bmApp, m = window.bmMusic, doc = window.document;
    const songs = ['/m/one.ape', '/m/two broken.mp3', '/m/three.ape'].map(p => ({ path: p, name: p.slice(3) }));
    const osd = () => doc.getElementById('osd')?.textContent || '';
    const realPlay = m.play.bind(m), realStop = app.stop.bind(app);
    const kept = { queue: m.queue, queueIdx: m.queueIdx, currentPath: m.currentPath, repeat: m.repeat };
    let played = [], stopped = 0;
    const setup = (at, repeat = 'off') => {
      m.queue = songs.slice(); m.queueIdx = at; m.currentPath = songs[at].path; m.repeat = repeat;
      m._mpvSong = songs[at].path; m._fails = 0; m.engine.active = false;
      played = []; stopped = 0; app._lastOpened = '/films/Old Film.mkv';
      m.play = (fp, i) => { played.push(fp); m.currentPath = fp; m.queueIdx = i; m._mpvSong = fp; };
      app.stop = () => { stopped++; m.currentPath = null; };
    };
    const broken = () => fireEvent({ event: 'end-file', reason: 'error', file_error: 'loading failed' });

    await step('a song that will not play is skipped, and the next one plays', () => {
      setup(0); broken();
      if (stopped) throw new Error('the music stopped');
      if (played[0] !== songs[1].path) throw new Error('played ' + JSON.stringify(played));
      if (!/Couldn't play .*one.*next song/i.test(osd())) throw new Error('the message reads: ' + osd());
      if (/Old Film/.test(osd())) throw new Error('the message names the film opened before');
    });

    await step('songs that all fail stop the music instead of going round', () => {
      setup(0, 'all'); broken(); broken(); broken();
      if (played.length !== 2) throw new Error(played.length + ' songs tried for three in the queue');
      if (stopped !== 1) throw new Error('stopped ' + stopped + ' times');
      if (/next song/.test(osd())) throw new Error('the last message still promises a next song: ' + osd());
    });

    await step('a song that opens resets the count of failures', () => {
      setup(0, 'all'); broken();
      fireProp('duration', 180);            // two broken.mp3 opened in mpv
      broken(); broken();
      if (stopped) throw new Error('stopped after a song had played in between');
    });

    await step('the last song failing stops, with no next song promised', () => {
      setup(2); broken();
      if (played.length || stopped !== 1) throw new Error(`played ${played.length}, stopped ${stopped}`);
      if (!/^Couldn't play [^,]*three/i.test(osd())) throw new Error('the message reads: ' + osd());
    });

    await step('a song the engine cannot read goes to mpv, with no message', () => {
      setup(1); m._mpvSong = null; m.play = realPlay;
      const opens = []; const realOpen = app.api.mpv.open; app.api.mpv.open = f => { opens.push(f); return Promise.resolve(null); };
      doc.getElementById('osd').textContent = '';
      m.engine.active = true;
      m.engine._emit('fallback', { path: songs[1].path });
      app.api.mpv.open = realOpen;
      if (JSON.stringify(opens) !== JSON.stringify([[songs[1].path]])) throw new Error('mpv was given ' + JSON.stringify(opens));
      if (m._mpvSong !== songs[1].path) throw new Error('the song was not marked as mpv\'s');
      if (osd()) throw new Error('a message about it: ' + osd());
      if (m.engine.active) throw new Error('the engine still thinks it owns the song');
    });

    // main.js says so for every file mpv is given, the music's own songs too.
    // Taken for a film, the song lost its speed and was no longer known as
    // the music's, so a broken one stopped everything (found by e2e part D).
    await step('a song the music gives mpv is not taken for a film when mpv says it opened', () => {
      setup(0); m._filmSpeed = 1.25;
      bridge.opened.forEach(cb => cb([songs[0].path]));
      if (m._mpvSong !== songs[0].path) throw new Error('the song was forgotten');
      if (m._filmSpeed !== 1.25) throw new Error('the film\'s speed was put back over the song\'s');
      bridge.opened.forEach(cb => cb(['/films/Dropped On.mkv']));
      if (m._mpvSong !== null) throw new Error('a film opened from outside was taken for the song');
      if (m._filmSpeed !== null) throw new Error('the film did not get its speed back');
    });

    await step('a film that will not play still stops, and is named', () => {
      setup(0); m._mpvSong = null; broken();
      if (stopped !== 1 || played.length) throw new Error(`played ${played.length}, stopped ${stopped}`);
      if (!/Couldn't play Old Film\.mkv/.test(osd())) throw new Error('the message reads: ' + osd());
    });

    m.play = realPlay; app.stop = realStop; m._mpvSong = null; m._fails = 0; m.engine.active = false;
    Object.assign(m, kept);
  }

  /* ── 15c. mpv stops by itself (v3.46.0) ──────────────────────── */
  // main.js starts mpv again. The film or song carries on from its place,
  // where before it was left to you to find the file and the place again.
  {
    const app = window.bmApp, m = window.bmMusic, doc = window.document;
    const osd = () => doc.getElementById('osd')?.textContent || '';
    const tb = () => doc.getElementById('tb-status')?.textContent || '';
    const realStop = app.stop.bind(app), realDash = app.currentDash;
    const kept = { currentPath: m.currentPath, queue: m.queue, queueIdx: m.queueIdx };
    let stopped = 0;
    const film = '/films/A Film (2019).mkv';
    const setup = () => {
      app._afterCrash = null; app._crashedOn = null; app._crashSeek = null; app.currentDash = 'video';
      app._currentFilePath = film; app.currentTime = 754; app._lastPause = false;
      m._mpvSong = null; m.currentPath = null; m.engine.active = false;
      app.stop = () => { stopped++; app._currentFilePath = null; m.currentPath = null; }; stopped = 0;
      ipcCalls.length = 0;
    };
    const opened = () => ipcCalls.filter(a => Array.isArray(a[0])).map(a => a[0][0]);
    const seeks = () => ipcCalls.filter(a => a[0] === 'seek');

    await step('a film carries on from its place once mpv is started again', async () => {
      setup();
      fireStatus('crashed');
      if (!/starting it again/.test(tb())) throw new Error('the title bar reads: ' + tb());
      app.currentTime = 0;                  // the new mpv starts at nothing
      fireStatus('ready'); fireProp('duration', 5400); await tick(5);
      if (JSON.stringify(opened()) !== JSON.stringify([film])) throw new Error('opened ' + JSON.stringify(opened()));
      if (JSON.stringify(seeks()) !== JSON.stringify([['seek', 754, 'absolute']])) throw new Error('seeks ' + JSON.stringify(seeks()));
      if (!/Carrying on from 12:34/.test(osd())) throw new Error('the message reads: ' + osd());
      if (tb()) throw new Error('the title bar still reads: ' + tb());
    });

    await step('a paused film carries on paused', async () => {
      setup(); app._lastPause = true; app._crashedOn = { path: '/other.mkv', at: Date.now() };
      fireStatus('crashed'); fireStatus('ready'); fireProp('duration', 5400); await tick(5);
      if (!ipcCalls.some(a => a[0] === 'cycle' && a[1] === 'pause')) throw new Error('not paused again');
    });

    await step('a film that brings mpv down again at once is stopped, and named', async () => {
      setup();
      fireStatus('crashed'); fireStatus('ready'); fireProp('duration', 5400);
      fireStatus('crashed');
      if (stopped !== 1) throw new Error('stopped ' + stopped + ' times');
      if (!/stopped twice on A Film \(2019\)\.mkv/.test(osd())) throw new Error('the message reads: ' + osd());
      ipcCalls.length = 0; fireStatus('ready');
      if (opened().length) throw new Error('it was opened again: ' + JSON.stringify(opened()));
    });

    await step('nothing carries on when something else was opened meanwhile', async () => {
      setup();
      fireStatus('crashed');
      app._currentFilePath = '/films/Another.mkv';
      fireStatus('ready'); fireProp('duration', 100);
      if (opened().length || seeks().length) throw new Error('the old film came back: ' + JSON.stringify(ipcCalls));
    });

    await step('a song mpv plays carries on, and one that brings it down again gives way to the next', async () => {
      setup(); app._currentFilePath = null; app.currentDash = 'music';
      const q = ['/m/a.ape', '/m/b.ape'].map(p => ({ path: p, name: p.slice(3) }));
      m.queue = q; m.queueIdx = 0; m.currentPath = q[0].path; m._mpvSong = q[0].path;
      app.currentTime = 61;
      fireStatus('crashed'); fireStatus('ready'); fireProp('duration', 200);
      if (JSON.stringify(opened()) !== JSON.stringify([q[0].path])) throw new Error('opened ' + JSON.stringify(opened()));
      if (m._mpvSong !== q[0].path) throw new Error('not marked as the song mpv plays');
      const realPlay = m.play.bind(m); let played = null; m.play = fp => { played = fp; };
      try { fireStatus('crashed'); fireStatus('ready'); } finally { m.play = realPlay; }
      if (played !== q[1].path) throw new Error('the next song was not played: ' + played);
    });

    app.stop = realStop; app.currentDash = realDash; app._afterCrash = null; app._crashedOn = null; app._crashSeek = null;
    app._currentFilePath = null; m._mpvSong = null; Object.assign(m, kept);
  }


  /* ── 15d. What VLC and KMPlayer have (v3.46.0) ────────────────── */
  {
    const app = window.bmApp, m = window.bmMusic, doc = window.document;
    const sets = name => ipcCalls.filter(a => a[0] === 'set_property' && a[1] === name).map(a => a[2]);
    const last = name => sets(name).at(-1);
    const osd = () => doc.getElementById('osd')?.textContent || '';
    const input = (sel, v) => { const s = doc.querySelector(sel); s.value = String(v); s.dispatchEvent(new window.Event('input', { bubbles: true })); };
    const key = (code, mods = {}) => doc.body.dispatchEvent(new window.KeyboardEvent('keydown', { code, key: code, bubbles: true, cancelable: true, ...mods }));

    await step('picture: the colour sliders reach mpv, are kept, and a double-click puts one back', async () => {
      ipcCalls.length = 0;
      input('#panel-picture [data-pic="brightness"]', 20); input('#panel-picture [data-pic="saturation"]', -35);
      if (last('brightness') !== 20 || last('saturation') !== -35) throw new Error('mpv was told ' + JSON.stringify(ipcCalls));
      const kept = JSON.parse(window.localStorage.getItem('bm_picture') || '{}');
      if (kept.brightness !== 20 || kept.saturation !== -35) throw new Error('not kept: ' + JSON.stringify(kept));
      if (doc.querySelector('[data-pic-val="brightness"]').textContent !== '+20') throw new Error('the value shown: ' + doc.querySelector('[data-pic-val="brightness"]').textContent);
      doc.querySelector('#panel-picture [data-pic="saturation"]').dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true }));
      if (last('saturation') !== 0) throw new Error('a double-click did not put it back');
    });

    await step('picture: zoom by the slider and the keys, the zoomed picture moved, and a new film at its own size', async () => {
      ipcCalls.length = 0;
      input('#panel-picture [data-pic="zoom"]', 200);
      if (last('video-zoom') !== 1) throw new Error('200% zoom sent as ' + last('video-zoom'));
      if (doc.querySelector('[data-pic="pan-x"]').disabled) throw new Error('the picture cannot be moved while zoomed');
      key('ArrowLeft', { altKey: true });
      if (!(last('video-pan-x') > 0)) throw new Error('Alt+Left did not move the picture: ' + last('video-pan-x'));
      key('Equal', { altKey: true });
      if (Math.abs(last('video-zoom') - Math.log2(2.1)) > 1e-3) throw new Error('Alt+= gave ' + last('video-zoom'));
      if (!/Zoom: 210%/.test(osd())) throw new Error('the message reads: ' + osd());
      key('Backspace', { altKey: true });
      if (last('video-zoom') !== 0 || last('video-pan-x') !== 0) throw new Error('Alt+Backspace left zoom ' + last('video-zoom') + ', pan ' + last('video-pan-x'));
      if (!doc.querySelector('[data-pic="pan-x"]').disabled) throw new Error('moving is offered at normal size');
      input('#panel-picture [data-pic="zoom"]', 150); ipcCalls.length = 0;
      app.playMedia(['/films/Next One.mkv']);
      if (last('video-zoom') !== 0) throw new Error('the next film kept the zoom');
      if (sets('brightness').length) throw new Error('the next film lost or resent the colours');
      app.stop();
    });

    await step('picture: filling the screen, and mpv started again is told everything', async () => {
      ipcCalls.length = 0;
      doc.querySelector('#panel-picture [data-pic-fill="on"]').click();
      if (last('panscan') !== 1) throw new Error('panscan ' + last('panscan'));
      ipcCalls.length = 0; fireStatus('ready');
      if (last('brightness') !== 20 || last('panscan') !== 1 || last('video-zoom') !== 0) throw new Error('after mpv started again: ' + JSON.stringify(ipcCalls.filter(a => a[0] === 'set_property').slice(0, 12)));
      doc.querySelector('#panel-picture [data-pic="reset"]').click();
      if (last('brightness') !== 0 || last('panscan') !== 0) throw new Error('reset left ' + last('brightness') + ', ' + last('panscan'));
    });

    // Every .eq-preset-btn was taken for an equalizer preset: the Fluid
    // panel's quality buttons set the equalizer back to flat (v3.46.0).
    await step('buttons that only look like the equalizer\'s presets leave the equalizer alone', async () => {
      doc.querySelector('#eq-presets .eq-preset-btn[data-p="Rock"]').click();
      const before = JSON.stringify(app.eqValues);
      if (before === JSON.stringify(app.eqValues.map(() => 0))) throw new Error('the Rock preset set nothing');
      for (const sel of ['#fluid-presets .eq-preset-btn[data-tier="medium"]', '#snd-section [data-snd-night="off"]', '#panel-picture [data-pic-fill="off"]']) {
        doc.querySelector(sel)?.click();
        if (JSON.stringify(app.eqValues) !== before) throw new Error(sel + ' changed the equalizer to ' + JSON.stringify(app.eqValues));
        if (!doc.querySelector('#eq-presets .eq-preset-btn[data-p="Rock"]').classList.contains('active')) throw new Error(sel + ' took the mark off Rock');
      }
      doc.getElementById('btn-reset-eq').click();
      if (app.eqValues.some(v => v)) throw new Error('Reset EQ left ' + JSON.stringify(app.eqValues));
    });

    await step('sound: night mode, channels and boost go to mpv with the equalizer, and to the engine', async () => {
      const eng = m.engine;
      ipcCalls.length = 0;
      const box = doc.getElementById('snd-section');
      box.querySelector('[data-snd-night="on"]').click();
      box.querySelector('[data-snd-ch="mono"]').click();
      box.querySelector('[data-snd-boost="150"]').click();
      const af = last('af');
      for (const part of ['acompressor', 'aformat=channel_layouts=stereo', 'pan=stereo|c0=0.5*c0+0.5*c1|c1=0.5*c0+0.5*c1', 'volume=1.5', 'alimiter']) if (!af.includes(part)) throw new Error('af lacks ' + part + ': ' + af);
      if (!/^lavfi=\[[^\]]+\]$/.test(af)) throw new Error('not one lavfi chain: ' + af);
      const fx = eng.getFx();
      if (!fx.night || fx.channels !== 'mono' || fx.boost !== 1.5) throw new Error('the engine has ' + JSON.stringify(fx));
      app.eqValues[1] = 4; app._applyEQ();
      // v3.59.0: No clipping is on to begin with, so the headroom (the band's +4 dB) comes before it
      if (!last('af').startsWith('lavfi=[volume=-4dB,equalizer=f=40:')) throw new Error('the headroom and then the equalizer are not first: ' + last('af'));
      const kept = JSON.parse(window.localStorage.getItem('bm_sound') || '{}');
      if (kept.night !== true || kept.channels !== 'mono' || 'boost' in kept) throw new Error('kept: ' + JSON.stringify(kept));
      app.eqValues[1] = 0; app.sound.reset();
      if (last('af') !== '') throw new Error('all off still sends ' + last('af'));
      if (eng.getFx().night || eng.getFx().channels !== 'stereo' || eng.getFx().boost !== 1) throw new Error('the engine kept ' + JSON.stringify(eng.getFx()));
    });

    await step('second subtitle: offered with two tracks, sent as secondary-sid, and not shown as the main one', async () => {
      const tracks = [{ type: 'video', id: 1, selected: true }, { type: 'sub', id: 1, lang: 'en', title: 'English', selected: true, 'main-selection': 0 },
        { type: 'sub', id: 2, lang: 'ml', title: 'Malayalam', selected: false }];
      app.renderTrackMenus(tracks);
      const menu = doc.getElementById('sub2-track-sub');
      if (menu.classList.contains('hidden')) throw new Error('no second subtitle menu with two tracks');
      const rows = [...menu.querySelectorAll('.mr')].map(r => r.textContent);
      if (rows.length !== 2 || !/Off/.test(rows[0]) || !/Malayalam/.test(rows[1])) throw new Error('rows: ' + JSON.stringify(rows));
      ipcCalls.length = 0; menu.querySelectorAll('.mr')[1].click();
      if (last('secondary-sid') !== 2) throw new Error('secondary-sid ' + last('secondary-sid'));
      tracks[2].selected = true; tracks[2]['main-selection'] = 1;
      app.renderTrackMenus(tracks);
      const main = [...doc.querySelectorAll('#sub-track-sub .mr.active-opt')].map(r => r.textContent);
      if (main.length !== 1 || !/English/.test(main[0])) throw new Error('marked as the main subtitle: ' + JSON.stringify(main));
      if (!/✓ .*Malayalam/.test(doc.querySelector('#sub2-track-sub .mr.active-opt')?.textContent || '')) throw new Error('the second is not marked');
      app.renderTrackMenus(tracks.slice(0, 2));
      if (!menu.classList.contains('hidden')) throw new Error('offered with one track');
      ipcCalls.length = 0; app.playMedia(['/films/Another.mkv']);
      if (last('secondary-sid') !== 'no') throw new Error('the next film kept the second subtitle');
      app.stop();
    });

    await step('sleep timer: counts down on its badge, fades, pauses and puts the volume back', async () => {
      const s = app.sleep, badge = doc.getElementById('sleep-badge');
      const realToggle = app.togglePlay.bind(app); let paused = 0; app.togglePlay = () => { paused++; app.isPlaying = false; };
      const vols = []; const realVol = app.setVolume.bind(app); app.setVolume = v => { vols.push(v); };
      try {
        app.openSleep();
        const chips = [...doc.querySelectorAll('#sleep-chips .eq-preset-btn')].map(b => b.textContent);
        if (chips.length !== 8 || !chips.includes('At the end of this file')) throw new Error('choices: ' + JSON.stringify(chips));
        doc.querySelector('#sleep-chips [data-sleep="30"]').click();
        if (badge.classList.contains('hidden') || !/30 min/.test(badge.textContent)) throw new Error('the badge: ' + badge.className + ' ' + badge.textContent);
        if (!/stops in 30 minutes/.test(doc.getElementById('sleep-state').textContent)) throw new Error('the dialog says ' + doc.getElementById('sleep-state').textContent);
        doc.getElementById('sleep-close').click();
        s.fadeMs = 1000; app.isPlaying = true; doc.getElementById('volume-slider').value = 80;
        s.set(0.006);                                         // a third of a second, faded over one
        await tick(1600);
        if (paused !== 1) throw new Error('paused ' + paused + ' times');
        if (vols.at(-1) !== 80 || !vols.some(v => v < 80)) throw new Error('the volume went ' + JSON.stringify(vols));
        if (!badge.classList.contains('hidden') || s.mode) throw new Error('still set after it fired');
      } finally { app.togglePlay = realToggle; app.setVolume = realVol; s.fadeMs = 10000; }
    });

    await step('sleep timer at the end of a file: a song that ends stops there, and Next is only Next', async () => {
      const realPlay = m.play.bind(m); let played = 0; m.play = () => { played++; };
      const q = ['/m/a.mp3', '/m/b.mp3'].map(p => ({ path: p, name: p.slice(3) }));
      const kept = { queue: m.queue, queueIdx: m.queueIdx, currentPath: m.currentPath };
      try {
        Object.assign(m, { queue: q, queueIdx: 0, currentPath: q[0].path });
        ipcCalls.length = 0; app.sleep.set('end');
        if (last('keep-open') !== 'always') throw new Error('mpv not told to stop at the end of this file: ' + last('keep-open'));
        m.advance();                                    // Next pressed
        if (played !== 1 || app.sleep.mode !== 'end') throw new Error('Next used up the timer');
        m.advance(true);                                // the song ended
        if (played !== 1) throw new Error('the next song played');
        if (app.sleep.mode) throw new Error('still set');
        if (last('keep-open') !== 'yes') throw new Error('keep-open left at ' + last('keep-open'));
        // a film: mpv holds at its end until it is left, or it goes on to the next
        app.sleep.set('end'); app._hasVideo = true; app._eofHandled = false; ipcCalls.length = 0;
        fireProp('eof-reached', true);
        if (app.sleep.mode || sets('keep-open').length) throw new Error('at the film\'s end: mode ' + app.sleep.mode + ', keep-open ' + JSON.stringify(sets('keep-open')));
        fireProp('eof-reached', false);
        if (last('keep-open') !== 'yes') throw new Error('not let go once the film was left: ' + JSON.stringify(sets('keep-open')));
        app._hasVideo = false;
      } finally { m.play = realPlay; Object.assign(m, kept); app.sleep.cancel(); }
    });

    await step('the seek bar: a drag moves the film as it goes and leaves it where it is let go', async () => {
      const bar = doc.getElementById('seek-container');
      const r0 = bar.getBoundingClientRect;
      bar.getBoundingClientRect = () => ({ left: 100, right: 1100, width: 1000, top: 600, bottom: 610, height: 10, x: 100, y: 600 });
      const realOwns = m.engineOwns; m.engineOwns = () => false;
      try {
        app.duration = 1000; ipcCalls.length = 0;
        bar.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 300 }));
        await tick(160);
        doc.dispatchEvent(new window.MouseEvent('mousemove', { bubbles: true, clientX: 600 }));
        doc.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true, clientX: 900, clientY: 700 }));
        const seeks = ipcCalls.filter(a => a[0] === 'seek').map(a => [Math.round(a[1]), a[2]]);
        if (JSON.stringify(seeks) !== JSON.stringify([[200, 'absolute'], [500, 'absolute+keyframes'], [500, 'absolute']])) throw new Error('seeks: ' + JSON.stringify(seeks));
      } finally { bar.getBoundingClientRect = r0; m.engineOwns = realOwns; await tick(350); }
    });

    await step('the seek bar shows a picture of the film where the pointer is, for films on this computer only', async () => {
      const asked = []; const real = app.api.mpv.thumbAt;
      app.api.mpv.thumbAt = async (f, t) => { asked.push([f, t]); return 'data:image/jpeg;base64,AAAA'; };
      try {
        app._currentFilePath = '/films/A Film.mkv'; app._hasVideo = true; app.duration = 3000;
        app._seekThumb(0.5); await tick(120);
        const box = doc.getElementById('seek-preview'), img = doc.getElementById('seek-preview-img');
        if (asked.length !== 1 || asked[0][0] !== '/films/A Film.mkv' || Math.abs(asked[0][1] - 1500) > 10) throw new Error('asked ' + JSON.stringify(asked));
        if (!box.classList.contains('has-pic') || !img.src.startsWith('data:image/jpeg')) throw new Error('no picture shown');
        app._seekThumb(0.5); await tick(120);
        if (asked.length !== 1) throw new Error('the same place was asked for twice');
        app._currentFilePath = 'https://example.com/live.m3u8'; app._seekThumb(0.3); await tick(120);
        if (asked.length !== 1 || box.classList.contains('has-pic')) throw new Error('a stream was asked for a picture');
        app._currentFilePath = '/music/song.mp3'; app._hasVideo = false; app._seekThumb(0.3); await tick(120);
        if (asked.length !== 1) throw new Error('a song was asked for a picture');
      } finally { app.api.mpv.thumbAt = real; app._currentFilePath = null; app._hasVideo = false; app.duration = 0; }
    });
  }

  /* ── 16. Every control reaches the in-app engine ─────────────── */
  // For most music the in-app engine plays and mpv sits idle. About twenty
  // controls sent their command to mpv alone and so did nothing at all.
  {
    const app = window.bmApp, m = window.bmMusic, doc = window.document, eng = m.engine;
    const press = (key, code) => doc.body.dispatchEvent(new window.KeyboardEvent('keydown', { key, code: code || key, bubbles: true }));
    const click = id => doc.getElementById(id).dispatchEvent(new window.MouseEvent('click', { bubbles: true, clientX: 50 }));
    const calls = [];
    const spy = name => { const real = eng[name].bind(eng); eng[name] = (...a) => { calls.push([name, ...a]); return real(...a); }; return real; };
    const reals = Object.fromEntries(['seek', 'seekBy', 'setVolume', 'setMuted', 'toggle', 'stop'].map(n => [n, spy(n)]));
    Object.defineProperty(eng, 'duration', { configurable: true, get: () => 200 });
    const own = async () => {
      app.switchDest('music'); m.engineEnabled = true;
      m.play('/fixtures/music/01 - track.mp3', 0); await tick(20);
      app.duration = 200; calls.length = 0;
      if (!m.engineOwns()) throw new Error('setup: the engine did not take the mp3');
    };
    const got = name => calls.some(c => c[0] === name);

    const cases = [
      ['Now Playing seek bar',   () => click('np-seek-track'), 'seek'],
      ['Now Playing volume',     () => { const v = doc.getElementById('np-volume'); v.value = 40; v.dispatchEvent(new window.Event('input', { bubbles: true })); }, 'setVolume'],
      ['mini-bar seek',          () => click('mmp-progress'), 'seek'],
      ['main seek bar',          () => doc.getElementById('seek-container')?.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, clientX: 30 })), 'seek'],
      ['skip back button',       () => click('btn-rew'), 'seekBy'],
      ['skip forward button',    () => click('btn-fwd'), 'seekBy'],
      ['mute button',            () => click('btn-mute'), 'setMuted'],
      ['M key',                  () => press('m', 'KeyM'), 'setMuted'],
      ['right arrow',            () => press('ArrowRight'), 'seekBy'],
      ['left arrow',             () => press('ArrowLeft'), 'seekBy'],
      ['number key 5',           () => press('5', 'Digit5'), 'seek'],
    ];
    for (const [what, act, expect] of cases) {
      await step(`${what} reaches the in-app engine`, async () => {
        await own();
        await act();
        await tick(5);
        if (!got(expect)) throw new Error(`engine.${expect}() was never called; the command went to mpv only`);
      });
    }

    await step('N and P move through the music queue', async () => {
      await own();
      let steps = [];
      const realAdv = m.advance.bind(m), realPlay = m.play.bind(m);
      m.advance = () => { steps.push('next'); };
      m.play = (fp, i) => { steps.push('prev:' + i); };
      m.queueIdx = 1;
      press('n', 'KeyN'); press('p', 'KeyP');
      m.advance = realAdv; m.play = realPlay;
      if (steps.join(',') !== 'next,prev:0') throw new Error('got ' + (steps.join(',') || 'nothing'));
    });

    await step('Now Playing stop really stops, and stays on the music tab', async () => {
      await own();
      click('np-btn-stop'); await tick(5);
      if (eng.active) throw new Error('the engine is still playing after stop');
      if (app.isPlaying) throw new Error('app still thinks it is playing');
      if (app.currentDash !== 'music') throw new Error('stop moved you to ' + app.currentDash);
    });

    await step('switching to TV silences the in-app engine', async () => {
      await own(); app.isPlaying = true; app._hasVideo = false;
      app.switchDest('tv'); await tick(5);
      if (eng.active) throw new Error('music kept playing under the TV stream');
    });

    Object.assign(eng, reals);
    delete eng.duration;
  }

  /* ── 16b. TV (v3.52.0) ───────────────────────────────────────── */
  {
    const app = window.bmApp, doc = window.document;
    const $ = id => doc.getElementById(id);
    const many = n => { const l = ['#EXTM3U']; for (let i = 0; i < n; i++) l.push(`#EXTINF:-1 tvg-logo="https://logos.example/${i}.png" group-title="${i % 2 ? 'Odd' : 'Even'}",Channel ${String(i).padStart(4, '0')}`, `http://tv.example/${i}.m3u8`); return l.join('\n'); };
    const rows = () => [...doc.querySelectorAll('#tv-rows .tv-ch')];
    const nums = () => rows().map(r => +r.querySelector('.tv-ch-num').textContent);
    const cmds = []; const opens = [];
    const realCmd = app.api.mpv.cmd, realOpen = app.api.mpv.open;
    const hook = () => { app.api.mpv.cmd = (...a) => { cmds.push(a); return Promise.resolve(a[0] === 'get_property' ? (a[1] === 'network-timeout' ? 60 : '') : null); }; app.api.mpv.open = f => { opens.push(f[0]); return Promise.resolve(null); }; };
    const unhook = () => { app.api.mpv.cmd = realCmd; app.api.mpv.open = realOpen; };
    let tv;

    await step('TV: a long playlist is all there to scroll to, with only the rows in view drawn', async () => {
      app.switchDest('tv'); tv = await app.part('tv'); await app._tvReady;
      bridge.tvLoad = src => ({ text: many(6000), source: src, at: Date.now() });
      $('tv-url-input').value = 'https://lists.example/all.m3u';
      $('tv-url-go').click();
      for (let i = 0; i < 200 && tv.totalChannels !== 6000; i++) await tick(10);
      await tick(20);
      if (tv.totalChannels !== 6000) throw new Error('not loaded: ' + tv.totalChannels + ' ' + $('tv-status-text').textContent);
      if (bridge.tvAsked.at(-1) !== 'https://lists.example/all.m3u') throw new Error('the app was not asked for it');
      if (rows().length < 5 || rows().length > 60) throw new Error(rows().length + ' rows drawn for 6000 channels');
      if ($('tv-list').style.height !== 6000 * 56 + 'px') throw new Error('the list is not as tall as all its channels: ' + $('tv-list').style.height);
      if ($('tv-count').textContent !== '6,000 channels') throw new Error('count: ' + $('tv-count').textContent);
      if (!/6,000 channels from lists\.example/.test($('tv-status-text').textContent)) throw new Error('where it is from: ' + $('tv-status-text').textContent);
      if ($('btn-tv-reload').hidden || !$('tv-empty').hidden) throw new Error('Reload hidden, or the empty state shown, with a playlist loaded');
      const box = $('tv-channels');
      box.scrollTop = 5990 * 56; box.dispatchEvent(new window.Event('scroll')); await tick(30);
      if (Math.max(...nums()) !== 6000) throw new Error('the last channel cannot be reached: ' + Math.max(...nums()));
      if (rows().length > 60) throw new Error(rows().length + ' rows at the end');
      box.scrollTop = 3000 * 56; box.dispatchEvent(new window.Event('scroll')); await tick(30);
      const n = nums(); if (!n.includes(3001) || n.includes(1) || n.includes(6000)) throw new Error('the middle of the list: ' + n[0] + ' to ' + n.at(-1));
      const opts = [...$('tv-group-filter').options].map(o => o.textContent).join('|');
      if (opts !== 'All channels|Favourites|Recent|Even|Odd') throw new Error('the lists to choose from: ' + opts);
    });

    await step('TV: search waits a moment for the typing, favourites are a list of their own, logos only when asked for', async () => {
      const inp = $('tv-search');
      inp.value = 'channel 0042'; inp.dispatchEvent(new window.Event('input', { bubbles: true }));
      if (tv.channels.length !== 6000) throw new Error('filtered at the keystroke, not after it');
      await tick(160);
      if (tv.channels.length !== 1 || rows().length !== 1 || $('tv-count').textContent !== '1 of 6,000') throw new Error('search: ' + tv.channels.length + ', ' + $('tv-count').textContent);
      if ($('tv-channels').scrollTop !== 0) throw new Error('a new search did not start from the top');
      if (doc.querySelector('#tv-rows img')) throw new Error('a logo fetched without being asked for');
      const star = rows()[0].querySelector('.tv-ch-fav');
      star.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
      if (!star.classList.contains('active') || star.getAttribute('aria-pressed') !== 'true' || !tv.isFavorite('http://tv.example/42.m3u8')) throw new Error('the star did not keep the channel');
      if (tv.isLive) throw new Error('the star played the channel');
      inp.value = ''; inp.dispatchEvent(new window.Event('input', { bubbles: true })); await tick(160);
      const sel = $('tv-group-filter'); sel.value = '__fav'; sel.dispatchEvent(new window.Event('change'));
      if (rows().length !== 1 || !/Channel 0042/.test(rows()[0].textContent)) throw new Error('Favourites: ' + rows().length);
      rows()[0].querySelector('.tv-ch-fav').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
      if (rows().length || $('tv-empty').hidden || !/No favourites yet/.test($('tv-empty-text').textContent)) throw new Error('an emptied Favourites: ' + rows().length + ' ' + $('tv-empty-text').textContent);
      sel.value = 'all'; sel.dispatchEvent(new window.Event('change'));
      $('btn-tv-logos').click();
      const img = doc.querySelector('#tv-rows img.tv-ch-img');
      if (!img || !/^https:\/\/logos\.example\//.test(img.getAttribute('src')) || img.getAttribute('referrerpolicy') !== 'no-referrer') throw new Error('logos switched on: ' + (img && img.outerHTML));
      if (window.localStorage.getItem('bm_tv_logos') !== '1') throw new Error('the choice was not kept');
      $('btn-tv-logos').click();
      if (doc.querySelector('#tv-rows img')) throw new Error('logos stayed after being switched off');
    });

    await step('TV: a channel plays with its own headers, Next and Previous change channel, a drop is tried again, and leaving puts mpv back', async () => {
      hook();
      try {
        tv._channels[1].ua = 'Player/1.0'; tv._channels[1].ref = 'https://ref.example/';
        rows()[0].querySelector('.tv-ch-play').dispatchEvent(new window.MouseEvent('click', { bubbles: true })); await tick(20);
        if (opens.at(-1) !== 'http://tv.example/0.m3u8' || !tv.isLive) throw new Error('not played: ' + opens.at(-1));
        if (app.currentDash !== 'video') throw new Error('the picture is not shown: ' + app.currentDash);
        const set = k => cmds.filter(c => c[0] === 'set_property' && c[1] === k).at(-1)?.[2];
        if (set('network-timeout') !== 20 || set('user-agent') !== '' || set('referrer') !== '') throw new Error('mpv for a plain channel: ' + JSON.stringify([set('network-timeout'), set('user-agent'), set('referrer')]));
        if (!rows()[0].classList.contains('now-playing')) throw new Error('the channel playing is not marked');
        app.trackStep(1); await tick(20);
        if (opens.at(-1) !== 'http://tv.example/1.m3u8') throw new Error('Next did not go to the next channel: ' + opens.at(-1));
        if (set('user-agent') !== 'Player/1.0' || set('referrer') !== 'https://ref.example/') throw new Error('the channel\'s own headers were not given to mpv');
        if (cmds.some(c => c[0] === 'playlist-next')) throw new Error('mpv\'s own playlist was stepped');
        app.trackStep(-1); await tick(20);
        if (opens.at(-1) !== 'http://tv.example/0.m3u8' || set('user-agent') !== '') throw new Error('Previous: ' + opens.at(-1) + ' ' + set('user-agent'));
        if (tv.recent[0].url !== 'http://tv.example/0.m3u8' || tv.recent.length < 2) throw new Error('recent: ' + JSON.stringify(tv.recent.map(r => r.url)));
        // it drops: tried again, said over the picture, and the app stays with it
        const n = opens.length; let stopped = 0; const realStop = app.stop; app.stop = (...a) => { stopped++; return realStop.apply(app, a); };
        try {
          bridge.ev.forEach(cb => cb({ event: 'end-file', reason: 'error', file_error: 'loading failed' }));
          if (stopped) throw new Error('playing was stopped at the first drop');
          if (!/Trying again/.test($('osd').textContent)) throw new Error('nothing said of trying again: ' + $('osd').textContent);
          if (tv._reconnectAttempts !== 1 || !tv.isLive) throw new Error('not being tried again');
          tv._onPlay(tv.currentChannel, true); await tick(20);      // what the wait ends in
          if (opens.length !== n + 1 || opens.at(-1) !== 'http://tv.example/0.m3u8') throw new Error('not opened again');
          // a film from the same playlist that plays to its end is not a drop
          app.duration = 5400; app._eofHandled = false; bridge.prop.forEach(cb => cb({ name: 'eof-reached', data: true }));
          if (tv._reconnectAttempts !== 1) throw new Error('the end of a film was taken for a dropped channel');
          app.duration = 0; bridge.prop.forEach(cb => cb({ name: 'eof-reached', data: false })); bridge.prop.forEach(cb => cb({ name: 'eof-reached', data: true }));
          if (tv._reconnectAttempts !== 2) throw new Error('a live channel that stopped coming was not tried again');
          // given up: said, and playing stops
          tv._reconnectAttempts = 6;
          bridge.ev.forEach(cb => cb({ event: 'end-file', reason: 'error' }));
          if (tv.isLive || !stopped || !/could not be reached/.test($('osd').textContent)) throw new Error('not given up: ' + $('osd').textContent);
          if (set('network-timeout') !== 60) throw new Error('mpv\'s own wait was not put back: ' + set('network-timeout'));
        } finally { app.stop = realStop; }
        // something else opened while a channel plays: the channel is over
        app.switchDest('tv'); await tick(5);
        tv.play(tv.channels[2]); await tick(20);
        app.playMedia(['/films/a.mkv']); await tick(5);
        if (tv.isLive || set('network-timeout') !== 60) throw new Error('a film opened and the channel is still the thing playing');
        const before = cmds.length; app.trackStep(1);
        if (!cmds.slice(before).some(c => c[0] === 'playlist-next')) throw new Error('Next still changes channel under a film');
        app.stop();
      } finally { unhook(); clearTimeout(tv._reconnectTimer); }
    });

    await step('TV: a reload that fails keeps the channels, and Recent plays without a playlist', async () => {
      hook();
      try {
        app.switchDest('tv'); await tick(5);
        bridge.tvLoad = () => ({ error: 'the server answered 503' });
        $('btn-tv-reload').click(); await tick(40);
        if (tv.totalChannels !== 6000 || rows().length < 5) throw new Error('the channels went with the failed reload');
        if (!/from before/.test($('tv-status-text').textContent)) throw new Error('nothing said: ' + $('tv-status-text').textContent);
        // no playlist: the channels played before are offered
        tv._take([], '', 0); app._tvAfterLoad();
        const rec = [...doc.querySelectorAll('#tv-recent-list .tv-recent')];
        if ($('tv-recent-section').hidden || rec.length < 2) throw new Error('recent channels not offered: ' + rec.length);
        const n = opens.length; rec[1].dispatchEvent(new window.MouseEvent('click', { bubbles: true })); await tick(20);
        if (opens.length !== n + 1 || opens.at(-1) !== tv.recent[0].url) throw new Error('a recent channel did not play');
        app.stop();
      } finally { unhook(); bridge.tvLoad = null; clearTimeout(tv._reconnectTimer); }
    });
  }

  /* ── 16c. Games (v3.53.0) ────────────────────────────────────── */
  {
    const app = window.bmApp, doc = window.document, g = bridge.games;
    const $ = id => doc.getElementById(id);
    const click = n => n.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    const tile = (list, id) => doc.querySelector(`#${list} .gm-tile[data-id="${id}"]`);
    const frame = () => doc.querySelector('#games-frame-box iframe');
    let games;

    await step('Games: the tab lists what can be fetched, your GBA games and your folder, and fetches a game only when asked', async () => {
      if (!doc.querySelector('.sidebar-btn[data-dest="games"] .sb-label')?.textContent.includes('Games')) throw new Error('no Games button in the rail, or it has no name under it');
      app.switchDest('games'); games = await app.part('games'); await games.ready;
      if (app.currentDash !== 'games' || !$('games-view').classList.contains('active')) throw new Error('the tab did not open');
      if (g.calls.map(c => c[0]).join() !== 'list') throw new Error('opening the tab did more than list: ' + g.calls.map(c => c[0]).join());
      const trail = tile('games-builtin', 'trail'), mines = tile('games-builtin', 'mines');
      if (!trail || !mines) throw new Error('the built-in games are not listed');
      if (!trail.querySelector('[data-act="get"]') || trail.querySelector('[data-act="play"]') || !/5 KB/.test(trail.textContent)) throw new Error('a game not here yet: ' + trail.textContent);
      if (!mines.querySelector('[data-act="play"]') || !mines.querySelector('[data-act="remove"]')) throw new Error('a game that is here has no Play or no Remove');
      if (!/mGBA 1\.1\.1 \(2\.1 MB\), fetched the first time/.test($('games-core-note').textContent) || !/none come with the app/.test($('games-core-note').textContent)) throw new Error('what is said of the GBA player: ' + $('games-core-note').textContent);
      const lost = tile('games-gba', 'bbbbbbbbbbbb');
      if (!lost.querySelector('[data-act="rom"]').disabled || !/not where it was/.test(lost.textContent)) throw new Error('a game whose file is gone can be played');
      if (lost.querySelector('b') || !/Lost <b>One<\/b>/.test(lost.querySelector('.gm-name').textContent)) throw new Error('a file\'s name was put into the page as markup');
      if ($('games-mine-none').hidden || !$('btn-games-rescan').hidden) throw new Error('your folder, before one is chosen');
      // Get: fetched, then it can be played. Nothing is in a frame yet.
      click(trail.querySelector('[data-act="get"]')); await tick(20);
      if (!g.calls.some(c => c[0] === 'get' && c[1] === 'trail') || !tile('games-builtin', 'trail').querySelector('[data-act="play"]')) throw new Error('Get did not fetch the game');
      if (frame()) throw new Error('a game was started by fetching it');
      // a fetch that fails says why and leaves Get there
      click(tile('games-builtin', 'trail').querySelector('[data-act="remove"]')); await tick(20);
      g.fail = 'no answer within 30 seconds';
      click(tile('games-builtin', 'trail').querySelector('[data-act="get"]')); await tick(20);
      if (!/could not be fetched: no answer within 30 seconds/.test($('osd').textContent) || !tile('games-builtin', 'trail').querySelector('[data-act="get"]')) throw new Error('a failed fetch: ' + $('osd').textContent);
      g.fail = null;
    });

    await step('Games: a game runs in a frame of its own on bmgame://, shut in, and the frame goes when the game is closed', async () => {
      click(tile('games-builtin', 'mines').querySelector('[data-act="play"]')); await tick(10);
      const f = frame();
      if (!f) throw new Error('no frame');
      const u = new URL(f.getAttribute('src'));
      if (u.protocol !== 'bmgame:' || u.host !== 'b-mines' || u.pathname !== '/index.html') throw new Error('the frame is at ' + f.getAttribute('src'));
      for (const k of ['bg', 'fg', 'mu', 'ac', 'pn']) if (!/^#[0-9a-f]{6}$/i.test(u.searchParams.get(k) || '')) throw new Error('the theme\'s colour ' + k + ' was not given: ' + u.searchParams.get(k));
      const box = (f.getAttribute('sandbox') || '').split(/\s+/).sort().join(' ');
      if (box !== 'allow-pointer-lock allow-same-origin allow-scripts') throw new Error('the frame is allowed: ' + box);
      if (f.getAttribute('referrerpolicy') !== 'no-referrer') throw new Error('the frame sends a referrer');
      if ($('games-stage').hidden || !$('games-lobby').hidden || $('games-playing-name').textContent !== 'Mines' || !$('games-gba-bar').hidden) throw new Error('the stage: ' + $('games-playing-name').textContent);
      // another tab, and back: the same game is still there
      app.switchDest('music'); await tick(5);
      if (frame() !== f) throw new Error('the game was closed by looking at another tab');
      app.switchDest('games'); await tick(5);
      click($('btn-games-restart')); await tick(5);
      if (frame() === f || !frame() || doc.querySelectorAll('#games-frame-box iframe').length !== 1) throw new Error('Start again did not make the game anew, once');
      click($('btn-games-close')); await tick(10);
      if (frame() || !$('games-stage').hidden || $('games-lobby').hidden || games.playing) throw new Error('the game is still there after Back to games');
      // a game not here yet: Play fetches it first (the tile shows Get, the method is what a key would call)
      await games._do_play('trail'); await tick(10);
      if (!frame() || new URL(frame().src).host !== 'b-trail') throw new Error('Play on a game not fetched yet');
      games.close();
    });

    await step('Games: a game by someone else says whose it is, and opens as its author made it', async () => {
      const t = tile('games-open', 'lj-chess');
      if (!t || !/by Frank Force, MIT, 800 KB/.test(t.textContent)) throw new Error('whose it is, its licence and what it will fetch: ' + (t && t.textContent));
      click(t.querySelector('[data-act="get"]')); await tick(20);
      click(tile('games-open', 'lj-chess').querySelector('[data-act="play"]')); await tick(10);
      if (frame()?.getAttribute('src') !== 'bmgame://b-lj-chess/games/chess.html?engine=min') throw new Error('the game is at ' + frame()?.getAttribute('src'));
      if (frame().getAttribute('sandbox') !== 'allow-scripts allow-same-origin allow-pointer-lock' || !/by Frank Force, MIT/.test($('games-playing-keys').textContent)) throw new Error('its frame or its credit');
      games.close();
    });

    await step('Games: a GBA game fetches the player once, is asked for by its id, and its buttons speak to its frame', async () => {
      const n = g.calls.length;
      click(tile('games-gba', 'aaaaaaaaaaaa').querySelector('[data-act="rom"]')); await tick(20);
      if (g.calls.slice(n).filter(c => c[0] === 'core').length !== 1) throw new Error('the player was not fetched: ' + g.calls.slice(n).map(c => c[0]).join());
      const f = frame(), u = new URL(f.getAttribute('src'));
      if (u.host !== 'gba' || u.searchParams.get('rom') !== 'aaaaaaaaaaaa' || /My%20Game|games/.test(u.search)) throw new Error('the GBA frame is at ' + f.getAttribute('src'));
      if ($('games-gba-bar').hidden || !/X is A, Z is B/.test($('games-playing-keys').textContent)) throw new Error('the GBA buttons or keys are not shown');
      const sent = []; f.contentWindow.postMessage = (m, to) => sent.push(m);
      const says = d => window.dispatchEvent(new window.MessageEvent('message', { data: { bm: 'gba', ...d }, origin: 'bmgame://gba', source: f.contentWindow }));
      click($('btn-gba-pause')); if (sent.at(-1)?.cmd !== 'pause') throw new Error('Pause sent ' + JSON.stringify(sent.at(-1)));
      says({ event: 'done', cmd: 'pause', paused: true });
      if ($('btn-gba-pause').textContent !== 'Resume' || $('btn-gba-pause').getAttribute('aria-pressed') !== 'true') throw new Error('Pause does not show that the game waits');
      click($('btn-gba-pause')); if (sent.at(-1).cmd !== 'resume') throw new Error('Resume sent ' + sent.at(-1).cmd);
      says({ event: 'done', cmd: 'resume', paused: false });
      click($('btn-gba-speed')); if (sent.at(-1).cmd !== 'speed' || sent.at(-1).value !== 2) throw new Error('Speed sent ' + JSON.stringify(sent.at(-1)));
      says({ event: 'done', cmd: 'speed', speed: 2, paused: false }); if ($('btn-gba-speed').textContent !== 'Speed 2x') throw new Error('the speed shown: ' + $('btn-gba-speed').textContent);
      click($('btn-gba-save')); says({ event: 'done', cmd: 'save', ok: true, paused: false }); if (!/Saved where you are/.test($('osd').textContent)) throw new Error('a save is not said');
      click($('btn-gba-load')); says({ event: 'done', cmd: 'load', ok: false, paused: false }); if (!/Nothing saved/.test($('osd').textContent)) throw new Error('a load with nothing saved is not said');
      click($('btn-gba-mute')); if (sent.at(-1).cmd !== 'volume' || sent.at(-1).value !== 0 || $('btn-gba-mute').textContent !== 'Sound off') throw new Error('Sound: ' + JSON.stringify(sent.at(-1)));
      // a message from anywhere else is not the player's
      window.dispatchEvent(new window.MessageEvent('message', { data: { bm: 'gba', event: 'done', cmd: 'speed', speed: 4 }, origin: 'https://elsewhere.example', source: f.contentWindow }));
      window.dispatchEvent(new window.MessageEvent('message', { data: { bm: 'gba', event: 'done', cmd: 'speed', speed: 4 }, origin: 'bmgame://gba', source: window }));
      if ($('btn-gba-speed').textContent !== 'Speed 2x') throw new Error('a message that is not from the game\'s frame was believed');
      // another tab: the player waits, and goes on when you are back
      const k = sent.length; app.switchDest('video'); if (sent.slice(k).map(m => m.cmd).join() !== 'pause') throw new Error('leaving the tab sent ' + sent.slice(k).map(m => m.cmd).join());
      app.switchDest('games'); if (sent.at(-1).cmd !== 'resume') throw new Error('coming back did not resume');
      says({ event: 'error', message: 'The game\'s file is not where it was.' }); if (!/not where it was/.test($('osd').textContent)) throw new Error('the player\'s trouble is not said');
      games.close();
      // the second game: the player is here already
      const c = g.calls.length; await games._do_rom('aaaaaaaaaaaa'); await tick(5);
      if (g.calls.slice(c).some(x => x[0] === 'core')) throw new Error('the player was fetched a second time');
      games.close();
    });

    await step('Games: games are added and taken out of the list, and a folder of your own is listed and played', async () => {
      click($('btn-games-addroms')); await tick(20);
      if (!tile('games-gba', 'cccccccccccc')) throw new Error('an added game is not listed');
      click(tile('games-gba', 'cccccccccccc').querySelector('[data-act="unlist"]')); await tick(20);
      if (tile('games-gba', 'cccccccccccc') || !g.calls.some(c => c[0] === 'removeRom' && c[1] === 'cccccccccccc')) throw new Error('a game was not taken out of the list');
      click($('btn-games-folder')); await tick(20);
      if ($('games-folder').textContent !== '/my games' || $('btn-games-folder').textContent !== 'Change folder' || $('btn-games-rescan').hidden || !$('games-mine-none').hidden) throw new Error('the folder chosen: ' + $('games-folder').textContent);
      click(tile('games-mine', 'eeeeeeeeeeee').querySelector('[data-act="mine"]')); await tick(5);
      if (frame()?.getAttribute('src') !== 'bmgame://u-eeeeeeeeeeee/Loose%20One.html') throw new Error('a game of yours is at ' + frame()?.getAttribute('src'));
      if (!$('games-gba-bar').hidden) throw new Error('the GBA buttons are shown for a game that is not one');
      games.close();
      click($('btn-games-unfolder')); await tick(20);
      if (doc.querySelector('#games-mine .gm-tile') || $('games-folder').textContent !== 'No folder chosen') throw new Error('a forgotten folder is still listed');
      app.switchDest('video');
    });
  }

  /* ── 17. Mini bar and the video-mode visualiser ──────────────── */
  {
    const app = window.bmApp, m = window.bmMusic, doc = window.document;
    const mini = () => !doc.getElementById('music-mini-player').classList.contains('hidden');
    const playMusic = async () => {
      app.switchDest('music'); m.engineEnabled = true; app._hasVideo = false;
      m.play('/fixtures/music/01 - track.mp3', 0); await tick(20);
      app.isPlaying = true;
    };

    await step('mini bar appears in Gallery and PDF while music plays', async () => {
      await playMusic();
      for (const tab of ['images', 'pdf']) {
        app.switchDest(tab); app._updateMiniPlayer();
        // Assert the switch happened. With a wrong name the guard ignores
        // it, and this test used to pass without ever reaching the gallery.
        if (app.currentDash !== tab) throw new Error(`switchDest('${tab}') did not take effect`);
        if (!mini()) throw new Error('no mini bar on the ' + tab + ' tab');
      }
    });

    await step('mini bar returns after visiting the Video-tab visualiser', async () => {
      // Music, then the Video tab (visualiser on, mini bar off), then the
      // gallery. The visualiser's state must not follow you there.
      await playMusic();
      app.switchDest('video'); await tick(10);
      if (!app._audioVizMode) throw new Error('setup: visualiser did not turn on');
      app.switchDest('images'); app._updateMiniPlayer();
      if (app._audioVizMode) throw new Error('visualiser mode followed you to the gallery');
      if (!mini()) throw new Error('no mini bar in the gallery after visiting the visualiser');
    });

    await step('mini bar stays out of the way on the Music tab', async () => {
      await playMusic(); app.switchDest('music'); app._updateMiniPlayer();
      if (mini()) throw new Error('mini bar shown on the music tab itself');
    });

    await step('mini bar carries the track title', async () => {
      await playMusic(); app.switchDest('images'); app._updateMiniPlayer();
      const t = doc.getElementById('mmp-title').textContent;
      if (!t || /not playing/i.test(t)) throw new Error('mini bar title reads ' + JSON.stringify(t));
    });

    await step('Video tab shows the visualiser instead, with no mini bar', async () => {
      await playMusic(); app.switchDest('video'); await tick(10);
      if (!doc.body.classList.contains('audio-viz')) throw new Error('no visualiser on the video tab');
      if (!doc.getElementById('player-view').classList.contains('active')) throw new Error('player view not shown');
      if (mini()) throw new Error('mini bar shown on top of the visualiser');
    });

    await step('visualiser buttons sit above the video controls, not under them', () => {
      const css = fs.readFileSync(path.join(ROOT, 'src/css/components.css'), 'utf8');
      const m2 = css.match(/body\.audio-viz \.viz-overlay\s*\{[^}]*bottom:\s*(\d+)px/);
      if (!m2 || +m2[1] < 96) throw new Error('overlay is not lifted clear of the ~100px controls bar');
    });

    await step('stop in video mode: visualiser off, music off, home screen', async () => {
      await playMusic(); app.switchDest('video'); await tick(10);
      app.stop(); await tick(10);
      if (doc.body.classList.contains('audio-viz')) throw new Error('visualiser state left behind');
      if (m.engine.active) throw new Error('music still playing');
      if (app.currentDash !== 'video' || !doc.getElementById('welcome-screen').classList.contains('active')) {
        throw new Error('not on the home screen');
      }
      if (doc.getElementById('player-view').classList.contains('active')) throw new Error('player view still shown');
    });

    await step('the next video is never drawn under the music overlay', async () => {
      doc.body.classList.add('audio-viz'); app._audioVizMode = true;   // worst case: stale state
      app.updateVisualizerVisibility([{ type: 'video', id: 1 }]);
      if (doc.body.classList.contains('audio-viz')) throw new Error('music overlay still on for a video');
      app._hasVideo = false;
    });

    // v3.36.0. A song mpv plays, with the music view open, made a second
    // visualiser on the music view's canvas: two drawing at once, each clearing
    // the other. And the music view's own went on drawing after a stop.
    await step('the music view has one visualiser, and it stops with the music', async () => {
      if (!m._viz) throw new Error('the music view has no visualiser to test');
      const was = { dash: app.currentDash, viz: app.musicViz, file: app._currentFilePath, lite: app.isLite };
      try {
        app.musicViz = undefined; app.currentDash = 'music'; app._currentFilePath = null;
        app.isLite = false;                                                   // the full app: Lite has no visualiser
        app.updateVisualizerVisibility([{ type: 'audio', id: 1 }]);          // as mpv reports an audio-only file
        if (!app.musicViz) throw new Error('no visualiser for a song mpv plays in the music view');
        if (app.musicViz !== m._viz) throw new Error('a second visualiser was made on the music view\'s canvas');
        m._viz.setMode('bars'); m._viz.start();
        if (!m._viz.active) throw new Error('the music view\'s visualiser did not start');
        app.stop({ stay: true }); await tick(10);
        if (m._viz.active) throw new Error('the music view\'s visualiser kept drawing after a stop');
        // and for a song the in-app engine plays, where the app holds no visualiser of its own for that view
        app.musicViz = undefined; m._viz.setMode('bars'); m._viz.start();
        app.stop({ stay: true }); await tick(10);
        if (m._viz.active) throw new Error('after a song the in-app engine played, the music view\'s visualiser kept drawing');
      } finally { app.currentDash = was.dash; app._currentFilePath = was.file; app.isLite = was.lite; m._viz?.stop?.(); }
    });
  }

  /* ── 18. PiP controls ────────────────────────────────────────── */
  {
    const app = window.bmApp, doc = window.document;
    const settle = () => tick(20);
    await step('PiP has close, size and expand, all with spoken names', () => {
      for (const id of ['pip-play', 'pip-size', 'pip-exit', 'pip-close']) {
        const b = doc.getElementById(id);
        if (!b) throw new Error('#' + id + ' missing from the PiP bar');
        if (!b.closest('.pip-bar')) throw new Error('#' + id + ' is not in the PiP bar');
      }
    });

    await step('PiP bar buttons are clickable inside the drag region', () => {
      const css = fs.readFileSync(path.join(ROOT, 'src/css/enhance.css'), 'utf8');
      if (!/\.pip-btn\s*\{[^}]*-webkit-app-region:\s*no-drag/.test(css)) {
        throw new Error('.pip-btn lacks -webkit-app-region:no-drag; clicks would drag the window instead');
      }
    });

    await step('the size button asks main to resize', async () => {
      app.isPlaying = true; app._hasVideo = true; app._pipPending = false;
      firePip(true); await settle();
      bridge.pipSizeCalls = 0;
      doc.getElementById('pip-size').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
      await settle();
      if (bridge.pipSizeCalls !== 1) throw new Error('win:pipSize was not requested');
    });

    await step('the close button stops and ends on the home screen', async () => {
      bridge.pipCalls.length = 0;
      doc.getElementById('pip-close').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
      await settle();
      firePip(false); await settle();
      if (bridge.pipCalls.at(-1) !== false) throw new Error('did not leave PiP');
      if (app.isPlaying) throw new Error('playback not stopped');
      if (!doc.getElementById('welcome-screen').classList.contains('active')) throw new Error('not on the home screen');
    });

    await step('controls are shown briefly on entering PiP', async () => {
      app.isPlaying = true; app._pipPending = false; app._pipActive = false;
      firePip(true); await settle();
      if (!doc.body.classList.contains('pip-intro')) throw new Error('no reveal on entry');
      firePip(false); await settle();
    });
  }

  /* ── 18b. Full screen (v3.37.0) ──────────────────────────────── */
  {
    const app = window.bmApp, doc = window.document, api = app.api;
    const dbl = id => doc.getElementById(id).dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true }));
    await step('a double-click on the picture asks for full screen, on a control it does not, in PiP it brings the window back', async () => {
      let asked = 0; const real = api.win.fullscreen; api.win.fullscreen = () => { asked++; return Promise.resolve(null); };
      try {
        app._pipActive = false; app._pipPending = false;
        dbl('player-view'); if (asked !== 1) throw new Error('the picture: asked ' + asked + ' times');
        dbl('visualizer-canvas'); dbl('viz-meta-title'); if (asked !== 3) throw new Error('the visualiser and its title: asked ' + asked + ' times in all, expected 3');
        for (const id of ['btn-play', 'btn-fs', 'seek-container', 'viz-btn-play', 'controls-bar']) dbl(id);
        if (asked !== 3) throw new Error('two clicks on a control were taken for a double-click on the picture');
        bridge.pipCalls.length = 0; app._pipActive = true;
        dbl('player-view');
        if (asked !== 3) throw new Error('full screen was asked for in PiP');
        if (bridge.pipCalls.at(-1) !== false) throw new Error('in PiP the double-click did not bring the window back');
      } finally { api.win.fullscreen = real; app._pipActive = false; app._pipPending = false; }
    });
    await step('the page knows full screen from maximised and normal', async () => {
      if (!bridge.state.length) throw new Error('the page does not listen for the window\'s state');
      const tell = s => bridge.state.forEach(cb => cb(s)), fs = () => doc.documentElement.classList.contains('is-fs');
      tell('fullscreen'); if (!fs()) throw new Error('no is-fs in full screen');
      tell('maximized'); if (fs()) throw new Error('is-fs kept when maximised');
      tell('fullscreen'); tell('normal'); if (fs()) throw new Error('is-fs kept after leaving');
    });
  }

  /* ── 18e. Lyrics (v3.38.0) ────────────────────────────────────── */
  {
    const { parseLRC, lineAt } = await import(pathToFileURL(path.join(ROOT, 'src/js/modules/lyrics.js')).href);
    await step('LRC: times, several times on one line, an offset, other tags and word times left out', () => {
      const l = parseLRC('[ar:Someone]\n[offset:+500]\n[00:01.00]one\n[00:12.50][01:02.25]chorus <00:12.80>word\n[00:05]\n not a line');
      const got = l.map(x => x.t.toFixed(2) + ' ' + x.text).join(' | ');
      if (got !== '0.50 one | 4.50  | 12.00 chorus word | 61.75 chorus word') throw new Error(got);
      if (lineAt(l, 0.2) !== -1 || lineAt(l, 0.5) !== 0 || lineAt(l, 12.1) !== 2 || lineAt(l, 999) !== 3) throw new Error('the line at a time is wrong');
    });
    const app = window.bmApp, m = window.bmMusic, doc = window.document, eng = m.engine, ly = window.bmLyrics;
    await step('lyrics: asked for when a song starts, timed lines shown in Now Playing with the sung one lit, and over the visual mode', async () => {
      if (!ly) throw new Error('the lyrics module did not start');
      bridge.lyrics = { source: 'lrclib', synced: '[00:00.00]first line\n[00:10.00]second line\n[00:20.00]third line', plain: null };
      bridge.lyricsAsked = [];
      app.switchDest('music'); m.engineEnabled = true;
      m.play('/fixtures/music/01 - track.mp3', 0); await tick(30);
      const asked = bridge.lyricsAsked.at(-1);
      if (!asked || asked.file !== '/fixtures/music/01 - track.mp3' || asked.meta.artist !== 'Artist A' || asked.meta.album !== 'Album One' || !asked.meta.title) throw new Error('asked with ' + JSON.stringify(asked));
      if (asked.opts?.online !== true) throw new Error('online is not on by default');
      ly.showTab('lyrics');
      const lines = doc.querySelectorAll('#np-lyrics .lyr-line');
      if (lines.length !== 3) throw new Error(lines.length + ' lines shown');
      if (!doc.getElementById('np-queue').classList.contains('hidden')) throw new Error('Up Next still shown under the lyrics tab');
      Object.defineProperty(eng, 'currentTime', { configurable: true, get: () => 12 });
      ly._tick();
      const on = doc.querySelector('#np-lyrics .lyr-line.on');
      if (!on || on.textContent !== 'second line') throw new Error('the lit line is ' + on?.textContent);
      if (!/LRCLIB/.test(doc.querySelector('#np-lyrics .lyr-foot')?.textContent || '')) throw new Error('where the lyrics came from is not said');
      doc.body.classList.add('audio-viz'); ly.setOverlay(true); ly._tick(true);
      if (doc.getElementById('vl-now').textContent !== 'second line' || doc.getElementById('vl-next').textContent !== 'third line') throw new Error('over the visualiser: ' + doc.getElementById('vl-now').textContent + ' / ' + doc.getElementById('vl-next').textContent);
      // a gap in the words: a note, and the coming line under it
      const keep = ly.lines; ly.lines = parseLRC('[00:00.00]a\n[00:11.00]\n[00:15.00]b'); ly._tick(true);
      if (doc.getElementById('vl-now').textContent !== '♪' || doc.getElementById('vl-next').textContent !== 'b') throw new Error('in a gap: ' + doc.getElementById('vl-now').textContent + ' / ' + doc.getElementById('vl-next').textContent);
      ly.lines = keep; ly._tick(true);
      // a click on a line goes to it
      let to = null; const real = eng.seek; eng.seek = t => { to = t; };
      doc.querySelector('#np-lyrics .lyr-line[data-i="2"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
      eng.seek = real;
      if (to !== 20) throw new Error('a click on the third line went to ' + to);
      ly.setOverlay(false); doc.body.classList.remove('audio-viz'); delete eng.currentTime;
    });
    await step('lyrics: words without times shown as they are, none found said so, the online switch kept', async () => {
      bridge.lyrics = { source: 'file', synced: null, plain: 'just words\nno times' };
      await ly.song('/fixtures/music/02 - another.flac', { title: 'x', artist: 'y' });
      if (doc.querySelector('#np-lyrics .lyr-plain')?.textContent !== 'just words\nno times') throw new Error('plain lyrics not shown');
      bridge.lyrics = { source: 'none' };
      await ly.song('/fixtures/music/song & co.ogg', { title: 'x', artist: 'y' });
      if (!/No lyrics found/.test(doc.getElementById('np-lyrics').textContent)) throw new Error('nothing said when none were found');
      const box = doc.getElementById('lyr-online');
      if (!box.checked) throw new Error('the online switch shows off while it is on');
      box.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));            // a click turns it off
      if (ly.online !== false || localStorage.getItem('bm_lyrics_online') !== '0') throw new Error('the online switch was not kept');
      ly.online = true; localStorage.removeItem('bm_lyrics_online'); ly.showTab('queue'); bridge.lyrics = null; eng.stop?.(); app.switchDest('video');
    });
    // v3.46.0: lyrics in another alphabet, in English letters or both.
    await step('lyrics in English letters: offered for Hindi and Malayalam, not for English; Original, English letters and Both, kept', async () => {
      ly.showTab('lyrics');
      bridge.lyrics = { source: 'lrclib', synced: '[00:00.00]तुम ही हो\n[00:10.00]മഴയാണ്\n[00:20.00]and in English', plain: null };
      await ly.song('/fixtures/music/03 - hindi.mp3', { title: 'x', artist: 'y' });
      const pane = doc.getElementById('np-lyrics');
      const btn = v => pane.querySelector(`.lyr-sbtn[data-v="${v}"]`);
      if (!btn('original') || !btn('latin') || !btn('both')) throw new Error('the choice of letters is not offered');
      if (ly.script !== 'original' || !btn('original').classList.contains('on')) throw new Error('not Original by default');
      if (pane.querySelector('.lyr-line[data-i="0"]').textContent !== 'तुम ही हो') throw new Error('Original changed the words');
      btn('latin').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
      const l = i => pane.querySelector(`.lyr-line[data-i="${i}"]`);
      if (l(0).textContent !== 'Tum hi ho' || l(1).textContent !== 'Mazhayaanu' || l(2).textContent !== 'and in English') throw new Error('English letters: ' + [0, 1, 2].map(i => l(i).textContent).join(' / '));
      if (localStorage.getItem('bm_lyrics_script') !== 'latin') throw new Error('the choice was not kept');
      pane.querySelector('.lyr-sbtn[data-v="both"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
      const rom = l(0).querySelector('.lyr-rom');
      if (!rom || rom.textContent !== 'Tum hi ho' || !l(0).textContent.startsWith('तुम ही हो')) throw new Error('Both: ' + l(0).textContent);
      if (l(2).querySelector('.lyr-rom')) throw new Error('a line already in English letters was written twice');
      // over the visualiser: the line sung, its English letters under it
      Object.defineProperty(eng, 'currentTime', { configurable: true, get: () => 1 });
      doc.body.classList.add('audio-viz'); ly.setOverlay(true); ly._tick(true);
      const r = doc.getElementById('vl-roman');
      if (doc.getElementById('vl-now').textContent !== 'तुम ही हो' || r.textContent !== 'Tum hi ho' || r.classList.contains('hidden')) throw new Error('over the visualiser: ' + doc.getElementById('vl-now').textContent + ' / ' + r.textContent);
      ly.setScript('latin'); ly._tick(true);
      if (doc.getElementById('vl-now').textContent !== 'Tum hi ho' || !r.classList.contains('hidden')) throw new Error('English letters over the visualiser: ' + doc.getElementById('vl-now').textContent);
      ly.setOverlay(false); doc.body.classList.remove('audio-viz'); delete eng.currentTime;
      // words without times, in both
      ly.setScript('both');
      bridge.lyrics = { source: 'file', synced: null, plain: 'നീ\nhello' };
      await ly.song('/fixtures/music/04 - ml.mp3', { title: 'x', artist: 'y' });
      const pls = [...pane.querySelectorAll('.lyr-plain .lyr-pl')];
      if (pls.length !== 2 || pls[0].querySelector('.lyr-rom')?.textContent !== 'Nee' || pls[1].querySelector('.lyr-rom')) throw new Error('plain words in both: ' + pls.map(p => p.textContent).join(' / '));
      // English lyrics: nothing to offer
      bridge.lyrics = { source: 'file', synced: '[00:00.00]only english here', plain: null };
      await ly.song('/fixtures/music/05 - en.mp3', { title: 'x', artist: 'y' });
      if (pane.querySelector('.lyr-script')) throw new Error('the choice of letters is offered for English lyrics');
      ly.setScript('original'); localStorage.removeItem('bm_lyrics_script'); ly.showTab('queue'); bridge.lyrics = null; eng.stop?.(); app.switchDest('video');
    });
    // v3.46.0: OpenSubtitles closed the service the search used; it opens their site now.
    await step('subtitle search: the film\'s name filled in, and the search opened on opensubtitles.com', async () => {
      const was = { file: app._currentFilePath, api: app.api.app };
      let opened = null;
      app.api.app = { external: async u => { opened = u; return true; } };
      try {
        app._currentFilePath = '/films/07. The.Long.Road.2021.1080p.WEB-DL.x264.mkv';
        doc.getElementById('subsearch-query').value = '';
        app._fillSubSearch();
        if (doc.getElementById('subsearch-query').value !== 'The Long Road 2021') throw new Error('filled with ' + doc.getElementById('subsearch-query').value);
        doc.getElementById('subs-search-btn').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
        await tick(5);
        if (opened !== 'https://www.opensubtitles.com/en/search-all/q-The+Long+Road+2021') throw new Error('opened ' + opened);
      } finally { app._currentFilePath = was.file; app.api.app = was.api; }
    });
  }

  /* ── 18f. v3.39.0: the preset browser, lyrics search and YouTube,
     subtitle edges, power, dropped files ─────────────────────────── */
  {
    const app = window.bmApp, m = window.bmMusic, doc = window.document, eng = m.engine;
    const url = f => pathToFileURL(path.join(ROOT, 'src/js', f)).href;
    const click = n => n.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    await step('MilkDrop presets: every one has a picture, a click starts it (switching to MilkDrop), favourites kept and dealt alone when asked', async () => {
      const { presetLabel } = await import(url('md-browser.js'));
      const { MD_PREVIEWS } = await import(pathToFileURL(path.join(ROOT, 'src/vendor/milkdrop/previews.js')).href);
      const { PRESETS } = await import(pathToFileURL(path.join(ROOT, 'src/vendor/milkdrop/presets.js')).href);
      const VZ = await import(url('visualizer.js'));
      const a = presetLabel('$$$ Royal - Mashup (197)'), b = presetLabel('_geiss_experimental__wavefronts');
      if (a.title !== 'Mashup (197)' || a.by !== 'Royal' || b.title !== 'geiss experimental wavefronts' || b.by) throw new Error('names read as ' + JSON.stringify([a, b]));
      const missing = Object.keys(PRESETS).filter(n => !MD_PREVIEWS.names.includes(n));
      if (missing.length) throw new Error('presets with no picture (run scripts/build-md-previews.mjs): ' + missing.join(', '));
      if (!fs.existsSync(path.join(ROOT, 'src', MD_PREVIEWS.src))) throw new Error('the sheet of pictures is missing');
      const br = window.bmMdBrowser; if (!br) throw new Error('the preset browser did not start');
      localStorage.removeItem('bm_md_favs');
      const keep = VZ.vizSettings(); VZ.saveVizSettings({ ...keep, style: 'bars' });
      const v = app.viz, picks = [], realPick = v.mdPick, realMode = v.mode;
      v.mode = 'bars'; v.mdPick = n => { picks.push(n); return n; };
      try {
        br.show();
        const cards = doc.querySelectorAll('#mdb-grid .mdb-card');
        if (cards.length !== MD_PREVIEWS.names.length) throw new Error(cards.length + ' pictures for ' + MD_PREVIEWS.names.length + ' presets');
        if (!/^url\("[a-z]+:.*vendor\/milkdrop\/previews\.jpg"\)$/.test(doc.getElementById('md-browser').style.getPropertyValue('--mdb-sheet'))) throw new Error('the sheet\'s address is not a full one: ' + doc.getElementById('md-browser').style.getPropertyValue('--mdb-sheet'));
        click(cards[3]);
        if (VZ.vizSettings().style !== 'milkdrop' || v.mode !== 'milkdrop' || picks[0] !== MD_PREVIEWS.names[3]) throw new Error('a click on a preset with Bars on: style ' + VZ.vizSettings().style + ', started ' + picks[0]);
        if (doc.documentElement.dataset.vizStyle !== 'milkdrop') throw new Error('the page was not told MilkDrop is the style (the presets button would not show)');
        click(doc.querySelector('#mdb-grid .mdb-card:nth-child(2) .mdb-star')); click(doc.querySelector('#mdb-grid .mdb-card:nth-child(5) .mdb-star'));
        const favs = VZ.mdFavs();
        if (favs.length !== 2 || !favs.includes(MD_PREVIEWS.names[1]) || !favs.includes(MD_PREVIEWS.names[4])) throw new Error('favourites ' + JSON.stringify(favs));
        if (picks.length !== 1) throw new Error('the star also started the preset');
        click(doc.getElementById('mdb-filter-fav'));
        if (doc.querySelectorAll('#mdb-grid .mdb-card').length !== 2) throw new Error('the favourites view shows ' + doc.querySelectorAll('#mdb-grid .mdb-card').length);
        const pool = Object.create(VZ.Visualizer.prototype);
        Object.assign(pool, { _mdNames: MD_PREVIEWS.names, _mdPresets: Object.fromEntries(MD_PREVIEWS.names.map(n => [n, () => ({})])), opts: { mdFav: true } });
        if (pool._mdPool().length !== 2) throw new Error('favourites only dealt from ' + pool._mdPool().length);
        VZ.setMdFav(MD_PREVIEWS.names[1], false);
        if (pool._mdPool().length !== MD_PREVIEWS.names.length) throw new Error('one favourite left: the shuffle should deal from all');
        doc.getElementById('md-browser').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        if (!doc.getElementById('md-browser').classList.contains('hidden')) throw new Error('Escape did not close the browser');
      } finally { v.mdPick = realPick; v.mode = realMode; VZ.saveVizSettings(keep); localStorage.removeItem('bm_md_favs'); br.filter = 'all'; br.hide(); }
    });

    await step('lyrics: searched for and chosen, loaded from a file, moved in time, and looked for on YouTube only when asked', async () => {
      const ly = window.bmLyrics, song = '/fixtures/music/01 - track.mp3', meta = { title: 'T', artist: 'A', duration: 183 };
      const realOwns = m.engineOwns;
      try {
        bridge.lyrics = { source: 'none' };
        bridge.lyr = { results: { results: [{ id: 5, title: 'T', artist: 'A', album: 'B', duration: 182, synced: true }] }, pick: { source: 'lrclib', synced: '[00:01.00]one\n[00:05.00]two', pinned: true } };
        ly.youtube = false; ly.showTab('lyrics');
        await ly.song(song, meta);
        if (ly.status !== 'none' || bridge.lyr.youtube) throw new Error('nothing found: status ' + ly.status + ', YouTube asked ' + bridge.lyr.youtube);
        click(doc.querySelector('#np-lyrics [data-lyr="search"]'));
        const q = doc.getElementById('lyr-q');
        if (!q || q.value !== 'A T') throw new Error('the search did not start with the artist and title: ' + q?.value);
        doc.querySelector('#np-lyrics form.lyr-search').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })); await tick(10);
        if (bridge.lyr.searched?.query?.q !== 'A T') throw new Error('searched with ' + JSON.stringify(bridge.lyr.searched));
        const res = doc.querySelector('#np-lyrics .lyr-result[data-id="5"]');
        if (!res || !/same length/.test(res.textContent)) throw new Error('the result is not shown with its length: ' + res?.textContent);
        click(res); await tick(10);
        if (bridge.lyr.picked?.id !== '5' || ly.status !== 'ready' || ly.lines.length !== 2) throw new Error('chosen: ' + JSON.stringify(bridge.lyr.picked) + ' ' + ly.status);
        if (!/chosen by you/.test(doc.querySelector('#np-lyrics .lyr-foot').textContent) || !doc.querySelector('#np-lyrics [data-lyr="unpin"]')) throw new Error('the choice is not shown as the person\'s');
        // the timing: earlier by a quarter, and the next line is lit sooner
        m.engineOwns = () => true; Object.defineProperty(eng, 'currentTime', { configurable: true, get: () => 4.9 });
        ly._tick(true);
        if (doc.querySelector('#np-lyrics .lyr-line.on')?.textContent !== 'one') throw new Error('at 4.9 s the lit line is ' + doc.querySelector('#np-lyrics .lyr-line.on')?.textContent);
        click(doc.querySelector('#np-lyrics [data-lyr="earlier"]'));
        if (doc.querySelector('#np-lyrics .lyr-line.on')?.textContent !== 'two') throw new Error('shown earlier, the lit line is still ' + doc.querySelector('#np-lyrics .lyr-line.on')?.textContent);
        if (JSON.parse(localStorage.getItem('bm_lyrics_offsets') || '{}')[song] !== -0.25) throw new Error('the timing was not kept for the song');
        if (doc.getElementById('lyr-timing-val')?.textContent !== '−0.25 s') throw new Error('the timing shows ' + doc.getElementById('lyr-timing-val')?.textContent);
        click(doc.querySelector('#np-lyrics [data-lyr="timing-reset"]'));
        delete eng.currentTime;
        // a file
        bridge.lyr.load = { source: 'file', synced: '[00:00.50]from a file', pinned: true };
        click(doc.querySelector('#np-lyrics [data-lyr="load"]')); await tick(10);
        if (bridge.lyr.loaded?.path !== null || ly.lines[0]?.text !== 'from a file') throw new Error('loaded: ' + JSON.stringify(bridge.lyr.loaded));
        // dropped on the lyrics: for this song, not opened as media
        const opened = [], realPlay = app.playMedia; app.playMedia = f => opened.push(f);
        bridge.pathOf = f => '/dropped/' + f.name;
        try {
          const ev = new window.Event('drop', { bubbles: true, cancelable: true });
          Object.defineProperty(ev, 'dataTransfer', { value: { files: [{ name: 'words.lrc' }], items: [] } });
          doc.getElementById('np-lyrics').dispatchEvent(ev); await tick(10);
          if (bridge.lyr.loaded?.path !== '/dropped/words.lrc' || opened.length) throw new Error('a dropped .lrc: loaded ' + JSON.stringify(bridge.lyr.loaded) + ', opened ' + JSON.stringify(opened));
        } finally { app.playMedia = realPlay; bridge.pathOf = null; }
        // YouTube: only when turned on, and only when nothing else was found
        bridge.lyr.yt = { source: 'youtube', synced: '[00:01.00]yt words\n[00:02.00]more', auto: true };
        ly.youtube = true;
        await ly.song('/fixtures/music/02 - another.flac', meta);
        if (bridge.lyr.youtube !== 1 || ly.lines[0]?.text !== 'yt words') throw new Error('YouTube: asked ' + bridge.lyr.youtube + ', lines ' + JSON.stringify(ly.lines));
        if (!/automatic captions/.test(doc.querySelector('#np-lyrics .lyr-foot').textContent)) throw new Error('automatic captions are not said to be so');
        bridge.lyrics = { source: 'lrclib', synced: '[00:01.00]found' };
        await ly.song('/fixtures/music/song & co.ogg', meta);
        if (bridge.lyr.youtube !== 1) throw new Error('YouTube was asked for a song that had lyrics');
      } finally { m.engineOwns = realOwns; delete eng.currentTime; ly.youtube = false; localStorage.removeItem('bm_lyrics_offsets'); localStorage.removeItem('bm_lyrics_youtube'); bridge.lyrics = null; bridge.lyr = null; ly.clear(); ly.showTab('queue'); }
    });

    // v3.50.0: lyrics that stay, looked for again after a network drop.
    await step('lyrics: with nothing found, YouTube can be asked for this one song, and the search says which words it used', async () => {
      const ly = window.bmLyrics, song = '/fixtures/music/01 - track.mp3', meta = { title: 'Carol of the Day | The Six | Cover', artist: '', duration: 286 };
      const pane = () => doc.getElementById('np-lyrics');
      const wasYt = window.localStorage.getItem('bm_lyrics_youtube');
      try {
        ly.showTab('lyrics'); ly.online = true; ly.youtube = false;
        bridge.lyrics = { source: 'none' }; bridge.lyr = { youtube: 0, ytInstalled: true, yt: { source: 'youtube', synced: '[00:01.00]from a caption', auto: true, video: { id: 'x', title: 'Carol of the Day | The Six | Cover' } } };
        await ly.song(song, meta);
        const b = pane().querySelector('[data-lyr="youtube-once"]');
        if (!b || b.textContent !== 'Look on YouTube' || !/yt-dlp/.test(b.title) || !/can be wrong/.test(b.title)) throw new Error('no way to YouTube where nothing was found, or it does not say what it does: ' + (b && b.title));
        if (bridge.lyr.youtube) throw new Error('YouTube was asked without being told to');
        b.dispatchEvent(new window.MouseEvent('click', { bubbles: true })); await tick(30);
        if (bridge.lyr.youtube !== 1 || ly.status !== 'ready' || ly.source !== 'youtube') throw new Error('Look on YouTube: asked ' + bridge.lyr.youtube + ', ' + ly.status + ' ' + ly.source);
        if (ly.youtube || window.localStorage.getItem('bm_lyrics_youtube') === '1') throw new Error('asking once turned YouTube on for every song');
        if (!/automatic captions/.test(pane().textContent)) throw new Error('captions made by speech recognition are not said to be');
        // with YouTube already on, it was asked by itself: no button
        ly.youtube = true; bridge.lyr.yt = { source: 'none' }; bridge.lyrics = { source: 'none' };
        await ly.song(song, { ...meta, duration: 287 }); await tick(30);
        if (pane().querySelector('[data-lyr="youtube-once"]')) throw new Error('the button is offered when YouTube was just asked');
        ly.youtube = false;
        // looking in files only: nothing online is offered
        ly.online = false; await ly.song(song, { ...meta, duration: 288 });
        if (pane().querySelector('[data-lyr="youtube-once"]')) throw new Error('YouTube is offered with looking online turned off');
        ly.online = true;
        // the search starts from the song's own name, and says when other words were used
        await ly.song(song, { ...meta, artist: 'The Six', duration: 289 });
        ly._openSearch();
        if (doc.getElementById('lyr-q').value !== 'The Six Carol of the Day') throw new Error('the search starts from: ' + doc.getElementById('lyr-q').value);
        bridge.lyr.results = { used: 'Carol of the Day', results: [{ id: 5, title: 'Carol of the Day', artist: 'A Choir', album: '', duration: 200, synced: true, plain: true }] };
        await ly._search('The Six Carol of the Day | Cover');
        if (!/Nothing for all of those words\. These are for "Carol of the Day"\./.test(pane().textContent) || !pane().querySelector('.lyr-result')) throw new Error('other words used, and not said: ' + pane().textContent.slice(0, 200));
        bridge.lyr.results = { results: [{ id: 5, title: 'Carol of the Day', artist: 'A Choir', album: '', duration: 200, synced: true, plain: true }] };
        await ly._search('Carol of the Day');
        if (/Nothing for all of those words/.test(pane().textContent)) throw new Error('the note stayed for a search that used its own words');
      } finally { ly.searching = false; ly.youtube = false; bridge.lyr = {}; if (wasYt === null) window.localStorage.removeItem('bm_lyrics_youtube'); else window.localStorage.setItem('bm_lyrics_youtube', wasYt); }
    });

    await step('Music: a Visualiser button, by the folder\'s name and in the bar, fills the window with it', async () => {
      const app = window.bmApp, m = window.bmMusic;
      const head = doc.getElementById('music-visualiser'), bar = doc.getElementById('np-tab-visualiser');
      if (!head || !bar || !/Visualiser/.test(head.textContent) || bar.textContent !== 'Visualiser' || !head.querySelector('svg')) throw new Error('no Visualiser button with its name on it: ' + (head && head.textContent));
      const was = { path: m.currentPath, playing: app.isPlaying, video: app._hasVideo, dash: app.currentDash };
      try {
        app.switchDest('music'); m.currentPath = '/fixtures/music/01 - track.mp3'; app.isPlaying = true; app._hasVideo = false;
        bar.dispatchEvent(new window.MouseEvent('click', { bubbles: true })); await tick(20);
        if (app.currentDash !== 'video' || !doc.body.classList.contains('audio-viz') || !app._audioVizMode) throw new Error('the bar\'s button: ' + app.currentDash + ', audio-viz ' + doc.body.classList.contains('audio-viz'));
        doc.getElementById('viz-btn-music').click(); await tick(10);
        if (app.currentDash !== 'music' || doc.body.classList.contains('audio-viz')) throw new Error('Back to Music does not bring the list back');
        head.dispatchEvent(new window.MouseEvent('click', { bubbles: true })); await tick(20);
        if (app.currentDash !== 'video' || !doc.body.classList.contains('audio-viz')) throw new Error('the head\'s button did not show it');
        app.switchDest('music');
        // a film playing is not a song: the picture is left alone and it is said why
        app._hasVideo = true; const realOsd = app.showOSD; app.showOSD = () => {};
        try { m.showVisualiser(); app.switchDest('pdf'); await tick(150); } finally { app.showOSD = realOsd; }
        if (doc.body.classList.contains('audio-viz')) throw new Error('the visualiser was put over a film');
      } finally { app._hasVideo = was.video; app.isPlaying = was.playing; m.currentPath = was.path; app.switchDest(was.dash || 'video'); }
    });

    await step('lyrics: Try again asks afresh, the site out of reach is said and asked again when the connection is back, Refresh keeps them on screen, Save as .lrc', async () => {
      const ly = window.bmLyrics, song = '/fixtures/music/01 - track.mp3', meta = { title: 'T', artist: 'A', duration: 183 };
      const pane = () => doc.getElementById('np-lyrics');
      try {
        ly.showTab('lyrics'); ly.online = true; ly.youtube = false;
        bridge.lyrics = { source: 'none' }; bridge.lyricsAsked = [];
        await ly.song(song, meta);
        const again = pane().querySelector('[data-lyr="retry"]');
        if (!again) throw new Error('no Try again when none were found');
        bridge.lyrics = { source: 'lrclib', synced: '[00:01.00]found now', saved: true, fetched: true };
        click(again); await tick(10);
        if (!bridge.lyricsAsked.at(-1).opts?.fresh) throw new Error('Try again did not ask afresh: ' + JSON.stringify(bridge.lyricsAsked.at(-1).opts));
        if (ly.status !== 'ready' || !/saved for offline/.test(pane().querySelector('.lyr-foot')?.textContent || '')) throw new Error('found on Try again: ' + ly.status + ' / ' + pane().querySelector('.lyr-foot')?.textContent);
        // out of reach: said, Try again there, and asked again by itself when the connection is back
        bridge.lyrics = { source: 'none', offline: true };
        await ly.song('/fixtures/music/02 - another.flac', meta);
        if (ly.status !== 'offline' || !/could not be reached/.test(pane().textContent) || !pane().querySelector('[data-lyr="retry"]')) throw new Error('out of reach: ' + ly.status + ' / ' + pane().textContent);
        if (!ly._retryT) throw new Error('not set to look again by itself');
        bridge.lyrics = { source: 'lrclib', synced: '[00:01.00]back again', saved: true };
        const n = bridge.lyricsAsked.length;
        window.dispatchEvent(new window.Event('online')); await tick(10);
        if (bridge.lyricsAsked.length !== n + 1 || ly.status !== 'ready') throw new Error('not looked for again when the connection came back: ' + ly.status);
        if (bridge.lyricsAsked.at(-1).opts?.fresh) throw new Error('looked for afresh by itself: saved lyrics would be passed over');
        // Refresh, the site out of reach: what is on screen stays, said to be the saved ones
        const refresh = pane().querySelector('[data-lyr="refresh"]');
        if (!refresh) throw new Error('no Refresh for lyrics from LRCLIB');
        bridge.lyrics = { source: 'lrclib', synced: '[00:01.00]back again', saved: true, offline: true };
        click(refresh); await tick(10);
        if (ly.status !== 'ready' || !pane().querySelector('.lyr-line') || !/saved ones/.test(pane().textContent)) throw new Error('Refresh out of reach: ' + ly.status + ' / ' + pane().textContent);
        // and LRCLIB with nothing now: they stay, and that is said
        bridge.lyrics = { source: 'lrclib', synced: '[00:01.00]back again', saved: true, gone: true, fetched: true };
        click(pane().querySelector('[data-lyr="refresh"]')); await tick(10);
        if (!pane().querySelector('.lyr-line') || !/nothing for this song now/.test(pane().textContent)) throw new Error('Refresh, LRCLIB has nothing now: ' + pane().textContent);
        // a file's own lyrics: nothing to refresh or save
        bridge.lyrics = { source: 'file', synced: '[00:01.00]from the file' };
        await ly.song(song, meta);
        if (pane().querySelector('[data-lyr="refresh"]') || pane().querySelector('[data-lyr="save-lrc"]')) throw new Error('Refresh or Save as .lrc offered for lyrics from a file');
        bridge.lyrics = { source: 'lrclib', synced: '[00:01.00]to keep', saved: true };
        await ly.song(song, meta);
        click(pane().querySelector('[data-lyr="save-lrc"]')); await tick(10);
        if (bridge.lyr?.savedLrc?.text !== '[00:01.00]to keep' || !/Saved beside the song as 01 - track\.lrc/.test(pane().textContent) || ly.source !== 'file') throw new Error('Save as .lrc: ' + JSON.stringify(bridge.lyr?.savedLrc) + ' / ' + pane().textContent);
        bridge.lyr.saveLrc = { error: 'exists', path: '/fixtures/music/02 - another.lrc' };
        await ly.song('/fixtures/music/02 - another.flac', meta);
        click(pane().querySelector('[data-lyr="save-lrc"]')); await tick(10);
        if (!/There is a 02 - another\.lrc beside the song already/.test(pane().textContent)) throw new Error('a .lrc there already: ' + pane().textContent);
        if (pane().querySelector('[data-lyr="share"]')) throw new Error('Share offered on the desktop, which has nothing to share to');
      } finally { bridge.lyrics = null; bridge.lyr = null; ly.clear(); ly.showTab('queue'); }
    });

    // v3.51.0: Studio. The rail's names, the themes behind one button, the
    // panel beside the songs, and the folder's albums as tiles.
    await step('Studio: the rail names its sections, themes open from one button, the side panel opens and closes and is remembered, album tiles show one album', async () => {
      const labels = [...doc.querySelectorAll('.sidebar-btn[data-dest] .sb-label')].map(x => x.textContent);
      if (labels.join() !== 'Video,Films,Music,Images,PDF,TV,Games,Tools') throw new Error('the rail: ' + labels);   // v3.67.0: Tools, v3.71.0: Films
      const tb = doc.getElementById('theme-menu-btn'), list = doc.getElementById('theme-selector');
      if (list.classList.contains('open')) throw new Error('the themes list is open at the start');
      click(tb);
      if (!list.classList.contains('open') || tb.getAttribute('aria-expanded') !== 'true') throw new Error('the Themes button did not open the list');
      const names = [...list.querySelectorAll('.tp .tp-name')].map(x => x.textContent);
      if (names.length !== 19 || names.slice(0, 11).join() !== 'Modern,Modern Dawn,Harvest,Dark,Light,Stage,Daylight,Glass,Flow,Ocean,Snow') throw new Error('the themes: ' + names);   // v3.60.0: Modern first, v3.71.0: Harvest
      if (/\p{Extended_Pictographic}/u.test(list.textContent)) throw new Error('an emoji in the themes list');
      click(list.querySelector('.tp[data-theme="ocean"]'));
      if (doc.documentElement.getAttribute('data-theme') !== 'ocean' || list.classList.contains('open')) throw new Error('choosing a theme: ' + doc.documentElement.getAttribute('data-theme') + ', open ' + list.classList.contains('open'));
      click(tb); doc.body.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      if (list.classList.contains('open')) throw new Error('Escape left the themes list open');
      click(tb); click(doc.body);
      if (list.classList.contains('open')) throw new Error('a click elsewhere left the themes list open');
      // v3.55.0: Stage and Daylight are calm: no moving background behind them, and the one the theme before had is stopped
      { const keep = [app.themeFX, app.auroraFX], modes = { theme: [], aurora: [] };
        app.themeFX = { setMode: m => modes.theme.push(m), pointer() {} }; app.auroraFX = { setMode: m => modes.aurora.push(m), setPalette() {}, setFlow() {}, setQuality() {} };
        try {
          for (const t of ['stage', 'daylight']) {
            modes.theme.length = modes.aurora.length = 0;
            click(tb); click(list.querySelector(`.tp[data-theme="${t}"]`));
            if (doc.documentElement.getAttribute('data-theme') !== t || window.localStorage.getItem('bm_theme') !== t) throw new Error('choosing ' + t);
            if (modes.theme.join() !== 'off' || modes.aurora.join() !== 'off') throw new Error(t + ': the moving background ' + JSON.stringify(modes));
            if (!list.querySelector(`.tp.active[data-theme="${t}"]`)) throw new Error(t + ' is not marked in the list');
          }
        } finally { [app.themeFX, app.auroraFX] = keep; }
      }
      app.applyTheme('dark');
      // the panel beside the songs
      const view = doc.getElementById('music-view'), q = doc.getElementById('np-tab-queue'), ly = doc.getElementById('np-tab-lyrics'), title = doc.getElementById('np-side-title');
      const open = () => !view.classList.contains('np-side-closed');
      try {
        if (!doc.getElementById('np-bar').contains(q) || !doc.getElementById('np-side').contains(doc.getElementById('np-queue')) || !doc.getElementById('np-side').contains(doc.getElementById('np-lyrics'))) throw new Error('the bar and the panel do not hold their parts');
        if (!open()) click(q);
        click(ly);
        if (!open() || !ly.classList.contains('active') || title.textContent !== 'Lyrics') throw new Error('Lyrics did not open in the panel: ' + title.textContent);
        click(ly);
        if (open() || localStorage.getItem('bm_np_side') !== '0') throw new Error('pressing the open one again did not close the panel');
        click(q);
        if (!open() || !q.classList.contains('active') || title.textContent !== 'Up next' || localStorage.getItem('bm_np_side') !== '1') throw new Error('Up next did not open the panel again');
        click(doc.getElementById('np-side-close'));
        if (open()) throw new Error('the close button left the panel open');
        click(q);
      } finally { localStorage.removeItem('bm_np_side'); view.classList.remove('np-side-closed'); }
      // albums as tiles: two albums in the folder, one pressed
      const realTags = m.tags, realAlbum = m._album, realPath = m._activePath;
      try {
        const box = doc.getElementById('music-albums');
        m.tags = Object.fromEntries(m.tracks.map((t, i) => [t.path, { ...(realTags[t.path] || {}), path: t.path, title: 'Song ' + i, artist: 'Band', album: i === 0 ? 'First <b>Album</b>' : 'Second Album' }]));
        m._album = ''; m._activePath = m._activePath || '/fixtures/music'; m._resort();
        const tiles = [...box.querySelectorAll('.mv-album')];
        if (box.hidden || tiles.length !== 2) throw new Error(`${tiles.length} tiles, hidden ${box.hidden}`);
        if (tiles[0].querySelector('.mv-album-name').textContent !== 'First <b>Album</b>' || box.querySelector('b')) throw new Error('an album\'s name was read as markup');
        if (!/Band .* 1 song$/.test(tiles[0].querySelector('.mv-album-by').textContent)) throw new Error('under the tile: ' + tiles[0].querySelector('.mv-album-by').textContent);
        const all = m._visible.length;
        click(tiles[0]); m._updateHead();   // the harness has made more than one music screen over this page
        if (m._visible.length !== 1 || box.querySelector('.mv-album.on')?.dataset.album !== tiles[0].dataset.album || !/^1 of /.test(doc.getElementById('music-count').textContent)) throw new Error(`one album pressed: ${m._visible.length} songs, "${doc.getElementById('music-count').textContent}"`);
        click(box.querySelector('.mv-album.on'));
        if (m._visible.length !== all || box.querySelector('.mv-album.on')) throw new Error('pressing it again did not show them all');
        m.tags = Object.fromEntries(m.tracks.map(t => [t.path, { path: t.path, title: 'x', artist: 'Band', album: 'Only One' }])); m._resort();
        if (!box.hidden) throw new Error('tiles shown for a folder with one album');
      } finally { m.tags = realTags; m._album = realAlbum || ''; m._activePath = realPath; m._resort(); }
    });

    await step('Preferences, lyrics: the saved count, Save all over the music folders one song at a time as each would play, and Clear when confirmed', async () => {
      const realFolders = m.folders, realConfirm = window.confirm;
      try {
        bridge.lyrSaved = 3;
        app.openPanel('settings'); await tick(10);
        if (!/Lyrics for 3 songs are saved/.test(doc.getElementById('set-lyr-count').textContent)) throw new Error('the count: ' + doc.getElementById('set-lyr-count').textContent);
        m.folders = ['/fixtures/music'];
        bridge.lyricsAsked = []; bridge.lyrics = { source: 'lrclib', synced: '[00:01.00]x', saved: true };
        click(doc.getElementById('set-lyr-save')); await tick(80);
        const asked = bridge.lyricsAsked;
        if (asked.length !== 3 || !asked.every(a => a.opts?.online === true && a.opts.youtube === false)) throw new Error('asked ' + JSON.stringify(asked.map(a => [a.file, a.opts])));
        if (asked[0].meta.artist !== 'Artist A' || !/^Title /.test(asked[0].meta.title) || asked[0].meta.duration !== 183) throw new Error('not as the song plays: ' + JSON.stringify(asked[0].meta));
        if (!/Done: 3 of 3 songs have lyrics/.test(doc.getElementById('set-lyr-save-note').textContent)) throw new Error('the note: ' + doc.getElementById('set-lyr-save-note').textContent);
        // online off: nothing asked
        localStorage.setItem('bm_lyrics_online', '0'); bridge.lyricsAsked = [];
        click(doc.getElementById('set-lyr-save')); await tick(20);
        localStorage.removeItem('bm_lyrics_online');
        if (bridge.lyricsAsked.length || !/Looking online is off/.test(doc.getElementById('set-lyr-save-note').textContent)) throw new Error('saved with looking online off');
        // Clear: asked first
        let q = ''; window.confirm = t => { q = t; return false; };
        click(doc.getElementById('set-lyr-clear')); await tick(20);
        if (bridge.lyrSaved !== 3 || !/3 songs/.test(q)) throw new Error('cleared without asking, or asked ' + q);
        window.confirm = () => true;
        click(doc.getElementById('set-lyr-clear')); await tick(20);
        if (bridge.lyrSaved !== 0 || !/No lyrics saved yet/.test(doc.getElementById('set-lyr-count').textContent)) throw new Error('clear: ' + doc.getElementById('set-lyr-count').textContent);
      } finally { m.folders = realFolders; window.confirm = realConfirm; bridge.lyrSaved = 0; bridge.lyrics = null; bridge.lyricsAsked = []; doc.querySelectorAll('.side-panel').forEach(p => p.classList.remove('open')); }
    });

    await step('subtitles: a thin outline by default, the edge a choice sent in an order both old and new mpv take, the settings colour the same colour', async () => {
      const set = () => ipcCalls.filter(c => c[0] === 'set_property').map(c => [c[1], c[2]]);
      const val = (list, k) => { const e = list.filter(x => x[0] === k).pop(); return e && e[1]; };
      localStorage.removeItem('bm_sub_style');
      ipcCalls.length = 0; window.bmSubStyle.apply(app.api);
      let l = set();
      if (val(l, 'sub-border-size') !== 2.2 || val(l, 'sub-shadow-offset') !== 0 || val(l, 'sub-ass-override') !== 'scale') throw new Error('the default look sent ' + JSON.stringify(l));
      ipcCalls.length = 0; window.bmSubStyle.set({ edge: 'shadow' }); l = set();
      const back = l.findIndex(x => x[0] === 'sub-back-color'), shadow = l.findIndex(x => x[0] === 'sub-shadow-color');
      if (back < 0 || shadow < back || val(l, 'sub-shadow-offset') <= 0 || val(l, 'sub-ass-override') !== 'force') throw new Error('the shadow sent ' + JSON.stringify(l));
      ipcCalls.length = 0; window.bmSubStyle.set({ edge: 'box' }); l = set();
      if (val(l, 'sub-border-style') !== 'background-box' || !/^#[0-9A-F]{2}000000$/i.test(val(l, 'sub-back-color') || '') || val(l, 'sub-border-size') !== 0) throw new Error('the box sent ' + JSON.stringify(l));
      ipcCalls.length = 0; window.bmSubStyle.set({ edge: 'outline' }); l = set();
      if (val(l, 'sub-back-color') !== '#00000000') throw new Error('the box was not cleared going back to the outline');
      const col = doc.getElementById('set-sub-color');
      col.value = '#ff0000'; col.dispatchEvent(new window.Event('change', { bubbles: true }));
      if (window.bmSubStyle.get().color !== '#FF0000') throw new Error('the settings colour is not the subtitle colour: ' + window.bmSubStyle.get().color);
      window.bmSubStyle.open(); await tick(20);
      if (doc.getElementById('dlg-substyle').classList.contains('hidden')) throw new Error('the subtitle style window did not open');
      const rows = doc.querySelectorAll('#ss-fonts .ss-font');
      if (rows.length < 10) throw new Error('only ' + rows.length + ' fonts listed');
      click(rows[3]);
      if (window.bmSubStyle.get().font !== rows[3].dataset.f) throw new Error('a font chosen in the window was not kept');
      window.bmSubStyle.close(); localStorage.removeItem('bm_sub_style'); window.bmSubStyle.apply(app.api);
    });

    await step('power: the battery saver brings drawing to 30 a second, by itself on battery, and the home screen rests when no one is there', async () => {
      const P = await import(url('power.js'));
      try {
        P.setSaverMode('off');
        if (P.frameGap('viz') !== 12 || P.frameGap('decor') !== 12) throw new Error('without the saver: ' + P.frameGap('viz'));
        P.setSaverMode('on');
        if (P.frameGap('viz') !== 31 || P.frameGap('decor') !== 31 || !doc.documentElement.classList.contains('battery-saver')) throw new Error('with the saver: ' + P.frameGap('viz'));
        P.setSaverMode('auto');
        if (typeof bridge.batteryCb !== 'function') throw new Error('the page does not listen for the battery');
        bridge.batteryCb(true); if (!P.power.saver) throw new Error('on battery, the saver did not come on');
        bridge.batteryCb(false); if (P.power.saver) throw new Error('plugged in, the saver stayed on');
        // resting: the home screen's backgrounds stop, and start again
        const calls = [], fx = { pause: () => calls.push('pause'), resume: () => calls.push('resume') };
        const keep = [app.fox, app.themeFX, app.auroraFX]; app.fox = fx; app.themeFX = fx; app.auroraFX = fx;
        try {
          app.goHome(); await tick(5); calls.length = 0;
          P.power.idle = true; app._syncEffects(); await tick(5);
          if (!calls.length || calls.some(c => c !== 'pause')) throw new Error('idle, the backgrounds: ' + calls.join(','));
          calls.length = 0; P.power.idle = false; app._syncEffects(); await tick(5);
          if (!calls.includes('resume')) throw new Error('back again, the backgrounds did not start: ' + calls.join(','));
        } finally { [app.fox, app.themeFX, app.auroraFX] = keep; P.power.idle = false; }
      } finally { P.setSaverMode('auto'); localStorage.removeItem('bm_battery_saver'); }
    });

    await step('files dropped on the player are opened (File.path is gone from Electron)', async () => {
      const opened = [], realPlay = app.playMedia; app.playMedia = f => opened.push(f);
      bridge.pathOf = f => '/dropped/' + f.name;
      try {
        const ev = new window.Event('drop', { bubbles: true, cancelable: true });
        Object.defineProperty(ev, 'dataTransfer', { value: { files: [{ name: 'film.mkv' }] } });
        doc.dispatchEvent(ev);
        if (opened[0]?.[0] !== '/dropped/film.mkv') throw new Error('dropped, opened ' + JSON.stringify(opened));
      } finally { app.playMedia = realPlay; bridge.pathOf = null; }
    });
  }

  /* ── 18d. The music's speed (v3.38.0) ──────────────────────────── */
  {
    const app = window.bmApp, m = window.bmMusic, doc = window.document, eng = m.engine;
    await step('music speed: set while the music plays itself, kept for the next song and between runs, the film\'s speed untouched', async () => {
      app.switchDest('music'); m.engineEnabled = true;
      m.play('/fixtures/music/01 - track.mp3', 0); await tick(20);
      if (!m.engineOwns()) throw new Error('setup: the engine did not take the mp3');
      ipcCalls.length = 0;
      await app.speedMenu.set(1.5);
      if (eng.el.playbackRate !== 1.5 || eng.el.defaultPlaybackRate !== 1.5) throw new Error(`the song plays at ${eng.el.playbackRate} (default ${eng.el.defaultPlaybackRate})`);
      if (!eng.el.preservesPitch) throw new Error('the pitch is not kept');
      if (ipcCalls.some(c => c[0] === 'set_property' && c[1] === 'speed')) throw new Error('mpv, the film\'s player, was given the music\'s speed');
      if (localStorage.getItem('bm_music_speed') !== '1.5') throw new Error('not kept for the next run');
      if (doc.getElementById('speed-badge').textContent !== '1.5x' || doc.getElementById('np-speed').textContent !== '1.5x') throw new Error('the speed shown: ' + doc.getElementById('speed-badge').textContent + ' and ' + doc.getElementById('np-speed').textContent);
      eng.el.playbackRate = 1;                     // as loading the next song does
      m.play('/fixtures/music/02 - another.flac', 1); await tick(20);
      if (eng.el.playbackRate !== 1.5) throw new Error('the next song plays at ' + eng.el.playbackRate);
      // the Music view's own button
      doc.getElementById('np-speed').dispatchEvent(new window.MouseEvent('click', { bubbles: true })); await tick(10);
      const two = [...doc.querySelectorAll('.speed-menu-item')].find(b => b.textContent.trim() === '2x');
      if (!two) throw new Error('the Music view\'s speed button opened no list');
      two.dispatchEvent(new window.MouseEvent('click', { bubbles: true })); await tick(10);
      if (eng.el.playbackRate !== 2 || m.speed !== 2) throw new Error('the list did not set the music\'s speed');
      await app.speedMenu.set(1); eng.stop?.(); app.switchDest('video');
    });
    await step('music speed: a song mpv plays gets it, and a film opened after gets its own speed back', async () => {
      const speeds = () => ipcCalls.filter(c => c[0] === 'set_property' && c[1] === 'speed').map(c => c[2]);
      app.switchDest('music');
      app.speedMenu.onSpeedChange(1.25);                    // the film's speed, as mpv told it
      const keepSpeed = m.speed, keepEngine = m.engineEnabled;
      m.speed = 1.75; m.engineEnabled = false;              // so mpv plays the song
      m._filmSpeed = null;                                  // earlier songs here were mpv's too
      try {
        ipcCalls.length = 0;
        m.play('/fixtures/music/01 - track.mp3', 0); await tick(20);
        if (m.engineOwns()) throw new Error('setup: the engine took the song');
        if (speeds().at(-1) !== 1.75) throw new Error('mpv plays the song at ' + speeds().at(-1));
        app.speedMenu.onSpeedChange(1.75);                  // mpv tells of its new speed
        m.play('/fixtures/music/02 - another.flac', 1); await tick(20);
        ipcCalls.length = 0;
        app.playMedia(['/fixtures/video/film.mp4']); await tick(20);
        if (speeds()[0] !== 1.25) throw new Error('the film was given ' + speeds()[0] + ', not its own 1.25');
        if (m._filmSpeed != null) throw new Error('the film\'s speed was not let go');
      } finally { m.speed = keepSpeed; m.engineEnabled = keepEngine; m._filmSpeed = null; app.speedMenu.onSpeedChange(1); app.switchDest('video'); }
    });
  }

  /* ── 18c. Rotate and mirror (v3.38.0) ──────────────────────────── */
  {
    const app = window.bmApp, doc = window.document;
    const { rotateCmd, mirrorCmd, REDRAW } = await import(pathToFileURL(path.join(ROOT, 'src/js/modules/video-transform.js')).href);
    const sent = () => ipcCalls.map(c => JSON.stringify(c));
    const has = c => sent().includes(JSON.stringify(c));
    const key = (code, o = {}) => doc.body.dispatchEvent(new window.KeyboardEvent('keydown', { code, key: code.slice(3).toLowerCase(), bubbles: true, ...o }));
    await step('rotate and mirror: the menu, the keys and the right-click menu send mpv what they should, and Ctrl+M is not mute', async () => {
      app.transform.reset(true); ipcCalls.length = 0;
      app.handleAction('rotate-right');
      if (!has(rotateCmd(90))) throw new Error('Rotate Right sent ' + sent().join(' '));
      key('KeyR', { ctrlKey: true }); if (!has(rotateCmd(180))) throw new Error('Ctrl+R did not turn it on to 180');
      key('KeyR', { ctrlKey: true, shiftKey: true }); if (app.transform.rotation !== 90) throw new Error('Ctrl+Shift+R did not turn it back');
      app.handleAction('rotate-left'); app.handleAction('rotate-left');
      if (app.transform.rotation !== 270) throw new Error('two turns left from 90 came to ' + app.transform.rotation);
      const muted = app.muted;
      key('KeyM', { ctrlKey: true });
      if (!has(mirrorCmd(true)) || !app.transform.mirrored) throw new Error('Ctrl+M did not mirror');
      if (app.muted !== muted) throw new Error('Ctrl+M also muted');
      ipcCalls.length = 0;
      doc.querySelector('.mr[data-a="transform-reset"]').click();
      if (!has(rotateCmd(0)) || !has(mirrorCmd(false))) throw new Error('Reset sent ' + sent().join(' '));
      if (!doc.querySelector('.ctx-item[data-a="rotate-right"]') || !doc.querySelector('.ctx-item[data-a="mirror"]')) throw new Error('not in the right-click menu');
    });
    await step('rotate and mirror while paused: the picture is drawn again, and only then', async () => {
      app.transform.reset(true);
      const wasPaused = app.isPaused;
      try {
        app.isPaused = false; ipcCalls.length = 0;
        app.transform.rotate(90); app.transform.mirror(true);
        if (has(REDRAW)) throw new Error('playing, it was sought as well: ' + sent().join(' '));
        app.isPaused = true; ipcCalls.length = 0;
        app.transform.rotate(90);
        if (sent().join(' ') !== [rotateCmd(180), REDRAW].map(c => JSON.stringify(c)).join(' ')) throw new Error('paused, a turn sent ' + sent().join(' '));
        ipcCalls.length = 0; app.transform.mirror(false);
        if (sent().join(' ') !== [mirrorCmd(false), REDRAW].map(c => JSON.stringify(c)).join(' ')) throw new Error('paused, the mirror sent ' + sent().join(' '));
        ipcCalls.length = 0; app.handleAction('transform-reset');
        if (!has(REDRAW)) throw new Error('paused, putting it back was not drawn: ' + sent().join(' '));
      } finally { app.isPaused = wasPaused; app.transform.reset(true); }
    });
    await step('a new file starts upright and not mirrored', async () => {
      app.transform.rotate(90); app.transform.mirror(true); ipcCalls.length = 0;
      fireProp('filename', 'next-film.mkv'); await tick(5);
      if (app.transform.rotation || app.transform.mirrored) throw new Error('still turned or mirrored on the next file');
      if (!has(rotateCmd(0)) || !has(mirrorCmd(false))) throw new Error('mpv was not told: ' + sent().join(' '));
      ipcCalls.length = 0; fireProp('filename', 'next-film.mkv'); await tick(5);
      if (ipcCalls.length) throw new Error('the same file reported again reset it again');
    });
    // v3.43.1: where the graphics card decodes into its own memory, mpv drops
    // the filter and the picture stays as it was (found on a laptop with a
    // real MKV). So the mirror switches the decoder to its copying kind, puts
    // the filter in again after that, and mirror off puts the decoding back.
    await step('mirror where the graphics card decodes: the copying decoder while mirrored, and the decoding back after', async () => {
      const { default: VT } = await import(pathToFileURL(path.join(ROOT, 'src/js/modules/video-transform.js')).href);
      const log = [];
      let hw = 'd3d11va', opt = 'auto-safe';
      const known = { 'd3d11va-copy': 'd3d11va-copy', 'auto-safe': 'd3d11va', nvdec: 'd3d11va', no: 'no' };
      const mpv = { cmd: async (...c) => {
        log.push(c);
        if (c[0] === 'get_property' && c[1] === 'hwdec-current') return hw;
        if (c[0] === 'get_property' && c[1] === 'hwdec') return opt;
        if (c[0] === 'set_property' && c[1] === 'hwdec') { if (!(c[2] in known)) return { error: 'invalid value' }; opt = c[2]; hw = known[c[2]]; }
        return null;
      } };
      const t = new VT({ mpv: () => mpv, osd: () => {}, paused: () => false });
      const s = () => log.map(c => JSON.stringify(c));
      await t.mirror(true);
      const iSet = s().indexOf(JSON.stringify(['set_property', 'hwdec', 'd3d11va-copy'])), lastAdd = s().lastIndexOf(JSON.stringify(mirrorCmd(true)));
      if (iSet < 0 || hw !== 'd3d11va-copy') throw new Error('the decoder was not switched to copying: ' + s().join(' '));
      if (lastAdd < iSet) throw new Error('the filter was not put in again after the switch: ' + s().join(' '));
      log.length = 0; t.mirror(false);
      if (!s().includes(JSON.stringify(mirrorCmd(false))) || !s().includes(JSON.stringify(['set_property', 'hwdec', 'auto-safe'])) || hw !== 'd3d11va') throw new Error('mirror off did not put the decoding back: ' + s().join(' '));
      // the processor decoding: nothing to switch
      hw = 'no'; opt = 'no'; log.length = 0;
      await t.mirror(true); t.reset(true);
      if (log.some(c => c[0] === 'set_property' && c[1] === 'hwdec')) throw new Error('switched the decoder with the processor decoding: ' + s().join(' '));
      // a decoder this mpv has no copying kind of: the next that copies
      hw = 'vdpau'; opt = 'auto-safe'; known.vdpau = 'vdpau'; known['auto-copy-safe'] = 'vdpau-copy'; log.length = 0;
      await t.mirror(true);
      if (hw !== 'vdpau-copy' || !s().includes(JSON.stringify(['set_property', 'hwdec', 'auto-copy-safe']))) throw new Error('no copying decoder after vdpau-copy was refused: ' + s().join(' '));
      t.mirror(false);
      // the mirror taken off before the switch was made: the decoding is left alone
      hw = 'd3d11va'; opt = 'nvdec'; log.length = 0;
      const p = t.mirror(true); t.mirror(false); await p;
      if (log.some(c => c[0] === 'set_property' && c[1] === 'hwdec') || opt !== 'nvdec') throw new Error('the decoding changed for a mirror already off: ' + s().join(' '));
      // mpv 0.36 and newer give the option as a list: the same choice comes back
      hw = 'd3d11va'; opt = ['nvdec']; log.length = 0;
      const realGet = mpv.cmd;
      mpv.cmd = async (...c) => (c[0] === 'get_property' && c[1] === 'hwdec') ? (log.push(c), opt) : realGet(...c);
      await t.mirror(true); t.mirror(false);
      if (!s().includes(JSON.stringify(['set_property', 'hwdec', 'nvdec']))) throw new Error('the list form was not put back as it was: ' + s().join(' '));
    });
  }

  /* ── 19. The visualiser and the fluid (v3.36.0) ──────────────── */
  {
    const url = f => pathToFileURL(path.join(ROOT, 'src/js', f)).href;
    const { perf, autoDetectTier } = await import(url('perf.js'));
    const { FluidFX } = await import(url('fluid.js'));
    const VZ = await import(url('visualizer.js'));
    const { Visualizer, MD, MD_SCALES, FLOW } = VZ;
    const art = await import(url('viz-art.js'));

    await step('the quality tier: a strong machine is High, and Lite does not leave Low behind', () => {
      // navigator.deviceMemory never says more than 8: from the page, 8 means "8 or more"
      if (autoDetectTier(20, 8) !== 'high') throw new Error('20 cores and 8+ GB gave ' + autoDetectTier(20, 8) + ': High could not be reached');
      if (autoDetectTier(20, 8, true) !== 'medium') throw new Error('a machine known to have just 8 GB is not Medium');
      if (autoDetectTier(4, 8) !== 'medium' || autoDetectTier(2, 8) !== 'low' || autoDetectTier(8, 4) !== 'low') throw new Error('the small machines are judged wrongly');
      const before = perf.tier, kept = localStorage.getItem('bm_perf_quality_user');
      perf.setSessionTier('low');
      if (perf.tier !== 'low') throw new Error('the tier for this run was not applied');
      if (localStorage.getItem('bm_perf_quality_user') !== kept || localStorage.getItem('bm_perf_quality') !== null) throw new Error('Lite mode saved its tier: it would stay on Low for good');
      perf.setSessionTier(null);
      if (perf.tier !== before) throw new Error('lifting the tier for this run did not bring back ' + before);
    });

    // The fluid's loop on a clock of its own: `hz` screen refreshes a second for one second.
    const runLoop = (hz, interval) => {
      const realNow = Object.getOwnPropertyDescriptor(performance, 'now'), realRaf = globalThis.requestAnimationFrame, realCaf = globalThis.cancelAnimationFrame;
      let t = 1000, q = [];
      Object.defineProperty(performance, 'now', { value: () => t, configurable: true, writable: true });
      globalThis.requestAnimationFrame = cb => { q.push(cb); return q.length; };
      globalThis.cancelAnimationFrame = () => {};
      const f = Object.create(FluidFX.prototype);
      Object.assign(f, { paused: false, mode: 'fluid', _raf: null, _alpha: 1, _targetAlpha: 1, _frameInterval: interval, audioDriven: true, dts: [], dye: {},
        _resize() {}, _render() {}, _govern() {}, _step(dt) { this.dts.push(dt); } });
      try {
        f._start();
        for (let i = 0; i < hz; i++) { t += 1000 / hz; const run = q; q = []; run.forEach(cb => cb(t)); }
      } finally {
        if (realNow) Object.defineProperty(performance, 'now', realNow); else delete performance.now;
        globalThis.requestAnimationFrame = realRaf; globalThis.cancelAnimationFrame = realCaf;
      }
      return { steps: f.dts.length, time: f.dts.reduce((a, b) => a + b, 0) };
    };
    await step('the fluid runs at the same speed on a 60, 120 and 144 Hz screen', () => {
      for (const [hz, interval, steps] of [[60, 1000 / 60, 60], [144, 1000 / 60, 72], [120, 1000 / 60, 60], [144, 1000 / 30, 28], [60, 1000 / 30, 30], [240, 1000 / 60, 60]]) {
        const r = runLoop(hz, interval);
        if (Math.abs(r.time - 1) > 0.06) throw new Error(`${hz} Hz, a frame every ${interval.toFixed(1)} ms: one second on the clock moved the fluid ${r.time.toFixed(2)} s (it was 0.33 on a 144 Hz screen)`);
        if (Math.abs(r.steps - steps) > 2) throw new Error(`${hz} Hz, a frame every ${interval.toFixed(1)} ms: ${r.steps} frames drawn in a second, expected about ${steps}`);
      }
    });

    // v3.44.0: what is not drawn gives its graphics memory back. In the desktop
    // app's GPU process 370 MB stayed after the visualiser was put away, 270
    // before it was opened.
    await step('a fluid that is not drawn gives its buffers back after a while, and builds them again when drawn', async () => {
      const wasRest = FluidFX.REST_MS; FluidFX.REST_MS = 40;
      const realRaf = globalThis.requestAnimationFrame, realCaf = globalThis.cancelAnimationFrame;
      globalThis.requestAnimationFrame = () => 7; globalThis.cancelAnimationFrame = () => {};
      try {
        let deleted = 0, built = 0;
        const f = Object.create(FluidFX.prototype);
        Object.assign(f, { paused: false, mode: 'fluid', _raf: null, _ladder: null, cfg: { name: 'medium' }, _tier: 'medium',
          gl: { deleteTexture () { deleted++; }, deleteFramebuffer () {} },
          canvas: { width: 800, height: 400, clientWidth: 800, clientHeight: 400 },
          _initFramebuffers () { built++; this.dye = { read: {}, write: {} }; this.velocity = {}; } });
        f.dye = { read: { texture: 1, fbo: 1 }, write: { texture: 2, fbo: 2 } };
        f.pause();
        if (f._asleep || !f.dye) throw new Error('a pause let the buffers go at once: coming back soon would lose the picture');
        await new Promise(r => setTimeout(r, 90));
        if (!f._asleep || f.dye || deleted < 2) throw new Error('a fluid paused for longer than REST_MS kept its buffers');
        if (f.canvas.width !== 1 || f.canvas.height !== 1) throw new Error(`its canvas kept its size, ${f.canvas.width}x${f.canvas.height}`);
        f._applyLevel = FluidFX.prototype._applyLevel; f._ready = true; f._ladder = [{ name: 'low', fps: 30 }];
        f._applyLevel(0);
        if (built) throw new Error('a quality change rebuilt the buffers of a fluid that rests');
        f.paused = false; f._start();
        if (f._asleep) throw new Error('drawing again did not wake it');
        f._resize();
        if (!f.dye || built !== 1 || f.canvas.width !== 800) throw new Error('drawn again, its buffers were not built again at its size');
        f._raf = null;
        // A canvas too small to see when it wakes: built at that size, not left without buffers.
        f.dye = null; f.canvas.width = 1; f.canvas.height = 1; f.canvas.clientWidth = 0; f.canvas.clientHeight = 0; f._asleep = false;
        f._resize();
        if (!f.dye) throw new Error('woken while its canvas had no size, it was left without buffers');
      } finally { FluidFX.REST_MS = wasRest; globalThis.requestAnimationFrame = realRaf; globalThis.cancelAnimationFrame = realCaf; }
    });

    await step('the visualiser lets MilkDrop, Neon and its canvas go when they are not drawn', async () => {
      const wasRest = Visualizer.REST_MS; Visualizer.REST_MS = 40;
      try {
        let lost = 0, gone = 0, neon = 0;
        const mdCanvas = { getContext: () => ({ getExtension: () => ({ loseContext () { lost++; } }) }), remove () { gone++; } };
        const v = Object.create(Visualizer.prototype);
        Object.assign(v, { active: true, _hid: false, mode: 'milkdrop', _md: {}, _mdCanvas: mdCanvas, _mdName: 'Geiss - Spiral', _mdW: 900, _mdH: 500,
          _neonR: { destroy () { neon++; } }, _neonCanvas: { remove () {} }, canvas: { width: 1600, height: 977, offsetWidth: 800 } });
        v._rest();
        if (!v._md || lost) throw new Error('MilkDrop on screen was let go');
        if (neon !== 1 || v._neonR) throw new Error('Neon, not drawn while MilkDrop is, kept its context');
        if (v.canvas.width !== 1600) throw new Error('the canvas on screen was made smaller');
        v.active = false; v._hid = true;
        v._restSoon();
        await new Promise(r => setTimeout(r, 90));
        if (v._md || v._mdCanvas || lost !== 1 || gone !== 1) throw new Error('MilkDrop not drawn kept its context');
        if (v._mdWant !== 'Geiss - Spiral') throw new Error('MilkDrop would not come back on the preset it was showing');
        if (v.canvas.width !== 1 || !v._shrunk) throw new Error('the visualiser\'s own canvas kept its size');
        let sized = 0; v._resize = () => { sized++; }; v._loop = () => {}; v.canvas.classList = { add () {}, remove () {} };
        v.mode = 'bars'; v.start();
        if (!sized || v._shrunk) throw new Error('starting again did not give the canvas its size back');
      } finally { Visualizer.REST_MS = wasRest; }
    });

    await step('the fluid steps its quality down when frames stay slow, and only then', () => {
      const make = () => { const f = Object.create(FluidFX.prototype);
        Object.assign(f, { governed: true, _ladderKey: 'smoke-test', _ladder: [{ name: 'a', fps: 60 }, { name: 'b', fps: 60 }, { name: 'c', fps: 60 }, { name: 'd', fps: 30 }], _ready: false });
        f._applyLevel(0); return f; };
      FluidFX._settled.delete('smoke-test');
      let f = make();
      for (let i = 0; i < 400; i++) f._govern(16.7);
      if (f._level !== 0) throw new Error('it stepped down at a steady 60 frames a second');
      for (let i = 0; i < 30; i++) f._govern(60);                 // a short stumble: under the count that matters
      for (let i = 0; i < 400; i++) f._govern(18);
      if (f._level !== 0) throw new Error('a short stumble took the quality down');
      f._govern(900);                                              // a pause (another window, a breakpoint)
      if (f._level !== 0) throw new Error('a pause took the quality down');
      let n = 0; for (; n < 400 && f._level === 0; n++) f._govern(34);
      if (f._level !== 1 || f.cfg.name !== 'b') throw new Error('30 frames a second did not take it down one level: at ' + f._level);
      if (n < 60 || n > 150) throw new Error('it took ' + n + ' slow frames to step down: it should be about two seconds of them');
      if (FluidFX._settled.get('smoke-test') !== 'b') throw new Error('where it settled was not kept for this run');
      for (let i = 0; i < 200 && f._level === 1; i++) f._govern(70);
      if (f._level !== 3) throw new Error('under 15 frames a second should take it down two levels at once: at ' + f._level);
      for (let i = 0; i < 400; i++) f._govern(200);
      if (f._level !== 3) throw new Error('it went past the last level');
      f = make(); f.governed = false;
      for (let i = 0; i < 400; i++) f._govern(60);
      if (f._level !== 0) throw new Error('a tier the user chose was stepped down');
      FluidFX._settled.delete('smoke-test');
    });

    // Found by a second reader of the code, before it shipped (v3.36.0).
    await step('a slow screen is not a slow machine: at 30 Hz nothing steps down', () => {
      const make = () => { const f = Object.create(FluidFX.prototype);
        Object.assign(f, { governed: true, _ladderKey: 'smoke-30', _ladder: [{ name: 'a', fps: 60 }, { name: 'b', fps: 60 }, { name: 'c', fps: 30 }], _ready: false });
        f._applyLevel(0); return f; };
      const wasMs = perf.refreshMs, md = { level: MD.level };
      try {
        FluidFX._settled.delete('smoke-30');
        perf.setRefresh(30);
        if (Math.abs(perf.refreshMs - 33.33) > 0.1) throw new Error('30 Hz is kept as ' + perf.refreshMs + ' ms');
        let f = make(); for (let i = 0; i < 900; i++) f._govern(33.4);
        if (f._level !== 0) throw new Error('on a 30 Hz screen the fluid stepped down to level ' + f._level + ' with every frame on time');
        for (let i = 0; i < 400 && f._level === 0; i++) f._govern(75);
        if (f._level === 0) throw new Error('on a 30 Hz screen 13 frames a second did not step it down');
        const v = Object.create(Visualizer.prototype); MD.level = 0;
        for (let i = 0; i < 900; i++) v._mdGovern(33.4);
        if (v._mdLevel() !== 0) throw new Error('on a 30 Hz screen MilkDrop went down a size with every frame on time');
        for (let i = 0; i < 400 && v._mdLevel() === 0; i++) v._mdGovern(75);
        if (v._mdLevel() === 0) throw new Error('on a 30 Hz screen 13 frames a second did not take MilkDrop down a size');
        // a rate that is no rate means "not known", and the usual 60 is assumed
        for (const bad of [0, -1, NaN, undefined, null, 5, 5000]) { perf.setRefresh(bad); if (perf.refreshMs !== 0) throw new Error('a refresh rate of ' + bad + ' was taken'); }
        FluidFX._settled.delete('smoke-30'); f = make(); for (let i = 0; i < 400 && f._level === 0; i++) f._govern(34);
        if (f._level === 0) throw new Error('with the screen not known, 30 frames a second no longer steps down');
      } finally { perf.refreshMs = wasMs; MD.level = md.level; FluidFX._settled.delete('smoke-30'); }
    });

    await step('a tier the user chose is taken as given, and a slider does not rebuild the fluid', () => {
      const was = { base: perf._base, chosen: perf.chosen, session: perf._session, custom: perf._customOverrides, kept: localStorage.getItem('bm_perf_quality_user'), ckept: localStorage.getItem('bm_perf_custom'), settled: FluidFX._settled.get('tier') };
      const make = () => { const f = Object.create(FluidFX.prototype); f._ready = false; return f; };
      try {
        perf._session = null; perf._base = 'high'; perf.chosen = false;
        FluidFX._settled.set('tier', 'low');                       // frames were slow once, and it settled on Low
        let f = make(); f.setQuality('high');
        if (f._tier !== 'low' || !f.governed || !f.lowered) throw new Error('a detected tier should start where this run settled: ' + JSON.stringify({ tier: f._tier, governed: f.governed, lowered: f.lowered }));
        perf.setTier('high');                                      // the user presses High in Fluid Settings
        f = make(); f.setQuality(perf.tier);
        if (f._tier !== 'high') throw new Error('the user chose High and the fluid is at ' + f._tier + ': what it settled on before overrode the choice');
        if (f.governed || f.lowered || FluidFX._settled.has('tier')) throw new Error('a chosen tier is still governed, or marked as stepped down');
        // the app's own listener: a change of tier sets the quality once, a slider not at all
        const calls = []; const real = app.auroraFX; app.auroraFX = { setQuality: t => calls.push(t) };
        try {
          perf.setTier('medium');
          if (calls.join() !== 'medium') throw new Error('pressing Medium set the quality ' + calls.length + ' times: ' + calls.join());
          for (let i = 0; i < 20; i++) { perf.setCustom('density', 100 + i); perf.setCustom('glow', 0.5 + i / 100); }
          perf.resetCustom();
          if (calls.length !== 1) throw new Error(`dragging a slider in Fluid Settings rebuilt the fluid ${calls.length - 1} times: it empties it each time`);
          perf.setTier('medium');                                  // the same tier again: nothing to do
          if (calls.length !== 1) throw new Error('pressing the tier it is already on rebuilt the fluid');
        } finally { app.auroraFX = real; }
      } finally {
        perf._base = was.base; perf.chosen = was.chosen; perf._session = was.session; perf._customOverrides = was.custom;
        if (was.kept === null) localStorage.removeItem('bm_perf_quality_user'); else localStorage.setItem('bm_perf_quality_user', was.kept);
        if (was.ckept === null) localStorage.removeItem('bm_perf_custom'); else localStorage.setItem('bm_perf_custom', was.ckept);
        if (was.settled) FluidFX._settled.set('tier', was.settled); else FluidFX._settled.delete('tier');
      }
    });

    await step('the fluid\'s canvas: pixel for pixel where a level says how many, and a resize is not a slow frame', () => {
      const wasDpr = window.devicePixelRatio, set = d => Object.defineProperty(window, 'devicePixelRatio', { value: d, configurable: true, writable: true });
      const make = (tier, cfg) => { const f = Object.create(FluidFX.prototype); let built = 0;
        Object.assign(f, { canvas: { clientWidth: 1366, clientHeight: 768, width: 0, height: 0 }, cfg, _tier: tier, _initFramebuffers() { built++; }, built: () => built }); return f; };
      try {
        set(2);
        let f = make('hd', { maxPixels: 3.7e6 }); f._resize(true);
        if (!(f.canvas.width > 2500) || f.canvas.width * f.canvas.height > 3.75e6) throw new Error(`at 200% the top level's canvas is ${f.canvas.width}x${f.canvas.height} for a 2732x1536 screen (it stopped at 2049 across)`);
        f = make('high', {}); f._resize(true);
        if (f.canvas.width !== 2049) throw new Error('a level with no cap of its own is no longer held to one and a half times: ' + f.canvas.width);
        f = make('low', { maxPixels: 2.1e6 }); f._resize(true);
        if (f.canvas.width !== 1366) throw new Error('the lightest level is drawn at ' + f.canvas.width + ' across, not the plain 1366');
        set(1.25); f = make('hd', { maxPixels: 3.7e6 }); f.canvas.clientWidth = 1536; f.canvas.clientHeight = 800; f._resize(true);
        if (f.canvas.width !== 1920 || f.canvas.height !== 1000) throw new Error(`at 125% a 1536x800 picture is ${f.canvas.width}x${f.canvas.height}`);
        // resized on every frame, as a window being dragged is: the frames in between are not counted as slow
        Object.assign(f, { governed: true, _ladderKey: 'smoke-drag', _ladder: [{ name: 'a', fps: 60 }, { name: 'b', fps: 60 }], _level: 0, _frameInterval: 16.7, _govN: 0, _govEma: 0, _govSkip: 0 });
        for (let i = 0; i < 400; i++) { f.canvas.clientWidth = 1200 + (i % 50); f._resize(); f._govern(60); }
        if (f._level !== 0) throw new Error('a window dragged to a new size for seven seconds stepped the quality down');
        FluidFX._settled.delete('smoke-drag');
      } finally { set(wasDpr); FluidFX._settled.delete('smoke-drag'); }
    });

    await step('HD Flow asks for dye pixel for pixel at its top level, and for lines and a glow', () => {
      const calls = [];
      const fluid = { mode: 'fluid', configure(fn) { fn(this); }, setFlow() {}, setMarkers() {}, setQuality() {},
        setNeon(on, exposure, o) { calls.push(['neon', on, exposure, o]); }, setBloom(v, o) { calls.push(['bloom', v, o]); }, setLadder(key, levels) { calls.push(['ladder', key, levels]); } };
      const c = window.document.createElement('canvas');
      const v = Object.create(Visualizer.prototype);
      Object.assign(v, { canvas: c, ctx: c.getContext('2d'), mode: 'flow', _fluid: fluid, _fluidCanvas: { style: {} }, opts: {} });
      v._drawFluid();
      const neon = calls.find(x => x[0] === 'neon'), bloom = calls.find(x => x[0] === 'bloom'), ladder = calls.find(x => x[0] === 'ladder');
      if (!neon || neon[1] !== true || !(neon[3].edge > 0)) throw new Error('no contour lines asked for');
      if (!bloom || !(bloom[1] > 0)) throw new Error('no glow asked for');
      if (!ladder || ladder[1] !== 'flow') throw new Error('no quality levels of its own');
      const L = ladder[2];
      if (L[0].dyeScale !== 1) throw new Error('the top level is not pixel for pixel: ' + L[0].dyeScale);
      for (let i = 1; i < L.length; i++) if (!(L[i].dyeScale < L[i - 1].dyeScale) || !(L[i].sim <= L[i - 1].sim)) throw new Error('level ' + L[i].name + ' is not lighter than ' + L[i - 1].name);
      if (typeof fluid.onFrame !== 'function') throw new Error('the music is not fed once per step of the fluid');
      if (!(FLOW.neon.width > 0 && FLOW.bloom.amount > 0)) throw new Error('the look has no line width or glow');
    });

    await step('a visualiser draws in the screen\'s own pixels, within a limit, and not on Low', () => {
      const v = Object.create(Visualizer.prototype), set = d => Object.defineProperty(window, 'devicePixelRatio', { value: d, configurable: true, writable: true });
      const was = window.devicePixelRatio;
      try {
        perf.setSessionTier('high');   // the machine running this may itself be a small one
        v.canvas = { offsetWidth: 1536, offsetHeight: 800 };
        set(1.25); if (Math.abs(v._scale() - 1.25) > 1e-9) throw new Error('at 125% it draws at ' + v._scale() + ' of the CSS size, not 1.25');
        set(1);    if (v._scale() !== 1) throw new Error('at 100% it draws at ' + v._scale());
        set(3);    if (v._scale() > 2) throw new Error('more than twice the CSS size: ' + v._scale());
        v.canvas = { offsetWidth: 1920, offsetHeight: 1080 };
        set(2);    if (v._scale() * v._scale() * 1920 * 1080 > 3.75e6) throw new Error('a 4K screen is drawn at ' + Math.round(v._scale() * v._scale() * 1920 * 1080) + ' pixels');
        perf.setSessionTier('low'); v.canvas = { offsetWidth: 1536, offsetHeight: 800 }; set(1.25);
        if (v._scale() !== 1) throw new Error('on Low it draws at ' + v._scale());
      } finally { perf.setSessionTier(null); set(was); }
    });

    await step('a visualiser that is not on screen draws nothing, and its fluid waits', () => {
      const c = window.document.createElement('canvas'); window.document.body.appendChild(c);
      const v = new Visualizer(c); let drawn = 0, paused = 0, resumed = 0;
      v._draw = () => { drawn++; }; v._fluid = { pause() { paused++; }, resume() { resumed++; }, halt() {} };
      const realRaf = globalThis.requestAnimationFrame; globalThis.requestAnimationFrame = () => 0;
      try {
        v.active = true; v._lastDraw = -1e9; v._loop();
        if (drawn !== 0) throw new Error('it drew with no size on screen (a hidden view)');
        if (paused !== 1) throw new Error('its fluid was not paused');
        Object.defineProperty(c, 'offsetWidth', { value: 640, configurable: true });
        v._lastDraw = -1e9; v._loop();
        if (drawn !== 1) throw new Error('it did not draw once it was on screen again');
        if (resumed !== 1) throw new Error('its fluid was not resumed');
      } finally { globalThis.requestAnimationFrame = realRaf; v.active = false; v._fluid = null; c.remove(); }
    });

    await step('under the fluid and MilkDrop the 2D canvas is emptied once, not every frame', () => {
      let clears = 0; const c = window.document.createElement('canvas');
      const v = Object.create(Visualizer.prototype);
      Object.assign(v, { canvas: c, ctx: { clearRect() { clears++; } } });
      v._wipe(); v._wipe(); v._wipe();
      if (clears !== 1) throw new Error(clears + ' clears for three frames');
      v._inked = true; v._wipe();
      if (clears !== 2) throw new Error('not emptied again after a 2D style drew');
    });

    await step('Wave fills the picture for quiet and loud music alike, and never leaves it', () => {
      const c = window.document.createElement('canvas'); window.document.body.appendChild(c);
      const v = new Visualizer(c); c.width = 1000; c.height = 600;
      const ys = [], rec = new Proxy({}, { get: (_, p) => {
        if (p === 'createLinearGradient') return () => ({ addColorStop() {} });
        if (p === 'moveTo' || p === 'lineTo') return (x, y) => { ys.push(y); };
        if (p === 'quadraticCurveTo') return (a, b, x, y) => { ys.push(b, y); };
        return () => undefined; }, set: () => true });
      v.ctx = rec;
      const realNow = Object.getOwnPropertyDescriptor(performance, 'now'); let t = 5000;
      Object.defineProperty(performance, 'now', { value: () => t, configurable: true, writable: true });
      const height = amp => {
        v._waveLvl = undefined; v._waveT = undefined;
        v.analyser = { fftSize: 1024, frequencyBinCount: 512, smoothingTimeConstant: 0.8,
          getFloatTimeDomainData(a) { for (let i = 0; i < a.length; i++) a[i] = amp * Math.sin(i / 1024 * Math.PI * 2 * 5); },
          getByteTimeDomainData(a) { for (let i = 0; i < a.length; i++) a[i] = 128 + 127 * amp * Math.sin(i / 1024 * Math.PI * 2 * 5); },
          getByteFrequencyData(a) { a.fill(90); } };
        for (let i = 0; i < 120; i++) { t += 16.7; ys.length = 0; v._drawWave(); }
        let m = 0; for (const y of ys) if (y !== 300 && Math.abs(y - 300) > m) m = Math.abs(y - 300);
        return m;
      };
      try {
        const quiet = height(0.03), loud = height(0.9), silent = height(0);
        if (!(quiet > 600 * 0.15)) throw new Error('quiet music draws a wave ' + quiet.toFixed(0) + ' px high in a 600 px picture');
        if (!(loud > 600 * 0.15)) throw new Error('loud music draws a wave ' + loud.toFixed(0) + ' px high');
        if (quiet > 300 || loud > 300) throw new Error('the wave leaves the picture: ' + Math.max(quiet, loud).toFixed(0) + ' px from the middle');
        if (silent > 8) throw new Error('silence is not a flat line (but for the echo\'s ripple): ' + silent.toFixed(1) + ' px');
        v.analyser = { fftSize: 1024, frequencyBinCount: 512, getByteTimeDomainData(a) { for (let i = 0; i < a.length; i++) a[i] = 128 + 60 * Math.sin(i / 20); }, getByteFrequencyData(a) { a.fill(90); } };
        const f = v._getTimeF();
        if (!(f instanceof Float32Array) || Math.abs(f[10] - (Math.round(128 + 60 * Math.sin(10 / 20)) - 128) / 128) > 0.02) throw new Error('an analyser without float data is not read through its bytes');
      } finally { if (realNow) Object.defineProperty(performance, 'now', realNow); else delete performance.now; v.analyser = null; c.remove(); }
    });

    await step('MilkDrop is drawn in the screen\'s own pixels, steps down when slow, and deals every preset once', () => {
      const was = { level: MD.level, set: MD.set, dpr: window.devicePixelRatio };
      const setDpr = d => Object.defineProperty(window, 'devicePixelRatio', { value: d, configurable: true, writable: true });
      try {
        const v = Object.create(Visualizer.prototype);
        v.canvas = { offsetWidth: 1536, offsetHeight: 800 }; setDpr(1.25); MD.level = 0;
        let [w, h] = v._mdSize();
        if (w !== 1920 || h !== 1000) throw new Error(`a 1536 by 800 picture at 125% is drawn at ${w} by ${h}, not 1920 by 1000 (it was 1152 across)`);
        v.canvas = { offsetWidth: 1920, offsetHeight: 1080 }; setDpr(2); [w, h] = v._mdSize();
        if (w * h > 2.35e6) throw new Error('a 4K screen is drawn at ' + w * h + ' pixels');
        v.canvas = { offsetWidth: 1536, offsetHeight: 800 }; setDpr(1.25);
        // slow frames take this preset down a size, a new preset's first frames and a pause do not
        for (let i = 0; i < 300; i++) v._mdGovern(16.7);
        if (v._mdLevel() !== 0) throw new Error('it stepped down at 60 frames a second');
        v._mdSkip = 30; for (let i = 0; i < 30; i++) v._mdGovern(120);
        v._mdGovern(2000);
        for (let i = 0; i < 300; i++) v._mdGovern(17);
        if (v._mdLevel() !== 0) throw new Error('a new preset building its shaders, or a pause, took it down a size');
        for (let i = 0; i < 300 && v._mdLevel() === 0; i++) v._mdGovern(36);
        if (v._mdLevel() !== 1 || MD.level !== 0) throw new Error('28 frames a second should take this preset down a size and leave the machine\'s own alone: preset ' + v._mdLevel() + ', machine ' + MD.level);
        if (!(v._mdSize()[0] < 1920)) throw new Error('a size down is not smaller');
        v._mdDown = MD_SCALES.length - 1; for (let i = 0; i < 300; i++) v._mdGovern(80);
        if (v._mdLevel() !== MD_SCALES.length - 1) throw new Error('it went past the smallest size');
        // every preset once, in a new order, before any comes round again
        const names = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
        Object.assign(v, { _md: { loadPreset() {} }, _mdNames: names, _mdPresets: Object.fromEntries(names.map(n => [n, () => ({})])), _mdBag: null, _mdName: null, _mdDown: 0 });
        // the next preset starts from the machine's own size again, and one slow preset does not change that
        v.mdNext(0); v._mdDown = 1; v.mdNext(0);
        if (v._mdLevel() !== 0 || MD.level !== 0) throw new Error('one slow preset made the next one smaller');
        if (!(v._mdSkip >= 30)) throw new Error('a new preset\'s first frames are counted');
        // three slow presets running: it is the machine, and its own size goes down
        v._mdDown = 1; v.mdNext(0); v._mdDown = 1; v.mdNext(0); v._mdDown = 1; v.mdNext(0);
        if (MD.level !== 1) throw new Error('three slow presets running did not take the machine\'s own size down: ' + MD.level);
        v.mdNext(0); v.mdNext(0);
        if (MD.level !== 1) throw new Error('it went down again with nothing slow');
        // a new preset's first frames are still not counted when its size changes on the first of them
        Object.assign(v, { _mdCanvas: { style: {}, width: 0, height: 0 }, ctx: { clearRect() {} }, _mdDown: 0, _mdW: 0, _mdH: 0, opts: { mdAuto: 0 }, analyser: null, _tick: 0, _synthValues: new Float32Array(128), _mdLast: 0 });
        v._md.setRendererSize = () => {}; v._md.render = () => {};
        const root = window.document.documentElement.classList, lite = root.contains('lite-mode'); root.remove('lite-mode');   // Lite draws bars in its place
        try {
          v.mdNext(2.5); const skip = v._mdSkip; v._drawMilk();
          if (!(v._mdW > 0)) throw new Error('MilkDrop was not drawn: its size is ' + v._mdW);
          if (!(skip >= 150) || v._mdSkip < skip - 1) throw new Error(`a new preset waits ${skip} frames before it is judged, and a change of size on its first frame cut that to ${v._mdSkip}`);
        } finally { if (lite) root.add('lite-mode'); }
        MD.level = 0; MD.streak = 0; v._mdBag = null; v._mdName = null;
        const seen = []; for (let i = 0; i < names.length * 6; i++) seen.push(v.mdNext(0));
        for (let r = 0; r < 6; r++) { const round = seen.slice(r * names.length, (r + 1) * names.length); if (new Set(round).size !== names.length) throw new Error('round ' + (r + 1) + ' repeated a preset: ' + round.join('')); }
        for (let i = 1; i < seen.length; i++) if (seen[i] === seen[i - 1]) throw new Error('the same preset twice running');
      } finally { MD.level = was.level; MD.set = was.set; MD.streak = 0; setDpr(was.dpr); }
    });

    await step('the drawn styles have their colours and survive a frame', () => {
      const hues = [0, 1, 2, 3, 4].map(i => art.tone({ opts: { colors: 'auto' } }, i, 5, 0.5, 'flow')[0]);
      for (let i = 0; i < 5; i++) for (let j = i + 1; j < 5; j++) { const d = Math.abs(hues[i] - hues[j]) % 360, gap = Math.min(d, 360 - d); if (gap < 30) throw new Error(`HD Flow's emitters ${i} and ${j} are ${gap} degrees apart: they would look the same`); }
      const b = art.bands(new Uint8Array(64).fill(128));
      if (b.length !== 5 || b.some(x => Math.abs(x - 128 / 255) > 0.01)) throw new Error('the five parts of the sound are read wrongly: ' + b.join(' '));
      const c = window.document.createElement('canvas'); window.document.body.appendChild(c);
      const v = new Visualizer(c);
      // on a clock that moves a sixtieth of a second a frame: the styles go by the clock, and frames drawn in one millisecond would make next to nothing
      const realNow = Object.getOwnPropertyDescriptor(performance, 'now'); let t = 9000;
      Object.defineProperty(performance, 'now', { value: () => t, configurable: true, writable: true });
      try {
        v.analyser = { fftSize: 1024, frequencyBinCount: 512, getByteTimeDomainData(a) { for (let i = 0; i < a.length; i++) a[i] = 128 + 90 * Math.sin(i / 7); }, getByteFrequencyData(a) { a.fill(170); } };
        for (const mode of ['bars', 'radial', 'wave', 'particles', 'neon', 'bubbles']) { v.mode = mode; for (let i = 0; i < 30; i++) { t += 16.7; v._tick++; v._draw(); } }
        if (!(v._pt?.made > 0)) throw new Error('Particles made nothing with music');
        if (!(v._neon?.made > 0) || v._neon?.em?.length !== 5) throw new Error('Neon made nothing with music');
        if (!(v._bub?.made > 0)) throw new Error('Bubbles made nothing with music');
        // with the music stopped (a flat waveform) nothing new is made
        v.analyser = { fftSize: 1024, frequencyBinCount: 512, getByteTimeDomainData(a) { a.fill(128); }, getByteFrequencyData(a) { a.fill(170); } };
        const made = [v._pt.made, v._neon.made, v._bub.made];
        for (const mode of ['particles', 'neon', 'bubbles']) { v.mode = mode; for (let i = 0; i < 30; i++) { t += 16.7; v._tick++; v._draw(); } }
        if (v._pt.made !== made[0] || v._neon.made !== made[1] || v._bub.made !== made[2]) throw new Error('something was made with the music stopped');
      } finally { if (realNow) Object.defineProperty(performance, 'now', realNow); else delete performance.now; v.analyser = null; c.remove(); }
    });

    await step('the loud end of the scale: a drum shows above the bass line, and quieter sound is drawn as it was', () => {
      const c = window.document.createElement('canvas'); window.document.body.appendChild(c);
      const v = new Visualizer(c);
      try {
        // an analyser as the browser's: what it reads in decibels, turned into bytes over the window it is set to
        let db = -50;
        const an = { fftSize: 1024, frequencyBinCount: 512, smoothingTimeConstant: 0.8, minDecibels: -100, maxDecibels: -30,
          getByteTimeDomainData(a) { a.fill(128); },
          getByteFrequencyData(a) { const r = this.maxDecibels - this.minDecibels; a.fill(Math.max(0, Math.min(255, Math.floor(255 / r * (db - this.minDecibels))))); } };
        v.analyser = an;
        const bar = d => { db = d; return v._getFreq()[3]; };
        const quiet = bar(-50), line = bar(-28), drum = bar(-18), full = bar(-10), over = bar(-2);
        if (an.maxDecibels !== -10) throw new Error('the analyser still stops at ' + an.maxDecibels + ' decibels: louder than that is all "full"');
        if (Math.abs(quiet - Math.floor(255 * 50 / 70)) > 2) throw new Error(`sound at -50 decibels is drawn at ${quiet} of 255, and was ${Math.floor(255 * 50 / 70)}: the styles were made for that`);
        if (!(line < 250 && drum >= line + 12 && drum < 255)) throw new Error(`a bass line at -28 decibels is drawn at ${line} and a drum at -18 at ${drum}: the drum should stand clear of it, and neither at the top`);
        if (full < 250 || over !== 255) throw new Error(`full scale is drawn at ${full} and louder still at ${over}`);
        const steps = [-60, -50, -45, -40, -35, -30, -25, -20, -15, -10].map(bar);
        for (let i = 1; i < steps.length; i++) if (!(steps[i] > steps[i - 1])) throw new Error('louder is not drawn higher: ' + steps.join(' '));
        // sensitivity still scales it, and an analyser that cannot be told is read as it comes
        v.opts.sensitivity = 0.5; if (Math.abs(bar(-50) - quiet / 2) > 2) throw new Error('half the sensitivity is not half the height');
        v.opts.sensitivity = 1;
        v.analyser = { fftSize: 1024, frequencyBinCount: 512, getByteTimeDomainData(a) { a.fill(128); }, getByteFrequencyData(a) { a.fill(230); } };
        if (v._getFreq()[3] !== 230) throw new Error('an analyser with no decibel window was rescaled: ' + v._getFreq()[3]);
      } finally { v.analyser = null; c.remove(); }
    });

    // The beat (viz-beat.js), on made-up music. The styles used to ask whether the
    // bass's level was a fifth above its average, and on the test track that
    // found 6 beats in 24 seconds, none of them where everything plays.
    const { BeatTracker } = await import(url('viz-beat.js'));
    const { synthTrack } = await import(pathToFileURL(path.join(ROOT, 'scripts/viz-preview.mjs')).href);
    const RATE = 48000, BEAT = 60 / 124;
    // The tracker run over a piece, called `fps` times a second, as the
    // visualiser calls it: each beat as [seconds, how hard]. The sound comes
    // the way a real analyser gets it, in batches: blocks of 128 samples,
    // enough of them at once every 10 ms to cover the 480 the sound card asks
    // for. A first version of the tracker was only tried on sound that ended
    // exactly on the clock, and counted nine beats in a steady hum once it met
    // a batch. `smooth` gives that kinder feed, for comparison.
    const hear = (data, fps, to, tracker = new BeatTracker(), from = 0, smooth = false) => {
      const win = new Float32Array(1024), out = [];
      for (let t = from; t < to; t += 1 / fps) {
        const end = smooth ? Math.floor(t * RATE) : Math.ceil(480 * (Math.floor(t / 0.01) + 1) / 128) * 128;
        for (let i = 0; i < 1024; i++) { const k = end - 1024 + i; win[i] = k < 0 || k >= data.length ? 0 : data[k]; }
        if (tracker.update(win, RATE, t * 1000)) out.push([t, tracker.strength]);
      }
      return out;
    };
    const tone = (seconds, fn) => { const d = new Float32Array(Math.floor(seconds * RATE)); for (let i = 0; i < d.length; i++) d[i] = fn(i / RATE, i); return d; };
    const TAU2 = Math.PI * 2;
    let seedB = 5; const noise = () => ((seedB = (seedB * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;

    await step('a beat is found where the drum hits, however many frames a second are drawn', () => {
      const track = synthTrack(24, RATE).samples;                 // a drum on every beat from 4 s to 20 s
      const hits = []; for (let b = 0; b * BEAT < 20; b++) if (b * BEAT >= 8.5) hits.push(b * BEAT);
      for (const smooth of [false, true]) for (const fps of [30, 60, 72, 75, 120, 144]) {
        const beats = hear(track, fps, 20, new BeatTracker(), 0, smooth).filter(([t]) => t >= 8.4);
        const found = hits.filter(h => beats.some(([t]) => t >= h - 0.03 && t <= h + 0.12)).length;
        const extra = beats.filter(([t]) => !hits.some(h => t >= h - 0.03 && t <= h + 0.12)).length;
        if (found < hits.length - 2) throw new Error(`called ${fps} times a second it found ${found} of ${hits.length} drum hits`);
        if (extra > 3) throw new Error(`called ${fps} times a second it reported ${extra} beats where there is no drum`);
      }
      // dense and loud, as most records are: the same drums under noise and a held bass, driven hard
      let b0 = 0, b1 = 0;
      const loud = tone(12, (t, i) => { const w = noise(); b0 = 0.997 * b0 + w * 0.1; b1 = 0.96 * b1 + w * 0.3; const bt = t % BEAT;
        return Math.tanh((track[12 * RATE + (i % (8 * RATE))] * 2.6 + (b0 + b1) * 0.12 + Math.sin(TAU2 * 52 * t) * 0.35 * Math.exp(-3 * bt)) * 1.5) * 0.95; });
      for (const fps of [60, 72, 144]) {
        const lb = hear(loud, fps, 12).filter(([t]) => t >= 2);
        if (lb.length < 16 || lb.length > 27) throw new Error(`dense, loud music with a drum 21 times in ten seconds: ${lb.length} beats found at ${fps} calls a second`);
        const hard = lb.map(x => x[1]).sort((a, b) => a - b)[lb.length >> 1];
        if (!(hard >= 0.6)) throw new Error('in dense, loud music a usual drum hit counts for ' + hard.toFixed(2) + ' of a full one: it should count as one does in a sparse piece');
      }
    });

    await step('a held note, a hum, a chord, hiss and silence are not beats', () => {
      const held = (seconds, fn) => tone(seconds, t => fn(t) * Math.min(1, t * 2));
      const hum = held(10, t => (0.3 * Math.sin(TAU2 * 60 * t) + 0.15 * Math.sin(TAU2 * 120 * t)) * (1 + 0.1 * Math.sin(TAU2 * 0.2 * t)));
      const low = held(8, t => 0.5 * Math.sin(TAU2 * 41 * t));                                                   // a 41 Hz note: its own swing, 82 times a second, is not a beat
      const saw = held(10, t => { let x = 0; for (let k = 1; k <= 12; k++) x += Math.sin(TAU2 * 41 * k * t) / k; return 0.3 * x; });   // the same note as a bass plays it
      const fifth = held(12, t => 0.3 * (Math.sin(TAU2 * 65.41 * t) + Math.sin(TAU2 * 98 * t)));                 // two low notes a fifth apart: together they swell 33 times a second
      const triad = held(12, t => 0.22 * (Math.sin(TAU2 * 110 * t) + Math.sin(TAU2 * 130.81 * t) + Math.sin(TAU2 * 164.81 * t)));
      const hiss = tone(6, () => 0.003 * noise());
      const swell = tone(8, t => t < 0.5 ? 0 : 0.4 * (Math.sin(TAU2 * 55 * t) + 0.5 * Math.sin(TAU2 * 220 * t)) * Math.min(1, (t - 0.5) / 3));
      for (const fps of [60, 72, 75, 120, 144]) {
        const n = (d, to, from) => hear(d, fps, to).filter(([t]) => t >= from).length;
        for (const [what, d, to, from, most] of [['a steady hum', hum, 10, 1.5, 0], ['a held 41 Hz note', low, 8, 1, 0], ['a held bass note', saw, 10, 1.5, 0],
          ['two held notes a fifth apart', fifth, 12, 1, 2], ['a held chord', triad, 12, 1, 3], ['hiss', hiss, 6, 0, 0], ['silence', new Float32Array(RATE * 3), 3, 0, 0], ['a sound swelling in over three seconds', swell, 8, 0, 1]]) {
          const got = n(d, to, from);
          if (got > most) throw new Error(`${what} gave ${got} beats at ${fps} calls a second${most ? ' (' + most + ' at the most)' : ''}`);
        }
      }
      // With few frames a second there are holes between the pieces: still none in one held note.
      if (hear(hum, 30, 10).filter(([t]) => t >= 1.5).length || hear(low, 30, 8).filter(([t]) => t >= 1).length) throw new Error('a held note gave beats at 30 calls a second');
      // How hard a beat was dies away in a moment.
      const bt = new BeatTracker(), one = tone(3, t => t >= 1 && t < 1.3 ? 0.8 * Math.sin(TAU2 * 60 * (t - 1)) * Math.exp(-7 * (t - 1)) : 0);
      const got = hear(one, 60, 1.1, bt);
      if (got.length !== 1 || !(bt.punch > 0.25)) throw new Error('one drum hit: ' + got.length + ' beats, punch ' + bt.punch.toFixed(2));
      hear(one, 60, 3, bt, 1.1);
      if (bt.n !== 1 || !(bt.punch < 0.05)) throw new Error(`two seconds after one hit: ${bt.n} beats, punch ${bt.punch.toFixed(2)}`);
      // Coming back to sound that is already playing (the visual mode opened in the
      // middle of a song, a stall of a second) is not a beat.
      for (const fps of [60, 72, 144]) {
        const b2 = new BeatTracker(); hear(hum, fps, 3, b2); const before = b2.n;
        hear(hum, fps, 6, b2, 4.2);
        if (b2.n !== before) throw new Error(`picking a steady sound up again after a pause gave ${b2.n - before} beats at ${fps} calls a second`);
      }
      // The same piece handed over twice, and nothing at all, are taken in its stride.
      const b3 = new BeatTracker(), w = new Float32Array(1024).fill(0.2);
      for (let k = 0; k < 50; k++) { b3.update(w, RATE, 1000 + k * 7); b3.update(w, RATE, 1000 + k * 7); b3.update(null, 0, 1000 + k * 7 + 3); }
      if (b3.n || !Number.isFinite(b3.punch) || !Number.isFinite(b3._slow) || b3._hist.length > 200) throw new Error('the same piece twice, or none: ' + JSON.stringify({ n: b3.n, punch: b3.punch, slow: b3._slow, hist: b3._hist.length }));
    });

    await step('the styles answer the beat: sparks, a burst, a dash, a puff', () => {
      const c = window.document.createElement('canvas'); window.document.body.appendChild(c);
      const v = new Visualizer(c); c.width = 1280; c.height = 720;
      // a drum every half second over a held bass note, from the second second on
      const music = tone(8, t => { const bt = t % 0.5; return 0.12 * Math.sin(2 * Math.PI * 55 * t) + (t >= 1 ? 0.8 * Math.sin(2 * Math.PI * (45 * bt + 3.9 * (1 - Math.exp(-28 * bt)))) * Math.exp(-7 * bt) : 0); });
      const realNow = Object.getOwnPropertyDescriptor(performance, 'now'); let t = 0;
      Object.defineProperty(performance, 'now', { value: () => 20000 + t * 1000, configurable: true, writable: true });
      const at = (a, scale, off) => { const end = Math.floor(t * RATE); for (let i = 0; i < a.length; i++) { const k = end - a.length + i; a[i] = off + scale * (k < 0 || k >= music.length ? 0 : music[k]); } };
      v.analyser = { fftSize: 1024, frequencyBinCount: 512, context: { sampleRate: RATE }, getFloatTimeDomainData(a) { at(a, 1, 0); }, getByteTimeDomainData(a) { at(a, 127, 128); }, getByteFrequencyData(a) { a.fill(150); a[0] = a[1] = a[2] = a[3] = 250; } };
      try {
        const frame = () => { t += 1 / 60; v._tick++; v._hear(20000 + t * 1000); };
        // Neon: no sparks before the first drum, some after it
        v.mode = 'neon'; while (t < 0.9) { frame(); v._draw(); }
        if (v.beat.n > 1) throw new Error(v.beat.n + ' beats in a held note');
        const before = v._neon.sparks.length; while (t < 1.2) { frame(); v._draw(); }
        if (before !== 0 || !(v._neon.sparks.length > 0)) throw new Error(`Neon: ${before} sparks before the first drum, ${v._neon.sparks.length} after it`);
        // Particles: more are made in the tenth of a second after a drum than in the one before the next
        v.mode = 'particles'; while (t < 2.0) { frame(); v._draw(); }
        const count = to => { const m0 = v._pt.made; while (t < to) { frame(); v._draw(); } return v._pt.made - m0; };
        const burst = count(2.1), lull = (count(2.38), count(2.48));
        if (!(burst > lull * 1.6)) throw new Error(`Particles made ${burst} in the tenth of a second after a drum and ${lull} just before the next: no burst`);
        // HD Flow: the emitters dash and the glow swells on the beat, and fall back after it
        const glow = []; let pushes = 0;
        const fluid = { canvas: { width: 1280, height: 720 }, velocity: { height: 256 }, splat(x, y, dx, dy, col) { if (!col && (dx || dy)) pushes++; }, setMarkers() {}, setBloom(a) { glow.push(a); } };
        v._fluid = fluid; v.mode = 'flow'; v._fw = null;
        while (t < 2.52) { frame(); v._feedFlow(1 / 60, 20000 + t * 1000); }      // the drum at 2.5 has just landed
        const kick = v._fw.kick, top = Math.max(...glow.slice(-4));
        while (t < 2.95) { frame(); v._feedFlow(1 / 60, 20000 + t * 1000); }
        if (!(kick > 0.25)) throw new Error('HD Flow: no dash on the drum (kick ' + kick.toFixed(2) + ')');
        if (!(v._fw.kick < kick * 0.3)) throw new Error('HD Flow: the dash did not die away');
        if (!(top > FLOW.bloom.amount * 1.1) || !(glow[glow.length - 1] < FLOW.bloom.amount * 1.1)) throw new Error(`HD Flow: the glow was ${top.toFixed(2)} on the drum and ${glow[glow.length - 1].toFixed(2)} before the next, around ${FLOW.bloom.amount}`);
        if (top > FLOW.bloom.amount * 1.8) throw new Error('HD Flow: the glow nearly doubles on a beat: that is a flash, not a swell');
        if (!(pushes > 0)) throw new Error('HD Flow: no push on the beat');
        // Smoke: the bass's plume carries more smoke on the drum than between two
        const dye = []; fluid.splat = (x, y, dx, dy, col) => { if (col && x < 0.3) dye.push(col[0] + col[1] + col[2]); };
        v.mode = 'fluid'; v._fl = null;
        while (t < 3.03) { frame(); v._feedFluid(1 / 60, 20000 + t * 1000); }
        const on = dye[dye.length - 1]; while (t < 3.45) { frame(); v._feedFluid(1 / 60, 20000 + t * 1000); }
        if (!(on > dye[dye.length - 1] * 1.15)) throw new Error(`Smoke: the bass's plume had ${on.toFixed(3)} of smoke on the drum and ${dye[dye.length - 1].toFixed(3)} between two`);
      } finally { if (realNow) Object.defineProperty(performance, 'now', realNow); else delete performance.now; v.analyser = null; v._fluid = null; c.remove(); }
    });
  }

  // v3.37.0: Neon and Bubbles made again. Neon was wisps added up into a
  // picture that was faded and never wiped, in a light tint: it went white,
  // then grey, and the grey stayed. It is lines now, drawn afresh each frame
  // in the pure hue, and Bubbles swell with the beat.
  await step('Neon: smooth lines in pure colour, the canvas wiped every frame, nothing left when the music stops, fewer lines where frames are slow', async () => {
    const { Visualizer } = await import(pathToFileURL(path.join(ROOT, 'src/js/visualizer.js')).href);
    const { NEON } = await import(pathToFileURL(path.join(ROOT, 'src/js/viz-art.js')).href);
    const c = window.document.createElement('canvas'); window.document.body.appendChild(c);
    const v = new Visualizer(c); c.width = 1280; c.height = 720;
    const realNow = Object.getOwnPropertyDescriptor(performance, 'now'); let t = 0, loud = 1;
    Object.defineProperty(performance, 'now', { value: () => 30000 + t * 1000, configurable: true, writable: true });
    v.analyser = { fftSize: 1024, frequencyBinCount: 512, context: { sampleRate: 48000 },
      getFloatTimeDomainData(a) { for (let i = 0; i < a.length; i++) a[i] = loud * 0.5 * Math.sin(i * 0.3 + t * 40); },
      getByteTimeDomainData(a) { for (let i = 0; i < a.length; i++) a[i] = 128 + loud * 60 * Math.sin(i * 0.3 + t * 40); },
      getByteFrequencyData(a) { a.fill(loud ? 190 : 0); } };
    // what is drawn, noted on the way to the canvas
    const seen = { wipes: 0, fades: 0, curves: 0, strokes: [] }, real = v.ctx, set = {};   // the test canvas does not keep what is set on it
    v.ctx = new Proxy(real, {
      get(o, k) {
        if (k === 'clearRect') return (...a) => { seen.wipes++; return o.clearRect(...a); };
        if (k === 'fillRect') return (...a) => { if (set.globalCompositeOperation === 'destination-out') seen.fades++; return o.fillRect(...a); };
        if (k === 'quadraticCurveTo') return (...a) => { seen.curves++; return o.quadraticCurveTo(...a); };
        if (k === 'stroke') return (...a) => { seen.strokes.push(String(set.strokeStyle)); return o.stroke(...a); };
        if (k in set) return set[k];
        const x = o[k]; return typeof x === 'function' ? x.bind(o) : x;
      },
      set(o, k, x) { set[k] = x; o[k] = x; return true; },
    });
    try {
      v.mode = 'neon'; let frames = 0, most = 0;
      const run = to => { while (t < to) { t += 1 / 60; v._tick++; v._hear(30000 + t * 1000); v._draw(); frames++; most = Math.max(most, v._neon.lines.reduce((n, L) => n + L.pts.length, 0)); } };
      run(4);
      const st = v._neon;
      if (st.em.length !== 5 || st.lines.length !== 35) throw new Error(`${st.em.length} lanterns and ${st.lines.length} lines`);
      if (seen.wipes < frames) throw new Error(`the canvas was wiped ${seen.wipes} times in ${frames} frames: what is left over is what went grey`);
      if (seen.fades) throw new Error('the picture is faded and kept (' + seen.fades + ' times)');
      if (!(seen.curves > frames * 20)) throw new Error('no smooth lines: ' + seen.curves + ' curve pieces in ' + frames + ' frames');
      const glow = seen.strokes.filter(x => /^hsla\(\d+,100%,50%,/.test(x)).length;
      if (!(glow > frames)) throw new Error('the glow is not in the pure hue (100% saturation, 50% lightness), which is what cannot go white: ' + [...new Set(seen.strokes)].slice(0, 4).join(' '));
      if (!(most > 300) || most > 35 * (NEON.rate * NEON.life + 4)) throw new Error('points on the lines at most: ' + most);
      if (NEON.level !== 0) throw new Error('at sixty frames a second it let out fewer lines (level ' + NEON.level + ')');
      // every line runs from its lantern while it is being let out
      const made = st.made; loud = 0; run(4 + 4.5);
      if (st.made !== made) throw new Error((st.made - made) + ' points made in silence');
      const left = st.lines.reduce((n, L) => n + L.pts.length, 0);
      if (left) throw new Error(left + ' points still there four and a half seconds into silence');
      // Frames that stay slow: fewer lines a lantern, 7, then 5, then 3. A few slow ones change nothing.
      loud = 1;
      const slow = k => { for (let i = 0; i < k; i++) { t += 0.05; v._tick++; v._hear(30000 + t * 1000); v._draw(); } };
      const out = () => Math.max(...[0, 1, 2, 3, 4].map(i => st.lines.filter(L => L.e === i && L.go).length));
      slow(50); run(t + 1);
      if (NEON.level !== 0) throw new Error('fifty slow frames were enough to cut the lines down');
      slow(130); if (NEON.level !== 1) throw new Error('after 130 slow frames the level is ' + NEON.level + ', expected 1');
      slow(40); if (out() > 5) throw new Error(out() + ' lines from one lantern on the second level, at most 5 expected');
      slow(130); if (NEON.level !== 2) throw new Error('it did not go on to the third level');
      slow(40); if (out() > 3) throw new Error(out() + ' lines from one lantern on the third level, at most 3 expected');
      slow(200); if (NEON.level !== 2) throw new Error('it went below the last level');
    } finally { NEON.level = 0; v.ctx = real; if (realNow) Object.defineProperty(performance, 'now', realNow); else delete performance.now; v.analyser = null; c.remove(); }
  });

  await step('Bubbles swell as they appear and with the beat, the large ones most', async () => {
    const { Visualizer } = await import(pathToFileURL(path.join(ROOT, 'src/js/visualizer.js')).href);
    const c = window.document.createElement('canvas'); window.document.body.appendChild(c);
    const v = new Visualizer(c); c.width = 1280; c.height = 720;
    const realNow = Object.getOwnPropertyDescriptor(performance, 'now'); let t = 0;
    Object.defineProperty(performance, 'now', { value: () => 40000 + t * 1000, configurable: true, writable: true });
    v.analyser = { fftSize: 1024, frequencyBinCount: 512, context: { sampleRate: 48000 },
      getFloatTimeDomainData(a) { for (let i = 0; i < a.length; i++) a[i] = 0.5 * Math.sin(i * 0.3 + t * 40); },
      getByteTimeDomainData(a) { for (let i = 0; i < a.length; i++) a[i] = 128 + 60 * Math.sin(i * 0.3 + t * 40); },
      getByteFrequencyData(a) { a.fill(190); } };
    const drawn = [], real = v.ctx;
    v.ctx = new Proxy(real, {
      get(o, k) {
        if (k === 'drawImage') return (img, x, y, w, h) => { if (w !== undefined && img && img.width < 200) drawn.push(w / img.width); return o.drawImage(img, x, y, w, h); };
        const x = o[k]; return typeof x === 'function' ? x.bind(o) : x;
      },
      set(o, k, x) { o[k] = x; return true; },
    });
    try {
      v.mode = 'bubbles';
      const run = to => { while (t < to) { t += 1 / 60; v._tick++; v._draw(); } };
      v.beat.punch = 0; run(1.2);       // early on, while every column is still letting new ones go
      if (!(v._bub.b.length > 40)) throw new Error('only ' + v._bub.b.length + ' bubbles after a second of music');
      const sizes = () => { drawn.length = 0; v._draw(); return drawn.slice(); };
      const calm = sizes();
      if (!calm.length) throw new Error('no bubble was drawn at a size of its own');
      if (!(Math.min(...calm) < 0.9) || Math.max(...calm) > 1.001) throw new Error(`with no beat, bubbles are drawn at ${Math.min(...calm).toFixed(2)} to ${Math.max(...calm).toFixed(2)} of their size: the new ones should still be growing, none over full size`);
      v.beat.punch = 1; const hit = sizes(); v.beat.punch = 0;
      if (!(Math.max(...hit) > 1.12) || Math.max(...hit) > 1.2) throw new Error('on a hard beat the largest is drawn at ' + Math.max(...hit).toFixed(2) + ' of its size, expected about 1.16');
    } finally { v.ctx = real; if (realNow) Object.defineProperty(performance, 'now', realNow); else delete performance.now; v.analyser = null; c.remove(); }
  });

  /* ── v3.47.0: the scene kit (scenes/runner.js, kit.js) with a test scene ── */
  await step('the scene runner runs any scene the same way: frames, the frame gap, rest, pointer, beat, size, errors', async () => {
    const { SceneRunner } = await import(pathToFileURL(path.join(ROOT, 'src/js/scenes/runner.js')).href);
    // a clock turned by hand
    let clock = 1000, gap = 12, next = 1; const queue = new Map();
    const opts = { raf: f => { queue.set(next, f); return next++; }, caf: id => queue.delete(id), now: () => clock, gap: () => gap };
    const turn = ms => { clock += ms; const fs = [...queue.values()]; queue.clear(); fs.forEach(f => f()); };
    let rect = { left: 10, top: 20, width: 300, height: 200 };
    const cv = window.document.createElement('canvas'); cv.getBoundingClientRect = () => rect;
    const calls = [], of = k => calls.filter(c => c[0] === k);
    const scene = (id, extra = {}) => ({ id, start (host) {
      calls.push(['start', host.w, host.h, host.dpr, typeof host.kit?.fbm, host.ctx === cv.getContext('2d') || !!host.ctx]);
      return { frame: (dt, t) => { calls.push(['frame', dt, t]); extra.frame?.(); }, resize: (w, h, d) => calls.push(['resize', w, h, d]),
        pointer: (k, x, y) => calls.push(['pointer', k, x, y]), beat: l => calls.push(['beat', l]), rest: on => calls.push(['rest', on]), stop: () => calls.push(['stop', id]) };
    } });
    const r = new SceneRunner(cv, opts);
    if (!r.run(scene('one'))) throw new Error('the test scene did not start');
    const st = of('start')[0];
    if (st[1] !== 300 || st[2] !== 200 || st[3] !== 1 || st[4] !== 'function') throw new Error('start was given ' + JSON.stringify(st));
    if (cv.width !== 300 || cv.height !== 200) throw new Error(`the canvas is ${cv.width} x ${cv.height}`);
    turn(16); turn(16); turn(5); turn(10);
    const f = of('frame');
    if (f.length !== 3) throw new Error(`${f.length} frames where the gap allows 3: ` + JSON.stringify(f));
    if (Math.abs(f[0][1] - 1 / 60) > 1e-9 || Math.abs(f[1][1] - 0.016) > 1e-9 || Math.abs(f[2][1] - 0.015) > 1e-9) throw new Error('the steps are ' + f.map(x => x[1]));
    if (f[2][2] !== clock / 1000) throw new Error('the clock given is ' + f[2][2]);
    turn(500);
    if (of('frame').at(-1)[1] !== 0.05) throw new Error('a stall was not capped: ' + of('frame').at(-1)[1]);
    gap = 31; const n0 = of('frame').length; turn(20); turn(20);
    if (of('frame').length !== n0 + 1) throw new Error('with the battery saver the frames were not kept to one in 31 ms');
    gap = 12;
    r.rest(true); const n1 = of('frame').length; turn(100); turn(100);
    if (of('frame').length !== n1 || of('rest').at(-1)?.[1] !== true) throw new Error('resting, it went on drawing, or the scene was not told');
    r.rest(false); turn(16);
    if (of('rest').at(-1)?.[1] !== false || Math.abs(of('frame').at(-1)[1] - 1 / 60) > 1e-9) throw new Error('after a rest the first step was ' + of('frame').at(-1)[1]);
    r.pointer('down', 110, 70); r.beat(1.7); r.beat('x');
    if (JSON.stringify(of('pointer')[0]) !== '["pointer","down",100,50]') throw new Error('the pointer was given as ' + JSON.stringify(of('pointer')[0]));
    if (of('beat').map(b => b[1]).join() !== '1,0') throw new Error('the beat was given as ' + of('beat').map(b => b[1]));
    rect = { left: 10, top: 20, width: 400, height: 300 }; r.resize(); r.resize();
    if (of('resize').length !== 1 || JSON.stringify(of('resize')[0]) !== '["resize",400,300,1]' || cv.width !== 400) throw new Error('resize: ' + JSON.stringify(of('resize')));
    // its view hidden (v3.48.0): no size, so the scene keeps the one it had
    rect = { left: 0, top: 0, width: 0, height: 0 }; r.resize();
    if (of('resize').length !== 1 || cv.width !== 400) throw new Error('hidden, the scene was sized to nothing: ' + JSON.stringify(of('resize')));
    rect = { left: 10, top: 20, width: 400, height: 300 };
    const c1 = r.cost(); if (!(c1.frames >= 6) || c1.errors || !(c1.msPerFrame >= 0)) throw new Error('cost: ' + JSON.stringify(c1));
    // a second scene puts the first away
    let k = 0;
    r.run(scene('two', { frame: () => { if (++k === 3) throw new Error('the test scene breaks on purpose'); } }));
    if (!of('stop').some(s => s[1] === 'one')) throw new Error('the first scene was not put away');
    const warn = console.warn; console.warn = () => {};
    try { for (let i = 0; i < 6; i++) turn(16); } finally { console.warn = warn; }
    if (k !== 3 || !of('stop').some(s => s[1] === 'two') || r.cost().errors !== 1 || r.running) throw new Error(`a scene that throws was not stopped: ${k} frames, ${JSON.stringify(r.cost())}`);
    console.warn = () => {};
    try { if (r.run({ id: 'bad', start () { throw new Error('on purpose'); } }) !== false || r.running) throw new Error('a scene that fails to start was not refused'); } finally { console.warn = warn; }
    r.run(scene('three')); r.destroy(); turn(16); turn(16);
    if (!of('stop').some(s => s[1] === 'three') || queue.size) throw new Error('put away, the runner kept a frame waiting');
  });

  // v3.72.0: out of sight a while, a scene is put away and its canvas let go. Back on Home it starts afresh
  // with its options, and one resting on Home itself keeps its picture
  await step('a scene out of sight is put away after a while and started afresh on its return, with its options', async () => {
    const { SceneRunner } = await import(pathToFileURL(path.join(ROOT, 'src/js/scenes/runner.js')).href);
    let clock = 0, next = 1; const queue = new Map();
    const opts = { raf: f => { queue.set(next, f); return next++; }, caf: id => queue.delete(id), now: () => clock, gap: () => 12, freeAfter: 40 };
    const turn = ms => { clock += ms; const fs = [...queue.values()]; queue.clear(); fs.forEach(f => f()); };
    const cv = window.document.createElement('canvas'); cv.getBoundingClientRect = () => ({ left: 0, top: 0, width: 320, height: 200 });
    const log = [];
    const def = { id: 'kept', start (host) { log.push(['start', host.opts.colour]); return { frame: () => log.push(['frame']), set: (k, v) => log.push(['set', k, v]), stop: () => log.push(['stop']) }; } };
    const r = new SceneRunner(cv, opts), wait = ms => new Promise(z => setTimeout(z, ms));
    r.run(def, { colour: 'teal' }); turn(16); r.set('colour', 'gold');
    r.rest(true, false); await wait(80);
    if (r.freed || cv.width !== 320) throw new Error('resting on Home itself, the scene was put away');
    r.rest(true, true); await wait(80);
    if (!r.freed || cv.width !== 1 || !log.some(x => x[0] === 'stop')) throw new Error('out of sight, the scene was not put away: ' + JSON.stringify({ freed: r.freed, w: cv.width }));
    r.resize();
    if (cv.width !== 1) throw new Error('a resize made its canvas big again while it was away');
    const n = log.length; r.rest(false); turn(16);
    const again = log.slice(n);
    if (JSON.stringify(again.slice(0, 2)) !== '[["start","teal"],["set","colour","gold"]]' || !again.some(x => x[0] === 'frame') || r.freed || cv.width !== 320) throw new Error('back on Home: ' + JSON.stringify(again));
    r.rest(true, true); r.rest(false); await wait(80);
    if (r.freed) throw new Error('back before its time, it was still put away');
    r.destroy();
  });

  await step('every theme background runs under the scene runner, through its adapter', async () => {
    const { SceneRunner } = await import(pathToFileURL(path.join(ROOT, 'src/js/scenes/runner.js')).href);
    const { themeScene, SCENE_THEMES } = await import(pathToFileURL(path.join(ROOT, 'src/js/theme-scenes.js')).href);
    if (themeScene('dark') !== null) throw new Error('a theme without a scene got one');
    let clock = 0; const queue = []; const opts = { raf: f => queue.push(f), caf: () => {}, now: () => clock, gap: () => 12 };
    const cv = window.document.createElement('canvas'); cv.getBoundingClientRect = () => ({ left: 0, top: 0, width: 640, height: 360 });
    for (const name of SCENE_THEMES) {
      const def = themeScene(name); if (!def || def.maxDpr !== 1) throw new Error(name + ': no adapter, or not at one pixel to a CSS pixel');
      const r = new SceneRunner(cv, opts);
      if (!r.run(def)) throw new Error(name + ' did not start');
      for (let i = 0; i < 20; i++) { clock += 16; queue.splice(0).forEach(f => f()); }
      const c = r.cost(); r.destroy();
      if (c.errors || c.frames < 19) throw new Error(`${name}: ${JSON.stringify(c)}`);
    }
  });

  /* ── v3.48.0: the runner's still (Lite), its beat feed and options ── */
  await step('a still scene draws once and moves only when touched; the beat is fed each frame; options reach the scene', async () => {
    const { SceneRunner } = await import(pathToFileURL(path.join(ROOT, 'src/js/scenes/runner.js')).href);
    let clock = 1000, next = 1; const queue = new Map();
    const opts = { raf: f => { queue.set(next, f); return next++; }, caf: id => queue.delete(id), now: () => clock, gap: () => 12 };
    const turn = ms => { clock += ms; const fs = [...queue.values()]; queue.clear(); fs.forEach(f => f()); };
    const cv = window.document.createElement('canvas'); cv.getBoundingClientRect = () => ({ left: 0, top: 0, width: 320, height: 200 });
    const calls = [], of = k => calls.filter(c => c[0] === k);
    const def = { id: 'still', start (host) { calls.push(['start', host.opts]); return { frame: () => calls.push(['frame']), beat: l => calls.push(['beat', l]), set: (k, v) => calls.push(['set', k, v]), pointer: k => calls.push(['pointer', k]) }; } };
    let level = 0.4;
    const r = new SceneRunner(cv, { ...opts, still: true, level: () => level });
    r.run(def, { colour: 'violet' });
    if (of('start')[0][1]?.colour !== 'violet') throw new Error('the options did not reach the scene: ' + JSON.stringify(of('start')[0]));
    for (let i = 0; i < 6; i++) turn(16);
    if (of('frame').length !== 1 || r.running) throw new Error(`a still drew ${of('frame').length} frames`);
    if (of('beat')[0]?.[1] !== 0.4) throw new Error('the beat was not fed before the frame: ' + JSON.stringify(of('beat')));
    r.pointer('down', 50, 50);
    for (let i = 0; i < 10; i++) turn(16);
    const moving = of('frame').length;
    if (moving < 8 || !of('pointer').length) throw new Error(`touched, it drew ${moving - 1} more frames`);
    for (let i = 0; i < 400; i++) turn(16);
    const after = of('frame').length; turn(16); turn(16);
    if (r.running || of('frame').length !== after) throw new Error('after its while it did not stand still again');
    r.set('colour', 'both'); turn(16);
    if (JSON.stringify(of('set')[0]) !== '["set","colour","both"]' || of('frame').length !== after + 1) throw new Error('an option change was not passed on and drawn: ' + JSON.stringify(of('set')));
    r.rest(true); r.pointer('down', 5, 5); turn(16); turn(16);
    if (of('frame').length !== after + 1) throw new Error('resting, a touch made it move');
    level = 3; r.rest(false); turn(16);
    if (of('beat').at(-1)[1] !== 1) throw new Error('the beat was not kept to 0..1: ' + of('beat').at(-1)[1]);
    r.destroy();
  });

  // v3.65.0: balance for a weaker graphics card. A 3D scene whose frames keep coming late is drawn
  // at 0.8 of its pixel ratio, then lower, and steps back up after 12 s on time. A hand-drawn scene,
  // and frames asked to be few (the battery saver), are left alone.
  await step('the scene runner draws a 3D scene smaller when its frames keep coming late, and larger again', async () => {
    const { SceneRunner } = await import(pathToFileURL(path.join(ROOT, 'src/js/scenes/runner.js')).href);
    let clock = 0, gap = 12; const queue = []; const opts = { raf: f => queue.push(f), caf: () => {}, now: () => clock, gap: () => gap };
    const cv = window.document.createElement('canvas'); cv.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 250 });
    const sizes = [];
    const scene = (in3D) => ({ id: 'g', name: 'g', fps: 40, maxDpr: 2, start (host) { sizes.push(host.dpr); return { drawnIn3D: in3D, frame () {}, resize: (w, h, d) => sizes.push(d) }; } });
    const turn = (ms, n) => { for (let i = 0; i < n; i++) { clock += ms; queue.splice(0).forEach(f => f()); } };
    const r = new SceneRunner(cv, opts);
    try {
      r.run(scene(true));
      turn(80, 60 + 46);   // 80 ms a frame where it asks for 25: late
      if (r.scale() !== 0.8 || sizes.at(-1) !== sizes[0] * 0.8) throw new Error(`after late frames the scale is ${r.scale()}, sizes ${sizes}`);
      turn(80, 60 + 46);
      if (r.scale() !== 0.64) throw new Error('a second step down did not come: ' + r.scale());
      turn(26, 60 + 45 * 12);   // on time, for over 12 s
      if (!(r.scale() > 0.64)) throw new Error('on time it did not step back up: ' + r.scale());
      r.run(scene(false)); turn(80, 200);
      if (r.scale() !== 1) throw new Error('a hand-drawn scene was made smaller: ' + r.scale());
      r.run(scene(true)); gap = 31; turn(80, 200);
      if (r.scale() !== 1) throw new Error('with the battery saver asking for few frames it was made smaller: ' + r.scale());
    } finally { r.destroy(); }
  });

  await step('Aurora Lake (hand-drawn, without WebGL2) runs on the runner: its layers, a tap on the sky and the lake, colours and the beat', async () => {
    const { SceneRunner } = await import(pathToFileURL(path.join(ROOT, 'src/js/scenes/runner.js')).href);
    const aurora = (await import(pathToFileURL(path.join(ROOT, 'src/js/scenes/aurora.js')).href)).default;
    let clock = 0; const queue = []; const opts = { raf: f => queue.push(f), caf: () => {}, now: () => clock, gap: () => 12 };
    const cv = window.document.createElement('canvas'); cv.getBoundingClientRect = () => ({ left: 0, top: 0, width: 160, height: 100 });
    const r = new SceneRunner(cv, { ...opts, level: () => 0.8 });
    const warn = console.warn; let said = ''; console.warn = (...a) => { said += a.join(' '); };
    try {
      if (!r.run(aurora, { colour: 'violet', shoot: true }) || aurora.id !== 'aurora' || aurora.name !== 'Aurora Lake') throw new Error('it did not start');
      for (let i = 0; i < 12; i++) { clock += 16; queue.splice(0).forEach(f => f()); }
      r.pointer('down', 80, 20); r.pointer('down', 80, 90); r.pointer('move', 40, 30); r.set('colour', 'both'); r.set('shoot', false);
      for (let i = 0; i < 12; i++) { clock += 16; queue.splice(0).forEach(f => f()); }
      // 24 steps of 16 ms, at its own 40 frames a second: one in two
      const c = r.cost();
      if (c.errors || c.frames < 11 || c.frames > 13) throw new Error(`${JSON.stringify(c)} ${said}`);
    } finally { console.warn = warn; r.destroy(); }
  });

  // v3.49.0: Jellyfish Drift, on the same runner: it starts, draws, takes a
  // tap (a current), the pointer's light, a change of look and of size, and
  // the music's beat, with nothing thrown. Low quality has fewer jellies.
  await step('Jellyfish Drift (hand-drawn, without WebGL2) runs on the scene runner: taps, its looks, a new size and the beat', async () => {
    const { SceneRunner } = await import(pathToFileURL(path.join(ROOT, 'src/js/scenes/runner.js')).href);
    const jelly = (await import(pathToFileURL(path.join(ROOT, 'src/js/scenes/jellyfish.js')).href)).default;
    const { perf } = await import(pathToFileURL(path.join(ROOT, 'src/js/perf.js')).href);
    let clock = 0, beat = 0; const queue = []; const opts = { raf: f => queue.push(f), caf: () => {}, now: () => clock, gap: () => 12 };
    let box = { left: 0, top: 0, width: 160, height: 100 };
    const cv = window.document.createElement('canvas'); cv.getBoundingClientRect = () => box;
    const r = new SceneRunner(cv, { ...opts, level: () => beat });
    const warn = console.warn; let said = ''; console.warn = (...a) => { said += a.join(' '); };
    const tick = n => { for (let i = 0; i < n; i++) { clock += 16; queue.splice(0).forEach(f => f()); } };
    const keepSession = perf._session;
    try {
      if (!r.run(jelly, { look: 'glow' }) || jelly.id !== 'jellyfish' || jelly.name !== 'Jellyfish Drift') throw new Error('it did not start');
      tick(12);
      r.pointer('down', 80, 50); r.pointer('move', 40, 30); r.pointer('up', 40, 30); r.set('look', 'natural'); r.set('look', 'nonsense');
      beat = 0.9; tick(4); beat = 0.1; tick(4); beat = 0.95; tick(4);
      box = { left: 0, top: 0, width: 320, height: 180 }; r.resize(); tick(8);
      r.pointer('leave', 0, 0);
      const c = r.cost();
      if (c.errors || c.frames < 16) throw new Error(`${JSON.stringify(c)} ${said}`);
      if (cv.width !== Math.round(320 * r.dpr)) throw new Error('the canvas did not take the new size: ' + cv.width);
      r.stop();
      perf.setSessionTier('low');
      if (!r.run(jelly, {})) throw new Error('it did not start at low quality');
      tick(6);
      if (r.cost().errors) throw new Error('at low quality: ' + said);
    } finally { perf.setSessionTier(keepSession || null); console.warn = warn; r.destroy(); }
  });

  // v3.62.0: Aurora Lake, Jellyfish Drift and the Koi Pond are drawn in 3D
  // (scenes/gl-scene.js), each with its hand-drawn scene as the stand-in.
  // jsdom has no WebGL2, so the checks above ran the stand-ins. Here a pretend
  // engine stands in for the graphics card: the scene draws its pictures, the
  // pointer and the options reach it (only values it knows), a new size makes
  // it again a moment later, and without an engine the hand-drawn scene runs.
  await step('a 3D scene: its engine draws, takes the pointer and its options, is made again for a new size, a still waits for its picture, and without WebGL2 or with an engine that fails the hand-drawn one runs', async () => {
    const { SceneRunner } = await import(pathToFileURL(path.join(ROOT, 'src/js/scenes/runner.js')).href);
    const { glScene } = await import(pathToFileURL(path.join(ROOT, 'src/js/scenes/gl-scene.js')).href);
    let clock = 0; const queue = []; const opts = { raf: f => queue.push(f), caf: () => {}, now: () => clock, gap: () => 12 };
    let box = { left: 0, top: 0, width: 200, height: 120 };
    const cv = window.document.createElement('canvas'); cv.getBoundingClientRect = () => box;
    const r = new SceneRunner(cv, { ...opts, level: () => 0.6 });
    const tick = n => { for (let i = 0; i < n; i++) { clock += 16; queue.splice(0).forEach(f => f()); } };
    const made = [], said = [];
    let handRan = 0;
    const hand = { id: 'test', name: 'Test Scene', start: () => { handRan++; return { frame () {} }; } };
    const make = (canvas, o) => {
      const e = { o, frames: 0, taps: [], sets: [], stopped: false, levels: [],
        render (t) { this.frames++; this.levels.push(o.level()); return this.frames > 2; },   // ready from the third frame
        tap (x, y, t) { this.taps.push([x, y, t]); }, set (v) { this.sets.push(v); }, stop () { this.stopped = true; } };
      made.push(e); return e;
    };
    const def = glScene(hand, make, { keys: { colour: 'green', shoot: true }, choices: { colour: ['green', 'violet'] }, plain: ['#000', '#111', '#222'],
      pointer (eng, kind, x, y, t) { if (kind === 'down') eng.tap(x, y, t); } });
    const warn = console.warn; console.warn = (...a) => { said.push(a.join(' ')); };
    try {
      if (!r.run(def, { colour: 'violet', shoot: false }) || def.id !== 'test' || !r.scene.drawnIn3D) throw new Error('it did not start in 3D');
      if (handRan || made.length !== 1 || made[0].o.colour !== 'violet' || made[0].o.shoot !== false || made[0].o.width !== 200) throw new Error('the engine was not made as asked: ' + JSON.stringify(made[0]?.o));
      tick(8);
      const e = made[0];
      if (e.frames < 3 || !e.levels.includes(0.6)) throw new Error('the engine did not draw, or did not hear the music: ' + e.frames + ' ' + e.levels);
      r.pointer('down', 50, 40);
      if (e.taps.length !== 1 || e.taps[0][0] !== 50) throw new Error('the tap did not reach it');
      r.set('colour', 'nonsense'); r.set('colour', 'green'); r.set('other', 1);
      if (JSON.stringify(e.sets) !== '[{"colour":"green"}]') throw new Error('options passed on: ' + JSON.stringify(e.sets));
      box = { left: 0, top: 0, width: 320, height: 180 }; r.resize(); tick(2);
      await new Promise(z => setTimeout(z, 420)); tick(4);
      if (made.length !== 2 || !e.stopped || made[1].o.width !== 320 || made[1].o.colour !== 'green') throw new Error('not made again for the new size: ' + made.length);
      r.stop();
      if (!made[1].stopped) throw new Error('stopping the scene did not stop its engine');
      // without WebGL2: the engine factory gives nothing, and the hand-drawn scene runs instead
      const none = glScene(hand, () => null, { keys: {}, plain: ['#000', '#000', '#000'] });
      if (!r.run(none, {}) || handRan !== 1 || r.scene.drawnIn3D) throw new Error('the hand-drawn scene did not take over');
      // v3.62.1: an engine whose program would not build throws when it draws: put away, and drawn by hand from then on
      let failedStopped = false;
      const failing = glScene(hand, () => ({ render () { throw new Error('a shader did not build: test'); }, stop () { failedStopped = true; }, set () {}, tap () {} }), { keys: {}, plain: ['#000', '#000', '#000'] });
      if (!r.run(failing, {}) || !r.scene.drawnIn3D) throw new Error('the failing engine did not start');
      tick(3);
      if (handRan !== 2 || !failedStopped || r.scene.drawnIn3D || !r.scene.ready()) throw new Error('the hand-drawn scene did not take over from an engine that failed to draw');
      if (r.cost().errors) throw new Error('errors: ' + said.join(' | '));
      r.stop();
      // v3.62.1: a still (Lite) whose engine is not ready in its frame is drawn again until it is, then stands
      const cv2 = window.document.createElement('canvas'); cv2.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 120 });
      const r2 = new SceneRunner(cv2, { ...opts, still: true });
      made.length = 0;
      if (!r2.run(def, { still: true })) throw new Error('the still did not start');
      for (let i = 0; i < 4; i++) { tick(2); await new Promise(z => setTimeout(z, 200)); }
      tick(2);
      const f = made[0].frames;
      if (f !== 3 || !r2.scene.ready()) throw new Error(`a still was drawn ${f} times (3 wanted: two not ready, then the picture), ready ${r2.scene.ready()}`);
      await new Promise(z => setTimeout(z, 300)); tick(2);
      if (made[0].frames !== 3) throw new Error('once ready, the still went on drawing');
      r2.destroy();
    } finally { console.warn = warn; r.destroy(); }
  });

  // v3.59.0: the Koi Pond, on the same runner: a ripple, food, the petals
  // off, a still pointer, the music's beat, a new size, nothing thrown.
  await step('the Koi Pond (hand-drawn, without WebGL2) runs on the scene runner: a ripple, food, the petals and the dance, a new size and the beat', async () => {
    const { SceneRunner } = await import(pathToFileURL(path.join(ROOT, 'src/js/scenes/runner.js')).href);
    const koi = (await import(pathToFileURL(path.join(ROOT, 'src/js/scenes/koi.js')).href)).default;
    const { perf } = await import(pathToFileURL(path.join(ROOT, 'src/js/perf.js')).href);
    let clock = 0, beat = 0; const queue = []; const opts = { raf: f => queue.push(f), caf: () => {}, now: () => clock, gap: () => 12 };
    let box = { left: 0, top: 0, width: 200, height: 120 };
    const cv = window.document.createElement('canvas'); cv.getBoundingClientRect = () => box;
    const r = new SceneRunner(cv, { ...opts, level: () => beat });
    const warn = console.warn; let said = ''; console.warn = (...a) => { said += a.join(' '); };
    const tick = n => { for (let i = 0; i < n; i++) { clock += 16; queue.splice(0).forEach(f => f()); } };
    const keepSession = perf._session;
    try {
      if (!r.run(koi, { tap: 'touch', petals: true, dance: true }) || koi.id !== 'koi' || koi.name !== 'Koi Pond') throw new Error('it did not start');
      tick(10);
      r.pointer('down', 100, 60); tick(6);
      r.set('tap', 'feed'); r.set('tap', 'nonsense'); r.pointer('down', 60, 40); tick(6);
      r.set('petals', false); r.set('dance', false); tick(4); r.set('dance', true);
      r.pointer('move', 90, 50); tick(20);
      beat = 0.9; tick(4); beat = 0.1; tick(4); beat = 0.95; tick(4);
      box = { left: 0, top: 0, width: 320, height: 180 }; r.resize(); tick(8);
      r.pointer('leave', 0, 0);
      const c = r.cost();
      if (c.errors || c.frames < 20) throw new Error(`${JSON.stringify(c)} ${said}`);
      r.stop();
      perf.setSessionTier('low');
      if (!r.run(koi, {})) throw new Error('it did not start at low quality');
      tick(6);
      if (r.cost().errors) throw new Error('at low quality: ' + said);
    } finally { perf.setSessionTier(keepSession || null); console.warn = warn; r.destroy(); }
  });

  // v3.71.0: the Crow Field, Harvest's own scene
  await step('the Crow Field runs on the scene runner: a tap, a shake of the scarecrow, grain from a still hand, morning, no wind, the beat, a new size', async () => {
    const { SceneRunner } = await import(pathToFileURL(path.join(ROOT, 'src/js/scenes/runner.js')).href);
    const crows = (await import(pathToFileURL(path.join(ROOT, 'src/js/scenes/crows.js')).href)).default;
    const { perf } = await import(pathToFileURL(path.join(ROOT, 'src/js/perf.js')).href);
    let clock = 0, beat = 0; const queue = []; const opts = { raf: f => queue.push(f), caf: () => {}, now: () => clock, gap: () => 12 };
    let box = { left: 0, top: 0, width: 240, height: 150 };
    const cv = window.document.createElement('canvas'); cv.getBoundingClientRect = () => box;
    const r = new SceneRunner(cv, { ...opts, level: () => beat });
    const warn = console.warn; let said = ''; console.warn = (...a) => { said += a.join(' '); };
    const tick = n => { for (let i = 0; i < n; i++) { clock += 16; queue.splice(0).forEach(f => f()); } };
    const keepSession = perf._session;
    try {
      if (!r.run(crows, { look: 'evening', wind: true }) || crows.id !== 'crows' || crows.name !== 'Crow Field') throw new Error('it did not start: ' + said);
      tick(10);
      r.pointer('down', 120, 120); tick(6);              // in the stubble: the crows go up
      r.pointer('down', 60, 75); tick(6);                // near where the scarecrow stands
      r.pointer('move', 100, 130); tick(100);            // held still: grain falls
      r.pointer('move', 10, 130); r.pointer('move', 230, 130); tick(4);   // a quick sweep
      r.set('look', 'morning'); r.set('look', 'nonsense'); r.set('wind', false); tick(6);
      beat = 0.9; tick(4); beat = 0.1; tick(4); beat = 0.95; tick(4);
      box = { left: 0, top: 0, width: 320, height: 200 }; r.resize(); tick(8);
      r.pointer('leave', 0, 0);
      const c = r.cost();
      if (c.errors || c.frames < 60) throw new Error(`${JSON.stringify(c)} ${said}`);   // at most 45 a second, so about half the ticks
      r.stop();
      perf.setSessionTier('low');
      if (!r.run(crows, {})) throw new Error('it did not start at low quality');
      tick(6);
      if (r.cost().errors) throw new Error('at low quality: ' + said);
    } finally { perf.setSessionTier(keepSession || null); console.warn = warn; r.destroy(); }
  });

  /* ── v3.47.0: what a feature adds from its own file (app/registry.js) ── */
  await step('a feature adds a menu action, a key and a setting from its own file', async () => {
    const R = await import(pathToFileURL(path.join(ROOT, 'src/js/app/registry.js')).href);
    const doc = window.document, ran = [];
    // a menu action, put in the Tools menu before Preferences, run by a click and by handleAction
    R.defineAction('smoke-feature', a => ran.push(['action', a === app]), { menu: 'Tools', label: 'Smoke feature…', before: 'preferences' });
    R.placeActions(doc);
    const row = doc.querySelector('.mr[data-a="smoke-feature"]');
    if (!row) throw new Error('the menu row was not added');
    if (row.nextElementSibling?.dataset?.a !== 'preferences') throw new Error('the menu row is not before Preferences');
    row.addEventListener('click', () => app.handleAction(row.dataset.a));
    row.click(); app.handleAction('smoke-feature');
    if (ran.filter(r => r[0] === 'action' && r[1]).length !== 2) throw new Error('the action did not run for the click and handleAction: ' + JSON.stringify(ran));
    let twice = false; try { R.defineAction('smoke-feature', () => {}); } catch (_) { twice = true; }
    if (!twice) throw new Error('an action defined twice was not refused');
    // a key the player has no use for runs it; a key the player uses stays the player's
    R.defineShortcut({ code: 'F9', ctrl: true, label: 'Smoke feature', group: 'Smoke', run: () => ran.push(['key']) });
    let k = new window.KeyboardEvent('keydown', { code: 'F9', key: 'F9', ctrlKey: true, bubbles: true, cancelable: true });
    doc.body.dispatchEvent(k);
    if (!ran.some(r => r[0] === 'key')) throw new Error('the feature\'s key did not run');
    if (!k.defaultPrevented) throw new Error('the feature\'s key was not marked as handled');
    R.defineShortcut({ code: 'KeyS', label: 'Never', run: () => ran.push(['stolen']) });
    doc.body.dispatchEvent(new window.KeyboardEvent('keydown', { code: 'KeyS', key: 's', bubbles: true, cancelable: true }));
    if (ran.some(r => r[0] === 'stolen')) throw new Error('a feature took S, a key the player uses (stop)');
    app.toggleShortcuts(true);
    const sec = [...doc.querySelectorAll('#kb-overlay .kb-group[data-features]')].find(g => g.querySelector('h3')?.textContent === 'Smoke');
    if (!sec || !/Ctrl/.test(sec.textContent) || !/F9/.test(sec.textContent) || !/Smoke feature/.test(sec.textContent)) throw new Error('the shortcuts list does not show the feature\'s key');
    app.toggleShortcuts(true);
    const smokeGroups = [...doc.querySelectorAll('#kb-overlay .kb-group[data-features]')].filter(g => g.querySelector('h3')?.textContent === 'Smoke');
    if (smokeGroups.length !== 1) throw new Error('opening the list again drew the feature\'s group ' + smokeGroups.length + ' times');
    app.toggleShortcuts(false);
    // a setting: hidden until there is one, then drawn in Preferences, kept, and applied
    const box = doc.getElementById('set-features');
    if (!box) throw new Error('#set-features is missing from Preferences');
    let applied = null;
    R.defineSetting({ id: 'smoke.calm', label: 'Calm smoke', type: 'toggle', default: false, onChange: v => { applied = v; } });
    R.defineSetting({ id: 'smoke.level', label: 'Smoke level', type: 'range', default: 3, min: 1, max: 9, unit: ' x' });
    app._syncSettingsPanel();
    if (box.hidden) throw new Error('the Features section stayed hidden with settings in it');
    const cb = doc.getElementById('set-f-smoke-calm'), rg = doc.getElementById('set-f-smoke-level');
    if (!cb || !rg) throw new Error('the settings were not drawn');
    if (cb.checked || rg.value !== '3') throw new Error('the settings do not start at their defaults');
    cb.checked = true; cb.dispatchEvent(new window.Event('change'));
    if (applied !== true || R.settingValue('smoke.calm') !== true) throw new Error('the toggle was not kept and applied');
    const saved = JSON.parse(window.localStorage.getItem('bm_settings_v1') || '{}');
    if (saved?.features?.smoke?.calm !== true) throw new Error('the setting was not saved with the others');
  });

  await step('no test navigated to a destination that does not exist', () => {
    const bad = (globalThis.__bmWarnings || []).filter(w => /unknown destination/.test(w));
    if (bad.length) throw new Error(bad.length + ' call(s): ' + bad.slice(0, 3).join(' | '));
  });

  if (errs.length) {
    console.log('\n  \x1b[33mruntime errors captured during boot:\x1b[0m');
    errs.slice(0, 6).forEach(e => console.log('      ' + String(e && e.stack || e).split('\n')[0]));
  }
  report();
}

function report() {
  const bad = results.filter(r => !r.ok).length;
  console.log(`\n${results.length - bad}/${results.length} checks passed.\n`);
  process.exit(bad ? 1 : 0);
}

main().catch(e => { console.error(e); process.exit(1); });
