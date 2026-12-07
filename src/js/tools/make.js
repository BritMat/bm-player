/**
 * The Tools tab's makers (v3.67.0): QR codes (qrcode-generator, MIT),
 * Code 128 barcodes, passwords and passphrases (the EFF's word list, CC BY
 * 3.0 US), and two-factor codes. Everything random comes from the
 * computer's own secure source (crypto.getRandomValues).
 */
import { h, field, row, input, select, check, buttons, status, copy, save, canvasBlob, area } from './ui.js';

const qrlib = () => import('../../vendor/qrcode-generator/qrcode.mjs').then(m => m.default);
const words = () => import('../../vendor/eff-wordlist/eff-large.js').then(m => m.default);

/** A Wi-Fi network as the text phones read from a QR code. */
export function wifiText ({ ssid, pass = '', sec = 'WPA', hidden = false }) {
  const e = s => String(s).replace(/([\\;,:"])/g, '\\$1');
  return `WIFI:T:${sec === 'none' ? 'nopass' : sec};S:${e(ssid)};${sec === 'none' ? '' : 'P:' + e(pass) + ';'}${hidden ? 'H:true;' : ''};`;
}
/** A QR code as modules: { n, dark(r, c) }. */
export async function qrModules (text, ecc = 'M') {
  const qrcode = await qrlib(); qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];
  const q = qrcode(0, ecc); q.addData(text, 'Byte'); q.make();
  return { n: q.getModuleCount(), dark: (r, c) => q.isDark(r, c) };
}
const svgOf = (m, fg, bg, margin) => {
  const n = m.n + margin * 2; let d = '';
  for (let r = 0; r < m.n; r++) for (let c = 0; c < m.n; c++) if (m.dark(r, c)) d += `M${c + margin} ${r + margin}h1v1h-1z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges"><rect width="${n}" height="${n}" fill="${bg}"/><path d="${d}" fill="${fg}"/></svg>`;
};

export function qr (p, ctx) {
  const kind = select([['text', 'A link or some text'], ['wifi', 'A Wi-Fi network']], 'text'), text = area('https://', { rows: 3, mono: false });
  const ssid = input('', { placeholder: 'The network\'s name' }), pass = input('', { placeholder: 'Its password' }), sec = select([['WPA', 'WPA or WPA2 or WPA3'], ['WEP', 'WEP (old)'], ['none', 'None']], 'WPA'), hid = check('The network is hidden');
  const ecc = select([['L', 'Low (smallest)'], ['M', 'Medium'], ['Q', 'High'], ['H', 'Highest (survives a logo or damage)']], 'M'), fg = input('#000000', { type: 'color' }), bg = input('#ffffff', { type: 'color' });
  const view = h('div', { class: 'tl-qr' }), say = status(); let svg = '', mods = null;
  const wifi = h('div', {}, row(field('Network', ssid), field('Password', pass)), row(field('Security', sec), h('div', { class: 'tl-field' }, hid)));
  const run = async () => {
    text.parentElement.hidden = kind.value !== 'text'; wifi.hidden = kind.value !== 'wifi';
    const t = kind.value === 'wifi' ? wifiText({ ssid: ssid.value, pass: pass.value, sec: sec.value, hidden: hid.input.checked }) : text.value;
    if (!t.trim() || (kind.value === 'wifi' && !ssid.value)) { view.innerHTML = ''; say.say(''); return; }
    try { mods = await qrModules(t, ecc.value); svg = svgOf(mods, fg.value, bg.value, 4); view.innerHTML = svg; say.say(mods.n + ' × ' + mods.n + ' squares.' + (fg.value.toLowerCase() === bg.value.toLowerCase() ? ' The two colours are the same: nothing can read it.' : ''), ''); }
    catch (e) { view.innerHTML = ''; say.say('Too much for one QR code. Shorten it, or choose a lower level.', 'bad'); }
  };
  const png = async () => { if (!mods) return; const k = Math.max(4, Math.floor(1024 / (mods.n + 8))), n = (mods.n + 8) * k, c = document.createElement('canvas'); c.width = c.height = n; const g = c.getContext('2d'); g.fillStyle = bg.value; g.fillRect(0, 0, n, n); g.fillStyle = fg.value; for (let r = 0; r < mods.n; r++) for (let cc = 0; cc < mods.n; cc++) if (mods.dark(r, cc)) g.fillRect((cc + 4) * k, (r + 4) * k, k, k); await save('qr code.png', await canvasBlob(c), ctx); };
  for (const e of [kind, text, ssid, pass, sec, hid.input, ecc, fg, bg]) { e.addEventListener('input', run); e.addEventListener('change', run); }
  p.append(field('For', kind), field('Text', text), wifi, row(field('Strength', ecc), field('Squares', fg), field('Background', bg)), view, say, buttons(['Save PNG', png, { primary: true }], ['Save SVG', () => svg && save('qr code.svg', svg, ctx)]));
  run();
}

// Code 128: each value's bars and spaces, in modules (each 11 wide, the stop 13)
export const C128 = ['212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213', '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132', '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211', '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313', '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331', '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111', '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214', '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111', '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141', '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141', '114131', '311141', '411131', '211412', '211214', '211232', '2331112'];
/** Text as Code 128 values (set B, or set C for an even run of digits), with its check value and stop. Exported for the checks. */
export function code128 (text) {
  if (![...text].every(c => c.charCodeAt(0) >= 32 && c.charCodeAt(0) <= 126)) throw new Error('only letters, digits and the usual signs (no accents) go in a Code 128');
  const vals = [];
  if (/^\d+$/.test(text) && text.length % 2 === 0 && text.length >= 4) { vals.push(105); for (let i = 0; i < text.length; i += 2) vals.push(+text.slice(i, i + 2)); }
  else { vals.push(104); for (const c of text) vals.push(c.charCodeAt(0) - 32); }
  let sum = vals[0]; for (let i = 1; i < vals.length; i++) sum += vals[i] * i;
  vals.push(sum % 103, 106);
  return vals;
}
export function barcode (p, ctx) {
  const text = input('BM-PLAYER-2026'), h2 = select([['60', 'Short'], ['100', 'Medium'], ['160', 'Tall']], '100'), words = check('The text under it', true);
  const view = h('div', { class: 'tl-qr' }), say = status(); let svg = '';
  const run = () => {
    try {
      const vals = code128(text.value); let x = 10, rects = '';
      for (const v of vals) [...C128[v]].forEach((w, i) => { if (i % 2 === 0) rects += `<rect x="${x}" y="10" width="${w}" height="${h2.value}"/>`; x += +w; });
      const W = x + 10, H = +h2.value + (words.input.checked ? 34 : 20);
      svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W * 3}" height="${H * 3}" shape-rendering="crispEdges"><rect width="${W}" height="${H}" fill="#fff"/><g fill="#000">${rects}</g>${words.input.checked ? `<text x="${W / 2}" y="${+h2.value + 27}" font-family="monospace" font-size="12" text-anchor="middle">${text.value.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))}</text>` : ''}</svg>`;
      view.innerHTML = svg; say.say('');
    } catch (e) { view.innerHTML = ''; say.say(e.message, 'bad'); }
  };
  for (const e of [text, h2, words.input]) { e.addEventListener('input', run); e.addEventListener('change', run); }
  const png = async () => { if (!svg) return; const img = new Image(); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); await img.decode(); const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; c.getContext('2d').drawImage(img, 0, 0); await save('barcode.png', await canvasBlob(c), ctx); };
  p.append(field('Text', text), row(field('Height', h2), h('div', { class: 'tl-field' }, words)), view, say, buttons(['Save PNG', png, { primary: true }], ['Save SVG', () => svg && save('barcode.svg', svg, ctx)]));
  run();
}

