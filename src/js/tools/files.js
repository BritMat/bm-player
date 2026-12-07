/**
 * The Tools tab's file tools (v3.67.0): checksums, ZIP files, locking a
 * file with a password, what kind a file is, and its bytes.
 *
 * ZIP files are written and read here with the browser's own deflate
 * (CompressionStream), no library. A locked file is AES-256-GCM with a key
 * made from the password by PBKDF2 (SHA-256, 600 000 rounds), the file's
 * name inside it. The password is never kept.
 */
import { h, field, row, input, area, select, buttons, drop, status, fmtBytes, save, saveMany, baseName, copy, facts } from './ui.js';

// ── checksums ──────────────────────────────────────────────────────
/** MD5 of bytes, as hex. Exported for the checks. */
export function md5 (bytes) {
  const K = new Uint32Array(64), S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0;
  const n = bytes.length, total = ((n + 8) >>> 6) + 1, M = new Uint32Array(total * 16);
  for (let i = 0; i < n; i++) M[i >> 2] |= bytes[i] << ((i % 4) * 8);
  M[n >> 2] |= 0x80 << ((n % 4) * 8);
  M[total * 16 - 2] = (n * 8) >>> 0; M[total * 16 - 1] = Math.floor(n / 0x20000000);
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  for (let ch = 0; ch < total; ch++) {
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F, g;
      if (i < 16) { F = (B & C) | (~B & D); g = i; } else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; } else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; } else { F = C ^ (B | ~D); g = (7 * i) % 16; }
      F = (F + A + K[i] + M[ch * 16 + g]) >>> 0; A = D; D = C; C = B;
      const s = S[(i >> 4) * 4 + (i % 4)]; B = (B + ((F << s) | (F >>> (32 - s)))) >>> 0;
    }
    a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + C) >>> 0; d0 = (d0 + D) >>> 0;
  }
  return [a0, b0, c0, d0].map(v => [0, 8, 16, 24].map(s => ((v >>> s) & 255).toString(16).padStart(2, '0')).join('')).join('');
}
const toHex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
export async function sums (bytes) {
  const out = {};
  for (const [k, alg] of [['SHA-256', 'SHA-256'], ['SHA-1', 'SHA-1'], ['SHA-512', 'SHA-512']]) out[k] = toHex(await crypto.subtle.digest(alg, bytes));
  out.MD5 = md5(bytes);
  return out;
}
export function hash (p, ctx) {
  const mode = select([['file', 'A file'], ['text', 'Some text']], 'file'), txt = area('', { rows: 4, placeholder: 'Text to check' }), known = input('', { placeholder: 'A checksum you were given, to compare' });
  const out = h('div', { class: 'tl-sums' }), say = status();
  let last = null;
  const show = async bytes => {
    say.say('Working it out…');
    last = await sums(bytes); out.innerHTML = '';
    for (const [k, v] of Object.entries(last)) out.append(h('div', { class: 'tl-sum' }, h('b', { text: k }), h('code', { text: v }), h('button', { type: 'button', class: 'gm-x', title: 'Copy', 'aria-label': 'Copy ' + k, onclick: () => copy(v, ctx), text: '⧉' })));
    say.say(''); compare();
  };
  const compare = () => {
    const k = known.value.trim().toLowerCase().replace(/\s/g, ''); if (!k || !last) return;
    const hit = Object.entries(last).find(([, v]) => v === k);
    say.say(hit ? 'It matches the ' + hit[0] + '. The file is the one it should be.' : 'It does not match any of these. The file is not the same.', hit ? 'ok' : 'bad');
  };
  const zone = drop({ label: 'Drop a file here', onFiles: async ([f]) => { if (f.size > 2 * 1073741824) { say.say('Files over 2 GB are too big for here.', 'bad'); return; } await show(new Uint8Array(await f.arrayBuffer())); } });
  const sync = () => { zone.hidden = mode.value !== 'file'; txt.parentElement.hidden = mode.value !== 'text'; };
  txt.oninput = () => show(new TextEncoder().encode(txt.value));
  known.oninput = compare;
  p.append(field('Of', mode), zone, field('Text', txt), field('Compare with', known), say, out);
  mode.onchange = sync; sync();
}

