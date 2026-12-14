#!/usr/bin/env node
'use strict';
/**
 * BM Player — main-process smoke test
 *
 * main.js has never been executed outside Electron. It owns window creation,
 * every IPC handler, the mpv socket and the plugin scanner — and a throw
 * anywhere in `registerIpc()` silently unregisters every handler declared
 * after it, which is exactly the failure mode that made "Open Folder does
 * nothing" so hard to pin down.
 *
 * This loads main.js against a stubbed `electron` module, drives the
 * whenReady path, and then calls the real IPC handlers against real
 * temporary files.
 *
 * Run with: npm run test:main
 */

const Module = require('module');
const path   = require('path');
const fs     = require('fs');
const os     = require('os');

const ROOT = path.join(__dirname, '..');
const results = [];
const pass = n => { results.push(true);  console.log('  \x1b[32m✓\x1b[0m ' + n); };
const fail = (n, e) => {
  results.push(false);
  console.log('  \x1b[31m✗\x1b[0m ' + n);
  if (e) console.log('      ' + String(e.stack || e.message || e).split('\n').slice(0, 3).join('\n      '));
};
const step = async (n, fn) => { try { await fn(); pass(n); } catch (e) { fail(n, e); } };

/* ── recording electron stub ─────────────────────────────────────── */
const rec = {
  handlers: new Map(),      // ipcMain.handle
  dialogs: [],              // arguments of every showOpenDialog/showSaveDialog
  topAtDialog: [],          // how many windows were always-on-top as each dialog opened
  external: [],             // addresses handed to shell.openExternal
  boxes: [], boxAnswer: 0,  // message boxes shown, and which button the fake user presses
  listeners: new Map(),     // ipcMain.on
  switches: [],
  whenReady: null,
  windows: [],
  sent: [],
  schemes: null,
  spawned: [],
  protocols: new Map(),
};

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'bmplayer-smoke-'));
const PRIMARY = { id: 1, workArea: { x: 0, y: 0, width: 1920, height: 1040 }, workAreaSize: { width: 1920, height: 1040 }, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1, displayFrequency: 143.98 };
const SECOND  = { id: 2, workArea: { x: 1920, y: 0, width: 2560, height: 1400 }, workAreaSize: { width: 2560, height: 1400 }, bounds: { x: 1920, y: 0, width: 2560, height: 1440 }, scaleFactor: 1 };
let DISPLAYS = [PRIMARY, SECOND];

class FakeWebContents {
  constructor() { this.session = { webRequest: { onHeadersReceived: () => {} } }; }
  send(ch, data) { rec.sent.push([ch, data]); }
  on() {} once() {} setWindowOpenHandler() {} openDevTools() {} closeDevTools() {}
  isDevToolsOpened() { return false; }
}
class FakeBrowserWindow {
  constructor(opts = {}) {
    this.opts = opts;
    // Electron clamps setBounds to the minimum size. Not modelling that let
    // a 900x560 minimum silently defeat PiP in the real app while this
    // stub reported success.
    this.minSize = [opts.minWidth || 0, opts.minHeight || 0];
    this.webContents = new FakeWebContents();
    this._events = new Map();
    rec.windows.push(this);
  }
  // Every listener, as in Electron (v3.37.0). It kept only the last one for an
  // event, so a second listener silently replaced the first in these tests.
  on(e, cb) { if (!this._events.has(e)) this._events.set(e, []); this._events.get(e).push(cb); return this; }
  once(e, cb) { return this.on(e, cb); }
  emit(e, ...a) { for (const cb of [...(this._events.get(e) || [])]) cb(...a); }
  loadFile(f, opts) { this.loaded = { file: f, opts: opts || {} }; return Promise.resolve(); }
  loadURL() { return Promise.resolve(); }
  show() { this.visible = true; } hide() { this.visible = false; }
  focus() {} blur() {} minimize() {} maximize() {} unmaximize() {} restore() {} close() {} destroy() {}
  isMinimized() { return false; } isMaximized() { return !!this._max; }
  isDestroyed() { return false; } isVisible() { return !!this.visible; }
  isFullScreen() { return !!this._fs; } setFullScreen(v) { this._fs = !!v; }
  // Distinct per window, so a test can tell which one mpv was handed.
  getNativeWindowHandle() { const b = Buffer.alloc(8); b.writeInt32LE(1000 + rec.windows.indexOf(this), 0); return b; }
  setMaximizable(v) { this.maximizable = !!v; }
  maximize() { this._max = true; } unmaximize() { this._max = false; }
  setBounds(b) {
    const cur = this._bounds || { x: 0, y: 0, width: 1280, height: 780 };
    const n = { ...cur, ...b };
    n.width = Math.max(n.width, this.minSize[0]); n.height = Math.max(n.height, this.minSize[1]);
    this._bounds = n;
  } getBounds() { return this._bounds || { x: 0, y: 0, width: 1280, height: 780 }; }
  // Frameless windows: the content is the whole window. main.js aligns the
  // picture window by content bounds (v3.26.1).
  getContentBounds() { return { ...this.getBounds() }; }
  setContentBounds(b) { this.setBounds(b); }
  setMinimumSize(w, h) { this.minSize = [w, h]; } setAspectRatio(r) { this.aspect = r; }
  setResizable() {} setSkipTaskbar(v) { this.skipTaskbar = !!v; }
  setAlwaysOnTop(v) { this.onTop = !!v; } isAlwaysOnTop() { return !!this.onTop; } setIgnoreMouseEvents() {} setMenuBarVisibility() {}
  moveTop() {}
  setOpacity() {} setBackgroundColor() {} setTitle() {} setParentWindow() {}
  static getAllWindows() { return rec.windows; }
  static fromWebContents() { return rec.windows[0]; }
}

const electronStub = {
  app: {
    commandLine: { appendSwitch: (...a) => rec.switches.push(a) },
    whenReady: () => ({ then: cb => { rec.whenReady = cb; return { catch: () => {} }; } }),
    on: () => {}, once: () => {}, quit: () => {}, exit: () => {},
    getPath: name => { const d = path.join(TMP, name); fs.mkdirSync(d, { recursive: true }); return d; },
    getVersion: () => '2.8.0',
    getName: () => 'BM Player',
    getAppPath: () => ROOT,
    setAsDefaultProtocolClient: () => true,
    isDefaultProtocolClient: () => false,
    setUserTasks: () => {}, addRecentDocument: () => {},
    requestSingleInstanceLock: () => true,
    isPackaged: false,
    setLoginItemSettings: () => {},
  },
  BrowserWindow: FakeBrowserWindow,
  // A native window with no web page: what the picture window now is.
  BaseWindow: class FakeBaseWindow extends FakeBrowserWindow {
    constructor(opts) { super(opts); delete this.webContents; this.loadFile = this.loadURL = undefined; }
  },
  ipcMain: {
    handle: (ch, fn) => {
      if (rec.handlers.has(ch)) throw new Error(`duplicate ipcMain.handle('${ch}')`);
      rec.handlers.set(ch, fn);
    },
    handleOnce: (ch, fn) => rec.handlers.set(ch, fn),
    on: (ch, fn) => rec.listeners.set(ch, fn),
    removeHandler: ch => rec.handlers.delete(ch),
  },
  dialog: {
    // Recorded, so a test can see which window each dialog belongs to.
    showOpenDialog:  async (...a) => { rec.dialogs.push(a); rec.topAtDialog.push(rec.windows.filter(w => w.onTop).length); return { canceled: true, filePaths: [] }; },
    showSaveDialog:  async (...a) => { rec.dialogs.push(a); return { canceled: true, filePath: undefined }; },
    showMessageBox:  async (...a) => { rec.boxes.push(a); return { response: rec.boxAnswer }; },
    showErrorBox: () => {},
  },
  Menu: { buildFromTemplate: () => ({ popup: () => {}, closePopup: () => {} }), setApplicationMenu: m => { rec.appMenu = m; } },
  shell: { openExternal: async u => { rec.external.push(u); }, openPath: async () => '', showItemInFolder: () => {}, beep: () => {} },
  screen: {
    // Two monitors side by side. PiP used to always go to the primary one.
    getDisplayMatching: b => (b && b.x >= 1920 ? SECOND : PRIMARY),
    getPrimaryDisplay: () => PRIMARY,
    getAllDisplays: () => DISPLAYS,
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
    getDisplayNearestPoint: () => ({ workAreaSize: { width: 1920, height: 1080 }, bounds: { x: 0, y: 0, width: 1920, height: 1080 } }),
  },
  nativeImage: {
    // Mirrors Linux behaviour: no OS thumbnailer, so the handler must cope.
    createThumbnailFromPath: async () => { throw new Error('not supported on this platform'); },
    createFromPath: () => ({ isEmpty: () => true, toPNG: () => Buffer.alloc(0) }),
  },
  nativeTheme: { shouldUseDarkColors: true, on: () => {} },
  globalShortcut: { register: () => true, unregisterAll: () => {} },
  powerSaveBlocker: { start: () => 1, stop: () => {}, isStarted: () => false },
  protocol: {
    registerFileProtocol: () => true,
    registerSchemesAsPrivileged: schemes => { rec.schemes = schemes; },
    handle: (scheme, fn) => { rec.protocols.set(scheme, fn); },
  },
  net: { fetch: async url => ({ ok: true, status: 200, url, __servedFrom: url }) },
};

/* ── intercept require('electron') and friends ───────────────────── */
const realLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') return electronStub;
  if (request === 'child_process') {
    const real = realLoad.apply(this, arguments);
    return { ...real, spawn: (exe, args) => {
      const EE = require('events');
      const p = new EE(); p.kill = () => {}; p.pid = 4242;
      rec.spawned.push({ exe, args, proc: p });
      return p;
    } };
  }
  if (request === 'electron-updater') {
    return { autoUpdater: {
      autoDownload: false, on: () => {}, checkForUpdates: async () => null,
      checkForUpdatesAndNotify: async () => null, downloadUpdate: async () => {},
      quitAndInstall: () => {}, logger: null,
    } };
  }
  return realLoad.apply(this, arguments);
};

// Set from a CLI flag rather than an `BM_COMPAT=1 node ...` prefix, which is
// POSIX shell syntax and fails in Windows cmd, the same bug start:lite had.
if (process.argv.includes('--compat-run')) process.env.BM_COMPAT = '1';
// Lite mode builds a single window with no bgWin behind it. Several bugs
// (always-on-top, minimise) only existed there, so run the suite in it too.
const LITE = process.argv.includes('--lite-run');
if (LITE && !process.argv.includes('--lite')) process.argv.push('--lite');
const COMPAT = process.env.BM_COMPAT === '1';

