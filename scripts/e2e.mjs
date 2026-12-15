#!/usr/bin/env node
/**
 * BM Player: end-to-end tests in real Electron
 *
 * Every other suite stubs something: jsdom has no GPU, no media stack and no
 * window manager, and the main-process test fakes BrowserWindow. This one
 * launches the actual app in actual Electron (under Xvfb on Linux) with the
 * actual mpv, and drives it through Playwright.
 *
 * Its first run found five bugs the other 300-odd checks could not see:
 * plugins blocked by the CSP since v3.4.0, an invalid connect-src token that
 * blocked every remote fetch, the mini bar showing on launch because idle
 * mpv reports pause=false, the welcome screen's top cut off behind the
 * menubar, and a Lite override key that nothing ever wrote.
 *
 *   npm run test:e2e              part A: boot, layout, tabs, themes, WebGL
 *   npm run test:e2e -- --part=b  part B: real playback, stop, PiP
 *   npm run test:e2e -- --part=c  part C: the normal two-window layout, Linux
 *                                 only, needs a compositor (xcompmgr)
 *   npm run test:e2e -- --part=d  part D: under strain. Names in other scripts
 *                                 and with symbols, broken and deleted songs,
 *                                 mpv stopped by force, fast presses, and a
 *                                 long session's memory (v3.46.0)
 *
 * Runs in the single-window Lite layout. The two-window mode needs a
 * compositor for its transparent window, which a virtual display lacks.
 * Skips, successfully, when there is no display or no Electron binary.
 */

import fs from 'node:fs';
import zlib from 'node:zlib';   // the PNG fixtures (v3.32.0)
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
// A throwaway profile for every launch. Without it the tests used the real
// BM Player profile: its history, music library, settings and theme.
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-test-profile-'));
process.on('exit', () => { try { fs.rmSync(PROFILE, { recursive: true, force: true }); } catch {} });
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PART = (process.argv.find(a => a.startsWith('--part=')) || '--part=a').split('=')[1];
const SHOTS = process.env.E2E_SHOTS || path.join(os.tmpdir(), 'bm-e2e-shots');
fs.mkdirSync(SHOTS, { recursive: true });

const results = [];
const pass = n => { results.push(true);  console.log('  \x1b[32m✓\x1b[0m ' + n); };
const fail = (n, e) => { results.push(false); console.log('  \x1b[31m✗\x1b[0m ' + n + (e ? '\n      ' + String(e.message || e).split('\n')[0].slice(0, 220) : '')); };
// v3.62.2: BM_ONLY, a pattern, runs only the steps whose names match it (for a look at one step on a laptop)
const step = async (n, fn) => { if (process.env.BM_ONLY && !new RegExp(process.env.BM_ONLY).test(n)) return; try { await fn(); pass(n); } catch (e) { fail(n, e); } };
// Exit 0 on a skip, so CI without a display stays green. Under BM_STRICT
// (the Windows check .bat sets it) a skip exits 3 instead: that batch file
// once reported two skipped runs as "all passed".
const skip = why => { console.log(`\n  end-to-end skipped: ${why}\n`); process.exit(process.env.BM_STRICT ? 3 : 0); };

if (!process.env.DISPLAY && process.platform === 'linux') skip('no DISPLAY (run under xvfb-run)');
let electronPath;
try { electronPath = require(path.join(ROOT, 'node_modules/electron')); if (!fs.existsSync(electronPath)) throw 0; }
catch { skip('Electron binary not installed (ELECTRON_SKIP_BINARY_DOWNLOAD?)'); }
let _electron;
try { ({ _electron } = await import('playwright-core')); } catch { skip('playwright-core not installed'); }

// Part C runs the full visuals and has grown past 100 s (v3.33.0), and to about 120 s with
// the lost-picture checks (v3.36.0): 240 s for it.
// v3.62.1: part A has 160 s, as its scene check now builds the three 3D scenes at three sizes
// v3.63.0: twice as long on GitHub's runners (CI is set there), which draw in software, the 3D scenes slowly
const hard = setTimeout(() => { console.log('\n  DEADLINE: e2e ran too long'); process.exit(1); }, (PART === 'c' ? 240000 : PART === 'd' ? 150000 : 160000) * (process.env.CI ? 2 : 1));

/* Fixtures, generated so nothing binary is committed. */
const FIX = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-e2e-'));
function wav(file, seconds, hz) {
  const rate = 22050, n = Math.floor(rate * seconds), d = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) d.writeInt16LE(Math.round(3000 * Math.sin(2 * Math.PI * hz * i / rate)), i * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + d.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(d.length, 40);
  fs.writeFileSync(file, Buffer.concat([h, d]));
}
// Two channels (v3.47.0): a tone on the left, nothing on the right, so which
// ear hears what can be measured.
function wavLeft(file, seconds, hz) {
  const rate = 22050, n = Math.floor(rate * seconds), d = Buffer.alloc(n * 4);
  for (let i = 0; i < n; i++) d.writeInt16LE(Math.round(3000 * Math.sin(2 * Math.PI * hz * i / rate)), i * 4);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + d.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22); h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 4, 28); h.writeUInt16LE(4, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(d.length, 40);
  fs.writeFileSync(file, Buffer.concat([h, d]));
}
// A beat (v3.64.0): a kick twice a second over a soft tone, for what the
// 3D visualisers do on the beat (a pure tone has none).
function wavBeats(file, seconds) {
  const rate = 22050, n = Math.floor(rate * seconds), d = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    const t = i / rate, u = t % 0.5, kick = Math.sin(2 * Math.PI * (50 * u + 2 * (1 - Math.exp(-u * 30)))) * Math.exp(-u * 8);
    d.writeInt16LE(Math.round(9000 * kick + 1500 * Math.sin(2 * Math.PI * 330 * t)), i * 2);
  }
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + d.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(d.length, 40);
  fs.writeFileSync(file, Buffer.concat([h, d]));
}
const TONE = path.join(FIX, 'tone & one.wav');          // hostile name on purpose
// 30 seconds: at 3 it could end partway through part B on a slow run, and the
// visualiser step then found no music to show.
wav(TONE, 30, 330);
const BEATS = path.join(FIX, 'beats.wav');
wavBeats(BEATS, 30);
// A talk with pauses (v3.70.0): 4 s of a tone, 3 s of nothing, 4 s of a tone, for taking the silences out
const PAUSES = path.join(FIX, 'talk, with pauses.wav');
{
  const rate = 22050, n = rate * 11, d = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) { const t = i / rate; if (t < 4 || t >= 7) d.writeInt16LE(Math.round(6000 * Math.sin(2 * Math.PI * 440 * t)), i * 2); }
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + d.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(d.length, 40);
  fs.writeFileSync(PAUSES, Buffer.concat([h, d]));
}
// A test video: ffmpeg if present, otherwise mpv's own encoder. Windows
// machines rarely have ffmpeg, but anyone running BM Player has mpv.
// 20 seconds: at 4 it could end before part C's PiP step on a slow run, and
// PiP rightly refuses to start with nothing playing. 60 since v3.43.1: on a
// slow run of part B on a laptop (81 s where it took 51 the time before),
// the PiP click step most likely met the end of the 20, where play cannot
// play on, and failed.
// A 1500 Hz tone for mpv (v3.29.0): the exact visualiser must find it where
// 1500 Hz belongs. null without ffmpeg, and the steps that need it are skipped.
let TONE1500 = path.join(FIX, 'tone 1500.wav');
try {
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=1500:duration=20', TONE1500], { timeout: 20000, stdio: 'ignore', windowsHide: true });
  if (!fs.existsSync(TONE1500)) TONE1500 = null;
} catch { TONE1500 = null; }
// A plain PNG writer (v3.32.0), for an album cover and a large photo.
function writePng(file, w, h, px) {
  const row = w * 3 + 1, raw = Buffer.alloc(row * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [r, g, b] = px(x, y), o = y * row + 1 + x * 3; raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; }
  const T = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = b => { let c = 0xffffffff; for (const x of b) c = T[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw, { level: 1 })), chunk('IEND', Buffer.alloc(0))]));
}
// A plain PDF writer (v3.47.0): one line of text a page, in Helvetica, which
// every PDF reader has without the font in the file.
function writePdf(file, texts) {
  const objs = [], n = texts.length, font = 3 + 2 * n;
  objs.push('<< /Type /Catalog /Pages 2 0 R >>');
  objs.push(`<< /Type /Pages /Kids [${texts.map((_, i) => `${3 + 2 * i} 0 R`).join(' ')}] /Count ${n} >>`);
  texts.forEach((t, i) => {
    const body = `BT /F1 28 Tf 40 90 Td (${t.replace(/[\\()]/g, '\\$&')}) Tj ET`;
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents ${4 + 2 * i} 0 R /Resources << /Font << /F1 ${font} 0 R >> >> >>`);
    objs.push(`<< /Length ${body.length} >>\nstream\n${body}\nendstream`);
  });
  objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  let out = '%PDF-1.4\n';
  const at = objs.map((o, i) => { const off = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return off; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + at.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  fs.writeFileSync(file, out, 'latin1');
}
let VIDEO = null;
try {
  VIDEO = path.join(FIX, 'clip #1.mp4');
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=25',
    '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '60', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-shortest', VIDEO], { timeout: 30000, stdio: 'ignore', windowsHide: true });
} catch {
  try {
    VIDEO = path.join(FIX, 'clip #1.mkv');
    execFileSync(process.platform === 'win32' ? 'mpv.exe' : 'mpv', ['--no-config', 'av://lavfi:testsrc=duration=60:size=640x360:rate=25', `--o=${VIDEO}`,
      '--ovc=mpeg4', '--ovcopts=qscale=4'], { timeout: 60000, stdio: 'ignore', windowsHide: true });
    if (!fs.existsSync(VIDEO) || fs.statSync(VIDEO).size < 10000) VIDEO = null;
  } catch { VIDEO = null; }
}

// v3.71.0: a small library for the Films tab (part B): three episodes of a show in two season
// folders, each 130 seconds with chapters (a recap, an opening, the story, the credits), and a film.
// Made with FFmpeg only: without it the steps that need it say so and pass.
let FILMS = null;
if (PART === 'b') {
  try {
    const root = path.join(FIX, 'films library'), meta = path.join(FIX, 'chapters.txt');
    const ch = [['Recap', 0, 4], ['Opening', 4, 14], ['The story', 14, 110], ['End Credits', 110, 125], ['Next time', 125, 130]];
    fs.writeFileSync(meta, ';FFMETADATA1\n' + ch.map(([t, a, b]) => `[CHAPTER]\nTIMEBASE=1/1000\nSTART=${a * 1000}\nEND=${b * 1000}\ntitle=${t}\n`).join(''));
    const make = (rel, secs, chapters) => {
      const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true });
      execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=size=320x180:rate=12:duration=${secs}`, '-f', 'lavfi', '-i', `sine=frequency=330:duration=${secs}`,
        ...(chapters ? ['-i', meta, '-map', '0', '-map', '1', '-map_chapters', '2'] : []), '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', f],
        { timeout: 60000, stdio: 'ignore', windowsHide: true });
      return f;
    };
    FILMS = { root,
      e1: make('Shows/Clip Show/Season 1/Clip.Show.S01E01.Pilot.mkv', 130, true),
      e2: make('Shows/Clip Show/Season 1/Clip.Show.S01E02.mkv', 130, true),
      e3: make('Shows/Clip Show/Season 2/Clip.Show.S02E01.mkv', 130, true),
      film: make('Films/A Test Film (2020).mp4', 20, false) };
  } catch { FILMS = null; }
}

console.log(`\nBM Player: end-to-end in real Electron (part ${PART.toUpperCase()})\n`);

// Part C runs the normal two-window layout. Its front window is transparent,
// which needs a compositor, and a virtual display has none, so start one.
let compositor = null;
if (PART === 'c') {
  if (process.platform !== 'linux') skip('part C uses X11 tools');
  try { execFileSync('which', ['xcompmgr', 'xwininfo', 'import']); } catch { skip('part C needs xcompmgr, xwininfo and ImageMagick'); }
  const { spawn } = await import('node:child_process');
  compositor = spawn('xcompmgr', ['-n'], { stdio: 'ignore', detached: true });
  await new Promise(r => setTimeout(r, 600));
}