// ── ZIP ────────────────────────────────────────────────────────────
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export const crc32 = b => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const stream = (bytes, how, kind) => new Response(new Blob([bytes]).stream().pipeThrough(new (kind === 'in' ? CompressionStream : DecompressionStream)(how))).arrayBuffer().then(b => new Uint8Array(b));
const dos = d => { d = new Date(d || Date.now()); return { time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date: ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() }; };
/** A .zip of [{ name, data, date }]. Exported for the checks. */
export async function makeZip (files) {
  const enc = new TextEncoder(), parts = [], central = []; let off = 0;
  for (const f of files) {
    const name = enc.encode(f.name.replace(/\\/g, '/')), data = f.data, crc = crc32(data), { time, date } = dos(f.date);
    let packed = await stream(data, 'deflate-raw', 'in'), method = 8;
    if (packed.length >= data.length) { packed = data; method = 0; }
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, method, true); lh.setUint16(10, time, true); lh.setUint16(12, date, true);
    lh.setUint32(14, crc, true); lh.setUint32(18, packed.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, name.length, true);
    parts.push(new Uint8Array(lh.buffer), name, packed);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, method, true); ch.setUint16(12, time, true); ch.setUint16(14, date, true);
    ch.setUint32(16, crc, true); ch.setUint32(20, packed.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, name.length, true); ch.setUint32(42, off, true);
    central.push(new Uint8Array(ch.buffer), name);
    off += 30 + name.length + packed.length;
    if (off > 0xfffffff0) throw new Error('over 4 GB: too big for a ZIP made here');
  }
  const cdSize = central.reduce((a, x) => a + x.length, 0), end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, cdSize, true); end.setUint32(16, off, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)]);
}
/** What is in a .zip: [{ name, size, packed, method, date, read() }]. Exported for the checks. */
export function readZip (b) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let e = -1; for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (v.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('this is not a ZIP file');
  const n = v.getUint16(e + 10, true); let o = v.getUint32(e + 16, true); const out = [], dec = new TextDecoder();
  for (let i = 0; i < n; i++) {
    if (v.getUint32(o, true) !== 0x02014b50) throw new Error('this ZIP is damaged');
    const method = v.getUint16(o + 10, true), time = v.getUint16(o + 12, true), date = v.getUint16(o + 14, true), crc = v.getUint32(o + 16, true), packed = v.getUint32(o + 20, true), size = v.getUint32(o + 24, true);
    const nl = v.getUint16(o + 28, true), xl = v.getUint16(o + 30, true), cl = v.getUint16(o + 32, true), lo = v.getUint32(o + 42, true), flags = v.getUint16(o + 8, true);
    const name = dec.decode(b.subarray(o + 46, o + 46 + nl));
    const d = new Date(1980 + (date >> 9), ((date >> 5) & 15) - 1, date & 31, time >> 11, (time >> 5) & 63, (time & 31) * 2);
    out.push({ name, size, packed, method, date: d, folder: name.endsWith('/'), locked: !!(flags & 1), read: async () => {
      const start = lo + 30 + v.getUint16(lo + 26, true) + v.getUint16(lo + 28, true), raw = b.subarray(start, start + packed);
      if (flags & 1) throw new Error(name + ' is locked with a password');
      const data = method === 0 ? raw : method === 8 ? await stream(raw, 'deflate-raw', 'out') : null;
      if (!data) throw new Error(name + ' is packed in a way not handled here');
      if (crc32(data) !== crc) throw new Error(name + ' is damaged (its checksum is wrong)');
      return data;
    } });
    o += 46 + nl + xl + cl;
  }
  return out;
}
export function zipMake (p, ctx) {
  const list = h('ol', { class: 'tl-list' }), name = input('files'), say = status(); let files = [];
  p.append(drop({ multiple: true, label: 'Drop files here', onFiles: fs => { files = files.concat(fs); list.innerHTML = ''; for (const f of files) list.append(h('li', { text: f.name + ' · ' + fmtBytes(f.size) })); } }), list, field('Name of the ZIP', name), say,
    buttons(['Make the ZIP and save', async () => {
      if (!files.length) return;
      say.say('Packing…');
      try {
        const zip = await makeZip(await Promise.all(files.map(async f => ({ name: f.name, data: new Uint8Array(await f.arrayBuffer()), date: f.lastModified }))));
        const all = files.reduce((a, f) => a + f.size, 0);
        say.say(files.length + ' files, ' + fmtBytes(all) + ' packed to ' + fmtBytes(zip.size) + '.', 'ok');
        await save((name.value.trim() || 'files').replace(/\.zip$/i, '') + '.zip', zip, ctx);
      } catch (e) { say.say(e.message, 'bad'); }
    }, { primary: true }], ['Start again', () => { files = []; list.innerHTML = ''; }]));
}
export function zipOpen (p, ctx) {
  const list = h('div', { class: 'tl-table' }), say = status(); let entries = [], zipName = 'zip';
  p.append(drop({ accept: '.zip,application/zip', label: 'Drop a ZIP file here', onFiles: async ([f]) => {
    list.innerHTML = ''; zipName = baseName(f.name);
    try {
      entries = readZip(new Uint8Array(await f.arrayBuffer())).filter(e => !e.folder);
      for (const e of entries) list.append(h('div', { class: 'tl-tr' }, h('span', { text: e.name }), h('span', { text: fmtBytes(e.size) }), h('button', { type: 'button', class: 'dash-action-btn st-quiet', text: 'Save', onclick: async () => { try { await save(e.name.split('/').pop(), await e.read(), ctx); } catch (er) { say.say(er.message, 'bad'); } } })));
      say.say(entries.length + ' files, ' + fmtBytes(entries.reduce((a, e) => a + e.size, 0)) + ' unpacked.', 'ok');
    } catch (e) { say.say(e.message, 'bad'); }
  } }), say, list, buttons(['Save them all', async () => { if (!entries.length) return; try { await saveMany(await Promise.all(entries.map(async e => ({ name: e.name.split('/').pop(), data: await e.read() }))), ctx); } catch (e) { say.say(e.message, 'bad'); } }, { primary: true }]));
}

