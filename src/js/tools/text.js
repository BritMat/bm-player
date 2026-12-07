/**
 * The Tools tab's text and code tools (v3.67.0). Everything is worked out
 * as you type, in the page. The helpers are exported for the checks.
 */
import { h, esc, field, row, input, area, select, check, buttons, drop, status, save, copy, textOut, facts, fmtBytes, baseName } from './ui.js';

const yaml = () => import('../../vendor/js-yaml/js-yaml.mjs');
const live = (els, fn) => { for (const e of els) e.addEventListener('input', fn); for (const e of els) e.addEventListener('change', fn); fn(); };

// ── JSON, CSV, YAML ────────────────────────────────────────────────
/** Where a JSON error is: "line 3, column 7", from the parser's message. */
function jsonWhere (src, msg) {
  const m = /position (\d+)/.exec(msg) || /at (\d+)/.exec(msg); if (!m) { const lc = /line (\d+) column (\d+)/.exec(msg); return lc ? `line ${lc[1]}, column ${lc[2]}` : ''; }
  const pos = +m[1], before = src.slice(0, pos).split('\n'); return `line ${before.length}, column ${before[before.length - 1].length + 1}`;
}
const sortKeys = v => Array.isArray(v) ? v.map(sortKeys) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sortKeys(v[k])])) : v;
/** CSV text as rows of cells (RFC 4180, quotes and all). sep: ',' ';' '\t', or found from the first line. */
export function parseCsv (text, sep = null) {
  text = String(text).replace(/^﻿/, '');
  if (!sep) { const first = text.split('\n')[0]; sep = [',', ';', '\t', '|'].sort((a, b) => first.split(b).length - first.split(a).length)[0]; }
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"' && cell === '') q = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.length > 1 || r[0] !== '');
}
const typed = s => s === '' ? '' : /^-?\d+(\.\d+)?$/.test(s) && !/^-?0\d/.test(s) ? +s : s === 'true' ? true : s === 'false' ? false : s === 'null' ? null : s;
export function csvToJson (text, { header = true, types = true, sep = null } = {}) {
  const rows = parseCsv(text, sep); if (!rows.length) return [];
  const conv = types ? typed : x => x;
  if (!header) return rows.map(r => r.map(conv));
  const keys = rows[0].map((k, i) => k.trim() || 'column ' + (i + 1));
  return rows.slice(1).map(r => Object.fromEntries(keys.map((k, i) => [k, conv(r[i] ?? '')])));
}
export function jsonToCsv (data, sep = ',') {
  const list = Array.isArray(data) ? data : [data];
  const keys = [...new Set(list.flatMap(o => o && typeof o === 'object' && !Array.isArray(o) ? Object.keys(o) : []))];
  const cell = v => { const s = v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v); return /["\n\r]/.test(s) || s.includes(sep) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  if (!keys.length) return list.map(r => (Array.isArray(r) ? r : [r]).map(cell).join(sep)).join('\n');
  return [keys.map(cell).join(sep), ...list.map(o => keys.map(k => cell(o?.[k])).join(sep))].join('\n');
}

export function json (p, ctx) {
  const src = area('', { rows: 12, placeholder: 'Paste JSON here' }), indent = select([['2', '2 spaces'], ['4', '4 spaces'], ['tab', 'Tabs'], ['0', 'One line (smallest)']], '2');
  const to = select([['json', 'JSON'], ['yaml', 'YAML'], ['csv', 'CSV (a list of objects)']], 'json'), sorted = check('Keys in A to Z order');
  const say = status(), out = textOut({ rows: 12, name: () => 'data.' + to.value }, ctx);
  const run = async () => {
    const t = src.value.trim(); if (!t) { say.say(''); out.set(''); return; }
    let v; try { v = JSON.parse(t); } catch (e) { say.say('Not valid JSON: ' + e.message.replace(/^JSON\.parse: /, '') + (jsonWhere(t, e.message) ? ' (' + jsonWhere(t, e.message) + ')' : ''), 'bad'); out.set(''); return; }
    if (sorted.input.checked) v = sortKeys(v);
    if (to.value === 'yaml') out.set((await yaml()).dump(v, { indent: 2, lineWidth: 120 }));
    else if (to.value === 'csv') out.set(jsonToCsv(v));
    else out.set(JSON.stringify(v, null, indent.value === 'tab' ? '\t' : +indent.value));
    say.say('Valid JSON' + (Array.isArray(v) ? ', a list of ' + v.length : v && typeof v === 'object' ? ', ' + Object.keys(v).length + ' keys' : '') + '.', 'ok');
  };
  p.append(src, row(field('Out as', to), field('Spacing', indent), h('div', { class: 'tl-field' }, sorted)), say, out);
  live([src, indent, to, sorted.input], run);
}

export function csvJson (p, ctx) {
  const way = select([['c2j', 'CSV to JSON'], ['j2c', 'JSON to CSV']], 'c2j'), src = area('', { rows: 10, placeholder: 'Paste it here' });
  const sep = select([['', 'Found by itself'], [',', 'Comma'], [';', 'Semicolon'], ['\t', 'Tab'], ['|', 'Bar']], ''), head = check('The first line names the columns', true), types = check('Numbers and true/false as such', true);
  const say = status(), out = textOut({ rows: 10, name: () => way.value === 'c2j' ? 'data.json' : 'data.csv' }, ctx);
  const run = () => {
    try {
      if (way.value === 'c2j') { const v = csvToJson(src.value, { header: head.input.checked, types: types.input.checked, sep: sep.value || null }); out.set(JSON.stringify(v, null, 2)); say.say(v.length + ' rows.', 'ok'); }
      else { const v = JSON.parse(src.value || '[]'); out.set(jsonToCsv(v, sep.value || ',')); say.say((Array.isArray(v) ? v.length : 1) + ' rows.', 'ok'); }
    } catch (e) { say.say(e.message, 'bad'); out.set(''); }
  };
  p.append(drop({ accept: '.csv,.tsv,.json,.txt', label: 'Drop a .csv or .json file, or paste below', onFiles: async ([f]) => { src.value = await f.text(); if (/\.json$/i.test(f.name)) way.value = 'j2c'; run(); } }), row(field('Which way', way), field('Separator', sep)), row(h('div', { class: 'tl-field' }, head), h('div', { class: 'tl-field' }, types)), src, say, out);
  live([way, src, sep, head.input, types.input], run);
}

export function yamlJson (p, ctx) {
  const way = select([['y2j', 'YAML to JSON'], ['j2y', 'JSON to YAML']], 'y2j'), src = area('', { rows: 12, placeholder: 'Paste it here' }), say = status(), out = textOut({ rows: 12, name: () => way.value === 'y2j' ? 'data.json' : 'data.yaml' }, ctx);
  const run = async () => {
    if (!src.value.trim()) { out.set(''); say.say(''); return; }
    try { const Y = await yaml(); out.set(way.value === 'y2j' ? JSON.stringify(Y.load(src.value), null, 2) : Y.dump(JSON.parse(src.value), { indent: 2, lineWidth: 120 })); say.say('Done.', 'ok'); }
    catch (e) { say.say(e.message.split('\n')[0], 'bad'); out.set(''); }
  };
  p.append(field('Which way', way), src, say, out);
  live([way, src], run);
}

// ── regular expressions ────────────────────────────────────────────
export function regex (p, ctx) {
  const pat = input('', { placeholder: 'A pattern, like \\b\\w+@\\w+\\.\\w+\\b' }), text = area('', { rows: 8, placeholder: 'Text to try it on', mono: false }), rep = input('', { placeholder: 'Replace with ($1 for the first group), if you like' });
  const fl = { g: check('g, every match', true), i: check('i, any case'), m: check('m, ^ and $ at each line'), s: check('s, . takes line breaks'), u: check('u, Unicode') };
  const view = h('div', { class: 'tl-marked' }), list = h('div', { class: 'tl-table' }), say = status(), repOut = textOut({ rows: 6, name: 'replaced.txt' }, ctx);
  let worker = null, timer = 0;
  const run = () => {
    clearTimeout(timer);
    if (!pat.value) { view.textContent = text.value; list.innerHTML = ''; say.say(''); return; }
    worker?.terminate(); worker = new Worker(new URL('./regex-worker.js', import.meta.url));
    const flags = Object.entries(fl).filter(([, c]) => c.input.checked).map(([k]) => k).join('');
    const kill = setTimeout(() => { worker.terminate(); worker = null; say.say('This pattern takes too long on this text (it backtracks for ever). Try it with fewer nested repeats.', 'bad'); }, 1000);
    worker.onmessage = e => {
      clearTimeout(kill);
      const r = e.data;
      if (!r.ok) { say.say(r.error, 'bad'); return; }
      let html = '', last = 0;
      for (const m of r.matches) { html += esc(text.value.slice(last, m.at)) + '<mark>' + esc(m.text) + '</mark>'; last = m.at + m.text.length; }
      view.innerHTML = html + esc(text.value.slice(last));
      list.innerHTML = '';
      r.matches.slice(0, 200).forEach((m, i) => list.append(h('div', { class: 'tl-tr' }, h('span', { text: (i + 1) + '. ' + JSON.stringify(m.text) }), h('span', { text: 'at ' + m.at }), h('span', { text: m.groups.length ? m.groups.map((g, k) => '$' + (k + 1) + ' ' + JSON.stringify(g ?? null)).join(', ') : '' }))));
      say.say(r.matches.length + (r.matches.length === 1 ? ' match.' : ' matches.') + (r.matches.length > 200 ? ' The first 200 are listed.' : ''), r.matches.length ? 'ok' : '');
      repOut.hidden = !rep.value; if (rep.value) repOut.set(r.replaced ?? '');
    };
    timer = setTimeout(() => worker?.postMessage({ pattern: pat.value, flags, text: text.value.slice(0, 200000), replace: rep.value || null }), 120);
  };
  p.append(field('Pattern', pat), h('div', { class: 'tl-flags' }, Object.values(fl)), text, say, view, list, field('Replace', rep), repOut);
  live([pat, text, rep, ...Object.values(fl).map(c => c.input)], run);
  return () => worker?.terminate();
}

// ── diff ───────────────────────────────────────────────────────────
/** The lines of a and b as [' ', '-', '+'] steps, from their longest common run. */
export function diffLines (a, b) {
  const A = a.split('\n'), B = b.split('\n'), n = A.length, m = B.length;
  if (n * m > 25e6) throw new Error('these texts are too long to compare here (over 5000 lines each)');
  const L = new Uint32Array((n + 1) * (m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i * (m + 1) + j] = A[i] === B[j] ? L[(i + 1) * (m + 1) + j + 1] + 1 : Math.max(L[(i + 1) * (m + 1) + j], L[i * (m + 1) + j + 1]);
  const out = []; let i = 0, j = 0;
  while (i < n && j < m) { if (A[i] === B[j]) { out.push([' ', A[i]]); i++; j++; } else if (L[(i + 1) * (m + 1) + j] >= L[i * (m + 1) + j + 1]) out.push(['-', A[i++]]); else out.push(['+', B[j++]]); }
  while (i < n) out.push(['-', A[i++]]); while (j < m) out.push(['+', B[j++]]);
  return out;
}
export function unified (steps, C = 3, names = ['a', 'b']) {
  const rows = []; let a = 1, b = 1;
  for (const st of steps) { rows.push({ s: st, a, b }); if (st[0] !== '+') a++; if (st[0] !== '-') b++; }
  const ch = rows.map((r, i) => r.s[0] !== ' ' ? i : -1).filter(i => i >= 0);
  const out = ['--- ' + names[0], '+++ ' + names[1]];
  for (let k = 0; k < ch.length; k++) {
    const first = ch[k]; let last = ch[k];
    while (k + 1 < ch.length && ch[k + 1] - last <= 2 * C + 1) last = ch[++k];
    const hunk = rows.slice(Math.max(0, first - C), Math.min(rows.length, last + C + 1));
    const ac = hunk.filter(x => x.s[0] !== '+').length, bc = hunk.filter(x => x.s[0] !== '-').length;
    out.push(`@@ -${hunk[0].a},${ac} +${hunk[0].b},${bc} @@`, ...hunk.map(x => x.s[0] + x.s[1]));
  }
  return out.join('\n') + '\n';
}
export function diff (p, ctx) {
  const a = area('', { rows: 10, placeholder: 'The first text' }), b = area('', { rows: 10, placeholder: 'The second text' }), view = h('div', { class: 'tl-diff' }), say = status(); let steps = [];
  const run = () => {
    try { steps = diffLines(a.value, b.value); } catch (e) { say.say(e.message, 'bad'); return; }
    view.innerHTML = steps.map(([k, l]) => `<div class="${k === '+' ? 'add' : k === '-' ? 'del' : ''}"><i>${k}</i>${esc(l) || '&nbsp;'}</div>`).join('');
    const add = steps.filter(s => s[0] === '+').length, del = steps.filter(s => s[0] === '-').length;
    say.say(add || del ? `${add} lines added, ${del} taken away.` : 'The two are the same.', add || del ? '' : 'ok');
  };
  p.append(row(h('div', { class: 'tl-field' }, a), h('div', { class: 'tl-field' }, b)), say, view, buttons(['Save as a .patch', () => save('changes.patch', unified(steps), ctx)]));
  live([a, b], run);
}

// ── encoders ───────────────────────────────────────────────────────
const b64 = { enc: (s, url) => { const b = btoa(String.fromCharCode(...new TextEncoder().encode(s))); return url ? b.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : b; }, bytes: s => { s = s.replace(/\s/g, '').replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return Uint8Array.from(atob(s), c => c.charCodeAt(0)); } };
export const base64Encode = b64.enc, base64Bytes = b64.bytes;
export function base64 (p, ctx) {
  const way = select([['enc', 'Text to Base64'], ['dec', 'Base64 to text'], ['file', 'A file to Base64'], ['tofile', 'Base64 to a file']], 'enc'), url = check('URL-safe (- and _, no =)');
  const src = area('', { rows: 8 }), say = status(), out = textOut({ rows: 8, name: 'base64.txt' }, ctx); let fileData = null;
  const zone = drop({ label: 'Drop a file here', onFiles: async ([f]) => { const b = new Uint8Array(await f.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); const e = btoa(s); out.set(url.input.checked ? e.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : e); say.say(fmtBytes(f.size) + ' as ' + fmtBytes(e.length) + ' of text. As a data address: data:' + (f.type || 'application/octet-stream') + ';base64,…', 'ok'); } });
  const saveBtn = buttons(['Save the file', () => fileData && save('decoded.bin', fileData, ctx), { primary: true }]);
  const run = () => {
    zone.hidden = way.value !== 'file'; src.hidden = way.value === 'file'; saveBtn.hidden = way.value !== 'tofile';
    try {
      if (way.value === 'enc') { out.set(src.value ? b64.enc(src.value, url.input.checked) : ''); say.say(''); }
      else if (way.value === 'dec') { out.set(src.value ? new TextDecoder('utf-8', { fatal: true }).decode(b64.bytes(src.value.replace(/^data:[^,]*,/, ''))) : ''); say.say(''); }
      else if (way.value === 'tofile') { fileData = src.value ? b64.bytes(src.value.replace(/^data:[^,]*,/, '')) : null; say.say(fileData ? fmtBytes(fileData.length) + ' ready to save.' : '', 'ok'); out.set(''); }
    } catch (_) { say.say(way.value === 'dec' ? 'That is not Base64 of text (it may be a file: try "Base64 to a file").' : 'That is not Base64.', 'bad'); out.set(''); }
  };
  p.append(row(field('Which way', way), h('div', { class: 'tl-field' }, url)), zone, src, say, saveBtn, out);
  live([way, src, url.input], run);
}

export function url (p, ctx) {
  const src = input('', { placeholder: 'An address, or text to encode' }), say = status(), out = textOut({ rows: 3, name: 'address.txt' }, ctx), parts = h('div');
  const way = select([['parts', 'Show its parts'], ['enc', 'Encode (for a part of an address)'], ['dec', 'Decode']], 'parts');
  const run = () => {
    parts.innerHTML = ''; out.hidden = way.value === 'parts';
    try {
      if (way.value === 'enc') out.set(encodeURIComponent(src.value));
      else if (way.value === 'dec') out.set(decodeURIComponent(src.value.replace(/\+/g, ' ')));
      else if (src.value.trim()) {
        const u = new URL(src.value.trim());
        parts.append(facts([['Scheme', u.protocol.replace(':', '')], ['Host', u.hostname], u.port ? ['Port', u.port] : null, ['Path', decodeURIComponent(u.pathname)], u.hash ? ['Fragment', decodeURIComponent(u.hash.slice(1))] : null, u.username ? ['User', u.username] : null]));
        const q = [...u.searchParams]; if (q.length) parts.append(h('h4', { text: 'Query' }), facts(q));
      }
      say.say('');
    } catch (e) { say.say(way.value === 'parts' ? 'Not a whole address (it needs https:// or similar at the start).' : e.message, 'bad'); }
  };
  p.append(field('Which way', way), src, say, out, parts);
  live([way, src], run);
}

export function jwt (p, ctx) {
  const src = area('', { rows: 5, placeholder: 'eyJhbGciOi…' }), out = h('div'), say = status();
  const run = () => {
    out.innerHTML = ''; const t = src.value.trim(); if (!t) { say.say(''); return; }
    const bits = t.split('.'); if (bits.length < 2) { say.say('A JWT has three parts with dots between.', 'bad'); return; }
    try {
      const dec = s => JSON.parse(new TextDecoder().decode(b64.bytes(s)));
      const head = dec(bits[0]), body = dec(bits[1]), now = Date.now() / 1000;
      const when = k => body[k] ? new Date(body[k] * 1000).toLocaleString() + (k === 'exp' ? (body.exp < now ? ' (run out)' : ' (still good)') : '') : null;
      out.append(h('h4', { text: 'Header' }), h('pre', { class: 'tl-pre', text: JSON.stringify(head, null, 2) }), h('h4', { text: 'Claims' }), h('pre', { class: 'tl-pre', text: JSON.stringify(body, null, 2) }),
        facts([['Made', when('iat')], ['Good from', when('nbf')], ['Runs out', when('exp')], ['Issuer', body.iss], ['Subject', body.sub]].filter(x => x[1])));
      say.say(body.exp && body.exp < now ? 'This token has run out.' : 'Read. Its signature is not checked here: that needs the key.', body.exp && body.exp < now ? 'bad' : 'ok');
    } catch (e) { say.say('It could not be read: ' + e.message, 'bad'); }
  };
  p.append(src, say, out);
  live([src], run);
}

/** A version 7 UUID: the time in milliseconds first, so they sort by when they were made. */
export function uuid7 () {
  const b = crypto.getRandomValues(new Uint8Array(16)), t = Date.now();
  for (let i = 0; i < 6; i++) b[i] = Math.floor(t / 2 ** (8 * (5 - i))) & 255;
  b[6] = (b[6] & 0x0f) | 0x70; b[8] = (b[8] & 0x3f) | 0x80;
  const x = [...b].map(v => v.toString(16).padStart(2, '0')).join('');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}
export function uuid (p, ctx) {
  const n = input('5', { type: 'number', min: 1, max: 1000 }), ver = select([['4', 'Version 4 (random)'], ['7', 'Version 7 (sorted by time)']], '4'), up = check('Capitals'), plain = check('No hyphens');
  const out = textOut({ rows: 10, name: 'uuids.txt' }, ctx);
  const run = () => { const k = Math.max(1, Math.min(1000, +n.value || 1)); let l = Array.from({ length: k }, () => ver.value === '7' ? uuid7() : crypto.randomUUID()); if (plain.input.checked) l = l.map(s => s.replace(/-/g, '')); if (up.input.checked) l = l.map(s => s.toUpperCase()); out.set(l.join('\n')); };
  p.append(row(field('How many', n), field('Kind', ver)), row(h('div', { class: 'tl-field' }, up), h('div', { class: 'tl-field' }, plain)), buttons(['Make new ones', run, { primary: true }]), out);
  live([n, ver, up.input, plain.input], run);
}

// ── words and case ─────────────────────────────────────────────────
const STOP = new Set('the a an and or but of to in on at for with by from is are was were be been it this that these those as not no so if then than too very can will just do does did has have had i you he she we they me my your our their his her its'.split(' '));
export function countWords (t) {
  const words = t.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || [];
  const freq = new Map(); for (const w of words) { const k = w.toLowerCase(); if (k.length > 2 && !STOP.has(k)) freq.set(k, (freq.get(k) || 0) + 1); }
  return { words: words.length, chars: [...t].length, charsNoSpace: [...t.replace(/\s/g, '')].length, sentences: (t.match(/[^.!?…]+[.!?…]+(\s|$)/g) || []).length || (t.trim() ? 1 : 0), paragraphs: t.split(/\n\s*\n/).filter(s => s.trim()).length, lines: t ? t.split('\n').length : 0, bytes: new TextEncoder().encode(t).length, top: [...freq].sort((a, b) => b[1] - a[1]).slice(0, 10) };
}
export function words (p, ctx) {
  const src = area('', { rows: 12, placeholder: 'Paste or type here', mono: false }), out = h('div');
  const mins = n => n < 1 ? 'under a minute' : Math.round(n) + (Math.round(n) === 1 ? ' minute' : ' minutes');
  const run = () => { const c = countWords(src.value); out.innerHTML = ''; out.append(facts([['Words', c.words.toLocaleString()], ['Characters', c.chars.toLocaleString()], ['Without spaces', c.charsNoSpace.toLocaleString()], ['Sentences', c.sentences], ['Paragraphs', c.paragraphs], ['Lines', c.lines], ['Bytes (UTF-8)', c.bytes.toLocaleString()], ['Reading time', mins(c.words / 238)], ['Speaking time', mins(c.words / 150)]]), c.top.length ? h('p', { class: 'tl-note', text: 'Most used: ' + c.top.map(([w, n]) => w + ' ' + n).join(', ') }) : ''); };
  p.append(src, out); live([src], run);
}
const wordsOf = s => s.replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
export const CASES = {
  upper: s => s.toUpperCase(), lower: s => s.toLowerCase(),
  title: s => s.toLowerCase().replace(/(^|[\s(\-"'“‘])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()),
  sentence: s => s.toLowerCase().replace(/(^\s*|[.!?]\s+)(\p{L})/gu, (m, a, b) => a + b.toUpperCase()),
  camel: s => s.split('\n').map(l => wordsOf(l).map((w, i) => i ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w.toLowerCase()).join('')).join('\n'),
  pascal: s => s.split('\n').map(l => wordsOf(l).map(w => w[0].toUpperCase() + w.slice(1).toLowerCase()).join('')).join('\n'),
  snake: s => s.split('\n').map(l => wordsOf(l).map(w => w.toLowerCase()).join('_')).join('\n'),
  kebab: s => s.split('\n').map(l => wordsOf(l).map(w => w.toLowerCase()).join('-')).join('\n'),
  constant: s => s.split('\n').map(l => wordsOf(l).map(w => w.toUpperCase()).join('_')).join('\n'),
};
export function textCase (p, ctx) {
  const src = area('', { rows: 8, mono: false }), to = select([['upper', 'UPPER CASE'], ['lower', 'lower case'], ['title', 'Title Case'], ['sentence', 'Sentence case'], ['camel', 'camelCase'], ['pascal', 'PascalCase'], ['snake', 'snake_case'], ['kebab', 'kebab-case'], ['constant', 'CONSTANT_CASE']], 'title');
  const out = textOut({ rows: 8, name: 'text.txt' }, ctx);
  p.append(src, field('To', to), out); live([src, to], () => out.set(CASES[to.value](src.value)));
}
export function textClean (p, ctx) {
  const src = area('', { rows: 10, mono: false });
  const o = { trim: check('Trim each line', true), spaces: check('One space between words', true), blank: check('Take out blank lines'), join: check('Join the lines into one'), sort: check('Sort the lines A to Z'), unique: check('Each line once'), quotes: check('Straight quotes and dashes'), tags: check('Take out HTML tags') };
  const out = textOut({ rows: 10, name: 'text.txt' }, ctx), say = status();
  const run = () => {
    let t = src.value;
    if (o.tags.input.checked) t = t.replace(/<[^>]+>/g, '');
    if (o.quotes.input.checked) t = t.replace(/[“”„]/g, '"').replace(/[‘’‚]/g, "'").replace(/[–—]/g, '-').replace(/…/g, '...');
    let lines = t.split(/\r?\n/);
    if (o.trim.input.checked) lines = lines.map(l => l.trim());
    if (o.spaces.input.checked) lines = lines.map(l => l.replace(/[ \t ]+/g, ' '));
    if (o.blank.input.checked) lines = lines.filter(l => l.trim());
    if (o.unique.input.checked) lines = [...new Set(lines)];
    if (o.sort.input.checked) lines.sort((a, b) => a.localeCompare(b));
    t = o.join.input.checked ? lines.filter(l => l.trim()).join(' ') : lines.join('\n');
    out.set(t); say.say(src.value.length ? src.value.split('\n').length + ' lines in, ' + (t ? t.split('\n').length : 0) + ' out.' : '');
  };
  p.append(src, h('div', { class: 'tl-flags' }, Object.values(o)), say, out); live([src, ...Object.values(o).map(c => c.input)], run);
}

// ── Markdown ───────────────────────────────────────────────────────
/** Markdown to HTML, everything escaped first, links only to web and mail addresses. Exported for the checks. */
export function markdown2html (md) {
  const inline = s => esc(s)
    .replace(/`([^`]+)`/g, (m, c) => '<code>' + c + '</code>')
    .replace(/\*\*([^*]+)\*\*|__([^_]+)__/g, (m, a, b) => '<strong>' + (a || b) + '</strong>')
    .replace(/(^|[^*\w])\*([^*\s][^*]*)\*|(^|\W)_([^_\s][^_]*)_/g, (m, p1, a, p2, b) => (p1 ?? p2 ?? '') + '<em>' + (a || b) + '</em>')
    .replace(/~~([^~]+)~~/g, '<del>$1</del>')
    .replace(/\[([^\]]+)\]\(((?:https?:|mailto:)[^)\s]+)\)/g, (m, t, u) => `<a href="${u}" rel="noopener noreferrer">${t}</a>`);
  const lines = String(md).replace(/\r/g, '').split('\n'), out = []; let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (/^```/.test(l)) { const code = []; i++; while (i < lines.length && !/^```/.test(lines[i])) code.push(lines[i++]); i++; out.push('<pre><code>' + esc(code.join('\n')) + '</code></pre>'); continue; }
    let m;
    if ((m = /^(#{1,6})\s+(.*)$/.exec(l))) { out.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`); i++; continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { out.push('<hr>'); i++; continue; }
    if (/^>\s?/.test(l)) { const q = []; while (i < lines.length && /^>\s?/.test(lines[i])) q.push(lines[i++].replace(/^>\s?/, '')); out.push('<blockquote>' + markdown2html(q.join('\n')) + '</blockquote>'); continue; }
    if (/^\s*([-*+]|\d+[.)])\s+/.test(l)) {
      const ordered = /^\s*\d/.test(l), items = [];
      while (i < lines.length && /^\s*([-*+]|\d+[.)])\s+/.test(lines[i])) { let it = lines[i++].replace(/^\s*([-*+]|\d+[.)])\s+/, ''); const box = /^\[( |x)\]\s+/i.exec(it); if (box) it = (box[1] === ' ' ? '☐ ' : '☑ ') + it.slice(box[0].length); items.push('<li>' + inline(it) + '</li>'); }
      out.push((ordered ? '<ol>' : '<ul>') + items.join('') + (ordered ? '</ol>' : '</ul>')); continue;
    }
    if (!l.trim()) { i++; continue; }
    const para = []; while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|```|>|\s*([-*+]|\d+[.)])\s)/.test(lines[i])) para.push(lines[i++]);
    out.push('<p>' + para.map(inline).join('<br>') + '</p>');
  }
  return out.join('\n');
}
export function markdown (p, ctx) {
  const src = area('# A title\n\nSome **bold** and *slanted* words, `code`, and [a link](https://example.com).\n\n- a list\n- of things', { rows: 12 }), view = h('div', { class: 'tl-md' });
  p.append(drop({ accept: '.md,.markdown,.txt', label: 'Drop a .md file, or type below', onFiles: async ([f]) => { src.value = await f.text(); src.dispatchEvent(new Event('input')); } }), row(h('div', { class: 'tl-field' }, src), h('div', { class: 'tl-field' }, view)),
    buttons(['Copy the HTML', () => copy(markdown2html(src.value), ctx)], ['Save as HTML', () => save('page.html', '<!doctype html><meta charset="utf-8"><title>Page</title>\n' + markdown2html(src.value), ctx)]));
  live([src], () => { view.innerHTML = markdown2html(src.value); });
}

// ── SQL, cron, time, bases, cURL ───────────────────────────────────
const KW = 'select from where and or not in is null like between exists group by order having limit offset join left right inner outer full cross on as distinct union all insert into values update set delete create table alter drop index view primary key foreign references default case when then else end asc desc with returning count sum avg min max'.split(' ');
const BREAK = ['select', 'from', 'where', 'group by', 'order by', 'having', 'limit', 'offset', 'union', 'union all', 'insert into', 'values', 'update', 'set', 'delete', 'with', 'returning', 'left join', 'right join', 'inner join', 'full join', 'cross join', 'join', 'left outer join', 'right outer join', 'full outer join'];
/** A query laid out: clauses on their own lines, AND and OR indented, keywords in capitals. */
export function formatSql (sql) {
  const tok = []; const re = /\s+|--[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'|"(?:[^"]|"")*"|`[^`]*`|\w+|[(),;]|[^\s\w(),;]+/g; let m;
  while ((m = re.exec(sql))) tok.push(m[0]);
  const words = tok.filter(t => !/^\s+$/.test(t));
  let out = '', depth = 0, i = 0;
  const nl = () => '\n' + '  '.repeat(depth);
  while (i < words.length) {
    let t = words[i], low = t.toLowerCase();
    const two = (low + ' ' + (words[i + 1] || '').toLowerCase()), three = two + ' ' + (words[i + 2] || '').toLowerCase();
    const phrase = BREAK.includes(three) ? three : BREAK.includes(two) ? two : BREAK.includes(low) ? low : null;
    if (phrase) { out += (out ? nl() : '') + phrase.toUpperCase(); i += phrase.split(' ').length; out += ' '; continue; }
    if (low === 'and' || low === 'or') { out += nl() + '  ' + t.toUpperCase() + ' '; i++; continue; }
    if (t === '(') { out += '('; depth++; i++; continue; }
    if (t === ')') { depth = Math.max(0, depth - 1); out = out.replace(/\s+$/, '') + ') '; i++; continue; }
    if (t === ',') { out = out.replace(/\s+$/, '') + ',' + nl() + '  '; i++; continue; }
    if (t === ';') { out = out.replace(/\s+$/, '') + ';\n'; i++; continue; }
    out += (KW.includes(low) ? t.toUpperCase() : t) + ' '; i++;
  }
  return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
export function sql (p, ctx) {
  const src = area('', { rows: 10, placeholder: 'select id, name from people where age > 30 and city = \'Dublin\' order by name' }), out = textOut({ rows: 12, name: 'query.sql' }, ctx);
  p.append(src, out); live([src], () => out.set(formatSql(src.value)));
}

const MON = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' '), DOW = 'sun mon tue wed thu fri sat'.split(' ');
const MON_W = 'January February March April May June July August September October November December'.split(' '), DOW_W = 'Sunday Monday Tuesday Wednesday Thursday Friday Saturday'.split(' ');
const MACRO = { '@yearly': '0 0 1 1 *', '@annually': '0 0 1 1 *', '@monthly': '0 0 1 * *', '@weekly': '0 0 * * 0', '@daily': '0 0 * * *', '@midnight': '0 0 * * *', '@hourly': '0 * * * *' };
function cronField (s, lo, hi, names) {
  const set = new Set();
  for (const part of s.split(',')) {
    const m = /^(\*|[a-z0-9]+)(?:-([a-z0-9]+))?(?:\/(\d+))?$/i.exec(part.trim()); if (!m) throw new Error('"' + part + '" is not a cron value');
    const val = x => { const n = names ? names.indexOf(x.toLowerCase()) : -1; const v = n >= 0 ? n + (lo === 1 ? 1 : 0) : +x; if (!Number.isInteger(v) || v < lo || v > hi + (names === DOW ? 1 : 0)) throw new Error(x + ' is out of range (' + lo + ' to ' + hi + ')'); return v === 7 && names === DOW ? 0 : v; };
    let a = m[1] === '*' ? lo : val(m[1]), b = m[2] ? val(m[2]) : m[1] === '*' || m[3] ? hi : a; const step = m[3] ? +m[3] : 1;
    if (b < a && names === DOW) b += 7;
    for (let v = a; v <= b; v += step) set.add(names === DOW ? v % 7 : v);
  }
  return set;
}
/** A cron line read: its fields as sets, the next runs, and words. Exported for the checks. */
export function cronRead (line, from = new Date(), count = 5) {
  let s = String(line || '').trim().toLowerCase(); s = MACRO[s] || s;
  const f = s.split(/\s+/); if (f.length !== 5) throw new Error('a cron line has five parts: minute, hour, day of the month, month, day of the week');
  const [mi, hr, dom, mon, dow] = [cronField(f[0], 0, 59), cronField(f[1], 0, 23), cronField(f[2], 1, 31), cronField(f[3], 1, 12, MON), cronField(f[4], 0, 6, DOW)];
  const domAll = f[2] === '*', dowAll = f[4] === '*';
  const next = []; const d = new Date(from); d.setSeconds(0, 0); d.setMinutes(d.getMinutes() + 1);
  for (let k = 0; k < 600000 && next.length < count; k++) {
    const dayOk = domAll && dowAll ? true : domAll ? dow.has(d.getDay()) : dowAll ? dom.has(d.getDate()) : dom.has(d.getDate()) || dow.has(d.getDay());
    if (!mon.has(d.getMonth() + 1) || !dayOk) { d.setDate(d.getDate() + 1); d.setHours(0, 0, 0, 0); continue; }
    if (!hr.has(d.getHours())) { d.setHours(d.getHours() + 1, 0, 0, 0); continue; }
    if (mi.has(d.getMinutes())) next.push(new Date(d));
    d.setMinutes(d.getMinutes() + 1);
  }
  const list = (set, all, wordFn) => set.size === all ? null : [...set].sort((a, b) => a - b).map(wordFn).join(', ');
  const two = n => String(n).padStart(2, '0');
  let time;
  if (mi.size === 1 && hr.size <= 4 && hr.size >= 1 && f[1] !== '*') time = 'At ' + [...hr].sort((a, b) => a - b).map(hh => two(hh) + ':' + two([...mi][0])).join(', ');
  else if (/^\*\/\d+$/.test(f[0]) && f[1] === '*') time = 'Every ' + f[0].slice(2) + ' minutes';
  else if (f[0] === '*' && f[1] === '*') time = 'Every minute';
  else time = (mi.size === 60 ? 'Every minute' : 'At minute ' + list(mi, 60, String)) + (hr.size === 24 ? ' of every hour' : ' past hour ' + list(hr, 24, String));
  const days = [!domAll ? 'on day ' + list(dom, 31, String) + ' of the month' : null, !dowAll ? 'on ' + list(dow, 7, n => DOW_W[n]) : null].filter(Boolean).join(' or ');
  const months = mon.size === 12 ? '' : 'in ' + list(mon, 12, n => MON_W[n - 1]);
  return { next, words: [time, days, months].filter(Boolean).join(', ') + '.' };
}
export function cron (p, ctx) {
  const src = input('*/15 9-17 * * mon-fri', { placeholder: 'minute hour day month weekday' }), out = h('div'), say = status();
  const run = () => { out.innerHTML = ''; try { const r = cronRead(src.value); say.say(r.words, 'ok'); out.append(h('h4', { text: 'The next times it runs' }), h('ol', { class: 'tl-list' }, r.next.map(d => h('li', { text: d.toLocaleString(undefined, { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) })))); } catch (e) { say.say(e.message, 'bad'); } };
  p.append(field('Cron line', src, 'Five parts: minute, hour, day of the month, month, day of the week. @daily and the like work too.'), say, out); live([src], run);
}

export function unixTime (p, ctx) {
  const src = input('', { placeholder: 'Seconds or milliseconds since 1970, or a date' }), out = h('div'), say = status();
  const run = () => {
    out.innerHTML = ''; const t = src.value.trim(); if (!t) return;
    let d; if (/^-?\d+(\.\d+)?$/.test(t)) { const n = +t; d = new Date(Math.abs(n) > 1e11 ? n : n * 1000); } else d = new Date(t);
    if (isNaN(d)) { say.say('Not a time or a date this can read. Try 1700000000 or 2026-12-06 14:30.', 'bad'); return; }
    const rel = (d - Date.now()) / 1000, ra = Math.abs(rel), unit = ra < 90 ? [Math.round(ra), 'seconds'] : ra < 5400 ? [Math.round(ra / 60), 'minutes'] : ra < 129600 ? [Math.round(ra / 3600), 'hours'] : [Math.round(ra / 86400), 'days'];
    say.say(''); out.append(facts([['Here', d.toLocaleString()], ['UTC', d.toUTCString()], ['ISO 8601', d.toISOString()], ['Seconds', Math.floor(d / 1000)], ['Milliseconds', +d], ['From now', rel < 0 ? unit.join(' ') + ' ago' : 'in ' + unit.join(' ')]]));
  };
  p.append(src, buttons(['Now', () => { src.value = String(Math.floor(Date.now() / 1000)); run(); }]), say, out); live([src], run);
}

export function bases (p, ctx) {
  const F = [['2', 'Binary'], ['8', 'Octal'], ['10', 'Decimal'], ['16', 'Hexadecimal']].map(([b, l]) => [+b, input('', { placeholder: l }), l]);
  const say = status();
  for (const [b, inp] of F) inp.addEventListener('input', () => {
    const t = inp.value.trim().replace(/^0[bxo]/i, '').replace(/[\s_]/g, '');
    if (!t) { for (const [, o] of F) if (o !== inp) o.value = ''; say.say(''); return; }
    try {
      const digits = '0123456789abcdef'.slice(0, b); if (![...t.toLowerCase().replace(/^-/, '')].every(c => digits.includes(c))) throw 0;
      const neg = t.startsWith('-'), v = [...t.toLowerCase().replace(/^-/, '')].reduce((a, c) => a * BigInt(b) + BigInt(digits.indexOf(c)), 0n);
      for (const [b2, o] of F) if (o !== inp) o.value = (neg ? '-' : '') + v.toString(b2);
      say.say(v > 0xffffffffn ? 'Big numbers are kept exact.' : '');
    } catch (_) { say.say('That is not a number in ' + F.find(x => x[0] === b)[2].toLowerCase() + '.', 'bad'); }
  });
  p.append(...F.map(([, inp, l]) => field(l, inp)), say);
}

export function curl (p, ctx) {
  const method = select(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'], 'GET'), addr = input('', { placeholder: 'https://api.example.com/items' }), headers = area('', { rows: 4, placeholder: 'One header a line: Content-Type: application/json' }), body = area('', { rows: 5, placeholder: 'The body, for POST and the like' });
  const shell = select([['sh', 'Mac and Linux (bash, zsh)'], ['ps', 'Windows PowerShell'], ['cmd', 'Windows Command Prompt']], 'sh'), follow = check('Follow redirects', true), show = check('Show the answer\'s headers');
  const out = textOut({ rows: 6, name: 'request.sh' }, ctx);
  const q = s => shell.value === 'sh' ? "'" + s.replace(/'/g, "'\\''") + "'" : shell.value === 'ps' ? "'" + s.replace(/'/g, "''") + "'" : '"' + s.replace(/"/g, '""') + '"';
  const run = () => {
    const exe = shell.value === 'ps' ? 'curl.exe' : 'curl', parts = [exe];
    if (method.value !== 'GET') parts.push(method.value === 'HEAD' ? '-I' : '-X ' + method.value);
    if (follow.input.checked) parts.push('-L'); if (show.input.checked && method.value !== 'HEAD') parts.push('-i');
    for (const l of headers.value.split('\n').map(s => s.trim()).filter(Boolean)) parts.push('-H ' + q(l));
    if (body.value && !['GET', 'HEAD'].includes(method.value)) parts.push('--data-raw ' + q(body.value));
    parts.push(q(addr.value.trim() || 'https://example.com'));
    const join = shell.value === 'sh' ? ' \\\n  ' : shell.value === 'ps' ? ' `\n  ' : ' ^\n  ';
    out.set(parts.join(join));
  };
  p.append(row(field('Method', method), field('For', shell)), field('Address', addr), field('Headers', headers), field('Body', body), row(h('div', { class: 'tl-field' }, follow), h('div', { class: 'tl-field' }, show)), out);
  live([method, addr, headers, body, shell, follow.input, show.input], run);
}