// A first start after a download can take a long time while Windows scans
// the new program: part B's launch timed out at 25 seconds on a real
// machine. --part=warmup just starts the app once, so the scan happens there.
const t0 = Date.now();
// v3.59.0: a stand-in for whisper-cli (there is no model here), for subtitles from the audio
const FAKE_WHISPER = path.join(PROFILE, 'whisper-cli-stand-in');
if (process.platform !== 'win32') fs.writeFileSync(FAKE_WHISPER, `#!/usr/bin/env node
const fs = require('fs'), a = process.argv.slice(2), v = k => a[a.indexOf(k) + 1];
fs.writeFileSync(v('-of') + '.srt', '1\\n00:00:01,000 --> 00:00:03,000\\nWords from the stand-in\\n');
`, { mode: 0o755 });
const app = await _electron.launch({
  executablePath: electronPath,
  env: { ...process.env, ...(process.platform !== 'win32' ? { BM_WHISPER_CLI: FAKE_WHISPER, BM_WHISPER_MODEL: path.join(PROFILE, 'no-model.bin') } : {}) },
  // --mpv-ao=null (v3.29.0): mpv plays audio into nothing, so an audio-only
  // file plays on a machine without a sound device, and the run is silent.
  args: [ROOT, '--no-sandbox', '--mpv-ao=null', `--user-data-dir=${PROFILE}`, ...(PART === 'c' ? [] : ['--lite'])],
  cwd: ROOT, timeout: PART === 'warmup' ? 150000 : 90000,
});
// mpv ending by itself is written to the main process's log (v3.46.0): shown
// at the end, as a crash nobody asked for is news even when every check passed.
const mpvEnded = [];
let endedOnPurpose = 0;   // the times this check stops mpv itself (part D)
app.process().stderr?.on('data', d => { for (const l of String(d).split('\n')) if (/mpv ended by itself/.test(l)) mpvEnded.push(l.replace(/^\[[^\]]+\]\s*/, '')); });
let page;
for (let i = 0; i < 400 && !page; i++) {
  page = app.windows().find(w => w.url().includes('index.html'));
  if (!page) await new Promise(r => setTimeout(r, 250));
}
if (PART === 'warmup') {
  if (page) await page.waitForFunction(() => window.bmApp, null, { timeout: 120000 }).catch(() => {});
  const ready = page ? await page.evaluate(() => !!window.bmApp).catch(() => false) : false;
  console.log(`\nwarm-up: the app ${ready ? 'was ready' : 'did NOT get ready'} after ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  await app.close().catch(() => {});
  process.exit(ready ? 0 : 1);
}
// Part B starts by opening a file the moment the renderer exists, before mpv
// has connected. Until v3.14.0 that open was dropped silently: a quick click
// on a recent file after launch did nothing. Reproduced every time.
let earlyOpen = null;
if (PART === 'b' && VIDEO) {
  await page.waitForFunction(() => window.bmApp, null, { timeout: 15000 });
  const mpvReady = await page.evaluate(async () => { const r = await window.api.mpv.cmd('get_property', 'idle-active'); return !(r && r.error); });
  const tOpen = Date.now();
  await page.evaluate(f => bmApp.playMedia([f]), VIDEO);
  // v3.62.3: up to 15 s for it to be a second in, and how long it took said. With a fixed 5 s it failed
  // once on the laptop (3.62.2, at 0.00 s), after passing there every time before with the same code.
  // What this guards against, a file opened early that never plays, still fails.
  let tEarly = 0;
  while (Date.now() - tOpen < 15000) { tEarly = await page.evaluate(() => bmApp.currentTime || 0); if (tEarly > 1) break; await page.waitForTimeout(250); }
  earlyOpen = { mpvReady, t: tEarly, ms: Date.now() - tOpen };
  await page.evaluate(() => bmApp.stop());
}

const consoleMsgs = [];
page.on('console', m => consoleMsgs.push({ type: m.type(), text: m.text() }));
page.on('pageerror', e => consoleMsgs.push({ type: 'pageerror', text: String(e) }));
// Reload with listeners attached, so boot-time messages are captured too.
await page.reload();
await page.waitForFunction(() => window.bmApp && window.bmMusic, null, { timeout: 15000 });
await page.waitForTimeout(2500);
const shot = name => page.screenshot({ path: path.join(SHOTS, `${PART}-${name}.png`) });

// v3.43.0: in the visual mode the title bar and the menus fade when the mouse
// rests, as they do over a film, and come back when it moves, and the
// visualiser starts at the top of the window. They stayed on a real machine.
// The test tone starts again first: in part B it can have ended by now, and
// with nothing playing the bars rightly stay.
async function vizBarsFade() {
  await page.evaluate(async t => { bmApp.switchDest('music'); bmMusic.play(t, 0); await new Promise(z => setTimeout(z, 1000)); bmApp.switchDest('video'); }, TONE);
  await page.mouse.move(640, 300); await page.mouse.move(652, 312);
  const look = () => page.evaluate(() => {
    const o = id => +getComputedStyle(document.getElementById(id)).opacity;
    return { viz: document.body.classList.contains('audio-viz'), tb: o('titlebar'), mt: o('menu-toolbar'), top: Math.round(document.getElementById('player-view').getBoundingClientRect().top) };
  });
  let a; for (let i = 0; i < 30; i++) { await page.waitForTimeout(200); a = await look(); if (a.tb <= 0.05 && a.mt <= 0.05) break; }
  await page.mouse.move(700, 330);
  let b; for (let i = 0; i < 15; i++) { await page.waitForTimeout(100); b = await look(); if (b.tb >= 0.95 && b.mt >= 0.95) break; }
  if (!a.viz) throw new Error('the visual mode did not show');
  if (a.top !== 0) throw new Error(`the visualiser starts ${a.top}px down, not at the top of the window`);
  if (a.tb > 0.05 || a.mt > 0.05) throw new Error(`the bars did not fade: title ${a.tb}, menus ${a.mt}`);
  if (b.tb < 0.95 || b.mt < 0.95) throw new Error(`the bars did not come back: title ${b.tb}, menus ${b.mt}`);
}

// Messages that are the environment rather than the app.
const NOISE = /three\.min\.js" are deprecated|PulseAudio|ALSA|dbus/i;

try {
if (PART === 'a') {
  await step('app boots with no console errors, page errors or CSP violations', () => {
    const bad = consoleMsgs.filter(m => (m.type === 'error' || m.type === 'pageerror') && !NOISE.test(m.text));
    if (bad.length) throw new Error(bad.map(m => m.text).join(' | '));
  });

  await step('nothing reads as playing on a fresh launch', async () => {
    const s = await page.evaluate(() => ({ p: bmApp.isPlaying, mini: document.getElementById('music-mini-player').classList.contains('hidden') }));
    if (s.p) throw new Error('isPlaying is true with nothing loaded (idle mpv reports pause=false)');
    if (!s.mini) throw new Error('the music mini bar is showing with nothing playing');
  });

  await step('bundled plugin loads (CSP allows bmfile: scripts)', () => {
    const failed = consoleMsgs.find(m => /failed to load/i.test(m.text) || /violates.*script-src/i.test(m.text));
    if (failed) throw new Error(failed.text);
  });

  // v3.47.0: the parts most starts never open are not loaded at start: the
  // Gallery, the PDF tools and their two libraries, TV, the fox's voice, Flow
  // and Fruit. The scripts V8 has parsed are asked of the page's debugger
  // (Chromium's resource timings leave out file:// modules).
  await step('the Gallery, PDF tools, TV and the games wait until they are used', async () => {
    const r = await page.evaluate(() => ({ gallery: !!window.bmGallery, pdf: !!window.bmPDF, tv: !!bmApp.tvModule, voice: !!bmApp.foxVoice,
      reader: !!window.pdfjsLib, editor: !!window.PDFLib }));
    const cdp = await page.context().newCDPSession(page), parsed = new Set();
    cdp.on('Debugger.scriptParsed', e => { if (e.url) parsed.add(e.url.replace(/^.*\/src\//, '')); });
    await cdp.send('Debugger.enable'); await page.waitForTimeout(300);
    await cdp.send('Debugger.disable'); await cdp.detach();
    r.scripts = parsed.size;
    r.early = [...parsed].filter(n => /dash\/(gallery|pdf)\.js|modules\/tv\.js|dash\/games\.js|play\/(fox-voice|flow-toy|slice-game)\.js|pdf(-lib)?\.min\.js/.test(n));
    if (r.scripts < 20) throw new Error('the debugger listed only ' + r.scripts + ' scripts: this check cannot see what loaded');
    r.games = await page.evaluate(() => !!window.bmGames || !!document.querySelector('iframe'));
    if (r.gallery || r.pdf || r.tv || r.games || r.voice || r.reader || r.editor || r.early.length) throw new Error(JSON.stringify(r));
    console.log(`      (${r.scripts} scripts at start, none of them those)`);
  });

  await step('welcome content starts below the menubar and fits', async () => {
    const g = await page.evaluate(() => {
      const wc = document.querySelector('.welcome-center').getBoundingClientRect();
      const stage = document.querySelector('.fox-stage').getBoundingClientRect();
      const title = document.querySelector('.welcome-title').getBoundingClientRect();
      return { wcTop: wc.top, stageTop: stage.top, titleTop: title.top };
    });
    if (g.stageTop < g.wcTop - 1) throw new Error(`fox stage starts ${Math.round(g.wcTop - g.stageTop)}px above the welcome area, behind the menubar`);
    if (g.titleTop < g.wcTop) throw new Error('the title is cut off at the top');
  });
  await shot('welcome');

  // v3.43.0: the recent row and the favourites (favourites.js). A star on a
  // recent card puts the file in Favourites, Preferences and the rows' own
  // Hide take either row away, and a name with markup in it stays a name
  // (the recent row put names into the page as they were).
  await step('the welcome screen: a starred file shows in Favourites, either row can be hidden', async () => {
    const r = await page.evaluate(async () => {
      const a = bmApp, keep = a.recent, wait = ms => new Promise(z => setTimeout(z, ms));
      const hidden = id => document.getElementById(id).classList.contains('hidden');
      const flip = (id, on) => { const b = document.getElementById(id); b.checked = on; b.dispatchEvent(new Event('change')); };
      a.recent = ['/tmp/bm-e2e/one film.mkv', '/tmp/bm-e2e/<b>two<i> & song.mp3']; a.renderRecent();
      const cards = [...document.querySelectorAll('#recent-grid .recent-card')];
      const out = { cards: cards.length, name: cards[1]?.querySelector('.recent-name')?.textContent, marked: !!cards[1]?.querySelector('.recent-name b'),
        icons: cards.every(c => !!c.querySelector('.recent-thumb svg')), favBefore: hidden('welcome-fav-section') };
      cards[1].querySelector('.rc-star').click(); await wait(80);
      out.favs = [...document.querySelectorAll('#fav-grid .recent-name')].map(e => e.textContent);
      out.favShown = !hidden('welcome-fav-section');
      flip('set-home-recent', false); out.recentHidden = hidden('welcome-recent-section');
      flip('set-home-recent', true); out.recentBack = !hidden('welcome-recent-section');
      document.getElementById('btn-hide-favs').click(); await wait(50);
      out.favHidden = hidden('welcome-fav-section'); out.boxOff = document.getElementById('set-home-favs').checked === false;
      flip('set-home-favs', true); out.favBack = !hidden('welcome-fav-section');
      document.querySelector('#fav-grid .rc-star').click(); await wait(50);
      out.gone = hidden('welcome-fav-section') && !localStorage.getItem('bm_favs')?.includes('two');
      a.recent = keep; a.renderRecent();
      return out;
    });
    if (r.cards !== 2 || !r.icons) throw new Error('the recent row: ' + JSON.stringify(r));
    if (r.name !== '<b>two<i> & song.mp3' || r.marked) throw new Error('a name with markup in it became markup: ' + JSON.stringify(r.name));
    if (!r.favBefore || !r.favShown || r.favs.join('|') !== '<b>two<i> & song.mp3') throw new Error('the star did not put it in Favourites: ' + JSON.stringify(r));
    if (!r.recentHidden || !r.recentBack) throw new Error('Preferences did not hide and show the recent row');
    if (!r.favHidden || !r.boxOff || !r.favBack) throw new Error('Hide on the Favourites row, or Preferences after it: ' + JSON.stringify(r));
    if (!r.gone) throw new Error('the star again did not take it out');
  });

  // v3.42.0: the page runs in Chromium's sandbox, and the preload's bridge
  // (contextBridge, ipcRenderer, webUtils) still reaches it whole.
  await step('the page runs sandboxed, and the app\'s bridge is all there', async () => {
    const sb = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map(w => w.webContents.getLastWebPreferences().sandbox));
    if (!sb.length || sb.some(v => v !== true)) throw new Error('sandbox: ' + JSON.stringify(sb));
    const r = await page.evaluate(async () => ({ path: typeof window.api?.files?.pathOf, open: typeof window.api?.mpv?.open, info: !!(await window.api?.app?.perfInfo?.()) }));
    if (r.path !== 'function' || r.open !== 'function' || !r.info) throw new Error('bridge: ' + JSON.stringify(r));
  });

  for (const [dest, view] of [['music', 'music-view'], ['images', 'gallery-view'], ['pdf', 'pdf-view'], ['tv', 'tv-view'], ['video', 'welcome-screen']]) {
    await step(`${dest} tab shows its view`, async () => {
      await page.evaluate(d => bmApp.switchDest(d), dest);
      await page.waitForTimeout(250);
      const on = await page.evaluate(v => document.getElementById(v)?.classList.contains('active'), view);
      if (!on) throw new Error('#' + view + ' is not active');
      await shot('tab-' + dest);
    });
  }

  // The PDF tools (v3.47.0). They and the two PDF libraries load the first
  // time they are used, so the whole round is done here in real Electron: a
  // PDF read with pdf.js and its worker, a page turned and one taken out, the
  // result written with pdf-lib, and read back. The save dialog answers by
  // itself (its handler is replaced in the main process for this check).
  await step('the PDF tools load when used: a PDF is read, edited, saved and read back', async () => {
    const src = path.join(FIX, 'three pages.pdf'), out = path.join(FIX, 'three pages, edited.pdf');
    writePdf(src, ['One', 'Two', 'Three']);
    await app.evaluate(({ ipcMain }, file) => { ipcMain.removeHandler('dialog:savePDF'); ipcMain.handle('dialog:savePDF', () => file); }, out);
    const r = await page.evaluate(async ({ src, out }) => {
      const wait = async (f, ms = 10000) => { const t0 = performance.now(); while (!f() && performance.now() - t0 < ms) await new Promise(z => setTimeout(z, 50)); return f(); };
      const before = { reader: !!window.pdfjsLib, editor: !!window.PDFLib };
      bmApp.switchDest('pdf');
      const v = await bmApp.part('pdf');
      // v3.68.0: no empty white page before a PDF is open
      const page0 = getComputedStyle(document.getElementById('pdf-canvas-scroller')).display;
      await v.load(src);
      const page1 = getComputedStyle(document.getElementById('pdf-canvas-scroller')).display;
      await wait(() => v.pdfDoc && document.getElementById('pdf-total')?.textContent === '3');
      const read = { pages: v.pdfDoc?.numPages, shown: document.getElementById('pdf-total')?.textContent,
        worker: window.pdfjsLib?.GlobalWorkerOptions?.workerSrc, editor: !!window.PDFLib };
      v.pageNum = 1; v._rotate(90); v.pageNum = 2; v._deletePage();
      await v._saveAs();
      const saved = { editor: !!window.PDFLib, name: document.getElementById('pdf-filename')?.textContent };
      await v.load(out);
      await wait(() => v.pdfDoc && document.getElementById('pdf-total')?.textContent === '2');
      const p1 = await v.pdfDoc?.getPage(1), p2 = await v.pdfDoc?.getPage(2);
      const text = async p => (await p?.getTextContent())?.items?.map(i => i.str).join(' ').trim();
      return { before, read, saved, page0, page1, back: { pages: v.pdfDoc?.numPages, turned: p1?.rotate, first: await text(p1), second: await text(p2) } };
    }, { src, out });
    if (r.page0 !== 'none') throw new Error('the PDF tab shows a page before a PDF is open: ' + r.page0);
    if (r.page1 === 'none') throw new Error('the PDF tab hides the page of an open PDF');
    if (r.before.reader || r.before.editor) throw new Error('a PDF library was loaded before any PDF was opened: ' + JSON.stringify(r.before));
    if (r.read.pages !== 3 || r.read.shown !== '3') throw new Error('the PDF was not read: ' + JSON.stringify(r.read));
    if (r.read.worker !== 'vendor/pdf.worker.min.js') throw new Error('pdf.js has no worker set: ' + r.read.worker);
    if (r.read.editor) throw new Error('pdf-lib loaded just for reading a PDF');
    if (!r.saved.editor || !fs.existsSync(out)) throw new Error('the PDF was not saved: ' + JSON.stringify(r.saved));
    if (r.back.pages !== 2 || r.back.turned !== 90 || r.back.first !== 'One' || r.back.second !== 'Three') throw new Error('the saved PDF is not the edited one: ' + JSON.stringify(r.back));
    console.log(`      (read 3 pages, turned the first, took out the second, saved and read back: ${JSON.stringify(r.back)})`);
  });

  // v3.68.0: the Tools tab's PDF tools in the PDF tab, starting with the open
  // PDF, its edits included, and the image tools under Edit in the Images
  // tab, for the picture shown and for the pictures of the folder, each read
  // only at its turn.
  await step('the PDF tab\'s PDF tools start with the open PDF, edits and all, and the Images tab\'s Edit with its pictures', async () => {
    const src = path.join(FIX, 'tools four pages.pdf'), pics = [path.join(FIX, 'red square.png'), path.join(FIX, 'blue square.png')];
    writePdf(src, ['Alpha', 'Beta', 'Gamma', 'Delta']);
    writePng(pics[0], 64, 64, () => [220, 30, 40]);
    writePng(pics[1], 80, 48, () => [30, 60, 210]);
    const HELP = `window.__w = async (f, ms = 10000) => { const t0 = performance.now(); while (!f() && performance.now() - t0 < ms) await new Promise(z => setTimeout(z, 50)); return f(); };
      window.__sheet = () => document.querySelector('.tl-sheet:not([hidden])');
      window.__pick = id => [...document.querySelectorAll('.tl-menu .tl-menu-it')].find(b => b.dataset.tool === id).click();`;
    await page.evaluate(HELP);
    // the PDF tab: an edit not saved, then the text tool from its PDF tools
    const r = await page.evaluate(async src => {
      const out = {};
      bmApp.switchDest('pdf');
      const v = await bmApp.part('pdf');
      await v.load(src);
      await __w(() => v.pdfDoc && document.getElementById('pdf-total')?.textContent === '4');
      v.pageNum = 2; v._deletePage();                      // the tool must get this edit
      document.getElementById('btn-pdf-tools').click();
      await __w(() => document.querySelector('.tl-menu'));
      out.pdfMenu = [...document.querySelectorAll('.tl-menu .tl-menu-name')].map(e => e.textContent);
      out.expanded = document.getElementById('btn-pdf-tools').getAttribute('aria-expanded');
      __pick('pdfText');
      await __w(() => __sheet()?.querySelector('textarea')?.value);
      out.title = __sheet()?.querySelector('.tl-sheet-title')?.textContent;
      out.text = __sheet()?.querySelector('textarea')?.value;
      out.dropName = __sheet()?.querySelector('.tl-drop-name')?.textContent;
      return out;
    }, src);
    await shot('pdf-tools');
    // Escape closes it. Then the Images tab: Edit for the folder's pictures, and Edit in the viewer for one
    Object.assign(r, await page.evaluate(async pics => {
      const out = {};
      __sheet().querySelector('textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      out.closed = !__sheet();
      bmApp.switchDest('images');
      const g = await bmApp.part('gallery');
      g.images = pics.map((p, i) => ({ path: p, name: p.split(/[\\/]/).pop(), dir: '', size: 0, mtime: i, added: i }));
      g._render();
      document.getElementById('btn-gallery-edit').click();
      await __w(() => document.querySelector('.tl-menu'));
      out.galleryMenu = [...document.querySelectorAll('.tl-menu .tl-menu-h, .tl-menu .tl-menu-name')].map(e => e.textContent);
      __pick('imageConvert');
      await __w(() => __sheet()?.querySelector('.tl-drop-name')?.textContent);
      out.convertDrop = __sheet()?.querySelector('.tl-drop-name')?.textContent;
      __sheet().querySelector('.tl-sheet-x').click();
      g._openLB(g._sorted().findIndex(i => /blue/.test(i.name)));
      document.getElementById('lb-edit').click();
      await __w(() => document.querySelector('.tl-menu'));
      out.viewerMenu = [...document.querySelectorAll('.tl-menu .tl-menu-name')].map(e => e.textContent);
      __pick('imageColours');
      await __w(() => __sheet()?.querySelectorAll('.tl-swatch').length);
      out.swatches = [...(__sheet()?.querySelectorAll('.tl-swatch b') || [])].map(e => e.textContent);
      return out;
    }, pics));
    await shot('images-edit');
    Object.assign(r, await page.evaluate(() => {
      // keys in the sheet are its own: an "s" typed there does not start the viewer's slideshow
      const g = window.bmGallery;
      (__sheet()?.querySelector('select, input') || __sheet())?.dispatchEvent(new KeyboardEvent('keydown', { key: 's', bubbles: true }));
      const out = { slideshow: !!g._slideshow };
      __sheet()?.querySelector('.tl-sheet-x')?.click();
      g._closeLB();
      return out;
    }));
    if (r.pdfMenu.length !== 7 || r.pdfMenu[0] !== 'Split this PDF' || r.expanded !== 'true') throw new Error('the PDF tools menu: ' + JSON.stringify([r.pdfMenu, r.expanded]));
    if (r.title !== 'This PDF as text') throw new Error('the sheet is called ' + r.title);
    if (!/Alpha/.test(r.text) || /Beta/.test(r.text) || !/Delta/.test(r.text)) throw new Error('the text tool did not get the edited PDF: ' + JSON.stringify(r.text));
    if (!/edited/.test(r.dropName || '')) throw new Error('the tool\'s file is not named as edited: ' + r.dropName);
    if (!r.closed) throw new Error('Escape did not close the tool');
    if (r.galleryMenu[0] !== 'The 2 pictures shown' || !r.galleryMenu.includes('Convert or compress them') || !r.galleryMenu.includes('Make a PDF of them')) throw new Error('the Gallery\'s Edit menu: ' + JSON.stringify(r.galleryMenu));
    if (!/^2 files/.test(r.convertDrop || '')) throw new Error('Convert did not get the two pictures: ' + r.convertDrop);
    if (!r.viewerMenu.includes('Resize it') || !r.viewerMenu.includes('Its colours')) throw new Error('the viewer\'s Edit menu: ' + JSON.stringify(r.viewerMenu));
    if (!r.swatches.some(t => /#1e3cd2/i.test(t))) throw new Error('the colours tool did not read the blue picture from disk: ' + JSON.stringify(r.swatches));
    if (r.slideshow) throw new Error('a key typed in the tool reached the picture viewer');
    console.log(`      (PDF: ${r.pdfMenu.length} tools, its text with the deleted page left out; Gallery: ${r.galleryMenu.length - 2} tools; the blue picture's colour read from disk)`);
  });

  await step('every theme in the picker changes the chrome, not just a token', async () => {
    const themes = await page.evaluate(() => [...document.querySelectorAll('[data-theme].tp, .theme-pill[data-theme]')].map(b => b.dataset.theme));
    if (themes.length < 5) throw new Error('found only ' + themes.length + ' theme buttons');   // themes may be removed, not all
    const seen = new Map();
    for (const t of themes) {
      const s = await page.evaluate(name => {
        document.querySelector(`[data-theme="${name}"].tp, .theme-pill[data-theme="${name}"]`).click();
        const cs = getComputedStyle(document.documentElement);
        return { attr: document.documentElement.getAttribute('data-theme'), accent: cs.getPropertyValue('--accent').trim(),
                 bar: getComputedStyle(document.querySelector('.sidebar')).backgroundColor };
      }, t);
      if (s.attr !== t) throw new Error(`${t}: data-theme is ${s.attr}`);
      seen.set(t, s.accent + '|' + s.bar);
    }
    const distinct = new Set(seen.values()).size;
    if (distinct < 12) throw new Error(`only ${distinct} distinct looks across ${themes.length} themes`);
    await page.evaluate(() => document.querySelector('[data-theme="dark"].tp, .theme-pill[data-theme="dark"]').click());
  });

  // v3.55.0: the two other mockups as themes, laid out by the real Chromium
  await step('Stage puts the sections in tabs along the top, Daylight in a wide rail with their names beside them', async () => {
    const look = async t => page.evaluate(async t => {
      window.bmApp.applyTheme(t); window.bmApp.switchDest('music');
      await new Promise(r => setTimeout(r, 450));   // the colours ease in over 0.15 to 0.35 s
      const R = e => { const r = e.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), r: Math.round(r.right), b: Math.round(r.bottom) }; };
      const bar = document.querySelector('.sidebar'), btns = [...bar.querySelectorAll('.sidebar-btn[data-dest]')];
      const act = bar.querySelector('.sidebar-btn.active'), cs = getComputedStyle(document.documentElement);
      // the open tab's colour as it ends up: on a busy machine (GitHub's Linux runner, v3.59.0) no frame came in
      // the 450 ms, the 0.14 s fade had not moved, and its first colour, transparent, was read.
      // v3.62.1: and every tab, not only the open one. On that runner (v3.59.0 and v3.61.0) the other tabs were
      // read half grown from the theme before, so one row looked like two. Stage now eases only their colours.
      for (const a of bar.getAnimations({ subtree: true })) { try { a.finish(); } catch (_) {} }
      const c = document.createElement('canvas').getContext('2d'); const norm = v => { c.fillStyle = '#000'; c.fillStyle = v; return c.fillStyle; };
      return { bar: R(bar), btns: btns.map(b => ({ ...R(b), ico: R(b.querySelector('.ico')), lbl: R(b.querySelector('.sb-label')) })), view: R(document.getElementById('music-view')),
        win: innerWidth, actBg: norm(getComputedStyle(act).backgroundColor), accent: norm(cs.getPropertyValue('--accent').trim()), bg: norm(cs.getPropertyValue('--bg').trim()) };
    }, t);
    const s = await look('stage');
    if (s.bar.l !== 0 || s.bar.w !== s.win || s.bar.h > 60 || s.bar.t < 50 || s.bar.t > 70) throw new Error('Stage: the tabs are not a bar across the top: ' + JSON.stringify(s.bar));
    if (new Set(s.btns.map(b => b.t)).size !== 1 || s.btns.some((b, i) => i && b.l < s.btns[i - 1].r)) throw new Error('Stage: the tabs are not in one row: ' + JSON.stringify(s.btns.map(b => [b.l, b.t, b.w])));
    if (s.btns.some(b => b.lbl.l < b.ico.r)) throw new Error('Stage: a tab\'s name is not beside its icon');
    if (s.view.l !== 0 || s.view.t !== s.bar.b) throw new Error('Stage: Music is not under the tabs, across the window: ' + JSON.stringify(s.view));
    if (s.actBg !== s.accent || s.bg !== '#0e0c0a') throw new Error(`Stage: the tab open is ${s.actBg}, the accent ${s.accent}, the background ${s.bg}`);
    const d = await look('daylight');
    if (d.bar.w < 150 || d.bar.l !== 0 || d.view.l !== d.bar.r) throw new Error('Daylight: the rail is not wide, or Music is not beside it: ' + JSON.stringify([d.bar, d.view]));
    if (d.btns.some(b => b.lbl.l < b.ico.r || Math.abs((b.lbl.t + b.lbl.h / 2) - (b.ico.t + b.ico.h / 2)) > 3)) throw new Error('Daylight: a name is not beside its icon');
    if (d.bg !== '#f2f4f8') throw new Error('Daylight: the background is ' + d.bg);
    const k = await look('dark');
    if (k.bar.w > 90 || k.view.t !== k.bar.t) throw new Error('Dark (Studio) lost its rail: ' + JSON.stringify([k.bar, k.view]));
    await page.evaluate(() => window.bmApp.switchDest('video'));
  });

  // v3.60.0: the Modern themes, their 3D sky on Home, and the fox in a mode of its own
  await step('Modern numbers the sections and its Home is the 3D sky with the clock, the fox in a mode of its own', async () => {
    const r = await page.evaluate(async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms));
      const shown = e => !!e && (e.checkVisibility ? e.checkVisibility({ visibilityProperty: true }) : getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden');
      window.bmApp.applyTheme('modern'); window.bmApp.switchDest('video');
      for (let i = 0; i < 60 && window.__bmScene?.def?.id !== 'sky'; i++) await wait(250);
      await wait(1500);
      const ws = document.getElementById('welcome-screen'), fox = document.getElementById('fox-stage');
      const act = document.querySelector('.sidebar .sidebar-btn.active'), num = getComputedStyle(act, '::before').content;
      const ico = act.querySelector('.ico');
      const time = document.getElementById('mh-time');
      const out = { scene: window.__bmScene?.def?.id, cost: window.__bmScene?.cost?.(), num, icoHidden: !shown(ico), font: getComputedStyle(document.body).fontFamily,
        clock: shown(time) && /^\d\d:\d\d$/.test(time.textContent), foxAtHome: shown(fox), modes: [...document.querySelectorAll('#welcome-modes button')].map(b => b.dataset.m) };
      const bar = document.getElementById('pet-bar'), box = e => e.getBoundingClientRect();
      out.barAtHome = shown(bar);   // v3.68.0: the friend's picker went on showing with the friend hidden
      await window.bmApp.setPlayMode('pet'); await wait(400);
      out.foxInPet = shown(fox); out.skyInPet = shown(document.getElementById('scene-canvas')); out.restInPet = !!window.__bmScene?.resting;
      { const f = box(fox), b = box(bar); out.barInPet = { shown: shown(bar), under: b.top >= f.top + f.height * 0.5 && b.top < f.bottom + 120, centred: Math.abs((b.left + b.width / 2) - (f.left + f.width / 2)) < 30 }; }
      await window.bmApp.setPlayMode('fox'); await wait(400);
      window.bmApp.applyTheme('modern-dawn'); await wait(900);
      const c = document.getElementById('scene-canvas').getBoundingClientRect(), w = ws.getBoundingClientRect();
      out.dawn = { l: Math.round(c.left - w.left), t: Math.round(c.top - w.top), w: Math.round(c.width), ww: Math.round(w.width), clock: shown(time) };
      window.bmApp.applyTheme('dark'); await wait(500);
      out.after = { scene: window.__bmScene?.def?.id || null, cls: ws.className };
      return out;
    });
    if (r.scene !== 'sky') throw new Error('Modern\'s Home has no sky: ' + JSON.stringify(r));
    if (!/counter\(/.test(r.num) || !r.icoHidden) throw new Error('the sections are not numbered: ' + r.num);
    if (!/Figtree/.test(r.font)) throw new Error('Modern\'s font is not Figtree: ' + r.font);
    if (!r.clock) throw new Error('no clock on Modern\'s Home');
    if (r.foxAtHome) throw new Error('the fox is in front of the scene');
    if (r.modes.join() !== 'fox,pet' && !r.modes.join().startsWith('fox,pet,')) throw new Error('the modes are ' + r.modes.join());
    if (!r.foxInPet || r.skyInPet || !r.restInPet) throw new Error('Fox mode does not show the fox alone with the sky resting: ' + JSON.stringify(r));
    if (r.barAtHome) throw new Error('the friend\'s picker shows on Modern\'s Home with no friend there');
    if (!r.barInPet.shown || !r.barInPet.under || !r.barInPet.centred) throw new Error('in the friend\'s mode its picker is not under it: ' + JSON.stringify(r.barInPet));
    if (r.dawn.l < 20 || r.dawn.t < 20 || r.dawn.w > r.dawn.ww - 40 || r.dawn.clock) throw new Error('Modern Dawn\'s print is not in a mount: ' + JSON.stringify(r.dawn));
    if (r.after.scene && r.after.scene !== null && /has-scene/.test(r.after.cls)) throw new Error('Dark kept the sky: ' + JSON.stringify(r.after));
    console.log(`      (the sky drew ${r.cost?.frames ?? 0} frames)`);
  });

  await step('GPU fluid solver builds and steps in real Chromium, or refuses cleanly', async () => {
    const r = await page.evaluate(async () => {
      const { FluidFX } = await import('./js/fluid.js');
      const c = document.createElement('canvas'); c.width = 320; c.height = 200;
      c.style.cssText = 'position:fixed;left:0;top:0;width:320px;height:200px'; document.body.appendChild(c);
      let fx;
      try { fx = new FluidFX(c); } catch (e) { c.remove(); return { built: false, why: e.message }; }
      fx.setPalette('dark'); fx.setMode('fluid');
      await new Promise(r => setTimeout(r, 900));
      const gl = fx.gl, err = gl.getError();
      fx.destroy(); c.remove();
      return { built: true, glError: err };
    });
    if (r.built && r.glError !== 0) throw new Error('GL error 0x' + r.glError.toString(16) + ' after running the solver');
    console.log(`      (${r.built ? 'ran on the GPU path' : 'refused: ' + r.why})`);
  });

  // The Snow theme (v3.21.0): snowfall that clears around the pointer, and a
  // Santa hat on the fox, 3D and flat. This part runs Lite, where the app
  // skips the effects layer and uses the flat fox, so the snow and the 3D fox
  // are built here on test canvases.
  await step('Snow: flakes fall and swirl away from the pointer, and the fox wears a hat', async () => {
    const r = await page.evaluate(async () => {
      const out = {};
      const { ThemeFX } = await import('./js/theme-fx.js');
      const c = document.createElement('canvas');
      c.style.cssText = 'position:fixed;left:100px;top:50px;width:400px;height:300px';
      document.body.appendChild(c);
      const fx = new ThemeFX(c); fx._resize(); fx.setMode('snow'); fx.pause();
      out.flakes = fx._flakes?.length || 0;
      fx.pointer(150, 80);                                  // window coordinates
      out.pointer = [fx._px, fx._py];                       // should be canvas coordinates
      // One flake just right of the pointer, one far from it: only the near one
      // should be pushed (to the right, away from the pointer).
      const f = fx._flakes[0], far = fx._flakes[1];
      Object.assign(f, { x: 70, y: 30, vx: 0, vy: 0 }); Object.assign(far, { x: 350, y: 30, vx: 0, vy: 0 });
      for (let i = 0; i < 12; i++) fx._drawSnow();
      out.near = f.x - 70; out.farMoved = Math.abs(far.x - 350);
      fx.setMode('off'); c.remove();
      bmApp.applyTheme('snow');
      // Lite removes the app's own effects canvas, so a probe with its class
      // checks the CSS rule that makes it visible in Snow.
      const probe = document.createElement('canvas'); probe.className = 'theme-fx-canvas'; document.body.appendChild(probe);
      out.canvasOpacity = getComputedStyle(probe).opacity; probe.remove();
      const hat = document.querySelector('.fox-stage svg.geofox .gf-hat');
      out.flatHatSnow = hat ? getComputedStyle(hat).display : 'no hat';
      bmApp.applyTheme('dark');
      out.flatHatDark = hat ? getComputedStyle(hat).display : 'no hat';
      const { Fox3D } = await import('./js/fox3d.js');
      const fc = document.createElement('canvas'); fc.style.cssText = 'position:fixed;left:0;top:0;width:240px;height:240px';
      document.body.appendChild(fc);
      const fox = new Fox3D(fc); fox.pause();
      const red = theme => {
        fox.setTheme(theme); fox.renderAt(0, 0);
        const px = new Uint8Array(fc.width * fc.height * 4); fox.gl.readPixels(0, 0, fc.width, fc.height, fox.gl.RGBA, fox.gl.UNSIGNED_BYTE, px);
        // The hat's red has far less green than any shade of the fox's orange;
        // a looser filter let 27 antialiased orange edge pixels through on a real GPU.
        let n = 0; for (let i = 0; i < px.length; i += 4) if (px[i] > 150 && px[i + 1] < 60 && px[i + 2] < 90) n++;
        return n;
      };
      out.redSnow = red('snow'); out.redDark = red('dark');
      fox.destroy(); fc.remove();
      return out;
    });
    if (r.flakes < 50) throw new Error('too few flakes: ' + r.flakes);
    if (r.pointer[0] !== 50 || r.pointer[1] !== 30) throw new Error('pointer not converted to canvas coordinates: ' + r.pointer);
    if (!(r.near > 4) || !(r.near > r.farMoved * 2)) throw new Error(`the pointer did not push the flake beside it away: near flake moved ${r.near.toFixed(1)}px right, far one ${r.farMoved.toFixed(1)}px`);
    if (r.canvasOpacity !== '1') throw new Error('the snow canvas is invisible in Snow (opacity ' + r.canvasOpacity + ')');
    if (r.flatHatSnow === 'none' || r.flatHatSnow === 'no hat' || r.flatHatDark !== 'none') throw new Error(`flat fox hat: ${r.flatHatSnow} in Snow, ${r.flatHatDark} in Dark`);
    if (r.redSnow < 300 || r.redSnow < r.redDark * 10) throw new Error(`3D fox hat: ${r.redSnow} red pixels in Snow, ${r.redDark} in Dark`);
    console.log(`      (${r.flakes} flakes; hat ${r.redSnow} red pixels in Snow, ${r.redDark} in Dark)`);
  });

  // v3.67.0: the fox's friends. Each drawn in 3D in its own colours (a picture of each kept), the
  // picker under the flat fox (this part runs Lite) changes the friend, and a blind box gives one and keeps it.
  await step('the fox\'s friends: each drawn in 3D in its own colours, the picker changes the friend, a blind box gives one and keeps it', async () => {
    const r = await page.evaluate(async () => {
      const wait = ms => new Promise(res => setTimeout(res, ms));
      const { Fox3D } = await import('./js/fox3d.js');
      const P = await import('./js/pets/index.js');
      const fc = document.createElement('canvas'); fc.style.cssText = 'position:fixed;left:0;top:0;width:260px;height:260px;z-index:99999;background:#14171c';
      document.body.appendChild(fc);
      const fox = new Fox3D(fc); fox.pause();
      const out = { pets: {} };
      const look = () => {
        fox.renderAt(-12, 4);
        const g = fox.gl, px = new Uint8Array(fc.width * fc.height * 4); g.readPixels(0, 0, fc.width, fc.height, g.RGBA, g.UNSIGNED_BYTE, px);
        const c = { drawn: 0, white: 0, black: 0, grey: 0, orange: 0, tan: 0, pink: 0, green: 0 };
        for (let i = 0; i < px.length; i += 4) {
          const [R, G, B, A] = [px[i], px[i + 1], px[i + 2], px[i + 3]]; if (A < 200) continue; c.drawn++;
          const mx = Math.max(R, G, B), mn = Math.min(R, G, B);
          if (mn > 225) c.white++; else if (mx < 55) c.black++;
          else if (mx - mn < 22 && mx > 120) c.grey++;
          else if (R > 200 && G > 90 && G < 170 && B < 90) c.orange++;
          else if (R > 170 && G > 120 && B > 70 && R - B > 50 && R - B < 140 && G < R - 15) c.tan++;
          if (R > 200 && G > 130 && G < 200 && B > 150 && R - G > 35) c.pink++;
          if (G > 120 && G > R + 40 && G > B + 20) c.green++;
        }
        return { c, url: fc.toDataURL('image/png') };
      };
      for (const p of P.PETS) { await P.show(fox, p.id, 'classic'); out.pets[p.id] = look(); }
      await P.show(fox, 'panda', 'golden'); out.golden = look().c;
      fox.destroy(); fc.remove();
      // the picker, under the flat fox
      localStorage.removeItem('bm_pet');
      const svgName = () => document.querySelector('#fox-stage svg.geofox')?.getAttribute('aria-label');
      out.flat0 = svgName();
      document.getElementById('pet-next').click(); await wait(400);
      out.flat1 = svgName(); out.label1 = document.getElementById('pet-name').textContent;
      const box = await bmApp.petPicker.openBox((() => { const seq = [0.7, 0.995]; return () => seq.shift() ?? 0.1; })());
      out.box = box; out.label2 = document.getElementById('pet-name').textContent; out.flat2 = svgName();
      out.kept = JSON.parse(localStorage.getItem('bm_pet') || 'null');
      out.say = document.getElementById('pet-say').textContent;
      out.modes = [...document.querySelectorAll('#welcome-modes button span')].map(e => e.textContent);
      out.stroke = typeof bmApp.fox.pet === 'function' && (bmApp.fox.pet(1), true);   // not hidden by the animal's name
      await P.show(bmApp.fox, 'fox', 'classic'); localStorage.removeItem('bm_pet'); bmApp.petPicker.pet = 'fox'; bmApp.petPicker.way = 'classic';
      return out;
    });
    for (const [id, v] of Object.entries(r.pets)) fs.writeFileSync(path.join(SHOTS, 'a-pet-' + id + '.png'), Buffer.from(v.url.split(',')[1], 'base64'));
    const c = id => r.pets[id].c, share = (id, k) => c(id)[k] / Math.max(1, c(id).drawn);
    for (const id of Object.keys(r.pets)) if (c(id).drawn < 6000) throw new Error(id + ' drew only ' + c(id).drawn + ' pixels');
    if (share('fox', 'orange') < 0.15) throw new Error('the fox is not orange: ' + JSON.stringify(c('fox')));
    if (share('panda', 'white') < 0.2 || share('panda', 'black') < 0.08) throw new Error('the panda is not black and white: ' + JSON.stringify(c('panda')));
    if (share('kitten', 'grey') < 0.15 || c('kitten').green < 20) throw new Error('the kitten is not grey with green eyes: ' + JSON.stringify(c('kitten')));
    if (share('puppy', 'tan') < 0.15) throw new Error('the puppy is not golden: ' + JSON.stringify(c('puppy')));
    if (c('bunny').pink < 300) throw new Error('the bunny has no pink in its ears: ' + JSON.stringify(c('bunny')));
    if (r.golden.white > c('panda').white * 0.3) throw new Error('the golden panda is still white: ' + JSON.stringify(r.golden));
    if (r.flat0 !== 'BM Player fox' || r.flat1 !== 'BM Player puppy' || r.label1 !== 'Puppy') throw new Error(`the picker: ${r.flat0} then ${r.flat1} (${r.label1})`);
    if (!r.box || r.box.pet !== 'bunny' || r.box.way !== 'aurora' || !r.box.secret) throw new Error('the box gave ' + JSON.stringify(r.box));
    if (r.label2 !== 'Bunny · Aurora' || r.flat2 !== 'BM Player bunny' || !/secret/.test(r.say)) throw new Error(`after the box: ${r.label2}, ${r.flat2}, said "${r.say}"`);
    if (!r.kept || r.kept.pet !== 'bunny' || !r.kept.found.includes('bunny:aurora') || r.kept.boxes !== 1) throw new Error('kept: ' + JSON.stringify(r.kept));
    if (!r.stroke) throw new Error('the friend cannot be stroked');
    console.log(`      (${Object.entries(r.pets).map(([k, v]) => k + ' ' + v.c.drawn).join(', ')} pixels; the box: ${r.box.pet}, ${r.box.way}; modes ${r.modes.join('/')})`);
  });

  // v3.67.0: the Tools tab. Its list and search, tools that run in the page (JSON, checksums, a QR code,
  // a ZIP made and read back, a file locked and unlocked), and the media tools for real in mpv.
  await step('the Tools tab: the list and search, page tools that work, and mpv converting a song and making a GIF', async () => {
    const r = await page.evaluate(async ({ tone, video }) => {
      const wait = ms => new Promise(res => setTimeout(res, ms));
      bmApp.switchDest('tools');
      for (let i = 0; i < 50 && !window.bmTools; i++) await wait(100);
      const T = window.bmTools, out = {};
      out.tiles = document.querySelectorAll('#tools-list .tl-tile').length;
      out.groups = [...document.querySelectorAll('#tools-list .tl-sec-h')].map(e => e.textContent);
      const search = document.getElementById('tools-search');
      search.value = 'gif'; search.dispatchEvent(new Event('input')); out.gif = document.querySelector('#tools-list .tl-tile .tl-tile-name')?.textContent;
      search.value = 'zzqqxx'; search.dispatchEvent(new Event('input')); out.none = !!document.querySelector('#tools-list .gm-none');
      search.value = ''; search.dispatchEvent(new Event('input'));
      // JSON
      await T.show('json'); let ta = document.querySelector('#tools-panel textarea');
      ta.value = '{"b":1,"a":[true,null]}'; ta.dispatchEvent(new Event('input')); await wait(150);
      out.json = document.querySelector('#tools-panel .tl-status').textContent; out.jsonOut = document.querySelectorAll('#tools-panel textarea')[1].value;
      // checksums of a text
      await T.show('hash'); const mode = document.querySelector('#tools-panel select'); mode.value = 'text'; mode.dispatchEvent(new Event('change'));
      ta = document.querySelector('#tools-panel textarea'); ta.value = 'abc'; ta.dispatchEvent(new Event('input')); await wait(400);
      out.sums = Object.fromEntries([...document.querySelectorAll('#tools-panel .tl-sum')].map(e => [e.querySelector('b').textContent, e.querySelector('code').textContent]));
      // a QR code
      await T.show('qr'); ta = document.querySelector('#tools-panel textarea'); ta.value = 'https://github.com/BritMat/bm-player'; ta.dispatchEvent(new Event('input')); await wait(400);
      out.qr = document.querySelectorAll('#tools-panel .tl-qr svg path').length;
      // ZIP and lock round trips, with the tools' own code
      const F = await import('./js/tools/files.js');
      const zip = await F.makeZip([{ name: 'a.txt', data: new TextEncoder().encode('hello hello hello hello') }, { name: 'é/b.bin', data: new Uint8Array([1, 2, 3]) }]);
      const back = F.readZip(new Uint8Array(await zip.arrayBuffer()));
      out.zip = [back.map(e => e.name).join(','), new TextDecoder().decode(await back[0].read())];
      const locked = await F.lock('secret.txt', new TextEncoder().encode('top secret'), 'correct horse');
      const un = await F.unlock(locked, 'correct horse'); out.lock = [un.name, new TextDecoder().decode(un.data)];
      try { await F.unlock(locked, 'wrong one!'); out.wrongPass = 'opened'; } catch (e) { out.wrongPass = e.message; }
      // media, in mpv: a song to MP3, and a GIF from the video
      out.caps = await window.api.tools.caps();
      const runJob = job => new Promise(async res => {
        const r = await window.api.tools.run(job);
        if (r.error) return res({ error: r.error });
        const iv = setInterval(async () => {}, 1000);
        window.__toolsDone = window.__toolsDone || new Map();
        const t0 = Date.now();
        while (Date.now() - t0 < 60000) { const d = window.__toolsSeen?.get(r.id); if (d) { clearInterval(iv); return res({ ...d, prog: (window.__toolsProg?.get(r.id) || []).length }); } await wait(200); }
        clearInterval(iv); res({ error: 'no answer in 60 s' });
      });
      if (!window.__toolsSeen) { window.__toolsSeen = new Map(); window.__toolsProg = new Map(); window.api.tools.onDone(d => window.__toolsSeen.set(d.id, d)); window.api.tools.onProgress(d => { const l = window.__toolsProg.get(d.id) || []; l.push(d.pct); window.__toolsProg.set(d.id, l); }); }
      out.mp3 = await runJob({ kind: 'audio', file: tone, format: 'mp3', bitrate: 128, label: 'converted' });
      if (out.mp3.out) out.mp3info = await window.api.tools.probe(out.mp3.out);
      if (video) { out.gif2 = await runJob({ kind: 'gif', file: video, start: 0, end: 1.5, fps: 10, width: 240 }); if (out.gif2.out) out.gifinfo = await window.api.tools.probe(out.gif2.out); }
      out.subs = await runJob({ kind: 'subs', file: tone, model: 'tiny', lang: 'en' });   // whisper's stand-in on Linux (BM_WHISPER_CLI)
      out.bad = await window.api.tools.run({ kind: 'video', file: '/no/such/file.mp4' });
      // the media tool's page: a file chosen in it
      await T.show('convertVideo'); out.convertPage = !!document.querySelector('#tools-panel .tl-drop');
      T.back();
      bmApp.switchDest('video');
      return out;
    }, { tone: TONE, video: VIDEO });
    if (r.tiles < 100) throw new Error('only ' + r.tiles + ' tools listed');   // v3.72.0: 100 with the photo tools
    if (r.groups.join() !== 'Video,Sound,Images,PDF,Files,Text and code,Colour,Make,Numbers') throw new Error('groups: ' + r.groups.join());
    if (r.gif !== 'Make a GIF' || !r.none) throw new Error(`search: "gif" found ${r.gif}, nonsense found ${r.none ? 'nothing' : 'something'}`);
    if (!/^Valid JSON/.test(r.json) || !r.jsonOut.includes('"a": [')) throw new Error('JSON: ' + r.json + ' / ' + r.jsonOut);
    if (r.sums['SHA-256'] !== 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad' || r.sums.MD5 !== '900150983cd24fb0d6963f7d28e17f72') throw new Error('checksums of abc: ' + JSON.stringify(r.sums));
    if (r.qr !== 1) throw new Error('no QR code drawn');
    if (r.zip[0] !== 'a.txt,é/b.bin' || r.zip[1] !== 'hello hello hello hello') throw new Error('ZIP: ' + JSON.stringify(r.zip));
    if (r.lock.join() !== 'secret.txt,top secret' || !/password/.test(r.wrongPass)) throw new Error('lock: ' + JSON.stringify(r.lock) + ' / ' + r.wrongPass);
    if (!r.caps.oac?.includes('libmp3lame')) throw new Error('mpv has no MP3 encoder: ' + JSON.stringify(r.caps).slice(0, 120));
    if (!r.mp3.ok || !(r.mp3info?.duration > 29 && r.mp3info.duration < 31) || r.mp3info.acodec !== 'mp3') throw new Error('MP3: ' + JSON.stringify(r.mp3) + ' ' + JSON.stringify(r.mp3info));
    if (r.mp3.prog < 1) throw new Error('no progress reported');   // a 30 s song takes well under a second here
    if (VIDEO && (!r.gif2?.ok || r.gifinfo?.w !== 240)) throw new Error('GIF: ' + JSON.stringify(r.gif2) + ' ' + JSON.stringify(r.gifinfo));
    if (!r.bad?.error) throw new Error('a file that is not there was taken: ' + JSON.stringify(r.bad));
    if (process.platform !== 'win32') {
      if (!r.subs?.ok || !/\.en\.srt$/.test(r.subs.out) || !fs.readFileSync(r.subs.out, 'utf8').includes('Words from the stand-in')) throw new Error('subtitles to a file: ' + JSON.stringify(r.subs));
    }
    if (!r.convertPage) throw new Error('the converter has no place to drop a file');
    console.log(`      (${r.tiles} tools; MP3 ${(r.mp3.size / 1024).toFixed(0)} KB in ${r.mp3.prog} steps${VIDEO ? ', GIF ' + (r.gif2.size / 1024).toFixed(0) + ' KB' : ''})`);
  });

  // v3.70.0: the new sound and video tools, in mpv for real: a song changed, songs and videos joined, the
  // silences taken out, a sheet of stills and a video cut to a square and sped up; and the page's own
  // sound tools open and work (a metronome that ticks, a phone number's tones saved).
  await step('the Tools tab\'s new tools: a song changed, joins, the silences out, a sheet of stills, a video\'s shape and speed', async () => {
    const r = await page.evaluate(async ({ tone, video, pauses }) => {
      const wait = ms => new Promise(res => setTimeout(res, ms));
      const out = {};
      if (!window.__toolsSeen) { window.__toolsSeen = new Map(); window.__toolsProg = new Map(); window.api.tools.onDone(d => window.__toolsSeen.set(d.id, d)); window.api.tools.onProgress(d => { const l = window.__toolsProg.get(d.id) || []; l.push(d.pct); window.__toolsProg.set(d.id, l); }); }
      const runJob = async job => {
        const r = await window.api.tools.run(job);
        if (r.error) return { error: r.error };
        const t0 = Date.now();
        while (Date.now() - t0 < 120000) { const d = window.__toolsSeen.get(r.id); if (d) return d; await wait(200); }
        return { error: 'no answer in 120 s' };
      };
      const probe = f => window.api.tools.probe(f);
      out.changed = await runJob({ kind: 'audio', file: tone, format: 'mp3', bitrate: 128, speed: 1.25, pitch: -2, gain: 3, label: 'changed' });
      if (out.changed.out) out.changedInfo = await probe(out.changed.out);
      out.joinedSound = await runJob({ kind: 'join', files: [tone, pauses], durations: [30, 11], mode: 'audio', format: 'mp3', bitrate: 128 });
      if (out.joinedSound.out) out.joinedSoundInfo = await probe(out.joinedSound.out);
      out.quiet = await runJob({ kind: 'quiet', file: pauses, duration: 11, threshold: -50, minGap: 1, leave: 0.4, format: 'wav' });
      if (out.quiet.out) out.quietInfo = await probe(out.quiet.out);
      out.none = await runJob({ kind: 'quiet', file: tone, duration: 30, threshold: -50, minGap: 1, leave: 0.4, format: 'mp3' });
      if (video) {
        const vi = await probe(video);
        out.sheet = await runJob({ kind: 'sheet', file: video, duration: vi.duration, cols: 4, rows: 3, width: 160, format: 'png' });
        out.shape = await runJob({ kind: 'video', file: video, codec: 'h264', format: 'mp4', quality: 'smaller', audio: vi.audio ? 'aac' : 'none', crop: '1:1', speed: 2, srcFps: vi.fps, rotate: vi.rotate, start: 0, end: 6, label: 'edited' });
        if (out.shape.out) out.shapeInfo = await probe(out.shape.out);
        out.joinedVideo = await runJob({ kind: 'join', files: [video, video], durations: [vi.duration, vi.duration], rotations: [0, 0], mode: 'video', w: 320, h: 320, fps: 25, quality: 'smaller', audio: vi.audio ? 'aac' : 'none' });
        if (out.joinedVideo.out) out.joinedVideoInfo = await probe(out.joinedVideo.out);
        out.joinProg = (window.__toolsProg.get([...window.__toolsSeen.keys()].pop()) || []).length;
      }
      // the page's own: the metronome ticks, the phone's tones are saved as a WAV
      bmApp.switchDest('tools');
      for (let i = 0; i < 50 && !window.bmTools; i++) await wait(100);
      await window.bmTools.show('metronome');
      [...document.querySelectorAll('#tools-panel button')].find(b => b.textContent === 'Start').click();
      await wait(1300);
      out.beat = document.querySelectorAll('#tools-panel .tl-beats i.on').length;
      out.tiles = [...document.querySelectorAll('#tools-list .tl-tile')].length;
      window.bmTools.back();
      out.stopped = !document.querySelector('#tools-panel .tl-beats');
      bmApp.switchDest('video');
      return out;
    }, { tone: TONE, video: VIDEO, pauses: PAUSES });
    const bad = (what, d) => { throw new Error(what + ': ' + JSON.stringify(d).slice(0, 300)); };
    if (!r.changed.ok || !(Math.abs(r.changedInfo?.duration - 24) < 0.5)) bad('a song 1.25 times as fast should last 24 s', [r.changed, r.changedInfo]);
    if (!r.joinedSound.ok || !(Math.abs(r.joinedSoundInfo?.duration - 41) < 0.6)) bad('30 s and 11 s joined', [r.joinedSound, r.joinedSoundInfo]);
    if (!r.quiet.ok || r.quiet.cut !== 1 || !(Math.abs(r.quietInfo?.duration - 8.4) < 0.15)) bad('the 3 s pause taken out, 0.4 s left', [r.quiet, r.quietInfo]);
    if (r.none.ok || !r.none.none) bad('a tone with no pause', r.none);
    if (VIDEO) {
      if (!r.sheet.ok || !/ \(stills\)\.png$/.test(r.sheet.out) || !fs.existsSync(r.sheet.out)) bad('a sheet of stills', r.sheet);
      const png = fs.readFileSync(r.sheet.out), w = png.readUInt32BE(16), hh = png.readUInt32BE(20);
      if (w < 4 * 160 || w > 4 * 160 + 60 || hh < 3 * 90 || hh > 3 * 90 + 60) bad('the sheet\'s size', [w, hh]);
      if (!r.shape.ok || r.shapeInfo?.w !== r.shapeInfo?.h || !(Math.abs(r.shapeInfo?.duration - 3) < 0.3)) bad('6 s cut square and twice as fast', [r.shape, r.shapeInfo]);
      if (!r.joinedVideo.ok || r.joinedVideoInfo?.w !== 320 || r.joinedVideoInfo?.h !== 320 || !(r.joinedVideoInfo?.duration > 115)) bad('a video joined to itself, fitted to 320 square', [r.joinedVideo, r.joinedVideoInfo]);
    }
    if (r.beat !== 1) bad('the metronome lit no beat', r.beat);
    for (const k of ['changed', 'joinedSound', 'quiet', 'sheet', 'shape', 'joinedVideo']) if (r[k]?.out) try { fs.rmSync(r[k].out, { force: true }); } catch {}
    console.log(`      (changed ${r.changedInfo.duration.toFixed(1)} s, joined ${r.joinedSoundInfo.duration.toFixed(1)} s, pause out: ${r.quietInfo.duration.toFixed(2)} s${VIDEO ? ', square ' + r.shapeInfo.w + 'x' + r.shapeInfo.h + ' ' + r.shapeInfo.duration.toFixed(1) + ' s, joined video ' + r.joinedVideoInfo.duration.toFixed(0) + ' s in ' + r.joinProg + ' steps' : ''})`);
  });

  // v3.72.0: the photo tools, in the page: a picture made here is dropped on each, and what they draw is read back
  await step('the Tools tab\'s photo tools: filters, a background taken off, words, a circle, pictures joined, icons, an SVG tidied, a frame', async () => {
    const r = await page.evaluate(async () => {
      const wait = ms => new Promise(res => setTimeout(res, ms));
      bmApp.switchDest('tools');
      for (let i = 0; i < 50 && !window.bmTools; i++) await wait(100);
      const T = window.bmTools, out = {};
      // a white picture with a red disc and a blue bar
      const pic = async (w, h, name) => {
        const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
        g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.fillStyle = '#d02020'; g.beginPath(); g.arc(w / 2, h / 2, h / 4, 0, 7); g.fill();
        g.fillStyle = '#2040c0'; g.fillRect(w * 0.1, h * 0.75, w * 0.3, h * 0.1);
        return new File([await new Promise(ok => c.toBlob(ok, 'image/png'))], name, { type: 'image/png' });
      };
      const a = await pic(640, 400, 'one.png'), b = await pic(320, 200, 'two.png');
      const panel = () => document.getElementById('tools-panel');
      const open = async (id, files) => { await T.show(id); panel().querySelector('.tl-drop').take(files); };
      const shown = async () => { for (let i = 0; i < 40; i++) { const v = panel().querySelector('canvas.tl-canvas:not([hidden])'); if (v) { await wait(60); return v; } await wait(50); } return null; };
      const px = (c, x, y) => [...c.getContext('2d').getImageData(Math.round(x), Math.round(y), 1, 1).data];
      // a filter: grey
      await open('photoFilters', [a]); let v = await shown();
      out.grey = v && { w: v.width, h: v.height, mid: px(v, v.width / 2, v.height / 2) };
      // the background taken off: the corners see-through, the disc kept
      await open('cutBackground', [a]); v = await shown();
      out.cut = v && { corner: px(v, 2, 2)[3], disc: px(v, v.width / 2, v.height / 2)[3], said: panel().querySelector('.tl-status').textContent };
      // words on it: the preview changes when words are typed
      await open('memeText', [a]); v = await shown(); const before = v.toDataURL();
      const words = panel().querySelector('input.tl-in'); words.value = 'TOP WORDS'; words.dispatchEvent(new Event('input')); await wait(150);
      out.meme = before !== panel().querySelector('canvas.tl-canvas').toDataURL();
      // a circle for a profile picture: square, its corner see-through
      await open('borders', [a]); const shape = panel().querySelector('select'); shape.value = 'circle'; shape.dispatchEvent(new Event('input')); await wait(150); v = await shown();
      out.circle = v && { w: v.width, h: v.height, corner: px(v, 1, 1)[3], mid: px(v, v.width / 2, v.height / 2)[3] };
      // two joined in a column, the same width
      await open('imageJoin', [a, b]); v = await shown();
      out.join = v && { w: v.width, h: v.height };
      // icons: six sizes shown
      await open('iconMaker', [a]); await wait(200);
      out.icons = [...panel().querySelectorAll('.tl-icon')].map(c => c.width).join();
      // colour blind eyes: four at once
      await open('colourBlind', [a]); v = await shown();
      out.blind = v && { w: v.width, h: v.height };
      // a screenshot in a browser window
      await open('screenFrame', [a]); v = await shown();
      out.frame = v && { w: v.width, h: v.height };
      // an SVG tidied: the editor's parts and the comment gone, the numbers shortened
      await T.show('svgTidy');
      const src = panel().querySelector('textarea');
      src.value = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" viewBox="0 0 100 100" inkscape:version="1.3"><!-- made by hand --><metadata>x</metadata><g></g><circle cx="50.123456" cy="49.987654" r="10.5000001" fill="#e8907a"/></svg>';
      src.dispatchEvent(new Event('input')); await wait(150);
      const tidied = panel().querySelectorAll('textarea')[1].value;
      out.svg = { inkscape: /inkscape/.test(tidied), comment: /made by hand/.test(tidied), metadata: /metadata/.test(tidied), cx: /cx="50.12"/.test(tidied), colours: panel().querySelector('.tl-facts')?.textContent.includes('#e8907a') };
      // the pure parts on real canvases: a frame, an art effect, a part hidden
      const Q = await import('./js/tools/picture.js'), P = await import('./js/tools/photo.js');
      const img = new Image(); img.src = URL.createObjectURL(a); await img.decode();
      out.phone = (c => [c.width > 640, c.height > 400])(Q.frameShot(img, 'phone', { bg: 'grad' })).join();
      const big = document.createElement('canvas'); big.width = 640; big.height = 400; big.getContext('2d').drawImage(img, 0, 0);
      const pix = P.artEffect(big, 'pixel', 1, { colours: 8 }); const cols = new Set(); const d = pix.getContext('2d').getImageData(0, 0, 640, 400).data; for (let i = 0; i < d.length; i += 4) cols.add(d[i] << 16 | d[i + 1] << 8 | d[i + 2]);
      out.pixel = cols.size;
      P.hideBoxes(big, [{ x: 220, y: 100, w: 200, h: 200 }], 'black'); out.hidden = px(big, 320, 200).slice(0, 3).join();
      T.back();
      bmApp.switchDest('video');
      return out;
    });
    const bad = (what, d) => { throw new Error(what + ': ' + JSON.stringify(d)); };
    if (!r.grey || r.grey.w !== 640 || r.grey.mid[0] !== r.grey.mid[1] || r.grey.mid[1] !== r.grey.mid[2]) bad('the grey filter', r.grey);
    if (!r.cut || r.cut.corner !== 0 || r.cut.disc !== 255 || !/rgb\(255, 255, 255\)/.test(r.cut.said)) bad('the white background taken off', r.cut);
    if (!r.meme) bad('the words did not change the picture', r.meme);
    if (!r.circle || r.circle.w !== r.circle.h || r.circle.w !== 400 || r.circle.corner !== 0 || r.circle.mid !== 255) bad('the circle', r.circle);
    if (!r.join || Math.abs(r.join.w / r.join.h - 0.8) > 0.01) bad('two joined in a column, the second made as wide as the first (640 by 800, shown smaller)', r.join);
    if (r.icons !== '16,32,48,64,128,256') bad('the icons shown', r.icons);
    if (!r.blind || r.blind.w < 600 || r.blind.h < 400) bad('four views side by side', r.blind);
    if (!r.frame || r.frame.w <= 640 || r.frame.h <= 400) bad('the frame round a screenshot', r.frame);
    if (r.svg.inkscape || r.svg.comment || r.svg.metadata || !r.svg.cx || !r.svg.colours) bad('the SVG tidied', r.svg);
    if (r.phone !== 'true,true' || r.pixel > 8 || r.pixel < 2 || r.hidden !== '0,0,0') bad('frame, pixel art and a part hidden', [r.phone, r.pixel, r.hidden]);
    console.log(`      (filters, a cut-out, a circle ${r.circle.w} px, a join ${r.join.w}x${r.join.h}, icons ${r.icons}, pixel art in ${r.pixel} colours)`);
  });

  // Control icons (v3.25.0): the music player, mini player, PiP bar, prompts
  // and close buttons showed emoji, which every system draws differently (the
  // shuffle was an orange square). Every control must now hold a drawn icon,
  // and with nothing loaded the play buttons show play, not pause.
  await step('every player control shows a drawn icon, not an emoji', async () => {
    const r = await page.evaluate(() => {
      const glyph = /[\u2190-\u21FF\u2300-\u23FF\u25A0-\u25FF\u2600-\u27BF\u2B00-\u2BFF]|[\uD83C-\uD83E][\uDC00-\uDFFF]/;
      const sel = '#controls-bar button, [id^="np-btn"], .mmp-ctrl, #pip-overlay button, [data-icon]';
      const els = [...document.querySelectorAll(sel)];
      const bad = els.filter(e => glyph.test(e.textContent) || !e.querySelector('svg.ico')).map(e => e.id || e.className);
      const idle = ['np-btn-play', 'mmp-play', 'pip-play'].map(id => document.getElementById(id)?.dataset.icon);
      return { count: els.length, bad, idle };
    });
    if (r.count < 30) throw new Error('only ' + r.count + ' controls found');
    if (r.bad.length) throw new Error('controls without a drawn icon or still showing a glyph: ' + r.bad.slice(0, 6).join(', '));
    if (r.idle.some(i => i !== 'play')) throw new Error('with nothing loaded the play buttons show ' + r.idle.join('/'));
    console.log(`      (${r.count} controls, all drawn icons)`);
  });

  // The right-click menu (v3.27.0): a short standard menu with submenus. It
  // showed seven expanded sections at once, with a close button among them.
  await step('the right-click menu is short, with submenus that open on hover', async () => {
    // v3.60.0: the pointer away first. On the laptop it was left where the menu opens, so
    // Chromium's hover after layout opened a submenu "before any hover", and the menu left
    // open by that failure then kept ? from the next step.
    await page.mouse.move(4, 4); await page.waitForTimeout(50);
    try { await ctxMenuCheck(); } finally { await page.evaluate(() => bmApp._closeCtxPanel()).catch(() => {}); }
  });
  async function ctxMenuCheck () {
    await page.evaluate(() => bmApp._openCtxPanel(300, 200));
    await page.waitForTimeout(200);
    const r = await page.evaluate(() => {
      const p = document.getElementById('ctx-panel'), vis = e => e.offsetParent !== null;
      const rows = [...p.querySelectorAll(':scope > .ctx-group > .ctx-item, :scope > .ctx-has-sub > .ctx-label')].filter(vis).map(e => e.textContent.trim());
      const subsOpen = [...p.querySelectorAll('.ctx-sub')].filter(x => getComputedStyle(x).display !== 'none').length;
      return { rows, subsOpen, close: !!document.getElementById('ctx-close') };
    });
    if (r.close) throw new Error('the menu still has a close button');
    if (r.subsOpen) throw new Error(r.subsOpen + ' submenus open before any hover');
    if (r.rows.length > 16) throw new Error(`${r.rows.length} rows at the top level: ${r.rows.join(', ')}`);
    await page.hover('#ctx-sec-quick > .ctx-label');
    await page.waitForTimeout(400);
    const opened = await page.evaluate(() => getComputedStyle(document.querySelector('#ctx-sec-quick > .ctx-sub')).display);
    await page.evaluate(() => bmApp._closeCtxPanel());
    if (opened === 'none') throw new Error('hovering Volume did not open its submenu');
    console.log(`      (${r.rows.length} rows with nothing playing: ${r.rows.join(', ')})`);
  }

  // Readable menus in every theme (v3.34.0). In Light the dropdowns were dark
  // with dark text, 1.04 to 1, readable only under the pointer, from colours
  // fixed in index.html. Every row and every menu-strip label must reach 4.5
  // to 1. Colours are resolved by the browser (painted onto one pixel, any
  // notation, any transparency), transitions off, from each theme's page colour.
  await step('every theme\'s menus are readable', async () => {
    await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation-duration: 0s !important; }' });
    const r = await page.evaluate(async () => {
      const cv = document.createElement('canvas'); cv.width = cv.height = 1; const g = cv.getContext('2d', { willReadFrequently: true });
      const px = () => { const d = g.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2]]; };
      const lum = c => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
      const ratio = el => {
        const chain = []; for (let e = el; e; e = e.parentElement) chain.unshift(e);
        g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() || '#808080'; g.fillRect(0, 0, 1, 1);
        for (const e of chain) { g.fillStyle = getComputedStyle(e).backgroundColor; g.fillRect(0, 0, 1, 1); }
        const bg = px(); g.fillStyle = getComputedStyle(el).color; g.fillRect(0, 0, 1, 1); const fg = px();
        const a = lum(fg), b = lum(bg); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      };
      const themes = [...new Set([...document.querySelectorAll('[data-theme]')].map(e => e.dataset.theme).filter(Boolean))];
      const out = {};
      for (const t of themes) {
        bmApp.applyTheme(t); await new Promise(z => setTimeout(z, 60));
        let rows = 99, labels = 99;
        for (const drop of document.querySelectorAll('.mi-drop')) {
          drop.style.display = 'flex';
          for (const row of drop.querySelectorAll('.mr')) if (row.offsetHeight) rows = Math.min(rows, ratio(row));
          drop.style.display = '';
        }
        for (const l of document.querySelectorAll('.menu-toolbar .mi-label')) if (l.offsetHeight) labels = Math.min(labels, ratio(l));
        out[t] = [+rows.toFixed(2), +labels.toFixed(2)];
      }
      bmApp.applyTheme('dark');
      return out;
    });
    const bad = Object.entries(r).filter(([, [rows, labels]]) => rows < 4.5 || labels < 4.5);
    if (Object.keys(r).length < 10) throw new Error('only ' + Object.keys(r).length + ' themes found');
    if (bad.length) throw new Error('hard to read: ' + bad.map(([t, [a, b]]) => `${t} rows ${a} labels ${b}`).join(', '));
    const all = Object.values(r).flat();
    console.log(`      (${Object.keys(r).length} themes, lowest contrast ${Math.min(...all).toFixed(2)} to 1)`);
  });

  // The keyboard shortcuts list (v3.30.0): ? opens it, the Tools menu too,
  // and Esc closes it without also stopping playback.
  await step('the keyboard shortcuts list opens with ? and from Tools, and Esc only closes it', async () => {
    await page.keyboard.press('Shift+Slash'); await page.waitForTimeout(250);
    const a = await page.evaluate(() => { const o = document.getElementById('kb-overlay'); return { open: !o.classList.contains('hidden'), rows: o.querySelectorAll('.kb-row').length, groups: [...o.querySelectorAll('.kb-group h3')].map(h => h.textContent) }; });
    await page.evaluate(() => { window.__stops = 0; const st = bmApp.stop.bind(bmApp); bmApp.stop = (...x) => { window.__stops++; return st(...x); }; });
    await page.keyboard.press('Escape'); await page.waitForTimeout(250);
    const b = await page.evaluate(() => ({ open: !document.getElementById('kb-overlay').classList.contains('hidden'), stops: window.__stops }));
    await page.evaluate(() => document.querySelector('.mr[data-a="shortcuts"]')?.click()); await page.waitForTimeout(250);
    const c = await page.evaluate(() => !document.getElementById('kb-overlay').classList.contains('hidden'));
    await page.evaluate(() => bmApp.toggleShortcuts(false));
    if (!a.open) throw new Error('? did not open the list');
    if (a.rows < 30 || a.groups.length !== 5) throw new Error(`the list has ${a.rows} rows in ${a.groups.length} groups`);
    if (b.open) throw new Error('Esc did not close the list');
    if (b.stops) throw new Error('Esc also stopped playback');
    if (!c) throw new Error('the Tools menu item did not open the list');
    console.log(`      (${a.rows} shortcuts: ${a.groups.join(', ')})`);
  });

  // Volume sliders (v3.25.3): filled with the theme's colours up to the thumb,
  // whether the value comes from a drag or from code (keys, wheel, mpv).
  await step('volume sliders fill with the theme up to the thumb', async () => {
    const r = await page.evaluate(() => ['volume-slider', 'np-volume', 'ctx-vol'].map(id => {
      const s = document.getElementById(id); if (!s) return { id, missing: true };
      const was = s.value;
      s.value = 75;                                     // set from code: no event fires
      const fromCode = parseFloat(s.style.getPropertyValue('--fill'));
      s.value = 26; s.dispatchEvent(new Event('input')); // a drag
      const fromDrag = parseFloat(s.style.getPropertyValue('--fill'));
      s.value = was;
      const bg = getComputedStyle(s).backgroundImage;
      return { id, fromCode, fromDrag, max: +s.max, gradient: bg.startsWith('linear-gradient') };
    }));
    for (const x of r) {
      if (x.missing) throw new Error(x.id + ' is missing');
      const want = v => (v / x.max) * 100;
      if (Math.abs(x.fromCode - want(75)) > 0.1) throw new Error(`${x.id}: 75 of ${x.max} filled ${x.fromCode}%, expected ${want(75).toFixed(1)}%`);
      if (Math.abs(x.fromDrag - want(26)) > 0.1) throw new Error(`${x.id}: a drag to 26 filled ${x.fromDrag}%`);
      if (!x.gradient) throw new Error(x.id + ' has no theme fill');
    }
    console.log(`      (75 of ${r[0].max} fills ${r[0].fromCode.toFixed(1)}% of the track)`);
  });

  // About BM Player: an in-app window with the author and links (v3.20.0).
  await step('About opens from the menu, with the version, author and links', async () => {
    // Recorded where links really leave the app: shell.openExternal in the main
    // process. The page's window.api is a read-only copy from contextBridge.
    await app.evaluate(({ shell }) => { global.__opened = []; global.__realOpen = shell.openExternal; shell.openExternal = async u => { global.__opened.push(u); }; });
    await page.evaluate(() => document.querySelector('.mr[data-a="about"]').click());
    await page.waitForTimeout(400);
    const r = await page.evaluate(() => {
      const d = document.getElementById('about-dialog');
      return { shown: d && !d.classList.contains('hidden'), version: document.getElementById('about-version').textContent,
               name: document.querySelector('.about-name')?.textContent,
               urls: [...d.querySelectorAll('.about-link')].map(b => b.dataset.url), focus: document.activeElement?.id };
    });
    await shot('about');
    await page.click('.about-link[data-url^="mailto:"]');
    await page.keyboard.press('Escape'); await page.waitForTimeout(200);
    await page.waitForTimeout(300);
    const after = { hidden: await page.evaluate(() => document.getElementById('about-dialog').classList.contains('hidden')),
                    opened: await app.evaluate(() => global.__opened) };
    await app.evaluate(({ shell }) => { shell.openExternal = global.__realOpen; });
    if (!r.shown) throw new Error('About did not open');
    if (!/^Version \d/.test(r.version)) throw new Error('no version shown: ' + r.version);
    if (r.name !== 'Bristo') throw new Error('author missing');
    for (const u of ['https://github.com/BritMat', 'mailto:reach.bristo@gmail.com', 'https://github.com/BritMat/bm-player', 'https://github.com/BritMat/bm-player/issues'])
      if (!r.urls.includes(u)) throw new Error('missing link ' + u);
    if (r.focus !== 'about-close') throw new Error('focus did not move into the window');
    if (JSON.stringify(after.opened) !== '["mailto:reach.bristo@gmail.com"]') throw new Error('the email button did not hand over its address: ' + JSON.stringify(after.opened));
    if (!after.hidden) throw new Error('Escape did not close About');
  });

  // The 3D fox (v3.16.0): a real WebGL head, checked at two angles, since a
  // model that only works face-on isn't 3D. Built directly on a test canvas,
  // because this part runs in Lite, where the app uses the flat fox.
  await step('the 3D fox draws in real WebGL, from the front and turned', async () => {
    const r = await page.evaluate(async () => {
      const { Fox3D, createFox } = await import('./js/fox3d.js');
      const c = document.createElement('canvas');
      c.style.cssText = 'position:fixed;left:0;top:0;width:240px;height:240px';
      document.body.appendChild(c);
      let fox; try { fox = new Fox3D(c); } catch (e) { c.remove(); return { ok: false, why: e.message }; }
      fox.pause();
      const gl = fox.gl;
      const sample = yaw => {
        fox.renderAt(yaw, 0);
        // sized after drawing: the first draw resizes the canvas from its 300x150 default
        const px = new Uint8Array(c.width * c.height * 4);
        gl.readPixels(0, 0, c.width, c.height, gl.RGBA, gl.UNSIGNED_BYTE, px);
        let covered = 0, left = 0; const colours = new Set();
        for (let i = 0; i < px.length; i += 4) if (px[i + 3] > 200) {
          covered++; colours.add(px[i] >> 3 << 10 | px[i + 1] >> 3 << 5 | px[i + 2] >> 3);
          if ((i / 4) % c.width < c.width / 2) left++;
        }
        return { cover: covered / (c.width * c.height), colours: colours.size, leftShare: covered ? left / covered : 0, px };
      };
      const front = sample(0), turned = sample(-40);
      // A turned head is a different picture: count the pixels that changed.
      let changed = 0;
      for (let i = 0; i < front.px.length; i += 4)
        if (Math.abs(front.px[i] - turned.px[i]) + Math.abs(front.px[i + 1] - turned.px[i + 1]) + Math.abs(front.px[i + 2] - turned.px[i + 2]) + Math.abs(front.px[i + 3] - turned.px[i + 3]) > 60) changed++;
      const changedShare = changed / (front.px.length / 4);
      delete front.px; delete turned.px;
      // Lite gets the flat fox. Give it a stage, as the welcome screen does.
      const stage = document.createElement('div'); stage.className = 'fox-stage';
      stage.style.cssText = 'position:fixed;left:0;top:0;width:200px;height:200px';
      stage.appendChild(document.createElement('canvas')); document.body.appendChild(stage);
      const flat = createFox(stage.querySelector('canvas'), { lite: true });
      const res = { ok: true, front, turned, changedShare, triangles: fox.triangles, liteKind: flat.kind };
      flat.destroy(); stage.remove(); fox.destroy(); c.remove();
      return res;
    });
    if (!r.ok) throw new Error('3D fox could not start: ' + r.why);
    if (r.front.cover < 0.25 || r.front.colours < 25) throw new Error('front view nearly empty: ' + JSON.stringify(r.front));
    if (Math.abs(r.front.leftShare - 0.5) > 0.06) throw new Error('front view is lopsided: ' + r.front.leftShare.toFixed(2));
    if (r.changedShare < 0.12) throw new Error(`turning the head changed only ${(r.changedShare * 100).toFixed(1)}% of the picture`);
    if (r.liteKind !== 'svg') throw new Error('Lite did not get the flat fox: ' + r.liteKind);
    console.log(`      (${r.triangles} triangles; covers ${(r.front.cover * 100) | 0}% face-on, ${r.front.colours} shades; turning it 40 degrees changes ${(r.changedShare * 100) | 0}% of the picture)`);
  });

  // The fox on the welcome screen: the hand-placed low-poly SVG (v3.15.0),
  // which replaced a three.js fox whose head floated above its body.
  // v3.29.1: the flat fox is the 3D fox drawn still (the same mesh), and it
  // no longer floats: it is alive through blinks, ear twitches and its tilt.
  await step('the geometric fox is on the welcome screen, whole, blinking and not floating', async () => {
    await page.evaluate(() => bmApp.switchDest('video'));
    const r = await page.evaluate(() => {
      const svg = document.querySelector('.fox-stage svg.geofox');
      if (!svg) return { ok: false, why: 'no fox SVG in the stage' };
      const box = svg.getBoundingClientRect(), stage = document.querySelector('.fox-stage').getBoundingClientRect();
      return {
        ok: true,
        facets: svg.querySelectorAll('polygon').length,
        parts: ['.gf-ear-l', '.gf-ear-r', '.gf-eye-l', '.gf-eye-r', '.gf-nose', '.gf-body'].filter(s => !svg.querySelector(s)),
        visible: box.width > 100 && box.height > 100 && box.top >= stage.top - 2,
        floats: getComputedStyle(svg.querySelector('.gf-body')).animationName,
        live: !!bmApp.fox?._timers?.size,
        hat: !!svg.querySelector('.gf-hat polygon'),
        canvasGone: !document.getElementById('fox-canvas'),
      };
    });
    if (!r.ok) throw new Error(r.why);
    if (r.facets < 80) throw new Error('only ' + r.facets + ' facets');
    if (r.parts.length) throw new Error('missing parts: ' + r.parts.join(', '));
    if (!r.visible) throw new Error('the fox is not visibly placed in its stage');
    if (r.floats && r.floats !== 'none') throw new Error('the fox floats: its body runs ' + r.floats);
    if (!r.live) throw new Error('no blinks or twitches are scheduled');
    if (!r.hat) throw new Error('the Santa hat is not drawn (from the 3D fox\'s geometry)');
    if (!r.canvasGone) throw new Error('the old fox canvas is still in the page');
    console.log(`      (${r.facets} facets, the 3D fox's mesh, blinking, not floating)`);
  });

  // v3.48.0: every scene Home can show, drawn at three window sizes, with
  // what a frame costs and how many it got a second. On the laptop the check
  // runs on, so the numbers are a real machine's (the frame gap keeps a scene
  // to about 72 a second, 30 with the battery saver).
  await step('every scene, drawn at three window sizes, with its frame rate', async () => {
    // v3.62.2: a size at a time, each size's line printed as it is done, so a run that stops partway still shows where the time went
    const r = [];
    for (const size of [[640, 360], [1280, 720], [1920, 1080]]) {
    const part = await page.evaluate(async ([W, H]) => {
      const { SceneRunner } = await import('./js/scenes/runner.js');
      const { themeScene, SCENE_THEMES } = await import('./js/theme-scenes.js');
      const aurora = (await import('./js/scenes/aurora.js')).default;
      const jellyfish = (await import('./js/scenes/jellyfish.js')).default;   // v3.49.0
      const koi = (await import('./js/scenes/koi.js')).default;         // v3.59.0
      const defs = [aurora, jellyfish, koi, ...SCENE_THEMES.map(themeScene)];
      // v3.62.0: where the page has WebGL2, the three must be drawn in 3D, not by their hand-drawn stand-ins
      const gl2 = !!document.createElement('canvas').getContext('webgl2');
      const out = [];
      {
        for (const def of defs) {
          const c = document.createElement('canvas');
          c.style.cssText = `position:fixed;left:0;top:0;width:${W}px;height:${H}px;visibility:hidden;pointer-events:none`;
          document.body.append(c);
          const run = new SceneRunner(c);
          const tStart = performance.now();
          run.run(def, { colour: 'both' });
          const startMs = performance.now() - tStart;
          // v3.62.1: a 3D scene's programs are built on other threads: its own picture is waited for (at most 30 s), and how long it took is kept
          let readyMs = null;
          if (run.scene?.drawnIn3D) {
            while (!run.scene.ready() && performance.now() - tStart < 30000) await new Promise(z => setTimeout(z, 20));
            readyMs = run.scene.ready() ? Math.round(performance.now() - tStart) : -1;
          }
          // the first frame draws a scene's layers for the size (Aurora Lake's land): timed on its own
          const t0 = performance.now();
          while (!run.cost().frames && performance.now() - t0 < 5000) await new Promise(z => setTimeout(z, 5));
          const first = run.cost(), t1 = performance.now();
          await new Promise(z => setTimeout(z, 600));
          // the page itself can be busy for a moment (seen once with a scene that runs at 30 a second on its own): a second look before it counts as stopped
          if (run.cost().frames === first.frames) await new Promise(z => setTimeout(z, 600));
          const c2 = run.cost(), secs = (performance.now() - t1) / 1000, n = c2.frames - first.frames;
          const cost = { frames: n, msPerFrame: n ? (c2.frames * c2.msPerFrame - first.frames * first.msPerFrame) / n : 0, errors: c2.errors };
          // something drawn: a pixel lit somewhere along the middle row
          const g = c.getContext('2d'), row = g.getImageData(0, Math.floor(c.height * 0.4), c.width, 1).data;
          let lit = 0; for (let i = 3; i < row.length; i += 4) if (row[i] > 8) lit++;
          out.push({ id: def.id, size: W + 'x' + H, first: Math.round(first.msPerFrame), fps: +(cost.frames / secs).toFixed(0), ms: +cost.msPerFrame.toFixed(1), errors: cost.errors, lit: lit > 0, in3D: !!run.scene?.drawnIn3D, gl2, startMs: Math.round(startMs), readyMs });
          run.destroy(); c.remove();
        }
      }
      return out;
    }, size);
    r.push(...part);
    const x0 = part[0];
    console.log(`      (${x0.size}: ` + part.map(x => `${x.id.replace('theme:', '')}${x.in3D ? ` (3D, started in ${x.startMs} ms, its picture after ${x.readyMs} ms)` : ''} ${x.fps}/s ${x.ms} ms` + (x.first > 20 ? ` (first ${x.first} ms)` : '')).join(', ') + ')');
    }
    const bad = r.filter(x => x.errors || x.fps < 1 || (['aurora', 'jellyfish', 'koi'].includes(x.id) && (!x.lit || (x.gl2 && !x.in3D) || x.readyMs === -1)));
    if (r.length !== 39 || bad.length) throw new Error(JSON.stringify(bad.length ? bad : r));
  });

  // In Lite (this part runs as Lite) a scene is a still that moves when touched.
  await step('in Lite, Aurora Lake is a still picture that moves for a while when touched', async () => {
    await page.click('#scene-btn');
    await page.click('#scene-menu [data-scene="aurora"]');
    await page.waitForFunction(() => window.__bmScene?.def?.id === 'aurora' && window.__bmScene.cost().frames >= 1, null, { timeout: 15000 });
    // v3.62.1: drawn in 3D, a still is drawn again until its programs are built and its picture is there: then it stands
    const t3d = Date.now();
    await page.waitForFunction(() => window.__bmScene.scene?.ready?.() !== false, null, { timeout: 30000 });
    const waited = Date.now() - t3d;
    await page.keyboard.press('Escape');
    const f0 = await page.evaluate(() => window.__bmScene.cost().frames);
    await page.waitForTimeout(1000);
    const f1 = await page.evaluate(() => window.__bmScene.cost().frames);
    const box = await page.evaluate(() => { const r = document.getElementById('welcome-screen').getBoundingClientRect(); return { x: r.left + r.width * 0.82, y: r.top + r.height * 0.3 }; });
    await page.mouse.click(box.x, box.y);
    // v3.62.1: at most 5 s for it to move, as on a slow graphics card the 3D still's own picture can still be drawing when it is touched
    const tTouch = Date.now();
    await page.waitForFunction(n => window.__bmScene.cost().frames > n + 5, f1, { timeout: 5000 }).catch(() => {});
    const moveMs = Date.now() - tTouch;
    const f2 = await page.evaluate(() => window.__bmScene.cost().frames);
    const picked = await page.evaluate(() => document.getElementById('welcome-screen').classList.contains('scene-picked') && localStorage.getItem('bm_home_scene') === 'aurora');
    await page.evaluate(() => window.bmApp.setScene('theme'));
    if (!picked) throw new Error('the scene was not shown or kept');
    if (f1 !== f0) throw new Error(`a still went on drawing: ${f0} frames, then ${f1}`);
    if (!(f2 > f1 + 5)) throw new Error(`touched, it did not move: ${f1} frames, then ${f2}`);
    console.log(`      (${f0} frame${f0 === 1 ? '' : 's'} for the still${waited > 50 ? `, its 3D picture after ${waited} ms more` : ''}, moving ${moveMs} ms after a touch, ${f2 - f1} frames by then)`);
  });

  // Last in part A: it plays a song, and the checks before it want an app
  // with nothing loaded.
  // The sound chain in real Web Audio (v3.47.0, sound-chain.js). The other
  // checks of it use a stand-in for Web Audio; this one measures the sound
  // itself, after the effects, as the speakers get it, ear by ear. The song
  // is a tone on the left and nothing on the right.
  await step('the engine\'s effects change the sound as they should, and with all off it is as it was', async () => {
    const song = path.join(FIX, 'left only.wav'); wavLeft(song, 20, 330);
    const r = await page.evaluate(async f => {
      bmApp.switchDest('music'); bmMusic.play(f, 0);
      const eng = bmMusic.engine;
      for (let i = 0; i < 40 && !(eng.ctx && eng.currentTime > 0.3); i++) await new Promise(z => setTimeout(z, 100));
      if (!eng.ctx || !eng.chain) return { why: 'the engine did not play' };
      const c = eng.ctx, both = c.createGain();
      both.channelCount = 2; both.channelCountMode = 'explicit'; both.channelInterpretation = 'speakers';
      const split = c.createChannelSplitter(2), ears = [0, 1].map(i => { const a = c.createAnalyser(); a.fftSize = 2048; split.connect(a, i); return a; });
      eng.gain.connect(both); both.connect(split);
      const buf = new Float32Array(2048);
      const level = async () => {
        await new Promise(z => setTimeout(z, 350));
        const sum = [0, 0];
        for (let k = 0; k < 6; k++) { ears.forEach((a, i) => { a.getFloatTimeDomainData(buf); let s = 0; for (const v of buf) s += v * v; sum[i] += Math.sqrt(s / buf.length); }); await new Promise(z => setTimeout(z, 40)); }
        return sum.map(x => +(x / 6).toFixed(4));
      };
      // v3.59.0: the app's hi-fi settings go to the engine too (No clipping is on at first), so all off says them
      const off = { eq: new Array(10).fill(0), channels: 'stereo', night: false, boost: 1, mode: 'off', voice: false, preamp: 0, key: 0, voicefx: 'off', hp: null, crossfeed: false, headroom: false };
      const out = {};
      eng.setVolume(100); eng.setMuted(false);
      eng.setSound(off); out.off = await level();
      for (const ch of ['swap', 'left', 'right', 'mono']) { eng.setSound({ ...off, channels: ch }); out[ch] = await level(); }
      eng.setSound({ ...off, eq: [0, 0, 0, 12, 12, 0, 0, 0, 0, 0] }); out.eq = await level();
      // No clipping lowers the whole by what the bands lift, so the tone the bands lift is no louder than it was
      eng.setSound({ ...off, eq: [0, 0, 0, 12, 12, 0, 0, 0, 0, 0], headroom: true }); out.headroom = await level();
      eng.setSound({ ...off, boost: 2 }); out.boost = await level();
      eng.setSound({ ...off, night: true }); out.night = await level();
      eng.setSound(off); await new Promise(z => setTimeout(z, 300)); out.again = await level(); out.live = eng.chain.live.join(',');
      // v3.49.0: Nightcore plays the song a quarter faster, the pitch following
      eng.setSound({ ...off, mode: 'nightcore' });
      const t0 = eng.currentTime, w0 = performance.now();
      await new Promise(z => setTimeout(z, 1200));
      out.nightcore = { pace: +((eng.currentTime - t0) / ((performance.now() - w0) / 1000)).toFixed(3), pitchKept: eng.el.preservesPitch, speed: eng.speed };
      eng.setSound(off);
      out.paceAfter = eng.el.playbackRate;
      // v3.59.0: seven semitones up, the speed kept: the pitch shifter's worklet loads from the app's own files
      eng.setSound({ ...off, key: 7 });
      out.worklet = await (eng.ctx.__bmPitch || Promise.reject(new Error('not asked for'))).then(() => true, e => String(e && e.message || e));
      await eng.chain.ready(); await new Promise(z => setTimeout(z, 500));
      const fa = c.createAnalyser(); fa.fftSize = 8192; eng.gain.connect(fa);
      const fb = new Float32Array(fa.frequencyBinCount);
      const kt0 = eng.currentTime, kw0 = performance.now();
      await new Promise(z => setTimeout(z, 600)); fa.getFloatFrequencyData(fb);
      let best = 1; for (let i = 2; i < fb.length; i++) if (fb[i] > fb[best]) best = i;
      out.key = { hz: Math.round(best * c.sampleRate / fa.fftSize), pace: +((eng.currentTime - kt0) / ((performance.now() - kw0) / 1000)).toFixed(2) };
      eng.gain.disconnect(fa); eng.setSound(off);
      eng.gain.disconnect(both);
      bmApp._applyEQ();
      return out;
    }, song);
    // back to how the checks after this one expect the app: nothing playing, the home screen
    await page.evaluate(() => { bmApp.stop(); bmMusic.engine?.stop?.(); bmApp.switchDest('video'); });
    await page.waitForTimeout(400);
    if (r.why) throw new Error(r.why);
    const [L, R] = r.off, near = (a, b, tol = 0.12) => Math.abs(a - b) <= tol * Math.max(a, b, 1e-6), quiet = x => x < L * 0.05;
    if (!(L > 0.01) || !quiet(R)) throw new Error('with every effect off the tone is not on the left only: ' + JSON.stringify(r.off));
    if (!quiet(r.swap[0]) || !near(r.swap[1], L)) throw new Error('swapped, the tone did not move to the right: ' + JSON.stringify(r.swap));
    if (!near(r.left[0], L) || !near(r.left[1], L)) throw new Error('left only did not give the left to both ears: ' + JSON.stringify(r.left));
    if (!quiet(r.right[0]) || !quiet(r.right[1])) throw new Error('right only (silent here) was not silent: ' + JSON.stringify(r.right));
    if (!near(r.mono[0], L / 2) || !near(r.mono[1], L / 2)) throw new Error('mono is not half in each ear: ' + JSON.stringify(r.mono));
    if (!(r.eq[0] > L * 2.5)) throw new Error('the equalizer at +12 around the tone did not lift it: ' + JSON.stringify(r.eq));
    if (!(r.headroom[0] <= L * 1.12 && r.headroom[0] > L * 0.4)) throw new Error('with No clipping the lifted tone is not back near where it was: ' + JSON.stringify({ off: r.off, headroom: r.headroom }));
    // A 200% boost doubles the sound. Until v3.49.0 it was a little over
    // double, and night mode lifted a quiet tone some 9 dB more than mpv's:
    // a Web Audio compressor adds a make-up gain of its own, which mpv's do
    // not. Sound lab takes it off again (sound-chain.js makeup), and
    // scripts/sound-check.mjs holds the two players to each other.
    if (!(r.boost[0] > L * 1.9 && r.boost[0] < L * 2.15)) throw new Error('a 200% boost did not double the sound: ' + JSON.stringify(r.boost));
    if (!(r.night[0] > L * 1.5) || !(r.night[0] < 0.65)) throw new Error('night mode did not lift the quiet tone, or it went past the limiter: ' + JSON.stringify(r.night));
    if (!near(r.again[0], L, 0.06) || !quiet(r.again[1]) || r.live !== '') throw new Error('with all off again the sound is not as it was: ' + JSON.stringify({ again: r.again, live: r.live }));
    const nc = r.nightcore;
    if (!(nc.pace > 1.15 && nc.pace < 1.35) || nc.pitchKept !== false || nc.speed !== 1 || r.paceAfter !== 1) throw new Error('Nightcore did not play a quarter faster with the pitch following, and the speed shown left as it was: ' + JSON.stringify({ nc, after: r.paceAfter }));
    if (r.worklet !== true) throw new Error('the key\'s pitch shifter did not load: ' + r.worklet);
    const want = 330 * Math.pow(2, 7 / 12);
    if (Math.abs(r.key.hz - want) > 12 || Math.abs(r.key.pace - 1) > 0.1) throw new Error(`seven semitones up: ${r.key.hz} Hz (not about ${Math.round(want)}), at ${r.key.pace} times the speed`);
    console.log(`      (left ear: off ${L}, equalizer ${r.eq[0]} or ${r.headroom[0]} with No clipping, boost ${r.boost[0]}, night ${r.night[0]}, all off again ${r.again[0]}; Nightcore ran at ${nc.pace} times; the key +7 put 330 Hz at ${r.key.hz})`);
  });
}