/** A random whole number below n, without bias. */
export function randBelow (n) { const lim = Math.floor(0x100000000 / n) * n, b = new Uint32Array(1); let v; do { crypto.getRandomValues(b); v = b[0]; } while (v >= lim); return v % n; }
export function makePassword (len, { upper = true, lower = true, digits = true, symbols = true, plain = false } = {}) {
  let sets = [lower && 'abcdefghijklmnopqrstuvwxyz', upper && 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', digits && '0123456789', symbols && '!@#$%^&*()-_=+[]{};:,.?/~'].filter(Boolean);
  if (plain) sets = sets.map(s => s.replace(/[Il1O0o]/g, ''));
  if (!sets.length) return '';
  const all = sets.join(''), out = sets.map(s => s[randBelow(s.length)]);
  while (out.length < len) out.push(all[randBelow(all.length)]);
  for (let i = out.length - 1; i > 0; i--) { const j = randBelow(i + 1); [out[i], out[j]] = [out[j], out[i]]; }
  return out.slice(0, len).join('');
}
export function password (p, ctx) {
  const kind = select([['password', 'A password'], ['phrase', 'A passphrase (words)'], ['key', 'A key (for programs)']], 'password');
  const len = input('20', { type: 'range', min: 8, max: 64, step: 1 }), lv = h('span', { class: 'tl-val', text: '20' });
  const o = { upper: check('Capitals', true), lower: check('Small letters', true), digits: check('Digits', true), symbols: check('Signs', true), plain: check('No look-alikes (I l 1 O 0)') };
  const n = input('5', { type: 'range', min: 3, max: 10, step: 1 }), nv = h('span', { class: 'tl-val', text: '5' }), sep = select([['-', 'Hyphens'], [' ', 'Spaces'], ['.', 'Dots'], ['', 'Nothing']], '-'), cap = check('Capital at the start of each word'), num = check('A digit on the end');
  const fmt = select([['hex', 'Hexadecimal, 32 bytes'], ['b64', 'Base64 URL, 32 bytes']], 'hex');
  const out = h('input', { class: 'tl-in tl-big mono', readonly: true }), say = status();
  const pw = h('div', {}, field('Length', h('div', { class: 'tl-range' }, len, lv)), h('div', { class: 'tl-flags' }, Object.values(o)));
  const ph = h('div', {}, field('Words', h('div', { class: 'tl-range' }, n, nv)), row(field('Between them', sep), h('div', { class: 'tl-field' }, cap, num)));
  const ky = h('div', {}, field('Kind', fmt));
  const run = async () => {
    pw.hidden = kind.value !== 'password'; ph.hidden = kind.value !== 'phrase'; ky.hidden = kind.value !== 'key'; lv.textContent = len.value; nv.textContent = n.value;
    let v = '', bits = 0;
    if (kind.value === 'password') {
      const opt = Object.fromEntries(Object.entries(o).map(([k, c]) => [k, c.input.checked])); v = makePassword(+len.value, opt);
      const pool = [opt.lower && 26, opt.upper && 26, opt.digits && 10, opt.symbols && 25].filter(Boolean).reduce((a, b) => a + b, 0) - (opt.plain ? 6 : 0); bits = pool ? +len.value * Math.log2(pool) : 0;
    } else if (kind.value === 'phrase') {
      const W = await words(), list = Array.from({ length: +n.value }, () => W[randBelow(W.length)]).map(w => cap.input.checked ? w[0].toUpperCase() + w.slice(1) : w);
      v = list.join(sep.value) + (num.input.checked ? sep.value + randBelow(10) : ''); bits = +n.value * Math.log2(W.length) + (num.input.checked ? Math.log2(10) : 0);
    } else {
      const b = crypto.getRandomValues(new Uint8Array(32)); v = fmt.value === 'hex' ? [...b].map(x => x.toString(16).padStart(2, '0')).join('') : btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); bits = 256;
    }
    out.value = v;
    say.say(Math.round(bits) + ' bits of chance. ' + (bits >= 100 ? 'Far beyond guessing.' : bits >= 70 ? 'Strong.' : bits >= 50 ? 'Fair: longer is better.' : 'Weak: make it longer.'), bits >= 70 ? 'ok' : bits >= 50 ? '' : 'bad');
  };
  for (const e of [kind, len, n, sep, fmt, cap.input, num.input, ...Object.values(o).map(c => c.input)]) { e.addEventListener('input', run); e.addEventListener('change', run); }
  p.append(field('Make', kind), pw, ph, ky, out, say, buttons(['Make another', run, { primary: true }], ['Copy', () => copy(out.value, ctx)]), h('p', { class: 'tl-note', text: 'Made on this computer and never kept. Passphrases come from the EFF\'s list of 7776 words.' }));
  run();
}