// ── locking a file with a password ─────────────────────────────────
const MAGIC = new TextEncoder().encode('BMLOCK1\0');
async function keyFrom (pass, salt) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
/** A locked file: BMLOCK1, salt, iv, then the name and the bytes, sealed. Exported for the checks. */
export async function lock (name, data, pass) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12)), n = new TextEncoder().encode(name);
  const plain = new Uint8Array(2 + n.length + data.length); new DataView(plain.buffer).setUint16(0, n.length, true); plain.set(n, 2); plain.set(data, 2 + n.length);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyFrom(pass, salt), plain));
  const out = new Uint8Array(8 + 16 + 12 + sealed.length); out.set(MAGIC); out.set(salt, 8); out.set(iv, 24); out.set(sealed, 36);
  return out;
}
export async function unlock (bytes, pass) {
  if (MAGIC.some((v, i) => bytes[i] !== v)) throw new Error('this file was not locked by BM Player');
  let plain;
  try { plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(24, 36) }, await keyFrom(pass, bytes.subarray(8, 24)), bytes.subarray(36))); }
  catch (_) { throw new Error('the password is not the right one, or the file was changed'); }
  const nl = new DataView(plain.buffer).getUint16(0, true);
  return { name: new TextDecoder().decode(plain.subarray(2, 2 + nl)), data: plain.subarray(2 + nl) };
}
export function encrypt (p, ctx) {
  const pass = input('', { type: 'password', placeholder: 'A password you will remember' }), again = input('', { type: 'password', placeholder: 'The same again' }), say = status(); let file = null;
  const go = h('button', { type: 'button', class: 'dash-action-btn tl-primary', text: 'Lock and save' });
  p.append(drop({ label: 'Drop a file to lock, or a .bmlock file to unlock', onFiles: async ([f]) => {
    file = f; const head = new Uint8Array(await f.slice(0, 8).arrayBuffer()), locked = MAGIC.every((v, i) => head[i] === v);
    go.textContent = locked ? 'Unlock and save' : 'Lock and save'; again.parentElement.hidden = locked; file.locked = locked; say.say(locked ? 'This one is locked. Type its password.' : '');
  } }), row(field('Password', pass), field('Password again', again)), h('div', { class: 'tl-btns' }, go), say,
    h('p', { class: 'tl-note', text: 'AES-256 with your password. If the password is lost, nobody can open the file again, not even with this app.' }));
  go.onclick = async () => {
    if (!file) return;
    if (pass.value.length < 8) { say.say('Use a password of 8 characters or more.', 'bad'); return; }
    say.say('Working…');
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (file.locked) { const r = await unlock(bytes, pass.value); say.say('Unlocked: ' + r.name + '.', 'ok'); await save(r.name, r.data, ctx); }
      else { if (pass.value !== again.value) { say.say('The two passwords are not the same.', 'bad'); return; } const out = await lock(file.name, bytes, pass.value); say.say('Locked.', 'ok'); await save(file.name + '.bmlock', out, ctx); }
    } catch (e) { say.say(e.message, 'bad'); }
  };
}

