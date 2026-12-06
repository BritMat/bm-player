#!/usr/bin/env node
'use strict';
/**
 * BM Player: integration test against the real mpv
 *
 * Every other test stubs mpv, which means they can only confirm the app
 * agrees with what the author BELIEVES mpv does. That belief was wrong once
 * already: v2.6.0 advanced music on `end-file`, but with --keep-open=yes mpv
 * never sends end-file at the end of the last file. It sets eof-reached and
 * pauses. Music auto-advance silently never worked under mpv.
 *
 * This launches the actual binary with the launch arguments read out of
 * main.js (only the window embedding and outputs are swapped for headless
 * ones) and checks the behaviour the app now depends on.
 *
 * Skips, successfully, when mpv is not installed. CI installs it on Linux.
 * Run with: npm run test:mpv
 */

const { spawn, execFileSync } = require('child_process');
const net = require('net'), fs = require('fs'), os = require('os'), path = require('path');

const ROOT = path.join(__dirname, '..');
const results = [];
const pass = n => { results.push(true);  console.log('  \x1b[32m✓\x1b[0m ' + n); };
const fail = (n, e) => { results.push(false); console.log('  \x1b[31m✗\x1b[0m ' + n + (e ? '\n      ' + (e.message || e) : '')); };

let version;
try { version = execFileSync('mpv', ['--version'], { timeout: 5000 }).toString().split('\n')[0]; }
catch { console.log('\n  mpv not installed: integration test skipped.\n'); process.exit(0); }
console.log('\nBM Player: integration test against real mpv\n  ' + version + '\n');

/* The app's own launch arguments, read from main.js so the test cannot
   drift from what actually ships. */
// main.js and its parts (v3.47.0): mpv is started in main/mpv.js.
const mainSrc = ['main.js', ...(fs.existsSync(path.join(ROOT, 'main')) ? fs.readdirSync(path.join(ROOT, 'main')).filter(f => f.endsWith('.js')).map(f => path.join('main', f)) : [])]
  .map(f => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n');
const block = (mainSrc.match(/const coreArgs\s*=\s*\[([\s\S]*?)\];/) || [])[1] || '';
if (!block) { console.log('  FAIL: the app\'s mpv arguments (const coreArgs) were not found in main.js or main/'); process.exit(1); }
const appArgs = [...block.matchAll(/'(--[^']+)'/g)].map(m => m[1])
  .filter(a => !/^--(vo|hwdec)=/.test(a));          // headless: no video output here
if (!appArgs.includes('--keep-open=yes')) {
  console.log('  note: main.js no longer passes --keep-open=yes; the checks below describe the old contract');
}

/* Short sine-tone WAVs, generated rather than committed. */
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-mpv-'));
function wav(file, seconds) {
  const rate = 22050, n = Math.floor(rate * seconds), data = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) data.writeInt16LE(Math.round(3000 * Math.sin(2 * Math.PI * 440 * i / rate)), i * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8);
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(data.length, 40);
  fs.writeFileSync(file, Buffer.concat([h, data]));
}
const ONE = path.join(TMP, 'one.wav'), TWO = path.join(TMP, 'two.wav'), LONG = path.join(TMP, 'long.wav');
wav(ONE, 1.2); wav(TWO, 1.2); wav(LONG, 8);

/** Run mpv with the app's args, drive it with `script`, return what it said. */
function session(script, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    // A fresh name per session, and mpv.exe itself on Windows: plain 'mpv'
    // resolves to the mpv.com launcher there, and killing the launcher left
    // mpv.exe holding the previous session's pipe.
    const n = (session.count = (session.count || 0) + 1);
    const sock = IS_WIN() ? '\\\\.\\pipe\\bm-mpv-test-' + process.pid + '-' + n : path.join(TMP, 'mpv-' + n + '.sock');
    const proc = spawn(IS_WIN() ? 'mpv.exe' : 'mpv', [...appArgs, `--input-ipc-server=${sock}`, '--vo=null', '--ao=null', '--no-config'],
                       { stdio: 'ignore' });
    const seen = { events: [], props: {}, timeline: [] };
    const t0 = Date.now();
    let s, done = false;
    const finish = err => {
      if (done) return; done = true;
      try { s && s.destroy(); } catch {}
      try {
        if (IS_WIN()) execFileSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
        else proc.kill();
      } catch {}
      err ? reject(err) : resolve(seen);
    };
    const timer = setTimeout(() => finish(), timeoutMs);
    const tryConnect = (n = 50) => {
      s = net.connect(sock);
      s.on('error', () => n > 0 ? setTimeout(() => tryConnect(n - 1), 100) : finish(new Error('mpv IPC socket never appeared')));
      s.on('connect', () => {
        // id: a reply is wanted, kept in seen.replies[id] (its error, 'success' when it worked)
        const send = (c, id) => s.write(JSON.stringify(id ? { command: c, request_id: id } : { command: c }) + '\n');
        seen.replies = {}; seen.data = {};
        ['pause', 'eof-reached', 'filename', 'time-pos', 'idle-active']
          .forEach((p, i) => send(['observe_property', 300 + i, p]));
        let buf = '';
        s.on('data', d => {
          buf += d; let nl;
          while ((nl = buf.indexOf('\n')) !== -1) {
            const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
            if (!line) continue;
            let m; try { m = JSON.parse(line); } catch { continue; }
            if (m.request_id) { seen.replies[m.request_id] = m.error; seen.data[m.request_id] = m.data; }
            if (m.event === 'property-change') {
              seen.props[m.name] = m.data;
              if (m.name !== 'time-pos') seen.timeline.push([Date.now() - t0, m.name, m.data]);
              script.onProp && script.onProp(m.name, m.data, send, seen);
            } else if (m.event) {
              seen.events.push({ event: m.event, reason: m.reason });
            }
          }
        });
        script.start(send);
        if (script.stopAfter) setTimeout(() => { clearTimeout(timer); finish(); }, script.stopAfter);
      });
    };
    setTimeout(tryConnect, 100);
  });
}
function IS_WIN() { return process.platform === 'win32'; }