if (PART === 'b') {
  if (earlyOpen) {
    await step('a file opened before mpv has started still plays', () => {
      if (earlyOpen.mpvReady) console.log('      (mpv was already up, so this run could not test the early case)');
      if (!(earlyOpen.t > 1)) throw new Error(`nothing played: position ${earlyOpen.t.toFixed(2)}s fifteen seconds after opening`);
      console.log(`      (a second into the film ${(earlyOpen.ms / 1000).toFixed(1)} s after it was opened${earlyOpen.mpvReady ? '' : ', mpv not yet started when it was'})`);
    });
  }
  await step('in-app engine plays a real file through bmfile://', async () => {
    const r = await page.evaluate(async f => {
      bmApp.switchDest('music');
      bmMusic.play(f, 0);
      await new Promise(r => setTimeout(r, 2000));
      return { owns: bmMusic.engineOwns(), t: bmMusic.engine.currentTime, err: bmMusic.engine.el.error && bmMusic.engine.el.error.code };
    }, TONE);
    if (r.err) throw new Error('media element error code ' + r.err + ' (bmfile:// or decoder)');
    if (!r.owns) throw new Error('the engine did not take the file');
    if (!(r.t > 0.3)) throw new Error('playback did not advance: ' + r.t + 's');
  });
  await shot('engine-playing');

  // The music seek bar (v3.28.0): drag to scrub. It took a click only, on a
  // bar 5px tall, and a drag released off the bar did not seek at all. The
  // press is 6px above the thin bar (in its grab area), the release 40px
  // below it.
  await step('the music seek bar scrubs, and a release off the bar still seeks', async () => {
    const box = await page.evaluate(() => { const r = document.getElementById('np-seek-track').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
    if (!(box.w > 20)) throw new Error('the seek bar is not on screen');
    const y = box.y + box.h / 2;
    await page.mouse.move(box.x + box.w * 0.2, box.y - 6); await page.mouse.down();
    await page.mouse.move(box.x + box.w * 0.5, y, { steps: 4 });
    const mid = await page.evaluate(() => ({ fill: parseFloat(document.getElementById('np-seek-fill').style.width), scrubbing: document.getElementById('np-seek-track').classList.contains('scrubbing') }));
    await page.mouse.move(box.x + box.w * 0.8, y + 40, { steps: 4 });
    await page.mouse.up(); await page.waitForTimeout(600);
    const r = await page.evaluate(() => ({ t: bmMusic.engine.currentTime, d: bmMusic.engine.duration }));
    if (!mid.scrubbing || Math.abs(mid.fill - 50) > 6) throw new Error(`the bar did not follow the drag: ${JSON.stringify(mid)}`);
    if (!(r.d > 0) || Math.abs(r.t / r.d - 0.8) > 0.07) throw new Error(`released at 80%, playback at ${(r.t / r.d * 100).toFixed(1)}%`);
  });

  // The visualiser's settings (v3.28.0): a panel from the visualiser's
  // settings button, applied to every visualiser and kept.
  await step('the visualiser settings apply to every visualiser and are kept', async () => {
    await page.click('#mv-btn-settings'); await page.waitForTimeout(200);
    const open = await page.evaluate(() => !document.getElementById('viz-settings').classList.contains('hidden'));
    await page.click('#vs-colors button[data-v="fire"]');
    await page.click('#vs-style button[data-v="radial"]');
    await page.evaluate(() => { const i = document.getElementById('vs-bars'); i.value = 40; i.dispatchEvent(new Event('input')); });
    // Visualisers are made when their view first opens: those that exist must
    // follow, and one made afterwards must start with the kept settings.
    const r = await page.evaluate(async () => {
      const { Visualizer, allVisualisers } = await import('./js/visualizer.js');
      const all = allVisualisers().map(v => ({ c: v.opts.colors, b: v.opts.bars, n: v._getFreq().length }));
      const fresh = new Visualizer(document.createElement('canvas'));
      return { saved: JSON.parse(localStorage.getItem('bm_viz') || '{}'), all, fresh: { c: fresh.opts.colors, b: fresh.opts.bars, n: fresh._getFreq().length } };
    });
    await page.click('#vs-reset');
    await page.evaluate(() => window.bmVizPanel?.close());   // not Escape: that is also a player key
    if (!open) throw new Error('the settings button did not open the panel');
    if (r.saved.colors !== 'fire' || r.saved.style !== 'radial' || r.saved.bars !== 40) throw new Error('not kept: ' + JSON.stringify(r.saved));
    if (r.all.some(v => v.c !== 'fire' || v.b !== 40 || v.n !== 40)) throw new Error('a visualiser did not follow: ' + JSON.stringify(r.all));
    if (r.fresh.c !== 'fire' || r.fresh.b !== 40 || r.fresh.n !== 40) throw new Error('a new visualiser did not start with them: ' + JSON.stringify(r.fresh));
  });

  // Reported on a real machine: while music played the sidebar was gone, so
  // there was no way to another tab and the mini bar never appeared. This
  // step used to call switchDest() directly, which is why it passed anyway.
  // It now goes through the sidebar with a real click, as a person would.
  await step('while music plays, the sidebar stays and clicking it brings up the mini bar', async () => {
    const sb = await page.evaluate(() => {
      const s = document.querySelector('.sidebar'), cs = getComputedStyle(s), r = s.getBoundingClientRect();
      return { playing: bmApp.isPlaying, bodyPlaying: document.body.classList.contains('playing'), opacity: +cs.opacity, pe: cs.pointerEvents, right: r.right };
    });
    if (!sb.playing) throw new Error('music is not playing at this point');
    if (sb.bodyPlaying || sb.opacity < 0.9 || sb.pe === 'none' || sb.right <= 0) throw new Error('the sidebar is hidden while music plays: ' + JSON.stringify(sb));
    await page.click('.sidebar-btn[data-dest="images"]', { timeout: 4000 });
    await page.waitForTimeout(400);
    const r = await page.evaluate(() => ({ dest: bmApp.currentDash, hidden: document.getElementById('music-mini-player').classList.contains('hidden') }));
    if (r.dest !== 'images') throw new Error('the click did not switch tabs: ' + r.dest);
    if (r.hidden) throw new Error('no mini bar on the Images tab');
    await shot('mini-bar-gallery');
  });

  await step('Video tab shows the visualiser with its buttons clear of the controls', async () => {
    const g = await page.evaluate(async () => {
      bmApp.switchDest('video'); await new Promise(r => setTimeout(r, 500));
      const ov = document.querySelector('.viz-overlay');
      const btn = document.getElementById('viz-btn-play').getBoundingClientRect();
      const top = document.elementFromPoint(btn.x + btn.width / 2, btn.y + btn.height / 2);
      return { viz: document.body.classList.contains('audio-viz'), shown: getComputedStyle(ov).display !== 'none', hit: top && (top.id || top.className) };
    });
    if (!g.viz || !g.shown) throw new Error('visualiser not shown');
    if (g.hit !== 'viz-btn-play') throw new Error('something else is on top of the play button: ' + g.hit);
    await shot('video-visualiser');
  });

  await step('the visual mode: the title bar and menus fade when the mouse rests, and come back', vizBarsFade);

  await step('stop in video mode: silence, visualiser off, home screen', async () => {
    const s = await page.evaluate(async () => {
      bmApp.stop(); await new Promise(r => setTimeout(r, 400));
      return { active: bmMusic.engine.active, viz: document.body.classList.contains('audio-viz'),
               home: document.getElementById('welcome-screen').classList.contains('active'), playing: bmApp.isPlaying };
    });
    if (s.active) throw new Error('engine still playing');
    if (s.viz) throw new Error('visualiser state left behind');
    if (!s.home || s.playing) throw new Error('not back home');
  });

  if (VIDEO) {
    // Stop a video, open the same file again: it jumped straight to its end.
    // mpv's failed gpu attempt closed handle 0 on every file load, and the
    // second time handle 0 was the video file. Traced with strace; the app
    // now locks mpv onto the video output that worked.
    // Subtitle font and colour (v3.28.0), from the right-click menu: they
    // reach mpv, styled ASS subtitles included, and Default puts it back.
    await step('subtitle font and colour reach mpv, and Default restores the file\'s own', async () => {
      await page.evaluate(v => bmApp.playMedia([v]), VIDEO); await page.waitForTimeout(2500);
      await page.evaluate(() => bmApp._openCtxPanel(300, 160));
      await page.hover('#ctx-sec-sub-tracks > .ctx-label'); await page.waitForTimeout(450);
      const g = () => page.evaluate(async () => { const c = n => window.api.mpv.cmd('get_property', n); return { color: String(await c('sub-color')), font: await c('sub-font'), ass: await c('sub-ass-override') }; });
      await page.click('#ctx-sub-colors button[data-c="#FFE135"]');
      await page.click('#ctx-sub-fonts button[data-f="Georgia"]');
      await page.waitForTimeout(300); const on = await g();
      await page.click('#ctx-sub-colors button[data-c=""]'); await page.click('#ctx-sub-fonts button[data-f=""]');
      await page.waitForTimeout(300); const off = await g();
      await page.evaluate(() => { bmApp._closeCtxPanel(); bmApp.stop(); });
      if (on.font !== 'Georgia' || !on.color.toUpperCase().includes('FFE135') || on.ass !== 'force') throw new Error('not applied: ' + JSON.stringify(on));
      // The default font is Windows' own there (sub-style.js), sans-serif
      // elsewhere. Until v3.43.0 this expected sans-serif everywhere, so it
      // failed on Windows.
      const deflt = process.platform === 'win32' ? 'Segoe UI' : 'sans-serif';
      if (off.font !== deflt || off.ass !== 'scale' || off.color.toUpperCase() !== '#FFFFFFFF') throw new Error('Default did not restore: ' + JSON.stringify(off));
    });
    // v3.43.0: the right-click menu stars what is playing, for the welcome screen.
    await step('the right-click menu stars the file playing, and takes the star away', async () => {
      await page.evaluate(v => bmApp.playMedia([v]), VIDEO); await page.waitForTimeout(2000);
      const lbl = () => page.evaluate(() => document.querySelector('#ctx-fav .ctx-fav-lbl')?.textContent);
      const kept = () => page.evaluate(v => JSON.parse(localStorage.getItem('bm_favs') || '[]').some(x => x.path === v), VIDEO);
      await page.evaluate(() => bmApp._openCtxPanel(300, 160)); const l1 = await lbl();
      await page.click('#ctx-fav'); const k1 = await kept();
      const shown = await page.evaluate(v => [...document.querySelectorAll('#fav-grid .recent-card')].some(c => c.dataset.f === v), VIDEO);
      await page.evaluate(() => bmApp._openCtxPanel(300, 160)); const l2 = await lbl();
      await page.click('#ctx-fav'); const k2 = await kept();
      await page.evaluate(() => { bmApp._closeCtxPanel?.(); bmApp.stop(); });
      if (l1 !== 'Add to favourites' || !k1 || !shown) throw new Error(`starring: label "${l1}", kept ${k1}, on the welcome screen ${shown}`);
      if (l2 !== 'Remove from favourites' || k2) throw new Error(`taking it back: label "${l2}", still kept ${k2}`);
    });
    await step('stop a video, open the same file again: it starts from the beginning', async () => {
      const r = await page.evaluate(async vid => {
        const g = n => window.api.mpv.cmd('get_property', n);
        bmApp.playMedia([vid]); await new Promise(res => setTimeout(res, 2500));
        bmApp.stop(); await new Promise(res => setTimeout(res, 1200));
        bmApp.playMedia([vid]); await new Promise(res => setTimeout(res, 2000));
        const t = await g('time-pos'), eof = await g('eof-reached'), dur = await g('duration');
        const cur = await g('current-vo'), opt = await g('options/vo');
        bmApp.stop(); await new Promise(res => setTimeout(res, 600));
        return { t, eof, dur, cur, locked: Array.isArray(opt) ? opt.map(o => o.name).filter(Boolean).join(',') : String(opt) };
      }, VIDEO);
      if (typeof r.t !== 'number') throw new Error('no position after reopening: ' + JSON.stringify(r));
      if (r.eof === true || r.t > 6) throw new Error(`reopened at ${r.t.toFixed(1)}s of ${r.dur}, ${r.eof ? 'at the end' : 'far in'}: it should start from the beginning`);
      // Whichever load the bug would hit depends on what ran before, so check
      // the cure itself too: mpv is locked onto the output it is using.
      if (r.locked !== r.cur) throw new Error(`mpv's output is not locked to the one that worked: using ${r.cur}, option still ${r.locked}`);
    });

    // Opening a video used to leave the in-app music engine playing under it.
    // Its time updates overwrote the app's clock, and its late 'pause' marked
    // the app as stopped while the film played, so PiP then refused.
    await step('opening a video while music plays: the music stops and the video owns the player', async () => {
      const r = await page.evaluate(async ([tone, vid]) => {
        bmApp.switchDest('music'); bmMusic.engineEnabled = true; bmMusic.play(tone, 0);
        await new Promise(res => setTimeout(res, 1500));
        const before = bmMusic.engineOwns();
        bmApp.playMedia([vid]);
        await new Promise(res => setTimeout(res, 3500));
        const mpvT = await window.api.mpv.cmd('get_property', 'time-pos');
        const g = n => window.api.mpv.cmd('get_property', n);
        return { before, engineOwns: bmMusic.engineOwns(), enginePaused: bmMusic.engine.el.paused, playing: bmApp.isPlaying,
                 appT: bmApp.currentTime, mpvT: typeof mpvT === 'number' ? mpvT : null,
                 mpvPath: String(await g('path')).split(/[\\/]/).pop(), mpvIdle: await g('idle-active'), mpvPause: await g('pause'), hasVideo: bmApp._hasVideo };
      }, [TONE, VIDEO]);
      if (!r.before) throw new Error('the music was not playing in the engine to begin with');
      if (r.engineOwns || !r.enginePaused) throw new Error('the music engine kept playing under the video: ' + JSON.stringify(r));
      if (!r.playing) throw new Error('the app thinks nothing is playing while the video plays: ' + JSON.stringify(r));
      if (r.mpvT === null || Math.abs(r.appT - r.mpvT) > 1.5) throw new Error(`the app's clock (${r.appT}) does not follow the video (${r.mpvT})`);
    });

    await step('mpv plays a real video inside the window', async () => {
      await page.evaluate(f => bmApp.playMedia([f]), VIDEO);
      await page.waitForTimeout(3000);
      const s = await page.evaluate(() => ({ v: bmApp._hasVideo, t: bmApp.currentTime, p: bmApp.isPlaying,
        viz: document.body.classList.contains('audio-viz') }));
      if (!s.v) throw new Error('mpv did not report a video track');
      if (!(s.t > 0.5)) throw new Error('time did not advance: ' + s.t);
      if (s.viz) throw new Error('music overlay drawn over the video');
      await shot('mpv-video');
    });

    // Lite (v3.23.0): mpv draws into its own window laid over the page's video
    // area only. It used to draw into the whole Lite window, and on Windows the
    // controls disappeared behind the picture. The bar is now below the
    // picture, solid, and the video window must sit exactly over the area.
    await step('Lite: the picture sits above a solid control bar, in a window fitted to it', async () => {
      await page.waitForTimeout(400);
      const pg = await page.evaluate(async () => {
        const { videoRect } = await import('./js/lite-video.js');
        const bar = document.getElementById('controls-bar'), b = bar.getBoundingClientRect(), cs = getComputedStyle(bar);
        return { lite: document.documentElement.classList.contains('lite-window'), rect: videoRect(),
                 bar: { top: b.top, height: b.height, opacity: +cs.opacity, position: cs.position } };
      });
      if (!pg.lite) throw new Error('the page does not know it is the Lite build');
      if (!pg.rect) throw new Error('no video area reported while a video plays');
      if (pg.rect.y + pg.rect.height > pg.bar.top + 1) throw new Error(`the picture (to ${pg.rect.y + pg.rect.height}) runs over the control bar (from ${pg.bar.top})`);
      if (pg.bar.opacity < 1 || pg.bar.position !== 'relative' || pg.bar.height < 40) throw new Error('the control bar is not a solid bar below the picture: ' + JSON.stringify(pg.bar));
      const w = await app.evaluate(({ BaseWindow }) => {
        const all = BaseWindow.getAllWindows();
        const v = all.find(x => x.getTitle() === 'BM Player Lite video'), m = all.find(x => x !== v && x.getTitle() !== 'BM Player Lite video');
        return v && m ? { visible: v.isVisible(), v: v.getBounds(), c: m.getContentBounds() } : null;
      });
      if (!w) throw new Error('the Lite build has no video window');
      if (!w.visible) throw new Error('the video window is hidden while a video plays');
      const want = { x: w.c.x + pg.rect.x, y: w.c.y + pg.rect.y, width: pg.rect.width, height: pg.rect.height };
      const off = Math.max(...['x', 'y', 'width', 'height'].map(k => Math.abs(w.v[k] - want[k])));
      if (off > 2) throw new Error(`the video window is at ${JSON.stringify(w.v)}, the video area at ${JSON.stringify(want)}`);
      console.log(`      (picture ${pg.rect.width}x${pg.rect.height} above a ${Math.round(pg.bar.height)}px control bar)`);
    });

    // Lite (v3.25.3): the title bar and menus stay above the picture, and a
    // prompt appears over the menu row. The picture used to shrink when the
    // resume or "make default" prompt came up and grow back when it closed.
    await step('Lite: prompts sit over the menu row and the picture does not move', async () => {
      const r = await page.evaluate(async () => {
        const { videoRect } = await import('./js/lite-video.js');
        const settle = () => new Promise(res => requestAnimationFrame(() => requestAnimationFrame(res)));
        const tb = document.querySelector('.titlebar'), mt = document.querySelector('.menu-toolbar');
        const before = videoRect();
        const p = document.getElementById('default-player-prompt'); const was = p.classList.contains('hidden');
        p.classList.remove('hidden'); await settle();
        const during = videoRect(), pr = p.getBoundingClientRect();
        if (was) p.classList.add('hidden');
        return { before, during, prompt: { top: pr.top, bottom: pr.bottom }, menuBottom: mt.getBoundingClientRect().bottom,
                 titleOpacity: +getComputedStyle(tb).opacity };
      });
      if (!r.before) throw new Error('no video area while a video plays');
      if (r.titleOpacity < 1) throw new Error('the title bar fades over the picture in Lite');
      if (r.before.y < r.menuBottom - 1) throw new Error(`the picture (from ${r.before.y}) covers the menus (to ${r.menuBottom})`);
      if (JSON.stringify(r.before) !== JSON.stringify(r.during)) throw new Error(`the picture moved when a prompt came up: ${JSON.stringify(r.before)} became ${JSON.stringify(r.during)}`);
      if (r.prompt.top < 31 || r.prompt.bottom > r.before.y + 1) throw new Error(`the prompt is not over the menu row: ${r.prompt.top} to ${r.prompt.bottom}, the picture starts at ${r.before.y}`);
    });

    // On a real machine the "make BM Player the default" prompt sat right on a
    // subtitle line: during video, prompts were placed just above the controls,
    // which is where subtitles are drawn. They now go to the top.
    await step('prompts stay clear of the subtitle area while a video plays', async () => {
      const r = await page.evaluate(async () => {
        const p = document.createElement('div');
        p.className = 'resume-prompt'; p.textContent = 'test prompt'; p.style.padding = '14px 20px';
        // First in the queue: Lite shows one prompt at a time (v3.25.3).
        document.getElementById('toast-stack').prepend(p);
        await new Promise(res => setTimeout(res, 100));
        const b = p.getBoundingClientRect(), H = window.innerHeight;
        p.remove();
        return { top: b.top, bottom: b.bottom, H, playing: document.body.classList.contains('playing'), lite: document.documentElement.classList.contains('lite-window') };
      });
      if (!r.playing) throw new Error('no video playing at this point');
      if (r.bottom > r.H * 0.6) throw new Error(`the prompt reaches ${Math.round(r.bottom)}px of ${r.H}: into the bottom of the picture, where subtitles go`);
      // The full layout: below the title bar and menus, which fade over the
      // picture. Lite (v3.25.3): over the menu row, which stays put, so the
      // picture below never moves when a prompt comes or goes.
      if (r.lite) { if (r.top < 31 || r.bottom > 66) throw new Error(`in Lite the prompt belongs over the menu row (32 to 64px), not at ${Math.round(r.top)} to ${Math.round(r.bottom)}`); }
      else if (r.top < 60) throw new Error(`the prompt is under the title bar and menus (top ${Math.round(r.top)}px)`);
    });

    await step('PiP resizes the real window and restores it', async () => {
      const before = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds());
      await page.evaluate(() => bmApp.togglePiP(true)); await page.waitForTimeout(900);
      // Read until it settles, up to 1.5 s more (Windows applies some of it late).
      let inPip;
      for (let i = 0; i < 7; i++) {
        inPip = await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; return { b: w.getBounds(), top: w.isAlwaysOnTop() }; });
        if (inPip.b.width <= 700 && inPip.top) break;
        await page.waitForTimeout(250);
      }
      await shot('pip');
      await page.evaluate(() => bmApp.togglePiP(false)); await page.waitForTimeout(900);
      const after = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds());
      if (inPip.b.width > 700 || !inPip.top) throw new Error('did not enter PiP: ' + JSON.stringify(inPip));
      if (Math.abs(after.width - before.width) > 2 || Math.abs(after.height - before.height) > 2) {
        throw new Error(`restored to ${after.width}x${after.height}, was ${before.width}x${before.height}`);
      }
    });

    // Reported on a real machine: in PiP, pause, seek and the other controls
    // did nothing. The PiP overlay covered the whole little window and caught
    // every click. The step above only measured window sizes. These click.
    await step('in PiP the controls respond to real clicks', async () => {
      // From near the start (v3.43.1): the clip must not run out in this step.
      await page.evaluate(() => window.api.mpv.cmd('seek', 1, 'absolute'));
      await page.evaluate(() => { if (!bmApp.isPlaying) bmApp.togglePlay(); });
      await page.evaluate(() => bmApp.togglePiP(true)); await page.waitForTimeout(900);
      const playing = () => page.evaluate(() => bmApp.isPlaying);
      // The state, waited for up to two seconds, not read once after 600 ms.
      const becomes = async want => { for (let i = 0; i < 20; i++) { if (await playing() === want) return want; await page.waitForTimeout(100); } return !want; };
      // Where the film was, for the message if this fails.
      const where = () => page.evaluate(async () => { const g = n => window.api.mpv.cmd('get_property', n); const t = await g('time-pos'), d = await g('duration'); return `at ${typeof t === 'number' ? t.toFixed(1) : '?'} s of ${typeof d === 'number' ? d.toFixed(1) : '?'}${(await g('eof-reached')) === true ? ', at the end' : ''}`; });
      const icon = () => page.evaluate(() => document.getElementById('pip-play')?.dataset.icon || '');
      let was, afterMain, afterBar, iconOpen = '', at = '';
      try {
        was = await playing();
        // v3.43.1: the PiP bar's button showed play while the film played on,
        // until the first pause: it was set only when that changed.
        iconOpen = await icon();
        await page.click('#btn-play', { timeout: 3000 });           // refuses if anything covers it
        afterMain = await becomes(false);
        await page.hover('#pip-overlay .pip-bar', { timeout: 3000 }).catch(() => {});
        await page.click('#pip-play', { timeout: 3000 });
        afterBar = await becomes(true);
        at = await where();
      } finally {
        // leave PiP whatever happened, so the next step starts clean
        await page.evaluate(() => bmApp.togglePiP(false)); await page.waitForTimeout(900);
      }
      if (!was) throw new Error('nothing was playing when PiP opened');
      if (afterMain) throw new Error("clicking the controls' play button in PiP did not pause, " + at);
      if (!afterBar) throw new Error("clicking the PiP bar's play button did not resume, " + at);
      if (iconOpen !== 'pause') throw new Error(`PiP opened on a playing film with "${iconOpen}" on the PiP bar's button, not pause`);
    });

    // Also reported: PiP would not open while playback was paused.
    await step('PiP opens from a paused video', async () => {
      await page.evaluate(() => { if (bmApp.isPlaying) bmApp.togglePlay(); }); await page.waitForTimeout(600);
      const width = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds().width);
      if (await width() <= 700) throw new Error('the window was already small before this step: a previous step left PiP on');
      await page.evaluate(() => bmApp.togglePiP(true)); await page.waitForTimeout(900);
      const r = { w: await width() };
      const paused = await page.evaluate(() => !bmApp.isPlaying);
      await page.evaluate(() => bmApp.togglePiP(false)); await page.waitForTimeout(900);
      if (!paused) throw new Error('the video was not paused for this step');
      if (r.w > 700) throw new Error('PiP did not open while paused');
    });

    await step('stop after video: idle, home, nothing reads as playing', async () => {
      await page.evaluate(() => bmApp.stop()); await page.waitForTimeout(800);
      const s = await page.evaluate(() => ({ p: bmApp.isPlaying, home: document.getElementById('welcome-screen').classList.contains('active'),
        mini: document.getElementById('music-mini-player').classList.contains('hidden') }));
      if (s.p || !s.home || !s.mini) throw new Error(JSON.stringify(s));
    });

    // v3.71.0: films and series, with the real mpv: the library, the pictures, chapters, the next episode,
    // Continue watching, and the playlist moved and filled from a folder
    if (!FILMS) console.log('      (no FFmpeg here to make the test library: the Films steps are not run)');
    else {
      const mpvGet = k => page.evaluate(async k => { const v = await bmApp.api.mpv.cmd('get_property', k); return v && typeof v === 'object' && !Array.isArray(v) && v.error ? null : v; }, k);
      const waitFor = async (fn, arg, ms = 10000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await page.evaluate(fn, arg)) return true; await page.waitForTimeout(200); } return false; };
      await step('Films: a folder read as a library, the show in order, a frame of each as its picture', async () => {
        const r = await page.evaluate(async root => {
          bmApp.switchDest('films'); const d = await bmApp.part('films');
          d.folders = [root]; localStorage.setItem('bm_film_folders', JSON.stringify([root])); await d.scan(true);
          const sh = d.lib.shows[0];
          return { shows: d.lib.shows.length, films: d.lib.films.map(f => f.info.title + ' ' + f.info.year), name: sh?.name, order: sh?.episodes.map(e => e.info.season + '.' + e.info.episode).join(), cards: document.querySelectorAll('#films-view .fl-card').length };
        }, FILMS.root);
        if (r.shows !== 1 || r.name !== 'Clip Show' || r.order !== '1.1,1.2,2.1' || r.films.join() !== 'A Test Film 2020' || r.cards !== 2) throw new Error(JSON.stringify(r));
        if (!await waitFor(() => document.querySelectorAll('#films-view .fl-pic.ok img').length === 2, null, 20000)) throw new Error('no pictures came: ' + await page.evaluate(() => document.querySelectorAll('#films-view .fl-pic.ok').length));
        await shot('films-tab');
        await page.evaluate(() => bmFilms.showPage(bmFilms.lib.shows[0].key));
        const s = await page.evaluate(() => ({ seasons: [...document.querySelectorAll('#fs-seasons button')].map(b => b.textContent).join(), eps: document.querySelectorAll('#fs-eps .fl-ep').length, play: document.getElementById('fs-play').textContent }));
        if (s.seasons !== 'Season 1,Season 2' || s.eps !== 2 || s.play !== 'Play S1 E1') throw new Error('the show: ' + JSON.stringify(s));
      });
      await step('chapters: marks on the seek bar, Skip intro, the chapters panel with a picture of each', async () => {
        await page.evaluate(() => document.querySelector('#fs-eps .fl-ep').click());
        if (!await waitFor(() => bmApp.currentTime > 0.5 && bmApp._ep?.chapters?.length === 5, null, 15000)) throw new Error('it did not play with its chapters: ' + await page.evaluate(() => bmApp._ep?.chapters?.length));
        const marks = await page.evaluate(() => ({ marks: document.querySelectorAll('#seek-chapters .seek-chapter').length, btn: !document.getElementById('btn-chapters').classList.contains('hidden'), kinds: bmApp._ep.chapters.map(c => c.kind).join() }));
        if (marks.marks !== 4 || !marks.btn || marks.kinds !== 'recap,intro,,credits,') throw new Error(JSON.stringify(marks));
        await page.evaluate(() => bmApp.seekTo(6));
        if (!await waitFor(() => document.getElementById('ep-skip').textContent === 'Skip intro' && !document.getElementById('ep-skip').classList.contains('hidden'))) throw new Error('no Skip intro in the opening');
        await page.evaluate(() => document.getElementById('ep-skip').click());
        if (!await waitFor(() => bmApp.currentTime >= 13.9 && document.getElementById('ep-skip').classList.contains('hidden'))) throw new Error('Skip intro did not go past it: ' + await page.evaluate(() => bmApp.currentTime));
        await page.evaluate(() => bmApp.openPanel('chapters'));
        if (!await waitFor(() => document.querySelectorAll('#ch-list .ch-row').length === 5 && [...document.querySelectorAll('#ch-list .ch-pic')].every(p => /url\(/.test(p.style.backgroundImage)), null, 20000)) throw new Error('the chapters panel had no pictures');
        await shot('chapters-panel');
        await page.evaluate(() => document.querySelectorAll('#ch-list .ch-row')[3].click());
        if (!await waitFor(() => Math.abs(bmApp.currentTime - 110) < 2)) throw new Error('a chapter did not take you there');
        await page.evaluate(() => document.getElementById('panel-chapters').classList.remove('open'));
      });
      await step('the next episode: a card at the credits, Not now, then counting down and playing it, both kept as watched', async () => {
        if (!await waitFor(() => !document.getElementById('ep-next').classList.contains('hidden'))) throw new Error('no card at the credits');
        const c = await page.evaluate(() => ({ meta: document.getElementById('ep-next-meta').textContent, count: document.getElementById('ep-next-count').textContent, watched: Object.keys(JSON.parse(localStorage.getItem('bm_watched') || '{}')).length }));
        if (c.meta !== 'Clip Show · S1 E2' || !/^Next episode in \d+$/.test(c.count) || c.watched !== 1) throw new Error(JSON.stringify(c));
        await shot('next-episode-card');
        await page.evaluate(() => document.getElementById('ep-next-stop').click());
        await page.evaluate(() => bmApp.seekTo(100)); await page.waitForTimeout(600); await page.evaluate(() => bmApp.seekTo(112)); await page.waitForTimeout(1200);
        if (await page.evaluate(() => !document.getElementById('ep-next').classList.contains('hidden'))) throw new Error('Not now: the card came back');
        // the second, from Continue watching's next: the card counts down and the season's next plays
        await page.evaluate(f => bmApp.playFile(f), FILMS.e2);
        // the second itself loaded and its next one found (the first's position and next one are there until it has)
        if (!await waitFor(async f => (await bmApp.api.mpv.cmd('get_property', 'path')) === f && bmApp._ep?.path === f && bmApp.currentTime > 0.5 && bmApp.currentTime < 30 && !!bmApp._ep?.next, FILMS.e2, 15000)) throw new Error('the second did not play');
        await page.evaluate(() => bmApp.seekTo(111));
        if (!await waitFor(() => !document.getElementById('ep-next').classList.contains('hidden'))) throw new Error('no card on the second');
        if (!await waitFor(async f => (await bmApp.api.mpv.cmd('get_property', 'path')) === f, FILMS.e3, 16000)) throw new Error('the next episode did not start after the count: ' + await mpvGet('path'));
        const w = await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('bm_watched') || '{}')).length);
        if (w !== 2) throw new Error(`${w} kept as watched, not 2`);
      });
      await step('Continue watching: stopped part of the way, on Home and in the Films tab, and it starts where it stopped', async () => {
        if (!await waitFor(f => bmApp._ep?.path === f && bmApp.currentTime > 0.5 && bmApp.currentTime < 30, FILMS.e3, 10000)) throw new Error('the third did not play');
        await page.evaluate(() => bmApp.seekTo(70)); await page.waitForTimeout(1500);
        await page.evaluate(() => bmApp.stop()); await page.waitForTimeout(800);
        const home = await page.evaluate(() => ({ shown: !document.getElementById('welcome-cont-section').classList.contains('hidden'), cards: [...document.querySelectorAll('#cont-grid .cont-card')].map(c => c.dataset.f.split(/[\\/]/).pop() + '@' + c.dataset.at) }));
        if (!home.shown || home.cards.length !== 1 || !/^Clip\.Show\.S02E01\.mkv@(6[89]|7[0-2])$/.test(home.cards[0])) throw new Error('Home: ' + JSON.stringify(home));
        await page.evaluate(() => bmApp.switchDest('films')); await page.waitForTimeout(400);
        await page.evaluate(() => bmFilms.home());
        if (!await waitFor(() => document.querySelectorAll('#films-cont .fl-card').length === 1)) throw new Error('not in the Films tab');
        await page.evaluate(() => document.querySelector('#films-cont .fl-card').click());
        if (!await waitFor(() => bmApp.currentTime > 60 && bmApp.currentTime < 80 && document.getElementById('resume-prompt').classList.contains('hidden'), null, 12000)) throw new Error('it did not start where it stopped: ' + await page.evaluate(() => bmApp.currentTime));
      });
      await step('the playlist: a folder played in order, a file moved by dragging and with the keys, one taken out', async () => {
        await page.evaluate(() => bmApp.stop()); await page.waitForTimeout(500);
        await page.evaluate(d => bmApp.playFolder(d), path.join(FILMS.root, 'Shows'));
        const names = async () => (await page.evaluate(() => bmApp.api.mpv.getPlaylist())).map(x => x.filename.split(/[\\/]/).pop()).join();
        if (!await waitFor(async () => (await bmApp.api.mpv.getPlaylist()).length === 3, null, 10000)) throw new Error('the folder: ' + await names());
        if (await names() !== 'Clip.Show.S01E01.Pilot.mkv,Clip.Show.S01E02.mkv,Clip.Show.S02E01.mkv') throw new Error('not in order: ' + await names());
        await page.evaluate(() => bmApp.openPanel('playlist')); await page.waitForTimeout(500);
        await page.dragAndDrop('#pl-list .pl-item:nth-child(1)', '#pl-list .pl-item:nth-child(3)', { targetPosition: { x: 40, y: 30 } });
        await page.waitForTimeout(500);
        if (await names() !== 'Clip.Show.S01E02.mkv,Clip.Show.S02E01.mkv,Clip.Show.S01E01.Pilot.mkv') throw new Error('the drag: ' + await names());
        await page.focus('#pl-list .pl-item:nth-child(3)'); await page.keyboard.press('Alt+ArrowUp'); await page.waitForTimeout(400);
        if (await names() !== 'Clip.Show.S01E02.mkv,Clip.Show.S01E01.Pilot.mkv,Clip.Show.S02E01.mkv') throw new Error('Alt and up: ' + await names());
        await page.evaluate(() => document.querySelectorAll('#pl-list .pl-item-rm')[2].click()); await page.waitForTimeout(500);
        if (await names() !== 'Clip.Show.S01E02.mkv,Clip.Show.S01E01.Pilot.mkv') throw new Error('taken out: ' + await names());
        await page.evaluate(() => { document.getElementById('panel-playlist').classList.remove('open'); bmApp.stop(); });
        await page.waitForTimeout(600);
      });
    }

    // v3.52.0: the TV tab, through the real app and the real mpv. A playlist
    // on this computer whose first channel is the test clip and whose second
    // is an address nothing answers at.
    await step('TV: a playlist is read and kept by the app, a channel plays, one that is not there is tried again, and mpv is put back', async () => {
      const list = path.join(FIX, 'channels, test.m3u');
      fs.writeFileSync(list, ['#EXTM3U', '#EXTINF:-1 group-title="Here, now",The Clip', VIDEO, '#EXTINF:-1 group-title="Gone",Not There', 'http://127.0.0.1:9/not-there.ts', ''].join('\r\n'));
      const mpvProp = n => page.evaluate(async k => { const v = await bmApp.api.mpv.cmd('get_property', k); return v && typeof v === 'object' ? null : v; }, n);
      const waitBefore = await mpvProp('network-timeout');
      await page.evaluate(() => document.querySelector('.sidebar-btn[data-dest="tv"]').click());
      await page.waitForFunction(() => bmApp.tvModule, null, { timeout: 20000 });
      const loaded = await page.evaluate(async f => { const a = bmApp; await a._tvReady; const r = await a.tvModule.loadPlaylist(f); a._tvAfterLoad(); return { error: r.error || null, n: a.tvModule.totalChannels, rows: document.querySelectorAll('#tv-rows .tv-ch').length, first: document.querySelector('#tv-rows .tv-ch-group')?.textContent, line: document.getElementById('tv-status-text').textContent }; }, list);
      if (loaded.error || loaded.n !== 2 || loaded.rows !== 2 || loaded.first !== 'Here, now') throw new Error('loaded: ' + JSON.stringify(loaded));
      const kept = await page.evaluate(() => window.api.tv.restore());
      if (!kept || kept.source !== list || !/The Clip/.test(kept.text)) throw new Error('the app did not keep the playlist: ' + JSON.stringify(kept).slice(0, 160));
      await page.click('#tv-rows .tv-ch-play');
      let p = null, t = 0;
      for (let k = 0; k < 40 && !(p === VIDEO && t > 0.3); k++) { await page.waitForTimeout(200); p = await mpvProp('path'); t = (await mpvProp('time-pos')) || 0; }
      if (p !== VIDEO || !(t > 0.3)) throw new Error(`the channel did not play: ${p} at ${t}`);
      const live = await page.evaluate(() => ({ live: bmApp.tvModule.isLive, view: document.getElementById('player-view').classList.contains('active') }));
      if (!live.live || !live.view) throw new Error(JSON.stringify(live));
      if (await mpvProp('network-timeout') !== 20) throw new Error('mpv still waits ' + await mpvProp('network-timeout') + ' s for a channel');
      // Next: the channel that is not there
      await page.evaluate(() => bmApp.trackStep(1));
      let tries = 0, osd = '';
      for (let k = 0; k < 40 && !tries; k++) { await page.waitForTimeout(150); ({ tries, osd } = await page.evaluate(() => ({ tries: bmApp.tvModule._reconnectAttempts, osd: document.getElementById('osd').textContent }))); }
      if (!tries || !/Trying again/.test(osd)) throw new Error(`a channel that is not there: ${tries} tries, "${osd}"`);
      if (!(await page.evaluate(() => bmApp.tvModule.isLive && bmApp.tvModule.currentChannel.title === 'Not There'))) throw new Error('given up at once');
      await page.evaluate(() => bmApp.stop()); await page.waitForTimeout(600);
      const after = await page.evaluate(() => ({ live: bmApp.tvModule.isLive, tries: bmApp.tvModule._reconnectAttempts, home: document.getElementById('welcome-screen').classList.contains('active') }));
      if (after.live || !after.home) throw new Error('after stop: ' + JSON.stringify(after));
      if (await mpvProp('network-timeout') !== waitBefore) throw new Error(`mpv's wait was ${waitBefore} and is now ${await mpvProp('network-timeout')}`);
      await page.waitForTimeout(2600);   // the wait before the next try: none comes after a stop
      if (await mpvProp('path')) throw new Error('the channel was opened again after stop');
      await page.evaluate(() => window.api.tv.forget());
    });

    // v3.65.0: the TV guide, through the real app and mpv: a playlist naming its XMLTV guide (gzipped),
    // now and next on the rows, the grid of the day, a programme on now played live and a past one
    // played through catch-up, each with its own title in mpv, and a second playlist kept beside it.
    await step('TV guide: now and next on the rows, the day\'s grid, a live programme and a past one through catch-up, two playlists', async () => {
      const zlib = await import('node:zlib');
      const t0 = Math.floor(Date.now() / 1000 / 1800) * 1800 - 4 * 3600;
      const ts = t => new Date(t * 1000).toISOString().replace(/[-:T]/g, '').slice(0, 14) + ' +0000';
      const xml = ['<?xml version="1.0" encoding="UTF-8"?>', '<tv>', '<channel id="clip.tv"><display-name>The Clip</display-name></channel>', '<channel id="two.tv"><display-name>Two</display-name></channel>'];
      for (let k = 0; k < 24; k++) for (const id of ['clip.tv', 'two.tv']) xml.push(`<programme start="${ts(t0 + k * 1800)}" stop="${ts(t0 + (k + 1) * 1800)}" channel="${id}"><title>${id === 'clip.tv' ? 'Clip' : 'Two'} show ${k}</title><desc>Programme ${k}</desc></programme>`);
      xml.push('</tv>');
      const guideFile = path.join(FIX, 'guide test.xml.gz'); fs.writeFileSync(guideFile, zlib.gzipSync(Buffer.from(xml.join('\n'))));
      const list = path.join(FIX, 'guide channels.m3u'), list2 = path.join(FIX, 'second list.m3u');
      fs.writeFileSync(list, ['#EXTM3U url-tvg="' + guideFile + '"', '#EXTINF:-1 tvg-id="clip.tv" group-title="Here",The Clip', VIDEO,
        '#EXTINF:-1 tvg-id="TWO.TV" catchup="shift" catchup-days="1" group-title="Gone",Two', 'http://127.0.0.1:9/two.m3u8', '#EXTINF:-1 group-title="Gone",Not In The Guide', 'http://127.0.0.1:9/three.m3u8', ''].join('\n'));
      fs.writeFileSync(list2, ['#EXTM3U', '#EXTINF:-1,Second', 'http://127.0.0.1:9/second.m3u8', ''].join('\n'));
      const mpvProp = n => page.evaluate(async k => { const v = await bmApp.api.mpv.cmd('get_property', k); return v && typeof v === 'object' ? null : v; }, n);
      await page.evaluate(() => document.querySelector('.sidebar-btn[data-dest="tv"]').click());
      await page.waitForFunction(() => bmApp.tvModule, null, { timeout: 20000 });
      const g = await page.evaluate(async f => {
        const a = bmApp; await a._tvReady; await a.tvModule.loadPlaylist(f); a._tvAfterLoad();
        const t0 = performance.now(); while ((!a._tvGuideInfo || !document.querySelector('#tv-rows .tv-ch-now')) && performance.now() - t0 < 20000) await new Promise(z => setTimeout(z, 100));
        return { info: a._tvGuideInfo, matched: a.tvModule.guideMatched, line: document.getElementById('tv-guide-text').textContent, nows: [...document.querySelectorAll('#tv-rows .tv-ch-prog')].map(e => e.textContent), nexts: document.querySelectorAll('#tv-rows .tv-ch-next b').length, views: !document.getElementById('tv-views').hidden };
      }, list);
      if (!g.info || g.matched !== 2 || g.nows.length !== 2 || !/^Clip show \d+$/.test(g.nows[0]) || g.nexts !== 2 || !g.views) throw new Error('the guide on the rows: ' + JSON.stringify(g));
      if (!/Guide: 2 of 3 channels/.test(g.line)) throw new Error('the guide line: ' + g.line);
      // the grid, and the programme on now played live
      await page.click('#btn-tv-view-guide');
      await page.waitForFunction(() => document.querySelectorAll('.tv-grid-prog').length > 4, null, { timeout: 10000 });
      const grid = await page.evaluate(() => ({ rows: document.querySelectorAll('.tv-grid-row').length, on: document.querySelectorAll('.tv-grid-prog.on').length, none: document.querySelector('.tv-grid-row[data-i="2"] .tv-grid-empty')?.textContent, days: document.querySelectorAll('.tv-grid-day').length, now: !document.getElementById('tv-grid-now').hidden }));
      if (grid.rows !== 3 || grid.on !== 2 || grid.none !== 'Not in the guide' || !grid.days || !grid.now) throw new Error('the grid: ' + JSON.stringify(grid));
      await page.click('.tv-grid-row[data-i="0"] .tv-grid-prog.on');
      await page.waitForFunction(() => !document.getElementById('tv-pop').classList.contains('hidden') && document.getElementById('tv-pop-desc').textContent, null, { timeout: 5000 });
      const card = await page.evaluate(() => ({ title: document.getElementById('tv-pop-title').textContent, play: document.getElementById('tv-pop-play').textContent, start: !document.getElementById('tv-pop-start').hidden }));
      if (!/^Clip show/.test(card.title) || card.play !== 'Watch live' || card.start) throw new Error('the card of the programme on now: ' + JSON.stringify(card));
      await page.click('#tv-pop-play');
      let p = null, t = 0;
      for (let k = 0; k < 40 && !(p === VIDEO && t > 0.3); k++) { await page.waitForTimeout(200); p = await mpvProp('path'); t = (await mpvProp('time-pos')) || 0; }
      if (p !== VIDEO || !(t > 0.3)) throw new Error(`the live programme did not play: ${p} at ${t}`);
      if (await mpvProp('force-media-title') !== 'The Clip') throw new Error('mpv\'s title for the channel: ' + await mpvProp('force-media-title'));
      await page.evaluate(() => bmApp.stop()); await page.waitForTimeout(600);
      // a past programme on the channel with catch-up
      await page.evaluate(() => { bmApp.switchDest('tv'); });
      await page.waitForFunction(() => !document.getElementById('tv-grid').hidden, null, { timeout: 5000 });
      await page.evaluate(() => { const sc = document.getElementById('tv-grid-scroll'); sc.scrollLeft = Math.max(0, sc.scrollLeft - 900); });
      // v3.67.0: in the first half hour after midnight nothing on today's grid has ended yet: the day before has the past programmes
      await page.evaluate(async () => {
        if (document.querySelector('.tv-grid-row[data-i="1"] .tv-grid-prog.past.can')) return;
        const days = [...document.querySelectorAll('.tv-grid-day')], on = days.findIndex(b => b.getAttribute('aria-pressed') === 'true');
        if (on > 0) { days[on - 1].click(); await new Promise(z => setTimeout(z, 400)); const sc = document.getElementById('tv-grid-scroll'); sc.scrollLeft = sc.scrollWidth; }
      });
      await page.waitForFunction(() => document.querySelector('.tv-grid-row[data-i="1"] .tv-grid-prog.past.can'), null, { timeout: 5000 });
      await page.click('.tv-grid-row[data-i="1"] .tv-grid-prog.past.can');
      await page.waitForFunction(() => !document.getElementById('tv-pop').classList.contains('hidden'), null, { timeout: 5000 });
      const pastTitle = await page.evaluate(() => document.getElementById('tv-pop-title').textContent);
      await page.click('#tv-pop-play');
      // the address goes nowhere (port 9), so on a quick machine the open fails at once and the title is put back:
      // read it as soon as it is there (v3.66.0, seen on GitHub's runner)
      let forced = null;
      for (let k = 0; k < 40 && forced !== 'Two: ' + pastTitle; k++) { forced = await mpvProp('force-media-title'); if (forced !== 'Two: ' + pastTitle) await page.waitForTimeout(50); }
      const cu = await page.evaluate(() => bmApp._lastOpened);
      if (!/^http:\/\/127\.0\.0\.1:9\/two\.m3u8\?utc=\d+&lutc=\d+$/.test(cu || '') || forced !== 'Two: ' + pastTitle) throw new Error(`catch-up: opened ${cu}, titled "${forced}" for "${pastTitle}"`);
      if (await page.evaluate(() => bmApp.tvModule.isLive)) throw new Error('a past programme was taken for a live channel (it would be tried again when it ends)');
      await page.evaluate(() => bmApp.stop()); await page.waitForTimeout(600);
      if ((await mpvProp('force-media-title')) !== '') throw new Error('mpv\'s title was not put back: ' + await mpvProp('force-media-title'));
      // a second playlist, kept beside the first, and back
      await page.evaluate(() => bmApp._tvSetView('list'));
      const two = await page.evaluate(async f => { const a = bmApp; await a.tvModule.loadPlaylist(f); a._tvAfterLoad(); await new Promise(z => setTimeout(z, 600)); const sel = document.getElementById('tv-playlist'); return { shown: !sel.hidden, options: [...sel.options].map(o => o.textContent), n: a.tvModule.totalChannels, views: !document.getElementById('tv-views').hidden }; }, list2);
      if (!two.shown || two.options.length !== 2 || two.n !== 1 || two.views) throw new Error('a second playlist: ' + JSON.stringify(two));
      const back = await page.evaluate(async () => { const sel = document.getElementById('tv-playlist'); sel.value = sel.options[0].value; sel.dispatchEvent(new Event('change')); const t0 = performance.now(); while ((bmApp.tvModule.totalChannels !== 3 || !bmApp._tvGuideInfo) && performance.now() - t0 < 10000) await new Promise(z => setTimeout(z, 100)); return { n: bmApp.tvModule.totalChannels, guide: !!bmApp._tvGuideInfo }; });
      if (back.n !== 3 || !back.guide) throw new Error('back to the first playlist: ' + JSON.stringify(back));
      await page.evaluate(() => window.api.tv.forget());
      console.log(`      (${g.info.programmes} programmes kept for ${g.info.channels} channels; catch-up opened ${cu.replace(/\d{6,}/g, 'N')})`);
    });
  } else {
    console.log('  (ffmpeg unavailable: mpv video steps skipped)');
  }

  // The exact visualiser (v3.29.0): a song mpv plays is measured from a
  // silent copy that follows mpv (audio-shadow.js); the visualiser drew a
  // made-up animation for it before. A 1500 Hz tone must peak where 1500 Hz
  // belongs and fall silent when paused, and the copy must follow a seek and
  // stop with playback. Smoothing is set to 0 right before each reading (the
  // visualiser sets it every frame), so a reading is the sound of that moment.
  if (TONE1500) {
    await step('a song mpv plays is measured exactly, and follows pause and seek', async () => {
      await page.evaluate(f => bmApp.playMedia([f]), TONE1500); await page.waitForTimeout(3500);
      const read = () => page.evaluate(async () => {
        const a = bmApp.shadow?.analyser; if (!a || !bmApp._shadowOn) return null;
        const d = new Uint8Array(a.frequencyBinCount);
        for (let k = 0; k < 5; k++) { a.smoothingTimeConstant = 0; a.getByteFrequencyData(d); await new Promise(r => setTimeout(r, 50)); }
        let mi = 0; for (let i = 1; i < d.length; i++) if (d[i] > d[mi]) mi = i;
        return { bin: mi, total: d.reduce((x, y) => x + y, 0), want: 1500 / (a.context.sampleRate / a.fftSize), t: bmApp.shadow.el.currentTime, mpv: bmApp.currentTime };
      });
      const on = await read();
      if (!on) throw new Error('no exact visualiser for a song mpv plays');
      if (Math.abs(on.bin - on.want) > 1.01) throw new Error(`the loudest band is ${on.bin}, and 1500 Hz belongs at ${on.want.toFixed(1)}`);
      await page.evaluate(() => bmApp.api.mpv.cmd('set_property', 'pause', true)); await page.waitForTimeout(700);
      const off = await read();
      if (!(off.total < on.total * 0.1)) throw new Error(`paused, but the spectrum is still at ${off.total} (playing: ${on.total})`);
      await page.evaluate(() => bmApp.api.mpv.cmd('set_property', 'pause', false));
      await page.evaluate(() => bmApp.seekTo(12)); await page.waitForTimeout(1500);
      const sk = await read();
      if (Math.abs(sk.t - sk.mpv) > 0.6) throw new Error(`after a seek the copy is at ${sk.t.toFixed(2)}s and mpv at ${sk.mpv.toFixed(2)}s`);
      await page.evaluate(() => bmApp.stop()); await page.waitForTimeout(300);
      if (await page.evaluate(() => bmApp._shadowOn || !!bmApp.shadow?.active)) throw new Error('the copy kept going after stop');
    });
  }

  // v3.43.0: a song opened as a file (Open, a drop, a recent or favourite
  // card) showed an empty player with the music bar under it.
  await step('a song opened as a file gets the visual mode, not an empty player', async () => {
    const r = await page.evaluate(async t => {
      bmApp.playMedia([t]); await new Promise(z => setTimeout(z, 2500));
      const o = { viz: document.body.classList.contains('audio-viz'), mini: !document.getElementById('music-mini-player').classList.contains('hidden') };
      bmApp.stop(); await new Promise(z => setTimeout(z, 300));
      return o;
    }, TONE);
    if (!r.viz || r.mini) throw new Error('a song opened as a file: ' + JSON.stringify(r));
  });

  await step('no page errors during playback', () => {
    const bad = consoleMsgs.filter(m => m.type === 'pageerror' || (m.type === 'error' && !NOISE.test(m.text)));
    if (bad.length) throw new Error(bad.map(m => m.text).join(' | ').slice(0, 300));
  });
}