// ── what a file is ─────────────────────────────────────────────────
const SIGS = [
  ['89504e47', 'PNG image', 'image/png'], ['ffd8ff', 'JPEG image', 'image/jpeg'], ['47494638', 'GIF image', 'image/gif'], ['52494646????????57454250', 'WebP image', 'image/webp'],
  ['424d', 'BMP image', 'image/bmp'], ['49492a00', 'TIFF image', 'image/tiff'], ['4d4d002a', 'TIFF image', 'image/tiff'], ['00000100', 'Icon (ICO)', 'image/x-icon'],
  ['????????6674797068656963', 'HEIC image', 'image/heic'], ['????????6674797061766966', 'AVIF image', 'image/avif'], ['????????66747970', 'MP4 or QuickTime video, or M4A sound', 'video/mp4'],
  ['1a45dfa3', 'Matroska (MKV) or WebM video', 'video/x-matroska'], ['52494646????????41564920', 'AVI video', 'video/x-msvideo'], ['3026b2758e66cf11', 'Windows Media (WMV/WMA)', 'video/x-ms-wmv'],
  ['494433', 'MP3 sound (with ID3 tags)', 'audio/mpeg'], ['fffb', 'MP3 sound', 'audio/mpeg'], ['fff3', 'MP3 sound', 'audio/mpeg'], ['664c6143', 'FLAC sound', 'audio/flac'], ['4f676753', 'Ogg (Vorbis or Opus sound)', 'audio/ogg'],
  ['52494646????????57415645', 'WAV sound', 'audio/wav'], ['44534420', 'DSD sound (DSF)', 'audio/dsf'], ['464f524d????????41494646', 'AIFF sound', 'audio/aiff'],
  ['25504446', 'PDF document', 'application/pdf'], ['504b0304', 'ZIP archive (also .docx, .xlsx, .epub, .apk, .jar)', 'application/zip'], ['526172211a07', 'RAR archive', 'application/vnd.rar'],
  ['377abcaf271c', '7-Zip archive', 'application/x-7z-compressed'], ['1f8b', 'Gzip archive', 'application/gzip'], ['fd377a585a00', 'XZ archive', 'application/x-xz'], ['4d5a', 'Windows program (EXE or DLL)', 'application/vnd.microsoft.portable-executable'],
  ['7f454c46', 'Linux program (ELF)', 'application/x-elf'], ['cafebabe', 'Java class, or a Mac program', 'application/java-vm'], ['d0cf11e0a1b11ae1', 'Old Office document (.doc, .xls, .ppt)', 'application/x-ole-storage'],
  ['53514c69746520666f726d6174203300', 'SQLite database', 'application/vnd.sqlite3'], ['774f4646', 'Web font (WOFF)', 'font/woff'], ['774f4632', 'Web font (WOFF2)', 'font/woff2'], ['00010000', 'TrueType font', 'font/ttf'], ['4f54544f', 'OpenType font', 'font/otf'],
  ['424d4c4f434b3100', 'A file locked by BM Player', 'application/octet-stream'], ['3c3f786d6c', 'XML document', 'application/xml'], ['3c737667', 'SVG image', 'image/svg+xml'], ['7b', 'Text, perhaps JSON', 'application/json'], ['efbbbf', 'Text (UTF-8 with a BOM)', 'text/plain'],
];
/** What a file is from its first bytes: { name, mime } or null. Exported for the checks. */
export function kindOf (b) {
  const hx = toHex(b.subarray(0, 32));
  for (const [sig, name, mime] of SIGS) { let ok = true; for (let i = 0; i < sig.length; i += 2) { if (sig[i] === '?') continue; if (hx.slice(i, i + 2) !== sig.slice(i, i + 2)) { ok = false; break; } } if (ok && hx.length >= sig.length) return { name, mime }; }
  const t = b.subarray(0, 512); if (t.length && t.every(x => x === 9 || x === 10 || x === 13 || (x >= 32 && x < 127) || x >= 0x80)) return { name: 'Plain text', mime: 'text/plain' };
  return null;
}
export function fileInfo (p, ctx) {
  const out = h('div');
  p.append(drop({ label: 'Drop any file here', onFiles: async ([f]) => {
    const b = new Uint8Array(await f.slice(0, 4096).arrayBuffer()), k = kindOf(b), ext = (f.name.match(/\.([^.]+)$/) || [])[1]?.toLowerCase() || '';
    out.innerHTML = '';
    out.append(facts([['Name', f.name], ['Size', fmtBytes(f.size) + (f.size >= 1024 ? ' (' + f.size.toLocaleString() + ' bytes)' : '')], ['What it is', k ? k.name : 'Not one this app knows'], ['Its type', k ? k.mime : (f.type || 'not known')],
      ['Changed', f.lastModified ? new Date(f.lastModified).toLocaleString() : 'not known'], ['First bytes', toHex(b.subarray(0, 16)).replace(/(..)/g, '$1 ').trim()]]));
    if (k && ext && !k.name.toLowerCase().includes(ext) && !(k.mime || '').includes(ext)) out.append(h('p', { class: 'tl-status', text: 'Its name ends in .' + ext + ', but its bytes say it is: ' + k.name + '.' }));
  } }), out);
}