/* Mirror openFiles() in main.js as it currently is, rather than as it is
   meant to be. A hard-coded copy would keep passing if the unpause were
   deleted from the app, which is the one regression this test exists for. */
const openFilesSrc = (mainSrc.match(/function openFiles\([^)]*\)\{[^\n]*/) || [''])[0];
const APP_UNPAUSES = /mpvCmd\('set_property','pause',false\)/.test(openFilesSrc);
const openLikeApp = (send, file) => {
  send(['loadfile', file, 'replace']);
  if (APP_UNPAUSES) send(['set_property', 'pause', false]);
};

async function main() {
  // 1. The contract the renderer's auto-advance is built on.
  try {
    const r = await session({ start: send => setTimeout(() => openLikeApp(send, ONE), 150), stopAfter: 2600 });
    const eofEndFile = r.events.some(e => e.event === 'end-file' && e.reason === 'eof');
    const eofReached = r.timeline.some(([, n, v]) => n === 'eof-reached' && v === true);
    if (!eofReached) throw new Error('eof-reached never became true, so the renderer would never advance');
    if (eofEndFile) throw new Error('mpv now sends end-file at EOF with these args; the end-file handler would fire as well, check for double advance');
    pass('end of file sets eof-reached and sends no end-file (keep-open)');
  } catch (e) { fail('end of file sets eof-reached and sends no end-file (keep-open)', e); }

  // 2. Advancing late, after mpv has paused on the last frame.
  try {
    let advanced = false;
    const r = await session({
      start: send => setTimeout(() => openLikeApp(send, ONE), 150),
      onProp: (name, v, send, seen) => {
        if (name === 'pause' && v === true && seen.props['eof-reached'] === true && !advanced) {
          advanced = true;
          openLikeApp(send, TWO);                       // the next track, the way the app loads it
        }
      },
      stopAfter: 4200,
    });
    if (!advanced) throw new Error('mpv never paused at the end of the first file');
    if (r.props.filename !== 'two.wav') throw new Error('second file was not loaded');
    const pos = r.props['time-pos'];
    if (!(pos > 0.5)) throw new Error(`second file sat at ${pos}s: it loaded paused`);
    pass('the next file plays after an end-of-file pause');
  } catch (e) { fail('the next file plays after an end-of-file pause', e); }

  // 3. Why openFiles() unpauses: mpv keeps pause across loadfile.
  try {
    let advanced = false;
    const r = await session({
      start: send => setTimeout(() => openLikeApp(send, ONE), 150),
      onProp: (name, v, send, seen) => {
        if (name === 'pause' && v === true && seen.props['eof-reached'] === true && !advanced) {
          advanced = true;
          send(['loadfile', TWO, 'replace']);           // no unpause
        }
      },
      stopAfter: 3600,
    });
    const pos = r.props['time-pos'];
    if (pos > 0.5) {
      console.log('  note: this mpv no longer keeps pause across loadfile; the unpause in openFiles() is now redundant');
    }
    pass(`mpv keeps pause across loadfile (next file sat at ${Number(pos || 0).toFixed(2)}s without an unpause)`);
  } catch (e) { fail('mpv keeps pause across loadfile', e); }

  // 4. Rotate and mirror (v3.38.0): mpv takes the app's own commands, read
  // out of video-transform.js, and still has a picture afterwards.
  try {
    const vt = fs.readFileSync(path.join(ROOT, 'src/js/modules/video-transform.js'), 'utf8');
    const label = (vt.match(/MIRROR_LABEL = '([^']+)'/) || [])[1], tail = (vt.match(/MIRROR_FILTER = MIRROR_LABEL \+ '([^']+)'/) || [])[1];
    if (!label || !tail) throw new Error('could not read the mirror filter out of video-transform.js');
    const r = await session({
      start: send => {
        ['video-rotate', 'vf', 'video-out-params', 'video-params'].forEach((p, i) => send(['observe_property', 400 + i, p]));
        send(['loadfile', 'av://lavfi:testsrc=duration=4:size=320x180:rate=10', 'replace']);
        setTimeout(() => { send(['set_property', 'video-rotate', 90]); send(['vf', 'add', label + tail]); }, 900);
      },
      stopAfter: 2400,
    }, 6000);
    const vf = r.props.vf || [], out = r.props['video-out-params'];
    if (r.props['video-rotate'] !== 90) throw new Error('video-rotate is ' + JSON.stringify(r.props['video-rotate']));
    if (!vf.some(f => f.label === label.slice(1) && f.name === tail.slice(1))) throw new Error('the mirror filter is not in place: ' + JSON.stringify(vf));
    if (!out || !out.w) throw new Error('no picture after turning and mirroring: ' + JSON.stringify(out));
    // The turn is in the picture's own description. An output that can turn
    // it does (rotate 90 there); one that cannot gets it turned before, and
    // so has its width and height swapped (320x180 becomes 180x320).
    if (r.props['video-params']?.rotate !== 90 || !(out.rotate === 90 || out.w < out.h)) throw new Error('the picture is not turned: ' + JSON.stringify({ in: r.props['video-params']?.rotate, out }));
    pass('mpv turns and mirrors the picture with the app\'s own commands');
  } catch (e) { fail('mpv turns and mirrors the picture with the app\'s own commands', e); }

  // 5. Sound lab (v3.49.0): every sound mode's filters, clear voice, the
  // preamp and all of them at once, as sound-chain.js writes them, are taken
  // by mpv while a file plays. The modes use labelled filter graphs inside
  // af's lavfi=[...] (a reverb beside the sound, the vocal remover's two
  // paths), which must get through mpv's own option parsing whole. An af it
  // cannot make is refused, and the one before it stays.
  try {
    const { lavfi, MODES } = await import(require('url').pathToFileURL(path.join(ROOT, 'src/js/sound-chain.js')).href);
    const asks = [...MODES.filter(([m]) => lavfi({ mode: m })).map(([m, name]) => [name, lavfi({ mode: m })]),
      ['Clear voice', lavfi({ voice: true })], ['Preamp', lavfi({ preamp: -4, eq: [0, 3] })],
      ['All at once', lavfi({ preamp: 2, eq: [0, 3], voice: true, channels: 'mono', night: true, mode: 'karaoke', boost: 1.5 })]];
    const gap = 300, end = 600 + asks.length * gap;
    const r = await session({
      start: send => {
        send(['loadfile', LONG, 'replace']); send(['set_property', 'pause', false]);
        asks.forEach(([, af], i) => setTimeout(() => send(['set_property', 'af', af], 900 + i), 600 + i * gap));
        setTimeout(() => send(['get_property', 'af'], 990), end);
        setTimeout(() => send(['set_property', 'af', 'lavfi=[nosuchfilter=1]'], 991), end + 150);
        setTimeout(() => { send(['get_property', 'af'], 992); send(['get_property', 'time-pos'], 993); }, end + 450);
      },
      stopAfter: end + 900,
    }, end + 3000);
    const refused = asks.filter((_, i) => r.replies[900 + i] !== 'success').map(([n], i) => n + ' (' + r.replies[900 + asks.indexOf(asks.find(a => a[0] === n))] + ')');
    if (refused.length) throw new Error('mpv refused: ' + refused.join(', '));
    const last = r.data[990], after = r.data[992];
    if (!Array.isArray(last) || !last.length || last[0].name !== 'lavfi') throw new Error('af after the last one is ' + JSON.stringify(last));
    if (r.replies[991] === 'success') console.log('  note: this mpv took an af with a filter that does not exist; it reports the failure only in its log');
    else if (JSON.stringify(after) !== JSON.stringify(last)) throw new Error('a refused af did not leave the one before: ' + JSON.stringify(after));
    if (!(r.data[993] > 1)) throw new Error('the file stopped playing with the filters: time-pos ' + r.data[993]);
    pass(`mpv takes every sound mode's filters, clear voice and the preamp (${asks.length} filter chains), and plays on`);
  } catch (e) { fail('mpv takes every sound mode\'s filters', e); }

  // v3.59.0: the new filters (the key, the voices, headphone correction,
  // crossfeed, headroom) as the real mpv takes them, with the longer
  // resampler; and bit-perfect songs (modules/hifi.js): with no filters, the
  // volume at 100% and the device to itself, a 24-bit file comes out sample
  // for sample. The same file at 70% does not, which shows the check can fail.
  try {
    const { lavfi } = await import(require('url').pathToFileURL(path.join(ROOT, 'src/js/sound-chain.js')).href);
    const hp = { name: 'test', gain: -3, bands: [['lowshelf', 105, 4, 0.35], ['peak', 3000, -2, 1.4], ['highshelf', 10000, 2, 0.7]] };
    const asks = [['the key', lavfi({ key: 3 })], ['chipmunk', lavfi({ voicefx: 'chipmunk' })], ['robot', lavfi({ voicefx: 'robot' })], ['alien', lavfi({ voicefx: 'alien' })],
      ['echo', lavfi({ voicefx: 'echo' })], ['old radio', lavfi({ voicefx: 'radio' })], ['headphone correction', lavfi({ hp })], ['crossfeed', lavfi({ crossfeed: true })],
      ['headroom', lavfi({ headroom: true, eq: [0, 0, 6, 6, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] })]];
    const { SWR } = await import(require('url').pathToFileURL(path.join(ROOT, 'src/js/modules/hifi.js')).href).catch(() => ({ SWR: 'filter_size=32,phase_shift=10,cutoff=0.97' }));
    const gap = 300, end = 600 + asks.length * gap;
    const r = await session({
      start: send => {
        send(['set_property', 'audio-swresample-o', SWR], 880);
        send(['loadfile', LONG, 'replace']); send(['set_property', 'pause', false]);
        asks.forEach(([, af], i) => setTimeout(() => send(['set_property', 'af', af], 900 + i), 600 + i * gap));
        setTimeout(() => send(['get_property', 'time-pos'], 993), end + 300);
      },
      stopAfter: end + 700,
    }, end + 3000);
    const refused = asks.map(([n], i) => [n, r.replies[900 + i]]).filter(([, e]) => e !== 'success');
    if (r.replies[880] !== 'success') throw new Error('the resampler options: ' + r.replies[880]);
    if (refused.length) throw new Error('mpv refused: ' + refused.map(x => x.join(' ')).join(', '));
    if (!(r.data[993] > 1)) throw new Error('the file stopped playing: time-pos ' + r.data[993]);
    pass(`mpv takes the key, the voices, headphone correction, crossfeed and headroom (${asks.length} filter chains) and the longer resampler, and plays on`);
  } catch (e) { fail('mpv takes the new filters', e); }

  try {
    const n = 22050, vals = new Int32Array(n * 2), raw = Buffer.alloc(n * 6);
    let seed = 7; const rnd = () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed; };
    for (let i = 0; i < n * 2; i++) { const v = (rnd() >>> 8) - 8388608; vals[i] = v; raw.writeIntLE(v, i * 3, 3); }
    const h = Buffer.alloc(44);
    h.write('RIFF', 0); h.writeUInt32LE(36 + raw.length, 4); h.write('WAVE', 8); h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22);
    h.writeUInt32LE(44100, 24); h.writeUInt32LE(44100 * 6, 28); h.writeUInt16LE(6, 32); h.writeUInt16LE(24, 34); h.write('data', 36); h.writeUInt32LE(raw.length, 40);
    const src = path.join(TMP, 'bit24.wav'); fs.writeFileSync(src, Buffer.concat([h, raw]));
    const through = vol => {
      const out = path.join(TMP, 'out-' + vol + '.wav');
      execFileSync(IS_WIN() ? 'mpv.exe' : 'mpv', ['--no-config', '--vo=null', '--ao=pcm', '--ao-pcm-file=' + out, '--ao-pcm-waveheader=yes', '--audio-exclusive=yes', '--volume=' + vol, '--af=', '--replaygain=no', '--audio-swresample-o=filter_size=32,phase_shift=10,cutoff=0.97', src], { stdio: 'ignore', timeout: 20000 });
      const d = fs.readFileSync(out), at = d.indexOf('data'), bits = d.readUInt16LE(d.indexOf('fmt ') + 22);
      const body = d.subarray(at + 8), w = bits / 8, got = [];
      for (let i = 0; i + w <= body.length && got.length < vals.length; i += w) got.push(w === 4 ? body.readInt32LE(i) / 256 : w === 3 ? body.readIntLE(i, 3) : NaN);
      return { bits, same: got.length === vals.length && got.every((v, i) => v === vals[i]) };
    };
    const pure = through(100), quieter = through(70);
    if (!pure.same) throw new Error(`at 100% with no filters the samples changed (out as ${pure.bits}-bit)`);
    if (quieter.same) throw new Error('at 70% the samples were the same, so this check cannot tell');
    pass(`bit-perfect: a 24-bit file through mpv with no filters at 100% comes out sample for sample (as ${pure.bits}-bit), and at 70% it does not`);
  } catch (e) { fail('bit-perfect through mpv', e); }

  // v3.66.0, hi-res from end to end, with the real mpv: SoX's resampler (where
  // this mpv has it), the dither when bits are lost, and DSD.
  const MPV = IS_WIN() ? 'mpv.exe' : 'mpv';
  const readWav = f => {
    const d = fs.readFileSync(f), fmt = d.indexOf('fmt '), at = d.indexOf('data');
    const tag = d.readUInt16LE(fmt + 8), ch = d.readUInt16LE(fmt + 10), rate = d.readUInt32LE(fmt + 12), bits = d.readUInt16LE(fmt + 22);
    const sub = tag === 0xfffe ? d.readUInt16LE(fmt + 32) : tag;   // WAVE_FORMAT_EXTENSIBLE carries the real kind further on
    const body = d.subarray(at + 8), w = bits / 8, out = [];
    for (let i = 0; i + w <= body.length; i += w) out.push(sub === 3 ? (w === 4 ? body.readFloatLE(i) : body.readDoubleLE(i)) : w === 2 ? body.readInt16LE(i) / 32768 : w === 3 ? body.readIntLE(i, 3) / 8388608 : body.readInt32LE(i) / 2147483648);
    return { rate, ch, bits, float: sub === 3, x: out };
  };
  const pcmWav = (file, rate, secs, f, amp, bits = 24) => {
    const n = Math.round(rate * secs), w = bits / 8, raw = Buffer.alloc(n * 2 * w), full = 2 ** (bits - 1) - 1;
    for (let i = 0; i < n; i++) { const v = Math.round(amp * full * Math.sin(2 * Math.PI * f * i / rate)); for (let c = 0; c < 2; c++) raw.writeIntLE(v, (i * 2 + c) * w, w); }
    const h = Buffer.alloc(44);
    h.write('RIFF', 0); h.writeUInt32LE(36 + raw.length, 4); h.write('WAVE', 8); h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22);
    h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2 * w, 28); h.writeUInt16LE(2 * w, 32); h.writeUInt16LE(bits, 34); h.write('data', 36); h.writeUInt32LE(raw.length, 40);
    fs.writeFileSync(file, Buffer.concat([h, raw]));
  };
  const mpvTo = (src, out, extra) => execFileSync(MPV, ['--no-config', '--vo=null', '--ao=pcm', '--ao-pcm-file=' + out, '--ao-pcm-waveheader=yes', '--af=', '--replaygain=no', ...extra, src], { stdio: 'ignore', timeout: 30000 });
  const hifi = await import(require('url').pathToFileURL(path.join(ROOT, 'src/js/modules/hifi.js')).href);
  let soxr = false;
  try { execFileSync(MPV, ['--no-config', '--really-quiet', '--vo=null', '--ao=null', '--audio-samplerate=48000', '--audio-swresample-o=' + hifi.SOXR, ONE], { stdio: 'ignore', timeout: 15000 }); soxr = true; } catch (_) {}

  try {
    // a 1 kHz tone at 44.1 kHz made 48 kHz: how far each resampler's samples are from the true tone at 48 kHz
    const src = path.join(TMP, 'tone441.wav'); pcmWav(src, 44100, 2, 1000, 0.5, 24);
    const errOf = opts => {
      const out = path.join(TMP, 'rs-' + opts.length + '.wav'); mpvTo(src, out, ['--audio-samplerate=48000', '--audio-format=float', '--audio-swresample-o=' + opts]);
      const w = readWav(out); if (w.rate !== 48000) throw new Error('out at ' + w.rate);
      // the true tone, lined up with the output by its phase (a resampler may delay a little): fitted by least squares in the middle
      let a = 0, b = 0, aa = 0, bb = 0, ab = 0, ya = 0, yb = 0;
      const from = 4800, to = w.x.length / 2 - 4800;
      for (let i = from; i < to; i++) { const y = w.x[i * 2], s1 = Math.sin(2 * Math.PI * 1000 * i / 48000), c1 = Math.cos(2 * Math.PI * 1000 * i / 48000); aa += s1 * s1; bb += c1 * c1; ab += s1 * c1; ya += y * s1; yb += y * c1; }
      const det = aa * bb - ab * ab; a = (ya * bb - yb * ab) / det; b = (yb * aa - ya * ab) / det;
      let e = 0, p = 0;
      for (let i = from; i < to; i++) { const t = a * Math.sin(2 * Math.PI * 1000 * i / 48000) + b * Math.cos(2 * Math.PI * 1000 * i / 48000), y = w.x[i * 2]; e += (y - t) ** 2; p += t * t; }
      return 10 * Math.log10(e / p);
    };
    const swr = errOf(hifi.resamplerOpts({ soxr: false }));
    if (!(swr < -90)) throw new Error('the long libswresample filter is ' + swr.toFixed(1) + ' dB from the true tone');
    if (soxr) {
      const sx = errOf(hifi.resamplerOpts({ soxr: true }));
      if (!(sx < -110)) throw new Error('SoX\'s resampler is ' + sx.toFixed(1) + ' dB from the true tone');
      pass(`SoX's resampler: 44.1 to 48 kHz ${sx.toFixed(0)} dB from the true tone, against ${swr.toFixed(0)} dB for the long libswresample filter`);
    } else pass(`this mpv has no SoX resampler, so the long libswresample filter is used: ${swr.toFixed(0)} dB from the true tone`);
  } catch (e) { fail('the resamplers through mpv', e); }

  try {
    // a quiet 24-bit tone to 16 bits: with dither the error is noise, high-passed, about a step; without, it follows the tone
    const src = path.join(TMP, 'quiet24.wav'); pcmWav(src, 44100, 2, 997, 0.002, 24);
    const to16 = (name, opts) => { const out = path.join(TMP, name + '.wav'); mpvTo(src, out, ['--audio-format=s16', '--audio-swresample-o=' + opts]); return readWav(out); };
    const plain = to16('d-plain', hifi.SWR), dith = to16('d-tri', hifi.resamplerOpts({ soxr: false })), ref = readWav(src);
    if (plain.bits !== 16 || dith.bits !== 16) throw new Error('out at ' + plain.bits + ' and ' + dith.bits + ' bits');
    const err = w => { const e = []; for (let i = 0; i < Math.min(w.x.length, ref.x.length); i += 2) e.push((w.x[i] - ref.x[i]) * 32768); return e; };
    const stat = e => { let m = 0; for (const v of e) m += v; m /= e.length; let v2 = 0, d2 = 0; for (let i = 0; i < e.length; i++) { v2 += (e[i] - m) ** 2; if (i) d2 += (e[i] - e[i - 1]) ** 2; } return { rms: Math.sqrt(v2 / e.length), hp: d2 / v2 }; };
    const sp = stat(err(plain)), sd = stat(err(dith));
    if (!(sd.rms > 0.4 && sd.rms < 2)) throw new Error('the dither\'s noise is ' + sd.rms.toFixed(2) + ' steps');
    if (!(sd.hp > 2.4)) throw new Error('the dither\'s noise is not high-passed (' + sd.hp.toFixed(2) + ')');
    if (JSON.stringify(plain.x.slice(0, 2000)) === JSON.stringify(dith.x.slice(0, 2000))) throw new Error('the dither changed nothing');
    pass(`dither: a 24-bit song to 16 bits gets triangular high-passed noise (${sd.rms.toFixed(2)} steps, high-pass ${sd.hp.toFixed(1)} against ${sp.hp.toFixed(1)} without)`);
  } catch (e) { fail('the dither through mpv', e); }

  try {
    // DSD64: a 1 kHz tone at 0.4, as 1-bit samples (second-order sigma-delta), in a DSF file
    const fs2 = 2822400, n = fs2, bytes = Math.ceil(n / 8), blk = 4096, nb = Math.ceil(bytes / blk);
    const ch = () => { const o = Buffer.alloc(nb * blk); let i1 = 0, i2 = 0, y = 0; for (let k = 0; k < n; k++) { const x = 0.4 * Math.sin(2 * Math.PI * 1000 * k / fs2); i1 += x - y; i2 += i1 - y; const bit = i2 >= 0; y = bit ? 1 : -1; if (bit) o[k >> 3] |= 1 << (k & 7); } return o; };
    const L = ch(), R = Buffer.from(L), data = Buffer.alloc(nb * blk * 2);
    for (let b = 0; b < nb; b++) { L.copy(data, b * 2 * blk, b * blk, (b + 1) * blk); R.copy(data, (b * 2 + 1) * blk, b * blk, (b + 1) * blk); }
    const fmt = Buffer.alloc(52); fmt.write('fmt ', 0); fmt.writeBigUInt64LE(52n, 4); fmt.writeUInt32LE(1, 12); fmt.writeUInt32LE(0, 16); fmt.writeUInt32LE(2, 20); fmt.writeUInt32LE(2, 24); fmt.writeUInt32LE(fs2, 28); fmt.writeUInt32LE(1, 32); fmt.writeBigUInt64LE(BigInt(n), 36); fmt.writeUInt32LE(blk, 44);
    const dat = Buffer.alloc(12); dat.write('data', 0); dat.writeBigUInt64LE(BigInt(12 + data.length), 4);
    const head = Buffer.alloc(28); head.write('DSD ', 0); head.writeBigUInt64LE(28n, 4); head.writeBigUInt64LE(BigInt(28 + 52 + 12 + data.length), 12);
    const dsf = path.join(TMP, 'tone.dsf'); fs.writeFileSync(dsf, Buffer.concat([head, fmt, dat, data]));
    const out = path.join(TMP, 'dsd.wav'); mpvTo(dsf, out, []);
    const w = readWav(out);
    if (w.rate !== 352800) throw new Error('DSD64 came out at ' + w.rate + ' Hz, not 352.8 kHz');
    // the tone's power, and its pitch from zero crossings after a 64-sample average (DSD carries its noise far above the music)
    let p = 0, z = 0, acc = 0, prev = 0; const from = 35280, to = w.x.length / 2 - 35280, sm = [];
    for (let i = from; i < to; i++) { p += w.x[i * 2] ** 2; acc += w.x[i * 2]; sm.push(w.x[i * 2]); if (sm.length > 64) acc -= sm.shift(); const v = acc / sm.length; if (prev < 0 && v >= 0) z++; prev = v; }
    const rms = 10 * Math.log10(p / (to - from)), hz = z / ((to - from) / 352800);
    if (Math.abs(rms - (20 * Math.log10(0.4 / Math.SQRT2))) > 0.6) throw new Error('the tone came out at ' + rms.toFixed(2) + ' dB');
    if (Math.abs(hz - 1000) > 5) throw new Error('the tone came out at ' + hz.toFixed(1) + ' Hz');
    pass(`DSD: a DSF file (DSD64) plays, as PCM at 352.8 kHz, the tone at ${hz.toFixed(0)} Hz and ${rms.toFixed(1)} dB as made`);
  } catch (e) { fail('DSD through mpv', e); }

  try {
    // loudness measured ahead (main/loudness-scan.js) with this mpv: a tone of known loudness, a song with tags left alone, a broken file
    const { makeScanner } = require(path.join(ROOT, 'main/loudness-scan.js'));
    const tone = path.join(TMP, 'tone20.wav'); pcmWav(tone, 44100, 3, 1000, 0.1, 16);
    const quiet = path.join(TMP, 'tone40.wav'); pcmWav(quiet, 48000, 3, 1000, 0.01, 24);
    const tagged = path.join(TMP, 'tagged.wav'); pcmWav(tagged, 44100, 1, 500, 0.1, 16);
    const broken = path.join(TMP, 'broken.flac'); fs.writeFileSync(broken, 'not a song');
    const ud = fs.mkdtempSync(path.join(TMP, 'ud-')), news = [];
    const exe = execFileSync(IS_WIN() ? 'where' : 'which', [MPV]).toString().split(/\r?\n/)[0].trim();
    const sc = makeScanner({ getMpv: () => exe, userData: () => ud, send: (c, d) => news.push(d), tagsOf: async f => ({ rgTrack: f === tagged ? -3.2 : null, duration: 3 }) });
    sc.scan([tone, quiet, tagged, broken]);
    const t0 = Date.now(); while (sc.status().running && Date.now() - t0 < 30000) await new Promise(r => setTimeout(r, 100));
    await new Promise(r => setTimeout(r, 1700));   // kept a moment after the last
    const all = sc.all();
    if (!all[tone] || Math.abs(all[tone].lufs + 20) > 0.3) throw new Error('the tone at -20 LUFS measured ' + JSON.stringify(all[tone]));
    if (!all[quiet] || Math.abs(all[quiet].lufs + 40) > 0.3 || !(Math.abs(all[quiet].peak - 0.01) < 0.002)) throw new Error('the quiet tone measured ' + JSON.stringify(all[quiet]));
    if (all[tagged] || all[broken]) throw new Error('a song with tags or a broken file was given a loudness');
    const kept = JSON.parse(fs.readFileSync(path.join(ud, 'loudness.json'), 'utf8')).songs;
    if (!kept[tagged]?.tagged || !kept[broken]?.failed) throw new Error('the tagged and broken files were not kept as such: ' + JSON.stringify(kept).slice(0, 200));
    if (sc.scan([tone, quiet, tagged, broken]).queued !== 0) throw new Error('songs already measured were asked for again');
    if (!news.some(d => d.path === tone && d.lufs === all[tone].lufs) || !news.some(d => d.finished)) throw new Error('the page was not told: ' + JSON.stringify(news).slice(0, 200));
    pass(`loudness measured ahead by mpv: -20 LUFS as ${all[tone].lufs}, -40 as ${all[quiet].lufs}, a song with tags and a broken file left alone, nothing measured twice`);
  } catch (e) { fail('loudness measured ahead', e); }

  // v3.59.0: subtitles from the audio, with the real mpv cutting the film's
  // sound and a stand-in for whisper-cli (no model here): each piece cut at
  // 16 kHz mono from where the film is, the words moved to their place in
  // the .srt, kept ahead of the film, and what was written kept for it.
  if (!IS_WIN()) try {
    const T = require(path.join(ROOT, 'main/transcribe.js'));
    const film = path.join(TMP, 'film.wav'); wav(film, 100);
    const fake = path.join(TMP, 'whisper-cli'), log = path.join(TMP, 'whisper-calls.json');
    fs.writeFileSync(fake, `#!/usr/bin/env node
const fs = require('fs'), a = process.argv.slice(2), v = k => a[a.indexOf(k) + 1];
const w = fs.readFileSync(v('-f')), rate = w.readUInt32LE(24), ch = w.readUInt16LE(22), at = w.indexOf('data'), secs = w.readUInt32LE(at + 4) / (rate * ch * 2);   // mpv writes the longer header (WAVE_FORMAT_EXTENSIBLE), which whisper.cpp reads
const calls = fs.existsSync(${JSON.stringify(log)}) ? JSON.parse(fs.readFileSync(${JSON.stringify(log)})) : [];
calls.push({ args: a, rate, ch, secs }); fs.writeFileSync(${JSON.stringify(log)}, JSON.stringify(calls));
fs.writeFileSync(v('-of') + '.srt', '1\\n00:00:01,000 --> 00:00:03,000\\nWords ' + calls.length + '\\n\\n2\\n00:00:05,000 --> 00:00:06,000\\n[BLANK_AUDIO]\\n');
`, { mode: 0o755 });
    const events = [];
    const svc = T.makeService({ userData: TMP, mpvBin: () => 'mpv', send: (e, d) => events.push([e, d]), ua: 'test', env: { ...process.env, BM_WHISPER_CLI: fake, BM_WHISPER_MODEL: path.join(TMP, 'model.bin') } });
    const r = await svc.start({ file: film, at: 20, duration: 100, lang: 'ml', translate: true, model: 'tiny' });
    const until = async (c, ms) => { const t0 = Date.now(); while (!c() && Date.now() - t0 < ms) await new Promise(z => setTimeout(z, 100)); };
    await until(() => events.filter(e => e[0] === 'transcribe:update').length >= 3, 30000);
    svc.stop();
    const ups = events.filter(e => e[0] === 'transcribe:update').map(e => e[1]), calls = JSON.parse(fs.readFileSync(log, 'utf8'));
    const srt = fs.readFileSync(r.srt, 'utf8');
    if (ups.length < 3) throw new Error('pieces written: ' + ups.length + ' ' + JSON.stringify(events.filter(e => e[0] === 'transcribe:error')));
    if (calls[0].rate !== 16000 || calls[0].ch !== 1 || Math.abs(calls[0].secs - 30) > 0.2) throw new Error('the piece mpv cut: ' + JSON.stringify(calls[0]));
    const a0 = calls[0].args; if (a0[a0.indexOf('-l') + 1] !== 'ml' || !a0.includes('-tr') || !a0.includes('-osrt')) throw new Error('whisper was asked: ' + a0.join(' '));
    if (!/^1\n00:00:19,000 --> 00:00:21,000\nWords 1\n/.test(srt) || /BLANK/.test(srt)) throw new Error('the .srt: ' + JSON.stringify(srt.slice(0, 200)));
    if (!/00:00:49,000 --> 00:00:51,000\nWords 2/.test(srt)) throw new Error('the second piece is not 30 s on: ' + JSON.stringify(srt));
    // the same film again: what was written is kept, so it goes on from there
    const before = calls.length; events.length = 0;
    await svc.start({ file: film, at: 20, duration: 100, lang: 'ml', translate: true, model: 'tiny' });
    await until(() => events.some(e => e[0] === 'transcribe:update'), 20000); svc.stop();
    const again = JSON.parse(fs.readFileSync(log, 'utf8')).slice(before);
    const kept = fs.readFileSync(r.srt, 'utf8');
    const shown = events.find(e => e[0] === 'transcribe:update')?.[1];
    if (again.length || !shown?.kept || shown.lines !== 3 || !/Words 1\n/.test(kept)) throw new Error('the film again: ' + again.length + ' pieces cut, ' + JSON.stringify(shown));
    pass(`subtitles from the audio: mpv cuts 30 s pieces at 16 kHz mono from where the film is, the words land at their place in the .srt (${ups.length} pieces, up to ${ups[ups.length - 1].upTo} s), and the film again is shown at once from what was kept`);
  } catch (e) { fail('subtitles from the audio', e); }

  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
  const bad = results.filter(r => !r).length;
  console.log(`\n${results.length - bad}/${results.length} checks passed.\n`);
  process.exit(bad ? 1 : 0);
}

main().catch(e => { console.error(e); process.exit(1); });