if (PART === 'c') {
  /* xwininfo lists top-level windows top-most first. This was confirmed by
     running these checks against the unfixed window-order code, where the
     picture window came first. */
  const stack = () => {
    const out = execFileSync('xwininfo', ['-root', '-children'], { timeout: 5000 }).toString();
    const names = [...out.matchAll(/^\s*0x[0-9a-f]+ "(BM Player(?: BG)?)"/gm)].map(m => m[1]);
    return { front: names.indexOf('BM Player'), back: names.indexOf('BM Player BG') };
  };
  const controlsOnTop = what => {
    const st = stack();
    if (st.front < 0 || st.back < 0) throw new Error(`${what}: could not find both windows in the X stack`);
    if (st.front > st.back) throw new Error(`${what}: the picture window is above the controls window`);
  };
  const bounds = () => app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()
    .map(w => ({ t: w.getTitle(), b: w.getBounds(), top: w.isAlwaysOnTop() })));
  const xshot = name => { try { execFileSync('import', ['-window', 'root', path.join(SHOTS, `c-${name}.png`)], { timeout: 8000 }); } catch {} };

  await step('two windows, video drawn in the one behind', async () => {
    const ws = await bounds();
    if (ws.length !== 2) throw new Error(ws.length + ' windows');
    const layered = await page.evaluate(() => document.documentElement.classList.contains('bm-layered'));
    if (!layered) throw new Error('page is not in the layered mode that lets the picture show through');
  });

  // The picture window must cover exactly what the controls window shows
  // (v3.26.1): on a real machine it ended about 8px short of the right and
  // bottom edges, and the desktop showed through there like frosted glass.
  // Knock it out of step and it must be put back; resize the controls window
  // and it must follow. The diagnostics report says where both windows are.
  await step('the picture window stays exactly under the controls window', async () => {
    const cb = () => app.evaluate(({ BaseWindow, BrowserWindow }) => {
      const c = BrowserWindow.getAllWindows()[0], p = BaseWindow.getAllWindows().find(w => w.getTitle() === 'BM Player BG');
      return { c: c.getContentBounds(), p: p.getContentBounds() };
    });
    const same = r => ['x', 'y', 'width', 'height'].every(k => Math.abs(r.c[k] - r.p[k]) <= 1);
    await app.evaluate(({ BaseWindow }) => {
      const p = BaseWindow.getAllWindows().find(w => w.getTitle() === 'BM Player BG'), b = p.getContentBounds();
      p.setContentBounds({ ...b, width: b.width - 10, height: b.height - 10 });
    });
    if (same(await cb())) throw new Error('could not knock the picture window out of step to test it');
    await page.waitForTimeout(1500);
    const back = await cb();
    if (!same(back)) throw new Error(`the picture window stayed out of step: controls ${JSON.stringify(back.c)}, picture ${JSON.stringify(back.p)}`);
    const before = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds());
    await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0], b = w.getBounds(); w.setBounds({ ...b, width: b.width + 40, height: b.height + 30 }); });
    await page.waitForTimeout(400);
    const resized = await cb();
    await app.evaluate(({ BrowserWindow }, b) => BrowserWindow.getAllWindows()[0].setBounds(b), before);
    await page.waitForTimeout(400);
    if (!same(resized)) throw new Error(`after a resize the picture window did not follow: controls ${JSON.stringify(resized.c)}, picture ${JSON.stringify(resized.p)}`);
    const d = await page.evaluate(() => window.api?.app?.diagnostics?.());
    if (!d?.windows?.controls || !d.windows.picture) throw new Error('the diagnostics report does not say where the windows are');
  });

  // v3.42.0: the pages run in Chromium's sandbox, and the welcome screen can
  // be played with: the fox reacts where it is touched, Flow is a fluid to
  // draw in, and Fruit is a game. Esc goes back to the fox.
  await step('the windows\' pages run sandboxed', async () => {
    const sb = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map(w => w.webContents.getLastWebPreferences().sandbox));
    if (!sb.length || sb.some(v => v !== true)) throw new Error('sandbox: ' + JSON.stringify(sb));
    const ok = await page.evaluate(() => typeof window.api?.files?.pathOf === 'function' && typeof window.api?.mpv?.open === 'function');
    if (!ok) throw new Error('the preload\'s bridge is missing in the sandbox');
  });
  await step('the welcome screen: the fox reacts, Flow draws, Fruit plays', async () => {
    const r = await page.evaluate(async () => {
      const a = window.bmApp, out = { modes: document.querySelectorAll('#welcome-modes button').length, gpu: !!a._fluidIsGPU };
      if (!a.fox?.hit) return { ...out, why: 'no fox' };
      const c = document.getElementById('fox-stage').getBoundingClientRect();   // the flat fox (no WebGL) replaces the canvas
      out.kind = a.fox.kind;
      let nose = null;
      for (let y = c.top; y < c.bottom && !nose; y += 4) for (let x = c.left; x < c.right; x += 4) { const h = a.fox.hit(x, y); if (h?.part === 'nose') { nose = [x, y]; break; } }
      out.nose = !!nose;
      if (nose) {
        const st = document.getElementById('fox-stage');
        const ev = (t, x, y) => st.dispatchEvent(new PointerEvent(t, { bubbles: true, clientX: x, clientY: y, pointerId: 7, pointerType: 'mouse', button: 0, buttons: t === 'pointerup' ? 0 : 1 }));
        ev('pointerdown', nose[0], nose[1]); ev('pointerup', nose[0], nose[1]);
        out.react = a.fox.kind === 'svg' ? (/gf-(bob|blink)/.test(a.fox.svg?.getAttribute('class') || '') ? 'boop' : null) : (a.fox._state?.react?.name || null);
      }
      if (out.gpu) {
        await a.setPlayMode('flow');   // Flow loads the first time it is chosen (v3.47.0)
        out.toy = !!a.flowToy?.on;
        const s0 = a.auroraFX.splats || 0, sf = document.getElementById('flow-surface'), r = sf.getBoundingClientRect();
        const pe = (t, i) => sf.dispatchEvent(new PointerEvent(t, { bubbles: true, clientX: r.left + 100 + i * 15, clientY: r.top + 120 + i * 9, pointerId: 9, pointerType: 'mouse', button: 0, buttons: t === 'pointerup' ? 0 : 1 }));
        pe('pointerdown', 0); for (let i = 1; i < 14; i++) pe('pointermove', i); pe('pointerup', 14);
        out.splats = (a.auroraFX.splats || 0) - s0;
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        out.back = a._playMode;
        await a.setPlayMode('fruit');
        await new Promise(r => setTimeout(r, 300));
        out.menu = !!document.querySelector('#slice-ui:not(.hidden) .sg-btn[data-a="classic"]');
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        out.back2 = a._playMode;
      }
      return out;
    });
    if (!r.nose || !['boop', 'sneeze'].includes(r.react)) throw new Error('the fox did not react to its nose: ' + JSON.stringify(r));
    if (r.gpu && (r.modes !== 3 || !r.toy || r.splats < 5 || r.back !== 'fox' || !r.menu || r.back2 !== 'fox')) throw new Error('play modes: ' + JSON.stringify(r));
    console.log('     ' + JSON.stringify(r));
  });

  // The pin (v3.27.0): on every window at once. It went to the picture window
  // only, and a file dialog left the controls window on top along with it, so
  // turning the pin off left the window you see above everything. It is no
  // longer saved either: a pin turned on once came back at every launch.
  await step('the pin sets and releases every window, and is not saved', async () => {
    const tops = () => app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().map(w => w.isAlwaysOnTop()));
    if (await page.evaluate(() => bmApp.alwaysOnTop || localStorage.getItem('bm_ontop') !== null)) throw new Error('the player started pinned, or a pin was saved');
    await page.evaluate(() => bmApp.toggleAlwaysOnTop());
    await page.waitForTimeout(200);
    const on = await tops();
    if (!on.every(Boolean)) throw new Error('pinned, but not every window is on top: ' + JSON.stringify(on));
    await page.evaluate(() => bmApp.toggleAlwaysOnTop());
    // The old trap: the controls window left on top by itself, then the pin on and off.
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setAlwaysOnTop(true));
    await page.evaluate(() => { bmApp.toggleAlwaysOnTop(); bmApp.toggleAlwaysOnTop(); });
    await page.waitForTimeout(200);
    const off = await tops();
    if (off.some(Boolean)) throw new Error('unpinned, but a window is still on top: ' + JSON.stringify(off));
    if (await page.evaluate(() => localStorage.getItem('bm_ontop') !== null)) throw new Error('the pin was saved');
  });

  if (VIDEO) {
    let normal;
    await step('controls sit above the video while it plays', async () => {
      normal = (await bounds()).map(w => w.b);
      await page.evaluate(f => bmApp.playMedia([f]), VIDEO);
      await page.waitForTimeout(2200);
      const t = await page.evaluate(() => bmApp.currentTime);
      if (!(t > 0.5)) throw new Error('video did not play: t=' + t);
      xshot('playing');
      controlsOnTop('playing');
    });

    await step('PiP moves both windows together, controls still on top', async () => {
      await page.evaluate(() => bmApp.togglePiP(true)); await page.waitForTimeout(1000);
      xshot('pip');
      const ws = await bounds();
      const [a, b] = ws.map(w => w.b);
      if (a.width > 700) throw new Error('did not shrink');
      if (a.x !== b.x || a.y !== b.y || a.width !== b.width || a.height !== b.height) {
        throw new Error('picture and controls windows differ: ' + JSON.stringify(ws.map(w => w.b)));
      }
      if (!ws.every(w => w.top)) throw new Error('both windows must stay on top in PiP');
      controlsOnTop('in PiP');
    });

    await step('leaving PiP restores both windows, controls still on top', async () => {
      await page.evaluate(() => bmApp.togglePiP(false)); await page.waitForTimeout(1000);
      xshot('after-pip');
      const ws = (await bounds()).map(w => w.b);
      for (const [i, w] of ws.entries()) {
        if (Math.abs(w.width - normal[i].width) > 2 || Math.abs(w.height - normal[i].height) > 2) {
          throw new Error(`window ${i} came back ${w.width}x${w.height}, was ${normal[i].width}x${normal[i].height}`);
        }
      }
      controlsOnTop('after PiP');
    });

    // v3.37.0: full screen is the whole screen, and a double-click on the
    // picture leads there and back. A real double-click, through the page.
    await step('a double-click on the picture fills the screen, and another brings the window back', async () => {
      const before = (await bounds()).map(w => w.b);
      const disp = await app.evaluate(({ BrowserWindow, screen }) => screen.getDisplayMatching(BrowserWindow.getAllWindows()[0].getBounds()).bounds);
      const same = (a, b) => Math.abs(a.x - b.x) <= 2 && Math.abs(a.y - b.y) <= 2 && Math.abs(a.width - b.width) <= 2 && Math.abs(a.height - b.height) <= 2;
      const middle = () => page.evaluate(() => ({ x: Math.round(innerWidth / 2), y: Math.round(innerHeight * 0.45) }));
      let m = await middle();
      await page.mouse.dblclick(m.x, m.y); await page.waitForTimeout(1200);
      if (!(await page.evaluate(() => bmApp.api.win.isFs()))) throw new Error('the double-click did not lead to full screen');
      if (!(await page.evaluate(() => document.documentElement.classList.contains('is-fs')))) throw new Error('the page does not know it is in full screen');
      const full = (await bounds()).map(w => w.b);
      xshot('full-screen');
      // On Linux it is the window manager that makes a window full screen, and
      // a bare test display has none: there the state is all that can be checked.
      if (process.platform === 'linux' && full.every((w, i) => same(w, before[i]))) console.log('      (no window manager here to resize the window: the state was checked, the window was not)');
      else {
        if (!full.every(w => same(w, disp))) throw new Error('not the whole screen (' + disp.width + 'x' + disp.height + '): ' + JSON.stringify(full));
        controlsOnTop('in full screen');
      }
      m = await middle();
      await page.mouse.dblclick(m.x, m.y); await page.waitForTimeout(1200);
      if (await page.evaluate(() => bmApp.api.win.isFs())) throw new Error('the second double-click did not leave full screen');
      if (await page.evaluate(() => document.documentElement.classList.contains('is-fs'))) throw new Error('the page still thinks it is in full screen');
      const after = (await bounds()).map(w => w.b);
      after.forEach((w, i) => { if (!same(w, before[i])) throw new Error(`window ${i} came back as ${JSON.stringify(w)}, was ${JSON.stringify(before[i])}`); });
      controlsOnTop('after full screen');
    });

    await step('stop shows the home screen, not the empty picture window', async () => {
      await page.evaluate(() => bmApp.stop()); await page.waitForTimeout(900);
      xshot('stopped');
      const home = await page.evaluate(() => document.getElementById('welcome-screen').classList.contains('active'));
      if (!home) throw new Error('not home');
      controlsOnTop('after stop');
    });
  } else {
    console.log('  (ffmpeg unavailable: video steps skipped)');
  }
  // The artistic themes (v3.27.0): each draws a scene of its own instead of
  // the fluid every theme shared. Dark, Light, Dracula and Snow keep theirs.
  // Full visuals here: a small machine switches to Lite's on its own. Last in
  // part C, because it reloads the page.
  await step('each artistic theme draws its own scene, the standard four keep theirs', async () => {
    await page.evaluate(() => { localStorage.setItem('bm_lite_user', '0'); localStorage.setItem('bm_fluid_enabled', '1'); });
    await page.reload(); await page.waitForFunction(() => window.bmApp, null, { timeout: 30000 });
    const r = await page.evaluate(async () => {
      const out = {};
      // The canvas fades in over 0.5s: without the fade the opacity read is
      // the final one, however slow the machine.
      if (bmApp.themeFX?.canvas) bmApp.themeFX.canvas.style.transition = 'none';
      for (const t of ['ocean', 'forest', 'cyberpunk', 'midnight', 'sakura', 'sunset', 'golden', 'lavender', 'glass', 'dark', 'light', 'dracula', 'snow']) {
        bmApp.applyTheme(t); await new Promise(res => setTimeout(res, 300));
        const fx = bmApp.themeFX;
        out[t] = { mode: fx?.mode, scene: !!fx?._scene, shown: fx ? +getComputedStyle(fx.canvas).opacity : null };
      }
      bmApp.applyTheme('dark');
      return out;
    });
    const keep = { dark: 'off', dracula: 'blood', snow: 'snow' };   // light has its own scene since v3.34.0
    for (const [t, v] of Object.entries(r)) {
      if (keep[t]) { if (v.mode !== keep[t]) throw new Error(`${t} changed: ${v.mode}, expected ${keep[t]}`); continue; }
      if (v.mode !== 'scene:' + t || !v.scene) throw new Error(`${t} has no scene of its own: ${JSON.stringify(v)}`);
      if (!(v.shown > 0.9)) throw new Error(`${t}'s scene is drawn on a hidden canvas (opacity ${v.shown})`);
    }
  });

  // The Flow theme (v3.28.0): Northern is the fluid again, with its own
  // controls in the theme customizer, and Dark and Light keep the standard
  // fluid. And the fox (v3.28.0): its head turns from the neck, so the base
  // of its chest stays put instead of floating like a balloon.
  await step('the Flow theme is the fluid with its own controls, and the fox stays put', async () => {
    const r = await page.evaluate(async () => {
      bmApp.applyTheme('northern'); await new Promise(res => setTimeout(res, 300));
      const fx = bmApp.auroraFX, a = { mode: fx?.mode, palette: fx?.flow?.palette, scene: bmApp.themeFX?.mode };
      const i = document.getElementById('tc-flow-intensity'); i.value = 150; i.dispatchEvent(new Event('input'));
      const b = { intensity: fx?.flow?.intensity, kept: JSON.parse(localStorage.getItem('bm_flow') || '{}').intensity };
      document.getElementById('tc-flow-reset').click();
      bmApp.applyTheme('dark'); await new Promise(res => setTimeout(res, 300));
      const c = { palette: fx?.flow?.palette, intensity: fx?.flow?.intensity };
      let fox = null;
      if (bmApp.fox?._pose) {
        const st = bmApp.fox._state, ys = { base: [], ear: [] };
        st.energy = st.energyS = 0.9; st.perkUntil = st.t0 + 3000;
        for (let k = 0; k < 200; k++) {
          st.lastMove = 0; if (k % 20 === 0) st.energyS = k % 40 ? 0.9 : 0.1;
          const m = bmApp.fox._pose(st.t0 + k * 50).model.flat(), y = ([x, Y, z]) => m[1] * x + m[5] * Y + m[9] * z + m[13];
          ys.base.push(y([0, -2.08, 0])); ys.ear.push(y([-0.96, 1.8, 0]));
        }
        const span = q => Math.max(...q) - Math.min(...q);
        fox = { base: span(ys.base), ear: span(ys.ear) };
      }
      return { a, b, c, fox };
    });
    if (r.a.mode !== 'fluid' || r.a.palette !== 'northern' || r.a.scene !== 'off') throw new Error('Flow is not the fluid with Northern lights: ' + JSON.stringify(r.a));
    if (r.b.intensity !== 1.5 || r.b.kept !== 1.5) throw new Error('the intensity control did not reach the fluid, or was not kept: ' + JSON.stringify(r.b));
    if (r.c.palette !== null || r.c.intensity !== 1) throw new Error('Dark did not get the standard fluid back: ' + JSON.stringify(r.c));
    if (r.fox && !(r.fox.base < 0.06 && r.fox.ear > 0.1)) throw new Error('the fox floats: its base moves ' + r.fox.base.toFixed(3) + ', its ear ' + r.fox.ear.toFixed(3));
  });

  // The fox (v3.30.1): only its head turns, the chest stays where it is (it
  // swayed as one piece, like a balloon), and the pointer above it makes it
  // look up (it looked down). Real pixels for the first, the head's pose for
  // the second.
  await step('only the fox\'s head turns, and it looks up at a pointer above it', async () => {
    const r = await page.evaluate(() => {
      const fox = bmApp.fox, fc = document.getElementById('fox-canvas');
      if (!fox?.renderAt || !fc) return { none: true };
      const grab = (yaw, pitch) => {
        fox.renderAt(yaw, pitch);
        const c = document.createElement('canvas'); c.width = fc.width; c.height = fc.height;
        const x = c.getContext('2d'); x.drawImage(fc, 0, 0); return { d: x.getImageData(0, 0, c.width, c.height).data, m: fox._model.slice() };
      };
      const a = grab(-28, 0), b = grab(28, 0), up = grab(0, -14), down = grab(0, 14);
      fox.releaseAngle?.();
      const W = fc.width, H = fc.height;
      const diff = (y0, y1) => { let n = 0, t = 0; for (let y = Math.floor(H * y0); y < Math.floor(H * y1); y++) for (let x = 0; x < W; x += 2) { const i = (y * W + x) * 4; t++; if (Math.abs(a.d[i] - b.d[i]) + Math.abs(a.d[i + 1] - b.d[i + 1]) + Math.abs(a.d[i + 2] - b.d[i + 2]) > 60) n++; } return n / t; };
      // the chest's band: just above the bottom of the drawn fox
      let bottom = 0; for (let y = H - 1; y > 0 && !bottom; y--) for (let x = 0; x < W; x += 3) if (a.d[(y * W + x) * 4 + 3] > 40) { bottom = y / H; break; }
      const noseY = m => m[1] * 0 + m[5] * -1.24 + m[9] * 1.5 + m[13];
      return { head: diff(0.12, 0.5), chest: diff(bottom - 0.07, bottom), up: noseY(up.m), down: noseY(down.m) };
    });
    if (r.none) return;
    if (!(r.head > 0.04)) throw new Error('the head did not turn: ' + JSON.stringify(r));
    if (!(r.chest < r.head * 0.25)) throw new Error(`the chest moves with the head (${(r.chest * 100).toFixed(1)}% of its pixels changed, the head ${(r.head * 100).toFixed(1)}%)`);
    if (!(r.up > r.down)) throw new Error('with the pointer above, the fox looks down');
    console.log(`      (turned: head ${(r.head * 100).toFixed(1)}% of its pixels changed, chest ${(r.chest * 100).toFixed(1)}%)`);
  });

  // The visual mode (v3.30.1): when the controls fade, the title row moves to
  // the bottom (it left an empty band), maximised the side pane hides, and
  // Radial with Spin off stands still.
  await step('the visual mode: no empty band, no side pane when maximised, Radial still with Spin off', async () => {
    const r = await page.evaluate(async t => {
      bmApp.switchDest('music'); bmMusic.play(t, 0); await new Promise(z => setTimeout(z, 1200));
      bmApp.switchDest('video'); await new Promise(z => setTimeout(z, 900));
      const v = bmApp.viz; const bar = document.getElementById('controls-bar');
      // The row slides down over 0.28 s, counted in drawn frames: on a machine that draws few of them it takes longer.
      bar.classList.add('faded');
      let band = 999; for (let i = 0; i < 30 && band > 2; i++) { await new Promise(z => setTimeout(z, 100)); band = Math.round(innerHeight - document.querySelector('.viz-overlay').getBoundingClientRect().bottom); }
      document.documentElement.classList.add('is-max'); await new Promise(z => setTimeout(z, 600));
      const pane = +getComputedStyle(document.querySelector('.sidebar')).opacity;
      document.documentElement.classList.remove('is-max');
      const spins = async on => { v.setOptions({ style: 'radial', spin: on }); v.setMode('radial'); let n = 0; const rot = v.ctx.rotate.bind(v.ctx); v.ctx.rotate = a => { n++; rot(a); }; await new Promise(z => setTimeout(z, 700)); v.ctx.rotate = rot; return n; };
      const still = await spins(false), turning = await spins(true);
      v.setOptions({ style: 'bars', spin: true }); v.setMode('bars'); bar.classList.remove('faded'); bmMusic.engine?.stop?.();
      return { band, pane, still, turning, viz: document.body.classList.contains('audio-viz') };
    }, TONE);
    if (!r.viz) throw new Error('the visual mode did not show');
    if (r.band > 2) throw new Error(`an empty band of ${r.band}px under the title row`);
    if (r.pane > 0.05) throw new Error('maximised, the side pane is still shown');
    if (r.still !== 0) throw new Error(`Radial turned ${r.still} times with Spin off`);
    if (!(r.turning > 0)) throw new Error('Radial did not turn with Spin on');
  });

  await step('the visual mode: the title bar and menus fade when the mouse rests, and come back', async () => {
    try { await vizBarsFade(); } finally { await page.evaluate(() => bmMusic.engine?.stop?.()); }
  });

  // The artistic styles (v3.31.0): Neon (wandering lanterns trailing glowing
  // wisps), Bubbles (glowing rings rising in columns) and Particles, which
  // stayed in a small patch in the middle and now reaches every edge. Each
  // draws with music, and with the music paused nothing new is made. And the
  // visual mode hides the side pane, which comes back at the left edge.
  await step('Neon, Bubbles and Particles draw with the music, Particles fills the screen, the side pane hides', async () => {
    await page.evaluate(async t => { bmApp.switchDest('music'); bmMusic.play(t, 0); await new Promise(z => setTimeout(z, 1200)); bmApp.switchDest('video'); await new Promise(z => setTimeout(z, 800)); }, TONE);
    // The pane fades over a quarter of a second, counted in drawn frames: it is
    // given up to three seconds to get there, for a machine that draws few.
    const pane = async there => { let o = -1; for (let i = 0; i < 30; i++) { await page.waitForTimeout(100); o = await page.evaluate(() => +getComputedStyle(document.querySelector('.sidebar')).opacity); if (i >= 2 && there(o)) break; } return o; };
    await page.mouse.move(600, 300);
    const paneHidden = await pane(o => o <= 0.05);
    await page.mouse.move(4, 300);
    const panePeek = await pane(o => o >= 0.95);
    await page.mouse.move(600, 300);
    const paneBack = await pane(o => o <= 0.05);
    const r = await page.evaluate(async () => {
      const v = bmApp.viz, out = {};
      window.__bmViz3d = false;    // v3.64.0: the flat styles, as Lite and weak machines draw them (the 3D ones have a step of their own)
      const lit = () => {
        // Neon draws on the graphics card since v3.38.0, into a canvas of its own:
        // that is copied to a 2D one to be read.
        let c = v.canvas;
        if (v.mode === 'neon' && v._neonCanvas && v._neonCanvas.style.display !== 'none') {
          const t = document.createElement('canvas'); t.width = v._neonCanvas.width; t.height = v._neonCanvas.height;
          t.getContext('2d').drawImage(v._neonCanvas, 0, 0); c = t;
        }
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, W = c.width, H = c.height;
        let n = 0, edges = { l: 0, r: 0, t: 0, b: 0 };
        for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) {   // finer, so thin lines are not missed (v3.33.0)
          if (d[(y * W + x) * 4 + 3] < 25) continue; n++;
          if (x < W * 0.15) edges.l++; if (x > W * 0.85) edges.r++; if (y < H * 0.15) edges.t++; if (y > H * 0.85) edges.b++;
        }
        return { share: n / ((W / 2) * (H / 2)), edges };
      };
      const el2 = bmMusic.engine.el; el2.loop = true;
      for (const [style, key] of [['neon', '_neon'], ['bubbles', '_bub'], ['particles', '_pt']]) {
        // Sound first (v3.33.0): playing, and loud enough to be heard, before
        // a style is judged on what it draws.
        if (el2.paused) await el2.play().catch(() => {});
        for (let i = 0; i < 30 && !(v._loudness() > 0.01); i++) await new Promise(z => setTimeout(z, 100));
        v.setOptions({ style }); v.setMode(style);
        // Two and a half seconds, and at least 70 drawn frames: a style moves by
        // the frame, and a machine that draws few of them a second had not yet
        // carried its particles to the sides (nine seconds at the most).
        { const k0 = v._tick, t0 = performance.now(); while (performance.now() - t0 < 2500 || (v._tick - k0 < 70 && performance.now() - t0 < 9000)) await new Promise(z => setTimeout(z, 100)); }
        // what it has made in all: on screen, long-lived wisps outlast a short wait
        const playing = lit(), made = v[key]?.made || 0;
        bmMusic.engine.el.pause(); await new Promise(z => setTimeout(z, 600));
        const paused = v[key]?.made || 0; await new Promise(z => setTimeout(z, 1500));
        const after = (v[key]?.made || 0) - paused;
        bmMusic.engine.el.play(); await new Promise(z => setTimeout(z, 600));
        out[style] = { share: playing.share, edges: playing.edges, made, after, gl: style === 'neon' ? !!v._neonR : undefined };
      }
      v.setOptions({ style: 'bars' }); v.setMode('bars'); bmMusic.engine?.stop?.();
      delete window.__bmViz3d;
      return out;
    });
    if (paneHidden > 0.05) throw new Error('the side pane shows in the visual mode');
    if (panePeek < 0.95) throw new Error('the side pane did not come back at the left edge');
    if (paneBack > 0.05) throw new Error('the side pane did not hide again');
    for (const [style, x] of Object.entries(r)) {
      if (!(x.share > 0.004)) throw new Error(`${style} drew nothing with music playing`);
      if (!(x.made > 0)) throw new Error(`${style} made nothing with music playing`);
      if (x.after !== 0) throw new Error(`${style} made ${x.after} more with the music paused`);
    }
    const e = r.particles.edges;
    if (!(e.l && e.r && e.t && e.b)) throw new Error('Particles does not reach every edge: ' + JSON.stringify(e));
    // WebGL works here (the fluid uses it), so Neon has to have drawn with it.
    if (!r.neon.gl) throw new Error('Neon drew in 2D where WebGL was there to draw with');
    console.log(`      (lit: neon ${(r.neon.share * 100).toFixed(1)}% on the graphics card, bubbles ${(r.bubbles.share * 100).toFixed(1)}%, particles ${(r.particles.share * 100).toFixed(1)}%, at every edge)`);
  });

  // The 3D styles (v3.64.0, viz3d.js): The Song's Range (Wave), Glass bubbles,
  // the Neon tunnel and the Liquid orb. Asked for whatever the graphics (here
  // they may be drawn by the processor, which the app would leave to the flat
  // styles). Each is built, draws a picture that moves and has colour, acts
  // on the music (bubbles made, beats taken), and makes nothing in silence.
  await step('the 3D visualisers draw, move with the music, and make nothing in silence', async () => {
    const r = await page.evaluate(async song => {
      window.__bmViz3d = true;
      bmApp.switchDest('music'); bmMusic.play(song, 0); await new Promise(z => setTimeout(z, 1200));
      // the visual mode, which makes the visualiser the first time (once the song is playing)
      for (let i = 0; i < 40 && !(bmApp.viz?.canvas?.offsetWidth > 0); i++) { bmApp.switchDest('video'); await new Promise(z => setTimeout(z, 250)); }
      await new Promise(z => setTimeout(z, 600));
      const v = bmApp.viz, el = bmMusic.engine.el; el.loop = true;
      if (!v) return { none: true };
      const grab = () => {
        const c = v._3dCanvas; if (!c || c.style.display === 'none') return null;
        const t = document.createElement('canvas'); t.width = 96; t.height = 54;
        const g = t.getContext('2d'); g.drawImage(c, 0, 0, 96, 54); return g.getImageData(0, 0, 96, 54).data;
      };
      const out = {};
      for (const [style, s3] of [['wave', 'range'], ['bubbles', 'bubbles'], ['neon', 'tunnel'], ['orb', 'orb']]) {
        if (el.paused) await el.play().catch(() => {});
        for (let i = 0; i < 30 && !(v._loudness() > 0.01); i++) await new Promise(z => setTimeout(z, 100));
        v.setOptions({ style }); v.setMode(style);
        // built (the graphics card's compiler may take a while), then drawn for at least 2.5 s and 20 frames
        let t0 = performance.now();
        while (!(v._3d?.info(s3).ready && v._3dCanvas?.style.display !== 'none') && performance.now() - t0 < 30000) await new Promise(z => setTimeout(z, 100));
        const built = performance.now() - t0, k0 = v._tick; t0 = performance.now();
        while (performance.now() - t0 < 2500 || (v._tick - k0 < 10 && performance.now() - t0 < 8000)) await new Promise(z => setTimeout(z, 100));
        const a = grab(); await new Promise(z => setTimeout(z, 700)); const b = grab();
        let lit = 0, moved = 0; const cols = new Set();
        if (a && b) for (let i = 0; i < a.length; i += 4) {
          const l = a[i] + a[i + 1] + a[i + 2];
          if (l > 60 && a[i + 3] > 25) { lit++; cols.add(a[i] >> 4 << 8 | a[i + 1] >> 4 << 4 | a[i + 2] >> 4); }
          if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 24) moved++;
        }
        const made = v._3d?.made(s3) || 0;
        el.pause(); await new Promise(z => setTimeout(z, 700));
        const m1 = v._3d?.made(s3) || 0; await new Promise(z => setTimeout(z, 1500));
        const after = (v._3d?.made(s3) || 0) - m1;
        el.play(); await new Promise(z => setTimeout(z, 400));
        out[style] = { built: Math.round(built), drawn: !!(a && b), lit: lit / (96 * 54), moved: moved / (96 * 54), colours: cols.size, made, after, info: v._3d?.info(s3), why: a ? undefined : { layer: !!v._3d, failed: !!v._3dFailed, lost: v._3dLost || 0, mode: v.mode, active: v.active, hidden: !!v._hid, canvas: v._3dCanvas?.style.display, gl3: !!v._3d?.S?.[s3], bad: v._3d?.failed?.[s3] } };
        if (!a) break;
      }
      v.setOptions({ style: 'bars' }); v.setMode('bars'); bmMusic.engine?.stop?.();
      delete window.__bmViz3d;
      return out;
    }, BEATS);
    if (r.none) throw new Error('the visual mode did not open with the song playing');
    for (const [style, x] of Object.entries(r)) {
      if (!x.drawn) throw new Error(`${style} did not draw in 3D: ${JSON.stringify(x)}`);
      if (!(x.lit > 0.03 && x.colours >= 8)) throw new Error(`${style} drew next to nothing: ${JSON.stringify(x)}`);
      if (!(x.moved > 0.01)) throw new Error(`${style} stood still with music playing: ${JSON.stringify(x)}`);
      if (!(x.made > 0)) throw new Error(`${style} made nothing of the music: ${JSON.stringify(x)}`);
      if (x.after !== 0) throw new Error(`${style} made ${x.after} more in silence`);
    }
    console.log('      (' + Object.entries(r).map(([s, x]) => `${s}: built in ${(x.built / 1000).toFixed(1)} s, lit ${(x.lit * 100) | 0}%, moved ${(x.moved * 100) | 0}%, ${x.made} made, drawn at ${x.info?.scale}`).join('; ') + ')');
  });

  // MilkDrop (v3.32.0): butterchurn plays the presets, which come ready-built,
  // so nothing is evaluated: a security-policy violation would mean an eval.
  await step('MilkDrop plays its presets, with nothing evaluated', async () => {
    const r = await page.evaluate(async t => {
      window.__csp = []; document.addEventListener('securitypolicyviolation', e => window.__csp.push(e.violatedDirective));
      bmApp.switchDest('music'); bmMusic.play(t, 0); await new Promise(z => setTimeout(z, 1200));
      bmApp.switchDest('video'); await new Promise(z => setTimeout(z, 700));
      const v = bmApp.viz; v.setOptions({ style: 'milkdrop', mdAuto: 0 }); v.setMode('milkdrop');
      for (let i = 0; i < 60 && !v._md && !v._mdFailed; i++) await new Promise(z => setTimeout(z, 250));
      await new Promise(z => setTimeout(z, 1500));
      const first = v._mdName, next = v.mdNext(0); await new Promise(z => setTimeout(z, 600));
      let lit = 0;
      if (v._md) {
        v._drawMilk();   // drawn now, read now: the WebGL buffer is still there
        const c = document.createElement('canvas'); c.width = 64; c.height = 36; const x = c.getContext('2d'); x.drawImage(v._mdCanvas, 0, 0, 64, 36);
        const d = x.getImageData(0, 0, 64, 36).data; for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 30) lit++;
      }
      // v3.36.0: in the screen's own pixels (times the size it settled on), and every preset loads
      const { MD_SCALES } = await import('./js/visualizer.js');
      const size = v._md ? { w: v._mdW, want: v._mdSize()[0], full: Math.round(v.canvas.offsetWidth * devicePixelRatio), share: MD_SCALES[v._mdLevel()] } : null;
      const bad = [];
      if (v._md) for (const n of v._mdNames) { try { const p = v._mdPresets[n](); if (typeof p.init_eqs !== 'function' || typeof p.frame_eqs !== 'function') bad.push(n); } catch (e) { bad.push(n + ': ' + e.message); } }
      // v3.36.0: the graphics card takes its picture away (as a driver restart
      // does). It makes itself a new canvas and plays on, where it stayed black.
      let lost = null;
      if (v._md) {
        const old = v._mdCanvas, ext = old.getContext('webgl2')?.getExtension('WEBGL_lose_context');
        if (ext) {
          ext.loseContext();
          for (let i = 0; i < 80 && (!v._md || v._mdCanvas === old); i++) await new Promise(z => setTimeout(z, 100));
          // A new picture starts black, and on a plain tone some presets stay dark
          // for a while (the first look, above, still had the last preset's
          // picture in it): up to four presets, three seconds each.
          let lit2 = 0; const tried = [];
          for (let p = 0; p < 4 && !lit2 && v._md && v._mdCanvas !== old; p++) {
            if (p) v.mdNext(0);
            tried.push(v._mdName);
            for (let i = 0; i < 15 && !lit2; i++) {
              await new Promise(z => setTimeout(z, 200));
              v._drawMilk();
              const c = document.createElement('canvas'); c.width = 64; c.height = 36; const x = c.getContext('2d'); x.drawImage(v._mdCanvas, 0, 0, 64, 36);
              const d = x.getImageData(0, 0, 64, 36).data; for (let k = 0; k < d.length; k += 4) if (d[k] + d[k + 1] + d[k + 2] > 30) lit2++;
            }
          }
          lost = { back: !!v._md, fresh: !!v._mdCanvas && v._mdCanvas !== old, gone: !old.isConnected, lit: lit2, tried, canvases: document.querySelectorAll('.viz-milk-canvas').length, failed: !!v._mdFailed };
        }
      }
      const out = { ok: !!v._md, failed: !!v._mdFailed, presets: v._mdNames?.length || 0, first, next, lit, size, bad, lost, csp: window.__csp.slice() };
      // And a card that takes every new picture away at once: it does not go on
      // making canvases for good. After four in a row it draws bars.
      if (lost?.back && lost.fresh) {
        let made = 0;
        for (let n = 0; n < 6 && v._md && !v._mdFailed; n++) {
          const cur = v._mdCanvas; made++;
          cur.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext();
          for (let i = 0; i < 80 && !v._mdFailed && (!v._md || v._mdCanvas === cur); i++) await new Promise(z => setTimeout(z, 100));
        }
        await new Promise(z => setTimeout(z, 300));
        out.gaveUp = { failed: !!v._mdFailed, more: made, canvases: document.querySelectorAll('.viz-milk-canvas').length, bars: v._inked === true };
        v._mdFailed = false; v._mdLost = 0;   // as it was found
      }
      v.setOptions({ style: 'bars', mdAuto: 30 }); v.setMode('bars'); bmMusic.engine?.stop?.();
      return out;
    }, TONE);
    if (r.lost && !(r.lost.back && r.lost.fresh && r.lost.gone && r.lost.canvases === 1 && !r.lost.failed)) throw new Error('after the graphics card took its picture away MilkDrop did not start again: ' + JSON.stringify(r.lost));
    if (r.gaveUp && !(r.gaveUp.failed && r.gaveUp.more === 3 && r.gaveUp.canvases === 0 && r.gaveUp.bars)) throw new Error('a picture lost four times in a row should end in bars, with no canvas left: ' + JSON.stringify(r.gaveUp));
    if (r.lost && !(r.lost.lit > 0)) throw new Error('MilkDrop started again after losing its picture, and drew nothing (tried: ' + r.lost.tried.join(' | ').slice(0, 200) + ')');
    if (!r.ok || r.failed) throw new Error('MilkDrop did not start');
    if (r.csp.length) throw new Error('the security policy blocked: ' + r.csp.join(', '));
    if (r.presets < 30) throw new Error('only ' + r.presets + ' presets');
    if (r.bad.length) throw new Error('presets that are not ready-built: ' + r.bad.slice(0, 3).join(', '));
    if (!r.next || r.next === r.first) throw new Error('Next did not change the preset');
    if (!(r.lit > 0)) throw new Error('MilkDrop drew nothing');
    if (r.size.w !== r.size.want) throw new Error(`MilkDrop is drawn ${r.size.w} across, not ${r.size.want}`);
    if (r.size.w < r.size.full * r.size.share * 0.95 && r.size.full * r.size.share <= 1920) throw new Error(`MilkDrop is drawn ${r.size.w} across a picture of ${r.size.full} pixels at a share of ${r.size.share}`);
    console.log(`      (${r.presets} presets, drawn ${r.size.w} across a picture of ${r.size.full}, now: ${r.next.slice(0, 40)}${r.lost ? ', and it started again after losing its picture' : ', losing its picture could not be tried here'})`);
  });

  // Album art (v3.32.0): a song with a cover beside it shows the art inside
  // Radial's ring and in the tile by the title.
  await step('Radial shows the album art in its middle', async () => {
    const dir = path.join(FIX, 'album'); fs.mkdirSync(dir, { recursive: true });
    const song = path.join(dir, 'song.wav'); fs.copyFileSync(TONE, song);
    writePng(path.join(dir, 'cover.png'), 96, 96, (x, y) => [x * 2, y * 2, 200]);
    await page.evaluate(f => bmApp.playMedia([f]), song); await page.waitForTimeout(3500);
    const r = await page.evaluate(async () => {
      const v = bmApp.viz; v.setOptions({ style: 'radial' }); v.setMode('radial');
      for (let i = 0; i < 20 && !v._art; i++) await new Promise(z => setTimeout(z, 200));
      // mpv adds the cover beside the song as a track marked albumart, a moment
      // later: the song must stay a song, art and all (v3.35.0, GitHub's run).
      await new Promise(z => setTimeout(z, 1500));
      const out = { art: v._art?.naturalWidth || 0, tile: !!document.getElementById('viz-art')?.classList.contains('has-art'),
        video: bmApp._hasVideo, viz: document.body.classList.contains('audio-viz') };
      v.setOptions({ style: 'bars' }); v.setMode('bars'); bmApp.stop();
      return out;
    });
    if (r.video) throw new Error('the song was taken for a video (its cover art counted as one)');
    if (!r.viz) throw new Error('the song left the visual mode');
    if (r.art !== 96) throw new Error('no album art in the visualiser');
    if (!r.tile) throw new Error('the tile by the title has no art');
  });

  // The gallery (v3.32.0): a card shows a thumbnail, never the original first,
  // which made a page of large photos slow to load.
  await step('the gallery shows thumbnails, not the full photos', async () => {
    const big = path.join(FIX, 'big photo.png');
    writePng(big, 2400, 1600, (x, y) => [(x >> 3) & 255, (y >> 3) & 255, 120]);
    const r = await page.evaluate(async p => {
      const g = await window.bmApp.part('gallery'), im = document.createElement('img');   // set up when its tab first opens (v3.47.0)
      g._thumbInto(im, p);
      for (let i = 0; i < 80 && im.classList.contains('g-wait'); i++) await new Promise(z => setTimeout(z, 100));
      if (!im.complete) await new Promise(z => { im.onload = z; im.onerror = z; });
      return { w: im.naturalWidth, original: /big%20photo|big photo/.test(decodeURIComponent(im.src)) };
    }, big);
    if (r.original) throw new Error('the card loaded the full photo');
    if (!(r.w > 0 && r.w <= 800)) throw new Error(`the thumbnail is ${r.w}px wide`);
    console.log(`      (a 2400px photo shown at ${r.w}px)`);
  });

  // Visual effects (v3.32.0): Tools has Automatic, Full and Lite, the current
  // one ticked. Choosing one with nothing playing reloads to apply it.
  await step('Tools offers the visual effects, and Lite and Full take effect', async () => {
    await page.evaluate(() => { bmApp.stop(); bmMusic.engine?.stop?.(); });
    const tick = () => page.evaluate(() => [...document.querySelectorAll('.mr[data-a^="fx-"]')].filter(r => r.classList.contains('checked')).map(r => r.dataset.a));
    const rows = await page.evaluate(() => document.querySelectorAll('.mr[data-a^="fx-"]').length);
    const before = await tick();
    await page.evaluate(() => document.querySelector('.mr[data-a="fx-lite"]').click());
    await page.waitForTimeout(1500); await page.waitForFunction(() => window.bmApp, null, { timeout: 30000 }); await page.waitForTimeout(800);
    const lite = await page.evaluate(() => ({ cls: document.documentElement.classList.contains('lite-mode'), stored: localStorage.getItem('bm_lite_user') }));
    const tickLite = await tick();
    await page.evaluate(() => document.querySelector('.mr[data-a="fx-pro"]').click());
    await page.waitForTimeout(1500); await page.waitForFunction(() => window.bmApp, null, { timeout: 30000 }); await page.waitForTimeout(800);
    const full = await page.evaluate(() => ({ cls: document.documentElement.classList.contains('lite-mode'), stored: localStorage.getItem('bm_lite_user') }));
    if (rows !== 3) throw new Error(rows + ' visual effects rows in Tools');
    if (before.length !== 1) throw new Error('no choice ticked');
    if (!lite.cls || lite.stored !== '1' || tickLite[0] !== 'fx-lite') throw new Error('Lite did not take effect: ' + JSON.stringify({ lite, tickLite }));
    if (full.cls || full.stored !== '0') throw new Error('Pro did not take effect: ' + JSON.stringify(full));
    // The switch by the window buttons (v3.33.0): it says Pro or Lite, a
    // press switches, and a note says so once the window has reloaded.
    const pillPro = await page.evaluate(() => document.getElementById('fx-toggle')?.textContent);
    await page.evaluate(() => document.getElementById('fx-toggle').click());
    await page.waitForTimeout(1500); await page.waitForFunction(() => window.bmApp, null, { timeout: 30000 }); await page.waitForTimeout(700);
    const after = await page.evaluate(() => ({ pill: document.getElementById('fx-toggle')?.textContent, lite: document.documentElement.classList.contains('lite-mode'), note: document.querySelector('.fx-note')?.textContent || '' }));
    await page.evaluate(() => document.getElementById('fx-toggle').click());
    await page.waitForTimeout(1500); await page.waitForFunction(() => window.bmApp, null, { timeout: 30000 }); await page.waitForTimeout(700);
    const back = await page.evaluate(() => ({ pill: document.getElementById('fx-toggle')?.textContent, lite: document.documentElement.classList.contains('lite-mode') }));
    if (pillPro !== 'Pro') throw new Error('the switch shows ' + pillPro + ' in Pro mode');
    if (after.pill !== 'Lite' || !after.lite) throw new Error('the switch did not go to Lite: ' + JSON.stringify(after));
    if (!/Switched to Lite mode/.test(after.note)) throw new Error('no note after switching: ' + JSON.stringify(after.note));
    if (back.pill !== 'Pro' || back.lite) throw new Error('the switch did not come back to Pro: ' + JSON.stringify(back));
  });

  // The title bar (v3.33.0): no stacked-layers symbol, and the name in the
  // middle of the window.
  // The scene kit (v3.47.0): each theme background drawn through the scene
  // runner and its adapter is the same picture as drawn the way ThemeFX
  // draws it, pixel for pixel. The two are given the same random numbers (a
  // seeded Math.random for the moment of each) and the same clock.
  await step('Aurora Lake runs instead of the theme\'s own, and rests away from Home', async () => {
    await page.evaluate(() => { window.bmApp.applyTheme('ocean'); window.bmApp.switchDest?.('video'); });
    await page.click('#scene-btn');
    await page.click('#scene-menu [data-scene="aurora"]');
    await page.waitForFunction(() => window.__bmScene?.def?.id === 'aurora' && window.__bmScene.cost().frames > 10, null, { timeout: 15000 });
    await page.keyboard.press('Escape');
    const on = await page.evaluate(() => ({ theme: !!window.bmApp.themeFX?.running, picked: document.getElementById('welcome-screen').classList.contains('scene-picked'), still: window.__bmScene.still }));
    // away from Home: the music tab
    await page.evaluate(() => window.bmApp.switchDest('music'));
    await page.waitForTimeout(400);
    const a0 = await page.evaluate(() => window.__bmScene.cost().frames);
    await page.waitForTimeout(700);
    const a1 = await page.evaluate(() => window.__bmScene.cost().frames);
    await page.evaluate(() => window.bmApp.switchDest('video'));
    // v3.64.0: up to four seconds for its frames to come again (once here, on two cores drawing in
    // software, none came in the 700 ms this used to allow)
    await page.waitForFunction(n => window.__bmScene.cost().frames > n + 5, a1, { timeout: 4000 }).catch(() => {});
    const back = await page.evaluate(() => ({ frames: window.__bmScene.cost().frames, theme: !!window.bmApp.themeFX?.running }));
    await page.evaluate(() => window.bmApp.setScene('theme'));
    await page.waitForTimeout(400);
    const off = await page.evaluate(() => ({ theme: !!window.bmApp.themeFX?.running, scene: !!window.__bmScene.scene }));
    if (on.theme || !on.picked || on.still) throw new Error('with Aurora Lake chosen the theme\'s own still ran, or it was not shown: ' + JSON.stringify(on));
    if (a1 !== a0) throw new Error(`away from Home it went on drawing: ${a0} then ${a1} frames`);
    if (!(back.frames > a1 + 5) || back.theme) throw new Error('back on Home it did not draw again, or the theme\'s own did too: ' + JSON.stringify(back));
    if (!off.theme || off.scene) throw new Error('the theme\'s own did not come back: ' + JSON.stringify(off));
    console.log(`      (one at a time: Aurora Lake drew ${back.frames} frames, none away from Home)`);
  });

  // v3.65.0: after 3.64.0 the window stood still for seconds on a change of Home scene and on maximise
  // and restore: each 3D scene made a context of its own and built its programs again, each change and
  // each new size. Now they share one context and keep what they built. Frame times here are the
  // processor's (no graphics card), so this counts instead: one context, every scene drawn in 3D, and
  // nothing built for a scene shown again or drawn at a new size.
  await step('the 3D Home scenes share one context: a scene shown again, or at a new size, builds nothing', async () => {
    await page.evaluate(() => window.bmApp.switchDest?.('video'));
    const r = await page.evaluate(async () => {
      const ready = async () => {
        const t0 = performance.now();
        while (!window.__bmScene?.scene?.ready?.() && performance.now() - t0 < 30000) await new Promise(z => setTimeout(z, 100));
        return { ok: !!window.__bmScene?.scene?.ready?.(), in3d: !!window.__bmScene?.scene?.drawnIn3D, ms: Math.round(performance.now() - t0) };
      };
      const ids = ['sky', 'aurora', 'koi', 'jellyfish'], first = {}, again = {}, sizes = {};
      for (const id of ids) { await bmApp.setScene(id); first[id] = await ready(); }
      const a = window.__bmSceneGL?.();
      for (const id of ids) { await bmApp.setScene(id); again[id] = await ready(); }
      const b = window.__bmSceneGL?.();
      // a new size, for two of them: the canvas narrower, then as it was
      const cv = document.getElementById('scene-canvas');
      for (const id of ['sky', 'koi']) {
        await bmApp.setScene(id); await ready();
        cv.style.width = '70%'; await new Promise(z => setTimeout(z, 1000)); sizes[id] = await ready();
        sizes[id].w = window.__bmScene.w;
        cv.style.width = ''; await new Promise(z => setTimeout(z, 1000)); await ready();
      }
      const c = window.__bmSceneGL?.();
      await bmApp.setScene('theme');
      return { first, again, sizes, a, b, c };
    });
    const bad = [...Object.entries(r.first), ...Object.entries(r.again).map(([k, v]) => [k + ' again', v]), ...Object.entries(r.sizes).map(([k, v]) => [k + ' at a new size', v])].filter(([, v]) => !v.ok || !v.in3d);
    if (!r.a) throw new Error('window.__bmSceneGL is missing');
    if (bad.length) throw new Error('not drawn in 3D, or no picture in 30 s: ' + JSON.stringify(bad));
    if (r.c.contexts !== 1) throw new Error(`the scenes made ${r.c.contexts} contexts, where they share one`);
    if (r.b.built !== r.a.built) throw new Error(`shown again, the scenes built ${r.b.built - r.a.built} programs (${r.a.built} the first time)`);
    if (r.c.built !== r.a.built) throw new Error(`at a new size, the scenes built ${r.c.built - r.b.built} programs`);
    if (r.a.built < 10) throw new Error(`only ${r.a.built} programs counted for four scenes`);
    console.log(`      (one context, ${r.a.built} programs built once; pictures again after ${Object.values(r.again).map(v => v.ms).join(', ')} ms, at a new size ${Object.values(r.sizes).map(v => v.ms).join(', ')} ms)`);
  });

  await step('the scene runner draws each theme background exactly as ThemeFX does', async () => {
    const r = await page.evaluate(async () => {
      const { SceneRunner } = await import('./js/scenes/runner.js');
      const { createScene, themeScene, SCENE_THEMES } = await import('./js/theme-scenes.js');
      const { perf } = await import('./js/perf.js');
      const real = Math.random, W = 480, H = 270, out = {};
      const seed = () => { let s = 12345; Math.random = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; };
      const mk = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; c.style.cssText = `position:fixed;left:0;top:0;width:${W}px;height:${H}px;visibility:hidden`; document.body.append(c); return c; };
      try {
        for (const name of SCENE_THEMES) {
          // as ThemeFX draws it: _drawScene, at 5 s, a first step of 1/60
          const a = mk(), ga = a.getContext('2d');
          seed(); const sc = createScene(name, W, H, perf.tier);
          for (let i = 0; i < 3; i++) { ga.clearRect(0, 0, W, H); sc.frame(ga, W, H, i ? 0.016 : 1 / 60, 5 + i * 0.016); }
          // through the runner, its clock turned to the same moments
          const b = mk(); let clock = 5000; const q = [];
          seed();
          const run = new SceneRunner(b, { raf: f => q.push(f), caf: () => {}, now: () => clock, gap: () => 12 });
          run.run(themeScene(name));
          for (let i = 0; i < 3; i++) { q.splice(0).forEach(f => f()); clock += 16; }
          const pa = ga.getImageData(0, 0, W, H).data, pb = b.getContext('2d').getImageData(0, 0, W, H).data;
          let diff = 0, lit = 0;
          for (let i = 0; i < pa.length; i++) { if (pa[i] !== pb[i]) diff++; if (i % 4 === 3 && pa[i] > 8) lit++; }
          out[name] = { diff, lit: +(lit / (W * H)).toFixed(3), size: [b.width, b.height], frames: run.cost().frames };
          run.destroy(); a.remove(); b.remove();
        }
      } finally { Math.random = real; }
      return out;
    });
    const bad = Object.entries(r).filter(([, v]) => v.diff || v.frames !== 3 || v.size[0] !== 480 || v.size[1] !== 270 || !(v.lit > 0));
    if (Object.keys(r).length < 10 || bad.length) throw new Error(JSON.stringify(bad.length ? Object.fromEntries(bad) : r));
    console.log(`      (${Object.keys(r).length} backgrounds, the same to the pixel; parts lit: ${Object.entries(r).map(([k, v]) => k + ' ' + v.lit).join(', ')})`);
  });

  await step('the title bar has the name in the middle, and no stacked symbol', async () => {
    const r = await page.evaluate(() => {
      const b = document.querySelector('.tb-brand')?.getBoundingClientRect();
      return { logo: !!document.querySelector('.tb-logo'), text: document.querySelector('.tb-brand')?.textContent, off: b ? Math.abs(b.left + b.width / 2 - innerWidth / 2) : 999 };
    });
    if (r.logo) throw new Error('the stacked-layers symbol is still there');
    if (r.text !== 'BM Player') throw new Error('the title bar name is ' + r.text);
    if (r.off > 4) throw new Error(`the name is ${r.off.toFixed(1)}px from the middle`);
  });

  // HD Flow (v3.33.0, rebuilt in v3.36.0): the fluid drawn as glowing contour
  // lines, stirred by emitters that wander with the music. It draws while music
  // plays and stops when paused. What is on the screen is looked at too: lines
  // on a dark picture. The version before filled the screen with a pale fog on
  // a machine left on the Low tier, and every check here still passed.
  await step('HD Flow is neon lines that move with the music, and stops with it', async () => {
    const r = await page.evaluate(async t => {
      bmApp.switchDest('music'); bmMusic.play(t, 0); bmMusic.engine.el.loop = true; await new Promise(z => setTimeout(z, 1200));
      bmApp.switchDest('video'); await new Promise(z => setTimeout(z, 700));
      const v = bmApp.viz; v.setOptions({ style: 'flow' }); v.setMode('flow');
      for (let i = 0; i < 30 && !(v._loudness() > 0.01); i++) await new Promise(z => setTimeout(z, 100));
      await new Promise(z => setTimeout(z, 800));
      const f = v._fluid;
      if (!f) { v.setOptions({ style: 'bars' }); v.setMode('bars'); bmMusic.engine?.stop?.(); return { fluid: false }; }
      // the clock: what the fluid was moved on by, against the time that passed
      let moved = 0, steps = 0; const feed = f.onFrame; f.onFrame = (dt, now) => { moved += dt; steps++; return feed(dt, now); };
      const t0 = performance.now(); await new Promise(z => setTimeout(z, 1700)); const passed = (performance.now() - t0) / 1000; f.onFrame = feed;
      const playing = v._fw?.splats || 0, bloom = f?.bloom || 0, neon = !!f?.neon && f.edge > 0, halo = (f?.bloomLevels?.length || 0) >= 2 && !!f?.shaded;
      // what is seen: drawn now, read now
      f._render(); const blending = f.gl.isEnabled(f.gl.BLEND);
      const c = document.createElement('canvas'); c.width = 160; c.height = 90; const x = c.getContext('2d'); x.drawImage(v._fluidCanvas, 0, 0, 160, 90);
      const d = x.getImageData(0, 0, 160, 90).data; let lit = 0, bright = 0;
      for (let i = 0; i < d.length; i += 4) { const m = Math.max(d[i], d[i + 1], d[i + 2]) * d[i + 3] / 255; if (m > 40) lit++; if (m > 150) bright++; }
      const info = { level: f._tier, levels: (f._ladder || []).map(l => l.name), dye: [f.dye.width, f.dye.height], canvas: [f.canvas.width, f.canvas.height], scale: f.cfg.dyeScale, fast: !!f._fastSplat, renderer: f.rendererName() };
      // The graphics card takes the picture away and gives it back, as a driver
      // restart does (v3.36.0): the fluid stops, builds itself again with its
      // lines and its glow, and carries on.
      let back = null;
      const lose = f.gl.getExtension('WEBGL_lose_context');
      if (lose) {
        lose.loseContext(); await new Promise(z => setTimeout(z, 300));
        const stopped = !f._raf;
        lose.restoreContext();
        for (let i = 0; i < 50 && !f._raf; i++) await new Promise(z => setTimeout(z, 100));
        const n0 = f.frames || 0; await new Promise(z => setTimeout(z, 1500));
        let lit2 = 0;
        if (f._raf && f.dye) {
          f._render(); x.clearRect(0, 0, 160, 90); x.drawImage(v._fluidCanvas, 0, 0, 160, 90);
          const d2 = x.getImageData(0, 0, 160, 90).data;
          for (let i = 0; i < d2.length; i += 4) if (Math.max(d2[i], d2[i + 1], d2[i + 2]) * d2[i + 3] / 255 > 40) lit2++;
        }
        back = { stopped, running: !!f._raf, frames: (f.frames || 0) - n0, lit: lit2 / (160 * 90), lines: !!f.progs.shade && !!f.shaded, glow: (f.bloomLevels?.length || 0) >= 2, lost: f.gl.isContextLost() };
      }
      bmMusic.engine.el.pause(); await new Promise(z => setTimeout(z, 500));
      const a = v._fw?.splats || 0; await new Promise(z => setTimeout(z, 1500)); const b = v._fw?.splats || 0;
      // The pointer stirs it (v3.36.0), with the music paused too: moving over
      // the picture adds to the fluid, and moving beside it does not.
      const rc = v.canvas.getBoundingClientRect(), move = (px, py) => window.dispatchEvent(new PointerEvent('pointermove', { clientX: px, clientY: py }));
      // one after another with no wait between, so a slow machine's long frames cannot come between two moves
      v._stirAt = null; const s0 = f.splats || 0;
      for (let i = 0; i < 12; i++) move(rc.left + rc.width * (0.3 + i * 0.03), rc.top + rc.height * (0.4 + i * 0.01));
      const s1 = f.splats || 0;
      for (let i = 0; i < 6; i++) move(rc.left - 40 - i * 6, rc.top + 20 + i * 6);
      const s2 = f.splats || 0;
      // a pixel at a time, as a fast screen reports a slow pointer: each step is too small to count, and they add up
      v._stirAt = null;
      for (let i = 0; i < 40; i++) move(Math.round(rc.left + rc.width * 0.5) + i, Math.round(rc.top + rc.height * 0.5));
      const stir = { over: s1 - s0, beside: s2 - s1, small: (f.splats || 0) - s2, high: Math.round(rc.height) };
      v.setOptions({ style: 'bars' }); v.setMode('bars'); bmMusic.engine?.stop?.();
      return { fluid: !!f, bloom, neon, halo, playing, paused: b - a, lit: lit / (160 * 90), bright, blending, moved, steps, passed, back, stir, ...info };
    }, TONE);
    if (!r.fluid) throw new Error('the fluid did not start');
    if (!(r.bloom > 0)) throw new Error('no glow');
    if (!r.neon || !r.halo) throw new Error('no contour lines, or no glow built from them: ' + JSON.stringify(r));
    if (r.playing < 5) throw new Error('only ' + r.playing + ' strokes with music');
    if (r.paused !== 0) throw new Error(r.paused + ' strokes while paused');
    if (r.levels.join() !== 'hd,high,medium,low') throw new Error('its quality levels are ' + r.levels.join());
    if (Math.abs(r.dye[0] - r.canvas[0] * r.scale) > 2) throw new Error(`at the ${r.level} level the dye is ${r.dye[0]} across for a canvas of ${r.canvas[0]}`);
    if (r.blending) throw new Error('the picture is blended over the last one again: frames can pile up into a fog');
    if (!(r.lit > 0.0005)) throw new Error('nothing to be seen: ' + (r.lit * 100).toFixed(2) + '% of the picture is lit');
    if (r.lit > 0.5) throw new Error((r.lit * 100).toFixed(0) + '% of the picture is lit: a wash, not lines');
    // on a machine fast enough to tell (20 frames a second), the fluid keeps to the clock
    if (r.steps / r.passed >= 20 && Math.abs(r.moved / r.passed - 1) > 0.15) throw new Error(`in ${r.passed.toFixed(2)} s the fluid moved on ${r.moved.toFixed(2)} s`);
    if (r.stir.over !== 11) throw new Error(`the pointer moved over the picture 12 times and stirred the fluid ${r.stir.over} times, not 11`);
    if (r.stir.beside !== 0) throw new Error(`the pointer stirred the fluid ${r.stir.beside} times from beside the picture`);
    if (!(r.stir.small >= 12)) throw new Error(`forty steps of the pointer, a pixel each over a picture ${r.stir.high} pixels high, stirred the fluid ${r.stir.small} times: a fast screen's small steps must add up`);
    if (r.back && !(r.back.stopped && r.back.running && r.back.frames > 0 && r.back.lines && r.back.glow && !r.back.lost && r.back.lit > 0.0005)) throw new Error('after the graphics card took the picture away and gave it back, HD Flow did not carry on: ' + JSON.stringify(r.back));
    console.log(`      (${r.level} level, dye ${r.dye.join('x')}, ${(r.steps / r.passed).toFixed(0)} frames a second, ${(r.lit * 100).toFixed(1)}% lit, ${r.bright} bright, fast splats ${r.fast ? 'yes' : 'no'}; ${r.renderer.slice(0, 50)}${r.back ? `; carried on after losing its picture, ${(r.back.lit * 100).toFixed(1)}% lit ${r.back.frames} frames on` : ''})`);
  });

  // v3.36.0: the music view's visualiser stopped drawing once its view was
  // left. It went on, 72 times a second, into a canvas no one could see.
  await step('a visualiser whose view is hidden draws nothing', async () => {
    const r = await page.evaluate(async t => {
      const { allVisualisers } = await import('./js/visualizer.js');
      bmApp.switchDest('music'); bmMusic.play(t, 0); bmMusic.engine.el.loop = true; await new Promise(z => setTimeout(z, 1500));
      const mv = allVisualisers().find(v => v.canvas?.id === 'music-visualizer-canvas');
      if (!mv) return { none: true };
      const shown0 = mv._tick; await new Promise(z => setTimeout(z, 700)); const shown = mv._tick - shown0;
      bmApp.switchDest('video'); await new Promise(z => setTimeout(z, 500));
      const hid0 = mv._tick; await new Promise(z => setTimeout(z, 900)); const hidden = mv._tick - hid0;
      const main = bmApp.viz, main0 = main._tick; await new Promise(z => setTimeout(z, 600)); const mainDrew = main._tick - main0;
      const size = { canvas: main.canvas.width, want: Math.round(main.canvas.offsetWidth * main._scale()), scale: main._scale(), dpr: devicePixelRatio };
      bmMusic.engine?.stop?.();
      return { active: mv.active, shown, hidden, mainDrew, size };
    }, TONE);
    if (r.none) { console.log('      (no music-view visualiser in this mode)'); return; }
    if (r.active && !(r.shown > 0)) throw new Error('the music view\'s visualiser did not draw while its view was shown');
    if (r.hidden !== 0) throw new Error(`the music view's visualiser drew ${r.hidden} frames while hidden`);
    if (!(r.mainDrew > 0)) throw new Error('the visual mode\'s own visualiser is not drawing');
    if (Math.abs(r.size.canvas - r.size.want) > 1) throw new Error(`the visualiser's canvas is ${r.size.canvas} across, not ${r.size.want} (the screen's own pixels)`);
    console.log(`      (hidden: 0 frames, shown: ${r.shown}; canvas ${r.size.canvas} px for a scale of ${r.size.scale.toFixed(2)})`);
  });

  // The decorative loops (v3.30.0): the theme's background, the Flow fluid
  // and the fox animate only on the home screen, in a window that is not
  // minimised. Behind a playing video they ran on at 50 to 90 frames a
  // second, measured, and a minimised window kept them going too.
  if (VIDEO) {
    await step('nothing animates behind a playing video or in a minimised window', async () => {
      await page.evaluate(() => {
        if (!window.__fr) { window.__fr = { n: 0 }; const raf = window.requestAnimationFrame.bind(window); window.requestAnimationFrame = cb => raf(t => { window.__fr.n++; cb(t); }); }
        bmApp.stop(); bmApp.applyTheme('dark'); bmApp.applyTheme('ocean');
      });
      const rate = async () => { await page.evaluate(() => { window.__fr.n = 0; }); await page.waitForTimeout(1500); return page.evaluate(() => window.__fr.n / 1.5); };
      await page.waitForTimeout(800);
      const home = await rate();
      await page.evaluate(v => bmApp.playMedia([v]), VIDEO); await page.waitForTimeout(2500);
      const film = await rate();
      await page.evaluate(() => bmApp.stop()); await page.waitForTimeout(1200);
      const back = await rate();
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('win:hidden', true)); await page.waitForTimeout(500);
      const hidden = await rate();
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('win:hidden', false)); await page.waitForTimeout(500);
      await page.evaluate(() => bmApp.applyTheme('dark'));
      if (!(home > 5)) throw new Error(`the home screen does not animate (${home.toFixed(1)} frames a second)`);
      if (film > 3) throw new Error(`${film.toFixed(1)} frames a second drawn behind the video`);
      if (!(back > 5)) throw new Error('the effects did not come back on the home screen');
      if (hidden > 3) throw new Error(`${hidden.toFixed(1)} frames a second in a minimised window`);
      console.log(`      (home ${home.toFixed(0)}, behind a video ${film.toFixed(0)}, minimised ${hidden.toFixed(0)} frames a second)`);
    });
  }

  // The Fluid visualiser (v3.29.0): the fluid moved by the music. With a tone
  // playing it splashes, and paused it adds nothing.
  if (TONE1500) {
    await step('the Fluid visualiser moves with the music, and stops with it', async () => {
      const r = await page.evaluate(async f => {
        bmApp.playMedia([f]); await new Promise(res => setTimeout(res, 3000));
        const v = bmApp.viz; if (!v) return { noViz: true };
        v.setOptions({ style: 'fluid' }); v.setMode('fluid'); if (!v.active) v.start();
        await new Promise(res => setTimeout(res, 2500));
        const playing = v._fl?.splats || 0;
        await bmApp.api.mpv.cmd('set_property', 'pause', true); await new Promise(res => setTimeout(res, 1000));
        const a = v._fl?.splats || 0; await new Promise(res => setTimeout(res, 1500)); const b = v._fl?.splats || 0;
        const out = { fluid: !!v._fluid, playing, whilePaused: b - a };
        v.setOptions({ style: 'bars' }); v.setMode('bars'); bmApp.stop();
        return out;
      }, TONE1500);
      if (r.noViz) throw new Error('no visualiser');
      if (!r.fluid) throw new Error('the fluid did not start');
      if (r.playing < 5) throw new Error('the music made only ' + r.playing + ' splashes');
      if (r.whilePaused !== 0) throw new Error(r.whilePaused + ' splashes while paused');
    });
  }
}
if (PART === 'd') {
  /* ── Games (v3.53.0), in the real app ──────────────────────────
     Each built-in game is fetched (from games/ beside the app, as a run from
     the source does), started in its frame and played a little. The GBA
     player runs a game made here: sixteen instructions that paint the screen
     red while A is held and blue otherwise. No game of anyone else's is used. */
  {
    const gameFrame = async host => { for (let i = 0; i < 60; i++) { const f = page.frames().find(x => x.url().startsWith('bmgame://' + host + '/')); if (f) { try { await f.waitForLoadState('load', { timeout: 5000 }); return f; } catch {} } await page.waitForTimeout(100); } throw new Error('no frame at bmgame://' + host); };
    const openGame = async id => {
      await page.evaluate(() => window.bmGames?.close(true));   // a step that failed may have left its game open
      const t = `#games-builtin .gm-tile[data-id="${id}"]`;
      if (await page.locator(t + ' [data-act="get"]').count()) { await page.click(t + ' [data-act="get"]'); await page.waitForSelector(t + ' [data-act="play"]', { timeout: 15000 }); }
      await page.click(t + ' [data-act="play"]');
      return gameFrame('b-' + id);
    };
    // The colour in the middle of a PNG (8 bits a channel, as Chromium's screenshots are).
    const midColour = png => {
      let o = 8, w = 0, h = 0, type = 0; const idat = [];
      while (o < png.length) { const len = png.readUInt32BE(o), tag = png.toString('ascii', o + 4, o + 8), d = png.subarray(o + 8, o + 8 + len); if (tag === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); type = d[9]; } else if (tag === 'IDAT') idat.push(d); o += 12 + len; }
      const bpp = type === 6 ? 4 : 3, raw = zlib.inflateSync(Buffer.concat(idat)), stride = w * bpp, rows = [];
      for (let y = 0; y <= h >> 1; y++) {
        const f = raw[y * (stride + 1)], line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))), up = rows[y - 1];
        for (let x = 0; x < stride; x++) { const a = x >= bpp ? line[x - bpp] : 0, b = up ? up[x] : 0, c = up && x >= bpp ? up[x - bpp] : 0;
          line[x] = (line[x] + (f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : f === 4 ? (Math.abs(b - c) <= Math.abs(a - c) && Math.abs(b - c) <= Math.abs(a + b - 2 * c) ? a : Math.abs(a - c) <= Math.abs(a + b - 2 * c) ? b : c) : 0)) & 255; }
        rows.push(line);
      }
      const m = rows[h >> 1], x = (w >> 1) * bpp; return [m[x], m[x + 1], m[x + 2]];
    };

    await step('Games: each built-in game is fetched when asked for, runs in its own frame and plays', async () => {
      await page.click('.sidebar-btn[data-dest="games"]');
      await page.waitForFunction(() => window.bmGames, null, { timeout: 20000 }); await page.evaluate(() => bmGames.ready);
      const before = await page.evaluate(() => ({ here: bmGames.state.builtin.filter(g => g.installed).length, n: bmGames.state.builtin.length, core: bmGames.state.core.installed, frames: document.querySelectorAll('iframe').length }));
      if (before.here || before.n < 5 || before.core || before.frames) throw new Error('at first: ' + JSON.stringify(before));
      if (fs.existsSync(path.join(PROFILE, 'games', 'builtin'))) throw new Error('a game was on the computer before it was asked for');

      let f = await openGame('trail');
      if (!fs.existsSync(path.join(PROFILE, 'games', 'builtin', 'trail', '1', 'index.html'))) throw new Error('the game was not put in its own folder');
      const tag = await page.evaluate(() => { const i = document.querySelector('#games-frame-box iframe'); return { sandbox: i.getAttribute('sandbox'), src: i.src }; });
      if (/allow-(top-navigation|popups|forms|modals|downloads)/.test(tag.sandbox) || !/^bmgame:\/\/b-trail\/index\.html\?/.test(tag.src)) throw new Error('the frame: ' + JSON.stringify(tag));
      // The key goes to the frame once it has the keyboard, which a click gives it a moment later on a busy machine.
      for (let i = 0; i < 8 && !(await f.evaluate(() => alive)); i++) { await f.locator('#c').click(); await page.keyboard.press('ArrowDown'); await page.waitForTimeout(150); }
      await page.waitForTimeout(700);
      const t = await f.evaluate(() => ({ alive, len: snake.length, y: snake[0].y, x: snake[0].x, bg: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() }));
      if (!t.alive || t.y <= 9) throw new Error('Trail did not start and turn down: ' + JSON.stringify(t));
      const appBg = await page.evaluate(() => { const c = document.createElement('canvas').getContext('2d'); c.fillStyle = getComputedStyle(document.body).getPropertyValue('--bg').trim(); return c.fillStyle; });
      if (t.bg.toLowerCase() !== appBg.toLowerCase()) throw new Error(`the game is not in the theme's colours: ${t.bg} and ${appBg}`);
      // another tab: the game waits
      await page.click('.sidebar-btn[data-dest="music"]'); await page.waitForTimeout(300);
      if (!(await f.evaluate(() => paused))) throw new Error('Trail went on while another tab was shown');
      await page.click('.sidebar-btn[data-dest="games"]');
      await f.evaluate(() => { score = 7; over(); });
      await page.click('#btn-games-close');
      if (await page.locator('iframe').count()) throw new Error('the frame stayed after the game was closed');

      f = await openGame('trail');
      if ((await f.evaluate(() => best)) !== 7) throw new Error('the best score was not kept for the next time');
      await page.click('#btn-games-close');

      f = await openGame('bricks');
      await f.locator('#c').click(); await page.waitForTimeout(500);
      const b = await f.evaluate(() => ({ state, y: ball.y, vy: ball.vy })); if (b.state !== 'play' || !(b.vy < 0) || !(b.y < 400)) throw new Error('Bricks: ' + JSON.stringify(b));
      // as with Trail, the key reaches the frame once it has the keyboard: held again if the first went nowhere (seen once)
      for (let i = 0; i < 4 && !((await f.evaluate(() => bat.x)) < 320); i++) {
        if (i) await f.evaluate(() => window.focus());
        await page.keyboard.down('ArrowLeft'); await page.waitForTimeout(300); await page.keyboard.up('ArrowLeft');
      }
      if (!((await f.evaluate(() => bat.x)) < 320)) throw new Error('the bat did not move');
      await page.click('#btn-games-close');

      f = await openGame('merge');
      await f.locator('#grid').click();
      const was = await f.evaluate(() => cells.join());
      for (const k of ['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown']) await page.keyboard.press(k);
      const m = await f.evaluate(() => ({ now: cells.join(), n: cells.filter(Boolean).length, sum: cells.reduce((a, v) => a + v, 0), tiles: document.querySelectorAll('#grid .t').length }));
      if (m.now === was || m.n < 2 || m.tiles !== 16 || m.sum < 8) throw new Error('Merge: ' + JSON.stringify(m));
      await page.click('#btn-games-close');

      f = await openGame('mines');
      await f.locator('.c').nth(40).click();
      const mi = await f.evaluate(() => ({ opened, mines: cells.filter(c => c.mine).length, firstSafe: !cells[40].mine && cells[40].n === 0 }));
      if (mi.mines !== 10 || !mi.firstSafe || mi.opened < 9) throw new Error('Mines: ' + JSON.stringify(mi));
      const closed = await f.evaluate(() => cells.findIndex(c => !c.open));
      await f.locator('.c').nth(closed).click({ button: 'right' });
      if ((await f.evaluate(() => flags)) !== 1 || (await f.locator('#left').textContent()) !== '9') throw new Error('a mine could not be marked');
      await page.click('#btn-games-close');

      f = await openGame('pairs');
      const pair = await f.evaluate(() => { const a = 0, b = cards.findIndex((c, i) => i && c.v === cards[0].v); return [a, b]; });
      await f.locator('.k').nth(pair[0]).click(); await f.locator('.k').nth(pair[1]).click();
      const p = await f.evaluate(() => ({ turns, found, done: document.querySelectorAll('.k.done').length })); if (p.turns !== 1 || p.found !== 1 || p.done !== 2) throw new Error('Pairs: ' + JSON.stringify(p));
      await page.click('#btn-games-close');
    });

    await step('Games: a game by someone else is fetched with the engine it shares, and runs with nothing refused', async () => {
      const open = async id => { const t = `#games-open .gm-tile[data-id="${id}"]`; await page.evaluate(() => window.bmGames?.close(true)); await page.click(t + ' [data-act="get"]'); await page.waitForSelector(t + ' [data-act="play"]', { timeout: 20000 }); await page.click(t + ' [data-act="play"]'); return gameFrame('b-' + id); };
      const kept = consoleMsgs.length;
      let f = await open('lj-chess');
      await f.waitForFunction(() => document.querySelectorAll('canvas').length >= 1 && /CHESS/i.test(document.body.innerText), null, { timeout: 20000 });
      for (const d of [['shared', 'littlejs', '1', 'dist', 'littlejs.min.js'], ['shared', 'littlejs', '1', 'LICENSE.txt'], ['builtin', 'lj-chess', '1', 'LICENSE.txt']]) if (!fs.existsSync(path.join(PROFILE, 'games', ...d))) throw new Error('not on the computer: ' + d.join('/'));
      if (fs.existsSync(path.join(PROFILE, 'games', 'shared', 'box2d'))) throw new Error('chess fetched the physics it does not use');
      await page.click('#btn-games-close');
      f = await open('lj-pool');   // WebAssembly, under the same policy
      await f.waitForFunction(() => /POOL/i.test(document.body.innerText) && typeof Box2D !== 'undefined', null, { timeout: 20000 });
      await page.click('#btn-games-close');
      f = await open('radius-raid');
      await f.waitForFunction(() => document.querySelectorAll('canvas').length >= 1, null, { timeout: 20000 });
      await page.waitForTimeout(800);
      await page.click('#btn-games-close');
      const said = consoleMsgs.slice(kept).filter(m => m.type === 'pageerror' || (m.type === 'error' && !NOISE.test(m.text)));
      if (said.length) throw new Error('a game was refused something, or failed: ' + said.map(m => m.text).join(' | ').slice(0, 300));
    });

    await step('Games: a game cannot reach the app, the network, or any page but its own', async () => {
      const f = await openGame('merge');
      const kept = consoleMsgs.length;
      const r = await f.evaluate(async () => {
        const out = { api: typeof window.api, node: typeof require + typeof process };
        try { out.parent = typeof parent.bmApp; } catch (e) { out.parent = 'refused'; }
        try { parent.document.title; out.doc = 'read'; } catch (e) { out.doc = 'refused'; }
        const tryFetch = async u => { try { await fetch(u, { mode: 'no-cors' }); return 'answered'; } catch (e) { return 'refused'; } };
        out.web = await tryFetch('https://example.com/'); out.file = await tryFetch('bmfile://local/%2Fetc%2Fhostname'); out.other = await tryFetch('bmgame://b-trail/index.html'); out.own = await tryFetch('index.html');
        out.img = await new Promise(done => { const i = new Image(); i.onload = () => done('loaded'); i.onerror = () => done('refused'); i.src = 'https://example.com/a.png'; setTimeout(() => done('nothing'), 3000); });
        try { out.open = window.open('https://example.com/') ? 'opened' : 'refused'; } catch (e) { out.open = 'refused'; }
        try { top.location.href = 'https://example.com/'; out.top = 'asked'; } catch (e) { out.top = 'refused'; }
        return out;
      });
      await page.waitForTimeout(400);
      if (r.api !== 'undefined' || r.node !== 'undefinedundefined' || r.parent !== 'refused' || r.doc !== 'refused') throw new Error('the game reaches the app: ' + JSON.stringify(r));
      if (r.web !== 'refused' || r.file !== 'refused' || r.other !== 'refused' || r.img !== 'refused' || r.own !== 'answered') throw new Error('what the game can fetch: ' + JSON.stringify(r));
      if (r.open !== 'refused') throw new Error('the game opened a window');
      if (!/index\.html/.test(page.url()) || !(await page.evaluate(() => !!window.bmApp))) throw new Error('the game took the app\'s page elsewhere: ' + page.url());
      // the frame itself, sent to the web: it stays where it is
      await f.evaluate(() => { location.href = 'https://example.com/'; }).catch(() => {});
      await page.waitForTimeout(600);
      const now = page.frames().filter(x => x !== page.mainFrame()).map(x => x.url());
      if (now.some(u => /^https?:/.test(u))) throw new Error('the frame went to the web: ' + now.join());
      consoleMsgs.length = kept;   // what Chromium said of each refusal above was asked for
      await page.click('#btn-games-close');
    });

    await step('Games: a GBA game of your own is added, the player is fetched once, it runs, takes the keys and saves', async () => {
      // A game made here: red while A is held, blue otherwise.
      const rom = Buffer.alloc(1024), w = (o, v) => rom.writeUInt32LE(v >>> 0, o);
      w(0, 0xEA00002E); rom.write('BMTEST', 0xA0, 'ascii'); rom.write('BMTE', 0xAC, 'ascii'); rom.write('01', 0xB0, 'ascii'); rom[0xB2] = 0x96;
      let sum = 0; for (let i = 0xA0; i <= 0xBC; i++) sum -= rom[i]; rom[0xBD] = (sum - 0x19) & 255;
      [0xE3A00301, 0xE3A01B01, 0xE3811003, 0xE1C010B0, 0xE3A00301, 0xE2800E13, 0xE1D020B0, 0xE3120001, 0x03A0101F, 0x13A01B1F, 0xE3A00406, 0xE3A03C96, 0xE0C010B2, 0xE2533001, 0x1AFFFFFC, 0xEAFFFFF3].forEach((v, i) => w(0xC0 + i * 4, v));
      const file = path.join(FIX, 'Red & Blue (test).gba'); fs.writeFileSync(file, rom);
      await app.evaluate(({ dialog }, f) => { global.__realOpenDialog = dialog.showOpenDialog; dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }); }, file);
      try {
        await page.click('#btn-games-addroms');
        await page.waitForSelector('#games-gba .gm-tile', { timeout: 10000 });
        if ((await page.locator('#games-gba .gm-name').textContent()) !== 'Red & Blue (test)') throw new Error('the game is listed as ' + await page.locator('#games-gba .gm-name').textContent());
        if (fs.existsSync(path.join(PROFILE, 'games', 'cores'))) throw new Error('the player was fetched before a game was played');
        await page.click('#games-gba [data-act="rom"]');
        const f = await gameFrame('gba');
        if (/Red|Blue|test|fix/i.test(f.url().split('?')[1] || '')) throw new Error('the frame was told where the file is: ' + f.url());
        for (const n of ['mgba.js', 'mgba.wasm', 'LICENSE.txt']) if (!fs.existsSync(path.join(PROFILE, 'games', 'cores', 'mgba', '1.1.1', n))) throw new Error('the player came without ' + n);
        await f.waitForFunction(() => document.getElementById('note').hidden, null, { timeout: 30000 }).catch(async () => { throw new Error('the player did not start: ' + await f.locator('#note').textContent()); });
        const shot = async () => midColour(await f.locator('#screen').screenshot());
        const colour = async want => { let c; for (let i = 0; i < 30; i++) { c = await shot(); if (want(c)) return c; await page.waitForTimeout(150); } return c; };
        const blue = c => c[2] > 200 && c[0] < 60, red = c => c[0] > 200 && c[2] < 60;
        let c = await colour(blue); if (!blue(c)) throw new Error('the game is not running: the screen is ' + c);
        await f.locator('#screen').click();
        await page.keyboard.down('KeyX'); c = await colour(red); await page.keyboard.up('KeyX');
        if (!red(c)) throw new Error('A (the X key) did not reach the game: the screen stayed ' + c);
        c = await colour(blue); if (!blue(c)) throw new Error('A stayed held after the key was let go: ' + c);
        // the buttons over the game
        await page.click('#btn-gba-save'); await page.waitForFunction(() => /Saved where you are/.test(document.getElementById('osd').textContent), null, { timeout: 5000 });
        await page.click('#btn-gba-load'); await page.waitForFunction(() => /Back to where you saved/.test(document.getElementById('osd').textContent), null, { timeout: 5000 });
        await page.click('#btn-gba-pause'); await page.waitForFunction(() => document.getElementById('btn-gba-pause').textContent === 'Resume', null, { timeout: 5000 });
        await page.click('#btn-gba-pause'); await page.waitForFunction(() => document.getElementById('btn-gba-pause').textContent === 'Pause', null, { timeout: 5000 });
        await page.click('#btn-gba-speed'); await page.waitForFunction(() => document.getElementById('btn-gba-speed').textContent === 'Speed 2x', null, { timeout: 5000 });
        await page.click('#btn-gba-reset'); c = await colour(blue); if (!blue(c)) throw new Error('the game did not come back after Reset: ' + c);
        const kept = consoleMsgs.length;
        const r = await f.evaluate(async id => ({ api: typeof window.api, other: await fetch('rom/000000000000').then(x => x.status, () => 0), web: await fetch('https://example.com/').then(() => 'answered', () => 'refused') }));
        consoleMsgs.length = kept;   // what Chromium said of each refusal was asked for
        if (r.api !== 'undefined' || r.other === 200 || r.web !== 'refused') throw new Error('the player\'s frame: ' + JSON.stringify(r));
        await page.click('#btn-games-close');
        if (await page.locator('iframe').count()) throw new Error('the player stayed after it was closed');
      } finally { await app.evaluate(({ dialog }) => { dialog.showOpenDialog = global.__realOpenDialog; }); }
    });

    await step('Games: a folder of your own HTML games is listed, and a game from it runs shut in its folder', async () => {
      const mine = path.join(FIX, 'my html games'); fs.mkdirSync(path.join(mine, 'Clicker', 'js'), { recursive: true });
      fs.writeFileSync(path.join(mine, 'Clicker', 'index.html'), '<!doctype html><meta charset="utf-8"><title>Clicker</title><button id="b">0</button><script src="js/game.js"></script>');
      fs.writeFileSync(path.join(mine, 'Clicker', 'js', 'game.js'), 'var n = +(localStorage.getItem("n") || 0); b.textContent = n; b.onclick = function () { n++; localStorage.setItem("n", n); b.textContent = n; };');
      fs.writeFileSync(path.join(mine, 'One Page.html'), '<!doctype html><title>One</title><p id="p">a page</p>');
      fs.writeFileSync(path.join(FIX, 'beside the folder.txt'), 'not a game\'s business');
      await app.evaluate(({ dialog }, d) => { global.__realOpenDialog = dialog.showOpenDialog; dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [d] }); }, mine);
      try {
        await page.click('#btn-games-folder');
        await page.waitForSelector('#games-mine .gm-tile', { timeout: 10000 });
        const names = await page.locator('#games-mine .gm-name').allTextContents();
        if (names.join('|') !== 'Clicker|One Page') throw new Error('the games found: ' + names.join('|'));
        await page.click('#games-mine .gm-tile:first-child [data-act="mine"]');
        const host = new URL(await page.evaluate(() => document.querySelector('#games-frame-box iframe').src)).host;
        const f = await gameFrame(host);
        await f.locator('#b').click(); await f.locator('#b').click();
        if ((await f.locator('#b').textContent()) !== '2') throw new Error('the game does not run: ' + await f.locator('#b').textContent());
        const kept = consoleMsgs.length;
        const r = await f.evaluate(async () => ({ api: typeof window.api, up: await fetch('../beside%20the%20folder.txt').then(x => x.status, () => 0), enc: await fetch('..%2Fbeside%20the%20folder.txt').then(x => x.status, () => 0), web: await fetch('https://example.com/').then(() => 'answered', () => 'refused') }));
        consoleMsgs.length = kept;
        if (r.api !== 'undefined' || r.up === 200 || r.enc === 200 || r.web !== 'refused') throw new Error('a game of yours reaches out of its folder: ' + JSON.stringify(r));
        await page.click('#btn-games-restart');
        const f2 = await gameFrame(host);
        if ((await f2.locator('#b').textContent()) !== '2') throw new Error('what the game kept was lost: ' + await f2.locator('#b').textContent());
        await page.click('#btn-games-close');
        await page.click('#btn-games-unfolder');
        await page.waitForFunction(() => !document.querySelector('#games-mine .gm-tile'), null, { timeout: 5000 });
      } finally { await app.evaluate(({ dialog }) => { dialog.showOpenDialog = global.__realOpenDialog; }); }
      await page.click('.sidebar-btn[data-dest="video"]');
    });
  }

  // Part D (v3.46.0): hard going. Names in other scripts and with the symbols
  // a Windows file name may carry, songs that are broken or gone from the
  // disk, presses faster than anyone makes them, mpv stopped by force in the
  // middle of a film, and what a long session leaves behind in memory.
  const DIR = path.join(FIX, 'Stress ഗാനങ്ങൾ #1 & [x] 100%');
  fs.mkdirSync(DIR);
  const S = n => path.join(DIR, n);
  // The long one stays under Windows' 260 characters in a temp folder.
  const GOOD = ['ഒരു പാട്ട് #1 & [live].wav', 'गाना 100% {mix}; a=b+c.wav', "it's a 😀 song, vol. 2 (ft. Ü).wav", 'A long name ' + 'x'.repeat(90) + ' end.wav'].map(S);
  const MARK = ['പാട്ട്', 'गाना', '😀', 'long name'];
  GOOD.forEach((f, i) => wav(f, 8, 300 + i * 110));
  const ZERO = S('zero bytes.mp3'), TEXT = S('not really a song.mp3'), CUT = S('cut short.wav'), GONE = S('gone soon.wav');
  fs.writeFileSync(ZERO, '');
  fs.writeFileSync(TEXT, 'A text file with a song\'s name.\n'.repeat(60));
  wav(CUT, 30, 500); fs.writeFileSync(CUT, fs.readFileSync(CUT).subarray(0, 44 + 22050));   // says 30 s, has half a second
  wav(GONE, 8, 700);
  // Lyrics beside the first song: two invented lines in Malayalam.
  fs.writeFileSync(GOOD[0].replace(/\.wav$/, '.lrc'), '[00:00.50]ഇന്ന് നല്ല മഴയാണ്\n[00:03.00]ഞാൻ നിന്നെ കാത്തിരിക്കുന്നു\n');
  let VID = null;
  if (VIDEO) { VID = S('വീഡിയോ #2 & [x] 100%' + path.extname(VIDEO)); fs.copyFileSync(VIDEO, VID); }
  const base = f => path.basename(f).slice(0, 34);
  // Every message the app shows, in order.
  await page.evaluate(() => { const real = bmApp.showOSD.bind(bmApp); window.__osd = []; bmApp.showOSD = (m, ms) => { window.__osd.push(String(m)); return real(m, ms); }; });
  await page.evaluate(() => { window.__mpvStatus = []; bmApp.api.mpv.onStatus(s => window.__mpvStatus.push(s.state)); });
  // At most 5 s (v3.64.0): on GitHub's Linux runner mpv once stopped answering here and the
  // suite sat for minutes until its deadline, saying nothing of where.
  const mpvGet = (name) => Promise.race([
    page.evaluate(async n => { const v = await bmApp.api.mpv.cmd('get_property', n); return v && typeof v === 'object' && 'error' in v ? null : v; }, name),
    new Promise((_, no) => setTimeout(() => no(new Error(`mpv did not answer for "${name}" in 5 s`)), 5000)),
  ]);

  await step('a folder of songs named in other scripts and with symbols is read in full', async () => {
    const r = await page.evaluate(async d => {
      bmApp.switchDest('music'); await bmMusic._load(d);
      await new Promise(z => setTimeout(z, 1500));
      return { n: bmMusic.tracks.length, rows: [...document.querySelectorAll('#music-tracks .track-row')].map(r => r.dataset.path) };
    }, DIR);
    const missing = [...GOOD, ZERO, TEXT, CUT, GONE].filter(f => !r.rows.includes(f)).map(base);
    if (r.n !== 8 || missing.length) throw new Error(`${r.n} songs, not listed: ${missing.join(', ')}`);
  });

  await step('each of them plays in the in-app engine, under its own name', async () => {
    const bad = [];
    for (const [i, f] of GOOD.entries()) {
      const r = await page.evaluate(async f => {
        bmMusic.play(f, 0); await new Promise(z => setTimeout(z, 1300));
        const e = bmMusic.engine;
        return { owns: bmMusic.engineOwns(), t: e.currentTime, err: e.el.error?.code || 0, title: document.getElementById('np-title').textContent };
      }, f);
      if (r.err || !r.owns || !(r.t > 0.3)) bad.push(`${base(f)}: ${JSON.stringify({ owns: r.owns, t: r.t, err: r.err })}`);
      else if (!r.title.includes(MARK[i])) bad.push(`${base(f)} is called "${r.title}"`);
    }
    if (bad.length) throw new Error(bad.join(' | '));
  });

  // At the music's own speed: mpv's word that it had opened the song was
  // taken for a film being opened, and the film's speed was put back.
  await step('and in mpv, with the engine off, at the music\'s speed', async () => {
    const bad = [];
    await page.evaluate(() => bmMusic.speedAdapter().set(1.5));
    for (const f of GOOD) {
      await page.evaluate(f => { bmMusic.engineEnabled = false; bmMusic.play(f, 0); }, f);
      let p = null, t = 0;
      for (let k = 0; k < 30 && !(p === f && t > 0.3); k++) { await page.waitForTimeout(200); p = await mpvGet('path'); t = (await mpvGet('time-pos')) || 0; }
      const sp = await mpvGet('speed');
      if (p !== f || !(t > 0.3)) bad.push(`${base(f)}: mpv has ${p ? base(p) : 'nothing'} at ${t}`);
      else if (sp !== 1.5) bad.push(`${base(f)} plays at ${sp}x, not 1.5x`);
    }
    await page.evaluate(() => { bmMusic.speedAdapter().set(1); bmMusic.engineEnabled = true; bmApp.stop({ stay: true }); });
    if (bad.length) throw new Error(bad.join(' | '));
  });

  // Each in turn: the engine cannot read it, mpv is given it and cannot
  // either, and the next one is played. The music stopped at the first.
  await step('broken songs are passed over, each named once, to the next that plays', async () => {
    const r = await page.evaluate(async ({ q, good }) => {
      window.__osd.length = 0;
      bmMusic.queue = q.map(p => ({ path: p, name: p.split(/[\\/]/).pop() })); bmMusic.repeat = 'off';
      bmMusic.play(q[0], 0);
      let ok = false;
      for (let i = 0; i < 60 && !ok; i++) { await new Promise(z => setTimeout(z, 200)); ok = bmMusic.currentPath === good && bmMusic.engineOwns() && bmMusic.engine.currentTime > 0.3; }
      return { ok, at: bmMusic.currentPath, osd: window.__osd.slice() };
    }, { q: [ZERO, TEXT, CUT, GOOD[1]], good: GOOD[1] });
    if (!r.ok) throw new Error(`stuck at ${r.at ? base(r.at) : 'nothing'}; messages: ${r.osd.join(' | ')}`);
    const named = r.osd.filter(m => /Couldn't play/.test(m));
    if (named.length !== 2 || !/zero bytes/i.test(named[0]) || !/not really/i.test(named[1])) throw new Error('messages: ' + r.osd.join(' | '));
    if (r.osd.some(m => /codec|mpv/i.test(m))) throw new Error('a message about players: ' + r.osd.join(' | '));
  });

  await step('a song taken off the disk after the folder was read is passed over', async () => {
    fs.rmSync(GONE);
    const r = await page.evaluate(async ({ q, good }) => {
      window.__osd.length = 0;
      bmMusic.queue = q.map(p => ({ path: p, name: p.split(/[\\/]/).pop() }));
      bmMusic.play(q[0], 0);
      let ok = false;
      for (let i = 0; i < 50 && !ok; i++) { await new Promise(z => setTimeout(z, 200)); ok = bmMusic.currentPath === good && bmMusic.engine.currentTime > 0.3; }
      return { ok, at: bmMusic.currentPath, osd: window.__osd.slice() };
    }, { q: [GONE, GOOD[2]], good: GOOD[2] });
    if (!r.ok) throw new Error(`stuck at ${r.at ? base(r.at) : 'nothing'}; messages: ${r.osd.join(' | ')}`);
    if (!r.osd.some(m => /Couldn't play gone soon/i.test(m))) throw new Error('messages: ' + r.osd.join(' | '));
  });

  await step('lyrics beside a song with a hard name are found, and read in English letters', async () => {
    const r = await page.evaluate(async f => {
      bmMusic.play(f, 0);
      const L = window.bmLyrics;
      for (let i = 0; i < 40 && !(L.path === f && L.lines.length); i++) await new Promise(z => setTimeout(z, 150));
      L.setScript('latin');
      const shown = [...document.querySelectorAll('.lyr-line, .lyr-l')].map(e => e.textContent).join(' / ');
      const out = { n: L.lines.length, source: L.source, roman: L.lines.map(l => l.roman), shown };
      L.setScript('original');
      return out;
    }, GOOD[0]);
    if (r.n !== 2) throw new Error(`${r.n} lines (from ${r.source})`);
    if (r.roman[0] !== 'Innu nalla mazhayaanu') throw new Error('in English letters: ' + JSON.stringify(r.roman));
  });

  // v3.50.0: Save as .lrc, through the real app and file system, beside a
  // song whose name has Devanagari, % { } ; = and +. The words are invented.
  await step('lyrics saved beside a song with a hard name (Save as .lrc), found there the next time, never written over', async () => {
    const lrc = GOOD[1].replace(/\.wav$/, '.lrc');
    const r = await page.evaluate(async f => {
      const L = window.bmLyrics, wait = async c => { for (let i = 0; i < 50 && !c(); i++) await new Promise(z => setTimeout(z, 100)); };
      bmMusic.play(f, 0);
      await wait(() => L.path === f && L.status !== 'loading');
      L._apply({ source: 'lrclib', synced: '[00:00.50]invented words to keep\n[00:03.00]and a second line', plain: null }); L._render();
      const btn = document.querySelector('#np-lyrics [data-lyr="save-lrc"]');
      if (!btn) return { error: 'no Save as .lrc button' };
      btn.click();
      await wait(() => L.source === 'file');
      const first = { source: L.source, note: L.note };
      await L.song(f, { title: 'x' });
      const again = { source: L.source, lines: L.lines.map(l => l.text) };
      L._apply({ source: 'lrclib', synced: '[00:00.50]other words', plain: null }); L._render();
      document.querySelector('#np-lyrics [data-lyr="save-lrc"]')?.click();
      await wait(() => /already/.test(L.note));
      return { first, again, twice: L.note, saved: (await bmApp.api.music.lyricsSaved())?.count };
    }, GOOD[1]);
    if (r.error) throw new Error(r.error);
    if (r.first.source !== 'file' || !/Saved beside the song as गाना 100% \{mix\}; a=b\+c\.lrc/.test(r.first.note)) throw new Error('saved: ' + JSON.stringify(r.first));
    if (!fs.existsSync(lrc) || fs.readFileSync(lrc, 'utf8') !== '[00:00.50]invented words to keep\n[00:03.00]and a second line\n') throw new Error('the file beside the song: ' + (fs.existsSync(lrc) ? JSON.stringify(fs.readFileSync(lrc, 'utf8')) : 'none'));
    if (r.again.source !== 'file' || r.again.lines.join('|') !== 'invented words to keep|and a second line') throw new Error('the next time: ' + JSON.stringify(r.again));
    if (!/already/.test(r.twice) || !/invented words/.test(fs.readFileSync(lrc, 'utf8'))) throw new Error('written over: ' + r.twice);
    if (typeof r.saved !== 'number') throw new Error('the saved count did not come back: ' + r.saved);
  });

  // v3.59.0: the timing editor through the real app and file system: tapped
  // along to the song, saved over the .lrc beside it (kept as .lrc.bak), and
  // each word lit as it is sung.
  await step('the words timed by tapping along, saved over the .lrc beside the song with the old one kept, and lit word by word', async () => {
    const lrc = GOOD[1].replace(/\.wav$/, '.lrc');
    const r = await page.evaluate(async f => {
      const L = window.bmLyrics, wait = async c => { for (let i = 0; i < 60 && !c(); i++) await new Promise(z => setTimeout(z, 100)); };
      bmMusic.play(f, 0);
      await wait(() => L.path === f && L.status === 'ready');
      L.showTab('lyrics');
      const btn = document.querySelector('#np-lyrics [data-lyr="time-words"]');
      if (!btn) return { error: 'no Time again button' };
      btn.click();
      await wait(() => L.timing && bmMusic.engine.currentTime < 0.5 && !bmMusic.engine.paused);
      await new Promise(z => setTimeout(z, 700));
      document.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
      await new Promise(z => setTimeout(z, 900));
      document.querySelector('#np-lyrics [data-lyr="tm-now"]').click();
      const stamps = L.timing.at.slice();
      document.querySelector('#np-lyrics [data-lyr="tm-save"]').click();
      await wait(() => L.timing?.replace);
      const asked = L.timing?.said || '';
      document.querySelector('#np-lyrics [data-lyr="tm-replace"]')?.click();
      await wait(() => !L.timing);
      // the words lit, guessed from their lengths
      L.setWords('all');
      const at = L.lines[0].t + 0.05; bmMusic.engine.seek(at); bmMusic.engine.pause();
      await new Promise(z => setTimeout(z, 400)); L._cur = -2; L._tick(true);
      const line = document.querySelector('#np-lyrics .lyr-line.on');
      const lit = line ? [...line.querySelectorAll('.lyr-w')].map(w => w.classList.contains('lit')) : null;
      L.setWords('timed');
      return { stamps, asked, note: L.note, lines: L.lines.map(l => [l.t, l.text]), lit };
    }, GOOD[1]);
    if (r.error) throw new Error(r.error);
    if (r.stamps.length !== 2 || !(r.stamps[0] > 0.3 && r.stamps[1] > r.stamps[0] + 0.5)) throw new Error('the taps: ' + JSON.stringify(r.stamps));
    if (!/Replace it/.test(r.asked)) throw new Error('not asked before replacing: ' + r.asked);
    const now = fs.readFileSync(lrc, 'utf8'), bak = fs.existsSync(lrc + '.bak') ? fs.readFileSync(lrc + '.bak', 'utf8') : '';
    if (!/^\[00:0\d\.\d\d\]invented words to keep\n\[00:0\d\.\d\d\]and a second line\n$/.test(now)) throw new Error('the .lrc now: ' + JSON.stringify(now));
    if (!/\[00:00\.50\]invented words to keep/.test(bak)) throw new Error('the old one was not kept as .lrc.bak: ' + JSON.stringify(bak));
    if (!/Timed by you/.test(r.note)) throw new Error('said: ' + r.note);
    if (!r.lit || !r.lit[0] || r.lit.every(Boolean)) throw new Error('the words lit at the line\'s start: ' + JSON.stringify(r.lit));
    console.log(`      (tapped at ${r.stamps.map(t => t.toFixed(2)).join(' and ')} s; ${r.lit.filter(Boolean).length} of ${r.lit.length} words lit at the line's start)`);
  });

  // v3.59.0: bit-perfect songs, with the real mpv: the song is mpv's, with no
  // filters, at 100%, the device to itself, and the signal path says so; off
  // again, the engine plays it and the volume and sharing come back.
  await step('bit-perfect songs: mpv plays the song with nothing in its way, and everything comes back after', async () => {
    const r = await page.evaluate(async f => {
      const wait = async c => { for (let i = 0; i < 60 && !(await c()); i++) await new Promise(z => setTimeout(z, 150)); };
      const mpv = bmApp.api.mpv, get = async k => { const x = await mpv.cmd('get_property', k).catch(() => null); return x && typeof x === 'object' && 'data' in x ? x.data : x; };
      const sl = document.getElementById('volume-slider'); if (sl) sl.value = 70; bmApp.setVolume(70);
      bmApp.hifi.setPure(true);
      bmMusic.play(f, 0);
      await wait(async () => bmMusic._mpvSong === f && !!(await get('audio-params')));
      await new Promise(z => setTimeout(z, 900));
      const during = { owns: bmMusic.engineOwns(), excl: await get('audio-exclusive'), af: await get('af'), vol: await get('volume'), path: await bmApp.hifi.signal() };
      bmApp.hifi.setPure(false);
      await wait(async () => bmMusic.engineOwns());
      await new Promise(z => setTimeout(z, 700));
      const after = { owns: bmMusic.engineOwns(), excl: await get('audio-exclusive'), vol: await get('volume') };
      bmApp.stop(); bmMusic.engine.stop();
      return { during, after };
    }, GOOD[0]);
    const d = r.during, path = Object.fromEntries(d.path);
    if (d.owns || d.excl !== true || (Array.isArray(d.af) ? d.af.length : !!d.af) || d.vol !== 100) throw new Error('while bit-perfect: ' + JSON.stringify(d));
    if (!/mpv, with no filters/.test(path['Played by'] || '') || !/the device to itself/.test(path.Out || '')) throw new Error('the signal path: ' + JSON.stringify(d.path));
    if (!r.after.owns || r.after.excl !== false || r.after.vol !== 70) throw new Error('after: ' + JSON.stringify(r.after));
    console.log(`      (${path.File}; out ${path.Out}; bit-perfect: ${path['Bit-perfect']})`);
  });

  // v3.66.0, hi-res from end to end, with the real mpv: the device's own
  // volume or the app's for a bit-perfect song, Hi-res with effects, the
  // format of each song in the list and the Hi-res list, DSD, and the
  // library's loudness measured ahead.
  await step('bit-perfect songs: the slider moves the device\'s own volume where it has one, or the app\'s, said once', async () => {
    const r = await page.evaluate(async f => {
      const wait = async c => { for (let i = 0; i < 60 && !(await c()); i++) await new Promise(z => setTimeout(z, 150)); };
      const mpv = bmApp.api.mpv, get = async k => { const x = await mpv.cmd('get_property', k).catch(() => null); return x && typeof x === 'object' && 'data' in x ? x.data : x; };
      window.__osd.length = 0;
      bmApp.hifi.setPure(true); bmMusic.play(f, 0);
      await wait(async () => bmMusic._mpvSong === f && !!(await get('audio-params')));
      await new Promise(z => setTimeout(z, 4500));   // the device volume is looked for for up to 3.6 s
      const aoVol = bmMusic._aoVolOk;
      bmApp.setVolume(55); await new Promise(z => setTimeout(z, 400));
      const out = { aoVol, vol: await get('volume'), ao: await get('ao-volume'), osd: window.__osd.slice(), path: await bmApp.hifi.signal() };
      bmApp.hifi.setPure(false); await wait(async () => bmMusic.engineOwns()); bmApp.stop(); bmMusic.engine.stop();
      out.after = await get('volume');
      return out;
    }, GOOD[1]);
    const path = Object.fromEntries(r.path);
    if (r.aoVol) { if (r.vol !== 100 || Math.round(r.ao) !== 55) throw new Error('the device\'s volume: ' + JSON.stringify(r)); }
    else {
      if (r.vol !== 55 || !r.osd.some(m => /no volume of its own/.test(m))) throw new Error('a device with no volume of its own: ' + JSON.stringify(r));
      if (!/volume is not 100%/.test(path['Bit-perfect'] || '')) throw new Error('the signal path did not say why: ' + path['Bit-perfect']);
    }
    console.log(`      (${r.aoVol ? 'the device\'s own volume moved' : 'this device (mpv\'s null output) has no volume of its own: the app\'s, and said'})`);
  });

  await step('Hi-res with effects: a bit-perfect song keeps the equaliser, with the device to itself and the volume as set', async () => {
    const r = await page.evaluate(async f => {
      const wait = async c => { for (let i = 0; i < 60 && !(await c()); i++) await new Promise(z => setTimeout(z, 150)); };
      const mpv = bmApp.api.mpv, get = async k => { const x = await mpv.cmd('get_property', k).catch(() => null); return x && typeof x === 'object' && 'data' in x ? x.data : x; };
      const eq = bmApp.eqValues.slice(); bmApp.eqValues = eq.map((_, i) => i === 7 ? 6 : 0); bmApp._applyEQ();
      const sl = document.getElementById('volume-slider'); if (sl) sl.value = 80; bmApp.setVolume(80);
      bmApp.hifi.setPure(true); bmApp.hifi.setPureFx(true); bmMusic.play(f, 0);
      await wait(async () => bmMusic._mpvSong === f && !!(await get('audio-params')));
      await new Promise(z => setTimeout(z, 900));
      const af = await get('af');
      const out = { owns: bmMusic.engineOwns(), excl: await get('audio-exclusive'), af: JSON.stringify(af), vol: await get('volume'), fxOn: bmMusic._pureFxOn, path: await bmApp.hifi.signal() };
      bmApp.hifi.setPureFx(false); await new Promise(z => setTimeout(z, 600));
      out.bare = { af: await get('af'), vol: await get('volume') };
      bmApp.hifi.setPure(false); await wait(async () => bmMusic.engineOwns());
      bmApp.eqValues = eq; bmApp._applyEQ(); bmApp.stop(); bmMusic.engine.stop();
      return out;
    }, GOOD[2]);
    if (r.owns || r.excl !== true || !r.fxOn || !/equalizer/.test(r.af) || r.vol !== 80) throw new Error('with effects: ' + JSON.stringify(r).slice(0, 300));
    const bareAf = Array.isArray(r.bare.af) ? r.bare.af.length : !!r.bare.af;
    if (bareAf || r.bare.vol !== 100) throw new Error('back to bare bit-perfect: ' + JSON.stringify(r.bare));
    if (!/filters are on/.test(Object.fromEntries(r.path)['Bit-perfect'] || '')) throw new Error('the signal path: ' + JSON.stringify(r.path));
  });

  // v3.68.0: the parametric equaliser from an AutoEq file, room correction from a WAV (kept in the app's
  // own folder, with an awkward name), and headphone surround (only for more than two channels): what mpv
  // is given, what the panel shows, a file of the APO format saved, and mpv still playing sound through all
  // of them at once (a graph mpv cannot start leaves it with no sound at all).
  await step('the parametric equaliser, room correction and headphone surround reach mpv, which plays through them', async () => {
    const ir = path.join(FIX, "room o'k [1], test.wav");
    {
      const n = 4800, d = Buffer.alloc(n * 4); d.writeFloatLE(0.5, 96 * 4);
      const h = Buffer.alloc(44);
      h.write('RIFF', 0); h.writeUInt32LE(36 + d.length, 4); h.write('WAVE', 8); h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(3, 20); h.writeUInt16LE(1, 22);
      h.writeUInt32LE(48000, 24); h.writeUInt32LE(48000 * 4, 28); h.writeUInt16LE(4, 32); h.writeUInt16LE(32, 34); h.write('data', 36); h.writeUInt32LE(d.length, 40);
      fs.writeFileSync(ir, Buffer.concat([h, d]));
    }
    // a 5.1 film's sound, 4 s: a tone on the front left, a lower one on the right surround
    const film = path.join(FIX, 'surround 5.1 test.wav');
    {
      const n = 48000 * 4, d = Buffer.alloc(n * 6 * 2);
      for (let i = 0; i < n; i++) { d.writeInt16LE(Math.round(6000 * Math.sin(2 * Math.PI * 440 * i / 48000)), i * 12); d.writeInt16LE(Math.round(4000 * Math.sin(2 * Math.PI * 220 * i / 48000)), i * 12 + 10); }
      const h = Buffer.alloc(44);
      h.write('RIFF', 0); h.writeUInt32LE(36 + d.length, 4); h.write('WAVE', 8); h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(6, 22);
      h.writeUInt32LE(48000, 24); h.writeUInt32LE(48000 * 12, 28); h.writeUInt16LE(12, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(d.length, 40);
      fs.writeFileSync(film, Buffer.concat([h, d]));
    }
    const r = await page.evaluate(async ({ ir, song }) => {
      const mpv = bmApp.api.mpv, get = async k => { const x = await mpv.cmd('get_property', k).catch(() => null); return x && typeof x === 'object' && 'data' in x ? x.data : x; };
      const graph = async () => JSON.stringify(await get('af'));
      const pause = ms => new Promise(z => setTimeout(z, ms));
      const out = {};
      for (let i = 0; i < 50 && !bmApp._ffmpeg; i++) await pause(100);
      out.ff = bmApp._ffmpeg || '';
      // v3.68.0: wired when the EQ panel first opens, so it is not built at start
      out.wiredAtStart = !!bmApp.peq.root;
      bmApp.openPanel('eq'); out.wiredOnOpen = !!bmApp.peq.root;
      out.curveDrawn = (() => { const c = document.querySelector('[data-peq-curve]'); return !!c && c.width > 1; })();
      bmApp.peq.load('# AutoEq\nPreamp: -6.4 dB\nFilter 1: ON LSC Fc 105 Hz Gain 6.0 dB Q 0.70\nFilter 2: ON PK Fc 3049 Hz Gain 4.2 dB Q 2.02\nFilter 3: ON NO Fc 60 Hz Q 8\nGraphicEQ: 20 -1; 30 -2\n', 'Test headphones');
      await pause(300);
      out.peqAf = await graph();
      out.rows = document.querySelectorAll('#peq .peq-band').length;
      out.name = document.querySelector('[data-peq-name]')?.textContent;
      out.msg = document.querySelector('[data-peq-msg]')?.textContent;
      bmApp.peq.saveFile = async (n, t) => { window.__peqSaved = { n, t }; };
      document.querySelector('[data-peq-save]').click(); await pause(100);
      out.saved = window.__peqSaved;
      out.room = await bmApp.hifi.loadRoom(ir);
      await pause(300);
      out.roomAf = await graph();
      out.roomCur = document.querySelector('[data-room-cur]')?.textContent;
      out.bad = await window.api.sound.room(song + '.not-there');
      await bmApp.hifi.setSurround(true);
      return out;
    }, { ir, song: GOOD[0], film });
    // the panel with all three, for a look (the parametric equaliser, then the room and the surround)
    await page.evaluate(() => { bmApp.openPanel('eq'); document.getElementById('peq')?.scrollIntoView({ block: 'start' }); });
    await page.waitForTimeout(500); await shot('sound-peq');
    await page.evaluate(() => document.querySelector('[data-room-cur]')?.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(300); await shot('sound-room');
    Object.assign(r, await page.evaluate(async ({ film }) => {
      const mpv = bmApp.api.mpv, get = async k => { const x = await mpv.cmd('get_property', k).catch(() => null); return x && typeof x === 'object' && 'data' in x ? x.data : x; };
      const graph = async () => JSON.stringify(await get('af'));
      const pause = ms => new Promise(z => setTimeout(z, ms));
      const out = {};
      bmApp.closePanels?.(); document.querySelectorAll('.side-panel.open').forEach(p => p.classList.remove('open'));
      bmApp._audioCh = 2; bmApp._applyEQ(); await pause(300); out.sur2 = await graph();
      bmApp._audioCh = 6; bmApp._applyEQ(); await pause(300); out.sur6 = await graph();
      // mpv plays a 5.1 film's sound with all of them on: its six channels seen, the surround put in by itself
      bmApp._audioCh = 0;
      await mpv.cmd('loadfile', film); await pause(400); await mpv.cmd('set_property', 'pause', false);
      for (let i = 0; i < 50 && !((await get('time-pos')) > 1.2); i++) await pause(100);
      out.played = { ch: bmApp._audioCh, af: await graph(), aout: await get('audio-out-params'), t: await get('time-pos') };
      await mpv.cmd('stop');
      await bmApp.hifi.setSurround(false); await bmApp.hifi.setRoom(null); bmApp.peq.clear(); bmApp._audioCh = 0; bmApp._applyEQ();
      await pause(300); out.after = await graph();
      return out;
    }, { film }));
    const norm = /^n?([0-9]+)\./.test(r.ff) && +/^n?([0-9]+)\./.exec(r.ff)[1] < 7 ? 'gtype=none' : 'irnorm=-1';
    if (!r.ff) throw new Error('mpv\'s FFmpeg version was not read');
    if (r.wiredAtStart || !r.wiredOnOpen || !r.curveDrawn) throw new Error('the parametric equaliser should be wired and drawn when the EQ panel first opens, not at start: ' + JSON.stringify({ atStart: r.wiredAtStart, onOpen: r.wiredOnOpen, drawn: r.curveDrawn }));
    if (!/lowshelf=f=105:width_type=q:width=0\.7:g=6/.test(r.peqAf) || !/equalizer=f=3049/.test(r.peqAf) || !/bandreject=f=60/.test(r.peqAf) || !/volume=-6\.4dB/.test(r.peqAf)) throw new Error('the parametric equaliser in mpv: ' + r.peqAf.slice(0, 400));
    if (r.rows !== 3 || !/Test headphones/.test(r.name || '') || !/GraphicEQ/.test(r.msg || '')) throw new Error('the panel: ' + JSON.stringify([r.rows, r.name, r.msg]));
    if (!/Filter 1: ON LSC Fc 105 Hz Gain 6 dB Q 0\.7/.test(r.saved?.t || '') || !/Preamp: -6\.4 dB/.test(r.saved?.t || '')) throw new Error('the file saved: ' + JSON.stringify(r.saved));
    if (!r.room || !/[\\/]sound[\\/]room-[0-9a-f]{12}\.wav$/.test(r.room.path) || Math.abs(r.room.peak + 6.02) > 0.1 || r.room.channels !== 1) throw new Error('the room correction kept: ' + JSON.stringify(r.room));
    if (!/afir=/.test(r.roomAf) || !r.roomAf.includes(norm) || !/amovie=filename=/.test(r.roomAf) || !/irfmt=mono/.test(r.roomAf)) throw new Error('the room correction in mpv (' + norm + '): ' + r.roomAf.slice(0, 500));
    if (!/one for both speakers/.test(r.roomCur || '') || !/only cuts/.test(r.roomCur || '')) throw new Error('the panel says of the room: ' + r.roomCur);
    if (r.bad?.ok || !r.bad?.error) throw new Error('a file that is not there was taken: ' + JSON.stringify(r.bad));
    if (/headphone=/.test(r.sur2) || !/headphone=map=FL\|FR\|FC\|LFE\|BL\|BR\|SL\|SR:hrir=multich/.test(r.sur6)) throw new Error('the surround for 2 and 6 channels: ' + JSON.stringify([r.sur2.slice(0, 200), r.sur6.slice(0, 300)]));
    if (r.played.ch !== 6 || !/headphone=/.test(r.played.af) || !/afir=/.test(r.played.af)) throw new Error('the 5.1 film\'s graph: ' + JSON.stringify({ ch: r.played.ch, af: r.played.af.slice(0, 300) }));
    if (!r.played.aout || r.played.aout['channel-count'] !== 2 || !(r.played.t > 1)) throw new Error('mpv did not play through them: ' + JSON.stringify(r.played).slice(0, 400));
    if (/afir|headphone|bandreject/.test(r.after || '')) throw new Error('not all off after: ' + r.after);
    console.log(`      (FFmpeg ${r.ff}, so ${norm}; a 5.1 film played ${r.played.t.toFixed(1)} s as two channels through the equaliser, the room and the surround)`);
  });

  const HR = path.join(FIX, 'Hi-res');
  fs.mkdirSync(HR);
  const pcmWav = (file, rate, bits, secs, hz, amp) => {
    const n = Math.round(rate * secs), w = bits / 8, raw = Buffer.alloc(n * 2 * w), full = 2 ** (bits - 1) - 1;
    for (let i = 0; i < n; i++) { const v = Math.round(amp * full * Math.sin(2 * Math.PI * hz * i / rate)); raw.writeIntLE(v, i * 2 * w, w); raw.writeIntLE(v, (i * 2 + 1) * w, w); }
    const h = Buffer.alloc(44);
    h.write('RIFF', 0); h.writeUInt32LE(36 + raw.length, 4); h.write('WAVE', 8); h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22);
    h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2 * w, 28); h.writeUInt16LE(2 * w, 32); h.writeUInt16LE(bits, 34); h.write('data', 36); h.writeUInt32LE(raw.length, 40);
    fs.writeFileSync(file, Buffer.concat([h, raw]));
  };
  const dsf = (file, secs) => {
    const fs2 = 2822400, n = Math.round(fs2 * secs), blk = 4096, nb = Math.ceil(Math.ceil(n / 8) / blk);
    const L = Buffer.alloc(nb * blk); let i1 = 0, i2 = 0, y = 0;
    for (let k = 0; k < n; k++) { const x = 0.3 * Math.sin(2 * Math.PI * 440 * k / fs2); i1 += x - y; i2 += i1 - y; const bit = i2 >= 0; y = bit ? 1 : -1; if (bit) L[k >> 3] |= 1 << (k & 7); }
    const data = Buffer.alloc(nb * blk * 2);
    for (let b = 0; b < nb; b++) { L.copy(data, b * 2 * blk, b * blk, (b + 1) * blk); L.copy(data, (b * 2 + 1) * blk, b * blk, (b + 1) * blk); }
    const fmt = Buffer.alloc(52); fmt.write('fmt ', 0); fmt.writeBigUInt64LE(52n, 4); fmt.writeUInt32LE(1, 12); fmt.writeUInt32LE(0, 16); fmt.writeUInt32LE(2, 20); fmt.writeUInt32LE(2, 24); fmt.writeUInt32LE(fs2, 28); fmt.writeUInt32LE(1, 32); fmt.writeBigUInt64LE(BigInt(n), 36); fmt.writeUInt32LE(blk, 44);
    const dat = Buffer.alloc(12); dat.write('data', 0); dat.writeBigUInt64LE(BigInt(12 + data.length), 4);
    const head = Buffer.alloc(28); head.write('DSD ', 0); head.writeBigUInt64LE(28n, 4); head.writeBigUInt64LE(BigInt(28 + 52 + 12 + data.length), 12);
    fs.writeFileSync(file, Buffer.concat([head, fmt, dat, data]));
  };
  const HI = path.join(HR, 'studio master 24 96.wav'), CD = path.join(HR, 'cd quality.wav'), DSD = path.join(HR, 'one bit.dsf');
  pcmWav(HI, 96000, 24, 4, 523, 0.25); pcmWav(CD, 44100, 16, 4, 659, 0.25); dsf(DSD, 3);

  await step('hi-res in the library: each song\'s format after the artist, hi-res picked out, the Hi-res list, and a DSD song', async () => {
    const r = await page.evaluate(async d => {
      bmApp.switchDest('music'); await bmMusic._load(d);
      for (let i = 0; i < 40 && Object.keys(bmMusic.tags).filter(p => p.startsWith(d)).length < 3; i++) await new Promise(z => setTimeout(z, 200));
      await new Promise(z => setTimeout(z, 300));
      const rows = [...document.querySelectorAll('#music-tracks .track-row')].map(r => ({ path: r.dataset.path, q: r.querySelector('.tr-q')?.textContent || '', hi: !!r.querySelector('.tr-q.hires') }));
      if (!bmMusic.folders.includes(d)) { bmMusic.folders.push(d); }
      await bmMusic._loadSmart('hires');
      for (let i = 0; i < 40 && bmMusic.tracks.length < 2; i++) await new Promise(z => setTimeout(z, 200));
      const list = bmMusic.tracks.map(t => t.path);
      return { rows, list };
    }, HR);
    const row = f => r.rows.find(x => x.path === f) || {};
    if (row(HI).q !== 'WAV 24/96' || !row(HI).hi) throw new Error('the 24/96 song: ' + JSON.stringify(row(HI)));
    if (row(CD).q !== 'WAV 16/44.1' || row(CD).hi) throw new Error('the CD song: ' + JSON.stringify(row(CD)));
    if (row(DSD).q !== 'DSD64' || !row(DSD).hi) throw new Error('the DSD song: ' + JSON.stringify(row(DSD)));
    if (!r.list.includes(HI) || !r.list.includes(DSD) || r.list.includes(CD)) throw new Error('the Hi-res list: ' + r.list.map(base).join(', '));
    const p = await page.evaluate(async f => {
      const wait = async c => { for (let i = 0; i < 60 && !(await c()); i++) await new Promise(z => setTimeout(z, 150)); };
      const mpv = bmApp.api.mpv, get = async k => { const x = await mpv.cmd('get_property', k).catch(() => null); return x && typeof x === 'object' && 'data' in x ? x.data : x; };
      bmMusic.play(f, 0);
      await wait(async () => bmMusic._mpvSong === f && (await get('time-pos')) > 0.3);
      const out = { owns: bmMusic.engineOwns(), t: await get('time-pos'), path: await bmApp.hifi.signal(), np: document.getElementById('np-quality')?.textContent || '' };
      bmApp.stop(); bmMusic.engine.stop();
      return out;
    }, DSD);
    const sp = Object.fromEntries(p.path);
    if (p.owns || !(p.t > 0.3)) throw new Error('the DSD song did not play in mpv: ' + JSON.stringify({ owns: p.owns, t: p.t }));
    if (!/^DSD64 \(2\.8 MHz, 1-bit\), turned into PCM at 352\.8 kHz/.test(sp.File || '') || !/DSD is turned into PCM/.test(sp['Bit-perfect'] || '')) throw new Error('the signal path for DSD: ' + JSON.stringify(p.path));
    if (!/DSD64/.test(p.np)) throw new Error('Now Playing said: ' + p.np);
    console.log(`      (${r.rows.map(x => x.q).join(', ')}; ${sp.File})`);
  });

  await step('loudness measured ahead: with levelling on, the songs of the folders are measured in the background and a song not yet played has its level', async () => {
    const r = await page.evaluate(async ([hi, cd]) => {
      window.bmApp.musicFlow.setLevel('track');
      await bmMusic.scanLoudness();
      for (let i = 0; i < 100 && !(bmMusic.level.ahead[hi] && bmMusic.level.ahead[cd]); i++) await new Promise(z => setTimeout(z, 200));
      const out = { hi: bmMusic.level.ahead[hi], cd: bmMusic.level.ahead[cd], lv: bmMusic.level.level(cd), state: bmMusic._loudState, note: document.querySelector('[data-level-note]')?.textContent || '' };
      window.bmApp.musicFlow.setLevel('off');
      return out;
    }, [HI, CD]);
    await page.evaluate(async d => { await bmMusic._load(d); await new Promise(z => setTimeout(z, 800)); }, DIR);   // the strain folder again, for the steps after
    if (!r.hi || !r.cd) throw new Error('not measured: ' + JSON.stringify(r));
    // both tones are 0.25 of full scale, so about -12 LUFS, and levelled down to -18
    if (!(Math.abs(r.cd.lufs + 12) < 1) || r.lv.from !== 'measured' || !(r.lv.db < -4)) throw new Error('the CD song: ' + JSON.stringify({ cd: r.cd, lv: r.lv }));
    if (!(r.state && r.state.total > 0)) throw new Error('the page was not told how far it got: ' + JSON.stringify(r.state));
    console.log(`      (${r.cd.lufs} and ${r.hi.lufs} LUFS; the CD song levelled ${r.lv.db} dB; ${r.state.done} of ${r.state.total})`);
  });

  if (VID) {
    await step('a film with a hard name plays', async () => {
      await page.evaluate(v => bmApp.playMedia([v]), VID);
      let p = null, t = 0;
      for (let k = 0; k < 30 && !(p === VID && t > 1); k++) { await page.waitForTimeout(200); p = await mpvGet('path'); t = (await mpvGet('time-pos')) || 0; }
      if (p !== VID || !(t > 1)) throw new Error(`mpv has ${p ? base(p) : 'nothing'} at ${t}`);
    });

    // A crash on Linux ends mpv with a signal, which was read as a clean
    // exit: mpv never came back. On Windows it came back, empty.
    await step('mpv ended by force in the middle of a film starts again, and the film carries on', async () => {
      await page.waitForTimeout(1500);
      const pid = await mpvGet('pid'), t0 = (await mpvGet('time-pos')) || 0;
      if (!pid) throw new Error('mpv did not give its process id');
      await page.evaluate(() => { window.__osd.length = 0; window.__mpvStatus.length = 0; });
      process.kill(pid, 'SIGKILL');
      endedOnPurpose++;
      let now = null, p = null, t = 0;
      for (let k = 0; k < 60; k++) {
        await page.waitForTimeout(250);
        now = await mpvGet('pid'); p = await mpvGet('path'); t = (await mpvGet('time-pos')) || 0;
        if (now && now !== pid && p === VID && t > t0 - 1) break;
      }
      const osd = await page.evaluate(() => window.__osd.slice());
      if (!now || now === pid) throw new Error('mpv was not started again');
      if (p !== VID) throw new Error(`the film was not opened again: mpv has ${p ? base(p) : 'nothing'}`);
      if (!(t > t0 - 1)) throw new Error(`it began again at ${t.toFixed(1)}s, not ${t0.toFixed(1)}s`);
      if (!osd.some(m => /Carrying on from/.test(m))) throw new Error('messages: ' + osd.join(' | '));
      console.log(`      (stopped at ${t0.toFixed(1)}s, carried on at ${t.toFixed(1)}s)`);
      // and it stays connected: the connection was made again every 2.5 s for
      // good after a restart, losing whatever was asked of mpv in between
      await page.waitForTimeout(6000);
      const st = await page.evaluate(() => window.__mpvStatus.slice());
      if (st.filter(x => x === 'ready').length !== 1) throw new Error('mpv\'s connection: ' + st.join(', '));
    });
    await page.evaluate(() => bmApp.stop());
  }

  await step('next, back, pause and seek faster than anyone presses leave one song playing, the one shown', async () => {
    const r = await page.evaluate(async q => {
      bmApp.switchDest('music');
      bmMusic.queue = q.map(p => ({ path: p, name: p.split(/[\\/]/).pop() }));
      bmMusic.play(q[0], 0); await new Promise(z => setTimeout(z, 600));
      let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      for (let i = 0; i < 80; i++) {
        const a = rnd();
        if (a < 0.3) bmApp.trackStep(1); else if (a < 0.5) bmApp.trackStep(-1);
        else if (a < 0.7) bmApp.togglePlay(); else bmApp.seekTo(rnd() * 6);
        await new Promise(z => setTimeout(z, rnd() * 40));
      }
      await new Promise(z => setTimeout(z, 1000));
      if (bmMusic.engine.paused) bmApp.togglePlay();
      await new Promise(z => setTimeout(z, 1200));
      const e = bmMusic.engine, cur = bmMusic.currentPath;
      const idle = await bmApp.api.mpv.cmd('get_property', 'idle-active');
      return {
        owns: bmMusic.engineOwns(), paused: e.paused, t: e.currentTime, idle, cur, inQueue: q.includes(cur),
        title: document.getElementById('np-title').textContent, want: cur ? bmMusic._meta({ path: cur, name: cur.split(/[\\/]/).pop() }).title : null,
        rows: document.querySelectorAll('#music-tracks .track-row.playing').length, playing: bmApp.isPlaying,
      };
    }, GOOD);
    if (!r.inQueue || !r.owns || r.paused || !(r.t > 0.3)) throw new Error('not playing as it should: ' + JSON.stringify({ owns: r.owns, paused: r.paused, t: r.t, cur: r.cur && base(r.cur) }));
    if (r.idle !== true) throw new Error('mpv is playing too');
    if (r.title !== r.want) throw new Error(`"${r.title}" is shown for "${r.want}"`);
    if (r.rows !== 1) throw new Error(r.rows + ' rows marked as playing');
    if (!r.playing) throw new Error('the app does not think it is playing');
  });

  await step('a long session: memory, the page and its listeners settle', async () => {
    const cdp = await page.context().newCDPSession(page);
    const measure = async () => {
      for (let k = 0; k < 2; k++) { await cdp.send('HeapProfiler.collectGarbage'); await page.waitForTimeout(200); }
      const h = await cdp.send('Runtime.getHeapUsage'), d = await cdp.send('Memory.getDOMCounters');
      const main = await app.evaluate(() => { global.gc?.(); return process.memoryUsage().heapUsed; });
      return { heap: h.usedSize, nodes: d.nodes, listeners: d.jsEventListeners, main };
    };
    const round = () => page.evaluate(async q => {
      for (const f of q) {
        bmMusic.play(f, 0); await new Promise(z => setTimeout(z, 120));
        for (const d of ['images', 'pdf', 'video', 'music']) { bmApp.switchDest(d); await new Promise(z => setTimeout(z, 50)); }
        bmLyrics.setScript(bmLyrics.script === 'both' ? 'original' : 'both');
      }
    }, GOOD);
    await round(); await round();
    const a = await measure();
    for (let k = 0; k < 10; k++) await round();
    const b = await measure();
    await page.evaluate(() => { bmLyrics.setScript('original'); bmApp.stop(); });
    const mb = x => (x / 1048576).toFixed(1);
    console.log(`      (page heap ${mb(a.heap)} → ${mb(b.heap)} MB, nodes ${a.nodes} → ${b.nodes}, listeners ${a.listeners} → ${b.listeners}, main ${mb(a.main)} → ${mb(b.main)} MB)`);
    if (b.heap - a.heap > 6 * 1048576) throw new Error(`the page's memory grew by ${mb(b.heap - a.heap)} MB over 40 songs`);
    if (b.nodes - a.nodes > 1500) throw new Error(`${b.nodes - a.nodes} more elements on the page`);
    if (b.listeners - a.listeners > 200) throw new Error(`${b.listeners - a.listeners} more event listeners`);
  });

  // ── v3.46.0: what VLC and KMPlayer have, with the real mpv ──────────
  if (VID) {
    // Two subtitles of its own beside the film, so the second subtitle has
    // something to show. Invented lines.
    const SUB_EN = VID.replace(/\.[^.]+$/, '.en.srt'), SUB_ML = VID.replace(/\.[^.]+$/, '.ml.srt');
    fs.writeFileSync(SUB_EN, '1\n00:00:00,000 --> 00:01:00,000\nThe first line of the test\n');
    fs.writeFileSync(SUB_ML, '1\n00:00:00,000 --> 00:01:00,000\nപരീക്ഷണത്തിന്റെ ആദ്യ വരി\n');
    // v3.59.0: another film beside it, for what each film keeps of its own (film-memory.js)
    const VID2 = VID.replace(/(\.[^.]+)$/, ' (other)$1'); try { fs.copyFileSync(VID, VID2); } catch (_) {}
    // Playing means this film (v3.64.0): with another film already past 0.5 s, the time alone
    // said "started" before the new one had loaded, and the picture check read the old one's zoom.
    const startFilm = async (v = VID) => {
      await page.evaluate(v => { bmApp.playMedia([v]); }, v);
      let t = 0, p = null;
      for (let k = 0; k < 40 && !(p === v && t > 0.5); k++) { await page.waitForTimeout(200); p = await mpvGet('path'); t = p === v ? (await mpvGet('time-pos')) || 0 : 0; }
      if (!(p === v && t > 0.5)) throw new Error(`the film did not start (mpv has ${p ? base(p) : 'nothing'} at ${t})`);
    };

    // v3.59.0: subtitles from the audio through the app and the real mpv,
    // whisper.cpp played by a stand-in: Start in the panel, a track "From
    // the audio" added and showing its words, Stop, and another film stops it.
    if (process.platform !== 'win32') await step('subtitles from the audio: started in the panel, a track of their own in mpv with the words on screen', async () => {
      await startFilm();
      await page.evaluate(() => { document.querySelector('[data-a="from-audio"]')?.click(); });
      await page.evaluate(() => document.querySelector('#fromaudio-body [data-fa-go]').click());
      let tr = null, text = '', note = '', stopped = false;
      try {
      for (let k = 0; k < 60 && !tr; k++) { await page.waitForTimeout(250); tr = ((await mpvGet('track-list')) || []).find(x => x.type === 'sub' && /From the audio/.test(x.title || '')); }
      if (!tr) throw new Error('no track From the audio: ' + JSON.stringify(await page.evaluate(() => ({ on: bmApp.fromAudio.on, sid: bmApp.fromAudio.sid, srt: String(bmApp.fromAudio.srt).slice(-30), subs: (bmApp._lastTracks || []).filter(x => x.type === 'sub').length }))) + ' ' + JSON.stringify(((await mpvGet('track-list')) || []).filter(x => x.type === 'sub').map(x => [x.id, String(x.title).slice(0, 16)])));
      await page.evaluate(() => bmApp.api.mpv.cmd('seek', 2.2, 'absolute'));   // inside the stand-in's line whether the first piece began at 0 or 1 s
      for (let k = 0; k < 20 && !text; k++) { await page.waitForTimeout(200); text = (await mpvGet('sub-text')) || ''; }
      note = await page.evaluate(() => document.querySelector('#fromaudio-body [data-fa-note]').textContent);
      await startFilm(VID2);
      stopped = await page.evaluate(async () => { for (let k = 0; k < 20 && bmApp.fromAudio.on; k++) await new Promise(z => setTimeout(z, 150)); return !bmApp.fromAudio.on; });
      } finally { await page.evaluate(() => { bmApp.fromAudio.stop(false); document.getElementById('panel-fromaudio').classList.remove('open'); }); await page.waitForTimeout(400); }
      if (text !== 'Words from the stand-in') throw new Error('on screen at 2.2 s: ' + JSON.stringify(text) + ' (' + note + ')');
      if (!stopped) throw new Error('another film did not stop it');
      console.log(`      (${note})`);
    });
    await step('picture: colour, zoom and filling the screen reach the real mpv, another film is at its own size, and the first keeps its zoom', async () => {
      await startFilm();
      await page.evaluate(() => { const p = bmApp.picture; p.set('brightness', 20); p.set('contrast', -10); p.setZoom(200); p.setPan(50, 0); p.setFill(true); });
      await page.waitForTimeout(300);
      const got = {}; for (const k of ['brightness', 'contrast', 'video-zoom', 'video-pan-x', 'panscan']) got[k] = await mpvGet(k);
      if (got.brightness !== 20 || got.contrast !== -10 || Math.abs(got['video-zoom'] - 1) > 1e-3 || !(got['video-pan-x'] > 0) || got.panscan !== 1) throw new Error('mpv has ' + JSON.stringify(got));
      await startFilm(VID2);
      const z = await mpvGet('video-zoom'), b = await mpvGet('brightness');
      // the first film again: its own zoom back (v3.59.0)
      await startFilm(); await page.waitForTimeout(1800);
      const z1 = await mpvGet('video-zoom');
      await page.evaluate(() => { bmApp.picture.reset(); localStorage.removeItem('bm_film_memory'); bmApp.filmMemory.files = {}; bmApp.filmMemory.seriesRec = {}; });
      if (z !== 0) throw new Error('another film took the zoom: ' + z);
      if (b !== 20) throw new Error('the next film lost the brightness: ' + b);
      if (Math.abs(z1 - 1) > 1e-3) throw new Error('the first film again did not get its zoom back: ' + z1);
    });

    await step('sound: night mode, mono and a boost are one filter the real mpv takes, and the film plays on', async () => {
      await page.evaluate(() => { const s = bmApp.sound; s.setNight(true); s.setChannels('mono'); s.setBoost(150); });
      await page.waitForTimeout(400);
      const af = await page.evaluate(async () => JSON.stringify(await bmApp.api.mpv.cmd('get_property', 'af')));
      const t0 = (await mpvGet('time-pos')) || 0; await page.waitForTimeout(800); const t1 = (await mpvGet('time-pos')) || 0;
      await page.evaluate(() => bmApp.sound.reset()); await page.waitForTimeout(200);
      const after = await page.evaluate(async () => JSON.stringify(await bmApp.api.mpv.cmd('get_property', 'af')));
      for (const part of ['acompressor', 'pan=stereo', 'volume=1.5', 'alimiter']) if (!af.includes(part)) throw new Error(`mpv's filter lacks ${part}: ${af.slice(0, 300)}`);
      if (!(t1 > t0 + 0.3)) throw new Error(`the film stood still with the filter: ${t0} then ${t1}`);
      if (after !== '[]') throw new Error('turned off, mpv still has ' + after);
    });

    await step('a second subtitle at the top, from the menu, with the real mpv', async () => {
      await page.evaluate(async ([a, b]) => { await bmApp.api.mpv.cmd('sub-add', a, 'select'); await bmApp.api.mpv.cmd('sub-add', b, 'auto'); }, [SUB_EN, SUB_ML]);
      let rows = [];
      for (let k = 0; k < 20 && rows.length < 3; k++) { await page.waitForTimeout(200); rows = await page.evaluate(() => [...document.querySelectorAll('#sub2-track-sub .mr')].map(r => r.textContent)); }
      if (rows.length < 2) throw new Error('the second subtitle menu offers ' + JSON.stringify(rows));
      await page.evaluate(() => { const r = [...document.querySelectorAll('#sub2-track-sub .mr')].find(x => /\.ml\.srt|ml/i.test(x.textContent) && !/Off/.test(x.textContent)) || [...document.querySelectorAll('#sub2-track-sub .mr')].at(-1); r.click(); });
      await page.waitForTimeout(400);
      const sid2 = await mpvGet('secondary-sid'), sid = await mpvGet('sid');
      const marked = await page.evaluate(() => [...document.querySelectorAll('#sub-track-sub .mr.active-opt, #sub2-track-sub .mr.active-opt')].map(r => r.textContent));
      if (!(sid2 > 0) || sid2 === sid) throw new Error(`secondary-sid ${sid2}, sid ${sid}`);
      if (marked.length !== 2) throw new Error('marked in the menus: ' + JSON.stringify(marked));
      await page.evaluate(() => bmApp.setSecondSub(null));
    });

    await step('the seek bar shows a picture of the film from a second mpv, and a drag leaves the film where it is let go', async () => {
      await page.evaluate(() => { bmApp.api.mpv.cmd('set_property', 'pause', true); document.getElementById('controls-bar')?.classList.remove('faded'); });
      const box = await page.evaluate(() => { const r = document.getElementById('seek-container').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
      if (!(box.w > 50)) throw new Error('the seek bar is not on screen');
      const y = box.y + box.h / 2;
      await page.mouse.move(box.x + box.w * 0.4, y); await page.mouse.move(box.x + box.w * 0.5, y, { steps: 3 });
      let pic = null;
      for (let k = 0; k < 30 && !pic; k++) { await page.waitForTimeout(150); pic = await page.evaluate(() => { const i = document.getElementById('seek-preview-img'), b = document.getElementById('seek-preview'); return b.classList.contains('has-pic') && i.naturalWidth ? { w: i.naturalWidth, h: i.naturalHeight, shown: getComputedStyle(b).display !== 'none' } : null; }); }
      if (!pic) throw new Error('no picture above the seek bar');
      if (pic.w !== 256 || !(pic.h > 100)) throw new Error('the picture is ' + pic.w + 'x' + pic.h);
      await shot('seek-picture');
      const d = (await mpvGet('duration')) || 60;
      await page.mouse.down(); await page.mouse.move(box.x + box.w * 0.7, y, { steps: 6 });
      await page.mouse.move(box.x + box.w * 0.75, y + 60, { steps: 2 }); await page.mouse.up();
      await page.waitForTimeout(700);
      const t = (await mpvGet('time-pos')) || 0;
      if (Math.abs(t / d - 0.75) > 0.04) throw new Error(`let go at 75%, the film is at ${(t / d * 100).toFixed(1)}%`);
    });

    // Lite: the picture's window lay over every side panel during a film.
    await step('Lite: the picture makes room for a panel opened beside it, and takes it back', async () => {
      const r = await page.evaluate(async () => {
        const { videoRect } = await import('./js/lite-video.js');
        const wait = ms => new Promise(z => setTimeout(z, ms));
        const before = videoRect();
        bmApp.openPanel('picture'); await wait(600);
        const during = videoRect(), panel = document.getElementById('panel-picture').getBoundingClientRect();
        document.getElementById('panel-picture').classList.remove('open'); await wait(600);
        return { before, during, after: videoRect(), panelLeft: panel.left };
      });
      if (!r.before || !r.during) throw new Error('no picture: ' + JSON.stringify(r));
      if (r.during.x + r.during.width > r.panelLeft) throw new Error(`the picture (to ${r.during.x + r.during.width}) lies over the panel (from ${r.panelLeft})`);
      if (JSON.stringify(r.after) !== JSON.stringify(r.before)) throw new Error(`not back as it was: ${JSON.stringify(r.before)} then ${JSON.stringify(r.after)}`);
    });

    // A sleep timer for the end of the film: mpv stops there, with the next
    // film waiting in its playlist.
    await step('sleep timer at the end of a film: mpv stops there and does not go on to the next', async () => {
      await page.evaluate(v => { bmApp.playMedia([v, v]); }, VID);
      let t = 0; for (let k = 0; k < 30 && !(t > 0.3); k++) { await page.waitForTimeout(200); t = (await mpvGet('time-pos')) || 0; }
      const d = (await mpvGet('duration')) || 0;
      await page.evaluate(d => { bmApp.sleep.set('end'); bmApp.seekTo(d - 1.5); }, d);
      let eof = false; for (let k = 0; k < 30 && !eof; k++) { await page.waitForTimeout(200); eof = await mpvGet('eof-reached'); }
      await page.waitForTimeout(1500);
      const pos = await mpvGet('playlist-pos'), mode = await page.evaluate(() => bmApp.sleep.mode);
      await page.evaluate(() => bmApp.stop()); await page.waitForTimeout(300);
      const ko = await mpvGet('keep-open');
      if (!eof) throw new Error('the film did not reach its end');
      if (pos !== 0) throw new Error('mpv went on to the next film: playlist position ' + pos);
      if (mode) throw new Error('the timer is still set: ' + mode);
      if (ko !== true && ko !== 'yes') throw new Error('keep-open left at ' + ko + ' after stop');   // mpv says yes as true
    });
  }

  // Chromium's own line for the empty file and the one taken away, which
  // are there to fail, is all that may show.
  await step('no page errors through all of it', () => {
    const meant = /Failed to load resource: the server responded with a status of (404|416)/;
    const bad = consoleMsgs.filter(m => m.type === 'pageerror' || (m.type === 'error' && !NOISE.test(m.text) && !meant.test(m.text)));
    if (bad.length) throw new Error(bad.map(m => m.text).join(' | ').slice(0, 400));
  });
}
} finally {
  await app.close().catch(() => {});
  try { execFileSync('pkill', ['-9', '-x', 'mpv']); } catch {}
  try { fs.rmSync(FIX, { recursive: true, force: true }); } catch {}
  try { if (compositor) process.kill(-compositor.pid, 'SIGKILL'); } catch {}
  clearTimeout(hard);
}

const bad = results.filter(r => !r).length;
// The app logs every end of mpv it did not ask for, the one this check
// makes on purpose too (part D stops it in a film). That one is said as such
// (v3.47.0): in the 3.46.0 results it read like a crash.
if (mpvEnded.length) {
  const own = Math.min(endedOnPurpose, mpvEnded.length), other = mpvEnded.length - own;
  console.log(`\n  mpv ended ${mpvEnded.length} time(s) without the app asking:` + (own ? ` ${own} of them this check stopping it on purpose, to see the film carry on` : '') +
    (other ? `, and ${other} by itself` : '') + '\n' + mpvEnded.map(l => '    ' + l).join('\n'));
}
console.log(`\n${results.length - bad}/${results.length} checks passed. Screenshots in ${SHOTS}\n`);
process.exit(bad ? 1 : 0);