export function hex (p, ctx) {
  const pre = h('pre', { class: 'tl-hex' }), at = input('0', { type: 'number', min: 0, step: 16 }), say = status(); let file = null;
  const show = async () => {
    if (!file) return;
    const start = Math.max(0, Math.floor((+at.value || 0) / 16) * 16), b = new Uint8Array(await file.slice(start, start + 4096).arrayBuffer());
    const lines = [];
    for (let o = 0; o < b.length; o += 16) {
      const row = b.subarray(o, o + 16);
      lines.push((start + o).toString(16).padStart(8, '0') + '  ' + [...row].map(x => x.toString(16).padStart(2, '0')).join(' ').padEnd(47) + '  ' + [...row].map(x => x >= 32 && x < 127 ? String.fromCharCode(x) : '.').join(''));
    }
    pre.textContent = lines.join('\n');
    say.say('Bytes ' + start.toLocaleString() + ' to ' + (start + b.length).toLocaleString() + ' of ' + file.size.toLocaleString() + '.');
  };
  at.oninput = show;
  p.append(drop({ label: 'Drop any file here', onFiles: ([f]) => { file = f; at.value = 0; show(); } }), row(field('From byte', at), h('div', { class: 'tl-btns' }, h('button', { type: 'button', class: 'dash-action-btn st-quiet', text: 'Back 4 KB', onclick: () => { at.value = Math.max(0, +at.value - 4096); show(); } }), h('button', { type: 'button', class: 'dash-action-btn st-quiet', text: 'On 4 KB', onclick: () => { at.value = +at.value + 4096; show(); } }))), say, pre);
}