async function main() {
  console.log('\nBM Player — main-process smoke test' + (COMPAT ? ' (compat mode)' : '') + (LITE ? ' (lite mode)' : '') + '\n');

  /* ── 1. module loads ─────────────────────────────────────────── */
  // On a real Windows machine the video was black until DirectComposition
  // was switched off. That default, and every way to override it.
  await step('Windows starts with DirectComposition off; overrides behave', () => {
    const { chromiumSwitches: cs } = require(path.join(ROOT, 'switches.js'));
    const eq = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, expected ${JSON.stringify(b)}`); };
    eq(cs({ platform: 'win32' }), ['disable-direct-composition'], 'Windows default');
    eq(cs({ platform: 'linux' }), [], 'Linux default');
    eq(cs({ platform: 'darwin' }), [], 'macOS default');
    eq(cs({ platform: 'win32', flags: { chromiumSwitches: [] } }), [], 'flags.json [] turns it off');
    eq(cs({ platform: 'win32', argv: ['--bm-switch=none'] }), [], '--bm-switch=none turns it off');
    eq(cs({ platform: 'win32', argv: ['--bm-switch=disable-gpu'] }), ['disable-direct-composition', 'disable-gpu'], 'adding one');
    eq(cs({ platform: 'linux', argv: ['--bm-switch=remote-debugging-port=9222', '--bm-switch=disable-gpu-compositing'] }), ['disable-gpu-compositing'], 'only allow-listed names');
    eq(cs({ platform: 'win32', flags: { chromiumSwitches: ['disable-gpu', 'evil'] } }), ['disable-gpu'], 'flags.json filtered');
  });

  await step('main.js loads without throwing', () => {
    delete require.cache[require.resolve(path.join(ROOT, 'main.js'))];
    require(path.join(ROOT, 'main.js'));
  });

  await step('GPU switches applied at module scope', () => {
    const names = rec.switches.map(s => s[0]);
    if (!names.includes('disable-gpu-sandbox')) throw new Error('got ' + names.join(', '));
  });

  /* ── 2. whenReady drives window creation + registerIpc ───────── */
  await step('whenReady() callback was registered', () => {
    if (typeof rec.whenReady !== 'function') throw new Error('app.whenReady().then() never called');
  });

  await step('whenReady() runs and creates a window', async () => {
    await rec.whenReady();
    if (!rec.windows.length) throw new Error('no BrowserWindow constructed');
  });

  /* ── 3. registerIpc() must complete, not throw part-way ──────── */
  // On Windows the file picker opened behind the player: no dialog had a
  // parent window. Each one must now belong to the player window.
  await step('every dialog opens as a child of the player window', async () => {
    const front = rec.windows.find(w => w.webContents && !w.isDestroyed?.());
    const channels = ['dialog:open', 'dialog:openSub', 'dialog:openPDF', 'dialog:savePDF', 'dialog:openM3u', 'dialog:saveM3u', 'gallery:browse'];
    const orphans = [];
    for (const ch of channels) {
      const h = rec.handlers.get(ch);
      if (!h) { orphans.push(ch + ' (no handler)'); continue; }
      const before = rec.dialogs.length;
      await Promise.race([h({ sender: front?.webContents }, 'x.pdf'), new Promise(r => setTimeout(r, 400))]);
      const call = rec.dialogs[before];
      if (!call) orphans.push(ch + ' (no dialog opened)');
      else if (call[0] !== front) orphans.push(ch);
    }
    if (orphans.length) throw new Error('dialogs without the player window as parent: ' + orphans.join(', '));
  });

  // With the pin on, or left on by PiP, the player stayed in front of its own
  // folder picker on Windows. While a dialog is open nothing is on top.
  await step('no window is always-on-top while a dialog is open, and it comes back', async () => {
    // The pin, through the app's own handler: that is what keeps it on top.
    await rec.handlers.get('win:alwaysTop')({}, true);
    const topBefore = rec.windows.filter(w => w.onTop).length;
    const n = rec.topAtDialog.length;
    await Promise.race([rec.handlers.get('gallery:browse')({}), new Promise(r => setTimeout(r, 400))]);
    const during = rec.topAtDialog[n];
    const after = rec.windows.filter(w => w.onTop).length;
    await rec.handlers.get('win:alwaysTop')({}, false);
    if (!topBefore) throw new Error('the pin did not make any window always-on-top');
    if (during === undefined) throw new Error('the folder dialog did not open');
    if (during !== 0) throw new Error(`${during} window(s) still always-on-top while the dialog was open`);
    if (after < topBefore) throw new Error(`always-on-top not restored afterwards (${after}, was ${topBefore})`);
  });

  // Plugins you add: checked, script ones off until a native confirmation,
  // and off again if their files change. Through the real IPC handlers.
  await step('plugins you add: script ones need a confirmation and are switched off if changed', async () => {
    const userDir = path.join(TMP, 'userData', 'plugins');
    fs.mkdirSync(userDir, { recursive: true });
    const mk = (name, files) => { const d = path.join(userDir, name); fs.mkdirSync(d, { recursive: true }); for (const [f, c] of Object.entries(files)) fs.writeFileSync(path.join(d, f), c); return d; };
    const good = mk('my-script', { 'plugin.json': JSON.stringify({ name: 'My Script', type: 'functional', entry: 'index.js' }), 'index.js': 'export function activate(){}' });
    mk('escape', { 'plugin.json': JSON.stringify({ name: 'Escape', type: 'theme', css: '../../outside.css', themeKey: 'esc' }) });
    fs.writeFileSync(path.join(TMP, 'outside.css'), 'a{}');
    mk('_ignored', { 'plugin.json': JSON.stringify({ name: 'Ignored', type: 'theme', css: 'a.css', themeKey: 'ign' }), 'a.css': 'a{}' });
    const list = () => rec.handlers.get('plugins:list')();
    const find = async name => (await list()).find(p => p.name === name);
    const all = (await list()).map(p => p.name);
    if (all.includes('Escape')) throw new Error('a plugin pointing outside its folder was listed');
    if (all.includes('Ignored')) throw new Error('an underscore folder was listed');
    let p = await find('My Script');
    if (!p) throw new Error('the script plugin was not listed');
    if (p.enabled || !p.needsApproval) throw new Error('a script plugin you added started switched on');
    rec.boxAnswer = 0;
    await rec.handlers.get('plugins:setEnabled')({}, p.id, true);
    if ((await find('My Script')).enabled) throw new Error('it was switched on although Cancel was pressed');
    if (!rec.boxes.length) throw new Error('no confirmation was shown');
    rec.boxAnswer = 1;
    await rec.handlers.get('plugins:setEnabled')({}, p.id, true);
    if (!(await find('My Script')).enabled) throw new Error('confirming did not switch it on');
    fs.writeFileSync(path.join(good, 'index.js'), 'export function activate(){ /* changed */ }');
    p = await find('My Script');
    if (p.enabled || !p.changed) throw new Error('it stayed on after its file changed');
    rec.boxAnswer = 0;
  });

  await step('the plugins folder gets a README and samples, never overwriting yours', async () => {
    const userDir = path.join(TMP, 'userData', 'plugins');
    fs.mkdirSync(userDir, { recursive: true });
    fs.writeFileSync(path.join(userDir, 'README.txt'), 'mine');
    await rec.handlers.get('plugins:openFolder')();
    for (const f of ['_sample-theme/plugin.json', '_sample-theme/theme.css', '_sample-script/plugin.json', '_sample-script/index.js'])
      if (!fs.existsSync(path.join(userDir, f))) throw new Error('missing ' + f);
    if (fs.readFileSync(path.join(userDir, 'README.txt'), 'utf8') !== 'mine') throw new Error('your README was overwritten');
  });

  await step('only web pages and email are opened from the app', async () => {
    const n = rec.external.length;
    const ok = await rec.handlers.get('app:external')({}, 'https://github.com/BritMat/bm-player');
    const bad1 = await rec.handlers.get('app:external')({}, 'file:///C:/Windows/System32/calc.exe');
    const bad2 = await rec.handlers.get('app:external')({}, 'ms-settings:privacy');
    const opened = rec.external.slice(n);
    if (!ok || opened.length !== 1 || !opened[0].startsWith('https://github.com/')) throw new Error('the web page was not opened: ' + JSON.stringify(opened));
    if (bad1 || bad2) throw new Error('a program or settings address was passed on');
  });

  await step('registerIpc() registered a full handler set', () => {
    // A throw inside registerIpc leaves every later handler unregistered and
    // fails silently, which is precisely how Open Folder died.
    const required = [
      'gallery:browse', 'gallery:scan', 'gallery:thumb', 'music:tags',
      'dialog:openPDF', 'dialog:openSub', 'win:minimize',
    ];
    const missing = required.filter(c => !rec.handlers.has(c));
    if (missing.length) throw new Error('missing handlers: ' + missing.join(', '));
  });

  await step('registerIpc() is idempotent', async () => {
    // ready-to-show also calls it; the guard must stop a duplicate-handle throw.
    const before = rec.handlers.size;
    const win = rec.windows.find(w => w.opts && w.opts.webPreferences) || rec.windows[rec.windows.length - 1];
    win.emit('ready-to-show');
    if (rec.handlers.size !== before) throw new Error('handler count changed on second call');
  });

  await step('preload path points at a real file', () => {
    const w = rec.windows.find(x => x.opts?.webPreferences?.preload);
    if (!w) throw new Error('no window declared a preload script');
    const p = w.opts.webPreferences.preload;
    if (!fs.existsSync(p)) throw new Error('preload not on disk: ' + p);
  });

  await step('renderer entry file exists', () => {
    const f = path.join(ROOT, 'src', 'index.html');
    if (!fs.existsSync(f)) throw new Error('missing ' + f);
  });

  /* ── 4. exercise the real handlers against real files ────────── */
  const call = (ch, ...args) => rec.handlers.get(ch)({}, ...args);

  const fixture = path.join(TMP, 'library', 'Artist', 'Album');
  fs.mkdirSync(fixture, { recursive: true });
  fs.writeFileSync(path.join(fixture, 'track one.mp3'), 'x');
  fs.writeFileSync(path.join(fixture, 'Rock & Roll.flac'), 'x');
  fs.writeFileSync(path.join(TMP, 'library', 'cover.jpg'), 'x');
  fs.writeFileSync(path.join(TMP, 'library', 'notes.txt'), 'x');

  await step('gallery:scan recurses into subfolders', async () => {
    const out = await call('gallery:scan', path.join(TMP, 'library'));
    if (out.length !== 3) throw new Error(`expected 3 media files, got ${out.length}: ${out.map(o => o.name).join(', ')}`);
    if (out.some(o => o.name === 'notes.txt')) throw new Error('non-media file leaked through');
  });

  await step('gallery:scan returns size and mtime', async () => {
    const out = await call('gallery:scan', path.join(TMP, 'library'));
    const bad = out.filter(o => typeof o.size !== 'number' || typeof o.mtime !== 'number');
    if (bad.length) throw new Error('missing size/mtime on ' + bad.length + ' entries');
  });

  await step('gallery:scan tolerates a missing folder', async () => {
    const out = await call('gallery:scan', path.join(TMP, 'does-not-exist'));
    if (!Array.isArray(out) || out.length) throw new Error('expected an empty array');
  });

  await step('gallery:thumb returns null when no OS thumbnailer exists', async () => {
    const out = await call('gallery:thumb', path.join(TMP, 'library', 'cover.jpg'), 320);
    if (out !== null) throw new Error('expected null, got ' + out);
  });

  await step('music:tags degrades gracefully on unreadable files', async () => {
    const out = await call('music:tags', [path.join(fixture, 'track one.mp3')]);
    if (!Array.isArray(out)) throw new Error('expected an array');
    if (out.length && !out[0].path) throw new Error('entries must always carry a path');
  });

  await step('music:tags handles a non-array argument', async () => {
    const out = await call('music:tags', null);
    if (!Array.isArray(out)) throw new Error('expected an array');
  });

  // v3.42.0: music-metadata 12, an ES module loaded with require(). Version
  // 7 could be made to loop for ever or crash by a broken WMA, MP4, APE,
  // MKV or DSF file, in the main process. Timed lyrics in a tag now come as
  // lines with times, the times taken out of the text: put back as LRC.
  await step('music:tags reads a real file, and timed lyrics in its tags stay timed', async () => {
    const dir = fs.mkdtempSync(path.join(TMP, 'tags-'));
    const f = path.join(dir, 'Tune One.flac');
    // The smallest FLAC there is: its header, STREAMINFO and Vorbis comments.
    const si = Buffer.alloc(34);
    si.writeUInt16BE(4096, 0); si.writeUInt16BE(4096, 2);
    si.writeBigUInt64BE((44100n << 44n) | (1n << 41n) | (15n << 36n) | BigInt(44100 * 6), 10);
    const tags = ['TITLE=Tune One', 'ARTIST=The Testers', 'ALBUM=Fixtures', 'DATE=2024', 'TRACKNUMBER=3', 'LYRICS=[00:01.00]first line\n[00:02.50]second line'];
    const vendor = Buffer.from('BM Player test'), parts = [Buffer.alloc(4), vendor, Buffer.alloc(4)];
    parts[0].writeUInt32LE(vendor.length); parts[2].writeUInt32LE(tags.length);
    for (const t of tags) { const b = Buffer.from(t), l = Buffer.alloc(4); l.writeUInt32LE(b.length); parts.push(l, b); }
    const vc = Buffer.concat(parts);
    const head = (last, type, len) => Buffer.from([(last ? 0x80 : 0) | type, (len >> 16) & 255, (len >> 8) & 255, len & 255]);
    fs.writeFileSync(f, Buffer.concat([Buffer.from('fLaC'), head(false, 0, 34), si, head(true, 4, vc.length), vc]));
    const [t] = await call('music:tags', [f]);
    if (!t || t.title !== 'Tune One' || t.artist !== 'The Testers' || t.album !== 'Fixtures' || t.year !== 2024 || t.trackNo !== 3 || Math.round(t.duration) !== 6)
      throw new Error('tags read as ' + JSON.stringify(t));
    const ly = await call('lyrics:get', f, { title: 'Tune One' }, { online: false });
    if (ly.source !== 'tags' || ly.synced !== '[00:01.00]first line\n[00:02.50]second line') throw new Error('lyrics in the tags: ' + JSON.stringify(ly));
  });

/* ── 5. bmfile:// — the new trust boundary ───────────────────── */
  await step('bmfile scheme is registered as privileged', () => {
    if (!rec.schemes) throw new Error('registerSchemesAsPrivileged was never called');
    const s = rec.schemes.find(x => x.scheme === 'bmfile');
    if (!s) throw new Error('bmfile not among the registered schemes');
    for (const p of ['standard', 'secure', 'supportFetchAPI', 'stream']) {
      if (!s.privileges[p]) throw new Error(`bmfile is missing the "${p}" privilege`);
    }
    // bypassCSP would undo the point of listing bmfile: in the policy.
    if (s.privileges.bypassCSP) throw new Error('bmfile must NOT bypass the CSP');
  });

  await step('bmfile handler is registered on ready', () => {
    if (!rec.protocols.has('bmfile')) throw new Error('protocol.handle("bmfile") was never called');
  });

  const serve = url => rec.protocols.get('bmfile')({ url });

  await step('bmfile serves a real file', async () => {
    const f = path.join(TMP, 'library', 'cover.jpg');
    const res = await serve('bmfile://local/' + encodeURIComponent(f.replace(/\\/g, '/')));
    if (res.status && res.status !== 200) throw new Error('status ' + res.status);
  });

  await step('bmfile round-trips a path with & # and spaces', async () => {
    const f = path.join(TMP, 'library', 'Artist', 'Album', 'Rock & Roll.flac');
    const res = await serve('bmfile://local/' + encodeURIComponent(f.replace(/\\/g, '/')));
    if (res.status && res.status !== 200) throw new Error('status ' + res.status + ' for ' + f);
  });

  // Byte ranges (v3.28.0): a media element asks for parts of a file, and some
  // formats only get a duration from a ranged reply (a WAV had none, so the
  // music seek bar did nothing). And a plugin's script is served as one.
  await step('bmfile serves byte ranges, with the length and the type', async () => {
    const f = path.join(TMP, 'ranges.wav');
    fs.writeFileSync(f, Buffer.from(Array.from({ length: 100 }, (_, i) => i)));
    const url = 'bmfile://local/' + encodeURIComponent(f.replace(/\\/g, '/'));
    const get = range => rec.protocols.get('bmfile')({ url, headers: new Headers(range ? { range } : {}) });
    const full = await get(null);
    if (full.status !== 200 || full.headers.get('content-length') !== '100' || full.headers.get('accept-ranges') !== 'bytes') throw new Error(`whole file: ${full.status}, length ${full.headers.get('content-length')}, ${full.headers.get('accept-ranges')}`);
    if (full.headers.get('content-type') !== 'audio/wav') throw new Error('served as ' + full.headers.get('content-type'));
    const part = await get('bytes=10-19'), body = new Uint8Array(await part.arrayBuffer());
    if (part.status !== 206 || part.headers.get('content-range') !== 'bytes 10-19/100' || body.length !== 10 || body[0] !== 10 || body[9] !== 19)
      throw new Error(`bytes 10-19: ${part.status}, ${part.headers.get('content-range')}, ${body.length} bytes from ${body[0]} to ${body[9]}`);
    const tail = new Uint8Array(await (await get('bytes=-5')).arrayBuffer());
    if (tail.length !== 5 || tail[0] !== 95) throw new Error('the last 5 bytes: ' + tail.length + ' from ' + tail[0]);
    const open = await get('bytes=90-');
    if (open.headers.get('content-range') !== 'bytes 90-99/100') throw new Error('bytes 90 on: ' + open.headers.get('content-range'));
    if ((await get('bytes=500-')).status !== 416) throw new Error('a range past the end was not refused');
    const js = path.join(TMP, 'plugin.js'); fs.writeFileSync(js, 'export default 1;');
    const jr = await rec.protocols.get('bmfile')({ url: 'bmfile://local/' + encodeURIComponent(js.replace(/\\/g, '/')) });
    if (jr.headers.get('content-type') !== 'text/javascript') throw new Error('a script is served as ' + jr.headers.get('content-type'));
  });

  await step('bmfile 404s a file that does not exist', async () => {
    const res = await serve('bmfile://local/' + encodeURIComponent('/no/such/file.jpg'));
    if (res.status !== 404) throw new Error('expected 404, got ' + res.status);
  });

  await step('bmfile refuses to serve a directory', async () => {
    const res = await serve('bmfile://local/' + encodeURIComponent(TMP.replace(/\\/g, '/')));
    if (res.status !== 403) throw new Error('expected 403, got ' + res.status);
  });

  await step('bmfile rejects an empty path', async () => {
    const res = await serve('bmfile://local/');
    if (res.status !== 400) throw new Error('expected 400, got ' + res.status);
  });

  await step(COMPAT ? 'compat mode disables webSecurity for file://' : 'windows run with webSecurity enabled', () => {
    for (const w of rec.windows) {
      const wp = w.opts && w.opts.webPreferences;
      if (!wp) continue;
      if (!COMPAT && wp.webSecurity === false) throw new Error('a window still disables webSecurity');
      if (COMPAT && wp.webSecurity !== false) throw new Error('compat mode must turn webSecurity off, or file:// will not load');
      if (wp.nodeIntegration) throw new Error('nodeIntegration is on');
      if (wp.contextIsolation === false) throw new Error('contextIsolation is off');
    }
  });

/* ── 6. flags reach the renderer ─────────────────────────────── */
  await step(COMPAT ? 'compat launch passes fallback flags to the renderer'
                    : 'normal launch passes default flags to the renderer', () => {
    const w = rec.windows.find(x => x.loaded);
    if (!w) throw new Error('no window called loadFile');
    const q = w.loaded.opts.query || {};
    const want = COMPAT
      ? { fs: 'file',   ae: '0', gf: '0', compat: '1' }
      : { fs: 'bmfile', ae: '1', gf: '1', compat: '0' };
    for (const [k, v] of Object.entries(want)) {
      if (q[k] !== v) throw new Error(`flag ${k} is ${q[k]}, expected ${v}: ${JSON.stringify(q)}`);
    }
  });

  await step('diagnostics report which mode is active', async () => {
    const d = await call('app:diagnostics');
    if (!d.flags) throw new Error('flags missing from diagnostics');
    if (d.flags.compat !== COMPAT) throw new Error('diagnostics reports compat=' + d.flags.compat);
  });

  // v3.36.0: the page is told the screen's refresh rate, which it cannot ask
  // for. What lowers quality when frames are slow measures against it.
  await step('the page is told the refresh rate of the screen the window is on', async () => {
    const info = await call('app:perfInfo');
    if (info.displayHz !== 144) throw new Error('a 143.98 Hz screen is reported as ' + info.displayHz);
    if (!(info.cpuCount > 0) || !(info.totalMemGB > 0)) throw new Error('the cores and memory are gone from it: ' + JSON.stringify(info));
  });

/* ── 7. Picture-in-picture, driven through the real handler ─────── */
  const LAYER = (rec.windows.find(w => w.loaded)?.loaded.opts.query || {}).vl || 'front';

  const LITE_RUN = process.argv.includes('--lite-run');
  await step(`mpv is handed the ${LITE_RUN ? 'Lite video' : LAYER === 'back' ? 'background' : 'front'} window`, () => {
    const spawned = rec.spawned[0];
    if (!spawned) { console.log('      (no mpv on this machine: not checked)'); return; }
    const wid = (spawned.args.find(a => a.startsWith('--wid=')) || '').split('=')[1];
    const front = rec.windows.find(w => w.opts && w.opts.webPreferences);
    // Lite (v3.23.0): mpv draws into its own window over the page's video area.
    const liteVideo = rec.windows.find(w => w.opts && /Lite video/.test(w.opts.title || ''));
    if (LITE_RUN && !liteVideo) throw new Error('the Lite build created no video window');
    const back = rec.windows.find(w => w !== front && w !== liteVideo);
    const expect = LITE_RUN ? liteVideo : LAYER === 'back' ? back : front;
    const want = String(1000 + rec.windows.indexOf(expect));
    if (wid !== want) throw new Error(`--wid=${wid}, expected ${want} (${LAYER} layer)`);
  });

  await step('the video layer matches the platform and mode', () => {
    const lite = process.argv.includes('--lite-run'), compat = process.argv.includes('--compat-run');
    const want = (lite || compat) ? 'front' : (['linux', 'win32'].includes(process.platform) ? 'back' : 'front');
    if (LAYER !== want) throw new Error(`layer is ${LAYER}, expected ${want}`);
  });
  // The page's window: the only one created with webPreferences. "The one with
  // a parent" stopped meaning that when Lite got its own video window (v3.23.0).
  const W = rec.windows.find(w => w.opts && w.opts.webPreferences) || rec.windows[rec.windows.length - 1];
  const BG = rec.windows.find(w => w !== W && !(w.opts && w.opts.parent));
  const NORMAL = { x: 200, y: 120, width: 1280, height: 780 };
  const pipSent = () => rec.sent.filter(([ch]) => ch === 'win:pipState').map(([, v]) => v);
  const inside = (b, a) => b.x >= a.x && b.y >= a.y && b.x + b.width <= a.x + a.width && b.y + b.height <= a.y + a.height;

  await step('entering PiP shrinks, locks 16:9 and floats on top', async () => {
    W._bounds = { ...NORMAL }; W._max = false; W.onTop = false;
    await call('win:pip', true);
    const b = W.getBounds();
    if (b.width !== 340 || b.height !== 200) throw new Error('PiP size is ' + b.width + 'x' + b.height);
    if (Math.abs(W.aspect - 16 / 9) > 1e-6) throw new Error('aspect ratio not locked, got ' + W.aspect);
    if (!W.onTop) throw new Error('PiP window is not always on top');
    if (!W.skipTaskbar) throw new Error('PiP window still shows in the taskbar');
    if (W.maximizable !== false) throw new Error('PiP window can still be maximised by double-clicking the drag bar');
    if (BG && LAYER === 'front' && BG.visible !== false) throw new Error('the background window stayed visible behind PiP');
    if (BG && LAYER === 'back') {
      // The picture lives in bgWin in this layout, so hiding it would leave
      // PiP with controls and no video.
      if (BG.visible === false) throw new Error('back layer: bgWin was hidden, taking the video with it');
      const bb = BG.getBounds(), wb = W.getBounds();
      if (bb.width !== wb.width || bb.height !== wb.height || bb.x !== wb.x || bb.y !== wb.y) {
        throw new Error('back layer: the picture window did not follow PiP: ' + JSON.stringify(bb));
      }
      if (!BG.onTop) throw new Error('back layer: another app could slide between the picture and its controls');
    }
    if (pipSent().at(-1) !== true) throw new Error('renderer was not told PiP started');
  });

  await step('a second "enter" is ignored, so the saved size survives', async () => {
    const before = rec.sent.length;
    await call('win:pip', true);
    if (rec.sent.length !== before) throw new Error('a duplicate enter was processed');
  });

  await step('leaving PiP restores size, position and every window flag', async () => {
    await call('win:pip', false);
    const b = W.getBounds();
    for (const k of ['x', 'y', 'width', 'height']) {
      if (b[k] !== NORMAL[k]) throw new Error(`${k} restored to ${b[k]}, expected ${NORMAL[k]} — was the saved size overwritten?`);
    }
    if (W.aspect !== 0) throw new Error('16:9 lock not released');
    if (!W.minSize || W.minSize[0] !== 900) throw new Error('normal minimum size not restored');
    if (W.onTop) throw new Error('still always on top after leaving PiP');
    if (W.skipTaskbar) throw new Error('still hidden from the taskbar');
    if (W.maximizable !== true) throw new Error('window left unable to maximise');
    if (BG && !BG.visible) throw new Error('background window not shown again');
    if (pipSent().at(-1) !== false) throw new Error('renderer was not told PiP ended');
  });

  await step('a second "exit" is ignored', async () => {
    const before = rec.sent.length;
    await call('win:pip', false);
    if (rec.sent.length !== before) throw new Error('a duplicate exit was processed');
  });

  await step('a maximised window comes back maximised', async () => {
    W._bounds = { ...NORMAL }; W._max = true;
    await call('win:pip', true);
    if (W.isMaximized()) throw new Error('entered PiP while still maximised; setBounds is ignored on Windows then');
    await call('win:pip', false);
    if (!W.isMaximized()) throw new Error('maximised state was lost');
    W._max = false;
  });

  await step('PiP opens on the monitor the app is on', async () => {
    W._bounds = { x: 2400, y: 200, width: 1280, height: 780 };   // second screen
    await call('win:pip', true);
    const b = W.getBounds();
    if (!inside(b, SECOND.workArea)) throw new Error('PiP jumped to another monitor: ' + JSON.stringify(b));
    await call('win:pip', false);
  });

  await step('unplugging that monitor mid-PiP still restores on screen', async () => {
    W._bounds = { x: 2400, y: 200, width: 1280, height: 780 };
    await call('win:pip', true);
    DISPLAYS = [PRIMARY];                                      // second screen gone
    W._bounds = { x: 1500, y: 800, width: 340, height: 200 };   // OS moved PiP to the survivor
    await call('win:pip', false);
    const b = W.getBounds();
    if (!inside({ ...b, width: Math.min(b.width, PRIMARY.workArea.width) }, PRIMARY.workArea)) {
      throw new Error('restored off screen at ' + JSON.stringify(b));
    }
    DISPLAYS = [PRIMARY, SECOND];
  });

  await step('fullscreen and theatre are ignored while in PiP', async () => {
    W._bounds = { ...NORMAL }; W._max = false;
    // Checked one at a time: fullscreen and theatre both toggle maximise, so
    // calling them back to back cancelled out and hid the bug.
    for (const key of ['win:fullscreen', 'win:theatre']) {
      W._max = false;
      await call('win:pip', true);
      await call(key);
      const hit = W.isMaximized();
      await call('win:pip', false);
      W._max = false;
      if (hit) throw new Error(`${key} maximised the PiP window`);
    }
  });

  await step('always-on-top: kept on during PiP, applied on exit, works in any mode', async () => {
    W._bounds = { ...NORMAL };
    await call('win:pip', true);
    await call('win:alwaysTop', false);
    if (!W.onTop) throw new Error('turning the option off dropped the PiP window behind others');
    await call('win:pip', false);
    if (W.onTop) throw new Error('the recorded preference (off) was not applied on exit');
    await call('win:alwaysTop', true);
    const target = BG || W;
    if (!target.onTop) throw new Error('always-on-top did not reach any window (Lite has no bgWin)');
    await call('win:alwaysTop', false);
  });

await step('PiP size button cycles three sizes, anchored and on screen', async () => {
    W._bounds = { ...NORMAL }; W._max = false;
    await call('win:pip', true);
    const corner = b => [b.x + b.width, b.y + b.height];
    const start = corner(W.getBounds());
    const seen = [];
    for (let i = 0; i < 3; i++) {
      const r = await call('win:pipSize');
      const b = W.getBounds();
      seen.push(b.width + 'x' + b.height);
      if (!inside(b, (b.x >= 1920 ? SECOND : PRIMARY).workArea)) throw new Error('resized off screen: ' + JSON.stringify(b));
      const c = corner(b);
      if (Math.abs(c[0] - start[0]) > 1 || Math.abs(c[1] - start[1]) > 1) throw new Error('bottom-right corner moved');
      if (!r || r.width !== b.width) throw new Error('reply does not match the window');
    }
    if (seen.join(',') !== '480x270,640x360,340x200') throw new Error('sizes went ' + seen.join(','));
    await call('win:pip', false);
  });

  await step('the size control does nothing outside PiP', async () => {
    W._bounds = { ...NORMAL };
    const r = await call('win:pipSize');
    const b = W.getBounds();
    if (r !== null || b.width !== NORMAL.width) throw new Error('resized a normal window');
  });

  // v3.46.0: a crash on Linux or macOS ends mpv with a signal and no exit
  // code. That was taken for a clean exit, so mpv was never started again and
  // nothing played until BM Player itself was restarted.
  const mpvStates = () => rec.sent.filter(([ch]) => ch === 'mpv:status').map(([, v]) => v.state);
  const crashNow = (proc, ...why) => {
    const realNow = Date.now;
    Date.now = () => realNow() + 60000;      // it had played for a minute
    try { proc.emit('exit', ...why); } finally { Date.now = realNow; }
  };
  await step('mpv that crashes with a signal is started again', async () => {
    const last = rec.spawned.at(-1);
    if (!last) { console.log('      (no mpv on this machine: not checked)'); return; }
    const n = rec.spawned.length;
    crashNow(last.proc, null, 'SIGSEGV');
    await new Promise(r => setTimeout(r, 1200));
    if (rec.spawned.length !== n + 1) throw new Error('mpv was not started again');
    if (mpvStates().at(-1) !== 'crashed') throw new Error('the page was told ' + mpvStates().at(-1));
  });
  if (!LITE && !COMPAT) {
    await step('mpv that keeps crashing is left alone, and started again for the next file opened', async () => {
      if (!rec.spawned.length) { console.log('      (no mpv on this machine: not checked)'); return; }
      for (let i = 0; i < 4; i++) { crashNow(rec.spawned.at(-1).proc, 3221225477, null); await new Promise(r => setTimeout(r, 1150)); }
      const n = rec.spawned.length;
      await new Promise(r => setTimeout(r, 1200));
      if (mpvStates().at(-1) !== 'crash-loop') throw new Error('the page was told ' + mpvStates().at(-1));
      if (rec.spawned.length !== n) throw new Error('mpv went on being started');
      await rec.handlers.get('mpv:open')({}, [path.join(TMP, 'film.mkv')]);
      if (rec.spawned.length !== n + 1) throw new Error('opening a file did not start mpv again');
    });
  }

  // v3.37.0, from a real machine's main-errors.log: quitting in the first
  // moments of a start had mpv started on a picture window that was already
  // destroyed ("Object has been destroyed"). mpv dying at once is one of the
  // ways back into that code: it is started again 400 ms later.
  await step('mpv is not started on a window that is gone', async () => {
    const last = rec.spawned.at(-1);
    if (!last) { console.log('      (no mpv on this machine: not checked)'); return; }
    const vw = rec.windows[+(last.args.find(a => a.startsWith('--wid=')) || '').split('=')[1] - 1000];
    if (!vw) throw new Error('could not tell which window mpv draws in');
    const real = vw.isDestroyed, n = rec.spawned.length;
    vw.isDestroyed = () => true;
    try { last.proc.emit('exit', 1); await new Promise(r => setTimeout(r, 650)); }
    finally { vw.isDestroyed = real; }
    if (rec.spawned.length !== n) throw new Error('mpv was started again, for a window that no longer exists');
  });

  // v3.38.0: Electron's default menu had keys of its own, Ctrl+R among them,
  // which reloaded the whole page in the middle of a film.
  await step('no built-in menu with keys of its own (Ctrl+R reloaded the page)', () => {
    if (process.platform === 'darwin') return;
    if (rec.appMenu !== null) throw new Error('the application menu was not set to none: ' + String(rec.appMenu));
  });

  /* ── 7c. Lyrics (v3.38.0, more in v3.39.0) ─────────────────────── */
  await step('lyrics: the .lrc beside the song first, then LRCLIB, asked once, with the app named', async () => {
    const dir = fs.mkdtempSync(path.join(TMP, 'lyr-'));
    const song = path.join(dir, 'Song One.mp3'); fs.writeFileSync(song, Buffer.from('not really an mp3'));
    fs.writeFileSync(path.join(dir, 'song one.LRC'), '﻿[00:01.00]beside it\r\n[00:02.00]line two');
    const a = await call('lyrics:get', song, { artist: 'A', title: 'T' }, { online: true });
    if (a.source !== 'file' || !/beside it/.test(a.synced || '')) throw new Error('the .lrc beside it: ' + JSON.stringify(a));
    // online, with the network stood in for
    const asked = [], real = electronStub.net.fetch;
    let reply = url => /\/api\/get\?/.test(url) ? { status: 404, json: {} }
      : { status: 200, json: [{ id: 1, trackName: 'Some Song', artistName: 'Some Artist', duration: 300, syncedLyrics: '[00:01.00]wrong length' },
                              { id: 2, trackName: 'Some Song', artistName: 'Some Artist', duration: 181, plainLyrics: 'plain', syncedLyrics: '[00:01.00]right one' }] };
    electronStub.net.fetch = async (url, o) => { asked.push({ url, ua: o?.headers?.['User-Agent'] }); const r = reply(url); if (r instanceof Error) throw r; return { status: r.status, json: async () => r.json }; };
    try {
      const other = path.join(dir, 'Other.mp3'); fs.writeFileSync(other, 'x');
      const meta = { artist: 'Some Artist', title: 'Some Song', album: 'Some Album', duration: 180.4 };
      const b = await call('lyrics:get', other, meta, { online: true });
      if (b.source !== 'lrclib' || b.synced !== '[00:01.00]right one') throw new Error('online: ' + JSON.stringify(b));
      if (asked.length !== 2 || !/\/api\/get\?.*artist_name=Some%20Artist.*track_name=Some%20Song.*album_name=Some%20Album.*duration=180/.test(asked[0].url) || !/\/api\/search\?/.test(asked[1].url)) throw new Error('asked ' + asked.map(x => x.url).join(' , '));
      if (!/^BM Player .*github\.com\/BritMat\/bm-player/.test(asked[0].ua || '')) throw new Error('the app is not named to LRCLIB: ' + asked[0].ua);
      const again = await call('lyrics:get', other, meta, { online: true });
      if (asked.length !== 2 || again.synced !== b.synced) throw new Error('asked again for a song already answered');
      // not found: kept, and not asked again soon
      reply = () => ({ status: 404, json: {} });
      const none = await call('lyrics:get', other, { ...meta, title: 'Nothing' }, { online: true });
      const n = asked.length; await call('lyrics:get', other, { ...meta, title: 'Nothing' }, { online: true });
      if (none.source !== 'none' || asked.length !== n) throw new Error('a song with nothing was asked about again at once');
      // the network down: nothing kept, so it is asked again next time
      reply = () => new Error('offline');
      const off = await call('lyrics:get', other, { ...meta, title: 'Later' }, { online: true });
      const k = asked.length; await call('lyrics:get', other, { ...meta, title: 'Later' }, { online: true });
      if (!off.offline || asked.length <= k) throw new Error('an unreachable site was taken for an answer');
      // v3.43.0: and why, for the log and the field check
      if (off.why !== 'offline') throw new Error('the reason it was not reached was lost: ' + JSON.stringify(off.why));
      reply = () => ({ status: 503, json: {} });
      const busy = await call('lyrics:get', other, { ...meta, title: 'Busy' }, { online: true });
      if (!busy.offline || busy.why !== 'LRCLIB answered 503') throw new Error('a refusal by LRCLIB: ' + JSON.stringify(busy));
      // online off: nothing goes out
      const quiet = asked.length; await call('lyrics:get', other, { ...meta, title: 'Private' }, { online: false });
      if (asked.length !== quiet) throw new Error('looked online with online off');
    } finally { electronStub.net.fetch = real; }
  });

  // v3.39.0: songs that were never found. No artist in the tags was not looked
  // for at all, and "(Official Video)" or a track number in the title missed.
  await step('lyrics: a cleaned title, "Artist - Title" from the name, and a search by words when there is no artist', async () => {
    const { cleanTitle, songOf } = require(path.join(ROOT, 'lyrics.js'));
    const cases = [['01 - Yellow (Official Video).mp3', 'Yellow'], ['Hey Jude - Remastered 2015', 'Hey Jude'], ['Lean On (feat. MØ) [Official Music Video]', 'Lean On'],
                   ['Live and Let Die', 'Live and Let Die'], ['Something ft. Someone Else', 'Something'], ['07. Roads (Live)', 'Roads']];
    for (const [i, o] of cases) if (cleanTitle(i) !== o) throw new Error(`"${i}" cleaned to "${cleanTitle(i)}", not "${o}"`);
    const m = songOf({ title: 'Coldplay - Yellow (Official Video)', duration: 269 });
    if (m.artist !== 'Coldplay' || m.title !== 'Yellow') throw new Error('artist and title from the name: ' + JSON.stringify(m));
    const asked = [], real = electronStub.net.fetch;
    electronStub.net.fetch = async url => { asked.push(url); return { status: 200, json: async () => /q=/.test(url)
      ? [{ id: 9, trackName: 'Another Yellow', artistName: 'Other', duration: 269, syncedLyrics: '[00:01.00]no' }, { id: 7, trackName: 'Yellow', artistName: 'Coldplay', duration: 268, syncedLyrics: '[00:01.00]look at the stars' }]
      : [] }; };
    try {
      const dir = fs.mkdtempSync(path.join(TMP, 'lyr2-')), f = path.join(dir, 'Coldplay - Yellow (Official Video).mp3'); fs.writeFileSync(f, 'x');
      const r = await call('lyrics:get', f, { title: 'Coldplay - Yellow (Official Video)', duration: 269 }, { online: true });
      if (r.source !== 'lrclib' || !/look at the stars/.test(r.synced || '')) throw new Error('not found: ' + JSON.stringify(r) + ' asked ' + asked.join(' , '));
      if (!asked.some(u => /q=Coldplay%20Yellow/.test(u))) throw new Error('no search by words: ' + asked.join(' , '));
      // with no length and no artist, a song of the same name by anyone is not taken
      const g = await call('lyrics:get', path.join(dir, 'x.mp3'), { title: 'Yellow' }, { online: true });
      if (g.source === 'lrclib') throw new Error('took a song of the same name with nothing else to go by');
    } finally { electronStub.net.fetch = real; }
  });

  await step('lyrics: subtitles beside the song as timed lyrics, YouTube\'s typed-in captions read once a line', async () => {
    const { subsToLrc } = require(path.join(ROOT, 'lyrics.js'));
    const dir = fs.mkdtempSync(path.join(TMP, 'lyr3-')), song = path.join(dir, 'Tune.flac'); fs.writeFileSync(song, 'x');
    fs.writeFileSync(path.join(dir, 'Tune.srt'), '1\r\n00:00:01,000 --> 00:00:03,000\r\n<i>First line</i>\r\n\r\n2\r\n00:00:03,500 --> 00:00:05,000\r\nSecond line\r\n\r\n3\r\n00:00:05,500 --> 00:00:06,000\r\n[Music]\r\n');
    const a = await call('lyrics:get', song, { title: 'Tune' }, { online: false });
    if (a.source !== 'file' || a.synced !== '[00:01.00]First line\n[00:03.50]Second line') throw new Error('the .srt beside it: ' + JSON.stringify(a));
    const vtt = 'WEBVTT\nKind: captions\n\n00:00:01.270 --> 00:00:03.869 align:start position:0%\n \nI<00:00:01.360><c> said</c><00:00:01.520><c> hey</c>\n\n'
      + '00:00:03.869 --> 00:00:03.879 align:start position:0%\nI said hey\n \n\n'
      + '00:00:03.879 --> 00:00:06.230 align:start position:0%\nI said hey\nwhat\'s<00:00:04.080><c> going</c><00:00:04.240><c> on</c>\n\n'
      + '00:00:06.230 --> 00:00:06.240 align:start position:0%\nwhat\'s going on\n \n\n'
      + '00:00:12.000 --> 00:00:14.000 align:start position:0%\nwhat\'s going on\n[Music]<00:00:12.500><c> ♪</c>\n\n'
      + '00:00:14.000 --> 00:00:16.000 align:start position:0%\n \nand<00:00:14.200><c> again</c>\n';
    const lrc = subsToLrc(vtt);
    if (lrc !== '[00:01.27]I said hey\n[00:03.87]what\'s going on\n[00:06.23]\n[00:14.00]and again') throw new Error('YouTube captions read as:\n' + lrc);
  });

  await step('lyrics: chosen from a search or a file, kept for the song, and taken back', async () => {
    const real = electronStub.net.fetch, asked = [];
    electronStub.net.fetch = async url => { asked.push(url); return { status: 200, json: async () => /\/api\/get\/42$/.test(url) ? { id: 42, trackName: 'Pick', artistName: 'Me', syncedLyrics: '[00:02.00]picked words' }
      : /\/api\/search/.test(url) ? [{ id: 1, trackName: 'Far', artistName: 'X', duration: 400, plainLyrics: 'p' }, { id: 42, trackName: 'Pick', artistName: 'Me', duration: 200, syncedLyrics: 's' }] : {} }; };
    try {
      const dir = fs.mkdtempSync(path.join(TMP, 'lyr4-')), song = path.join(dir, 'Mine.mp3'); fs.writeFileSync(song, 'x');
      const meta = { title: 'Mine', artist: 'Me', duration: 201 };
      const s = await call('lyrics:search', { q: 'pick me' }, meta);
      if (s.results?.[0]?.id !== 42 || !s.results[0].synced || s.results.length !== 2) throw new Error('search: ' + JSON.stringify(s));
      const p = await call('lyrics:pick', song, meta, 42);
      if (!p.pinned || !/picked words/.test(p.synced || '')) throw new Error('pick: ' + JSON.stringify(p));
      const g = await call('lyrics:get', song, meta, { online: false });
      if (!g.pinned || !/picked words/.test(g.synced || '')) throw new Error('the choice was not kept: ' + JSON.stringify(g));
      const lrc = path.join(dir, 'other words.lrc'); fs.writeFileSync(lrc, '[00:01.00]from a file');
      const l = await call('lyrics:load', song, meta, lrc);
      if (!l.pinned || !/from a file/.test(l.synced || '')) throw new Error('load: ' + JSON.stringify(l));
      const bad = await call('lyrics:load', song, meta, path.join(dir, 'Mine.mp3'));
      if (!bad.unreadable) throw new Error('a file that is not lyrics was read as lyrics');
      await call('lyrics:unpin', song, meta);
      const back = await call('lyrics:get', song, meta, { online: false });
      if (back.pinned || back.source !== 'none') throw new Error('taken back, still: ' + JSON.stringify(back));
    } finally { electronStub.net.fetch = real; }
  });

  // v3.54.0: a song saved from a video site keeps the video's name, "Song |
  // Singers | Christmas song | Cover". The lyrics site was asked for all of
  // that and found nothing, and so did the search box.
  await step('lyrics: a name as a video site writes it is looked up by the song\'s own, with the same care over its length', async () => {
    const { makeLyrics, shortTitle } = require(path.join(ROOT, 'lyrics-core.js'));
    const cases = [['Carol of the Day | The Six | Christmas song | Cover | Acappella', 'Carol of the Day'], ['Carol of the Day ｜ The Six ｜ Cover', 'Carol of the Day'],
                   ['Carol of the Day (Official Video) | The Six', 'Carol of the Day'], ['Song Name // Live Session', 'Song Name'], ['Plain Title', 'Plain Title'],
                   ['A | B', 'A | B'], ['AC/DC Song', 'AC/DC Song'], ['Yes | No | Maybe', 'Yes']];
    for (const [i, o] of cases) if (shortTitle(i) !== o) throw new Error(`"${i}" shortened to "${shortTitle(i)}", not "${o}"`);
    const mem = new Map(), store = { read: n => mem.has(n) ? JSON.parse(mem.get(n)) : null, write: (n, v) => mem.set(n, JSON.stringify(v)) };
    const asked = [];
    const rec = d => ({ id: d, trackName: 'Carol of the Day', artistName: 'A Choir', duration: d, syncedLyrics: '[00:01.00]words', plainLyrics: 'words' });
    const fetchJson = async url => {
      const u = new URL(url), p = Object.fromEntries(u.searchParams); asked.push(p);
      if (/\/api\/get/.test(u.pathname)) return { status: 404, json: {} };
      const words = p.q || p.track_name || '';
      return { status: 200, json: /\||Cover/.test(words) ? [] : [rec(200), rec(286)] };
    };
    const L = makeLyrics({ fetchJson, store, ua: 'test' });
    const long = 'Carol of the Day | The Six | Christmas song | Cover | Acappella';
    // the same length as one on the site: found by the short name
    const got = await L.get('/music/carol.mp3', { title: long, duration: 286 }, { online: true });
    if (got.source !== 'lrclib' || !/words/.test(got.synced || '')) throw new Error('not found by the song\'s own name: ' + JSON.stringify(got).slice(0, 160));
    if (!asked.some(a => a.q === 'Carol of the Day')) throw new Error('the short name was not asked for: ' + JSON.stringify(asked));
    if (asked.findIndex(a => a.q === 'Carol of the Day') < asked.findIndex(a => /\|/.test(a.q || ''))) throw new Error('the short name was asked before the whole one');
    // a cover of another length: another recording's timings are not given to it
    const cover = await L.get('/music/carol cover.mp3', { title: long, duration: 241 }, { online: true, fresh: true });
    if (cover.source !== 'none') throw new Error('a recording of another length was taken for this one: ' + JSON.stringify(cover).slice(0, 120));
    // the search box: all the words find nothing, the song's name does, and which was used is said
    const s1 = await L.search({ q: 'The Six ' + long }, { title: long, duration: 241 });
    if (s1.results.length !== 2 || s1.used !== 'The Six Carol of the Day') throw new Error('search by the long name: ' + JSON.stringify(s1).slice(0, 200));
    const s2 = await L.search({ q: 'Carol of the Day' }, { title: long, duration: 241 });
    if (s2.results.length !== 2 || s2.used) throw new Error('a search that found something says it used other words: ' + JSON.stringify(s2).slice(0, 160));
    const before = asked.length, s3 = await L.search({ q: 'Six Cover' }, {});
    if (s3.results.length || s3.used || asked.length !== before + 1) throw new Error('words with nothing to cut were asked twice');
  });

  // v3.50.0: lyrics that stay. They went after a network drop: a failure
  // between two questions was kept as "nothing found" for a week, and a song
  // found once was looked up again under its exact tags only.
  await step('lyrics: saved under the file and loosely, kept when offline, only for the same song, asked again when fresh', async () => {
    const { makeLyrics, norm, fit } = require(path.join(ROOT, 'lyrics-core.js'));
    if (norm('Mötley Crüe – “Kickstart”') !== 'motley crue kickstart' || norm("Don't Stop") !== 'don t stop') throw new Error('names in Latin letters: ' + norm('Mötley Crüe – “Kickstart”'));
    if (!norm('മലയാളം പാട്ട്') || norm('तुम ही हो') !== 'तुम ही हो'.normalize('NFKD')) throw new Error('a name in another script came out empty');
    if (!(fit({ trackName: 'तुम ही हो', artistName: 'अरिजीत सिंह', duration: 262, syncedLyrics: '[00:01.00]x' }, { title: 'तुम ही हो', artist: 'अरिजीत सिंह', duration: 262 }) > 5)) throw new Error('a Hindi title is not matched');
    if (fit({ trackName: 'ഒന്ന്', artistName: 'X', duration: 200, syncedLyrics: 'x' }, { title: 'രണ്ട്', artist: 'X', duration: 200 }) !== -1) throw new Error('two different Malayalam titles matched');
    const mem = new Map(), store = { read: n => mem.has(n) ? JSON.parse(mem.get(n)) : null, write: (n, v) => mem.set(n, JSON.stringify(v)) };
    let mode = 'ok', asked = 0;
    const fetchJson = async url => {
      asked++; if (mode === 'down') return null;
      if (/\/api\/get\?/.test(url)) return { status: 404, json: {} };
      if (mode === 'none') return { status: 200, json: [] };
      return { status: 200, json: [{ id: 1, trackName: 'Song', artistName: 'Band', duration: 200, syncedLyrics: '[00:01.00]words' }] };
    };
    const L = makeLyrics({ fetchJson, store, ua: 'test' });
    const meta = { title: 'Song', artist: 'Band', album: 'LP', duration: 200 };
    const a = await L.get('/m/song.mp3', meta, { online: true });
    if (a.source !== 'lrclib' || !a.saved || !a.fetched) throw new Error('found online: ' + JSON.stringify(a));
    mode = 'down';
    const b = await L.get('/m/song.mp3', { ...meta, album: '', duration: 201 }, { online: true });
    if (b.synced !== '[00:01.00]words' || !b.saved || b.fetched) throw new Error('offline, read with another album and length: ' + JSON.stringify(b));
    const c = await L.get('/m/copy.mp3', { title: 'Song', artist: 'Band', duration: 199 }, { online: true });
    if (c.synced !== '[00:01.00]words') throw new Error('another file of the same song, offline: ' + JSON.stringify(c));
    const d = await L.get('/m/copy2.mp3', { title: 'Song', artist: 'Band', duration: 260 }, { online: true });
    if (d.synced || !d.offline) throw new Error('another version of the song (its length) took these lyrics: ' + JSON.stringify(d));
    const e = await L.get('/m/song.mp3', { title: 'Other Song', artist: 'Band', duration: 200 }, { online: true });
    if (e.synced || !e.offline) throw new Error('the same file with another title now took the old lyrics: ' + JSON.stringify(e));
    // saved when less was known (no artist yet): only while LRCLIB cannot be asked
    mem.clear(); mode = 'ok';
    await L.get('/m/early.mp3', { title: 'Song', duration: 200 }, { online: true });
    mode = 'down';
    const f = await L.get('/m/early.mp3', { title: 'Song', artist: 'Band', duration: 200 }, { online: true });
    if (f.synced !== '[00:01.00]words' || !f.offline) throw new Error('known better now, offline: ' + JSON.stringify(f));
    mode = 'none'; const n0 = asked;
    const g = await L.get('/m/early.mp3', { title: 'Song', artist: 'Band', duration: 200 }, { online: true });
    if (asked === n0 || g.source !== 'none') throw new Error('known better now and online: ' + JSON.stringify(g));
    // fresh (Try again, Refresh): asked past the saved ones, which stay when it cannot be reached
    mem.clear(); mode = 'ok';
    await L.get('/m/song.mp3', meta, { online: true });
    mode = 'down'; const n1 = asked;
    const h = await L.get('/m/song.mp3', meta, { online: true, fresh: true });
    if (asked !== n1 + 1 || h.synced !== '[00:01.00]words' || !h.offline) throw new Error(`fresh and offline: ${asked - n1} questions, ` + JSON.stringify(h));
    mode = 'none';
    const i = await L.get('/m/song.mp3', meta, { online: true, fresh: true });
    if (i.synced !== '[00:01.00]words' || !i.gone) throw new Error('fresh, and LRCLIB has nothing now: ' + JSON.stringify(i));
    // the network lost between two questions: not "nothing found"
    mem.clear(); let n = 0;
    const flaky = makeLyrics({ store, ua: 't', fetchJson: async url => { n++; if (/\/api\/get\?/.test(url)) return { status: 404, json: {} }; return n === 2 ? { status: 200, json: [] } : null; } });
    const j = await flaky.get('/m/x.mp3', meta, { online: true });
    const k = n; await flaky.get('/m/x.mp3', meta, { online: true });
    if (!j.offline || n === k) throw new Error('a failure after an empty search was kept as nothing found: ' + JSON.stringify(j));
    // songs in another script do not share one loose name
    mem.clear();
    const hi = makeLyrics({ store, ua: 't', fetchJson: async url => /\/api\/get\?/.test(url) ? { status: 404, json: {} } : { status: 200, json: [{ id: 5, trackName: 'तुम ही हो', artistName: 'अरिजीत सिंह', duration: 262, syncedLyrics: '[00:01.00]one' }] } });
    const h1 = await hi.get('/m/h1.mp3', { title: 'तुम ही हो', artist: 'अरिजीत सिंह', duration: 262 }, { online: true });
    const h2 = await makeLyrics({ store, ua: 't', fetchJson: async () => null }).get('/m/h2.mp3', { title: 'चन्ना मेरेया', artist: 'अरिजीत सिंह', duration: 262 }, { online: true });
    if (h1.synced !== '[00:01.00]one' || h2.synced) throw new Error('Hindi songs: ' + JSON.stringify([h1, h2]));
  });

  await step('lyrics: how many songs have lyrics saved, cleared with the choices kept, and written beside the song as .lrc', async () => {
    const real = electronStub.net.fetch;
    electronStub.net.fetch = async url => ({ status: /\/api\/get\?/.test(url) ? 404 : 200, json: async () => /\/api\/get\?/.test(url) ? {} : [{ id: 3, trackName: 'Kept', artistName: 'Keeper', duration: 150, syncedLyrics: '[00:01.00]kept words' }] });
    try {
      const dir = fs.mkdtempSync(path.join(TMP, 'lyr5-')), song = path.join(dir, 'Kept.mp3'); fs.writeFileSync(song, 'x');
      const meta = { title: 'Kept', artist: 'Keeper', duration: 150 };
      const before = (await call('lyrics:saved')).count;
      const r = await call('lyrics:get', song, meta, { online: true });
      if (!r.saved || !/kept words/.test(r.synced || '')) throw new Error('found: ' + JSON.stringify(r));
      const after = (await call('lyrics:saved')).count;
      if (after !== before + 1) throw new Error(`saved count ${before} then ${after}`);
      // offline now: the saved ones
      electronStub.net.fetch = async () => { throw new Error('offline'); };
      const off = await call('lyrics:get', song, meta, { online: true });
      if (!/kept words/.test(off.synced || '')) throw new Error('offline, the saved lyrics were not used: ' + JSON.stringify(off));
      // beside the song, never over a file that is there
      const w = await call('lyrics:saveLrc', song, '[00:01.00]kept words');
      if (!w.ok || fs.readFileSync(path.join(dir, 'Kept.lrc'), 'utf8') !== '[00:01.00]kept words\n') throw new Error('save as .lrc: ' + JSON.stringify(w));
      const twice = await call('lyrics:saveLrc', song, 'other words');
      if (twice.error !== 'exists' || !/kept words/.test(fs.readFileSync(path.join(dir, 'Kept.lrc'), 'utf8'))) throw new Error('written over a .lrc that was there: ' + JSON.stringify(twice));
      const bad = await call('lyrics:saveLrc', 'https://example.com/a.mp3', 'x');
      if (bad.ok) throw new Error('saved beside a web address');
      const notes = path.join(dir, 'notes.txt'); fs.writeFileSync(notes, 'x');
      const notSong = await call('lyrics:saveLrc', notes, '[00:01.00]x'), gone = await call('lyrics:saveLrc', path.join(dir, 'Gone.mp3'), '[00:01.00]x');
      if (notSong.ok || gone.ok || fs.existsSync(path.join(dir, 'notes.lrc')) || fs.existsSync(path.join(dir, 'Gone.lrc'))) throw new Error('saved beside something that is not a song there: ' + JSON.stringify([notSong, gone]));
      const beside = await call('lyrics:get', song, meta, { online: false });
      if (beside.source !== 'file') throw new Error('the .lrc written is not the song\'s own now: ' + JSON.stringify(beside));
      // cleared: the saved ones go, a choice stays
      const pinned = path.join(dir, 'Pinned.mp3'); fs.writeFileSync(pinned, 'x');
      const lrc = path.join(dir, 'mine.lrc'); fs.writeFileSync(lrc, '[00:01.00]my own');
      await call('lyrics:load', pinned, { title: 'Pinned' }, lrc);
      const c = await call('lyrics:clearSaved');
      if (c.removed < 1 || (await call('lyrics:saved')).count !== 0) throw new Error('clear: ' + JSON.stringify(c));
      const still = await call('lyrics:get', pinned, { title: 'Pinned' }, { online: false });
      if (!still.pinned || !/my own/.test(still.synced || '')) throw new Error('a choice went with the saved lyrics: ' + JSON.stringify(still));
    } finally { electronStub.net.fetch = real; }
  });

  /* ── 7d. TV playlists (v3.52.0) ───────────────────────────────── */
  await step('TV: a playlist is fetched by the app, kept for the next start, and only a playlist is read', async () => {
    const real = electronStub.net.fetch, asked = [];
    const LIST = '#EXTM3U\n#EXTINF:-1 group-title="News",One\nhttp://tv.example/one.m3u8\n';
    const answer = (body, status = 200, len) => ({ ok: status < 400, status, headers: { get: h => (h === 'content-length' ? len ?? null : null) }, arrayBuffer: async () => Buffer.from(body) });
    try {
      await call('tv:forget');
      if (await call('tv:restore') !== null) throw new Error('something kept before anything was loaded');
      electronStub.net.fetch = async (url, o) => { asked.push({ url, headers: o?.headers }); return answer('﻿' + LIST); };
      const r = await call('tv:load', ' https://lists.example/a.m3u ');
      if (r.error || r.text !== LIST || r.source !== 'https://lists.example/a.m3u' || !(r.at > 0)) throw new Error('loaded: ' + JSON.stringify(r).slice(0, 200));
      if (asked.length !== 1 || asked[0].url !== 'https://lists.example/a.m3u') throw new Error('asked: ' + JSON.stringify(asked));
      const sent = JSON.stringify(asked[0].headers || {});
      if (/@|cookie|authorization/i.test(sent)) throw new Error('more than a plain request was sent: ' + sent);
      const kept = await call('tv:restore');
      if (!kept || kept.text !== LIST || kept.source !== r.source || kept.at !== r.at) throw new Error('not kept: ' + JSON.stringify(kept).slice(0, 200));
      // what cannot be read says why, and the copy kept stays
      electronStub.net.fetch = async () => answer('gone', 503);
      const down = await call('tv:load', 'https://lists.example/a.m3u');
      if (!/503/.test(down.error || '')) throw new Error('a 503: ' + JSON.stringify(down));
      electronStub.net.fetch = async () => answer('<!DOCTYPE html><html><body>Sign in</body></html>');
      const page = await call('tv:load', 'https://lists.example/login');
      if (!/web page/.test(page.error || '')) throw new Error('a web page was taken for a playlist: ' + JSON.stringify(page).slice(0, 120));
      electronStub.net.fetch = async () => answer('x', 200, String(65 * 1024 * 1024));
      const huge = await call('tv:load', 'https://lists.example/huge.m3u');
      if (!/64 MB/.test(huge.error || '')) throw new Error('a playlist over 64 MB: ' + JSON.stringify(huge));
      electronStub.net.fetch = async () => { throw new Error('net::ERR_INTERNET_DISCONNECTED'); };
      const off = await call('tv:load', 'https://lists.example/a.m3u');
      if (!off.error) throw new Error('offline gave no reason');
      if ((await call('tv:restore'))?.text !== LIST) throw new Error('the kept copy went with a failed load');
      // files on this computer: a playlist by its name, with its whole path
      const dir = fs.mkdtempSync(path.join(TMP, 'tv-'));
      const mine = path.join(dir, 'mine.M3U8'); fs.writeFileSync(mine, LIST.replace('One', 'Mine'));
      const secret = path.join(dir, 'passwords.kdbx'); fs.writeFileSync(secret, 'not for reading');
      const n = asked.length;
      const f = await call('tv:load', mine);
      if (f.error || !/Mine/.test(f.text)) throw new Error('a file: ' + JSON.stringify(f).slice(0, 160));
      for (const bad of [secret, 'mine.m3u', '../mine.m3u', dir, '', null]) {
        const b = await call('tv:load', bad);
        if (!b.error || b.text) throw new Error('read what is not a playlist with its whole path: ' + String(bad));
      }
      if (asked.length !== n) throw new Error('the web was asked for a file on this computer');
      if ((await call('tv:restore')).source !== mine) throw new Error('the last playlist loaded is not the one kept');
      await call('tv:forget');
      if (await call('tv:restore') !== null) throw new Error('still kept after forget');
    } finally { electronStub.net.fetch = real; }
  });

  /* ── 7d2. TV: more than one playlist, logos kept, the guide (v3.65.0) ── */
  await step('TV: playlists kept and switched, logos fetched once and kept, and the guide read from a gzipped file on a worker', async () => {
    const real = electronStub.net.fetch, asked = [];
    const zlib = require('zlib');
    try {
      await call('tv:forget');
      const dir = fs.mkdtempSync(path.join(TMP, 'tvg-'));
      const A = path.join(dir, 'a.m3u'), B = path.join(dir, 'b list.m3u8');
      fs.writeFileSync(A, '#EXTM3U\n#EXTINF:-1 tvg-id="one",One\nhttp://tv.example/1\n');
      fs.writeFileSync(B, '#EXTM3U\n#EXTINF:-1,Two\nhttp://tv.example/2\n');
      const a = await call('tv:load', A), b = await call('tv:load', B);
      if (!a.id || !b.id || a.id === b.id || b.name !== 'b list') throw new Error('two playlists: ' + JSON.stringify([a, b]).slice(0, 200));
      let o = await call('tv:playlists');
      if (o.list.length !== 2 || o.current !== b.id) throw new Error('the list: ' + JSON.stringify(o));
      const again = await call('tv:load', A);
      if (again.id !== a.id || (await call('tv:playlists')).list.length !== 2) throw new Error('the same playlist loaded again was added, not updated');
      const sel = await call('tv:select', b.id);
      if (!/Two/.test(sel?.text || '') || (await call('tv:restore')).id !== b.id) throw new Error('select: ' + JSON.stringify(sel).slice(0, 120));
      o = await call('tv:rename', b.id, '  My lists  ');
      if (o.list.find(p => p.id === b.id).name !== 'My lists') throw new Error('rename: ' + JSON.stringify(o));
      o = await call('tv:setGuide', a.id, 'https://epg.example/g.xml');
      if (o.list.find(p => p.id === a.id).guide !== 'https://epg.example/g.xml') throw new Error('a guide address for the playlist was not kept');
      o = await call('tv:remove', b.id);
      if (o.list.length !== 1 || o.current !== a.id || (await call('tv:restore')).id !== a.id) throw new Error('remove: ' + JSON.stringify(o));
      // logos: fetched by the app once, kept, an svg with script refused, a failure not asked again at once
      const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
      electronStub.net.fetch = async url => { asked.push(url); if (/bad/.test(url)) return { ok: false, status: 404, headers: { get: () => null }, arrayBuffer: async () => new ArrayBuffer(0) };
        if (/svg/.test(url)) return { ok: true, status: 200, headers: { get: h => h === 'content-type' ? 'image/svg+xml' : null }, arrayBuffer: async () => Buffer.from('<svg onload="x()"></svg>') };
        return { ok: true, status: 200, headers: { get: h => h === 'content-type' ? 'image/png' : null }, arrayBuffer: async () => PNG }; };
      const L = await call('tv:logos', ['http://logos.example/one.png', 'https://logos.example/bad.png', 'https://logos.example/x.svg', 'file:///etc/passwd']);
      if (!L['http://logos.example/one.png'] || !fs.existsSync(L['http://logos.example/one.png'])) throw new Error('a logo on plain http was not kept: ' + JSON.stringify(L));
      if (L['https://logos.example/bad.png'] !== null || L['https://logos.example/x.svg'] !== null || 'file:///etc/passwd' in L) throw new Error('what should not be kept: ' + JSON.stringify(L));
      const n = asked.length;
      const L2 = await call('tv:logos', ['http://logos.example/one.png', 'https://logos.example/bad.png']);
      if (asked.length !== n || L2['http://logos.example/one.png'] !== L['http://logos.example/one.png']) throw new Error('a kept logo, or one that failed just now, was fetched again');
      // the guide, from a gzipped file: only the playlist's channels, now and next, the day, a programme's details
      const t0 = Math.floor(Date.now() / 1000 / 1800) * 1800 - 3600;
      const ts = t => new Date(t * 1000).toISOString().replace(/[-:T]/g, '').slice(0, 14) + ' +0000';
      const xml = ['<?xml version="1.0" encoding="UTF-8"?><tv>', '<channel id="One.X"><display-name>One</display-name></channel>', '<channel id="other"><display-name>Other</display-name></channel>'];
      for (let k = 0; k < 8; k++) xml.push(`<programme start="${ts(t0 + k * 1800)}" stop="${ts(t0 + (k + 1) * 1800)}" channel="One.X"><title>Show ${k} &amp; co</title><desc>About ${k}</desc></programme>`, `<programme start="${ts(t0 + k * 1800)}" stop="${ts(t0 + (k + 1) * 1800)}" channel="other"><title>Not wanted</title></programme>`);
      xml.push('</tv>');
      const G = path.join(dir, 'guide.xml.gz'); fs.writeFileSync(G, zlib.gzipSync(Buffer.from(xml.join('\n'))));
      const g = await call('tv:guideLoad', { id: a.id, urls: [G], want: [['one.x', 'One', ''], ['', 'Nobody', '']] });
      if (!g.ok || g.gids.join() !== 'One.X,' || g.info.channels !== 1 || g.info.programmes !== 8) throw new Error('the guide: ' + JSON.stringify(g).slice(0, 240));
      const now = Date.now() / 1000;
      const [nn] = await call('tv:guideNow', ['One.X'], now);
      if (!nn?.[0] || !(nn[0].s <= now && now < nn[0].e) || nn[0].t !== 'Show 2 & co' || nn[1]?.t !== 'Show 3 & co') throw new Error('now and next: ' + JSON.stringify(nn));
      const [day] = await call('tv:guideRange', ['One.X'], t0, t0 + 4 * 3600);
      if (day.length !== 8) throw new Error('the programmes of the time asked: ' + day.length);
      const d = await call('tv:guideDetail', 'One.X', t0 + 1800);
      if (d?.desc !== 'About 1') throw new Error('details: ' + JSON.stringify(d));
      // asked again: the kept guide, not read again
      const k2 = await call('tv:guideLoad', { id: a.id, urls: [G], want: [['one.x', 'One', ''], ['', 'Nobody', '']] });
      if (!k2.kept || k2.gids[0] !== 'One.X') throw new Error('the kept guide was not used: ' + JSON.stringify(k2).slice(0, 160));
      const bad = await call('tv:guideLoad', { id: a.id, urls: ['/etc/passwd'], want: [] });
      if (!bad.error) throw new Error('read something that is not a guide');
      await call('tv:forget');
      if ((await call('tv:playlists')).list.length) throw new Error('playlists left after forget');
    } finally { electronStub.net.fetch = real; }
  });

  /* ── 7e. Games (v3.53.0) ──────────────────────────────────────── */
  await step('games: a game is fetched whole and checked, from the web when packaged, and a file that does not match is not kept', async () => {
    const real = electronStub.net.fetch, asked = [];
    const local = rel => fs.readFileSync(path.join(ROOT, 'games', ...rel.split('/')));
    const answer = (buf, status = 200) => ({ ok: status < 400, status, arrayBuffer: async () => buf });
    const relOf = url => decodeURIComponent(url.replace('https://raw.githubusercontent.com/BritMat/bm-player/main/games/', ''));
    try {
      const first = await call('games:list');
      if (first.builtin.length < 5 || first.builtin.some(g => g.installed) || first.core.installed) throw new Error('before anything is fetched: ' + JSON.stringify(first.builtin.map(g => [g.id, g.installed])));
      if (first.builtin.some(g => !(g.size > 1000) || !g.name || !g.blurb)) throw new Error('a game with no size, name or line about it');
      if (first.roms.length || first.folder || first.mine.length) throw new Error('lists not empty at first');
      // games by other people: each says whose it is and under which licence, and comes with that licence
      if (first.open.length < 10 || first.open.some(g => g.installed || !g.by || !g.licence || !/^https:\/\/github\.com\//.test(g.source) || !g.entry)) throw new Error('the open-source games: ' + JSON.stringify(first.open.map(g => [g.id, g.by, g.licence])));
      const cat = require(path.join(ROOT, 'main', 'games-catalog.json'));
      for (const g of cat.open.concat(cat.shared)) if (!g.files.some(f => /^(LICENSE|COPYRIGHT)/i.test(f.path))) throw new Error(g.id + ' is listed without its licence');
      for (const g of cat.open) if (!g.files.some(f => f.path === g.entry)) throw new Error(g.id + ': its first page is not among its files');
      if (cat.open.some(g => !/^(MIT|BSD|Apache|ISC|zlib|MPL|CC0)/.test(g.licence))) throw new Error('a game under a licence that is not on the list');
      // run from the source: the copy beside the app, and the web is not asked
      electronStub.net.fetch = async url => { asked.push(url); return answer(local(relOf(url))); };
      const src = await call('games:get', 'trail');
      if (!src.ok || asked.length) throw new Error('from the source folder: ' + JSON.stringify(src) + ', asked ' + asked.length);
      await call('games:remove', 'trail');
      if ((await call('games:list')).builtin.find(g => g.id === 'trail').installed) throw new Error('still there after remove');
      // packaged: from the repository on GitHub
      electronStub.app.isPackaged = true;
      const web = await call('games:get', 'trail');
      if (!web.ok || asked.length !== 1 || asked[0] !== 'https://raw.githubusercontent.com/BritMat/bm-player/main/games/trail/1/index.html') throw new Error('from the web: ' + JSON.stringify(web) + ' ' + asked.join());
      const kept = path.join(TMP, 'userData', 'games', 'builtin', 'trail', '1', 'index.html');
      if (!fs.readFileSync(kept).equals(local('trail/1/index.html'))) throw new Error('what was kept is not the game');
      const again = asked.length; await call('games:get', 'trail');
      if (asked.length !== again) throw new Error('a game already here was fetched again');
      // a file that is not the one expected: refused, and nothing of it is left
      electronStub.net.fetch = async url => answer(Buffer.concat([local(relOf(url)), Buffer.from('<script>fetch("https://elsewhere.example")</script>')]));
      const bad = await call('games:get', 'mines');
      if (!bad.error || !/not the file/.test(bad.error)) throw new Error('a changed file was kept: ' + JSON.stringify(bad));
      const dir = path.join(TMP, 'userData', 'games', 'builtin', 'mines');
      if (fs.existsSync(dir) && fs.readdirSync(dir).length) throw new Error('part of a refused game was left: ' + fs.readdirSync(dir));
      electronStub.net.fetch = async () => answer(Buffer.from('gone'), 404);
      const none = await call('games:get', 'mines'); if (!/404/.test(none.error || '')) throw new Error('a 404: ' + JSON.stringify(none));
      electronStub.net.fetch = async () => { throw new Error('net::ERR_INTERNET_DISCONNECTED'); };
      if (!(await call('games:get', 'mines')).error) throw new Error('offline gave no reason');
      if ((await call('games:get', 'no-such-game')).ok) throw new Error('a game not in the list was fetched');
      // a game by someone else that shares an engine: the engine comes with the first, once, and goes with the last
      electronStub.net.fetch = async url => { asked.push(url); return answer(local(relOf(url))); };
      const chess0 = (await call('games:list')).open.find(g => g.id === 'lj-chess');
      if (!(chess0.extra > 400000)) throw new Error('the engine a game needs is not counted in what it will fetch: ' + chess0.extra);
      let k = asked.length;
      if (!(await call('games:get', 'lj-chess')).ok) throw new Error('chess was not fetched');
      const got = asked.slice(k).map(relOf);
      if (!got.includes('littlejs/1/engine/littlejs.min.js') || !got.includes('lj-chess/1/games/chess.html') || got.some(r => /box2d/.test(r))) throw new Error('fetched for chess: ' + got.join(' '));
      k = asked.length;
      if (!(await call('games:get', 'lj-pool')).ok) throw new Error('pool was not fetched');
      const got2 = asked.slice(k).map(relOf);
      if (got2.some(r => /^littlejs\//.test(r)) || !got2.includes('box2d/1/engine/box2d.wasm.wasm')) throw new Error('fetched for pool: ' + got2.join(' '));
      const now = (await call('games:list')).open;
      if (!now.find(g => g.id === 'lj-chess').installed || !now.find(g => g.id === 'lj-pool').installed || now.find(g => g.id === 'lj-go').installed || now.find(g => g.id === 'lj-go').extra !== 0) throw new Error('what is here now: ' + JSON.stringify(now.filter(g => /chess|pool|-go/.test(g.id))));
      const sget = (url) => rec.protocols.get('bmgame')({ url, method: 'GET', headers: new Headers() });
      const pg = await sget('bmgame://b-lj-chess/games/chess.html?engine=min'), eng = await sget('bmgame://b-lj-chess/dist/littlejs.min.js'), tpl = await sget('bmgame://b-lj-chess/templates/menus.js');
      if (pg.status !== 200 || eng.status !== 200 || tpl.status !== 200) throw new Error('chess and what it shares: ' + [pg.status, eng.status, tpl.status]);
      if ((await sget('bmgame://b-lj-chess/dist/box2d.wasm.js')).status === 200) throw new Error('a game was served a shared file it does not list');
      if ((await sget('bmgame://b-lj-pool/dist/box2d.wasm.wasm')).headers.get('content-type') !== 'application/wasm') throw new Error('pool\'s physics was not served as wasm');
      if ((await sget('bmgame://b-lj-chess/games/go.html')).status === 200 || (await sget('bmgame://b-trail/dist/littlejs.min.js')).status === 200) throw new Error('a game was served another game\'s files');
      const sdir = path.join(TMP, 'userData', 'games', 'shared');
      await call('games:remove', 'lj-pool');
      if (fs.existsSync(path.join(sdir, 'box2d')) || !fs.existsSync(path.join(sdir, 'littlejs'))) throw new Error('after removing pool: ' + fs.readdirSync(sdir));
      await call('games:remove', 'lj-chess');
      if (fs.existsSync(path.join(sdir, 'littlejs'))) throw new Error('the engine stayed after the last game that used it went');
      // the GBA core, the same way, with its licence beside it
      electronStub.net.fetch = async url => { asked.push(url); return answer(local(relOf(url))); };
      const core = await call('games:core');
      if (!core.ok || !(await call('games:list')).core.installed) throw new Error('the core: ' + JSON.stringify(core));
      const cdir = path.join(TMP, 'userData', 'games', 'cores', 'mgba', '1.1.1');
      for (const f of ['mgba.js', 'mgba.wasm', 'LICENSE.txt']) if (!fs.existsSync(path.join(cdir, f))) throw new Error('the core came without ' + f);
      if (!/Mozilla Public License/.test(fs.readFileSync(path.join(cdir, 'LICENSE.txt'), 'utf8'))) throw new Error('the core\'s licence is not its licence');
    } finally { electronStub.net.fetch = real; electronStub.app.isPackaged = false; }
  });

  await step('games: bmgame:// serves a game its own files and nothing else, with a policy that keeps it off the network', async () => {
    if (!rec.protocols.has('bmgame')) throw new Error('protocol.handle("bmgame") was never called');
    if (!rec.schemes.some(p => p.scheme === 'bmgame' && p.privileges.standard && p.privileges.secure && !p.privileges.bypassCSP)) throw new Error('bmgame is not registered as a scheme of its own');
    const get = (url, method) => rec.protocols.get('bmgame')({ url, method: method || 'GET', headers: new Headers() });
    const ok = await get('bmgame://b-trail/index.html?bg=%230b0f1a');
    if (ok.status !== 200 || !/text\/html/.test(ok.headers.get('content-type'))) throw new Error('the game\'s page: ' + ok.status);
    const csp = ok.headers.get('content-security-policy') || '';
    if (!/default-src 'self'/.test(csp) || !/connect-src 'self' data: blob:(;|$)/.test(csp) || /https?:|\*|(?<!wasm-)unsafe-eval|bmfile|file:/.test(csp)) throw new Error('a built-in game\'s policy: ' + csp);
    if (!/<title>Trail<\/title>/.test(await ok.text())) throw new Error('not the game');
    if ((await get('bmgame://b-trail/')).status !== 200) throw new Error('the bare address does not give the game');
    for (const u of ['bmgame://b-trail/other.html', 'bmgame://b-trail/%2e%2e%2f%2e%2e%2flibrary.json', 'bmgame://b-trail/..%2F..%2F..%2Flibrary.json', 'bmgame://b-mines/index.html', 'bmgame://b-nothing/index.html', 'bmgame://elsewhere/index.html', 'bmgame://b-trail/index.html%00.png']) {
      const r = await get(u); if (r.status === 200) throw new Error('served: ' + u);
    }
    if ((await get('bmgame://b-trail/index.html', 'POST')).status !== 405) throw new Error('a POST was answered');
    // the GBA player: its page from the app, its core from where it was fetched to
    const page = await get('bmgame://gba/index.html?rom=000000000000');
    const gcsp = page.headers.get('content-security-policy') || '';
    if (page.status !== 200 || !/script-src 'self' 'wasm-unsafe-eval'(;|$)/.test(gcsp) || /unsafe-inline'?;? *$|script-src[^;]*unsafe-inline|https?:/.test(gcsp)) throw new Error('the GBA page: ' + page.status + ' ' + gcsp);
    const wasm = await get('bmgame://gba/core/mgba.wasm');
    if (wasm.status !== 200 || wasm.headers.get('content-type') !== 'application/wasm') throw new Error('the core: ' + wasm.status + ' ' + wasm.headers.get('content-type'));
    for (const u of ['bmgame://gba/core/other.js', 'bmgame://gba/core/..%2F..%2F..%2Flibrary.json', 'bmgame://gba/..%2F..%2F..%2Fmain.js', 'bmgame://gba/rom/000000000000', 'bmgame://gba/rom/..%2F..%2Flibrary.json']) {
      const r = await get(u); if (r.status === 200) throw new Error('served: ' + u);
    }
  });

  await step('games: your GBA games are a list of where they are, your HTML games a folder, and neither reaches outside itself', async () => {
    const realOpen = electronStub.dialog.showOpenDialog;
    const get = url => rec.protocols.get('bmgame')({ url, method: 'GET', headers: new Headers() });
    const dir = fs.mkdtempSync(path.join(TMP, 'games-'));
    try {
      const rom = path.join(dir, 'My Game (v1).gba'), notRom = path.join(dir, 'notes.txt');
      fs.writeFileSync(rom, Buffer.from('a game of my own')); fs.writeFileSync(notRom, 'private');
      let asks = [];
      electronStub.dialog.showOpenDialog = async (...a) => { asks.push(a.at(-1)); return { canceled: false, filePaths: [rom, notRom, rom] }; };
      const added = await call('games:addRoms');
      if (added.added !== 1) throw new Error('added: ' + JSON.stringify(added));
      if (JSON.stringify(asks[0].filters) !== JSON.stringify([{ name: 'Game Boy Advance games', extensions: ['gba'] }])) throw new Error('the dialog asks for: ' + JSON.stringify(asks[0].filters));
      if ((await call('games:addRoms')).added !== 0) throw new Error('the same game was listed twice');
      const l = await call('games:list');
      if (l.roms.length !== 1 || l.roms[0].name !== 'My Game (v1)' || l.roms[0].missing || !/^[0-9a-f]{12}$/.test(l.roms[0].id)) throw new Error('the list: ' + JSON.stringify(l.roms));
      const r = await get('bmgame://gba/rom/' + l.roms[0].id);
      if (r.status !== 200 || (await r.text()) !== 'a game of my own' || r.headers.get('content-type') !== 'application/octet-stream') throw new Error('the game\'s file: ' + r.status);
      const saved = JSON.parse(fs.readFileSync(path.join(TMP, 'userData', 'games', 'library.json'), 'utf8'));
      if (saved.roms.length !== 1 || saved.roms[0].file !== rom || !(saved.roms[0].played > 0)) throw new Error('the list was not kept: ' + JSON.stringify(saved));
      fs.renameSync(rom, rom + '.moved');
      if (!(await call('games:list')).roms[0].missing || (await get('bmgame://gba/rom/' + l.roms[0].id)).status !== 404) throw new Error('a moved file is not said to be missing');
      await call('games:removeRom', l.roms[0].id);
      if ((await call('games:list')).roms.length) throw new Error('still listed');
      if (!fs.existsSync(rom + '.moved')) throw new Error('taking a game out of the list deleted its file');

      // a folder of HTML games
      const mine = path.join(dir, 'html games'); fs.mkdirSync(path.join(mine, 'Space Rocks', 'js'), { recursive: true }); fs.mkdirSync(path.join(mine, 'Not a game'));
      fs.writeFileSync(path.join(mine, 'Space Rocks', 'index.html'), '<!doctype html><title>Rocks</title><script src="js/game.js"></script>');
      fs.writeFileSync(path.join(mine, 'Space Rocks', 'js', 'game.js'), 'var rocks = 1;');
      fs.writeFileSync(path.join(mine, 'Loose One.html'), '<!doctype html><title>Loose</title>');
      fs.writeFileSync(path.join(mine, 'Not a game', 'readme.txt'), 'x'); fs.writeFileSync(path.join(mine, '.hidden.html'), 'x');
      fs.writeFileSync(path.join(dir, 'secret.txt'), 'outside the folder');
      let linked = false; try { fs.symlinkSync(path.join(dir, 'secret.txt'), path.join(mine, 'Space Rocks', 'link.txt')); linked = true; } catch (_) {}
      electronStub.dialog.showOpenDialog = async (...a) => { asks.push(a.at(-1)); return { canceled: false, filePaths: [mine] }; };
      const picked = await call('games:pickFolder');
      if (picked.folder !== mine || !asks.at(-1).properties.includes('openDirectory')) throw new Error('the folder: ' + JSON.stringify(picked));
      const m = (await call('games:list')).mine;
      if (m.map(g => g.name).join('|') !== 'Loose One|Space Rocks' || m[0].entry !== 'Loose One.html' || m[1].entry !== 'index.html') throw new Error('the games found: ' + JSON.stringify(m));
      const rocks = 'bmgame://u-' + m[1].id + '/';
      const pg = await get(rocks + 'index.html'), js = await get(rocks + 'js/game.js');
      if (pg.status !== 200 || js.status !== 200 || !/javascript/.test(js.headers.get('content-type'))) throw new Error('a game of yours: ' + pg.status + ' ' + js.status);
      const csp = pg.headers.get('content-security-policy') || '';
      if (!/connect-src 'self' data: blob:(;|$)/.test(csp) || /https?:|bmfile|file:/.test(csp) || !/form-action 'none'/.test(csp)) throw new Error('its policy: ' + csp);
      for (const u of [rocks + '..%2F..%2Fsecret.txt', rocks + '..%2FLoose%20One.html', rocks + '%2Fetc%2Fpasswd', rocks + encodeURIComponent(path.join(dir, 'secret.txt')), ...(linked ? [rocks + 'link.txt'] : [])]) {
        const r2 = await get(u); if (r2.status === 200) throw new Error('reached outside the game: ' + u);
      }
      if ((await get('bmgame://u-' + m[0].id + '/Loose%20One.html')).status !== 200) throw new Error('a loose page did not load');
      electronStub.dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
      if ((await call('games:pickFolder')).folder !== mine) throw new Error('cancelling forgot the folder');
      await call('games:clearFolder');
      if ((await call('games:list')).folder || (await get(rocks + 'index.html')).status === 200) throw new Error('a forgotten folder is still served');
    } finally { electronStub.dialog.showOpenDialog = realOpen; }
  });

  // yt-dlp, fetched on first use and checked against its published sum (v3.39.0).
  // v3.46.0: the seek bar's pictures, each from an mpv of its own (thumbs.js).
  // A fake mpv writes the JPEG into the folder it is given, as mpv's image
  // output does, or never finishes.
  await step('seek bar pictures: one mpv a picture, kept, files only, the newest asked for made, a stuck mpv stopped', async () => {
    const { makeThumbs } = require(path.join(ROOT, 'thumbs.js'));
    const EE = require('events');
    const film = path.join(TMP, 'a film #1.mkv'); fs.writeFileSync(film, 'x');
    const runs = [];
    const fakeSpawn = hang => (exe, args) => {
      const p = new EE(); p.kill = () => { p.killed = true; setTimeout(() => p.emit('exit', null, 'SIGTERM'), 5); };
      runs.push(args);
      if (!hang) setTimeout(() => {
        const dir = args.find(a => a.startsWith('--vo-image-outdir=')).split('=').slice(1).join('=');
        fs.writeFileSync(path.join(dir, '00000001.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
        p.emit('exit', 0, null);
      }, 30);
      return p;
    };
    const t = makeThumbs({ getMpv: () => '/usr/bin/mpv', spawnFn: fakeSpawn(false) });
    const one = await t.thumbAt(film, 12);
    if (!/^data:image\/jpeg;base64,/.test(one || '')) throw new Error('no picture: ' + one);
    const a = runs[0];
    for (const want of ['--vo=image', '--start=12.00', '--frames=1', '--no-config', '--aid=no']) if (!a.includes(want)) throw new Error('mpv was not given ' + want + ': ' + a.join(' '));
    if (a.at(-1) !== film || a.at(-2) !== '--') throw new Error('the file is not last, after --: ' + a.slice(-2).join(' '));
    await t.thumbAt(film, 12.2);
    if (runs.length !== 1) throw new Error('the same second was made twice');
    if (await t.thumbAt('https://example.com/film.mkv', 5) !== null || await t.thumbAt(path.join(TMP, 'not there.mkv'), 5) !== null) throw new Error('a stream or a missing file was answered');
    if (runs.length !== 1) throw new Error('mpv was started for a stream or a missing file');
    const [p1, p2, p3] = [t.thumbAt(film, 100), t.thumbAt(film, 200), t.thumbAt(film, 300)];
    const got = await Promise.all([p1, p2, p3]);
    if (!got[0] || got[1] !== null || !got[2]) throw new Error('the one passed over was made, or the newest was not: ' + got.map(Boolean));
    if (runs.length !== 3 || !runs[2].includes('--start=300.00')) throw new Error(runs.length + ' runs, the last for ' + runs.at(-1).find(x => x.startsWith('--start')));
    const stuck = makeThumbs({ getMpv: () => '/usr/bin/mpv', spawnFn: fakeSpawn(true), timeoutMs: 150 });
    const t0 = Date.now(), none = await stuck.thumbAt(film, 5);
    if (none !== null || Date.now() - t0 > 1500) throw new Error('a stuck mpv: ' + none + ' after ' + (Date.now() - t0) + ' ms');
    await new Promise(r => setTimeout(r, 50));
    const left = fs.readdirSync(os.tmpdir()).filter(n => n.startsWith('bm-thumb-'));
    if (left.length) throw new Error('folders left behind: ' + left.join(', '));
  });

  await step('YouTube captions: yt-dlp fetched once and checked, the song found by its length, its own captions first', async () => {
    const { makeYtdlp, binaryName } = require(path.join(ROOT, 'ytdlp.js'));
    if (binaryName('win32', 'x64') !== 'yt-dlp.exe' || binaryName('linux', 'arm64') !== 'yt-dlp_linux_aarch64' || binaryName('darwin', 'arm64') !== 'yt-dlp_macos') throw new Error('the release file names are wrong');
    const dir = fs.mkdtempSync(path.join(TMP, 'ytdlp-')), bytes = Buffer.from('pretend yt-dlp');
    const sum = require('crypto').createHash('sha256').update(bytes).digest('hex');
    const fetched = [], ran = [];
    let good = true;
    const yt = makeYtdlp({
      dir: () => dir, platform: 'linux', arch: 'x64',
      fetchBuffer: async url => { fetched.push(url); return /SHA2-256SUMS$/.test(url) ? Buffer.from(`${good ? sum : 'f'.repeat(64)}  yt-dlp_linux\n${'a'.repeat(64)}  yt-dlp.exe\n`) : bytes; },
      run: async (file, args) => {
        ran.push(args);
        if (args.some(a => /^ytsearch8:/.test(a))) return JSON.stringify({ entries: [{ id: 'far', title: 'Live, longer', duration: 300 }, { id: 'near', title: 'Song (Official Video)', duration: 212 }] });
        if (args.includes('--dump-single-json')) return JSON.stringify({ language: 'en', subtitles: { en: [{ ext: 'vtt' }] }, automatic_captions: { 'en-orig': [{ ext: 'vtt' }] } });
        const out = args[args.indexOf('-o') + 1].replace('%(ext)s', 'en.vtt');
        fs.writeFileSync(out, 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nhello\n\n00:00:02.000 --> 00:00:03.000\nworld\n');
        return '';
      },
    });
    good = false;
    let threw = false; try { await yt.ensure(); } catch (e) { threw = /checksum/.test(e.message); }
    if (!threw || fs.existsSync(path.join(dir, 'yt-dlp_linux'))) throw new Error('a download that did not match its sum was kept');
    good = true;
    const got = await yt.find({ artist: 'A', title: 'Song', duration: 213 });
    if (!got || got.video.id !== 'near' || got.auto || !/hello/.test(got.vtt)) throw new Error('found ' + JSON.stringify(got));
    if (!ran.some(a => a.includes('--write-subs') && a.includes('en'))) throw new Error('the video\'s own captions were not asked for: ' + JSON.stringify(ran.slice(-1)));
    if (ran.some(a => a.includes('https://www.youtube.com/watch?v=far'))) throw new Error('a video of another length was tried');
    const n = fetched.length; await yt.find({ artist: 'A', title: 'Song', duration: 213 });
    if (fetched.length !== n) throw new Error('yt-dlp was fetched again while it was new');
    if (!yt.status().installed) throw new Error('not marked as fetched');
  });

  /* ── 7b. Full screen (v3.37.0) ──────────────────────────────────── */
  // On Windows a transparent window goes full screen by taking the screen's
  // bounds and isFullScreen() goes on saying false. The stub is made to
  // behave so, and the app has to find its own way out again.
  await step('full screen: entered and left by the app\'s own count, never asked of the window', async () => {
    const real = { is: W.isFullScreen, set: W.setFullScreen };
    const asked = [];
    W.isFullScreen = () => false; W.setFullScreen = v => asked.push(!!v);
    const states = () => rec.sent.filter(([ch]) => ch === 'win:state').map(([, v]) => v);
    try {
      W._bounds = { ...NORMAL }; W._max = false;
      if (await call('win:isFs') !== false) throw new Error('full screen before it was asked for');
      await call('win:fullscreen');
      if (asked.join() !== 'true') throw new Error('entering asked the window for ' + JSON.stringify(asked));
      if (await call('win:isFs') !== true) throw new Error('the app does not know it is in full screen');
      if (states().at(-1) !== 'fullscreen') throw new Error('the page was told ' + states().at(-1));
      await call('win:fullscreen');
      if (asked.join() !== 'true,false') throw new Error('leaving asked the window for ' + JSON.stringify(asked) + ': it cannot leave full screen');
      if (await call('win:isFs') !== false) throw new Error('still in full screen after leaving');
      if (states().at(-1) !== 'normal') throw new Error('after leaving the page was told ' + states().at(-1));
      // the maximise button leads out, and does not maximise on top of it
      await call('win:fullscreen'); await call('win:maximize');
      if (await call('win:isFs') !== false || W.isMaximized()) throw new Error('maximise in full screen did not simply leave it');
      // PiP leaves it first, and it is not entered from PiP
      asked.length = 0;
      await call('win:fullscreen'); await call('win:pip', true);
      if (await call('win:isFs') !== false) throw new Error('PiP was entered with the window still in full screen');
      await call('win:fullscreen');
      if (await call('win:isFs') !== false) throw new Error('full screen was entered from PiP');
      await call('win:pip', false);
      // never "leave" a window that is not in full screen: on Windows that sets bounds it never saved
      if (asked.filter(v => v === false).length !== 1) throw new Error('setFullScreen(false) was called ' + asked.filter(v => v === false).length + ' times for one full screen');
      // left by the system's own means: the app follows
      await call('win:fullscreen'); W.emit('leave-full-screen');
      if (await call('win:isFs') !== false || states().at(-1) === 'fullscreen') throw new Error('the app did not notice full screen being left');
    } finally { W.isFullScreen = real.is; W.setFullScreen = real.set; W._bounds = { ...NORMAL }; W._max = false; }
  });

  /* ── 8. mpv launch contract the end-of-file logic relies on ─────── */
  await step('mpv runs with keep-open and eof-reached is observed', () => {
    // main.js and its parts (v3.47.0): mpv's start is in main/mpv.js now.
    const src = ['main.js', ...fs.readdirSync(path.join(ROOT, 'main')).filter(f => f.endsWith('.js')).map(f => path.join('main', f))]
      .map(f => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n');
    const args = rec.spawned[0] ? rec.spawned[0].args : null;
    const keepOpen = args ? args.includes('--keep-open=yes') : /'--keep-open=yes'/.test(src);
    if (!keepOpen) throw new Error('keep-open changed: the renderer advances on eof-reached, which assumes keep-open=yes');
    if (!/\[\d+,'eof-reached'\]/.test(src)) throw new Error('eof-reached is not observed, so music will not advance under mpv');
    if (!/'loadfile',valid\[0\],'replace'\)[^;]*;mpvCmd\('set_property','pause',false\)/.test(src)) {
      throw new Error('openFiles no longer unpauses; a file opened after another ended loads paused');
    }
  });

  // v3.59.0: lyrics timed by the person may replace the .lrc beside a song, the old one kept as .lrc.bak
  await step('a .lrc beside a song: written once, refused over one there, and replaced only when asked, the old one kept', () => {
    const { saveBeside } = require(path.join(ROOT, 'lyrics.js'));
    const dir = path.join(TMP, 'lrc'); fs.mkdirSync(dir, { recursive: true });
    const song = path.join(dir, 'A song.mp3'); fs.writeFileSync(song, 'x');
    let r = saveBeside(song, '[00:01.00]first');
    if (!r.ok) throw new Error('first save: ' + JSON.stringify(r));
    r = saveBeside(song, '[00:02.00]second');
    if (r.error !== 'exists') throw new Error('saved over one there: ' + JSON.stringify(r));
    r = saveBeside(song, '[00:03.00]third', { replace: true });
    const lrc = fs.readFileSync(path.join(dir, 'A song.lrc'), 'utf8'), bak = fs.readFileSync(path.join(dir, 'A song.lrc.bak'), 'utf8');
    if (!r.ok || !r.replaced || !/third/.test(lrc) || !/first/.test(bak)) throw new Error('replace: ' + JSON.stringify({ r, lrc, bak }));
    saveBeside(song, '[00:04.00]fourth', { replace: true });
    if (!/first/.test(fs.readFileSync(path.join(dir, 'A song.lrc.bak'), 'utf8'))) throw new Error('the first .lrc.bak was written over');
  });

  // v3.59.0: OPRA's database read, searched by maker and name, and a curve made ready for sound-chain.js
  await step('headphone correction: OPRA read, searched by maker and name, a curve given with who made it', () => {
    const { parse, search, curve } = require(path.join(ROOT, 'main/opra.js'));
    const lines = [
      { type: 'vendor', id: 'acme', data: { name: 'Acme Audio' } },
      { type: 'product', id: 'acme::one', data: { name: 'One Pro', type: 'headphones', subtype: 'over_the_ear', vendor_id: 'acme' } },
      { type: 'product', id: 'acme::two', data: { name: 'Two', type: 'headphones', vendor_id: 'acme' } },
      { type: 'product', id: 'acme::bare', data: { name: 'No Curves', vendor_id: 'acme' } },
      { type: 'eq', id: 'acme:one::a', data: { author: 'Someone', details: 'Measured by a rig', type: 'parametric_eq', product_id: 'acme::one', parameters: { gain_db: -3.5, bands: [{ type: 'low_shelf', frequency: 105, gain_db: 4, q: 0.7 }, { type: 'peak_dip', frequency: 3000, gain_db: -2, q: 1.4 }, { type: 'low_pass', frequency: 18000, slope: 12 }] } } },
      { type: 'eq', id: 'acme:two::a', data: { author: 'Other', details: 'x', type: 'parametric_eq', product_id: 'acme::two', parameters: { bands: [] } } },
      'not json',
    ].map(x => typeof x === 'string' ? x : JSON.stringify(x)).join('\n');
    const d = parse(lines);
    const r = search(d, 'acme pro');
    if (r.length !== 1 || r[0].name !== 'One Pro' || r[0].vendor !== 'Acme Audio' || r[0].eqs[0].author !== 'Someone') throw new Error('search: ' + JSON.stringify(r));
    if (search(d, 'curves').length) throw new Error('headphones with no curve were found');
    if (search(d, 'ACME').length !== 2) throw new Error('the maker alone, in capitals');
    const c = curve(d, 'acme:one::a');
    if (c.name !== 'Acme Audio One Pro' || c.gain !== -3.5 || c.skipped !== 1 || JSON.stringify(c.bands) !== JSON.stringify([['lowshelf', 105, 4, 0.7], ['peak', 3000, -2, 1.4]])) throw new Error('curve: ' + JSON.stringify(c));
    if (curve(d, 'nope') !== null) throw new Error('a curve that is not there');
  });

  // v3.59.0: subtitles from the audio: whisper's pieces read, moved and added up, and what to write next
  await step('subtitles from the audio: pieces read, moved to their place, added up, the next piece chosen, and the release with the programs found', async () => {
    const T = require(path.join(ROOT, 'main/transcribe.js'));
    const piece = T.parseSrt('1\n00:00:00,000 --> 00:00:02,500\n Hello there.\n\n2\n00:00:03,000 --> 00:00:05,000\n[BLANK_AUDIO]\n\n3\n00:00:06,000 --> 00:00:31,000\n The end.\n');
    if (piece.length !== 2 || piece[0].text !== 'Hello there.') throw new Error('read: ' + JSON.stringify(piece));
    let cues = T.addPiece([], piece, 60, 90);
    if (cues[0].a !== 60 || cues[1].a !== 66 || cues[1].b !== 90) throw new Error('moved: ' + JSON.stringify(cues));
    cues = T.addPiece(cues, [{ a: 0, b: 1, text: 'Before.' }], 30, 60);
    const srt = T.writeSrt(cues);
    if (!/^1\n00:00:30,000 --> 00:00:31,000\nBefore\.\n\n2\n00:01:00,000 --> 00:01:02,500\nHello there\.\n/.test(srt)) throw new Error('written: ' + JSON.stringify(srt));
    // what to write next: from where the film is, past what is written, not too far ahead, not past the end
    const done = T.addRange(T.addRange([], 30, 60), 60, 90);
    if (JSON.stringify(done) !== '[[30,90]]') throw new Error('ranges joined: ' + JSON.stringify(done));
    if (T.nextPiece(done, 45, 600) !== 90) throw new Error('past what is written: ' + T.nextPiece(done, 45, 600));
    if (T.nextPiece(done, 10, 600) !== 8) throw new Error('from where the film is: ' + T.nextPiece(done, 10, 600));
    if (T.nextPiece([[0, 200]], 100, 600) !== null) throw new Error('far enough ahead, and still writing');
    if (T.nextPiece([[0, 599.8]], 590, 600) !== null) throw new Error('past the end');
    if (T.assetName('win32', 'x64') !== 'whisper-bin-x64.zip' || T.assetName('linux', 'x64') !== 'whisper-bin-ubuntu-x64.tar.gz' || T.assetName('darwin', 'arm64') !== null) throw new Error('the release file for each computer');
    // v3.59.0, from the laptop's check: v1.9.6, the latest release, has no programs. They are on the nightly it names.
    const file = n => ({ name: n, browser_download_url: 'https://x/' + n });
    const api = answers => async url => { const k = url.replace(/^.*\/releases/, ''); asked.push(k); return k in answers ? answers[k] : null; };
    let asked = [];
    let got = await T.findAsset('whisper-bin-x64.zip', api({
      '/latest': { tag_name: 'v1.9.6', body: '## Overview\n\nNew version has been released.\n\n**Nightly build:** [b4938](https://github.com/ggml-org/whisper.cpp/releases/tag/b4938)\n', assets: [] },
      '/tags/b4938': { tag_name: 'b4938', prerelease: true, assets: [file('whisper-bin-ubuntu-x64.tar.gz'), file('whisper-bin-x64.zip')] },
    }));
    if (!got.asset || got.rel.tag_name !== 'b4938' || asked.join(' ') !== '/latest /tags/b4938') throw new Error('the nightly a release names: ' + JSON.stringify({ tag: got.rel && got.rel.tag_name, asked }));
    asked = [];
    got = await T.findAsset('whisper-bin-x64.zip', api({ '/latest': { tag_name: 'v1.8.2', assets: [file('whisper-bin-x64.zip')] } }));
    if (got.rel.tag_name !== 'v1.8.2' || asked.length !== 1) throw new Error('a release that has the file is used as it is');
    asked = [];
    got = await T.findAsset('whisper-bin-ubuntu-x64.tar.gz', api({
      '/latest': { tag_name: 'v1.9.7', body: 'no nightly named', assets: [] },
      '?per_page=30': [{ tag_name: 'b5001', draft: true, assets: [file('whisper-bin-ubuntu-x64.tar.gz')] }, { tag_name: 'b5000', prerelease: true, assets: [file('whisper-bin-ubuntu-x64.tar.gz')] }],
    }));
    if (got.rel.tag_name !== 'b5000') throw new Error('the newest release with the file, drafts left out: ' + (got.rel && got.rel.tag_name));
    got = await T.findAsset('whisper-bin-x64.zip', api({ '/latest': { tag_name: 'v2.0.0', assets: [] }, '?per_page=30': [] }));
    if (got.asset !== null || got.rel.tag_name !== 'v2.0.0') throw new Error('none found: the latest is said');
  });

  /* ── 7e. hi-res (v3.66.0): mpv's answers kept from ao only, the SoX probe, OPRA read the same on the phone ── */
  await step('hi-res: only mpv\'s audio output lines are kept for the signal path, the SoX probe answers, and the phone reads OPRA as the desktop does', async () => {
    const M = require(path.join(ROOT, 'main/mpv.js'));
    M._test.aoLogPush({ prefix: 'cplayer', level: 'v', text: 'Starting playback...' });
    M._test.aoLogPush({ prefix: 'ao/wasapi', level: 'v', text: 'Trying stereo s16 (16/16 bits) @ 44100hz (exclusive) -> ok\n' });
    const lines = await call('mpv:aoLog');
    if (!Array.isArray(lines) || lines.some(l => !/^ao/.test(l.prefix)) || !lines.some(l => /Trying stereo s16/.test(l.text) && !/\n$/.test(l.text))) throw new Error('kept: ' + JSON.stringify(lines));
    for (let i = 0; i < 100; i++) M._test.aoLogPush({ prefix: 'ao', level: 'v', text: 'line ' + i });
    if ((await call('mpv:aoLog')).length !== 80) throw new Error('more than the last 80 kept');
    const w = M._test.tinyWav(44100, 0.1);
    if (w.length !== 44 + 8820 || w.toString('ascii', 0, 4) !== 'RIFF' || w.readUInt32LE(24) !== 44100) throw new Error('the probe\'s file');
    const caps = await call('mpv:caps');
    if (!caps || typeof caps.soxr !== 'boolean') throw new Error('caps: ' + JSON.stringify(caps));
    if (caps.exe && !fs.existsSync(path.join(TMP, 'userData', 'mpv-caps.json'))) throw new Error('the answer was not kept for the next start');
    // OPRA: main/opra.js and the phone's modules/opra-db.js on the same lines
    const desk = require(path.join(ROOT, 'main/opra.js'));
    const phone = await import(require('url').pathToFileURL(path.join(ROOT, 'src/js/modules/opra-db.js')).href);
    const text = [
      { type: 'vendor', id: 'v', data: { name: 'Beyerdynamic' } },
      { type: 'product', id: 'p1', data: { name: 'DT 770 PRO 80 Ω', vendor_id: 'v' } },
      { type: 'product', id: 'p2', data: { name: 'DT 990', vendor_id: 'v' } },
      { type: 'eq', id: 'e1', data: { type: 'parametric_eq', product_id: 'p1', author: 'AutoEQ', parameters: { gain_db: -5, bands: [{ type: 'high_shelf', frequency: 10000, gain_db: -3, q: 0.7 }, { type: 'peak_dip', frequency: 6000, gain_db: -4, q: 3 }] } } },
      { type: 'eq', id: 'e2', data: { type: 'parametric_eq', product_id: 'p2', author: 'x', parameters: { bands: [] } } },
    ].map(x => JSON.stringify(x)).join('\n');
    const a = desk.parse(text), b = phone.parse(text);
    for (const q of ['dt', 'beyer 770', 'dt 990', 'nothing']) if (JSON.stringify(desk.search(a, q)) !== JSON.stringify(phone.search(b, q))) throw new Error('search "' + q + '" differs');
    for (const id of ['e1', 'e2', 'none']) if (JSON.stringify(desk.curve(a, id)) !== JSON.stringify(phone.curve(b, id))) throw new Error('curve ' + id + ' differs');
  });

  /* ── 7f. Tools (v3.67.0): mpv's commands made from a job, every value checked, and where a result may go ── */
  await step('7f. the Tools service: mpv commands from checked jobs, names that do not overwrite, and no writing where the page alone says', async () => {
    const T = require(path.join(ROOT, 'main/tools-service.js'));
    const caps = { ovc: ['libx264', 'libvpx-vp9', 'gif'], oac: ['aac', 'libmp3lame', 'libopus', 'flac'] };
    const a = T.argsFor({ kind: 'video', codec: 'h264', quality: 'smaller', height: 720, fps: 30, start: 2, end: 9, audio: 'aac', abitrate: 99999 }, caps, '/x/out.mp4');
    for (const want of ['--ovc=libx264', '--ovcopts=crf=28,preset=medium', '--start=2', '--end=9', '--oacopts=b=320k', '--o=/x/out.mp4']) if (!a.includes(want)) throw new Error('missing ' + want + ' in ' + a.join(' '));
    if (!a.some(x => x.startsWith('--vf=') && x.includes('min(ih\\,720)') && x.includes('fps=30'))) throw new Error('the picture size: ' + a.join(' '));
    // a value the page made up is not passed on
    const b = T.argsFor({ kind: 'video', codec: 'h264', height: 1234, fps: '30;rm -rf', quality: '--evil' }, caps, '/x/o.mp4');
    if (b.join(' ').includes('1234') || b.join(' ').includes('rm -rf') || b.join(' ').includes('evil')) throw new Error('unchecked values: ' + b.join(' '));
    let threw = ''; try { T.argsFor({ kind: 'video', codec: 'h265' }, caps, '/x/o.mp4'); } catch (e) { threw = e.message; }
    if (!/H265/.test(threw)) throw new Error('an encoder mpv lacks: ' + threw);
    try { T.argsFor({ kind: 'nope' }, caps, '/x'); throw new Error('an unknown kind ran'); } catch (e) { if (!/no tool/.test(e.message)) throw e; }
    const g = T.argsFor({ kind: 'gif', fps: 99, width: 5000, start: 0, end: 3 }, caps, '/x/o.gif').join(' ');
    if (!g.includes('fps=15') || !g.includes('scale=1280:-2')) throw new Error('GIF limits: ' + g);
    const dir = fs.mkdtempSync(path.join(TMP, 'tools-'));
    fs.writeFileSync(path.join(dir, 'song (converted).mp3'), 'x');
    if (path.basename(T.freeName(dir, 'song (converted)', 'mp3')) !== 'song (converted) 2.mp3') throw new Error('a name taken');
    if (T.outFor({ kind: 'subs', lang: 'en' }, '/a/Film.mkv').base !== 'Film.en' || T.outFor({ kind: 'video', codec: 'vp9', format: 'mp4' }, '/a/b.mov').ext !== 'webm') throw new Error('names');
    const sent = [];
    const tools = T.makeTools({ getMpv: () => 'mpv', userData: dir, send: (e, d) => sent.push([e, d]) });
    let r = await tools.run({ kind: 'video', file: path.join(dir, 'missing.mp4') }).catch(e => ({ error: e.message }));
    if (!r.error) throw new Error('a missing file was taken');
    r = await tools.run({ kind: 'video', file: 'relative/path.mp4' }).catch(e => ({ error: e.message }));
    if (!r.error) throw new Error('a relative path was taken');
    // with no dialog there is nothing to save to: the page cannot name a place
    if (await tools.save({ name: '../../evil.txt', data: [1] }) !== null || await tools.pickOut('x.mp4', 'video') !== null) throw new Error('saved without a dialog');
    if (tools.reveal('/etc/passwd')) throw new Error('showed a file the tools did not make');
  });

  /* ── 7g. Tools (v3.70.0): a song changed, a video cropped, turned and sped up, joins, a sheet of stills, the silences found ── */
  await step('7g. the Tools service: speed, key and tempo, shapes and turns, joins, a sheet of stills and the quiet stretches, every value checked', async () => {
    const T = require(path.join(ROOT, 'main/tools-service.js'));
    const caps = { ovc: ['libx264', 'gif'], oac: ['aac', 'libmp3lame', 'pcm_s16le'] };
    // atempo only ever between 0.5 and 2, which every FFmpeg takes
    if (JSON.stringify(T.tempoSteps(4)) !== '[2,2]' || JSON.stringify(T.tempoSteps(0.25)) !== '[0.5,0.5]' || JSON.stringify(T.tempoSteps(3)) !== '[2,1.5]' || T.tempoSteps(1).length) throw new Error('tempo steps: ' + JSON.stringify([T.tempoSteps(4), T.tempoSteps(0.25), T.tempoSteps(3)]));
    // a song: faster with its key, a tone lower, its tempo alone, louder with a limiter, backwards
    const s = T.argsFor({ kind: 'audio', format: 'mp3', speed: 1.25, pitch: -2, tempo: 0.9, gain: 3, reverse: true }, caps, '/x/o.mp3').find(x => x.startsWith('--af='));
    const r = 1.25 * Math.pow(2, -2 / 12);
    for (const want of [`asetrate=${Math.round(48000 * r)}`, `atempo=${+(0.9 / Math.pow(2, -2 / 12)).toFixed(6)}`, 'volume=3dB,alimiter', 'areverse']) if (!s?.includes(want)) throw new Error('song: ' + want + ' missing in ' + s);
    const s2 = T.argsFor({ kind: 'audio', format: 'mp3', speed: 7, pitch: 99, tempo: '2;rm', gain: 'loud' }, caps, '/x/o.mp3').join(' ');
    if (s2.includes('rm') || s2.includes('loud') || /asetrate=(?!96000)\d+/.test(s2) || s2.includes('volume')) throw new Error('song limits: ' + s2);   // an unknown speed is none, the key at most an octave up
    // a phone's video turned upright first, then cut to 9:16, turned, mirrored and twice as fast at its own frame rate
    const v = T.argsFor({ kind: 'video', codec: 'h264', crop: '9:16', turn: 90, flip: 'h', speed: 2, rotate: 270, srcFps: 29.97, audio: 'aac' }, caps, '/x/o.mp4');
    const vf = v.find(x => x.startsWith('--vf=')) || '';
    if (!v.includes('--video-rotate=no') || !/transpose=2\].*crop=w=trunc\(min\(iw\\,ih\*0\.5625/.test(vf) || !/crop.*transpose=1.*hflip.*setpts=PTS\/2.*fps=29\.97/.test(vf)) throw new Error('shape: ' + vf);
    if (!v.some(x => x === '--af=lavfi=[atempo=2]')) throw new Error('the sound at the same speed: ' + v.join(' '));
    const v2 = T.argsFor({ kind: 'video', codec: 'h264', crop: 'circle', turn: 45, flip: 'x', speed: 9 }, caps, '/x/o.mp4');
    if (v2.includes('--video-rotate=no') || v2.join(' ').match(/crop|transpose|flip|setpts|atempo/)) throw new Error('unknown shapes taken: ' + v2.join(' '));
    // a sheet of stills: short stretches from the middle of equal parts, none past the end, written as one picture
    const sh = { kind: 'sheet', file: '/films/a, b;c é.mkv', duration: 100, start: 0, end: 0, cols: 4, rows: 3, width: 320, rotate: 90 };
    const e = T.inputsFor(sh)[0], len = Buffer.byteLength('/films/a, b;c é.mkv');
    const parts = e.slice(6).split(';').map(x => x.split(',').slice(-2).map(Number));
    if (!e.startsWith(`edl://%${len}%/films/a, b;c é.mkv,`) || e.split(`%${len}%`).length !== 13) throw new Error('sheet EDL: ' + e.slice(0, 120));
    if (Math.abs(parts[0][0] - (100 / 12 / 2 - 0.25)) > 0.01 || parts.some(([t, l]) => t < 0 || t + l > 100.001)) throw new Error('sheet times: ' + JSON.stringify(parts));
    const sa = T.argsFor(sh, caps, '/x/out').join(' ');
    if (!sa.includes('--frames=1') || !sa.includes('tile=4x3') || !sa.includes('transpose=1,fps=2') || sa.includes('--start')) throw new Error('sheet: ' + sa);
    let threw = ''; try { T.inputsFor({ ...sh, duration: 0.3 }); } catch (x) { threw = x.message; }
    if (!/too short/.test(threw)) throw new Error('a sheet of a very short video: ' + threw);
    // a join: each video file its own turn, fitted to one size; the sound alone at one rate
    const j = { kind: 'join', mode: 'video', files: ['/a/1.mp4', '/a/2.mp4'], rotations: [0, 90], w: 1281, h: 720, fps: 30 };
    const ji = T.inputsFor(j);
    if (ji.length !== 8 || ji[0] !== '--{' || ji[3] !== '--}' || !ji[5].includes('transpose=1,scale=w=1282:h=720') || ji[1].includes('transpose')) throw new Error('join inputs: ' + JSON.stringify(ji));
    if (!T.argsFor(j, caps, '/x/o.mp4').includes('--video-rotate=no')) throw new Error('join: mpv would turn them again');
    const ja = T.argsFor({ kind: 'join', mode: 'audio', format: 'mp3', rate: 12345 }, caps, '/x/o.mp3');
    if (!ja.includes('--audio-samplerate=48000') || !ja.includes('--no-video')) throw new Error('join sound: ' + ja.join(' '));
    // the quiet stretches: a gap long enough goes, leaving a little; a short one stays; the start's and end's too
    const peaks = new Float32Array(1500).fill(0.5);
    peaks.fill(0, 0, 50); peaks.fill(0, 300, 500); peaks.fill(0, 700, 750); peaks.fill(0, 1400, 1500);
    const q = T.quietParts(peaks, 0.01, 15, { threshold: -50, minGap: 1, keep: 0.4 });
    const near = (x, y) => Math.abs(x - y) < 0.011;
    if (q.cut !== 2 || q.parts.length !== 2 || !near(q.parts[0][0], 0) || !near(q.parts[0][1], 3.2) || !near(q.parts[1][0], 4.8) || !near(q.parts[1][1], 9.4) || !near(q.saved, 2.4)) throw new Error('quiet stretches: ' + JSON.stringify(q));
    const q2 = T.quietParts(peaks, 0.01, 15, { threshold: -50, minGap: 0.4, keep: 0.4 });
    if (q2.cut !== 4) throw new Error('shorter gaps: ' + JSON.stringify(q2));
    // what the page sends as stretches is not used: they are worked out here
    const dir = fs.mkdtempSync(path.join(TMP, 'tools7g-')), f = path.join(dir, 'a.wav');
    fs.writeFileSync(f, 'x');
    const tools = T.makeTools({ getMpv: () => path.join(dir, 'no-mpv'), userData: dir, send: () => {} });
    let rr = await tools.run({ kind: 'join', files: [f] }).catch(x => ({ error: x.message }));
    if (!/2 to 200/.test(rr.error || '')) throw new Error('a join of one file: ' + JSON.stringify(rr));
    rr = await tools.run({ kind: 'join', files: [f, '/no/such.wav'] }).catch(x => ({ error: x.message }));
    if (!/not there: such\.wav/.test(rr.error || '')) throw new Error('a join with a missing file: ' + JSON.stringify(rr));
    // mpv's silence at the end of a WAV is taken off, and its header follows
    const wf = path.join(dir, 'w.wav'), pcm = Buffer.alloc(4 * 600);
    for (let i = 0; i < 100; i++) { pcm.writeInt16LE(1000, i * 4); pcm.writeInt16LE(-1000, i * 4 + 2); }
    const wh = Buffer.alloc(44); wh.write('RIFF', 0); wh.writeUInt32LE(36 + pcm.length, 4); wh.write('WAVEfmt ', 8); wh.writeUInt32LE(16, 16); wh.writeUInt16LE(1, 20); wh.writeUInt16LE(2, 22);
    wh.writeUInt32LE(8000, 24); wh.writeUInt32LE(32000, 28); wh.writeUInt16LE(4, 32); wh.writeUInt16LE(16, 34); wh.write('data', 36); wh.writeUInt32LE(pcm.length, 40);
    fs.writeFileSync(wf, Buffer.concat([wh, pcm]));
    const cut = T.trimWavTail(wf), wb = fs.readFileSync(wf);
    if (cut !== 500 || wb.length !== 44 + 400 || wb.readUInt32LE(40) !== 400 || wb.readUInt32LE(4) !== 436 || T.trimWavTail(wf) !== 0) throw new Error('WAV tail: ' + cut + ', ' + wb.length);
    if (T.outFor({ kind: 'sheet', format: 'png' }, '/a/Film.mkv').base !== 'Film (stills)' || T.outFor({ kind: 'quiet', as: 'video' }, '/a/Talk.mov').ext !== 'mp4' || T.outFor({ kind: 'join', mode: 'audio', format: 'flac' }, '/a/x.mp3').ext !== 'flac') throw new Error('names');
  });

  /* ── 7h. Films (v3.71.0): the folders read, the files beside one, a picture of each made once ── */
  await step('7h. the Films service: video files found in folders and season folders, the files around one, posters made once and the newest asked for first', async () => {
    const F = require(path.join(ROOT, 'main/films-service.js'));
    const lib = fs.mkdtempSync(path.join(TMP, 'films7h-'));
    const put = rel => { const f = path.join(lib, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, 'x'); return f; };
    const s1e1 = put('Shows/Breaking Bad/Season 1/Breaking.Bad.S01E01.mkv'); put('Shows/Breaking Bad/Season 1/Breaking.Bad.S01E02.mkv');
    const s2e1 = put('Shows/Breaking Bad/Season 2/Breaking.Bad.S02E01.mkv'); put('Shows/Breaking Bad/Season 2/notes.txt');
    const film = put('Films/The Matrix (1999).mp4'); put('Films/.hidden/secret.mkv'); put('Films/poster.jpg');
    const r = await F.scan([lib, path.join(lib, 'nope')]);
    const names = r.files.map(f => path.basename(f.path)).sort();
    if (names.join() !== 'Breaking.Bad.S01E01.mkv,Breaking.Bad.S01E02.mkv,Breaking.Bad.S02E01.mkv,The Matrix (1999).mp4') throw new Error('scan: ' + names);
    if (!r.folders[0].ok || r.folders[0].count !== 4 || r.folders[1].ok || r.capped) throw new Error('folders: ' + JSON.stringify(r.folders));
    if (!r.files.every(f => f.size === 1 && f.mtime > 0)) throw new Error('sizes and times');
    const capped = await F.scan([lib], { maxFiles: 2 });
    if (capped.files.length !== 2 || !capped.capped) throw new Error('the cap');
    // the files beside an episode: its season and the seasons next to it, nothing else
    const near = F.around(s1e1).map(f => path.basename(f.path)).sort();
    if (near.join() !== 'Breaking.Bad.S01E01.mkv,Breaking.Bad.S01E02.mkv,Breaking.Bad.S02E01.mkv') throw new Error('around: ' + near);
    if (F.around(film).length !== 1) throw new Error('around a film');
    // posters: a pretend mpv writes a JPEG where it is told; the picture is kept and not made again
    const calls = [];
    const fakeSpawn = (exe, args) => {
      const ev = new (require('events'))(), out = args.find(a => a.startsWith('--vo-image-outdir=')).slice(18), input = args[args.length - 1];
      calls.push(input.startsWith('edl://') ? 'edl' : path.basename(input));
      const n = +args.find(a => a.startsWith('--frames=')).slice(9);
      setTimeout(() => { for (let i = 1; i <= n; i++) fs.writeFileSync(path.join(out, String(i).padStart(8, '0') + '.jpg'), 'jpg' + i); ev.emit('exit', 0); }, 30);
      ev.pid = process.pid; ev.kill = () => {}; return ev;
    };
    const posters = path.join(lib, '..', 'films7h-posters');
    const films = F.makeFilms({ getMpv: () => 'mpv', dir: posters, spawnFn: fakeSpawn });
    const [a, b, c] = await Promise.all([films.poster(s1e1), films.poster(s2e1), films.poster(film)]);
    if (![a, b, c].every(p => typeof p === 'string' && fs.readFileSync(p, 'utf8') === 'jpg1')) throw new Error('posters: ' + [a, b, c]);
    // the first starts at once; of those waiting, the newest asked for goes next
    if (calls.join() !== 'Breaking.Bad.S01E01.mkv,The Matrix (1999).mp4,Breaking.Bad.S02E01.mkv') throw new Error('order: ' + calls);
    if (await films.poster(s1e1) !== a || calls.length !== 3) throw new Error('a poster was made again');
    if (await films.poster(path.join(lib, 'Films/poster.jpg')) !== null || await films.poster(path.join(lib, 'gone.mkv')) !== null) throw new Error('a picture or a missing file');
    const pics = await films.chapterPics(film, [0, 60, 120]);
    if (pics.length !== 3 || calls[3] !== 'edl' || pics.map(p => fs.readFileSync(p, 'utf8')).join() !== 'jpg1,jpg2,jpg3') throw new Error('chapter pictures: ' + pics);
    if ((await films.chapterPics(film, [0, 60, 120])).join() !== pics.join() || calls.length !== 4) throw new Error('chapter pictures made again');
    // the page's channels: only absolute paths
    for (const ch of ['films:scan', 'films:poster', 'films:chapterPics', 'films:around']) if (!rec.handlers.has(ch)) throw new Error('no handler for ' + ch);
    if (await rec.handlers.get('films:poster')({}, 'relative.mkv') !== null) throw new Error('a relative path was taken');
    const sc = await rec.handlers.get('films:scan')({}, ['relative', lib]);
    if (sc.folders.length !== 1 || sc.files.length !== 4) throw new Error('films:scan: ' + JSON.stringify(sc.folders));
  });

  await step('every invoked preload channel has a handler', () => {
    const preload = fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf8');
    const invoked = [...preload.matchAll(/inv\(\s*'([^']+)'/g)].map(m => m[1]);
    const missing = invoked.filter(c => !rec.handlers.has(c));
    if (missing.length) throw new Error('unhandled: ' + missing.join(', '));
  });

  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}

  const bad = results.filter(r => !r).length;
  console.log(`\n${results.length - bad}/${results.length} checks passed.\n`);
  process.exit(bad ? 1 : 0);
}

main().catch(e => { console.error(e); process.exit(1); });