/** Base32 (RFC 4648) to bytes. */
export function base32 (s) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; s = String(s).toUpperCase().replace(/[\s=-]/g, '');
  const out = []; let bits = 0, v = 0;
  for (const c of s) { const i = A.indexOf(c); if (i < 0) throw new Error('"' + c + '" is not in a Base32 secret'); v = (v << 5) | i; bits += 5; if (bits >= 8) { out.push((v >>> (bits - 8)) & 255); bits -= 8; } }
  return new Uint8Array(out);
}
/** The TOTP code for a secret at a time (RFC 6238). Exported for the checks. */
export async function totpAt (secret, t = Date.now(), { digits = 6, period = 30, alg = 'SHA-1' } = {}) {
  const key = await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: alg }, false, ['sign']);
  const ctr = Math.floor(t / 1000 / period), msg = new Uint8Array(8); let c = ctr; for (let i = 7; i >= 0; i--) { msg[i] = c & 255; c = Math.floor(c / 256); }
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, msg)), o = mac[mac.length - 1] & 15;
  const bin = ((mac[o] & 127) << 24) | (mac[o + 1] << 16) | (mac[o + 2] << 8) | mac[o + 3];
  return String(bin % 10 ** digits).padStart(digits, '0');
}
export function totp (p, ctx) {
  const sec = input('', { placeholder: 'The secret (Base32), or an otpauth:// address' }), digits = select([['6', '6 digits'], ['8', '8 digits']], '6'), alg = select([['SHA-1', 'SHA-1 (usual)'], ['SHA-256', 'SHA-256'], ['SHA-512', 'SHA-512']], 'SHA-1'), period = select([['30', '30 seconds'], ['60', '60 seconds']], '30');
  const code = h('div', { class: 'tl-code-big' }), left = h('div', { class: 'tl-bar' }, h('i')), say = status();
  let iv = 0;
  const run = async () => {
    let s = sec.value.trim();
    if (/^otpauth:/i.test(s)) { try { const u = new URL(s), q = u.searchParams; s = q.get('secret') || ''; if (q.get('digits')) digits.value = q.get('digits'); if (q.get('period')) period.value = q.get('period'); if (q.get('algorithm')) alg.value = q.get('algorithm').toUpperCase().replace('SHA', 'SHA-').replace('--', '-'); say.say('For ' + decodeURIComponent(u.pathname.replace(/^\/+totp\//i, '').replace(/^\/+/, '')) + '.'); } catch (_) {} }
    if (!s) { code.textContent = ''; return; }
    try { const k = base32(s), c = await totpAt(k, Date.now(), { digits: +digits.value, period: +period.value, alg: alg.value }); code.textContent = c.replace(/(\d{3})(?=\d)/g, '$1 '); left.firstChild.style.width = (100 - (Date.now() / 1000 % +period.value) / +period.value * 100) + '%'; }
    catch (e) { code.textContent = ''; say.say(e.message, 'bad'); }
  };
  for (const e of [sec, digits, alg, period]) e.addEventListener('input', run);
  iv = setInterval(run, 1000);
  p.append(field('Secret', sec), row(field('Digits', digits), field('Kind', alg), field('Changes every', period)), code, left, say, buttons(['Copy the code', () => copy(code.textContent.replace(/\s/g, ''), ctx)]), h('p', { class: 'tl-note', text: 'The secret stays here and is forgotten when you leave this tool. Your authenticator app is still the place to keep it.' }));
  run();
  return () => clearInterval(iv);
}
